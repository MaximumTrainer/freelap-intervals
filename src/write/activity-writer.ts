import { applyFreelapBlock, renderFreelapBlock, renderFreelapBlockFor } from '~/domain/description-block'
import { externalIdFor, externalIdForAll, freelapSessionIdsIn, sessionsCarriedBy } from '~/domain/freelap-link'
import { isFreelapInterval } from '~/domain/interval-naming'
import type { SprintSession } from '~/domain/sprint-session'
import type { SyncChoice } from '~/domain/sync-choice'
import { epochMsOfLocal } from '~/domain/zoned-time'
import type { IcuActivity, IcuInterval, IcuStreams, IntervalsIcuClient } from '~/icu/intervals-icu-client'

import { FREELAP_CUSTOM_FIELDS, customFieldValuesForAll } from './custom-fields'
import { encodeFitActivity } from './fit'
import { toIcuIntervals } from './interval-plan'
import { placeReps } from './rep-placement'
import { buildTimeline } from './session-timeline'

export type WriteStep = 'activity' | 'intervals' | 'custom-fields' | 'description'

export interface WriteRequest {
  /**
   * The sessions to write, in the order they were run. One is a one-to-one sync; several share
   * one watch recording (many-to-one), which only attaching can do.
   */
  readonly sessions: readonly SprintSession[]
  readonly choice: SyncChoice
  readonly athleteId: string
  readonly timezone: string
  /** Nudge, in seconds, applied when attaching to a watch recording whose clock drifted. */
  readonly offsetS?: number
  /**
   * intervals.icu refuses overlapping intervals, and tiles a recording with its own detected ones.
   * Only with this set are the athlete's intervals that overlap a Freelap rep dropped; otherwise
   * the sync stops before writing and says how many there are.
   */
  readonly replaceOverlappingIntervals?: boolean
}

export interface WriteOutcome {
  readonly activityId: string
  readonly mode: SyncChoice['mode']
  readonly completedSteps: readonly WriteStep[]
}

/**
 * Mode A was attempted against an activity with no recorded streams — the reps cannot be aligned
 * to the recording because there is no recording. The athlete should create a new activity instead.
 */
export class NoStreamsError extends Error {
  constructor(readonly activityId: string) {
    super(
      `Activity ${activityId} has no recorded data to align the reps against. `
        + 'Create a new activity from the Freelap timings instead.',
    )
    this.name = 'NoStreamsError'
  }
}

/** The activity's own intervals sit where the Freelap reps go, and replacing them was not asked for. */
export class OverlappingIntervalsError extends Error {
  constructor(readonly activityId: string, readonly overlapping: readonly IcuInterval[]) {
    super(
      `${overlapping.length} of the activity's own intervals overlap the Freelap reps on ${activityId}. `
        + 'intervals.icu will not hold both: re-run with --replace-overlapping to replace those, '
        + 'keeping every other interval.',
    )
    this.name = 'OverlappingIntervalsError'
  }
}

export type RollbackOutcome = 'ok' | 'failed' | 'skipped'

export class WriteStepError extends Error {
  constructor(
    readonly step: WriteStep,
    readonly completedSteps: readonly WriteStep[],
    cause: unknown,
    readonly rollback: RollbackOutcome = 'skipped',
  ) {
    super(`Sync failed at the ${step} step: ${(cause as Error).message}`, { cause })
    this.name = 'WriteStepError'
  }
}

/**
 * Writes a session into intervals.icu, either by creating an activity from a synthetic FIT file
 * or by layering Freelap precision onto a watch recording that already exists.
 *
 * Steps run in a fixed order — activity, intervals, custom fields, description — so a failure
 * half way through can be reported against the step it stopped at, and resumed. When a step
 * fails, the writer compensates the completed steps in reverse order before rethrowing.
 */
export class ActivityWriter {
  constructor(private readonly icu: IntervalsIcuClient) {}

  async write(request: WriteRequest): Promise<WriteOutcome> {
    const completed: WriteStep[] = []
    const step = async <T>(name: WriteStep, run: () => Promise<T>): Promise<T> => {
      try {
        const result = await run()
        completed.push(name)
        return result
      } catch (cause) {
        throw new WriteStepError(name, completed, cause)
      }
    }

    const activity = await step('activity', () => this.openActivity(request))
    const streams = await this.icu.getStreams(activity.id)

    if (request.choice.mode === 'attach' && streams.time.length === 0) {
      throw new WriteStepError('intervals', ['activity'], new NoStreamsError(activity.id))
    }

    const snapshot = request.choice.mode === 'attach'
      ? await this.captureSnapshot(activity.id)
      : null

    try {
      await step('intervals', () => this.writeIntervals(request, activity, streams))
      await step('custom-fields', () => this.writeCustomFields(request, activity.id))
      await step('description', () => this.writeDescription(request, activity))
    } catch (error) {
      if (!(error instanceof WriteStepError)) throw error

      const rollback = await this.compensate(activity.id, request.choice.mode, snapshot, completed)
      throw new WriteStepError(error.step, error.completedSteps, error.cause, rollback)
    }

    return { activityId: activity.id, mode: request.choice.mode, completedSteps: completed }
  }

  private async captureSnapshot(activityId: string): Promise<ActivitySnapshot> {
    const [activity, intervals] = await Promise.all([
      this.icu.getActivity(activityId),
      this.icu.getIntervals(activityId),
    ])

    return {
      intervals,
      description: activity.description ?? null,
      externalId: activity.external_id ?? null,
      customFields: activity.custom_fields ?? {},
    }
  }

