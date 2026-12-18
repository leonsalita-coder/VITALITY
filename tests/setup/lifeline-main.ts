/**
 * The other half of lifeline.ts, for vitest's main process.
 *
 * If scripts/run-vitest.mjs is SIGKILLed the workers notice and exit, but
 * the main process does not: it starts replacements and carries on with
 * nobody waiting for the answer. This ends the whole process group, which
 * under the supervisor contains vitest and nothing else.
 *
 * Only for supervised runs. A bare `vitest run` shares its group with
 * whatever launched it, and may be meant to outlive a closed terminal.
 */
export function setup() {
  const supervisor = Number(process.env.RUN_SUPERVISOR) || 0
  if (!supervisor || process.ppid !== supervisor) return
  setInterval(() => {
    if (process.ppid !== supervisor) process.kill(0, 'SIGKILL')
  }, 250).unref()
}
