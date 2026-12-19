import { describe, expect, it } from 'vitest'

import { csvFixture } from '../support/fixtures'
import { aSprintRecording } from '../support/streams'
import { aTestApp, theOnlySession } from '../support/test-app'

/**
 * One watch recording of a track morning, and the three MyFreelap workouts timed during it:
 * block starts over 30m (one of six missed by the pods), two flying 20m reps run as 60m, and
 * five 60m reps. The watch started at 09:37:07; each workout is stamped with its last rep.
 */
const aTrackMorning = () => ({
  start_date_local: '2026-12-19T09:37:07',
  type: 'Run',
  name: 'Speed Endurance — 5×60m @ 90–95%',
  moving_time: 1920,
  description: 'Warmup, block starts, flying 20s, 5×60m.',
})

const itsRecording = () =>
  aSprintRecording({
    durationS: 5100,
    sprints: [
      ...[952, 1210, 1473, 1722, 1969, 2216].map((atS) => ({ atS, lastingS: 6 })),
      ...[2462, 2756, 3022].map((atS) => ({ atS, lastingS: 10 })),
      ...[3349, 3554, 3929, 4306, 4679].map((atS) => ({ atS, lastingS: 9 })),
    ],
  })

const importTheMorning = async (app: ReturnType<typeof aTestApp>['app']) => {
  const [blocks, flying, sixties] = await Promise.all(
    ['myfreelap-workout-block-30m.csv', 'myfreelap-workout-flying-60m.csv', 'myfreelap-workout-60m.csv'].map(
      async (name) => theOnlySession(await app.importCsv(csvFixture(name))),
    ),
  )

  return { blocks: blocks!, flying: flying!, sixties: sixties! }
}

describe('syncing several Freelap workouts onto the one watch recording they were run in', () => {
  it('writes every workout as a numbered set, with one block and shared fields, and verifies it', async () => {
    const { app, icu, ledger } = aTestApp()
    const morning = icu.givenActivity(aTrackMorning(), itsRecording())
    const { blocks, flying, sixties } = await importTheMorning(app)

    const outcome = await app.syncMany([sixties.sourceId, blocks.sourceId, flying.sourceId], {
      mode: 'attach',
      activityId: morning.id,
    })

    expect(outcome.verification).toEqual({ status: 'pass', diffs: [] })
    expect(icu.intervalsOf(morning.id).map((interval) => [interval.name, interval.start_index])).toEqual([
      ['FL #1.1 · 30m · 5.03s', 1210],
      ['FL #1.2 · 30m · 4.97s', 1473],
      ['FL #1.3 · 30m · 4.95s', 1722],
      ['FL #1.4 · 30m · 5.13s', 1969],
      ['FL #1.5 · 30m · 4.95s', 2216],
      ['FL #2.1 · 60m · 9.48s', 2756],
      ['FL #2.2 · 60m · 9.90s', 3022],
      ['FL #3.1 · 60m · 8.01s', 3349],
      ['FL #3.2 · 60m · 8.29s', 3554],
      ['FL #3.3 · 60m · 8.00s', 3929],
      ['FL #3.4 · 60m · 8.20s', 4306],
      ['FL #3.5 · 60m · 8.07s', 4679],
    ])

    const activity = icu.activity(morning.id)
    expect(activity.external_id).toBe(`freelap:${blocks.sourceId},${flying.sourceId},${sixties.sourceId}`)
    expect(activity.custom_fields).toEqual({
      FlSessionId: `${blocks.sourceId},${flying.sourceId},${sixties.sourceId}`,
      FlRepCount: 12,
    })
    expect(activity.description).toMatch(/^Warmup, block starts, flying 20s, 5×60m\.\n\n<!-- freelap:start -->/)
    expect(activity.description).toContain('### Freelap · Workout - 19/12/2026 n2')

    expect(await ledger.findBySourceId(flying.sourceId)).toMatchObject({
      activityId: morning.id,
      mode: 'attach',
      status: 'synced',
    })
  })

  it('skips the write when the same group is synced again unchanged', async () => {
    const { app, icu } = aTestApp()
    const morning = icu.givenActivity(aTrackMorning(), itsRecording())
    const { blocks, flying, sixties } = await importTheMorning(app)
    const group = [blocks.sourceId, flying.sourceId, sixties.sourceId]
    await app.syncMany(group, { mode: 'attach', activityId: morning.id })
    const writesBefore = icu.writeCallCount

    const again = await app.syncMany(group, { mode: 'attach', activityId: morning.id })

    expect(again.skipped).toBe(true)
    expect(icu.writeCallCount).toBe(writesBefore)
  })

  it('verifies the whole group when asked about any one of its workouts', async () => {
    const { app, icu } = aTestApp()
    const morning = icu.givenActivity(aTrackMorning(), itsRecording())
    const { blocks, flying, sixties } = await importTheMorning(app)
    await app.syncMany([blocks.sourceId, flying.sourceId, sixties.sourceId], { mode: 'attach', activityId: morning.id })

    expect(await app.verify(flying.sourceId)).toEqual({ status: 'pass', diffs: [] })
  })

  it('refuses to re-sync one workout of a group alone, which would erase the others', async () => {
    const { app, icu } = aTestApp()
    const morning = icu.givenActivity(aTrackMorning(), itsRecording())
    const { blocks, flying, sixties } = await importTheMorning(app)
    await app.syncMany([blocks.sourceId, flying.sourceId, sixties.sourceId], { mode: 'attach', activityId: morning.id })

    const resyncAlone = app.sync(sixties.sourceId, { mode: 'attach', activityId: morning.id }, { force: true })

    await expect(resyncAlone).rejects.toThrow(new RegExp(`already carries Freelap session ${blocks.sourceId}`))
    expect(icu.intervalsOf(morning.id)).toHaveLength(12)
  })

  it('refuses to make a new activity out of several workouts', async () => {
    const { app } = aTestApp()
    const { blocks, flying } = await importTheMorning(app)

    await expect(app.syncMany([blocks.sourceId, flying.sourceId], { mode: 'create-new' })).rejects.toThrow(
      /attach them to the recording they were run in/,
    )
  })
})

