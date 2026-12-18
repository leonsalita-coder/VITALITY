/**
 * Measures — what a set is made of.
 *
 * A set is a map of measures, and a measure is a value that carries its
 * unit, what it measures (the key it sits under) and where it came from.
 * Nothing may strip any of the three. See docs/measure-model.md.
 *
 * This file also holds the ONLY code that knows the older shape, where a
 * set was `{w, r, s, m}` and the unit lived on the row. Everything else
 * reads through measuresOf(), which answers the same for both.
 *
 * Pure and DOM-free.
 */

import { convertWeight, type WeightUnit } from './units'

export type DistanceUnit = 'm' | 'km' | 'mi' | 'yd'

/** Every unit a measure can be in. Reps have a word, not a unit. */
export type MeasureUnit = WeightUnit | DistanceUnit | 's' | 'reps'

export type MeasureName = 'load' | 'assistance' | 'reps' | 'duration' | 'distance'

/**
 * Where a number came from, when it was not simply logged by the person.
 *
 * Absent means logged. `inherited` is a weight the set never recorded for
 * itself and took from its row, as the oldest rows did.
 */
export type MeasureSource = 'inherited'

interface Valued<U> { value: number; unit: U; from?: MeasureSource }

export interface Measures {
  load?: Valued<WeightUnit>
  /**
   * Weight a machine took OFF. Its own measure rather than a load with a
   * flag beside it: less of it is progress, and a reader that missed the
   * flag would have it exactly backwards.
   */
  assistance?: Valued<WeightUnit>
  /** A count, so it has no unit to carry. */
  reps?: { value: number; from?: MeasureSource }
  duration?: Valued<'s'>
  distance?: Valued<DistanceUnit>
}

const METRES_PER: Record<DistanceUnit, number> = { m: 1, km: 1000, mi: 1609.344, yd: 0.9144 }

/** A distance in another unit. Same unit is a no-op, not a round-trip. */
export function convertDistance(value: number, from: DistanceUnit, to: DistanceUnit): number {
  if (from === to) return value
  return Math.round((value * METRES_PER[from] / METRES_PER[to]) * 1000) / 1000
}

/** One limb as it used to be stored. */
interface LegacyLimb { w?: unknown; r?: unknown }

interface AnySet {
  measures?: Measures
  kind?: string
  assisted?: boolean
  w?: unknown
  r?: unknown
  s?: unknown
  m?: unknown
  sides?: { left?: LegacyLimb | Measures; right?: LegacyLimb | Measures }
}

interface AnyEntry { kg?: unknown; unit?: WeightUnit; sets?: unknown }

const isNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)

/** The kinds whose sets fall back on the row's weight when they have none. */
const LOADED_KINDS = ['reps_weight', 'weighted_bodyweight']

function legacyMeasures(set: AnySet, entry: AnyEntry): Measures {
  const unit: WeightUnit = entry.unit || 'lb'
  const out: Measures = {}
  const weightKey = set.assisted === true ? 'assistance' : 'load'
  if (isNumber(set.w)) out[weightKey] = { value: set.w, unit }
  else if (!set.sides && isNumber(entry.kg) && LOADED_KINDS.includes(set.kind || 'reps_weight')) {
    out[weightKey] = { value: entry.kg, unit, from: 'inherited' }
  }
  if (isNumber(set.r)) out.reps = { value: set.r }
  if (isNumber(set.s)) out.duration = { value: set.s, unit: 's' }
  if (isNumber(set.m)) out.distance = { value: set.m, unit: 'm' }
  return out
}

/** A set's measures, whichever shape it was stored in. */
export function measuresOf(set: unknown, entry: unknown = {}): Measures {
  if (!set || typeof set !== 'object') return {}
  const s = set as AnySet
  return s.measures || legacyMeasures(s, (entry || {}) as AnyEntry)
}

/** One limb's measures, whichever shape it was stored in. */
export function limbMeasures(limb: unknown, set: unknown, entry: unknown): Measures {
  if (!limb || typeof limb !== 'object') return {}
  const raw = limb as LegacyLimb & Measures
  if (raw.load || raw.assistance || raw.reps) return raw
  /* No `kg` on purpose: a limb never inherited the row's weight. */
  return legacyMeasures(
    { w: raw.w, r: raw.r, kind: (set as AnySet).kind, assisted: (set as AnySet).assisted },
    { unit: (entry as AnyEntry).unit },
  )
}

/**
 * One stored set, rewritten as measures.
 *
 * Only a field that was understood is removed. A value nothing here can
 * read is left where it was: dropping it would make this lossy for exactly
 * the rows that most need a human to look at them.
 */
