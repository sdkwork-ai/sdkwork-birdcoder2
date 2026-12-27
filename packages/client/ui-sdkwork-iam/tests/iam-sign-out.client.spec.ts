/**
 * The sign-out gesture the settings surfaces and the 个人主页 section share:
 * confirmation first, then the hosted session end on the login origin — the
 * OAuth logout for a desktop (OAuth public-client) session, the hosted sign-out
 * page for a page-local one — then the local clear. The profile snapshot the
 * 个人主页 reads is covered at the same seam — it is the only account data that
 * page exposes.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { OEM_BOOT_GLOBAL } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { buildEnterpriseCertificationUrl, IamService } from '../src/client/iam-service.ts'
import type { SettingsScope } from '@deepseek-ai/dsh-client-runtime/client'
import type { EnvService } from '@deepseek-ai/dsh-client-ui-sdkwork-env/client'
import { DEFAULT_UI_IAM_SETTINGS, type UiIamSettings } from '../src/iam-settings.ts'

function scopeWith(baseUrl: string): SettingsScope<UiIamSettings> {
  return {
    getSnapshot: () => ({
      status: 'ready' as const,
      value: { ...DEFAULT_UI_IAM_SETTINGS, baseUrl },
      base: undefined,
      user: undefined,
      revision: 1,
      writable: true,
      mode: 'host' as const,
    }),
    subscribe: () => () => {},
    set: async () => {},
    unset: async () => {},
  }
}

function layout() {
  return {
    toggleSidebar: vi.fn(),
    setSidebarVisible: vi.fn(),
    openDetails: vi.fn(),
    closeDetails: vi.fn(),
    setMode: vi.fn(),
  } as never
}

interface EnvOverrides {
  apiBaseUrl?: string
  appId?: string
  cloudRouterUrl?: string
  environment?: 'development' | 'testing' | 'production'
}

function envOf(over: EnvOverrides = {}): EnvService {
  const current = {
    apiBaseUrl: 'https://api.birdcoder.com',
    appId: 'sdkwork-birdcoder',
    cloudRouterUrl: 'https://platform.birdcoder.com',
    environment: 'production' as const,
    ...over,
  }
  return {
    isConfigured: () => current.apiBaseUrl.trim() !== '',
    apiBaseUrl: () => current.apiBaseUrl,
    appId: () => current.appId,
    accessToken: () => '',
    cloudRouterUrl: () => current.cloudRouterUrl,
    currentEnvironment: () => current.environment,
    subscribe: () => () => {},
  } as unknown as EnvService
}

function signedInService(over: EnvOverrides = {}): IamService {
  const service = new IamService(scopeWith('https://api.birdcoder.com'), envOf(over), layout())
  service.controller.applySession({
    accessToken: 'at',
    authToken: 'auth',
    context: { organizationId: '0', tenantId: '100001' },
    user: { id: 'u1', displayName: 'Bird Coder', email: 'bird@example.com', username: 'bird' },
  })
  return service
}

const originalOpen = Object.getOwnPropertyDescriptor(globalThis, 'open')

afterEach(() => {
  Reflect.deleteProperty(globalThis, OEM_BOOT_GLOBAL)
  Reflect.deleteProperty(globalThis, 'sdkworkDesktop')
  Reflect.deleteProperty(globalThis, 'dshDesktop')
  if (originalOpen === undefined) {
    Reflect.deleteProperty(globalThis, 'open')
  } else {
    Object.defineProperty(globalThis, 'open', originalOpen)
  }
  vi.restoreAllMocks()
})

function stubWindowOpen(): ReturnType<typeof vi.fn> {
  const open = vi.fn().mockReturnValue(null)
  Object.defineProperty(globalThis, 'open', { value: open, configurable: true, writable: true })
  return open
}

/**
 * Expose the preload bridge a desktop shell provides. Its presence is what marks
 * the session as an OAuth public-client session rather than a page-local one.
 */
