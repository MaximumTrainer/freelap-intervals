import type { OAuthClient } from '~/auth/oauth-client'
import { ReconnectRequiredError } from '~/auth/oauth-client'
import { OAuthCredentialSource } from '~/auth/oauth-credential-source'
import type { AuditLog } from '~/audit/audit-log'
import { AuditedIntervalsIcuClient } from '~/icu/audited-intervals-icu-client'
import type { RetryPolicy } from '~/icu/http-intervals-icu-client'
import { HttpIntervalsIcuClient } from '~/icu/http-intervals-icu-client'
import type { OutboundRateLimiter } from '~/outbound-rate-limiter'
import type { ConnectionStore } from '~/security/connection-store'
import { FREELAP_CUSTOM_FIELDS } from '~/write/custom-fields'

import { SyncApplication } from './sync-application'
import type { UserRepository } from './user-repository'
import type { Workspaces } from './workspaces'

export interface ApplicationsOptions {
  readonly users: UserRepository
  readonly workspaces: Workspaces
  readonly connections: ConnectionStore
  readonly oauth: OAuthClient
  readonly audit: AuditLog
  readonly icuBaseUrl?: string
  readonly icuRetry?: RetryPolicy
  readonly icuLimiter?: OutboundRateLimiter
  readonly fetch?: typeof fetch
  /**
   * For an athlete whose browser never named its timezone. intervals.icu's own record is no
   * fallback: reading it needs SETTINGS:READ, a scope this app does not ask for.
   */
  readonly defaultTimezone: string
  readonly now?: () => Date
}

/**
 * Builds the application for one athlete: their own storage, their own intervals.icu credentials
 * (refreshed as needed), and an audit trail of everything written on their behalf.
 */
export class Applications {
  constructor(private readonly options: ApplicationsOptions) {}

  async forUser(userId: string): Promise<SyncApplication> {
    const connection = await this.options.connections.findIntervalsIcu(userId)
    if (!connection) throw new ReconnectRequiredError('this athlete has not connected intervals.icu')

    const user = await this.options.users.find(userId)
    const workspace = this.options.workspaces.forUser(userId)
    const credentials = new OAuthCredentialSource({
      userId,
      connections: this.options.connections,
    })

    const icu = new AuditedIntervalsIcuClient(
      new HttpIntervalsIcuClient({
        credentials,
        customFieldCodes: FREELAP_CUSTOM_FIELDS.map((field) => field.code),
        ...(this.options.icuBaseUrl === undefined ? {} : { baseUrl: this.options.icuBaseUrl }),
        ...(this.options.fetch === undefined ? {} : { fetch: this.options.fetch }),
        ...(this.options.icuRetry === undefined ? {} : { retry: this.options.icuRetry }),
        ...(this.options.icuLimiter === undefined ? {} : {
          limiter: this.options.icuLimiter,
          limiterKeys: ['intervals.icu', `athlete:${connection.athleteId}`],
        }),
      }),
      this.options.audit,
      userId,
    )

    return new SyncApplication({
      icu,
      ledger: workspace.ledger,
      sessions: workspace.sessions,
      athleteId: connection.athleteId,
      timezone: user?.timezone ?? this.options.defaultTimezone,
      ...(this.options.now ? { now: this.options.now } : {}),
    })
  }
}
