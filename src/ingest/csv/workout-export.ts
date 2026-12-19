import { createHash } from 'node:crypto'

import type { Rep, Split, Sport, SprintSession } from '~/domain/sprint-session'
import { summariseReps } from '~/domain/sprint-session'
import { roundTo } from '~/domain/units'
import { toZonedIso } from '~/domain/zoned-time'

import { parseLocalDate, parseNumberCell, parseTimeOfDay, textOr } from './cells'
import type { CsvDialect } from './dialect'
import { parseDelimited } from './dialect'

export interface WorkoutExportSettings {
  readonly timezone: string
  readonly sport: Sport
}

const DIALECT: CsvDialect = { delimiter: ';', decimal: '.' }
const TIME_PRECISION = 3
/** "08.07 (2)" or "01:38.08 (2)": the rep time, then how many laps it was timed over. */
const REP_TIME = /^(?:(\d+):)?(\d+(?:\.\d+)?)(?:\s*\(\d+\))?$/
/** What the app writes where the pods timed nothing: a run that timed out, was voided, or never finished. */
const UNTIMED = new Set(['', 'TIME OUT', 'NOT VALID'])
const SECONDS_PER_MINUTE = 60
/** "L2 - 30": lap 2, 30 metres long. Its time sits in this column; its speed and strides follow. */
const LAP_HEADER = /^L(\d+)\s*-\s*(\d+(?:\.\d+)?)$/
const UNKNOWN_ATHLETE = 'unknown'

interface Lap {
  readonly number: number
  readonly lengthM: number
  readonly column: number
}

interface RepTable {
  readonly header: readonly string[]
  readonly rows: ReadonlyArray<readonly string[]>
}

/**
 * The export the MyFreelap app writes from a workout's share menu: a preamble naming the workout
 * and the minute it was stamped, then one row per rep, newest first. It is not the flat
 * one-row-per-rep table the rest of `ingest/csv` reads, so it is recognised and read on its own.
 */
export function isWorkoutExport(text: string): boolean {
  const rows = parseDelimited(text, DIALECT.delimiter)

  return metadataHeaderAt(rows) !== -1 && repHeaderAt(rows) !== -1
}

export function workoutExportDialect(): CsvDialect {
  return DIALECT
}

/** The rep table's own header, which is what identifies this layout when a mapping is remembered. */
export function workoutExportHeaders(text: string): readonly string[] {
  return repTableOf(parseDelimited(text, DIALECT.delimiter)).header
}

export function readWorkoutExport(text: string, settings: WorkoutExportSettings): SprintSession[] {
  const rows = parseDelimited(text, DIALECT.delimiter)
  const metadata = rows[metadataHeaderAt(rows) + 1]
  if (!metadata) throw new Error('The workout export has no date and time under its header')

  const stampedAt = stampOf(metadata, settings.timezone)
  const title = rows[metadataHeaderAt(rows) - 1]?.[0]
  const table = repTableOf(rows)
  if (table.rows.length === 0) throw new Error('The workout export has no reps')

  const reps = readReps(table)
  if (reps.length === 0) throw new Error('The workout export has no timed reps')

  const draft = {
    athleteRef: textOr(table.rows[0]?.[columnOf(table, 'ID')], UNKNOWN_ATHLETE),
    startedAt: stampedAt,
    workoutStampedAt: stampedAt,
    sport: settings.sport,
    exerciseName: textOr(title, textOr(metadata[2], 'Freelap workout')),
    distanceM: sharedDistance(reps),
    reps,
  }

  return [{ ...draft, sourceId: sourceIdOf(draft), summary: summariseReps(reps) }]
}

function metadataHeaderAt(rows: ReadonlyArray<readonly string[]>): number {
  return rows.findIndex((row) => row[0] === 'Date' && row[1] === 'Time')
}

function repHeaderAt(rows: ReadonlyArray<readonly string[]>): number {
  return rows.findIndex((row) => row[0] === 'N' && row.includes('TIME'))
}

function repTableOf(rows: ReadonlyArray<readonly string[]>): RepTable {
  const at = repHeaderAt(rows)
  if (at === -1) throw new Error('The workout export has no rep table')

  return { header: rows[at]!, rows: rows.slice(at + 1) }
}

