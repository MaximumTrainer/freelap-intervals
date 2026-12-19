import { describe, expect, it } from 'vitest'

import type { DateWindow, FreelapSource } from '~/ingest/freelap-source'
import { AdapterDegradedError } from '~/ingest/freelap-source'
import { MyFreelapApiSource } from '~/ingest/myfreelap/myfreelap-api-source'
import { MyFreelapWebSource } from '~/ingest/myfreelap/myfreelap-web-source'
import { Secret } from '~/security/secret'

import { FakeMyFreelapApi } from '../support/fake-myfreelap-api'
import { csvFixture } from '../support/fixtures'

interface SourceUnderTest {
  /** A source whose backend answers as it should. */
  readonly working: () => FreelapSource
  /** A source whose backend answers with a web page where data should be: a login wall, an outage. */
  readonly servingHtml: () => FreelapSource
  /** A window that holds at least one of the sessions the working backend serves. */
  readonly window: DateWindow
}

/** Every FreelapSource must behave this way, whatever it reads and however it signs in. */
function describeFreelapSourceContract(name: string, sourceUnderTest: SourceUnderTest): void {
  describe(`${name}: a source of Freelap sessions`, () => {
    it('lists the sessions in a window, each with a date and a rep count', async () => {
      const summaries = await sourceUnderTest.working().listSessions(sourceUnderTest.window)

      expect(summaries.length).toBeGreaterThan(0)
      expect(summaries[0]).toMatchObject({ id: expect.any(String), repCount: expect.any(Number) })
      expect(summaries[0]?.startedAt).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}[+-]\d{2}:\d{2}$/)
    })

    it('lists nothing for a window in which nothing was run', async () => {
      expect(await sourceUnderTest.working().listSessions({ from: '1999-01-01', to: '1999-01-31' })).toEqual([])
    })

    it('gives the whole session for a listed one, with as many reps as the list said', async () => {
      const source = sourceUnderTest.working()
      const [summary] = await source.listSessions(sourceUnderTest.window)

      const session = await source.getSession(summary!.id)

      expect(session.sourceId).toBe(`myfreelap-${summary!.id}`)
      expect(session.reps).toHaveLength(summary!.repCount)
      expect(session.startedAt).toBe(summary!.startedAt)
    })

    it('stops and says so when the backend answers with a page instead of data', async () => {
      await expect(sourceUnderTest.servingHtml().listSessions(sourceUnderTest.window))
        .rejects.toBeInstanceOf(AdapterDegradedError)
    })

    it('reports itself unhealthy rather than throwing when the backend has gone wrong', async () => {
      expect(await sourceUnderTest.servingHtml().checkHealth()).toMatchObject({ healthy: false })
    })
  })
}

const aWebSource = (api: FakeMyFreelapApi): FreelapSource =>
  new MyFreelapWebSource({
    credentials: { username: 'dan@example.com', password: new Secret('hunter2') },
    timezone: 'Europe/London',
    baseUrl: 'https://api.myfreelap.test',
    fetch: api.fetch,
  })

describeFreelapSourceContract('the provisional MyFreelap web adapter', {
  working: () => aWebSource(new FakeMyFreelapApi()),
  servingHtml: () => aWebSource(new FakeMyFreelapApi({ serveHtml: true })),
  window: { from: '2026-08-01', to: '2026-08-31' },
})

const anApiSource = (answer: () => Response): FreelapSource =>
  new MyFreelapApiSource({
    access: { accessToken: async () => 'access-1', renew: async () => false },
    timezone: 'Europe/London',
    fetch: async () => answer(),
  })

describeFreelapSourceContract('MyFreelap\'s own workouts API', {
  working: () => anApiSource(() =>
    new Response(csvFixture('myfreelap-api-history.json'), { headers: { 'content-type': 'application/json' } })),
  servingHtml: () => anApiSource(() =>
    new Response('<html><body>Maintenance</body></html>', { headers: { 'content-type': 'text/html' } })),
  window: { from: '2026-12-01', to: '2026-12-31' },
})
