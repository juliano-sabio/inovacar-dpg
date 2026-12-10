import type { Consulta } from './estatisticas'

export const LIMITE = 1000 // o mesmo de POST /verificacao

/** Separa por linha, vírgula, ponto e vírgula ou espaço; descarta vazios e mantém ordem e repetidos (como a API). */
export function parseCodigos(texto: string) {
  const codigos = texto.split(/[\s,;]+/).filter(Boolean)
  return { codigos, excedeu: codigos.length > LIMITE }
}

export type Verificado = {
  cod_imovel: string; encontrado: boolean; status_imovel: string | null; condicao: string | null
  area: number | null; municipio: string | null; sobreposicoes: number
  ultima_mudanca: string | null; campos: string | null
}

const lit = (s: string) => `'${s.replaceAll("'", "''")}'`

/** Um resultado por código, na ordem de entrada. Os códigos entram como literais escapados (o wasm não passa lista como parâmetro). */
export async function verificar(q: Consulta, codigos: string[]): Promise<Verificado[]> {
  if (codigos.length === 0) return []
  const valores = codigos.map((c, i) => `(${i}, ${lit(c)})`).join(',')
  const l = await q(
    `WITH q(pos, cod) AS (VALUES ${valores}),
     sob AS (SELECT cod, count(*)::INTEGER AS n FROM
               (SELECT cod_imovel_a AS cod FROM sobreposicoes UNION ALL SELECT cod_imovel_b FROM sobreposicoes)
             GROUP BY cod),
     ult AS (SELECT cod_imovel, data_para::VARCHAR AS data, string_agg(campo, ', ' ORDER BY campo) AS campos
             FROM mudancas GROUP BY cod_imovel, data_para
             QUALIFY row_number() OVER (PARTITION BY cod_imovel ORDER BY data_para DESC) = 1)
     SELECT q.cod AS cod_imovel, i.cod_imovel IS NOT NULL AS encontrado, i.status_imovel, i.condicao, i.area,
            i.municipio, coalesce(sob.n, 0)::INTEGER AS sobreposicoes, ult.data AS ultima_mudanca, ult.campos
     FROM q LEFT JOIN imoveis i ON i.cod_imovel = q.cod
     LEFT JOIN sob ON sob.cod = q.cod LEFT JOIN ult ON ult.cod_imovel = q.cod
     ORDER BY q.pos`)
  return l as Verificado[]
}

const aspas = (v: unknown) => {
  const s = v === null || v === undefined ? '' : String(v)
  return /[",\n;]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s
}

export function paraCSV(l: Verificado[]) {
  const cab = ['cod_imovel', 'encontrado', 'status_imovel', 'condicao', 'area_ha', 'municipio', 'sobreposicoes',
    'ultima_mudanca', 'campos_alterados'] as const
  const linhas = l.map((r) => [r.cod_imovel, r.encontrado ? 'sim' : 'nao', r.status_imovel, r.condicao, r.area,
    r.municipio, r.sobreposicoes, r.ultima_mudanca, r.campos].map(aspas).join(','))
  return '﻿' + [cab.join(','), ...linhas].join('\r\n') + '\r\n'
}
