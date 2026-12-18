/**
 * Records — what counts as a personal record, and how loudly to say so.
 *
 * Firing on "heaviest weight" or "most reps at that weight" means a PR
 * lands almost every session in someone's first year, and a celebration
 * that plays constantly stops meaning anything. Estimated 1RM is the
 * honest single number: it ranks 245×3 above 225×5 above 205×8, which is
 * how a lifter already reads their own training.
 *
 * Pure and DOM-free; `now` is always a parameter.
 *
 * UNITS: pounds throughout.
 */

import type { MeasureName } from './measures'
import { beats, bestEffort, declaredTarget, targetFor, type ExerciseTarget, type FixedValues } from './target'
import { readableEntries,
  DEFAULT_SET_KIND,
  isWorkingSet,
  normalizeHistoryUnit,
  setKind,
  setReps,
  setWeight,
  topWorkingMetres,
  topWorkingReps,
  topWorkingSeconds,
  topWorkingWeight,
  workingSets,
  type HistoryEntry,
  type SetKind,
  type WeightUnit,
} from './sets'

/**
 * Epley stops describing reality somewhere past ten reps — past that it is
 * measuring work capacity, not maximal strength. Capping is the difference
 * between a strength metric and a fantasy number off a 20-rep set.
 */
export const E1RM_MAX_REPS = 10

/** All-time records stop being reachable after a few years; this keeps one alive. */
export const ROLLING_PR_DAYS = 365

/**
 * Epley: 1RM = w × (1 + r/30). Null when the inputs cannot support one.
 *
 * A single is special-cased to the weight itself. Epley is fitted to
 * multi-rep sets and returns 1.033×w at one rep, which would quietly
 * inflate every heavy single into a record 3% above what was lifted — a
 * true one-rep max is the max, not an estimate of it.
 */
export function epley1RM(weight: number, reps: number): number | null {
  if (!Number.isFinite(weight) || !Number.isFinite(reps)) return null
  if (weight <= 0 || reps < 1 || reps > E1RM_MAX_REPS) return null
  if (reps === 1) return weight
  return weight * (1 + reps / 30)
}

export interface E1RMRecord {
  value: number
  weight: number
  reps: number
  date: string
}

export interface BestOptions {
  /** Today never competes with itself. */
  excludeDate?: string
  /** Rolling window floor, inclusive, as YYYY-MM-DD. */
  sinceDate?: string
}

/* Rest days are already gone: every caller walks readableEntries, which
   drops them along with rows too incomplete to place on a calendar. */
function eligible(entry: HistoryEntry, opts: BestOptions): boolean {
  if (opts.excludeDate && entry.date === opts.excludeDate) return false
  if (opts.sinceDate && entry.date < opts.sinceDate) return false
  return true
}

/**
 * Best estimated 1RM on record, from working sets inside the rep cap.
 *
 * Normalizes to `unit` first — the same reconciliation suggestTarget does
 * — so a row logged in a different unit (a legacy lb row, or a genuine
 * disagreement between two real sessions) is converted before its
 * magnitude is ever compared, rather than read raw.
 */
export function bestE1RM(
  history: HistoryEntry[],
  opts: BestOptions = {},
  unit: WeightUnit = 'lb',
): E1RMRecord | null {
  let best: E1RMRecord | null = null
  for (const entry of readableEntries(normalizeHistoryUnit(history, unit))) {
    if (!eligible(entry, opts)) continue
    for (const set of workingSets(entry)) {
      // e1RM is a reps_weight idea; assistance is not load
      if (setKind(set) !== 'reps_weight' || set.assisted) continue
      const weight = setWeight(entry, set)
      const reps = setReps(set)
      const value = epley1RM(weight, reps)
      if (value == null) continue
      if (!best || value > best.value) best = { value, weight, reps, date: entry.date }
    }
  }
  return best
}

/** Heaviest working weight on record, for the quiet weight PR. */
function bestWorkingWeight(history: HistoryEntry[], opts: BestOptions = {}): number {
  let best = 0
  for (const entry of readableEntries(history)) {
    if (!eligible(entry, opts)) continue
    best = Math.max(best, topWorkingWeight(entry))
  }
  return best
}

/** Best reps seen at exactly this weight. */
function bestRepsAtWeight(history: HistoryEntry[], weight: number, opts: BestOptions = {}): number {
  let best = 0
  for (const entry of readableEntries(history)) {
    if (!eligible(entry, opts)) continue
    for (const set of workingSets(entry)) {
      if (setWeight(entry, set) === weight) best = Math.max(best, setReps(set))
    }
  }
  return best
}

