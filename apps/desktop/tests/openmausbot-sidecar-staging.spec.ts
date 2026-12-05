import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * The staging module captures its build root at import, so the root is set
 * before it loads; a spec that let it default would write into the checkout.
 */
const BUILD_ROOT = mkdtempSync(join(tmpdir(), 'dsh-openmausbot-build-'))
process.env.DSH_DESKTOP_BUILD_ROOT = BUILD_ROOT

const { prepareOpenMausBotSidecar, resolvePayloadExecutable } =
  await import('../scripts/prepare-openmausbot-sidecar.ts')

/**
 * Create one throwaway payload directory holding the named files.
 * @param files - paths relative to the payload root, each written as an empty file.
 * @returns the absolute payload root.
 */
function payloadRoot(...files: string[]): string {
  const root = mkdtempSync(join(tmpdir(), 'dsh-openmausbot-payload-'))
  for (const file of files) {
    const path = join(root, file)
    mkdirSync(join(path, '..'), { recursive: true })
    writeFileSync(path, '')
  }
  return root
}

/** Every file a payload has to carry for the shell to run it, at one root. */
const PAYLOAD_ENTRIES = [
  join('server', 'desktop-entry.mjs'),
  join('ui', 'index.html'),
]

/** Every file an electron-builder `--dir` application directory carries, with its launcher. */
const APPLICATION_ENTRIES = [
  'OpenMausBot.exe',
  ...PAYLOAD_ENTRIES.map(entry => join('resources', entry)),
]

/** The packaging environment one target's preparation sees. */
const TARGET_ENVIRONMENT = {
  DSH_DESKTOP_TARGET_PLATFORM: 'win32',
  DSH_DESKTOP_TARGET_ARCH: 'x64',
}

describe('resolvePayloadExecutable', () => {
  it('finds an application directory payload by its product-named executable', () => {
    const root = payloadRoot('OpenMausBot.exe', 'resources/app.asar')
    expect(resolvePayloadExecutable(root, 'win32')).toEqual({
      executable: 'OpenMausBot.exe',
      args: [],
    })
  })

  it('finds a macOS payload through its .app bundle', () => {
    const root = payloadRoot(join('OpenMausBot.app', 'Contents', 'MacOS', 'OpenMausBot'))
    expect(resolvePayloadExecutable(root, 'darwin')).toEqual({
      executable: 'OpenMausBot.app/Contents/MacOS/OpenMausBot',
      args: [],
    })
  })

  it('accepts a .app path supplied directly', () => {
    const root = payloadRoot(join('OpenMausBot.app', 'Contents', 'MacOS', 'OpenMausBot'))
    expect(resolvePayloadExecutable(join(root, 'OpenMausBot.app'), 'darwin').executable)
      .toBe('Contents/MacOS/OpenMausBot')
  })

  it('accepts a Linux payload whose executable carries the product name', () => {
    const root = payloadRoot('openmausbot', 'resources/app.asar')
    expect(resolvePayloadExecutable(root, 'linux').executable).toBe('openmausbot')
  })

  it('refuses a payload with no launchable executable or no directory at all', () => {
    const empty = payloadRoot('resources/app.asar')
    expect(() => resolvePayloadExecutable(empty, 'win32')).toThrow('no executable')
    expect(() => resolvePayloadExecutable(join(empty, 'missing'), 'win32')).toThrow('is not a directory')
  })
})

