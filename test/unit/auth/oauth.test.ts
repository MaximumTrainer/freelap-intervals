import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { OAuthClient, ReconnectRequiredError } from '~/auth/oauth-client'
import { OAuthCredentialSource } from '~/auth/oauth-credential-source'
import { PgOAuthStateStore } from '~/auth/oauth-state-store'
import { ConnectionStore } from '~/security/connection-store'
import { EnvelopeCipher } from '~/security/envelope-cipher'
import { LocalKeyManagementService } from '~/security/local-kms'
import { Secret } from '~/security/secret'

import { StubFetch } from '../../support/stub-fetch'
import type { TestDatabase } from '../../support/test-database'
import { aTestDatabase } from '../../support/test-database'

const anOAuthClient = (http: StubFetch): OAuthClient =>
  new OAuthClient({
    clientId: 'freelap-sync',
    clientSecret: 'client-secret',
    redirectUri: 'https://sync.example/oauth/callback',
    fetch: http.fetch,
  })

describe('OAuthClient', () => {
  it('sends the athlete to intervals.icu with the minimum scopes, comma-separated, and a CSRF state', () => {
    const url = new URL(anOAuthClient(new StubFetch()).authorizeUrl('state-123'))

    expect(url.origin + url.pathname).toBe('https://intervals.icu/oauth/authorize')
    expect(Object.fromEntries(url.searchParams)).toEqual({
      client_id: 'freelap-sync',
      redirect_uri: 'https://sync.example/oauth/callback',
      response_type: 'code',
      scope: 'ACTIVITY:READ,ACTIVITY:WRITE',
      state: 'state-123',
    })
  })

  it('exchanges the returned code for an access token that never expires, and the athlete it belongs to', async () => {
    const http = new StubFetch().respondWith({
      status: 200,
      body: {
        token_type: 'Bearer',
        access_token: 'access-1',
        scope: 'ACTIVITY:READ,ACTIVITY:WRITE',
        athlete: { id: 'i999', name: 'Test Athlete' },
      },
    })

    const tokens = await anOAuthClient(http).exchangeCode('auth-code')

    expect(http.lastRequest()).toMatchObject({ method: 'POST', url: 'https://intervals.icu/api/oauth/token' })
    expect(new URLSearchParams(String(http.lastRequest().body)).get('grant_type')).toBe('authorization_code')
    expect(tokens).toEqual({
      accessToken: new Secret('access-1'),
      athleteId: 'i999',
      scopes: ['ACTIVITY:READ', 'ACTIVITY:WRITE'],
    })
  })

  it('asks the athlete to connect again when the code is refused', async () => {
    const http = new StubFetch().respondWith({ status: 400, body: { error: 'invalid_grant' } })

    await expect(anOAuthClient(http).exchangeCode('stale')).rejects.toBeInstanceOf(ReconnectRequiredError)
  })

  it('withdraws the app\'s access on the athlete\'s behalf', async () => {
    const http = new StubFetch().respondWith({ status: 200, body: {} })

    await anOAuthClient(http).revoke(new Secret('access-1'))

    expect(http.lastRequest()).toMatchObject({
      method: 'DELETE',
      url: 'https://intervals.icu/api/v1/disconnect-app',
      headers: { authorization: 'Bearer access-1' },
    })
  })
})

describe('PgOAuthStateStore', () => {
  let database: TestDatabase
  let userId: string
  let states: PgOAuthStateStore

  beforeEach(async () => {
    database = await aTestDatabase()
    userId = await database.givenUser('athlete@example.com')
    states = new PgOAuthStateStore(database)
  })

  afterEach(async () => {
    await database.close()
  })

  it('issues an unguessable state and remembers where to return the athlete', async () => {
    const state = await states.issue(userId, '/sessions')

    expect(state).toMatch(/^[A-Za-z0-9_-]{32,}$/)
    expect(await states.consume(state)).toEqual({ userId, redirectUri: '/sessions' })
  })

  it('lets a state be used exactly once', async () => {
    const state = await states.issue(userId, '/sessions')
    await states.consume(state)

    expect(await states.consume(state)).toBeNull()
  })

  it('rejects a state it never issued', async () => {
    expect(await states.consume('made-up')).toBeNull()
  })

  it('rejects a state older than the configured TTL', async () => {
    let clock = new Date('2026-08-29T12:00:00Z')
    const timedStates = new PgOAuthStateStore(database, {
      now: () => clock,
      ttlMs: 10 * 60 * 1000,
    })

    const state = await timedStates.issue(userId, '/sessions')

    clock = new Date('2026-08-29T12:11:00Z')
    expect(await timedStates.consume(state)).toBeNull()
  })

  it('accepts a state just inside the TTL boundary', async () => {
    let clock = new Date('2026-08-29T12:00:00Z')
    const timedStates = new PgOAuthStateStore(database, {
      now: () => clock,
      ttlMs: 10 * 60 * 1000,
    })

    const state = await timedStates.issue(userId, '/sessions')

    clock = new Date('2026-08-29T12:09:00Z')
    expect(await timedStates.consume(state)).toEqual({ userId, redirectUri: '/sessions' })
  })
})

describe('OAuthCredentialSource', () => {
  let database: TestDatabase
  let userId: string
  let connections: ConnectionStore

  const storedTokens = () => ({ accessToken: new Secret('access-1'), athleteId: 'i999', scopes: ['ACTIVITY:READ'] })

  beforeEach(async () => {
    database = await aTestDatabase()
    userId = await database.givenUser('athlete@example.com')
    connections = new ConnectionStore(database, new EnvelopeCipher(LocalKeyManagementService.forTesting()))
  })

  afterEach(async () => {
    await database.close()
  })

  const aCredentialSource = (): OAuthCredentialSource => new OAuthCredentialSource({ userId, connections })

  it('offers the stored access token as a bearer credential', async () => {
    await connections.saveIntervalsIcu(userId, storedTokens())

    expect(await aCredentialSource().current()).toEqual({ kind: 'oauth', accessToken: 'access-1' })
  })

  it('asks the athlete to reconnect when a call is rejected, since there is nothing to refresh', async () => {
    await connections.saveIntervalsIcu(userId, storedTokens())

    await expect(aCredentialSource().refresh()).rejects.toBeInstanceOf(ReconnectRequiredError)
    expect(await connections.findIntervalsIcu(userId)).toMatchObject({ status: 'needs_reconnect' })
  })

  it('asks an athlete who never connected to connect', async () => {
    await expect(aCredentialSource().current()).rejects.toBeInstanceOf(ReconnectRequiredError)
  })
})
