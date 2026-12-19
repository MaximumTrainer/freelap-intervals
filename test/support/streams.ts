import type { IcuStreams } from '~/icu/intervals-icu-client'

/** A watch recording sampled once a second, as intervals.icu serves streams. */
export function oneHzStreams(durationS: number): IcuStreams {
  const time = Array.from({ length: durationS + 1 }, (_, second) => second)

  return { time, distance: time.map((second) => second * 3), velocity_smooth: time.map(() => 3) }
}

export interface Sprint {
  readonly atS: number
  readonly lastingS: number
}

/** A watch recording at 1 Hz: jogging and standing about at 0.5 m/s, sprinting at 7 m/s. */
export interface RecordingShape {
  readonly durationS: number
  readonly sprints: readonly Sprint[]
}

export function aSprintRecording(shape: RecordingShape): IcuStreams {
  const time = Array.from({ length: shape.durationS + 1 }, (_, second) => second)
  const sprinting = (second: number): boolean =>
    shape.sprints.some((sprint) => second >= sprint.atS && second < sprint.atS + sprint.lastingS)

  return {
    time,
    distance: time.map((second) => second * 2),
    velocity_smooth: time.map((second) => (sprinting(second) ? 7 : 0.5)),
  }
}