describe('prepareOpenMausBotSidecar', () => {
  it('stages a packaged application directory and records what it carries', () => {
    const source = payloadRoot(...APPLICATION_ENTRIES, join('resources', 'app', 'package.json'))
    writeFileSync(join(source, 'resources', 'app', 'package.json'), JSON.stringify({ version: '0.1.192' }))
    const staged = prepareOpenMausBotSidecar({ ...TARGET_ENVIRONMENT, DSH_DESKTOP_OPENMAUSBOT_APP: source })
    expect(staged).toBeDefined()
    const manifest = JSON.parse(readFileSync(join(staged as string, 'sidecar.json'), 'utf8')) as Record<string, unknown>
    expect(manifest).toEqual({
      formatVersion: 2,
      version: '0.1.192',
      target: 'win-x64',
      kind: 'application',
      executable: 'OpenMausBot.exe',
      args: [],
    })
  })

  it('stages a resources-shaped build that carries no launcher at all', () => {
    // The shell forks `server/desktop-entry.mjs` with Electron's utility process and
    // never starts the application's own binary, so a payload built from the checkout
    // is a complete payload without one.
    const source = payloadRoot(...PAYLOAD_ENTRIES, 'payload.json')
    writeFileSync(join(source, 'payload.json'), JSON.stringify({ formatVersion: 1, version: '0.1.193' }))
    const staged = prepareOpenMausBotSidecar({ ...TARGET_ENVIRONMENT, DSH_DESKTOP_OPENMAUSBOT_APP: source })
    const manifest = JSON.parse(readFileSync(join(staged as string, 'sidecar.json'), 'utf8')) as Record<string, unknown>
    expect(manifest).toEqual({
      formatVersion: 2,
      version: '0.1.193',
      target: 'win-x64',
      kind: 'payload',
      executable: null,
      args: [],
    })
    expect(readFileSync(join(staged as string, 'server', 'desktop-entry.mjs'), 'utf8')).toBe('')
    expect(readFileSync(join(staged as string, 'ui', 'index.html'), 'utf8')).toBe('')
  })

  it('stages nothing, and clears a previous staging, when the build supplies no payload', () => {
    const first = payloadRoot(...APPLICATION_ENTRIES)
    const staged = prepareOpenMausBotSidecar({ ...TARGET_ENVIRONMENT, DSH_DESKTOP_OPENMAUSBOT_APP: first })
    expect(staged).toBeDefined()
    expect(prepareOpenMausBotSidecar({ ...TARGET_ENVIRONMENT, DSH_DESKTOP_OPENMAUSBOT_APP: '' })).toBeUndefined()
    // The previous run's payload must not survive, or the shell opens stale bytes.
    expect(() => readFileSync(join(staged as string, 'sidecar.json'))).toThrow()
  })

  it('refuses a payload with no server entry, naming what the shell needs', () => {
    const source = payloadRoot('readme.txt')
    expect(() => prepareOpenMausBotSidecar({ ...TARGET_ENVIRONMENT, DSH_DESKTOP_OPENMAUSBOT_APP: source }))
      .toThrow('carries no server/desktop-entry.mjs')
  })

  it('refuses a payload whose UI was never built', () => {
    // A payload staged without `ui/` starts a server that answers `no route: GET /`:
    // a blank panel that reads as a broken start, so preparation fails instead.
    const source = payloadRoot(join('server', 'desktop-entry.mjs'))
    expect(() => prepareOpenMausBotSidecar({ ...TARGET_ENVIRONMENT, DSH_DESKTOP_OPENMAUSBOT_APP: source }))
      .toThrow('carries no built ui/index.html')
  })

  it('still requires a launcher from a packaged application directory', () => {
    const source = payloadRoot(...PAYLOAD_ENTRIES.map(entry => join('resources', entry)))
    expect(() => prepareOpenMausBotSidecar({ ...TARGET_ENVIRONMENT, DSH_DESKTOP_OPENMAUSBOT_APP: source }))
      .toThrow('no executable')
  })

  it('ships a supplied UI in place of the payload\'s own', () => {
    const source = payloadRoot(...PAYLOAD_ENTRIES)
    writeFileSync(join(source, 'ui', 'index.html'), 'payload ui')
    const ui = mkdtempSync(join(tmpdir(), 'dsh-openmausbot-ui-'))
    writeFileSync(join(ui, 'index.html'), 'fork ui')
    const staged = prepareOpenMausBotSidecar({
      ...TARGET_ENVIRONMENT,
      DSH_DESKTOP_OPENMAUSBOT_APP: source,
      DSH_DESKTOP_OPENMAUSBOT_UI_SOURCE: ui,
    }) as string
    expect(readFileSync(join(staged, 'ui', 'index.html'), 'utf8')).toBe('fork ui')
  })

  it('refuses a UI source that is not a directory', () => {
    const source = payloadRoot(...PAYLOAD_ENTRIES)
    expect(() => prepareOpenMausBotSidecar({
      ...TARGET_ENVIRONMENT,
      DSH_DESKTOP_OPENMAUSBOT_APP: source,
      DSH_DESKTOP_OPENMAUSBOT_UI_SOURCE: join(source, 'nope'),
    })).toThrow('is not a directory')
  })
})
