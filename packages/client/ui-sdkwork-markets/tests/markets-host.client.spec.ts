// @vitest-environment jsdom
import { createElement, useEffect } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createTokenManager } from '@sdkwork/sdk-common'
import { act, cleanup, fireEvent, render } from '@testing-library/react'

// The embed double records the props this adapter hands the catalog, so a case
// can drive the install port the plugins page receives.
const embed = vi.hoisted(() => ({ props: undefined as unknown }))
const marketplace = vi.hoisted(() => ({
  mounts: 0,
  unmounts: 0,
  props: [] as Array<Record<string, unknown>>,
  lastClient: undefined as unknown,
}))
const skillsPage = vi.hoisted(() => ({
  render: vi.fn((_props: {
    actions: unknown
    searchQuery?: string
    onClearSearch?: () => void
    onAdded?: (name: string) => void
    onAddFailed?: () => void
  }) => 'skills-catalog'),
}))
const sdkMocks = vi.hoisted(() => ({
  pluginsClient: { plugins: { marketplace: { list: vi.fn(), retrieve: vi.fn() }, pluginCategories: { list: vi.fn() }, featuredShelves: { list: vi.fn() }, pluginInstallations: { update: vi.fn() } } },
  skillsClient: {
    skills: {
      featuredShelves: {
        list: vi.fn(async (): Promise<{ items: Array<{ shelfCode: string }> }> => ({ items: [] })),
      },
      skillArtifactContent: { retrieve: vi.fn() },
    },
    http: { request: vi.fn() },
  },
  driveClient: { drive: { nodes: { downloadUrls: { retrieve: vi.fn() } }, downloadPackages: { create: vi.fn() } } },
  tokenManager: {},
  createPluginsAppClient: vi.fn(),
  createSkillsAppClient: vi.fn(),
  createDriveAppClient: vi.fn(),
  syncTokens: vi.fn(),
}))

vi.mock('@sdkwork/appstore-pc-embed', () => ({
  AppstoreMarketsSurface: (props: unknown) => {
    embed.props = props
    return null
  },
}))

vi.mock('@sdkwork/plugins-app-sdk', () => ({
  createPluginsAppClient: sdkMocks.createPluginsAppClient.mockReturnValue(sdkMocks.pluginsClient),
}))

vi.mock('@sdkwork/plugins-pc-marketplace', () => ({
  MarketplacePage: (props: Record<string, unknown>) => {
    useEffect(() => {
      marketplace.mounts += 1
      return () => { marketplace.unmounts += 1 }
    }, [])
    marketplace.props.push(props)
    marketplace.lastClient = props.appClient
    return null
  },
}))

vi.mock('@sdkwork/skills-app-sdk', () => ({
  createSkillsAppClient: sdkMocks.createSkillsAppClient.mockReturnValue(sdkMocks.skillsClient),
}))

vi.mock('../src/client/SkillsCatalogPage.tsx', () => ({
  SkillsCatalogPage: skillsPage.render,
}))

vi.mock('@sdkwork/drive-app-sdk', () => ({
  createDriveAppClient: sdkMocks.createDriveAppClient.mockReturnValue(sdkMocks.driveClient),
}))

vi.mock('@deepseek-ai/dsh-client-ui-sdkwork-iam/sdkwork-global-token-manager', () => ({
  getSdkworkGlobalTokenManager: () => sdkMocks.tokenManager,
  syncSdkworkGlobalTokenManager: sdkMocks.syncTokens,
}))

import {
  configureMarketsHost,
  createMarketsHostRuntime,
  marketHostId,
  marketplaceInstallSpec,
  MarketSyncError,
  pinMarketplaceGitSpec,
  MarketsApp,
  SkillsCatalogSurface,
  SdkworkPluginsMarketplace,
  pluginsInstallSpec,
  toMarketsSession,
  type MarketsHostEnvironment,
  type MarketsHostIamFace,
  type MarketsHostLocale,
  type MarketsHostTheme,
} from '../src/client/marketsHost.ts'
import {
  SKILLHUB_IMPORT_GIT_ROUTE, SKILLHUB_IMPORT_ROUTE,
} from '@deepseek-ai/dsh-sdkwork-skillhub/shared'

/** Translate seat double: the dictionary key is its own copy. */
const t = (key: string): string => key

