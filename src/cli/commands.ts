import type { SyncApplication } from '~/app/sync-application'
import { formatSeconds } from '~/domain/duration'
import type { SprintSession } from '~/domain/sprint-session'
import type { SyncChoice } from '~/domain/sync-choice'
import type { ActivityCandidate } from '~/match/matcher'
import type { VerificationReport } from '~/verify/verifier'

export interface CliDependencies {
  readonly app: SyncApplication
  readonly readFile: (path: string) => Promise<string>
  readonly out: (line: string) => void
}

const USAGE = [
  'Usage: freelap-sync <command>',
  '',
  '  import <file.csv|file.json> [...]     read MyFreelap exports, or its API\'s workouts, and remember them',
  '  list                                  show the sessions imported so far',
  '  plan <session-id>                     show where the session could be written',
  '  push <session-id> [options]           write the session to intervals.icu and verify it',
  '  push <id> <id> ... --attach <activity-id>',
  '                                        write several sessions onto the one recording they were run in',
  '        --new                           always create a new activity (one session only)',
  '        --attach <activity-id>          attach to that activity',
  '        --offset <seconds>              shift every rep to correct for clock drift',
  '        --force                         bypass the content-hash short-circuit',
  '        --replace-overlapping           replace the activity\'s own intervals where a rep overlaps them',
  '  verify <session-id>                   re-check a synced session against intervals.icu',
  '  unsync <activity-id>                  take every Freelap rep and the block back off an activity',
].join('\n')

const OK = 0
const FAILED = 1

/** Maps a command line onto the application's use cases. Every command reports its own exit code. */
export async function runCommand(argv: readonly string[], deps: CliDependencies): Promise<number> {
  const [command, ...rest] = argv

  try {
    switch (command) {
      case 'import':
        return await importCsv(rest, deps)
      case 'list':
        return await listSessions(deps)
      case 'plan':
        return await showPlan(rest, deps)
      case 'push':
        return await push(rest, deps)
      case 'verify':
        return await verify(rest, deps)
      case 'unsync':
        return await unsync(rest, deps)
      default:
        deps.out(USAGE)
        return FAILED
    }
  } catch (error) {
    deps.out(`Error: ${(error as Error).message}`)
    return FAILED
  }
}

async function importCsv(args: readonly string[], deps: CliDependencies): Promise<number> {
  required(args[0], 'a CSV file to import')

  for (const path of args) {
    const text = await deps.readFile(path)
    const sessions = isJson(path) ? await deps.app.importMyFreelapWorkouts(text) : await deps.app.importCsv(text)

    deps.out(`Imported ${sessions.length} ${plural(sessions.length, 'session')} from ${path}`)
    for (const session of sessions) deps.out(`  ${describeSession(session)}`)
  }

  return OK
}

async function unsync(args: readonly string[], deps: CliDependencies): Promise<number> {
  const outcome = await deps.app.unsync(required(args[0], 'an activity id'))

  deps.out(
    `Removed ${outcome.intervalsRemoved} Freelap ${plural(outcome.intervalsRemoved, 'interval')} and the Freelap `
      + `block from activity ${outcome.activityId}`,
  )
  deps.out(`  it no longer belongs to ${outcome.sourceIds.join(', ')}`)

  return OK
}

/** A `.json` file is the workouts payload MyFreelap's own API returns; anything else is a CSV export. */
function isJson(path: string): boolean {
  return path.toLowerCase().endsWith('.json')
}

async function listSessions(deps: CliDependencies): Promise<number> {
  const sessions = await deps.app.importedSessions()
  if (sessions.length === 0) deps.out('No sessions imported yet.')

  for (const session of sessions) deps.out(describeSession(session))

  return OK
}

async function showPlan(args: readonly string[], deps: CliDependencies): Promise<number> {
  const plan = await deps.app.planSync(required(args[0], 'a session id'))

  deps.out(describeSession(plan.session))
  if (plan.previousSync) deps.out(`  last synced to ${plan.previousSync.activityId} (${plan.previousSync.status})`)

  if (plan.candidates.length === 0) deps.out('  no candidate activities within a day of this session')
  for (const candidate of plan.candidates) deps.out(`  ${describeCandidate(candidate)}`)

  deps.out(`  Recommended: ${describeChoice(plan.recommendation)}${plan.needsConfirmation ? ' (needs confirmation)' : ''}`)

  return OK
}

