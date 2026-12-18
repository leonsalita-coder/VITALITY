import { bodyweightLoad } from './bodyweight'
import { convertDistance, limbMeasures, measuresInUnit, measuresOf, migrateEntry, type Measures } from './measures'
import { convertWeight, type WeightUnit } from './units'

export type { WeightUnit }

/**
 * Set-level primitives.
 *
 * The distinction that matters here is working vs. everything else. A
 * warm-up is a real thing that happened and belongs in the session record,
 * but counting it as training is how volume inflates, PRs fire every
 * session, and the progression engine is fed weights nobody was working at.
 *
 * UNITS: pounds. The stored field is named `kg` for historical reasons and
 * holds pounds regardless. No conversion exists anywhere in this system.
 */

/**
 * How a set is measured. Absent means 'reps_weight', which is how every
 * existing row migrates: nothing stored is rewritten, exactly as with the
 * warm-up flag.
 */
export type SetKind =
  | 'reps_weight'
  | 'reps_only'
  /** Reps moving a known fraction of the athlete: pull-ups, push-ups, dips. */
  | 'bodyweight'
  /** The same, plus a belt. */
  | 'weighted_bodyweight'
  | 'time'
  | 'distance'
  | 'time_distance'

export const DEFAULT_SET_KIND: SetKind = 'reps_weight'

export interface HistorySet {
  /**
   * What was done: each measure with its unit. Every set written now has
   * this. The four single-letter fields below are the older shape, still
   * accepted from a backup or a test fixture and never written. Read
   * neither directly: use setWeight, setReps, setSeconds and setMetres.
   */
  measures?: Measures
  /** Legacy. Reps completed. */
  r?: number
  /**
   * Legacy. Weight for this set specifically, in the row's unit. Older rows predate
   * per-set weight and fall back to the entry's top weight — see
   * setWeight().
   */
  w?: number
  /**
   * Rate of perceived exertion, 6-10 in half steps. Optional forever —
   * logging a set must never require it, and every consumer degrades to
   * its pre-RPE behaviour when it is absent.
   */
  /** Legacy. Seconds held or worked. */
  s?: number
  /** Legacy. Metres covered. */
  m?: number
  /**
   * Taken to technical failure rather than to a rep target.
   *
   * Optional forever. An AMRAP set is a working set — it happened and it
   * counts toward volume and records — but it is deliberately NOT a
   * measurement of the rep range, so double progression excludes it. See
   * rangeSets() below.
   */
  amrap?: boolean
  /**
   * When this set was logged, epoch milliseconds.
   *
   * Absent means UNKNOWN, never zero — every row written before this
   * existed has none, and nothing rewrites them. Capture is cheap and
   * gets more expensive every session logged without it; a year of
   * history with no timestamps cannot be recovered.
   */
  at?: number
  /**
   * The timestamp was inferred rather than observed — an import placing
   * sets at plausible times, or a migration. Every timing read refuses
   * these, so a median rest is never part measurement and part fiction.
   */
  atEstimated?: boolean
  /**
   * Each limb, logged independently.
   *
   * Optional forever. A set with a single `w`/`r` still means "both
   * sides, the same", exactly as it always has — this is a different
   * thing from `perSide`, which means "this ONE number is one side's
   * work" and is doubled for volume. A set carrying `sides` already
   * holds both limbs, so it is counted once each and never doubled.
   */
  sides?: { left?: Measures | { w?: number; r?: number }; right?: Measures | { w?: number; r?: number } }
  /** Absent means reps_weight. */
  kind?: SetKind
  /**
   * One side's work was logged, not the sum. Volume counts it twice; the
   * logged number itself is never touched.
   */
  perSide?: boolean
  /**
   * `w` is ASSISTANCE, not load — a pull-up or dip machine taking weight
   * off. Less of it is progress, so every comparison inverts. This is the
   * flag that gets written backwards.
   */
  assisted?: boolean
  rpe?: number
  fail?: boolean
  /**
   * Excluded from volume, PRs, progression and plateau detection.
   *
   * Absent means false. That is deliberately how existing history
   * migrates: nothing is rewritten and nothing is guessed. A light set
   * sitting next to heavy ones is *probably* a warm-up, and we still do
   * not say so — only the flag counts.
   */
  warmup?: boolean
}

