import type { Agent } from '@deepseek-ai/dsh-agent'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { createCapabilityBridgeHost, type CapabilityBridgeHost } from '../src/capability-bridge.ts'
import { apply, SDKWORK_CAPABILITY_TOKEN_ENV, SDKWORK_CAPABILITY_URL_ENV } from '../src/index.ts'

const AGENT = {} as Agent
const REQUEST = {
  protocolVersion: '1.0',
  requestId: 'request-1',
  target: { sdk: '@sdkwork/generations-app-sdk', surface: 'app', operationId: 'generations.retrieve' },
  input: { path: { generationId: 'generation-1' } },
} as const

let host: CapabilityBridgeHost | undefined

afterEach(() => {
  host?.close()
  host = undefined
})

async function ready(): Promise<{ url: string; token: string }> {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    const grant = host?.issue(AGENT)
    if (grant !== undefined) return grant
    await new Promise(resolve => setTimeout(resolve, 5))
  }
  throw new Error('bridge did not start')
}

async function post(url: string, body: unknown, token?: string): Promise<Response> {
  return fetch(url, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(token === undefined ? {} : { 'x-dsh-capability-token': token }),
    },
    body: JSON.stringify(body),
  })
}

describe('sdkwork-capability-bridge loopback transport', () => {
  it('binds loopback and dispatches an authorized request for the issuing agent', async () => {
    const dispatch = vi.fn(async () => ({
      protocolVersion: '1.0' as const,
      requestId: REQUEST.requestId,
      status: 'ok' as const,
      result: { id: 'generation-1', status: 'queued' },
    }))
    host = createCapabilityBridgeHost({ dispatch })
    const grant = await ready()
    expect(grant.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/v1\/invoke$/u)
    expect(grant.token).toMatch(/^[a-f0-9]{64}$/u)

    const response = await post(grant.url, REQUEST, grant.token)
    expect(response.status).toBe(200)
    await expect(response.json()).resolves.toMatchObject({
      requestId: 'request-1',
      status: 'ok',
      result: { id: 'generation-1', status: 'queued' },
    })
    expect(dispatch).toHaveBeenCalledWith(REQUEST, AGENT)
  })

  it('rejects a missing or expired execution token before dispatch', async () => {
    let now = 1000
    const dispatch = vi.fn()
    host = createCapabilityBridgeHost({ dispatch, now: () => now, tokenTtlMs: 100 })
    const grant = await ready()
    const missing = await post(grant.url, REQUEST)
    expect(missing.status).toBe(401)
    await expect(missing.json()).resolves.toMatchObject({
      status: 'unavailable',
      error: { code: 'capability.bridge_unauthorized' },
    })

    now = 1200
    const expired = await post(grant.url, REQUEST, grant.token)
    expect(expired.status).toBe(401)
    expect(dispatch).not.toHaveBeenCalled()
  })

  it('validates the request before dispatch', async () => {
    const dispatch = vi.fn()
    host = createCapabilityBridgeHost({ dispatch })
    const grant = await ready()
    const unknownField = await post(grant.url, { ...REQUEST, Authorization: 'Bearer no' }, grant.token)
    expect(unknownField.status).toBe(400)
    await expect(unknownField.json()).resolves.toMatchObject({
      requestId: 'request-1',
      status: 'invalid-input',
      error: { code: 'protocol.unknown_field', retryable: false },
    })

    const unsupported = await post(grant.url, { ...REQUEST, protocolVersion: '2.0' }, grant.token)
    expect(unsupported.status).toBe(400)
    await expect(unsupported.json()).resolves.toMatchObject({
      status: 'invalid-input',
      error: { code: 'protocol.unsupported_version' },
    })
    expect(dispatch).not.toHaveBeenCalled()
  })

  it('turns handler exceptions into a typed failed response', async () => {
    host = createCapabilityBridgeHost({
      dispatch: async () => { throw new Error('bridge failure') },
    })
    const grant = await ready()
    const response = await post(grant.url, REQUEST, grant.token)
    expect(response.status).toBe(200)
    await expect(response.json()).resolves.toMatchObject({
      requestId: 'request-1',
      status: 'failed',
      error: { code: 'capability.dispatch_failed', retryable: false },
    })
  })
})

describe('sdkwork-capability-bridge host plugin', () => {
  it('injects execution-scoped environment and relays through the agent waterfall', async () => {
    let contributor: {
      resolve(execution: { agent?: Agent }): Readonly<Record<string, string>>
    } | undefined
    const disposers: Array<() => void> = []
    const waterfall = vi.fn(async (_target, _event, request, _next) => ({
      protocolVersion: '1.0' as const,
      requestId: request.requestId,
      status: 'ok' as const,
      result: { relayed: true },
    }))
    const ctx = {
      effect(callback: () => () => void) {
        disposers.push(callback())
      },
      inject(_services: string[], callback: (scoped: unknown) => void) {
        callback({
          shellEnv: {
            register(value: typeof contributor) {
              contributor = value
              return () => {}
            },
          },
        })
      },
      waterfall,
    }

    try {
      apply(ctx as never)
      for (let attempt = 0; attempt < 50 && contributor === undefined; attempt += 1) {
        await new Promise(resolve => setTimeout(resolve, 5))
      }
      expect(contributor).toBeDefined()
      let env: Readonly<Record<string, string>> = {}
      for (let attempt = 0; attempt < 50; attempt += 1) {
        env = contributor!.resolve({ agent: AGENT })
        if (env[SDKWORK_CAPABILITY_URL_ENV] !== undefined) break
        await new Promise(resolve => setTimeout(resolve, 5))
      }
      expect(env[SDKWORK_CAPABILITY_URL_ENV]).toMatch(/^http:\/\/127\.0\.0\.1:/u)
      expect(env[SDKWORK_CAPABILITY_TOKEN_ENV]).toMatch(/^[a-f0-9]{64}$/u)
      expect(contributor!.resolve({})).toEqual({})

      const response = await post(env[SDKWORK_CAPABILITY_URL_ENV]!, REQUEST, env[SDKWORK_CAPABILITY_TOKEN_ENV])
      expect(response.status).toBe(200)
      await expect(response.json()).resolves.toMatchObject({ status: 'ok', result: { relayed: true } })
      expect(waterfall).toHaveBeenCalledWith(
        expect.anything(),
        'sdkwork-capability/request',
        expect.objectContaining({ requestId: REQUEST.requestId, agent: AGENT }),
        expect.any(Function),
      )
    } finally {
      for (const dispose of disposers.reverse()) dispose()
    }
  })
})
