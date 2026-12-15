import json
from pathlib import Path

import pytest

import build

AMOSTRA = Path(__file__).parent.parent / "sample-data" / "fotografia_rr_2026-12-08.parquet"


@pytest.fixture
def con():
    return build.conectar()


def test_imoveis_corrige_ordena_e_declara_bbox(con, tmp_path):
    destino = tmp_path / "imoveis.parquet"
    assert build.imoveis(con, AMOSTRA, destino) == 8
    f = destino.as_posix()

    assert con.execute(f"SELECT count(*), count(*) FILTER (NOT ST_IsValid(geometry)), "
                       f"count(*) FILTER (geometria_corrigida) FROM '{f}'").fetchone() == (210, 0, 8)
    colunas = [c[0] for c in con.execute(f"DESCRIBE SELECT * FROM '{f}'").fetchall()]
    assert colunas == ["id_feicao", "cod_imovel", "status_imovel", "dat_criacao", "area", "condicao", "uf",
                       "municipio", "cod_municipio_ibge", "m_fiscal", "tipo_imovel", "geometry",
                       "geometria_corrigida", "area_reserva_legal_ha", "area_app_ha", "area_vegetacao_nativa_ha",
                       "area_consolidada_ha", "situacao_analise", "bioma", "modulos_rurais",
                       "sobreposicao_area_indigena", "sobreposicao_unidade_conservacao", "sobreposicao_quilombo",
                       "sobreposicao_area_embargada", "sobreposicao_terras_da_uniao", "bbox"]
    # sem coleta temática as colunas existem, vazias
    assert con.execute(f"SELECT count(area_app_ha) FROM '{f}'").fetchone()[0] == 0

    geo = json.loads(dict(con.execute(
        f"SELECT decode(key), decode(value) FROM parquet_kv_metadata('{f}')").fetchall())["geo"])
    assert geo["version"] == "1.1.0"
    assert geo["columns"]["geometry"]["covering"]["bbox"]["xmin"] == ["bbox", "xmin"]

    # bbox confere com a geometria e cai dentro de Roraima
    assert con.execute(f"""SELECT count(*) FROM '{f}' WHERE bbox.xmin <> ST_XMin(geometry)
        OR bbox.ymax <> ST_YMax(geometry) OR bbox.xmin NOT BETWEEN -64.9 AND -58.8
        OR bbox.ymin NOT BETWEEN -1.6 AND 5.3""").fetchone()[0] == 0

    # Hilbert: vizinhos no arquivo são vizinhos no mapa
    def salto(arquivo):
        return con.execute(f"""SELECT avg(ST_Distance(c, ant)) FROM (
            SELECT ST_Centroid(geometry) AS c,
                   lag(ST_Centroid(geometry)) OVER (ORDER BY file_row_number) AS ant
            FROM read_parquet('{arquivo}', file_row_number = true))""").fetchone()[0]
    assert salto(f) < salto(AMOSTRA.as_posix()) / 2


def tematico_falso(con, pasta, cod, data="2026-12-10"):
    """APP em dois quadrados de 1 km que se sobrepõem pela metade (área unida = 150 ha) e RL de 100 ha."""
    base = "ST_Point(5000000, 10000000)"   # ponto de referência no Polyconic, perto de RR
    def q(x):
        return (f"ST_Transform(ST_Translate(ST_GeomFromText('POLYGON((0 0, 1000 0, 1000 1000, 0 1000, 0 0))'), "
                f"ST_X({base}) + {x}, ST_Y({base})), 'EPSG:5880', 'OGC:CRS84')")
    temas, cadastro = pasta / f"temas_rr_{data}.parquet", pasta / f"cadastro_rr_{data}.parquet"
    con.execute(f"""COPY (SELECT * FROM (VALUES
        ('a.1', 'app', 'app_rio_ate_10', '{cod}', {q(0)}),
        ('a.2', 'app', 'app_nascente_olho_dagua', '{cod}', {q(500)}),
        ('r.1', 'reserva_legal', 'arl_proposta', '{cod}', {q(5000)})
        ) t(id_feicao, tema, camada, cod_imovel, geometry)) TO '{temas.as_posix()}' (FORMAT PARQUET)""")
    con.execute(f"""COPY (SELECT '{cod}' AS cod_imovel, 'IRU' AS tipo_imovel, '1' AS bioma,
        'Em análise' AS situacao_analise, 2.0 AS modulos_rurais, 12.5 AS sobreposicao_area_indigena,
        0.0 AS sobreposicao_unidade_conservacao, 0.0 AS sobreposicao_quilombo,
        3.0 AS sobreposicao_area_embargada, 0.0 AS sobreposicao_terras_da_uniao)
        TO '{cadastro.as_posix()}' (FORMAT PARQUET)""")


