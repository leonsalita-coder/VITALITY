import { describe, it, expect } from 'vitest'
import { JSDOM } from 'jsdom'
import { localToday, optsOut, OPT_OUT_MARKER, pinnedInstant, pinnedNow, wallNow } from './clock'

/**
 * The pin, verified rather than assumed.
 *
 * tests/helpers/clock.ts reaches JSDOM windows by wrapping
 * vm.createContext, which jsdom happens to call through the module
 * object. If that ever changes, windows silently go back to the real
 * clock, every test still passes, and the flakiness returns months later
 * looking like a new bug. This boots a window and fails loudly if its
 * clock is not the pinned one.
 */

const MISSED =
  'JSDOM window is on the REAL clock: jsdom no longer creates windows through vm.createContext, ' +
  'so the wrapper in tests/helpers/clock.ts misses them. Every tile test is back on the wall clock.'

/** On the suite's clock: no earlier than the pin, no later than now plus slack. */
const onPin = (t: number) => t >= pinnedInstant() && t <= pinnedNow() + 1000

describe('the pinned clock reaches a JSDOM window', () => {
  const dom = new JSDOM(
    '<script>window.seen = { name: Date.name, now: Date.now(), made: new Date().getTime() }</script>',
    { runScripts: 'dangerously' },
  )
  const seen = (dom.window as unknown as { seen: { name: string; now: number; made: number } }).seen

  it('installs the pinned Date in the window', () => {
    expect(seen.name, MISSED).toBe('PinnedDate')
  })

  it('reads the pinned instant inside the window, for Date.now() and new Date()', () => {
    expect(onPin(seen.now), `${MISSED} (window read ${new Date(seen.now).toISOString()})`).toBe(true)
    expect(onPin(seen.made), MISSED).toBe(true)
    expect(onPin(dom.window.Date.now()), MISSED).toBe(true)
  })

  it('is genuinely not the wall clock (control)', () => {
    /* Only meaningful while the pin is far from today — true of the
       default, and of anything a sweep would pick. Within a day, the
       name check above still holds the line. */
    if (Math.abs(wallNow() - pinnedInstant()) < 86_400_000) return
    expect(Math.abs(seen.now - wallNow())).toBeGreaterThan(86_400_000)
  })
})

describe('the pinned clock reaches Node', () => {
  it('pins Date.now() and new Date()', () => {
    expect(Date.name).toBe('PinnedDate')
    expect(onPin(Date.now())).toBe(true)
    expect(onPin(new Date().getTime())).toBe(true)
  })

  it('still builds a specific date exactly — only the no-argument forms read the pin', () => {
    expect(new Date(2026, 0, 1, 12).getFullYear()).toBe(2026)
    expect(new Date(0).getTime()).toBe(0)
    expect(new Date(2026, 0, 1) instanceof Date).toBe(true)
  })
})

describe('the zone is pinned too', () => {
  it('runs in an explicit zone, and Node is using it', () => {
    expect(process.env.TZ, 'TZ unset: vitest.config.ts should default it').toBeTruthy()
    expect(Intl.DateTimeFormat().resolvedOptions().timeZone).toBe(process.env.TZ)
  })

  it('makes "today" the pinned instant\'s calendar day in that zone', () => {
    const inZone = (t: number) => new Intl.DateTimeFormat('en-CA', { timeZone: process.env.TZ }).format(t)
    expect([inZone(pinnedInstant()), inZone(pinnedNow())]).toContain(localToday())
  })
})

describe('opting out', () => {
  it('is a marker in the file, and nothing else', () => {
    expect(optsOut(`// ${OPT_OUT_MARKER}\nit('x', () => {})`)).toBe(true)
    expect(optsOut(`it('x', () => {})`)).toBe(false)
  })
})