beforeEach(() => {
  sdkMocks.pluginsClient.plugins.pluginInstallations.update.mockReset()
  sdkMocks.createSkillsAppClient.mockClear()
  sdkMocks.syncTokens.mockClear()
  skillsPage.render.mockClear()
  marketplace.mounts = 0
  marketplace.unmounts = 0
  marketplace.props.length = 0
  marketplace.lastClient = undefined
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

function settledStore(phase: 'done' | 'failed' = 'done') {
  const install = { spec: 'demo-plugin@1.0.0', phase, log: [] }
  return {
    openInstall: vi.fn(),
    runInstall: vi.fn().mockResolvedValue(undefined),
    refresh: vi.fn().mockResolvedValue(undefined),
    getSnapshot: () => ({ read: { status: 'ready' as const, snapshot: { bundles: [] } }, install }),
    updatePlugin: vi.fn().mockResolvedValue(undefined),
    removePlugin: vi.fn().mockResolvedValue(undefined),
  }
}

function harness(initial: {
  baseUrl?: string
  accessToken?: string
  session?: Parameters<typeof toMarketsSession>[0]
  language?: string
  colorScheme?: 'light' | 'dark'
}) {
  let environmentListener: (() => void) | undefined
  let iamListener: (() => void) | undefined
  let localeListener: (() => void) | undefined
  let themeListener: (() => void) | undefined
  let colorScheme: 'light' | 'dark' = initial.colorScheme ?? 'light'
  const env: MarketsHostEnvironment = {
    apiBaseUrl: () => initial.baseUrl ?? 'https://fixture.example',
    accessToken: () => initial.accessToken ?? '',
    subscribe: (listener) => {
      environmentListener = listener
      return () => { environmentListener = undefined }
    },
  }
  const openSignIn = vi.fn()
  const openSignInOverlay = vi.fn()
  const iam: MarketsHostIamFace = {
    controller: {
      getState: () => ({ session: initial.session ?? null }),
      subscribe: (listener) => {
        iamListener = listener
        return () => { iamListener = undefined }
      },
    },
    openSignIn,
    openSignInOverlay,
  }
  const locale: MarketsHostLocale = {
    getSnapshot: () => ({ active: initial.language ?? 'zh' }),
    subscribe: (listener) => {
      localeListener = listener
      return () => { localeListener = undefined }
    },
  }
  const theme: MarketsHostTheme = {
    getColorScheme: () => colorScheme,
    subscribe: (listener) => {
      themeListener = listener
      return () => { themeListener = undefined }
    },
  }
  return {
    env, iam, locale, theme, openSignIn, openSignInOverlay,
    tokenManager: createTokenManager(),
    fireEnvironment: () => { environmentListener?.() },
    fireIam: () => { iamListener?.() },
    fireLocale: () => { localeListener?.() },
    fireTheme: () => { themeListener?.() },
    setColorScheme: (next: 'light' | 'dark') => { colorScheme = next },
  }
}

describe('toMarketsSession', () => {
  it('maps credentials and user profile, trimming tokens', () => {
    expect(toMarketsSession({
      accessToken: ' access ',
      authToken: 'auth',
      refreshToken: 'refresh',
      sessionId: 'session',
      user: { id: 'user', displayName: 'Ada' },
    }, '')).toEqual({
      authToken: 'auth',
      accessToken: 'access',
      refreshToken: 'refresh',
      sessionId: 'session',
      user: { id: 'user', displayName: 'Ada' },
    })
  })

  it('falls back to the static environment token when no IAM session exists', () => {
    expect(toMarketsSession(null, ' static ')).toEqual({ accessToken: 'static' })
  })

  it('returns null when neither session nor static token carries credentials', () => {
    expect(toMarketsSession(null, '')).toBeNull()
    expect(toMarketsSession({ user: { id: 'u' } }, '')).toBeNull()
  })

  it('forwards the signed-in tenant, organization and session context', () => {
    expect(toMarketsSession({
      accessToken: ' access ',
      authToken: 'auth',
      user: { id: 'user' },
      context: {
        appId: 'sdkwork-birdcoder',
        authLevel: 'password',
        dataScope: ['app'],
        deploymentMode: 'saas',
        environment: 'prod',
        permissionScope: ['iam:self'],
        sessionId: 'session',
        tenantId: 'tenant',
        userId: 'user',
        organizationId: '42',
        loginScope: 'ORGANIZATION',
      },
    }, '')).toEqual({
      authToken: 'auth',
      accessToken: 'access',
      user: { id: 'user' },
      context: {
        appId: 'sdkwork-birdcoder',
        authLevel: 'password',
        dataScope: ['app'],
        deploymentMode: 'saas',
        environment: 'prod',
        permissionScope: ['iam:self'],
        sessionId: 'session',
        tenantId: 'tenant',
        userId: 'user',
        organizationId: '42',
        loginScope: 'ORGANIZATION',
      },
    })
    // A partial context still identifies the account for remounting but is not
    // forwarded as an application context to the embedded session store.
    expect(toMarketsSession({
      accessToken: 'access',
      context: { tenantId: 'tenant', userId: 'user' },
    }, '')).toEqual({ accessToken: 'access' })
  })
})

describe('MarketsHostRuntime', () => {
  it('normalizes Problems returned by the plugin marketplace catalog client', async () => {
    const adapter = createMarketsHostRuntime(harness({ baseUrl: 'https://gw.example', accessToken: 'static-token' }))
    sdkMocks.pluginsClient.plugins.marketplace.list.mockRejectedValueOnce(Object.assign(new Error('request failed'), {
      httpStatus: 403,
      problem: {
        status: 403,
        code: 40304,
        title: 'Organization login required',
        detail: 'This catalog requires an organization login.',
        traceId: 'trace-plugin-catalog',
      },
    }))
    await expect(adapter.getPluginsMarketplaceHost().client.plugins.marketplace.list({})).rejects.toMatchObject({
      name: 'Error',
      httpStatus: 403,
      message: 'This catalog requires an organization login.',
    })
    adapter.dispose()
  })

  it('creates Plugins and Drive SDK clients against the active gateway with shared IAM tokens', () => {
    const h = harness({ baseUrl: 'https://gw.example/', accessToken: 'static-token' })
    const adapter = createMarketsHostRuntime(h)
    const marketplace = adapter.getPluginsMarketplaceHost()

    expect(typeof marketplace.client.plugins.marketplace.list).toBe('function')
    expect(marketplace.client).toBe(adapter.getPluginsMarketplaceHost().client)
    expect(marketplace.canInstall).toBe(true)
    expect(sdkMocks.createPluginsAppClient).toHaveBeenCalledWith(expect.objectContaining({
      baseUrl: 'https://gw.example/',
      authMode: 'dual-token',
      tokenManager: h.tokenManager,
    }))
    expect(sdkMocks.createDriveAppClient).toHaveBeenCalledWith(expect.objectContaining({
      baseUrl: 'https://gw.example/',
      authMode: 'dual-token',
      tokenManager: h.tokenManager,
    }))
    adapter.dispose()
  })

  it('keeps Skills SDK creation lazy behind injected callbacks', () => {
    const h = harness({ baseUrl: 'https://gw.example' })
    const adapter = createMarketsHostRuntime(h)
    expect(adapter.hooks.hostSnapshot.getSnapshot()).toMatchObject({
      apiBaseUrl: 'https://gw.example',
    })
    expect(adapter.skillsCatalog.listMarketplace).toBeTypeOf('function')
    expect(adapter.skillsCatalog.createInstallation).toBeTypeOf('function')
    expect(adapter.skillsCatalog.listFeaturedShelves).toBeTypeOf('function')
    expect(sdkMocks.createSkillsAppClient).not.toHaveBeenCalled()
    expect(sdkMocks.syncTokens).not.toHaveBeenCalled()
    adapter.dispose()
  })

  it('reads curated skill shelves through the Skills App API', async () => {
    const h = harness({ baseUrl: 'https://gw.example' })
    const adapter = createMarketsHostRuntime(h)
    const shelves = sdkMocks.skillsClient.skills.featuredShelves.list
    shelves.mockClear()
    shelves.mockResolvedValue({ items: [{ shelfCode: 'picks' }] })

    const result = await adapter.skillsCatalog.listFeaturedShelves?.({ scope: 'skill' })

    expect(shelves).toHaveBeenCalledWith({ scope: 'skill' })
    expect(result?.items).toEqual([{ shelfCode: 'picks' }])
    adapter.dispose()
  })

  it('creates and caches the Skills SDK client with shared IAM tokens', () => {
    const session = { accessToken: 'iam-token', user: { id: 'user' } }
    const h = harness({ baseUrl: 'https://gw.example', session })
    const adapter = createMarketsHostRuntime(h)

    expect(adapter.getSkillsCatalogClient()).toBe(sdkMocks.skillsClient)
    expect(adapter.getSkillsCatalogClient()).toBe(sdkMocks.skillsClient)
    expect(sdkMocks.createSkillsAppClient).toHaveBeenCalledTimes(1)
    expect(sdkMocks.createSkillsAppClient).toHaveBeenCalledWith(expect.objectContaining({
      baseUrl: 'https://gw.example',
      authMode: 'dual-token',
      tokenManager: h.tokenManager,
    }))
    adapter.dispose()
  })

  it('forwards catalog inputs and remounts it when the signed-in identity changes', () => {
    const h = harness({
      baseUrl: 'https://gw.example',
      session: { accessToken: 'token-a', context: { tenantId: 'tenant', userId: 'user-a' } },
    })
    const adapter = createMarketsHostRuntime(h)
    adapter.start()
    const onClearSearch = vi.fn()
    const onInstalledCountChange = vi.fn()
    const onAdded = vi.fn()
    const onAddFailed = vi.fn()
    const onImported = vi.fn()
    const onCloseInstalled = vi.fn()
    const actions = adapter.skillsCatalog
    const requestSignIn = () => { adapter.requestSignIn() }
    const renderCatalog = (snapshot: ReturnType<typeof adapter.getHostSnapshot>) => (
      createElement(SkillsCatalogSurface, {
        t,
        snapshot,
        actions,
        requestSignIn,
        onInstalledCountChange,
        onAdded,
        onAddFailed,
        onImported,
        importRequest: 2,
        installedOpen: true,
        onCloseInstalled,
        searchQuery: 'docs',
        onClearSearch,
      })
    )
    try {
      const view = render(renderCatalog(adapter.getHostSnapshot()))
      expect(view.getByText('skills-catalog')).toBeTruthy()
      expect(skillsPage.render.mock.calls[0][0]).toMatchObject({
        actions,
        searchQuery: 'docs',
        onClearSearch,
        onInstalledCountChange,
        onAdded,
        onAddFailed,
        onImported,
        importRequest: 2,
        // The installed page's switch travels through this surface to the page;
        // dropping it here leaves the chip press with nowhere to land.
        installedOpen: true,
        onCloseInstalled,
        locale: 'zh-CN',
      })
      expect(skillsPage.render.mock.calls[0][0].actions).toBe(actions)

      h.iam.controller.getState = () => ({
        session: { accessToken: 'token-b', context: { tenantId: 'tenant', userId: 'user-b' } },
      })
      act(() => { h.fireIam() })
      view.rerender(renderCatalog(adapter.getHostSnapshot()))
      expect(skillsPage.render).toHaveBeenCalledTimes(2)
      expect(skillsPage.render.mock.calls[1][0].actions).toBe(actions)
    } finally {
      adapter.dispose()
    }
  })

  it('reads the composed snapshot from env, iam, and locale', () => {
    const h = harness({
      baseUrl: 'https://gw.example',
      accessToken: 'static-token',
      session: { accessToken: 'iam-token', user: { id: 'u1' } },
      language: 'zh',
    })
    const runtime = createMarketsHostRuntime(h)
    const snapshot = runtime.getHostSnapshot()
    expect(snapshot.apiBaseUrl).toBe('https://gw.example')
    // An IAM session supersedes the static token (no accessToken prop).
    expect(snapshot.accessToken).toBe('')
    expect(snapshot.session?.accessToken).toBe('iam-token')
    expect(snapshot.locale).toBe('zh-CN')
    expect(snapshot.environmentRevision).toBe(0)
  })

  it('serves the static token when anonymous', () => {
    const h = harness({ baseUrl: 'https://gw.example', accessToken: 'static' })
    const runtime = createMarketsHostRuntime(h)
    runtime.start()
    const snapshot = runtime.getHostSnapshot()
    expect(snapshot.accessToken).toBe('static')
    // With no IAM session the static token rides the session snapshot
    // (toMarketsSession(null, 'static') → { accessToken: 'static' }).
    expect(snapshot.session).toEqual({ accessToken: 'static' })
    // …but it is an application credential, not a user bearer: the gateway
    // rejects app-api without `Authorization: Bearer <auth_token>`, so the
    // catalogs show their sign-in face instead of firing requests that cannot
    // succeed.
    expect(snapshot.authenticated).toBe(false)
    runtime.dispose()
  })

  it('treats an IAM bearer as the catalog credential', () => {
    const withAuth = harness({ baseUrl: 'https://gw.example', session: { authToken: 'auth' } })
    const authRuntime = createMarketsHostRuntime(withAuth)
    authRuntime.start()
    expect(authRuntime.getHostSnapshot().authenticated).toBe(true)
    authRuntime.dispose()

    const withAccess = harness({ baseUrl: 'https://gw.example', session: { accessToken: 'access' } })
    const accessRuntime = createMarketsHostRuntime(withAccess)
    accessRuntime.start()
    expect(accessRuntime.getHostSnapshot().authenticated).toBe(true)
    accessRuntime.dispose()

    const refreshOnly = harness({ baseUrl: 'https://gw.example', session: { refreshToken: 'refresh' } })
    const refreshRuntime = createMarketsHostRuntime(refreshOnly)
    refreshRuntime.start()
    expect(refreshRuntime.getHostSnapshot().authenticated).toBe(false)
    refreshRuntime.dispose()
  })

  it('offers the sign-in overlay from a gated catalog', () => {
    const h = harness({ baseUrl: 'https://gw.example', accessToken: 'static' })
    const adapter = createMarketsHostRuntime(h)
    adapter.start()
    try {
      const view = render(createElement(SkillsCatalogSurface, {
        t,
        snapshot: adapter.getHostSnapshot(),
        actions: adapter.skillsCatalog,
        requestSignIn: () => { adapter.requestSignIn() },
        onInstalledCountChange: vi.fn(),
        onAdded: vi.fn(),
        onAddFailed: vi.fn(),
      }))
      expect(view.getByText('surface.auth.title')).toBeTruthy()
      fireEvent.click(view.getByRole('button', { name: 'surface.auth.action' }))
      // The modal entry keeps the market on screen behind the overlay, and it
      // does not short-circuit on a session that only carries a refresh token.
      expect(h.openSignInOverlay).toHaveBeenCalledTimes(1)
      expect(h.openSignIn).not.toHaveBeenCalled()
    } finally {
      adapter.dispose()
    }
  })

  it('caches the snapshot until an input changes', () => {
    const h = harness({ baseUrl: 'https://gw.example' })
    const runtime = createMarketsHostRuntime(h)
    runtime.start()
    const first = runtime.getHostSnapshot()
    expect(runtime.getHostSnapshot()).toBe(first)
    h.fireLocale()
    expect(runtime.getHostSnapshot()).not.toBe(first)
    runtime.dispose()
  })

  it('carries the resolved color scheme and republishes when the application theme changes', () => {
    const h = harness({ baseUrl: 'https://gw.example', colorScheme: 'light' })
    const runtime = createMarketsHostRuntime(h)
    runtime.start()
    // Embedded surfaces are separate documents, so the scheme is data the page
    // hands the frame instead of something it could inherit.
    expect(runtime.getHostSnapshot().colorScheme).toBe('light')
    const first = runtime.getHostSnapshot()
    h.setColorScheme('dark')
    h.fireTheme()
    expect(runtime.getHostSnapshot()).not.toBe(first)
    expect(runtime.getHostSnapshot().colorScheme).toBe('dark')
    runtime.dispose()
  })

  it('bumps the environment revision on environment changes', () => {
    const h = harness({ baseUrl: 'https://gw.example' })
    const runtime = createMarketsHostRuntime(h)
    runtime.start()
    expect(runtime.getEnvironmentRevision()).toBe(0)
    h.fireEnvironment()
    expect(runtime.getEnvironmentRevision()).toBe(1)
    runtime.dispose()
  })

  it('notifies subscribers and stops after disposal', () => {
    const h = harness({ baseUrl: 'https://gw.example' })
    const runtime = createMarketsHostRuntime(h)
    const listener = vi.fn()
    const stop = runtime.start()
    runtime.subscribe(listener)
    h.fireIam()
    expect(listener).toHaveBeenCalledTimes(1)
    stop()
    h.fireIam()
    expect(listener).toHaveBeenCalledTimes(1)
  })

  it('reports whether the surface holds a user bearer for app-api', () => {
    const anonymous = createMarketsHostRuntime(harness({ baseUrl: 'https://gw.example' }))
    expect(anonymous.getHostSnapshot().authenticated).toBe(false)
    const session = createMarketsHostRuntime(harness({
      baseUrl: 'https://gw.example',
      session: { accessToken: 'iam-token' },
    }))
    expect(session.getHostSnapshot().authenticated).toBe(true)
    // The static environment token is the application credential, not a user
    // bearer: app-api still requires `Authorization: Bearer <auth_token>`, so a
    // deployment that only carries it sees the sign-in face rather than a
    // catalog whose every request is rejected.
    const statically = createMarketsHostRuntime(harness({
      baseUrl: 'https://gw.example',
      accessToken: 'static-token',
    }))
    expect(statically.getHostSnapshot().authenticated).toBe(false)
  })

  it('hands the sign-in gesture to the modal login entry', () => {
    const h = harness({ baseUrl: 'https://gw.example' })
    const runtime = createMarketsHostRuntime(h)
    runtime.requestSignIn()
    expect(h.openSignInOverlay).toHaveBeenCalledOnce()
    expect(h.openSignIn).not.toHaveBeenCalled()
  })

  it('falls back to the settings sign-in entry when the face has no overlay', () => {
    const h = harness({ baseUrl: 'https://gw.example' })
    const withoutOverlay = createMarketsHostRuntime({
      ...h,
      iam: { controller: h.iam.controller, openSignIn: h.iam.openSignIn },
    })
    withoutOverlay.requestSignIn()
    expect(h.openSignIn).toHaveBeenCalledOnce()
    expect(h.openSignInOverlay).not.toHaveBeenCalled()
  })

  it('keys the catalog by the signed-in identity so an account switch remounts it', () => {
    const h = harness({
      baseUrl: 'https://gw.example',
      session: { accessToken: 'token-a', context: { tenantId: 'tenant', userId: 'user-a' } },
    })
    const runtime = createMarketsHostRuntime(h)
    runtime.start()
    expect(runtime.getIdentityKey()).toBe('tenant:user-a')
    expect(runtime.getHostSnapshot().identityKey).toBe('tenant:user-a')

    h.iam.controller.getState = () => ({
      session: { accessToken: 'token-b', context: { tenantId: 'tenant', userId: 'user-b' } },
    })
    h.fireIam()
    expect(runtime.getIdentityKey()).toBe('tenant:user-b')
    expect(runtime.getHostSnapshot().identityKey).toBe('tenant:user-b')
    expect(runtime.getEnvironmentRevision()).toBe(0)
    runtime.dispose()
  })

  it('distinguishes TENANT and ORGANIZATION scopes for the same user', () => {
    const h = harness({
      baseUrl: 'https://gw.example',
      session: {
        accessToken: 'tenant-token',
        authToken: 'auth',
        context: { tenantId: 'tenant', userId: 'user-a', organizationId: '0' },
      },
    })
    const runtime = createMarketsHostRuntime(h)
    runtime.start()
    expect(runtime.getIdentityKey()).toBe('tenant:user-a')

    h.iam.controller.getState = () => ({
      session: {
        accessToken: 'org-token',
        authToken: 'auth',
        context: { tenantId: 'tenant', userId: 'user-a', organizationId: '42' },
      },
    })
    h.fireIam()
    expect(runtime.getIdentityKey()).toBe('tenant:42:user-a')
    expect(runtime.getHostSnapshot().identityKey).toBe('tenant:42:user-a')

    h.iam.controller.getState = () => ({
      session: {
        accessToken: 'org-b-token',
        authToken: 'auth',
        context: { tenantId: 'tenant', userId: 'user-a', organizationId: '43' },
      },
    })
    h.fireIam()
    expect(runtime.getIdentityKey()).toBe('tenant:43:user-a')
    runtime.dispose()
  })

  it('falls back to the profile id and reads an anonymous session as no identity', () => {
    const signedIn = createMarketsHostRuntime(harness({
      baseUrl: 'https://gw.example',
      session: { accessToken: 'token', user: { id: 'user-a' }, context: { tenantId: 'tenant' } },
    }))
    expect(signedIn.getIdentityKey()).toBe('tenant:user-a')
    expect(createMarketsHostRuntime(harness({ baseUrl: 'https://gw.example' })).getIdentityKey()).toBe('')
  })
})

describe('pluginsInstallSpec', () => {
  it('preserves git refs and subdirectories for the Host plugin manager', async () => {
    const spec = await pluginsInstallSpec({
      kind: 'git',
      repositoryUrl: 'https://github.com/sdkwork/plugins.git',
      repositoryPath: 'plugins/calendar',
      gitRef: 'v1.2.3',
    }, {} as never)
    expect(spec).toBe('git+https://github.com/sdkwork/plugins.git#v1.2.3&path:/plugins/calendar')
  })

  it('resolves a Drive archive URL and carries its SHA-256 into validation', async () => {
    const checksum = 'a'.repeat(64)
    const download = vi.fn().mockResolvedValue({ signedSourceUrl: 'https://cdn.example.com/calendar.zip' })
    const driveClient = {
      drive: { nodes: { downloadUrls: { retrieve: download } } },
    }
    const spec = await pluginsInstallSpec({
      kind: 'drive_file',
      driveUri: 'drive://spaces/plugins/nodes/calendar-archive',
      checksumSha256: checksum,
    }, driveClient as never)
    expect(download).toHaveBeenCalledWith('calendar-archive')
    expect(spec).toBe(`https://cdn.example.com/calendar.zip#sha256=${checksum}`)
  })

  it('resolves a Drive directory through a download package', async () => {
    const create = vi.fn().mockResolvedValue({ signedSourceUrl: 'https://cdn.example.com/plugins.zip' })
    const driveClient = { drive: { downloadPackages: { create } } }
    const spec = await pluginsInstallSpec({
      kind: 'drive_directory',
      driveUri: 'drive://spaces/plugins/nodes/calendar-directory',
    }, driveClient as never)
    expect(create).toHaveBeenCalledWith({ nodeIds: ['calendar-directory'], packageName: 'sdkwork-plugin.zip' })
    expect(spec).toBe('https://cdn.example.com/plugins.zip')
  })

  it('falls back to the Download URL when a Drive grant carries no signed source', async () => {
    const checksum = 'b'.repeat(64)
    const retrieve = vi.fn().mockResolvedValue({
      signedSourceUrl: '',
      downloadUrl: 'https://cdn.example.com/calendar-fallback.zip',
    })
    const driveClient = { drive: { nodes: { downloadUrls: { retrieve } } } }
    const spec = await pluginsInstallSpec({
      kind: 'drive_file',
      driveUri: 'drive://spaces/plugins/nodes/calendar-archive',
      checksumSha256: checksum,
    }, driveClient as never)
    expect(spec).toBe(`https://cdn.example.com/calendar-fallback.zip#sha256=${checksum}`)

    const create = vi.fn().mockResolvedValue({
      signedSourceUrl: '',
      downloadUrl: 'https://cdn.example.com/directory-fallback.zip',
    })
    const directorySpec = await pluginsInstallSpec({
      kind: 'drive_directory',
      driveUri: 'drive://spaces/plugins/nodes/calendar-directory',
    }, { drive: { downloadPackages: { create } } } as never)
    expect(directorySpec).toBe('https://cdn.example.com/directory-fallback.zip')
  })

  it('rejects an uploaded archive source that has no downloadable representation', async () => {
    await expect(pluginsInstallSpec({
      kind: 'upload',
      storageKey: `${'c'.repeat(64)}.zip`,
      checksumSha256: 'c'.repeat(64),
      sizeBytes: '2048',
    }, {} as never)).rejects.toMatchObject({
      name: 'MarketInstallError',
      problem: 'unsupported-source',
    })
  })

  it('rejects malformed Drive URIs before calling the Drive SDK', async () => {
    const retrieve = vi.fn()
    await expect(pluginsInstallSpec({
      kind: 'drive_file',
      driveUri: 'https://example.com/file',
      checksumSha256: 'a'.repeat(64),
    }, { drive: { nodes: { downloadUrls: { retrieve } } } } as never)).rejects.toThrow('Plugin Drive source is invalid')
    expect(retrieve).not.toHaveBeenCalled()
  })

  it('rejects a Drive file without a valid checksum before downloading it', async () => {
    const retrieve = vi.fn()
    await expect(pluginsInstallSpec({
      kind: 'drive_file',
      driveUri: 'drive://spaces/plugins/nodes/archive',
      checksumSha256: 'bad-hash',
    }, { drive: { nodes: { downloadUrls: { retrieve } } } } as never)).rejects.toThrow('Plugin artifact checksum is invalid')
    expect(retrieve).not.toHaveBeenCalled()
  })
})

describe('marketplaceInstallSpec', () => {
  it('pins an imported npm entry to the catalog version', () => {
    expect(marketplaceInstallSpec({
      marketplaceMetadata: {
        provider: 'dsh-market',
        npmPackage: '@example/dsh-notify',
        version: '1.2.3',
      },
    } as never)).toBe('@example/dsh-notify@1.2.3')
  })

  it('maps top-level saved catalog fields when the imported metadata projection is absent', () => {
    expect(marketplaceInstallSpec({
      npmPackage: '@scope/top-level',
      registryVersion: '2.3.4',
    } as never)).toBe('@scope/top-level@2.3.4')
    expect(marketplaceInstallSpec({
      repositoryUrl: 'https://github.com/example/plugins',
      repositoryPath: 'packages/calendar',
      repositoryRef: 'v1.4.0',
    } as never)).toBe('git+https://github.com/example/plugins.git#v1.4.0&path:/packages/calendar')
  })

  it('maps the typed SDKWork dsh-market projection without using display install text', () => {
    expect(marketplaceInstallSpec({
      marketplaceMetadata: {
        provider: 'dsh-market',
        npmPackage: 'sdkwork-plugin',
        version: '2.0.0',
        install: 'dsh plugin add sdkwork-plugin',
      },
    } as never)).toBe('sdkwork-plugin@2.0.0')
    expect(marketplaceInstallSpec({
      marketplaceMetadata: {
        provider: 'dsh-market',
        repositoryUrl: 'https://github.com/example/plugins.git',
        repositoryPath: 'packages/calendar',
      },
    } as never)).toBe('git+https://github.com/example/plugins.git#HEAD&path:/packages/calendar')
  })

  it('preserves the normalized GitHub ref and package path from the catalog projection', () => {
    expect(marketplaceInstallSpec({
      marketplaceMetadata: {
        provider: 'dsh-market',
        repositoryUrl: 'https://github.com/example/plugins',
        repositoryRef: 'v3.1.0',
        repositoryPath: 'packages/calendar',
      },
    } as never)).toBe('git+https://github.com/example/plugins.git#v3.1.0&path:/packages/calendar')
  })

  it('maps a GitHub repository subdirectory to the Harness source spec', () => {
    expect(marketplaceInstallSpec({
      marketplaceMetadata: {
        provider: 'dsh-market',
        catalogUrl: 'https://awesome-dsh-plugin.com/p/example/plugins/notify/',
        repositoryUrl: 'https://github.com/example/plugins',
        repositoryPath: 'packages/notify',
      },
    } as never)).toBe('git+https://github.com/example/plugins.git#HEAD&path:/packages/notify')
  })

  it('maps a release archive through the source validator', () => {
    expect(marketplaceInstallSpec({
      marketplaceMetadata: {
        provider: 'dsh-market',
        tarball: 'https://github.com/example/notify/releases/download/v1.2.3/notify.tgz',
        repositoryUrl: 'https://github.com/example/notify',
      },
    } as never)).toBe('archive+https://github.com/example/notify/releases/download/v1.2.3/notify.tgz')
  })

  it('does not treat display-only or unsupported metadata as an install target', () => {
    expect(marketplaceInstallSpec({
      marketplaceMetadata: {
        provider: 'dsh-market',
        install: 'dsh plugin --profile web add @example/notifier',
        url: 'https://example.com/not-a-plugin-page',
      },
    } as never)).toBeUndefined()
    expect(marketplaceInstallSpec({
      marketplaceMetadata: {
        provider: 'other-catalog',
        npm: '@example/notifier',
      },
    } as never)).toBeUndefined()
  })

  it('falls back to a valid repository when an optional tarball is malformed', () => {
    expect(marketplaceInstallSpec({
      marketplaceMetadata: {
        provider: 'dsh-market',
        tarballUrl: 'https://example.com/not-a-plugin.txt',
        repositoryUrl: 'https://github.com/example/plugin',
      },
    } as never)).toBe('git+https://github.com/example/plugin.git')
  })

  it('rejects a release archive from a different GitHub repository', () => {
    expect(marketplaceInstallSpec({
      marketplaceMetadata: {
        provider: 'dsh-market',
        tarballUrl: 'https://github.com/other/plugin/releases/download/v1/plugin.tgz',
        repositoryUrl: 'https://github.com/example/plugin',
      },
    } as never)).toBe('git+https://github.com/example/plugin.git')
  })

  it('runs imported metadata through the existing inspect-and-install store flow', async () => {
    const adapter = createMarketsHostRuntime(harness({
      baseUrl: 'https://gw.example',
      session: { accessToken: 'iam-token' },
    }))
    const store = settledStore()
    await adapter.getPluginsMarketplaceHost().install({
      pluginKey: 'dsh-plugin',
      marketplaceMetadata: {
        provider: 'dsh-market',
        npmPackage: 'sdkwork-plugin',
        version: '2.0.0',
      },
    } as never, store as never)
    expect(store.openInstall).toHaveBeenCalledWith('sdkwork-plugin@2.0.0')
    expect(store.runInstall).toHaveBeenCalledOnce()
    expect(sdkMocks.pluginsClient.plugins.pluginInstallations.update).toHaveBeenCalledWith('web-anonymous', {
      pluginKey: 'dsh-plugin',
      action: 'installed',
      packageName: 'sdkwork-plugin',
      version: '2.0.0',
      installSpec: 'sdkwork-plugin@2.0.0',
    })
    adapter.dispose()
  })

  it('falls back to the imported catalog projection when the record carries no target', async () => {
    const adapter = createMarketsHostRuntime(harness({
      baseUrl: 'https://gw.example',
      session: { accessToken: 'iam-token' },
    }))
    const store = settledStore()
    await adapter.getPluginsMarketplaceHost().install({
      pluginKey: 'dsh-demo',
      marketplaceMetadata: {
        provider: 'dsh-market',
        npmPackage: 'demo-plugin',
        version: '1.0.0',
        catalogUrl: 'https://github.com/example/demo',
      },
    } as never, store as never)
    expect(store.openInstall).toHaveBeenCalledWith('demo-plugin@1.0.0')
    adapter.dispose()
  })

  it('resolves a saved raw Drive install target before installing', async () => {
    const retrieve = sdkMocks.driveClient.drive.nodes.downloadUrls.retrieve
    const create = sdkMocks.driveClient.drive.downloadPackages.create
    retrieve.mockReset()
    create.mockReset()
    retrieve.mockRejectedValueOnce(new Error('not a file node'))
    create.mockResolvedValueOnce({ downloadUrl: 'https://cdn.example.com/plugins.zip' })
    const adapter = createMarketsHostRuntime(harness({
      baseUrl: 'https://gw.example',
      session: { accessToken: 'iam-token' },
    }))
    const store = settledStore()
    await adapter.getPluginsMarketplaceHost().install({
      pluginKey: 'drive-target',
      installTarget: { kind: 'drive', spec: 'drive://spaces/space-1/nodes/node-1', packageName: null, packageVersion: null, isDefault: true },
      installTargets: [{ kind: 'drive', spec: 'drive://spaces/space-1/nodes/node-1', packageName: null, packageVersion: null, isDefault: true }],
    } as never, store as never)
    expect(retrieve).toHaveBeenCalledWith('node-1')
    expect(create).toHaveBeenCalledWith({ nodeIds: ['node-1'], packageName: 'sdkwork-plugin.zip' })
    expect(store.openInstall).toHaveBeenCalledWith('drive+https://cdn.example.com/plugins.zip')
    adapter.dispose()
  })

  it('installs a top-level saved catalog record without metadata or source', async () => {
    const adapter = createMarketsHostRuntime(harness({
      baseUrl: 'https://gw.example',
      session: { accessToken: 'iam-token' },
    }))
    const store = settledStore()
    await adapter.getPluginsMarketplaceHost().install({
      pluginKey: 'top-level-plugin',
      npmPackage: 'top-level-plugin',
      registryVersion: '3.2.1',
    } as never, store as never)
    expect(store.openInstall).toHaveBeenCalledWith('top-level-plugin@3.2.1')
    adapter.dispose()
  })

  it('falls back to a saved install target when the saved source is an uploaded archive', async () => {
    const adapter = createMarketsHostRuntime(harness({
      baseUrl: 'https://gw.example',
      session: { accessToken: 'iam-token' },
    }))
    const store = settledStore()
    await adapter.getPluginsMarketplaceHost().install({
      pluginKey: 'uploaded-plugin',
      source: {
        kind: 'upload',
        storageKey: `${'d'.repeat(64)}.zip`,
        checksumSha256: 'd'.repeat(64),
        sizeBytes: '2048',
      },
      installTarget: {
        kind: 'archive',
        spec: 'https://cdn.example.com/uploaded-plugin.zip',
        packageName: null,
        packageVersion: null,
        isDefault: true,
      },
      installTargets: [{
        kind: 'archive',
        spec: 'https://cdn.example.com/uploaded-plugin.zip',
        packageName: null,
        packageVersion: null,
        isDefault: true,
      }],
    } as never, store as never)
    expect(store.openInstall).toHaveBeenCalledWith('https://cdn.example.com/uploaded-plugin.zip')
    expect(store.runInstall).toHaveBeenCalledOnce()
    adapter.dispose()
  })

  it('rejects an uploaded archive source with no usable install target', async () => {
    const adapter = createMarketsHostRuntime(harness({
      baseUrl: 'https://gw.example',
      session: { accessToken: 'iam-token' },
    }))
    const store = settledStore()
    await expect(adapter.getPluginsMarketplaceHost().install({
      pluginKey: 'uploaded-only',
      source: {
        kind: 'upload',
        storageKey: `${'e'.repeat(64)}.zip`,
        checksumSha256: 'e'.repeat(64),
        sizeBytes: '2048',
      },
    } as never, store as never)).rejects.toMatchObject({
      name: 'MarketInstallError',
      problem: 'unsupported-source',
    })
    expect(store.openInstall).not.toHaveBeenCalled()
    adapter.dispose()
  })

  it('falls back to a saved install target when the saved source cannot be materialized', async () => {
    const adapter = createMarketsHostRuntime(harness({
      baseUrl: 'https://gw.example',
      session: { accessToken: 'iam-token' },
    }))
    const store = settledStore()
    await adapter.getPluginsMarketplaceHost().install({
      pluginKey: 'malformed-source-plugin',
      source: {
        kind: 'drive_file',
        driveUri: 'https://example.com/not-a-drive-uri.zip',
        checksumSha256: 'f'.repeat(64),
      },
      installTarget: {
        kind: 'registry',
        spec: 'demo-plugin@5.0.0',
        packageName: 'demo-plugin',
        packageVersion: '5.0.0',
        isDefault: true,
      },
      installTargets: [{
        kind: 'registry',
        spec: 'demo-plugin@5.0.0',
        packageName: 'demo-plugin',
        packageVersion: '5.0.0',
        isDefault: true,
      }],
    } as never, store as never)
    expect(store.openInstall).toHaveBeenCalledWith('demo-plugin@5.0.0')
    adapter.dispose()
  })

  it('installs the catalog record’s own target', async () => {
    const adapter = createMarketsHostRuntime(harness({
      baseUrl: 'https://gw.example',
      session: { accessToken: 'iam-token' },
    }))
    const store = settledStore()
    await adapter.getPluginsMarketplaceHost().install({
      pluginKey: 'dsh-demo',
      installTarget: { kind: 'registry', spec: 'demo-plugin@4.5.6', packageName: 'demo-plugin', packageVersion: '4.5.6', isDefault: true },
      installTargets: [{ kind: 'registry', spec: 'demo-plugin@4.5.6', packageName: 'demo-plugin', packageVersion: '4.5.6', isDefault: true }],
      marketplaceMetadata: { provider: 'dsh-market', npmPackage: 'demo-plugin', version: '1.0.0' },
    } as never, store as never)
    expect(store.openInstall).toHaveBeenCalledWith('demo-plugin@4.5.6')
    adapter.dispose()
  })

  it('refuses to install a record with no target at all', async () => {
    const adapter = createMarketsHostRuntime(harness({
      baseUrl: 'https://gw.example',
      session: { accessToken: 'iam-token' },
    }))
    const store = { openInstall: vi.fn(), runInstall: vi.fn() }
    await expect(adapter.getPluginsMarketplaceHost().install({
      pluginKey: 'dsh-empty',
      marketplaceMetadata: { provider: 'dsh-market', install: 'dsh plugin add demo' },
    } as never, store as never)).rejects.toMatchObject({ problem: 'no-target' })
    expect(store.openInstall).not.toHaveBeenCalled()
    adapter.dispose()
  })

  it('updates and removes the installed dependency a catalog record names', async () => {
    const adapter = createMarketsHostRuntime(harness({
      baseUrl: 'https://gw.example',
      session: { accessToken: 'iam-token' },
    }))
    const host = adapter.getPluginsMarketplaceHost()
    const store = settledStore()
    const installation = { status: 'update-available' as const, packageName: 'demo-plugin', installedVersion: '1.0.0', version: '1.1.0' }
    await host.update({ pluginKey: 'dsh-demo' } as never, installation, store as never)
    expect(store.updatePlugin).toHaveBeenCalledWith('demo-plugin', '1.1.0')
    await host.remove({ pluginKey: 'dsh-demo' } as never, installation, store as never)
    expect(store.removePlugin).toHaveBeenCalledWith('demo-plugin')
    expect(sdkMocks.pluginsClient.plugins.pluginInstallations.update).toHaveBeenNthCalledWith(1, 'web-anonymous', {
      pluginKey: 'dsh-demo',
      action: 'updated',
      packageName: 'demo-plugin',
      version: '1.1.0',
    })
    expect(sdkMocks.pluginsClient.plugins.pluginInstallations.update).toHaveBeenNthCalledWith(2, 'web-anonymous', {
      pluginKey: 'dsh-demo',
      action: 'removed',
      packageName: 'demo-plugin',
      version: '1.0.0',
    })
    adapter.dispose()
  })

  it('still synchronizes after a successful install when the roster refresh fails', async () => {
    const adapter = createMarketsHostRuntime(harness({
      baseUrl: 'https://gw.example',
      session: { accessToken: 'iam-token' },
    }))
    const store = settledStore()
    store.refresh.mockRejectedValueOnce(new Error('roster unavailable'))
    await adapter.getPluginsMarketplaceHost().install({
      pluginKey: 'dsh-demo',
      marketplaceMetadata: { provider: 'dsh-market', npmPackage: 'demo-plugin', version: '1.0.0' },
    } as never, store as never)
    expect(sdkMocks.pluginsClient.plugins.pluginInstallations.update).toHaveBeenCalledWith('web-anonymous', {
      pluginKey: 'dsh-demo',
      action: 'installed',
      packageName: 'demo-plugin',
      version: '1.0.0',
      installSpec: 'demo-plugin@1.0.0',
    })
    adapter.dispose()
  })

  it('still synchronizes updates and removals when the roster refresh fails', async () => {
    const adapter = createMarketsHostRuntime(harness({
      baseUrl: 'https://gw.example',
      session: { accessToken: 'iam-token' },
    }))
    const host = adapter.getPluginsMarketplaceHost()
    const store = settledStore()
    store.refresh.mockRejectedValue(new Error('roster unavailable'))
    const installation = { status: 'update-available' as const, packageName: 'demo-plugin', installedVersion: '1.0.0', version: '1.1.0' }
    await host.update({ pluginKey: 'dsh-demo' } as never, installation, store as never)
    await host.remove({ pluginKey: 'dsh-demo' } as never, installation, store as never)
    expect(sdkMocks.pluginsClient.plugins.pluginInstallations.update).toHaveBeenNthCalledWith(1, 'web-anonymous', {
      pluginKey: 'dsh-demo',
      action: 'updated',
      packageName: 'demo-plugin',
      version: '1.1.0',
    })
    expect(sdkMocks.pluginsClient.plugins.pluginInstallations.update).toHaveBeenNthCalledWith(2, 'web-anonymous', {
      pluginKey: 'dsh-demo',
      action: 'removed',
      packageName: 'demo-plugin',
      version: '1.0.0',
    })
    adapter.dispose()
  })

  it('names the Host by its device id, with a signed-in fallback', () => {
    expect(marketHostId({ context: { deviceId: ' device-alpha ' } })).toBe('device-alpha')
    expect(marketHostId({ context: { tenantId: 't1', userId: 'u1' } })).toBe('web-t1:u1')
    expect(marketHostId(null)).toBe('web-anonymous')
  })

  it('does not persist a Host mutation the Host did not confirm', async () => {
    const adapter = createMarketsHostRuntime(harness({
      baseUrl: 'https://gw.example',
      session: { accessToken: 'iam-token' },
    }))
    const store = settledStore('failed')
    await adapter.getPluginsMarketplaceHost().install({
      pluginKey: 'dsh-demo',
      marketplaceMetadata: { provider: 'dsh-market', npmPackage: 'demo-plugin', version: '1.0.0' },
    } as never, store as never)
    expect(store.runInstall).toHaveBeenCalledOnce()
    expect(store.refresh).not.toHaveBeenCalled()
    expect(sdkMocks.pluginsClient.plugins.pluginInstallations.update).not.toHaveBeenCalled()
    adapter.dispose()
  })

  it('reports a database sync failure without changing the Host result', async () => {
    sdkMocks.pluginsClient.plugins.pluginInstallations.update.mockRejectedValueOnce(new Error('database offline'))
    const adapter = createMarketsHostRuntime(harness({
      baseUrl: 'https://gw.example',
      session: { accessToken: 'iam-token' },
    }))
    const store = settledStore()
    await expect(adapter.getPluginsMarketplaceHost().install({
      pluginKey: 'dsh-demo',
      marketplaceMetadata: { provider: 'dsh-market', npmPackage: 'demo-plugin', version: '1.0.0' },
    } as never, store as never)).rejects.toMatchObject({
      name: 'MarketSyncError',
      message: 'database offline',
    })
    expect(store.runInstall).toHaveBeenCalledOnce()
    adapter.dispose()
  })

  it('surfaces a ProblemDetail message from a failed installation sync', async () => {
    const problemError = Object.assign(new Error('request failed'), {
      httpStatus: 422,
      code: 'VALIDATION_ERROR',
      problem: {
        status: 422,
        code: 40001,
        title: 'Validation failed',
        detail: 'The plugin record is invalid.',
        errors: [{ field: 'pluginKey', message: 'must not be empty' }],
      },
    })
    sdkMocks.pluginsClient.plugins.pluginInstallations.update.mockRejectedValueOnce(problemError)
    const adapter = createMarketsHostRuntime(harness({
      baseUrl: 'https://gw.example',
      session: { accessToken: 'iam-token' },
    }))
    const store = settledStore()
    await expect(adapter.getPluginsMarketplaceHost().install({
      pluginKey: 'dsh-demo',
      marketplaceMetadata: { provider: 'dsh-market', npmPackage: 'demo-plugin', version: '1.0.0' },
    } as never, store as never)).rejects.toMatchObject({
      name: 'MarketSyncError',
      message: 'The plugin record is invalid. (pluginKey: must not be empty)',
    })
    adapter.dispose()
  })
})

describe('pinMarketplaceGitSpec', () => {
  it('pins a GitHub ref to the commit used by the Harness installer', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ sha: 'a'.repeat(40) }), { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)
    await expect(pinMarketplaceGitSpec({
      marketplaceMetadata: {
        provider: 'dsh-market',
        repositoryUrl: 'https://github.com/example/plugin',
        repositoryRef: 'main',
        repositoryPath: 'packages/plugin',
      },
    } as never, 'git+https://github.com/example/plugin.git#main&path:/packages/plugin')).resolves.toBe(
      `git+https://github.com/example/plugin.git#${'a'.repeat(40)}&path:/packages/plugin`,
    )
    expect(fetchMock).toHaveBeenCalledWith(
      'https://api.github.com/repos/example/plugin/commits/main',
      expect.objectContaining({ headers: expect.objectContaining({ Accept: 'application/vnd.github+json' }) }),
    )
    vi.unstubAllGlobals()
  })

  it('leaves archive specs unchanged', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    await expect(pinMarketplaceGitSpec({
      marketplaceMetadata: {
        provider: 'dsh-market',
        repositoryUrl: 'https://github.com/example/plugin',
      },
    } as never, 'archive+https://github.com/example/plugin/releases/download/v1/plugin.tgz')).resolves.toBe(
      'archive+https://github.com/example/plugin/releases/download/v1/plugin.tgz',
    )
    expect(fetchMock).not.toHaveBeenCalled()
    vi.unstubAllGlobals()
  })

  it('preserves the spec’s own ref and directory instead of re-deriving them', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ sha: 'b'.repeat(40) }), { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)
    await expect(pinMarketplaceGitSpec({
      marketplaceMetadata: {
        provider: 'dsh-market',
        repositoryUrl: 'https://github.com/example/plugin',
        repositoryPath: 'packages/other',
      },
    } as never, 'git+https://github.com/example/plugin.git#v2.1.0&path:/packages/plugin')).resolves.toBe(
      `git+https://github.com/example/plugin.git#${'b'.repeat(40)}&path:/packages/plugin`,
    )
    vi.unstubAllGlobals()
  })

  it('leaves the target unpinned when GitHub ref resolution fails', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('', { status: 404 })))
    await expect(pinMarketplaceGitSpec({
      marketplaceMetadata: {
        provider: 'dsh-market',
        repositoryUrl: 'https://github.com/example/plugin',
      },
    } as never, 'git+https://github.com/example/plugin.git')).resolves.toBe(
      'git+https://github.com/example/plugin.git',
    )
    vi.unstubAllGlobals()
  })
})

