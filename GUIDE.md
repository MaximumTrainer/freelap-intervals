# User guide

## What this app does

You record sprint sessions with a Freelap timing system. This app takes those sessions and writes
them into your intervals.icu account as structured data: intervals aligned to your watch recording,
summary fields, and a rep table with splits and speeds. It then reads the activity back and confirms
everything landed correctly.

Your existing activity data is never overwritten. The app writes into a fenced area it owns and
leaves your warmups, cool-downs, and notes untouched.

## Signing in

Open the app in your browser and enter your email address. There is no password — the app identifies
you by email alone. A session cookie keeps you signed in for 30 days.

A **Sign out** button appears in the top-right of every page once you are signed in.

## Connecting intervals.icu

From the dashboard, click **Connect intervals.icu**. You will be redirected to intervals.icu to
approve two permissions:

- **ACTIVITY:READ** — to find the activity your session belongs to
- **ACTIVITY:WRITE** — to add intervals, summary fields, and a description block

After you approve, the app stores your tokens securely (encrypted at rest) and redirects you back to
the dashboard. You can disconnect at any time.

## Importing a sprint session

### Option A: CSV upload

1. Export your session from MyFreelap as a CSV file (see [Getting the export](#getting-the-export)
   below).
2. On the dashboard, click **Choose file** under the import card and select the CSV.
3. The app reads the file, detects the format (English or French headers, comma or semicolon
   separator), and creates a session for each exercise found.

If the app encounters columns it does not recognise, it shows a **column mapping** screen where you
assign each unknown header to a known field or mark it as "ignore." The mapping is remembered for
future exports with the same layout.

### Option B: MyFreelap web connection (optional)

If your operator has enabled the MyFreelap web adapter (`FREELAP_WEB_ADAPTER=on`), you can store
your MyFreelap credentials on the dashboard. The app will then fetch sessions directly from MyFreelap
when you ask — there is no background polling. This is unofficial and may stop working if MyFreelap
changes their site; the app detects this and steers you back to CSV.

## Reviewing a sync

After import, each session appears in the sessions table on the dashboard. Click a session to see
its detail page, then click **Review** to plan the sync.

The review screen shows:

- **Candidate activities** from intervals.icu, ranked by how well they match the session's date and
  duration. Pick one to attach to, or choose **Create new activity** to upload a synthetic recording.
- **A speed-stream chart** (when attaching) with a draggable **offset slider**. The app suggests an
  offset by cross-correlating Freelap rep timings against the watch's speed trace. Adjust the slider
  to align the rep markers with your sprint peaks.
- **A force checkbox** that bypasses the short-circuit when re-syncing an unchanged session.

Click **Sync** to queue the write. The sync runs in the background and takes a few seconds.

## What gets written

When the sync completes, the activity in intervals.icu gains:

| What | Example |
|---|---|
| **Intervals** | `FL #1 · 30m · 3.35s`, `FL #2 · 30m · 3.41s` |
| **Custom fields** | `FlSessionId`, `FlRepCount`, `FlBestS`, `FlAvgS`, `FlDistanceM` |
| **Description block** | A rep table with intermediate splits and max speed, fenced so your own notes are preserved |
| **External ID** | `freelap:<sourceId>`, claimed only if the activity has none |

Interval names are deterministic: a re-sync replaces only the intervals this app owns (those
starting with `FL #`) and leaves everything else alone.

## Verification

After the sync, the app automatically reads the activity back and compares every field against what
was intended. The session detail page shows:

- **Pass** — everything matches.
- **Fail** — one or more fields differ. The page lists each difference so you can decide whether to
  re-sync or investigate.

You can re-verify at any time from the session detail page.

## Re-syncing

If you change the offset or want to force a fresh write, return to the review screen and sync again.
The app detects when the session content has not changed and skips the write (while still
re-verifying). Use the **Force** checkbox to write regardless.

If a session was previously synced and has since drifted (the activity was edited externally), the
next sync will do a full write to bring it back in line.

## Audit log

The **Activity log** page (`/audit`) shows a timestamped record of every action the app has taken on
your behalf: connections, syncs, disconnections, and their outcomes. This is your receipt.

## Deleting your data

- **Disconnect** a service from the dashboard. The stored credentials are deleted immediately.
- **Delete your account** from the dashboard. All your sessions, sync history, credentials, and
  verification records are removed. The audit log is kept without your identity for 2 years.
- Anything already written to intervals.icu stays there — it is yours, in your account.

## Using the CLI

For a single athlete you can skip the web app entirely. The CLI talks to intervals.icu with your
personal API key, keeps its state in a folder, and needs no database or OAuth app.

### Getting the export

The MyFreelap app (app.freelap.com, or the phone app) exports one workout per file.

1. Under **Settings → General**, check the CSV separator. The CLI reads `;` and `,`; the app's
   default is `;` and its export begins with the line `Please use ; for delimiter`.
2. Open **History** and pick the workout.
3. Tap **Share**, then **Export as CSV**, and save the file.
4. Repeat for every workout you ran during the same watch recording. Each one is its own file.

The export stamps each workout with a date and a time to the minute, and that time is when the
**last** rep was run. It gives no time for the other reps. The CLI uses this to find your reps in
your watch's speed data; see [How reps are placed](#how-reps-are-placed).

### Credentials

You need your intervals.icu athlete id and an API key. In intervals.icu open **Settings**, scroll to
**Developer Settings**, accept the API terms, and copy the **Athlete ID** (it starts with `i`) and
the **API Key**.

macOS or Linux:

```bash
export INTERVALS_ICU_ATHLETE_ID=i12345
export INTERVALS_ICU_API_KEY=your-key
export FREELAP_TIMEZONE=Europe/London     # the timezone your Freelap times are in
export FREELAP_STATE_DIR=~/.freelap        # where imported sessions and the sync ledger live
```

Windows PowerShell:

```powershell
$env:INTERVALS_ICU_ATHLETE_ID = 'i12345'
$env:INTERVALS_ICU_API_KEY = 'your-key'
$env:FREELAP_TIMEZONE = 'Europe/London'
$env:FREELAP_STATE_DIR = "$HOME\.freelap"
```

`FREELAP_STATE_DIR` defaults to `.freelap` in the current folder. Without `FREELAP_TIMEZONE` the CLI
uses the timezone your intervals.icu account is set to. Never commit the API key; treat it like a password.

Every command below is the same in both shells. Run them from the repository folder after
`npm install`.

### One workout, one activity

Import the export:

```bash
npm run sync -- import Workout-19-12-2026.csv
```

```text
Imported 1 session from Workout-19-12-2026.csv
  csv-396265373cb1  2026-12-19 10:14  Workout - 19/12/2026 · 30m  5 reps  best 4.95s
```

The `csv-…` id is how every other command names the session. `list` shows every session imported so
far.

See where it could go:

```bash
npm run sync -- plan csv-396265373cb1
```

`plan` lists the intervals.icu activities that overlap the session, scores each one, and
recommends one. It writes nothing.

Write it:

```bash
npm run sync -- push csv-396265373cb1                    # the recommended activity
npm run sync -- push csv-396265373cb1 --attach i224804841 # a particular activity
npm run sync -- push csv-396265373cb1 --new               # a new activity, built from the Freelap times
```

Options:

- `--attach <activity-id>` puts the reps on that activity. The id is in the activity's URL in
  intervals.icu, such as `intervals.icu/activities/i224804841`.
- `--new` creates a new activity from a synthetic FIT file. Use it when you didn't wear a watch.
- `--offset <seconds>` shifts every rep by that much, for a small correction when the reps land a
  second or two early or late. Negative moves them earlier.
- `--replace-overlapping` removes intervals.icu's own detected intervals wherever a rep lands. See
  [Re-syncing and its limits](#re-syncing-and-its-limits).
- `--force` writes even when nothing has changed since the last sync.

`push` reads the activity back when it has written it, and ends with `Verification: pass`, or with
the list of differences it found. `verify <session-id>` repeats that check at any time.

### Several workouts, one activity

If you ran several Freelap workouts during one watch recording (block starts, then flying sprints,
then a main set), they all go onto that one activity.

```bash
npm run sync -- import block-30m.csv flying-60m.csv main-60m.csv
```

```text
Imported 1 session from block-30m.csv
  csv-396265373cb1  2026-12-19 10:14  Workout - 19/12/2026 · 30m  5 reps  best 4.95s
Imported 1 session from flying-60m.csv
  csv-063d780dde19  2026-12-19 10:28  Workout - 19/12/2026 n2 · 60m  2 reps  best 9.48s
Imported 1 session from main-60m.csv
  csv-07befdb4b9fa  2026-12-19 10:55  Workout - 19/12/2026 n3 · 60m  5 reps  best 8.00s
```

Find the activity id in intervals.icu (its URL), then push every session at once with `--attach`:

```bash
npm run sync -- push csv-396265373cb1 csv-063d780dde19 csv-07befdb4b9fa --attach i224804841 --replace-overlapping
```

```text
Wrote 12 reps from 3 sessions to activity i224804841 (attach)
Verification: pass
```

Several sessions always need `--attach`; the CLI will not guess the recording. In intervals.icu you
then see:

- **Intervals** named `FL #<set>.<rep> · <distance> · <time>`, such as `FL #2.1 · 60m · 9.48s`, in
  the order the workouts were run.
- **One Freelap block** at the end of the description, between `<!-- freelap:start -->` and
  `<!-- freelap:end -->`, with a table per workout. Your own text above it is left alone.
- **Custom fields** `Freelap session` (every session id) and `Freelap reps` (the total). Best,
  average and distance are filled in only when every workout was over the same distance.

`verify` with any one of the ids checks the whole group.

### How reps are placed

The export gives each workout one time: the minute its last rep was run. So the CLI looks at the
watch's speed stream, finds every sprint in it, and picks the run of consecutive sprints, as many as
the workout has reps, that ends nearest that time. Each rep then starts on its sprint and lasts its
Freelap time.

If the recording has fewer sprints near that time than the workout has reps, the sync stops before
writing anything:

```text
Found 3 sprints in the recording for 5 reps of Workout - 19/12/2026 n3
```

That usually means the wrong activity, or a watch that stopped recording. Check the activity's speed
chart. If the reps are there but land a little off, `--offset` nudges them.

**Placing reps more precisely.** A stride or a run-through between reps is also a sprint to the
watch, and then a CSV-placed rep can land on it. MyFreelap's own API logs every rep to within
seconds of its finish, and the CLI reads a saved copy of that data:

```bash
npm run sync -- import myfreelap-workouts.json
```

Each rep then goes on the sprint that finishes nearest its logged time. A rep with no sprint within
a minute stops the sync rather than guess. The sessions are named `myfreelap-<workout id>`, not
`csv-…`, so they are different sessions from the CSV ones: take the CSV sync off first (below).
[docs/myfreelap-api.md](docs/myfreelap-api.md) describes the data and how it was captured.

### Re-syncing and its limits

- **Re-running is safe.** If nothing changed, `push` answers `Already up to date` and writes nothing. Your intervals,
  notes and fields outside the Freelap block survive every re-sync.
- **A group re-syncs as a group.** Once three workouts share an activity, pushing one of them alone
  is refused, because it would remove the other two. Push all of them again.
- **Several workouts can't make one new activity.** `--new` takes exactly one session.
- **intervals.icu's own intervals.** intervals.icu splits every recording into back-to-back
  intervals and will not hold two that overlap. When reps land on them, `push` stops and says how
  many are in the way. `--replace-overlapping` removes just those; the rest, including Warmup and
  Cooldown, stay. You lose the stats intervals.icu had on the removed ones.
- **The web app** still syncs one session at a time.
- **Taking a sync back off.** `npm run sync -- unsync <activity-id>` removes every `FL #` interval
  and the Freelap block, and frees the activity for other sessions. Your own intervals and notes
  stay. The Freelap summary fields stay until the next sync overwrites them.

  ```text
  Removed 12 Freelap intervals and the Freelap block from activity i224804841
    it no longer belongs to csv-396265373cb1, csv-063d780dde19, csv-07befdb4b9fa
  ```

## Troubleshooting

**`No total time column found in: …`** — The file is not a MyFreelap export the CLI recognises,
or it was edited. Export it again from the app without opening it in a spreadsheet first.

**`Activity i… already carries Freelap session csv-…`** — That activity already holds a different
workout. To put several workouts on one activity, push them together, including the one already
there.

**`Found N sprints in the recording for M reps of …`** — See [How reps are
placed](#how-reps-are-placed).

**`N of the activity's own intervals overlap the Freelap reps`** — Add `--replace-overlapping`. See
[Re-syncing and its limits](#re-syncing-and-its-limits).

**`intervals.icu … failed with 401`** — The API key is wrong or was regenerated. Copy it again from
Developer Settings.

**"Activity has no recorded data"** — You tried to attach to a watch activity that has no GPS or
sensor streams. The app cannot align rep timings without a time axis. Use **Create new activity**
(or `--new`) instead, which uploads a synthetic FIT file with the Freelap timings.

**"Reconnect required"** — Your intervals.icu connection was withdrawn. Go to the dashboard and
click **Reconnect** to re-authorize.

**"CSRF validation failed"** — Your session may have expired, or the form was submitted from an
unexpected origin. Sign in again and retry.

**Intervals are in the wrong place** — Adjust the offset slider on the review screen, or pass
`--offset`. A negative offset shifts reps earlier; positive shifts them later.

**Duplicate intervals appeared** — This happens if one of our intervals was renamed from `FL #…`
to something else. The app knows its own intervals by that prefix, and intervals.icu offers no way
to tag them, so keep the names.
