import { readFile, mkdtemp, rm } from 'node:fs/promises'
import { createServer } from 'node:http'
import type { Server } from 'node:http'
import { tmpdir } from 'node:os'
import { extname, join, normalize } from 'node:path'

import { chromium } from 'playwright'
import type { Browser, Page } from 'playwright'

import { buildPages } from '../../scripts/build-pages'
import type { FakeIntervalsIcuServer } from './fake-intervals-icu-server'
import type { FakeMyFreelapServer } from './fake-myfreelap-server'

export interface PagesSite {
  /** Where the sync app is served: the site's `/app/` page. */
  readonly appUrl: string
  readonly siteUrl: string
  stop(): Promise<void>
}

export interface PagesSiteServers {
  readonly icu: FakeIntervalsIcuServer
  readonly myfreelap: FakeMyFreelapServer
}

/** OAuth client ids for public clients: identifiers, not secrets. */
export const TEST_FREELAP_CLIENT_ID = 'pages-test-client'
export const TEST_INTERVALS_ICU_CLIENT_ID = 'pages-test-icu-client'

const CONTENT_TYPES: Readonly<Record<string, string>> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
}

/**
 * Builds the GitHub Pages site the way the Pages workflow does, pointed at the fakes, and serves
 * the output as plain static files: no route, no rewrite, nothing GitHub Pages could not do.
 */
export async function aPagesSite(servers: PagesSiteServers): Promise<PagesSite> {
  servers.icu.answerBrowsers()
  const outDir = await mkdtemp(join(tmpdir(), 'freelap-pages-'))
  await buildPages({
    outDir,
    config: {
      intervalsIcu: {
        baseUrl: servers.icu.baseUrl,
        authorizeUrl: `${servers.icu.baseUrl}/oauth/authorize`,
        tokenUrl: `${servers.icu.baseUrl}/api/oauth/token`,
        clientId: TEST_INTERVALS_ICU_CLIENT_ID,
      },
      myfreelap: {
        apiBaseUrl: servers.myfreelap.baseUrl,
        appOrigin: servers.myfreelap.baseUrl,
        authorizeUrl: `${servers.myfreelap.baseUrl}/oauth2/authorize`,
        tokenUrl: `${servers.myfreelap.baseUrl}/oauth2/token`,
        clientId: TEST_FREELAP_CLIENT_ID,
      },
    },
  })

  const server = await serveStatically(outDir)
  const siteUrl = `http://127.0.0.1:${portOf(server)}/`

  return {
    siteUrl,
    appUrl: `${siteUrl}app/`,
    stop: async () => {
      server.closeAllConnections()
      await new Promise<void>((resolve) => server.close(() => resolve()))
      await rm(outDir, { recursive: true, force: true })
    },
  }
}

/**
 * A headless Chromium. The browser is a binary Playwright installs (`npx playwright install
 * chromium`); when it is missing the suite fails here and says so, rather than skipping.
 */
export async function aHeadlessBrowser(): Promise<Browser> {
  try {
    return await chromium.launch()
  } catch (cause) {
    throw new Error('The Pages e2e suite needs Chromium: run `npx playwright install chromium`.', { cause })
  }
}

/** A fresh tab with storage of its own, as a first visit would have. */
export async function aFreshPage(browser: Browser, timezoneId = 'Europe/London'): Promise<Page> {
  const context = await browser.newContext({ timezoneId })
  // The site's web fonts come from Google; the tests never leave the machine.
  await context.route('https://fonts.googleapis.com/**', (route) => route.fulfill({ contentType: 'text/css', body: '' }))

  return context.newPage()
}

async function serveStatically(root: string): Promise<Server> {
  const server = createServer((request, response) => {
    const path = new URL(request.url ?? '/', 'http://localhost').pathname
    const file = normalize(join(root, path.endsWith('/') ? `${path}index.html` : path))
    if (!file.startsWith(root)) {
      response.writeHead(403)
      response.end()
      return
    }

    readFile(file).then(
      (body) => {
        response.writeHead(200, { 'content-type': CONTENT_TYPES[extname(file)] ?? 'application/octet-stream' })
        response.end(body)
      },
      () => {
        response.writeHead(404)
        response.end()
      },
    )
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))

  return server
}

function portOf(server: Server): number {
  const address = server.address()
  if (address === null || typeof address === 'string') throw new Error('The static server is not listening')

  return address.port
}
