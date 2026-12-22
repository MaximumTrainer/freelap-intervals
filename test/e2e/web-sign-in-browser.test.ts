import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { Browser } from 'playwright'

import { FakeIntervalsIcuServer } from '../support/fake-intervals-icu-server'
import { aFreshPage, aHeadlessBrowser } from '../support/pages-site'
import type { RunningWebApp } from '../support/test-web-app'
import { startTestWebApp } from '../support/test-web-app'

describe('signing in to the web app from a real browser', () => {
  let browser: Browser
  let icu: FakeIntervalsIcuServer
  let web: RunningWebApp

  beforeAll(async () => {
    browser = await aHeadlessBrowser()
    icu = await FakeIntervalsIcuServer.start()
    web = await startTestWebApp({ icu })
  })

  afterAll(async () => {
    await browser.close()
    await web.close()
    await icu.stop()
  })

  it('tells the app the timezone the browser is set to', async () => {
    const page = await aFreshPage(browser, 'America/New_York')
    await page.goto(`${web.baseUrl}/sign-in`)

    await page.getByLabel('Email').fill('athlete@example.com')
    await page.getByRole('button', { name: 'Sign in' }).click()
    await page.getByRole('heading', { name: 'Connections' }).waitFor()

    const { rows } = await web.database.query('select email, timezone from users')
    expect(rows).toEqual([{ email: 'athlete@example.com', timezone: 'America/New_York' }])
  })
})
