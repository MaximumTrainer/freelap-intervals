import { createHash } from 'node:crypto'

import { renderFreelapBlockFor, withoutFreelapBlock } from '~/domain/description-block'
import { freelapSessionIdsIn, sessionsCarriedBy } from '~/domain/freelap-link'
import { intervalNameFor, isFreelapInterval } from '~/domain/interval-naming'
import type { SprintSession } from '~/domain/sprint-session'
import type { SyncChoice } from '~/domain/sync-choice'
import { epochMsOfLocal } from '~/domain/zoned-time'
import type { IcuStreams, IntervalsIcuClient } from '~/icu/intervals-icu-client'
import type { MappingOverrides, UnmappedColumn } from '~/ingest/csv/column-mapping'
import type { CsvImportOptions } from '~/ingest/csv/csv-adapter'
import type { DateWindow, FreelapSource } from '~/ingest/freelap-source'
import { readMyFreelapWorkouts } from '~/ingest/myfreelap/myfreelap-workouts'
import { inspectCsv, readSessions } from '~/ingest/csv/csv-adapter'
import type { LedgerEntry, SyncLedger } from '~/ledger/sync-ledger'
import type { ActivityCandidate } from '~/match/matcher'
import { rankCandidates, searchWindowFor } from '~/match/matcher'
import { suggestOffset } from '~/match/offset-suggestion'
import type { VerificationReport } from '~/verify/verifier'
import { verifySync } from '~/verify/verifier'
import { ActivityWriter, WriteStepError } from '~/write/activity-writer'
import type { PlannedInterval } from '~/write/interval-plan'
import { planIntervals } from '~/write/interval-plan'
import type { PlacementRequest } from '~/write/rep-placement'
import { RepPlacementError, placeReps } from '~/write/rep-placement'
import type { SessionTimeline } from '~/write/session-timeline'
import { buildTimeline } from '~/write/session-timeline'
import { customFieldValuesForAll } from '~/write/custom-fields'

import type { SessionRepository } from './session-repository'
import { InMemorySessionRepository } from './session-repository'

export interface SyncApplicationOptions {
  readonly icu: IntervalsIcuClient
  readonly ledger: SyncLedger
  readonly athleteId: string
  /**
   * Falls back to the timezone intervals.icu holds for the athlete, which only an API key or a token
   * with SETTINGS:READ may read: an app signed in with ACTIVITY:WRITE must give one.
   */
  readonly timezone?: string
  readonly sessions?: SessionRepository
  readonly csv?: CsvImportOptions
  readonly now?: () => Date
}

export interface SyncPlan {
  readonly session: SprintSession
  readonly candidates: readonly ActivityCandidate[]
  readonly recommendation: SyncChoice
  readonly needsConfirmation: boolean
  readonly previousSync: LedgerEntry | null
}

export interface SyncOutcome {
  readonly activityId: string
  readonly mode: SyncChoice['mode']
  readonly verification: VerificationReport
  readonly entry: LedgerEntry
  /** Set when the write was skipped because the content, activity and offset are unchanged. */
  readonly skipped?: true
}

/** What taking a sync back off an activity removed, and which sessions no longer own it. */
export interface UnsyncOutcome {
  readonly activityId: string
  readonly sourceIds: readonly string[]
  readonly intervalsRemoved: number
}

export interface CsvImportResult {
  readonly sessions: SprintSession[]
  readonly fingerprint: string
  readonly unmapped: readonly UnmappedColumn[]
}

export interface SyncPreview {
  /** The watch recording to line the reps up against, thinned out for drawing. */
  readonly stream: { readonly time: number[]; readonly speed: number[] } | null
  /** Where each rep starts, in seconds from the start of that activity. */
  readonly repOffsetsS: number[]
  /** True when the recommended activity exists but has no recorded streams (Mode A cannot work). */
  readonly noStreams?: boolean
  /** Clock offset suggested by cross-correlating rep windows against the speed stream. */
  readonly suggestedOffsetS: number | null
}

