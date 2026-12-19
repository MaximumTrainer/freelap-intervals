import { describe, expect, it } from 'vitest'

import { AdapterDegradedError } from '~/ingest/freelap-source'
import { MyFreelapApiSource } from '~/ingest/myfreelap/myfreelap-api-source'
import type { MyFreelapAccess } from '~/ingest/myfreelap/myfreelap-api-source'

import { csvFixture } from '../../support/fixtures'

const december = { from: '2026-12-01', to: '2026-12-31' }

interface Seen {
  readonly url: string
  readonly authorization: string | null
}

const aMyFreelap = (statuses: number[] = []) => {
  const seen: Seen[] = []
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const request = new Request(input, init)
    seen.push({ url: request.url, authorization: request.headers.get('authorization') })
    const status = statuses.shift() ?? 200
    if (status !== 200) return new Response('{"error":"unauthorized"}', { status, headers: { 'content-type': 'application/json' } })

    return new Response(csvFixture('myfreelap-api-history.json'), { headers: { 'content-type': 'application/json' } })
  }

  return { seen, fetch }
}

const tokensInTurn = (...tokens: string[]): MyFreelapAccess & { renewals: number } => {
  const access = {
    renewals: 0,
    accessToken: async () => tokens[access.renewals] ?? 'none',
    renew: async () => {
      access.renewals += 1
      return access.renewals < tokens.length
    },
  }

  return access
}

describe('reading workouts from MyFreelap\'s own API', () => {
  it('asks once for every workout, with the athlete\'s bearer token, from MyFreelap\'s production host', async () => {
    const myfreelap = aMyFreelap()
    const source = new MyFreelapApiSource({ access: tokensInTurn('access-1'), timezone: 'Europe/London', fetch: myfreelap.fetch })

    await source.listSessions(december)
    await source.getSession('b104b0e7-1e9f-4ee7-a2c0-0d8fb58cb105')

    expect(myfreelap.seen).toEqual([{
      url: 'https://api.prod.freelap.com/v1/workouts?modifiedSince=1970-01-01T00%3A00%3A00.000Z',
      authorization: 'Bearer access-1',
    }])
  })

  it('summarises the workouts of the window as the app lists them', async () => {
    const source = new MyFreelapApiSource({
      access: tokensInTurn('access-1'),
      timezone: 'Europe/London',
      fetch: aMyFreelap().fetch,
    })

    expect(await source.listSessions({ from: '2026-12-19', to: '2026-12-19' })).toEqual([
      {
        id: '3c84f99c-ea24-4019-9edd-2bbc8aa8ae34',
        startedAt: '2026-12-19T10:14:21+00:00',
        exerciseName: 'Workout - 19/12/2026',
        athleteRef: 'ATH',
        repCount: 5,
        bestS: 4.95,
      },
      {
        id: '4f8f6076-a176-44c3-b04e-cf89c8860686',
        startedAt: '2026-12-19T10:28:43+00:00',
        exerciseName: 'Workout - 19/12/2026 n2',
        athleteRef: 'ATH',
        repCount: 2,
        bestS: 9.48,
      },
      {
        id: 'b104b0e7-1e9f-4ee7-a2c0-0d8fb58cb105',
        startedAt: '2026-12-19T10:55:29+00:00',
        exerciseName: 'Workout - 19/12/2026 n3',
        athleteRef: 'ATH',
        repCount: 5,
        bestS: 8,
      },
    ])
  })

  it('renews a rejected token once and asks again', async () => {
    const myfreelap = aMyFreelap([401])
    const access = tokensInTurn('access-1', 'access-2')
    const source = new MyFreelapApiSource({ access, timezone: 'Europe/London', fetch: myfreelap.fetch })

    await source.listSessions(december)

    expect(myfreelap.seen.map((call) => call.authorization)).toEqual(['Bearer access-1', 'Bearer access-2'])
  })

  it('asks the athlete to link MyFreelap again when the token cannot be renewed', async () => {
    const source = new MyFreelapApiSource({
      access: tokensInTurn('access-1'),
      timezone: 'Europe/London',
      fetch: aMyFreelap([401]).fetch,
    })

    await expect(source.listSessions(december)).rejects.toThrow(
      new AdapterDegradedError('MyFreelap API', 'MyFreelap no longer accepts this sign-in; link MyFreelap again'),
    )
  })

  it('names a session it was asked for that MyFreelap does not hold', async () => {
    const source = new MyFreelapApiSource({ access: tokensInTurn('access-1'), timezone: 'Europe/London', fetch: aMyFreelap().fetch })

    await expect(source.getSession('no-such-workout')).rejects.toThrow('MyFreelap holds no timed workout no-such-workout')
  })
})
