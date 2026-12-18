/**
 * Progression — what weight to suggest next, and why.
 *
 * The "why" is the point. A prefilled number with no explanation is a black
 * box: users forgive a suggestion they understand and abandon one that is
 * silently wrong. So every suggestion carries the sentence the tile renders
 * verbatim — the tile never composes copy, which keeps the wording testable
 * here rather than scattered through DOM code.
 *
 * Pure and DOM-free: no `window`, no `document`, and no clock. `now` is a
 * parameter because a hidden `Date.now()` is the one thing that would make
 * these tests flaky at midnight.
 *
 * UNITS: every weight is POUNDS. The stored field is named `kg` for
 * historical reasons and holds pounds regardless. There is no conversion
 * anywhere in this system and none is introduced here.
 */

export type ProgressionBasis = 'clean' | 'miss' | 'deload' | 'layoff' | 'new' | 'amrap' | 'unknown' | 'none'

/** How weight can physically be added to this movement. */
export type LoadingStyle = 'barbell' | 'dumbbell' | 'stack' | 'free'

import {
  DEFAULT_SET_KIND, entryKind, normalizeHistoryUnit, rangeSets, setReps, setWeight, topWorkingWeight,
  workingRpe, workingSets,
  type HistoryEntry, type HistorySet, type SetKind, type WeightUnit,
} from './sets'
import { deloadPlan, DELOAD_HOLD_SESSIONS as DELOAD_HOLD, type DeloadRecord } from './deload'
import { countsForProgression } from './session'
import type { DistanceUnit, MeasureName, MeasureUnit } from './measures'
import { snapToLoadable, DEFAULT_BAR_LB, type PlateConfig } from './plates'
import type { TrainingAge } from './onboarding'
import { amrapSignal } from './amrap'
import {
  beats, bestEffort, fixedValues, targetFor, type Direction, type ExerciseTarget,
  unitFor,
} from './target'

export type { HistoryEntry, HistorySet }

export interface ProgressionExercise {
  /** Currently prescribed weight, pounds. */
  kg?: number
  /** Weight carried over from a previous incarnation of this lift. */
  lastKg?: number | null
  /** Target reps per set. Bottom of the range when `repRange` is absent. */
  reps: number
  /**
   * Rep range for double progression, e.g. [8, 10]. Reps climb inside the
   * range before weight moves. Omitted means [reps, reps] — plain linear
   * progression, which is what every existing lift gets.
   */
  repRange?: [number, number]
  /** Target sets — used only to phrase the reason. */
  sets?: number
  /**
   * Smallest jump this equipment can actually make, in `unit`.
   *
   * Resolved by the caller to match `unit` before this is set — a 2.5 on
   * a kg exercise means 2.5 kg, never a converted lb number. Renamed from
   * `incrementLb`: that name baked in one unit and the field was already
   * being handed kg numbers, silently, which is how this whole defect
   * shipped. The rename is deliberate friction — every caller had to be
   * found and looked at, not just relinked.
   */
  increment?: number
  /** Defaults to 'free', which keeps the legacy weight-scaled step. */
  loading?: LoadingStyle
  /** How this movement is measured. Absent means reps_weight. */
  kind?: SetKind
  /** `weight` is ASSISTANCE, and progress removes it. */
  assisted?: boolean
  /** Scales how deep a deload cuts. Absent means the shipped 10%. */
  trainingAge?: TrainingAge | null
  /**
   * The engine's record against its own suggestions for this athlete.
   *
   * Absent means no adjustment, which is the case below the sample gate
   * and therefore the case for almost everybody. When present it only
   * ever eases off — see progressionDamping, which refuses to fire when
   * the misses were toward being too LIGHT.
   */
  damping?: { maxMultiplier: number; reason: string } | null
  /**
   * The athlete's own display unit. Absent means 'lb', which is also what
   * every number here already is — this changes only the word a sentence
   * uses to name it, never the number: there is no conversion anywhere in
   * this system, and a kg athlete's own numbers (a 20 kg bar, a kg plate
   * rack) are already native, not converted, by the time they reach here.
   */
  unit?: WeightUnit
  /** Seconds added to a time movement after a clean session. */
  incrementSeconds?: number
  /** Metres added to a distance movement after a clean session. */
  incrementMetres?: number
  /**
   * What this exercise holds fixed and what it is trying to improve.
   * Absent means whatever its kind has always progressed.
   */
  target?: Partial<ExerciseTarget> | null
  /** The unit its distance is planned in. Absent means metres. */
  distanceUnit?: DistanceUnit
  /**
   * The bar and plates actually available. When present, a barbell
   * suggestion snaps to a total that can be built rather than to an
   * arithmetic multiple — 187 lb is a real number and not a real weight.
   */
  plates?: PlateConfig
  /**
   * The lift's deload state machine. While deloading or re-approaching it
   * owns the suggestion outright — otherwise a clean session at the reduced
   * weight bumps straight back and walks into the same plateau.
   */
  deload?: DeloadRecord | null
}

