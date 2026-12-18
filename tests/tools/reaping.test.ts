import { describe, it, expect } from 'vitest'
import { execFileSync, spawn, type ChildProcess } from 'node:child_process'
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/**
 * A killed run must take its workers with it.
 *
 * On 2026-12-18 about forty orphaned vitest workers grew to 78 GB on an
 * 18 GB machine and took the kernel down. The mechanism, sampled live: when
 * vitest's main process dies, a worker tries to report over the closed
 * channel, that throws, the uncaught-exception handler tries to report
 * THAT, and it spins forever, allocating as it goes. Two workers passed
 * 4 GB in 75 seconds. They never finish on their own.
 *
 * So each test here starts a real run, waits until it can SEE workers,
 * kills something, and then looks for survivors in the process table.
 * Seeing the workers first is the positive control: "no worker survives"
 * is also true of a run that never started one.
 */
type Proc = { pid: number; ppid: number; pgid: number; stat: string; command: string }

function processes(): Proc[] {
  return execFileSync('ps', ['-axo', 'pid=,ppid=,pgid=,stat=,command='], { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 })
    .split('\n')
    .map((l) => /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(\S+)\s+(.*)$/.exec(l))
    .filter((m): m is RegExpExecArray => m !== null)
    .map((m) => ({ pid: +m[1], ppid: +m[2], pgid: +m[3], stat: m[4], command: m[5] }))
    .filter((p) => !p.stat.startsWith('Z'))
}

/** Everything below `root`, not including it. */
function descendants(root: number): Proc[] {
  const all = processes()
  const found = new Map<number, Proc>()
  let frontier = [root]
  while (frontier.length) {
    const next = all.filter((p) => frontier.includes(p.ppid) && !found.has(p.pid))
    next.forEach((p) => found.set(p.pid, p))
    frontier = next.map((p) => p.pid)
  }
  return [...found.values()]
}

const isWorker = (p: Proc) => /\(vitest \d+\)/.test(p.command)
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

async function untilWorkers(root: number, atLeast: number): Promise<Proc[]> {
  for (let i = 0; i < 300; i++) {
    const tree = descendants(root)
    if (tree.filter(isWorker).length >= atLeast) return tree
    await sleep(100)
  }
  return descendants(root)
}

/** Who from `tree` is still there, allowing a few seconds to be reaped. */
async function survivorsOf(tree: Proc[]): Promise<Proc[]> {
  const pids = new Set(tree.map((p) => p.pid))
  let left: Proc[] = []
  for (let i = 0; i < 50; i++) {
    left = processes().filter((p) => pids.has(p.pid))
    if (!left.length) return left
    await sleep(100)
  }
  return left
}

/** Kill by hand whatever a failing test would otherwise leave behind. */
function mopUp(child: ChildProcess, tree: Proc[]) {
  const known = [child.pid!, ...tree.map((p) => p.pid)]
  /* Children started since `tree` was taken, gathered before their parents
     go: a main process that loses a worker starts a replacement. */
  const pids = new Set([...known, ...known.flatMap((pid) => descendants(pid).map((p) => p.pid))])
  for (const pid of pids) { try { process.kill(pid, 'SIGKILL') } catch { /* already gone */ } }
}

/** Start `argv`, wait for workers, run `kill`, return what outlived it. */
async function outlived(argv: string[], workers: number, kill: (child: ChildProcess, tree: Proc[]) => void) {
  const child = spawn(process.execPath, argv, { cwd: process.cwd(), stdio: 'ignore' })
  let tree: Proc[] = []
  try {
    tree = await untilWorkers(child.pid!, workers)
    expect(tree.filter(isWorker).length).toBeGreaterThanOrEqual(workers)
    /* Let the workers get into their tests. One killed while still
       starting up exits on its own, and this file passed with the lifeline
       deleted until that was noticed. */
    await sleep(2000)
    tree = descendants(child.pid!)
    expect(tree.filter(isWorker).length).toBeGreaterThanOrEqual(workers)
    kill(child, tree)
    return (await survivorsOf(tree)).map((p) => `${p.pid} ${p.command}`)
  } finally {
    mopUp(child, tree)
  }
}

/* Callsites is the parallel mode, and the one that did it. Its baseline
   pass runs before anything is mutated, so a kill there leaves no dirt. */
const CALLSITES = ['scripts/mutate.mjs', '--mode=callsites', '--limit=1']

/* Every file that boots a tile: over half a minute of work on two workers,
   so a run that merely FINISHED cannot be mistaken for one that was reaped. */
