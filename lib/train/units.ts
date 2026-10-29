/**
 * The one place lb and kg convert into each other.
 *
 * Nowhere else in this engine does this arithmetic. A stored weight is a
 * number AND its unit, together, always — conversion happens only when
 * rendering a row whose unit differs from the display unit, or when
 * aggregating across rows that disagree. The suggestion/record/plateau
 * path itself never converts: by the time it reads a row, normalizeHistoryUnit
 * (sets.ts) has already made every row agree.
 *
 * Pure and DOM-free.
 */

export type WeightUnit = 'lb' | 'kg'

/** International pound, exact. */
export const LB_PER_KG = 2.2046226218

const tidy = (n: number) => Math.round(n * 100) / 100

/** A weight from one unit to the other. Same unit is a no-op, not a round-trip. */
export function convertWeight(value: number, from: WeightUnit, to: WeightUnit): number {
  if (from === to) return value
  return tidy(from === 'kg' ? value * LB_PER_KG : value / LB_PER_KG)
}
