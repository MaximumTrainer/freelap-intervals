import type { SessionRepository } from '~/app/session-repository'
import type { SprintSession } from '~/domain/sprint-session'
import type { LedgerEntry, SyncLedger } from '~/ledger/sync-ledger'

import type { BrowserDatabase } from './browser-database'

/** The sessions an athlete imported in the hosted app, kept in their browser between visits. */
export class IndexedDbSessionRepository implements SessionRepository {
  constructor(private readonly database: BrowserDatabase) {}

  async save(session: SprintSession): Promise<void> {
    await this.database.put('sessions', session)
  }

  async find(sourceId: string): Promise<SprintSession | null> {
    return this.database.get<SprintSession>('sessions', sourceId)
  }

  async all(): Promise<SprintSession[]> {
    return this.database.all<SprintSession>('sessions')
  }
}

/** What the hosted app synced where, kept in the athlete's browser so a re-sync is recognised. */
export class IndexedDbSyncLedger implements SyncLedger {
  constructor(private readonly database: BrowserDatabase) {}

  async findBySourceId(sourceId: string): Promise<LedgerEntry | null> {
    return this.database.get<LedgerEntry>('ledger', sourceId)
  }

  async activityIdsLinkedElsewhere(sourceId: string): Promise<Set<string>> {
    const others = (await this.all()).filter((entry) => entry.sourceId !== sourceId)

    return new Set(others.map((entry) => entry.activityId))
  }

  async save(entry: LedgerEntry): Promise<void> {
    await this.database.put('ledger', entry)
  }

  async all(): Promise<LedgerEntry[]> {
    return this.database.all<LedgerEntry>('ledger')
  }
}
