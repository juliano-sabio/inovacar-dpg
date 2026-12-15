"""Coleta uma fotografia completa dos imóveis do CAR de uma UF no WFS público do Sicar.

Uma chamada por vez, com pausa entre chamadas e teto de chamadas. Para no primeiro
401/403/429 sem tentar de novo. A fotografia só é gravada se o número de feições
distintas bater com o numberMatched anunciado pelo WFS.

    python coletar.py --uf rr --saida ../coletas
    python coletar.py --uf rr --temas --saida ../coletas   # camadas temáticas e cadastro
"""
import argparse
from http.client import IncompleteRead
import json
import re
import shutil
import ssl
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

import duckdb

WFS = "https://geoserver.car.gov.br/geoserver/sicar/wfs"
# WFS da consulta pública: uma camada por tema para o Brasil inteiro, filtrada por UF.
TEMATICO = "https://consulta.car.gov.br/geoserver/consulta_publica/wfs"
_APP = ["app_area_altitude_superior_1800", "app_area_declividade_maior_45", "app_area_topo_morro",
        "app_banhado", "app_borda_chapada", "app_escadinha_lago_natural",
        "app_escadinha_nascente_olho_dagua", "app_escadinha_rio_10_a_50", "app_escadinha_rio_200_a_600",
        "app_escadinha_rio_50_a_200", "app_escadinha_rio_acima_600", "app_escadinha_rio_ate_10",
        "app_escadinha_vereda", "app_lago_natural", "app_manguezal", "app_nascente_olho_dagua",
        "app_reservatorio_artificial_decorrente_barramento",
        "app_reservatorio_geracao_energia_ate_24_08_2001", "app_restinga", "app_rio_10_a_50",
        "app_rio_200_a_600", "app_rio_50_a_200", "app_rio_acima_600", "app_rio_ate_10", "app_vereda"]
TEMAS = {
    "reserva_legal": ["arl_proposta", "arl_averbada", "arl_aprovada_nao_averbada"],
    "vegetacao_nativa": ["vegetacao_nativa"],
    "area_consolidada": ["area_consolidada"],
    "app": _APP,
}
# Atributos do imóvel que a camada sicar_imoveis não tem; pedidos sem geometria.
CADASTRO = ["iru", "ast", "pct"]
ATRIBUTOS = ["cod_imovel", "tipo_imovel", "bioma", "modulos_rurais", "situacao_analise",
             "sobreposicao_area_indigena", "sobreposicao_unidade_conservacao", "sobreposicao_quilombo",
             "sobreposicao_area_embargada", "sobreposicao_terras_da_uniao"]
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


def _url(uf, camada=None, **extra):
    if camada is None:
        base, q = WFS, {"typeNames": f"sicar:sicar_imoveis_{uf.lower()}"}
    else:
        base, q = TEMATICO, {"typeNames": f"consulta_publica:{camada}", "CQL_FILTER": f"uf='{uf.upper()}'"}
    q = {"service": "WFS", "version": "2.0.0", "request": "GetFeature", **q, **extra}
    return f"{base}?{urllib.parse.urlencode(q)}"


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


def contar(uf, transporte=http, camada=None):
    corpo = _chamar(transporte, _url(uf, camada, resultType="hits"))
    m = re.search(rb'numberMatched="(\d+)"', corpo)
    if not m:
        raise ColetaIncompleta("resposta sem numberMatched")
    return int(m.group(1))


