import * as duckdb from '@duckdb/duckdb-wasm'
import mvpWasm from '@duckdb/duckdb-wasm/dist/duckdb-mvp.wasm?url'
import mvpWorker from '@duckdb/duckdb-wasm/dist/duckdb-browser-mvp.worker.js?url'
import ehWasm from '@duckdb/duckdb-wasm/dist/duckdb-eh.wasm?url'
import ehWorker from '@duckdb/duckdb-wasm/dist/duckdb-browser-eh.worker.js?url'
import { PMTiles } from 'pmtiles'
import { montarFiltro, SOBREPOSICOES, TEMAS, type Filtros } from './filtro'

export type Linha = Record<string, unknown>
export type Manifesto = {
  gerado_em: string
  ufs: Record<string, {
    ultima: string; imoveis: number; fotografias: { data: string }[]
    /** coleta temática usada (RL, APP, vegetação nativa, consolidada); ausente nos pacotes antigos */
    temas?: { data: string; imoveis: number } | null
  }>
  arquivos: Record<string, { bytes: number; sha256: string }>
}
export type Bbox = { xmin: number; ymin: number; xmax: number; ymax: number }

export const url = (nome: string) => new URL(nome, document.baseURI).href
/** URL de um arquivo do pacote com o hash da versão: o cache do navegador nunca mistura trechos de versões diferentes. */
export const urlVersao = (nome: string) => `${url(nome)}?v=${manifesto.arquivos[nome]?.sha256.slice(0, 12) ?? ''}`
export const POR_PAGINA = 50

let db: duckdb.AsyncDuckDB
let con: duckdb.AsyncDuckDBConnection
let espacial: Promise<unknown> | undefined
export let manifesto: Manifesto

const arquivos = (tabela: string) =>
  `[${Object.keys(manifesto.ufs).map((uf) => `'${urlVersao(`${uf}/${tabela}.parquet`)}'`).join(', ')}]`

// o Arrow devolve BIGINT como BigInt, que quebra JSON e toLocaleString; vira number
const sem64 = (v: unknown) => (typeof v === 'bigint' ? Number(v) : v)

export async function consultar(sql: string, params: unknown[] = []): Promise<Linha[]> {
  await abrir()   // a busca pode chegar antes do DuckDB terminar de abrir
  const st = await con.prepare(sql)
  try {
    const tabela = await st.query(...params)
    return tabela.toArray().map((l) => Object.fromEntries(Object.entries(l.toJSON()).map(([k, v]) => [k, sem64(v)])))
  } finally {
    await st.close()
  }
}

/** Só o manifesto e a caixa do mapa: o bastante para desenhar o mapa sem esperar os 8 MB do DuckDB. */
let inicio: Promise<[number, number, number, number]> | undefined
export const abrirMapa = () => (inicio ??= (async () => {
  manifesto = await (await fetch(url('manifesto.json'), { cache: 'no-cache' })).json()
  const hs = await Promise.all(Object.keys(manifesto.ufs).map((uf) => new PMTiles(urlVersao(`${uf}/imoveis.pmtiles`)).getHeader()))
  return [Math.min(...hs.map((h) => h.minLon)), Math.min(...hs.map((h) => h.minLat)),
          Math.max(...hs.map((h) => h.maxLon)), Math.max(...hs.map((h) => h.maxLat))]
})())

/** Abre o DuckDB no navegador e carrega as colunas leves. A geometria fica no Parquet remoto. */
let abertura: Promise<void> | undefined
/** Idempotente: o StrictMode do React chama o efeito duas vezes no dev. */
export const abrir = () => (abertura ??= abrirDados())

async function abrirDados() {
  const bundle = await duckdb.selectBundle({
    mvp: { mainModule: mvpWasm, mainWorker: mvpWorker },
    eh: { mainModule: ehWasm, mainWorker: ehWorker },
  })
  db = new duckdb.AsyncDuckDB(new duckdb.VoidLogger(), new Worker(bundle.mainWorker!))
  await db.instantiate(bundle.mainModule, bundle.pthreadWorker)
  // Lê por HTTP Range. O GitHub Pages responde 200 (não 206) ao HEAD com Range e, sem Range, entrega gzip com o
  // Content-Length comprimido; com estas opções o tamanho vem do GET bytes=0-0 + HEAD com Range (sem gzip).
  await db.open({ filesystem: { forceFullHTTPReads: false, allowFullHTTPReads: true, reliableHeadRequests: false } })
  con = await db.connect()
  await abrirMapa()
  // tudo menos a geometria, que fica no Parquet remoto; inclui as colunas temáticas quando existem
  await con.query(`CREATE TABLE imoveis AS
    SELECT * EXCLUDE (id_feicao, geometry) FROM read_parquet(${arquivos('imoveis')}, union_by_name = true)`)
  await con.query(`CREATE TABLE sobreposicoes AS FROM read_parquet(${arquivos('sobreposicoes')})`)
  await con.query(`CREATE TABLE mudancas AS FROM read_parquet(${arquivos('mudancas')})`)
}

