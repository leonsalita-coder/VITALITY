import { defineConfig } from 'vitest/config'
import { resolveWorkers } from './scripts/run-vitest.mjs'

/*
 * One zone for the suite, alongside the pinned instant in
 * tests/helpers/clock.ts. localToday() is precisely the thing that moves
 * with the host's zone, so without this the "same" pinned instant is a
 * different calendar day on different machines. A default only: the
 * fuzz link (scripts/mutate.mjs) sets TZ per sub-run to sweep four zones
 * on purpose, and that must keep winning.
 */
process.env.TZ ??= 'America/New_York'

export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    globalSetup: ['tests/setup/lifeline-main.ts'],
    setupFiles: ['tests/setup/lifeline.ts', 'tests/setup/clock.ts'],
    /**
     * One file at a time, deliberately.
     *
     * tests/tools/mutate.test.ts drives the mutation harness, which
     * writes deliberately broken code into lib/train and restores it.
     * Running that beside anything which reads the same files is a race
     * with two losing outcomes, and both happened: tests/train/build.test.ts
     * rebuilt the shipped tile from mutated source and left
     * `if (!entry && entry.off)` staged for commit, and once it stopped
     * writing it began failing at random instead, bundling a mutated
     * source to compare against a correct tile.
     *
     * It also halves peak load, which matters because the harness spawns
     * a vitest of its own per mutation.
     *
     * Cost: about 87s to about 172s for the full suite. That is the price
     * of a gate that cannot produce a poisoned artefact or a flaky red.
     */
    fileParallelism: false,
    /* Only reached if somebody passes --fileParallelism by hand. vitest's
       own default is a worker per core; this makes the default a cap. */
    maxWorkers: resolveWorkers(),
    minWorkers: 1,
  },
})
