// @vitest-environment jsdom
/**
 * Shared environment lifecycle: declare-or-activate the target tier so factory
 * readiness reaches `ENVIRONMENT: READY` and promotions have a row to target.
 */
import { describe, expect, it, vi } from 'vitest'
import type { DeployHostClients } from '../src/client/deployHost.ts'
import { ensureAppEnvironment, environmentOfProfile } from '../src/client/deployEnvironment.ts'

/** A client double whose environment surface is observed. */
function clients(overrides: {
  list?: () => Promise<{ items: { id: string; envKey: string; envStatus: string }[] }>
  create?: () => Promise<{ id: string; envKey: string; envStatus: string }>
  update?: () => Promise<{ id: string; envKey: string; envStatus: string }>
} = {}) {
  const calls = { create: vi.fn(), update: vi.fn(), list: vi.fn() }
  const deployClient = {
    appEnvironment: {
      list: async (appId: string) => {
        calls.list(appId)
        return overrides.list === undefined ? { items: [] } : overrides.list()
      },
      create: async (appId: string, body: unknown, params: unknown) => {
        calls.create(appId, body, params)
        return overrides.create === undefined
          ? { id: 'env-1', envKey: 'development', envStatus: 'DRAFT' }
          : overrides.create()
      },
      update: async (appId: string, environmentId: string, body: unknown, params: unknown) => {
        calls.update(appId, environmentId, body, params)
        return overrides.update === undefined
          ? { id: environmentId, envKey: 'development', envStatus: 'ACTIVE' }
          : overrides.update()
      },
    },
  }
  return { clients: { deployClient } as unknown as DeployHostClients, calls }
}

describe('environmentOfProfile', () => {
  it('reads the tier from a canonical profile id', () => {
    expect(environmentOfProfile('standalone.development')).toBe('development')
    expect(environmentOfProfile('cloud.staging')).toBe('staging')
    expect(environmentOfProfile('cloud.unknown')).toBeUndefined()
    expect(environmentOfProfile(undefined)).toBeUndefined()
  })
})

describe('ensureAppEnvironment', () => {
  it('declares a missing tier and activates it', async () => {
    const { clients: host, calls } = clients()
    await expect(ensureAppEnvironment(host, 'app-1', 'production')).resolves.toBe(true)
    expect(calls.create).toHaveBeenCalledWith('app-1', {
      envKey: 'production',
      envName: 'Production',
      envLevel: 'PRODUCTION',
      approvalRequired: true,
    }, { idempotencyKey: 'env:app-1:production' })
    expect(calls.update).toHaveBeenCalledWith('app-1', 'env-1', { envStatus: 'ACTIVE' }, {
      idempotencyKey: 'env-active:app-1:production',
    })
  })

  it('leaves an already-active tier alone', async () => {
    const { clients: host, calls } = clients({
      list: async () => ({ items: [{ id: 'env-1', envKey: 'development', envStatus: 'ACTIVE' }] }),
    })
    await expect(ensureAppEnvironment(host, 'app-1', 'development')).resolves.toBe(true)
    expect(calls.create).not.toHaveBeenCalled()
    expect(calls.update).not.toHaveBeenCalled()
  })

  it('activates an existing draft tier', async () => {
    const { clients: host, calls } = clients({
      list: async () => ({ items: [{ id: 'env-2', envKey: 'test', envStatus: 'DRAFT' }] }),
    })
    await expect(ensureAppEnvironment(host, 'app-1', 'test')).resolves.toBe(true)
    expect(calls.update).toHaveBeenCalledWith('app-1', 'env-2', { envStatus: 'ACTIVE' }, {
      idempotencyKey: 'env-active:app-1:env-2',
    })
  })

  it('reports an unreadable environment surface as not ready', async () => {
    const { clients: host } = clients({ list: async () => { throw new Error('gone') } })
    await expect(ensureAppEnvironment(host, 'app-1', 'development')).resolves.toBe(false)
  })
})