describe('taking a sync back off an activity, so it can be written again from another source', () => {
  it('removes our intervals, our block and our claim on the activity, and leaves the athlete\'s own', async () => {
    const { app, icu } = aTestApp()
    const morning = icu.givenActivity(aTrackMorning(), itsRecording())
    await icu.putIntervals(morning.id, [{ type: 'WORK', name: 'Warmup', start_index: 0, end_index: 577 }])
    const { blocks, flying, sixties } = await importTheMorning(app)
    await app.syncMany([blocks.sourceId, flying.sourceId, sixties.sourceId], { mode: 'attach', activityId: morning.id })

    const released = await app.unsync(morning.id)

    expect(released).toEqual({
      activityId: morning.id,
      sourceIds: [blocks.sourceId, flying.sourceId, sixties.sourceId],
      intervalsRemoved: 12,
    })
    expect(icu.intervalsOf(morning.id)).toEqual([{ type: 'WORK', name: 'Warmup', start_index: 0, end_index: 577 }])
    expect(icu.activity(morning.id)).toMatchObject({
      external_id: '',
      description: 'Warmup, block starts, flying 20s, 5×60m.',
    })
  })

  it('lets the same workouts, read from MyFreelap\'s API, be written where the CSV ones were', async () => {
    const { app, icu } = aTestApp()
    const morning = icu.givenActivity(aTrackMorning(), itsRecording())
    const { blocks, flying, sixties } = await importTheMorning(app)
    await app.syncMany([blocks.sourceId, flying.sourceId, sixties.sourceId], { mode: 'attach', activityId: morning.id })
    const fromTheApi = (await app.importMyFreelapWorkouts(csvFixture('myfreelap-api-history.json')))
      .filter((session) => session.startedAt.startsWith('2026-12-19'))

    await app.unsync(morning.id)
    const outcome = await app.syncMany(fromTheApi.map((session) => session.sourceId), {
      mode: 'attach',
      activityId: morning.id,
    })

    expect(outcome.verification).toEqual({ status: 'pass', diffs: [] })
    expect(icu.intervalsOf(morning.id)).toHaveLength(12)
  })

  it('writes the same workouts again when they are synced after being taken off', async () => {
    const { app, icu } = aTestApp()
    const morning = icu.givenActivity(aTrackMorning(), itsRecording())
    const { blocks, flying, sixties } = await importTheMorning(app)
    const group = [blocks.sourceId, flying.sourceId, sixties.sourceId]
    await app.syncMany(group, { mode: 'attach', activityId: morning.id })
    await app.unsync(morning.id)

    const again = await app.syncMany(group, { mode: 'attach', activityId: morning.id })

    expect(again).not.toHaveProperty('skipped')
    expect(icu.intervalsOf(morning.id)).toHaveLength(12)
  })

  it('refuses an activity that carries no Freelap sync', async () => {
    const { app, icu } = aTestApp()
    const morning = icu.givenActivity(aTrackMorning(), itsRecording())

    await expect(app.unsync(morning.id)).rejects.toThrow(`Activity ${morning.id} carries no Freelap sync`)
  })
})

