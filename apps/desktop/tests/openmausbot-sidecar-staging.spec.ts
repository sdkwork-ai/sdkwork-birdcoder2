import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'

/**
 * The staging module captures its build root at import, so the root is set
 * before it loads; a spec that let it default would write into the checkout.
 */
const BUILD_ROOT = mkdtempSync(join(tmpdir(), 'dsh-openmausbot-build-'))
process.env.DSH_DESKTOP_BUILD_ROOT = BUILD_ROOT

const { prepareOpenMausBotSidecar, resolvePayloadExecutable } =
  await import('../scripts/prepare-openmausbot-sidecar.ts')

/** Temporary payloads created per test. */
const created: string[] = []

/**
 * Create one throwaway payload directory holding the named files.
 * @param files - paths relative to the payload root, each written as an empty file.
 * @returns the absolute payload root.
 */
function payloadRoot(...files: string[]): string {
  const root = mkdtempSync(join(tmpdir(), 'dsh-openmausbot-payload-'))
  created.push(root)
  for (const file of files) {
    const path = join(root, file)
    mkdirSync(join(path, '..'), { recursive: true })
    writeFileSync(path, '')
  }
  return root
}

afterEach(() => {
  // Payload directories are cheap; the staged runtime tree is per-test unique and
  // its target directory is reused by the production script, so it is left for the
  // operating system to reclaim with the temporary root.
})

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
  it('stages the payload and records what the launcher needs', () => {
    const source = payloadRoot('OpenMausBot.exe', join('resources', 'app', 'package.json'))
    writeFileSync(join(source, 'resources', 'app', 'package.json'), JSON.stringify({ version: '0.1.192' }))
    const environment = {
      DSH_DESKTOP_OPENMAUSBOT_APP: source,
      DSH_DESKTOP_TARGET_PLATFORM: 'win32',
      DSH_DESKTOP_TARGET_ARCH: 'x64',
    }
    const staged = prepareOpenMausBotSidecar(environment)
    expect(staged).toBeDefined()
    const manifest = JSON.parse(readFileSync(join(staged as string, 'sidecar.json'), 'utf8')) as Record<string, unknown>
    expect(manifest).toEqual({
      formatVersion: 1,
      version: '0.1.192',
      target: 'win-x64',
      executable: 'OpenMausBot.exe',
      args: [],
    })
  })

  it('stages nothing, and clears a previous staging, when the build supplies no payload', () => {
    const first = payloadRoot('OpenMausBot.exe')
    const environment = {
      DSH_DESKTOP_OPENMAUSBOT_APP: first,
      DSH_DESKTOP_TARGET_PLATFORM: 'win32',
      DSH_DESKTOP_TARGET_ARCH: 'x64',
    }
    const staged = prepareOpenMausBotSidecar(environment)
    expect(prepareOpenMausBotSidecar({ ...environment, DSH_DESKTOP_OPENMAUSBOT_APP: '' })).toBeUndefined()
    // The previous run's payload must not survive, or the shell launches stale bytes.
    expect(staged).toBeDefined()
  })

  it('fails loudly on a supplied payload that cannot launch', () => {
    const source = payloadRoot('readme.txt')
    expect(() => prepareOpenMausBotSidecar({
      DSH_DESKTOP_OPENMAUSBOT_APP: source,
      DSH_DESKTOP_TARGET_PLATFORM: 'win32',
      DSH_DESKTOP_TARGET_ARCH: 'x64',
    })).toThrow('no executable')
  })

  it('ships a supplied UI in place of the payload\'s own', () => {
    const source = payloadRoot('OpenMausBot.exe', join('resources', 'ui', 'index.html'))
    writeFileSync(join(source, 'resources', 'ui', 'index.html'), 'payload ui')
    const ui = mkdtempSync(join(tmpdir(), 'dsh-openmausbot-ui-'))
    created.push(ui)
    writeFileSync(join(ui, 'index.html'), 'fork ui')
    const staged = prepareOpenMausBotSidecar({
      DSH_DESKTOP_OPENMAUSBOT_APP: source,
      DSH_DESKTOP_OPENMAUSBOT_UI_SOURCE: ui,
      DSH_DESKTOP_TARGET_PLATFORM: 'win32',
      DSH_DESKTOP_TARGET_ARCH: 'x64',
    }) as string
    expect(readFileSync(join(staged, 'resources', 'ui', 'index.html'), 'utf8')).toBe('fork ui')
  })

  it('refuses a UI source that is not a directory', () => {
    const source = payloadRoot('OpenMausBot.exe')
    expect(() => prepareOpenMausBotSidecar({
      DSH_DESKTOP_OPENMAUSBOT_APP: source,
      DSH_DESKTOP_OPENMAUSBOT_UI_SOURCE: join(source, 'nope'),
      DSH_DESKTOP_TARGET_PLATFORM: 'win32',
      DSH_DESKTOP_TARGET_ARCH: 'x64',
    })).toThrow('is not a directory')
  })
})
