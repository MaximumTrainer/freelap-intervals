import { createHash } from 'node:crypto'
import { createServer } from 'node:http'
import type { IncomingMessage, Server, ServerResponse } from 'node:http'

import type { ActivityPatch, CustomFieldValues, IcuActivity, IcuInterval } from '~/icu/intervals-icu-client'
import { IntervalsIcuError } from '~/icu/intervals-icu-client'

import { FakeIntervalsIcu } from './fake-intervals-icu'

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': 'authorization, content-type, accept',
  'access-control-allow-methods': 'GET, POST, PUT, DELETE, OPTIONS',
}

const ACTIVITY_FIELDS = new Set(['name', 'description', 'external_id', 'type'])

/**
 * Serves the in-memory fake over real HTTP in intervals.icu's own wire shapes, so an end-to-end
 * test exercises the actual HTTP client, multipart upload and FIT file rather than a stub.
 */
export class FakeIntervalsIcuServer {
  private readonly server: Server
  private readonly customFieldNames = new Map<string, { code: string; name: string; type: string }>()
  private tokensIssued = 0
  private accessWithdrawn = false
  private answersBrowsers = false
  private readonly challenges = new Map<string, string>()
  private readonly scopesByCode = new Map<string, string>()
  private readonly scopesByToken = new Map<string, string>()
  /** How many codes were exchanged by a public client proving its PKCE verifier, with no secret. */
  pkceExchanges = 0
  /** How many times an app asked to be disconnected through `DELETE /api/v1/disconnect-app`. */
  appsDisconnected = 0

  private constructor(readonly icu: FakeIntervalsIcu) {
    this.server = createServer((request, response) => {
      void this.handle(request, response)
    })
  }

