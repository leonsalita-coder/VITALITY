import { describe, it, expect } from 'vitest'
import { beats, bestEffort, comparable, declaredTarget, targetFor, unitFor } from '../../lib/train/target'
import { suggestTarget, type ProgressionExercise } from '../../lib/train/progression'
import { classifyPR } from '../../lib/train/records'
import type { DeloadRecord } from '../../lib/train/deload'
import type { Measures } from '../../lib/train/measures'
import type { HistoryEntry, SetKind } from '../../lib/train/sets'

/**
 * Direction belongs to the target, not the measure.
 *
 * Duration is the measure that proves it: the same number going up is a
 * better plank and a worse 5k.
 */
const NOW = new Date(2026, 8, 22, 12).getTime()

const session = (day: number, kind: SetKind, ...sets: Measures[]): HistoryEntry => ({
  date: `2026-09-${String(day).padStart(2, '0')}`, kg: 0, unit: 'lb', sets: sets.map((measures) => ({ kind, measures })),
})
const secs = (value: number) => ({ duration: { value, unit: 's' as const } })
const metres = (value: number) => ({ distance: { value, unit: 'm' as const } })
const run = (day: number, m: number, s: number) => session(day, 'time_distance', { ...metres(m), ...secs(s) })

const FIVE_K = { fixed: ['distance' as const], progressed: { measure: 'duration' as const, direction: 'lower' as const } }
const HALF_HOUR = { fixed: ['duration' as const], progressed: { measure: 'distance' as const, direction: 'higher' as const } }
const racer: ProgressionExercise = { reps: 0, kind: 'time_distance', target: FIVE_K }
const pr = (history: HistoryEntry[], m: number, s: number, target: object = FIVE_K) =>
  classifyPR(history, { kind: 'time_distance', metres: m, seconds: s, target }, NOW)

describe('what each exercise improves', () => {
  it.each([
    ['reps_weight', false, 'load', 'higher'], ['reps_weight', true, 'assistance', 'lower'],
    ['bodyweight', false, 'reps', 'higher'], ['reps_only', false, 'reps', 'higher'],
    ['time', false, 'duration', 'higher'], ['distance', false, 'distance', 'higher'],
    ['time_distance', false, 'distance', 'higher'],
  ] as const)('%s (assisted: %s) improves %s, %s', (kind, assisted, measure, direction) => {
    expect(targetFor(kind, assisted).progressed).toEqual({ measure, direction })
  })

  it('a declaration wins over the kind', () => {
    expect(targetFor('time_distance', false, FIVE_K).progressed).toEqual({ measure: 'duration', direction: 'lower' })
  })

  it('declaring null is a statement; declaring nonsense is not', () => {
    expect(targetFor('reps_only', false, { progressed: null }).progressed).toBeNull()
    for (const typo of [{}, { progressed: undefined }, { progressed: { measure: 'vibes', direction: 'higher' } },
      { progressed: { measure: 'reps', direction: 'sideways' } }, 'none', null]) {
      expect(targetFor('reps_only', false, typo).progressed, JSON.stringify(typo))
        .toEqual({ measure: 'reps', direction: 'higher' })
    }
  })

  it('equal is never better, either way', () => {
    expect(beats(5, 5, 'higher')).toBe(false)
    expect(beats(5, 5, 'lower')).toBe(false)
    expect(beats(6, 5, 'higher')).toBe(true)
    expect(beats(6, 5, 'lower')).toBe(false)
  })
})

describe('nobody is congratulated for getting slower', () => {
  const history = [run(1, 5000, 1500), run(8, 5000, 1480)]

  it('a faster 5k is a record and a slower one is not', () => {
    expect(pr(history, 5000, 1470)).toMatchObject({ kind: 'time', unit: 's', scope: 'all-time' })
    expect(pr(history, 5000, 1600).kind).toBeNull()
    expect(pr(history, 5000, 1480).kind).toBeNull()
  })

  it('the same two numbers on a plank go the other way', () => {
    const held = [session(1, 'time', secs(60))]
    expect(classifyPR(held, { kind: 'time', seconds: 70 }, NOW).kind).toBe('time')
    expect(classifyPR(held, { kind: 'time', seconds: 50 }, NOW).kind).toBeNull()
  })

  it('the next 5k target is faster', () => {
    const next = suggestTarget(history, racer, NOW)
    expect(next.progressed).toEqual({ measure: 'duration', value: 1475, unit: 's', direction: 'lower' })
    expect(next.metres).toBe(5000)
    expect(next.reason).toBe('−5s — clean 1×24:40 last time')
  })

  it('a slower 5k holds, and says it went up', () => {
    const next = suggestTarget([run(1, 5000, 1480), run(8, 5000, 1500)], racer, NOW)
    expect(next.basis).toBe('miss')
    expect(next.seconds).toBe(1500)
    expect(next.reason).toBe('holding at 25:00 — up from 24:40 last time')
  })

  it('never asks for a time of nothing', () => {
    const next = suggestTarget([run(1, 20, 4)], racer, NOW)
    expect(next.seconds).toBe(4)
    expect(next.reason).toContain('no smaller step')
  })

  it('an unfilled time is not the fastest ever run', () => {
    expect(bestEffort(run(1, 5000, 0), targetFor('time_distance', false, FIVE_K))).toBeNull()
    expect(pr([run(1, 5000, 0), ...history], 5000, 1470).kind).toBe('time')
    expect(pr(history, 5000, 0).kind).toBeNull()
  })

  it('with nothing on record it asks, rather than starting at five seconds', () => {
    const next = suggestTarget([], racer, NOW)
    expect(next).toMatchObject({ progressed: null, seconds: null, basis: 'unknown', estimated: true })
    expect(next.reason).toContain('nothing on record yet')
  })
})

