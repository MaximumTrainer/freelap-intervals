/** Where a MyFreelap sign-in starts and finishes, and who is asking. */
export interface MyFreelapAuthorizationOptions {
  /** A public client: an identifier anyone may read, with no secret behind it. */
  readonly clientId: string
  readonly authorizeUrl: string
  readonly tokenUrl: string
  /** The page MyFreelap sends the athlete back to, exactly as registered with the client. */
  readonly redirectUri: string
  readonly fetch?: typeof fetch
  readonly now?: () => Date
}

/** What a sign-in in flight must remember until MyFreelap sends the athlete back. */
export interface PendingSignIn {
  readonly state: string
  readonly verifier: string
}

export interface MyFreelapTokens {
  readonly accessToken: string
  readonly refreshToken: string | null
  /** ISO instant, or null when MyFreelap did not say how long the token lasts. */
  readonly expiresAt: string | null
}

/** MyFreelap refused a code or a refresh token: the athlete has to link MyFreelap again. */
export class MyFreelapSignInError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'MyFreelapSignInError'
  }
}

const VERIFIER_BYTES = 48
const STATE_BYTES = 24

/**
 * OAuth 2.0 authorization code with PKCE (RFC 7636), the way the MyFreelap app signs in
 * (docs/myfreelap-api.md). It runs in the athlete's browser, so it is a public client: there is no
 * client secret to keep, and the verifier, which never leaves the browser until the code is
 * exchanged, is what proves the code was asked for by this page.
 */
export class MyFreelapAuthorization {
  private readonly http: typeof fetch
  private readonly now: () => Date

  constructor(private readonly options: MyFreelapAuthorizationOptions) {
    this.http = options.fetch ?? ((input, init) => globalThis.fetch(input, init))
    this.now = options.now ?? (() => new Date())
  }

  /** The address to send the athlete to, and what to keep until they come back. */
  async begin(): Promise<{ url: string; pending: PendingSignIn }> {
    const pending = { state: randomToken(STATE_BYTES), verifier: randomToken(VERIFIER_BYTES) }
    const url = new URL(this.options.authorizeUrl)
    url.search = new URLSearchParams({
      response_type: 'code',
      client_id: this.options.clientId,
      redirect_uri: this.options.redirectUri,
      state: pending.state,
      code_challenge: await challengeFor(pending.verifier),
      code_challenge_method: 'S256',
    }).toString()

    return { url: url.toString(), pending }
  }

  async complete(code: string, verifier: string): Promise<MyFreelapTokens> {
    return this.requestTokens({
      grant_type: 'authorization_code',
      code,
      code_verifier: verifier,
      client_id: this.options.clientId,
      redirect_uri: this.options.redirectUri,
    }, null)
  }

  async refresh(refreshToken: string): Promise<MyFreelapTokens> {
    return this.requestTokens({
      grant_type: 'refresh_token',
      refresh_token: refreshToken,
      client_id: this.options.clientId,
    }, refreshToken)
  }

  private async requestTokens(form: Record<string, string>, refreshToken: string | null): Promise<MyFreelapTokens> {
    const response = await this.http(this.options.tokenUrl, {
      method: 'POST',
      body: new URLSearchParams(form),
      headers: { accept: 'application/json' },
    })
    const body = await response.json().catch(() => ({})) as Record<string, unknown>
    if (!response.ok || typeof body.access_token !== 'string') {
      const reason = typeof body.error === 'string' ? ` ${body.error}` : ''
      const refused = `MyFreelap refused the sign-in (${response.status}${reason}).`
      throw new MyFreelapSignInError(`${refused} Link MyFreelap again.`)
    }

    return {
      accessToken: body.access_token,
      refreshToken: typeof body.refresh_token === 'string' ? body.refresh_token : refreshToken,
      expiresAt: typeof body.expires_in === 'number'
        ? new Date(this.now().getTime() + body.expires_in * 1000).toISOString()
        : null,
    }
  }
}

function randomToken(bytes: number): string {
  return base64Url(globalThis.crypto.getRandomValues(new Uint8Array(bytes)))
}

async function challengeFor(verifier: string): Promise<string> {
  const digest = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))

  return base64Url(new Uint8Array(digest))
}

function base64Url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}
