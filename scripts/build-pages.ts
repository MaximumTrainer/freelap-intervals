import { cp, mkdir, rm } from 'node:fs/promises'
import { fileURLToPath, pathToFileURL } from 'node:url'

import { build } from 'esbuild'

import type { PagesConfig } from '../src/browser/pages-config'
import { DEFAULT_PAGES_CONFIG } from '../src/browser/pages-config'

export interface BuildPagesOptions {
  readonly outDir: string
  readonly config: PagesConfig
}

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const inRepository = (path: string): string => `${ROOT}${path}`

/**
 * The GitHub Pages site: the website in `docs/` as it is, and the sync app beside it at `/app/`.
 * The app is one bundle of the same domain, matching, writing and verifying code the CLI runs,
 * with `node:crypto` swapped for a browser SHA-256 and nothing else changed.
 */
export async function buildPages(options: BuildPagesOptions): Promise<void> {
  const appDir = `${options.outDir}/app`
  await mkdir(appDir, { recursive: true })
  await cp(inRepository('docs'), options.outDir, { recursive: true })
  await cp(inRepository('src/browser/page'), appDir, { recursive: true })

  await build({
    entryPoints: [inRepository('src/browser/main.ts')],
    outfile: `${appDir}/app.js`,
    bundle: true,
    format: 'esm',
    platform: 'browser',
    target: 'es2022',
    minify: true,
    legalComments: 'none',
    logLevel: 'silent',
    alias: { 'node:crypto': inRepository('src/browser/node-crypto.ts') },
    define: { PAGES_CONFIG: JSON.stringify(options.config) },
  })
}

/**
 * Reads the only values a Pages build takes from its environment, all public by design: the
 * intervals.icu public client's id, the MyFreelap client id, and where MyFreelap's sign-in page is. Nothing else in the environment
 * can reach the bundle, which is what keeps a build machine's secrets out of a public page.
 */
export function pagesConfigFromEnvironment(env: Readonly<Record<string, string | undefined>>): PagesConfig {
  return {
    intervalsIcu: { ...DEFAULT_PAGES_CONFIG.intervalsIcu, clientId: env.INTERVALS_ICU_PUBLIC_CLIENT_ID || null },
    myfreelap: {
      ...DEFAULT_PAGES_CONFIG.myfreelap,
      clientId: env.FREELAP_CLIENT_ID || null,
      authorizeUrl: env.FREELAP_AUTHORIZE_URL || null,
    },
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const outDir = process.argv[2] ?? inRepository('dist/pages')
  await rm(outDir, { recursive: true, force: true })
  await buildPages({ outDir, config: pagesConfigFromEnvironment(process.env) })
  process.stdout.write(`Built the GitHub Pages site into ${outDir}\n`)
}