/** The answer for a reps_weight movement, before it is generalised. */
interface LoadSuggestion {
  weight: number
  reps: number
  reason: string
  basis: ProgressionBasis
  /**
   * True when there is no real evidence behind this number — a convention
   * (the empty bar) or an explicit "we don't know yet", never a measurement
   * of THIS athlete. False is the default for every other basis: a carried-
   * over weight, a clean step, a hold, a deload — all drawn from something
   * this athlete actually did.
   */
  estimated: boolean
}

/**
 * A target in whatever unit the movement is actually measured in.
 *
 * Fields that do not apply come back NULL rather than zero: null says "this
 * kind has no weight", zero would say "bodyweight", and those are different
 * answers.
 */
export interface Suggestion {
  kind: SetKind
  /**
   * The answer: the one measure this exercise improves, what to aim for,
   * and which way is better. Null when nothing progresses, or when there is
   * no honest number to give yet; `basis` says which.
   *
   * The four fields below are the same prescription laid out per measure,
   * including what is held fixed, for filling in a form.
   */
  progressed: { measure: MeasureName; value: number; unit: MeasureUnit; direction: Direction } | null
  weight: number | null
  reps: number | null
  seconds: number | null
  metres: number | null
  /** Rendered verbatim by the tile. */
  reason: string
  basis: ProgressionBasis
  /** See LoadSuggestion — same meaning, carried through for every kind. */
  estimated: boolean
}

/** Default steps for the kinds that are not measured in pounds. */
const DEFAULT_SECONDS_STEP = 5
const DEFAULT_METRES_STEP = 10

/** The steps people actually plan a distance in. Nobody runs to 5.037 km. */
const DISTANCE_GRID: Record<DistanceUnit, number> = { m: 5, yd: 5, km: 0.1, mi: 0.1 }

/**
 * Days away before a lift is treated as needing a ramp back rather than a
 * continuation. Two weeks is deliberately shorter than the "detrained"
 * literature: the cost of suggesting slightly too little is one easy set,
 * and the cost of suggesting too much is a missed session on the day
 * someone just came back.
 */
export const LAYOFF_DAYS = 14

/**
 * What each loading style can actually make, per unit. Zero means "no
 * fixed grid" — fall back to a weight-scaled step, which is what a lift
 * with no equipment recorded has always used.
 *
 * The kg table is AUTHORED, not computed from the lb one. A converted
 * 5 lb dumbbell jump is 2.27 kg, which rounds to 2.5 — the same number
 * the barbell gets — and that is wrong: real metric dumbbell racks go in
 * 2s, not 2.5s. The fact that lives here is which plates and which racks
 * actually exist in a region, and that fact does not come from
 * arithmetic on the other region's numbers.
 */
const DEFAULT_INCREMENT_LB: Record<LoadingStyle, number> = {
  barbell: 5, // 2.5 lb plate pairs
  dumbbell: 5, // racks jump in 5s, and only in pairs
  stack: 10, // typical selectorized machine
  free: 0,
}

const DEFAULT_INCREMENT_KG: Record<LoadingStyle, number> = {
  barbell: 2.5, // a pair of 1.25s — the metric standard jump
  dumbbell: 2, // metric racks go in 2s, not a converted 2.5
  stack: 5,
  free: 0,
}

/**
 * Autoregulation thresholds.
 *
 * A clean session only says the weight was manageable. RPE says by how
 * much: at or below EASY the lifter left several reps in reserve and has
 * earned more than the default nudge, while a clean session at GRIND was
 * exactly that, and adding to it invites the miss next time. Both degrade
 * to the plain increment when RPE was never logged.
 */
const EASY_RPE = 7
const GRIND_RPE = 9

