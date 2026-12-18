import { describe, it, expect, beforeAll } from 'vitest'
import { readFileSync } from 'node:fs'
import { JSDOM } from 'jsdom'
import { localToday } from '../helpers/clock'

/**
 * The measure model through the real tile: what is on disk before boot,
 * what is in state after it, and what a live set writes beside it.
 */
const today = localToday()
let run: (expr: string) => any

beforeAll(async () => {
  const dom = new JSDOM(readFileSync('public/tiles/train.html', 'utf8'), {
    url: 'https://train.test/', runScripts: 'dangerously', pretendToBeVisual: true,
    beforeParse(w: any) {
      w.Vitality = {
        load: async () => ({
          unit: 'kg', submitted: false,
          session: {
            date: today, id: 'live', off: false, warmup: [], cooldown: [], startedAt: Date.now() - 3600000,
            ex: [{ id: 'bench_press', name: 'Bench Press', tier: 1, sets: 2, reps: 5, kg: 100, rest: 90,
              lastKg: 100, pinned: false, collapsed: false, deload: false, note: '', log: [null, null] }],
          },
          /* One old row in pounds, one in kilograms, neither with measures. */
          history: {
            bench_press: [
              { date: '2026-08-03', kg: 225, sets: [{ w: 225, r: 5 }] },
              { date: '2026-08-10', kg: 100, unit: 'kg', sessionId: 's2', sets: [{ w: 100, r: 5, rpe: 8, amrap: true }] },
            ],
          },
          customLib: { bench_press: { equipment: 'Barbell', kind: 'reps_weight', primary: ['Chest'] } },
          exerciseNames: { bench_press: 'Bench Press' }, finishedDates: [], templates: [], shortTermGoal: '',
          photos: [], sessionDurations: [], liftGoals: [],
        }),
        save: () => {}, publish: () => {},
        read: async () => { throw new Error('no vitals') },
        classify: async () => { throw new Error('no_key') },
        getInsight: async () => { throw new Error('no_key') },
        generateWorkout: async () => { throw new Error('no_key') },
      }
      w.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} })
      const noop = new Proxy({}, { get: () => () => noop })
      w.HTMLCanvasElement.prototype.getContext = () => noop
    },
  })
  await new Promise((r) => setTimeout(r, 900))
  run = (expr: string) => JSON.parse(dom.window.eval(`JSON.stringify(${expr})`) as string)
})

const rowOn = (date: string) => run(`STATE.history.bench_press.find(function(x){ return x.date==='${date}'; })`)

describe('stored history becomes measures at boot', () => {
  it('each row keeps the unit it was logged in', () => {
    expect(rowOn('2026-08-03')).toMatchObject({
      unit: 'lb', kg: 225, sets: [{ measures: { load: { value: 225, unit: 'lb' }, reps: { value: 5 } } }],
    })
    expect(rowOn('2026-08-10')).toMatchObject({
      unit: 'kg', kg: 100, sets: [{ rpe: 8, amrap: true, measures: { load: { value: 100, unit: 'kg' }, reps: { value: 5 } } }],
    })
  })

  it('a set logged now has the same shape as a migrated one', () => {
    run(`(doLog(curSession().ex[0], 0, { kind:'reps_weight', kg:102.5, reps:5 }, false), 1)`)
    const live = rowOn(today)
    const { at, ...set } = live.sets[0]
    expect(typeof at).toBe('number')
    expect(set).toEqual({ measures: { load: { value: 102.5, unit: 'kg' }, reps: { value: 5 } } })
    expect(Object.keys(live).sort()).toEqual(Object.keys(rowOn('2026-08-10')).sort())
  })
})

describe('two places that used to lose the unit', () => {
  it('today, read before it is committed, is in the unit on screen', () => {
    /* It carried none, so a kg session was published as pounds. */
    const entry = run('todayEntry(curSession().ex[0])')
    expect(entry.unit).toBe('kg')
    expect(entry.sets[0].measures.load).toEqual({ value: 102.5, unit: 'kg' })
  })

  it('opening and saving an old pounds row on a kg screen does not relabel it', () => {
    run(`(editPastSession('bench_press','2026-08-03'), 1)`)
    run(`(document.querySelector('#bdSave').click(), 1)`)
    const saved = rowOn('2026-08-03')
    /* 225 lb, not 225 kg. */
    expect(saved.sets[0].measures.load).toEqual({ value: 102.06, unit: 'kg' })
    expect(saved.kg).toBe(102.06)
  })

  it('keeps the all-out flag through the same round trip', () => {
    run(`(editPastSession('bench_press','2026-08-10'), 1)`)
    run(`(document.querySelector('#bdSave').click(), 1)`)
    expect(rowOn('2026-08-10').sets[0]).toEqual({
      amrap: true, rpe: 8, measures: { load: { value: 100, unit: 'kg' }, reps: { value: 5 } },
    })
  })
})