export interface SyncOptions {
  /** Nudge, in seconds, for clock drift when attaching to a watch recording. */
  readonly offsetS?: number
  /** Bypass the content-hash short-circuit and force a full write. */
  readonly force?: boolean
  /** Drop the activity's own intervals where they overlap a Freelap rep; see `WriteRequest`. */
  readonly replaceOverlappingIntervals?: boolean
}

/**
 * The use cases a UI or CLI drives: import a Freelap export, work out where it should land,
 * write it, and read it back to prove the write landed.
 */
export class SyncApplication {
  private readonly icu: IntervalsIcuClient
  private readonly ledger: SyncLedger
  private readonly sessions: SessionRepository
  private readonly writer: ActivityWriter
  private readonly now: () => Date
  private resolvedTimezone: string | null

  constructor(private readonly options: SyncApplicationOptions) {
    this.icu = options.icu
    this.ledger = options.ledger
    this.sessions = options.sessions ?? new InMemorySessionRepository()
    this.writer = new ActivityWriter(options.icu)
    this.now = options.now ?? (() => new Date())
    this.resolvedTimezone = options.timezone ?? null
  }

  /** Imports a MyFreelap CSV export. */
  async importCsv(text: string, overrides: MappingOverrides = {}): Promise<SprintSession[]> {
    return (await this.importCsvExport(text, overrides)).sessions
  }

  /**
   * Imports an export and reports the layout it came in: its fingerprint, so a mapping can be
   * remembered against it, and any column we could not place, so the athlete can explain it.
   */
  async importCsvExport(text: string, overrides: MappingOverrides = {}): Promise<CsvImportResult> {
    const inspection = inspectCsv(text, overrides)
    const sessions = readSessions(text, {
      timezone: await this.timezone(),
      ...this.options.csv,
      columnOverrides: overrides,
    })

    return {
      sessions: await this.importSessions(sessions),
      fingerprint: inspection.fingerprint,
      unmapped: inspection.unmapped,
    }
  }

  /**
   * Imports the workouts MyFreelap's own API returns. Each rep keeps the moment the app logged it,
   * which tells a rep apart from a stride when the reps are placed on a watch recording.
   */
  async importMyFreelapWorkouts(json: string): Promise<SprintSession[]> {
    const sessions = readMyFreelapWorkouts(parsedWorkouts(json), {
      timezone: await this.timezone(),
      sport: this.options.csv?.sport ?? 'run',
    })

    return this.importSessions(sessions)
  }

  /**
   * Takes already-normalised sessions from any Freelap source. A future MyFreelap web adapter
   * joins here, without the rest of the application knowing where the sessions came from.
   */
  async importSessions(sessions: readonly SprintSession[]): Promise<SprintSession[]> {
    for (const session of sessions) await this.sessions.save(session)

    return [...sessions]
  }

  /**
   * Imports every session a Freelap source holds for the window, on the athlete's action: the
   * hosted app reads MyFreelap's own API this way, where the CLI reads a saved copy of it.
   */
  async importFrom(source: FreelapSource, window: DateWindow): Promise<SprintSession[]> {
    const summaries = await source.listSessions(window)
    const sessions = await Promise.all(summaries.map((summary) => source.getSession(summary.id)))

    return this.importSessions(sessions)
  }

  async importedSessions(): Promise<SprintSession[]> {
    return this.sessions.all()
  }

  async findSession(sourceId: string): Promise<SprintSession | null> {
    return this.sessions.find(sourceId)
  }

  async planSync(sourceId: string): Promise<SyncPlan> {
    const session = await this.requireSession(sourceId)
    const timezone = await this.timezone()
    const previousSync = await this.ledger.findBySourceId(sourceId)

    const activities = await this.icu.listActivities(this.options.athleteId, searchWindowFor(session, timezone))
    const match = rankCandidates({
      session,
      activities,
      timezone,
      linkedElsewhere: await this.ledger.activityIdsLinkedElsewhere(sourceId),
      ...(previousSync ? { linkedToThisSession: previousSync.activityId } : {}),
    })

    return { session, previousSync, ...match }
  }