def test_ambiental_une_temas_e_junta_cadastro(con, tmp_path):
    cod = con.execute(f"SELECT min(cod_imovel) FROM '{AMOSTRA.as_posix()}'").fetchone()[0]
    tematico_falso(con, tmp_path, cod)
    tematico_falso(con, tmp_path, "RR-velho", data="2026-12-01")
    (tmp_path / "temas_rr_2026-12-17.parquet").write_bytes(b"")        # sem o cadastro: incompleta
    data, tem = build.tematicos(tmp_path, "rr")
    assert data == "2026-12-10"

    assert build.ambiental(con, tem, tmp_path / "temas.parquet") == 1
    build.imoveis(con, AMOSTRA, tmp_path / "imoveis.parquet")
    app, rl, veg, situacao, indigena, embargo = con.execute(f"""SELECT area_app_ha, area_reserva_legal_ha,
        area_vegetacao_nativa_ha, situacao_analise, sobreposicao_area_indigena, sobreposicao_area_embargada
        FROM '{(tmp_path / "imoveis.parquet").as_posix()}' WHERE cod_imovel = '{cod}'""").fetchone()
    assert app == pytest.approx(150, rel=0.01)       # 100 + 100 - 50 em comum: unidas antes de medir
    assert rl == pytest.approx(100, rel=0.01)
    assert veg is None
    assert (situacao, indigena, embargo) == ("Em análise", 12.5, 3.0)
    assert con.execute(f"SELECT count(*) FROM '{(tmp_path / 'temas.parquet').as_posix()}'").fetchone()[0] == 2


def test_sobreposicoes_tem_area_e_ignora_quem_so_encosta(con, tmp_path):
    build.imoveis(con, AMOSTRA, tmp_path / "imoveis.parquet")
    destino = tmp_path / "sobreposicoes.parquet"
    assert build.sobreposicoes(con, destino) == 45

    linhas = con.execute(f"SELECT cod_imovel_a, cod_imovel_b, area_ha FROM '{destino.as_posix()}'").fetchall()
    assert all(a < b and ha > 0 for a, b, ha in linhas)
    assert len({(a, b) for a, b, _ in linhas}) == 45            # nenhum par repetido
    # há pares que só encostam, e eles ficaram de fora
    assert con.execute("""SELECT count(*) FROM imovel a JOIN imovel b
        ON ST_Intersects(a.geometry, b.geometry) WHERE a.cod_imovel < b.cod_imovel""").fetchone()[0] > 45
    # a área em comum nunca passa da área declarada do menor dos dois (folga de 6% para o cálculo)
    assert con.execute(f"""SELECT count(*) FROM '{destino.as_posix()}' s
        JOIN imovel a ON a.cod_imovel = s.cod_imovel_a JOIN imovel b ON b.cod_imovel = s.cod_imovel_b
        WHERE s.area_ha > least(a.area, b.area) * 1.06""").fetchone()[0] == 0


def test_mudancas_entre_duas_fotografias(con, tmp_path):
    import shutil
    from datetime import date

    a = AMOSTRA.as_posix()
    c = [r[0] for r in con.execute(f"SELECT cod_imovel FROM '{a}' ORDER BY cod_imovel LIMIT 6").fetchall()]
    f0 = tmp_path / "fotografia_rr_2026-12-08.parquet"
    shutil.copy(AMOSTRA, f0)
    f1 = tmp_path / "fotografia_rr_2026-12-15.parquet"
    con.execute(f"""COPY (
        SELECT * REPLACE (
            CASE WHEN cod_imovel = '{c[0]}' THEN 'XX' ELSE status_imovel END AS status_imovel,
            CASE WHEN cod_imovel = '{c[1]}' THEN 'Condição de teste' ELSE condicao END AS condicao,
            CASE WHEN cod_imovel = '{c[2]}' THEN area + 1 ELSE area END AS area,
            CASE WHEN cod_imovel = '{c[3]}' THEN (SELECT geometry FROM '{a}' WHERE cod_imovel = '{c[4]}')
                 ELSE geometry END AS geometry)
        FROM '{a}' WHERE cod_imovel <> '{c[4]}'                                  -- c4 sai
        UNION ALL SELECT * REPLACE ('RR-1400407-NOVO' AS cod_imovel) FROM '{a}' WHERE cod_imovel = '{c[0]}'
        UNION ALL SELECT * FROM '{a}' WHERE cod_imovel = '{c[5]}'                -- c5 fica repetido
    ) TO '{f1.as_posix()}' (FORMAT PARQUET)""")

    destino = tmp_path / "mudancas.parquet"
    assert build.mudancas(con, [(date(2026, 12, 8), f0), (date(2026, 12, 15), f1)], destino) == 7
    linhas = con.execute(f"SELECT cod_imovel, campo, valor_de, valor_para, data_de, data_para "
                         f"FROM '{destino.as_posix()}'").fetchall()
    assert {(l[0], l[1]) for l in linhas} == {
        (c[0], "status_imovel"), (c[1], "condicao"), (c[2], "area"), (c[3], "geometria"),
        (c[4], "saida"), ("RR-1400407-NOVO", "entrada"), (c[5], "registros_repetidos")}
    status = next(l for l in linhas if l[1] == "status_imovel")
    assert status[2] in ("AT", "PE", "SU", "CA") and status[3] == "XX"
    assert {(l[4], l[5]) for l in linhas} == {(date(2026, 12, 8), date(2026, 12, 15))}