const TILE_FILES = readdirSync('tests/train').map((f) => `tests/train/${f}`)
  .filter((f) => f.endsWith('.test.ts') && /from ['"]jsdom['"]/.test(readFileSync(f, 'utf8')))

const SUPERVISED = ['scripts/run-vitest.mjs', '--workers=2', ...TILE_FILES]

describe('a killed run takes its workers with it', () => {
  it.each(['SIGINT', 'SIGTERM', 'SIGKILL'] as const)('harness killed with %s', async (signal) => {
    expect(await outlived(CALLSITES, 2, (child) => child.kill(signal))).toEqual([])
  }, 60_000)

  it('whatever started the harness is killed, and the harness is not', async () => {
    /* A cut-off push: the process that launched the harness goes, and the
       harness is inherited by launchd with nobody waiting for it. */
    const launcher = `require('child_process').spawn(process.execPath, ${JSON.stringify(CALLSITES)}, { stdio: 'ignore' }); setInterval(() => {}, 1000)`
    expect(await outlived(['-e', launcher], 2, (child) => child.kill('SIGKILL'))).toEqual([])
  }, 60_000)
})

describe('the supervisor reaps on every way out', () => {
  it.each(['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGKILL'] as const)('supervisor killed with %s', async (signal) => {
    expect(await outlived(SUPERVISED, 2, (child) => child.kill(signal))).toEqual([])
  }, 60_000)

  it('an unhandled throw', async () => {
    /* Thrown from outside the module, so the product carries no test hook. */
    const bomb = 'data:text/javascript,process.on("SIGUSR2",()=>{throw new Error("boom")})'
    expect(await outlived(['--import', bomb, ...SUPERVISED], 2, (child) => child.kill('SIGUSR2'))).toEqual([])
  }, 60_000)

  it('a timeout, which it reports as one', async () => {
    const child = spawn(process.execPath, [...SUPERVISED, '--timeout=4000'], { cwd: process.cwd(), stdio: 'ignore' })
    const exited = new Promise<number | null>((resolve) => child.on('exit', resolve))
    let tree: Proc[] = []
    try {
      tree = await untilWorkers(child.pid!, 2)
      expect(tree.filter(isWorker).length).toBeGreaterThanOrEqual(2)
      expect(await exited).toBe(124)
      expect(await survivorsOf(tree)).toEqual([])
    } finally {
      mopUp(child, tree)
    }
  }, 60_000)

  it('a worker stuck in a loop that never ends', async () => {
    /* What a mutated loop condition produces. Its event loop never turns,
       so the worker cannot notice anything for itself: only the kill of
       the process group reaches it. A root of its own also means no
       lifeline is loaded, so nothing else can be taking the credit. */
    const root = mkdtempSync(join(tmpdir(), 'spin-'))
    writeFileSync(join(root, 'spin.test.js'), 'while (true) {}\n')
    try {
      expect(await outlived(
        ['scripts/run-vitest.mjs', '--workers=1', `--root=${root}`], 1,
        (child) => child.kill('SIGTERM'),
      )).toEqual([])
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  }, 60_000)
})

describe('a worker whose parent dies does not outlive it', () => {
  it('with no supervisor at all, as in a bare `vitest run`', async () => {
    expect(await outlived(
      ['node_modules/vitest/vitest.mjs', 'run', ...TILE_FILES], 1,
      (child) => child.kill('SIGKILL'),
    )).toEqual([])
  }, 60_000)
})

describe('the cap holds in a real run', () => {
  it('even when the shell asks vitest for more', async () => {
    /* VITEST_MAX_FORKS outranks --maxWorkers inside vitest, so inheriting
       one would quietly undo the cap. Six files, so more could start. */
    const files = TILE_FILES.slice(0, 6)
    expect(files).toHaveLength(6)
    const child = spawn(process.execPath, ['scripts/run-vitest.mjs', '--workers=2', ...files],
      { cwd: process.cwd(), stdio: 'ignore', env: { ...process.env, VITEST_MAX_FORKS: '6', VITEST_MIN_FORKS: '6' } })
    const exited = new Promise((resolve) => child.on('exit', resolve))
    let most = 0
    let running = true
    void exited.then(() => { running = false })
    try {
      while (running) {
        most = Math.max(most, descendants(child.pid!).filter(isWorker).length)
        await sleep(50)
      }
      expect(most).toBe(2)
    } finally {
      mopUp(child, [])
    }
  }, 60_000)
})