export interface HistoryEntry {
  /** Local-time YYYY-MM-DD. */
  date: string
  /** Top working weight for the session, in pounds. */
  kg: number
  sets?: HistorySet[]
  /** A logged rest day — carries no training information. */
  off?: boolean
  /**
   * The superset this lift was part of, if any, on the day it was logged.
   *
   * Recorded because rest is only comparable between sessions of the SAME
   * shape: a superset's gap contains the partner's set, so it reads about
   * double. Without this, switching away from supersets looks exactly
   * like rushing the rest. Absent means ungrouped, which is how every row
   * logged before this existed reads — and correctly so.
   */
  group?: string
  /**
   * Which session on this date wrote this row.
   *
   * A date alone cannot tell two sessions on the same day apart — a
   * morning lift and an evening one both read `date: '2026-09-22'`, and
   * a write keyed only by date silently replaces whichever row was
   * there. Absent means the row predates this field, which
   * readableEntries resolves to the date itself: the only identity an
   * old row ever had, and the correct one to compare against — it makes
   * every pre-existing row group with every OTHER row on its own date,
   * exactly as history has always behaved.
   */
  sessionId?: string
  /**
   * The unit `kg` and every `sets[].w` on THIS row are actually in.
   *
   * A stored weight is a number and its unit, together — never just the
   * number. Absent means the row predates kg support, which
   * readableEntries resolves to 'lb': the one true thing about every row
   * this system held before kg existed at all, the same way an absent
   * sessionId resolves to the row's own date. Nothing ever reinterprets
   * a row by changing this after the fact; a display-unit change or an
   * import converts at read time instead. See normalizeHistoryUnit.
   */
  unit?: WeightUnit
}

export interface VolumeOptions {
  /** Exercise-level default, used only when the set itself says nothing. */
  perSide?: boolean
  /**
   * What the athlete weighed on the day of this entry. Null or absent means
   * unknown, and bodyweight lifts then report reps with no load rather than
   * a load of zero — zero is a claim, and the wrong one.
   */
  bodyweightLb?: number | null
  /** How much of the athlete the movement lifts. Defaults to all of them. */
  bodyweightFactor?: number | null
}

/**
 * Volume, kept in separate units on purpose.
 *
 * Adding lb·reps to seconds produces a number that means nothing and moves
 * for the wrong reasons, so there is deliberately no combined total. A
 * caller that wants "volume" has to say volume of what.
 */
export interface VolumeTotals {
  /** lb x reps, from reps_weight and bodyweight kinds. */
  load: number
  /**
   * True when a set moved a real load that could not be computed — a
   * bodyweight lift with no bodyweight on record. Lets a caller say "not
   * available" instead of showing a confident zero.
   */
  loadUnavailable: boolean
  /** Reps, from reps_only. */
  reps: number
  /** Seconds, from time and time_distance. */
  seconds: number
  /** Metres, from distance and time_distance. */
  metres: number
}

export function emptyVolume(): VolumeTotals {
  return { load: 0, loadUnavailable: false, reps: 0, seconds: 0, metres: 0 }
}

export function setKind(set: HistorySet): SetKind {
  return set.kind || DEFAULT_SET_KIND
}

/** An entry's kind, taken from its working sets so a warm-up cannot set it. */
export function entryKind(entry: HistoryEntry): SetKind {
  const first = workingSets(entry)[0]
  return first ? setKind(first) : DEFAULT_SET_KIND
}

