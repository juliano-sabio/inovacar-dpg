"""API fina sobre o pacote estático do CAR: lê os mesmos arquivos do Pages, sem banco próprio.

    uvicorn app:criar_app --factory --port 8000     (CAR_DADOS = URL do Pages ou pasta local)
"""
import asyncio
import json
import os
import shutil
import tempfile
from contextlib import asynccontextmanager
from datetime import date
from pathlib import Path
from typing import Literal

from fastapi import FastAPI, HTTPException, Query, Request, Response
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field
from starlette.background import BackgroundTask

from dados import PAGES, Dados

TEMAS = {"reserva_legal": "area_reserva_legal_ha", "app": "area_app_ha",
         "vegetacao_nativa": "area_vegetacao_nativa_ha", "area_consolidada": "area_consolidada_ha"}
SOBREPOSICOES = ("area_indigena", "unidade_conservacao", "quilombo", "area_embargada", "terras_da_uniao")
COLUNAS = ("id_feicao, cod_imovel, status_imovel, dat_criacao, area, condicao, uf, municipio, "
           "cod_municipio_ibge, m_fiscal, tipo_imovel, geometria_corrigida, " + ", ".join(TEMAS.values()) +
           ", situacao_analise, bioma, modulos_rurais, " + ", ".join(f"sobreposicao_{s}" for s in SOBREPOSICOES))
LIMITE_EXPORTACAO = 50_000
FORMATOS = {  # tipo de mídia, opções do COPY, leva geometria
    "csv": ("text/csv", "FORMAT CSV, HEADER", False),
    "geojson": ("application/geo+json", "FORMAT GDAL, DRIVER 'GeoJSON'", True),
    "parquet": ("application/vnd.apache.parquet", "FORMAT PARQUET, COMPRESSION ZSTD", True),
}


class Lote(BaseModel):
    codigos: list[str] = Field(min_length=1, max_length=1000, description="de 1 a 1.000 valores de cod_imovel")


def exportar(cur, onde, params, formato, nome):
    tipo, opcoes, com_geometria = FORMATOS[formato]
    # tabela temporária: é isolada por cursor, então exportações simultâneas não se misturam
    cur.execute(f"CREATE OR REPLACE TEMP TABLE recorte AS SELECT {COLUNAS}{', geometry' if com_geometria else ''} "
                f"FROM imoveis{onde} ORDER BY cod_imovel", params)
    n = cur.execute("SELECT count(*) FROM recorte").fetchone()[0]
    if n > LIMITE_EXPORTACAO:
        raise HTTPException(413, f"{n} imóveis passam do limite de {LIMITE_EXPORTACAO} por exportação; "
                                 f"filtre mais ou baixe o Parquet completo em {PAGES}")
    pasta = tempfile.mkdtemp()
    arquivo = Path(pasta) / f"{nome}.{formato}"
    cur.execute(f"COPY recorte TO '{arquivo.as_posix()}' ({opcoes})")
    return FileResponse(arquivo, media_type=tipo, filename=arquivo.name,
                        background=BackgroundTask(shutil.rmtree, pasta, ignore_errors=True))


def linhas(cur, sql, params=()):
    r = cur.execute(sql, list(params))
    nomes = [d[0] for d in r.description]
    return [dict(zip(nomes, linha)) for linha in r.fetchall()]


def filtro(uf, municipio, status, condicao, mudou_desde, area_min, area_max, tema=None, sobreposicao=None):
    onde, params = [], []
    if tema is not None:            # valores vêm de Literal: seguros para entrar no SQL
        onde.append(f"{TEMAS[tema]} > 0")
    if sobreposicao is not None:
        onde.append(f"sobreposicao_{sobreposicao} > 0")
    for cond, valor in (("uf = ?", uf.upper() if uf else None), ("cod_municipio_ibge = ?", municipio),
                        ("status_imovel = ?", status), ("condicao = ?", condicao),
                        ("area >= ?", area_min), ("area <= ?", area_max)):
        if valor is not None:
            onde.append(cond)
            params.append(valor)
    if mudou_desde is not None:
        onde.append("cod_imovel IN (SELECT cod_imovel FROM mudancas WHERE data_para >= ?)")
        params.append(mudou_desde)
    return (" WHERE " + " AND ".join(onde)) if onde else "", params

DESCRICAO = """Consulta pontual, filtros, exportação, verificação em lote, estatísticas e mudanças dos
imóveis do CAR. Os dados são as fotografias semanais do WFS público do Sicar, publicadas em
""" + PAGES + """. Toda resposta informa a data da fotografia usada."""