describe('MarketsApp', () => {
  it('renders the sign-in face while the host holds no credentials', () => {
    const h = harness({ baseUrl: 'https://gw.example' })
    const adapter = configureMarketsHost(h)
    const view = render(createElement(MarketsApp, { page: 'experts', t }))
    expect(view.container.querySelector('[data-markets-auth-required="true"]')).not.toBeNull()
    expect(view.getByText('surface.auth.title')).not.toBeNull()
    expect(view.getByText('surface.auth.detail')).not.toBeNull()
    fireEvent.click(view.getByRole('button', { name: 'surface.auth.action' }))
    expect(h.openSignInOverlay).toHaveBeenCalledOnce()
    // The catalog never mounts for a request that app-api would refuse.
    expect(view.container.querySelector('[data-sdk-surface]')).toBeNull()
    adapter.dispose()
  })

  it('gates every cloud tab on the same user bearer', () => {
    // Connectors render the embedded App Store page, plugins render the
    // marketplace, experts and skills render their catalogs: one gate, one
    // sign-in face, whichever tab is open.
    for (const page of ['experts', 'mcp'] as const) {
      const h = harness({ baseUrl: 'https://gw.example', accessToken: 'static-token' })
      const adapter = configureMarketsHost(h)
      const view = render(createElement(MarketsApp, { page, t }))
      expect(view.container.querySelector('[data-markets-auth-required="true"]')).not.toBeNull()
      expect(view.getByText('surface.auth.title')).not.toBeNull()
      fireEvent.click(view.getByRole('button', { name: 'surface.auth.action' }))
      expect(h.openSignInOverlay).toHaveBeenCalledOnce()
      adapter.dispose()
      cleanup()
    }
  })

  it('remounts the plugins marketplace when the login scope or organization changes', () => {
    const h = harness({
      baseUrl: 'https://gw.example',
      session: {
        accessToken: 'tenant-token',
        authToken: 'auth',
        context: { tenantId: 'tenant', userId: 'user-a', organizationId: '0' },
      },
    })
    const adapter = configureMarketsHost(h)
    const props = {
      t,
      store: settledStore() as never,
      managementAvailable: true,
      installBusy: false,
      installationOf: () => undefined,
      searchQuery: '',
      onSearchChange: vi.fn(),
      onManage: vi.fn(),
      onAdd: vi.fn(),
      onSectionChange: vi.fn(),
    }
    const view = render(createElement(SdkworkPluginsMarketplace, props))
    expect(marketplace.mounts).toBe(1)
    expect(marketplace.unmounts).toBe(0)
    const tenantClient = marketplace.lastClient

    h.iam.controller.getState = () => ({
      session: {
        accessToken: 'org-token',
        authToken: 'auth',
        context: { tenantId: 'tenant', userId: 'user-a', organizationId: '42' },
      },
    })
    act(() => { h.fireIam() })
    view.rerender(createElement(SdkworkPluginsMarketplace, props))

    expect(marketplace.mounts).toBe(2)
    expect(marketplace.unmounts).toBe(1)
    expect(marketplace.lastClient).toBe(tenantClient)
    adapter.dispose()
  })

  it('gates the plugins marketplace on the same user bearer', () => {
    const h = harness({ baseUrl: 'https://gw.example', accessToken: 'static-token' })
    const adapter = configureMarketsHost(h)
    const view = render(createElement(SdkworkPluginsMarketplace, {
      t,
      store: settledStore() as never,
      managementAvailable: true,
      installBusy: false,
      installationOf: () => undefined,
      searchQuery: '',
      onSearchChange: vi.fn(),
      onManage: vi.fn(),
      onAdd: vi.fn(),
      onSectionChange: vi.fn(),
    }))
    expect(view.getByText('surface.auth.title')).not.toBeNull()
    fireEvent.click(view.getByRole('button', { name: 'surface.auth.action' }))
    expect(h.openSignInOverlay).toHaveBeenCalledOnce()
    adapter.dispose()
  })

  it('mounts the catalog once the host holds a session', () => {    const h = harness({ baseUrl: 'https://gw.example', session: { accessToken: 'iam-token' } })
    const adapter = configureMarketsHost(h)
    const view = render(createElement(MarketsApp, { page: 'experts', t }))
    expect(view.container.querySelector('[data-markets-auth-required]')).toBeNull()
    expect(view.container.querySelector('[data-sdk-surface="markets-experts"]')).not.toBeNull()
    adapter.dispose()
  })

  it('keeps the unconfigured face ahead of the sign-in face', () => {
    const adapter = configureMarketsHost(harness({ baseUrl: '' }))
    const view = render(createElement(MarketsApp, { page: 'experts', t }))
    expect(view.container.querySelector('[data-markets-empty="unconfigured"]')).not.toBeNull()
    expect(view.container.querySelector('[data-markets-auth-required]')).toBeNull()
    adapter.dispose()
  })

  it('hands the catalog no plugin install port: the App Store plugin shelf is retired', () => {
    const h = harness({ baseUrl: 'https://gw.example', session: { accessToken: 'iam-token' } })
    const adapter = configureMarketsHost(h)
    render(createElement(MarketsApp, { page: 'experts', t }))
    const props = embed.props as { pluginsHost?: unknown } | undefined
    expect(props?.pluginsHost).toBeUndefined()
    adapter.dispose()
  })
})

