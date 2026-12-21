import type { IntervalsIcuTokens } from '~/security/connection-store'
import { Secret } from '~/security/secret'

export interface OAuthClientOptions {
  readonly clientId: string
  readonly clientSecret: string
  readonly redirectUri: string
  readonly scopes?: readonly string[]
  readonly authorizeUrl?: string
  readonly tokenUrl?: string
  readonly revokeUrl?: string
  readonly fetch?: typeof fetch
}

/** intervals.icu's token response, as its developer documents it: no refresh token, no expiry. */
interface TokenResponse {
  readonly access_token?: string
  readonly athlete?: { readonly id?: string | number }
  readonly scope?: string
  readonly error?: string
}

/** Raised when only the athlete can put things right by authorising the app again. */
export class ReconnectRequiredError extends Error {
  constructor(reason: string) {
    super(`intervals.icu must be connected again: ${reason}`)
    this.name = 'ReconnectRequiredError'
  }
}

const DEFAULT_AUTHORIZE_URL = 'https://intervals.icu/oauth/authorize'
const DEFAULT_TOKEN_URL = 'https://intervals.icu/api/oauth/token'
const DEFAULT_REVOKE_URL = 'https://intervals.icu/api/v1/disconnect-app'
/**
 * The least this integration can work with: read activities, write intervals and fields. intervals.icu
 * takes one level per area, WRITE implying READ, and refuses `ACTIVITY:READ,ACTIVITY:WRITE` as a
 * duplicate scope.
 */
const DEFAULT_SCOPES = ['ACTIVITY:WRITE']
const UNRECOVERABLE = new Set(['invalid_grant', 'invalid_client', 'unauthorized_client', 'access_denied'])

/**
 * The intervals.icu OAuth 2.0 authorization-code flow. Its access tokens do not expire and come
 * with no refresh token, so a token that stops working means the athlete withdrew it.
 */
export class OAuthClient {
  private readonly http: typeof fetch

  constructor(private readonly options: OAuthClientOptions) {
    this.http = options.fetch ?? globalThis.fetch
  }

  authorizeUrl(state: string): string {
    const url = new URL(this.options.authorizeUrl ?? DEFAULT_AUTHORIZE_URL)
    url.search = new URLSearchParams({
      client_id: this.options.clientId,
      redirect_uri: this.options.redirectUri,
      response_type: 'code',
      scope: this.scopes().join(','),
      state,
    }).toString()

    return url.toString()
  }

  async exchangeCode(code: string): Promise<IntervalsIcuTokens> {
    const response = await this.postToken({
      grant_type: 'authorization_code',
      code,
      redirect_uri: this.options.redirectUri,
    })

    return this.toTokens(response)
  }

  /** Withdraws this app's access, as the athlete would from their intervals.icu settings. */
  async revoke(accessToken: Secret): Promise<void> {
    const response = await this.http(this.options.revokeUrl ?? DEFAULT_REVOKE_URL, {
      method: 'DELETE',
      headers: { authorization: `Bearer ${accessToken.reveal()}` },
    })
    if (!response.ok) throw new Error(`intervals.icu refused to disconnect the app: ${response.status}`)
  }

  /** The scopes this client will request. Exposed so the connect screen can display them. */
  get requestedScopes(): readonly string[] {
    return this.options.scopes ?? DEFAULT_SCOPES
  }

  private scopes(): string[] {
    return [...this.requestedScopes]
  }

  private async postToken(fields: Record<string, string>): Promise<TokenResponse> {
    const response = await this.http(this.options.tokenUrl ?? DEFAULT_TOKEN_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
      body: new URLSearchParams({
        ...fields,
        client_id: this.options.clientId,
        client_secret: this.options.clientSecret,
      }).toString(),
    })

    const body = (await response.json().catch(() => ({}))) as TokenResponse

    if (!response.ok || body.error) {
      const reason = body.error ?? `the token endpoint answered ${response.status}`
      if (UNRECOVERABLE.has(reason)) throw new ReconnectRequiredError(reason)

      throw new Error(`intervals.icu token request failed: ${reason}`)
    }

    return body
  }

  private toTokens(response: TokenResponse): IntervalsIcuTokens {
    const accessToken = response.access_token
    if (!accessToken) throw new ReconnectRequiredError('the token endpoint returned no access token')

    const athleteId = response.athlete?.id
    if (athleteId === undefined) throw new ReconnectRequiredError('the token endpoint named no athlete')

    return {
      accessToken: new Secret(accessToken),
      athleteId: String(athleteId),
      scopes: response.scope ? response.scope.split(/[\s,]+/).filter(Boolean) : this.scopes(),
    }
  }
}
