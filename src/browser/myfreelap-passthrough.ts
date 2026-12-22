/**
 * Bringing workouts in from MyFreelap's own page, until Freelap issues the hosted app a client of
 * its own (#46). The athlete runs a bookmarklet on app.freelap.com while signed in there. It reads
 * their workouts with MyFreelap's own sign-in, on MyFreelap's own page, and hands only the
 * workouts to this page: no password, token or cookie ever reaches it.
 */

/** Where the bookmarklet may run, where it sends the workouts, and which API it reads them from. */
export interface PassthroughTarget {
  readonly freelapOrigin: string
  readonly appUrl: string
  readonly apiBaseUrl: string
}

/** Who may hand this page workouts: MyFreelap's own page, and only the tab that opened this one. */
export interface PassthroughSender {
  readonly freelapOrigin: string
  readonly opener: unknown
}

/** The shape of a `MessageEvent` this module reads, so it can be tested without a window. */
export interface PassedMessage {
  readonly origin: string
  readonly source: unknown
  readonly data: unknown
}

/** The two messages the bookmarklet and this page exchange; the names are a protocol, not prose. */
export const PAGE_READY = 'freelap-intervals/ready'
export const WORKOUTS_HANDED_OVER = 'freelap-intervals/myfreelap-workouts'

/**
 * A `javascript:` link that runs `sendMyFreelapWorkouts` on whichever page it is clicked on. Each
 * piece is turned back into source text, so each must stand alone: none may use anything from this
 * module, and the message names are spelled out inside them.
 */
export function passthroughBookmarklet(target: PassthroughTarget): string {
  const where = JSON.stringify({
    freelapOrigin: target.freelapOrigin,
    appUrl: target.appUrl,
    apiBaseUrl: target.apiBaseUrl,
  })
  const pieces = `{ whenReady: ${whenReady.toString()}, tokensOnThisPage: ${tokensOnThisPage.toString()}, `
    + `workoutsWithAnyOf: ${workoutsWithAnyOf.toString()} }`

  return `javascript:${encodeURIComponent(`void (${sendMyFreelapWorkouts.toString()})(${where}, ${pieces})`)}`
}

/**
 * The workouts payload in a message, or null when the message is not one to trust: from another
 * origin, from a window other than the MyFreelap tab that opened this page, or not workouts at all.
 */
export function workoutsPassedThrough(message: PassedMessage, from: PassthroughSender): string | null {
  if (message.origin !== from.freelapOrigin || message.source !== from.opener) return null
  if (!isHandover(message.data)) return null

  return message.data.workouts
}

function isHandover(data: unknown): data is { readonly type: string; readonly workouts: string } {
  if (typeof data !== 'object' || data === null) return false
  const fields = data as Readonly<Record<string, unknown>>

  return fields.type === WORKOUTS_HANDED_OVER && typeof fields.workouts === 'string'
}

/** The bookmarklet's parts, passed in rather than imported because it runs as source text. */
interface BookmarkletPieces {
  readonly whenReady: typeof whenReady
  readonly tokensOnThisPage: typeof tokensOnThisPage
  readonly workoutsWithAnyOf: typeof workoutsWithAnyOf
}

/**
 * The bookmarklet itself, run on MyFreelap's page. A bookmark can be clicked on any page, and any
 * other page's tokens are not MyFreelap's to be sent, so elsewhere it only says where to go. On
 * MyFreelap's it opens this page at once, while the click still counts as the athlete's, then reads
 * the workouts with MyFreelap's own sign-in and hands them over once this page says it is listening.
 */
async function sendMyFreelapWorkouts(target: PassthroughTarget, pieces: BookmarkletPieces): Promise<void> {
  if (window.location.origin !== target.freelapOrigin) {
    window.alert(`This bookmark works on MyFreelap's own page. Open ${target.freelapOrigin}, sign in, `
      + 'then click it there.')
    return
  }
  const appOrigin = new URL(target.appUrl).origin
  const app = window.open(target.appUrl, 'freelap-intervals')
  if (!app) {
    window.alert('Your browser blocked the freelap-intervals window. Allow pop-ups for this page and try again.')
    return
  }
  const ready = pieces.whenReady(app, appOrigin)

  try {
    const workouts = await pieces.workoutsWithAnyOf(await pieces.tokensOnThisPage(), target.apiBaseUrl)
    if (workouts === null) {
      app.close()
      window.alert('Sign in to MyFreelap on this page, open your workouts once, then click the bookmark again.')
      return
    }

    await ready
    app.postMessage({ type: 'freelap-intervals/myfreelap-workouts', workouts }, appOrigin)
  } catch (error) {
    window.alert(`Your workouts could not be sent: ${error instanceof Error ? error.message : String(error)}`)
  }
}

/** Settles when the page just opened says it is listening; listening starts before it loads. */
function whenReady(app: Window, appOrigin: string): Promise<void> {
  return new Promise((resolve) => {
    const onMessage = (event: MessageEvent): void => {
      const data: unknown = event.data
      if (event.origin !== appOrigin || event.source !== app) return
      if (typeof data !== 'object' || data === null) return
      if ((data as { readonly type?: unknown }).type !== 'freelap-intervals/ready') return
      window.removeEventListener('message', onMessage)
      resolve()
    }
    window.addEventListener('message', onMessage)
  })
}

/**
 * Every token-shaped value MyFreelap's page keeps: in local and session storage and in IndexedDB,
 * including inside JSON. MyFreelap's sign-in library chooses where its tokens go; rather than
 * depend on its names, the bookmarklet tries each value it finds.
 */
async function tokensOnThisPage(): Promise<string[]> {
  const tokenShaped = /^[\w-]{10,}\.[\w-]{10,}\.[\w-]{10,}$/
  const found = new Set<string>()
  const collect = (value: unknown, depth: number): void => {
    if (depth > 4) return
    if (typeof value === 'string' && tokenShaped.test(value)) found.add(value)
    else if (typeof value === 'string' && /^[[{]/.test(value)) collect(parsedOrNull(value), depth + 1)
    else if (typeof value === 'object' && value !== null) {
      for (const inner of Object.values(value)) collect(inner, depth + 1)
    }
  }
  const parsedOrNull = (text: string): unknown => {
    try {
      return JSON.parse(text)
    } catch {
      return null // Text that only looks like JSON holds no token.
    }
  }
  const settled = <T>(request: IDBRequest<T>): Promise<T> => new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error ?? new Error('IndexedDB refused a read'))
  })

  for (const storage of [window.localStorage, window.sessionStorage]) {
    for (const key of Object.keys(storage)) collect(storage.getItem(key), 0)
  }
  for (const { name } of await indexedDB.databases()) {
    if (!name) continue
    const database = await settled(indexedDB.open(name))
    for (const storeName of Array.from(database.objectStoreNames)) {
      collect(await settled(database.transaction(storeName).objectStore(storeName).getAll()), 0)
    }
    database.close()
  }

  return [...found]
}

/** The athlete's workouts, read with the first token MyFreelap's API accepts; null if none is. */
async function workoutsWithAnyOf(tokens: readonly string[], apiBaseUrl: string): Promise<string | null> {
  for (const token of tokens) {
    const response = await fetch(`${apiBaseUrl}/v1/workouts?modifiedSince=1970-01-01T00%3A00%3A00.000Z`, {
      headers: { authorization: `Bearer ${token}`, accept: 'application/json' },
    })
    if (response.ok) return response.text()
  }

  return null
}