/**
 * Smallest jump worth making. An explicit increment wins, then the
 * equipment's grid, then the legacy weight-scaled fallback — because +5 lb
 * is 2% on a squat and over 10% on a curl, and only the equipment knows
 * which of those it is.
 */
function stepFor(weight: number, exercise: ProgressionExercise): number {
  if (typeof exercise.increment === 'number' && exercise.increment > 0) {
    return exercise.increment
  }
  const unit = exercise.unit || 'lb'
  const table = unit === 'kg' ? DEFAULT_INCREMENT_KG : DEFAULT_INCREMENT_LB
  const preset = table[exercise.loading || 'free']
  if (preset > 0) return preset
  /* The landmarks are "bar plus plates" facts, not arithmetic on each
     other: 135 lb and 45 lb (an empty bar) on one side, 60 kg and 20 kg
     (the metric standard bar) on the other — not 61.2 and 20.4. */
  if (unit === 'kg') {
    if (weight >= 60) return 2.5
    if (weight >= 20) return 1
    return 0.5
  }
  if (weight >= 135) return 5
  if (weight >= 45) return 2.5
  return 1
}

/** Trim float noise without forcing a decimal onto a whole number. */
function tidy(n: number): number {
  return Math.round(n * 100) / 100
}

/**
 * Snap a load to a weight that can actually be loaded — never 187 lb on a bar.
 *
 * The step comes from `reference`, the weight the lift is normally worked
 * at, not from the result. A 135 lb barbell lift still moves in 5 lb jumps
 * after a layoff scales it to 128.25; rounding on the scaled number would
 * suggest 127.5, which needs 1.25 lb pairs most racks do not have.
 */
function snapWeight(weight: number, exercise: ProgressionExercise, reference: number): number {
  if (weight <= 0) return 0
  /* Real plate math wins over an arithmetic grid when the rack is known. */
  if (exercise.plates && exercise.loading === 'barbell') {
    return snapToLoadable(weight, exercise.plates)
  }
  const step = stepFor(reference, exercise)
  return tidy(Math.round(weight / step) * step)
}

/**
 * The nearest value somebody could actually do, for any measure.
 *
 * Each measure is discrete in its own way: a load by the plates in the
 * room, reps because there is no half of one, time by the second, and
 * distance by the steps people plan it in. A distance is in the exercise's
 * own `distanceUnit`.
 *
 * `reference` matters to load alone; see snapWeight.
 */
export function snap(
  measure: MeasureName,
  value: number,
  exercise: ProgressionExercise,
  reference: number = value,
): number {
  if (!(value > 0)) return 0
  switch (measure) {
    case 'load':
    case 'assistance':
      return snapWeight(value, exercise, reference)
    case 'reps':
    case 'duration':
      return Math.round(value)
    case 'distance': {
      const unit = exercise.distanceUnit || 'm'
      /* A deliberately finer increment is honoured, not rounded away. */
      const own = unit === 'm' && exercise.incrementMetres ? exercise.incrementMetres : Infinity
      const grid = Math.min(DISTANCE_GRID[unit], own)
      return tidy(Math.round(value / grid) * grid)
    }
  }
}

function localMidnight(dateStr: string): number {
  const [y, m, d] = dateStr.split('-').map(Number)
  return new Date(y, (m || 1) - 1, d || 1).getTime()
}

function daysSince(dateStr: string, now: number): number {
  const then = localMidnight(dateStr)
  const nowDate = new Date(now)
  const today = new Date(nowDate.getFullYear(), nowDate.getMonth(), nowDate.getDate()).getTime()
  return Math.round((today - then) / 86_400_000)
}

/**
 * How much to give back after time off. Coarse on purpose — the honest
 * signal is "start lighter", and pretending to know the exact decay curve
 * for one person from a date gap would be false precision.
 */
function layoffFactor(days: number): number {
  if (days >= 84) return 0.7
  if (days >= 42) return 0.8
  if (days >= 21) return 0.85
  return 0.95
}

/**
 * A measure as it appears in a sentence: "135 lb", "8 reps", "60s", "40m".
 *
 * No load is "bodyweight", which is a real answer. Past ten minutes a
 * duration is a clock time, because nobody reads 1500s as 25:00.
 */
