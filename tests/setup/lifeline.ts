/**
 * A vitest worker that has lost its parent exits.
 *
 * Without this it does not. When vitest's main process is killed the
 * worker throws trying to report over the closed channel, the
 * uncaught-exception handler tries to report that, and it spins forever
 * while allocating: one worker reached 4 GB in 75 seconds, and about
 * forty of them panicked the kernel on 2026-12-18.
 *
 * scripts/run-vitest.mjs kills the process group and is the first line of
 * defence. This covers what it can't: a bare `vitest run` that is killed
 * (no supervisor), and the supervisor itself being SIGKILLed.
 *
 * SIGKILL rather than process.exit(), because vitest replaces
 * process.exit() in a worker with a function that throws.
 */
const INSTALLED = Symbol.for('vitality.test.lifeline')
const self = process as NodeJS.Process & { [INSTALLED]?: boolean }

if (!self[INSTALLED]) {
  self[INSTALLED] = true
  const parent = process.ppid
  const supervisor = Number(process.env.RUN_SUPERVISOR) || 0
  const die = () => process.kill(process.pid, 'SIGKILL')
  const gone = (pid: number) => {
    try { process.kill(pid, 0); return false } catch (e) { return (e as NodeJS.ErrnoException).code === 'ESRCH' }
  }
  process.on('disconnect', die)
  setInterval(() => {
    if (process.ppid !== parent || (supervisor && gone(supervisor))) die()
  }, 250).unref()
}

export {}