/** Whether this set counts its work twice. The set wins over the exercise. */
/**
 * Is this single number one side's work?
 *
 * Deliberately says nothing about per-limb sets: workingVolume handles
 * those before it reaches here, so a `sidesOf` check in this function
 * would be unreachable — and an unreachable guard against the very
 * collision that matters most is worse than none, because it reads like
 * protection. The protection is the early return in workingVolume, and
 * that is what the tests hold.
 */
function isPerSide(set: HistorySet, opts: VolumeOptions): boolean {
  return set.perSide !== undefined ? set.perSide === true : opts.perSide === true
}

/**
 * Both limbs of a per-limb set, or null.
 *
 * Null is the common case and the cheap one: almost every set ever
 * logged is a single number, and everything downstream keeps its
 * pre-per-limb behaviour on null.
 */
export function sidesOf(set: HistorySet | null | undefined): {
  left: { w: number; r: number }
  right: { w: number; r: number }
} | null {
  const sides = set && set.sides
  if (!sides || !sides.left || !sides.right) return null
  const limb = (raw: unknown) => {
    const held = limbMeasures(raw, set, {})
    return { w: (held.load || held.assistance)?.value || 0, r: held.reps?.value || 0 }
  }
  return { left: limb(sides.left), right: limb(sides.right) }
}

/** Logged, not missed, not a warm-up. */
export function isWorkingSet(set: HistorySet | null | undefined): boolean {
  return !!set && set.fail !== true && set.warmup !== true
}

/** The sets that count as training. The stored list is left intact. */
/**
 * The one way to walk a lift's history.
 *
 * Four separate private traversals were found reaching straight through
 * a row that was null or had no date — analysis.attribute and all three
 * in series.ts — across three consecutive review passes. Each was fixed
 * where it was found, which fixes the instance and leaves the pattern:
 * the next module to walk history itself starts with the same hole.
 *
 * A row that cannot be placed on a calendar cannot be counted, charted,
 * windowed or compared, so every caller would have to skip it anyway.
 * Refusing it once, here, is the whole guard.
 *
 * Rest days are skipped by default because most reads are about training
 * that happened; `includeOff` is for the reads that count the days
 * somebody deliberately took.
 */
export function* readableEntries(
  rows: HistoryEntry[] | null | undefined,
  opts: { includeOff?: boolean } = {},
): Generator<HistoryEntry> {
  for (const entry of rows || []) {
    if (!entry || typeof entry !== 'object') continue
    if (typeof entry.date !== 'string' || !entry.date) continue
    if (entry.off && !opts.includeOff) continue
    /* The migration, done once, here, rather than scattered across
       every caller: a row with no sessionId is exactly as old as this
       field, and its date IS its only identity. Yielded as a copy —
       this is a read, and mutating the caller's own stored array on
       the way past it would be a write nobody asked for.
       Prefixed `legacy:`, not the bare date: a live session's own id
       can fall back to its date too (train.html's curSession(), for a
       session already open when this field shipped), and two
       DIFFERENT unrelated things both defaulting to the same bare
       string is exactly the collision this field exists to prevent —
       just moved from "no sessionId" to "two things synthesizing the
       same one". The namespace makes that structurally impossible
       instead of merely unlikely. */
    const withSession = entry.sessionId ? entry : { ...entry, sessionId: `legacy:${entry.date}` }
    yield withSession.unit ? withSession : { ...withSession, unit: 'lb' }
  }
}

/**
 * Every row in one unit, so an aggregating read never has to ask twice.
 *
 * A row with no unit resolves to 'lb', the same migration readableEntries
 * applies — this function does not require its input to have passed
 * through the reader first, so a caller with its own raw filter (several
 * still have one) gets the same correct default either way. A row
 * already in the target unit passes through unchanged, by reference;
 * only a disagreeing row is copied and converted. Pure: returns a new
 * array, never rewrites what it was given.
 */
