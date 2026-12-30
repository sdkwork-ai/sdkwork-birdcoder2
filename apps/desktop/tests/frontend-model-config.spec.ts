import { afterEach, describe, expect, it, vi } from 'vitest'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import {
  IAM_FRONTEND_MODEL_CONFIG_FILENAME,
  IAM_MODEL_PROVIDER_CONFIG_FILENAME,
  iamFrontendModelConfigPath,
  iamModelProviderConfigPath,
  writeFrontendModelConfigProjection,
  writeModelProviderConfigProjection,
} from '../src/frontend-model-config.ts'
import { IAM_SESSION_VERSION, type IamSessionRecord } from '../src/iam-session-protocol.ts'

const cleanups: Array<() => Promise<void>> = []

afterEach(async () => {
  while (cleanups.length > 0) await cleanups.pop()!()
})

async function tempSession(): Promise<{ dir: string; sessionPath: string }> {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-desktop-frontend-model-config-'))
  cleanups.push(() => rm(dir, { recursive: true, force: true }))
  return { dir, sessionPath: join(dir, 'session.json') }
}

function session(overrides: Partial<IamSessionRecord> = {}): IamSessionRecord {
  return {
    version: IAM_SESSION_VERSION,
    authToken: 'auth-token',
    accessToken: 'access-token',
    sessionId: 'session-1',
    savedAt: '2026-11-23T00:00:00Z',
    context: { loginScope: 'ORGANIZATION', tenantId: '100001', organizationId: '42', userId: '7' },
    ...overrides,
  }
}

function document(): Record<string, unknown> {
  return {
    revision: 5,
    channels: [{
      channelCode: 'llm',
      enabled: true,
      sortOrder: 10,
      capabilityCodes: ['chat'],
      models: [{ catalogKey: 'vendor/model', visible: true, sortOrder: 10 }],
    }],
  }
}

