import { describe, expect, it, vi } from 'vitest'

import {
  appRuntimeUrl,
  createMembershipAvailability,
  membershipEnabledFromRuntime,
} from '../src/client/membership-availability.ts'
import type { EnvServiceLike } from '../src/client/token-plan-service.ts'

function runtimeResponse(payload: unknown): Response {
  return new Response(JSON.stringify(payload), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  })
}

function fakeEnv(options: { configured?: boolean; baseUrl?: string; appKey?: string } = {}) {
  let listener: (() => void) | undefined
  const env: EnvServiceLike = {
    isConfigured: () => options.configured ?? true,
    apiBaseUrl: () => options.baseUrl ?? 'https://api.example.test',
    appKey: () => options.appKey ?? 'sdkwork-birdcoder',
    accessToken: () => '',
    subscribe: (next) => {
      listener = next
      return () => { listener = undefined }
    },
  }
  return { env, notify: () => { listener?.() } }
}

describe('membership availability projection', () => {
  it('resolves the public runtime URL from either configured origin shape', () => {
    expect(appRuntimeUrl('https://api.example.test')).toBe(
      'https://api.example.test/app/v3/api/system/app/runtime',
    )
    expect(appRuntimeUrl('https://api.example.test/app/v3/api/', 'sdkwork-birdcoder')).toBe(
      'https://api.example.test/app/v3/api/system/app/runtime?app_id=sdkwork-birdcoder',
    )
    expect(appRuntimeUrl('')).toBe('')
  })

  it('reads the switch from a direct or enveloped response and defaults it on', () => {
    expect(membershipEnabledFromRuntime({ membershipEnabled: false })).toBe(false)
    expect(membershipEnabledFromRuntime({ data: { membershipEnabled: true } })).toBe(true)
    expect(membershipEnabledFromRuntime({})).toBe(true)
    expect(membershipEnabledFromRuntime(null)).toBe(true)
  })

  it('publishes the backend switch and follows runtime environment changes', async () => {
    const env = fakeEnv()
    let enabled = true
    const fetchImpl = vi.fn(async () =>
      runtimeResponse({ data: { membershipEnabled: enabled } }),
    )
    const availability = createMembershipAvailability({ env: env.env, fetchImpl })
    const listener = vi.fn()
    availability.subscribe(listener)

    await vi.waitFor(() => { expect(fetchImpl).toHaveBeenCalledTimes(1) })
    expect(fetchImpl).toHaveBeenCalledWith(
      'https://api.example.test/app/v3/api/system/app/runtime?app_id=sdkwork-birdcoder',
      { headers: { accept: 'application/json' } },
    )
    expect(availability.getSnapshot()).toBe(true)

    enabled = false
    env.notify()
    await vi.waitFor(() => { expect(availability.getSnapshot()).toBe(false) })
    expect(listener).toHaveBeenCalled()

    availability.dispose()
    enabled = true
    env.notify()
    await Promise.resolve()
    expect(availability.getSnapshot()).toBe(false)
  })

  it('keeps the feature enabled when the runtime read fails', async () => {
    const env = fakeEnv()
    const availability = createMembershipAvailability({
      env: env.env,
      fetchImpl: vi.fn(async () => { throw new Error('offline') }),
    })

    await Promise.resolve()
    expect(availability.getSnapshot()).toBe(true)
    availability.dispose()
  })

  it('does not apply a runtime result that arrives after disposal', async () => {
    const env = fakeEnv()
    let resolveResponse: (response: Response) => void = () => {}
    const pending = new Promise<Response>((resolve) => { resolveResponse = resolve })
    const availability = createMembershipAvailability({
      env: env.env,
      fetchImpl: vi.fn(async () => pending),
    })

    availability.dispose()
    resolveResponse(runtimeResponse({ membershipEnabled: false }))
    await pending
    await Promise.resolve()
    expect(availability.getSnapshot()).toBe(true)
  })
})