/** The export writes the date month-first whatever the app's locale; a day above 12 settles it anyway. */
function stampOf(metadata: readonly string[], timezone: string): string {
  const date = parseLocalDate(metadata[0], 'month-first')
  const time = parseTimeOfDay(metadata[1])
  if (!time) throw new Error('The workout export has no time of day')

  return toZonedIso({ ...date, ...time }, timezone)
}

/** A rep the pods did not time is left out rather than read as a time it never had. */
function readReps(table: RepTable): Rep[] {
  const laps = lapsOf(table.header)
  const read = table.rows.flatMap((cells, offset) => {
    if (isUntimed(cells[columnOf(table, 'TIME')])) return []

    try {
      return [readRep(cells, table, laps)]
    } catch (cause) {
      throw new Error(`Rep row ${offset + 1}: ${(cause as Error).message}`, { cause })
    }
  })

  return read
    .sort((left, right) => left.order - right.order)
    .map(({ rep }, offset) => ({ ...rep, index: offset + 1 }))
}

function readRep(cells: readonly string[], table: RepTable, laps: readonly Lap[]): { order: number; rep: Rep } {
  const totalS = repTimeOf(cells[columnOf(table, 'TIME')])
  const distanceM = parseNumberCell(cells[columnOf(table, 'DIST. (m)')], DIALECT.decimal)

  return {
    order: parseNumberCell(cells[columnOf(table, 'N')], DIALECT.decimal) ?? 0,
    rep: {
      index: 0,
      wallClock: null,
      totalS,
      splits: intermediateSplits(cells, laps),
      distanceM,
      avgSpeedMps: parseNumberCell(cells[columnOf(table, 'SPEED (m/s)')], DIALECT.decimal),
      maxSpeedMps: null,
    },
  }
}

function isUntimed(cell: string | undefined): boolean {
  return UNTIMED.has(cell?.trim() ?? '')
}

function repTimeOf(cell: string | undefined): number {
  const seconds = freelapTimeS(cell)
  if (seconds === null) throw new Error(`Cannot read "${cell ?? ''}" as a rep time`)

  return seconds
}

/** A time as the MyFreelap app writes it, "08.07", "01:38.08" or "08.07 (2)", in seconds; null if it is not one. */
export function freelapTimeS(cell: string | undefined): number | null {
  const match = REP_TIME.exec(cell?.trim() ?? '')
  if (!match) return null

  const minutes = Number(match[1] ?? 0)
  return roundTo(minutes * SECONDS_PER_MINUTE + Number(match[2]), TIME_PRECISION)
}

/** Laps in running order. Each lap's columns follow its "L<n> - <metres>" time column. */
function lapsOf(header: readonly string[]): Lap[] {
  return header
    .flatMap((name, column) => {
      const match = LAP_HEADER.exec(name)
      return match ? [{ number: Number(match[1]), lengthM: Number(match[2]), column }] : []
    })
    .sort((left, right) => left.number - right.number)
}

/** The split at the finish repeats the rep time, so only the boundaries between laps are kept. */
function intermediateSplits(cells: readonly string[], laps: readonly Lap[]): Split[] {
  const splits: Split[] = []
  let atM = 0
  let elapsedS = 0

  for (const lap of laps.slice(0, -1)) {
    const lapS = lapTimeOf(cells[lap.column])
    if (lapS === null) return []

    atM += lap.lengthM
    elapsedS += lapS
    splits.push({ atM, elapsedS: roundTo(elapsedS, TIME_PRECISION) })
  }

  return splits
}

/** A lap time reads like a rep time; a blank or misplaced one leaves the rep without splits. */
function lapTimeOf(cell: string | undefined): number | null {
  return freelapTimeS(cell)
}

function columnOf(table: RepTable, name: string): number {
  return table.header.indexOf(name)
}

function sharedDistance(reps: readonly Rep[]): number | null {
  const distances = new Set(reps.map((rep) => rep.distanceM))
  return distances.size === 1 ? (reps[0]?.distanceM ?? null) : null
}

/** Content-addressed, like every CSV session, so re-importing the same workout keeps its identity. */
function sourceIdOf(draft: Omit<SprintSession, 'sourceId' | 'summary'>): string {
  const digest = createHash('sha256').update(JSON.stringify(draft)).digest('hex')
  return `csv-${digest.slice(0, 12)}`
}
