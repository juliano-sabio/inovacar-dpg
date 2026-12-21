"""Gera o pacote estático a partir das fotografias do coletor.

  <saida>/<uf>/imoveis.parquet        última fotografia; ordem Hilbert, coluna bbox
                                      (covering GeoParquet 1.1), zstd
  <saida>/<uf>/sobreposicoes.parquet  pares de imóveis com área em comum > 0
  <saida>/<uf>/mudancas.parquet       diferenças entre fotografias consecutivas
  <saida>/<uf>/temas.parquet          RL, APP, vegetação nativa e área consolidada, um polígono por
                                      imóvel e tema (só se houver temas_<uf>_<data>.parquet)
  <saida>/<uf>/imoveis.pmtiles        só com --tiles (Docker + tippecanoe)
  <saida>/<uf>/temas.pmtiles          idem, uma camada por tema
  <saida>/dicionario.json
  <saida>/manifesto.json
  <saida>/dados.html                  o que foi publicado e como consultar (o portal ocupa index.html)

    python build.py --fotografias ../coletas --saida ../publico [--tiles]
"""
import argparse
import hashlib
import html
import json
import re
import shutil
import subprocess
import tempfile
from datetime import date, datetime, timezone
from pathlib import Path

import duckdb

import dicionario

# SIRGAS 2000 / Brazil Polyconic: área em m² válida para o país todo
AREA_HA = "ST_Area(ST_Transform({g}, 'OGC:CRS84', 'EPSG:5880')) / 1e4"

# o DuckDB 2.0 grava o "geo" 1.0.0, sem covering; gravamos o 1.1.0 à mão
GEO = {"version": "1.1.0", "primary_column": "geometry", "columns": {"geometry": {
    "encoding": "WKB", "geometry_types": ["Polygon", "MultiPolygon"],
    "covering": {"bbox": {k: ["bbox", k] for k in ("xmin", "ymin", "xmax", "ymax")}}}}}


def conectar():
    con = duckdb.connect()
    con.sql("INSTALL spatial; LOAD spatial; SET geometry_always_xy = true")
    return con


TEMAS = ("reserva_legal", "app", "vegetacao_nativa", "area_consolidada")
COLUNA_AREA = {t: f"area_{t.removeprefix('area_')}_ha" for t in TEMAS}
SOBREPOSICOES = ("area_indigena", "unidade_conservacao", "quilombo", "area_embargada", "terras_da_uniao")


def ambiental(con, tematico=None, destino=None):
    """Tabela `ambiental`: uma linha por imóvel com a área de cada tema e os atributos do cadastro.
    tematico = {"temas": parquet, "cadastro": parquet} da coleta temática, ou None (colunas ficam nulas).
    Grava em `destino` os polígonos unidos por imóvel e tema. Devolve o número de imóveis com tema."""
    areas = ", ".join(f"sum(area_ha) FILTER (tema = '{t}') AS {c}" for t, c in COLUNA_AREA.items())
    sob = ", ".join(f"max(sobreposicao_{s}) AS sobreposicao_{s}" for s in SOBREPOSICOES)
    if not tematico:
        con.execute(f"""CREATE OR REPLACE TABLE ambiental AS SELECT NULL::VARCHAR AS cod_imovel,
            {", ".join(f"NULL::DOUBLE AS {c}" for c in COLUNA_AREA.values())}, NULL::VARCHAR AS situacao_analise,
            NULL::VARCHAR AS bioma, NULL::DOUBLE AS modulos_rurais,
            {", ".join(f"NULL::DOUBLE AS sobreposicao_{s}" for s in SOBREPOSICOES)} LIMIT 0""")
        return 0
    # As camadas de um tema se sobrepõem (APP de rio e de nascente, por exemplo): unir antes de medir.
    con.execute(f"""CREATE OR REPLACE TABLE tema AS
        SELECT cod_imovel, tema,
               ST_CollectionExtract(ST_MakeValid(ST_Union_Agg(
                   -- 39 polígonos de RR (10/12/2026) derrubam o ST_MakeValid; ST_Buffer(g, 0) os corrige
                   ST_CollectionExtract(coalesce(TRY(ST_MakeValid(geometry)), ST_Buffer(geometry, 0)), 3))), 3)
               AS geometry
        FROM '{tematico["temas"].as_posix()}' WHERE geometry IS NOT NULL GROUP BY ALL""")
    con.execute(f"""CREATE OR REPLACE TABLE ambiental AS
        WITH a AS (SELECT cod_imovel, {areas}
                   FROM (SELECT cod_imovel, tema, {AREA_HA.format(g='geometry')} AS area_ha FROM tema)
                   GROUP BY cod_imovel),
             c AS (SELECT cod_imovel, any_value(situacao_analise) AS situacao_analise,
                          any_value(bioma) AS bioma, max(modulos_rurais) AS modulos_rurais, {sob}
                   FROM '{tematico["cadastro"].as_posix()}' GROUP BY cod_imovel)
        SELECT * FROM a FULL JOIN c USING (cod_imovel)""")
    con.execute(f"""COPY (SELECT * FROM tema ORDER BY tema, cod_imovel)
        TO '{destino.as_posix()}' (FORMAT PARQUET, COMPRESSION ZSTD)""")
    return con.execute("SELECT count(DISTINCT cod_imovel) FROM tema").fetchone()[0]


