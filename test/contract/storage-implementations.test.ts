import { IDBFactory } from 'fake-indexeddb'

import { PgSessionRepository } from '~/app/pg-session-repository'
import { InMemorySessionRepository } from '~/app/session-repository'
import { BrowserDatabase } from '~/browser/browser-database'
import { IndexedDbSessionRepository, IndexedDbSyncLedger } from '~/browser/indexed-db-storage'
import { PgSyncLedger } from '~/ledger/pg-sync-ledger'
import { InMemorySyncLedger } from '~/ledger/sync-ledger'

import { aTestDatabase } from '../support/test-database'
import { describeStorageContract } from './repository-contract'

describeStorageContract('in memory', async () => ({
  sessions: new InMemorySessionRepository(),
  ledger: new InMemorySyncLedger(),
  close: async () => {},
}))

describeStorageContract('postgres', async () => {
  const database = await aTestDatabase()
  const userId = await database.givenUser('contract@example.com')

  return {
    sessions: new PgSessionRepository(database, userId),
    ledger: new PgSyncLedger(database, userId),
    close: () => database.close(),
  }
})

/** The GitHub Pages app keeps both in the athlete's own browser, in IndexedDB. */
describeStorageContract('indexeddb', async () => {
  const database = await BrowserDatabase.open({ factory: new IDBFactory() })

  return {
    sessions: new IndexedDbSessionRepository(database),
    ledger: new IndexedDbSyncLedger(database),
    close: async () => database.close(),
  }
})
