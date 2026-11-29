// @vitest-environment jsdom
/**
 * The conversation lifecycle executor's reported failures (the paths decided
 * before any network call, and the version rule) and the read-back of an
 * application a project already registered.
 */
import { describe, expect, it, vi } from 'vitest'
import type { DeployHost } from '../src/client/deployHost.ts'
import { createAppFromConversation, defaultSiteHostname, isSemver, publishFromConversation } from '../src/client/deployConversation.ts'

/** Ports over a Host double. */
function ports(host: Partial<DeployHost>, signedIn = true): { host: DeployHost; isSignedIn: () => boolean } {
  return {
    host: { readCurrentUser: () => undefined, ...host } as DeployHost,
    isSignedIn: () => signedIn,
  }
}

describe('createAppFromConversation', () => {
  it('refuses to create without a signed-in IAM session', async () => {
    const startSignIn = vi.fn()
    const result = await createAppFromConversation(ports({ startSignIn }, false), {})
    expect(result).toMatchObject({ ok: false, status: 'failed', stage: 'signedOut', code: 'SIGNED_OUT' })
    expect(startSignIn).toHaveBeenCalledOnce()
  })

  it('refuses to create without a project directory', async () => {
    const result = await createAppFromConversation(ports({ readDefaultDirectory: () => undefined }), {})
    expect(result).toMatchObject({ ok: false, stage: 'resolveProject', code: 'NO_PROJECT' })
  })

  it('refuses to register a project with no governed manifest', async () => {
    const result = await createAppFromConversation(ports({
      readDefaultDirectory: () => 'D:/work/store',
      readProjectApp: async () => ({ hasManifest: false }),
    }), {})
    expect(result).toMatchObject({ ok: false, stage: 'resolveProject', code: 'NO_MANIFEST' })
  })

  it('refuses to guess an application type the manifest does not determine', async () => {
    const result = await createAppFromConversation(ports({
      readDefaultDirectory: () => 'D:/work/store',
      readProjectApp: async () => ({ hasManifest: true, identity: { platforms: [] } }),
    }), {})
    expect(result).toMatchObject({ ok: false, stage: 'resolveApp', code: 'APP_TYPE_AMBIGUOUS' })
  })

  it('maps a slug conflict to an actionable failure instead of creating a duplicate', async () => {
    const host = {
      readCurrentUser: () => ({ id: 'u-1', displayName: 'Alice' }),
      readDefaultDirectory: () => 'D:/work/store',
      readProjectApp: async () => ({
        hasManifest: true,
        directory: 'D:/work/store',
        identity: { platforms: ['WEB'], runtimeFamily: 'web', appKey: 'skyline-store', displayName: 'Skyline Store' },
      }),
      readClients: () => ({
        deployClient: {
          app: {
            create: async () => {
              throw Object.assign(new Error('conflict: app slug skyline-store already exists in this tenant'), { status: 409, code: 40901 })
            },
          },
        },
      }),
    } as unknown as DeployHost
    const result = await createAppFromConversation(ports(host), { action: 'create' })
    expect(result).toMatchObject({ ok: false, stage: 'createApp', code: 'APP_SLUG_CONFLICT' })
    expect(result).toMatchObject({ message: expect.stringContaining('different app key or name') })
  })

  it('maps a rejected session during the operation to signedOut and opens sign-in', async () => {
    const startSignIn = vi.fn()
    const host = {
      readCurrentUser: () => ({ id: 'u-1', displayName: 'Alice' }),
      readDefaultDirectory: () => 'D:/work/store',
      readProjectApp: async () => ({
        hasManifest: true,
        linkedAppId: 'app-1',
        directory: 'D:/work/store',
        identity: { platforms: ['WEB'], runtimeFamily: 'web' },
      }),
      readClients: () => ({
        deployClient: {
          app: {
            retrieve: async () => {
              throw Object.assign(new Error('unauthorized'), { status: 401, code: 'UNAUTHORIZED' })
            },
          },
        },
      }),
    } as unknown as DeployHost
    const result = await createAppFromConversation(ports({ ...host, startSignIn }), { action: 'create' })
    expect(result).toMatchObject({ ok: false, stage: 'signedOut', code: 'SIGNED_OUT' })
    expect(startSignIn).toHaveBeenCalledOnce()
  })

  it('reads back an application the project already registered instead of duplicating it', async () => {
    const host = {
      readCurrentUser: () => ({ id: 'u-1', displayName: 'Alice' }),
      readDefaultDirectory: () => 'D:/work/store',
      readProjectApp: async () => ({
        hasManifest: true,
        linkedAppId: 'app-1',
        directory: 'D:/work/store',
        identity: { platforms: ['WEB'], runtimeFamily: 'web', coverUrl: 'https://cdn.example.com/cover.png' },
      }),
      readClients: () => ({
        deployClient: {
          appEnvironment: {
            list: async () => ({
              items: [{ id: 'env-1', envKey: 'development', envName: 'Development', envLevel: 'DEVELOPMENT', envStatus: 'ACTIVE' }],
              pageInfo: { page: 1, pageSize: 50, total: 1 },
            }),
          },
          app: {
            retrieve: async () => ({
              id: 'app-1',
              name: 'Skyline Store',
              slug: 'skyline-store',
              appKind: 'PC_WEB',
              appStatus: 'ACTIVE',
              defaultEnvironment: 'development',
              createdAt: '2026-11-01T00:00:00.000Z',
              updatedAt: '2026-11-02T00:00:00.000Z',
            }),
            domains: {
              list: async () => ({
                items: [{
                  hostname: 'skyline-store.app.birdcoder.com',
                  environment: 'development',
                  isCanonical: true,
                  kind: 'DEFAULT',
                  bindingStatus: 'BOUND',
                  verificationStatus: 'VERIFIED',
                }],
              }),
            },
            platformTargets: {
              list: async () => ({ items: [{ targetKey: 'pc-web' }] }),
            },
            readiness: {
              retrieve: async () => ({ status: 'PENDING', blockingStep: 'IDENTITY', checks: [] }),
            },

          },
        },
      }),
    } as unknown as DeployHost
    const result = await createAppFromConversation(ports(host), { action: 'create' })
    expect(result).toMatchObject({
      ok: true,
      status: 'created',
      app: {
        appId: 'app-1',
        appName: 'Skyline Store',
        environment: 'development',
        created: false,
        linkageRecorded: true,
        platformTargetKey: 'pc-web',
        environmentActive: true,
        readinessStatus: 'PENDING',
        readinessBlockingStep: 'IDENTITY',
        siteUrl: 'https://skyline-store.app.birdcoder.com/',
        coverUrl: 'https://cdn.example.com/cover.png',
      },
    })
    expect(result.app).not.toHaveProperty('createdBy')
  })
})