def criar_app(base=None, intervalo=3600):
    dados = Dados(base or os.environ.get("CAR_DADOS", PAGES))

    @asynccontextmanager
    async def ciclo(app):
        async def vigiar():
            while True:
                await asyncio.sleep(intervalo)
                try:
                    if await asyncio.to_thread(dados.atualizar):
                        print(f"dados recarregados: {dados.fotografias()}", flush=True)
                except Exception as e:  # a versão atual continua servindo
                    print(f"falha ao recarregar, segue com a versão atual: {e!r}", flush=True)
        tarefa = asyncio.create_task(vigiar())
        yield
        tarefa.cancel()

    app = FastAPI(title="CAR sem servidor: API", version="0.1.0", description=DESCRICAO, lifespan=ciclo)
    app.add_middleware(CORSMiddleware, allow_origins=["*"], allow_methods=["GET", "POST"], allow_headers=["*"])

    @app.middleware("http")
    async def etag(request: Request, call_next):
        tag = dados.etag
        # comparação fraca (RFC 9110): ignora o W/ que o proxy do Render acrescenta
        pedidas = {t.strip().removeprefix("W/") for t in request.headers.get("if-none-match", "").split(",")}
        if request.method == "GET" and tag in pedidas:
            return Response(status_code=304, headers={"ETag": tag})
        resposta = await call_next(request)
        if request.method == "GET" and resposta.status_code == 200:
            resposta.headers["ETag"] = tag
            resposta.headers["Cache-Control"] = "public, max-age=3600"
        return resposta

    def envelope(**campos):
        return {"fotografia": dados.fotografias(), **campos}

    @app.get("/saude")
    def saude():
        return envelope(status="ok", gerado_em=dados.manifesto["gerado_em"])

    @app.get("/imoveis/{cod_imovel}")
    def imovel(cod_imovel: str):
        """Registros do imóvel na última fotografia, com geometria GeoJSON, sobreposições e mudanças."""
        cur = dados.cursor()
        regs = linhas(cur, f"SELECT {COLUNAS}, ST_AsGeoJSON(geometry) AS geometry FROM imoveis "
                           f"WHERE cod_imovel = ? ORDER BY id_feicao", [cod_imovel])
        if not regs:
            raise HTTPException(404, f"{cod_imovel} não está na última fotografia")
        for r in regs:
            r["geometry"] = json.loads(r["geometry"]) if r["geometry"] else None
        return envelope(
            registros=regs,
            sobreposicoes=linhas(cur, "SELECT outro AS cod_imovel, area_ha FROM sob_lado WHERE cod = ? "
                                      "ORDER BY area_ha DESC", [cod_imovel]),
            mudancas=linhas(cur, "SELECT data_de, data_para, campo, valor_de, valor_para FROM mudancas "
                                 "WHERE cod_imovel = ? ORDER BY data_para DESC, campo", [cod_imovel]))

    @app.get("/imoveis")
    def listar(uf: str | None = None, municipio: int | None = None, status: str | None = None,
               condicao: str | None = None, mudou_desde: date | None = None,
               area_min: float | None = None, area_max: float | None = None,
               tema: Literal[tuple(TEMAS)] | None = None,
               sobreposicao: Literal[SOBREPOSICOES] | None = None,
               limite: int = Query(100, ge=1, le=1000), pagina: int = Query(1, ge=1),
               formato: Literal["json", "csv", "geojson", "parquet"] = "json"):
        """Imóveis filtrados, em ordem de cod_imovel. `municipio` é o código IBGE.
        `tema`: só quem declarou o tema ambiental. `sobreposicao`: só quem o Sicar aponta sobre terra
        indígena, unidade de conservação, quilombo, área embargada ou terras da União.
        Com formato=csv|geojson|parquet devolve o recorte inteiro como arquivo (até 50 mil)."""
        cur = dados.cursor()
        onde, params = filtro(uf, municipio, status, condicao, mudou_desde, area_min, area_max, tema, sobreposicao)
        if formato != "json":
            return exportar(cur, onde, params, formato, f"imoveis_{municipio}" if municipio else "imoveis")
        total = cur.execute(f"SELECT count(*) FROM imoveis{onde}", params).fetchone()[0]
        regs = linhas(cur, f"SELECT {COLUNAS} FROM imoveis{onde} ORDER BY cod_imovel LIMIT ? OFFSET ?",
                      params + [limite, (pagina - 1) * limite])
        return envelope(total=total, pagina=pagina, limite=limite, imoveis=regs)

    @app.post("/verificacao")
    def verificar(lote: Lote):
        """Conformidade em lote (ex.: crédito rural): um resultado por código, na ordem de entrada."""
        # Filtra pelos códigos pedidos antes de agregar: agregar a base inteira custava 800 ms por chamada
        # com 0,1 CPU em RR (benchmark de 11/12/2026).
        return envelope(resultados=linhas(dados.cursor(), """
            WITH q AS (FROM unnest(?::VARCHAR[]) WITH ORDINALITY q(cod, pos)),
            ultima AS (
                SELECT cod_imovel, {'data_para': data_para,
                                    'campos': list({'campo': campo, 'valor_de': valor_de, 'valor_para': valor_para}
                                                   ORDER BY campo)} AS ultima_mudanca
                FROM mudancas SEMI JOIN q ON q.cod = mudancas.cod_imovel GROUP BY cod_imovel, data_para
                QUALIFY row_number() OVER (PARTITION BY cod_imovel ORDER BY data_para DESC) = 1),
            sob AS (
                SELECT s.cod, list({'cod_imovel': s.outro, 'area_ha': s.area_ha} ORDER BY s.area_ha DESC) AS sobreposicoes
                FROM sob_lado s SEMI JOIN q ON q.cod = s.cod GROUP BY s.cod)
            SELECT q.cod AS cod_imovel, i.cod_imovel IS NOT NULL AS encontrado,
                   i.status_imovel, i.condicao, i.area, i.uf, i.municipio, i.cod_municipio_ibge,
                   coalesce(sob.sobreposicoes, []) AS sobreposicoes, ultima.ultima_mudanca
            FROM q
            LEFT JOIN imoveis i ON i.cod_imovel = q.cod
            LEFT JOIN sob ON sob.cod = q.cod
            LEFT JOIN ultima ON ultima.cod_imovel = q.cod
            ORDER BY q.pos, i.id_feicao""", [lote.codigos]))

    @app.get("/estatisticas/{cod_municipio_ibge}")
    def estatisticas(cod_municipio_ibge: int):
        """Resumo do município na última fotografia. Mudanças contam só imóveis ainda presentes."""
        cur = dados.cursor()
        p = [cod_municipio_ibge]
        nome, uf, n, area = cur.execute("SELECT any_value(municipio), any_value(uf), count(*), sum(area) "
                                        "FROM imoveis WHERE cod_municipio_ibge = ?", p).fetchone()
        if n == 0:
            raise HTTPException(404, f"nenhum imóvel com cod_municipio_ibge {cod_municipio_ibge}")

        def por(col):
            return dict(cur.execute(f"SELECT {col}, count(*) FROM imoveis WHERE cod_municipio_ibge = ? "
                                    f"GROUP BY 1 ORDER BY 2 DESC", p).fetchall())

        return envelope(
            cod_municipio_ibge=cod_municipio_ibge, municipio=nome, uf=uf, imoveis=n, area_total_ha=round(area, 4),
            por_status=por("status_imovel"), por_condicao=por("condicao"), por_tipo=por("tipo_imovel"),
            area_por_tema_ha=dict(zip(TEMAS, (round(v or 0, 4) for v in cur.execute(
                f"SELECT {', '.join(f'sum({c})' for c in TEMAS.values())} FROM imoveis "
                f"WHERE cod_municipio_ibge = ?", p).fetchone()))),
            imoveis_sobre=dict(zip(SOBREPOSICOES, cur.execute(
                f"SELECT {', '.join(f'count(*) FILTER (sobreposicao_{s} > 0)' for s in SOBREPOSICOES)} "
                f"FROM imoveis WHERE cod_municipio_ibge = ?", p).fetchone())),
            com_sobreposicao=cur.execute("SELECT count(*) FROM imoveis i WHERE cod_municipio_ibge = ? AND "
                                         "EXISTS (SELECT 1 FROM sob_lado s WHERE s.cod = i.cod_imovel)",
                                         p).fetchone()[0],
            mudancas_por_campo=dict(cur.execute("SELECT m.campo, count(*) FROM mudancas m JOIN imoveis i "
                                                "USING (cod_imovel) WHERE i.cod_municipio_ibge = ? GROUP BY 1",
                                                p).fetchall()))

    @app.get("/mudancas")
    def mudancas(desde: date, ate: date | None = None, municipio: int | None = None, campo: str | None = None,
                 limite: int = Query(100, ge=1, le=1000), pagina: int = Query(1, ge=1)):
        """Mudanças entre fotografias com data_para em [desde, ate]. Para quem saiu da base, o município
        vem do código do imóvel."""
        onde, params = ["m.data_para >= ?"], [desde]
        if ate is not None:
            onde.append("m.data_para <= ?")
            params.append(ate)
        if campo is not None:
            onde.append("m.campo = ?")
            params.append(campo)
        if municipio is not None:
            onde.append("coalesce(i.cod_municipio_ibge, TRY_CAST(split_part(m.cod_imovel, '-', 2) AS INTEGER)) = ?")
            params.append(municipio)
        de = f"FROM mudancas m LEFT JOIN imoveis i USING (cod_imovel) WHERE {' AND '.join(onde)}"
        cur = dados.cursor()
        total = cur.execute(f"SELECT count(*) {de}", params).fetchone()[0]
        regs = linhas(cur, f"SELECT m.* {de} ORDER BY m.data_para DESC, m.cod_imovel, m.campo LIMIT ? OFFSET ?",
                      params + [limite, (pagina - 1) * limite])
        return envelope(total=total, pagina=pagina, limite=limite, mudancas=regs)

    return app