def test_mudancas_com_uma_fotografia_so_tem_o_esquema(con, tmp_path):
    from datetime import date

    destino = tmp_path / "mudancas.parquet"
    assert build.mudancas(con, [(date(2026, 12, 8), AMOSTRA)], destino) == 0
    colunas = [c[0] for c in con.execute(f"DESCRIBE SELECT * FROM '{destino.as_posix()}'").fetchall()]
    assert colunas == ["cod_imovel", "data_de", "data_para", "campo", "valor_de", "valor_para"]


def test_build_completo_gera_pacote_dicionario_e_manifesto(tmp_path):
    import hashlib
    import shutil

    pasta = tmp_path / "coletas"
    pasta.mkdir()
    shutil.copy(AMOSTRA, pasta / AMOSTRA.name)
    pub = tmp_path / "publico"
    build.build(pasta, pub)

    assert sorted(p.relative_to(pub).as_posix() for p in pub.rglob("*") if p.is_file()) == [
        "dados.html", "dicionario.json", "manifesto.json", "rr/imoveis.parquet", "rr/mudancas.parquet",
        "rr/sobreposicoes.parquet"]

    dic = json.loads((pub / "dicionario.json").read_text(encoding="utf-8"))
    assert {"cod_imovel", "condicao", "geometry", "geometria_corrigida", "bbox"} <= set(dic["campos"])
    assert {"imoveis.parquet", "sobreposicoes.parquet", "mudancas.parquet"} <= set(dic["arquivos"])
    rr = dic["por_uf"]["rr"]
    assert sum(rr["condicao"].values()) == 210 and "Aguardando análise" in rr["condicao"]
    assert set(rr["status_imovel"]) == {"AT", "PE", "SU", "CA"}
    assert {d["chave"]: d["imoveis"] for d in rr["divergencias"]} == {
        "cod_imovel_repetido": 0, "municipio_do_codigo_diferente": 48,
        "geometria_invalida_corrigida": 8, "area_declarada_diverge_5pct": 0}

    man = json.loads((pub / "manifesto.json").read_text(encoding="utf-8"))
    assert man["ufs"]["rr"]["fotografias"] == [{
        "data": "2026-12-08", "release": "fotografia-rr-2026-12-08", "imoveis": 210,
        "sha256": hashlib.sha256(AMOSTRA.read_bytes()).hexdigest()}]
    assert {k: man["ufs"]["rr"][k] for k in ("imoveis", "geometrias_corrigidas", "sobreposicoes", "mudancas")} \
        == {"imoveis": 210, "geometrias_corrigidas": 8, "sobreposicoes": 45, "mudancas": 0}
    assert set(man["arquivos"]) == {"dicionario.json", "rr/imoveis.parquet", "rr/mudancas.parquet",
                                    "rr/sobreposicoes.parquet"}
    for nome, info in man["arquivos"].items():
        assert info["sha256"] == hashlib.sha256((pub / nome).read_bytes()).hexdigest()

    # página da raiz: links relativos para todos os arquivos, números da UF e campos do dicionário
    import re
    pagina = (pub / "dados.html").read_text(encoding="utf-8")
    assert set(re.findall(r'href="([^":]+)"', pagina)) == set(man["arquivos"]) | {"manifesto.json"}
    assert "2026-12-08" in pagina and "210" in pagina and "45" in pagina
    assert all(f"<code>{c}</code>" in pagina for c in dic["campos"])


def docker_ativo():
    import subprocess
    try:
        return subprocess.run(["docker", "info"], capture_output=True).returncode == 0
    except FileNotFoundError:
        return False


@pytest.mark.skipif(not docker_ativo(), reason="Docker parado: PMTiles é provado no CI")
def test_pmtiles(con, tmp_path):
    build.imoveis(con, AMOSTRA, tmp_path / "imoveis.parquet")
    build.sobreposicoes(con, tmp_path / "sobreposicoes.parquet")
    destino = tmp_path / "imoveis.pmtiles"
    build.pmtiles(con, destino)
    assert destino.read_bytes()[:7] == b"PMTiles"
    assert camadas_pmtiles(destino) == ["imoveis"]      # é o source-layer que o portal pede


def camadas_pmtiles(arquivo):
    """Nomes das camadas no metadado do PMTiles v3 (offset e tamanho no cabeçalho, gzip)."""
    import gzip
    b = arquivo.read_bytes()
    ini, n = int.from_bytes(b[24:32], "little"), int.from_bytes(b[32:40], "little")
    meta = b[ini:ini + n]
    return [c["id"] for c in json.loads(gzip.decompress(meta) if b[97] == 2 else meta)["vector_layers"]]
