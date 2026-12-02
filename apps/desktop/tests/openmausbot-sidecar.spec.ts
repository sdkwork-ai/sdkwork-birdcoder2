import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  OpenMausBotSidecar,
  readSidecarManifest,
  resolveOpenMausBotSidecar,
  type OpenMausBotSidecarDescriptor,
} from '../src/openmausbot-sidecar.ts'

/** Payload directories created by one test, removed after it. */
const created: string[] = []

/**
 * Create one throwaway payload directory.
 * @param manifest - `sidecar.json` contents; omitted leaves the directory without one.
 * @param executable - relative executable path to create as an empty file.
 * @returns the absolute payload root.
 */
function payload(manifest: Record<string, unknown> | undefined, executable = 'OpenMausBot.exe'): string {
  const root = mkdtempSync(join(tmpdir(), 'dsh-openmausbot-'))
  created.push(root)
  if (manifest !== undefined) writeFileSync(join(root, 'sidecar.json'), JSON.stringify(manifest))
  if (executable !== '') {
    const path = join(root, executable)
    mkdirSync(join(path, '..'), { recursive: true })
    writeFileSync(path, '')
  }
  return root
}

/** A manifest the launcher accepts. */
const VALID = {
  formatVersion: 1,
  version: '0.1.192',
  target: 'win-x64',
  executable: 'OpenMausBot.exe',
  args: [],
} as const

afterEach(() => {
  vi.restoreAllMocks()
  while (created.length > 0) rmSync(created.pop() as string, { recursive: true, force: true })
})

describe('readSidecarManifest', () => {
  it('reads a manifest the staging script wrote', () => {
    const root = payload(VALID)
    expect(readSidecarManifest(root)).toEqual({
      formatVersion: 1,
      version: '0.1.192',
      target: 'win-x64',
      executable: 'OpenMausBot.exe',
      args: [],
    })
  })

  it('rejects a directory with no manifest, another format version, or unparsable bytes', () => {
    const missing = payload(undefined)
    expect(readSidecarManifest(missing)).toBeUndefined()
    const future = payload({ ...VALID, formatVersion: 2 })
    expect(readSidecarManifest(future)).toBeUndefined()
    const broken = payload(undefined)
    writeFileSync(join(broken, 'sidecar.json'), '{ not json')
    expect(readSidecarManifest(broken)).toBeUndefined()
  })

  it('drops non-string arguments rather than forwarding them to the payload', () => {
    const root = payload({ ...VALID, args: ['--flag', 7, null] })
    expect(readSidecarManifest(root)?.args).toEqual(['--flag'])
  })
})

describe('resolveOpenMausBotSidecar', () => {
  it('reads the packaged payload staged under the shipped runtime', () => {
    const resourcesPath = mkdtempSync(join(tmpdir(), 'dsh-openmausbot-resources-'))
    created.push(resourcesPath)
    const root = join(resourcesPath, 'runtime', 'openmausbot')
    mkdirSync(root, { recursive: true })
    writeFileSync(join(root, 'sidecar.json'), JSON.stringify(VALID))
    writeFileSync(join(root, 'OpenMausBot.exe'), '')
    expect(resolveOpenMausBotSidecar({ packaged: true, resourcesPath, environment: {} })).toEqual({
      root,
      executablePath: join(root, 'OpenMausBot.exe'),
      args: [],
      version: '0.1.192',
    })
  })

  it('resolves a development payload from the environment and tolerates a build without one', () => {
    const root = payload(VALID)
    expect(resolveOpenMausBotSidecar({
      packaged: false,
      resourcesPath: '/nonexistent',
      environment: { DSH_DESKTOP_OPENMAUSBOT_APP: root },
    })?.root).toBe(root)
    expect(resolveOpenMausBotSidecar({ packaged: false, resourcesPath: '/nonexistent', environment: {} }))
      .toBeUndefined()
  })

  it('refuses a manifest whose executable is missing, so the shell starts without a dead payload', () => {
    const root = payload(VALID, '')
    expect(resolveOpenMausBotSidecar({
      packaged: false,
      resourcesPath: '/nonexistent',
      environment: { DSH_DESKTOP_OPENMAUSBOT_APP: root },
    })).toBeUndefined()
  })
})