function migrateSet(set: unknown, entry: AnyEntry): unknown {
  if (!set || typeof set !== 'object' || (set as AnySet).measures) return set
  const s = set as AnySet & Record<string, unknown>
  const { w, r, s: secs, m, sides, ...rest } = s
  const left: Record<string, unknown> = {}
  for (const [key, value] of Object.entries({ w, r, s: secs, m })) {
    if (value !== undefined && value !== null && !isNumber(value)) left[key] = value
  }
  return {
    ...rest,
    ...left,
    measures: legacyMeasures(s, entry),
    ...(sides ? {
      sides: {
        ...(sides.left ? { left: limbMeasures(sides.left, s, entry) } : {}),
        ...(sides.right ? { right: limbMeasures(sides.right, s, entry) } : {}),
      },
    } : {}),
  }
}

/**
 * One stored row, rewritten as measures. A row already in the new shape
 * comes back by reference, so running this twice is running it once.
 *
 * The row keeps `kg` and `unit`: they are its headline weight, which every
 * chart reads. A row that never said its unit is pounds, and now says so.
 */
export function migrateEntry<T>(entry: T): T {
  if (!entry || typeof entry !== 'object') return entry
  const e = entry as AnyEntry
  if (!Array.isArray(e.sets) || !e.sets.length) return entry
  const sets = e.sets.map((set) => migrateSet(set, e))
  if (sets.every((set, i) => set === (e.sets as unknown[])[i]) && e.unit) return entry
  return { ...entry, unit: e.unit || 'lb', sets } as T
}

/** Every row of every lift. Anything that is not a row list is left alone. */
export function migrateHistory<T>(history: T): T {
  if (!history || typeof history !== 'object') return history
  const out: Record<string, unknown> = {}
  for (const [id, rows] of Object.entries(history as Record<string, unknown>)) {
    out[id] = Array.isArray(rows) ? rows.map(migrateEntry) : rows
  }
  return out as T
}

/** The same measures with every weight in one unit. */
export function measuresInUnit(measures: Measures, unit: WeightUnit): Measures {
  const out: Measures = { ...measures }
  for (const key of ['load', 'assistance'] as const) {
    const held = out[key]
    if (held && held.unit !== unit) {
      out[key] = { ...held, value: convertWeight(held.value, held.unit, unit), unit }
    }
  }
  return out
}

/**
 * A row of the live session, as the input fields hold it.
 *
 * This is a form, not a record: bare numbers in the unit on screen. It
 * becomes a set at exactly one place, setFromLog, which is where the unit
 * is written down.
 */
export interface LogRow {
  kg?: number
  reps?: number
  s?: number
  m?: number
  kind?: string
  assisted?: boolean
  perSide?: boolean
  amrap?: boolean
  warmup?: boolean
  fail?: boolean
  at?: number
  atEstimated?: boolean
  rpe?: number
  sides?: { left?: LegacyLimb; right?: LegacyLimb }
}

const FLAGS = ['fail', 'warmup', 'perSide', 'assisted', 'amrap', 'atEstimated'] as const

/** What was typed, as a stored set. Absent flags stay absent. */
export function setFromLog(row: LogRow, unit: WeightUnit): Record<string, unknown> & { measures: Measures } {
  const out: Record<string, unknown> & { measures: Measures } = {
    measures: legacyMeasures(
      { w: row.kg, r: row.reps, s: row.s, m: row.m, assisted: row.assisted, kind: row.kind }, { unit },
    ),
  }
  if (row.kind && row.kind !== 'reps_weight') out.kind = row.kind
  for (const flag of FLAGS) if (row[flag]) out[flag] = true
  if (row.at != null) out.at = row.at
  if (row.rpe != null) out.rpe = row.rpe
  if (row.sides) {
    out.sides = { left: limbMeasures(row.sides.left, row, { unit }), right: limbMeasures(row.sides.right, row, { unit }) }
  }
  return out
}

/**
 * The way back, for editing a stored set. Weights come back in the unit on
 * screen, because that is the unit setFromLog will write down again.
 */
export function logFromSet(set: unknown, entry: unknown, unit: WeightUnit): LogRow {
  const held = measuresInUnit(measuresOf(set, entry), unit)
  const s = (set || {}) as LogRow & AnySet
  const out: LogRow = {}
  const weight = held.load || held.assistance
  if (weight) out.kg = weight.value
  if (held.reps) out.reps = held.reps.value
  if (held.duration) out.s = held.duration.value
  if (held.distance) out.m = convertDistance(held.distance.value, held.distance.unit, 'm')
  if (s.kind) out.kind = s.kind
  for (const flag of FLAGS) if (s[flag]) out[flag] = true
  if (s.at != null) out.at = s.at
  if (s.rpe != null) out.rpe = s.rpe
  if (s.sides) {
    const limb = (raw: unknown) => {
      const m = measuresInUnit(limbMeasures(raw, set, entry), unit)
      return { w: (m.load || m.assistance)?.value || 0, r: m.reps?.value || 0 }
    }
    out.sides = { left: limb(s.sides.left), right: limb(s.sides.right) }
  }
  return out
}