export function describeMeasure(measure: MeasureName, value: number, unit?: MeasureUnit): string {
  switch (measure) {
    case 'load':
    case 'assistance':
      return value > 0 ? `${tidy(value)} ${unit || 'lb'}` : 'bodyweight'
    case 'reps':
      return `${value} reps`
    case 'duration': {
      if (value < 600) return `${tidy(value)}s`
      const whole = Math.round(value)
      const h = Math.floor(whole / 3600)
      const two = (n: number) => String(n).padStart(2, '0')
      const mins = Math.floor((whole % 3600) / 60)
      return h ? `${h}:${two(mins)}:${two(whole % 60)}` : `${mins}:${two(whole % 60)}`
    }
    case 'distance':
      return !unit || unit === 'm' ? `${tidy(value)}m` : `${tidy(value)} ${unit}`
  }
}

function realSessions(history: HistoryEntry[]): HistoryEntry[] {
  return (history || []).filter((entry) => entry && !entry.off)
}

/** The rep range in play. No range means linear: the target, twice. */
function rangeFor(exercise: ProgressionExercise): [number, number] {
  const r = exercise.repRange
  if (Array.isArray(r) && r.length === 2 && r[1] >= r[0]) return [r[0], r[1]]
  return [exercise.reps, exercise.reps]
}

interface LayoffState {
  days: number
  /** What they were working at before the gap. */
  priorWeight: number
  /** Real sessions logged since coming back. 0 means none yet. */
  sessionsSince: number
}

/** The most recent break long enough to matter, if there is one. */
function findLayoff(sessions: HistoryEntry[], now: number): LayoffState | null {
  /* No empty-list guard. suggestLoad returns on `!last` before this is
     reached, and `last` is null exactly when the list is empty — so the
     check could never fire, and removing it changed nothing any test
     could see. */
  const last = sessions[sessions.length - 1]
  const trailing = daysSince(last.date, now)
  if (trailing >= LAYOFF_DAYS) {
    return { days: trailing, priorWeight: topWorkingWeight(last), sessionsSince: 0 }
  }
  for (let i = sessions.length - 1; i > 0; i--) {
    const gap = daysSince(sessions[i - 1].date, localMidnight(sessions[i].date))
    if (gap >= LAYOFF_DAYS) {
      return { days: gap, priorWeight: topWorkingWeight(sessions[i - 1]), sessionsSince: sessions.length - i }
    }
  }
  return null
}

/**
 * The climb back: drop, hold the drop once, then close the gap over a
 * session or two. Jumping straight back to the old working weight is how a
 * returning lifter misses on their second session and stops coming.
 */
function rampWeights(prior: number, days: number, exercise: ProgressionExercise): number[] {
  /* No zero guard. snap already refuses a non-positive weight and
     returns 0, so a bodyweight lift produces [0, 0, 0, 0], which the
     dedupe and the collapse below reduce to exactly the [0] this used to
     return early. Masked by a guard that fires first; the one kept is the
     one that also stops snapToLoadable rounding a push-up up to an empty
     bar. */
  const dropped = snap('load', prior * layoffFactor(days), exercise, prior)
  const mid = snap('load', dropped + (prior - dropped) / 2, exercise, prior)
  const target = tidy(prior)

  const plan: number[] = []
  for (const w of [dropped, dropped, mid, target]) {
    // the first two entries are the deliberate hold; past that, a repeat is
    // just stalling and reads to the lifter as the app losing track
    if (plan.length >= 2 && plan[plan.length - 1] === w) continue
    plan.push(w)
  }
  const done = plan.indexOf(target)
  return done >= 0 ? plan.slice(0, done + 1) : plan
}

/** Why a deloading lift is where it is. One wording for every measure. */
function deloadReason(record: DeloadRecord, setsFactor: number, at: string): string {
  if (record.state === 'reapproach') return `back to ${at} — easing out of the deload`
  if (record.kind === 'volume') {
    return `holding at ${at} — ${Math.round((1 - setsFactor) * 100)}% fewer sets while recovery catches up`
  }
  /* `sessions` absent means the record does not say how far in it is, and
     a record that does not say is at the start. */
  return `holding at ${at} — deload, ${(record.sessions ?? 0) + 1} of ${DELOAD_HOLD}`
}

/**
 * Suggests the next working weight, the rep target, and the one-line reason.
 *
 * Precedence, most to least authoritative:
 *   deload  — an explicit instruction already recorded
 *   layoff  — time away explains everything else on the first session back
 *   new     — nothing to go on
 *   miss    — hold, and say what happened
 *   clean   — earned a step: another rep, or more weight
 */
