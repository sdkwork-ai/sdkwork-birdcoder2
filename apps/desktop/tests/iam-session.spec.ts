import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  IAM_RELAY_SESSION_VERSION,
  IAM_SESSION_BRIDGE,
  IAM_SESSION_VERSION,
  clearIamSessionFile,
  createIamSessionBridge,
  iamRelaySessionPath,
  iamSessionPath,
  normalizeIamSession,
  readIamSessionFile,
  writeIamSessionFile,
} from '../src/iam-session.ts'
import { iamFrontendModelConfigPath, iamModelProviderConfigPath } from '../src/frontend-model-config.ts'

const homes: string[] = []

function tempHome(): string {
  const home = mkdtempSync(join(tmpdir(), 'dsh-iam-session-'))
  homes.push(home)
  return home
}

function fakeIpc() {
  const handlers = new Map<string, (...args: unknown[]) => unknown>()
  return {
    handlers,
    handle: vi.fn((channel: string, handler: (...args: unknown[]) => unknown) => { handlers.set(channel, handler) }),
    removeHandler: vi.fn((channel: string) => { handlers.delete(channel) }),
  }
}

const SESSION = {
  authToken: 'auth-token',
  accessToken: 'access-token',
  refreshToken: 'refresh-token',
  sessionId: 'session-1',
  expiresAt: 1_900_000_000_000,
  user: { id: 'user-1', displayName: 'Bird' },
  context: { tenantId: '100001', organizationId: '0', loginScope: 'TENANT' },
}

const ORG_SESSION = {
  ...SESSION,
  context: { tenantId: '100001', organizationId: '42', loginScope: 'ORGANIZATION', userId: 'user-1' },
}

afterEach(() => {
  for (const home of homes.splice(0)) rmSync(home, { recursive: true, force: true })
})

