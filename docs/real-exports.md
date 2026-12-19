# Real MyFreelap exports

Issue #33 asked for real exports to replace the hand-written CSV fixtures. These are the ones in
`test/fixtures/myfreelap-workout-*.csv`. Every one came from the project owner's own MyFreelap
account, with their permission, through the app's **Share → Export as CSV**. The only edit is the
athlete initials, replaced with `ATH`.

## Provenance

All of them: MyFreelap web app (app.freelap.com, Flutter build current on 2026-12-19), English UI,
`;` separator, one athlete, Sprint exercise, workouts recorded on an Android phone with FxChip BLE
pods. Times are Europe/London.

| Fixture | Workout | What it exercises | Read as |
| --- | --- | --- | --- |
| `block-30m` | 5 × 30 m block starts | the plain case: distance and speed columns | 5 reps |
| `flying-60m` | 2 × 60 m, 40 m run-in | uneven named laps (`L2 - 20`, `L1 - 40`) | 2 reps, split at 40 m |
| `60m` | 5 × 60 m | even named laps, reaction time | 5 reps, split at 30 m |
| `timeouts-120m` | 5 starts, 2 timed | `TIME OUT`, `False Start`, a blank time; laps with no length (`L2`, `L1`); no distance column | 2 reps, no splits |
| `not-valid-200m` | 3 starts, 1 timed | `NOT VALID`; a lap headed `L3 - null`; a row shorter than its header | 1 rep, no splits |
| `minutes-150m` | 7 starts, 1 timed | a time over a minute, `01:38.08 (2)`, and a lap of `01:31.85` | 1 rep of 98.08 s |
| `single-minute-rep` | 1 rep | `01:16.50` with no lap columns | 1 rep of 76.5 s |
| `unnamed-laps` | 1 rep | bare `L2`/`L1` lap columns with `TOTAL` and `SPD`; a `DIST. (m)` of 400 for a 200 m rep | 1 rep, no splits |
| `150m` | 1 rep | `REACTION TIME` of `Invalid` on a timed rep | 1 rep |
| `no-distance` | 1 rep | no distance or speed columns at all | 1 rep |
| `untimed` | 2 starts, none timed | blank times throughout; `N° of athletes` of 0 | refused: "no timed reps" |

## What the real files changed

Five of the eight older exports failed before #33. The reader now:

- leaves out a rep whose time is blank, `TIME OUT` or `NOT VALID`, instead of refusing the file;
- reads times over a minute (`mm:ss.hh`), for reps and laps;
- keeps no splits for a rep when a lap's length is unknown or its time is missing from the row;
- refuses a workout with no timed rep at all, saying so.

## Coverage

Real data now backs: the `;` separator, `.` decimal, month-first dates, newest-first ordering,
named and unnamed laps, untimed reps, minute-long times, and missing distance and speed columns.

Still synthetic, or not yet seen in a real export: a `,` separator, a `,` decimal mark, a non-English
UI, yards, a coach account with several athletes, a workout crossing midnight, and the older
MyFreelap Legacy export. Those need exports from other users or settings.

## Oddities worth knowing

- A short rep (1.25 s) appears in two exports. It is what the pods recorded, so it is read as given.
- `unnamed-laps` reports `DIST. (m)` 400 and `SPEED (m/s)` 12.40 for a 200 m rep timed at 32.25 s.
  The app seems to add the two laps' distances twice. The reader keeps the app's figures, since
  nothing in the row says which is right.
