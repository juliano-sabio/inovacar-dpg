import json
from urllib.parse import parse_qs, urlparse

import pytest

import coletar


def feicao(i):
    return {
        "type": "Feature",
        "id": f"sicar_imoveis_rr.{i}",
        "geometry": {"type": "MultiPolygon", "coordinates": [[[[-61.7, 3.7], [-61.6, 3.7], [-61.6, 3.8], [-61.7, 3.7]]]]},
        "properties": {
            "cod_imovel": f"RR-1400100-{i:032X}", "status_imovel": "AT",
            "dat_criacao": "2025-04-30T14:20:19.710Z", "area": 5.3555,
            "condicao": "Aguardando análise", "uf": "RR", "municipio": "Boa Vista",
            "cod_municipio_ibge": 1400100, "m_fiscal": 0.0669, "tipo_imovel": "IRU",
        },
    }


class Fonte:
    """Transporte falso: anuncia `total` feições e serve páginas a partir de startIndex."""

    def __init__(self, total, status_por_chamada=None, perder=0, repetir=False):
        self.total = total
        self.status = status_por_chamada or {}
        self.perder = perder          # feições a menos na última página
        self.repetir = repetir        # devolve sempre a primeira página
        self.urls = []

    def __call__(self, url):
        self.urls.append(url)
        n = len(self.urls)
        if n in self.status:
            return self.status[n], b"Acesso negado" if self.status[n] == 403 else b"erro"
        q = {k: v[0] for k, v in parse_qs(urlparse(url).query).items()}
        if q.get("resultType") == "hits":
            return 200, f'<wfs:FeatureCollection numberMatched="{self.total}" numberReturned="0"/>'.encode()
        inicio = 0 if self.repetir else int(q["startIndex"])
        fim = min(inicio + int(q["count"]), self.total)
        if fim == self.total:
            fim -= self.perder
        corpo = {"type": "FeatureCollection", "features": [feicao(i) for i in range(inicio, fim)]}
        return 200, json.dumps(corpo).encode()


def sem_pausa(_):
    pass


def test_contar_le_number_matched():
    assert coletar.contar("rr", Fonte(30366)) == 30366


def test_contar_para_em_403():
    with pytest.raises(coletar.FonteBloqueada):
        coletar.contar("rr", Fonte(10, status_por_chamada={1: 403}))


def test_contar_para_em_429():
    with pytest.raises(coletar.FonteBloqueada):
        coletar.contar("rr", Fonte(10, status_por_chamada={1: 429}))


def test_coletar_pagina_ate_o_total():
    fonte = Fonte(2500)
    pausas = []
    feicoes = coletar.coletar("rr", fonte, dormir=pausas.append, intervalo=5)
    assert len(feicoes) == 2500
    assert len(fonte.urls) == 1 + 3            # 1 contagem + 3 páginas de 1000
    assert pausas == [5, 5, 5]                 # pausa antes de cada página
    paginas = [parse_qs(urlparse(u).query) for u in fonte.urls[1:]]
    assert [p["startIndex"][0] for p in paginas] == ["0", "1000", "2000"]
    assert all(p["sortBy"][0] == "cod_imovel" for p in paginas)
    assert all(p["srsName"][0] == "urn:ogc:def:crs:OGC:1.3:CRS84" for p in paginas)


def test_coletar_para_em_403_no_meio():
    fonte = Fonte(2500, status_por_chamada={3: 403})
    with pytest.raises(coletar.FonteBloqueada):
        coletar.coletar("rr", fonte, dormir=sem_pausa)
    assert len(fonte.urls) == 3                # não tentou de novo


def test_coletar_recusa_contagem_menor():
    with pytest.raises(coletar.ColetaIncompleta, match="2499"):
        coletar.coletar("rr", Fonte(2500, perder=1), dormir=sem_pausa)


def test_coletar_recusa_paginas_repetidas():
    # mesma quantidade de feições, mas ids repetidos: paginação instável
    with pytest.raises(coletar.ColetaIncompleta, match="distintas"):
        coletar.coletar("rr", Fonte(2000, repetir=True), dormir=sem_pausa)


def test_coletar_respeita_teto_de_chamadas():
    fonte = Fonte(5000)
    with pytest.raises(coletar.ColetaIncompleta, match="teto"):
        coletar.coletar("rr", fonte, dormir=sem_pausa, teto=3)
    assert len(fonte.urls) == 1                # só contou; não começou a paginar


def test_gravar_preserva_campos_tipos_e_acentos(tmp_path):
    import duckdb

    sem_geometria = feicao(2) | {"geometry": None}
    destino = tmp_path / "fotografia_rr_2026-12-07.parquet"
    coletar.gravar([feicao(1), feicao(0), sem_geometria], destino)

    con = duckdb.connect()
    con.sql("LOAD spatial")
    linhas = con.execute(
        f"SELECT id_feicao, cod_imovel, condicao, area, dat_criacao, typeof(dat_criacao), "
        f"typeof(geometry), geometry IS NULL FROM '{destino.as_posix()}'").fetchall()
    assert [l[0] for l in linhas] == ["sicar_imoveis_rr.0", "sicar_imoveis_rr.1", "sicar_imoveis_rr.2"]  # ordenado
    assert linhas[0][2] == "Aguardando análise"
    assert linhas[0][3] == 5.3555
    assert str(linhas[0][4]) == "2025-04-30 14:20:19.710000"
    assert linhas[0][5] == "TIMESTAMP"
    assert linhas[0][6].startswith("GEOMETRY")
    assert [l[7] for l in linhas] == [False, False, True]
    colunas = [c[0] for c in con.execute(f"DESCRIBE SELECT * FROM '{destino.as_posix()}'").fetchall()]
    assert colunas == ["id_feicao", "cod_imovel", "status_imovel", "dat_criacao", "area", "condicao", "uf",
                       "municipio", "cod_municipio_ibge", "m_fiscal", "tipo_imovel", "geometry"]


def test_coletar_tenta_de_novo_falha_passageira():
    pausas = []
    fonte = Fonte(2500, status_por_chamada={3: 0, 5: 503})   # 0 = conexão caiu / tempo esgotado
    assert len(coletar.coletar("rr", fonte, dormir=pausas.append, intervalo=5)) == 2500
    assert len(fonte.urls) == 1 + 3 + 2
    assert pausas.count(60) == 2


def test_coletar_desiste_depois_de_3_falhas_passageiras():
    fonte = Fonte(2500, status_por_chamada={2: 0, 3: 0, 4: 0})
    with pytest.raises(coletar.ColetaIncompleta, match="3 tentativas"):
        coletar.coletar("rr", fonte, dormir=sem_pausa)
    assert len(fonte.urls) == 4
