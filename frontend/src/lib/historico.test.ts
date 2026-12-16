import { expect, test } from 'vitest'
import { frase } from './historico'

test('cada tipo de mudança vira uma frase', () => {
  expect(frase({ campo: 'status_imovel', valor_de: 'PE', valor_para: 'AT' }))
    .toBe('Situação do cadastro passou de Pendente para Ativo.')
  expect(frase({ campo: 'area', valor_de: '1193.6008', valor_para: '1173.7964' }))
    .toBe('Área declarada passou de 1.193,60 ha para 1.173,80 ha (−19,80 ha).')
  expect(frase({ campo: 'area', valor_de: '60.9572', valor_para: '61.0186' }))
    .toBe('Área declarada passou de 60,96 ha para 61,02 ha (+0,06 ha).')
  expect(frase({ campo: 'area', valor_de: '954.0707', valor_para: '954.0709' }))
    .toBe('Área declarada mudou menos de 0,01 ha.')
  expect(frase({ campo: 'condicao', valor_de: 'Aguardando análise', valor_para: 'Em análise' }))
    .toBe('Condição passou de “Aguardando análise” para “Em análise”.')
  expect(frase({ campo: 'geometria', valor_de: null, valor_para: null })).toBe('Perímetro redesenhado.')
  expect(frase({ campo: 'entrada', valor_de: null, valor_para: null })).toBe('Entrou no Sicar.')
  expect(frase({ campo: 'saida', valor_de: null, valor_para: null })).toBe('Saiu do Sicar.')
  expect(frase({ campo: 'outro', valor_de: 'a', valor_para: 'b' })).toBe('outro: a → b.')
})