  /** Writes one Freelap session to intervals.icu (one-to-one) and reads it back. */
  async sync(sourceId: string, choice: SyncChoice, options: SyncOptions = {}): Promise<SyncOutcome> {
    return this.syncMany([sourceId], choice, options)
  }

  /**
   * Writes several Freelap sessions onto the one watch recording they were all run in
   * (many-to-one): each becomes a numbered set of intervals, all share one description block and
   * one set of custom fields, and the activity is claimed for all of them together. A group of
   * one is exactly `sync`.
   */
  async syncMany(sourceIds: readonly string[], choice: SyncChoice, options: SyncOptions = {}): Promise<SyncOutcome> {
    const sessions = await this.sessionsInRunOrder(sourceIds)
    if (sessions.length > 1 && choice.mode === 'create-new') {
      throw new Error(
        'Several Freelap workouts cannot be made into one new activity: attach them to the recording they were run in, '
          + 'or sync each on its own.',
      )
    }

    const hash = intendedContentHash(sessions)
    const skip = !options.force && await this.canSkipWrite(sessions, choice, hash, options.offsetS)
    if (!skip) return this.fullSync(sessions, choice, options)

    const verification = await this.verifyWrite(sessions, skip.activityId, skip.mode, options)
    if (verification.status === 'fail') return this.fullSync(sessions, choice, options)

    const entry = await this.recordEach(sessions, (session) => ({
      ...skip,
      sourceId: session.sourceId,
      status: 'synced',
      syncedAt: this.now().toISOString(),
      verification,
    }))

    return { activityId: skip.activityId, mode: skip.mode, verification, entry, skipped: true }
  }

  private async fullSync(
    sessions: readonly SprintSession[],
    choice: SyncChoice,
    options: SyncOptions,
  ): Promise<SyncOutcome> {
    const hash = intendedContentHash(sessions)
    const outcome = await this.writeOrRecordFailure(sessions, choice, options)
    const verification = await this.verifyWrite(sessions, outcome.activityId, outcome.mode, options)

    const entry = await this.recordEach(sessions, (session) => ({
      sourceId: session.sourceId,
      activityId: outcome.activityId,
      mode: outcome.mode,
      status: verification.status === 'fail' ? 'failed' : 'synced',
      contentHash: hash,
      syncedAt: this.now().toISOString(),
      ...(options.offsetS === undefined ? {} : { offsetS: options.offsetS }),
      verification,
    }))

    return { activityId: outcome.activityId, mode: outcome.mode, verification, entry }
  }

  private async verifyWrite(
    sessions: readonly SprintSession[],
    activityId: string,
    mode: SyncChoice['mode'],
    options: SyncOptions,
  ): Promise<VerificationReport> {
    return verifySync(this.icu, {
      sessions,
      activityId,
      mode,
      timezone: await this.timezone(),
      ...(options.offsetS === undefined ? {} : { offsetS: options.offsetS }),
    })
  }

  /** One ledger entry per session, so each can be found by its own id. Returns the last saved. */
  private async recordEach(
    sessions: readonly SprintSession[],
    entryFor: (session: SprintSession) => LedgerEntry,
  ): Promise<LedgerEntry> {
    const entries = sessions.map(entryFor)
    for (const entry of entries) await this.ledger.save(entry)

    return entries.at(-1)!
  }

  /** Unchanged only if every session of the group was last written, together, to the same place. */
  private async canSkipWrite(
    sessions: readonly SprintSession[],
    choice: SyncChoice,
    hash: string,
    offsetS: number | undefined,
  ): Promise<LedgerEntry | null> {
    if (choice.mode === 'create-new') return null

    const previous = await Promise.all(sessions.map((session) => this.ledger.findBySourceId(session.sourceId)))
    const unchanged = previous.every((entry) =>
      entry !== null
      && entry.status === 'synced'
      && entry.verification?.status === 'pass'
      && entry.contentHash === hash
      && entry.activityId === choice.activityId
      && (entry.offsetS ?? 0) === (offsetS ?? 0))

    return unchanged ? previous[0] ?? null : null
  }

