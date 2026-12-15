import { expect, it } from 'vitest'
import { interpretar } from './busca'

const perto = (c: ReturnType<typeof interpretar>, lat: number, lon: number) => {
  expect(c?.tipo).toBe('ponto')
  if (c?.tipo !== 'ponto') return
  expect(c.lat).toBeCloseTo(lat, 4)
  expect(c.lon).toBeCloseTo(lon, 4)
}

it('lê coordenada decimal em vários formatos', () => {
  perto(interpretar('2.8235, -60.6758'), 2.8235, -60.6758)
  perto(interpretar('2.8235 -60.6758'), 2.8235, -60.6758)
  perto(interpretar('2,8235; -60,6758'), 2.8235, -60.6758)
  perto(interpretar('2,8235, -60,6758'), 2.8235, -60.6758)
  perto(interpretar('-160.5, 2.8235'), 2.8235, -160.5)   // invertida: só dá para saber quando passa de 90
})

it('lê graus, minutos e segundos, com O ou W para oeste', () => {
  perto(interpretar(`2°49'24.6"N 60°40'32.9"W`), 2.823500, -60.675806)
  perto(interpretar(`2°49'24.6"N 60°40'32.9"O`), 2.823500, -60.675806)
  perto(interpretar(`3°30'S, 61°15'W`), -3.5, -61.25)
})

it('lê links de mapa', () => {
  perto(interpretar('https://www.google.com/maps/@2.8235,-60.6758,15z'), 2.8235, -60.6758)
  perto(interpretar('https://maps.google.com/?q=2.8235,-60.6758'), 2.8235, -60.6758)
  perto(interpretar('https://www.openstreetmap.org/#map=15/2.8235/-60.6758'), 2.8235, -60.6758)
})

it('o resto é texto: código, pedaço de código, município', () => {
  expect(interpretar('RR-1400407-0A69')).toEqual({ tipo: 'texto', q: 'RR-1400407-0A69' })
  expect(interpretar('0A698D')).toEqual({ tipo: 'texto', q: '0A698D' })
  expect(interpretar('1400407')).toEqual({ tipo: 'texto', q: '1400407' })
  expect(interpretar('boa vista')).toEqual({ tipo: 'texto', q: 'boa vista' })
  expect(interpretar('   ')).toBeNull()
  expect(interpretar('200.5, 300.1')).toEqual(null)                   // fora da Terra
})
