import path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { beforeAll, expect, it } from 'vitest'
import { ambiental, estatisticas, porMunicipio } from './estatisticas'
import { LIMITE, parseCodigos, verificar } from './verificacao'
import type { Consulta } from './estatisticas'

const aqui = path.dirname(fileURLToPath(import.meta.url))
const dist = path.resolve(aqui, '../../node_modules/@duckdb/duckdb-wasm/dist')
const duckdb = createRequire(import.meta.url)(path.join(dist, 'duckdb-node-blocking.cjs'))
const AMOSTRA = path.resolve(aqui, '../../../sample-data/fotografia_rr_2026-12-08.parquet').replaceAll('\\', '/')

// eslint-disable-next-line @typescript-eslint/no-explicit-any
let con: any
let primeiroAT = ''
let segundo = ''

// mesma forma de dados.ts: BIGINT vira number
const q: Consulta = async (sql, params = []) => {
  const st = con.prepare(sql)
  const t = st.query(...params).toArray().map((l: { toJSON(): Record<string, unknown> }) =>
    Object.fromEntries(Object.entries(l.toJSON()).map(([k, v]) => [k, typeof v === 'bigint' ? Number(v) : v])))
  st.close()
  return t
}

beforeAll(async () => {
  const db = await duckdb.createDuckDB(
    { mvp: { mainModule: path.join(dist, 'duckdb-mvp.wasm'), mainWorker: '' },
      eh: { mainModule: path.join(dist, 'duckdb-eh.wasm'), mainWorker: '' } },
    new duckdb.ConsoleLogger(duckdb.LogLevel.WARNING), duckdb.NODE_RUNTIME)
  await db.instantiate()
  con = db.connect()
  con.query(`CREATE TABLE imoveis AS SELECT * EXCLUDE geometry,
    (row_number() OVER () <= 5) AS geometria_corrigida FROM '${AMOSTRA}'`) // a amostra não tem a coluna
  const cods = con.query(`SELECT cod_imovel FROM imoveis WHERE status_imovel = 'AT' ORDER BY cod_imovel LIMIT 2`)
    .toArray().map((l: { cod_imovel: string }) => l.cod_imovel)
  ;[primeiroAT, segundo] = cods
  con.query(`CREATE TABLE sobreposicoes AS SELECT '${primeiroAT}' AS cod_imovel_a, '${segundo}' AS cod_imovel_b, 1.5 AS area_ha`)
  con.query(`CREATE TABLE mudancas AS SELECT '${primeiroAT}' AS cod_imovel, DATE '2026-12-01' AS data_de,
    DATE '2026-12-08' AS data_para, 'area' AS campo, '1' AS valor_de, '2' AS valor_para
    UNION ALL SELECT '${primeiroAT}', DATE '2026-12-01', DATE '2026-12-08', 'condicao', 'a', 'b'
    UNION ALL SELECT '${primeiroAT}', DATE '2026-11-01', DATE '2026-12-01', 'area', '0', '1'`)
})

it('estatísticas da UF', async () => {
  const e = await estatisticas(q)
  expect(e.imoveis).toBe(210)
  expect(e.comSobreposicao).toBe(2)
  expect(e.corrigidas).toBe(5)
  expect(e.areaHa).toBeGreaterThan(0)
})
it('estatísticas de Normandia batem com a API', async () => {
  const e = await estatisticas(q, 1400407)
  expect(e.imoveis).toBe(149)
  expect(e.porStatus.find((s) => s.status === 'AT')?.imoveis).toBe(143)
  expect(e.porStatus.reduce((a, s) => a + s.imoveis, 0)).toBe(149)
  expect(e.porCondicao.reduce((a, s) => a + s.imoveis, 0)).toBe(149)
})
it('tabela por município soma a UF e vem por imóveis desc', async () => {
  const l = await porMunicipio(q)
  expect(l.reduce((a, m) => a + m.imoveis, 0)).toBe(210)
  expect(l[0].imoveis).toBeGreaterThanOrEqual(l[l.length - 1].imoveis)
  expect(l.find((m) => m.cod === 1400407)?.imoveis).toBe(149)
})

it('parseCodigos: separadores, vazios e ordem', () => {
  expect(parseCodigos('a, b;c\nd  e\r\n\n,,f').codigos).toEqual(['a', 'b', 'c', 'd', 'e', 'f'])
  expect(parseCodigos('  ').codigos).toEqual([])
  expect(parseCodigos('a a').codigos).toEqual(['a', 'a'])
})
it('parseCodigos: limite', () => {
  const t = (n: number) => Array.from({ length: n }, (_, i) => `RR-${i}`).join('\n')
  expect(parseCodigos(t(LIMITE)).excedeu).toBe(false)
  expect(parseCodigos(t(LIMITE + 1)).excedeu).toBe(true)
})

it('verificar: ordem de entrada, inexistente primeiro', async () => {
  const r = await verificar(q, ['RR-0000000-NAOEXISTE', primeiroAT, "x'y"])
  expect(r.map((x) => x.cod_imovel)).toEqual(['RR-0000000-NAOEXISTE', primeiroAT, "x'y"])
  expect(r[0].encontrado).toBe(false)
  expect(r[1].encontrado).toBe(true)
  expect(r[1].status_imovel).toBe('AT')
  expect(r[1].sobreposicoes).toBe(1)
  expect(r[1].ultima_mudanca).toBe('2026-12-08')
  expect(r[1].campos).toBe('area, condicao')
  expect(r[0].sobreposicoes).toBe(0)
})

it('ambiental: temas declarados e sobreposições do Sicar', async () => {
  // colunas da coleta temática em uma cópia: RL em 2 imóveis de Normandia, um deles sobre terra indígena
  con.query(`CREATE TABLE amb AS SELECT *,
    CASE WHEN cod_imovel IN ('${primeiroAT}', '${segundo}') THEN 40.0 END AS area_reserva_legal_ha,
    NULL::DOUBLE AS area_app_ha, NULL::DOUBLE AS area_vegetacao_nativa_ha, NULL::DOUBLE AS area_consolidada_ha,
    CASE WHEN cod_imovel = '${primeiroAT}' THEN 3.0 ELSE 0 END AS sobreposicao_area_indigena,
    0.0 AS sobreposicao_unidade_conservacao, 0.0 AS sobreposicao_quilombo, 0.0 AS sobreposicao_area_embargada,
    0.0 AS sobreposicao_terras_da_uniao FROM imoveis`)
  const qa: Consulta = (sql, params) => q(sql.replaceAll('FROM imoveis', 'FROM amb'), params)
  const a = await ambiental(qa)
  expect(a.temas.find((t) => t.tema === 'reserva_legal')).toEqual({ tema: 'reserva_legal', imoveis: 2, area: 80 })
  expect(a.temas.find((t) => t.tema === 'app')).toEqual({ tema: 'app', imoveis: 0, area: 0 })
  expect(a.sobre.find((s) => s.sobreposicao === 'area_indigena')?.imoveis).toBe(1)
  expect((await ambiental(qa, 9999999)).temas.every((t) => t.imoveis === 0)).toBe(true)
})