describe('syncing onto a watch recording that already carries its own external id', () => {
  /** Garmin Connect imports keep the watch's file id, so our claim lives only in the FlSessionId field. */
  const aGarminMorning = () => ({ ...aTrackMorning(), external_id: 'garmin-25159876830' })

  it('verifies the whole group when asked about any one of its workouts', async () => {
    const { app, icu } = aTestApp()
    const morning = icu.givenActivity(aGarminMorning(), itsRecording())
    const { blocks, flying, sixties } = await importTheMorning(app)
    await app.syncMany([blocks.sourceId, flying.sourceId, sixties.sourceId], { mode: 'attach', activityId: morning.id })

    expect(await app.verify(sixties.sourceId)).toEqual({ status: 'pass', diffs: [] })
    expect(icu.activity(morning.id).external_id).toBe('garmin-25159876830')
  })

  it('takes the sync back off, leaving the watch\'s external id alone', async () => {
    const { app, icu } = aTestApp()
    const morning = icu.givenActivity(aGarminMorning(), itsRecording())
    const { blocks, flying, sixties } = await importTheMorning(app)
    await app.syncMany([blocks.sourceId, flying.sourceId, sixties.sourceId], { mode: 'attach', activityId: morning.id })

    const released = await app.unsync(morning.id)

    expect(released.intervalsRemoved).toBe(12)
    expect(icu.intervalsOf(morning.id)).toEqual([])
    expect(icu.activity(morning.id).external_id).toBe('garmin-25159876830')
  })

  it('refuses to write another session over the group', async () => {
    const { app, icu } = aTestApp()
    const morning = icu.givenActivity(aGarminMorning(), itsRecording())
    const { blocks, flying, sixties } = await importTheMorning(app)
    await app.syncMany([blocks.sourceId, flying.sourceId], { mode: 'attach', activityId: morning.id })

    const overwrite = app.sync(sixties.sourceId, { mode: 'attach', activityId: morning.id }, { force: true })

    await expect(overwrite).rejects.toThrow(new RegExp(`already carries Freelap session ${blocks.sourceId}`))
  })
})

describe('syncing onto a recording whose intervals intervals.icu has already detected', () => {
  /** intervals.icu tiles a recording with its own work and recovery intervals; these cover every sprint. */
  const detectedIntervals = () => [
    { type: 'WORK' as const, name: 'Warmup', start_index: 0, end_index: 577 },
    { type: 'WORK' as const, name: '', start_index: 1200, end_index: 2300 },
    { type: 'WORK' as const, name: '', start_index: 2400, end_index: 3100 },
    { type: 'WORK' as const, name: '', start_index: 3300, end_index: 4800 },
    { type: 'WORK' as const, name: 'Cooldown', start_index: 4837, end_index: 5059 },
  ]

  it('refuses before writing anything, naming how many of them the reps would overlap', async () => {
    const { app, icu } = aTestApp()
    const morning = icu.givenActivity(aTrackMorning(), itsRecording())
    await icu.putIntervals(morning.id, detectedIntervals())
    const { blocks, flying, sixties } = await importTheMorning(app)
    const group = [blocks.sourceId, flying.sourceId, sixties.sourceId]

    await expect(app.syncMany(group, { mode: 'attach', activityId: morning.id })).rejects.toThrow(
      /3 of the activity's own intervals overlap the Freelap reps/,
    )
    expect(icu.intervalsOf(morning.id)).toEqual(detectedIntervals())
  })

  it('replaces only the overlapping ones when told to, and keeps the rest', async () => {
    const { app, icu } = aTestApp()
    const morning = icu.givenActivity(aTrackMorning(), itsRecording())
    await icu.putIntervals(morning.id, detectedIntervals())
    const { blocks, flying, sixties } = await importTheMorning(app)
    const group = [blocks.sourceId, flying.sourceId, sixties.sourceId]

    const outcome = await app.syncMany(group, { mode: 'attach', activityId: morning.id }, {
      replaceOverlappingIntervals: true,
    })

    expect(outcome.verification).toEqual({ status: 'pass', diffs: [] })
    const names = icu.intervalsOf(morning.id).map((interval) => interval.name)
    expect(names).toHaveLength(14)
    expect([names[0], names[13]]).toEqual(['Warmup', 'Cooldown'])
  })
})