function suggestLoad(
  history: HistoryEntry[],
  exercise: ProgressionExercise,
  now: number,
): LoadSuggestion {
  const sessions = realSessions(history)
  const last = sessions.length ? sessions[sessions.length - 1] : null
  const [minReps, maxReps] = rangeFor(exercise)
  const hasRange = maxReps > minReps
  /* The one place this function learns the athlete's unit. Every sentence
     below reads it from here rather than hardcoding 'lb' — there is still
     no conversion: the numbers are already in whatever unit the caller's
     own data is in, this only names it correctly. */
  const unit = exercise.unit || 'lb'

  /**
   * A live deload outranks everything, including a clean session. That is
   * the entire point of giving it a duration: progression must not be able
   * to undo it one session later.
   */
  const plan = deloadPlan(exercise.deload || null, exercise.trainingAge)
  if (plan.weight != null && exercise.deload) {
    const weight = snap('load', plan.weight, exercise, plan.weight)
    return {
      weight,
      reps: minReps,
      basis: 'deload',
      estimated: false,
      reason: deloadReason(exercise.deload, plan.setsFactor, describeMeasure('load', weight, unit)),
    }
  }

  if (!last) {
    /* Real evidence already exists — a carried-over weight, or a weight
       already prescribed on this exercise (tuned by hand, seeded from an
       import, or set by the classifier) — and this is not a guess. */
    if (exercise.lastKg != null || (exercise.kg ?? 0) > 0) {
      const weight = tidy(exercise.lastKg != null ? exercise.lastKg : exercise.kg || 0)
      return {
        weight,
        reps: minReps,
        basis: 'new',
        estimated: false,
        reason: `starting at ${describeMeasure('load', weight, unit)} — first time logging this`,
      }
    }
    /**
     * Genuinely nothing: no carried-over weight, no prescribed weight
     * either. Zero is overloaded in this engine — a load of 0 means
     * "bodyweight", which is a true, correct answer for a bodyweight
     * movement and an incoherent one for anything loaded. The equipment
     * this movement is loaded with decides which honest first instruction
     * applies; neither one is a measurement of this athlete, so both are
     * marked estimated.
     */
    if (exercise.loading === 'barbell') {
      const bar = exercise.plates?.barLb ?? DEFAULT_BAR_LB
      return {
        weight: bar,
        reps: minReps,
        basis: 'new',
        estimated: true,
        reason: `starting at the empty bar (${describeMeasure('load', bar, unit)}) — a standard first weight, not yet tuned to you`,
      }
    }
    /* Dumbbell, stack, or an unmapped/free equipment that still needs a
       real weight (kettlebell_swing is the one catalog case: 'free'
       loading, no bodyweightFactor, still reps_weight kind). There is no
       universal honest default across a leg-press stack and a pair of
       dumbbells — asking beats guessing. */
    return {
      weight: 0,
      reps: minReps,
      basis: 'unknown',
      estimated: true,
      reason: 'no starting weight on record yet — tell us what you lift here',
    }
  }

  /* Warm-ups are in the record but are not evidence: counting them lets a
     light ramp-up set read as a failed working session and a heavy warm-up
     single read as the working weight. A miss is still read off the raw
     list, because a missed set is information even though it is not work. */
  const sets = workingSets(last)
  /* The sets double progression is allowed to measure. An AMRAP is a
     working set, but it is not evidence about the rep range — it
     overshoots by design and undershoots when the lifter is cooked, and
     both would be read as statements about the range. */
  const ranged = rangeSets(last)
  const missedLast = (last.sets || []).some((set) => set.fail)
  /* With no working sets to read, fall back to the weight the session
     recorded — holding there beats dropping to bodyweight. */
  /* For an assisted movement the best set is the one that needed the LEAST
     help, and progress means less of it still. Reading the max here would
     treat the hardest set as the working weight and then add to it. */
  const assisted = exercise.assisted === true || (last.sets || []).some((set) => set.assisted)
  const assistUsed = sets.length ? Math.min(...sets.map((set) => setWeight(last, set))) : 0
  const held = assisted ? tidy(assistUsed) : tidy(topWorkingWeight(last) || last.kg || 0)

  const layoff = findLayoff(sessions, now)
  if (layoff) {
    const ramp = rampWeights(layoff.priorWeight, layoff.days, exercise)
    const step = layoff.sessionsSince
    /**
     * A ramp is a plan, not a rule. If they have already come back and
     * worked at or above the pre-break weight, the break is history —
     * suggesting a climb back to somewhere they have just been would
     * ignore the evidence sitting in front of us.
     */
    const alreadyBack = step > 0 && held >= layoff.priorWeight
    if (step < ramp.length && !alreadyBack) {
      // On the very first session back, time off explains a miss — but once
      // they are climbing, a miss is real information and stops the ramp.
      if (step > 0 && missedLast) {
        return {
          weight: held,
          reps: minReps,
          basis: 'miss',
          estimated: false,
          reason: `holding at ${describeMeasure('load', held, unit)} — missed the last set`,
        }
      }
      const weight = ramp[step]
      if (step === 0) {
        return {
          weight,
          reps: minReps,
          basis: 'layoff',
          estimated: false,
          reason: `back to ${describeMeasure('load', weight, unit)} — first session after ${layoff.days} days off`,
        }
      }
      if (weight === ramp[step - 1]) {
        return {
          weight,
          reps: minReps,
          basis: 'layoff',
          estimated: false,
          reason: `holding at ${describeMeasure('load', weight, unit)} — second session back`,
        }
      }
      const delta = tidy(weight - ramp[step - 1])
      return {
        weight,
        reps: minReps,
        basis: 'layoff',
        estimated: false,
        reason: `+${delta} ${unit} — easing back to your ${describeMeasure('load', layoff.priorWeight, unit)} working weight`,
      }
    }
  }

  if (!sets.length) {
    return {
      weight: held,
      reps: minReps,
      basis: 'miss',
      estimated: false,
      reason: `holding at ${describeMeasure('load', held, unit)} — nothing logged last time`,
    }
  }

  /**
   * An unfinished session is not evidence the load was earned. Two clean
   * sets out of five looks identical to a completed session from here, and
   * bumping off it is how the next one becomes a miss.
   */
  if (!countsForProgression(last)) {
    return {
      weight: held,
      reps: minReps,
      basis: 'miss',
      estimated: false,
      reason: `holding at ${describeMeasure('load', held, unit)} — last session was left unfinished`,
    }
  }

  if (missedLast) {
    return {
      weight: held,
      reps: minReps,
      basis: 'miss',
      estimated: false,
      reason: `holding at ${describeMeasure('load', held, unit)} — missed the last set`,
    }
  }

  const lowest = ranged.length
    ? Math.min(...ranged.map(setReps))
    : Math.min(...sets.map(setReps))
  if (lowest < minReps) {
    return {
      weight: held,
      reps: minReps,
      basis: 'miss',
      estimated: false,
      reason: `holding at ${describeMeasure('load', held, unit)} — short of ${minReps} reps last time`,
    }
  }

  // sets × reps, matching how the card and the linear wording read
  const shape = `${(ranged.length || sets.length)}×${lowest}`

  /* Measured output beats inferred state, so the AMRAP is read before
     RPE and overrides it. A lifter who went to failure and got five past
     the target has told us something RPE can only guess at. */
  const amrap = amrapSignal(last, lowest)
  if (amrap && amrap.verdict === 'struggling') {
    /* All out and still short. Adding weight to this is how a bad week
       becomes a bad month; hold, and let the next session answer. */
    return {
      weight: held,
      reps: minReps,
      basis: 'amrap',
      estimated: false,
      reason: `holding at ${describeMeasure('load', held, unit)} — ${amrap.reps} reps to failure, under the ${amrap.target} you were chasing`,
    }
  }

  // still room inside the range: another rep before another plate
  if (lowest < maxReps) {
    return {
      weight: held,
      reps: lowest + 1,
      basis: 'clean',
      estimated: false,
      reason: `same weight, chase ${lowest + 1} reps — hit ${shape} last time`,
    }
  }

  // top of the range on every set: add weight, drop back to the bottom
  if (held <= 0) {
    return {
      weight: 0,
      reps: minReps,
      basis: 'clean',
      estimated: false,
      reason: `bodyweight — clean ${shape} last time`,
    }
  }
  const step = stepFor(held, exercise)
  const rpe = workingRpe(last)

  /* Grinding every set at the top of the range is not a green light. */
  if (rpe != null && rpe >= GRIND_RPE) {
    return {
      weight: held,
      reps: minReps,
      basis: 'clean',
      estimated: false,
      reason: `holding at ${describeMeasure('load', held, unit)} — clean ${shape} but grinding at RPE ${tidy(rpe)}`,
    }
  }

  /* AMRAP first: it measured the load, where RPE estimated the lifter. */
  const base = amrap && amrap.verdict === 'under_loaded'
    ? amrap.multiplier
    : rpe != null && rpe <= EASY_RPE ? 2 : 1
  /* Then the engine's own track record, which may only CAP the step.
     A lifter missing most of what they are handed does not need a double
     jump, whatever the AMRAP or the RPE said. A cap rather than a scale
     because the result is snapped to a loadable weight: a fractional
     increment rounds back to a whole one and changes nothing. */
  const damp = exercise.damping
  const multiplier = damp ? Math.min(base, Math.max(1, damp.maxMultiplier)) : base
  if (assisted) {
    // less assistance is the improvement; it can reach zero but not pass it
    const eased = Math.max(0, snap('assistance', Math.max(0, held - step * multiplier), exercise, held))
    const removed = tidy(held - eased)
    return {
      weight: eased,
      reps: minReps,
      basis: 'clean',
      estimated: false,
      reason: eased === 0
        ? `unassisted — clean ${shape} with only ${held} ${unit} of help last time`
        : `−${removed} ${unit} assistance — clean ${shape} last time`,
    }
  }
  const next = snap('load', held + step * multiplier, exercise, held)
  const delta = tidy(next - held)

  if (multiplier > 1) {
    return {
      weight: next,
      reps: minReps,
      basis: 'clean',
      estimated: false,
      reason: amrap && amrap.verdict === 'under_loaded'
        ? `+${delta} ${unit} — ${amrap.reps} reps to failure on a ${amrap.target}-rep target, that was too light`
        : `+${delta} ${unit} — ${shape} at RPE ${tidy(rpe as number)}, room to move`,
    }
  }
  return {
    weight: next,
    reps: minReps,
    basis: 'clean',
    estimated: false,
    reason: hasRange
      ? `+${delta} ${unit}, back to ${minReps} reps — hit ${shape} last time`
      : `+${delta} ${unit} — clean ${shape} last time`,
  }
}

