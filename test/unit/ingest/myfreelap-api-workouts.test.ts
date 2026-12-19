import { describe, expect, it } from 'vitest'

import { AdapterDegradedError } from '~/ingest/freelap-source'
import { readMyFreelapWorkouts } from '~/ingest/myfreelap/myfreelap-workouts'

import { csvFixture } from '../../support/fixtures'
import { aTestApp } from '../../support/test-app'

const inLondon = { timezone: 'Europe/London', sport: 'run' as const }

describe('reading the workouts the MyFreelap app fetches from its own API', () => {
  it('reads a workout into a session named and stamped as the app shows it, keyed by its own id', () => {
    const [session] = readMyFreelapWorkouts(JSON.parse(csvFixture('myfreelap-api-workouts.json')), inLondon)

    expect(session).toMatchObject({
      sourceId: 'myfreelap-4f8f6076-a176-44c3-b04e-cf89c8860686',
      athleteRef: 'ATH',
      exerciseName: 'Workout - 19/12/2026 n2',
      sport: 'run',
      distanceM: 60,
      startedAt: '2026-12-19T10:28:43+00:00',
      workoutStampedAt: '2026-12-19T10:28:43+00:00',
      summary: { count: 2, bestS: 9.48, worstS: 9.9, avgS: 9.69 },
    })
  })

  it('keeps the moment the app logged each rep, and its laps as splits, in the order they were run', () => {
    const [session] = readMyFreelapWorkouts(JSON.parse(csvFixture('myfreelap-api-workouts.json')), inLondon)

    expect(session?.reps).toEqual([
      {
        index: 1,
        wallClock: null,
        recordedAt: '2026-12-19T10:19:16.151Z',
        totalS: 9.48,
        distanceM: 60,
        splits: [{ atM: 40, elapsedS: 7.32 }],
        avgSpeedMps: null,
        maxSpeedMps: null,
      },
      {
        index: 2,
        wallClock: null,
        recordedAt: '2026-12-19T10:27:58.531Z',
        totalS: 9.9,
        distanceM: 60,
        splits: [{ atM: 40, elapsedS: 7.71 }],
        avgSpeedMps: null,
        maxSpeedMps: null,
      },
    ])
  })

  it('leaves out reps the pods did not time and workouts with none timed at all', () => {
    const sessions = readMyFreelapWorkouts(JSON.parse(csvFixture('myfreelap-api-history.json')), inLondon)

    expect(sessions.map((session) => [session.exerciseName, session.reps.map((rep) => rep.totalS)])).toEqual([
      ['Workout - 31/10/2026', [76.5]],
      ['Workout - 31/10/2026 n2', [1.25]],
      ['Workout - 31/10/2026 n3', [1.25]],
      ['Workout - 31/10/2026 n5', [32.25]],
      ['Workout - 31/10/2026 n6', [33.78]],
      ['Workout - 15/11/2026 n2', [16.24, 14.98]],
      ['Workout - 22/11/2026', [30.18]],
      ['Workout - 22/11/2026 n2', [98.08]],
      ['Workout - 22/11/2026 n5', [4.77]],
      ['Workout - 19/12/2026', [5.03, 4.97, 4.95, 5.13, 4.95]],
      ['Workout - 19/12/2026 n2', [9.48, 9.9]],
      ['Workout - 19/12/2026 n3', [8.01, 8.29, 8, 8.2, 8.07]],
    ])
  })

  it('keeps no splits when the laps do not line up with the distances the workout was set to', () => {
    const sessions = readMyFreelapWorkouts(JSON.parse(csvFixture('myfreelap-api-history.json')), inLondon)
    const twoHundred = sessions.find((session) => session.exerciseName === 'Workout - 31/10/2026 n5')

    expect(twoHundred?.reps[0]).toMatchObject({ totalS: 32.25, distanceM: 200, splits: [] })
  })

  it('stops with a precise reason when the payload has no list of workouts', () => {
    expect(() => readMyFreelapWorkouts({ workouts: [] }, inLondon)).toThrow(AdapterDegradedError)
    expect(() => readMyFreelapWorkouts({ workouts: [] }, inLondon)).toThrow(/no list of created workouts/)
  })
})

describe('importing a file that is not MyFreelap workout data', () => {
  it('says what the file should have been, rather than a parser error', async () => {
    const { app } = aTestApp()

    await expect(app.importMyFreelapWorkouts('{"workouts": [')).rejects.toThrow(
      'This file is not the workouts data MyFreelap\'s app downloads: it is not complete JSON.',
    )
  })
})
