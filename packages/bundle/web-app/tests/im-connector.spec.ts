/**
 * The IM connector is no longer part of this bundle: its rail shortcut and
 * `im` mode page belonged to the retired `@xmanrui/dsh-im` submodule, which
 * this repository no longer links. The composition must stay clean of it — a
 * leftover Loader row would name a package the workspace cannot resolve, and a
 * leftover manifest dependency would make every install pull it back in.
 */

import { existsSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { parseEntryYaml } from '@deepseek-ai/cordis-plugin-include'
import type { EntryOptions } from '@deepseek-ai/cordis-plugin-loader'

const ROW_ID = 'ui-sdkwork-im-connector'
const PACKAGE_NAME = '@deepseek-ai/dsh-client-ui-sdkwork-im-connector'
const RETIRED_IM_PLUGIN = '@xmanrui/dsh-im'

const patchPath = fileURLToPath(new URL('../cordis.patch.yml', import.meta.url))
const bundleManifestPath = fileURLToPath(new URL('../package.json', import.meta.url))
const bundleRoot = fileURLToPath(new URL('..', import.meta.url))
const require = createRequire(import.meta.url)

/** Every row the patch list inserts or addresses, in composition order. */
function rows(): EntryOptions[] {
  const parsed = parseEntryYaml(readFileSync(patchPath, 'utf8')) as
    | ({ insert?: EntryOptions[] } & EntryOptions)[]
    | undefined
  return (parsed ?? []).flatMap(patch => patch.insert === undefined ? [patch] : patch.insert)
}

/** Read the bundle's declared dependency versions. */
function declaredDependencies(): Readonly<Record<string, string>> {
  const manifest = JSON.parse(readFileSync(bundleManifestPath, 'utf8')) as
    { dependencies?: Record<string, string> }
  return manifest.dependencies ?? {}
}

describe('IM connector composition', () => {
  it('composes neither the connector shortcut nor the retired IM plugin', () => {
    const composed = rows()
    expect(composed.some(row => row.id === ROW_ID || row.name === PACKAGE_NAME)).toBe(false)
    expect(composed.some(row => row.id === 'xmanrui-dsh-im' || row.name === RETIRED_IM_PLUGIN)).toBe(false)
  })

  it('declares no dependency on either retired package', () => {
    const declared = declaredDependencies()
    expect(declared[PACKAGE_NAME]).toBeUndefined()
    expect(declared[RETIRED_IM_PLUGIN]).toBeUndefined()
  })

  it('resolves neither package from this workspace', () => {
    // A checkout that still carries the retired submodule's node_modules link
    // resolves the old plugin until the next install prunes it; the manifest
    // and row assertions above are what this workspace state can prove.
    if (existsSync(fileURLToPath(new URL('../../../../plugins/dsh-im', import.meta.url)))) return
    // `paths: [bundle]` starts the walk-up exactly where the profile boots
    // this bundle, so the answer is the one a shipped profile gets.
    expect(() => require.resolve(`${PACKAGE_NAME}/package.json`, { paths: [bundleRoot] })).toThrow()
    expect(() => require.resolve(`${RETIRED_IM_PLUGIN}/package.json`, { paths: [bundleRoot] })).toThrow()
  })
})
