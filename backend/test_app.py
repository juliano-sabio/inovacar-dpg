import shutil
import sys
from pathlib import Path

import duckdb
import pytest
from fastapi.testclient import TestClient

RAIZ = Path(__file__).parent.parent
sys.path.insert(0, str(RAIZ / "data-pipeline"))
import build  # noqa: E402
from test_build import tematico_falso  # noqa: E402
from app import criar_app  # noqa: E402
from dados import Dados  # noqa: E402

AMOSTRA = RAIZ / "sample-data" / "fotografia_rr_2026-12-08.parquet"


@pytest.fixture(scope="module")
def pacote(tmp_path_factory):
    """Pacote da amostra real com duas fotografias: na segunda, um imóvel AT passa a SU.
    Esse imóvel também tem a coleta temática falsa: 150 ha de APP, 100 de RL, sobre terra indígena."""
    tmp = tmp_path_factory.mktemp("api")
    coletas = tmp / "coletas"
    coletas.mkdir()
    shutil.copy(AMOSTRA, coletas / AMOSTRA.name)
    con = build.conectar()
    alvo = con.execute(f"SELECT min(cod_imovel) FROM '{AMOSTRA.as_posix()}' WHERE status_imovel = 'AT'").fetchone()[0]
    con.execute(f"""COPY (SELECT * REPLACE (CASE WHEN cod_imovel = '{alvo}' THEN 'SU' ELSE status_imovel END
                                            AS status_imovel) FROM '{AMOSTRA.as_posix()}')
        TO '{(coletas / "fotografia_rr_2026-12-15.parquet").as_posix()}' (FORMAT PARQUET)""")
    tematico_falso(con, coletas, alvo)
    build.build(coletas, tmp / "publico")
    return tmp / "publico", alvo


@pytest.fixture(scope="module")
def api(pacote):
    with TestClient(criar_app(pacote[0])) as cliente:
        yield cliente


def contar(pacote, onde):
    """Conferência independente da API: direto no Parquet publicado."""
    arq = (pacote[0] / "rr" / "imoveis.parquet").as_posix()
    return duckdb.connect().execute(f"SELECT count(*) FROM '{arq}' WHERE {onde}").fetchone()[0]


def test_saude(api):
    r = api.get("/saude")
    assert r.status_code == 200
    assert r.json()["fotografia"] == {"rr": "2026-12-15"}


def test_atualizar_recarrega_quando_o_manifesto_muda(pacote, tmp_path):
    copia = tmp_path / "publico"
    shutil.copytree(pacote[0], copia)
    d = Dados(copia)
    assert d.manifesto["ufs"]["rr"]["ultima"] == "2026-12-15"
    assert d.atualizar() is False

    coletas = tmp_path / "coletas"
    coletas.mkdir()
    shutil.copy(AMOSTRA, coletas / AMOSTRA.name)
    build.build(coletas, copia)                     # só a primeira fotografia
    assert d.atualizar() is True
    assert d.manifesto["ufs"]["rr"]["ultima"] == "2026-12-08"
    assert d.cursor().execute("SELECT count(*) FROM mudancas").fetchone()[0] == 0


def par_com_mais_area(pacote):
    arq = (pacote[0] / "rr" / "sobreposicoes.parquet").as_posix()
    return duckdb.connect().execute(f"SELECT * FROM '{arq}' ORDER BY area_ha DESC LIMIT 1").fetchone()


def test_imovel_por_codigo(api, pacote):
    alvo = pacote[1]
    r = api.get(f"/imoveis/{alvo}")
    assert r.status_code == 200
    corpo = r.json()
    assert corpo["fotografia"] == {"rr": "2026-12-15"}
    reg = corpo["registros"][0]
    assert reg["status_imovel"] == "SU"
    assert reg["geometry"]["type"] in ("Polygon", "MultiPolygon")
    assert corpo["mudancas"] == [{"data_de": "2026-12-08", "data_para": "2026-12-15", "campo": "status_imovel",
                                  "valor_de": "AT", "valor_para": "SU"}]
    assert api.get("/imoveis/RR-0000000-NAOEXISTE").status_code == 404


def test_imovel_traz_sobreposicoes_dos_dois_lados(api, pacote):
    a, b, ha = par_com_mais_area(pacote)
    assert {"cod_imovel": b, "area_ha": ha} in api.get(f"/imoveis/{a}").json()["sobreposicoes"]
    assert {"cod_imovel": a, "area_ha": ha} in api.get(f"/imoveis/{b}").json()["sobreposicoes"]


def test_listar_filtra_e_pagina(api, pacote):
    n = contar(pacote, "status_imovel = 'AT' AND cod_municipio_ibge = 1400407")
    r = api.get("/imoveis", params={"status": "AT", "municipio": 1400407, "limite": 10, "pagina": 2}).json()
    assert (r["total"], r["pagina"], r["limite"]) == (n, 2, 10)
    assert len(r["imoveis"]) == min(10, max(n - 10, 0))
    assert all(i["status_imovel"] == "AT" and i["cod_municipio_ibge"] == 1400407 for i in r["imoveis"])

    mudou = api.get("/imoveis", params={"mudou_desde": "2026-12-10"}).json()
    assert [i["cod_imovel"] for i in mudou["imoveis"]] == [pacote[1]]

    vazio = api.get("/imoveis", params={"area_min": 1e9}).json()
    assert (vazio["total"], vazio["imoveis"]) == (0, [])
    assert api.get("/imoveis", params={"limite": 1001}).status_code == 422


