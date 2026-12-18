import vm from 'node:vm'

/**
 * The test suite's one clock.
 *
 * LOCAL date, never toISOString. toISOString is UTC: east of UTC it
 * returns yesterday's local date, the session never matches the tile's
 * `today`, curSession() rebuilds it empty, and every assertion silently
 * stops testing anything. Found by `npm run mutate:fuzz` — 44 tests were
 * passing vacuously in Sydney. See docs/train-verification.md.
 *
 * PINNED. Every test runs at one explicit instant (TEST_NOW, default
 * below) in one explicit zone (TZ, defaulted in vitest.config.ts), so
 * "today", "three days ago" and "this week" mean the same thing on every
 * machine and every day. The pin is installed in BOTH realms that read a
 * clock: Node's global, and every JSDOM window — the tile reads the wall
 * clock itself in 30+ places, so a Node-side pin alone fixes nothing for
 * the tests that boot it (docs/test-clock-inventory.md).
 *
 * OFFSET, not frozen: time advances from the pin at the real rate, so a
 * session "running for an hour" and a set "stamped between two clicks"
 * still behave. That buys determinism at day and hour granularity, not to
 * the millisecond — an exact timestamp or a sub-second duration can still
 * vary between runs.
 *
 * Opt-out: a test file containing the marker @test-clock real keeps the
 * wall clock. Every such file is a permitted source of flakiness, so the
 * list is meant to stay near empty.
 */
export type Clock = () => Date

/** Tuesday 2026-09-22, 14:30 in America/New_York. An instant, not a wall time. */
export const DEFAULT_TEST_NOW = '2026-09-22T18:30:00Z'

export const OPT_OUT_MARKER = '@test-clock real'

const WallDate = Date
const pinnedAt = WallDate.parse(process.env.TEST_NOW || DEFAULT_TEST_NOW)
if (Number.isNaN(pinnedAt)) throw new Error(`TEST_NOW is not a date: ${process.env.TEST_NOW}`)
const startedAt = WallDate.now()

/** Milliseconds since the epoch on the suite's clock. */
export const pinnedNow = (): number => pinnedAt + (WallDate.now() - startedAt)

/** The instant the suite is pinned to, for assertions about the pin itself. */
export const pinnedInstant = (): number => pinnedAt

/** The real wall clock, untouched by the pin — for checking the pin is in force. */
export const wallNow = (): number => WallDate.now()

/** The suite's clock as a Clock: the pin when installed, the wall clock in an opt-out file. */
export const realClock: Clock = () => new Date()

export const localToday = (clock: Clock = realClock): string => {
  const d = clock()
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}

export const optsOut = (source: string): boolean => source.includes(OPT_OUT_MARKER)

/*
 * One source for the replacement Date, evaluated in each realm so that
 * `instanceof Date` and the prototype stay that realm's own. Instances are
 * genuine Dates; only the no-argument forms and Date.now() read the pin.
 * It assigns its realm's global itself, which is why it is evaluated
 * there rather than built here and handed across.
 */
const PINNED_DATE_SOURCE = `(function (WallDate, now) {
  function PinnedDate() {
    if (!new.target) return new WallDate(now()).toString()
    return arguments.length ? new WallDate(...arguments) : new WallDate(now())
  }
  PinnedDate.prototype = WallDate.prototype
  PinnedDate.now = function () { return now() }
  PinnedDate.parse = WallDate.parse
  PinnedDate.UTC = WallDate.UTC
  globalThis.Date = PinnedDate
  return PinnedDate
})`

let installed = false

/**
 * Pins Node's clock and every JSDOM window created from here on.
 *
 * jsdom builds a window with `require("node:vm").createContext(...)` and
 * then copies that context's globals — Date among them — onto the window,
 * so wrapping createContext reaches every window from one place. If jsdom
 * ever stops calling through it, windows silently fall back to the real
 * clock: tests/helpers/clock-pin.test.ts boots one and fails loudly if so.
 */
export function installPinnedClock(): void {
  if (installed) return
  installed = true
  vm.runInThisContext(PINNED_DATE_SOURCE)(WallDate, pinnedNow)
  const createContext = vm.createContext
  vm.createContext = function (...args: Parameters<typeof vm.createContext>) {
    const context = createContext.apply(vm, args)
    vm.runInContext(PINNED_DATE_SOURCE, context)(vm.runInContext('Date', context), pinnedNow)
    return context
  } as typeof vm.createContext
}
