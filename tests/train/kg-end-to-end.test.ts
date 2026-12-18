import { describe, it, expect } from 'vitest'

/**
 * THE KG USER, END TO END.
 *
 * Every other unit test in this project proves one function, one layer,
 * at a time — and every one of those could pass while the seam between
 * two of them still drops or mislabels a number. This boots the real
 * tile, as a kg athlete, and walks the one path that actually matters:
 * import a real Hevy export, let progression suggest off it, log a set
 * that beats it, and check what PR detection, plate maths and the
 * rendered pill actually say. Before the unit-per-row amendment this
 * would have failed at the very first step — import converted every kg
 * row to pounds on the way in, so nothing downstream ever saw a kg
 * number at all.
 */
describe('a kg athlete, imported history through a rendered PR', () => {
  const localToday = () => {
    const d = new Date()
    const p = (n: number) => String(n).padStart(2, '0')
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
  }
  const daysAgo = (n: number) => {
    const d = new Date()
    d.setDate(d.getDate() - n)
    const p = (x: number) => String(x).padStart(2, '0')
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
  }

  const boot = async () => {
    const { JSDOM } = await import('jsdom')
    const { readFileSync } = await import('node:fs')
    const today = localToday()
    const dom = new JSDOM(readFileSync('public/tiles/train.html', 'utf8'), {
      url: 'https://train.test/', runScripts: 'dangerously', pretendToBeVisual: true,
      beforeParse(w: any) {
        w.Vitality = {
          load: async () => ({
            unit: 'kg', submitted: false,
            session: { date: today, off: false, warmup: [], cooldown: [], startedAt: Date.now() - 3600000, ex: [] },
            history: {}, customLib: {}, exerciseNames: {},
            deloadStates: {}, finishedDates: [], templates: [], shortTermGoal: '',
            otherTraining: [], photos: [], sessionDurations: [], liftGoals: [], bodyweight: [],
          }),
          save: () => {}, read: async () => { throw new Error('no vitals') },
          classify: async () => { throw new Error('no_key') },
          getInsight: async () => { throw new Error('no_key') },
          generateWorkout: async () => { throw new Error('no_key') },
          publish: () => {},
        }
        w.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} })
        const noop = new Proxy({}, { get: () => () => noop })
        w.HTMLCanvasElement.prototype.getContext = () => noop
      },
    })
    await new Promise((r) => setTimeout(r, 900))
    const run: (e: string) => any = (e: string) => dom.window.eval(e)
    return { run, today }
  }

  it('would have failed yesterday: import stays kg, progression suggests in kg, the new PR is in kg', async () => {
    const { run, today } = await boot()

    /* Step 1 — IMPORT. A real Hevy export, the exact shape runImport
       expects — not a shortcut through importCsv, so this also proves
       runImport's own row-writing, not just the engine function. */
    const past = daysAgo(7)
    const hevy = [
      'title,start_time,end_time,exercise_title,set_index,set_type,weight_kg,reps,distance_km,duration_seconds,rpe',
      `Push Day,${past} 18:00:00,${past} 19:00:00,Bench Press,1,normal,84,5,,,`,
      `Push Day,${past} 18:00:00,${past} 19:00:00,Bench Press,2,normal,84,5,,,`,
    ].join('\n')
    const imported = run(`(function(){
      var status = { style:{}, innerHTML:'', textContent:'' };
      runImport(${JSON.stringify(hevy)}, 'lb', status);
      return { rows: STATE.history.bench_press, statusHtml: status.innerHTML };
    })()`)
    expect(imported.statusHtml).toMatch(/Imported/)
    expect(imported.rows).toHaveLength(1)
    /* THE WHOLE POINT: 84 stays 84. A pre-amendment import would have
       written 185.19 (84 * LB_PER_KG) here, silently. */
    expect(imported.rows[0].kg).toBe(84)
    expect(imported.rows[0].unit).toBe('kg')
    expect(imported.rows[0].sets.every((s: any) => s.measures.load.value === 84 && s.measures.load.unit === 'kg')).toBe(true)

    /* Step 2 — PROGRESSION. Suggesting off the imported history, in kg,
       with real plate maths — plateConfig() is kg-native (a 20 kg bar),
       so the suggestion must land on a weight that bar can actually be
       loaded to, not a pounds-shaped number wearing a kg label. */
    run(`(function(){
      installExerciseDef('bench_press', 'Bench Press', { kind:'reps_weight', equipment:'Barbell', primary:[] });
      var s=curSession(); s.ex=[];
      s.ex.push({id:'bench_press',name:'Bench Press',tier:1,sets:2,reps:5,kg:84,lastKg:84,perHand:false,rest:90,
        pinned:false,collapsed:false,deload:false,note:'', log:[null,null]});
      render(); return true; })()`)
    const suggestion = run(`(function(){
      var e=curSession().ex[0];
      return suggestionFor(e, prescription(e));
    })()`)
    expect(suggestion.weight).toBeGreaterThanOrEqual(84)
    expect(Number.isFinite(suggestion.weight)).toBe(true)
    expect(suggestion.reason).toMatch(/\bkg\b/)
    expect(suggestion.reason).not.toMatch(/\blb\b/)

    /* Step 3 — A NEW SESSION THAT BEATS IT, logged live, through doLog
       and the real finish button — not a direct history write. */
    const beat = suggestion.weight >= 90 ? suggestion.weight : 90
    run(`(function(){
      var e=curSession().ex[0];
      doLog(e, 0, { kg:${beat}, reps:5 }, false);
      doLog(e, 1, { kg:${beat}, reps:5 }, false);
      return true; })()`)

    /* Step 4 — PR DETECTION, in kg, before the set is rolled into
       history (prFor reads the live log against stored history, exactly
       as the pill does while the athlete is mid-set). */
    const pr = run(`(function(){ return prFor(curSession().ex[0], 0); })()`)
    expect(pr.kind).toBe('e1rm')
    expect(pr.unit).toBe('kg')

    /* Step 5 — FINISH, so the new set actually lands in history, tagged
       kg like everything else this session wrote. */
    run(`(function(){ document.querySelector('#finishBtn').click(); return STATE.submitted; })()`)
    const rows = run(`STATE.history.bench_press`)
    expect(rows.find((r: any) => r.date === today).unit).toBe('kg')

    /* Step 6 — RENDERING. The next pill drawn for this lift, after a
       real PR, says kg and only kg — the same guard unit-label.test.ts
       already proves for the plain suggestion sentence, now proven
       after a real import and a real PR in the same session. */
    run(`(function(){ var s=curSession(); s.ex=[]; s.ex.push({id:'bench_press',name:'Bench Press',tier:1,sets:2,
      reps:5,kg:${beat},lastKg:${beat},perHand:false,rest:90,pinned:false,collapsed:false,deload:false,note:'',
      log:[null,null]}); render(); return true; })()`)
    const reason = run(`(function(){ var el=document.querySelector('.pillWhy'); return el ? el.textContent : null; })()`)
    expect(reason).not.toMatch(/\blb\b/)
    expect(reason).toMatch(/\bkg\b/)
  }, 60_000)

  it('the case nobody had written: a lift whose rows disagree about their unit', async () => {
    /* One real lb session from before kg existed, one real kg session
       since — on the SAME exercise. Nothing migrates either row; both
       stay exactly as logged. The question is whether reading them
       together produces a coherent answer or a silently wrong one. */
    const { run, today } = await boot()
    const older = daysAgo(10)
    const newer = daysAgo(3)
    run(`(function(){
      installExerciseDef('bench_press', 'Bench Press', { kind:'reps_weight', equipment:'Barbell', primary:[] });
      STATE.history.bench_press = [
        { date:'${older}', kg:150, unit:'lb', sets:[{w:150,r:1}] },
        { date:'${newer}', kg:95, unit:'kg', sets:[{w:95,r:1}] },
      ];
      STATE.finishedDates = ['${older}','${newer}'];
      return true; })()`)

    /* 150 is a bigger RAW number than 95 — a comparison that skipped
       conversion would call the older lb row the record. Converted
       correctly, 150 lb is ~68 kg, well under the real 95 kg session:
       the newer row is the true all-time best. */
    const best = run(`TrainEngine.bestE1RM(STATE.history.bench_press, {}, 'kg')`)
    expect(best.date).toBe(newer)
    expect(best.value).toBe(95)

    /* And the console warning this is supposed to be visible as, rather
       than a silent reconciliation nobody can see happened. */
    const warnings: string[] = []
    run(`(function(){ window.__capturedWarn = []; var orig = console.warn;
      console.warn = function(msg){ window.__capturedWarn.push(msg); orig.apply(console, arguments); };
      rederiveFromHistory();
      return true; })()`)
    const captured = run(`window.__capturedWarn`)
    warnings.push(...captured)
    expect(warnings.some((w) => w.includes('bench_press') && w.includes('disagrees about its unit'))).toBe(true)

    /* A live set at 97 kg is a genuine PR over the true 95 kg best, and
       classifyPR must say so in kg, not compare it against the raw,
       unconverted 225. */
    run(`(function(){
      var s=curSession(); s.ex=[];
      s.ex.push({id:'bench_press',name:'Bench Press',tier:1,sets:1,reps:5,kg:97,lastKg:95,perHand:false,rest:90,
        pinned:false,collapsed:false,deload:false,note:'', log:[null]});
      render(); return true; })()`)
    run(`(function(){ var e=curSession().ex[0]; doLog(e, 0, { kg:97, reps:5 }, false); return true; })()`)
    const pr = run(`(function(){ return prFor(curSession().ex[0], 0); })()`)
    expect(pr.kind).toBe('e1rm')
    expect(pr.unit).toBe('kg')
  }, 60_000)
})