def imoveis(con, fotografia, destino):
    """Carrega a fotografia na tabela `imovel`, junta a tabela `ambiental` e grava pronta para
    leitura remota. Devolve quantas geometrias inválidas foram corrigidas."""
    if not con.execute("SELECT count(*) FROM duckdb_tables() WHERE table_name = 'ambiental'").fetchone()[0]:
        ambiental(con)
    con.execute(f"""CREATE OR REPLACE TABLE imovel AS
        SELECT f.* EXCLUDE geometry,
               ST_CollectionExtract(ST_MakeValid(f.geometry), 3) AS geometry,
               coalesce(NOT ST_IsValid(f.geometry), false) AS geometria_corrigida,
               a.* EXCLUDE cod_imovel
        FROM '{fotografia.as_posix()}' f LEFT JOIN ambiental a USING (cod_imovel)""")
    con.execute(f"""COPY (
        SELECT *, {{'xmin': ST_XMin(geometry), 'ymin': ST_YMin(geometry),
                    'xmax': ST_XMax(geometry), 'ymax': ST_YMax(geometry)}} AS bbox
        FROM imovel
        ORDER BY ST_Hilbert(geometry, (SELECT ST_Extent(ST_Extent_Agg(geometry)) FROM imovel))
    ) TO '{destino.as_posix()}' (FORMAT PARQUET, COMPRESSION ZSTD, ROW_GROUP_SIZE 2048,
         GEOPARQUET_VERSION 'NONE', KV_METADATA {{geo: '{json.dumps(GEO)}'}})""")
    return con.execute("SELECT count(*) FILTER (geometria_corrigida) FROM imovel").fetchone()[0]


def sobreposicoes(con, destino):
    """Pares (a < b) de imóveis da tabela `imovel` com área em comum > 0. Devolve o número de pares."""
    con.execute("""CREATE OR REPLACE TABLE ids AS
        SELECT row_number() OVER () AS id, cod_imovel, geometry FROM imovel WHERE geometry IS NOT NULL""")
    # Só ST_Intersects no ON: qualquer outra condição tira a junção do índice espacial
    # (348 s contra 1,7 s em RR, medido em 07/12/2026). O filtro vem depois.
    con.execute("""CREATE OR REPLACE TABLE par AS
        SELECT a.id AS ia, b.id AS ib FROM ids a JOIN ids b ON ST_Intersects(a.geometry, b.geometry)""")
    con.execute(f"""CREATE OR REPLACE TABLE sobreposicao AS
        SELECT * FROM (
            SELECT least(a.cod_imovel, b.cod_imovel) AS cod_imovel_a,
                   greatest(a.cod_imovel, b.cod_imovel) AS cod_imovel_b,
                   {AREA_HA.format(g='ST_Intersection(a.geometry, b.geometry)')} AS area_ha
            FROM par JOIN ids a ON a.id = par.ia JOIN ids b ON b.id = par.ib
            WHERE par.ia < par.ib)
        WHERE area_ha > 0""")
    con.execute(f"""COPY (SELECT * FROM sobreposicao ORDER BY cod_imovel_a, cod_imovel_b)
        TO '{destino.as_posix()}' (FORMAT PARQUET, COMPRESSION ZSTD)""")
    return con.execute("SELECT count(*) FROM sobreposicao").fetchone()[0]


