/**
 * What the shared code takes from `node:crypto`, for the browser: a synchronous SHA-256.
 *
 * The content hashes that recognise an unchanged session (`intendedContentHash`, the description
 * block's hash, CSV ids) are synchronous, and the browser's own `crypto.subtle.digest` is not. The
 * Pages build swaps this module in for `node:crypto` so `src/domain/`, `src/app/` and
 * `src/ingest/` run unchanged in the page, and compute the same hashes the CLI and server do.
 */
export function createHash(algorithm: string): Sha256 {
  if (algorithm !== 'sha256') throw new Error(`Only sha256 is available in the browser, not ${algorithm}`)

  return new Sha256()
}

/** SHA-256 (FIPS 180-4), fed UTF-8 text and read as hex: the only way the shared code uses it. */
export class Sha256 {
  private readonly chunks: Uint8Array[] = []

  update(text: string): this {
    this.chunks.push(new TextEncoder().encode(text))
    return this
  }

  digest(encoding: 'hex'): string {
    if (encoding !== 'hex') throw new Error(`Only hex digests are available in the browser, not ${String(encoding)}`)

    return [...sha256(concatenated(this.chunks))].map((byte) => byte.toString(16).padStart(2, '0')).join('')
  }
}

const ROUND_CONSTANTS = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
])

const INITIAL_STATE = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]

const BLOCK_BYTES = 64

function sha256(message: Uint8Array): Uint8Array {
  const state = new Uint32Array(INITIAL_STATE)
  const padded = paddedForHashing(message)
  const view = new DataView(padded.buffer)
  const schedule = new Uint32Array(64)

  for (let offset = 0; offset < padded.length; offset += BLOCK_BYTES) {
    for (let word = 0; word < 16; word += 1) schedule[word] = view.getUint32(offset + word * 4)
    for (let word = 16; word < 64; word += 1) schedule[word] = expandedWord(schedule, word)
    compress(state, schedule)
  }

  const digest = new DataView(new ArrayBuffer(32))
  state.forEach((word, index) => digest.setUint32(index * 4, word))

  return new Uint8Array(digest.buffer)
}

/** The message, a 1 bit, zeros, and its length in bits, to a whole number of 64-byte blocks. */
function paddedForHashing(message: Uint8Array): Uint8Array {
  const length = Math.ceil((message.length + 9) / BLOCK_BYTES) * BLOCK_BYTES
  const padded = new Uint8Array(length)
  padded.set(message)
  padded[message.length] = 0x80

  const view = new DataView(padded.buffer)
  const bits = message.length * 8
  view.setUint32(length - 8, Math.floor(bits / 0x100000000))
  view.setUint32(length - 4, bits >>> 0)

  return padded
}

function expandedWord(schedule: Uint32Array, index: number): number {
  const early = schedule[index - 15] ?? 0
  const late = schedule[index - 2] ?? 0
  const s0 = rotr(early, 7) ^ rotr(early, 18) ^ (early >>> 3)
  const s1 = rotr(late, 17) ^ rotr(late, 19) ^ (late >>> 10)

  return ((schedule[index - 16] ?? 0) + s0 + (schedule[index - 7] ?? 0) + s1) >>> 0
}

function compress(state: Uint32Array, schedule: Uint32Array): void {
  let [a, b, c, d, e, f, g, h] = [...state] as [number, number, number, number, number, number, number, number]

  for (let round = 0; round < 64; round += 1) {
    const s1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)
    const choice = (e & f) ^ (~e & g)
    const t1 = (h + s1 + choice + (ROUND_CONSTANTS[round] ?? 0) + (schedule[round] ?? 0)) >>> 0
    const s0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)
    const majority = (a & b) ^ (a & c) ^ (b & c)
    const t2 = (s0 + majority) >>> 0

    ;[h, g, f, e, d, c, b, a] = [g, f, e, (d + t1) >>> 0, c, b, a, (t1 + t2) >>> 0]
  }

  ;[a, b, c, d, e, f, g, h].forEach((word, index) => {
    state[index] = ((state[index] ?? 0) + word) >>> 0
  })
}

function rotr(word: number, bits: number): number {
  return (word >>> bits) | (word << (32 - bits))
}

function concatenated(chunks: readonly Uint8Array[]): Uint8Array {
  const whole = new Uint8Array(chunks.reduce((total, chunk) => total + chunk.length, 0))
  let offset = 0
  for (const chunk of chunks) {
    whole.set(chunk, offset)
    offset += chunk.length
  }

  return whole
}
