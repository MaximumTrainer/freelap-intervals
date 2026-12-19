import { describe, expect, it } from 'vitest'

import { inspectCsv, readSessions } from '~/ingest/csv/csv-adapter'

import { csvFixture } from '../../support/fixtures'
import { theOnlySession } from '../../support/test-app'

const inLondon = { timezone: 'Europe/London' }

describe('reading the workout export the MyFreelap app writes today', () => {
  it('reads the preamble and the rep table into one session stamped with the workout time', () => {
    const session = theOnlySession(readSessions(csvFixture('myfreelap-workout-block-30m.csv'), inLondon))

    expect(session).toMatchObject({
      athleteRef: 'ATH',
      exerciseName: 'Workout - 19/12/2026',
      sport: 'run',
      distanceM: 30,
      startedAt: '2026-12-19T10:14:00+00:00',
      workoutStampedAt: '2026-12-19T10:14:00+00:00',
      summary: { count: 5, bestS: 4.95, worstS: 5.13, avgS: 5.006 },
    })
    expect(session.sourceId).toMatch(/^csv-[0-9a-f]{12}$/)
  })

  it('orders reps first to last, though the export lists them newest first', () => {
    const session = theOnlySession(readSessions(csvFixture('myfreelap-workout-block-30m.csv'), inLondon))

    expect(session.reps.map((rep) => rep.totalS)).toEqual([5.03, 4.97, 4.95, 5.13, 4.95])
  })

  it('keeps no time of day on a rep, because the export carries none', () => {
    const session = theOnlySession(readSessions(csvFixture('myfreelap-workout-block-30m.csv'), inLondon))

    expect(session.reps[0]).toEqual({
      index: 1,
      wallClock: null,
      totalS: 5.03,
      distanceM: 30,
      splits: [],
      avgSpeedMps: 5.96,
      maxSpeedMps: null,
    })
  })

  it('turns lap columns into cumulative intermediate splits, reading "8.01 (2)" as 8.01 seconds', () => {
    const session = theOnlySession(readSessions(csvFixture('myfreelap-workout-60m.csv'), inLondon))

    expect(session.reps[0]).toEqual({
      index: 1,
      wallClock: null,
      totalS: 8.01,
      distanceM: 60,
      splits: [{ atM: 30, elapsedS: 4.86 }],
      avgSpeedMps: 7.49,
      maxSpeedMps: null,
    })
  })

  it('reads uneven laps, a 40m run-in before a flying 20m', () => {
    const session = theOnlySession(readSessions(csvFixture('myfreelap-workout-flying-60m.csv'), inLondon))

    expect(session).toMatchObject({ exerciseName: 'Workout - 19/12/2026 n2', startedAt: '2026-12-19T10:28:00+00:00' })
    expect(session.reps.map((rep) => [rep.totalS, rep.splits])).toEqual([
      [9.48, [{ atM: 40, elapsedS: 7.32 }]],
      [9.9, [{ atM: 40, elapsedS: 7.71 }]],
    ])
  })

  it('gives each workout of the day its own source id', () => {
    const ids = ['myfreelap-workout-block-30m.csv', 'myfreelap-workout-flying-60m.csv', 'myfreelap-workout-60m.csv']
      .map((name) => theOnlySession(readSessions(csvFixture(name), inLondon)).sourceId)

    expect(new Set(ids).size).toBe(3)
  })

  it('is recognised by inspection as a layout with nothing left to map', () => {
    const inspection = inspectCsv(csvFixture('myfreelap-workout-60m.csv'))

    expect(inspection.unmapped).toEqual([])
    expect(inspection.headers.slice(0, 4)).toEqual(['N', 'ID', 'REACTION TIME', 'TIME'])
    expect(inspection.dialect).toEqual({ delimiter: ';', decimal: '.' })
  })
})

describe('reading real workout exports with reps the pods could not time', () => {
  it('skips a rep that timed out or was never finished, keeping the timed ones in order', () => {
    const session = theOnlySession(readSessions(csvFixture('myfreelap-workout-timeouts-120m.csv'), inLondon))

    expect(session.reps).toEqual([
      {
        index: 1,
        wallClock: null,
        totalS: 16.24,
        distanceM: null,
        splits: [],
        avgSpeedMps: null,
        maxSpeedMps: null,
      },
      {
        index: 2,
        wallClock: null,
        totalS: 14.98,
        distanceM: null,
        splits: [],
        avgSpeedMps: null,
        maxSpeedMps: null,
      },
    ])
  })

  it('skips a rep the app marked NOT VALID, and keeps no splits when a lap time is missing from the row', () => {
    const session = theOnlySession(readSessions(csvFixture('myfreelap-workout-not-valid-200m.csv'), inLondon))

    expect(session.reps).toEqual([
      {
        index: 1,
        wallClock: null,
        totalS: 33.78,
        distanceM: 200,
        splits: [],
        avgSpeedMps: 5.92,
        maxSpeedMps: null,
      },
    ])
  })

  it('reads a rep time written in minutes, "01:38.08 (2)" as 98.08 seconds', () => {
    const session = theOnlySession(readSessions(csvFixture('myfreelap-workout-minutes-150m.csv'), inLondon))

    expect(session.reps.map((rep) => rep.totalS)).toEqual([98.08])
  })

  it('reads a single rep in minutes with no lap columns', () => {
    const session = theOnlySession(readSessions(csvFixture('myfreelap-workout-single-minute-rep.csv'), inLondon))

    expect(session).toMatchObject({ distanceM: 200, summary: { count: 1, bestS: 76.5 } })
  })

  it('refuses a workout in which no rep was timed, saying so', () => {
    expect(() => readSessions(csvFixture('myfreelap-workout-untimed.csv'), inLondon)).toThrow(
      'The workout export has no timed reps',
    )
  })
})