  static async start(icu = new FakeIntervalsIcu({ timezone: 'Europe/London' })): Promise<FakeIntervalsIcuServer> {
    const server = new FakeIntervalsIcuServer(icu)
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

  /**
   * Answers cross-origin requests from a page on another origin, as the GitHub Pages app needs.
   * Off by default, so the server-side suites go on proving nothing depends on it.
   */
  answerBrowsers(): void {
    this.answersBrowsers = true
  }

  /** The athlete removes the app from their intervals.icu settings: every token stops working. */
  withdrawAccess(): void {
    this.accessWithdrawn = true
  }

  /**
   * intervals.icu's sign-in page, approving at once: it sends the athlete back with a code, and
   * remembers the PKCE challenge a public client sent so the exchange can be held to it.
   */
  private authorize(url: URL, response: ServerResponse): void {
    const areas = (url.searchParams.get('scope') ?? '').split(',').map((scope) => scope.split(':')[0]?.toLowerCase())
    const repeated = areas.find((area, index) => areas.indexOf(area) !== index)
    // intervals.icu takes one level per area (WRITE implies READ) and refuses a repeat by name.
    if (repeated) return send(response, 400, { error: `duplicate scope ${repeated}` })

    const back = new URL(url.searchParams.get('redirect_uri') ?? '')
    const code = `code-${this.challenges.size + 1}`
    this.challenges.set(code, url.searchParams.get('code_challenge') ?? '')
    this.scopesByCode.set(code, url.searchParams.get('scope') ?? '')
    back.searchParams.set('code', code)
    back.searchParams.set('state', url.searchParams.get('state') ?? '')

    response.writeHead(302, { location: back.toString() })
    response.end()
  }

  /**
   * A confidential client proves itself with its secret; a public client, with no secret, by the
   * verifier behind the challenge it sent. Neither is refused, as intervals.icu refuses it.
   */
  private token(form: URLSearchParams, response: ServerResponse): void {
    const verifier = form.get('code_verifier')
    if (verifier !== null) {
      const challenge = this.challenges.get(form.get('code') ?? '')
      if (!challenge || createHash('sha256').update(verifier).digest('base64url') !== challenge) {
        return send(response, 400, { error: 'invalid_grant' })
      }
      this.challenges.delete(form.get('code') ?? '')
      this.pkceExchanges += 1
      const tokens = this.issueTokens()
      this.scopesByToken.set(tokens.access_token, this.scopesByCode.get(form.get('code') ?? '') ?? '')
      return send(response, 200, tokens)
    }
    if (!form.get('client_secret')) return send(response, 404, { error: 'Client and/or secret not found' })

    send(response, 200, this.issueTokens())
  }

  /**
   * Stands in for the intervals.icu OAuth token endpoint, in the shape its developer documents:
   * an access token that never expires, no refresh token, the athlete as an object, and the
   * scopes comma-separated.
   */
  private issueTokens(): { readonly access_token: string; readonly [field: string]: unknown } {
    this.tokensIssued += 1

    return {
      token_type: 'Bearer',
      access_token: `access-${this.tokensIssued}`,
      scope: 'ACTIVITY:WRITE',
      athlete: { id: this.icu.athleteId, name: 'Test Athlete' },
    }
  }

  /**
   * intervals.icu gives a token the scopes its sign-in asked for, and the athlete record needs
   * SETTINGS:READ. Held to it are the tokens whose sign-in the fake saw: the hosted app's. The
   * server suites exchange a code they never authorized, so their tokens are not checked (#53).
   */
  private lacksSettingsScope(request: IncomingMessage): boolean {
    const token = (request.headers.authorization ?? '').replace(/^Bearer /, '')
    const scopes = this.scopesByToken.get(token)

    return scopes !== undefined && !scopes.split(',').includes('SETTINGS:READ')
  }

  private async handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    try {
      const url = new URL(request.url ?? '/', this.baseUrl)
      if (this.answersBrowsers) {
        for (const [name, value] of Object.entries(CORS)) response.setHeader(name, value)
        if (request.method === 'OPTIONS') return send(response, 204, null)
      }
      if (url.pathname === '/oauth/authorize') return this.authorize(url, response)
      if (url.pathname === '/api/oauth/token') {
        return this.token(new URLSearchParams((await readBody(request)).toString()), response)
      }
      if (!request.headers.authorization) return send(response, 401, { error: 'no credentials' })
      if (this.accessWithdrawn && request.headers.authorization.startsWith('Bearer ')) {
        return send(response, 401, { error: 'access withdrawn' })
      }
      if (request.method === 'DELETE' && url.pathname === '/api/v1/disconnect-app') {
        this.appsDisconnected += 1
        this.accessWithdrawn = true
        return send(response, 200, {})
      }

      if (this.lacksSettingsScope(request) && /^\/api\/v1\/athlete\/[^/]+$/.test(url.pathname)) {
        return send(response, 403, { status: 403, error: 'Access denied (SETTINGS:READ scope required)' })
      }

      const body = await readBody(request)
      const result = await this.route(request.method ?? 'GET', url, body, request.headers['content-type'] ?? '')

      send(response, 200, result)
    } catch (error) {
      const status = error instanceof IntervalsIcuError ? error.status : 500
      send(response, status, { error: (error as Error).message })
    }
  }

  private async route(method: string, url: URL, body: Buffer, contentType: string): Promise<unknown> {
    const path = url.pathname.replace(/^\/api\/v1/, '')
    const segments = path.split('/').filter(Boolean)
    const json = (): Record<string, unknown> => (body.length === 0 ? {} : JSON.parse(body.toString('utf8')))

    if (segments[0] === 'athlete' && segments[1]) return this.athleteRoutes(method, segments, url, body, contentType, json)
    if (segments[0] === 'activity' && segments[1]) return this.activityRoutes(method, segments, json)

    throw new IntervalsIcuError(`No route for ${method} ${path}`, 404, false)
  }