/** The next step on a measure that is not a load. */
function stepOn(measure: MeasureName, exercise: ProgressionExercise): number {
  if (measure === 'reps') return 1
  if (measure === 'duration') return exercise.incrementSeconds || DEFAULT_SECONDS_STEP
  return exercise.incrementMetres || DEFAULT_METRES_STEP
}

/**
 * Progression for everything that is not a load.
 *
 * A plank gains seconds, a carry gains metres, a 5k loses them. The rules
 * are the same for all of them: hold after a miss or a worse session, and
 * otherwise take one step in the direction that counts as better.
 */
function suggestMeasure(
  kind: SetKind,
  sessions: HistoryEntry[],
  exercise: ProgressionExercise,
  target: ExerciseTarget,
): Suggestion {
  const { measure, direction } = target.progressed!
  const unit = unitFor(measure)
  const say = (value: number) => describeMeasure(measure, value, unit)
  const step = stepOn(measure, exercise)
  const sign = direction === 'lower' ? '−' : '+'

  const real = sessions.filter((entry) => workingSets(entry).length > 0)
  const last = real[real.length - 1]
  /* What the latest effort held constant is what the next one will. */
  const lastBest = last && bestEffort(last, target)
  const against = lastBest ? fixedValues(last, lastBest.set, target) : {}

  const put = (value: number | null, basis: ProgressionBasis, reason: string, estimated = false): Suggestion => {
    const at = (m: MeasureName) => (m === measure ? value : against[m] ?? null)
    return {
      kind,
      progressed: value ? { measure, value, unit, direction } : null,
      weight: at('load'),
      reps: at('reps'),
      seconds: at('duration'),
      metres: at('distance'),
      basis,
      estimated,
      reason,
    }
  }

  /* Outranks a clean session here for the same reason it does on a load:
     progression must not undo a deload one session into it. */
  const plan = deloadPlan(exercise.deload || null, exercise.trainingAge)
  if (plan.weight != null && exercise.deload) {
    const value = snap(measure, plan.weight, exercise)
    if (value > 0) return put(value, 'deload', deloadReason(exercise.deload, plan.setsFactor, say(value)))
  }

  if (!lastBest) {
    /* A stranger's first rep count is as unknown as their first working
       weight, so ask rather than invent one. */
    if (measure === 'reps') {
      return put(
        0, 'unknown',
        "no reps on record yet — do as many clean reps as you can, and we'll tune from there",
        true,
      )
    }
    /* Nor is there a small safe time to start a race from: the smallest
       number is the hardest one. */
    if (direction === 'lower') {
      return put(null, 'unknown', "nothing on record yet — do one at a steady effort, and we'll tune from there", true)
    }
    return put(step, 'new', `starting at ${say(step)} — first time logging this`)
  }

  const current = lastBest.value
  const sets = workingSets(last).length

  if ((last.sets || []).some((set) => set.fail)) {
    return put(current, 'miss', `holding at ${say(current)} — missed the last set`)
  }
  /* The last time it was done on the same terms, not simply the last time. */
  let previous: number | null = null
  for (let i = real.length - 2; i >= 0 && previous == null; i--) {
    previous = bestEffort(real[i], target, { against })?.value ?? null
  }
  if (previous != null && beats(previous, current, direction)) {
    const moved = direction === 'lower' ? 'up' : 'down'
    return put(current, 'miss', `holding at ${say(current)} — ${moved} from ${say(previous)} last time`)
  }
  const next = snap(measure, direction === 'lower' ? current - step : current + step, exercise)
  if (!beats(next, current, direction) || next <= 0) {
    return put(current, 'clean', `holding at ${say(current)} — no smaller step to take from here`)
  }
  return put(
    next, 'clean',
    `${sign}${say(tidy(Math.abs(next - current)))} — clean ${sets}×${say(current)} last time`,
  )
}

