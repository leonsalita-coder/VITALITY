# The measure model

The generalisation that lets the engine hold any modality. This covers the
shape only. Running, swimming and pilates catalogs are out of scope.

## The problem

Every set is `{weight, reps, unit}`. A plank has no weight. A 5k has no reps.
Swimming has laps and a stroke. The engine's *reasoning* is already
modality-independent: autoregulation, plateau detection, deloads, PR
detection and trends all ask "did this effort beat the last one on the
measure that matters". Only the container is weight-shaped.

## The model

A set holds a **map of measures**, each a value with its unit:

| measure | value |
|---|---|
| `load` | value + unit (`lb`, `kg`) |
| `reps` | count, unitless |
| `duration` | seconds |
| `distance` | value + unit (`m`, `km`, `mi`, `yd`) |

Others are added as needed (incline, resistance). `rpe` stays as it is.

This is the unit invariant generalised: **a number carries its unit AND what
it measures AND its provenance. Nothing may strip any of the three.**

## The exercise declares three things

- `fixed`: measures the plan holds constant
- `progressed`: the ONE measure that improves, with a direction
- `recorded`: everything else logged but not targeted

Direction belongs to the **target**, not the measure:

| exercise | fixed | progressed | direction |
|---|---|---|---|
| barbell squat | | load | higher |
| pull-up | | reps | higher |
| plank | | duration | higher |
| 5k time trial | distance | duration | **lower** |
| 30-min run | duration | distance | higher |

Duration is higher-is-better for a plank and lower-is-better for a 5k. A
progression engine that assumes higher wins will congratulate someone for
getting slower.

## Not everything progresses

A pickup basketball game has no next target: `progressed: null`. The engine
logs it, counts it toward volume and recovery, and produces **no
suggestion**, saying so plainly rather than inventing one. Cold start broke
this same rule.

## What changes

| today | becomes |
|---|---|
| set shape `{weight, reps, unit}` | `{measures: {...}}` |
| `suggestTarget` returns a weight | returns a value for the progressed measure |
| `describeWeight` | `describeMeasure(measure, value, unit)` |
| `snapToLoadable` | `snap(measure, value, exercise)`, dispatching per measure: plates for load, whole numbers for reps, seconds for duration, natural steps for distance |
| `classifyPR` | compares the progressed measure, respecting direction |
| plateau, deload, trends, acute/chronic | measure-agnostic already; they read whatever the progressed measure is |

## Migration

Every existing row is load + reps. Map `{weight, reps, unit}` to
`{load: {value: weight, unit}, reps: {value: reps}}`. Mechanical and
lossless. Every row keeps its unit.

## Order of work

1. This document.
2. The types and the migration, with tests that a migrated row is
   indistinguishable from one written natively.
3. `snap()` dispatching per measure. Load keeps the existing plate tables
   unchanged.
4. `suggestTarget` and `classifyPR` on the progressed measure, with direction.
5. Everything downstream, which should mostly be mechanical.
6. A test that a non-weight exercise works end to end (a plank), and one that
   an exercise with `progressed: null` produces no suggestion and says why.

Stop after 6.

---

## Where the code differs from the above

Found by reading the engine before starting. None of it changes the model;
each point changes what the migration has to handle.

1. **Sets are not all weight and reps today.** A stored set is
   `{w, r, s, m, kind, ...}`, where `s` is seconds, `m` is metres and `kind`
   is one of seven shapes. Planks, carries and sprints are already in the
   catalog and may be in stored history, so the migration maps all four
   numbers, not two.
2. **An assisted set's `w` is not load.** It is weight the machine took off,
   and less is better. Mapping it to `load` would strip what the number
   measures. It becomes its own measure, `assistance`, progressed `lower`.
3. **A set may have no weight of its own.** The oldest rows keep one weight on
   the row (`kg`) and sets inherit it. The migration writes that weight onto
   the set and records that it was inherited.
4. **Per-limb sets** hold two load and reps pairs. Each limb gets its own map.
5. **A lift's record is not its heaviest load.** For lifts where an estimated
   1RM is valid, it outranks raw load, so that "PR" stays rare. That stays:
   it is how progress in load is compared across different rep counts.
6. **Reps climb before load does** on lifts with a rep range. Load is still
   the progressed measure; the range is the condition for moving it.
7. **An existing sprint is further-is-better**, with time as a tie-break. It
   keeps that. Faster-is-better applies only where an exercise declares it.
8. **Provenance is optional and absent means logged by the person**, the same
   convention as `warmup` and `atEstimated`. Nothing is guessed about old rows.