  private async athleteRoutes(
    method: string,
    segments: readonly string[],
    url: URL,
    body: Buffer,
    contentType: string,
    json: () => Record<string, unknown>,
  ): Promise<unknown> {
    const athleteId = segments[1]!

    if (segments.length === 2) return this.icu.athlete(athleteId)

    if (segments[2] === 'activities' && method === 'GET') {
      const activities = await this.icu.listActivities(athleteId, {
        oldest: url.searchParams.get('oldest') ?? '',
        newest: url.searchParams.get('newest') ?? '',
      })

      return activities.map(flattenCustomFields)
    }

    if (segments[2] === 'activities' && method === 'POST') {
      const form = await new Response(new Uint8Array(body), { headers: { 'content-type': contentType } }).formData()
      const file = form.get('file') as File

      return this.icu.uploadActivity(athleteId, {
        filename: file.name,
        bytes: new Uint8Array(await file.arrayBuffer()),
        name: String(form.get('name') ?? ''),
        ...(form.has('description') ? { description: String(form.get('description')) } : {}),
        ...(form.has('external_id') ? { externalId: String(form.get('external_id')) } : {}),
      })
    }

    if (segments[2] === 'custom-item' && method === 'GET') {
      return [...this.customFieldNames.values()].map(({ code, name, type }) => ({
        type: 'ACTIVITY_FIELD',
        name,
        content: { code, type },
      }))
    }

    if (segments[2] === 'custom-item' && method === 'POST') {
      const item = json() as { name?: string; content?: { code?: string; type?: string } }
      const code = item.content?.code ?? ''
      const fieldType = item.content?.type === 'numeric' ? 'NUMBER' : 'TEXT'
      this.customFieldNames.set(code, { code, name: item.name ?? '', type: item.content?.type ?? 'text' })
      await this.icu.ensureCustomFields(athleteId, [{ code, name: item.name ?? '', type: fieldType }])

      return item
    }

    throw new IntervalsIcuError(`No athlete route for ${method} ${segments.join('/')}`, 404, false)
  }

  private async activityRoutes(
    method: string,
    segments: readonly string[],
    json: () => Record<string, unknown>,
  ): Promise<unknown> {
    const activityId = segments[1]!

    if (segments.length === 2 && method === 'GET') return flattenCustomFields(await this.icu.getActivity(activityId))

    if (segments.length === 2 && method === 'DELETE') {
      await this.icu.deleteActivity(activityId)
      return {}
    }

    if (segments.length === 2 && method === 'PUT') {
      const [patch, customFields] = splitActivityBody(json())
      if (Object.keys(customFields).length > 0) await this.icu.setCustomFields(activityId, customFields)

      return flattenCustomFields(await this.icu.updateActivity(activityId, patch))
    }

    if (segments[2] === 'streams') {
      const streams = await this.icu.getStreams(activityId)
      return Object.entries(streams).map(([type, data]) => ({ type, data }))
    }

    if (segments[2] === 'intervals' && method === 'GET') {
      return { icu_intervals: (await this.icu.getIntervals(activityId)).map(toWire) }
    }

    if (segments[2] === 'intervals' && method === 'PUT') {
      const intervals = json() as unknown as Array<Record<string, unknown>>
      await this.icu.putIntervals(activityId, intervals.map(fromWire))

      return {}
    }

    throw new IntervalsIcuError(`No activity route for ${method} ${segments.join('/')}`, 404, false)
  }
}

/** The real API returns custom field values as top-level keys, not nested under custom_fields. */
function flattenCustomFields(activity: IcuActivity): Record<string, unknown> {
  const { custom_fields: customFields, ...rest } = activity

  return { ...rest, ...(customFields ?? {}) }
}

function splitActivityBody(body: Record<string, unknown>): [ActivityPatch, CustomFieldValues] {
  const entries = Object.entries(body)

  return [
    Object.fromEntries(entries.filter(([key]) => ACTIVITY_FIELDS.has(key))),
    Object.fromEntries(entries.filter(([key]) => !ACTIVITY_FIELDS.has(key))) as CustomFieldValues,
  ]
}

function toWire(interval: IcuInterval): Record<string, unknown> {
  return {
    type: interval.type,
    start_index: interval.start_index,
    end_index: interval.end_index,
    label: interval.name,
  }
}

function fromWire(interval: Record<string, unknown>): IcuInterval {
  return {
    type: interval.type === 'RECOVERY' ? 'RECOVERY' : 'WORK',
    start_index: Number(interval.start_index ?? 0),
    end_index: Number(interval.end_index ?? 0),
    name: String(interval.label ?? ''),
  }
}

async function readBody(request: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = []
  for await (const chunk of request) chunks.push(chunk as Buffer)

  return Buffer.concat(chunks)
}

function send(response: ServerResponse, status: number, body: unknown): void {
  if (status === 204) {
    response.writeHead(status)
    response.end()
    return
  }

  response.writeHead(status, { 'content-type': 'application/json' })
  response.end(JSON.stringify(body ?? {}))
}
