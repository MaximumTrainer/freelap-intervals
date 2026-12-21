import type { SyncChoice } from '~/domain/sync-choice'
import type { ActivityCandidate } from '~/match/matcher'

/**
 * How a plan is put into words. The CLI and the hosted app both say it this way, so an athlete
 * who moves from one to the other reads the same recommendation for the same session.
 */
export function describeCandidate(candidate: ActivityCandidate): string {
  const { activity } = candidate
  const score = `score ${candidate.score} (${candidate.reasons.join(', ')})`

  return `${activity.id}  ${activity.start_date_local}  ${activity.name}  ${score}`
}

export function describeChoice(choice: SyncChoice): string {
  return choice.mode === 'attach' ? `attach to ${choice.activityId}` : 'create a new activity'
}

export function plural(count: number, word: string): string {
  return count === 1 ? word : `${word}s`
}
