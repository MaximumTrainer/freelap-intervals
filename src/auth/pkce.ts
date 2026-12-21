/** What a PKCE sign-in in flight must remember until the provider sends the athlete back. */
export interface PendingSignIn {
  readonly state: string
  readonly verifier: string
}

const VERIFIER_BYTES = 48
const STATE_BYTES = 24

/**
 * A fresh state and verifier, and the address that sends the athlete to sign in with its S256
 * challenge (RFC 7636). The verifier never leaves the browser until the code is exchanged, which
 * is what lets a public page, holding no secret, prove the code was asked for by it.
 */
export async function beginPkceSignIn(
  authorizeUrl: string,
  parameters: Readonly<Record<string, string>>,
): Promise<{ url: string; pending: PendingSignIn }> {
  const pending = { state: randomToken(STATE_BYTES), verifier: randomToken(VERIFIER_BYTES) }
  const url = new URL(authorizeUrl)
  url.search = new URLSearchParams({
    response_type: 'code',
    ...parameters,
    state: pending.state,
    code_challenge: await challengeFor(pending.verifier),
    code_challenge_method: 'S256',
  }).toString()

  return { url: url.toString(), pending }
}

function randomToken(bytes: number): string {
  return base64Url(globalThis.crypto.getRandomValues(new Uint8Array(bytes)))
}

async function challengeFor(verifier: string): Promise<string> {
  const digest = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))

  return base64Url(new Uint8Array(digest))
}

function base64Url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}