export function normalizeHistoryUnit(entries: HistoryEntry[], target: WeightUnit): HistoryEntry[] {
  return (entries || []).map((entry) => {
    /* Not this function's hole to refuse — readableEntries does that,
       and a caller normalizing before handing off to it (classifyPR,
       bestE1RM) must still see every hole it would otherwise have
       seen. */
    if (!entry || typeof entry !== 'object') return entry
    const from = entry.unit || 'lb'
    const row = migrateEntry(entry)
    const agrees = (m: Measures) => (m.load || m.assistance || { unit: target }).unit === target
    /* Asked of every number, not just the row: each one carries its own
       unit now, and a row that agrees may hold a set that does not. */
    const settled = from === target && (row.sets || []).every((set) => !set || (
      agrees(measuresOf(set, row))
      && (!set.sides || [set.sides.left, set.sides.right].every((l) => agrees(limbMeasures(l, set, row))))))
    if (settled) return entry.unit ? entry : { ...entry, unit: target }
    return {
      ...row,
      unit: target,
      kg: convertWeight(entry.kg, from, target),
      sets: (row.sets || []).map((set) => (!set ? set : {
        ...set,
        measures: measuresInUnit(measuresOf(set, row), target),
        ...(set.sides ? {
          sides: {
            left: measuresInUnit(limbMeasures(set.sides.left, set, row), target),
            right: measuresInUnit(limbMeasures(set.sides.right, set, row), target),
          },
        } : {}),
      })),
    }
  })
}

/**
 * Whether every row claims the same unit — checkable, not assumed.
 *
 * An unmarked (legacy) row counts as 'lb' here too, same as everywhere
 * else: a history of all-legacy rows agrees with itself, and a legacy
 * row sitting next to a real 'kg' row disagrees, exactly as it should.
 */
export function historyUnitsAgree(entries: HistoryEntry[]): boolean {
  const units = new Set((entries || []).map((e) => e.unit || 'lb'))
  return units.size <= 1
}

export function workingSets(entry: HistoryEntry): HistorySet[] {
  return (entry.sets || []).filter(isWorkingSet)
}

/** A set taken to failure rather than to a target. */
export function isAmrapSet(set: HistorySet | null | undefined): boolean {
  return !!set && set.amrap === true && isWorkingSet(set)
}

/**
 * The AMRAP set in this session, or null.
 *
 * Last one wins if somebody flagged two — the final set is the one taken
 * to failure, and a mid-session flag is more likely a mistake than a
 * second all-out effort.
 */
export function amrapOf(entry: HistoryEntry): HistorySet | null {
  const flagged = (entry.sets || []).filter(isAmrapSet)
  return flagged.length ? flagged[flagged.length - 1] : null
}

/**
 * The working sets double progression is allowed to measure.
 *
 * An AMRAP is excluded in BOTH directions, which is the whole point. Its
 * reps overshoot the range by design, so counting them would read the
 * range as finished and add weight nobody earned; and when it comes in low
 * it would read as a missed range on sets that were actually completed.
 * It is a signal about the load, not evidence about the range.
 */
export function rangeSets(entry: HistoryEntry): HistorySet[] {
  return workingSets(entry).filter((set) => !isAmrapSet(set))
}

/**
 * What this set was actually loaded with. Rows written before per-set
 * weight existed only recorded the session's top weight, so that is the
 * best available answer for them.
 */
export function setWeight(entry: HistoryEntry, set: HistorySet): number {
  /* For a per-limb set the WEAKER side is the working weight: you have
     progressed on a unilateral lift when both limbs can do it, and
     reading the stronger one prescribes a weight the other cannot lift. */
  const limbs = sidesOf(set)
  if (limbs) return Math.min(limbs.left.w, limbs.right.w)
  const held = measuresOf(set, entry)
  return (held.load || held.assistance)?.value ?? (entry.kg || 0)
}

/** Reps, or zero for a set that did not count any. */
export function setReps(set: HistorySet): number {
  return measuresOf(set).reps?.value || 0
}

/** Seconds, or zero for a set that was not timed. */
export function setSeconds(set: HistorySet): number {
  return measuresOf(set).duration?.value || 0
}

