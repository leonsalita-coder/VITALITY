import { describe, it, expect } from 'vitest'
import { convertWeight, LB_PER_KG } from '../../lib/train/units'

describe('convertWeight', () => {
  it('is a no-op within the same unit', () => {
    expect(convertWeight(100, 'lb', 'lb')).toBe(100)
    expect(convertWeight(100, 'kg', 'kg')).toBe(100)
  })

  it('converts kg to lb using the exact constant', () => {
    expect(convertWeight(100, 'kg', 'lb')).toBeCloseTo(100 * LB_PER_KG, 2)
  })

  it('converts lb to kg using the exact constant', () => {
    expect(convertWeight(220, 'lb', 'kg')).toBeCloseTo(220 / LB_PER_KG, 2)
  })

  it('round-trips within rounding tolerance', () => {
    const back = convertWeight(convertWeight(100, 'kg', 'lb'), 'lb', 'kg')
    expect(back).toBeCloseTo(100, 1)
  })
})
