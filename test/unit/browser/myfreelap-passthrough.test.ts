import { describe, expect, it } from 'vitest'

import { passthroughBookmarklet, workoutsPassedThrough } from '~/browser/myfreelap-passthrough'

const freelapsPage = { name: 'the MyFreelap tab that opened this page' }
const from = { freelapOrigin: 'https://app.freelap.com', opener: freelapsPage }
const aMessage = (overrides: Partial<{ origin: string; source: unknown; data: unknown }> = {}) => ({
  origin: 'https://app.freelap.com',
  source: freelapsPage,
  data: { type: 'freelap-intervals/myfreelap-workouts', workouts: '{"created":[]}' },
  ...overrides,
})

describe('workouts handed over by the bookmarklet on MyFreelap\'s own page', () => {
  it('takes the workouts MyFreelap\'s page sent', () => {
    expect(workoutsPassedThrough(aMessage(), from)).toBe('{"created":[]}')
  })

  it('ignores a message from any other origin', () => {
    expect(workoutsPassedThrough(aMessage({ origin: 'https://elsewhere.example' }), from)).toBeNull()
  })

  it('ignores a message from a window other than the one that opened this page', () => {
    expect(workoutsPassedThrough(aMessage({ source: { name: 'another tab' } }), from)).toBeNull()
  })

  it('ignores a message that does not carry workouts as text', () => {
    expect(workoutsPassedThrough(aMessage({ data: { type: 'something-else' } }), from)).toBeNull()
    const notText = aMessage({ data: { type: 'freelap-intervals/myfreelap-workouts', workouts: 7 } })
    expect(workoutsPassedThrough(notText, from)).toBeNull()
  })
})

describe('the bookmarklet the athlete drags to their bookmarks bar', () => {
  it('is a javascript: link that names this page and MyFreelap\'s API, and carries nothing secret', () => {
    const bookmarklet = passthroughBookmarklet({
      freelapOrigin: 'https://app.freelap.com',
      appUrl: 'https://maximumtrainer.github.io/freelap-intervals/app/',
      apiBaseUrl: 'https://api.prod.freelap.com',
    })

    expect(bookmarklet).toMatch(/^javascript:/)
    expect(decodeURIComponent(bookmarklet)).toContain(
      '{"freelapOrigin":"https://app.freelap.com","appUrl":"https://maximumtrainer.github.io/freelap-intervals/app/",'
      + '"apiBaseUrl":"https://api.prod.freelap.com"}',
    )
  })
})
