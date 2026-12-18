import { readFileSync } from 'node:fs'
import { expect } from 'vitest'
import { installPinnedClock, optsOut } from '../helpers/clock'

/*
 * Runs before each test file, ahead of the file's own module code, so a
 * top-level `const NOW = Date.now()` in a test already reads the pin.
 * See tests/helpers/clock.ts for what is pinned and why.
 */
const testPath = expect.getState().testPath
if (!testPath) throw new Error('tests/setup/clock.ts: no test path — cannot tell whether this file opts out of the pinned clock')
if (!optsOut(readFileSync(testPath, 'utf8'))) installPinnedClock()
