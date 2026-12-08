"""Coleta uma fotografia completa dos imóveis do CAR de uma UF no WFS público do Sicar.

Uma chamada por vez, com pausa entre chamadas e teto de chamadas. Para no primeiro
401/403/429 sem tentar de novo. A fotografia só é gravada se o número de feições
distintas bater com o numberMatched anunciado pelo WFS.

    python coletar.py --uf rr --saida ../coletas
"""
import argparse
from http.client import IncompleteRead
import json
import re
import ssl
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

import duckdb

WFS = "https://geoserver.car.gov.br/geoserver/sicar/wfs"
USER_AGENT = "inovacar-dpg-coletor/0.1 (+https://github.com/juliano-sabio/inovacar-dpg)"
POR_PAGINA = 1000
# O Sicar só oferece AES256-GCM-SHA384 (troca de chave RSA), que o Python tira do padrão.
# Certificado e hostname continuam verificados.
_TLS = ssl.create_default_context()
_TLS.set_ciphers("DEFAULT:AES256-GCM-SHA384")


class FonteBloqueada(Exception):
    """O Sicar recusou o acesso: parar e não insistir."""


class ColetaIncompleta(Exception):
    """A fotografia não pode ser publicada como completa."""


def http(url):
    req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
    try:
        with urllib.request.urlopen(req, timeout=300, context=_TLS) as r:
            return r.status, r.read()
    except urllib.error.HTTPError as e:
        return e.code, e.read()
    except (TimeoutError, ConnectionError, IncompleteRead, urllib.error.URLError) as e:
        return 0, repr(e).encode()   # 0 = falha passageira de rede


def _url(uf, **extra):
    q = {"service": "WFS", "version": "2.0.0", "request": "GetFeature",
         "typeNames": f"sicar:sicar_imoveis_{uf.lower()}", **extra}
    return f"{WFS}?{urllib.parse.urlencode(q)}"


def _chamar(transporte, url, dormir=time.sleep, tentativas=3, espera=60):
    """Bloqueio para na hora; rede caída ou 5xx tenta de novo até `tentativas` vezes."""
    for t in range(1, tentativas + 1):
        status, corpo = transporte(url)
        if status in (401, 403, 429) or b"Acesso negado" in corpo[:2000]:
            raise FonteBloqueada(f"HTTP {status} em {url}")
        if status == 0 or status >= 500:
            print(f"falha passageira (tentativa {t}/{tentativas}): {status} {corpo[:200]!r}", flush=True)
            if t < tentativas:
                dormir(espera)
            continue
        if status >= 400:
            raise ColetaIncompleta(f"HTTP {status} em {url}")
        return corpo
    raise ColetaIncompleta(f"{tentativas} tentativas falharam em {url}")


def contar(uf, transporte=http):
    corpo = _chamar(transporte, _url(uf, resultType="hits"))
    m = re.search(rb'numberMatched="(\d+)"', corpo)
    if not m:
        raise ColetaIncompleta("resposta sem numberMatched")
    return int(m.group(1))


def coletar(uf, transporte=http, dormir=time.sleep, intervalo=5.0, teto=200):
    total = contar(uf, transporte)
    paginas = -(-total // POR_PAGINA)
    if paginas > teto:
        raise ColetaIncompleta(f"{paginas} páginas passam do teto de {teto} chamadas")
    feicoes = []
    for i in range(paginas):
        dormir(intervalo)
        corpo = _chamar(transporte, _url(
            uf, outputFormat="application/json", srsName="urn:ogc:def:crs:OGC:1.3:CRS84",
            sortBy="cod_imovel", count=POR_PAGINA, startIndex=i * POR_PAGINA), dormir)
        feicoes += json.loads(corpo)["features"]
        print(f"página {i + 1}/{paginas}: {len(feicoes)} feições", flush=True)
    if len(feicoes) != total:
        raise ColetaIncompleta(f"{len(feicoes)} feições recebidas, o WFS anunciou {total}")
    if len({f["id"] for f in feicoes}) != total:
        raise ColetaIncompleta("feições distintas não batem com o total: paginação instável")
    return feicoes


def gravar(feicoes, destino):
    """GeoParquet sem CRS declarado = OGC:CRS84 (lon/lat), que é o que pedimos ao WFS."""
    destino.parent.mkdir(parents=True, exist_ok=True)
    con = duckdb.connect()
    con.sql("INSTALL spatial; LOAD spatial")
    con.execute("CREATE TABLE f(id_feicao VARCHAR, p VARCHAR, g VARCHAR)")
    con.executemany("INSERT INTO f VALUES (?, ?, ?)", [
        (f["id"], json.dumps(f["properties"], ensure_ascii=False),
         json.dumps(f["geometry"]) if f["geometry"] else None) for f in feicoes])
    con.sql(f"""COPY (
        SELECT id_feicao,
               p->>'cod_imovel' AS cod_imovel,
               p->>'status_imovel' AS status_imovel,
               CAST(p->>'dat_criacao' AS TIMESTAMPTZ) AT TIME ZONE 'UTC' AS dat_criacao,
               CAST(p->>'area' AS DOUBLE) AS area,
               p->>'condicao' AS condicao,
               p->>'uf' AS uf,
               p->>'municipio' AS municipio,
               CAST(p->>'cod_municipio_ibge' AS INTEGER) AS cod_municipio_ibge,
               CAST(p->>'m_fiscal' AS DOUBLE) AS m_fiscal,
               p->>'tipo_imovel' AS tipo_imovel,
               ST_GeomFromGeoJSON(g) AS geometry
        FROM f ORDER BY id_feicao
    ) TO '{destino.as_posix()}' (FORMAT PARQUET, COMPRESSION ZSTD)""")


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--uf", required=True)
    p.add_argument("--saida", type=Path, default=Path(__file__).parent.parent / "coletas")
    p.add_argument("--intervalo", type=float, default=5.0, help="segundos entre chamadas")
    a = p.parse_args()
    uf = a.uf.lower()
    data = datetime.now(timezone.utc).date().isoformat()
    inicio = time.monotonic()
    feicoes = coletar(uf, intervalo=a.intervalo)
    destino = a.saida / f"fotografia_{uf}_{data}.parquet"
    gravar(feicoes, destino)
    print(f"{len(feicoes)} feições em {time.monotonic() - inicio:.0f}s -> {destino}")
