/**
 * The fork-owned `dsh-market` submodule (`dshmarket` / `dsh-market`) is no
 * longer part of this bundle: the Plugins tab reads its catalog from the
 * SDKWork Plugins database and API instead. A leftover gitlink, dependency or
 * composition row would name a package the workspace cannot resolve, and a
 * leftover `/dsh-market/api/v1/capabilities` probe would target a host route
 * that no longer exists.
 *
 * The `provider: 'dsh-market'` marker in imported catalog metadata is NOT
 * covered here: it is the recorded source of seeded catalog entries, whose
 * install targets still depend on it.
 */

import { existsSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { parseEntryYaml } from '@deepseek-ai/cordis-plugin-include'
import type { EntryOptions } from '@deepseek-ai/cordis-plugin-loader'

const patchPath = new URL('../cordis.patch.yml', import.meta.url)
const bundleManifestPath = new URL('../package.json', import.meta.url)
const gitmodulesPath = new URL('../../../../.gitmodules', import.meta.url)
const retiredSubmodulePath = new URL('../../../../plugins/dsh-market', import.meta.url)
const connectorClientPath = new URL('../../../../plugins/sdkwork-mcp-connector/src/client.js', import.meta.url)

/** Every row the patch list inserts or addresses, in composition order. */
function rows(): EntryOptions[] {
  const parsed = parseEntryYaml(readFileSync(patchPath, 'utf8')) as
    | ({ insert?: EntryOptions[] } & EntryOptions)[]
    | undefined
  return (parsed ?? []).flatMap(patch => patch.insert === undefined ? [patch] : patch.insert)
}

describe('retired dsh-market plugin', () => {
  it('is linked neither as a git submodule nor as a checked-out directory', () => {
    const gitmodules = readFileSync(gitmodulesPath, 'utf8')
    expect(gitmodules).not.toContain('[submodule "plugins/dsh-market"]')
    expect(gitmodules).not.toContain('path = plugins/dsh-market')
    expect(existsSync(retiredSubmodulePath)).toBe(false)
  })

  it('is absent from the web-app composition and manifest', () => {
    const composed = rows()
    expect(composed.some(row => row.id === 'dsh-market' || row.name === 'dshmarket')).toBe(false)
    const patch = readFileSync(patchPath, 'utf8')
    expect(patch).not.toContain('dshmarket')
    const manifest = JSON.parse(readFileSync(bundleManifestPath, 'utf8')) as
      { dependencies?: Record<string, string> }
    expect(manifest.dependencies?.dshmarket).toBeUndefined()
  })

  it('has no update-provider route left in the MCP connector client', () => {
    const executable = readFileSync(connectorClientPath, 'utf8')
      .split('\n')
      .filter(line => !line.trimStart().startsWith('//'))
      .join('\n')
    expect(executable).not.toContain('/dsh-market/api/v1/capabilities')
    expect(executable).not.toContain('dsh-market-v1')
  })
})
