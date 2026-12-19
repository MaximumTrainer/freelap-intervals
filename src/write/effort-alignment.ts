import type { SprintSession } from '~/domain/sprint-session'
import { roundTo, speedFrom } from '~/domain/units'
import type { IcuStreams } from '~/icu/intervals-icu-client'

export interface Effort {
  /** Seconds from the start of the recording, as its own time stream counts them. */
  readonly startS: number
  readonly endS: number
}

export interface RepPlacement {
  readonly startS: number
  readonly endS: number
}

/** A burst shorter than this is a GPS blip, not a sprint. */
const MIN_EFFORT_SAMPLES = 2
/** A dip this short inside a sprint is the watch smoothing, not the athlete stopping. */
const MAX_DIP_S = 2
/** A watch reads a sprint's speed low and late; half the Freelap average still clears any jog. */
const THRESHOLD_SHARE_OF_REP_SPEED = 0.5
const TIME_PRECISION = 3
/** Where a rep's own speed is unknown: above a jog (1–3.5 m/s on real recordings), below a sprint (7–8). */
const SPRINT_FLOOR_MPS = 4.5
/** The app logs a result within seconds of the finish; a sprint further off than this is another rep. */
const MAX_LOGGED_GAP_S = 60

/**
 * The sprints a watch recorded: each run of samples at or above `thresholdMps`, with short dips
 * bridged and lone fast samples dropped.
 */
export function findEfforts(streams: Pick<IcuStreams, 'time' | 'velocity_smooth'>, thresholdMps: number): Effort[] {
  const speeds = streams.velocity_smooth ?? []
  const efforts: Array<{ startS: number; endS: number; samples: number }> = []

  streams.time.forEach((timeS, index) => {
    if ((speeds[index] ?? 0) < thresholdMps) return

    const current = efforts.at(-1)
    if (current && timeS - current.endS <= MAX_DIP_S) {
      current.endS = timeS
      current.samples += 1
      return
    }
    efforts.push({ startS: timeS, endS: timeS, samples: 1 })
  })

  return efforts
    .filter((effort) => effort.samples >= MIN_EFFORT_SAMPLES)
    .map(({ startS, endS }) => ({ startS, endS }))
}

/**
 * Where each rep of a session that carries no time of day was run, read off the watch's own
 * speed trace. A rep the app logged a time for goes on the sprint finishing nearest that time.
 * Otherwise the reps take the run of consecutive efforts, one per rep, that sits closest to the
 * session's anchor — its last rep when the workout was stamped, its first otherwise. Null when
 * the recording cannot account for every rep, so the caller can say so rather than guess.
 */
export function placeRepsOnEfforts(
  session: SprintSession,
  streams: Pick<IcuStreams, 'time' | 'velocity_smooth'>,
  activityStartEpochMs: number,
): RepPlacement[] | null {
  const efforts = findEfforts(streams, thresholdFor(session))
  const repCount = session.reps.length
  if (efforts.length < repCount) return null

  const run = isLogged(session)
    ? nearestLogged(session, efforts, activityStartEpochMs)
    : closestRun(efforts, repCount, anchorOf(session, activityStartEpochMs))
  if (!run) return null

  return session.reps.map((rep, offset) => {
    const startS = run[offset]!.startS
    return { startS, endS: roundTo(startS + rep.totalS, TIME_PRECISION) }
  })
}

/** How many sprints the recording holds by the measure used to place this session's reps. */
export function sprintCountFor(session: SprintSession, streams: Pick<IcuStreams, 'time' | 'velocity_smooth'>): number {
  return findEfforts(streams, thresholdFor(session)).length
}

interface Anchor {
  readonly atS: number
  readonly onLastRep: boolean
}

function anchorOf(session: SprintSession, activityStartEpochMs: number): Anchor {
  const stamp = session.workoutStampedAt ?? session.startedAt

  return {
    atS: (Date.parse(stamp) - activityStartEpochMs) / 1000,
    onLastRep: session.workoutStampedAt !== undefined,
  }
}

function closestRun(efforts: readonly Effort[], length: number, anchor: Anchor): Effort[] {
  const gapOf = (first: number): number => {
    const anchored = anchor.onLastRep ? efforts[first + length - 1]! : efforts[first]!
    return Math.abs(anchored.startS - anchor.atS)
  }

  let best = 0
  for (let first = 1; first + length <= efforts.length; first += 1) {
    if (gapOf(first) < gapOf(best)) best = first
  }

  return efforts.slice(best, best + length)
}

function isLogged(session: SprintSession): boolean {
  return session.reps.every((rep) => rep.recordedAt !== undefined)
}

/** For each rep in turn, the later sprint whose finish is nearest the app's log of it. */
function nearestLogged(
  session: SprintSession,
  efforts: readonly Effort[],
  activityStartEpochMs: number,
): Effort[] | null {
  const chosen: Effort[] = []
  let from = 0

  for (const rep of session.reps) {
    if (rep.recordedAt === undefined) return null

    const loggedS = (Date.parse(rep.recordedAt) - activityStartEpochMs) / 1000
    const gapOf = (effort: Effort): number => Math.abs(effort.startS + rep.totalS - loggedS)
    const candidates = efforts.slice(from)
    const nearest = candidates.reduce<Effort | null>(
      (best, effort) => (best && gapOf(best) <= gapOf(effort) ? best : effort),
      null,
    )
    if (!nearest || gapOf(nearest) > MAX_LOGGED_GAP_S) return null

    chosen.push(nearest)
    from = efforts.indexOf(nearest) + 1
  }

  return chosen
}

/**
 * Half the slowest rep's speed. A rep with no distance has no speed of its own, so it is taken
 * as at least a sprint's floor: faster than any jog between reps, slower than any timed sprint.
 */
function thresholdFor(session: SprintSession): number {
  const speeds = session.reps.map((rep) => rep.avgSpeedMps ?? speedFrom(rep.distanceM ?? 0, rep.totalS))
  const slowestMps = Math.min(...speeds)

  return slowestMps > 0 ? slowestMps * THRESHOLD_SHARE_OF_REP_SPEED : SPRINT_FLOOR_MPS
}