/** Best reps seen anywhere, for lifts whose reps sit above the e1RM cap. */
function bestRepsAnywhere(history: HistoryEntry[], opts: BestOptions = {}): number {
  let best = 0
  for (const entry of readableEntries(history)) {
    if (!eligible(entry, opts)) continue
    best = Math.max(best, topWorkingReps(entry))
  }
  return best
}

export interface PRCandidate {
  /** Absent means reps_weight, like everywhere else. */
  kind?: SetKind
  weight?: number
  reps?: number
  seconds?: number
  metres?: number
  /** `weight` is assistance; less of it is the record. */
  assisted?: boolean
  /**
   * Whether an estimated 1RM means anything for this movement.
   *
   * The per-exercise form of the ten-rep cap. An Epley estimate off a
   * barbell curl is a number, not a one-rep max, and e1RM earns the
   * celebration precisely because it is scarce — spending it on
   * isolation work is the PR inflation that making e1RM canonical was
   * meant to stop. The catalog authors this per lift.
   *
   * Absent means valid: a custom lift the catalog has never heard of
   * keeps the behaviour every stored row already has.
   */
  e1rmValid?: boolean
  /**
   * Taken to failure. Carried so a candidate can be built straight from a
   * logged set; a record stands or falls on the numbers either way, and an
   * all-out set is exactly where a rep record tends to come from.
   */
  amrap?: boolean
  warmup?: boolean
  fail?: boolean
  /**
   * What the exercise holds fixed and improves, when it declares it.
   * Absent means whatever its kind has always progressed.
   */
  target?: Partial<ExerciseTarget> | null
}

export interface PRResult {
  /**
   * e1rm earns the celebration; everything else is a quiet dot. 'assist'
   * is a reps_weight record running the other way — less help than ever.
   */
  kind: 'e1rm' | 'weight' | 'reps' | 'time' | 'distance' | 'assist' | null
  scope: 'all-time' | '12-month' | null
  /** The candidate's estimated 1RM, when the kind supports one. */
  e1rm: number | null
  /** Which unit the record is in, so it can be reported honestly. */
  unit: WeightUnit | 's' | 'm' | 'reps' | null
}

const NO_PR: PRResult = { kind: null, scope: null, e1rm: null, unit: null }

/** Best value across history for one per-entry accessor. */
function bestBy(
  history: HistoryEntry[],
  pick: (entry: HistoryEntry) => number,
  opts: BestOptions,
): number {
  let best = 0
  for (const entry of readableEntries(history)) {
    if (!eligible(entry, opts)) continue
    best = Math.max(best, pick(entry))
  }
  return best
}

/** Least assistance ever used — the record for an assisted movement. */
function leastAssistance(history: HistoryEntry[], opts: BestOptions): number | null {
  let best: number | null = null
  for (const entry of readableEntries(history)) {
    if (!eligible(entry, opts)) continue
    for (const set of workingSets(entry)) {
      if (!set.assisted) continue
      const help = setWeight(entry, set)
      if (best == null || help < best) best = help
    }
  }
  return best
}

