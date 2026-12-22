# Privacy policy — Freelap → intervals.icu Sprint Sync

**Last updated:** 29 August 2026 · **Contact:** privacy@example.com *(replace before launch)*

This app takes sprint sessions you recorded with a Freelap timing system and writes them into your
own intervals.icu account. It exists to move your data from one place you control to another.

## The hosted app

The app at maximumtrainer.github.io/freelap-intervals/app/ has a policy of its own,
[privacy-policy.md](privacy-policy.md). In short, it is a static page: there is no server of
ours behind it, and we receive nothing from it. Your intervals.icu sign-in (the page takes no API
key), your MyFreelap tokens, the workouts you import and the record of what was synced where are kept in your
browser's own storage (IndexedDB) and sent only to intervals.icu and MyFreelap, over TLS, when you
act. They never go into the page's address or a log. Signing in with intervals.icu asks for the
same single scope as below, `ACTIVITY:WRITE`. The **Send to freelap-intervals** bookmark runs on
MyFreelap's own page, uses the sign-in MyFreelap keeps there to read your workouts from MyFreelap,
and hands only the workouts to the hosted app; your MyFreelap password and sign-in stay on
MyFreelap's page. **Forget me** deletes all of it
from that browser at once, and first hands a sign-in back to intervals.icu. The page loads its web fonts from Google Fonts, as the website does.

The rest of this policy is about the server-run web app, for whoever operates one.

## What we hold, and why

| Data | Why we have it | How long we keep it |
|---|---|---|
| Your email address | To sign you in and tie your data to you | Until you delete your account |
| Your browser's timezone, sent when you sign in | To put each session on the right day | Until you delete your account |
| Your intervals.icu access token | To write sessions to your account, and only when you ask | Until you disconnect or delete your account |
| Your MyFreelap email and password (optional) | To fetch your sessions on your behalf. Only if you choose to store them; CSV upload works without them | Until you disconnect — deletion is immediate |
| Sprint sessions you import (times, splits, distances, timestamps) | To match them to an activity, write them, and verify what was written | Until you delete the session or your account |
| A record of which session was written to which activity | So a re-sync updates rather than duplicates, and so we can tell you when something has drifted | Until you delete your account |
| An audit record of every write we make to intervals.icu | So you and we can see exactly what this app did on your behalf | Kept after account deletion, with you no longer named |

We do not sell your data, share it with advertisers, or use it to train anything. No analytics or
tracking scripts are served.

## How credentials are protected

- Every credential is encrypted before it reaches the database, with a key of its own that is in
  turn encrypted by a master key held by a key management service. The database never sees a
  password or token in the clear.
- Credentials are never written to logs, and are redacted if an object holding one is printed.
- Master keys can be rotated without you re-entering anything.
- All traffic to intervals.icu and MyFreelap uses TLS.

## What we ask intervals.icu for

One OAuth scope only: `ACTIVITY:WRITE`, to find the activity your session belongs to and to add
intervals, summary fields and a description block to it. intervals.icu treats writing an area as
including reading it, and refuses a request that names the same area twice. We do not ask for
access to your calendar, wellness, or anything else. The exact scopes are shown before you connect.

## MyFreelap

MyFreelap publishes no official API. If you choose to store your MyFreelap login, this app signs in
as you to read your own sessions — nothing else. This is unofficial: it may stop working at any
time, and if it does the app tells you and falls back to CSV upload. Fetching happens only when you
ask; there is no background polling. You can delete your stored login at any moment, and it is
deleted immediately rather than marked deleted.

## Data retention

Finished background work is deleted after 7 days (30 days if it failed). Expired sign-in sessions
are deleted after 30 days. Abandoned OAuth authorization states are deleted after 1 hour. The audit
log is kept for 2 years — longer than everything else, so we can answer questions about what the
app did on your behalf. These windows run nightly and can be configured by the operator.

## Your control

- **Disconnect** either account at any time. The stored credentials are deleted, not deactivated.
- **Delete your account** from the connections panel. Your sessions, sync history, verification
  history and credentials are removed. The audit record of past writes is kept without your
  identity, so we can answer questions about what the app did.
- Anything already written to your intervals.icu account stays there. It is yours, in your account,
  and deleting your account here does not touch it.

## Changes

If this policy changes in a way that affects what we do with your data, you will be asked to review
it before the change takes effect.
