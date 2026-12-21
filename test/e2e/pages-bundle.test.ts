import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { buildPages, pagesConfigFromEnvironment } from '../../scripts/build-pages'

/** Values no build should ever carry into a public page, planted where a careless build would find them. */
const CANARIES = {
  INTERVALS_ICU_API_KEY: 'canary-icu-api-key-5f1c',
  INTERVALS_ICU_CLIENT_SECRET: 'canary-icu-client-secret-77ad',
  FREELAP_CLIENT_SECRET: 'canary-freelap-client-secret-0be2',
  SESSION_SECRET: 'canary-session-secret-c3a9',
  ENCRYPTION_KEY: 'canary-encryption-key-91e4',
}

describe('the GitHub Pages bundle, which anyone can download', () => {
  let outDir: string

  beforeEach(async () => {
    outDir = await mkdtemp(join(tmpdir(), 'freelap-pages-bundle-'))
  })

  afterEach(async () => {
    await rm(outDir, { recursive: true, force: true })
  })

  it('carries no client secret, API key or token, even when the build machine holds them', async () => {
    const config = pagesConfigFromEnvironment({
      ...CANARIES,
      FREELAP_CLIENT_ID: 'public-client-id',
      INTERVALS_ICU_PUBLIC_CLIENT_ID: 'public-icu-client-id',
    })

    await buildPages({ outDir, config })
    const bundle = await everyFileIn(outDir)

    expect(Object.values(CANARIES).filter((canary) => bundle.includes(canary))).toEqual([])
    expect(bundle).not.toMatch(/client_secret/i)
    expect(bundle).toContain('public-client-id')
    expect(bundle).toContain('public-icu-client-id')
  })

  it('publishes the website and the app side by side', async () => {
    await buildPages({ outDir, config: pagesConfigFromEnvironment({}) })

    expect((await readdir(outDir)).sort()).toEqual(expect.arrayContaining(['app', 'index.html', 'site.css']))
    expect((await readdir(join(outDir, 'app'))).sort()).toEqual(['app.css', 'app.js', 'index.html'])
  })

  it('links the app to the privacy policy written for it, which says what is processed and what is kept', async () => {
    await buildPages({ outDir, config: pagesConfigFromEnvironment({}) })
    const app = await readFile(join(outDir, 'app', 'index.html'), 'utf8')

    expect(app).toContain('href="https://github.com/MaximumTrainer/freelap-intervals/blob/main/privacy-policy.md"')
  })
})

async function everyFileIn(directory: string): Promise<string> {
  const entries = await readdir(directory, { recursive: true, withFileTypes: true })
  const files = entries.filter((entry) => entry.isFile()).map((entry) => join(entry.parentPath, entry.name))

  return (await Promise.all(files.map((file) => readFile(file, 'utf8')))).join('\n')
}
