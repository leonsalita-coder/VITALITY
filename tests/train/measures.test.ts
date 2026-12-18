import { describe, it, expect } from 'vitest'
import { readFileSync, readdirSync } from 'node:fs'
import {
  convertDistance, logFromSet, measuresInUnit, measuresOf, migrateEntry, migrateHistory, setFromLog,
  type LogRow,
} from '../../lib/train/measures'
import {
  entryScore, normalizeHistoryUnit, setMetres, setReps, setSeconds, setWeight, sidesOf, workingVolume,
  type HistoryEntry,
} from '../../lib/train/sets'
import { mergeExercises } from '../../lib/train/identity'
import { bestE1RM } from '../../lib/train/records'
import { suggestTarget } from '../../lib/train/progression'

/**
 * A migrated row is indistinguishable from one written natively.
 *
 * Each case is one set three ways: what the old code stored, what was
 * typed, and what is stored now. The first goes through the migration and
 * the second through the live write path, and both must arrive at the third
 * exactly.
 */
const CASES: Array<{ name: string; old: Record<string, unknown>; typed: LogRow; now: Record<string, unknown> }> = [
  { name: 'a loaded set', old: { w: 225, r: 5 }, typed: { kg: 225, reps: 5 },
    now: { measures: { load: { value: 225, unit: 'lb' }, reps: { value: 5 } } } },
  { name: 'a plank', old: { kind: 'time', s: 60 }, typed: { kind: 'time', s: 60 },
    now: { kind: 'time', measures: { duration: { value: 60, unit: 's' } } } },
  { name: 'a carry', old: { kind: 'distance', m: 40 }, typed: { kind: 'distance', m: 40 },
    now: { kind: 'distance', measures: { distance: { value: 40, unit: 'm' } } } },
  { name: 'a sprint', old: { kind: 'time_distance', m: 40, s: 6 }, typed: { kind: 'time_distance', m: 40, s: 6 },
    now: { kind: 'time_distance', measures: { duration: { value: 6, unit: 's' }, distance: { value: 40, unit: 'm' } } } },
  { name: 'box jumps', old: { kind: 'reps_only', r: 8 }, typed: { kind: 'reps_only', reps: 8 },
    now: { kind: 'reps_only', measures: { reps: { value: 8 } } } },
  { name: 'an assisted pull-up, whose number is help and not load',
    old: { kind: 'bodyweight', w: 40, r: 6, assisted: true }, typed: { kind: 'bodyweight', kg: 40, reps: 6, assisted: true },
    now: { kind: 'bodyweight', assisted: true, measures: { assistance: { value: 40, unit: 'lb' }, reps: { value: 6 } } } },
  { name: 'each limb on its own',
    old: { w: 50, r: 8, sides: { left: { w: 60, r: 8 }, right: { w: 50, r: 9 } } },
    typed: { kg: 50, reps: 8, sides: { left: { w: 60, r: 8 }, right: { w: 50, r: 9 } } },
    now: { measures: { load: { value: 50, unit: 'lb' }, reps: { value: 8 } },
      sides: { left: { load: { value: 60, unit: 'lb' }, reps: { value: 8 } }, right: { load: { value: 50, unit: 'lb' }, reps: { value: 9 } } } } },
  { name: 'everything that is not a measure',
    old: { w: 100, r: 5, warmup: true, fail: true, amrap: true, perSide: true, rpe: 8.5, at: 123, atEstimated: true },
    typed: { kg: 100, reps: 5, warmup: true, fail: true, amrap: true, perSide: true, rpe: 8.5, at: 123, atEstimated: true },
    now: { warmup: true, fail: true, amrap: true, perSide: true, rpe: 8.5, at: 123, atEstimated: true,
      measures: { load: { value: 100, unit: 'lb' }, reps: { value: 5 } } } },
]

const row = (sets: unknown[], extra: object = {}) =>
  ({ date: '2026-09-14', kg: 225, unit: 'lb', sets, ...extra }) as unknown as HistoryEntry

describe('a migrated row is indistinguishable from one written natively', () => {
  it.each(CASES)('$name', ({ old, typed, now }) => {
    const migrated = migrateEntry(row([old]))
    const native = row([setFromLog(typed, 'lb')])
    expect(migrated).toEqual(row([now]))
    expect(native).toEqual(row([now]))
    /* And to anything that stores or ships it. */
    expect(JSON.parse(JSON.stringify(migrated))).toEqual(JSON.parse(JSON.stringify(native)))
  })

  it.each(CASES)('$name: the engine reads the old row and the new one alike', ({ old }) => {
    const before = row([old])
    const after = migrateEntry(before)
    const read = (e: HistoryEntry) => {
      const set = e.sets![0]
      const body = { bodyweightLb: 180, bodyweightFactor: 1 }
      return {
        weight: setWeight(e, set), reps: setReps(set), seconds: setSeconds(set), metres: setMetres(set),
        sides: sidesOf(set), volume: workingVolume(e, body), score: entryScore(e, body), best: bestE1RM([e]),
        next: suggestTarget([e], { reps: 5, unit: 'lb' }, new Date(2026, 8, 16).getTime()),
        kg: normalizeHistoryUnit([e], 'kg').map((x) => setWeight(x, x.sets![0])),
      }
    }
    expect(after).not.toEqual(before)
    expect(read(after)).toEqual(read(before))
  })

  it('keeps the unit the row was in', () => {
    const migrated = migrateEntry(row([{ w: 100, r: 5 }], { kg: 100, unit: 'kg' }))
    expect(measuresOf(migrated.sets![0]).load).toEqual({ value: 100, unit: 'kg' })
    expect(migrated.kg).toBe(100)
  })

  it('names pounds on a row from before units existed', () => {
    const migrated = migrateEntry(row([{ w: 100, r: 5 }], { unit: undefined }))
    expect(migrated.unit).toBe('lb')
    expect(measuresOf(migrated.sets![0]).load).toEqual({ value: 100, unit: 'lb' })
  })

  it('says so when a set took its weight from the row', () => {
    const migrated = migrateEntry(row([{ r: 5 }]))
    expect(measuresOf(migrated.sets![0]).load).toEqual({ value: 225, unit: 'lb', from: 'inherited' })
  })

  it('does not hand a plank the row weight', () => {
    const migrated = migrateEntry(row([{ kind: 'time', s: 30 }]))
    expect(migrated.sets![0].measures).toEqual({ duration: { value: 30, unit: 's' } })
  })
})

