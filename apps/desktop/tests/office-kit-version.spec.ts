/**
 * One Office engine version across the desktop payload.
 *
 * The packaged application reaches the Office engine through
 * `@deepseek-ai/libreoffice-kit`, and every workspace member that pins a
 * *different* version makes pnpm install a second copy — nested under
 * `dsh-desktop-host/node_modules` — into the installer payload. That duplicate
 * is what pushed the unpacked tree past `MAX_PATH` in 0.2.2-rc.2, and it came
 * back when the engine moved to 0.2.4 without the desktop host following
 * (`apps/desktop/scripts/windows-payload-depth.ts` states the install budget).
 *
 * Pins move together: bump every entry this spec collects in the same change as
 * the engine release, and refresh `pnpm-lock.yaml` with it.
 */

import { globSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import * as yaml from 'js-yaml'

/** Repository root the workspace patterns resolve against. */
const ROOT = resolve(import.meta.dirname, '../../..')

/** The engine package every shipped member must agree on. */
const KIT = '@deepseek-ai/libreoffice-kit'

/**
 * Every in-repository workspace member's manifest path.
 * Sibling patterns (`../sdkwork-*`) are excluded: they are not shipped in the
 * desktop payload, so their pins cannot nest a duplicate into it.
 * @returns repository-relative manifest paths.
 */
function workspaceManifests(): string[] {
  const workspace = yaml.load(readFileSync(resolve(ROOT, 'pnpm-workspace.yaml'), 'utf8')) as { packages: string[] }
  return workspace.packages
    .filter(pattern => !pattern.startsWith('..'))
    .flatMap(pattern => globSync(`${pattern}/package.json`, { cwd: ROOT }))
    // globSync reports native separators; the manifest names below are POSIX.
    .map(manifest => manifest.replaceAll('\\', '/'))
    .sort()
}

/**
 * Every Office kit pin a shipped workspace member declares.
 * @returns one entry per declaration, with the manifest and field that carries it.
 */
function kitPins(): { manifest: string; field: string; version: string }[] {
  const pins = []
  for (const manifest of workspaceManifests()) {
    const parsed = JSON.parse(readFileSync(resolve(ROOT, manifest), 'utf8')) as Record<string, unknown>
    for (const field of ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies']) {
      const section = parsed[field]
      if (section === null || typeof section !== 'object' || Array.isArray(section)) continue
      const version = (section as Record<string, unknown>)[KIT]
      if (typeof version === 'string') pins.push({ manifest, field, version })
    }
  }
  return pins
}

describe('Office kit pin', () => {
  it('pins exactly one version across the shipped workspace', () => {
    const pins = kitPins()
    // A workspace that declares the engine nowhere would pass a naive
    // uniqueness check while shipping no engine at all.
    expect(pins.length).toBeGreaterThan(0)
    const versions = [...new Set(pins.map(pin => pin.version))]
    expect(versions).toHaveLength(1)
    // An exact pin keeps a later release from resolving beside the pinned copy;
    // a range such as `^0.2.4` is exactly how the duplicate came back.
    expect(versions[0]).toMatch(/^\d+\.\d+\.\d+$/u)
  })

  it('keeps the desktop host on the same version as the packages it ships beside', () => {
    const host = kitPins().filter(pin => pin.manifest === 'apps/desktop-host/package.json')
    expect(host).toHaveLength(1)
    // Narrow the indexed read into a local: `noUncheckedIndexedAccess` keeps
    // `host[0]` optional even after the length assertion above.
    const hostPin = host[0]
    if (hostPin === undefined) throw new Error('apps/desktop-host declares no Office kit pin')
    const others = [...new Set(kitPins().filter(pin => pin.manifest !== 'apps/desktop-host/package.json')
      .map(pin => pin.version))]
    expect(others).toEqual([hostPin.version])
  })
})
