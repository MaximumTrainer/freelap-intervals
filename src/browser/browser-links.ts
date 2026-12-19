import type { MyFreelapTokens } from '~/auth/myfreelap-authorization'
import type { PendingSignIn } from '~/auth/pkce'

import type { BrowserDatabase } from './browser-database'

/** The athlete's own intervals.icu API key, which they pasted in, and the athlete it opens. */
export interface IntervalsIcuLink {
  readonly athleteId: string
  readonly apiKey: string
  readonly athleteName: string
}

const INTERVALS_ICU = 'intervals.icu'
const MYFREELAP = 'myfreelap'
const PENDING_SIGN_IN = 'myfreelap-sign-in'

/**
 * The accounts linked in this browser. Keys and tokens are kept here and nowhere else: not in the
 * page's address, not in a log, not on any server of ours (there is none). Forgetting the athlete
 * deletes the whole database, sessions and ledger with it.
 */
export class BrowserLinks {
  constructor(private readonly database: BrowserDatabase) {}

  async intervalsIcu(): Promise<IntervalsIcuLink | null> {
    return this.database.get<IntervalsIcuLink>('links', INTERVALS_ICU)
  }

  async linkIntervalsIcu(link: IntervalsIcuLink): Promise<void> {
    await this.database.put('links', link, INTERVALS_ICU)
  }

  async myFreelap(): Promise<MyFreelapTokens | null> {
    return this.database.get<MyFreelapTokens>('links', MYFREELAP)
  }

  async linkMyFreelap(tokens: MyFreelapTokens): Promise<void> {
    await this.database.put('links', tokens, MYFREELAP)
  }

  async rememberPendingSignIn(pending: PendingSignIn): Promise<void> {
    await this.database.put('links', pending, PENDING_SIGN_IN)
  }

  /** The sign-in in flight, removed as it is read: a code can be exchanged once. */
  async takePendingSignIn(): Promise<PendingSignIn | null> {
    const pending = await this.database.get<PendingSignIn>('links', PENDING_SIGN_IN)
    await this.database.remove('links', PENDING_SIGN_IN)

    return pending
  }

  async forgetEverything(): Promise<void> {
    await this.database.deleteEverything()
  }
}
