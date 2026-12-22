# User guide

## What this app does

You record sprint sessions with a Freelap timing system. This app takes those sessions and writes
them into your intervals.icu account as structured data: intervals aligned to your watch recording,
summary fields, and a rep table with splits and speeds. It then reads the activity back and confirms
everything landed correctly.

Your existing activity data is never overwritten. The app writes into a fenced area it owns and
leaves your warmups, cool-downs, and notes untouched.

**Which way to use it today.** Use [the hosted app](#the-hosted-app) at
[https://maximumtrainer.github.io/freelap-intervals/app/](https://maximumtrainer.github.io/freelap-intervals/app/): nothing to install, and it works against a real intervals.icu
account: sign in with intervals.icu. The [CLI](#using-the-cli) is the alternative, with the same
results, for anyone who would rather run it themselves. The server-run web app further down runs
end to end against test doubles, but it cannot yet connect a real intervals.icu account (its OAuth
app is not registered, #34, and the token flow needs #43). Nor can it fetch from MyFreelap (#46).

## The hosted app

Open [https://maximumtrainer.github.io/freelap-intervals/app/](https://maximumtrainer.github.io/freelap-intervals/app/). The page runs entirely in your browser: there is no
server of ours, and your tokens and your workouts are kept in this browser's storage and
sent only to intervals.icu and MyFreelap.

1. **Link intervals.icu.** Choose **Sign in with intervals.icu** and approve the one permission
   intervals.icu asks for, writing to your activities (which includes reading them). You come back
   to the page, linked, with your athlete name shown. Signing in is the only way: the page takes no
   API key. Until the app's registration with intervals.icu is done (#34), the button is replaced
   by a note, and the [CLI](#using-the-cli) is the way to sync with your own key. If this browser
   linked an API key before, the page asks you to sign in instead.
2. **Bring in your workouts.** Until Freelap issues a client for the hosted app (#46), the easiest
   way is the **Send to freelap-intervals** bookmark: drag it from the MyFreelap card to your
   bookmarks bar once (Ctrl+Shift+B shows the bar in Chrome and Edge). Clicking it on the hosted app
   itself only reminds you to drag it. Then sign in at [app.freelap.com](https://app.freelap.com/) as usual, open
   your workouts, and click the bookmark in the bar. The hosted app opens in a new tab with your whole MyFreelap
   history listed. The bookmark runs on MyFreelap's page and uses MyFreelap's own sign-in there; your
   password and sign-in never reach the hosted app, only your workouts do. Link intervals.icu in the
   hosted app first. If it says to sign in to MyFreelap, reload app.freelap.com, open your workouts,
   and click again. You can also drop the `myfreelap-workouts.json` file described in [Getting your
   workouts](#getting-your-workouts) on **Or drop a saved MyFreelap workouts file**. Once Freelap
   issues a client, **Sign in to MyFreelap** and **Fetch my workouts** (the last 90 days) work from
   the page itself.
3. **Plan.** Tick the workouts timed during one watch recording and choose **Plan the selected
   workouts**. Each shows the candidate activities with their scores, the recommendation, in the
   same words as `npm run sync -- plan`, and where each rep would land on the recording.
4. **Sync.** Pick the activity under **Write to** (or **A new activity** for a single workout) and
   choose **Sync**. The page writes, reads the activity back and shows `Verification: pass` or the
   differences found. Several workouts go onto one activity together, as with the CLI.
5. **Take it back off.** **Take it back off** removes the Freelap intervals and block from that
   activity and leaves your own intervals and notes as they were.

The page reads times in your computer's timezone, so workouts land on the right day as long as
your computer is set to the timezone you trained in. It does not read your intervals.icu settings.

**Forget me**, at the foot of the page, deletes everything the page keeps in this browser: your
intervals.icu sign-in, your MyFreelap tokens, your workouts and the record of what was
synced where. A sign-in is handed back to intervals.icu first, so the app leaves your intervals.icu
settings too. What was written to intervals.icu stays there.

[privacy-policy.md](privacy-policy.md) is the hosted app's privacy policy: what the page processes,
where it sends it, and what your browser keeps.


## Signing in

Open the app in your browser and enter your email address. There is no password — the app identifies
you by email alone. A session cookie keeps you signed in for 30 days.

A **Sign out** button appears in the top-right of every page once you are signed in.

## Connecting intervals.icu

From the dashboard, click **Connect intervals.icu**. You will be redirected to intervals.icu to
approve one permission, **ACTIVITY:WRITE**: to find the activity your session belongs to (writing
an area includes reading it) and to add intervals, summary fields, and a description block.

After you approve, the app stores your tokens securely (encrypted at rest) and redirects you back to
the dashboard. You can disconnect at any time.

## Importing a sprint session

### Option A: CSV upload

1. Export your session from MyFreelap as a CSV file (see [Getting your
   workouts](#getting-your-workouts) below).
2. On the dashboard, click **Choose file** under the import card and select the CSV.
3. The app reads the file, detects the format (English or French headers, comma or semicolon
   separator), and creates a session for each exercise found.

If the app encounters columns it does not recognise, it shows a **column mapping** screen where you
assign each unknown header to a known field or mark it as "ignore." The mapping is remembered for
future exports with the same layout.

### Option B: The MyFreelap workouts file

Save your workouts from app.freelap.com as described in [Getting your
workouts](#getting-your-workouts), and choose that `.json` file on the same import card. Each rep
keeps the moment MyFreelap logged it, so it lands on its own sprint.

The older direct MyFreelap connection (`FREELAP_WEB_ADAPTER=on`) was written before MyFreelap's
real API was known and does not match it. Leave it off; #46 tracks it.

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

### Getting your workouts

The CLI reads two kinds of file. Use the first: it places reps more precisely.

**MyFreelap's own workout data (recommended).** When you sign in at app.freelap.com, the app
downloads your workouts from MyFreelap's API, with the moment each rep was logged. Save that
download:

1. In Chrome or Edge, open app.freelap.com and press **F12** to open the developer tools. Choose the
   **Network** tab and type `workouts` in its filter box.
2. Sign in, or reload the page if you are already signed in. A request named
   `workouts?modifiedSince=…` appears once the app has loaded your history.
3. Right-click it, choose **Copy → Copy response**, paste into a text editor and save it as
   `myfreelap-workouts.json`.

The file holds every workout in your account. Import it whole; the CLI skips workouts with nothing
timed. If the request lists only recent workouts, sign in from a private window, so that the app
downloads your full history. [docs/myfreelap-api.md](docs/myfreelap-api.md) describes what is in
it.

**A CSV export (one workout per file).** In the MyFreelap app open **History**, pick the workout,
tap **Share**, then **Export as CSV**. The CLI reads `;` and `,` separators (**Settings → General**).
The export stamps a workout only with the minute its last rep was run, so reps from a CSV are placed
less precisely; see [How reps are placed](#how-reps-are-placed).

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

### Importing

```bash
npm run sync -- import myfreelap-workouts.json
```

```text
Imported 12 sessions from myfreelap-workouts.json
  myfreelap-4fbf4352-dfc1-40a1-b0c7-c91cc5c4a9a4  2026-11-15 08:48  Workout - 15/11/2026 n2  2 reps  best 14.98s
  myfreelap-3c84f99c-ea24-4019-9edd-2bbc8aa8ae34  2026-12-19 10:14  Workout - 19/12/2026 · 30m  5 reps  best 4.95s
  myfreelap-4f8f6076-a176-44c3-b04e-cf89c8860686  2026-12-19 10:28  Workout - 19/12/2026 n2 · 60m  2 reps  best 9.48s
  myfreelap-b104b0e7-1e9f-4ee7-a2c0-0d8fb58cb105  2026-12-19 10:55  Workout - 19/12/2026 n3 · 60m  5 reps  best 8.00s
  …
```

The `myfreelap-…` id (or `csv-…` for a CSV export) is how every other command names a session.
`list` shows every session imported so far. Importing the same file again is harmless.

### One workout, one activity

See where it could go:

```bash
npm run sync -- plan myfreelap-4fbf4352-dfc1-40a1-b0c7-c91cc5c4a9a4
```

```text
myfreelap-4fbf4352-dfc1-40a1-b0c7-c91cc5c4a9a4  2026-11-15 08:48  Workout - 15/11/2026 n2  2 reps  best 14.98s
  i210231584  2026-11-15T07:55:11  4x120m  score 6 (same day, same sport, not linked to another Freelap session)
  …
  Recommended: attach to i210231584
```

`plan` lists the intervals.icu activities near the session, scores each one, and recommends one. It
writes nothing.

Write it:

```bash
npm run sync -- push myfreelap-4fbf4352-dfc1-40a1-b0c7-c91cc5c4a9a4 --attach i210231584 --replace-overlapping
```

```text
Wrote 2 reps to activity i210231584 (attach)
Verification: pass
```

Options:

- `--attach <activity-id>` puts the reps on that activity. The id is in the activity's URL in
  intervals.icu, such as `intervals.icu/activities/i224804841`. Without it, `push` uses the
  recommended activity.
- `--new` creates a new activity from a synthetic FIT file. Use it when you didn't wear a watch.
- `--replace-overlapping` removes intervals.icu's own detected intervals wherever a rep lands. You
  will almost always need it on a watch recording; see
  [Re-syncing and its limits](#re-syncing-and-its-limits).
- `--offset <seconds>` shifts every rep by that much. Negative moves them earlier.
- `--force` writes even when nothing has changed since the last sync.

`push` reads the activity back when it has written it, and ends with `Verification: pass`, or with
the list of differences it found. `verify <session-id>` repeats that check at any time.

### Several workouts, one activity

If you ran several Freelap workouts during one watch recording (block starts, then flying sprints,
then a main set), push them together onto that one activity:

```bash
npm run sync -- push myfreelap-3c84f99c-ea24-4019-9edd-2bbc8aa8ae34 myfreelap-4f8f6076-a176-44c3-b04e-cf89c8860686 myfreelap-b104b0e7-1e9f-4ee7-a2c0-0d8fb58cb105 --attach i224804841 --replace-overlapping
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

`verify` with any one of the ids checks the whole group:

```bash
npm run sync -- verify myfreelap-b104b0e7-1e9f-4ee7-a2c0-0d8fb58cb105
```

```text
Verification: pass
```

### How reps are placed

Freelap times each rep precisely but does not know where your watch recording is. So the CLI looks
at the watch's speed stream, finds every sprint in it, and puts each rep on a sprint. Each rep then
starts on its sprint and lasts its Freelap time.

- **From MyFreelap's workout data**, each rep carries the moment the app logged it, a few seconds
  after its finish. The rep goes on the sprint that finishes nearest that moment, so strides and
  run-throughs between reps are skipped. A rep with no sprint within a minute stops the sync:

  ```text
  MyFreelap logged a rep of "Workout - 22/11/2026" where the recording shows no sprint within a minute. Was the watch paused, or is this another recording?
  ```

  That happens when the rep was run while the watch was paused, or when you picked the wrong
  activity. Nothing is written.

- **From a CSV export**, a workout has one time: the minute its last rep was run. The reps take the
  run of consecutive sprints that ends nearest it. A stride between two reps can then take a rep's
  place, so prefer the workout data. If the recording has too few sprints, the sync stops:

  ```text
  Found 3 sprints in the recording for 5 reps of "Workout - 19/12/2026 n3". Check this is the recording the workout was run in.
  ```

If the reps are on the right sprints but a second or two off, `--offset` nudges them.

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
  stay. The numeric Freelap fields stay until the next sync overwrites them. Use it before writing
  workouts you first synced from a CSV again from MyFreelap's data: they have different ids.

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

**`Found N sprints in the recording for M reps of …`** or **`MyFreelap logged a rep of … where the
recording shows no sprint within a minute`** — See [How reps are placed](#how-reps-are-placed).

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
