import { expect, test } from 'vitest'
import { diasDesde } from './status'

test('diasDesde conta dias inteiros até hoje', () => {
  const hoje = new Date('2026-12-21T15:00:00')
  expect(diasDesde('2026-12-21', hoje)).toBe(0)
  expect(diasDesde('2026-12-15', hoje)).toBe(6)
  expect(diasDesde('2026-12-12', hoje)).toBe(9)
})