describe('durable IAM session file', () => {
  it('lives under the Harness home iam directory', () => {
    const home = tempHome()
    expect(iamSessionPath(home)).toBe(join(home, 'iam', 'session.json'))
  })

  it('requires the complete dual-token session and drops unknown fields', () => {
    const record = normalizeIamSession({ ...SESSION, savedAt: '2026-11-01T00:00:00.000Z', extra: 'ignored' })
    expect(record).toEqual({
      version: IAM_SESSION_VERSION,
      ...SESSION,
      savedAt: '2026-11-01T00:00:00.000Z',
    })
    expect(normalizeIamSession({ ...SESSION, authToken: '   ' })).toBeUndefined()
    expect(normalizeIamSession({ ...SESSION, accessToken: undefined })).toBeUndefined()
    expect(normalizeIamSession(null)).toBeUndefined()
    expect(normalizeIamSession([])).toBeUndefined()
  })

  it('round-trips a complete session through the file', () => {
    const home = tempHome()
    const path = iamSessionPath(home)
    const record = normalizeIamSession(SESSION)!
    writeIamSessionFile(path, record)
    expect(readIamSessionFile(path)).toEqual(record)
    // The plaintext fallback (no OS secret store) still carries both tokens
    // and is readable by the bridge.
    const onDisk = JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>
    expect(onDisk.authToken).toBe('auth-token')
    expect(onDisk.accessToken).toBe('access-token')
    expect(onDisk.refreshToken).toBe('refresh-token')
  })

  it('projects only the relay credential into the Host-readable sibling', () => {
    const home = tempHome()
    const path = iamSessionPath(home)
    const record = normalizeIamSession(SESSION)!
    const secretStorage = {
      isAvailable: () => true,
      encrypt: (plainText: string) => Buffer.from(plainText, 'utf8').toString('base64'),
      decrypt: (payload: string) => Buffer.from(payload, 'base64').toString('utf8'),
    }

    writeIamSessionFile(path, record, secretStorage)

    const relayPath = iamRelaySessionPath(path)
    expect(relayPath).toBe(join(home, 'iam', 'relay-session.json'))
    const relay = JSON.parse(readFileSync(relayPath, 'utf8')) as Record<string, unknown>
    expect(relay).toEqual({
      version: IAM_RELAY_SESSION_VERSION,
      authToken: 'auth-token',
      savedAt: record.savedAt,
      scope: {
        loginScope: 'TENANT',
        tenantId: '100001',
        organizationId: '0',
        userId: 'user-1',
        sessionId: 'session-1',
      },
    })
    // The projection is a relay credential, not a second copy of the session.
    expect(JSON.stringify(relay)).not.toContain('access-token')
    expect(JSON.stringify(relay)).not.toContain('refresh-token')
  })

  it('encrypts the durable session when OS secret storage is available', () => {
    const home = tempHome()
    const path = iamSessionPath(home)
    const record = normalizeIamSession(SESSION)!
    const secretStorage = {
      isAvailable: () => true,
      encrypt: (plainText: string) => Buffer.from(plainText, 'utf8').toString('base64'),
      decrypt: (payload: string) => Buffer.from(payload, 'base64').toString('utf8'),
    }

    writeIamSessionFile(path, record, secretStorage)

    expect(readIamSessionFile(path, secretStorage)).toEqual(record)
    const onDisk = JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>
    expect(onDisk.encrypted).toBe(true)
    expect(typeof onDisk.payload).toBe('string')
    expect(JSON.stringify(onDisk)).not.toContain('auth-token')
    expect(JSON.stringify(onDisk)).not.toContain('refresh-token')
    // Without the OS secret store the encrypted file is unreadable, not
    // silently treated as a corrupted plaintext session.
    expect(readIamSessionFile(path)).toBeUndefined()
  })

  it('replaces the previous session without leaving a temporary file', () => {
    const home = tempHome()
    const path = iamSessionPath(home)
    writeIamSessionFile(path, normalizeIamSession(SESSION)!)
    writeIamSessionFile(path, normalizeIamSession({ ...SESSION, authToken: 'auth-2', accessToken: 'access-2' })!)
    expect(readIamSessionFile(path)?.authToken).toBe('auth-2')
    expect(readIamSessionFile(path)?.accessToken).toBe('access-2')
    expect(JSON.parse(readFileSync(iamRelaySessionPath(path), 'utf8'))).toMatchObject({ authToken: 'auth-2' })
    expect(readdirSync(join(home, 'iam')).sort()).toEqual(['relay-session.json', 'session.json'])
    expect(readFileSync(path, 'utf8').endsWith('\n')).toBe(true)
    expect(readFileSync(iamRelaySessionPath(path), 'utf8').endsWith('\n')).toBe(true)
  })

  it('treats an absent, corrupted, or incomplete file as no session', () => {
    const home = tempHome()
    const path = iamSessionPath(home)
    expect(readIamSessionFile(path)).toBeUndefined()
    mkdirSync(join(home, 'iam'), { recursive: true })
    writeFileSync(path, '{not json', 'utf8')
    expect(readIamSessionFile(path)).toBeUndefined()
    writeFileSync(path, JSON.stringify({ accessToken: 'only' }), 'utf8')
    expect(readIamSessionFile(path)).toBeUndefined()
  })

  it('clears the file and its relay projection, and tolerates an absent one', () => {
    const home = tempHome()
    const path = iamSessionPath(home)
    writeIamSessionFile(path, normalizeIamSession(SESSION)!)
    clearIamSessionFile(path)
    expect(readIamSessionFile(path)).toBeUndefined()
    expect(readdirSync(join(home, 'iam'))).toEqual([])
    expect(() => { clearIamSessionFile(path) }).not.toThrow()
  })
})

