import { formatSeconds } from './duration'
import type { Rep, SprintSession } from './sprint-session'

const SEPARATOR = ' · '
const OWNED_INTERVAL = /^FL #\d+(?:\.\d+)?(?:\s|$)/

/**
 * Interval names are deterministic so a re-sync can find, and safely replace, exactly the
 * intervals this integration owns — and nothing the athlete added by hand. When several sessions
 * share one activity each is a numbered set, so `FL #3.4` is the fourth rep of the third.
 */
export function intervalNameFor(session: SprintSession, rep: Rep, setNumber?: number): string {
  const distanceM = rep.distanceM ?? session.distanceM
  const number = setNumber === undefined ? `${rep.index}` : `${setNumber}.${rep.index}`
  const segments = [`FL #${number}`, distanceM === null ? null : `${distanceM}m`, `${formatSeconds(rep.totalS)}s`]

  return segments.filter((segment) => segment !== null).join(SEPARATOR)
}

export function isFreelapInterval(name: string | undefined | null): boolean {
  return OWNED_INTERVAL.test(name ?? '')
}
