import type { Rep, Sport, Split, SprintSession } from '~/domain/sprint-session'
import { summariseReps } from '~/domain/sprint-session'
import { roundTo } from '~/domain/units'
import { formatOffset, offsetMinutesAt, toLocalIso } from '~/domain/zoned-time'

import { freelapTimeS } from '../csv/workout-export'
import { AdapterDegradedError } from '../freelap-source'

export interface MyFreelapWorkoutSettings {
  readonly timezone: string
  readonly sport: Sport
}

const SOURCE = 'MyFreelap API'
const UNKNOWN_ATHLETE = 'unknown'

/**
 * The workouts the MyFreelap app syncs from `GET /v1/workouts?modifiedSince=…`: an envelope whose
 * `created` and `updated` lists carry whole workouts. Unlike the CSV export, each result carries
 * `mills`, the moment the app logged it, which is what lets a rep be told apart from a stride
 * the watch also saw. See docs/myfreelap-api.md for the captured shape.
 */
export function readMyFreelapWorkouts(payload: unknown, settings: MyFreelapWorkoutSettings): SprintSession[] {
  const workouts = workoutsIn(payload)

  return workouts
    .map((workout, offset) => readWorkout(workout, offset, settings))
    .filter((session): session is SprintSession => session !== null)
    .sort((left, right) => left.startedAt.localeCompare(right.startedAt))
}

type Fields = Readonly<Record<string, unknown>>

function workoutsIn(payload: unknown): Fields[] {
  const envelope = asFields(payload)
  const created: unknown = envelope?.created
  const updated: unknown = envelope?.updated ?? []
  if (!Array.isArray(created) || !Array.isArray(updated)) throw degraded('the payload had no list of created workouts')

  const listed: readonly unknown[] = created.concat(updated)

  return listed.map((workout, offset) => {
    const fields = asFields(workout)
    if (!fields) throw degraded(`workout ${offset + 1} was not an object`)
    return fields
  })
}

/** A workout in which nothing was timed is no session at all, and is left out. */
function readWorkout(workout: Fields, offset: number, settings: MyFreelapWorkoutSettings): SprintSession | null {
  const where = `workout ${offset + 1}`
  const id = text(workout.id, `${where} id`)
  const stampedAt = zonedInstant(text(workout.workoutDateTime, `${where} date`), settings.timezone)
  const lapLengthsM = lapLengthsOf(workout.distances)
  const distanceM = lapLengthsM.length === 0 ? null : roundTo(lapLengthsM.reduce((sum, m) => sum + m, 0), 1)
  const results = timedResults(workout.athletesResults, where)
  if (results.length === 0) return null

  const reps = results.map((result, index) => repOf(result, index, distanceM, lapLengthsM))

  return {
    sourceId: `myfreelap-${id}`,
    athleteRef: textOr(results[0]?.initials, UNKNOWN_ATHLETE),
    startedAt: stampedAt,
    workoutStampedAt: stampedAt,
    sport: settings.sport,
    exerciseName: textOr(workout.name, 'Freelap workout'),
    distanceM,
    reps,
    summary: summariseReps(reps),
  }
}

/** A result the pods timed: it has a time, and the app did not mark it invalid with a negative value. */
function timedResults(value: unknown, where: string): Fields[] {
  if (!Array.isArray(value)) throw degraded(`${where} had no list of results`)

  return value
    .map((result) => asFields(result) ?? {})
    .filter((result) => freelapTimeS(textOr(result.time, '')) !== null && Number(result.lapValue) >= 0)
    .sort((left, right) => Number(left.num) - Number(right.num))
}

function repOf(result: Fields, offset: number, distanceM: number | null, lapLengthsM: readonly number[]): Rep {
  const mills = Number(result.mills)

  return {
    index: offset + 1,
    wallClock: null,
    ...(Number.isFinite(mills) ? { recordedAt: new Date(mills).toISOString() } : {}),
    totalS: freelapTimeS(textOr(result.time, '')) ?? 0,
    splits: splitsOf(result.laps, lapLengthsM),
    distanceM,
    avgSpeedMps: null,
    maxSpeedMps: null,
  }
}

/** The finish repeats the rep time, so only the boundaries between laps become splits. */
function splitsOf(value: unknown, lapLengthsM: readonly number[]): Split[] {
  const laps = Array.isArray(value) ? value.map((lap) => asFields(lap) ?? {}) : []
  if (laps.length < 2 || laps.length !== lapLengthsM.length) return []

  const inOrder = [...laps].sort((left, right) => Number(left.positionN) - Number(right.positionN))
  const splits: Split[] = []
  let atM = 0

  for (const [position, lap] of inOrder.slice(0, -1).entries()) {
    const elapsedS = freelapTimeS(textOr(lap.splitTime, ''))
    if (elapsedS === null) return []

    atM += lapLengthsM[position] ?? 0
    splits.push({ atM, elapsedS })
  }

  return splits
}

/** "40.0,20.0": the length of each lap, in metres, as the workout was set up. */
function lapLengthsOf(value: unknown): number[] {
  if (typeof value !== 'string' || value.trim() === '') return []

  const lengths = value.split(',').map(Number)
  return lengths.every((length) => Number.isFinite(length) && length > 0) ? lengths : []
}

/** The API's instants are UTC; a session's are written in the athlete's own zone. */
function zonedInstant(iso: string, timezone: string): string {
  const instantMs = Date.parse(iso)
  if (!Number.isFinite(instantMs)) throw degraded(`the workout date "${iso}" was not an ISO date`)

  return `${toLocalIso(instantMs, timezone)}${formatOffset(offsetMinutesAt(instantMs, timezone))}`
}

function asFields(value: unknown): Fields | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Fields) : null
}

function text(value: unknown, what: string): string {
  if (typeof value === 'string' && value !== '') return value

  throw degraded(`${what} was ${value === undefined ? 'missing' : JSON.stringify(value)} where text was expected`)
}

function textOr(value: unknown, fallback: string): string {
  return typeof value === 'string' && value !== '' ? value : fallback
}

function degraded(reason: string): AdapterDegradedError {
  return new AdapterDegradedError(SOURCE, reason)
}
