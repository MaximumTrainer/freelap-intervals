import type { Credentials, CredentialSource } from '~/icu/http-intervals-icu-client'
import type { ConnectionStore, IntervalsIcuConnection } from '~/security/connection-store'

import { ReconnectRequiredError } from './oauth-client'

export interface OAuthCredentialSourceOptions {
  readonly userId: string
  readonly connections: ConnectionStore
}

/**
 * Supplies the athlete's intervals.icu access token. intervals.icu issues no refresh token, so a
 * rejected call means the athlete withdrew access: the connection is marked and the caller is told
 * to ask them to reconnect.
 */
export class OAuthCredentialSource implements CredentialSource {
  constructor(private readonly options: OAuthCredentialSourceOptions) {}

  async current(): Promise<Credentials> {
    const connection = await this.requireConnection()

    return { kind: 'oauth', accessToken: connection.tokens.accessToken.reveal() }
  }

  async refresh(): Promise<boolean> {
    await this.options.connections.markStatus(this.options.userId, 'intervals_icu', 'needs_reconnect')
    throw new ReconnectRequiredError('intervals.icu rejected the access token')
  }

  private async requireConnection(): Promise<IntervalsIcuConnection> {
    const connection = await this.options.connections.findIntervalsIcu(this.options.userId)
    if (!connection) throw new ReconnectRequiredError('this athlete has not connected intervals.icu')
    if (connection.status === 'needs_reconnect') throw new ReconnectRequiredError('the last connection was rejected')

    return connection
  }
}