function dateKey(ms: number): string {
  const d = new Date(ms)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

function shiftDays(ms: number, delta: number): string {
  const d = new Date(ms)
  d.setDate(d.getDate() + delta)
  return dateKey(d.getTime())
}

const RECORD_OF = {
  reps: { kind: 'reps', unit: 'reps' },
  duration: { kind: 'time', unit: 's' },
  distance: { kind: 'distance', unit: 'm' },
} as const

/**
 * A record on a measure that is not a load: better than every comparable
 * effort, whichever way better runs. There must be an effort to beat. A
 * first 5k is not a record, and neither is a 5k faster than a 10k.
 */
function measureRecord(
  history: HistoryEntry[],
  candidate: PRCandidate,
  kind: SetKind,
  target: ExerciseTarget,
  opts: BestOptions,
): PRResult {
  const { measure, direction } = target.progressed!
  const offered: Partial<Record<MeasureName, number>> = {
    load: candidate.weight, reps: candidate.reps, duration: candidate.seconds, distance: candidate.metres,
  }
  const value = offered[measure] || 0
  if (value <= 0) return NO_PR

  const against: FixedValues = {}
  for (const held of target.fixed) if (offered[held] != null) against[held] = offered[held]

  let best: number | null = null
  for (const entry of readableEntries(history)) {
    if (!eligible(entry, opts)) continue
    const effort = bestEffort(entry, target, { against, kind })
    if (effort && (best == null || beats(effort.value, best, direction))) best = effort.value
  }
  if (best == null || !beats(value, best, direction)) return NO_PR
  return { ...RECORD_OF[measure as keyof typeof RECORD_OF], scope: 'all-time', e1rm: null }
}

/**
 * What kind of record, if any, this set just set.
 *
 * Order matters: e1RM is the canonical claim, so it is checked first and
 * a weight or rep PR is only reported when e1RM did not fire. Warm-ups and
 * misses can never set anything.
 */
export function classifyPR(
  history: HistoryEntry[],
  candidate: PRCandidate,
  now: number,
  unit: WeightUnit = 'lb',
): PRResult {
  if (!isWorkingSet(candidate)) return NO_PR

  const today = dateKey(now)
  const base: BestOptions = { excludeDate: today }
  const kind = candidate.kind || DEFAULT_SET_KIND

  const target = targetFor(kind, candidate.assisted === true, candidate.target)
  /* Nothing to beat: a game of basketball has no record to set. */
  if (!target.progressed) return NO_PR

  /* A belt on a pull-up is a load, and more of it is a record even though
     the next target is reps. Only a declaration overrides that. */
  const belted = kind === 'weighted_bodyweight' && !declaredTarget(candidate.target)
  const { measure } = target.progressed
  if (measure !== 'load' && measure !== 'assistance' && !belted && !candidate.assisted) {
    return measureRecord(history, candidate, kind, target, base)
  }

  /* From here, every comparison is a weight magnitude, so the history is
     normalized once, to the SAME unit the candidate's own weight is
     already in — the candidate is never converted, only the rows it is
     measured against. A row already in `unit` passes through unchanged;
     an unmarked or disagreeing one is converted, never compared raw. */
  const agreeing = normalizeHistoryUnit(history, unit)

  /* Assisted work: the record is the least help ever needed. */
  if (candidate.assisted) {
    const best = leastAssistance(agreeing, base)
    const value = candidate.weight || 0
    if (best != null && value < best) {
      return { kind: 'assist', scope: 'all-time', e1rm: null, unit }
    }
    return NO_PR
  }

  const weight = candidate.weight || 0
  const reps = candidate.reps || 0
  const rolling: BestOptions = { excludeDate: today, sinceDate: shiftDays(now, -ROLLING_PR_DAYS) }
  /* Nulled rather than filtered downstream, exactly as the rep cap does
     it: with no estimate there is no e1RM branch to take, no estimate to
     report on the weight or rep PR that replaces it, and no second door
     through the rolling twelve-month record. */
  const value = candidate.e1rmValid === false ? null : epley1RM(weight, reps)
  const allTime = bestE1RM(agreeing, base, unit)

  if (value != null && allTime) {
    if (value > allTime.value) return { kind: 'e1rm', scope: 'all-time', e1rm: value, unit }
    const recent = bestE1RM(agreeing, rolling, unit)
    // a record can be gone from the last twelve months even when the
    // all-time number is out of reach — that one is still worth marking
    if (recent && value > recent.value) {
      return { kind: 'e1rm', scope: '12-month', e1rm: value, unit }
    }
  }

  const heaviest = bestBy(agreeing, topWorkingWeight, base)
  if (heaviest <= 0) return { ...NO_PR, e1rm: value }

  if (weight > heaviest) return { kind: 'weight', scope: 'all-time', e1rm: value, unit }

  const repsHere = bestRepsAtWeight(agreeing, weight, base)
  if (repsHere > 0 && reps > repsHere) {
    return { kind: 'reps', scope: 'all-time', e1rm: value, unit: 'reps' }
  }
  // lifts worked above the rep cap never produce an e1RM, so their only
  // available record is raw reps
  if (value == null && reps > bestRepsAnywhere(agreeing, base)) {
    return { kind: 'reps', scope: 'all-time', e1rm: null, unit: 'reps' }
  }

  return { ...NO_PR, e1rm: value }
}

/**
 * The cue shown BEFORE a set, when the prefilled numbers land just short of
 * the best e1RM on record. Anticipation is a better motivator than
 * confetti after the fact, and it costs nothing to look at.
 */
export function nearMissCue(
  history: HistoryEntry[],
  prefill: { weight: number; reps: number },
  increment: number,
  now: number,
  unit: WeightUnit = 'lb',
): string | null {
  const value = epley1RM(prefill.weight, prefill.reps)
  if (value == null) return null
  /* prefill is already in `unit` — the shell builds it from a suggestion
     that reads rows which already agree — so only the history needs
     normalizing before the two are compared. */
  const best = bestE1RM(history, { excludeDate: dateKey(now) }, unit)
  if (!best) return null
  const deficit = best.value - value
  if (deficit <= 0) return null
  const window = Math.max(increment, 0)
  if (deficit > window) return null
  return `${Math.round(deficit * 10) / 10} ${unit} under your best`
}
