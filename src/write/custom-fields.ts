import type { SprintSession } from '~/domain/sprint-session'
import { summariseReps } from '~/domain/sprint-session'
import type { CustomFieldDefinition, CustomFieldValues } from '~/icu/intervals-icu-client'

/** Created once per athlete, then written on every synced activity. */
export const FREELAP_CUSTOM_FIELDS: readonly CustomFieldDefinition[] = [
  { code: 'FlSessionId', name: 'Freelap session', type: 'TEXT' },
  { code: 'FlRepCount', name: 'Freelap reps', type: 'NUMBER' },
  { code: 'FlBestS', name: 'Freelap best (s)', type: 'NUMBER' },
  { code: 'FlAvgS', name: 'Freelap average (s)', type: 'NUMBER' },
  { code: 'FlDistanceM', name: 'Freelap rep distance (m)', type: 'NUMBER' },
]

export function customFieldValuesFor(session: SprintSession): CustomFieldValues {
  return {
    FlSessionId: session.sourceId,
    FlRepCount: session.summary.count,
    FlBestS: session.summary.bestS,
    FlAvgS: session.summary.avgS,
    ...(session.distanceM === null ? {} : { FlDistanceM: session.distanceM }),
  }
}

/**
 * The fields for every session written to one activity. A best or average across different
 * distances would be a number that means nothing, so those appear only when every session ran
 * the same distance. A group of one is exactly `customFieldValuesFor`.
 */
export function customFieldValuesForAll(sessions: readonly SprintSession[]): CustomFieldValues {
  const [only] = sessions
  if (sessions.length === 1 && only) return customFieldValuesFor(only)

  const reps = sessions.flatMap((session) => session.reps)
  const identity = {
    FlSessionId: sessions.map((session) => session.sourceId).join(','),
    FlRepCount: reps.length,
  }

  const distances = new Set(sessions.map((session) => session.distanceM))
  const [distanceM] = distances
  if (distances.size !== 1 || distanceM === null || distanceM === undefined) return identity

  const summary = summariseReps(reps)
  return { ...identity, FlBestS: summary.bestS, FlAvgS: summary.avgS, FlDistanceM: distanceM }
}
