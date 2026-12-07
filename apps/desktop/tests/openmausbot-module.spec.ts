import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  type ServerChild,
  OpenMausBotServer,

  resolveDataDirectory,
  resolveResources,
  serverEntryFor,

} from '../src/openmausbot/index.ts'

/** Directories created by one test. */
const created: string[] = []

/**
 * Create one throwaway application layout.
 * @param layout - where the server entry sits relative to the root.
 * @returns the absolute root.
 */
function appRoot(layout: 'flat' | 'unpacked' | 'none'): string {
  const root = mkdtempSync(join(tmpdir(), 'dsh-openmausbot-'))
  created.push(root)
  if (layout === 'none') return root
  const resources = layout === 'unpacked' ? join(root, 'resources') : root
  mkdirSync(join(resources, 'server'), { recursive: true })
  writeFileSync(join(resources, 'server', 'desktop-entry.mjs'), '')
  return root
}

/**
 * A fake utility-process child exposing only what the launcher touches.
 *
 * Its streams are null: the launcher forwards output when a child has it, and a
 * fake that reports none exercises exactly the same code path.
 */
function fakeChild(): { child: ServerChild; exit: () => void; kill: () => void; sent: unknown[] } {
  const listeners: (() => void)[] = []
  const sent: unknown[] = []
  const child: ServerChild = {
    pid: 4242,
    stdout: null,
    stderr: null,
    on: (event: 'exit', listener: (code: number) => void) => {
      if (event === 'exit') listeners.push(() => { listener(0) })
    },
    postMessage: (message: unknown) => { sent.push(message) },
    kill: () => true,
  }
  return {
    child,
    exit: () => {
      for (const listener of listeners) listener()
    },
    kill: () => {},
    sent,
  }
}

afterEach(() => {
  vi.restoreAllMocks()
  while (created.length > 0) rmSync(created.pop() as string, { recursive: true, force: true })
})

describe('resolveResources', () => {
  it('prefers an explicit override, and accepts both application and unpacked layouts', () => {
    expect(resolveResources({
      packaged: false,
      resourcesPath: '/nonexistent',
      environment: { DSH_DESKTOP_OPENMAUSBOT_RESOURCES: appRoot('flat') },
    })).toBeDefined()
    expect(resolveResources({
      packaged: false,
      resourcesPath: '/nonexistent',
      environment: { DSH_DESKTOP_OPENMAUSBOT_RESOURCES: appRoot('unpacked') },
    })).toMatch(/resources$/u)
  })

  it('resolves nothing for a build and machine that carry no application', () => {
    const empty = appRoot('none')
    expect(resolveResources({
      packaged: true,
      resourcesPath: empty,
      environment: { LOCALAPPDATA: empty },
    })).toBeUndefined()
  })

  it('reads the bundled location only for a packaged shell', () => {
    // An unpackaged Electron reports the staged Electron distribution as
    // `process.resourcesPath`, so a development launch never resolves from there;
    // `scripts/dev.ts` names its payload through the override instead.
    const root = appRoot('none')
    const staged = join(root, 'runtime', 'openmausbot')
    mkdirSync(join(staged, 'server'), { recursive: true })
    writeFileSync(join(staged, 'server', 'desktop-entry.mjs'), '')
    expect(resolveResources({
      packaged: true,
      resourcesPath: root,
      environment: { LOCALAPPDATA: appRoot('none') },
    })).toBe(staged)
    expect(resolveResources({
      packaged: false,
      resourcesPath: root,
      environment: { LOCALAPPDATA: appRoot('none') },
    })).toBeUndefined()
  })
})

describe('resolveDataDirectory', () => {
  it('uses the override, and otherwise matches the application\'s own default', () => {
    expect(resolveDataDirectory({ userData: '/user', environment: { DSH_DESKTOP_OPENMAUSBOT_DATA: '/custom' } }))
      .toBe('/custom')
    // Matching the application's default is what makes the embedded surface the
    // same workspace the installed application shows.
    expect(resolveDataDirectory({ userData: '/user', environment: {} }))
      .toBe(join(homedir(), '.openmausbot'))
  })
})

describe('OpenMausBotServer', () => {
  it('forks the server as Node with its own ports and data directory, then answers its own origin', async () => {
    const root = appRoot('flat')
    const entry = serverEntryFor(root)
    const fake = fakeChild()
    const forkChild = vi.fn(() => fake.child)
    const ports = [28899, 28900]
    const allocatePort = vi.fn(async () => ports.shift() as number)
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 200 })))
    const server = new OpenMausBotServer({
      entry,
      staticDirectory: '/payload/ui',
      dataDirectory: '/data/openmausbot',
      environment: { PATH: '/bin' },
      forkChild,
      allocatePort,
      report: () => {},
    })
    // The view loads the server's own origin: a native view is not a frame, so the
    // application's framing refusals never apply to it.
    const origin = await server.ensureStarted()
    expect(origin).toBe('http://127.0.0.1:28899')
    expect(server.url).toBe(origin)
    const [forkedEntry, environment] = forkChild.mock.calls[0] as unknown as [string, NodeJS.ProcessEnv]
    expect(forkedEntry).toBe(entry)
    // No `ELECTRON_RUN_AS_NODE`: an Electron utility process already runs this
    // entry as Node, and it is the only child kind the server's capability
    // channel exists on.
    expect(environment.ELECTRON_RUN_AS_NODE).toBeUndefined()
    expect(environment.OMB_PORT).toBe('28899')
    expect(environment.OMB_WEBHOOK_PORT).toBe('28900')
    expect(environment.OMB_DATA_DIR).toBe('/data/openmausbot')
    expect(environment.PATH).toBe('/bin')
    // The view can only be the application's owner while the server holds the
    // capability it was handed over IPC.
    const capability = fake.sent[0] as { type: string; token: string }
    expect(capability.type).toBe('openmausbot:desktop-mutation-token')
    expect(capability.token).toHaveLength(43)
    expect(server.token).toBe(capability.token)
    // Concurrent visits share the one start.
    await expect(server.ensureStarted()).resolves.toBe(origin)
    expect(forkChild).toHaveBeenCalledTimes(1)
    server.dispose()
    vi.unstubAllGlobals()
  })

  it('reports an application that never answers instead of hanging the panel', async () => {
    const root = appRoot('flat')
    const fake = fakeChild()
    const forkChild = vi.fn(() => fake.child)
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('connection refused') }))
    const server = new OpenMausBotServer({
      entry: serverEntryFor(root),
      staticDirectory: '/payload/ui',
      dataDirectory: '/data/openmausbot',
      environment: {},
      forkChild,
      allocatePort: async () => 28899,
      report: () => {},
    })
    const pending = server.ensureStarted()
    // The child exiting ends the wait immediately rather than burning the deadline.
    await vi.waitFor(() => { expect(forkChild).toHaveBeenCalled() })
    fake.exit()
    await expect(pending).rejects.toThrow('did not answer in time')
    vi.unstubAllGlobals()
  })
})