/** Metres, whatever the distance was logged in, or zero for none. */
export function setMetres(set: HistorySet): number {
  const held = measuresOf(set).distance
  return held ? convertDistance(held.value, held.unit, 'm') : 0
}

/**
 * Work done in the sets that count, bucketed by unit.
 *
 * An assisted set contributes reps but no load: `w` is how much weight was
 * taken OFF, and without a bodyweight we cannot say what was actually
 * moved. Reporting zero is honest; reporting the assistance as load would
 * be exactly backwards.
 */
export function workingVolume(entry: HistoryEntry, opts: VolumeOptions = {}): VolumeTotals {
  const totals = emptyVolume()
  for (const set of workingSets(entry)) {
    /* A per-limb set is the sum of two limbs, counted once each — not a
       single number doubled. Handled before the switch because it is a
       statement about the SET, not about the kind. */
    const limbs = sidesOf(set)
    if (limbs) {
      totals.load += limbs.left.w * limbs.left.r + limbs.right.w * limbs.right.r
      continue
    }
    const sides = isPerSide(set, opts) ? 2 : 1
    const reps = setReps(set) * sides
    const bw = typeof opts.bodyweightLb === 'number' && opts.bodyweightLb > 0 ? opts.bodyweightLb : null
    /* This validity check is never seen: `factor` only ever feeds into
       bodyweightLoad(), which re-validates with the identical check
       before using it. A garbage value that slips past here (0, a
       negative, a string) is caught there instead — confirmed by
       feeding every mutant's output through the real function. Left in
       rather than trusting the duplicate: the call site should not have
       to know bodyweightLoad guards its own input. */
    const factor = typeof opts.bodyweightFactor === 'number' && opts.bodyweightFactor > 0
      ? opts.bodyweightFactor : 1

    switch (setKind(set)) {
      case 'reps_weight':
        if (set.assisted) {
          /* `w` is the help. What is left of the athlete after the machine
             takes its share — one rule, computed in one place. */
          const load = bodyweightLoad({ bodyweightLb: bw, factor, assistance: setWeight(entry, set) })
          if (load == null) totals.loadUnavailable = true
          else totals.load += load * reps
          totals.reps += reps
        } else {
          totals.load += setWeight(entry, set) * reps
        }
        break
      case 'bodyweight':
      case 'weighted_bodyweight': {
        const added = setKind(set) === 'weighted_bodyweight' ? setWeight(entry, set) : 0
        const help = set.assisted ? setWeight(entry, set) : 0
        const load = bodyweightLoad({ bodyweightLb: bw, factor, added, assistance: help })
        if (load == null) totals.loadUnavailable = true
        else totals.load += load * reps
        totals.reps += reps
        break
      }
      case 'reps_only':
        totals.reps += reps
        break
      case 'time':
        totals.seconds += setSeconds(set) * sides
        break
      case 'distance':
        totals.metres += setMetres(set) * sides
        break
      case 'time_distance':
        totals.seconds += setSeconds(set) * sides
        totals.metres += setMetres(set) * sides
        break
    }
  }
  return totals
}

/** Best working seconds on an entry, zero when its kind measures no time. */
export function topWorkingSeconds(entry: HistoryEntry): number {
  const values = workingSets(entry)
    .filter((set) => setKind(set) === 'time' || setKind(set) === 'time_distance')
    .map(setSeconds)
  return values.length ? Math.max(...values) : 0
}

/** Best working metres on an entry, zero when its kind measures no distance. */
export function topWorkingMetres(entry: HistoryEntry): number {
  const values = workingSets(entry)
    .filter((set) => setKind(set) === 'distance' || setKind(set) === 'time_distance')
    .map(setMetres)
  return values.length ? Math.max(...values) : 0
}

/**
 * One entry reduced to two numbers where HIGHER IS ALWAYS BETTER, whatever
 * the kind.
 *
 * Normalising here is what keeps `assisted` from being written backwards in
 * four separate places: progression, plateau detection, PRs and the deload
 * diagnosis all read this instead of re-deriving "which way is up" from the
 * kind and flags themselves.
 */
