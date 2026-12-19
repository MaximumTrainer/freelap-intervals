import type { SprintSession } from './sprint-session'

const EXTERNAL_ID_PREFIX = 'freelap:'
const SEPARATOR = ','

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

export function freelapSessionIdIn(externalId: string | null | undefined): string | null {
  return externalId?.startsWith(EXTERNAL_ID_PREFIX) ? externalId.slice(EXTERNAL_ID_PREFIX.length) : null
}
