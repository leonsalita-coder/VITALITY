import { describe, it, expect, beforeAll } from 'vitest'
import { readFileSync } from 'node:fs'
import { JSDOM } from 'jsdom'
import { localToday } from '../helpers/clock'

/**
 * Everything on screen that reads a lift's numbers, asked about a lift
 * whose number is not a weight. The engine is covered in target.test.ts;
 * this is whether the tile tells it what the exercise declared, and shows
 * the answer in the measure it came in.
 */
const today = localToday()
const back = (n: number) => {
  const d = new Date(`${today}T12:00:00`)
  d.setDate(d.getDate() - n)
  const two = (x: number) => String(x).padStart(2, '0')
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`
}
const FIVE_K = { fixed: ['distance'], progressed: { measure: 'duration', direction: 'lower' }, recorded: [] }

let run: (expr: string) => any

beforeAll(async () => {
  const dom = new JSDOM(readFileSync('public/tiles/train.html', 'utf8'), {
    url: 'https://train.test/', runScripts: 'dangerously', pretendToBeVisual: true,
    beforeParse(w: any) {
      w.Vitality = {
        load: async () => ({
          unit: 'kg', submitted: false,
          session: { date: today, id: 'live', off: false, warmup: [], cooldown: [], ex: [] },
          history: {}, customLib: {}, exerciseNames: {}, finishedDates: [], templates: [],
          shortTermGoal: '', photos: [], sessionDurations: [], liftGoals: [],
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
})

/** One lift, its definition and its history, as the only thing in the session. */
const lift = (id: string, lib: object, rows: Array<[number, object]>) => run(`(function(){
  clearSuggestions(); closePop();
  STATE.predictions={}; STATE.deloadStates={}; STATE.liftGoals=[]; STATE.history={}; STATE.exerciseNames={};
  STATE.customLib={ '${id}': ${JSON.stringify(lib)} };
  STATE.exerciseNames['${id}']='${id}';
  STATE.history['${id}']=${JSON.stringify(rows.map(([n, set]) => ({ date: back(n), kg: 0, unit: 'kg', sessionId: 's' + n, sets: [set] })))};
  migrateMeasures();
  curSession().ex=[{ id:'${id}', name:'${id}', tier:2, sets:2, reps:5, kg:0, rest:90, lastKg:null,
    pinned:false, collapsed:false, deload:false, note:'', log:[null,null] }];
  render(); return 1;
})()`)
const EX = 'curSession().ex[0]'
const race = (m: number, s: number) => ({ kind: 'time_distance', m, s })
const races = (...rows: Array<[number, object]>) => lift('run', { kind: 'time_distance', target: FIVE_K }, rows)
const text = (sel: string) => run(`document.querySelector('${sel}').textContent`) as string

describe('a 5k, where faster is better', () => {
  it('is asked for a faster time over the same distance, on the card', () => {
    races([14, race(5000, 1520)], [7, race(5000, 1500)])
    expect(text('.pillWhy')).toMatch(/^−5s — clean 1×25:00/)
    expect(run(`document.querySelector('.pillInput.sec').value`)).toBe('1495')
    expect(run(`document.querySelector('.pillInput.met').value`)).toBe('5000')
    expect(text('.exMeta')).toContain('last 25:00')
    expect(text('.exMeta')).toContain('2 sets')
    expect(text('.exMeta')).not.toContain('kg')
  })

  it('changing what the exercise declares changes the suggestion at once', () => {
    races([14, race(5000, 1520)], [7, race(5000, 1500)])
    run(`(STATE.customLib.run.target=null, render(), 1)`)
    expect(text('.pillWhy')).toMatch(/5.*m/)
    expect(run(`document.querySelector('.pillInput.met').value`)).not.toBe('5000')
  })

  it('records a faster run and not a slower one, live and in the calendar', () => {
    races([14, race(5000, 1520)], [7, race(5000, 1500)], [3, race(5000, 1510)])
    run(`(doLog(${EX}, 0, { kind:'time_distance', m:5000, s:1490 }, false), doLog(${EX}, 1, { kind:'time_distance', m:5000, s:1600 }, false), 1)`)
    expect(run(`[prFor(${EX},0).kind, prFor(${EX},1).kind]`)).toEqual(['time', null])
    const marks = run(`(function(){ var f=STATE.history.run.slice().sort(function(a,b){return a.date.localeCompare(b.date);});
      return f.map(function(e){ return entryIsPR('run', e, f); }); })()`)
    expect(marks).toEqual([false, true, false, true])
  })

  it('what was predicted says what it was aiming at', () => {
    races([14, race(5000, 1520)], [7, race(5000, 1500)])
    expect(run(`Object.values(STATE.predictions)[0]`)).toMatchObject({ seconds: 1495, metres: 5000, target: FIVE_K })
  })

  it('history ranks the fastest first and never calls a 10k a slow 5k', () => {
    races([40, race(5000, 1480)], [21, race(5000, 1540)], [14, race(10000, 3300)], [7, race(5000, 1500)])
    run(`(openHistory(${EX}), 1)`)
    expect(text('table.hist thead')).toContain('Time')
    const cells = run(`[].map.call(document.querySelectorAll('#hbody tr'), function(r){ return r.textContent; })`)
    expect(cells[0]).toMatch(/25:00-40s$/)
    expect(cells[1]).toMatch(/——$/)
    expect(run(`document.querySelector('#hbody .best-w').textContent`)).toBe('24:40')
    expect(text('#hstats')).toContain('Best24:40')
    expect(text('#hstats')).toContain('Last 30 days-40s')
    expect(run(`!!document.querySelector('#hstats .v.up')`)).toBe(true)
    expect(text('#hcap')).toContain('+20s')
    // the 10k is not on this chart
    expect(run(`document.querySelectorAll('#hplot .dot').length`)).toBe(3)
  })

  it('a wide range of times does not draw a hundred gridlines', () => {
    races([14, race(5000, 2400)], [7, race(5000, 1500)])
    run(`(openHistory(${EX}), 1)`)
    expect(run(`document.querySelectorAll('#hplot .grid').length`)).toBeLessThan(12)
  })

  it('a stall and its deload are in minutes, and easing off is slower', () => {
    races([28, race(5000, 1500)], [21, race(5000, 1500)], [14, race(5000, 1500)], [7, race(5000, 1500)])
    expect(run(`plateauFor(${EX})`)).toMatchObject({ measure: 'duration', direction: 'lower', weight: 1500 })
    expect(run(`sessionSignalInputs(curSession()).plateaus[0]`)).toMatchObject({ measure: 'duration', unit: 's' })
    const applied = run(`(advanceDeloads(curSession(), null), advanceDeloads(curSession(), null))`)
    expect(applied[0]).toMatchObject({ from: 1500, measure: 'duration', unit: 's' })
    expect(applied[0].to).toBeGreaterThan(1500)
    expect(run(`deloadExplain(STATE.deloadStates.run, ${EX})`)).toMatch(/holding 2[6-9]:\d\d \(/)
    expect(run(`deloadExplain({ state:'reapproach', priorWeight:1500 }, ${EX})`)).toBe('Easing back up toward 25:00.')
    run(`(clearSuggestions(), render(), 1)`)
    expect(text('.pillWhy')).toContain('deload')
  })

  it('a goal time counts down, with no made-up arrival date', () => {
    races(...[49, 42, 35, 28, 21, 14, 7].map((n, i) => [n, race(5000, 1620 - i * 20)] as [number, object]))
    run(`(STATE.liftGoals=[{ id:'run', target:1200 }], drawGoals(), 1)`)
    expect(text('#statsPlot .goalTop')).toContain('25:00 / 20:00')
    expect(run(`document.querySelector('#statsPlot .mbFill').dataset.w`)).toBe('80')
    expect(run(`goalProjectionFor(STATE.liftGoals[0])`)).toBeNull()
  })

  it('the coach is told which way is better', async () => {
    races([14, race(5000, 1600)], [7, race(5000, 1500)])
    run(`(window.__ctx=null, buildInsightContext(curSession()).then(function(c){ window.__ctx=JSON.stringify(c); }), 1)`)
    await new Promise((r) => setTimeout(r, 300))
    expect(run('window.__ctx')).toContain('-100s over that span (lower is better)')
  })
})

describe('the stats page', () => {
  it('lists each best in its own measure, weights first', () => {
    run(`(function(){
      STATE.customLib={ run:{ kind:'time_distance', target:${JSON.stringify(FIVE_K)} }, squat:{ kind:'reps_weight' }, game:{ kind:'time', target:{ progressed:null } } };
      STATE.exerciseNames={ run:'Run', squat:'Squat', game:'Game' };
      STATE.history={
        run:[{ date:'${back(9)}', kg:0, unit:'kg', sets:[${JSON.stringify(race(5000, 1500))}] }, { date:'${back(2)}', kg:0, unit:'kg', sets:[${JSON.stringify(race(5000, 1550))}] }],
        squat:[{ date:'${back(9)}', kg:140, unit:'kg', sets:[{ w:140, r:5 }] }],
        game:[{ date:'${back(9)}', kg:0, unit:'kg', sets:[{ kind:'time', s:3600 }] }] };
      migrateMeasures(); drawRecords(); return 1; })()`)
    const rows = run(`[].map.call(document.querySelectorAll('#statsPlot tbody tr'), function(r){ return r.textContent; })`)
    expect(rows.length).toBe(2)
    expect(rows[0]).toContain('Squat140 kg')
    expect(rows[1]).toContain('Run25:00')
  })

  it('charts a lift in what it is measured by', () => {
    run(`(drawExerciseChart('run'), 1)`)
    expect(text('#statsRow')).toContain('Best25:00')
    expect(text('#statsCap')).toContain('+50s')
    run(`(drawExerciseChart('squat'), 1)`)
    expect(text('#statsRow')).toContain('Best140 kg')
    run(`(drawExerciseChart('game'), 1)`)
    expect(text('#statsRow')).toContain('Latest1:00:00')
  })

  it('projects a trend for a lift, and none for a game', () => {
    const rows = [28, 21, 14, 7]
    run(`(STATE.history.game=${JSON.stringify(rows.map((n) => ({ date: back(n), kg: 0, sets: [{ kind: 'time', s: 3600 + n }] })))},
      STATE.history.run=${JSON.stringify(rows.map((n) => ({ date: back(n), kg: 0, sets: [race(5000, 1500 + n)] })))}, migrateMeasures(), 1)`)
    run(`(drawExerciseChart('run'), 1)`)
    expect(run(`document.querySelectorAll('#statsPlot .fanGroup').length`)).toBe(1)
    run(`(drawExerciseChart('game'), 1)`)
    expect(run(`document.querySelectorAll('#statsPlot .fanGroup').length`)).toBe(0)
  })

  it('a goal can be set for anything with a target, asked for in its own unit', () => {
    run(`(openAddGoal(), 1)`)
    expect(run(`[].map.call(document.querySelectorAll('#goalExSel option'), function(o){ return o.value; })`)).toEqual(['run', 'squat'])
    expect(text('#goalAsk')).toBe('Target time (seconds)')
    run(`(function(){ var s=document.querySelector('#goalExSel'); s.value='squat'; s.onchange({ target:s }); return 1; })()`)
    expect(text('#goalAsk')).toBe('Target weight (kg)')
  })
})

describe('pull-ups', () => {
  it('a bodyweight set keeps its reps, and more of them is a record', () => {
    /* They were logged with no reps at all, so nothing could progress. */
    lift('pullup', { kind: 'bodyweight' }, [[7, { kind: 'bodyweight', r: 8 }]])
    expect(run(`document.querySelectorAll('.pill .pillInput').length`)).toBe(2)
    run(`(document.querySelector('.pill .pillInput.r').value='10', document.querySelector('.pillHit').click(), 1)`)
    expect(run(`${EX}.log[0].reps`)).toBe(10)
    expect(run(`prFor(${EX},0).kind`)).toBe('reps')
  })

  it('one nothing is asked of is not marked short or over', () => {
    const row = `document.querySelector('.pillStatus').textContent`
    lift('pullup', { kind: 'bodyweight' }, [])
    run(`(doLog(${EX}, 0, { kind:'bodyweight', reps:9 }, false), 1)`)
    expect(run(row)).toContain('+4')
    run(`(STATE.customLib.pullup.target={ progressed:null }, render(), 1)`)
    expect(run(row)).toBe('done')
  })

  it('a past day lists reps and distances, not 0 kg', () => {
    lift('pullup', { kind: 'bodyweight' }, [[7, { kind: 'bodyweight', r: 8 }]])
    run(`(openSessionAt('${back(7)}'), 1)`)
    expect(text('.swapItem .mu')).toBe('8 reps')
    races([7, race(5000, 1500)])
    run(`(openSessionAt('${back(7)}'), 1)`)
    expect(text('.swapItem .mu')).toBe('5000m/1500s')
  })

  it('a belted one keeps both numbers', () => {
    lift('dip', { kind: 'weighted_bodyweight' }, [])
    run(`(document.querySelector('.pillInput.w').value='20', document.querySelector('.pillInput.r').value='6', document.querySelector('.pillHit').click(), 1)`)
    expect(run(`${EX}.log[0]`)).toMatchObject({ kg: 20, reps: 6 })
  })

  it('a goal in reps is projected in reps', () => {
    lift('pullup', { kind: 'bodyweight' }, [1, 2, 3, 4, 5, 6, 7, 8].map((w) => [60 - w * 7, { kind: 'bodyweight', r: 4 + w }] as [number, object]))
    run(`(STATE.liftGoals=[{ id:'pullup', target:20 }], drawGoals(), 1)`)
    expect(text('#statsPlot .goalTop')).toContain('12 reps / 20 reps')
    expect(run(`goalProjectionFor(STATE.liftGoals[0]).text`)).toContain('reps a week')
  })
})
