import { afterEach, describe, it, expect, vi } from 'vitest'
import { spawnSync } from 'node:child_process'
import { resolveWorkers, vitestCommand } from '../../scripts/run-vitest.mjs'
import vitestConfig from '../../vitest.config'

/**
 * There is no way to ask for "as many workers as vitest likes".
 *
 * The first parallel version of callsites passed --fileParallelism and no
 * count, so vitest used one worker per core. The cap is only worth having
 * if every route to leaving it off is closed, so those are what is tested.
 */
describe('the worker cap', () => {
  afterEach(() => vi.unstubAllEnvs())

  it('is 8 by default, and leaves a core free on a smaller machine', () => {
    /* Asking for the default while the setting is in use answers with the
       setting, so whoever lowered it could not push. */
    vi.stubEnv('MUTATE_MAX_WORKERS', '')
    expect(resolveWorkers(undefined, 11)).toBe(8)
    expect(resolveWorkers('', 11)).toBe(8)
    expect(resolveWorkers(undefined, 64)).toBe(8)
    expect(resolveWorkers(undefined, 4)).toBe(3)
    expect(resolveWorkers(undefined, 1)).toBe(1)
  })

  it('can be configured up or down, as far as one fewer than the cores', () => {
    expect(resolveWorkers('2', 11)).toBe(2)
    expect(resolveWorkers('10', 11)).toBe(10)
    expect(() => resolveWorkers('11', 11)).toThrow('from 1 to 10')
  })

  it.each(['0', '-1', 'Infinity', 'unlimited', 'null', '1e9', '2.5', '50%', ' '])('refuses %j rather than guessing', (bad) => {
    expect(() => resolveWorkers(bad, 11)).toThrow('MUTATE_MAX_WORKERS')
  })

  it('is in every vitest command, whatever was or was not asked for', () => {
    for (const asked of [undefined, '', '1', '2']) {
      const n = resolveWorkers(asked)
      const { args, env } = vitestCommand([], asked)
      expect(args).toContain(`--maxWorkers=${n}`)
      expect(env.VITEST_MAX_FORKS).toBe(String(n))
    }
  })

  it('is the default for a bare vitest run too', () => {
    expect((vitestConfig as { test: { maxWorkers: number } }).test.maxWorkers).toBe(resolveWorkers())
  })

  it('stops the harness before it starts anything, when the setting is nonsense', () => {
    const r = spawnSync(process.execPath, ['scripts/mutate.mjs', '--mode=callsites', '--limit=1'],
      { cwd: process.cwd(), encoding: 'utf8', env: { ...process.env, MUTATE_MAX_WORKERS: 'unlimited' }, timeout: 20_000 })
    expect(r.status).toBe(2)
    expect(r.stderr).toContain('MUTATE_MAX_WORKERS')
  }, 30_000)
})
