import { describe, expect, it } from 'vitest'

import type { SprintSession } from '~/domain/sprint-session'
import { decodeFitActivity, encodeFitActivity } from '~/write/fit'
import { buildTimeline } from '~/write/session-timeline'

import { aRep, aSession } from '../../support/builders'
import { readWithOfficialSdk } from '../../support/official-fit-reader'

/** Encodes a session the way the activity writer does when there is no watch recording. */
function fitFor(session: SprintSession): Uint8Array {
  const timeline = buildTimeline(session)

  return encodeFitActivity({
    startEpochMs: timeline.startEpochMs,
    sport: session.sport === 'cycling' ? 'cycling' : 'running',
    durationS: timeline.durationS,
    totalDistanceM: timeline.totalDistanceM,
    records: timeline.records,
    laps: timeline.laps,
  })
}

const twentyReps = aSession({
  reps: Array.from({ length: 20 }, (_, i) => aRep({ index: i + 1, totalS: 3.4 + i / 100 })),
})

/** The range #36 R2 asks for. */
const sessions: ReadonlyArray<readonly [string, SprintSession]> = [
  ['a single rep', aSession({ reps: [aRep({ index: 1, totalS: 3.42 })] })],
  ['twenty reps', twentyReps],
  ['reps with no distance', aSession({ distanceM: null, reps: [aRep({ index: 1, totalS: 3.42, distanceM: null })] })],
  ['reps with no speeds', aSession({
    reps: [aRep({ index: 1, totalS: 3.42, avgSpeedMps: null, maxSpeedMps: null })],
  })],
  ['a cycling session', aSession({
    sport: 'cycling',
    distanceM: 200,
    reps: [aRep({ index: 1, totalS: 11.2, distanceM: 200 })],
  })],
  ['a session crossing midnight', aSession({
    startedAt: '2026-08-29T23:59:00Z',
    reps: [aRep({ index: 1, totalS: 3.42 }), aRep({ index: 2, totalS: 3.38 })],
  })],
  ['a sub-second rep', aSession({ distanceM: 5, reps: [aRep({ index: 1, totalS: 0.87, distanceM: 5 })] })],
]

describe('a synthetic FIT file, read by Garmin\'s own FIT SDK', () => {
  it.each(sessions)('is valid FIT, header and CRC included, for %s', (_name, session) => {
    const reading = readWithOfficialSdk(fitFor(session))

    expect(reading).toMatchObject({
      isFit: true,
      integrityHolds: true,
      errors: [],
      profileVersion: { major: 21, minor: 40 },
    })
  })

  it.each(sessions)('means what our own decoder says it means, for %s', (_name, session) => {
    const bytes = fitFor(session)

    expect(readWithOfficialSdk(bytes).decoded).toEqual(decodeFitActivity(bytes))
  })

  it('closes the activity with its total timer time and its one session', () => {
    const reading = readWithOfficialSdk(fitFor(twentyReps))

    expect(reading.activity).toEqual({ totalTimerS: reading.decoded.session.totalElapsedS, numSessions: 1 })
  })

  it('describes a running session as track running and a cycling one as cycling', () => {
    const running = readWithOfficialSdk(fitFor(aSession())).decoded.session
    const cycling = readWithOfficialSdk(fitFor(aSession({ sport: 'cycling' }))).decoded.session

    expect([running.sport, running.subSport, cycling.sport]).toEqual(['running', 'track', 'cycling'])
  })
})
