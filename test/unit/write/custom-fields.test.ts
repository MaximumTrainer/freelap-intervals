import { describe, expect, it } from 'vitest'

import { FREELAP_CUSTOM_FIELDS, customFieldValuesFor, customFieldValuesForAll } from '~/write/custom-fields'

import { aRep, aSession } from '../../support/builders'

describe('custom field codes', () => {
  it('uses codes that match the intervals.icu format: uppercase start, alphanumeric only', () => {
    const codePattern = /^[A-Z][A-Za-z0-9]+$/

    for (const field of FREELAP_CUSTOM_FIELDS) {
      expect(field.code, `code "${field.code}" must match ${codePattern}`).toMatch(codePattern)
    }
  })

  it('maps session summary fields to the custom field codes', () => {
    const session = aSession({ distanceM: 30 })

    const values = customFieldValuesFor(session)

    expect(values).toEqual({
      FlSessionId: session.sourceId,
      FlRepCount: session.summary.count,
      FlBestS: session.summary.bestS,
      FlAvgS: session.summary.avgS,
      FlDistanceM: 30,
    })
  })

  it('omits distance when the session has none', () => {
    const session = aSession({ distanceM: null })

    expect(customFieldValuesFor(session)).not.toHaveProperty('FlDistanceM')
  })
})

describe('custom fields for several sessions on one activity', () => {
  it('lists every session and counts every rep, but leaves out a best or average across distances', () => {
    const blocks = aSession({ sourceId: 'csv-blocks', distanceM: 30 })
    const sixties = aSession({
      sourceId: 'csv-sixties',
      distanceM: 60,
      reps: [aRep({ index: 1, totalS: 8.01, distanceM: 60 })],
    })

    expect(customFieldValuesForAll([blocks, sixties])).toEqual({ FlSessionId: 'csv-blocks,csv-sixties', FlRepCount: 3 })
  })

  it('keeps best, average and distance when every session ran the same distance', () => {
    const first = aSession({ sourceId: 'csv-a', reps: [aRep({ index: 1, totalS: 3.4 })] })
    const second = aSession({
      sourceId: 'csv-b',
      reps: [aRep({ index: 1, totalS: 3.5 }), aRep({ index: 2, totalS: 3.3 })],
    })

    expect(customFieldValuesForAll([first, second])).toEqual({
      FlSessionId: 'csv-a,csv-b',
      FlRepCount: 3,
      FlBestS: 3.3,
      FlAvgS: 3.4,
      FlDistanceM: 30,
    })
  })

  it('is exactly the single-session values for a group of one', () => {
    const session = aSession()

    expect(customFieldValuesForAll([session])).toEqual(customFieldValuesFor(session))
  })
})
