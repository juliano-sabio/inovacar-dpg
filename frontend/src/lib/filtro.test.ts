import path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { beforeAll, expect, it } from 'vitest'
import { montarFiltro, type Filtros } from './filtro'

const aqui = path.dirname(fileURLToPath(import.meta.url))
const dist = path.resolve(aqui, '../../node_modules/@duckdb/duckdb-wasm/dist')
const duckdb = createRequire(import.meta.url)(path.join(dist, 'duckdb-node-blocking.cjs'))
const AMOSTRA = path.resolve(aqui, '../../../sample-data/fotografia_rr_2026-12-08.parquet').replaceAll('\\', '/')

// eslint-disable-next-line @typescript-eslint/no-explicit-any
let con: any

beforeAll(async () => {
  const db = await duckdb.createDuckDB(
    { mvp: { mainModule: path.join(dist, 'duckdb-mvp.wasm'), mainWorker: '' },
      eh: { mainModule: path.join(dist, 'duckdb-eh.wasm'), mainWorker: '' } },
    new duckdb.ConsoleLogger(duckdb.LogLevel.WARNING), duckdb.NODE_RUNTIME)
  await db.instantiate()
  con = db.connect()
  con.query(`CREATE TABLE imoveis AS SELECT * EXCLUDE geometry FROM '${AMOSTRA}'`)
  // colunas da coleta temática: os dois primeiros códigos têm APP; o primeiro está sobre terra indígena
  con.query(`CREATE OR REPLACE TABLE imoveis AS SELECT *,
               CASE WHEN row_number() OVER (ORDER BY cod_imovel) <= 2 THEN 10.0 END AS area_app_ha,
               CASE WHEN row_number() OVER (ORDER BY cod_imovel) = 1 THEN 5.0 ELSE 0 END AS sobreposicao_area_indigena
             FROM imoveis`)
  // três imóveis mudaram em 15/12
  con.query(`CREATE TABLE mudancas AS SELECT cod_imovel, DATE '2026-12-15' AS data_para
             FROM imoveis ORDER BY cod_imovel LIMIT 3`)
})

function contar(f: Filtros): number {
  const { onde, params } = montarFiltro(f)
  return Number(con.prepare(`SELECT count(*) AS n FROM imoveis${onde}`).query(...params).toArray()[0].n)
}

// mesmos números da API (backend/test_app.py) e da amostra medida em 08/12/2026
it('sem filtro traz tudo', () => expect(contar({})).toBe(210))
it('município e status', () => expect(contar({ municipio: 1400407, status: 'AT' })).toBe(143))
it('faixa de área', () => expect(contar({ areaMin: 10, areaMax: 100 })).toBe(49))
it('condição com acento', () => expect(contar({ condicao: 'Aguardando análise' })).toBe(194))
it('mudou desde', () => {
  expect(contar({ mudouDesde: '2026-12-10' })).toBe(3)
  expect(contar({ mudouDesde: '2026-12-16' })).toBe(0)
})
it('campo vazio não filtra', () => expect(contar({ status: '', areaMin: Number.NaN })).toBe(210))
it('tema declarado e sobreposição do Sicar', () => {
  expect(contar({ tema: 'app' })).toBe(2)
  expect(contar({ sobreposicao: 'area_indigena' })).toBe(1)
  expect(contar({ tema: 'app', sobreposicao: 'area_indigena' })).toBe(1)
  // valor fora da lista não vira SQL
  expect(montarFiltro({ tema: 'x; DROP TABLE imoveis' as never }).onde).toBe('')
})
