import { SyncApplication } from '~/app/sync-application'
import { MyFreelapAuthorization } from '~/auth/myfreelap-authorization'
import { HttpIntervalsIcuClient } from '~/icu/http-intervals-icu-client'
import type { IntervalsIcuClient } from '~/icu/intervals-icu-client'
import type { MyFreelapAccess } from '~/ingest/myfreelap/myfreelap-api-source'
import { MyFreelapApiSource } from '~/ingest/myfreelap/myfreelap-api-source'
import { FREELAP_CUSTOM_FIELDS } from '~/write/custom-fields'

import { BrowserDatabase } from './browser-database'
import { BrowserLinks } from './browser-links'
import type { IntervalsIcuLink } from './browser-links'
import { IndexedDbSessionRepository, IndexedDbSyncLedger } from './indexed-db-storage'
import type { PagesConfig } from './pages-config'

export interface PagesRuntimeOptions {
  readonly config: PagesConfig
  /** This page's own address, where MyFreelap sends the athlete back after signing in. */
  readonly redirectUri: string
  readonly now: () => Date
  readonly openDatabase?: () => Promise<BrowserDatabase>
}

/** The application, ready to use, for an athlete who has linked intervals.icu in this browser. */
export interface LinkedApplication {
  readonly app: SyncApplication
  readonly icu: IntervalsIcuClient
  readonly link: IntervalsIcuLink
}

/**
 * The hosted app's composition root: the one place in the page that turns its build-time
 * configuration and the accounts linked in this browser into objects. It plays the part
 * `src/config.ts` plays for the server and the CLI.
 */
export class PagesRuntime {
  private database: Promise<BrowserDatabase> | null = null

  constructor(private readonly options: PagesRuntimeOptions) {}

  async links(): Promise<BrowserLinks> {
    return new BrowserLinks(await this.openDatabase())
  }

  /** An intervals.icu client for an API key the athlete has typed, before it is kept anywhere. */
  intervalsIcuWithKey(apiKey: string): IntervalsIcuClient {
    return new HttpIntervalsIcuClient({
      baseUrl: this.options.config.intervalsIcuBaseUrl,
      credentials: { kind: 'apiKey', key: apiKey },
      customFieldCodes: FREELAP_CUSTOM_FIELDS.map((field) => field.code),
    })
  }

  /** Null until the athlete has linked intervals.icu: nothing can be planned or written without it. */
  async application(): Promise<LinkedApplication | null> {
    const link = await (await this.links()).intervalsIcu()
    if (!link) return null

    const database = await this.openDatabase()
    const icu = this.intervalsIcuWithKey(link.apiKey)
    const app = new SyncApplication({
      icu,
      ledger: new IndexedDbSyncLedger(database),
      sessions: new IndexedDbSessionRepository(database),
      athleteId: link.athleteId,
      now: this.options.now,
    })

    return { app, icu, link }
  }

  /** Null when this build has no MyFreelap client, which is the case until Freelap issues one (#46). */
  myFreelapAuthorization(): MyFreelapAuthorization | null {
    const { clientId, authorizeUrl, tokenUrl } = this.options.config.myfreelap
    if (!clientId || !authorizeUrl) return null

    return new MyFreelapAuthorization({
      clientId,
      authorizeUrl,
      tokenUrl,
      redirectUri: this.options.redirectUri,
      now: this.options.now,
    })
  }

  async myFreelapSource(timezone: string): Promise<MyFreelapApiSource> {
    return new MyFreelapApiSource({
      access: this.myFreelapAccess(await this.links()),
      timezone,
      baseUrl: this.options.config.myfreelap.apiBaseUrl,
    })
  }

  /** Deletes everything this browser holds for the athlete. The next use opens a fresh, empty store. */
  async forgetEverything(): Promise<void> {
    await (await this.links()).forgetEverything()
    this.database = null
  }

  private myFreelapAccess(links: BrowserLinks): MyFreelapAccess {
    return {
      accessToken: async () => (await links.myFreelap())?.accessToken ?? '',
      renew: async () => {
        const refreshToken = (await links.myFreelap())?.refreshToken
        const authorization = this.myFreelapAuthorization()
        if (!refreshToken || !authorization) return false

        await links.linkMyFreelap(await authorization.refresh(refreshToken))
        return true
      },
    }
  }

  private openDatabase(): Promise<BrowserDatabase> {
    this.database ??= (this.options.openDatabase ?? (() => BrowserDatabase.open()))()

    return this.database
  }
}
