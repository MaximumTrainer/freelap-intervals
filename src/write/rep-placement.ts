import { intervalNameFor } from '~/domain/interval-naming'
import type { Rep, SprintSession } from '~/domain/sprint-session'
import type { SyncMode } from '~/domain/sync-choice'
import type { IcuStreams } from '~/icu/intervals-icu-client'

import { placeRepsOnEfforts, sprintCountFor } from './effort-alignment'
import type { PlannedInterval } from './interval-plan'
import { planIntervals } from './interval-plan'
import { buildTimeline } from './session-timeline'

export interface PlacementRequest {
  /** Every session written to the activity, in the order they were run. */
  readonly sessions: readonly SprintSession[]
  readonly activityStartEpochMs: number
  readonly streams: Pick<IcuStreams, 'time' | 'velocity_smooth'>
  readonly mode: SyncMode
  /** Manual nudge, in seconds, applied on top of wherever the reps were placed. */
  readonly offsetS?: number
}

/** A planned interval together with the rep it stands for, so read-back can compare durations. */
export interface PlacedRep extends PlannedInterval {
  readonly rep: Rep
}

/**
 * The reps could not be placed on the recording with any confidence. Nothing is written: a guess
 * would put Freelap's precise times on the wrong stretch of the athlete's run.
 */
export class RepPlacementError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'RepPlacementError'
  }
}

/**
 * Where every rep of every session falls on the activity's clock. Reps that carry their own time
 * of day are placed by it. A stamped workout with no time per rep, attached to a watch recording,
 * is placed on the sprints that recording shows. Sessions sharing an activity are numbered sets,
 * and may not claim the same stretch of it.
 */
export function placeReps(request: PlacementRequest): PlacedRep[] {
  const numbered = request.sessions.length > 1
  const placed = request.sessions.flatMap((session, offset) =>
    placeSession(session, request, numbered ? offset + 1 : undefined),
  )

  refuseOverlaps(placed)

  return placed
}

function placeSession(session: SprintSession, request: PlacementRequest, setNumber: number | undefined): PlacedRep[] {
  if (request.mode === 'attach' && isStampedWithoutRepClocks(session)) {
    return placeOnSprints(session, request, setNumber)
  }

  const planned = planIntervals(session, buildTimeline(session), {
    originEpochMs: request.activityStartEpochMs,
    ...(request.offsetS === undefined ? {} : { offsetS: request.offsetS }),
    ...(setNumber === undefined ? {} : { setNumber }),
  })

  return planned.map((interval, offset) => ({ ...interval, rep: session.reps[offset]! }))
}

function isStampedWithoutRepClocks(session: SprintSession): boolean {
  return session.workoutStampedAt !== undefined && session.reps.every((rep) => rep.wallClock === null)
}

function placeOnSprints(session: SprintSession, request: PlacementRequest, setNumber: number | undefined): PlacedRep[] {
  const placements = placeRepsOnEfforts(session, request.streams, request.activityStartEpochMs)
  if (!placements) throw new RepPlacementError(whyUnplaced(session, request))

  const shiftS = request.offsetS ?? 0

  return session.reps.map((rep, offset) => ({
    repIndex: rep.index,
    name: intervalNameFor(session, rep, setNumber),
    startS: placements[offset]!.startS + shiftS,
    endS: placements[offset]!.endS + shiftS,
    rep,
  }))
}

function whyUnplaced(session: SprintSession, request: PlacementRequest): string {
  if (session.reps.every((rep) => rep.recordedAt !== undefined)) {
    return `MyFreelap logged a rep of "${session.exerciseName}" where the recording shows no sprint within a minute. `
      + 'Was the watch paused, or is this another recording?'
  }

  return `Found ${sprintCountFor(session, request.streams)} sprints in the recording for ${session.reps.length} reps `
    + `of "${session.exerciseName}". Check this is the recording the workout was run in.`
}

function refuseOverlaps(placed: readonly PlacedRep[]): void {
  const inTimeOrder = [...placed].sort((left, right) => left.startS - right.startS)

  inTimeOrder.slice(1).forEach((interval, offset) => {
    const previous = inTimeOrder[offset]!
    if (interval.startS < previous.endS) {
      throw new RepPlacementError(`${previous.name} and ${interval.name} land on the same stretch of the recording`)
    }
  })
}