export async function listar(f: Filtros, pagina: number) {
  const { onde, params } = montarFiltro(f)
  const [{ n }] = await consultar(`SELECT count(*)::INTEGER AS n FROM imoveis${onde}`, params)
  const linhas = await consultar(
    `SELECT cod_imovel, status_imovel, condicao, area, municipio FROM imoveis${onde}
     ORDER BY cod_imovel LIMIT ${POR_PAGINA} OFFSET ${(pagina - 1) * POR_PAGINA}`, params)
  return { total: n as number, linhas }
}

/** Códigos do resultado para filtrar o mapa; null quando passa do limite. */
export async function codigos(f: Filtros, limite = 10_000): Promise<string[] | null> {
  const { onde, params } = montarFiltro(f)
  const l = await consultar(`SELECT cod_imovel FROM imoveis${onde} LIMIT ${limite + 1}`, params)
  return l.length > limite ? null : l.map((x) => x.cod_imovel as string)
}

export const municipios = () =>
  consultar(`SELECT DISTINCT cod_municipio_ibge::INTEGER AS cod, municipio FROM imoveis ORDER BY municipio`)
    .then((l) => l as { cod: number; municipio: string }[])

export const condicoes = () =>
  consultar(`SELECT condicao, count(*)::INTEGER AS n FROM imoveis WHERE condicao IS NOT NULL
             GROUP BY 1 ORDER BY 2 DESC`).then((l) => l.map((x) => x.condicao as string))

export async function ficha(cod: string) {
  const [reg] = await consultar(`SELECT * FROM imoveis WHERE cod_imovel = ?`, [cod])
  if (!reg) return null
  const sobreposicoes = await consultar(
    `SELECT CASE WHEN cod_imovel_a = ? THEN cod_imovel_b ELSE cod_imovel_a END AS cod_imovel, area_ha
     FROM sobreposicoes WHERE cod_imovel_a = ? OR cod_imovel_b = ? ORDER BY area_ha DESC`, [cod, cod, cod])
  const mudancas = await consultar(
    `SELECT data_de::VARCHAR AS data_de, data_para::VARCHAR AS data_para, campo, valor_de, valor_para
     FROM mudancas WHERE cod_imovel = ? ORDER BY data_para DESC, campo`, [cod])
  return { reg, sobreposicoes, mudancas }
}
export type Ficha = NonNullable<Awaited<ReturnType<typeof ficha>>>

/** Imóveis (ainda na base) que mudaram entre as duas últimas coletas; null antes da segunda coleta. */
export async function mudaramUltima(): Promise<{ de: string; para: string; codigos: string[] } | null> {
  const l = await consultar(
    `SELECT data_de::VARCHAR AS de, data_para::VARCHAR AS para, cod_imovel FROM mudancas
     WHERE data_para = (SELECT max(data_para) FROM mudancas) AND cod_imovel IN (SELECT cod_imovel FROM imoveis)
     GROUP BY ALL`)
  if (l.length === 0) return null
  return { de: l[0].de as string, para: l[0].para as string, codigos: [...new Set(l.map((x) => x.cod_imovel as string))] }
}

const carregarEspacial = () => (espacial ??= abrir().then(() => con.query('INSTALL spatial; LOAD spatial')))

/** Geometria exata do imóvel. O bbox exato faz as estatísticas do Parquet (ordem Hilbert)
 *  descartarem os outros row groups: o navegador baixa só o trecho do imóvel. */
export async function geometria(cod: string, uf: string, bbox: Bbox): Promise<GeoJSON.Geometry | null> {
  await carregarEspacial()
  const [l] = await consultar(
    `SELECT ST_AsGeoJSON(geometry) AS g FROM read_parquet('${urlVersao(`${uf.toLowerCase()}/imoveis.parquet`)}')
     WHERE bbox.xmin = ? AND bbox.ymin = ? AND cod_imovel = ?`, [bbox.xmin, bbox.ymin, cod])
  return l ? JSON.parse(l.g as string) : null
}

/** Imóveis cujo perímetro contém o ponto, menores primeiro (o CAR mais específico do lugar).
 *  O filtro pelo bbox faz o navegador baixar só os trechos do Parquet que podem conter o ponto. */
export async function noPonto(lon: number, lat: number) {
  await carregarEspacial()
  return consultar(
    `SELECT cod_imovel FROM read_parquet(${arquivos('imoveis')}, union_by_name = true)
     WHERE bbox.xmin <= ? AND bbox.xmax >= ? AND bbox.ymin <= ? AND bbox.ymax >= ?
       AND ST_Contains(geometry, ST_Point(?, ?))
     GROUP BY cod_imovel ORDER BY min(area)`, [lon, lon, lat, lat, lon, lat])
    .then((l) => l.map((x) => x.cod_imovel as string))
}

