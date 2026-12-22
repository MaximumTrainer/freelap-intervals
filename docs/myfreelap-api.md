# What MyFreelap's own API really returns (#32)

Captured on 2026-12-19 from the MyFreelap web app (app.freelap.com), signed in as the athlete,
by watching the requests the app itself makes. Nothing here was sent by us: the app's own calls
were read in the page, and every identifying value was redacted before it was saved (initials
`ATH`, user, device and chip ids, chip frames). The redacted payloads are
[`test/fixtures/myfreelap-api-workouts.json`](../test/fixtures/myfreelap-api-workouts.json) (one
whole workout, every field the API sends) and
[`test/fixtures/myfreelap-api-history.json`](../test/fixtures/myfreelap-api-history.json) (the
athlete's 14 workouts, trimmed to the fields we read).

## The shape

| | What the app does |
| --- | --- |
| Base URL | `https://api.prod.freelap.com` — not `api.myfreelap.com`, which the adapter assumes and which belongs to an older app |
| Sign-in | OAuth 2: `/oauth2/token`, authorization code with PKCE, then `refresh_token`. A bearer token on every call |
| Workouts | `GET /v1/workouts?modifiedSince=<ISO instant>`: `{ modifiedSince, created: [workout], updated: [workout], all: [id] }`. An incremental sync, not a list-then-detail pair. `/v1/workouts/paginated` also exists |
| Others seen | `/v1/exercises`, `/v1/users` and the app's settings endpoints; none carries timing |

A workout:

| Field | Meaning |
| --- | --- |
| `id` | UUID. Becomes the session id `myfreelap-<id>` |
| `workoutDateTime` | A UTC instant: when the workout was saved, at or just after its last rep |
| `name` | `Workout - 19/12/2026 n2`, as the app lists it |
| `distances` | `"40.0,20.0"`: the length of each lap in metres, as the workout was set up. Null when it was not |
| `athletesResults[]` | One per rep, newest first |

A result:

| Field | Meaning |
| --- | --- |
| `num` | The rep's number |
| `time` | `"09.48"` or `"01:38.08"`; empty when nothing was timed |
| `lapValue` | The time in hundredths; negative when the app voided the rep (`-3`, `-10`) |
| `mills` | Epoch milliseconds when the app logged the result: 2 to 20 s after the finish on 19/12 |
| `laps[]` | `{ lapTime, splitTime, positionN, lapValue }`: one per lap, `splitTime` cumulative |
| `reactionTimeMs` | 65535 when there was no start signal |
| `initials`, `chipId`, `frame`, `cadence`, `stepsCount`, `stepLength` | Athlete and chip details; cadence and steps were zero on every rep seen |

## Reconciled against the adapter

`src/ingest/myfreelap/` assumed a different API altogether. Field by field:

| The adapter assumes | The API sends | Now |
| --- | --- | --- |
| `GET /sessions?from&to` then `GET /sessions/:id` | One `GET /v1/workouts?modifiedSince=` with every workout whole | `readMyFreelapWorkouts` reads the real envelope |
| A username and password exchanged for a token | OAuth with PKCE in the athlete's browser | Not built: see below |
| `runs[].timestamp`, a local wall clock per rep | `mills`, a UTC instant near each rep's finish | Kept as `Rep.recordedAt`, used to pick which sprint a rep was |
| `runs[].time_s` in seconds | `time` as text, `lapValue` in hundredths | Read from `time`, with the CSV reader's parser |
| `splits[].distance_m` | Laps without distances; the workout's `distances` gives them | Splits built from `distances`, dropped when the two disagree |
| `avg_speed_kmh`, `max_speed_kmh` | Nothing | Left null rather than invented |

`npm run sync -- import file.json` reads a saved copy of the payload. That is how the
athlete's history was synced on 2026-12-19.

`MyFreelapApiSource` (`src/ingest/myfreelap/myfreelap-api-source.ts`) reads the same payload live:
one `GET /v1/workouts?modifiedSince=1970-01-01T00:00:00.000Z` with the athlete's bearer token,
renewing a refused token once. It is the `FreelapSource` the GitHub Pages app uses (#48), and it
passes the same source contract as the provisional web adapter
(`test/contract/freelap-source-contract.test.ts`).

## Why `mills` matters

The CSV export stamps only a workout's last rep. On the morning of 19/12, laying reps on the run
of sprints nearest that stamp put two of twelve on a stride run between reps. `mills` puts each rep
within seconds of its own finish, so each now goes on the sprint nearest its logged time.

## Calls from a browser

From a page on `https://maximumtrainer.github.io`, on 2026-12-19, `GET /v1/workouts` with a bearer
token and `POST /oauth2/token` both came back as readable answers (`401` and `400` for made-up
values), where a host that does not allow cross-origin calls failed the fetch outright. The hosted
app (#48) calls MyFreelap straight from the athlete's browser, with no proxy.

## Passthrough from MyFreelap's own page

Until Freelap issues a client, the hosted app takes workouts from a bookmarklet the athlete clicks
on app.freelap.com (`src/browser/myfreelap-passthrough.ts`, README decision 11). It runs on
MyFreelap's page: it collects every token-shaped value in that page's local storage, session storage
and IndexedDB, asks `GET /v1/workouts?modifiedSince=1970-01-01T00:00:00.000Z` with each until one is
accepted, opens the hosted app and hands it only the response body, by `postMessage` to the app's
origin. The app accepts it only from `https://app.freelap.com` and the tab that opened it. On any
other page the bookmarklet reads nothing and only says to open app.freelap.com, and clicked on the
hosted app itself it says to drag it to the bookmarks bar.

Probed on 2026-12-21, signed out: app.freelap.com is a Flutter web app. Its sign-in library is
Amplify's Cognito plugin, which keeps its store in the IndexedDB database
`com.amplify.awsCognitoAuthPlugin` (only a `version` key while signed out); `freelap_db` holds the
app's own SQLite blocks.

Run on 2026-12-22, signed in, with the deployed bookmarklet: that database's `default.store` holds
the access and id tokens as plain strings, and the local storage key `flutter._sessionId` holds an
id token as JSON. `GET /v1/workouts` refuses the access token (`401`) and accepts the id token
(`200`). The handover reached the hosted app and all 12 workouts were listed. Trying every
token-shaped value keeps the bookmarklet from depending on any of this. MyFreelap's page can show
its login form on a fresh load while the stored sign-in still works, and so does the bookmarklet.

## What still stands in the way of a live adapter

- **Sign-in.** The app signs in through OAuth with PKCE in the athlete's browser, and so does the
  hosted app (`src/auth/myfreelap-authorization.ts`): a public client with no secret, the tokens
  kept in the athlete's browser. What is missing is the client itself: Freelap must register one,
  with the hosted app's address as its redirect URI, and say where its sign-in page is (the
  authorize address was not captured; the app's own sign-in was not watched). Design §4.2 forbids
  background use of an athlete's credentials, and the terms of MyFreelap's API were not found. Ask
  Freelap before switching it on (#46).
- **Fragility.** The API is private and versioned only by its path. The fixtures above are the
  contract test's ground truth: if a field moves, the reader stops with `AdapterDegradedError`
  naming it.
- **Recommendation.** Keep `FREELAP_WEB_ADAPTER` off. Replace `myfreelap-payloads.ts` and the
  fake MyFreelap API with this shape once Freelap agrees to an integration.