describe('createIamSessionBridge', () => {
  it('refreshes the relay projection for a session installed by an older build', () => {
    const home = tempHome()
    const path = iamSessionPath(home)
    writeIamSessionFile(path, normalizeIamSession(SESSION)!)
    // A build that predates the projection leaves only the durable session.
    rmSync(iamRelaySessionPath(path))
    expect(existsSync(iamRelaySessionPath(path))).toBe(false)

    const bridge = createIamSessionBridge({ home, ipcMain: fakeIpc(), assertSender: vi.fn() })

    expect(JSON.parse(readFileSync(iamRelaySessionPath(path), 'utf8'))).toMatchObject({ authToken: 'auth-token' })
    bridge.dispose()
  })

  it('guards, saves, reads, and clears the durable session over IPC', () => {
    const home = tempHome()
    const ipcMain = fakeIpc()
    const assertSender = vi.fn()
    const bridge = createIamSessionBridge({ home, ipcMain, assertSender })

    const save = ipcMain.handlers.get(IAM_SESSION_BRIDGE.save)!
    const read = ipcMain.handlers.get(IAM_SESSION_BRIDGE.read)!
    const clear = ipcMain.handlers.get(IAM_SESSION_BRIDGE.clear)!

    expect(read({})).toBeNull()
    expect(() => save({}, { accessToken: 'access-only' })).toThrow(/authToken \+ accessToken/u)
    expect(save({}, SESSION)).toMatchObject({ authToken: 'auth-token', accessToken: 'access-token' })
    expect(read({})).toMatchObject({ authToken: 'auth-token', accessToken: 'access-token' })
    // Every IPC call, including the one the validation rejected, was guarded.
    expect(assertSender).toHaveBeenCalledTimes(4)

    clear({})
    expect(assertSender).toHaveBeenCalledTimes(5)
    expect(read({})).toBeNull()
    expect(bridge.read()).toBeUndefined()
    expect(bridge.path).toBe(iamSessionPath(home))

    bridge.dispose()
    expect(ipcMain.handlers.size).toBe(0)
  })

  it('drops in-flight projections after sign-out clears the session', async () => {
    const home = tempHome()
    const path = iamSessionPath(home)
    const ipcMain = fakeIpc()
    const pending: Array<() => void> = []
    const fetchMock: typeof fetch = input => new Promise<Response>((resolve) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
      pending.push(() => {
        const body = url.endsWith('/frontend_config')
          ? { channels: [] }
          : { schemaVersion: '1.0.0', version: 'v1', updatedAt: '2026-12-28T00:00:00.000Z', providers: [] }
        resolve(new Response(JSON.stringify(body), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }))
      })
    })
    const bridge = createIamSessionBridge({
      home,
      ipcMain,
      assertSender: vi.fn(),
      modelConfigEndpoint: 'https://api.example.com/app/v3/api/ai/frontend_config',
      modelProviderConfigEndpoint: 'https://api.example.com/app/v3/api/ai/model_provider_config',
      modelConfigFetch: fetchMock,
    })
    const save = ipcMain.handlers.get(IAM_SESSION_BRIDGE.save)!
    const clear = ipcMain.handlers.get(IAM_SESSION_BRIDGE.clear)!
    save({}, ORG_SESSION)
    await vi.waitFor(() => { expect(pending).toHaveLength(2) })
    clear({})
    for (const release of pending) release()
    await new Promise(resolve => setTimeout(resolve, 10))
    expect(existsSync(iamFrontendModelConfigPath(path))).toBe(false)
    expect(existsSync(iamModelProviderConfigPath(path))).toBe(false)
    bridge.dispose()
  })

  it('removes a stale model-provider projection when the session is not an organization login', () => {
    const home = tempHome()
    const path = iamSessionPath(home)
    const ipcMain = fakeIpc()
    const bridge = createIamSessionBridge({ home, ipcMain, assertSender: vi.fn() })
    mkdirSync(join(home, 'iam'), { recursive: true })
    writeFileSync(iamModelProviderConfigPath(path), '{"version":1,"organizationId":"42"}', 'utf8')

    const save = ipcMain.handlers.get(IAM_SESSION_BRIDGE.save)!
    save({}, SESSION)

    expect(existsSync(iamModelProviderConfigPath(path))).toBe(false)
    bridge.dispose()
  })

  it('removes both model-config projections when a later refresh finds no session', async () => {
    const home = tempHome()
    const path = iamSessionPath(home)
    const ipcMain = fakeIpc()
    mkdirSync(join(home, 'iam'), { recursive: true })
    writeIamSessionFile(path, normalizeIamSession(SESSION)!)
    writeFileSync(iamFrontendModelConfigPath(path), '{"version":1,"document":{"revision":1,"channels":[]}}', 'utf8')
    writeFileSync(iamModelProviderConfigPath(path), '{"version":1,"document":{"schemaVersion":"1.0.0","version":"v1","updatedAt":"2026-12-28T00:00:00.000Z","providers":[]}}', 'utf8')
    const bridge = createIamSessionBridge({
      home,
      ipcMain,
      assertSender: vi.fn(),
      modelConfigEndpoint: '',
      modelProviderConfigEndpoint: '',
      modelConfigRefreshMs: 10,
    })
    try {
      rmSync(path, { force: true })
      rmSync(iamRelaySessionPath(path), { force: true })
      await vi.waitFor(() => { expect(existsSync(iamFrontendModelConfigPath(path))).toBe(false) })
      expect(existsSync(iamModelProviderConfigPath(path))).toBe(false)
    } finally {
      bridge.dispose()
    }
  })
})
