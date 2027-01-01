/**
 * Composition contract for the composer's Experts picker.
 *
 * The row belongs to `ui-sdkwork-capabilities`; the expert center belongs to
 * `ui-sdkwork-markets`. Unit tests cover each package with a fake service, so
 * this bundle-level spec pins the part those fakes cannot prove: both plugins
 * are mounted by the shipped web composition and they use the same optional
 * Cordis service name and landing channel.
 */

import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { parseEntryYaml } from '@deepseek-ai/cordis-plugin-include'
import type { EntryOptions } from '@deepseek-ai/cordis-plugin-loader'

const CAPABILITIES_PACKAGE = '@deepseek-ai/dsh-client-ui-sdkwork-capabilities'
const MARKETS_PACKAGE = '@deepseek-ai/dsh-client-ui-sdkwork-markets'
const SERVICE_NAME = 'marketsExperts'

const bundleRoot = fileURLToPath(new URL('..', import.meta.url))
const patchPath = join(bundleRoot, 'cordis.patch.yml')
const require = createRequire(import.meta.url)

/** Read every inserted or addressed loader row from the web patch. */
function composedRows(): EntryOptions[] {
  const parsed = parseEntryYaml(readFileSync(patchPath, 'utf8')) as
    | ({ insert?: EntryOptions[] } & EntryOptions)[]
    | undefined
  return (parsed ?? []).flatMap(patch => patch.insert === undefined ? [patch] : patch.insert)
}

/** Resolve one workspace package's root from the bundle under test. */
function packageRoot(packageName: string): string {
  return dirname(require.resolve(`${packageName}/package.json`))
}

/** Read one committed source file from a composed client package. */
function readPackageSource(packageName: string, relativePath: string): string {
  return readFileSync(join(packageRoot(packageName), relativePath), 'utf8')
}

describe('composer Experts entry composition', () => {
  it('mounts both the composer row and the expert center by default', () => {
    const rows = composedRows()
    const capabilities = rows.find(row => row.id === 'ui-sdkwork-capabilities')
    const markets = rows.find(row => row.id === 'ui-sdkwork-markets')

    expect(capabilities?.name).toBe(CAPABILITIES_PACKAGE)
    expect(capabilities?.disabled).toBeUndefined()
    expect(markets?.name).toBe(MARKETS_PACKAGE)
    expect(markets?.disabled).toBeUndefined()
  })

  it('shares the optional marketsExperts service between the two packages', () => {
    const capabilitiesEntry = readPackageSource(CAPABILITIES_PACKAGE, 'src/client/index.ts')
    const marketsEntry = readPackageSource(MARKETS_PACKAGE, 'src/client/index.ts')
    const expertsEntry = readPackageSource(MARKETS_PACKAGE, 'src/client/expertsEntry.ts')

    expect(capabilitiesEntry).toMatch(new RegExp(`ctx\\.get\\(\\s*['"]${SERVICE_NAME}['"]\\s*\\)`))
    expect(marketsEntry).toMatch(new RegExp(`ctx\\.provide\\(\\s*['"]${SERVICE_NAME}['"]`))
    expect(expertsEntry).toContain('createExpert')
    expect(expertsEntry).toContain('openMarket')
    expect(expertsEntry).toContain('openMine')
  })

  it('keeps the fixed create, market and My-experts actions and their landing channel', () => {
    const rowsSource = readPackageSource(CAPABILITIES_PACKAGE, 'src/client/rows.ts')
    const optionsSource = readPackageSource(CAPABILITIES_PACKAGE, 'src/client/options.ts')
    const marketsPage = readPackageSource(MARKETS_PACKAGE, 'src/client/MarketsPage.tsx')

    expect(rowsSource).toMatch(/name:\s*['"]experts['"]/)
    expect(optionsSource).toMatch(/id:\s*['"]create['"]/)
    expect(optionsSource).toMatch(/id:\s*['"]market['"]/)
    expect(optionsSource).toMatch(/id:\s*['"]mine['"]/)
    expect(marketsPage).toContain('expertsRequest')
    expect(marketsPage).toContain('onExpertsRequestHandled')
  })
})
