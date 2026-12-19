import { createHash } from 'node:crypto'

import { describe, expect, it } from 'vitest'

import { MyFreelapAuthorization, MyFreelapSignInError } from '~/auth/myfreelap-authorization'

const aTokenEndpoint = (answer: unknown = {
  access_token: 'access-1',
  refresh_token: 'refresh-1',
  token_type: 'Bearer',
  expires_in: 3600,
}, status = 200) => {
  const posted: Array<{ url: string; form: Record<string, string>; contentType: string | null }> = []
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const request = new Request(input, init)
    posted.push({
      url: request.url,
      form: Object.fromEntries(new URLSearchParams(await request.text())),
      contentType: request.headers.get('content-type'),
    })

    return new Response(JSON.stringify(answer), { status, headers: { 'content-type': 'application/json' } })
  }

  return { posted, fetch }
}

const anAuthorization = (fetch: typeof globalThis.fetch = aTokenEndpoint().fetch) =>
  new MyFreelapAuthorization({
    clientId: 'pages-client',
    authorizeUrl: 'https://auth.freelap.test/oauth2/authorize',
    tokenUrl: 'https://api.freelap.test/oauth2/token',
    redirectUri: 'https://maximumtrainer.github.io/freelap-intervals/app/',
    fetch,
    now: () => new Date('2026-12-19T12:00:00Z'),
  })

describe('signing in to MyFreelap from the athlete\'s browser, with PKCE and no client secret', () => {
  it('sends the athlete to MyFreelap with an S256 challenge of a verifier it keeps to itself', async () => {
    const { url, pending } = await anAuthorization().begin()

    const sent = new URL(url)
    expect(`${sent.origin}${sent.pathname}`).toBe('https://auth.freelap.test/oauth2/authorize')
    expect(Object.fromEntries(sent.searchParams)).toEqual({
      response_type: 'code',
      client_id: 'pages-client',
      redirect_uri: 'https://maximumtrainer.github.io/freelap-intervals/app/',
      state: pending.state,
      code_challenge: createHash('sha256').update(pending.verifier).digest('base64url'),
      code_challenge_method: 'S256',
    })
    expect(pending.verifier).toMatch(/^[A-Za-z0-9_-]{43,128}$/)
    expect(pending.state).toMatch(/^[A-Za-z0-9_-]{22,}$/)
  })

  it('never begins two sign-ins with the same verifier or state', async () => {
    const authorization = anAuthorization()

    const [first, second] = await Promise.all([authorization.begin(), authorization.begin()])

    expect(first.pending.verifier).not.toBe(second.pending.verifier)
    expect(first.pending.state).not.toBe(second.pending.state)
  })

  it('exchanges the code for tokens with the verifier, as a public client', async () => {
    const endpoint = aTokenEndpoint()

    const tokens = await anAuthorization(endpoint.fetch).complete('code-1', 'the-verifier')

    expect(endpoint.posted).toEqual([{
      url: 'https://api.freelap.test/oauth2/token',
      contentType: 'application/x-www-form-urlencoded;charset=UTF-8',
      form: {
        grant_type: 'authorization_code',
        code: 'code-1',
        code_verifier: 'the-verifier',
        client_id: 'pages-client',
        redirect_uri: 'https://maximumtrainer.github.io/freelap-intervals/app/',
      },
    }])
    expect(tokens).toEqual({
      accessToken: 'access-1',
      refreshToken: 'refresh-1',
      expiresAt: '2026-12-19T13:00:00.000Z',
    })
  })

  it('renews with the refresh token, keeping the old one when MyFreelap sends no new one', async () => {
    const endpoint = aTokenEndpoint({ access_token: 'access-2', token_type: 'Bearer' })

    const tokens = await anAuthorization(endpoint.fetch).refresh('refresh-1')

    expect(endpoint.posted[0]?.form).toEqual({
      grant_type: 'refresh_token',
      refresh_token: 'refresh-1',
      client_id: 'pages-client',
    })
    expect(tokens).toEqual({ accessToken: 'access-2', refreshToken: 'refresh-1', expiresAt: null })
  })

  it('says what MyFreelap answered when it refuses the code', async () => {
    const refusing = aTokenEndpoint({ error: 'invalid_grant' }, 400)

    await expect(anAuthorization(refusing.fetch).complete('stale-code', 'the-verifier')).rejects.toThrow(
      new MyFreelapSignInError('MyFreelap refused the sign-in (400 invalid_grant). Link MyFreelap again.'),
    )
  })
})