/** Busca por texto: pedaço do código do imóvel ou nome do município (sem acento, sem caixa). */
export async function buscarTexto(q: string, limite = 20) {
  const termo = q.replace(/\s+/g, ' ').trim()
  const municipios = await consultar(
    `SELECT DISTINCT cod_municipio_ibge::INTEGER AS cod, municipio FROM imoveis
     WHERE strip_accents(lower(municipio)) LIKE '%' || strip_accents(lower(?)) || '%' ORDER BY municipio LIMIT 5`, [termo])
  const imoveis = await consultar(
    `SELECT cod_imovel, municipio, area FROM imoveis WHERE cod_imovel ILIKE '%' || ? || '%'
     ORDER BY cod_imovel LIMIT ${limite + 1}`, [termo.replace(/\s/g, '')])
  return {
    municipios: municipios as { cod: number; municipio: string }[],
    imoveis: imoveis.slice(0, limite) as { cod_imovel: string; municipio: string; area: number }[],
    mais: imoveis.length > limite,
  }
}

export async function caixaMunicipio(cod: number): Promise<[number, number, number, number]> {
  const [l] = await consultar(`SELECT min(bbox.xmin) AS a, min(bbox.ymin) AS b, max(bbox.xmax) AS c,
                                      max(bbox.ymax) AS d FROM imoveis WHERE cod_municipio_ibge = ?`, [cod])
  return [l.a, l.b, l.c, l.d] as [number, number, number, number]
}

export const mudancasPorData = () =>
  consultar(`SELECT data_para::VARCHAR AS data, campo, count(*)::INTEGER AS n FROM mudancas
             GROUP BY ALL ORDER BY data, campo`)

export const ultimasMudancas = (limite = 100) =>
  consultar(`SELECT cod_imovel, data_para::VARCHAR AS data_para, campo, valor_de, valor_para FROM mudancas
             ORDER BY data_para DESC, cod_imovel, campo LIMIT ${limite}`)

export type Formato = 'csv' | 'geojson' | 'parquet'

/** Há coleta temática no pacote publicado? */
export const temTemas = () => Boolean(manifesto && Object.values(manifesto.ufs).some((u) => u.temas))

const COLUNAS_TEMATICAS = [
  ...Object.values(TEMAS).map((t) => t.coluna), 'situacao_analise',
  ...Object.keys(SOBREPOSICOES).map((s) => `sobreposicao_${s}`),
].map((c) => `, '${c}', r.${c}`).join('')

/** Exporta o recorte filtrado como arquivo, gerado no próprio navegador. */
export async function exportar(f: Filtros, formato: Formato): Promise<Blob> {
  const { onde, params } = montarFiltro(f)
  const st = await con.prepare(`CREATE OR REPLACE TEMP TABLE recorte AS
    SELECT * EXCLUDE (bbox) FROM imoveis${onde} ORDER BY cod_imovel`)
  await st.query(...params)
  await st.close()
  if (formato === 'csv') {
    await con.query(`COPY recorte TO 'recorte.csv' (FORMAT CSV, HEADER)`)
    return new Blob([await db.copyFileToBuffer('recorte.csv') as Uint8Array<ArrayBuffer>], { type: 'text/csv' })
  }
  await carregarEspacial()
  const ufs = Object.keys(manifesto.ufs)
  await con.query(`CREATE OR REPLACE TEMP TABLE recorte_geo AS
    SELECT r.*, p.geometry FROM recorte r
    JOIN read_parquet([${ufs.map((uf) => `'${urlVersao(`${uf}/imoveis.parquet`)}'`).join(', ')}]) p USING (cod_imovel)`)
  if (formato === 'parquet') {
    await con.query(`COPY recorte_geo TO 'recorte.parquet' (FORMAT PARQUET, COMPRESSION ZSTD)`)
    return new Blob([await db.copyFileToBuffer('recorte.parquet') as Uint8Array<ArrayBuffer>], { type: 'application/vnd.apache.parquet' })
  }
  const [{ fc }] = await consultar(`SELECT json_object('type', 'FeatureCollection', 'features',
      coalesce(json_group_array(json_object('type', 'Feature',
        'properties', json_object('cod_imovel', r.cod_imovel, 'status_imovel', r.status_imovel,
          'condicao', r.condicao, 'area', r.area, 'uf', r.uf, 'municipio', r.municipio,
          'cod_municipio_ibge', r.cod_municipio_ibge, 'tipo_imovel', r.tipo_imovel, 'm_fiscal', r.m_fiscal,
          'dat_criacao', r.dat_criacao, 'geometria_corrigida', r.geometria_corrigida${COLUNAS_TEMATICAS}), 'geometry', ST_AsGeoJSON(r.geometry)::JSON)), '[]'::JSON))::VARCHAR AS fc
    FROM recorte_geo r`)
  return new Blob([fc as string], { type: 'application/geo+json' })
}