def mudancas(con, fotos, destino):
    """fotos: [(data, caminho)] em ordem de data. Compara cada par consecutivo e devolve o
    número de mudanças. Chave: cod_imovel. Códigos repetidos em qualquer das duas fotografias
    são comparados como conjunto de registros (campo `registros_repetidos`)."""
    con.execute("""CREATE OR REPLACE TABLE mudanca (cod_imovel VARCHAR, data_de DATE, data_para DATE,
                   campo VARCHAR, valor_de VARCHAR, valor_para VARCHAR)""")
    for (d0, f0), (d1, f1) in zip(fotos, fotos[1:]):
        for nome, f in (("a", f0), ("b", f1)):
            con.execute(f"""CREATE OR REPLACE TABLE {nome} AS
                SELECT cod_imovel, status_imovel, condicao, CAST(area AS VARCHAR) AS area,
                       md5(ST_AsWKB(geometry)) AS geometria
                FROM '{f.as_posix()}'""")
        datas = f"DATE '{d0}', DATE '{d1}'"
        con.execute(f"""INSERT INTO mudanca
            WITH rep AS (SELECT cod_imovel FROM a GROUP BY 1 HAVING count(*) > 1
                         UNION SELECT cod_imovel FROM b GROUP BY 1 HAVING count(*) > 1),
                 ua AS (FROM a ANTI JOIN rep USING (cod_imovel)),
                 ub AS (FROM b ANTI JOIN rep USING (cod_imovel)),
                 la AS (FROM ua UNPIVOT INCLUDE NULLS
                        (valor FOR campo IN (status_imovel, condicao, area, geometria))),
                 lb AS (FROM ub UNPIVOT INCLUDE NULLS
                        (valor FOR campo IN (status_imovel, condicao, area, geometria))),
                 hashes AS (SELECT lado, cod_imovel,
                                   string_agg(md5(concat_ws('|', status_imovel, condicao, area, geometria)), ','
                                              ORDER BY md5(concat_ws('|', status_imovel, condicao, area, geometria))) AS h
                            FROM (SELECT 'a' AS lado, * FROM a UNION ALL SELECT 'b', * FROM b)
                            SEMI JOIN rep USING (cod_imovel) GROUP BY ALL)
            SELECT cod_imovel, {datas}, 'entrada', NULL, NULL FROM ub ANTI JOIN ua USING (cod_imovel)
            UNION ALL
            SELECT cod_imovel, {datas}, 'saida', NULL, NULL FROM ua ANTI JOIN ub USING (cod_imovel)
            UNION ALL
            SELECT cod_imovel, {datas}, campo,
                   CASE WHEN campo <> 'geometria' THEN la.valor END,
                   CASE WHEN campo <> 'geometria' THEN lb.valor END
            FROM la JOIN lb USING (cod_imovel, campo) WHERE la.valor IS DISTINCT FROM lb.valor
            UNION ALL
            SELECT cod_imovel, {datas}, 'registros_repetidos', NULL, NULL
            FROM rep LEFT JOIN (FROM hashes WHERE lado = 'a') ha USING (cod_imovel)
                     LEFT JOIN (FROM hashes WHERE lado = 'b') hb USING (cod_imovel)
            WHERE ha.h IS DISTINCT FROM hb.h""")
    con.execute(f"""COPY (SELECT * FROM mudanca ORDER BY data_para, cod_imovel, campo)
        TO '{destino.as_posix()}' (FORMAT PARQUET, COMPRESSION ZSTD)""")
    return con.execute("SELECT count(*) FROM mudanca").fetchone()[0]


NOME = re.compile(r"fotografia_([a-z]{2})_(\d{4}-\d{2}-\d{2})\.parquet$")
NOME_TEMATICO = re.compile(r"(temas|cadastro)_([a-z]{2})_(\d{4}-\d{2}-\d{2})\.parquet$")


