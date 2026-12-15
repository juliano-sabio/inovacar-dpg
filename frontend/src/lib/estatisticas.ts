import { SOBREPOSICOES, TEMAS, type Sobreposicao, type Tema } from './filtro'

export type Consulta = (sql: string, params?: unknown[]) => Promise<Record<string, unknown>[]>

export type Estatisticas = {
  imoveis: number
  areaHa: number
  comSobreposicao: number
  corrigidas: number
  porStatus: { status: string; imoveis: number; area: number }[]
  porCondicao: { condicao: string; imoveis: number }[]
}
export type LinhaMunicipio = {
  cod: number; municipio: string; imoveis: number; area: number; ativos: number; comSobreposicao: number
}

// imóvel com sobreposição = aparece em qualquer lado de um par (como sob_lado na API)
const COM_SOB = `SELECT cod_imovel_a AS cod FROM sobreposicoes UNION SELECT cod_imovel_b FROM sobreposicoes`

/** Mesma semântica de /estatisticas/{cod_municipio_ibge}; sem município, a UF inteira. */
export async function estatisticas(q: Consulta, municipio?: number): Promise<Estatisticas> {
  const onde = municipio === undefined ? '' : ' WHERE cod_municipio_ibge = ?'
  const p = municipio === undefined ? [] : [municipio]
  const [t] = await q(
    `SELECT count(*)::INTEGER AS n, coalesce(sum(area), 0)::DOUBLE AS area,
            count(*) FILTER (WHERE cod_imovel IN (${COM_SOB}))::INTEGER AS sob,
            count(*) FILTER (WHERE geometria_corrigida)::INTEGER AS corr
     FROM imoveis${onde}`, p)
  const status = await q(
    `SELECT status_imovel AS status, count(*)::INTEGER AS imoveis, coalesce(sum(area), 0)::DOUBLE AS area
     FROM imoveis${onde} GROUP BY 1 ORDER BY 2 DESC`, p)
  const cond = await q(
    `SELECT coalesce(condicao, 'Sem condição') AS condicao, count(*)::INTEGER AS imoveis
     FROM imoveis${onde} GROUP BY 1 ORDER BY 2 DESC`, p)
  return {
    imoveis: t.n as number, areaHa: t.area as number, comSobreposicao: t.sob as number,
    corrigidas: t.corr as number,
    porStatus: status as Estatisticas['porStatus'], porCondicao: cond as Estatisticas['porCondicao'],
  }
}

export async function porMunicipio(q: Consulta): Promise<LinhaMunicipio[]> {
  const l = await q(
    `SELECT cod_municipio_ibge::INTEGER AS cod, any_value(municipio) AS municipio, count(*)::INTEGER AS imoveis,
            coalesce(sum(area), 0)::DOUBLE AS area, count(*) FILTER (WHERE status_imovel = 'AT')::INTEGER AS ativos,
            count(*) FILTER (WHERE cod_imovel IN (${COM_SOB}))::INTEGER AS "comSobreposicao"
     FROM imoveis GROUP BY 1 ORDER BY imoveis DESC, municipio`)
  return l as LinhaMunicipio[]
}

export type Ambiental = {
  temas: { tema: Tema; imoveis: number; area: number }[]
  sobre: { sobreposicao: Sobreposicao; imoveis: number }[]
}

/** Temas declarados e sobreposições apontadas pelo Sicar; mesma semântica de area_por_tema_ha e
 *  imoveis_sobre em /estatisticas/{cod_municipio_ibge}. */
export async function ambiental(q: Consulta, municipio?: number): Promise<Ambiental> {
  const onde = municipio === undefined ? '' : ' WHERE cod_municipio_ibge = ?'
  const p = municipio === undefined ? [] : [municipio]
  const [l] = await q(`SELECT ${[
    ...Object.entries(TEMAS).flatMap(([t, { coluna }]) => [
      `count(*) FILTER (WHERE ${coluna} > 0)::INTEGER AS "n_${t}"`, `coalesce(sum(${coluna}), 0)::DOUBLE AS "a_${t}"`]),
    ...Object.keys(SOBREPOSICOES).map((s) => `count(*) FILTER (WHERE sobreposicao_${s} > 0)::INTEGER AS "s_${s}"`),
  ].join(', ')} FROM imoveis${onde}`, p)
  return {
    temas: (Object.keys(TEMAS) as Tema[]).map((t) => ({ tema: t, imoveis: l[`n_${t}`] as number, area: l[`a_${t}`] as number })),
    sobre: (Object.keys(SOBREPOSICOES) as Sobreposicao[]).map((s) => ({ sobreposicao: s, imoveis: l[`s_${s}`] as number })),
  }
}
