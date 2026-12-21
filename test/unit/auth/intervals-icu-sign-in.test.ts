import { createHash } from 'node:crypto'

import { describe, expect, it } from 'vitest'

import { IntervalsIcuSignIn, IntervalsIcuSignInError } from '~/auth/intervals-icu-sign-in'

const aTokenEndpoint = (answer: unknown = {
  token_type: 'Bearer',
  access_token: 'access-1',
  scope: 'ACTIVITY:READ,ACTIVITY:WRITE',
  athlete: { id: 'i1234', name: 'Test Athlete' },
}, status = 200) => {
  const posted: Array<{ url: string; form: Record<string, string> }> = []
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const request = new Request(input, init)
    posted.push({ url: request.url, form: Object.fromEntries(new URLSearchParams(await request.text())) })

    return Response.json(answer, { status })
  }

  return { posted, fetch }
}

const aSignIn = (fetch: typeof globalThis.fetch = aTokenEndpoint().fetch) =>
  new IntervalsIcuSignIn({
    clientId: 'pages-icu-client',
    authorizeUrl: 'https://intervals.icu/oauth/authorize',
    tokenUrl: 'https://intervals.icu/api/oauth/token',
    redirectUri: 'https://maximumtrainer.github.io/freelap-intervals/app/',
    disconnectUrl: 'https://intervals.icu/api/v1/disconnect-app',
    fetch,
  })

describe('signing in to intervals.icu from the athlete\'s browser, as a public client with PKCE', () => {
  it('asks for reading and writing activities, and nothing more, with an S256 challenge', async () => {
    const { url, pending } = await aSignIn().begin()

    const sent = new URL(url)
    expect(`${sent.origin}${sent.pathname}`).toBe('https://intervals.icu/oauth/authorize')
    expect(Object.fromEntries(sent.searchParams)).toEqual({
      response_type: 'code',
      client_id: 'pages-icu-client',
      redirect_uri: 'https://maximumtrainer.github.io/freelap-intervals/app/',
      scope: 'ACTIVITY:READ,ACTIVITY:WRITE',
      state: pending.state,
      code_challenge: createHash('sha256').update(pending.verifier).digest('base64url'),
      code_challenge_method: 'S256',
    })
  })

  it('exchanges the code with its verifier and no secret, and learns who signed in', async () => {
    const endpoint = aTokenEndpoint()

    const signedIn = await aSignIn(endpoint.fetch).complete('code-1', 'the-verifier')

    expect(endpoint.posted).toEqual([{
      url: 'https://intervals.icu/api/oauth/token',
      form: {
        grant_type: 'authorization_code',
        code: 'code-1',
        code_verifier: 'the-verifier',
        client_id: 'pages-icu-client',
        redirect_uri: 'https://maximumtrainer.github.io/freelap-intervals/app/',
      },
    }])
    expect(signedIn).toEqual({ accessToken: 'access-1', athleteId: 'i1234', athleteName: 'Test Athlete' })
  })

  it('withdraws the app\'s access with the athlete\'s own token when they ask to be forgotten', async () => {
    const withdrawn: Array<{ method: string; url: string; authorization: string | null }> = []
    const signIn = aSignIn(async (input, init) => {
      const request = new Request(input, init)
      withdrawn.push({ method: request.method, url: request.url, authorization: request.headers.get('authorization') })
      return Response.json({})
    })

    await signIn.withdraw('access-1')

    expect(withdrawn).toEqual([{
      method: 'DELETE',
      url: 'https://intervals.icu/api/v1/disconnect-app',
      authorization: 'Bearer access-1',
    }])
  })

  it('says what intervals.icu answered when it refuses the code', async () => {
    const refusing = aTokenEndpoint({ status: 404, error: 'Client and/or secret not found' }, 404)

    await expect(aSignIn(refusing.fetch).complete('code-1', 'the-verifier')).rejects.toThrow(
      new IntervalsIcuSignInError(
        'intervals.icu refused the sign-in (404 Client and/or secret not found). Sign in with intervals.icu again.',
      ),
    )
  })
})
