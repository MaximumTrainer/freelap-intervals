import type { Sport, SprintSession } from '~/domain/sprint-session'

import type { DateWindow, FreelapSource, HealthReport, SessionSummary } from '../freelap-source'
import { AdapterDegradedError } from '../freelap-source'
import { readMyFreelapWorkouts } from './myfreelap-workouts'

/**
 * The athlete's MyFreelap sign-in, as far as reading workouts needs it: a current access token,
 * and one attempt to renew it when MyFreelap refuses it.
 */
export interface MyFreelapAccess {
  accessToken(): Promise<string>
  /** Renews after a refused call. Returns false when there is nothing left to try. */
  renew(): Promise<boolean>
}

export interface MyFreelapApiSourceOptions {
  readonly access: MyFreelapAccess
  readonly timezone: string
  readonly sport?: Sport
  readonly baseUrl?: string
  readonly fetch?: typeof fetch
}

const SOURCE_NAME = 'MyFreelap API'
const DEFAULT_BASE_URL = 'https://api.prod.freelap.com'
/** MyFreelap's sync is incremental; asking from the epoch asks for every workout the athlete has. */
const EVERY_WORKOUT_SINCE = '1970-01-01T00:00:00.000Z'

/**
 * Reads workouts from the API the MyFreelap app itself uses (docs/myfreelap-api.md): one
 * `GET /v1/workouts?modifiedSince=` that carries every workout whole, which
 * {@link readMyFreelapWorkouts} turns into sessions. It fetches only when asked, on the athlete's
 * action, and keeps the answer for the life of the object so a list then a detail cost one call.
 */
export class MyFreelapApiSource implements FreelapSource {
  readonly name = SOURCE_NAME

  private readonly http: typeof fetch
  private readonly baseUrl: string
  private workouts: Promise<SprintSession[]> | null = null

  constructor(private readonly options: MyFreelapApiSourceOptions) {
    this.http = options.fetch ?? ((input, init) => globalThis.fetch(input, init))
    this.baseUrl = (options.baseUrl ?? DEFAULT_BASE_URL).replace(/\/$/, '')
  }

  async listSessions(window: DateWindow): Promise<SessionSummary[]> {
    const sessions = await this.everyWorkout()

    return sessions.filter((session) => isWithin(session, window)).map(summaryOf)
  }

  async getSession(id: string): Promise<SprintSession> {
    const session = (await this.everyWorkout()).find((candidate) => candidate.sourceId === `myfreelap-${id}`)
    if (!session) throw new Error(`MyFreelap holds no timed workout ${id}`)

    return session
  }

  async checkHealth(): Promise<HealthReport> {
    try {
      await this.everyWorkout()
      return { healthy: true }
    } catch (error) {
      return { healthy: false, reason: (error as Error).message }
    }
  }

  private everyWorkout(): Promise<SprintSession[]> {
    this.workouts ??= this.fetchWorkouts().catch((error: unknown) => {
      this.workouts = null
      throw error
    })

    return this.workouts
  }

  private async fetchWorkouts(): Promise<SprintSession[]> {
    const firstTry = await this.send(await this.options.access.accessToken())
    const response = firstTry.status === 401 && await this.options.access.renew()
      ? await this.send(await this.options.access.accessToken())
      : firstTry

    if (response.status === 401) throw degraded('MyFreelap no longer accepts this sign-in; link MyFreelap again')
    if (!response.ok) throw degraded(`/v1/workouts answered ${response.status}`)

    return readMyFreelapWorkouts(await readJson(response), {
      timezone: this.options.timezone,
      sport: this.options.sport ?? 'run',
    })
  }

  private async send(token: string): Promise<Response> {
    const url = `${this.baseUrl}/v1/workouts?${new URLSearchParams({ modifiedSince: EVERY_WORKOUT_SINCE })}`

    try {
      return await this.http(url, { headers: { authorization: `Bearer ${token}`, accept: 'application/json' } })
    } catch (cause) {
      throw new AdapterDegradedError(SOURCE_NAME, '/v1/workouts could not be reached', { cause })
    }
  }
}

/** The window is in the athlete's own calendar days, which is how a session's start is written. */
function isWithin(session: SprintSession, window: DateWindow): boolean {
  const day = session.startedAt.slice(0, 10)

  return day >= window.from && day <= window.to
}

function summaryOf(session: SprintSession): SessionSummary {
  return {
    id: session.sourceId.replace(/^myfreelap-/, ''),
    startedAt: session.startedAt,
    exerciseName: session.exerciseName,
    athleteRef: session.athleteRef,
    repCount: session.reps.length,
    bestS: session.summary.bestS,
  }
}

async function readJson(response: Response): Promise<unknown> {
  const contentType = response.headers.get('content-type') ?? ''
  if (!contentType.includes('json')) {
    throw degraded(`/v1/workouts answered with ${contentType || 'no content type'}, not data`)
  }

  try {
    return (await response.json()) as unknown
  } catch (cause) {
    throw new AdapterDegradedError(SOURCE_NAME, '/v1/workouts answered with unreadable data', { cause })
  }
}

function degraded(reason: string): AdapterDegradedError {
  return new AdapterDegradedError(SOURCE_NAME, reason)
}
