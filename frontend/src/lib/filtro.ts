/** Temas ambientais declarados e a coluna de área (ha) de cada um em imoveis.parquet. */
export const TEMAS = {
  reserva_legal: { nome: 'Reserva Legal', coluna: 'area_reserva_legal_ha' },
  app: { nome: 'APP', coluna: 'area_app_ha' },
  vegetacao_nativa: { nome: 'Vegetação nativa', coluna: 'area_vegetacao_nativa_ha' },
  area_consolidada: { nome: 'Área consolidada', coluna: 'area_consolidada_ha' },
} as const
export type Tema = keyof typeof TEMAS

/** Sobreposições que o próprio Sicar calcula (colunas sobreposicao_*). */
export const SOBREPOSICOES = {
  area_indigena: 'Terra indígena',
  unidade_conservacao: 'Unidade de conservação',
  quilombo: 'Território quilombola',
  area_embargada: 'Área embargada',
  terras_da_uniao: 'Terras da União',
} as const
export type Sobreposicao = keyof typeof SOBREPOSICOES

export type Filtros = {
  municipio?: number
  status?: string
  condicao?: string
  mudouDesde?: string // AAAA-MM-DD
  areaMin?: number
  areaMax?: number
  tema?: Tema
  sobreposicao?: Sobreposicao
}

type Valor = string | number | undefined

/** Mesma semântica do filtro da API (backend/app.py): campo vazio não filtra. */
export function montarFiltro(f: Filtros): { onde: string; params: (string | number)[] } {
  const onde: string[] = []
  const params: (string | number)[] = []
  const somar = (condicao: string, valor: Valor) => {
    if (valor === undefined || valor === '' || (typeof valor === 'number' && Number.isNaN(valor))) return
    onde.push(condicao)
    params.push(valor)
  }
  somar('cod_municipio_ibge = ?', f.municipio)
  somar('status_imovel = ?', f.status)
  somar('condicao = ?', f.condicao)
  somar('area >= ?', f.areaMin)
  somar('area <= ?', f.areaMax)
  somar('cod_imovel IN (SELECT cod_imovel FROM mudancas WHERE data_para >= CAST(? AS DATE))', f.mudouDesde)
  // sem parâmetro: só entram nomes da lista fixa acima
  if (f.tema && f.tema in TEMAS) onde.push(`${TEMAS[f.tema].coluna} > 0`)
  if (f.sobreposicao && f.sobreposicao in SOBREPOSICOES) onde.push(`sobreposicao_${f.sobreposicao} > 0`)
  return { onde: onde.length ? ` WHERE ${onde.join(' AND ')}` : '', params }
}

export const temFiltro = (f: Filtros) => montarFiltro(f).onde !== ''