def tematicos(pasta, uf):
    """A coleta temática mais recente da UF com os dois arquivos: (data, {"temas", "cadastro"}) ou None."""
    por_data = {}
    for p in pasta.glob(f"*_{uf}_*.parquet"):
        if (m := NOME_TEMATICO.search(p.name)) and m[2] == uf:
            por_data.setdefault(m[3], {})[m[1]] = p
    completas = sorted(d for d, v in por_data.items() if len(v) == 2)
    return (completas[-1], por_data[completas[-1]]) if completas else None


def fotografias(pasta):
    """{uf: [(data, caminho)]} em ordem de data."""
    por_uf = {}
    for p in sorted(pasta.glob("fotografia_*.parquet")):
        if m := NOME.search(p.name):
            por_uf.setdefault(m[1], []).append((date.fromisoformat(m[2]), p))
    return por_uf


def medir(con):
    """Valores reais e divergências da fotografia carregada na tabela `imovel`."""
    def contagem(col):
        return dict(con.execute(f"SELECT {col}, count(*) FROM imovel GROUP BY 1 ORDER BY 2 DESC").fetchall())

    rep, prefixo, invalidas, area = con.execute(f"""SELECT
        count(*) - count(DISTINCT cod_imovel),
        count(*) FILTER (split_part(cod_imovel, '-', 2) <> CAST(cod_municipio_ibge AS VARCHAR)),
        count(*) FILTER (geometria_corrigida),
        count(*) FILTER (abs({AREA_HA.format(g='geometry')} - area) > 0.05 * area)
        FROM imovel""").fetchone()
    return {
        "status_imovel": contagem("status_imovel"),
        "condicao": contagem("condicao"),
        "tipo_imovel": contagem("tipo_imovel"),
        "divergencias": [
            {"chave": "cod_imovel_repetido", "imoveis": rep,
             "descricao": "Linhas a mais com cod_imovel que já apareceu. Mantidas como vieram."},
            {"chave": "municipio_do_codigo_diferente", "imoveis": prefixo,
             "descricao": "O município embutido em cod_imovel difere de cod_municipio_ibge. Mantido como veio."},
            {"chave": "geometria_invalida_corrigida", "imoveis": invalidas,
             "descricao": "Geometria inválida no Sicar, corrigida com ST_MakeValid (coluna geometria_corrigida)."},
            {"chave": "area_declarada_diverge_5pct", "imoveis": area,
             "descricao": "area declarada difere mais de 5% da área calculada da geometria em EPSG:5880."},
        ],
    }


def pmtiles(con, destino):
    """Tiles da tabela `imovel`."""
    tippecanoe(con, {"imoveis": """
        SELECT i.cod_imovel, i.status_imovel, i.condicao, i.area,
               coalesce(n.n, 0) AS n_sobreposicoes, i.geometry
        FROM imovel i LEFT JOIN (
            SELECT cod, count(*) AS n FROM (SELECT cod_imovel_a AS cod FROM sobreposicao
                                            UNION ALL SELECT cod_imovel_b FROM sobreposicao)
            GROUP BY cod) n ON n.cod = i.cod_imovel"""}, destino)


def pmtiles_temas(con, destino):
    """Tiles da tabela `tema`, uma camada por tema."""
    tippecanoe(con, {t: f"SELECT cod_imovel, geometry FROM tema WHERE tema = '{t}'" for t in TEMAS}, destino)


def tippecanoe(con, camadas, destino):
    """{camada: SELECT com geometry} -> PMTiles via tippecanoe: o instalado, se houver (docker-compose),
    senão em container."""
    nativo = shutil.which("tippecanoe")
    if not nativo:
        imagem = "inovacar-tippecanoe"
        pasta_dockerfile = Path(__file__).parent
        subprocess.run(["docker", "build", "-q", "-t", imagem, "-f",
                        str(pasta_dockerfile / "tippecanoe.Dockerfile"), str(pasta_dockerfile)], check=True)
    with tempfile.TemporaryDirectory() as tmp:
        entradas = []
        for nome, sql in camadas.items():
            con.execute(f"""COPY ({sql}) TO '{(Path(tmp) / f"{nome}.geojsonl").as_posix()}'
                            WITH (FORMAT GDAL, DRIVER 'GeoJSONSeq')""")
            entradas += ["-L", f"{nome}:{nome}.geojsonl"]   # sem -L o nome da camada leva a extensão
        opcoes = ["-z12", "--drop-densest-as-needed", "--extend-zooms-if-still-dropping", "--force"]
        if nativo:
            subprocess.run([nativo, "-o", "saida.pmtiles", *opcoes, *entradas], cwd=tmp, check=True)
        else:
            subprocess.run(["docker", "run", "--rm", "-v", f"{Path(tmp).resolve()}:/tiles", "-w", "/tiles",
                            imagem, "tippecanoe", "-o", "saida.pmtiles", *opcoes, *entradas], check=True)
        destino.write_bytes((Path(tmp) / "saida.pmtiles").read_bytes())