describe('front-end model configuration projection', () => {
  it('writes the document beside the session with both tokens on the wire', async () => {
    const { sessionPath } = await tempSession()
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => new Response(
      JSON.stringify(document()),
      { status: 200, headers: { 'content-type': 'application/json' } },
    ))
    const written = await writeFrontendModelConfigProjection(sessionPath, session(), {
      endpoint: 'https://api.example.com/app/v3/api/ai/frontend_config',
      fetch: fetchMock,
      now: () => new Date('2026-11-23T01:00:00Z'),
    })
    expect(written).toBe(true)
    const headers = new Headers(fetchMock.mock.calls[0]?.[1]?.headers)
    expect(headers.get('authorization')).toBe('Bearer auth-token')
    expect(headers.get('access-token')).toBe('access-token')
    const raw = JSON.parse(await readFile(iamFrontendModelConfigPath(sessionPath), 'utf8')) as {
      version: number
      savedAt: string
      document: { revision: number }
    }
    expect(raw.version).toBe(1)
    expect(raw.savedAt).toBe('2026-11-23T01:00:00.000Z')
    expect(raw.document.revision).toBe(5)
    expect(iamFrontendModelConfigPath(sessionPath).endsWith(IAM_FRONTEND_MODEL_CONFIG_FILENAME)).toBe(true)
  })

  it('keeps the previous projection when the gateway rejects or fails', async () => {
    const { sessionPath } = await tempSession()
    const target = iamFrontendModelConfigPath(sessionPath)
    await writeFile(target, '{"version":1,"document":{"revision":4,"channels":[]}}\n', 'utf8')
    const rejected = await writeFrontendModelConfigProjection(sessionPath, session(), {
      endpoint: 'https://api.example.com/app/v3/api/ai/frontend_config',
      fetch: vi.fn(async () => new Response('{}', { status: 401 })),
    })
    expect(rejected).toBe(false)
    expect(await readFile(target, 'utf8')).toContain('"revision":4')
  })

  it('rejects a document without channels', async () => {
    const { sessionPath } = await tempSession()
    const written = await writeFrontendModelConfigProjection(sessionPath, session(), {
      endpoint: 'https://api.example.com/app/v3/api/ai/frontend_config',
      fetch: vi.fn(async () => new Response('{"revision":1}', {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })),
    })
    expect(written).toBe(false)
  })

  it('does nothing when the projection is disabled', async () => {
    const { sessionPath } = await tempSession()
    const fetchMock = vi.fn()
    const written = await writeFrontendModelConfigProjection(sessionPath, session(), {
      endpoint: '',
      fetch: fetchMock,
    })
    expect(written).toBe(false)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('projects the organization model-provider document from the app-api envelope', async () => {
    const { sessionPath } = await tempSession()
    const document = {
      schemaVersion: '1.0.0',
      version: 'v1',
      updatedAt: '2026-12-28T00:00:00.000Z',
      providers: [{
        provider: 'upstream-sdkwork',
        providerCode: 'sdkwork',
        displayName: 'SDKWork',
        supplierType: 'relay',
        protocol: 'openai_chat_completions',
        api: 'openai-completions',
        sortOrder: 10,
        models: [{ id: 'deepseek/deepseek-flash', name: 'DeepSeek Flash', vendorCode: 'deepseek', modelId: 'deepseek-flash' }],
      }],
    }
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => new Response(
      JSON.stringify({ code: 0, data: document, traceId: 'trace-1' }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    ))
    const written = await writeModelProviderConfigProjection(sessionPath, session(), {
      endpoint: 'https://api.example.com/app/v3/api/ai/model_provider_config',
      fetch: fetchMock,
      now: () => new Date('2026-12-28T01:00:00Z'),
    })
    expect(written).toBe(true)
    const requestedUrl = new URL(String(fetchMock.mock.calls[0]?.[0]))
    expect(requestedUrl.searchParams.get('modality')).toBe('text')
    const headers = new Headers(fetchMock.mock.calls[0]?.[1]?.headers)
    expect(headers.get('authorization')).toBe('Bearer auth-token')
    expect(headers.get('access-token')).toBe('access-token')
    const raw = JSON.parse(await readFile(iamModelProviderConfigPath(sessionPath), 'utf8')) as {
      version: number
      scope: Record<string, string>
      modality: string
      savedAt: string
      document: { version: string; providers: unknown[] }
    }
    expect(raw.version).toBe(1)
    expect(raw.modality).toBe('text')
    expect(raw.scope).toEqual({
      loginScope: 'ORGANIZATION',
      tenantId: '100001',
      organizationId: '42',
      userId: '7',
      sessionId: 'session-1',
    })
    expect(raw.savedAt).toBe('2026-12-28T01:00:00.000Z')
    expect(raw.document.version).toBe('v1')
    expect(raw.document.providers).toHaveLength(1)
    expect(iamModelProviderConfigPath(sessionPath).endsWith(IAM_MODEL_PROVIDER_CONFIG_FILENAME)).toBe(true)
  })

  it('removes a stale model-provider projection before the next login refresh', async () => {
    const { sessionPath } = await tempSession()
    const target = iamModelProviderConfigPath(sessionPath)
    await writeFile(target, JSON.stringify({
      version: 1,
      scope: {
        loginScope: 'ORGANIZATION',
        tenantId: '100001',
        organizationId: '42',
        userId: '7',
        sessionId: 'session-1',
      },
      savedAt: '2026-12-28T00:00:00.000Z',
      source: 'desktop',
      document: { providers: [] },
    }), 'utf8')
    const written = await writeModelProviderConfigProjection(
      sessionPath,
      session({ sessionId: 'session-2', context: { loginScope: 'ORGANIZATION', tenantId: '100001', organizationId: '43', userId: '9' } }),
      {
        endpoint: 'https://api.example.com/app/v3/api/ai/model_provider_config',
        fetch: vi.fn(async () => new Response('{}', { status: 500 })),
      },
    )
    expect(written).toBe(false)
    await expect(readFile(target, 'utf8')).rejects.toThrow()
  })

  it('does not write a superseded model-provider projection', async () => {
    const { sessionPath } = await tempSession()
    const fetchMock = vi.fn(async () => new Response(
      JSON.stringify({
        code: 0,
        data: {
          schemaVersion: '1.0.0',
          version: 'v1',
          updatedAt: '2026-12-28T00:00:00.000Z',
          providers: [],
        },
      }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    ))
    const written = await writeModelProviderConfigProjection(sessionPath, session(), {
      endpoint: 'https://api.example.com/app/v3/api/ai/model_provider_config',
      fetch: fetchMock,
      shouldWrite: () => false,
    })
    expect(written).toBe(false)
    expect(fetchMock).not.toHaveBeenCalled()
    await expect(readFile(iamModelProviderConfigPath(sessionPath), 'utf8')).rejects.toThrow()
  })

  it('does not request the model-provider document for a tenant login', async () => {
    const { sessionPath } = await tempSession()
    const fetchMock = vi.fn(async () => new Response('{}', { status: 200 }))
    const written = await writeModelProviderConfigProjection(
      sessionPath,
      session({ context: { loginScope: 'TENANT', organizationId: '0' } }),
      {
        endpoint: 'https://api.example.com/app/v3/api/ai/model_provider_config',
        fetch: fetchMock,
      },
    )
    expect(written).toBe(false)
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
