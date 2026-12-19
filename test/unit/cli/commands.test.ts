import { describe, expect, it } from 'vitest'

import { runCommand } from '~/cli/commands'
import type { CliDependencies } from '~/cli/commands'

import { csvFixture } from '../../support/fixtures'
import { aSprintRecording, oneHzStreams } from '../../support/streams'
import { aTestApp } from '../../support/test-app'

function aCli() {
  const { app, icu, ledger } = aTestApp()
  const lines: string[] = []
  const deps: CliDependencies = {
    app,
    readFile: async (path: string) => csvFixture(path),
    out: (line) => lines.push(line),
  }

  return {
    icu,
    ledger,
    lines,
    printed: (): string => lines.join('\n'),
    run: (...argv: string[]) => runCommand(argv, deps),
  }
}

describe('freelap-sync import', () => {
  it('imports a CSV export and lists what it found', async () => {
    const cli = aCli()

    const code = await cli.run('import', 'two-sessions.csv')

    expect(code).toBe(0)
    expect(cli.printed()).toContain('Imported 3 sessions')
    expect(cli.printed()).toContain('Flying 30m')
    expect(cli.printed()).toContain('60m from blocks')
  })

  it('explains what went wrong with an unreadable export', async () => {
    const cli = aCli()

    const code = await runCommand(['import', 'broken.csv'], {
      app: aTestApp().app,
      readFile: async () => 'Date;Athlete\n29/08/2026;Dan',
      out: (line) => cli.lines.push(line),
    })

    expect(code).toBe(1)
    expect(cli.printed()).toMatch(/no total time column/i)
  })
})

describe('freelap-sync plan', () => {
  it('shows the candidate activities and what it recommends', async () => {
    const cli = aCli()
    cli.icu.givenActivity({ start_date_local: '2026-08-29T10:10:00', name: 'Morning Run' }, oneHzStreams(1200))
    await cli.run('import', 'flying-30m-semicolon.csv')
    const [sourceId] = sourceIdsIn(cli.printed())

    await cli.run('plan', sourceId!)

    expect(cli.printed()).toContain('Morning Run')
    expect(cli.printed()).toContain('same day, same sport, overlaps the session')
    expect(cli.printed()).toMatch(/Recommended: attach to a1/)
  })
})

describe('freelap-sync push', () => {
  it('creates a new activity and reports the verification', async () => {
    const cli = aCli()
    await cli.run('import', 'flying-30m-semicolon.csv')
    const [sourceId] = sourceIdsIn(cli.printed())

    const code = await cli.run('push', sourceId!, '--new')

    expect(code).toBe(0)
    expect(cli.printed()).toContain('Wrote 6 reps to activity a1')
    expect(cli.printed()).toContain('Verification: pass')
    expect(cli.icu.intervalsOf('a1')).toHaveLength(6)
  })

  it('follows the recommendation when the match is unambiguous', async () => {
    const cli = aCli()
    cli.icu.givenActivity({ start_date_local: '2026-08-29T10:10:00', name: 'Morning Run' }, oneHzStreams(1200))
    await cli.run('import', 'flying-30m-semicolon.csv')
    const [sourceId] = sourceIdsIn(cli.printed())

    await cli.run('push', sourceId!)

    expect(cli.icu.activityCount).toBe(1)
    expect(cli.icu.intervalsOf('a1')).toHaveLength(6)
  })

  it('refuses to guess when the candidates are ambiguous', async () => {
    const cli = aCli()
    cli.icu.givenActivity({ start_date_local: '2026-08-29T10:10:00', name: 'Morning Run' }, oneHzStreams(1200))
    cli.icu.givenActivity({ start_date_local: '2026-08-29T10:11:00', name: 'Morning Run' }, oneHzStreams(1200))
    await cli.run('import', 'flying-30m-semicolon.csv')
    const [sourceId] = sourceIdsIn(cli.printed())

    const code = await cli.run('push', sourceId!)

    expect(code).toBe(1)
    expect(cli.printed()).toMatch(/needs confirmation/i)
    expect(cli.icu.intervalsOf('a1')).toEqual([])
  })

  it('reports a failed write against the step it stopped at', async () => {
    const cli = aCli()
    await cli.run('import', 'flying-30m-semicolon.csv')
    const [sourceId] = sourceIdsIn(cli.printed())
    cli.icu.failNextCallWith(500, 'upload exploded')

    const code = await cli.run('push', sourceId!, '--new')

    expect(code).toBe(1)
    expect(cli.printed()).toContain('Sync failed at the activity step')
    expect(await cli.ledger.findBySourceId(sourceId!)).toMatchObject({ status: 'failed', failedStep: 'activity' })
  })
})

