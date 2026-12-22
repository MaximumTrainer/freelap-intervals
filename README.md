# Freelap → intervals.icu Sprint Sync

[![CI](https://github.com/MaximumTrainer/freelap-intervals/actions/workflows/ci.yml/badge.svg)](https://github.com/MaximumTrainer/freelap-intervals/actions/workflows/ci.yml)

Takes a timed sprint session from a Freelap system and writes it into intervals.icu — as structured
intervals, summary custom fields and a human-readable rep table — then reads the activity back and
reports every way it differs from what was intended.

All six phases of [the design](freelap-intervals-icu-integration-design.md) are built: foundations,
ingestion, match & write, verify & re-sync, and hardening. 732 tests, no Docker needed to run them.

## Quick start

**The easiest way to sync is the hosted app: [https://maximumtrainer.github.io/freelap-intervals/app/](https://maximumtrainer.github.io/freelap-intervals/app/).** Nothing to install and no
server of ours in between. Sign in with intervals.icu, then bring your workouts
over from MyFreelap's own page with the **Send to freelap-intervals** bookmark (or drop the workouts
file MyFreelap's web app downloads), tick the workouts, check the
plan and sync. The page runs the same matching, writing and verifying code as the CLI, in your
browser, and keeps your sign-in and your workouts in that browser only; **Forget me** deletes them.
[privacy-policy.md](privacy-policy.md) is its privacy policy.
[GUIDE.md → The hosted app](GUIDE.md#the-hosted-app) walks through it.

**Sign in with intervals.icu** needs this project's intervals.icu app registered as a public client
(#34): until its id is set as the `INTERVALS_ICU_PUBLIC_CLIENT_ID` repository variable, the page
has no way to link intervals.icu; it takes no API key (use the CLI for that). Signing in to MyFreelap from the page waits on a client from
Freelap (#46): until then the bookmark passthrough and the saved file are the ways in. Both intervals.icu and MyFreelap's API answer the page's
cross-origin calls, so no proxy is needed (checked from the Pages origin on 2026-12-19, #48).

To work on the code:

```bash
npm install
npm run check                     # typecheck + 732 tests (Postgres runs in-process via PGlite)

cp .env.example .env              # then fill it in; see Configuration below
npm run migrate                   # apply the SQL migrations
npm run web                       # the app, on http://localhost:3000
npm run worker                    # the background worker, in another terminal
```

Sign in, connect intervals.icu, upload a MyFreelap CSV export, review where it should go, and sync.
The web app runs end to end against test doubles; connecting a real intervals.icu account waits on
the OAuth app (#34, #43).

**The CLI is the alternative to the hosted app.** It needs no database and no OAuth app: a personal
API key is enough. It reads MyFreelap's own workout data, saved from app.freelap.com (how: [GUIDE.md →
Getting your workouts](GUIDE.md#getting-your-workouts)), or a CSV export:

```bash
export INTERVALS_ICU_ATHLETE_ID=i12345 INTERVALS_ICU_API_KEY=your-key
npm run sync -- import myfreelap-workouts.json     # or a MyFreelap CSV export
npm run sync -- plan myfreelap-4fbf4352-…          # where it could go; writes nothing
npm run sync -- push myfreelap-4fbf4352-… --attach i210231584 --replace-overlapping
npm run sync -- verify myfreelap-4fbf4352-…
```

Several workouts timed during one watch recording (block starts, flying sprints, a 60m set) go onto
that one activity together:

```bash
npm run sync -- push myfreelap-3c84… myfreelap-4f8f… myfreelap-b104… --attach i224804841 --replace-overlapping
```

Each workout becomes a numbered set of intervals (`FL #2.1 · 60m · 9.48s`), the description block
holds a table per workout, and the sessions are recorded on the activity. Re-sync the group as a
group: syncing one of its workouts alone is refused, because it would erase the others.
`npm run sync -- unsync <activity-id>` takes a sync back off.

**How reps find their sprints.** Freelap times reps precisely but knows nothing of the watch. The
CLI finds every sprint in the watch's speed stream and puts each rep on one. MyFreelap's workout
data logs each rep a few seconds after its finish, so each rep goes on the sprint finishing nearest
that moment, and strides between reps are skipped. A CSV export stamps only the minute of a
workout's last rep, so its reps take the run of consecutive sprints ending nearest that minute, and
a stride can steal a rep's place. Either way, a rep with no sprint to go on stops the sync rather
than guess. [GUIDE.md](GUIDE.md) walks through all of it with real output.

## What a sync does

```text
MyFreelap workout data ─┐
CSV export ─────────────┼─▶ normalise ─▶ SprintSession ─▶ match ─▶ write ─▶ verify ─▶ ledger
MyFreelap web ──────────┘                                            │
  (flagged off; #46)              Mode A: attach ────────────────────┤ intervals + fields + description
                                  Mode B: create ────────────────────┘ synthetic FIT upload, then the same
```

What lands on the activity:

- **Intervals** named `FL #4 · 30m · 3.35s` — deterministic, so a re-sync replaces only the
  intervals this app owns and leaves the athlete's warmups and cool-downs alone.
- **Custom fields** `FlSessionId`, `FlRepCount`, `FlBestS`, `FlAvgS`, `FlDistanceM`.
- **A description block** fenced by `<!-- freelap:start -->` … `<!-- freelap:end -->` holding a rep
  table with intermediate splits and max speed. Only that block is replaced on re-sync.
- **`external_id`** `freelap:<sourceId>`, claimed only if the activity has none. A watch import
  keeps its own, and then `FlSessionId` alone records which sessions the activity carries. An
  activity that already belongs to a different Freelap session is refused before anything is
  written.

## How it is put together

| Area | Where | What it does |
| --- | --- | --- |
| Ingest | [src/ingest/csv/](src/ingest/csv/) | Sniffs separator and decimal mark, maps headers (EN/FR), reads reps, splits, speeds; remembers corrections per export layout |
| MyFreelap web | [src/ingest/myfreelap/](src/ingest/myfreelap/) | Optional, flag-gated adapter for the private web backend, with a degradation path back to CSV |
| Match | [src/match/matcher.ts](src/match/matcher.ts) | Scores candidate activities ±1 day and explains each score |
| Write | [src/write/](src/write/) | Lays reps on a [timeline](src/write/session-timeline.ts), then uploads a [FIT file](src/write/fit/) or attaches to a watch recording |
| Verify | [src/verify/verifier.ts](src/verify/verifier.ts) | Reads back activity, intervals, fields and description; reports diffs |
| Storage | [migrations/](migrations/), [src/db/](src/db/) | Real Postgres schema and migrations; repositories behind ports |
| Secrets | [src/security/](src/security/) | Envelope encryption behind a KMS port; credentials never stored or logged in the clear |
| Auth | [src/auth/](src/auth/) | intervals.icu OAuth: authorize, callback, revoke, reconnect (its tokens never expire and have no refresh) |
| Jobs | [src/jobs/](src/jobs/) | Postgres queue (`skip locked`), per-athlete round-robin worker, scheduler for recurring jobs, nightly MyFreelap canary against a dedicated test account |
| Web | [src/web/](src/web/) | Server-rendered UI and JSON endpoints: connect, import, review with offset slider, sync, verify, audit, webhooks |
| CLI | [src/cli/](src/cli/) | The API-key path, with no database |
| Hosted app | [src/browser/](src/browser/), [scripts/build-pages.ts](scripts/build-pages.ts) | The GitHub Pages app: the same use cases in the athlete's browser, with IndexedDB storage, PKCE sign-in to MyFreelap, a bookmarklet passthrough from MyFreelap's own page and a browser SHA-256 standing in for `node:crypto` |

The canonical model is [SprintSession](src/domain/sprint-session.ts), exactly as in the design doc.
Both ingestion adapters produce the same one for the same session — that equality is
[a test](test/unit/ingest/myfreelap-web-source.test.ts).

## Configuration

See [.env.example](.env.example). The essentials:

| Variable | Meaning |
| --- | --- |
| `DATABASE_URL` | Postgres connection string |
| `FREELAP_MASTER_KEYS` | `<key-id>:<base64 32-byte key>`, comma-separated, newest last. Old keys stay so secrets sealed before a rotation still open |
| `FREELAP_CURRENT_KEY_ID` | Which master key seals new secrets |
| `SESSION_COOKIE_SECRET` | Signs the session cookie |
| `INTERVALS_ICU_CLIENT_ID` / `_SECRET` / `_REDIRECT_URI` | Your registered intervals.icu OAuth app |
| `FREELAP_WEB_ADAPTER` | `on` to expose the unofficial MyFreelap adapter. Off by default |
| `METRICS_SECRET` | Token protecting the `/metrics` endpoint from public access |
| `ICU_RATE_LIMIT` | intervals.icu outbound rate limit as `<req/s>,<burst>`. Default `5,10` |
| `MYFREELAP_RATE_LIMIT` | MyFreelap outbound rate limit as `<req/s>,<burst>`. Default `0.5,3` |
| `FREELAP_CANARY_USERNAME` / `_PASSWORD` | Dedicated test account for the nightly MyFreelap canary. Required when `FREELAP_WEB_ADAPTER` is on |
| `ALERT_WEBHOOK_URL` | Optional. When set, alerts are POSTed as JSON here (Slack, PagerDuty, etc.). When unset, alerts go to the structured log |

### Key rotation

Rotate when scheduled (quarterly is reasonable) or immediately on suspected compromise.

1. **Generate a new master key.**

   ```bash
   node -e "console.log('key-2:' + require('crypto').randomBytes(32).toString('base64'))"
   ```

2. **Add it to the environment alongside the old key.** Both must be present so secrets sealed
   under the old key can still be opened.

   ```env
   FREELAP_MASTER_KEYS=key-1:<old-base64>,key-2:<new-base64>
   FREELAP_CURRENT_KEY_ID=key-2
   ```

3. **Dry run.** See what would change without writing anything.

   ```bash
   npm run reseal
   ```

4. **Apply.** Re-seal every stored credential under the new key.

   ```bash
   npm run reseal -- --apply
   ```

5. **Verify.** Start the app and confirm athlete connections still work (they decrypt under either
   key during the transition). A re-run of `npm run reseal` should report all connections skipped.

6. **Retire the old key.** Once every connection is sealed under the new key, remove the old entry
   from `FREELAP_MASTER_KEYS`.

**If the run fails part-way:** re-run it. The command skips connections already sealed under the
target key, so it is safe to repeat. Connections that failed (corrupt ciphertext, missing key)
are reported by user id and provider; the exit code is non-zero until every connection succeeds.

### Alerts

The worker sends alerts when it detects conditions a maintainer should know about. Each alert
carries a `severity` (`critical`, `warning`, or `recovery`), a `title`, and a `detail` object
with ids and reasons only — never email addresses, credentials, or session content.

| Alert | Severity | First thing to check |
| --- | --- | --- |
| **MyFreelap adapter degraded** | critical | MyFreelap may have changed their page layout or login flow. Check the audit log for the canary's reason, then inspect `src/ingest/myfreelap/`. Athletes are steered to CSV upload until recovery |
| **Recovered: canary:myfreelap** | recovery | The adapter is working again. No action needed |
| **Job failed: \<kind\>** | warning | A single job exhausted its retries. Check the worker logs for the job id and error. Most are transient (rate limit, brief outage) |
| **High failure rate: \<kind\>** | critical | More than 5 jobs of the same kind failed in 15 minutes. Usually means the upstream service is down. Check intervals.icu status or MyFreelap availability |

Alerts are edge-triggered with a 1-hour cooldown: repeated failures of the same condition do not
produce repeated alerts. A recovery alert fires automatically when the condition clears.

## Tests

```bash
npm test          # everything
npx vitest        # watch
```

| Layer | Location | What it proves |
| --- | --- | --- |
| Acceptance | [test/acceptance/](test/acceptance/) | Use cases against an in-memory intervals.icu: create-new, attach, offset nudge, idempotent re-sync, drift, ownership refusal, and the same flow on Postgres |
| Unit | [test/unit/](test/unit/) | Dialect sniffing, column mapping, timezone maths, timeline, FIT codec, matcher, description block, envelope encryption, OAuth, queue, canary, CLI |
| Contract | [test/contract/](test/contract/) | The HTTP client's wire shapes, auth, backoff and reconnect on a rejected token; and one storage contract run against **both** the in-memory and Postgres repositories |
| End-to-end | [test/e2e/](test/e2e/) | The CLI and the whole web app over real HTTP against a [server speaking intervals.icu's shapes](test/support/fake-intervals-icu-server.ts), with real Postgres and a real job queue; and the built Pages app driven in headless Chromium against that server and a [fake MyFreelap](test/support/fake-myfreelap-server.ts) |

Three things keep the doubles honest: the fake **decodes every uploaded FIT file** rather than
trusting it; the e2e suites run over real sockets; and the Postgres tests apply **the project's own
migrations** to a real Postgres compiled to WebAssembly, so the schema under test is the schema
that ships. An opt-in run against a real server needs only `DATABASE_URL` and `npm run migrate`.

The Pages journey needs Chromium: run `npx playwright install chromium` once (CI does). Without it
the suite fails and says so rather than skipping.

CI runs `npm run check` on every push and pull request (Node 20 and 22). It must pass before merge.

## Decisions that differ from the design doc

1. **Rep wall clocks are rep *starts*.** The doc models `wall_clock` as the finish beacon and
   subtracts the rep duration. A MyFreelap CSV exports a displayed time of day per run, which we
   read as the moment the rep began; the subtraction would misplace every rep by its own duration.
   If real exports turn out to timestamp the finish, the change is one line in
   [csv-adapter.ts](src/ingest/csv/csv-adapter.ts).
2. **Interval timing verifies to ±1.0 s in both modes**, not ±0.05 s in Mode B. intervals.icu
   indexes streams at whole seconds, so an interval boundary can never sit closer than half a
   sample to the Freelap time. The exact times are preserved — and verified to the millisecond — in
   the custom fields and the hashed description block.
3. **Attaching to an activity owned by a different Freelap session is refused** before anything is
   written, rather than being detected afterwards. The ledger records the failure and the step.
4. **The queue is Postgres, not Redis/BullMQ.** `for update skip locked` gives many workers a
   shared queue with one less service to run. [`JobQueue`](src/jobs/job-queue.ts) is a port, so
   BullMQ can replace it without touching the handlers. Each job carries a `queue_key` (the athlete's
   user id, or `system` for global work). The claim query picks the least-recently-served key with
   due work first (round-robin), and at most one job per key may be running at a time, so one
   athlete's backlog or rate-limit penalty never delays another.
5. **Sign-in is by email alone.** Real authentication (magic link, password, SSO) is deliberately
   out of scope; [the cookie](src/web/session-cookie.ts) is signed, and swapping in a real identity
   provider means changing one route.
6. **Mode A rollback deletes the created activity.** When a create-mode sync fails after uploading
   the FIT file, the compensating action deletes the activity rather than leaving an orphan. In
   attach mode, the writer captures a snapshot before mutating and restores intervals, custom
   fields and the description block in reverse order. If the rollback itself fails, the original
   error still surfaces and the ledger records `rollback: 'failed'`.

7. **The `FreelapSource` port abstracts only MyFreelap's backends, not the CSV path.** §2 of
   the design envisions two implementations behind one interface. In practice the CSV path is
   fundamentally different: a synchronous parse of a user-uploaded file with dialect inspection,
   column-mapping memory and fingerprinting concerns that have no equivalent on the web side.
   Forcing both behind one port would either bloat the interface with CSV-only methods or bypass it
   for the parts that matter. The port stays as `FreelapSource` and covers MyFreelap's backends: the
   provisional web adapter and `MyFreelapApiSource`, which reads the real workouts API for the
   hosted app. A contract test runs one body against both. CSV ingestion goes through
   `readSessions`/`inspectCsv` directly. `CsvFreelapSource`
   was deleted rather than leaving dead code.
8. **No custom speed stream written (§11.2, decided 2026-09-01).** Intervals plus custom fields
   already carry the exact Freelap timings; a second speed stream would risk contaminating
   intervals.icu's pace curves and training-load analytics — a harm that outweighs the charting
   benefit. The decision can be reopened if beta athletes (B6) specifically ask for it and if the
   API (B4) confirms streams can be removed cleanly for rollback.
9. **Interval ownership is by name only (C6 limitation).** An interval is recognised as ours when
   its name matches `FL #<n>` (or `FL #<set>.<rep>`). If an athlete manually names one of their own
   intervals `FL #1`, the next re-sync will treat it as ours and replace it; if they rename one of
   ours, the next re-sync keeps it as theirs. A `freelap` tag on each interval was the planned
   mitigation, but intervals.icu's interval model has no tag or free-form field to carry one
   (confirmed against its OpenAPI spec, see [docs/intervals-icu-api.md](docs/intervals-icu-api.md)),
   so this edge case is documented rather than prevented.
10. **The hosted app signs in to intervals.icu as a public OAuth client with PKCE, not with a client
   secret (#48 R4).** A page on GitHub Pages is public, so it cannot hold a client secret.
   intervals.icu accepts an app flagged public that proves each code with PKCE instead (its "OAuth
   support" forum post), and its token endpoint answers a page on another origin (probed from the
   Pages origin on 2026-12-19), so the whole flow runs in the athlete's browser
   ([intervals-icu-sign-in.ts](src/auth/intervals-icu-sign-in.ts)). That needs its own app,
   registered as public with the Pages app's address as its redirect URI; the server-run web app
   keeps its confidential app. Signing in is the page's only way in: it takes no API key, which the
   CLI still uses, so the page never holds a credential that reaches all of an athlete's account. The
   token is kept in that browser's IndexedDB only, sent to intervals.icu alone, and **Forget me**
   hands it back to intervals.icu and deletes it. MyFreelap signs in the same way once Freelap
   issues a client (#46). The page takes the athlete's timezone from their browser, not from
   intervals.icu: reading the athlete record needs `SETTINGS:READ`, which the page does not ask
   for. The server web app asks for the same single scope, so it works the same way: the sign-in
   form sends the browser's timezone, which is kept with the account, and `FREELAP_TIMEZONE` stands
   in for a browser that sends none (#53). Only the CLI, whose API key may, reads the athlete record.
11. **Until Freelap issues a client, MyFreelap workouts arrive by passthrough from MyFreelap's own
   page, not by a password, a pasted token or a proxy (#46).** The athlete drags a bookmarklet from
   the hosted app to their bookmarks bar and clicks it on app.freelap.com while signed in. It runs
   on MyFreelap's page, finds the sign-in MyFreelap's web app keeps there by trying each
   token-shaped value against `/v1/workouts` (so it does not depend on the sign-in library's key
   names), reads the workouts, opens the hosted app and hands over only the workouts with
   `postMessage`. The app accepts them only from MyFreelap's origin and the tab that opened it
   ([myfreelap-passthrough.ts](src/browser/myfreelap-passthrough.ts)). Clicked on any other page, the
   bookmarklet reads nothing and says where to go. No credential reaches the
   hosted app, nothing runs unless the athlete clicks, and the token is used only by MyFreelap's own
   page for MyFreelap's own API. A password exchange would put the athlete's MyFreelap password in
   our page, and a pasted token expires and opens the whole account.

## Deployment

The app ships as a single Docker image that can run either the web server or the worker, selected by
command argument. A `compose.yaml` brings up the full local stack — Postgres, migrations, web and
worker — with `docker compose up`.

**Scale shape.** Both the web process and the worker may run multiple replicas against one Postgres.
The queue's `for update skip locked` ensures no job is processed twice, and the `queue_key`
round-robin prevents one athlete's backlog from starving another.

**Migrations run as an explicit deploy step** (`npx tsx src/db/migrate-cli.ts`), not at process
startup, so two replicas cannot race on schema changes.

**TLS terminates in front of the app** (a reverse proxy, a load balancer, or a platform like
Fly.io / Railway). The app listens on plain HTTP; the `Secure` cookie flag from S3 is correct in
production because the proxy adds TLS. Set `FREELAP_ALLOW_INSECURE_COOKIES=true` only for local
development without TLS.

**Hosting (§11.4).** The hosting target is any platform that can run a Docker image with a managed
Postgres — Railway, Fly.io, Render, AWS ECS, or a VPS with Docker Compose. The UI is server-rendered
HTML and does not require a mobile-first architecture decision; responsive CSS handles phone-sized
viewports when needed.

**Probes.** `GET /healthz` is the liveness probe (always returns 200). `GET /readyz` is the
readiness probe: it checks database connectivity and that all migrations have been applied, returning
`{"status":"ready","migrations":"current"}` or a 503.

## What still needs the real world

- **A live MyFreelap connection.** MyFreelap's real API is captured in
  [docs/myfreelap-api.md](docs/myfreelap-api.md); the CLI reads its data and the hosted app's
  `MyFreelapApiSource` fetches it. The bookmarklet passthrough (decision 11) was run on a real
  signed-in MyFreelap page on 2026-12-22 and listed the athlete's workouts. Signing in needs an OAuth client from Freelap (#46): its id and
  sign-in page go into the Pages build as the repository variables `FREELAP_CLIENT_ID` and
  `FREELAP_AUTHORIZE_URL`. The server-side web app's adapter predates the capture, does not match
  it, and stays off (`FREELAP_WEB_ADAPTER`).
- **The intervals.icu public client for the hosted app** must be registered (intervals.icu/oauth/apply),
  flagged public, with `https://maximumtrainer.github.io/freelap-intervals/app/` as its redirect
  URI. Its client id goes in the `INTERVALS_ICU_PUBLIC_CLIENT_ID` repository variable; it is not a
  secret.
- **The intervals.icu OAuth app** must be registered with intervals.icu (name, description,
  website, logo, privacy policy, redirect URIs). [PRIVACY.md](PRIVACY.md) is the policy to publish for the server-run web app; the hosted app's public client
  publishes [privacy-policy.md](privacy-policy.md), which the app's footer links to.
- **A live check of OAuth and webhooks.** The endpoints were checked against the live API (see
  [docs/intervals-icu-api.md](docs/intervals-icu-api.md)), and the OAuth token response (no refresh
  tokens) and the webhook envelope now follow it, tested against the fake. Neither can be exercised
  for real until the OAuth app is registered.
- **A cloud KMS.** [`KeyManagementService`](src/security/key-management.ts) is the port;
  [`LocalKeyManagementService`](src/security/local-kms.ts) is the self-hosted implementation. An
  AWS/GCP KMS adapter implements two methods.
