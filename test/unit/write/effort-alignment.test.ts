import { describe, expect, it } from 'vitest'

import { findEfforts, placeRepsOnEfforts } from '~/write/effort-alignment'

import { aRep, aSession } from '../../support/builders'
import { aSprintRecording as aRecording } from '../../support/streams'

const ACTIVITY_START_MS = Date.parse('2026-12-19T09:37:07Z')

describe('finding sprint efforts in a watch speed trace', () => {
  it('reports each burst above the threshold, from its first fast sample to its last', () => {
    const recording = aRecording({ durationS: 60, sprints: [{ atS: 10, lastingS: 6 }, { atS: 40, lastingS: 8 }] })

    expect(findEfforts(recording, 3)).toEqual([
      { startS: 10, endS: 15 },
      { startS: 40, endS: 47 },
    ])
  })

  it('ignores a single fast sample, which is GPS noise rather than a sprint', () => {
    const recording = aRecording({ durationS: 60, sprints: [{ atS: 10, lastingS: 1 }, { atS: 40, lastingS: 6 }] })

    expect(findEfforts(recording, 3)).toEqual([{ startS: 40, endS: 45 }])
  })

  it('treats a one-second dip mid-sprint as part of the same effort', () => {
    const recording = aRecording({ durationS: 60, sprints: [{ atS: 10, lastingS: 3 }, { atS: 14, lastingS: 4 }] })

    expect(findEfforts(recording, 3)).toEqual([{ startS: 10, endS: 17 }])
  })
})

describe('placing reps that carry no time of day onto the efforts of a recording', () => {
  const sixSprints = aRecording({
    durationS: 2400,
    sprints: [952, 1210, 1473, 1722, 1969, 2216].map((atS) => ({ atS, lastingS: 6 })),
  })

  it('anchors a stamped workout on its last rep, so a sprint the pods missed is left out', () => {
    const session = aClocklessSession({ reps: 5, workoutStampedAt: '2026-12-19T10:14:00+00:00' })

    expect(placeRepsOnEfforts(session, sixSprints, ACTIVITY_START_MS)).toEqual([
      { startS: 1210, endS: 1215 },
      { startS: 1473, endS: 1478 },
      { startS: 1722, endS: 1727 },
      { startS: 1969, endS: 1974 },
      { startS: 2216, endS: 2221 },
    ])
  })

  it('anchors an unstamped session on its first rep', () => {
    const session = aClocklessSession({ reps: 2, startedAt: '2026-12-19T09:53:00+00:00' })

    expect(placeRepsOnEfforts(session, sixSprints, ACTIVITY_START_MS)).toEqual([
      { startS: 952, endS: 957 },
      { startS: 1210, endS: 1215 },
    ])
  })

  it('gives up when the recording holds fewer efforts than the session has reps', () => {
    const session = aClocklessSession({ reps: 7, workoutStampedAt: '2026-12-19T10:14:00+00:00' })

    expect(placeRepsOnEfforts(session, sixSprints, ACTIVITY_START_MS)).toBeNull()
  })
})

describe('placing reps the MyFreelap app logged a rough time for', () => {
  const sixSprints = aRecording({
    durationS: 2400,
    sprints: [952, 1210, 1473, 1722, 1969, 2216].map((atS) => ({ atS, lastingS: 6 })),
  })

  it('puts each rep on the sprint that finishes nearest its logged time, skipping a stride between reps', () => {
    const session = aLoggedSession({ loggedAtS: [976, 1480, 1726, 1981, 2228] })

    expect(placeRepsOnEfforts(session, sixSprints, ACTIVITY_START_MS)).toEqual([
      { startS: 952, endS: 957 },
      { startS: 1473, endS: 1478 },
      { startS: 1722, endS: 1727 },
      { startS: 1969, endS: 1974 },
      { startS: 2216, endS: 2221 },
    ])
  })

  it('tells a sprint from a jog when the workout was set up with no distance', () => {
    const session = aLoggedSession({ loggedAtS: [1480, 2228], distanceM: null })

    expect(placeRepsOnEfforts(session, sixSprints, ACTIVITY_START_MS)).toEqual([
      { startS: 1473, endS: 1478 },
      { startS: 2216, endS: 2221 },
    ])
  })

  it('gives up when a logged time has no sprint within a minute of it', () => {
    const session = aLoggedSession({ loggedAtS: [976, 1400] })

    const twoSprints = aRecording({ durationS: 2400, sprints: [{ atS: 952, lastingS: 6 }, { atS: 1700, lastingS: 6 }] })

    expect(placeRepsOnEfforts(session, twoSprints, ACTIVITY_START_MS)).toBeNull()
  })
})

function aLoggedSession(shape: { loggedAtS: readonly number[]; distanceM?: null }) {
  const reps = shape.loggedAtS.map((atS, offset) =>
    aRep({
      index: offset + 1,
      totalS: 5,
      distanceM: shape.distanceM === null ? null : 30,
      avgSpeedMps: shape.distanceM === null ? null : 6,
      recordedAt: new Date(ACTIVITY_START_MS + atS * 1000).toISOString(),
    }),
  )

  return aSession({ reps, startedAt: '2026-12-19T10:14:00+00:00', workoutStampedAt: '2026-12-19T10:14:00+00:00' })
}

function aClocklessSession(shape: { reps: number; startedAt?: string; workoutStampedAt?: string }) {
  const reps = Array.from({ length: shape.reps }, (_, offset) =>
    aRep({ index: offset + 1, totalS: 5, distanceM: 30, avgSpeedMps: 6 }),
  )

  return aSession({
    reps,
    startedAt: shape.workoutStampedAt ?? shape.startedAt ?? '2026-12-19T10:00:00+00:00',
    ...(shape.workoutStampedAt === undefined ? {} : { workoutStampedAt: shape.workoutStampedAt }),
  })
}