const THIS_MORNINGS_WORKOUTS = [
  'myfreelap-workout-block-30m.csv',
  'myfreelap-workout-flying-60m.csv',
  'myfreelap-workout-60m.csv',
]

const aTrackMorningIn = (cli: ReturnType<typeof aCli>) =>
  cli.icu.givenActivity(
    { start_date_local: '2026-12-19T09:37:07', type: 'Run', name: 'Speed Endurance' },
    aSprintRecording({
      durationS: 5100,
      sprints: [1210, 1473, 1722, 1969, 2216, 2756, 3022, 3349, 3554, 3929, 4306, 4679].map((atS) => ({
        atS,
        lastingS: 6,
      })),
    }),
  )

describe('freelap-sync with several workouts and one recording', () => {
  it('imports the workouts the MyFreelap API returns, keyed by the app\'s own workout ids', async () => {
    const cli = aCli()

    const code = await cli.run('import', 'myfreelap-api-history.json')

    expect(code).toBe(0)
    expect(cli.printed()).toContain('Imported 12 sessions from myfreelap-api-history.json')
    expect(cli.printed()).toContain('myfreelap-b104b0e7-1e9f-4ee7-a2c0-0d8fb58cb105')
  })

  it('imports several exports in one go', async () => {
    const cli = aCli()

    const code = await cli.run('import', ...THIS_MORNINGS_WORKOUTS)

    expect(code).toBe(0)
    expect(sourceIdsIn(cli.printed())).toHaveLength(3)
  })

  it('pushes every named session onto the one activity it is told to attach to', async () => {
    const cli = aCli()
    const morning = aTrackMorningIn(cli)
    await cli.run('import', ...THIS_MORNINGS_WORKOUTS)
    const sourceIds = sourceIdsIn(cli.printed())

    const code = await cli.run('push', ...sourceIds, '--attach', morning.id)

    expect(code).toBe(0)
    expect(cli.printed()).toContain(`Wrote 12 reps from 3 sessions to activity ${morning.id} (attach)`)
    expect(cli.printed()).toContain('Verification: pass')
  })

  it('refuses to guess the activity for several sessions', async () => {
    const cli = aCli()
    aTrackMorningIn(cli)
    await cli.run('import', ...THIS_MORNINGS_WORKOUTS)

    const code = await cli.run('push', ...sourceIdsIn(cli.printed()))

    expect(code).toBe(1)
    expect(cli.printed()).toMatch(/several sessions .* --attach <activity-id>/i)
  })
})

describe('freelap-sync unsync', () => {
  it('takes every synced workout back off the activity and says what it removed', async () => {
    const cli = aCli()
    const morning = aTrackMorningIn(cli)
    await cli.run('import', ...THIS_MORNINGS_WORKOUTS)
    const sourceIds = sourceIdsIn(cli.printed())
    await cli.run('push', ...sourceIds, '--attach', morning.id)

    const code = await cli.run('unsync', morning.id)

    expect(code).toBe(0)
    expect(cli.printed()).toContain(`Removed 12 Freelap intervals and the Freelap block from activity ${morning.id}`)
    expect(cli.icu.intervalsOf(morning.id)).toEqual([])
  })

  it('asks for the activity when none is named', async () => {
    const cli = aCli()

    const code = await cli.run('unsync')

    expect(code).toBe(1)
    expect(cli.printed()).toContain('an activity id')
  })
})

describe('freelap-sync verify', () => {
  it('re-checks a synced session and lists the differences it finds', async () => {
    const cli = aCli()
    await cli.run('import', 'flying-30m-semicolon.csv')
    const [sourceId] = sourceIdsIn(cli.printed())
    await cli.run('push', sourceId!, '--new')
    await cli.icu.putIntervals('a1', [])

    const code = await cli.run('verify', sourceId!)

    expect(code).toBe(1)
    expect(cli.printed()).toContain('Verification: fail')
    expect(cli.printed()).toContain('interval count: expected 6, found 0')
  })
})

describe('freelap-sync usage', () => {
  it('prints the commands it understands when asked for something else', async () => {
    const cli = aCli()

    expect(await cli.run('frobnicate')).toBe(1)
    expect(cli.printed()).toContain('Usage: freelap-sync')
  })
})

function sourceIdsIn(output: string): string[] {
  return [...output.matchAll(/csv-[0-9a-f]{12}/g)].map(([id]) => id)
}
