import { createHash as nodeCreateHash } from 'node:crypto'

import { describe, expect, it } from 'vitest'

import { createHash } from '~/browser/node-crypto'

describe('the browser stand-in for node:crypto, which the content hashes are computed with', () => {
  it.each([
    ['nothing at all', ''],
    ['a short text', 'abc'],
    ['exactly one block', 'a'.repeat(64)],
    ['a block boundary less the padding', 'b'.repeat(55)],
    ['several blocks', JSON.stringify({ block: 'FL #1 · 30m · 3.42s', reps: Array.from({ length: 40 }, (_, at) => at) })],
    ['text beyond ASCII', 'Speed Endurance — 5×60m @ 90–95% 🏃'],
  ])('hashes %s exactly as Node does', (_, text) => {
    expect(createHash('sha256').update(text).digest('hex')).toBe(nodeCreateHash('sha256').update(text).digest('hex'))
  })

  it('hashes text fed in pieces as it hashes the whole', () => {
    expect(createHash('sha256').update('FL #1').update(' · 30m').digest('hex'))
      .toBe(nodeCreateHash('sha256').update('FL #1 · 30m').digest('hex'))
  })

  it('refuses any algorithm but SHA-256, which is all the shared code asks for', () => {
    expect(() => createHash('md5')).toThrow('Only sha256 is available in the browser, not md5')
  })
})
