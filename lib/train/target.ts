/**
 * What an exercise is trying to improve, and which way is better.
 *
 * Direction belongs here and not to the measure: longer is better for a
 * plank and worse for a 5k. Anything that compares two efforts asks this
 * file which one won, so that "higher is better" is never assumed twice.
 * See docs/measure-model.md.
 *
 * Pure and DOM-free.
 */

import { measuresOf, type MeasureName, type MeasureUnit } from './measures'
import {
  DEFAULT_SET_KIND, setKind, setMetres, setReps, setSeconds, setWeight, workingSets,
  type HistoryEntry, type HistorySet, type SetKind, type WeightUnit,
} from './sets'

export type Direction = 'higher' | 'lower'

export interface ExerciseTarget {
  /** Held constant by the plan. Efforts that differ here are not comparable. */
  fixed: MeasureName[]
  /** The one measure that improves, or null for something with no next target. */
  progressed: { measure: MeasureName; direction: Direction } | null
  /** Logged, and not aimed at. */
  recorded: MeasureName[]
}

const higher = (measure: MeasureName, recorded: MeasureName[] = []): ExerciseTarget =>
  ({ fixed: [], progressed: { measure, direction: 'higher' }, recorded })

/** What each set kind has always progressed, written down. */
const BY_KIND: Record<SetKind, ExerciseTarget> = {
  reps_weight: higher('load', ['reps']),
  reps_only: higher('reps'),
  bodyweight: higher('reps'),
  weighted_bodyweight: higher('reps', ['load']),
  time: higher('duration'),
  distance: higher('distance'),
  /* Further, with time as a tie-break. A race over a set distance is a
     different target and has to declare itself. */
  time_distance: higher('distance', ['duration']),
}

const MEASURES: MeasureName[] = ['load', 'assistance', 'reps', 'duration', 'distance']

const listOf = (raw: unknown): MeasureName[] =>
  (Array.isArray(raw) ? raw.filter((m) => MEASURES.includes(m)) : [])

/**
 * What an exercise declared for itself, or null when it declared nothing
 * usable.
 *
 * A declaration that names no measure this engine knows is ignored, not
 * read as "nothing progresses": that is a statement, and a typo must not
 * be able to make it.
 */
export function declaredTarget(declared: unknown): ExerciseTarget | null {
  const own = declared as Partial<ExerciseTarget> | null | undefined
  if (!own || typeof own !== 'object') return null
  const rest = { fixed: listOf(own.fixed), recorded: listOf(own.recorded) }
  if (own.progressed === null) return { ...rest, progressed: null }
  const p = own.progressed
  if (!p || !MEASURES.includes(p.measure) || (p.direction !== 'higher' && p.direction !== 'lower')) return null
  return { ...rest, progressed: { measure: p.measure, direction: p.direction } }
}

/** The exercise's own declaration, or the one its kind implies. */
export function targetFor(
  kind: SetKind = DEFAULT_SET_KIND,
  assisted = false,
  declared?: unknown,
): ExerciseTarget {
  const own = declaredTarget(declared)
  if (own) return own
  if (kind === 'reps_weight' && assisted) {
    return { fixed: [], progressed: { measure: 'assistance', direction: 'lower' }, recorded: ['reps'] }
  }
  return BY_KIND[kind] || BY_KIND.reps_weight
}

/** Whether `a` is the better of the two. Equal is not better. */
export function beats(a: number, b: number, direction: Direction): boolean {
  return direction === 'lower' ? a < b : a > b
}

/**
 * One measure of one set as a plain number: the row's weight unit, seconds,
 * or metres. Null when the set did not measure it, which is not zero.
 */
export function measureValue(entry: HistoryEntry, set: HistorySet, measure: MeasureName): number | null {
  const held = measuresOf(set, entry)
  switch (measure) {
    case 'load':
    case 'assistance':
      return held[measure] ? setWeight(entry, set) : null
    case 'reps':
      return held.reps ? setReps(set) : null
    case 'duration':
      return held.duration ? setSeconds(set) : null
    case 'distance':
      return held.distance ? setMetres(set) : null
  }
}

/** The unit `measureValue` answers in. */
export function unitFor(measure: MeasureName, weightUnit: WeightUnit = 'lb'): MeasureUnit {
  switch (measure) {
    case 'reps': return 'reps'
    case 'duration': return 's'
    case 'distance': return 'm'
    default: return weightUnit
  }
}

export type FixedValues = Partial<Record<MeasureName, number>>

/** What this set held constant, for comparing it with another. */
export function fixedValues(entry: HistoryEntry, set: HistorySet, target: ExerciseTarget): FixedValues {
  const out: FixedValues = {}
  for (const measure of target.fixed) {
    const value = measureValue(entry, set, measure)
    if (value != null) out[measure] = value
  }
  return out
}

/** A GPS watch does not log the same 5k twice to the metre. */
const FIXED_TOLERANCE = 0.005

/** Whether two efforts held the same things constant, so one can beat the other. */
export function comparable(a: FixedValues, b: FixedValues, target: ExerciseTarget): boolean {
  return target.fixed.every((measure) => {
    // a value that was never logged matches nothing, itself included
    const x = a[measure] ?? NaN
    const y = b[measure] ?? NaN
    return Math.abs(x - y) <= Math.max(x, y) * FIXED_TOLERANCE
  })
}

/**
 * The best working effort in one session on the progressed measure.
 *
 * Only sets comparable with `against` count, when it is given: a 10k is not
 * a slow 5k. A zero is a set that was opened and not filled in, and on a
 * lower-is-better measure it would otherwise be the best there ever was.
 */
export function bestEffort(
  entry: HistoryEntry,
  target: ExerciseTarget,
  opts: { against?: FixedValues; kind?: SetKind } = {},
): { value: number; set: HistorySet } | null {
  if (!target.progressed) return null
  const { measure, direction } = target.progressed
  let best: { value: number; set: HistorySet } | null = null
  for (const set of workingSets(entry)) {
    if (opts.kind && setKind(set) !== opts.kind) continue
    const value = measureValue(entry, set, measure)
    if (value == null || value <= 0) continue
    if (opts.against && !comparable(fixedValues(entry, set, target), opts.against, target)) continue
    if (!best || beats(value, best.value, direction)) best = { value, set }
  }
  return best
}