describe('syncing one stamped MyFreelap workout onto its watch recording', () => {
  it('places each rep on the sprint the watch saw, since the export has no time per rep', async () => {
    const { app, icu } = aTestApp()
    const morning = icu.givenActivity(aTrackMorning(), itsRecording())
    const { sixties } = await importTheMorning(app)

    const outcome = await app.sync(sixties.sourceId, { mode: 'attach', activityId: morning.id })

    expect(outcome.verification).toEqual({ status: 'pass', diffs: [] })
    expect(icu.intervalsOf(morning.id).map((interval) => [interval.name, interval.start_index])).toEqual([
      ['FL #1 · 60m · 8.01s', 3349],
      ['FL #2 · 60m · 8.29s', 3554],
      ['FL #3 · 60m · 8.00s', 3929],
      ['FL #4 · 60m · 8.20s', 4306],
      ['FL #5 · 60m · 8.07s', 4679],
    ])
  })

  it('previews the reps where the watch saw them, before anything is written', async () => {
    const { app, icu } = aTestApp()
    icu.givenActivity(aTrackMorning(), itsRecording())
    const { sixties } = await importTheMorning(app)

    const preview = await app.previewFor(await app.planSync(sixties.sourceId))

    expect(preview.repOffsetsS).toEqual([3349, 3554, 3929, 4306, 4679])
  })

  it('says so, rather than guessing, when the recording has too few sprints for the reps', async () => {
    const { app, icu } = aTestApp()
    const quietRun = icu.givenActivity(aTrackMorning(), aSprintRecording({ durationS: 5100, sprints: [] }))
    const { sixties } = await importTheMorning(app)

    await expect(app.sync(sixties.sourceId, { mode: 'attach', activityId: quietRun.id })).rejects.toThrow(
      /found 0 sprints .* for 5 reps/i,
    )
    expect(icu.intervalsOf(quietRun.id)).toEqual([])
  })
})

describe('syncing workouts read from MyFreelap\'s own API, which logged when each rep was run', () => {
  it('puts each rep on its own sprint, skipping strides the watch saw between reps', async () => {
    const { app, icu } = aTestApp()
    const morning = icu.givenActivity(aTrackMorning(), itsRecording())
    const imported = await app.importMyFreelapWorkouts(csvFixture('myfreelap-api-history.json'))
    const thisMorning = imported.filter((session) => session.startedAt.startsWith('2026-12-19'))

    const outcome = await app.syncMany(
      thisMorning.map((session) => session.sourceId),
      { mode: 'attach', activityId: morning.id },
    )

    expect(outcome.verification).toEqual({ status: 'pass', diffs: [] })
    expect(icu.intervalsOf(morning.id).map((interval) => [interval.name, interval.start_index])).toEqual([
      ['FL #1.1 · 30m · 5.03s', 952],
      ['FL #1.2 · 30m · 4.97s', 1473],
      ['FL #1.3 · 30m · 4.95s', 1722],
      ['FL #1.4 · 30m · 5.13s', 1969],
      ['FL #1.5 · 30m · 4.95s', 2216],
      ['FL #2.1 · 60m · 9.48s', 2462],
      ['FL #2.2 · 60m · 9.90s', 3022],
      ['FL #3.1 · 60m · 8.01s', 3349],
      ['FL #3.2 · 60m · 8.29s', 3554],
      ['FL #3.3 · 60m · 8.00s', 3929],
      ['FL #3.4 · 60m · 8.20s', 4306],
      ['FL #3.5 · 60m · 8.07s', 4679],
    ])
  })
})