export function entryScore(
  entry: HistoryEntry,
  opts: { bodyweightLb?: number | null; bodyweightFactor?: number | null } = {},
): {
  kind: SetKind
  primary: number
  secondary: number
} {
  const kind = entryKind(entry)
  const sets = workingSets(entry)
  const best = (pick: (s: HistorySet) => number) =>
    sets.length ? Math.max(...sets.map(pick)) : 0

  switch (kind) {
    case 'reps_only':
      return { kind, primary: best(setReps), secondary: best(setReps) }
    case 'time':
      return { kind, primary: best(setSeconds), secondary: 0 }
    case 'distance':
      return { kind, primary: best(setMetres), secondary: 0 }
    case 'time_distance': {
      const metres = best(setMetres)
      // further is better, and over the same distance faster is better, so
      // the time term is negated to keep "higher is better" true
      const seconds = sets.length ? Math.min(...sets.map((s) => setSeconds(s) || Infinity)) : 0
      return { kind, primary: metres, secondary: Number.isFinite(seconds) ? -seconds : 0 }
    }
    case 'bodyweight':
    case 'weighted_bodyweight': {
      /* Once bodyweight is known these score on real load like any other
         lift; without it, reps are the only honest measure. */
      const bw = typeof opts.bodyweightLb === 'number' && opts.bodyweightLb > 0 ? opts.bodyweightLb : null
      /* Same redundancy as workingVolume's copy of this check, and the
         same reason: factor only reaches bodyweightLoad(), never direct
         arithmetic, so this local guard cannot diverge from that one. */
      const factor = typeof opts.bodyweightFactor === 'number' && opts.bodyweightFactor > 0
        ? opts.bodyweightFactor : 1
      if (bw == null) return { kind, primary: best(setReps), secondary: best(setReps) }
      const load = (s: HistorySet) => bodyweightLoad({
        bodyweightLb: bw,
        factor,
        added: kind === 'weighted_bodyweight' ? setWeight(entry, s) : 0,
        assistance: s.assisted ? setWeight(entry, s) : 0,
      }) || 0
      return { kind, primary: best(load), secondary: best(setReps) }
    }
    default: {
      const assisted = sets.some((s) => s.assisted)
      if (assisted) {
        // the least assistance used is the best set, so the score is its
        // negation — dropping from 40 lb of help to 20 is progress
        const least = sets.length ? Math.min(...sets.map((s) => setWeight(entry, s))) : 0
        return { kind, primary: -least, secondary: best(setReps) }
      }
      // with no working sets at all, fall back to the entry's recorded
      // weight so a legacy row keeps reading the way it always did
      const weight = sets.length ? best((s) => setWeight(entry, s)) : entry.kg || 0
      return { kind, primary: weight, secondary: best(setReps) }
    }
  }
}

/** Heaviest working set, ignoring a heavy warm-up single. */
export function topWorkingWeight(entry: HistoryEntry): number {
  const weights = workingSets(entry).map((set) => setWeight(entry, set))
  return weights.length ? Math.max(...weights) : 0
}

/** Best rep count among the working sets. */
export function topWorkingReps(entry: HistoryEntry): number {
  const reps = workingSets(entry).map(setReps)
  return reps.length ? Math.max(...reps) : 0
}

/**
 * Mean RPE across the working sets that carry one, or null.
 *
 * Warm-ups cannot contribute by construction — they are not working sets —
 * which matters because a warm-up is easy by design and would drag the
 * average toward "plenty left in the tank" on every single session.
 */
export function workingRpe(entry: HistoryEntry): number | null {
  const values = workingSets(entry)
    .map((set) => set.rpe)
    .filter((v): v is number => typeof v === 'number' && Number.isFinite(v))
  if (!values.length) return null
  return values.reduce((a, b) => a + b, 0) / values.length
}
