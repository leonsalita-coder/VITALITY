import { describe, it, expect } from 'vitest'
import { describeMeasure, snap, type ProgressionExercise } from '../../lib/train/progression'
import { defaultPlateConfig, snapToLoadable } from '../../lib/train/plates'

const ex = (over: Partial<ProgressionExercise> = {}): ProgressionExercise => ({ reps: 5, ...over })

describe('a load still snaps to the same plates it always did', () => {
  it('agrees with the plate tables at every weight up to 500', () => {
    const plates = defaultPlateConfig()
    const bar = ex({ loading: 'barbell', plates })
    for (let w = 1; w <= 500; w++) expect(snap('load', w, bar), `${w} lb`).toBe(snapToLoadable(w, plates))
    expect(snap('load', 187, bar)).toBe(185)
  })

  it.each([
    ['lb', 'barbell', 187, 185], ['lb', 'dumbbell', 43, 45], ['lb', 'stack', 94, 90],
    ['kg', 'barbell', 61, 60], ['kg', 'dumbbell', 23, 24], ['kg', 'stack', 48, 50],
  ] as const)('%s %s: %d goes to %d', (unit, loading, from, to) => {
    expect(snap('load', from, ex({ unit, loading }))).toBe(to)
  })

  it('takes its step from the working weight, not the scaled one', () => {
    /* 128.25 on its own is light enough for a 2.5 lb grid. */
    expect(snap('load', 128.25, ex(), 135)).toBe(130)
    expect(snap('load', 128.25, ex())).toBe(127.5)
  })

  it('snaps help from a machine on the same grid', () => {
    expect(snap('assistance', 37, ex({ loading: 'stack' }))).toBe(40)
  })
})

describe('the other measures snap to what a person could do', () => {
  it('has no half rep and no half second', () => {
    expect(snap('reps', 8.4, ex())).toBe(8)
    expect(snap('duration', 62.6, ex())).toBe(63)
  })

  it.each([
    ['m', 43, 45], ['yd', 101, 100], ['km', 5.037, 5], ['mi', 3.14, 3.1],
  ] as const)('a distance in %s: %d goes to %d', (distanceUnit, from, to) => {
    expect(snap('distance', from, ex({ distanceUnit }))).toBe(to)
  })

  it('honours a finer step somebody chose', () => {
    expect(snap('distance', 43, ex({ incrementMetres: 1 }))).toBe(43)
  })

  it('never goes below nothing', () => {
    for (const m of ['load', 'assistance', 'reps', 'duration', 'distance'] as const) {
      expect(snap(m, -5, ex()), m).toBe(0)
      expect(snap(m, NaN, ex()), m).toBe(0)
    }
  })
})

describe('a measure reads the way a person says it', () => {
  it.each([
    ['load', 135, 'lb', '135 lb'], ['load', 60, 'kg', '60 kg'], ['load', 0, 'lb', 'bodyweight'],
    ['assistance', 40, 'lb', '40 lb'], ['reps', 8, undefined, '8 reps'],
    ['duration', 60, 's', '60s'], ['duration', 599, 's', '599s'], ['duration', 1500, 's', '25:00'],
    ['duration', 3725, 's', '1:02:05'], ['distance', 40, 'm', '40m'], ['distance', 5, 'km', '5 km'],
  ] as const)('%s %d %s is "%s"', (measure, value, unit, text) => {
    expect(describeMeasure(measure, value, unit)).toBe(text)
  })
})