PAGES = "https://juliano-sabio.github.io/inovacar-dpg"
REPO = "https://github.com/juliano-sabio/inovacar-dpg"


def tamanho(b):
    return f"{b / 1e6:.1f} MB" if b >= 1e6 else f"{b / 1e3:.1f} kB"


def pagina(manifesto, dic):
    """dados.html (o portal ocupa index.html): o que foi publicado, de quando, e como consultar."""
    e = html.escape
    arqs = manifesto["arquivos"]
    partes = [f"""<!DOCTYPE html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Dados do CAR em arquivos abertos</title>
<style>
:root {{ color-scheme: light dark; }}
body {{ font: 16px/1.5 system-ui, sans-serif; max-width: 52rem; margin: 2rem auto; padding: 0 1rem; }}
table {{ border-collapse: collapse; }}
th, td {{ padding: .25rem 1rem .25rem 0; text-align: left; vertical-align: top; }}
pre {{ overflow-x: auto; }}
</style>
</head>
<body>
<h1>Dados do CAR em arquivos abertos</h1>
<p>Fotografias semanais da camada pública de imóveis do Sicar
(<a href="{e(dic['fonte']['wfs'])}">WFS</a>), publicadas como arquivos estáticos.
Gerado em {e(manifesto['gerado_em'])}. Código: <a href="{REPO}">{REPO}</a>.</p>
"""]
    for uf, m in manifesto["ufs"].items():
        partes.append(f"""<h2>{e(uf.upper())}: fotografia de {e(m['ultima'])}</h2>
<table>
<tr><th>Imóveis</th><td>{m['imoveis']}</td></tr>
<tr><th>Pares com sobreposição</th><td>{m['sobreposicoes']}</td></tr>
<tr><th>Mudanças registradas</th><td>{m['mudancas']}</td></tr>
<tr><th>Geometrias corrigidas</th><td>{m['geometrias_corrigidas']}</td></tr>
<tr><th>Fotografias</th><td>{', '.join(e(f['data']) for f in m['fotografias'])}</td></tr>
</table>
<ul>
""")
        for nome, info in arqs.items():
            if nome.startswith(f"{uf}/"):
                desc = dic["arquivos"].get(nome.split("/", 1)[1], "")
                partes.append(f'<li><a href="{e(nome)}">{e(nome)}</a> ({tamanho(info["bytes"])}): {e(desc)}</li>\n')
        partes.append("</ul>\n<p>Divergências encontradas na fonte, mantidas como vieram:</p>\n<ul>\n")
        for d in dic["por_uf"][uf]["divergencias"]:
            partes.append(f"<li>{d['imoveis']} imóveis: {e(d['descricao'])}</li>\n")
        partes.append("</ul>\n")
    # as coordenadas do exemplo são de Boa Vista
    uf = "rr" if "rr" in manifesto["ufs"] else next(iter(manifesto["ufs"]))
    partes.append(f"""<h2>Consultar sem baixar o arquivo inteiro</h2>
<p>Os arquivos aceitam leitura por partes (HTTP Range). No DuckDB:</p>
<pre><code>INSTALL httpfs; LOAD httpfs; INSTALL spatial; LOAD spatial;
SELECT cod_imovel, status_imovel, condicao, area
FROM '{PAGES}/{e(uf)}/imoveis.parquet'
WHERE bbox.xmin &gt; -60.8 AND bbox.xmax &lt; -60.6 AND bbox.ymin &gt; 2.7 AND bbox.ymax &lt; 2.9;</code></pre>
<p>Também abrem no QGIS, no R (arrow, sfarrow) e no Python (pandas, geopandas).</p>
<h2>Campos de imoveis.parquet</h2>
<table>
""")
    for campo, desc in dic["campos"].items():
        partes.append(f"<tr><td><code>{e(campo)}</code></td><td>{e(desc)}</td></tr>\n")
    partes.append(f"""</table>
<p>Dicionário completo, com os valores reais de cada campo: <a href="dicionario.json">dicionario.json</a> ({tamanho(arqs['dicionario.json']['bytes'])}).
Contagens e sha256 de cada arquivo: <a href="manifesto.json">manifesto.json</a>.</p>
</body>
</html>
""")
    return "".join(partes)


