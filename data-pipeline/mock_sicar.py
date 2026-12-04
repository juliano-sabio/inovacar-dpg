"""Gera um recorte SINTÉTICO de Roraima no formato do download público do SICAR
(shapefiles AREA_IMOVEL, APP, RESERVA_LEGAL, VEGETACAO_NATIVA, AREA_CONSOLIDADA).

Os dados são falsos; só os municípios e códigos IBGE são reais. O build.py
lê esta pasta do mesmo jeito que lê o download real.

    python mock_sicar.py --saida ../sample-data/raw/RR --por-municipio 300
"""
import argparse
import math
import random
from pathlib import Path

import duckdb

# código IBGE, nome, centro aproximado (lat, lon)
MUNICIPIOS = [
    ("1400100", "Boa Vista", 2.82, -60.67),
    ("1400050", "Alto Alegre", 2.99, -61.31),
    ("1400308", "Mucajaí", 2.44, -60.91),
    ("1400209", "Caracaraí", 1.82, -61.13),
    ("1400175", "Cantá", 2.61, -60.60),
    ("1400472", "Rorainópolis", 0.94, -60.42),
]
STATUS = [("AT", 0.70), ("PE", 0.20), ("SU", 0.05), ("CA", 0.05)]
TIPOS = [("IRU", 0.90), ("AST", 0.07), ("PCT", 0.03)]
CONDICAO = {
    "AT": ["Aguardando análise", "Em análise", "Analisado, em conformidade com a Lei 12.651/2012"],
    "PE": ["Pendente de retificação", "Aguardando atendimento a notificação"],
    "SU": ["Suspenso por decisão administrativa"],
    "CA": ["Cancelado por decisão administrativa"],
}
MODULO_FISCAL_HA = 80  # aproximação para RR
CELULA = 0.03  # grade de ~3,3 km para os imóveis não se empilharem
M_POR_GRAU = 111_320


def escolher(rng, pares):
    return rng.choices([v for v, _ in pares], [p for _, p in pares])[0]


def retangulo(x0, y0, x1, y1):
    return f"POLYGON(({x0} {y0},{x1} {y0},{x1} {y1},{x0} {y1},{x0} {y0}))"


def area_ha(x0, y0, x1, y1):
    lat = math.radians((y0 + y1) / 2)
    return round((x1 - x0) * M_POR_GRAU * math.cos(lat) * (y1 - y0) * M_POR_GRAU / 10_000, 4)


def gerar(por_municipio, seed=42):
    rng = random.Random(seed)
    imoveis, temas = [], []
    for ibge, nome, lat, lon in MUNICIPIOS:
        lado = math.ceil(math.sqrt(por_municipio))
        celulas = rng.sample(range(lado * lado), por_municipio)
        for i, cel in enumerate(celulas):
            cx = lon + (cel % lado - lado / 2) * CELULA
            cy = lat + (cel // lado - lado / 2) * CELULA
            alvo = min(max(rng.lognormvariate(4.5, 1.1), 5), 1000)  # ha
            lado_m = math.sqrt(alvo * 10_000)
            razao = rng.uniform(0.6, 1.6)
            w = min(lado_m * razao / M_POR_GRAU, CELULA * 0.9)
            h = min(lado_m / razao / M_POR_GRAU, CELULA * 0.9)
            x0 = cx + rng.uniform(0, CELULA - w)
            y0 = cy + rng.uniform(0, CELULA - h)
            if i % 20 == 19:  # ~5% começam dentro do imóvel anterior: sobreposição real para detectar
                x0, y0 = (ant[0] + ant[2]) / 2, (ant[1] + ant[3]) / 2
            x1, y1 = x0 + w, y0 + h
            ant = (x0, y0, x1, y1)
            status = escolher(rng, STATUS)
            cod = f"RR-{ibge}-{rng.getrandbits(128):032X}"
            area = area_ha(x0, y0, x1, y1)
            imoveis.append((cod, "RR", nome, area, status, escolher(rng, TIPOS),
                            rng.choice(CONDICAO[status]), round(area / MODULO_FISCAL_HA, 2),
                            retangulo(x0, y0, x1, y1)))
            # faixas no sentido oeste→leste: APP (beira de rio), consolidada, vegetação nativa;
            # a reserva legal fica sobre a vegetação, como no mundo real
            f_app = rng.uniform(0.04, 0.10)
            f_veg = rng.uniform(0.10, 0.85)
            f_rl = rng.uniform(0.20, 0.80)
            xa = x0 + w * f_app
            xv = max(x1 - w * f_veg, xa)
            faixas = {
                "APP": (x0, xa),
                "AREA_CONSOLIDADA": (xa, xv),
                "VEGETACAO_NATIVA": (xv, x1),
                "RESERVA_LEGAL": (x1 - w * f_rl, x1),
            }
            for tema, (a, b) in faixas.items():
                if b - a > 1e-9:
                    temas.append((tema, cod, tema, area_ha(a, y0, b, y1), retangulo(a, y0, b, y1)))
    return imoveis, temas


def escrever(saida: Path, imoveis, temas):
    saida.mkdir(parents=True, exist_ok=True)
    con = duckdb.connect()
    con.sql("INSTALL spatial; LOAD spatial; SET geometry_always_xy = true")
    con.execute("""CREATE TABLE imovel(cod_imovel VARCHAR, cod_estado VARCHAR, nom_munici VARCHAR,
        num_area DOUBLE, ind_status VARCHAR, ind_tipo VARCHAR, des_condic VARCHAR,
        mod_fiscal DOUBLE, wkt VARCHAR)""")
    con.executemany("INSERT INTO imovel VALUES (?,?,?,?,?,?,?,?,?)", imoveis)
    con.execute("CREATE TABLE tema(camada VARCHAR, cod_imovel VARCHAR, nom_tema VARCHAR, num_area DOUBLE, wkt VARCHAR)")
    con.executemany("INSERT INTO tema VALUES (?,?,?,?,?)", temas)

    def shp(sql, nome):
        destino = (saida / f"{nome}.shp").as_posix()
        con.sql(f"COPY ({sql}) TO '{destino}' WITH (FORMAT GDAL, DRIVER 'ESRI Shapefile', SRS 'EPSG:4674')")

    shp("SELECT * EXCLUDE wkt, ST_GeomFromText(wkt) AS geom FROM imovel", "AREA_IMOVEL")
    for camada in ("APP", "RESERVA_LEGAL", "VEGETACAO_NATIVA", "AREA_CONSOLIDADA"):
        shp(f"SELECT cod_imovel, nom_tema, num_area, ST_GeomFromText(wkt) AS geom FROM tema WHERE camada = '{camada}'", camada)


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--saida", type=Path, default=Path(__file__).parent.parent / "sample-data" / "raw" / "RR")
    p.add_argument("--por-municipio", type=int, default=300)
    p.add_argument("--seed", type=int, default=42)
    a = p.parse_args()
    imoveis, temas = gerar(a.por_municipio, a.seed)
    escrever(a.saida, imoveis, temas)
    print(f"{len(imoveis)} imóveis, {len(temas)} polígonos temáticos -> {a.saida}")
