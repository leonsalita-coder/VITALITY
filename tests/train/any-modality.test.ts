import { describe, it, expect, beforeAll } from 'vitest'
import { readFileSync } from 'node:fs'
import { JSDOM } from 'jsdom'
import { localToday } from '../helpers/clock'

/**
 * Two exercises with no weight in them, taken all the way through the tile
 * the way a person would: look at the card, tap, come back next week.
 *
 * A plank, which progresses in seconds. And a pickup game, which does not
 * progress at all and has to say so instead of inventing a target.
 */
const today = localToday()
const back = (n: number) => {
  const d = new Date(`${today}T12:00:00`)
  d.setDate(d.getDate() - n)
  const two = (x: number) => String(x).padStart(2, '0')
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`
}
const ex = (id: string, name: string) => ({
  id, name, tier: 2, sets: 3, reps: 10, kg: 0, rest: 60, lastKg: null,
  pinned: false, collapsed: false, deload: false, note: '', log: [null, null, null],
})

let run: (expr: string) => any

/** Boots the real tile on this state, and hands back a way to ask it things. */
async function boot(over: object) {
  const dom = new JSDOM(readFileSync('public/tiles/train.html', 'utf8'), {
    url: 'https://train.test/', runScripts: 'dangerously', pretendToBeVisual: true,
    beforeParse(w: any) {
      w.Vitality = {
        load: async () => ({
          unit: 'lb', submitted: false, exerciseNames: {}, finishedDates: [], templates: [],
          shortTermGoal: '', photos: [], sessionDurations: [], liftGoals: [], ...over,
        }),
        save: () => {}, publish: () => {},
        read: async () => { throw new Error('no vitals') },
        classify: async () => { throw new Error('no_key') },
        getInsight: async () => { throw new Error('no_key') },
        generateWorkout: async () => { throw new Error('no_key') },
      }
      w.matchMedia = () => ({ matches: true, addEventListener() {}, removeEventListener() {} })
      const noop = new Proxy({}, { get: () => () => noop })
      w.HTMLCanvasElement.prototype.getContext = () => noop
    },
  })
  await new Promise((r) => setTimeout(r, 900))
  run = (expr: string) => JSON.parse(dom.window.eval(`JSON.stringify(${expr})`) as string ?? 'null')
}
const text = (sel: string) => run(`(document.querySelector('${sel}')||{}).textContent`) as string
const EX = 'curSession().ex[0]'

describe('a plank, start to finish', () => {
  beforeAll(() => boot({
    session: { date: today, id: 'live', off: false, warmup: [], cooldown: [], ex: [ex('plank', 'Plank')] },
    customLib: { plank: { kind: 'time', primary: ['Abs'] } },
    exerciseNames: { plank: 'Plank' },
    /* As stored before measures existed. */
    history: {
      plank: [
        { date: back(14), kg: 0, sets: [{ kind: 'time', s: 45 }, { kind: 'time', s: 45 }] },
        { date: back(7), kg: 0, sets: [{ kind: 'time', s: 60 }, { kind: 'time', s: 60 }] },
      ],
    },
  }))

  it('asks for more seconds, in seconds, and fills them in', () => {
    expect(run(`suggestionFor(${EX}, ${EX})`)).toMatchObject({
      kind: 'time', basis: 'clean', weight: null, reps: null, metres: null,
      progressed: { measure: 'duration', value: 65, unit: 's', direction: 'higher' },
    })
    expect(text('.pillWhy')).toBe('+5s — clean 2×60s last time')
    expect(run(`document.querySelector('.pillInput.sec').value`)).toBe('65')
    expect(run(`document.querySelectorAll('.pill')[0].querySelectorAll('.pillInput').length`)).toBe(1)
  })

  it('says nothing about weight anywhere on the card', () => {
    expect(text('.exMeta')).toContain('last 60s')
    expect(text('.ex')).not.toMatch(/\blb\b|\bkg\b/)
  })

  it('logs what was held, with its unit, and calls it a record', () => {
    run(`(document.querySelector('.pillHit').click(), 1)`)
    const row = run(`STATE.history.plank.find(function(r){ return r.date==='${today}'; })`)
    expect(row.sets[0].measures).toEqual({ duration: { value: 65, unit: 's' } })
    expect(run(`prFor(${EX},0)`)).toMatchObject({ kind: 'time', unit: 's' })
  })

  it('the engine scores its own suggestion as met', () => {
    expect(run('accuracyNow()')).toMatchObject({ total: 1, hit: 1 })
  })

  it('counts toward the week', () => {
    const week = run(`TrainEngine.muscleWeekSeries(STATE.history, TrainEngine.indexFrom(STATE.customLib), Date.now())`)
    expect(week.find((m: any) => m.sets > 0)).toBeTruthy()
  })

  it('next week starts from today', () => {
    const next = run(`TrainEngine.suggestTarget(STATE.history.plank, progressionInputFor(${EX}, ${EX}), Date.now()+7*86400000)`)
    expect(next).toMatchObject({ seconds: 70, reason: '+5s — clean 1×65s last time' })
  })

  it('a stall eases off in seconds', () => {
    run(`(function(){
      STATE.history.plank=[28,21,14,7].map(function(n,i){ return { date:['${back(28)}','${back(21)}','${back(14)}','${back(7)}'][i], kg:0, unit:'lb', sessionId:'p'+i, sets:[{ kind:'time', s:60 }] }; });
      migrateMeasures(); ${EX}.log=[null,null,null]; STATE.deloadStates={};
      advanceDeloads(curSession(), null); advanceDeloads(curSession(), null);
      clearSuggestions(); render(); return 1; })()`)
    expect(run(`suggestionFor(${EX}, ${EX})`)).toMatchObject({ basis: 'deload', weight: null })
    expect(run(`suggestionFor(${EX}, ${EX}).seconds`)).toBeLessThan(60)
    expect(run(`document.querySelector('.deloadTag').title`)).toMatch(/holding 5\ds/)
  })
})

describe('a pickup game, where nothing is meant to go up', () => {
  const game = (over: object = {}) => boot({
    session: { date: today, id: 'live', off: false, warmup: [], cooldown: [], ex: [ex('game', 'Pickup Game')] },
    customLib: { game: { kind: 'time', primary: ['Quads'], target: { fixed: [], progressed: null, recorded: ['duration'] } } },
    exerciseNames: { game: 'Pickup Game' },
    history: { game: [28, 21, 14, 7].map((n) => ({ date: back(n), kg: 0, sets: [{ kind: 'time', s: 3600 }] })) },
    ...over,
  })
  beforeAll(() => game())

  it('gets no suggestion, and is told why', () => {
    expect(run(`suggestionFor(${EX}, ${EX})`)).toMatchObject({
      basis: 'none', progressed: null, weight: null, reps: null, seconds: null, metres: null,
    })
    expect(text('.pillWhy')).toMatch(/^no next target — .*counts toward your training/)
  })

  it('fills nothing in, and prescribes no reps', () => {
    expect(run(`document.querySelector('.pillInput.sec').value`)).toBe('')
    expect(text('.exMeta')).toContain('3 sets')
    expect(text('.exMeta')).not.toContain('× 10')
    expect(run('STATE.predictions || {}')).toEqual({})
  })

  it('four identical games are not a plateau, and nothing is deloaded', () => {
    expect(run(`plateauFor(${EX})`)).toBeNull()
    expect(run(`(advanceDeloads(curSession(), 30), advanceDeloads(curSession(), 30))`)).toEqual([])
    expect(run(`(STATE.deloadStates.game||{ state:'normal' }).state`)).toBe('normal')
  })

  it('a longer one than ever is logged, and is not a record', () => {
    run(`(document.querySelector('.pillInput.sec').value='5400', document.querySelector('.pillHit').click(), 1)`)
    const row = run(`STATE.history.game.find(function(r){ return r.date==='${today}'; })`)
    expect(row.sets[0].measures).toEqual({ duration: { value: 5400, unit: 's' } })
    expect(run(`prFor(${EX},0).kind`)).toBeNull()
    expect(run(`entryIsPR('game', STATE.history.game.slice(-1)[0], STATE.history.game)`)).toBe(false)
    /* The same set is a record the moment the exercise says time should go up. */
    const asHold = run(`(function(){
      var held=STATE.customLib.game.target; delete STATE.customLib.game.target;
      var kind=prFor(${EX},0).kind; STATE.customLib.game.target=held; return kind; })()`)
    expect(asHold).toBe('time')
  })

  it('still counts toward the week and toward recovery', () => {
    const same = run(`(function(){
      var index=TrainEngine.indexFrom(STATE.customLib);
      var withTarget=TrainEngine.muscleWeekSeries(STATE.history, index, Date.now());
      var lib=JSON.parse(JSON.stringify(STATE.customLib)); delete lib.game.target;
      var without=TrainEngine.muscleWeekSeries(STATE.history, TrainEngine.indexFrom(lib), Date.now());
      return { withTarget:withTarget, same:JSON.stringify(withTarget)===JSON.stringify(without), sets:logWorking(${EX}).length };
    })()`)
    expect(same.withTarget.some((m: any) => m.sets > 0)).toBe(true)
    expect(same.same).toBe(true)
    expect(same.sets).toBe(1)
  })

  it('history shows the numbers and crowns none of them', () => {
    run(`(openHistory(${EX}), 1)`)
    expect(text('#hstats')).toContain('Latest1:30:00')
    expect(text('#hstats')).not.toContain('Best')
    expect(run(`!!document.querySelector('#hbody .best-w, #hplot .best, #hstats .up')`)).toBe(false)
  })
})