function stubDesktopBridge(): { open: ReturnType<typeof vi.fn> } {
  const open = vi.fn(async () => {})
  Reflect.set(globalThis, 'sdkworkDesktop', {
    deepLinks: { getInitialUrl: async () => null, onOpenUrl: () => () => {} },
    shellOpen: { open },
  })
  return { open }
}

describe('IamService sign-out flow', () => {
  it('asks for confirmation before touching the session', () => {
    const service = signedInService()
    const openConfirm = vi.fn()
    service.attachSignOutConfirm({ open: openConfirm, close: vi.fn() })
    const signOut = vi.spyOn(service.controller, 'signOut').mockResolvedValue(undefined)
    service.requestSignOut()
    expect(openConfirm).toHaveBeenCalledTimes(1)
    expect(signOut).not.toHaveBeenCalled()
  })

  it('is inert while signed out', () => {
    const service = new IamService(scopeWith('https://api.birdcoder.com'), envOf(), layout())
    const openConfirm = vi.fn()
    service.attachSignOutConfirm({ open: openConfirm, close: vi.fn() })
    service.requestSignOut()
    expect(openConfirm).not.toHaveBeenCalled()
  })

  it('confirms into the hosted sign-out page for a page-local session', async () => {
    const open = stubWindowOpen()
    const service = signedInService()
    const closeConfirm = vi.fn()
    service.attachSignOutConfirm({ open: vi.fn(), close: closeConfirm })
    const signOut = vi.spyOn(service.controller, 'signOut').mockResolvedValue(undefined)
    service.confirmSignOut()
    expect(closeConfirm).toHaveBeenCalledTimes(1)
    expect(open).toHaveBeenCalledWith(
      'https://platform.birdcoder.com/oauth/sign-out',
      '_blank',
      'noopener,noreferrer',
    )
    await vi.waitFor(() => { expect(signOut).toHaveBeenCalledTimes(1) })
  })

  it('ends a desktop session through the OAuth logout, scoped by its client id', async () => {
    const bridge = stubDesktopBridge()
    const open = stubWindowOpen()
    const service = signedInService()
    service.attachSignOutConfirm({ open: vi.fn(), close: vi.fn() })
    const signOut = vi.spyOn(service.controller, 'signOut').mockResolvedValue(undefined)
    expect(service.signOutUrl())
      .toBe('https://platform.birdcoder.com/oauth/logout?client_id=birdcoder')
    service.confirmSignOut()
    await vi.waitFor(() => {
      expect(bridge.open).toHaveBeenCalledWith(
        'https://platform.birdcoder.com/oauth/logout?client_id=birdcoder',
      )
    })
    // The desktop shell owns the system browser; the page never opens its own tab.
    expect(open).not.toHaveBeenCalled()
    await vi.waitFor(() => { expect(signOut).toHaveBeenCalledTimes(1) })
  })

  it('follows the OEM login origin and OAuth client instead of the CloudRouter portal origin', async () => {
    const bridge = stubDesktopBridge()
    Reflect.set(globalThis, OEM_BOOT_GLOBAL, {
      sdkwork: { iamAuthorizeBaseUrl: 'https://platform-test.birdcoder.com', iamClientId: 'acme' },
    })
    const service = signedInService()
    service.attachSignOutConfirm({ open: vi.fn(), close: vi.fn() })
    const signOut = vi.spyOn(service.controller, 'signOut').mockResolvedValue(undefined)
    expect(service.signOutUrl())
      .toBe('https://platform-test.birdcoder.com/oauth/logout?client_id=acme')
    service.confirmSignOut()
    await vi.waitFor(() => {
      expect(bridge.open).toHaveBeenCalledWith(
        'https://platform-test.birdcoder.com/oauth/logout?client_id=acme',
      )
    })
    await vi.waitFor(() => { expect(signOut).toHaveBeenCalledTimes(1) })
  })

  it('keeps the login origin when the deployment names no CloudRouter portal', () => {
    expect(signedInService({ cloudRouterUrl: '' }).signOutUrl())
      .toBe('https://platform.birdcoder.com/oauth/sign-out')
  })

  it('dismisses without ending the session', () => {
    const service = signedInService()
    const closeConfirm = vi.fn()
    service.attachSignOutConfirm({ open: vi.fn(), close: closeConfirm })
    const signOut = vi.spyOn(service.controller, 'signOut')
    service.dismissSignOut()
    expect(closeConfirm).toHaveBeenCalledTimes(1)
    expect(signOut).not.toHaveBeenCalled()
  })

  it('reports the finished sign-out to the desktop shell after revoking the session', async () => {
    stubWindowOpen()
    const order: string[] = []
    const signedOut = vi.fn(async () => { order.push('shell-notified') })
    Reflect.set(globalThis, 'dshDesktop', {
      auth: { openSignIn: async () => 'dismissed', signedOut },
    })
    const service = signedInService()
    service.attachSignOutConfirm({ open: vi.fn(), close: vi.fn() })
    vi.spyOn(service.controller, 'signOut').mockImplementation(async () => { order.push('session-revoked') })
    service.confirmSignOut()
    await vi.waitFor(() => { expect(signedOut).toHaveBeenCalledTimes(1) })
    expect(order).toEqual(['session-revoked', 'shell-notified'])
  })

  it('still ends the session when the shell cannot be notified', async () => {
    stubWindowOpen()
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    Reflect.set(globalThis, 'dshDesktop', {
      auth: {
        openSignIn: async () => 'dismissed',
        signedOut: async () => { throw new Error('closed channel') },
      },
    })
    const service = signedInService()
    service.attachSignOutConfirm({ open: vi.fn(), close: vi.fn() })
    const signOut = vi.spyOn(service.controller, 'signOut').mockResolvedValue(undefined)
    service.confirmSignOut()
    await vi.waitFor(() => { expect(signOut).toHaveBeenCalledTimes(1) })
    await vi.waitFor(() => { expect(consoleError).toHaveBeenCalled() })
  })
})