def test_etag_devolve_304_na_mesma_versao(api):
    r = api.get("/imoveis", params={"limite": 1})
    assert r.headers["cache-control"] == "public, max-age=3600"
    tag = r.headers["etag"]
    assert api.get("/imoveis", params={"limite": 1}, headers={"If-None-Match": tag}).status_code == 304
    assert api.get("/imoveis", params={"limite": 1}, headers={"If-None-Match": '"outra"'}).status_code == 200
    # o proxy do Render entrega o ETag como fraco (W/"..."); a comparação do If-None-Match ignora o W/
    assert api.get("/imoveis", params={"limite": 1}, headers={"If-None-Match": f'"x", W/{tag}'}).status_code == 304


@pytest.mark.parametrize("formato, tipo", [("csv", "text/csv"), ("geojson", "application/geo+json"),
                                           ("parquet", "application/vnd.apache.parquet")])
def test_exportar_recorte(api, pacote, tmp_path, formato, tipo):
    r = api.get("/imoveis", params={"municipio": 1400407, "formato": formato})
    assert r.status_code == 200
    assert r.headers["content-type"].startswith(tipo)
    assert f"imoveis_1400407.{formato}" in r.headers["content-disposition"]
    arq = tmp_path / f"recorte.{formato}"
    arq.write_bytes(r.content)
    leitor = {"csv": f"read_csv('{arq.as_posix()}')", "geojson": f"ST_Read('{arq.as_posix()}')",
              "parquet": f"'{arq.as_posix()}'"}[formato]
    assert build.conectar().execute(f"SELECT count(*) FROM {leitor}").fetchone()[0] \
        == contar(pacote, "cod_municipio_ibge = 1400407")


def test_verificacao_em_lote(api, pacote):
    alvo = pacote[1]
    a, b, ha = par_com_mais_area(pacote)
    r = api.post("/verificacao", json={"codigos": ["RR-0000000-NAOEXISTE", alvo, a]})
    assert r.status_code == 200
    res = r.json()["resultados"]
    assert [x["cod_imovel"] for x in res] == ["RR-0000000-NAOEXISTE", alvo, a]   # ordem de entrada
    assert res[0]["encontrado"] is False and res[0]["sobreposicoes"] == [] and res[0]["ultima_mudanca"] is None
    assert res[1]["encontrado"] is True and res[1]["status_imovel"] == "SU"
    assert res[1]["ultima_mudanca"] == {"data_para": "2026-12-15",
                                        "campos": [{"campo": "status_imovel", "valor_de": "AT", "valor_para": "SU"}]}
    assert {"cod_imovel": b, "area_ha": ha} in res[2]["sobreposicoes"]
    assert api.post("/verificacao", json={"codigos": ["x"] * 1001}).status_code == 422
    assert api.post("/verificacao", json={"codigos": []}).status_code == 422


def test_estatisticas_do_municipio(api, pacote):
    r = api.get("/estatisticas/1400407").json()
    n = contar(pacote, "cod_municipio_ibge = 1400407")
    assert (r["municipio"], r["uf"], r["imoveis"]) == ("Normandia", "RR", n)
    assert sum(r["por_status"].values()) == n and sum(r["por_condicao"].values()) == n
    assert 0 <= r["com_sobreposicao"] <= n
    assert api.get("/estatisticas/9999999").status_code == 404


def test_mudancas_desde(api, pacote):
    r = api.get("/mudancas", params={"desde": "2026-12-01"}).json()
    assert r["total"] == 1 and r["mudancas"][0]["cod_imovel"] == pacote[1]
    assert api.get("/mudancas", params={"desde": "2026-12-16"}).json()["total"] == 0
    assert api.get("/mudancas", params={"desde": "2026-12-01", "campo": "area"}).json()["total"] == 0
    assert api.get("/mudancas").status_code == 422                     # desde é obrigatório


def test_openapi_documenta_todos_os_caminhos(api):
    assert set(api.get("/openapi.json").json()["paths"]) == {
        "/saude", "/imoveis", "/imoveis/{cod_imovel}", "/verificacao", "/estatisticas/{cod_municipio_ibge}",
        "/mudancas"}
    assert api.get("/docs").status_code == 200


def test_temas_e_sobreposicoes_do_sicar(api, pacote):
    alvo = pacote[1]
    for params in ({"tema": "app"}, {"tema": "reserva_legal"}, {"sobreposicao": "area_indigena"},
                   {"sobreposicao": "area_embargada"}):
        assert [i["cod_imovel"] for i in api.get("/imoveis", params=params).json()["imoveis"]] == [alvo]
    assert api.get("/imoveis", params={"tema": "vegetacao_nativa"}).json()["total"] == 0
    assert api.get("/imoveis", params={"sobreposicao": "qualquer"}).status_code == 422

    reg = api.get(f"/imoveis/{alvo}").json()["registros"][0]
    assert reg["area_app_ha"] == pytest.approx(150, rel=0.01)
    assert (reg["situacao_analise"], reg["sobreposicao_area_indigena"]) == ("Em análise", 12.5)

    mun = reg["cod_municipio_ibge"]
    e = api.get(f"/estatisticas/{mun}").json()
    assert e["area_por_tema_ha"]["app"] == pytest.approx(150, rel=0.01)
    assert e["area_por_tema_ha"]["vegetacao_nativa"] == 0
    assert e["imoveis_sobre"] == {"area_indigena": 1, "unidade_conservacao": 0, "quilombo": 0,
                                  "area_embargada": 1, "terras_da_uniao": 0}
