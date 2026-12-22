# intervals.icu API: what is confirmed

Issue #35 asked for every intervals.icu endpoint this codebase calls to be checked against the live
service. This page records what was confirmed, where each answer came from, and what the code got
wrong.

Sources, checked on 2026-12-19:

- **Spec.** The OpenAPI document intervals.icu serves at `https://intervals.icu/api/v1/docs`
  (OpenAPI 3.0.1, "Intervals.icu API v1.0.0").
- **Live.** A real many-to-one sync run through GitHub Actions with a personal API key. It read an
  84-minute Garmin run, wrote 12 intervals, two custom fields and a description block, and read
  them back. That run was rejected once with a 422 before the overlap handling landed.
- **Forum.** The developer's "API Integration Cookbook" and "OAuth support" threads on
  forum.intervals.icu. These are the developer's own posts, but they are not a formal spec.

## Answers

| # | Question | Answer | Source |
| --- | --- | --- | --- |
| R1 | API-key scheme | HTTP Basic, username `API_KEY`, password the key. The code is right; the design doc's `ApiKey API_KEY:<key>` was wrong and is corrected. | spec (`securitySchemes.APIKey`), live |
| R2 | Custom fields | `POST /api/v1/athlete/{id}/custom-item` creates one; `type` is an enum that includes `ACTIVITY_FIELD` and `INTERVAL_FIELD`. Values are set on the activity with `PUT /api/v1/activity/{id}`. Creating a field that already exists was not needed: `ensureCustomFields` lists first. | spec, live |
| R3 | Streams | `GET /api/v1/activity/{id}/streams` returns an **array** of `{ type, name, data, data2, … }`. `time` is elapsed seconds; `velocity_smooth` is m/s. How pauses appear was not checked. | spec, live |
| R4 | OAuth | Authorize at `https://intervals.icu/oauth/authorize`; token at `POST https://intervals.icu/api/oauth/token` as form data. The response carries `access_token`, `token_type`, a **comma-separated** `scope` and `athlete: { id, name }`. **There are no refresh tokens.** Revoke with `DELETE /api/v1/disconnect-app`. See "Wrong assumptions" below. | forum |
| R5 | Webhooks | One POST per batch: `{ "secret": "…", "events": [{ "athlete_id", "type", "timestamp", "activity": {…} }] }`. Activity types are `ACTIVITY_UPLOADED` and `ACTIVITY_ANALYZED` (sent 60 s late so events can be merged). A non-2xx answer is retried with backoff. Activity webhooks are not sent for Strava activities. See "Wrong assumptions" below. | forum |
| R6 | Intervals | `GET|PUT /api/v1/activity/{id}/intervals`; addressed by `start_index`/`end_index` (whole seconds); the name travels as `label`. The `Interval` schema has **no tag or free-form marker field**. `INTERVAL_FIELD` custom items exist but are computed by the athlete's scripts, not written per interval. intervals.icu refuses overlapping intervals with `422 Intervals may not overlap: (a, b) and (c, d)`. | spec, live |
| R7 | Upload | `POST /api/v1/athlete/{id}/activities`, multipart field `file`: FIT, TCX, GPX, or a zip/gz of them. `name`, `description`, `device_name`, `external_id` and `paired_event_id` are query parameters. What happens when an `external_id` is repeated is not documented and still needs a real test (#37). | spec, forum |
| R8 | Rate limits | Not documented in the spec or the forum. None were hit by the live run. The client's backoff on `429` and `Retry-After` stays as written until #37 observes one. | — |
| R9 | Pagination | `GET /api/v1/athlete/{id}/activities` takes `oldest` (required), `newest` and `limit`, and returns newest first. There is no page token, so a range returns everything in it unless `limit` is set. | spec |
| R10 | Calls from a browser | The API answers cross-origin calls from a page on another origin, `Authorization` header and multipart upload included: from `https://maximumtrainer.github.io` on 2026-12-19, `GET /api/v1/athlete/0` and `POST …/activities` with a made-up key, a made-up bearer token, and `POST /api/oauth/token` with a made-up client came back as readable answers (`401`, `500`, `401`, and `404 Client and/or secret not found`), where a host that does not allow it (github.com) failed the fetch outright. The hosted app (#48) needs no proxy. | live |
| R11 | Public clients | An app flagged public on its management page may leave out the client secret if it uses PKCE: S256 only, a 43 to 128 character verifier, the challenge sent to `/oauth/authorize` and the verifier to the token endpoint. A public client must register its exact redirect URIs. The hosted app signs in this way (`src/auth/intervals-icu-sign-in.ts`). Apply for an app at `intervals.icu/oauth/apply`. | forum |
| R12 | Scopes | `scope` takes one `AREA:LEVEL` per area, comma-separated, and `WRITE` implies `READ`. Naming an area twice, as `ACTIVITY:READ,ACTIVITY:WRITE` did, is refused on the authorize page with "duplicate scope activity". The apps ask for `ACTIVITY:WRITE` alone. | live |
| R13 | The athlete record | `GET /api/v1/athlete/{id}` needs `SETTINGS:READ`: an `ACTIVITY:WRITE` token gets `403 {"status":403,"error":"Access denied (SETTINGS:READ scope required)"}`, seen from the hosted app on 2026-12-22. Both web apps take the timezone from the browser instead, and the server web app checks its connection by listing today's activities (#53). The CLI's API key may read the record. | live |

## Wrong assumptions found

- **The design doc's API-key header** (R1). Fixed in the design doc.
- **OAuth tokens never refresh** (R4). `OAuthClient` required a `refresh_token`, read `athlete_id`
  where intervals.icu sends `athlete.id`, and joined scopes with spaces. Fixed under #43: tokens are
  stored without a refresh token or expiry, a rejected token asks the athlete to reconnect, and
  disconnecting calls `DELETE /api/v1/disconnect-app`. Tested against the fake; the live check waits
  on the registered OAuth app (#34).
- **Webhook shape** (R5). The route expected one flat event with `activity_id` and made-up types.
  Fixed under #44: it reads the `events` envelope, acts on `ACTIVITY_ANALYZED` and
  `ACTIVITY_UPLOADED`, and checks the body's `secret` in constant time. The live check waits on #34.
- **Asking for read and write** (R12). Both apps asked for `ACTIVITY:READ,ACTIVITY:WRITE`, which
  the first live sign-in refused as "duplicate scope activity". They now ask for `ACTIVITY:WRITE`,
  and the fake intervals.icu refuses a repeated area the same way.
- **Interval ownership by tag** (#13). There is no field to carry a tag, so ownership stays by name.
  README decision 9 now records this.

## Calls for

- **#13 (C6).** No interval tag field. The issue's R6 fallback applies.
- **S2 (webhook auth).** Compare the body's `secret` to the one configured for the app. Nothing
  else is offered. Done: the route checks both the body secret and the URL path secret.
- **S6 (rate limits).** Nothing published. Keep the current defaults.
