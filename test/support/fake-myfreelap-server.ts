import { createHash } from 'node:crypto'
import { createServer } from 'node:http'
import type { IncomingMessage, Server, ServerResponse } from 'node:http'

import type { Page } from 'playwright'

export interface FakeMyFreelapServerOptions {
  /** The body `GET /v1/workouts` answers with: a captured payload, as the app receives it. */
  readonly workouts: string
}

/**
 * MyFreelap's sign-in and workouts API, over real HTTP, in the shape captured from app.freelap.com
 * (docs/myfreelap-api.md): authorization code with PKCE at `/oauth2/authorize` and
 * `/oauth2/token`, then one `GET /v1/workouts?modifiedSince=` with a bearer token. It checks the
 * PKCE verifier against the challenge rather than accepting any code, and answers browsers'
 * cross-origin preflights, which is what a page on another origin needs from it.
 */
export class FakeMyFreelapServer {
  private readonly server: Server
  private readonly challenges = new Map<string, string>()
  private readonly accessTokens = new Set<string>()
  private issued = 0
  /** True once a code was exchanged with a verifier that matched its S256 challenge. */
  authorizedWithPkce = false
  readonly workoutRequests: string[] = []

  private constructor(private readonly options: FakeMyFreelapServerOptions) {
    this.server = createServer((request, response) => {
      void this.handle(request, response)
    })
  }

  static async start(options: FakeMyFreelapServerOptions): Promise<FakeMyFreelapServer> {
    const server = new FakeMyFreelapServer(options)
    await new Promise<void>((resolve) => server.server.listen(0, '127.0.0.1', resolve))

    return server
  }

  get baseUrl(): string {
    const address = this.server.address()
    if (address === null || typeof address === 'string') throw new Error('The fake server is not listening')

    return `http://127.0.0.1:${address.port}`
  }

  async stop(): Promise<void> {
    this.server.closeAllConnections()
    await new Promise<void>((resolve, reject) => {
      this.server.close((error) => (error ? reject(error) : resolve()))
    })
  }

  /** MyFreelap's own web app, which a bookmarklet runs on: the stand-in for app.freelap.com. */
  get appUrl(): string {
    return `${this.baseUrl}/`
  }

  /**
   * Signs the athlete in on the app's own page the way its sign-in library leaves things: tokens
   * in an IndexedDB store, under keys of its own. Only the id token opens the API; the access
   * token beside it is refused, as MyFreelap's API was seen to do on 2026-12-22.
   */
  async signInOnItsOwnPage(page: Page): Promise<void> {
    this.issued += 1
    const accessToken = `${jwtPart({ alg: 'RS256' })}.${jwtPart({ token_use: 'access' })}.c2lnbmF0dXJl`
    const idToken = `${jwtPart({ alg: 'RS256' })}.${jwtPart({ token_use: 'id', n: this.issued })}.c2lnbmF0dXJl`
    this.accessTokens.add(idToken)

    await page.evaluate(async (tokens) => {
      const database = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open('com.amplify.awsCognitoAuthPlugin')
        request.onupgradeneeded = () => request.result.createObjectStore('default.store')
        request.onsuccess = () => resolve(request.result)
        request.onerror = () => reject(request.error ?? new Error('IndexedDB would not open'))
      })
      const store = database.transaction('default.store', 'readwrite').objectStore('default.store')
      store.put('1', 'version')
      store.put(tokens.idToken, 'CognitoIdentityServiceProvider.client.athlete.idToken')
      const session = JSON.stringify({ accessToken: tokens.accessToken })
      store.put(session, 'CognitoIdentityServiceProvider.client.athlete.session')
      await new Promise((resolve) => { store.transaction.oncomplete = resolve })
    }, { accessToken, idToken })
  }

  /** Every token issued so far stops working, the way an expired access token would. */
  expireAccessTokens(): void {
    this.accessTokens.clear()
  }

  private async handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const url = new URL(request.url ?? '/', this.baseUrl)
    if (request.method === 'OPTIONS') return preflight(response)
    if (url.pathname === '/oauth2/authorize') return this.authorize(url, response)
    if (url.pathname === '/oauth2/token' && request.method === 'POST') {
      return this.token(new URLSearchParams(await readBody(request)), response)
    }
    if (url.pathname === '/v1/workouts' && request.method === 'GET') return this.workouts(request, url, response)
    if (url.pathname === '/' && request.method === 'GET') return page(response)

    send(response, 404, { error: 'not found' })
  }

  private authorize(url: URL, response: ServerResponse): void {
    const redirectUri = url.searchParams.get('redirect_uri') ?? ''
    const challenge = url.searchParams.get('code_challenge')
    if (url.searchParams.get('code_challenge_method') !== 'S256' || !challenge || !redirectUri) {
      return send(response, 400, { error: 'invalid_request' })
    }

    const code = `code-${this.challenges.size + 1}`
    this.challenges.set(code, challenge)
    const back = new URL(redirectUri)
    back.searchParams.set('code', code)
    back.searchParams.set('state', url.searchParams.get('state') ?? '')

    response.writeHead(302, { location: back.toString() })
    response.end()
  }

  private token(form: URLSearchParams, response: ServerResponse): void {
    if (form.get('grant_type') === 'refresh_token') {
      if (!form.get('refresh_token')?.startsWith('refresh-')) return send(response, 400, { error: 'invalid_grant' })
      return send(response, 200, this.issueTokens())
    }

    const challenge = this.challenges.get(form.get('code') ?? '')
    const verifier = form.get('code_verifier') ?? ''
    if (!challenge || s256(verifier) !== challenge || form.get('client_secret') !== null) {
      return send(response, 400, { error: 'invalid_grant' })
    }

    this.challenges.delete(form.get('code') ?? '')
    this.authorizedWithPkce = true
    send(response, 200, this.issueTokens())
  }

  private workouts(request: IncomingMessage, url: URL, response: ServerResponse): void {
    const token = (request.headers.authorization ?? '').replace(/^Bearer /, '')
    if (!this.accessTokens.has(token)) return send(response, 401, { error: 'unauthorized' })

    this.workoutRequests.push(url.search)
    response.writeHead(200, { 'content-type': 'application/json', ...CORS })
    response.end(this.options.workouts)
  }

  private issueTokens(): unknown {
    this.issued += 1
    const accessToken = `access-${this.issued}`
    this.accessTokens.add(accessToken)

    return {
      access_token: accessToken,
      refresh_token: `refresh-${this.issued}`,
      token_type: 'Bearer',
      expires_in: 3600,
    }
  }
}

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': 'authorization, content-type, accept',
  'access-control-allow-methods': 'GET, POST, OPTIONS',
}

function s256(verifier: string): string {
  return createHash('sha256').update(verifier).digest('base64url')
}

function jwtPart(claims: object): string {
  return Buffer.from(JSON.stringify(claims)).toString('base64url')
}

function page(response: ServerResponse): void {
  response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
  response.end('<!doctype html><title>MyFreelap</title><p>Signed in.</p>')
}

function preflight(response: ServerResponse): void {
  response.writeHead(204, CORS)
  response.end()
}

async function readBody(request: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = []
  for await (const chunk of request) chunks.push(chunk as Buffer)

  return Buffer.concat(chunks).toString('utf8')
}

function send(response: ServerResponse, status: number, body: unknown): void {
  response.writeHead(status, { 'content-type': 'application/json', ...CORS })
  response.end(JSON.stringify(body))
}
