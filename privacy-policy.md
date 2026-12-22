# Privacy policy — the hosted sync app

**Applies to:** the app at
[maximumtrainer.github.io/freelap-intervals/app/](https://maximumtrainer.github.io/freelap-intervals/app/)
· **Last updated:** 20 December 2026

The hosted app moves the sprint workouts you recorded with a Freelap timing system into your own
intervals.icu account. It is a static web page. **There is no server of ours behind it: your data is
processed in your browser and is not stored by us anywhere.** We never receive your workouts, your
keys or your tokens, so we have nothing to keep, sell, share or lose.

The server-run web app that you can host yourself is a different product, with its own database,
and is covered by [PRIVACY.md](PRIVACY.md).

## How your data is processed

Everything happens in your browser tab, when you ask for it:

1. **You link intervals.icu** by signing in with intervals.icu. The page never asks for your API
   key. Signing in asks for one scope only, `ACTIVITY:WRITE`, which lets the page read and update
   your activities.
2. **You bring in your workouts**: with the **Send to freelap-intervals** bookmark, clicked on
   MyFreelap's own page while you are signed in there; by fetching them from MyFreelap; or by
   choosing the workouts file MyFreelap's web app downloads. The bookmark runs on MyFreelap's page,
   in your browser: it uses the sign-in MyFreelap keeps there to read your workouts from MyFreelap,
   then hands only the workouts to this page. Your MyFreelap password and sign-in never reach this
   page. The file is read by the page itself; it is not uploaded anywhere.
3. **The page plans the sync**: it reads your intervals.icu activities to find the recording each
   workout belongs to, and works out the intervals, summary fields and rep table to write.
4. **You sync**: the page writes to the activity you chose, then reads it back and tells you of
   anything that differs from what was intended.

The page sends your data to exactly two places, over TLS, and only when you act:

| Sent to | What | Why |
|---|---|---|
| intervals.icu | Your sign-in token, and the intervals, fields and description block the sync writes | To read your activities and write your workouts to them |
| MyFreelap (`api.prod.freelap.com`) | Your MyFreelap sign-in token | To fetch your own workouts, only if you sign in to MyFreelap from the page. With the bookmark, it is MyFreelap's own page that sends its sign-in to MyFreelap, not this one |

The page reads your computer's timezone to put each workout on the right day; it is not sent
anywhere. Nothing runs in the background. The page never fetches or writes while you are not using it.

## What is not stored, and what your browser keeps

**We store nothing.** No account is created with us, there is no database of ours, and no request
from the page reaches a server we run.

So that you don't have to link your accounts and re-import your workouts on every visit, **your own
browser** keeps, in its local storage (IndexedDB) on your device:

- your intervals.icu link: your athlete id and name, and your sign-in token;
- your MyFreelap sign-in tokens, if you signed in to MyFreelap;
- the workouts you imported (times, splits, distances, timestamps);
- a record of which workout was synced to which intervals.icu activity, so a re-sync updates rather
  than duplicates.

This stays on your device. It is never put in the page's address or written to a log, and we cannot
read it. Anyone who can use your browser profile can, so use the app on a device you trust.

## Deleting it

**Forget me**, at the bottom of the app, deletes everything listed above from your browser at once.
If you signed in with intervals.icu, the page first hands the sign-in back to intervals.icu so the
token stops working. If intervals.icu cannot be reached at that moment, your browser's copy is still
deleted and the page tells you, so you can remove the app from your intervals.icu settings yourself.
Clearing your browser's site data for `maximumtrainer.github.io` has the same local effect.

Anything already written to your intervals.icu activities stays there: it is yours, in your account,
and you can edit or remove it in intervals.icu like any other data.

## Other services involved

- **GitHub Pages** serves the page. Like any web host, GitHub may record the requests your browser
  makes for it, such as your IP address; see
  [GitHub's privacy statement](https://docs.github.com/en/site-policy/privacy-policies/github-general-privacy-statement).
- **Google Fonts** serves the page's fonts, so your browser requests them from Google; see
  [Google's privacy policy](https://policies.google.com/privacy).
- **intervals.icu** and **Freelap** hold the data in your accounts with them, under their own
  policies.

The page uses no cookies, no analytics and no tracking scripts.

## Changes and questions

Changes to this policy are made in this repository, so its history shows every version. Questions go
to [the project's issues](https://github.com/MaximumTrainer/freelap-intervals/issues).
