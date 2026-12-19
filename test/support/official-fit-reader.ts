import { Decoder, Stream } from '@garmin/fitsdk'

import type { DecodedFitActivity } from '~/write/fit'

/** What Garmin's own FIT SDK makes of a file: its verdicts, and the values in our decoder's shape. */
export interface OfficialReading {
  readonly isFit: boolean
  readonly integrityHolds: boolean
  readonly errors: readonly string[]
  readonly profileVersion: { readonly major: number; readonly minor: number }
  readonly decoded: DecodedFitActivity
  readonly activity: { readonly totalTimerS: number | null; readonly numSessions: number | null }
}

type SdkMessage = Readonly<Record<string, unknown>>

/**
 * Reads a file with Garmin's FIT SDK, the reference our own encoder and decoder are held to (#36).
 * Our decoder shares any misreading of the specification with our encoder; this one does not.
 */
export function readWithOfficialSdk(bytes: Uint8Array): OfficialReading {
  const stream = (): Stream => Stream.fromByteArray(Array.from(bytes))
  const probe = new Decoder(stream())
  const isFit = probe.isFIT()
  const integrityHolds = probe.checkIntegrity()
  const { messages, errors, profileVersion } = new Decoder(stream()).read({ convertDateTimesToDates: true })
  const session = (messages.sessionMesgs?.[0] ?? {}) as SdkMessage
  const activity = (messages.activityMesgs?.[0] ?? {}) as SdkMessage

  return {
    isFit,
    integrityHolds,
    errors: errors.map(String),
    profileVersion,
    decoded: {
      records: ((messages.recordMesgs ?? []) as SdkMessage[]).map((record) => ({
        timestampEpochMs: epochMsOf(record.timestamp),
        distanceM: numberOrNull(record.distance),
        speedMps: numberOrNull(record.speed),
      })),
      laps: ((messages.lapMesgs ?? []) as SdkMessage[]).map((lap) => ({
        startEpochMs: epochMsOf(lap.startTime),
        totalElapsedS: numberOrNull(lap.totalElapsedTime),
        distanceM: numberOrNull(lap.totalDistance),
        avgSpeedMps: numberOrNull(lap.avgSpeed),
        maxSpeedMps: numberOrNull(lap.maxSpeed),
      })),
      session: {
        sport: String(session.sport),
        subSport: String(session.subSport),
        startEpochMs: epochMsOf(session.startTime),
        totalElapsedS: numberOrNull(session.totalElapsedTime),
        totalDistanceM: numberOrNull(session.totalDistance),
        numLaps: numberOrNull(session.numLaps),
      },
    },
    activity: {
      totalTimerS: numberOrNull(activity.totalTimerTime),
      numSessions: numberOrNull(activity.numSessions),
    },
  }
}

function epochMsOf(value: unknown): number {
  return value instanceof Date ? value.getTime() : Number.NaN
}

function numberOrNull(value: unknown): number | null {
  return typeof value === 'number' ? value : null
}