def sha256(p):
    return hashlib.sha256(p.read_bytes()).hexdigest()


def build(pasta, saida, tiles=False):
    por_uf = fotografias(pasta)
    if not por_uf:
        raise SystemExit(f"nenhuma fotografia_<uf>_<aaaa-mm-dd>.parquet em {pasta}")
    con = conectar()
    dic = {"fonte": dicionario.FONTE, "campos": dicionario.CAMPOS, "arquivos": dicionario.ARQUIVOS,
           "download_publico": dicionario.DOWNLOAD_PUBLICO, "por_uf": {}}
    manifesto = {"gerado_em": datetime.now(timezone.utc).isoformat(timespec="seconds"),
                 "fonte": dicionario.FONTE["wfs"], "ufs": {}}
    for uf, fotos in por_uf.items():
        d = saida / uf
        d.mkdir(parents=True, exist_ok=True)
        tem = tematicos(pasta, uf)
        n_temas = ambiental(con, tem and tem[1], d / "temas.parquet")
        corrigidas = imoveis(con, fotos[-1][1], d / "imoveis.parquet")
        n_sob = sobreposicoes(con, d / "sobreposicoes.parquet")
        n_mud = mudancas(con, fotos, d / "mudancas.parquet")
        dic["por_uf"][uf] = medir(con)
        if tiles:
            pmtiles(con, d / "imoveis.pmtiles")
            if tem:
                pmtiles_temas(con, d / "temas.pmtiles")
        manifesto["ufs"][uf] = {
            "fotografias": [{"data": data.isoformat(), "release": f"fotografia-{uf}-{data}",
                             "imoveis": con.execute(f"SELECT count(*) FROM '{f.as_posix()}'").fetchone()[0],
                             "sha256": sha256(f)} for data, f in fotos],
            "ultima": fotos[-1][0].isoformat(),
            "imoveis": con.execute("SELECT count(*) FROM imovel").fetchone()[0],
            "geometrias_corrigidas": corrigidas, "sobreposicoes": n_sob, "mudancas": n_mud,
            "temas": tem and {"data": tem[0], "release": f"fotografia-{uf}-{tem[0]}", "imoveis": n_temas},
        }
    (saida / "dicionario.json").write_text(json.dumps(dic, ensure_ascii=False, indent=2), encoding="utf-8")
    manifesto["arquivos"] = {p.relative_to(saida).as_posix(): {"bytes": p.stat().st_size, "sha256": sha256(p)}
                             for p in sorted(saida.rglob("*")) if p.is_file() and p.name != "manifesto.json"}
    (saida / "manifesto.json").write_text(json.dumps(manifesto, ensure_ascii=False, indent=2), encoding="utf-8")
    (saida / "dados.html").write_text(pagina(manifesto, dic), encoding="utf-8")
    for uf, m in manifesto["ufs"].items():
        print(f"{uf}: {m['imoveis']} imóveis, {m['sobreposicoes']} sobreposições, {m['mudancas']} mudanças, "
              f"{len(m['fotografias'])} fotografias -> {saida / uf}")


if __name__ == "__main__":
    raiz = Path(__file__).parent.parent
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--fotografias", type=Path, default=raiz / "coletas")
    p.add_argument("--saida", type=Path, default=raiz / "publico")
    p.add_argument("--tiles", action="store_true", help="gera <uf>/imoveis.pmtiles via Docker + tippecanoe")
    a = p.parse_args()
    build(a.fotografias, a.saida, a.tiles)
