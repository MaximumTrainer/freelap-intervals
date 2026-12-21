import { IDBFactory } from 'fake-indexeddb'
import { describe, expect, it } from 'vitest'

import { BrowserDatabase } from '~/browser/browser-database'
import { BrowserLinks } from '~/browser/browser-links'
import { IndexedDbSessionRepository } from '~/browser/indexed-db-storage'

import { aSession } from '../../support/builders'

const anIntervalsIcuLink = {
  kind: 'oauth',
  athleteId: 'i1234',
  accessToken: 'access-1',
  athleteName: 'Test Athlete',
} as const
const anApiKeyLinkedBeforeSignInWasTheOnlyWay = {
  kind: 'apiKey',
  athleteId: 'i1234',
  apiKey: 'athletes-own-api-key',
  athleteName: 'Test Athlete',
}
const someMyFreelapTokens = {
  accessToken: 'access-1',
  refreshToken: 'refresh-1',
  expiresAt: '2026-12-19T13:00:00.000Z',
}

const aBrowser = async () => {
  const factory = new IDBFactory()
  const database = await BrowserDatabase.open({ factory })

  return { factory, database, links: new BrowserLinks(database) }
}

describe('the accounts an athlete has linked, kept only in their own browser', () => {
  it('has nothing linked on a first visit', async () => {
    const { links } = await aBrowser()

    expect(await links.intervalsIcu()).toBeNull()
    expect(await links.myFreelap()).toBeNull()
    expect(await links.takePendingSignIn()).toBeNull()
  })

  it('remembers both links across a reload', async () => {
    const { factory, links } = await aBrowser()
    await links.linkIntervalsIcu(anIntervalsIcuLink)
    await links.linkMyFreelap(someMyFreelapTokens)

    const reopened = new BrowserLinks(await BrowserDatabase.open({ factory }))

    expect(await reopened.intervalsIcu()).toEqual(anIntervalsIcuLink)
    expect(await reopened.myFreelap()).toEqual(someMyFreelapTokens)
  })

  it('asks for a sign-in where this browser still holds an API key from before signing in was the only way', async () => {
    const { database, links } = await aBrowser()
    await database.put('links', anApiKeyLinkedBeforeSignInWasTheOnlyWay, 'intervals.icu')

    expect(await links.intervalsIcu()).toBeNull()
  })

  it('hands back a sign-in in flight once, so a replayed redirect cannot use it again', async () => {
    const { links } = await aBrowser()
    await links.rememberPendingSignIn({ provider: 'intervals.icu', state: 'state-1', verifier: 'verifier-1' })

    expect(await links.takePendingSignIn()).toEqual({
      provider: 'intervals.icu',
      state: 'state-1',
      verifier: 'verifier-1',
    })
    expect(await links.takePendingSignIn()).toBeNull()
  })

  it('forgets every link and every session, leaving no database behind', async () => {
    const { factory, database, links } = await aBrowser()
    await links.linkIntervalsIcu(anIntervalsIcuLink)
    await links.linkMyFreelap(someMyFreelapTokens)
    await new IndexedDbSessionRepository(database).save(aSession({ sourceId: 'myfreelap-one' }))

    await links.forgetEverything()

    expect(await factory.databases()).toEqual([])
  })
})