  /**
   * The picture behind the review screen: the candidate activity's own speed trace, and where the
   * Freelap reps would fall on it, so a clock offset can be judged by eye before anything is written.
   */
  async previewFor(plan: SyncPlan): Promise<SyncPreview> {
    const timeline = buildTimeline(plan.session)

    if (plan.recommendation.mode !== 'attach') {
      return {
        stream: null,
        repOffsetsS: timeline.laps.map((lap) => lap.startS),
        suggestedOffsetS: null,
      }
    }

    const activityId = plan.recommendation.activityId
    const [activity, streams] = await Promise.all([this.icu.getActivity(activityId), this.icu.getStreams(activityId)])
    const planned = placeRepsOrLayOut(plan.session, timeline, {
      sessions: [plan.session],
      activityStartEpochMs: epochMsOfLocal(activity.start_date_local, await this.timezone()),
      streams,
      mode: 'attach',
    })

    const suggestion = suggestOffset({
      streamTimes: [...streams.time],
      speeds: [...(streams.velocity_smooth ?? [])],
      repWindows: planned.map((interval) => ({ startS: interval.startS, endS: interval.endS })),
      searchRangeS: 120,
    })

    return {
      stream: thinnedForDrawing(streams),
      repOffsetsS: planned.map((interval) => interval.startS),
      suggestedOffsetS: suggestion?.offsetS ?? null,
      ...(streams.time.length === 0 ? { noStreams: true } : {}),
    }
  }

  /**
   * Takes what a sync wrote back off an activity — our intervals, our description block, our claim
   * in its external id where we made one — so the workouts can be written again, for instance from MyFreelap's API
   * rather than a CSV. The athlete's own intervals and prose are left as they were. Our session
   * field is emptied; the numeric summary fields stay until the next sync overwrites them, as
   * intervals.icu offers no confirmed way to clear a number.
   */
  async unsync(activityId: string): Promise<UnsyncOutcome> {
    const activity = await this.icu.getActivity(activityId)
    const sourceIds = sessionsCarriedBy(activity)
    if (sourceIds.length === 0) throw new Error(`Activity ${activityId} carries no Freelap sync`)

    const intervals = await this.icu.getIntervals(activityId)
    const theirs = intervals.filter((interval) => !isFreelapInterval(interval.name))
    await this.icu.putIntervals(activityId, theirs)
    await this.icu.updateActivity(activityId, {
      description: withoutFreelapBlock(activity.description),
      ...(freelapSessionIdsIn(activity.external_id).length > 0 ? { external_id: '' } : {}),
    })
    if (activity.custom_fields?.FlSessionId !== undefined) {
      await this.icu.setCustomFields(activityId, { FlSessionId: '' })
    }

    return { activityId, sourceIds, intervalsRemoved: intervals.length - theirs.length }
  }

  /**
   * Re-runs the read-back checks against what intervals.icu holds right now — for the whole
   * group when the session was written alongside others, since they share one activity.
   */
  async verify(sourceId: string): Promise<VerificationReport> {
    const entry = await this.ledger.findBySourceId(sourceId)
    if (!entry) throw new Error(`Session ${sourceId} has not been synced yet`)

    const sessions = await this.sessionsInRunOrder(await this.groupOf(sourceId, entry.activityId))
    const verification = await this.verifyWrite(sessions, entry.activityId, entry.mode, {})

    await this.recordEach(sessions, (session) => ({
      ...entry,
      sourceId: session.sourceId,
      status: verification.status === 'pass' ? 'synced' : 'drifted',
      verification,
    }))

    return verification
  }

  /** The sessions an activity says it carries, when this one is among them; otherwise just this one. */
  private async groupOf(sourceId: string, activityId: string): Promise<string[]> {
    const owners = sessionsCarriedBy(await this.icu.getActivity(activityId))

    return owners.includes(sourceId) ? owners : [sourceId]
  }

  private async sessionsInRunOrder(sourceIds: readonly string[]): Promise<SprintSession[]> {
    const sessions = await Promise.all([...new Set(sourceIds)].map((sourceId) => this.requireSession(sourceId)))

    return sessions.sort((left, right) => Date.parse(left.startedAt) - Date.parse(right.startedAt))
  }