  private async compensate(
    activityId: string,
    mode: 'create-new' | 'attach',
    snapshot: ActivitySnapshot | null,
    completed: readonly WriteStep[],
  ): Promise<RollbackOutcome> {
    try {
      if (mode === 'create-new') {
        await this.icu.deleteActivity(activityId)
        return 'ok'
      }

      if (!snapshot) return 'skipped'

      for (const completedStep of [...completed].reverse()) {
        switch (completedStep) {
          case 'activity':
            break
          case 'intervals':
            await this.icu.putIntervals(activityId, snapshot.intervals)
            break
          case 'custom-fields':
            await this.icu.setCustomFields(activityId, snapshot.customFields)
            break
          case 'description':
            await this.icu.updateActivity(activityId, {
              description: snapshot.description,
              ...(snapshot.externalId === null ? {} : { external_id: snapshot.externalId }),
            })
            break
        }
      }

      return 'ok'
    } catch {
      return 'failed'
    }
  }

  private async openActivity(request: WriteRequest): Promise<IcuActivity> {
    if (request.choice.mode !== 'attach') return this.uploadSyntheticActivity(request)

    const activity = await this.icu.getActivity(request.choice.activityId)
    refuseIfOwnedByAnotherSession(activity, request.sessions)

    return activity
  }

  private async uploadSyntheticActivity(request: WriteRequest): Promise<IcuActivity> {
    const [session, ...others] = request.sessions
    if (!session || others.length > 0) throw new Error('A new activity is made from exactly one Freelap session')

    const timeline = buildTimeline(session)

    return this.icu.uploadActivity(request.athleteId, {
      filename: `${session.sourceId}.fit`,
      bytes: encodeFitActivity({
        startEpochMs: timeline.startEpochMs,
        sport: session.sport === 'cycling' ? 'cycling' : 'running',
        durationS: timeline.durationS,
        totalDistanceM: timeline.totalDistanceM,
        records: timeline.records,
        laps: timeline.laps,
      }),
      name: activityNameFor(session),
      description: renderFreelapBlock(session),
      externalId: externalIdFor(session),
    })
  }

  private async writeIntervals(request: WriteRequest, activity: IcuActivity, streams: IcuStreams): Promise<void> {
    const planned = placeReps({
      sessions: request.sessions,
      activityStartEpochMs: epochMsOfLocal(activity.start_date_local, request.timezone),
      streams,
      mode: request.choice.mode,
      ...(request.offsetS === undefined ? {} : { offsetS: request.offsetS }),
    })

    const ours = toIcuIntervals(planned, streams.time)

    if (request.choice.mode === 'attach') {
      const theirs = (await this.icu.getIntervals(activity.id)).filter((interval) => !isFreelapInterval(interval.name))
      const overlapping = theirs.filter((interval) => ours.some((rep) => overlaps(interval, rep)))
      if (overlapping.length > 0 && !request.replaceOverlappingIntervals) {
        throw new OverlappingIntervalsError(activity.id, overlapping)
      }

      const kept = theirs.filter((interval) => !overlapping.includes(interval))
      await this.icu.putIntervals(activity.id, [...kept, ...ours].sort(byStartIndex))
    } else {
      await this.icu.putIntervals(activity.id, ours)
    }
  }

  private async writeCustomFields(request: WriteRequest, activityId: string): Promise<void> {
    await this.icu.ensureCustomFields(request.athleteId, FREELAP_CUSTOM_FIELDS)
    await this.icu.setCustomFields(activityId, customFieldValuesForAll(request.sessions))
  }

  private async writeDescription(request: WriteRequest, activity: IcuActivity): Promise<void> {
    const description = applyFreelapBlock(activity.description, renderFreelapBlockFor(request.sessions))

    await this.icu.updateActivity(activity.id, {
      description,
      ...(claimsExternalId(activity, request.sessions) ? { external_id: externalIdForAll(request.sessions) } : {}),
    })
  }
}

export function activityNameFor(session: SprintSession): string {
  return `${session.exerciseName} (Freelap)`
}

interface ActivitySnapshot {
  readonly intervals: readonly IcuInterval[]
  readonly description: string | null
  readonly externalId: string | null
  readonly customFields: Readonly<Record<string, number | string>>
}

function overlaps(left: IcuInterval, right: IcuInterval): boolean {
  return left.start_index < right.end_index && right.start_index < left.end_index
}

function byStartIndex(left: IcuInterval, right: IcuInterval): number {
  return left.start_index - right.start_index
}

/**
 * A `freelap:` external id naming a session outside this sync means another sync owns some of
 * this activity's intervals. Rewriting them would silently destroy it, so we stop instead —
 * which is also why one workout of a group cannot be re-synced without the rest.
 */
function refuseIfOwnedByAnotherSession(activity: IcuActivity, sessions: readonly SprintSession[]): void {
  const ours = new Set(sessions.map((session) => session.sourceId))
  const stranger = sessionsCarriedBy(activity).find((owner) => !ours.has(owner))
  if (stranger === undefined) return

  throw new Error(`Activity ${activity.id} already carries Freelap session ${stranger}`)
}

/**
 * The external id is ours to set when the activity has none, or when it names only sessions in
 * this sync — so a one-to-one activity grows into a group's. Another source's id is left alone.
 */
function claimsExternalId(activity: IcuActivity, sessions: readonly SprintSession[]): boolean {
  if (!activity.external_id) return true

  const owners = freelapSessionIdsIn(activity.external_id)
  const ours = new Set(sessions.map((session) => session.sourceId))

  return owners.length > 0 && owners.every((owner) => ours.has(owner))
}