/**
 * The target for the next session, in whatever unit this movement uses.
 *
 * History decides the kind, because what was actually logged is better
 * evidence than what the definition claims; both fall back to reps_weight,
 * so every existing lift behaves exactly as it did.
 */
export function suggestTarget(
  history: HistoryEntry[],
  exercise: ProgressionExercise,
  now: number,
): Suggestion {
  /* The one normalization pass, at the top, before anything else reads a
     weight. Everything from here down — kind filtering, suggestLoad,
     suggestMeasure, every step and snap calculation — reads rows that
     already agree; none of it converts. A row with no unit at all is
     'lb', the same migration readableEntries applies. */
  const agreeing = normalizeHistoryUnit(history, exercise.unit || 'lb')
  const all = realSessions(agreeing)
  /**
   * A declared kind wins over what history happens to contain, because
   * changing a lift's kind is a statement about what it is NOW.
   *
   * History under the old kind is then deliberately filtered out rather
   * than reinterpreted: 185 lb and 60 seconds are not comparable
   * quantities, and quietly treating one as the other is how a plank ends
   * up being told to add five pounds. The rows themselves are never
   * rewritten — they stay readable under the kind they were logged with.
   */
  const declared = exercise.kind
  const kind: SetKind = declared || (all.length ? entryKind(all[all.length - 1]) : DEFAULT_SET_KIND)
  const sessions = declared ? all.filter((entry) => entryKind(entry) === kind) : all

  const assisted = exercise.assisted === true
    || (sessions[sessions.length - 1]?.sets || []).some((set) => set && set.assisted)
  const target = targetFor(kind, assisted, exercise.target)

  /* Some things have no next target, and the honest answer is to say so.
     Inventing one here is the same mistake as a made-up first weight. */
  if (!target.progressed) {
    return {
      kind, progressed: null, weight: null, reps: null, seconds: null, metres: null,
      basis: 'none', estimated: false,
      reason: 'no next target — this one is logged and counts toward your training, and nothing about it is meant to go up',
    }
  }
  const { measure, direction } = target.progressed
  /* A deload recorded in something else is left over from before the
     exercise changed, and 54 seconds is not a weight. */
  const stored = exercise.deload
  const deload = stored && (!stored.measure || stored.measure === measure) ? { ...stored, direction } : null
  const asked = { ...exercise, deload }
  if (measure !== 'load' && measure !== 'assistance') return suggestMeasure(kind, sessions, asked, target)

  const answer = suggestLoad(sessions, asked, now)
  return {
    kind,
    progressed: answer.basis === 'unknown'
      ? null
      : { measure, value: answer.weight, unit: exercise.unit || 'lb', direction },
    weight: answer.weight,
    reps: answer.reps,
    seconds: null,
    metres: null,
    basis: answer.basis,
    estimated: answer.estimated,
    reason: answer.reason,
  }
}