describe('only like is compared with like', () => {
  it('a 5k does not beat a 10k for being shorter', () => {
    expect(pr([run(1, 10000, 3200)], 5000, 1500).kind).toBeNull()
    expect(pr([run(1, 10000, 3200), run(2, 5000, 1550)], 5000, 1500).kind).toBe('time')
  })

  it('a 10k in between does not read as a slow 5k', () => {
    const next = suggestTarget([run(1, 5000, 1500), run(4, 10000, 3200), run(8, 5000, 1490)], racer, NOW)
    expect(next).toMatchObject({ basis: 'clean', seconds: 1485, metres: 5000 })
  })

  it('the watch does not have to agree to the metre', () => {
    const t = targetFor('time_distance', false, FIVE_K)
    expect(comparable({ distance: 5000 }, { distance: 5020 }, t)).toBe(true)
    expect(comparable({ distance: 5000 }, { distance: 5200 }, t)).toBe(false)
    expect(comparable({ distance: 5000 }, {}, t)).toBe(false)
  })

  it('thirty minutes goes further, not faster', () => {
    const history = [run(1, 5000, 1800)]
    expect(pr(history, 5200, 1800, HALF_HOUR)).toMatchObject({ kind: 'distance', unit: 'm' })
    expect(pr(history, 4800, 1800, HALF_HOUR).kind).toBeNull()
    const next = suggestTarget(history, { reps: 0, kind: 'time_distance', target: HALF_HOUR }, NOW)
    expect(next.progressed).toEqual({ measure: 'distance', value: 5010, unit: 'm', direction: 'higher' })
    expect(next.seconds).toBe(1800)
  })
})

describe('the lifts that were already here', () => {
  it('a squat still progresses load, and now says so', () => {
    const history: HistoryEntry[] = [{ date: '2026-09-20', kg: 225, sets: [{ w: 225, r: 5 }, { w: 225, r: 5 }] }]
    const next = suggestTarget(history, { reps: 5, loading: 'barbell' }, NOW)
    expect(next.progressed).toEqual({ measure: 'load', value: 230, unit: 'lb', direction: 'higher' })
    expect(next.weight).toBe(230)
  })

  it('assisted work progresses toward less help', () => {
    const history: HistoryEntry[] = [{ date: '2026-09-20', kg: 40, sets: [{ w: 40, r: 5, assisted: true }] }]
    const next = suggestTarget(history, { reps: 5, assisted: true, loading: 'stack' }, NOW)
    expect(next.progressed).toEqual({ measure: 'assistance', value: 30, unit: 'lb', direction: 'lower' })
  })

  it('more pull-ups than ever is a record, which it never used to be', () => {
    const history = [session(1, 'bodyweight', { reps: { value: 8 } })]
    expect(classifyPR(history, { kind: 'bodyweight', reps: 10 }, NOW)).toMatchObject({ kind: 'reps', unit: 'reps' })
    expect(classifyPR(history, { kind: 'bodyweight', reps: 8 }, NOW).kind).toBeNull()
  })

  it('a heavier belt is still a record', () => {
    const history: HistoryEntry[] = [{ date: '2026-09-01', kg: 25, sets: [{ kind: 'weighted_bodyweight', w: 25, r: 5 }] }]
    expect(classifyPR(history, { kind: 'weighted_bodyweight', weight: 45, reps: 5, e1rmValid: false }, NOW).kind).toBe('weight')
  })

  it('a sprint is no longer told its distance as a time', () => {
    const next = suggestTarget([run(20, 20, 4)], { reps: 0, kind: 'time_distance' }, NOW)
    expect(next.metres).toBe(30)
    expect(next.seconds).toBeNull()
  })
})

