import { SOBREPOSICOES, TEMAS, type Filtros, type Sobreposicao, type Tema } from './filtro'

/** Filtros + destaque <-> query string do hash, com os nomes de parâmetro da API. */
export function escreverEstado(f: Filtros, destacar: boolean): string {
  const q = new URLSearchParams()
  const por = (k: string, v: string | number | undefined) => { if (v !== undefined && v !== '') q.set(k, String(v)) }
  por('municipio', f.municipio)
  por('status', f.status)
  por('condicao', f.condicao)
  por('mudou_desde', f.mudouDesde)
  por('area_min', f.areaMin)
  por('area_max', f.areaMax)
  por('tema', f.tema)
  por('sobreposicao', f.sobreposicao)
  if (destacar) q.set('mudou', '1')
  return q.toString()
}

export function lerEstado(texto: string): { filtros: Filtros; destacar: boolean } {
  const q = new URLSearchParams(texto)
  const num = (k: string) => {
    const v = q.get(k)
    return v === null || v === '' || Number.isNaN(Number(v)) ? undefined : Number(v)
  }
  const txt = (k: string) => q.get(k) || undefined
  const data = txt('mudou_desde')
  const tema = txt('tema')
  const sob = txt('sobreposicao')
  const f: Filtros = {
    municipio: num('municipio'),
    status: txt('status'),
    condicao: txt('condicao'),
    mudouDesde: data && /^\d{4}-\d{2}-\d{2}$/.test(data) ? data : undefined,
    areaMin: num('area_min'),
    areaMax: num('area_max'),
    tema: tema && Object.hasOwn(TEMAS, tema) ? (tema as Tema) : undefined,
    sobreposicao: sob && Object.hasOwn(SOBREPOSICOES, sob) ? (sob as Sobreposicao) : undefined,
  }
  return {
    filtros: Object.fromEntries(Object.entries(f).filter(([, v]) => v !== undefined)) as Filtros,
    destacar: q.get('mudou') === '1',
  }
}
