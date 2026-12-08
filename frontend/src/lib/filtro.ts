export type Filtros = {
  municipio?: number
  status?: string
  condicao?: string
  mudouDesde?: string // AAAA-MM-DD
  areaMin?: number
  areaMax?: number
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
  return { onde: onde.length ? ` WHERE ${onde.join(' AND ')}` : '', params }
}

export const temFiltro = (f: Filtros) => montarFiltro(f).params.length > 0