def coletar(uf, transporte=http, dormir=time.sleep, intervalo=5.0, teto=200, camada=None,
            guardar=None, **extra):
    """Com `guardar`, cada página vai para ele e não fica em memória (camadas temáticas pesam GBs)."""
    total = contar(uf, transporte, camada)
    paginas = -(-total // POR_PAGINA)
    if paginas > teto:
        raise ColetaIncompleta(f"{paginas} páginas passam do teto de {teto} chamadas")
    # Nas camadas temáticas cod_imovel se repete (vários polígonos por imóvel) e ordenar por ele embaralha
    # as páginas: 20 de 8.385 feições repetidas em app_escadinha_rio_ate_10, medido em 10/12/2026.
    # Sem sortBy o GeoServer pagina pela chave primária, estável nas duas medições.
    ordem = {"sortBy": "cod_imovel"} if camada is None else {}
    feicoes, ids, recebidas = [], set(), 0
    for i in range(paginas):
        dormir(intervalo)
        corpo = _chamar(transporte, _url(
            uf, camada, outputFormat="application/json", srsName="urn:ogc:def:crs:OGC:1.3:CRS84",
            count=POR_PAGINA, startIndex=i * POR_PAGINA, **ordem, **extra), dormir)
        pagina = json.loads(corpo)["features"]
        recebidas += len(pagina)
        ids.update(f["id"] for f in pagina)
        if guardar:
            guardar(pagina)
        else:
            feicoes += pagina
        print(f"{camada or uf} página {i + 1}/{paginas}: {recebidas} feições", flush=True)
    if recebidas != total:
        raise ColetaIncompleta(f"{recebidas} feições recebidas, o WFS anunciou {total}")
    if len(ids) != total:
        raise ColetaIncompleta("feições distintas não batem com o total: paginação instável")
    return feicoes


def coletar_temas(uf, saida, data, transporte=http, dormir=time.sleep, intervalo=5.0):
    """Grava temas_<uf>_<data>.parquet (polígonos por tema) e cadastro_<uf>_<data>.parquet.
    Cada camada concluída fica em <saida>/.parcial_<uf>_<data>/: rodar de novo no mesmo dia retoma
    dali (a coleta leva horas e uma falha no meio não deve jogar fora o que já veio)."""
    temas, cadastro = saida / f"temas_{uf}_{data}.parquet", saida / f"cadastro_{uf}_{data}.parquet"
    parcial = saida / f".parcial_{uf}_{data}"
    parcial.mkdir(parents=True, exist_ok=True)
    con = duckdb.connect(str(parcial / "coleta.duckdb"))   # em disco: uma camada de vegetação passa de 500 MB
    con.sql("INSTALL spatial; LOAD spatial")

    def camada_pronta(camada, criar, inserir, linha, **extra):
        arquivo = parcial / f"{camada}.parquet"
        if arquivo.exists():
            print(f"{camada}: já coletada", flush=True)
            return
        con.execute(f"CREATE OR REPLACE TABLE atual({criar})")
        coletar(uf, transporte, dormir, intervalo, camada=camada,
                guardar=lambda fs: con.executemany(f"INSERT INTO atual VALUES ({inserir})", [linha(f) for f in fs]),
                **extra)
        con.execute(f"COPY atual TO '{arquivo.as_posix()}' (FORMAT PARQUET, COMPRESSION ZSTD)")

    for tema, camadas in TEMAS.items():
        for camada in camadas:
            camada_pronta(camada, "id_feicao VARCHAR, tema VARCHAR, camada VARCHAR, cod_imovel VARCHAR, "
                                  "geometry GEOMETRY", "?, ?, ?, ?, ST_GeomFromGeoJSON(?)",
                          lambda f, tema=tema, camada=camada: (
                              f["id"], tema, camada, f["properties"]["cod_imovel"],
                              json.dumps(f["geometry"]) if f["geometry"] else None))
    for camada in CADASTRO:
        camada_pronta(camada, "id_feicao VARCHAR, p VARCHAR", "?, ?",
                      lambda f: (f["id"], json.dumps(f["properties"], ensure_ascii=False)),
                      propertyName=",".join(ATRIBUTOS))

    def juntar(camadas):
        return "[" + ", ".join(f"'{(parcial / f'{c}.parquet').as_posix()}'" for c in camadas) + "]"
    con.sql(f"""COPY (SELECT * FROM read_parquet({juntar(c for cs in TEMAS.values() for c in cs)})
                      ORDER BY cod_imovel, tema, id_feicao)
                TO '{temas.as_posix()}' (FORMAT PARQUET, COMPRESSION ZSTD)""")
    numeros = ", ".join(f"CAST(p->>'{a}' AS DOUBLE) AS {a}" for a in ATRIBUTOS
                        if a == "modulos_rurais" or a.startswith("sobreposicao_"))
    con.sql(f"""COPY (
        SELECT p->>'cod_imovel' AS cod_imovel, p->>'tipo_imovel' AS tipo_imovel, p->>'bioma' AS bioma,
               p->>'situacao_analise' AS situacao_analise, {numeros}
        FROM read_parquet({juntar(CADASTRO)}) ORDER BY cod_imovel, id_feicao
    ) TO '{cadastro.as_posix()}' (FORMAT PARQUET, COMPRESSION ZSTD)""")
    con.close()
    shutil.rmtree(parcial)
    return temas, cadastro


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
    p.add_argument("--temas", action="store_true", help="coleta camadas temáticas e cadastro")
    a = p.parse_args()
    uf = a.uf.lower()
    data = datetime.now(timezone.utc).date().isoformat()
    inicio = time.monotonic()
    if a.temas:
        arquivos = coletar_temas(uf, a.saida, data, intervalo=a.intervalo)
        print(f"temas em {time.monotonic() - inicio:.0f}s -> {', '.join(map(str, arquivos))}")
        raise SystemExit
    feicoes = coletar(uf, intervalo=a.intervalo)
    destino = a.saida / f"fotografia_{uf}_{data}.parquet"
    gravar(feicoes, destino)
    print(f"{len(feicoes)} feições em {time.monotonic() - inicio:.0f}s -> {destino}")
