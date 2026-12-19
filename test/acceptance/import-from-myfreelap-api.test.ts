import { describe, expect, it } from 'vitest'

import { MyFreelapApiSource } from '~/ingest/myfreelap/myfreelap-api-source'

import { csvFixture } from '../support/fixtures'
import { aTestApp } from '../support/test-app'

const historyServedByMyFreelap = (): typeof fetch => async () =>
  new Response(csvFixture('myfreelap-api-history.json'), { headers: { 'content-type': 'application/json' } })

const anAccessToken = { accessToken: async () => 'access-1', renew: async () => false }

describe('importing the athlete\'s recent workouts straight from MyFreelap\'s API', () => {
  it('imports the same sessions as the saved workouts file, from the workouts inside the window', async () => {
    const { app } = aTestApp()
    const fromTheFile = await aTestApp().app.importMyFreelapWorkouts(csvFixture('myfreelap-api-history.json'))
    const source = new MyFreelapApiSource({
      access: anAccessToken,
      timezone: 'Europe/London',
      fetch: historyServedByMyFreelap(),
    })

    const imported = await app.importFrom(source, { from: '2026-11-22', to: '2026-12-19' })

    expect(imported).toEqual(fromTheFile.filter((session) => session.startedAt >= '2026-11-22'))
    expect(await app.importedSessions()).toEqual(imported)
  })
})
