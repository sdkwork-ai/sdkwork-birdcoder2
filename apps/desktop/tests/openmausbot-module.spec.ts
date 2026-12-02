import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { createServer } from 'node:http'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  type ServerChild,
  OpenMausBotServer,
  downstreamResponseHeaders,
  resolveDataDirectory,
  resolveResources,
  serverEntryFor,
  upstreamRequestHeaders,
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
  it('forks the server as Node with its own ports and data directory, then answers the framed origin', async () => {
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
    // The page frames the hop, never the server's own origin: that origin refuses
    // framing and reads a framed browser as a foreign client.
    const framed = await server.ensureStarted()
    expect(framed).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/u)
    expect(framed).not.toBe('http://127.0.0.1:28899')
    expect(server.url).toBe(framed)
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
    await expect(server.ensureStarted()).resolves.toBe(framed)
    expect(forkChild).toHaveBeenCalledTimes(1)
    server.dispose()
    vi.unstubAllGlobals()
  })

  it('reaches the application as its desktop owner through the hop', async () => {
    const root = appRoot('flat')
    const fake = fakeChild()
    // A real upstream so the hop's forwarding, not just its URL, is exercised.
    const seen: { headers: Record<string, string | string[] | undefined>; url: string | undefined }[] = []
    const upstream = createServer((request, response) => {
      seen.push({ headers: request.headers, url: request.url })
      if (request.url === '/api/config') { response.writeHead(200).end('{}'); return }
      response.writeHead(200, {
        'content-security-policy': "default-src 'self'; frame-ancestors 'none'",
        'x-frame-options': 'DENY',
        'content-type': 'text/html',
      }).end('<html></html>')
    })
    await new Promise<void>((resolve) => { upstream.listen(0, '127.0.0.1', resolve) })
    const address = upstream.address()
    const port = typeof address === 'object' && address !== null ? address.port : 0
    const server = new OpenMausBotServer({
      entry: serverEntryFor(root),
      staticDirectory: '/payload/ui',
      dataDirectory: '/data/openmausbot',
      environment: {},
      forkChild: () => fake.child,
      allocatePort: async () => port,
      report: () => {},
    })
    const framed = await server.ensureStarted()
    const response = await fetch(`${framed}/`, { headers: { origin: 'dsh-app://app', 'sec-fetch-site': 'cross-site' } })
    expect(response.status).toBe(200)
    expect(response.headers.get('x-frame-options')).toBeNull()
    expect(response.headers.get('content-security-policy')).toBe("default-src 'self'")
    const page = seen.find(entry => entry.url === '/')
    expect(page?.headers['x-openmausbot-desktop-owner']).toBe(server.token)
    expect(page?.headers.origin).toBeUndefined()
    expect(page?.headers['sec-fetch-site']).toBeUndefined()
    server.dispose()
    await new Promise<void>((resolve) => { upstream.close(() => { resolve() }) })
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

describe('panel proxy headers', () => {
  it('presents the owner capability and hides the browser origin from the application', () => {
    const forwarded = upstreamRequestHeaders({
      host: '127.0.0.1:28899',
      origin: 'dsh-app://app',
      referer: 'dsh-app://app/',
      'sec-fetch-site': 'cross-site',
      'sec-fetch-mode': 'cors',
      accept: 'text/html',
    }, { upstream: new URL('http://127.0.0.1:28899'), ownerHeader: 'X-OpenMausBot-Desktop-Owner', ownerToken: 'capability' })
    expect(forwarded['x-openmausbot-desktop-owner']).toBe('capability')
    expect(forwarded.host).toBe('127.0.0.1:28899')
    expect(forwarded.accept).toBe('text/html')
    expect(forwarded.origin).toBeUndefined()
    expect(forwarded.referer).toBeUndefined()
    expect(forwarded['sec-fetch-site']).toBeUndefined()
  })

  it('answers without the framing refusals and keeps every other directive', () => {
    expect(downstreamResponseHeaders({
      'x-frame-options': 'DENY',
      'content-security-policy': "default-src 'self'; frame-ancestors 'none'",
      'content-security-policy-report-only': "frame-ancestors 'none'",
      'content-type': 'text/html',
    })).toEqual({ 'content-type': 'text/html', 'content-security-policy': "default-src 'self'" })
    // A policy that carries nothing else disappears rather than becoming empty.
    expect(downstreamResponseHeaders({ 'content-security-policy': "frame-ancestors 'none'" }))
      .toEqual({})
  })
})
