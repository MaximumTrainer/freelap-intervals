import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { Browser, Page } from 'playwright'

import { FakeIntervalsIcuServer } from '../support/fake-intervals-icu-server'
import { FakeMyFreelapServer } from '../support/fake-myfreelap-server'
import { csvFixture } from '../support/fixtures'
import { aFreshPage, aHeadlessBrowser, aPagesSite } from '../support/pages-site'
import type { PagesSite } from '../support/pages-site'
import { aSprintRecording } from '../support/streams'

/**
 * The hosted app, built exactly as `npm run build:pages` builds it, served as static files and
 * driven in a real headless Chromium. Nothing of ours runs on a server: the page talks straight
 * to a fake intervals.icu and a fake MyFreelap, over real sockets, in their own wire shapes.
 */
describe('syncing from the GitHub Pages app, in a browser, with nothing of ours on a server', () => {
  let icu: FakeIntervalsIcuServer
  let myfreelap: FakeMyFreelapServer
  let site: PagesSite
  let browser: Browser
  let page: Page
  let consoleErrors: string[]

  beforeAll(async () => {
    browser = await aHeadlessBrowser()
  })

  afterAll(async () => {
    await browser.close()
  })

  beforeEach(async () => {
    icu = await FakeIntervalsIcuServer.start()
    myfreelap = await FakeMyFreelapServer.start({ workouts: csvFixture('myfreelap-api-history.json') })
    site = await aPagesSite({ icu, myfreelap })
    page = await aFreshPage(browser)
    consoleErrors = []
    page.on('console', (message) => {
      if (message.type() === 'error') consoleErrors.push(message.text())
    })
    page.on('pageerror', (error) => consoleErrors.push(error.message))
    await page.clock.setFixedTime(new Date('2026-12-19T12:00:00Z'))
  })

  afterEach(async () => {
    await page.context().close()
    await site.stop()
    await myfreelap.stop()
    await icu.stop()
  })

  const linkIntervalsIcu = async (): Promise<void> => {
    await page.click('#sign-in-icu')
    await page.waitForSelector('#icu-status:has-text("Linked to intervals.icu")')
  }

  const linkMyFreelap = async (): Promise<void> => {
    await page.click('#link-myfreelap')
    await page.waitForSelector('#myfreelap-status:has-text("Linked to MyFreelap")')
  }

  const workoutRows = async (): Promise<string[]> =>
    page.$$eval('#workouts tbody tr', (rows) => rows.map((row) =>
      [...row.querySelectorAll('td')].map((cell) => (cell.textContent ?? '').trim()).filter(Boolean).join(' ')))

  const selectThisMorning = async (): Promise<void> => {
    for (const name of ['Workout - 19/12/2026', 'Workout - 19/12/2026 n2', 'Workout - 19/12/2026 n3']) {
      await page.check(`#workouts tr[data-name="${name}"] input[type=checkbox]`)
    }
  }

  it('loads with no console errors and nothing linked', async () => {
    await page.goto(site.appUrl)

    expect(await page.textContent('#icu-status')).toContain('Not linked')
    expect(await page.textContent('#myfreelap-status')).toContain('Not linked')
    expect(consoleErrors).toEqual([])
  })

  it('links both accounts and lists the athlete\'s recent workouts with their dates and rep counts', async () => {
    await page.goto(site.appUrl)

    await linkIntervalsIcu()
    await linkMyFreelap()
    await page.click('#fetch-workouts')
    await page.waitForSelector('#workouts tbody tr')

    expect(await page.textContent('#icu-status')).toContain('Linked to intervals.icu as Test Athlete')
    expect(icu.pkceExchanges).toBe(1)
    expect(await workoutRows()).toEqual(expect.arrayContaining([
      '2026-12-19 10:55 Workout - 19/12/2026 n3 · 60m 5 reps',
      '2026-12-19 10:28 Workout - 19/12/2026 n2 · 60m 2 reps',
      '2026-12-19 10:14 Workout - 19/12/2026 · 30m 5 reps',
    ]))
    expect(myfreelap.authorizedWithPkce).toBe(true)
    expect(consoleErrors).toEqual([])
  })

  it('plans, syncs three workouts onto one recording, verifies them and takes them off again', async () => {
    const morning = icu.icu.givenActivity(aTrackMorning(), itsRecording())
    await page.goto(site.appUrl)
    await linkIntervalsIcu()
    await linkMyFreelap()
    await page.click('#fetch-workouts')
    await page.waitForSelector('#workouts tbody tr')

    await selectThisMorning()
    await page.click('#plan')
    await page.waitForSelector('#plan-result .recommendation')

    const plan = await page.textContent('#plan-result')
    expect(plan).toContain(`Recommended: attach to ${morning.id}`)
    expect(plan).toMatch(new RegExp(`${morning.id} {2}2026-12-19T09:37:07 {2}Speed Endurance .* score \\d+`))
    expect(await page.$$eval('#plan-result .placement li', (items) => items.length)).toBe(12)

    await page.click('#sync')
    await page.waitForSelector('#sync-result:has-text("Verification")')

    expect(await page.textContent('#sync-result')).toContain(`Wrote 12 reps from 3 sessions to activity ${morning.id}`)
    expect(await page.textContent('#sync-result')).toContain('Verification: pass')
    expect(icu.icu.intervalsOf(morning.id)).toHaveLength(12)

    await page.click('#unsync')
    await page.waitForSelector('#sync-result:has-text("Removed")')

    expect(await page.textContent('#sync-result')).toContain(
      `Removed 12 Freelap intervals and the Freelap block from activity ${morning.id}`,
    )
    expect(icu.icu.intervalsOf(morning.id)).toEqual([])
    expect(icu.icu.activity(morning.id).description).toBe('Warmup, block starts, flying 20s, 5×60m.')
    expect(consoleErrors).toEqual([])
  })

  it('links intervals.icu only by signing in with intervals.icu, never by an API key', async () => {
    await page.goto(site.appUrl)

    await linkIntervalsIcu()

    expect(await page.textContent('#icu-status')).toContain('Linked to intervals.icu as Test Athlete')
    expect(icu.pkceExchanges).toBe(1)
    expect(await page.$$('#icu-api-key, #icu-athlete-id, #icu-api-key-form')).toEqual([])
  })

  it('brings the workouts in from MyFreelap\'s own page, signed in there, with no MyFreelap sign-in here', async () => {
    await page.goto(site.appUrl)
    await linkIntervalsIcu()
    const bookmarklet = await page.getAttribute('#myfreelap-passthrough', 'href') ?? ''
    const freelapsOwnPage = await page.context().newPage()
    await freelapsOwnPage.goto(myfreelap.appUrl)
    await myfreelap.signInOnItsOwnPage(freelapsOwnPage)

    const [app] = await Promise.all([
      page.context().waitForEvent('page'),
      freelapsOwnPage.evaluate(decodeURIComponent(bookmarklet.replace(/^javascript:/, ''))),
    ])
    await app.waitForSelector('#workouts tbody tr')

    expect(await app.$$eval('#workouts tbody tr', (rows) => rows.length)).toBe(12)
    expect(await app.textContent('#myfreelap-status')).toContain('Not linked')
    expect(myfreelap.workoutRequests).toEqual(['?modifiedSince=1970-01-01T00%3A00%3A00.000Z'])
    expect(myfreelap.authorizedWithPkce).toBe(false)
  })

  it('says to drag the bookmark, rather than running it, when the athlete clicks it on this page', async () => {
    await page.goto(site.appUrl)
    await linkIntervalsIcu()
    const opened: string[] = []
    page.on('popup', (popup) => opened.push(popup.url()))
    page.on('dialog', (dialog) => { void dialog.dismiss() })

    await page.click('#myfreelap-passthrough')
    await page.waitForSelector('#message:visible')

    expect(await page.textContent('#message')).toBe(
      'That is a bookmark, not a button for this page. Drag it to your bookmarks bar (Ctrl+Shift+B shows the bar), '
      + 'then click it there while you are on app.freelap.com, signed in.',
    )
    expect(opened).toEqual([])
  })

  it('reads nothing when the bookmark is clicked on a page that is not MyFreelap\'s', async () => {
    await page.goto(site.appUrl)
    await page.waitForSelector('#myfreelap-passthrough[href^="javascript:"]')
    const bookmarklet = await page.getAttribute('#myfreelap-passthrough', 'href') ?? ''
    const anotherPage = await page.context().newPage()
    await anotherPage.goto(site.siteUrl)
    const opened: string[] = []
    const said: string[] = []
    anotherPage.on('popup', (popup) => opened.push(popup.url()))
    anotherPage.on('dialog', (dialog) => {
      said.push(dialog.message())
      void dialog.dismiss()
    })

    await anotherPage.evaluate(decodeURIComponent(bookmarklet.replace(/^javascript:/, '')))

    expect(said).toEqual([
      `This bookmark works on MyFreelap's own page. Open ${new URL(myfreelap.appUrl).origin}, sign in, `
      + 'then click it there.',
    ])
    expect(opened).toEqual([])
  })

  it('takes workouts only from MyFreelap\'s own page, not from any other page that opened it', async () => {
    const strangersPage = await page.context().newPage()
    await strangersPage.goto(site.siteUrl)

    const [app] = await Promise.all([
      page.context().waitForEvent('page'),
      strangersPage.evaluate(`(() => {
        const app = window.open(${JSON.stringify(site.appUrl)})
        addEventListener('message', () => app.postMessage(
          { type: 'freelap-intervals/myfreelap-workouts', workouts: '{"created":[],"updated":[],"all":[]}' }, '*'))
      })()`),
    ])
    await app.waitForLoadState('load')

    expect(await app.$$('#workouts tbody tr')).toEqual([])
    expect(await app.isHidden('#message')).toBe(true)
  })

  it('reads a saved MyFreelap workouts file dropped on the page, without a MyFreelap sign-in', async () => {
    await page.goto(site.appUrl)
    await linkIntervalsIcu()

    await page.setInputFiles('#workouts-file', {
      name: 'myfreelap-workouts.json',
      mimeType: 'application/json',
      buffer: Buffer.from(csvFixture('myfreelap-api-history.json')),
    })
    await page.waitForSelector('#workouts tbody tr')

    expect(await workoutRows()).toHaveLength(12)
    expect(await page.textContent('#myfreelap-status')).toContain('Not linked')
  })

  it('forgets every token, key and session when the athlete asks it to', async () => {
    await page.goto(site.appUrl)
    await linkIntervalsIcu()
    await linkMyFreelap()
    await page.click('#fetch-workouts')
    await page.waitForSelector('#workouts tbody tr')

    await page.click('#forget-me')
    await page.waitForSelector('#icu-status:has-text("Not linked")')

    expect(await page.evaluate(async () => ({
      databases: (await indexedDB.databases()).map((database) => database.name),
      local: localStorage.length,
      session: sessionStorage.length,
      cookies: document.cookie,
    }))).toEqual({ databases: [], local: 0, session: 0, cookies: '' })
    expect(icu.appsDisconnected).toBe(1)
    await page.reload()
    expect(await page.textContent('#icu-status')).toContain('Not linked')
    expect(await workoutRows()).toEqual([])
  })
})

/** The watch recording of the morning of 19/12, as `test/acceptance/many-to-one-sync.test.ts` has it. */
const aTrackMorning = () => ({
  start_date_local: '2026-12-19T09:37:07',
  type: 'Run',
  name: 'Speed Endurance — 5×60m @ 90–95%',
  moving_time: 1920,
  description: 'Warmup, block starts, flying 20s, 5×60m.',
})

const itsRecording = () =>
  aSprintRecording({
    durationS: 5100,
    sprints: [
      ...[952, 1210, 1473, 1722, 1969, 2216].map((atS) => ({ atS, lastingS: 6 })),
      ...[2462, 2756, 3022].map((atS) => ({ atS, lastingS: 10 })),
      ...[3349, 3554, 3929, 4306, 4679].map((atS) => ({ atS, lastingS: 9 })),
    ],
  })