  private async writeOrRecordFailure(
    sessions: readonly SprintSession[],
    choice: SyncChoice,
    options: SyncOptions,
  ): Promise<{ activityId: string; mode: SyncChoice['mode'] }> {
    try {
      return await this.writer.write({
        sessions,
        choice,
        athleteId: this.options.athleteId,
        timezone: await this.timezone(),
        ...(options.offsetS === undefined ? {} : { offsetS: options.offsetS }),
        ...(options.replaceOverlappingIntervals ? { replaceOverlappingIntervals: true } : {}),
      })
    } catch (error) {
      for (const session of sessions) await this.recordFailure(session, sessions, choice, error)
      throw error
    }
  }

  private async recordFailure(
    session: SprintSession,
    group: readonly SprintSession[],
    choice: SyncChoice,
    error: unknown,
  ): Promise<void> {
    const previous = await this.ledger.findBySourceId(session.sourceId)

    await this.ledger.save({
      sourceId: session.sourceId,
      activityId: choice.mode === 'attach' ? choice.activityId : (previous?.activityId ?? ''),
      mode: choice.mode,
      status: 'failed',
      contentHash: intendedContentHash(group),
      syncedAt: this.now().toISOString(),
      ...(error instanceof WriteStepError ? {
        failedStep: error.step,
        completedSteps: error.completedSteps,
        rollback: error.rollback,
      } : {}),
    })
  }

  private async requireSession(sourceId: string): Promise<SprintSession> {
    const session = await this.sessions.find(sourceId)
    if (!session) throw new Error(`No imported session with id ${sourceId}`)

    return session
  }

  private async timezone(): Promise<string> {
    this.resolvedTimezone ??= (await this.icu.athlete(this.options.athleteId)).timezone
    return this.resolvedTimezone
  }
}

/**
 * Everything this integration intends to write, hashed — an unchanged hash means an unchanged
 * sync. A group of one hashes exactly as a single session always has.
 */
export function intendedContentHash(sessions: readonly SprintSession[]): string {
  const numbered = sessions.length > 1
  const intent = {
    block: renderFreelapBlockFor(sessions),
    intervals: sessions.flatMap((session, offset) =>
      session.reps.map((rep) => intervalNameFor(session, rep, numbered ? offset + 1 : undefined)),
    ),
    fields: customFieldValuesForAll(sessions),
  }

  return createHash('sha256').update(JSON.stringify(intent)).digest('hex').slice(0, 16)
}

/**
 * The review screen shows the reps where a sync would put them. When they cannot be placed on
 * this recording the sync will refuse and say why; the preview falls back to the session's own
 * spacing so there is still something to look at.
 */
function placeRepsOrLayOut(
  session: SprintSession,
  timeline: SessionTimeline,
  request: PlacementRequest,
): readonly PlannedInterval[] {
  try {
    return placeReps(request)
  } catch (error) {
    if (!(error instanceof RepPlacementError)) throw error
    return planIntervals(session, timeline, { originEpochMs: request.activityStartEpochMs })
  }
}

const PREVIEW_POINTS = 300

/** Streams can hold hours of samples; a review drawing needs a few hundred. */
function thinnedForDrawing(streams: IcuStreams): { time: number[]; speed: number[] } | null {
  const speeds = streams.velocity_smooth
  if (!speeds || streams.time.length === 0) return null

  const step = Math.max(1, Math.ceil(streams.time.length / PREVIEW_POINTS))
  const time: number[] = []
  const speed: number[] = []

  for (let index = 0; index < streams.time.length; index += step) {
    time.push(streams.time[index]!)
    speed.push(speeds[index] ?? 0)
  }

  return { time, speed }
}

function parsedWorkouts(json: string): unknown {
  try {
    return JSON.parse(json) as unknown
  } catch (cause) {
    const reason = 'This file is not the workouts data MyFreelap\'s app downloads: it is not complete JSON.'
    throw new Error(reason, { cause })
  }
}
