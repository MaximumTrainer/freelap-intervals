import type { SprintSession } from './sprint-session'

const EXTERNAL_ID_PREFIX = 'freelap:'
const SEPARATOR = ','
/** The custom field `customFieldValuesForAll` writes the session ids to. */
const SESSION_FIELD = 'FlSessionId'

/** How an intervals.icu activity says which Freelap session it carries. */
export function externalIdFor(session: SprintSession): string {
  return `${EXTERNAL_ID_PREFIX}${session.sourceId}`
}

/** Several sessions written to one activity claim it together, in the order they were run. */
export function externalIdForAll(sessions: readonly SprintSession[]): string {
  return `${EXTERNAL_ID_PREFIX}${sessions.map((session) => session.sourceId).join(SEPARATOR)}`
}

/** Every Freelap session an activity says it carries; none when it carries another source's id. */
export function freelapSessionIdsIn(externalId: string | null | undefined): string[] {
  const ids = freelapSessionIdIn(externalId)
  return ids === null ? [] : ids.split(SEPARATOR)
}

/** The two places an activity records the sessions written to it. */
export interface FreelapMarks {
  readonly external_id?: string | null
  readonly custom_fields?: Readonly<Record<string, number | string>>
}

/**
 * Every Freelap session written to an activity. The external id says so when we could claim it;
 * an activity imported from a watch keeps the watch's own, and then our session field says so.
 */
export function sessionsCarriedBy(activity: FreelapMarks): string[] {
  const claimed = freelapSessionIdsIn(activity.external_id)
  if (claimed.length > 0) return claimed

  const field = activity.custom_fields?.[SESSION_FIELD]
  return typeof field === 'string' && field !== '' ? field.split(SEPARATOR) : []
}

export function freelapSessionIdIn(externalId: string | null | undefined): string | null {
  return externalId?.startsWith(EXTERNAL_ID_PREFIX) ? externalId.slice(EXTERNAL_ID_PREFIX.length) : null
}
