import { describe, expect, it } from 'vitest'

import { placeReps } from '~/write/rep-placement'

import { aRep, aSession } from '../../support/builders'
import { aSprintRecording } from '../../support/streams'

const ACTIVITY_START_MS = Date.parse('2026-11-22T08:57:39Z')

describe('placing reps that cannot be matched to the recording', () => {
  it('says when a rep was logged where the recording shows no sprint, as when the watch was paused', () => {
    const session = aSession({
      exerciseName: 'Workout - 22/11/2026',
      workoutStampedAt: '2026-11-22T09:16:50+00:00',
      reps: [aRep({ index: 1, totalS: 30.18, distanceM: 150, avgSpeedMps: 4.97, recordedAt: '2026-11-22T09:12:22Z' })],
    })
    const recording = aSprintRecording({ durationS: 2100, sprints: [{ atS: 935, lastingS: 20 }] })

    const placing = () =>
      placeReps({ sessions: [session], activityStartEpochMs: ACTIVITY_START_MS, streams: recording, mode: 'attach' })

    expect(placing).toThrow(
      'MyFreelap logged a rep of "Workout - 22/11/2026" where the recording shows no sprint within a minute. '
        + 'Was the watch paused, or is this another recording?',
    )
  })
})
