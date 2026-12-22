import type { PagesConfig } from './pages-config'
import { PagesRuntime } from './pages-runtime'
import { SyncPage } from './sync-page'

/** Put in place by the Pages build (`scripts/build-pages.ts`); never holds anything secret. */
declare const PAGES_CONFIG: PagesConfig

/** The page's entry point, and the only code here that touches `window`. */
const thisPage = `${window.location.origin}${window.location.pathname}`
const now = (): Date => new Date()

void new SyncPage({
  document,
  runtime: new PagesRuntime({
    config: PAGES_CONFIG,
    redirectUri: thisPage,
    now,
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
  }),
  address: window.location.href,
  navigate: (url) => window.location.assign(url),
  replaceAddress: (url) => window.history.replaceState(null, '', url),
  now,
  window,
  // window.opener is typed `any`; it is a window or nothing, and only postMessage is used.
  opener: window.opener as Window | null,
}).start()
