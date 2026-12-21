import { describeCandidate, describeChoice, plural } from '~/app/describe'
import type { SyncOutcome, SyncPlan, SyncPreview, UnsyncOutcome } from '~/app/sync-application'
import { formatSeconds } from '~/domain/duration'
import type { SprintSession } from '~/domain/sprint-session'
import type { SyncChoice } from '~/domain/sync-choice'

/**
 * What the page shows, built as DOM nodes with text set through `textContent`. Workout names and
 * activity names come from other services, so none of it ever goes through `innerHTML`.
 */
export function element<K extends keyof HTMLElementTagNameMap>(
  document: Document,
  tag: K,
  text = '',
  className = '',
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag)
  if (text) node.textContent = text
  if (className) node.className = className

  return node
}

/** One row per workout, newest first, with a box to tick it for planning. */
export function workoutRows(document: Document, sessions: readonly SprintSession[]): HTMLTableRowElement[] {
  return [...sessions]
    .sort((left, right) => right.startedAt.localeCompare(left.startedAt))
    .map((session) => {
      const row = element(document, 'tr')
      row.dataset.sessionId = session.sourceId
      row.dataset.name = session.exerciseName

      const pick = element(document, 'input')
      pick.type = 'checkbox'
      pick.value = session.sourceId
      pick.setAttribute('aria-label', `Select ${session.exerciseName}`)

      const distance = session.distanceM === null ? '' : ` · ${session.distanceM}m`
      row.append(
        cellWith(document, pick),
        element(document, 'td', session.startedAt.slice(0, 16).replace('T', ' ')),
        element(document, 'td', `${session.exerciseName}${distance}`, 'rep-name'),
        element(document, 'td', `${session.reps.length} ${plural(session.reps.length, 'rep')}`),
      )

      return row
    })
}

/** A plan in the CLI's own words (`npm run sync -- plan`), and where each rep would land. */
export function planCard(document: Document, plan: SyncPlan, preview: SyncPreview): HTMLElement {
  const card = element(document, 'div', '', 'plan-card')
  card.append(element(document, 'h4', plan.session.exerciseName))
  if (plan.previousSync) {
    const { activityId, status } = plan.previousSync
    card.append(element(document, 'p', `Last synced to ${activityId} (${status})`))
  }

  const candidates = element(document, 'ul', '', 'candidates')
  if (plan.candidates.length === 0) {
    candidates.append(element(document, 'li', 'No candidate activities within a day of this session'))
  }
  for (const candidate of plan.candidates) candidates.append(element(document, 'li', describeCandidate(candidate)))

  const confirm = plan.needsConfirmation ? ' (needs confirmation)' : ''
  const recommended = `Recommended: ${describeChoice(plan.recommendation)}${confirm}`
  card.append(candidates, element(document, 'p', recommended, 'recommendation'))
  card.append(placementList(document, plan.session, preview))

  return card
}

/** The activities a group of workouts could be written to, the recommended one first. */
export function targetOptions(document: Document, plans: readonly SyncPlan[]): HTMLOptionElement[] {
  const recommended = plans[0]?.recommendation
  const candidates = plans.flatMap((plan) => plan.candidates)
  const activities = new Map(candidates.map(({ activity }) => [activity.id, activity.name]))
  const ids = [...activities.keys()].sort((left, right) => rankOf(left) - rankOf(right))
  const attachOptions = ids.map((id) => activityOption(document, id, activities.get(id) ?? ''))
  if (plans.length > 1) return attachOptions

  const createNew = element(document, 'option', 'A new activity')
  createNew.value = 'create-new'

  return recommended?.mode === 'create-new' ? [createNew, ...attachOptions] : [...attachOptions, createNew]

  function rankOf(activityId: string): number {
    return recommended?.mode === 'attach' && recommended.activityId === activityId ? 0 : 1
  }
}

export function choiceFrom(value: string): SyncChoice {
  return value === 'create-new' ? { mode: 'create-new' } : { mode: 'attach', activityId: value }
}

/** What a sync wrote and what reading it back found, as the CLI reports it after `push`. */
export function syncCard(document: Document, outcome: SyncOutcome, sessions: readonly SprintSession[]): HTMLElement {
  const card = element(document, 'div', '', 'sync-card')
  const reps = sessions.reduce((total, session) => total + session.reps.length, 0)
  const from = sessions.length === 1 ? '' : ` from ${sessions.length} sessions`
  const wrote = outcome.skipped
    ? `Already up to date — activity ${outcome.activityId} (${outcome.mode})`
    : `Wrote ${reps} ${plural(reps, 'rep')}${from} to activity ${outcome.activityId} (${outcome.mode})`

  const diffs = element(document, 'ul', '', 'diffs')
  for (const diff of outcome.verification.diffs) {
    diffs.append(element(document, 'li', `${diff.check}: expected ${diff.expected}, found ${diff.actual}`))
  }

  const status = outcome.verification.status
  const verified = element(document, 'p', `Verification: ${status}`, `verified-${status}`)
  card.append(element(document, 'p', wrote), verified, diffs)

  return card
}

export function unsyncCard(document: Document, outcome: UnsyncOutcome): HTMLElement {
  const card = element(document, 'div', '', 'sync-card')
  const intervals = `${outcome.intervalsRemoved} Freelap ${plural(outcome.intervalsRemoved, 'interval')}`
  card.append(
    element(document, 'p', `Removed ${intervals} and the Freelap block from activity ${outcome.activityId}`),
    element(document, 'p', `It no longer belongs to ${outcome.sourceIds.join(', ')}`),
  )

  return card
}

function placementList(document: Document, session: SprintSession, preview: SyncPreview): HTMLElement {
  const list = element(document, 'ol', '', 'placement')
  list.setAttribute('aria-label', 'Where each rep lands')
  preview.repOffsetsS.forEach((offsetS, index) => {
    const rep = session.reps[index]
    const time = rep ? ` · ${formatSeconds(rep.totalS)}s` : ''
    list.append(element(document, 'li', `Rep ${index + 1} at ${clockOf(offsetS)}${time}`))
  })

  return list
}

/** Seconds into the recording, as h:mm:ss, the way the watch shows elapsed time. */
function clockOf(offsetS: number): string {
  const whole = Math.round(offsetS)
  const hours = Math.floor(whole / 3600)
  const minutes = Math.floor((whole % 3600) / 60)
  const seconds = whole % 60

  return `${hours}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`
}

function activityOption(document: Document, activityId: string, name = ''): HTMLOptionElement {
  const option = element(document, 'option', name ? `${activityId} · ${name}` : activityId)
  option.value = activityId

  return option
}

function cellWith(document: Document, child: HTMLElement): HTMLTableCellElement {
  const cell = element(document, 'td')
  cell.append(child)

  return cell
}
