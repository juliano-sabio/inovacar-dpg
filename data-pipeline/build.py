"""Converte shapefiles do SICAR (download real ou mock_sicar.py) em:

  data/imoveis/uf=XX/cod_municipio=NNNNNNN/*.parquet   GeoParquet, 1 linha por imóvel,
                                                       com áreas por tema e sobreposições
  data/camadas/uf=XX/cod_municipio=NNNNNNN/*.parquet   GeoParquet, polígonos temáticos
  data/tiles/*.geojsonl                                entrada do tippecanoe (--tiles gera o .pmtiles)

    python build.py --raw ../sample-data/raw --saida ../data [--tiles]
"""
import argparse
import shutil
import subprocess
from pathlib import Path

import duckdb

TEMAS = {  # camada do SICAR -> coluna de área no imóvel
    "APP": "app_ha",
    "RESERVA_LEGAL": "reserva_legal_ha",
    "VEGETACAO_NATIVA": "vegetacao_nativa_ha",
    "AREA_CONSOLIDADA": "area_consolidada_ha",
}
STATUS = {"AT": "Ativo", "PE": "Pendente", "SU": "Suspenso", "CA": "Cancelado"}


def shapefiles(raw: Path, camada: str):
    """Download do SICAR vem um zip por município; aceita pasta plana ou aninhada."""
    return sorted(p for p in raw.rglob("*.shp") if p.stem.upper() == camada)


def union(arquivos, colunas):
    return " UNION ALL ".join(f"SELECT {colunas} FROM ST_Read('{p.as_posix()}')" for p in arquivos)


def build(raw: Path, saida: Path, tiles: bool = False):
    imoveis_shp = shapefiles(raw, "AREA_IMOVEL")
    if not imoveis_shp:
        raise SystemExit(f"nenhum AREA_IMOVEL.shp em {raw}")
    con = duckdb.connect()
    con.sql("INSTALL spatial; LOAD spatial; SET geometry_always_xy = true")

    status_case = " ".join(f"WHEN '{k}' THEN '{v}'" for k, v in STATUS.items())
    con.sql(f"""CREATE TABLE imovel AS
        SELECT cod_imovel,
               cod_estado AS uf,
               split_part(cod_imovel, '-', 2) AS cod_municipio,  -- RR-1400100-<hash>
               nom_munici AS municipio,
               CASE ind_status {status_case} ELSE ind_status END AS status,
               ind_tipo AS tipo,
               des_condic AS condicao,
               mod_fiscal AS modulos_fiscais,
               num_area AS area_ha,
               ST_MakeValid(geom) AS geometry
        FROM ({union(imoveis_shp, '*')})""")

    partes = [union(arqs, f"cod_imovel, '{c}' AS tema, num_area AS area_ha, ST_MakeValid(geom) AS geometry")
              for c in TEMAS if (arqs := shapefiles(raw, c))]
    con.sql(f"""CREATE TABLE camada AS
        SELECT t.*, i.uf, i.cod_municipio FROM ({' UNION ALL '.join(partes)}) t
        JOIN imovel i USING (cod_imovel)""")

    # sobreposição = interior em comum (vizinhos que só encostam não contam)
    con.sql("""CREATE TABLE sobre AS
        SELECT a.cod_imovel, list(b.cod_imovel ORDER BY b.cod_imovel) AS sobreposicoes
        FROM imovel a JOIN imovel b
          ON a.cod_imovel <> b.cod_imovel AND ST_Intersects(a.geometry, b.geometry)
        WHERE NOT ST_Touches(a.geometry, b.geometry)
        GROUP BY a.cod_imovel""")

    somas = ", ".join(f"round(sum(area_ha) FILTER (tema = '{t}'), 4) AS {col}" for t, col in TEMAS.items())
    cols = ", ".join(f"coalesce(t.{c}, 0) AS {c}" for c in TEMAS.values())
    con.sql(f"""CREATE TABLE final AS
        SELECT i.* EXCLUDE geometry, {cols},
               coalesce(s.sobreposicoes, []::VARCHAR[]) AS sobreposicoes,
               i.geometry
        FROM imovel i
        LEFT JOIN (SELECT cod_imovel, {somas} FROM camada GROUP BY cod_imovel) t USING (cod_imovel)
        LEFT JOIN sobre s USING (cod_imovel)""")

    for tabela, pasta in (("final", "imoveis"), ("camada", "camadas")):
        destino = saida / pasta
        shutil.rmtree(destino, ignore_errors=True)
        saida.mkdir(parents=True, exist_ok=True)
        # ordenar por código deixa as estatísticas min/max do Parquet filtrarem a busca por cod_imovel
        con.sql(f"""COPY (SELECT * FROM {tabela} ORDER BY cod_imovel)
            TO '{destino.as_posix()}' (FORMAT PARQUET, COMPRESSION ZSTD, PARTITION_BY (uf, cod_municipio))""")

    pasta_tiles = saida / "tiles"
    pasta_tiles.mkdir(parents=True, exist_ok=True)
    for tabela, nome, cols in (("final", "imoveis", "cod_imovel, status, area_ha, len(sobreposicoes) AS n_sobreposicoes"),
                               ("camada", "camadas", "cod_imovel, tema")):
        arq = pasta_tiles / f"{nome}.geojsonl"
        arq.unlink(missing_ok=True)
        con.sql(f"COPY (SELECT {cols}, geometry FROM {tabela}) TO '{arq.as_posix()}' "
                "WITH (FORMAT GDAL, DRIVER 'GeoJSONSeq')")

    n_imoveis, n_camadas, n_sobre = con.execute(
        "SELECT (SELECT count(*) FROM final), (SELECT count(*) FROM camada), "
        "(SELECT count(*) FROM final WHERE len(sobreposicoes) > 0)").fetchone()
    print(f"{n_imoveis} imóveis ({n_sobre} com sobreposição), {n_camadas} polígonos temáticos -> {saida}")

    if tiles:
        gerar_pmtiles(pasta_tiles)


def gerar_pmtiles(pasta: Path):
    # tippecanoe não tem build nativo para Windows: roda em container (Dockerfile ao lado)
    imagem = "inovacar-tippecanoe"
    subprocess.run(["docker", "build", "-q", "-t", imagem, "-f",
                    str(Path(__file__).parent / "tippecanoe.Dockerfile"), str(Path(__file__).parent)], check=True)
    subprocess.run(["docker", "run", "--rm", "-v", f"{pasta.resolve()}:/tiles", imagem,
                    "tippecanoe", "-o", "/tiles/car.pmtiles", "--force", "-zg", "--drop-densest-as-needed",
                    "--extend-zooms-if-still-dropping",
                    "-L", "imoveis:/tiles/imoveis.geojsonl", "-L", "camadas:/tiles/camadas.geojsonl"], check=True)
    print(f"PMTiles -> {pasta / 'car.pmtiles'}")


if __name__ == "__main__":
    raiz = Path(__file__).parent.parent
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--raw", type=Path, default=raiz / "sample-data" / "raw")
    p.add_argument("--saida", type=Path, default=raiz / "data")
    p.add_argument("--tiles", action="store_true", help="gera data/tiles/car.pmtiles via Docker + tippecanoe")
    a = p.parse_args()
    build(a.raw, a.saida, a.tiles)