async function push(args: readonly string[], deps: CliDependencies): Promise<number> {
  const sourceIds = sessionIdsIn(args)
  const options = parseOptions(args.slice(sourceIds.length))
  const sessions = await Promise.all(sourceIds.map((sourceId) => importedSession(sourceId, deps)))

  const choice = sessions.length === 1
    ? await chosenTarget(options, sourceIds[0]!, deps)
    : attachTargetForSeveral(options, deps)
  if (!choice) return FAILED

  const outcome = await deps.app.syncMany(sourceIds, choice, {
    ...(options.offsetS === null ? {} : { offsetS: options.offsetS }),
    ...(options.force ? { force: true } : {}),
    ...(options.replaceOverlapping ? { replaceOverlappingIntervals: true } : {}),
  })

  if (outcome.skipped) {
    deps.out(`Already up to date — activity ${outcome.activityId} (${outcome.mode})`)
  } else {
    deps.out(`Wrote ${describeReps(sessions)} to activity ${outcome.activityId} (${outcome.mode})`)
  }

  return reportVerification(outcome.verification, deps)
}

/** The session ids come first, up to the first option. */
function sessionIdsIn(args: readonly string[]): string[] {
  const firstOption = args.findIndex((arg) => arg.startsWith('--'))
  const ids = firstOption === -1 ? [...args] : args.slice(0, firstOption)
  required(ids[0], 'a session id')

  return ids
}

async function importedSession(sourceId: string, deps: CliDependencies): Promise<SprintSession> {
  const session = await deps.app.findSession(sourceId)
  if (!session) throw new Error(`No imported session with id ${sourceId}`)

  return session
}

/** Several sessions share one recording, and which recording is never guessed. */
function attachTargetForSeveral(options: PushOptions, deps: CliDependencies): SyncChoice | null {
  if (options.attachTo) return { mode: 'attach', activityId: options.attachTo }

  deps.out('Several sessions go onto one recording: name it with --attach <activity-id>.')
  return null
}

function describeReps(sessions: readonly SprintSession[]): string {
  const reps = sessions.reduce((total, session) => total + session.reps.length, 0)
  const from = sessions.length === 1 ? '' : ` from ${sessions.length} sessions`

  return `${reps} ${plural(reps, 'rep')}${from}`
}

async function verify(args: readonly string[], deps: CliDependencies): Promise<number> {
  return reportVerification(await deps.app.verify(required(args[0], 'a session id')), deps)
}

function reportVerification(report: VerificationReport, deps: CliDependencies): number {
  deps.out(`Verification: ${report.status}`)
  for (const diff of report.diffs) deps.out(`  ${diff.check}: expected ${diff.expected}, found ${diff.actual}`)

  return report.status === 'pass' ? OK : FAILED
}

interface PushOptions {
  readonly attachTo: string | null
  readonly createNew: boolean
  readonly offsetS: number | null
  readonly force: boolean
  readonly replaceOverlapping: boolean
}

function parseOptions(args: readonly string[]): PushOptions {
  const valueAfter = (flag: string): string | null => {
    const at = args.indexOf(flag)
    return at === -1 ? null : required(args[at + 1], `a value after ${flag}`)
  }

  const offset = valueAfter('--offset')

  return {
    attachTo: valueAfter('--attach'),
    createNew: args.includes('--new'),
    offsetS: offset === null ? null : Number(offset),
    force: args.includes('--force'),
    replaceOverlapping: args.includes('--replace-overlapping'),
  }
}

/** Never writes on a guess: an ambiguous match must be settled by the athlete. */
async function chosenTarget(
  options: PushOptions,
  sourceId: string,
  deps: CliDependencies,
): Promise<SyncChoice | null> {
  if (options.attachTo) return { mode: 'attach', activityId: options.attachTo }
  if (options.createNew) return { mode: 'create-new' }

  const plan = await deps.app.planSync(sourceId)
  if (!plan.needsConfirmation) return plan.recommendation

  deps.out(`This session needs confirmation before writing: ${plan.candidates.length} candidate activities.`)
  for (const candidate of plan.candidates) deps.out(`  ${describeCandidate(candidate)}`)
  deps.out('Re-run with --attach <activity-id> or --new.')

  return null
}

function describeSession(session: SprintSession): string {
  const distance = session.distanceM === null ? '' : ` · ${session.distanceM}m`

  return [
    session.sourceId,
    session.startedAt.slice(0, 16).replace('T', ' '),
    `${session.exerciseName}${distance}`,
    `${session.summary.count} ${plural(session.summary.count, 'rep')}`,
    `best ${formatSeconds(session.summary.bestS)}s`,
  ].join('  ')
}

function describeCandidate(candidate: ActivityCandidate): string {
  const { activity } = candidate

  return `${activity.id}  ${activity.start_date_local}  ${activity.name}  score ${candidate.score} (${candidate.reasons.join(', ')})`
}

function describeChoice(choice: SyncChoice): string {
  return choice.mode === 'attach' ? `attach to ${choice.activityId}` : 'create a new activity'
}

function required<T>(value: T | undefined, what: string): T {
  if (value === undefined) throw new Error(`Expected ${what}`)
  return value
}

function plural(count: number, word: string): string {
  return count === 1 ? word : `${word}s`
}