describe('the migration is safe to run', () => {
  it('changes nothing the second time, by reference', () => {
    const once = migrateEntry(row(CASES.map((c) => c.old)))
    expect(migrateEntry(once)).toBe(once)
  })

  it('never edits what it was given', () => {
    const before = row([{ w: 225, r: 5 }])
    const copy = JSON.parse(JSON.stringify(before))
    migrateHistory({ squat: [before] })
    expect(before).toEqual(copy)
  })

  it('leaves a value it cannot read where it was, rather than dropping it', () => {
    const migrated = migrateEntry(row([{ w: 'heavy', r: 5 }], { kg: 0 }))
    expect(migrated.sets![0]).toMatchObject({ w: 'heavy', measures: { reps: { value: 5 } } })
  })

  it('survives every hole stored history has ever had', () => {
    const history = { squat: [null, { date: '2026-09-01', off: true }, row([null, { w: 1, r: 1 }])], bench: null }
    const out = migrateHistory(history) as unknown as { squat: HistoryEntry[]; bench: null }
    expect(out.bench).toBeNull()
    expect(out.squat[0]).toBeNull()
    expect(out.squat[1]).toEqual({ date: '2026-09-01', off: true })
    expect(out.squat[2].sets![1].measures!.load!.value).toBe(1)
    expect(migrateHistory(null)).toBeNull()
  })
})

describe('a measure never loses its unit', () => {
  it('converts a weight and its unit together, and nothing else', () => {
    expect(measuresInUnit({ load: { value: 100, unit: 'kg' }, reps: { value: 5 } }, 'lb'))
      .toEqual({ load: { value: 220.46, unit: 'lb' }, reps: { value: 5 } })
  })

  it('reads a set in its own unit even when the row disagrees', () => {
    /* The row cannot speak for its sets any more: merging two lifts can
       put a kg set on an lb row. */
    const mixed = row([{ measures: { load: { value: 100, unit: 'kg' }, reps: { value: 5 } } }])
    const [read] = normalizeHistoryUnit([mixed], 'lb')
    expect(setWeight(read, read.sets![0])).toBe(220.46)
  })

  it('merges a kg lift into an lb one without relabelling it', () => {
    const merged = mergeExercises({
      history: {
        a: [{ date: '2026-09-14', kg: 100, unit: 'kg', sets: [{ w: 100, r: 5 }] }],
        b: [{ date: '2026-09-14', kg: 200, unit: 'lb', sets: [{ w: 200, r: 5 }] }],
      }, exerciseNames: { a: 'A', b: 'B' },
    } as never, 'a', 'b')
    const [e] = (merged.state.history as Record<string, HistoryEntry[]>).b
    expect(e.unit).toBe('lb')
    expect(e.kg).toBe(220.46)
    expect(e.sets!.map((s) => s.measures!.load)).toEqual(
      expect.arrayContaining([{ value: 100, unit: 'kg' }, { value: 200, unit: 'lb' }]))
  })

  it('reads distance in metres from whatever it was logged in', () => {
    expect(setMetres({ measures: { distance: { value: 5, unit: 'km' } } })).toBe(5000)
    expect(convertDistance(1, 'mi', 'km')).toBe(1.609)
    expect(convertDistance(100, 'yd', 'm')).toBe(91.44)
    expect(convertDistance(7.3, 'mi', 'mi')).toBe(7.3)
  })
})

describe('editing a stored set', () => {
  it.each(CASES)('$name goes to the form and back unchanged', ({ now }) => {
    expect(setFromLog(logFromSet(now, row([now]), 'lb'), 'lb')).toEqual(now)
  })

  it('shows a kg set in the unit on screen, so saving it cannot relabel it', () => {
    const stored = { measures: { load: { value: 100, unit: 'kg' as const }, reps: { value: 5 } } }
    expect(logFromSet(stored, row([stored]), 'lb')).toMatchObject({ kg: 220.46, reps: 5 })
  })
})

describe('only measures.ts knows the old field names', () => {
  it('no other engine module reads a set by letter', () => {
    const offenders: string[] = []
    const modules = readdirSync('lib/train').filter((f) => f.endsWith('.ts') && f !== 'measures.ts')
    for (const file of modules) {
      readFileSync(`lib/train/${file}`, 'utf8').split('\n').forEach((line, i) => {
        if (/^\s*(\*|\/\/|\/\*)/.test(line)) return
        if (/\b(set|s)\.(w|r|s|m)\b/.test(line)) offenders.push(`${file}:${i + 1}`)
      })
    }
    expect(modules.length).toBeGreaterThan(40)
    expect(offenders).toEqual([])
  })
})
