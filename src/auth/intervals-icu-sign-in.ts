import type { PendingSignIn } from './pkce'
import { beginPkceSignIn } from './pkce'

export interface IntervalsIcuSignInOptions {
  /** The client id of an intervals.icu app flagged public: an identifier, with no secret behind it. */
  readonly clientId: string
  readonly authorizeUrl: string
  readonly tokenUrl: string
  /** The page intervals.icu sends the athlete back to, exactly as registered with the app. */
  readonly redirectUri: string
  /** Where an athlete's token is handed back: intervals.icu's `DELETE /api/v1/disconnect-app`. */
  readonly disconnectUrl: string
  readonly fetch?: typeof fetch
}

/** Who signed in, and the token that acts for them. intervals.icu tokens neither expire nor refresh. */
export interface IntervalsIcuSignedIn {
  readonly accessToken: string
  readonly athleteId: string
  readonly athleteName: string
}

/** intervals.icu refused the code: the athlete has to sign in again. */
export class IntervalsIcuSignInError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'IntervalsIcuSignInError'
  }
}

/**
 * The least this integration can work with: read activities, write intervals and fields. intervals.icu
 * takes one level per area, WRITE implying READ, and refuses `ACTIVITY:READ,ACTIVITY:WRITE` as a
 * duplicate scope.
 */
const SCOPES = 'ACTIVITY:WRITE'

/**
 * intervals.icu's own sign-in, from a page that can hold no secret. intervals.icu accepts a public
 * client that proves each code with PKCE instead of a client secret (its "OAuth support" forum
 * post), and its token endpoint answers a page on another origin, so the whole flow runs in the
 * athlete's browser. The server-run web app uses `OAuthClient`, a confidential client, instead.
 */
export class IntervalsIcuSignIn {
  private readonly http: typeof fetch

  constructor(private readonly options: IntervalsIcuSignInOptions) {
    this.http = options.fetch ?? ((input, init) => globalThis.fetch(input, init))
  }

  async begin(): Promise<{ url: string; pending: PendingSignIn }> {
    return beginPkceSignIn(this.options.authorizeUrl, {
      client_id: this.options.clientId,
      redirect_uri: this.options.redirectUri,
      scope: SCOPES,
    })
  }

  /** Withdraws the app's access, as the athlete could from their intervals.icu settings. */
  async withdraw(accessToken: string): Promise<void> {
    const response = await this.http(this.options.disconnectUrl, {
      method: 'DELETE',
      headers: { authorization: `Bearer ${accessToken}` },
    })
    if (!response.ok) {
      throw new IntervalsIcuSignInError(`intervals.icu refused to disconnect the app (${response.status}).`)
    }
  }

  async complete(code: string, verifier: string): Promise<IntervalsIcuSignedIn> {
    const response = await this.http(this.options.tokenUrl, {
      method: 'POST',
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        code,
        code_verifier: verifier,
        client_id: this.options.clientId,
        redirect_uri: this.options.redirectUri,
      }),
      headers: { accept: 'application/json' },
    })
    const body = await response.json().catch(() => ({})) as Record<string, unknown>
    const athlete = athleteIn(body.athlete)
    if (!response.ok || typeof body.access_token !== 'string' || !athlete) {
      const reason = typeof body.error === 'string' ? ` ${body.error}` : ''
      const refused = `intervals.icu refused the sign-in (${response.status}${reason}).`
      throw new IntervalsIcuSignInError(`${refused} Sign in with intervals.icu again.`)
    }

    return { accessToken: body.access_token, ...athlete }
  }
}

/** The token response names the athlete as `{ id, name }`; the id may arrive as a number. */
function athleteIn(value: unknown): { athleteId: string; athleteName: string } | null {
  if (typeof value !== 'object' || value === null) return null
  const { id, name } = value as Record<string, unknown>
  if (typeof id !== 'string' && typeof id !== 'number') return null

  return { athleteId: String(id), athleteName: typeof name === 'string' ? name : '' }
}