describe('IamService profile snapshot', () => {
  it('reports a personal account for the IAM personal login context', () => {
    const snapshot = signedInService().profileSnapshot()
    expect(snapshot).toMatchObject({
      signedIn: true,
      displayName: 'Bird Coder',
      email: 'bird@example.com',
      username: 'bird',
      accountId: 'u1',
      accountKind: 'personal',
      organizationId: undefined,
      tenantId: '100001',
      appId: 'sdkwork-birdcoder',
      environment: 'production',
      managementCenterUrl: 'https://platform.birdcoder.com',
      signOutAvailable: true,
      signOutUrl: 'https://platform.birdcoder.com/oauth/sign-out',
    })
  })

  it('reports the enterprise organization the session was issued for', () => {
    const service = new IamService(scopeWith('https://api.birdcoder.com'), envOf(), layout())
    service.controller.applySession({
      accessToken: 'at',
      authToken: 'auth',
      context: { organizationId: 'org-1', tenantId: 'tenant-9' },
      user: { id: 'u2', displayName: 'Acme Admin' },
    })
    expect(service.profileSnapshot()).toMatchObject({
      accountKind: 'enterprise',
      organizationId: 'org-1',
      tenantId: 'tenant-9',
    })
  })

  it('keeps one snapshot reference until a fact moves', () => {
    const service = signedInService()
    const first = service.profileSnapshot()
    expect(service.profileSnapshot()).toBe(first)
    // A session that expires resets the controller synchronously, which is the
    // state move the cache key tracks.
    service.controller.handleSessionExpired()
    const second = service.profileSnapshot()
    expect(second).not.toBe(first)
    expect(second.signedIn).toBe(false)
  })

  it('omits the management center without a CloudRouter origin and keeps the session-end URL', () => {
    expect(signedInService({ cloudRouterUrl: '' }).profileSnapshot()).toMatchObject({
      managementCenterUrl: undefined,
      signOutUrl: 'https://platform.birdcoder.com/oauth/sign-out',
    })
  })

  it('builds the platform enterprise certification URL with the reused flow path', () => {
    expect(buildEnterpriseCertificationUrl('https://platform.birdcoder.com/', 'org-1', 'unverified'))
      .toBe('https://platform.birdcoder.com/console/enterprise-certification?organizationId=org-1&resubmit=false&returnTo=/console/user')
    expect(buildEnterpriseCertificationUrl('https://platform.birdcoder.com', 'org-1', 'rejected'))
      .toBe('https://platform.birdcoder.com/console/enterprise-certification?organizationId=org-1&resubmit=true&returnTo=/console/user')
    expect(buildEnterpriseCertificationUrl('', 'org-1', 'unverified')).toBeUndefined()
    expect(buildEnterpriseCertificationUrl('https://platform.birdcoder.com', undefined, 'unverified')).toBeUndefined()
  })

  it('loads the enterprise organization name and certification state and opens the hosted flow', async () => {
    const service = new IamService(scopeWith('https://api.birdcoder.com'), envOf(), layout())
    const organizations = {
      list: vi.fn(async () => ({
        items: [{ organizationId: 'org-1', name: 'Acme Works', verificationStatus: 'unverified' }],
        pageInfo: {},
      })),
      tree: { retrieve: vi.fn(async () => ({})) },
      enterpriseCertification: {
        retrieve: vi.fn(async () => ({ organizationId: 'org-1', verificationStatus: 'pending' })),
      },
    }
    Object.defineProperty(service, 'readRuntime', {
      value: () => ({ client: { iam: { organizations } } }),
    })
    service.controller.applySession({
      accessToken: 'at',
      authToken: 'auth',
      context: { organizationId: 'org-1', tenantId: 'tenant-9' },
      user: { id: 'u2', displayName: 'Acme Admin' },
    })
    const listener = vi.fn()
    const unsubscribe = service.subscribe(listener)
    await vi.waitFor(() => {
      expect(service.profileSnapshot().organizationVerificationStatus).toBe('pending')
    })
    expect(service.profileSnapshot()).toMatchObject({
      accountKind: 'enterprise',
      organizationId: 'org-1',
      organizationName: 'Acme Works',
      organizationVerificationStatus: 'pending',
      enterpriseCertificationUrl: 'https://platform.birdcoder.com/console/enterprise-certification?organizationId=org-1&resubmit=false&returnTo=/console/user',
    })
    expect(listener).toHaveBeenCalled()
    expect(organizations.enterpriseCertification.retrieve).toHaveBeenCalledWith('org-1', { timeout: 10_000 })
    const open = stubWindowOpen()
    service.openEnterpriseCertification()
    expect(open).toHaveBeenCalledWith(
      'https://platform.birdcoder.com/console/enterprise-certification?organizationId=org-1&resubmit=false&returnTo=/console/user',
      '_blank',
      'noopener,noreferrer',
    )
    organizations.enterpriseCertification.retrieve.mockResolvedValue({
      organizationId: 'org-1',
      verificationStatus: 'verified',
    })
    service.refreshEnterpriseProfile()
    await vi.waitFor(() => {
      expect(service.profileSnapshot().organizationVerificationStatus).toBe('verified')
    })
    expect(organizations.enterpriseCertification.retrieve).toHaveBeenCalledTimes(2)
    unsubscribe()
  })

  it('keeps the last known enterprise facts when a refresh fails', async () => {
    const service = new IamService(scopeWith('https://api.birdcoder.com'), envOf(), layout())
    const organizations = {
      list: vi.fn(async () => ({
        items: [{ organizationId: 'org-1', name: 'Acme Works' }],
        pageInfo: {},
      })),
      tree: { retrieve: vi.fn(async () => ({})) },
      enterpriseCertification: {
        retrieve: vi.fn(async () => ({ organizationId: 'org-1', verificationStatus: 'unverified' })),
      },
    }
    Object.defineProperty(service, 'readRuntime', {
      value: () => ({ client: { iam: { organizations } } }),
    })
    service.controller.applySession({
      accessToken: 'at',
      authToken: 'auth',
      context: { organizationId: 'org-1', tenantId: 'tenant-9' },
      user: { id: 'u2', displayName: 'Acme Admin' },
    })
    const unsubscribe = service.subscribe(() => {})
    await vi.waitFor(() => {
      expect(service.profileSnapshot().organizationVerificationStatus).toBe('unverified')
    })
    organizations.list.mockRejectedValue(new Error('offline'))
    organizations.enterpriseCertification.retrieve.mockRejectedValue(new Error('offline'))
    service.refreshEnterpriseProfile()
    await vi.waitFor(() => {
      expect(organizations.list).toHaveBeenCalledTimes(2)
    })
    expect(service.profileSnapshot()).toMatchObject({
      organizationName: 'Acme Works',
      organizationVerificationStatus: 'unverified',
    })
    unsubscribe()
  })

  it('retries an enterprise profile that failed to load on the next subscriber', async () => {
    const service = new IamService(scopeWith('https://api.birdcoder.com'), envOf(), layout())
    const organizations = {
      list: vi.fn(async () => { throw new Error('offline') }),
      tree: { retrieve: vi.fn(async () => { throw new Error('offline') }) },
      enterpriseCertification: {
        retrieve: vi.fn(async () => { throw new Error('offline') }),
      },
    }
    Object.defineProperty(service, 'readRuntime', {
      value: () => ({ client: { iam: { organizations } } }),
    })
    service.controller.applySession({
      accessToken: 'at',
      authToken: 'auth',
      context: { organizationId: 'org-1', tenantId: 'tenant-9' },
      user: { id: 'u2', displayName: 'Acme Admin' },
    })
    const onFailure = vi.fn()
    const first = service.subscribe(onFailure)
    await vi.waitFor(() => {
      expect(onFailure).toHaveBeenCalled()
    })
    expect(organizations.enterpriseCertification.retrieve).toHaveBeenCalledTimes(1)
    expect(service.profileSnapshot().organizationVerificationStatus).toBeUndefined()
    organizations.list.mockResolvedValue({
      items: [{ organizationId: 'org-1', name: 'Acme Works' }],
      pageInfo: {},
    })
    organizations.enterpriseCertification.retrieve.mockResolvedValue({
      organizationId: 'org-1',
      verificationStatus: 'verified',
    })
    const second = service.subscribe(() => {})
    await vi.waitFor(() => {
      expect(service.profileSnapshot().organizationVerificationStatus).toBe('verified')
    })
    expect(service.profileSnapshot().organizationName).toBe('Acme Works')
    first()
    second()
  })

  it('falls back to the certification legal name when the directory is unavailable', async () => {
    const service = new IamService(scopeWith('https://api.birdcoder.com'), envOf(), layout())
    const organizations = {
      list: vi.fn(async () => { throw new Error('forbidden') }),
      tree: { retrieve: vi.fn(async () => { throw new Error('forbidden') }) },
      enterpriseCertification: {
        retrieve: vi.fn(async () => ({
          organizationId: 'org-1',
          verificationStatus: 'verified',
          certification: { legalName: 'Acme Works Ltd' },
        })),
      },
    }
    Object.defineProperty(service, 'readRuntime', {
      value: () => ({ client: { iam: { organizations } } }),
    })
    service.controller.applySession({
      accessToken: 'at',
      authToken: 'auth',
      context: { organizationId: 'org-1', tenantId: 'tenant-9' },
      user: { id: 'u2', displayName: 'Acme Admin' },
    })
    const unsubscribe = service.subscribe(() => {})
    await vi.waitFor(() => {
      expect(service.profileSnapshot().organizationVerificationStatus).toBe('verified')
    })
    expect(service.profileSnapshot().organizationName).toBe('Acme Works Ltd')
    expect(service.profileSnapshot().enterpriseCertificationUrl)
      .toBe('https://platform.birdcoder.com/console/enterprise-certification?organizationId=org-1&resubmit=false&returnTo=/console/user')
    unsubscribe()
  })

  it('falls back to the organization tree when the directory list is unavailable', async () => {
    const service = new IamService(scopeWith('https://api.birdcoder.com'), envOf(), layout())
    const organizations = {
      list: vi.fn(async () => { throw new Error('forbidden') }),
      tree: {
        retrieve: vi.fn(async () => ({
          items: [{ organizationId: 'org-1', displayName: 'Acme Works', verificationStatus: 'verified' }],
        })),
      },
      enterpriseCertification: {
        retrieve: vi.fn(async () => ({ organizationId: 'org-1', verificationStatus: 'verified' })),
      },
    }
    Object.defineProperty(service, 'readRuntime', {
      value: () => ({ client: { iam: { organizations } } }),
    })
    service.controller.applySession({
      accessToken: 'at',
      authToken: 'auth',
      context: { organizationId: 'org-1', tenantId: 'tenant-9' },
      user: { id: 'u2', displayName: 'Acme Admin' },
    })
    const unsubscribe = service.subscribe(() => {})
    await vi.waitFor(() => {
      expect(service.profileSnapshot().organizationName).toBe('Acme Works')
    })
    expect(service.profileSnapshot().organizationVerificationStatus).toBe('verified')
    unsubscribe()
  })

  it('loads the signed-in member seat assignment and the full organization seat pool', async () => {
    const service = new IamService(scopeWith('https://api.birdcoder.com'), envOf(), layout())
    const organizations = {
      list: vi.fn(async () => ({
        items: [{ organizationId: 'org-1', name: 'Acme Works' }],
        pageInfo: {},
      })),
      tree: { retrieve: vi.fn(async () => ({})) },
      enterpriseCertification: {
        retrieve: vi.fn(async () => ({ organizationId: 'org-1', verificationStatus: 'verified' })),
      },
    }
    const teamSeatOverview = {
      retrieve: vi.fn(async () => ({
        organizationId: 'org-1',
        hasSubscription: true,
        managementScope: 'all_organization' as const,
        inScopeSeatsUsed: 2,
        organizationSeatsAvailable: 3,
        seatsPurchased: 5,
        seatsUsed: 2,
        subscriptionStatus: 'active',
        subscriptionExpiresAt: '2027-01-01T00:00:00Z',
      })),
    }
    const teamSeats = {
      retrieve: vi.fn(async () => ({
        userId: 'u2',
        firstSource: 'direct' as const,
        supportingSources: ['direct' as const, 'dept_auto' as const],
        supportingCount: 2,
        primarySource: 'direct' as const,
        state: 'active' as const,
        currentAssignment: {
          assignmentId: 'a-1',
          userId: 'u2',
          seatNo: 3,
          assignedAt: '2026-11-01T12:34:56Z',
          state: 'active' as const,
          supportingSources: ['direct' as const, 'dept_auto' as const],
          supportingCount: 2,
          primarySource: 'direct' as const,
          firstSource: 'direct' as const,
        },
      })),
    }
    const teamSubscription = {
      retrieve: vi.fn(async () => ({
        organizationId: 'org-1',
        hasSubscription: true,
        planName: 'Team Pro',
        status: 'active',
        expiresAt: '2027-01-01T00:00:00Z',
        seatsPurchased: 5,
        seatsUsed: 2,
        seatsAvailable: 3,
        seatPolicy: 'strict' as const,
        autoAssignSeat: true,
      })),
    }
    Object.defineProperty(service, 'readRuntime', {
      value: () => ({
        client: { iam: { organizations } },
        membershipClient: { memberships: { teamSeatOverview, teamSeats, teamSubscription } },
      }),
    })
    service.controller.applySession({
      accessToken: 'at',
      authToken: 'auth',
      context: { organizationId: 'org-1', tenantId: 'tenant-9' },
      user: { id: 'u2', displayName: 'Acme Admin' },
    })
    const unsubscribe = service.subscribe(() => {})
    await vi.waitFor(() => {
      expect(service.profileSnapshot().enterpriseSeats?.pool?.planName).toBe('Team Pro')
    })
    expect(service.profileSnapshot().enterpriseSeats).toEqual({
      ownSeatKnown: true,
      assignment: {
        seatNo: 3,
        state: 'active',
        assignedAt: '2026-11-01T12:34:56Z',
        primarySource: 'direct',
        supportingSources: ['direct', 'dept_auto'],
        firstSource: 'direct',
      },
      pool: {
        hasSubscription: true,
        planName: 'Team Pro',
        status: 'active',
        expiresAt: '2027-01-01T00:00:00Z',
        seatsPurchased: 5,
        seatsUsed: 2,
        seatsAvailable: 3,
        managementScope: 'all_organization',
        inScopeSeatsUsed: 2,
      },
    })
    expect(teamSeats.retrieve).toHaveBeenCalledWith('u2', { timeout: 10_000 })
    expect(teamSeatOverview.retrieve).toHaveBeenCalledWith({ timeout: 10_000 })
    expect(teamSubscription.retrieve).toHaveBeenCalledWith({ timeout: 10_000 })
    unsubscribe()
  })

  it('resolves a full-organization member with no seat history as unallocated', async () => {
    const service = new IamService(scopeWith('https://api.birdcoder.com'), envOf(), layout())
    const organizations = {
      list: vi.fn(async () => ({ items: [{ organizationId: 'org-1', name: 'Acme Works' }], pageInfo: {} })),
      tree: { retrieve: vi.fn(async () => ({})) },
      enterpriseCertification: {
        retrieve: vi.fn(async () => ({ organizationId: 'org-1', verificationStatus: 'verified' })),
      },
    }
    const teamSeatOverview = {
      retrieve: vi.fn(async () => ({
        organizationId: 'org-1',
        hasSubscription: true,
        managementScope: 'all_organization' as const,
        inScopeSeatsUsed: 1,
        organizationSeatsAvailable: 4,
        seatsPurchased: 5,
        seatsUsed: 1,
        subscriptionStatus: 'active',
        subscriptionExpiresAt: null,
      })),
    }
    const teamSeats = {
      retrieve: vi.fn(async () => {
        throw Object.assign(new Error('seat_assignment_not_found'), { httpStatus: 404 })
      }),
    }
    const teamSubscription = {
      retrieve: vi.fn(async () => {
        throw new Error('offline')
      }),
    }
    Object.defineProperty(service, 'readRuntime', {
      value: () => ({
        client: { iam: { organizations } },
        membershipClient: { memberships: { teamSeatOverview, teamSeats, teamSubscription } },
      }),
    })
    service.controller.applySession({
      accessToken: 'at',
      authToken: 'auth',
      context: { organizationId: 'org-1', tenantId: 'tenant-9' },
      user: { id: 'u2', displayName: 'Acme Member' },
    })
    const unsubscribe = service.subscribe(() => {})
    await vi.waitFor(() => {
      expect(service.profileSnapshot().enterpriseSeats?.pool?.seatsPurchased).toBe(5)
    })
    expect(service.profileSnapshot().enterpriseSeats).toMatchObject({
      ownSeatKnown: true,
      assignment: undefined,
      pool: {
        hasSubscription: true,
        seatsPurchased: 5,
        seatsUsed: 1,
        seatsAvailable: 4,
        managementScope: 'all_organization',
      },
    })
    unsubscribe()
  })

  it('reports unreadable seat facts when the caller lacks seat read permission', async () => {
    const service = new IamService(scopeWith('https://api.birdcoder.com'), envOf(), layout())
    const organizations = {
      list: vi.fn(async () => ({ items: [{ organizationId: 'org-1', name: 'Acme Works' }], pageInfo: {} })),
      tree: { retrieve: vi.fn(async () => ({})) },
      enterpriseCertification: {
        retrieve: vi.fn(async () => ({ organizationId: 'org-1', verificationStatus: 'verified' })),
      },
    }
    const forbidden = () => {
      throw Object.assign(new Error('seat_management_forbidden'), { httpStatus: 403 })
    }
    const teamSeatOverview = { retrieve: vi.fn(async () => forbidden()) }
    const teamSeats = { retrieve: vi.fn(async () => forbidden()) }
    const teamSubscription = { retrieve: vi.fn(async () => forbidden()) }
    Object.defineProperty(service, 'readRuntime', {
      value: () => ({
        client: { iam: { organizations } },
        membershipClient: { memberships: { teamSeatOverview, teamSeats, teamSubscription } },
      }),
    })
    service.controller.applySession({
      accessToken: 'at',
      authToken: 'auth',
      context: { organizationId: 'org-1', tenantId: 'tenant-9' },
      user: { id: 'u2', displayName: 'Acme Member' },
    })
    const unsubscribe = service.subscribe(() => {})
    await vi.waitFor(() => {
      expect(service.profileSnapshot().enterpriseSeats).toEqual({
        ownSeatKnown: false,
        assignment: undefined,
        pool: undefined,
      })
    })
    expect(teamSubscription.retrieve).not.toHaveBeenCalled()
    unsubscribe()
  })

  it('keeps the scoped seat pool for a department-limited seat reader', async () => {
    const service = new IamService(scopeWith('https://api.birdcoder.com'), envOf(), layout())
    const organizations = {
      list: vi.fn(async () => ({ items: [{ organizationId: 'org-1', name: 'Acme Works' }], pageInfo: {} })),
      tree: { retrieve: vi.fn(async () => ({})) },
      enterpriseCertification: {
        retrieve: vi.fn(async () => ({ organizationId: 'org-1', verificationStatus: 'verified' })),
      },
    }
    const teamSeatOverview = {
      retrieve: vi.fn(async () => ({
        organizationId: 'org-1',
        hasSubscription: true,
        managementScope: 'departments' as const,
        inScopeSeatsUsed: 1,
        organizationSeatsAvailable: 2,
        seatsPurchased: 5,
        seatsUsed: 3,
        subscriptionStatus: 'active',
        subscriptionExpiresAt: '2027-01-01T00:00:00Z',
      })),
    }
    const teamSeats = {
      retrieve: vi.fn(async () => {
        throw Object.assign(new Error('seat_assignment_not_found'), { httpStatus: 404 })
      }),
    }
    const teamSubscription = { retrieve: vi.fn(async () => ({})) }
    Object.defineProperty(service, 'readRuntime', {
      value: () => ({
        client: { iam: { organizations } },
        membershipClient: { memberships: { teamSeatOverview, teamSeats, teamSubscription } },
      }),
    })
    service.controller.applySession({
      accessToken: 'at',
      authToken: 'auth',
      context: { organizationId: 'org-1', tenantId: 'tenant-9' },
      user: { id: 'u2', displayName: 'Acme Manager' },
    })
    const unsubscribe = service.subscribe(() => {})
    await vi.waitFor(() => {
      expect(service.profileSnapshot().enterpriseSeats?.pool?.managementScope).toBe('departments')
    })
    expect(service.profileSnapshot().enterpriseSeats).toEqual({
      ownSeatKnown: false,
      assignment: undefined,
      pool: {
        hasSubscription: true,
        planName: undefined,
        status: 'active',
        expiresAt: '2027-01-01T00:00:00Z',
        seatsPurchased: undefined,
        seatsUsed: undefined,
        seatsAvailable: 2,
        managementScope: 'departments',
        inScopeSeatsUsed: 1,
      },
    })
    expect(teamSubscription.retrieve).not.toHaveBeenCalled()
    unsubscribe()
  })
})
