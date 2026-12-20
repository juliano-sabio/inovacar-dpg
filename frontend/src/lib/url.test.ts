import { expect, test } from 'vitest'
import { lerEstado, escreverEstado } from './url'

test('filtros e destaque vão e voltam pela URL com os nomes da API', () => {
  const f = { municipio: 1400209, status: 'SU', condicao: 'Em análise', mudouDesde: '2026-12-15',
              areaMin: 10, areaMax: 500.5, tema: 'reserva_legal', sobreposicao: 'area_indigena' } as const
  const q = escreverEstado(f, true)
  expect(q).toBe('municipio=1400209&status=SU&condicao=Em+an%C3%A1lise&mudou_desde=2026-12-15' +
                 '&area_min=10&area_max=500.5&tema=reserva_legal&sobreposicao=area_indigena&mudou=1')
  expect(lerEstado(q)).toEqual({ filtros: f, destacar: true })
})

test('sem filtro, URL vazia', () => {
  expect(escreverEstado({}, false)).toBe('')
  expect(lerEstado('')).toEqual({ filtros: {}, destacar: false })
})

test('valor inválido na URL é ignorado, não quebra a consulta', () => {
  expect(lerEstado('municipio=abc&area_min=x&tema=toString&sobreposicao=1&mudou_desde=ontem&status=SU'))
    .toEqual({ filtros: { status: 'SU' }, destacar: false })
})