describe('something with no next target', () => {
  const pickup: ProgressionExercise = { reps: 0, kind: 'time', target: { progressed: null } }

  it('suggests nothing and says why, however much history there is', () => {
    for (const history of [[], [session(1, 'time', secs(3600)), session(8, 'time', secs(4200))]]) {
      const next = suggestTarget(history, pickup, NOW)
      expect(next).toMatchObject({
        progressed: null, weight: null, reps: null, seconds: null, metres: null, basis: 'none', estimated: false,
      })
      expect(next.reason).toContain('no next target')
    }
  })

  it('cannot set a record', () => {
    const history = [session(1, 'time', secs(3600))]
    const candidate = { kind: 'time' as const, seconds: 9999 }
    expect(classifyPR(history, candidate, NOW).kind).toBe('time')
    expect(classifyPR(history, { ...candidate, target: pickup.target }, NOW).kind).toBeNull()
  })
})

describe('a deload on a measure that is not a load', () => {
  const held = [session(1, 'time', secs(60)), session(2, 'time', secs(60))]
  const deload: DeloadRecord = {
    state: 'deloading', kind: 'intensity', priorWeight: 60, since: '2026-09-02', sessions: 0,
    confidence: 'measured', measure: 'duration', direction: 'higher',
  }
  const ask = (over: Partial<DeloadRecord> = {}, ex: Partial<ProgressionExercise> = {}) =>
    suggestTarget(held, { reps: 0, kind: 'time', deload: { ...deload, ...over }, ...ex }, NOW)

  it('eases the hold instead of adding to it', () => {
    expect(ask()).toMatchObject({
      basis: 'deload', seconds: 54, weight: null, reason: 'holding at 54s — deload, 1 of 2',
      progressed: { measure: 'duration', value: 54, unit: 's' },
    })
    expect(ask({ kind: 'volume' })).toMatchObject({ seconds: 60, reason: expect.stringContaining('60s — 33% fewer sets') })
    expect(ask({ state: 'reapproach' })).toMatchObject({ seconds: 57, reason: 'back to 57s — easing out of the deload' })
  })

  it('a record from before the measure was stored is read in what the lift progresses', () => {
    const { measure: _m, direction: _d, ...old } = deload
    expect(suggestTarget(held, { reps: 0, kind: 'time', deload: old }, NOW)).toMatchObject({ basis: 'deload', seconds: 54 })
  })

  it('a record in another measure is ignored: 60 seconds is not 60 pounds', () => {
    expect(ask({ measure: 'load' })).toMatchObject({ basis: 'clean', seconds: 65 })
  })

  it('a race eases off by running slower over the same distance', () => {
    const races = [run(1, 5000, 1500), run(2, 5000, 1500)]
    const next = suggestTarget(races, { ...racer, deload: { ...deload, priorWeight: 1500, direction: 'lower' } }, NOW)
    expect(next).toMatchObject({ basis: 'deload', metres: 5000 })
    expect(next.seconds!).toBeGreaterThan(1500)
  })
})

describe('what a declaration is allowed to say', () => {
  it('nothing usable is null, and "nothing progresses" is not nothing', () => {
    expect(declaredTarget(undefined)).toBeNull()
    expect(declaredTarget('load')).toBeNull()
    expect(declaredTarget({})).toBeNull()
    expect(declaredTarget({ progressed: { measure: 'vibes', direction: 'higher' } })).toBeNull()
    expect(declaredTarget({ progressed: { measure: 'load', direction: 'sideways' } })).toBeNull()
    expect(declaredTarget({ progressed: null })).toEqual({ fixed: [], recorded: [], progressed: null })
    expect(declaredTarget({ ...FIVE_K, recorded: ['load'] })).toEqual({ ...FIVE_K, recorded: ['load'] })
  })

  it('an unusable declaration does not cost a belted pull-up its weight record', () => {
    const history = [session(1, 'weighted_bodyweight', { load: { value: 25, unit: 'lb' }, reps: { value: 5 } })]
    const candidate = { kind: 'weighted_bodyweight' as const, weight: 45, reps: 3, target: {} }
    expect(classifyPR(history, candidate, NOW).kind).not.toBeNull()
  })

  it('every measure has a unit', () => {
    expect(['load', 'assistance', 'reps', 'duration', 'distance'].map((m) => unitFor(m as never, 'kg')))
      .toEqual(['kg', 'kg', 'reps', 's', 'm'])
    expect(unitFor('load')).toBe('lb')
  })
})

describe('the edges of a fair comparison', () => {
  const target = targetFor('time_distance', false, FIVE_K)

  it('half a percent is still the same distance, and more is not', () => {
    expect(comparable({ distance: 1000 }, { distance: 995 }, target)).toBe(true)
    expect(comparable({ distance: 1000 }, { distance: 994 }, target)).toBe(false)
  })

  it('a distance nobody logged matches nothing', () => {
    expect([comparable({}, { distance: 5000 }, target), comparable({ distance: 5000 }, {}, target), comparable({}, {}, target)])
      .toEqual([false, false, false])
  })

  it('there is no best at something with nothing to improve', () => {
    const game = session(1, 'time', secs(3600))
    expect(bestEffort(game, targetFor('time'))?.value).toBe(3600)
    expect(bestEffort(game, targetFor('time', false, { progressed: null }))).toBeNull()
  })
})