describe('Skills artifact installation', () => {
  function importedSkill() {
    return {
      imported: {
        name: 'Alpha',
        description: 'Alpha description',
        files: [{ path: 'SKILL.md', size: 10 }],
        skill: {
          id: 'local--alpha',
          namespace: 'local',
          slug: 'alpha',
          packageKey: '',
          catalogKey: 'sdkwork-skills:package-alpha',
          version: '1.0.0',
          enabled: true,
          directory: '/skills/local--alpha',
          files: 1,
          bytes: 10,
          installedAt: '2026-01-01T00:00:00Z',
        },
      },
      restartRequired: false,
    }
  }

  const skill = { id: 'skill-alpha', packageId: 'package-alpha' } as never

  it('downloads an uploaded artifact through the Skills client and imports it locally', async () => {
    const adapter = createMarketsHostRuntime(harness({ baseUrl: 'https://gw.example', accessToken: 'token' }))
    const install = adapter.skillsCatalog.installArtifact
    if (install === undefined) throw new Error('installArtifact is missing')
    sdkMocks.skillsClient.skills.skillArtifactContent.retrieve.mockReset()
    sdkMocks.skillsClient.skills.skillArtifactContent.retrieve.mockResolvedValue(
      new Blob([new Uint8Array([1, 2, 3])], { type: 'application/zip' }),
    )
    const fetchMock = vi.fn(async () => Response.json(importedSkill()))
    vi.stubGlobal('fetch', fetchMock)
    const artifact = {
      id: 'artifact-upload',
      packageId: 'package-alpha',
      versionLabel: '1.0.0',
      source: {
        kind: 'upload',
        storageKey: `${'c'.repeat(64)}.zip`,
        checksumSha256: 'c'.repeat(64),
        sizeBytes: '3',
      },
    } as never

    await expect(install(skill, artifact)).resolves.toMatchObject({ name: 'Alpha' })
    expect(sdkMocks.skillsClient.skills.skillArtifactContent.retrieve).toHaveBeenCalledWith(
      'package-alpha',
      'artifact-upload',
      expect.objectContaining({ timeout: 60_000 }),
    )
    const [route, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(route).toBe(SKILLHUB_IMPORT_ROUTE)
    expect(JSON.parse(init.body as string)).toMatchObject({
      archive: 'AQID',
      fileName: 'skill.zip',
      catalogKey: 'sdkwork-skills:package-alpha',
      version: '1.0.0',
      checksumSha256: 'c'.repeat(64),
    })
    adapter.dispose()
  })

  it('resolves a Drive file artifact to its signed download URL', async () => {
    const adapter = createMarketsHostRuntime(harness({ baseUrl: 'https://gw.example', accessToken: 'token' }))
    const install = adapter.skillsCatalog.installArtifact
    if (install === undefined) throw new Error('installArtifact is missing')
    sdkMocks.driveClient.drive.nodes.downloadUrls.retrieve.mockReset()
    sdkMocks.driveClient.drive.nodes.downloadUrls.retrieve.mockResolvedValue({
      signedSourceUrl: 'https://signed.example/skill.zip',
      downloadUrl: 'https://fallback.example/skill.zip',
    })
    const fetchMock = vi.fn(async () => Response.json(importedSkill()))
    vi.stubGlobal('fetch', fetchMock)
    const artifact = {
      id: 'artifact-drive-file',
      versionLabel: '1.0.0',
      source: {
        kind: 'drive_file',
        driveUri: 'drive://spaces/space/nodes/node-zip',
        checksumSha256: 'd'.repeat(64),
      },
    } as never

    await install(skill, artifact)
    expect(sdkMocks.driveClient.drive.nodes.downloadUrls.retrieve).toHaveBeenCalledWith('node-zip')
    const [route, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(route).toBe(SKILLHUB_IMPORT_ROUTE)
    expect(JSON.parse(init.body as string)).toMatchObject({
      archiveUrl: 'https://signed.example/skill.zip',
      checksumSha256: 'd'.repeat(64),
      catalogKey: 'sdkwork-skills:package-alpha',
      version: '1.0.0',
    })
    adapter.dispose()
  })

  it('falls back to the Drive download URL when the signed source URL is http', async () => {
    const adapter = createMarketsHostRuntime(harness({ baseUrl: 'https://gw.example', accessToken: 'token' }))
    const install = adapter.skillsCatalog.installArtifact
    if (install === undefined) throw new Error('installArtifact is missing')
    sdkMocks.driveClient.drive.nodes.downloadUrls.retrieve.mockReset()
    sdkMocks.driveClient.drive.nodes.downloadUrls.retrieve.mockResolvedValue({
      signedSourceUrl: 'http://127.0.0.1:9000/bucket/skill.zip',
      downloadUrl: 'https://api.example.com/app/v3/api/drive/download_tokens/token',
    })
    const fetchMock = vi.fn(async () => Response.json(importedSkill()))
    vi.stubGlobal('fetch', fetchMock)
    const artifact = {
      id: 'artifact-drive-http',
      versionLabel: '1.0.0',
      source: {
        kind: 'drive_file',
        driveUri: 'drive://spaces/space/nodes/node-zip',
        checksumSha256: 'd'.repeat(64),
      },
    } as never

    await install(skill, artifact)
    const [route, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(route).toBe(SKILLHUB_IMPORT_ROUTE)
    expect(JSON.parse(init.body as string)).toMatchObject({
      archiveUrl: 'https://api.example.com/app/v3/api/drive/download_tokens/token',
    })
    adapter.dispose()
  })

  it('packages a Drive directory through the Drive download package and imports it locally', async () => {
    const adapter = createMarketsHostRuntime(harness({ baseUrl: 'https://gw.example', accessToken: 'token' }))
    const install = adapter.skillsCatalog.installArtifact
    if (install === undefined) throw new Error('installArtifact is missing')
    sdkMocks.driveClient.drive.downloadPackages.create.mockReset()
    sdkMocks.driveClient.drive.downloadPackages.create.mockResolvedValue({
      signedSourceUrl: 'https://signed.example/directory.zip',
      downloadUrl: 'https://fallback.example/directory.zip',
    })
    const fetchMock = vi.fn(async () => Response.json(importedSkill()))
    vi.stubGlobal('fetch', fetchMock)
    const artifact = {
      id: 'artifact-drive-directory',
      versionLabel: '1.0.0',
      source: { kind: 'drive_directory', driveUri: 'drive://spaces/space/nodes/node-dir' },
    } as never

    await install(skill, artifact)
    expect(sdkMocks.driveClient.drive.downloadPackages.create).toHaveBeenCalledWith({
      nodeIds: ['node-dir'],
      packageName: 'sdkwork-skill.zip',
    })
    const [route, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(route).toBe(SKILLHUB_IMPORT_ROUTE)
    expect(JSON.parse(init.body as string)).toMatchObject({
      archiveUrl: 'https://signed.example/directory.zip',
      catalogKey: 'sdkwork-skills:package-alpha',
      version: '1.0.0',
    })
    adapter.dispose()
  })

  it('hands a Git artifact descriptor to the Host Git import route', async () => {
    const adapter = createMarketsHostRuntime(harness({ baseUrl: 'https://gw.example', accessToken: 'token' }))
    const install = adapter.skillsCatalog.installArtifact
    if (install === undefined) throw new Error('installArtifact is missing')
    const fetchMock = vi.fn(async () => Response.json(importedSkill()))
    vi.stubGlobal('fetch', fetchMock)
    const artifact = {
      id: 'artifact-git',
      versionLabel: '1.0.0',
      source: {
        kind: 'git',
        repositoryUrl: 'https://example.com/skills.git',
        repositoryPath: 'skills/alpha',
        gitRef: 'v1.2.0',
      },
    } as never

    await install(skill, artifact)
    const [route, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(route).toBe(SKILLHUB_IMPORT_GIT_ROUTE)
    expect(JSON.parse(init.body as string)).toMatchObject({
      repositoryUrl: 'https://example.com/skills.git',
      repositoryPath: 'skills/alpha',
      gitRef: 'v1.2.0',
      catalogKey: 'sdkwork-skills:package-alpha',
      version: '1.0.0',
    })
    adapter.dispose()
  })
})
