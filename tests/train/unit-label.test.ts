import { describe, it, expect } from 'vitest'

/**
 * THE GUARD THAT STOPS THIS RETURNING.
 *
 * describeWeight and six other reason-string sites once hardcoded "lb"
 * regardless of STATE.unit — the exact seam that produced the empty-bar
 * default's own "(20 lb)" bug the moment it shipped. This boots the real
 * tile with a kg athlete and checks what actually renders, not what the
 * engine returns in isolation: a passing unit test on suggestTarget alone
 * would not have caught the shell forgetting to pass it through.
 */
describe('STATE.unit = kg reaches every suggestion sentence', () => {
  const localToday = () => {
    const d = new Date()
    const p = (n: number) => String(n).padStart(2, '0')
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
            history: {},
            customLib: {
              squat: { equipment: 'Barbell', kind: 'reps_weight', primary: ['Quads'] },
              goblet: { equipment: 'Dumbbell', kind: 'reps_weight', primary: ['Quads'] },
            },
            exerciseNames: { squat: 'Squat', goblet: 'Goblet Squat' },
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
    return { run: (e: string) => dom.window.eval(e), today }
  }

  it('empty-bar default: a real 20, never a converted 44, and never "lb"', async () => {
    const { run } = await boot()
    run(`(function(){ var s=curSession(); s.ex=[];
      s.ex.push({id:'squat',name:'Squat',tier:1,sets:3,reps:8,kg:0,lastKg:null,perHand:false,rest:90,
        pinned:false,collapsed:false,deload:false,note:'', log:[null,null,null]});
      render(); return true; })()`)
    const prefill = run(`(function(){ var el=document.querySelector('.pillInput.w'); return el ? el.value : null; })()`)
    const reason = run(`(function(){ var el=document.querySelector('.pillWhy'); return el ? el.textContent : null; })()`)
    expect(prefill).toBe('20')
    expect(reason).not.toContain('44')
    expect(reason).not.toMatch(/\blb\b/)
    expect(reason).toContain('20 kg')
  }, 60_000)

  it('the "ask" bucket (no equipment default) also never says "lb"', async () => {
    const { run } = await boot()
    run(`(function(){ var s=curSession(); s.ex=[];
      s.ex.push({id:'goblet',name:'Goblet Squat',tier:1,sets:3,reps:8,kg:0,lastKg:null,perHand:false,rest:90,
        pinned:false,collapsed:false,deload:false,note:'', log:[null,null,null]});
      render(); return true; })()`)
    const reason = run(`(function(){ var el=document.querySelector('.pillWhy'); return el ? el.textContent : null; })()`)
    expect(reason).not.toMatch(/\blb\b/)
  }, 60_000)

  it('a clean-progression suggestion, after real history, never says "lb"', async () => {
    const { run } = await boot()
    run(`(function(){ var s=curSession(); s.ex=[];
      s.ex.push({id:'squat',name:'Squat',tier:1,sets:3,reps:8,kg:60,lastKg:60,perHand:false,rest:90,
        pinned:false,collapsed:false,deload:false,note:'', log:[{kg:60,reps:8},{kg:60,reps:8},{kg:60,reps:8}]});
      render(); return true; })()`)
    run(`(function(){ document.querySelector('#finishBtn').click(); return STATE.submitted; })()`)
    run(`(function(){ var s=curSession(); s.ex=[];
      s.ex.push({id:'squat',name:'Squat',tier:1,sets:3,reps:8,kg:60,lastKg:60,perHand:false,rest:90,
        pinned:false,collapsed:false,deload:false,note:'', log:[null,null,null]});
      render(); return true; })()`)
    const reason = run(`(function(){ var el=document.querySelector('.pillWhy'); return el ? el.textContent : null; })()`)
    expect(reason).not.toMatch(/\blb\b/)
    expect(reason).toMatch(/\bkg\b/)
  }, 60_000)

  it('the near-miss cue (nearMissCue, a separate field from the suggestion reason) also never says "lb"', async () => {
    const { run } = await boot()
    const dates = run(`(function(){
      var fmt=d=>{ var p=n=>String(n).padStart(2,'0'); return d.getFullYear()+'-'+p(d.getMonth()+1)+'-'+p(d.getDate()); };
      var d0=new Date(), d1=new Date(d0), d2=new Date(d0);
      d1.setDate(d1.getDate()-1); d2.setDate(d2.getDate()-2);
      return JSON.stringify([fmt(d1), fmt(d2)]);
    })()`)
    const [d1, d2] = JSON.parse(String(dates))
    run(`(function(){
      STATE.history.squat = [
        { date:'${d2}', kg:85, unit:'kg', sets:[{w:85,r:1}] },
        { date:'${d1}', kg:65, unit:'kg', sets:[{w:65,r:8},{w:65,r:8},{w:65,r:8}] },
      ];
      STATE.finishedDates = ['${d2}','${d1}'];
      var s=curSession(); s.ex=[];
      s.ex.push({id:'squat',name:'Squat',tier:1,sets:3,reps:8,kg:65,lastKg:65,perHand:false,rest:90,
        pinned:false,collapsed:false,deload:false,note:'', log:[null,null,null]});
      render(); return true; })()`)
    const near = run(`(function(){ var el=document.querySelector('.pillNear'); return el ? el.textContent : null; })()`)
    expect(near).toBe('2.7 kg under your best')
    expect(near).not.toMatch(/\blb\b/)
  }, 60_000)
})
