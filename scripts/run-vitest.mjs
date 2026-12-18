/**
 * Runs vitest so that nothing it starts can outlive it.
 *
 *   node scripts/run-vitest.mjs [--workers=N] [--timeout=MS] [vitest args…]
 *
 * WHY THIS EXISTS. On 2026-12-18 about forty orphaned vitest workers grew
 * to 78 GB on an 18 GB machine and panicked the kernel. The mutation
 * harness ran vitest through `npx` and, on a timeout, signalled only
 * `npx`; a harness that was itself killed signalled nothing. A worker
 * whose main process is gone does not exit: it throws while reporting
 * over the closed channel, tries to report the throw, and spins forever,
 * allocating.
 *
 * WHY A SEPARATE PROCESS. The harness is one long synchronous block, so no
 * signal handler inside it ever gets a turn (see mutate.mjs, "Snapshots").
 * This process is asynchronous and does nothing else. vitest gets its own
 * process group, and every way out of here kills that whole group:
 *
 *   - the run finishing          - SIGINT, SIGTERM, SIGHUP
 *   - the timeout                - an unhandled throw
 *   - an owner dying, SIGKILL included, which is noticed rather than caught
 *
 * The one thing it cannot handle is its own SIGKILL. tests/setup/lifeline.ts
 * and lifeline-main.ts cover that from the other side: vitest and each of
 * its workers watch for this process and go when it does.
 */

import { spawn } from 'node:child_process'
import { availableParallelism } from 'node:os'
import { fileURLToPath, pathToFileURL } from 'node:url'

/** What this exits with when it, rather than vitest, ended the run. */
export const TIMED_OUT = 124
export const ABANDONED = 125

const DEFAULT_WORKERS = 8

/**
 * How many workers a parallel run may use.
 *
 * Measured 2026-12-18 on 11 cores: 8 workers took 18s a pass and 10 took
 * 17-18s, so 8 is the default. MUTATE_MAX_WORKERS changes it, up to one
 * fewer than the machine's cores.
 *
 * There is no value meaning "no limit". Left alone vitest picks its own
 * number, so nothing here may leave it alone: a missing setting gives the
 * default, and anything that isn't a whole number in range is refused
 * rather than rounded, because a typo that quietly became "unlimited"
 * is the failure this replaces.
 */
export function resolveWorkers(setting = process.env.MUTATE_MAX_WORKERS, cores = availableParallelism()) {
  const ceiling = Math.max(1, cores - 1)
  if (setting === undefined || setting === '') return Math.min(DEFAULT_WORKERS, ceiling)
  const n = /^\d+$/.test(String(setting)) ? Number(setting) : NaN
  if (!(n >= 1 && n <= ceiling)) {
    throw new Error(`MUTATE_MAX_WORKERS must be a whole number from 1 to ${ceiling} (one fewer than this machine's cores), not ${JSON.stringify(setting)}`)
  }
  return n
}

/** Exactly how vitest is started. Always carries a worker count. */
export function vitestCommand(rest, workers) {
  const n = resolveWorkers(workers)
  return {
    args: ['run', n > 1 ? '--fileParallelism' : '--no-file-parallelism', `--maxWorkers=${n}`, '--minWorkers=1', ...rest],
    /* vitest lets these override the flags above, so they are set to agree
       rather than inherited from whatever the shell had. */
    env: { VITEST_MAX_FORKS: String(n), VITEST_MIN_FORKS: '1', VITEST_MAX_THREADS: String(n), VITEST_MIN_THREADS: '1' },
  }
}

/** Signal 0 asks the kernel whether a pid exists without disturbing it. */
function alive(pid) {
  try { process.kill(pid, 0); return true } catch (e) { return e.code === 'EPERM' }
}

function main() {
  const argv = process.argv.slice(2)
  const option = (name) => argv.find((a) => a.startsWith(`--${name}=`))?.split('=')[1]
  const rest = argv.filter((a) => !/^--(workers|timeout)=/.test(a))
  const timeout = Number(option('timeout')) || 0

  let command
  try {
    command = vitestCommand(rest, option('workers'))
  } catch (e) {
    console.error(e.message)
    process.exit(2)
  }

  let group = 0
  const reap = () => {
    if (!group) return
    /* ESRCH means the group is already empty, which is the goal. */
    try { process.kill(-group, 'SIGKILL') } catch { /* empty */ }
  }
  /* Last resort for every path, an unhandled throw included: Node runs
     exit handlers after printing an uncaught exception. */
  process.on('exit', reap)
  for (const [signal, code] of [['SIGINT', 130], ['SIGTERM', 143], ['SIGHUP', 129]]) {
    process.on(signal, () => process.exit(code))
  }

  /* Whoever started this, plus anyone they say the run is also for. The
     harness adds its own parent: a push that is cut off takes down the
     process that launched the harness, not the harness. */
  const parent = process.ppid
  const owners = (process.env.RUN_OWNERS || '').split(',').map(Number).filter((pid) => pid > 1)

  const vitest = fileURLToPath(new URL('../node_modules/vitest/vitest.mjs', import.meta.url))
  const child = spawn(process.execPath, [vitest, ...command.args], {
    stdio: ['ignore', 'inherit', 'inherit'],
    detached: true,
    env: { ...process.env, ...command.env, RUN_SUPERVISOR: String(process.pid) },
  })
  group = child.pid || 0

  child.on('error', (e) => { console.error(`could not start vitest: ${e.message}`); process.exit(2) })
  child.on('exit', (code) => process.exit(code ?? 1))
  if (timeout) setTimeout(() => process.exit(TIMED_OUT), timeout)
  setInterval(() => {
    /* ppid as well as alive(): a killed parent nobody has waited for yet
       is a zombie, and a zombie still answers signal 0. */
    if (process.ppid !== parent || !owners.every(alive)) process.exit(ABANDONED)
  }, 200)
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main()
