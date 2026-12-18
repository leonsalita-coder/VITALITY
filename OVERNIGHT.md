# Overnight run — 2026-12-17 → 18

## Morning summary

_Written last; see step 8._

---

## Context, for a reader who wasn't here

`main` hadn't moved since 2026-09-30 (`90c9e29`). The full test suite had been
seen to return different failures on identical runs, which made every gate
untrustworthy. The diagnosis: tests read the real wall clock — both in the
test files and inside the tile itself, which reads `Date` in 30+ places.
`fuzz`'s mutation baseline had been left `null` for the same reason.

Branches named in the brief that **don't exist** anywhere (no ref, stash or
reflog): `iy/overnight-1028`, `iy/fix-fuzz-pin`. `iy/fuzz-honesty` exists but
sets `mutate` to `null` (unpinning a gate) and was deliberately **not** merged.

---

## Step 0 — stop the running verify:full

Stopped at callsites 40+/95. The interrupted mutation was recovered with the
harness's own recovery path (`node scripts/mutate.mjs --mode=lint`), tree
confirmed clean at `f9f00b6`. No partial verdict was kept — callsites only
reports at the end.

## Step 1 — merge iy/test-clock-helper → `4d10153` (pushed)

Centralises 22 copies of `localToday()` into `tests/helpers/clock.ts`. No
runtime change on its own. Merged cleanly. Targeted run on the 23 touched
files: 244/244. Pre-push full suite: 103/103 files, 2517/2517.

## Step 2 — read and merge iy/test-clock-inline → `007d1c6` (pushed with step 3)

What it covers: pins only **three** clock reads, each proven clock-free by
running with `NaN` and other dates (`trim.test.ts:24`, `other.test.ts:285`,
`timing-wiring.test.ts:137`), plus `docs/test-clock-inventory.md`, which
catalogues every remaining real-clock read and identifies the real problem:
the tile reads the wall clock itself, so pinning Node-side alone fixes
nothing for the 33 tests that boot it. Its 3 files: 85/85.

## Step 3 — the pinned clock → `2b5b08d` (pushed)

- `tests/helpers/clock.ts`: one instant (`TEST_NOW`, default
  `2026-09-22T18:30:00Z` = Tue 14:30 New York) installed as an **offset**
  `Date` (time advances from the pin) in Node and in **every JSDOM window**,
  by wrapping `vm.createContext` — jsdom builds each window through it.
- `tests/setup/clock.ts` (registered in `vitest.config.ts`): installs it
  before each test file's own code runs.
- `vitest.config.ts`: `process.env.TZ ??= 'America/New_York'` — a default
  only, so fuzz's per-run zone sweep still wins.
- `tests/helpers/clock-pin.test.ts`: boots a window and fails loudly if its
  `Date` isn't pinned. **Seen to fail**: disabling the `createContext` wrap
  turned all three window checks red with an explanatory message.
- **Opt-out list (`@test-clock real`): empty.** No test file opts out.

Determinism is at day/hour granularity, not milliseconds (offset clock).

## Step 4 — prove it (no commit; measurement)

| run | pin | result |
|---|---|---|
| 1 | Tue 14:30 NY | 104/104 files, 2525/2525 |
| 2 (pre-push hook) | Tue 14:30 NY | 104/104, 2525/2525 |
| 3 | Tue 14:30 NY | 104/104, 2525/2525 |
| variant | **Sun 23:58 NY** (`2026-09-28T03:58:00Z`; UTC date already the 28th) | 104/104, 2525/2525 |

Identical across all three; green at the variant too. Verified the variant
really applied: a garbage `TEST_NOW` makes every worker throw, and under the
Sunday pin the tile itself published metrics for `2026-09-27`.

## Step 6 — pin fuzz → `4abb05b`, guard updated `f9f00b6` (pushed)

Measured twice with the clock pinned: **0 survivors, then 0**, across all four
zones (New York, London, Sydney, UTC). Pinned `fuzz: 0` and recorded the
resolution in `docs/plans/fuzz-unpinned.md`.

The first push of `4abb05b` was **blocked** by the pre-push hook: a test in
`tests/tools/mutate.test.ts` asserted fuzz stays `null`, guarding against
re-pinning while the clock was real. That test should have been run before
committing. Its condition is now met, so it was rewritten to guard the new
invariant — fuzz pinned at 0 **and** the clock setup registered — and seen to
fail when the setup file is dropped. Full file 69/69; push then passed
104/104, 2525/2525.

## Step 5 — parallelism: same results, but unsafe until the worker leak was fixed

**Correction.** An earlier, unpushed version of this section said "parallel
is safe for callsites". That was wrong. It had compared verdicts only, and
the change it described (`bd6567b`) set no worker limit and left killed runs'
workers alive. It has been replaced and never reached origin.

**Results are the same.** Two runs at 10 workers and one serial run agreed
call by call on a 16-call sample (12 killed, 4 survivors, same failure
counts, no timeouts). That is 16 of ~95 calls; the rest were not compared.

| workers | peak memory | per pass |
|---|---|---|
| 1 | 0.7 GB | 84s |
| 2 | 1.02 GB | 44s |
| 4 | 1.62 GB | 26s |
| 6 | 2.18 GB | 21s |
| 8 | 2.65 GB | 18s |
| 10 | 3.23 GB (3.3 in the 16-call runs) | 17–18s |

**What made it unsafe.** The Mac panicked and rebooted at 05:05 on
2026-12-18. Its low-memory reports show about 40 node processes that never
exited, growing from 40 to 78 GB on an 18 GB machine. When vitest's main
process dies, its workers do not: each throws while reporting over the
closed channel, tries to report that, and loops forever, allocating.
Reproduced with 2 workers: one reached 4.4 GB in 75 seconds. The harness
signalled only `npx` on a timeout, and nothing when it was killed itself,
which `mutate.test.ts` does on every push. That this is what crashed the
machine is inferred from the match, not observed directly.

**Fixed in `13ad583`.** A killed or timed-out run now takes its workers with
it. `tests/tools/reaping.test.ts` starts runs, kills them, and checks the
process table; it fails against the old harness, and with each layer of the
fix disabled.

**Then capped in `73679bb`.** 8 workers by default, configurable with
`MUTATE_MAX_WORKERS` up to one fewer than the cores, with no unlimited
setting. Fuzz and mutate stay serial: not measured.

## Step 7 — rebase ls/unit-rowlevel, verify:full, merge

_Pending._