describe('publishFromConversation', () => {
  it('refuses to publish without a signed-in IAM session', async () => {
    const startSignIn = vi.fn()
    const result = await publishFromConversation(ports({ startSignIn }, false), {})
    expect(result).toEqual({
      ok: false,
      status: 'failed',
      stage: 'signedOut',
      code: 'SIGNED_OUT',
      message: expect.stringContaining('Sign in'),
    })
    expect(startSignIn).toHaveBeenCalledOnce()
  })

  it('refuses to publish without a project directory', async () => {
    const result = await publishFromConversation(ports({ readDefaultDirectory: () => undefined }), {})
    expect(result).toMatchObject({ ok: false, stage: 'resolveProject', code: 'NO_PROJECT' })
  })

  it('refuses to publish a project with no governed manifest', async () => {
    const result = await publishFromConversation(ports({
      readDefaultDirectory: () => 'D:/work/store',
      readProjectApp: async () => ({ hasManifest: false }),
    }), {})
    expect(result).toMatchObject({ ok: false, stage: 'resolveProject', code: 'NO_MANIFEST' })
  })

  it('refuses to guess an application type the manifest does not determine', async () => {
    const result = await publishFromConversation(ports({
      readDefaultDirectory: () => 'D:/work/store',
      readProjectApp: async () => ({ hasManifest: true, identity: { platforms: [] } }),
    }), {})
    expect(result).toMatchObject({ ok: false, stage: 'resolveApp', code: 'APP_TYPE_AMBIGUOUS' })
  })

  it('accepts plain semantic versions only', () => {
    expect(isSemver('0.1.0')).toBe(true)
    expect(isSemver(' 2.10.3 ')).toBe(true)
    expect(isSemver('next')).toBe(false)
    expect(isSemver('1.0')).toBe(false)
  })

  it('derives the default app domain from the platform label and suffix catalog', () => {
    expect(defaultSiteHostname({ appDomainLabel: 'skyline', appDomainSuffixes: ['birdcoder.com'] }))
      .toBe('skyline.app.birdcoder.com')
    expect(defaultSiteHostname({ slug: 'skyline' })).toBe('skyline.birdcoder.com')
    expect(defaultSiteHostname({ appDomainLabel: 'skyline', appDomainSuffixes: [''] })).toBe('skyline.birdcoder.com')
    expect(defaultSiteHostname({})).toBeUndefined()
    expect(defaultSiteHostname({ appDomainLabel: '  ' })).toBeUndefined()
  })
})