describe('OpenMausBotSidecar', () => {
  /** A fake child exposing the surface the launcher touches. */
  function fakeChild(): {
    child: {
      pid: number
      stdout: { on: (event: string, listener: (chunk: Buffer) => void) => void }
      stderr: { on: (event: string, listener: (chunk: Buffer) => void) => void }
      on: (event: string, listener: (payload: unknown) => void) => void
      kill: () => boolean
    }
    emit: (event: string, payload: unknown) => void
    kill: ReturnType<typeof vi.fn>
  } {
    const listeners = new Map<string, ((payload: unknown) => void)[]>()
    const kill = vi.fn(() => true)
    const child = {
      pid: 4242,
      stdout: { on: () => {} },
      stderr: { on: () => {} },
      on: (event: string, listener: (payload: unknown) => void) => {
        listeners.set(event, [...listeners.get(event) ?? [], listener])
      },
      kill,
    }
    return {
      child,
      emit: (event, eventPayload) => { for (const listener of listeners.get(event) ?? []) listener(eventPayload) },
      kill,
    }
  }

  const descriptor: OpenMausBotSidecarDescriptor = {
    root: '/payload',
    executablePath: '/payload/OpenMausBot.exe',
    args: [],
    version: '0.1.192',
  }

  it('spawns the payload with its own data directory and Chromium profile', () => {
    const fake = fakeChild()
    const spawnProcess = vi.fn(() => fake.child)
    const sidecar = new OpenMausBotSidecar({
      descriptor,
      dataDirectory: '/data/openmausbot',
      environment: { PATH: '/bin' },
      spawnProcess: spawnProcess as never,
      report: () => {},
    })
    expect(sidecar.start()).toBe(true)
    expect(spawnProcess).toHaveBeenCalledTimes(1)
    const [executable, argv, options] = spawnProcess.mock.calls[0] as unknown as [string, string[], { env: Record<string, string> }]
    expect(executable).toBe('/payload/OpenMausBot.exe')
    expect(argv).toEqual([`--user-data-dir=${join('/data/openmausbot', 'chromium')}`])
    expect(options.env.OMB_DATA_DIR).toBe('/data/openmausbot')
    expect(options.env.PATH).toBe('/bin')
  })

  it('starts only once and reports a payload that exits on its own', () => {
    const fake = fakeChild()
    const report = vi.fn()
    const sidecar = new OpenMausBotSidecar({
      descriptor,
      dataDirectory: '/data/openmausbot',
      spawnProcess: (() => fake.child) as never,
      report,
    })
    expect(sidecar.start()).toBe(true)
    expect(sidecar.running).toBe(true)
    expect(sidecar.start()).toBe(false)
    fake.emit('exit', 0)
    expect(sidecar.running).toBe(false)
    expect(report).toHaveBeenCalledWith(expect.stringContaining('exited'))
  })

  it('prefers the platform tree-kill when it has one, and falls back to the child signal', () => {
    const killed: number[] = []
    const withTree = fakeChild()
    const treeSidecar = new OpenMausBotSidecar({
      descriptor,
      dataDirectory: '/data/openmausbot',
      spawnProcess: (() => withTree.child) as never,
      killTree: (pid) => { killed.push(pid) },
      report: () => {},
    })
    treeSidecar.start()
    treeSidecar.stop()
    expect(killed).toEqual([4242])
    expect(withTree.kill).not.toHaveBeenCalled()

    const plain = fakeChild()
    const plainSidecar = new OpenMausBotSidecar({
      descriptor,
      dataDirectory: '/data/openmausbot',
      spawnProcess: (() => plain.child) as never,
      report: () => {},
    })
    plainSidecar.start()
    plainSidecar.stop()
    expect(plain.kill).toHaveBeenCalledTimes(1)

    // Stopping a payload that never started must not throw: quit order is not fixed.
    new OpenMausBotSidecar({ descriptor, dataDirectory: '/data/openmausbot', report: () => {} }).stop()
  })
})
