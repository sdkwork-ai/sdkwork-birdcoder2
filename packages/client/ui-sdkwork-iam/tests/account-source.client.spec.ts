import { describe, expect, it, vi } from 'vitest'
import { createIamAccountSource, toAccountProfile } from '../src/client/account-source.ts'
import { IamService } from '../src/client/iam-service.ts'
import type { SettingsScope } from '@deepseek-ai/dsh-client-runtime/client'
import type { EnvService } from '@deepseek-ai/dsh-client-ui-sdkwork-env/client'
import type { SdkworkAuthControllerState } from '@sdkwork/auth-pc-react'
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

const ANONYMOUS: SdkworkAuthControllerState = {
  isAuthenticated: false,
  isBootstrapped: false,
  isBusy: false,
  session: null,
  status: 'anonymous',
  user: null,
}

describe('toAccountProfile', () => {
  it('advertises the sign-in gesture while signed out even without a configured base URL', () => {
    expect(toAccountProfile(ANONYMOUS)).toEqual({ signedIn: false, signInAvailable: true })
  })

  it('publishes the display identity once signed in', () => {
    const profile = toAccountProfile({
      ...ANONYMOUS,
      isAuthenticated: true,
      status: 'authenticated',
      user: { id: 'u1', username: 'bird', displayName: 'Bird Coder', email: 'bird@example.com' },
    })
    expect(profile).toEqual({ signedIn: true, username: 'Bird Coder' })
  })

  it('publishes the enterprise account kind, organization name, and certification state', () => {
    const profile = toAccountProfile({
      ...ANONYMOUS,
      isAuthenticated: true,
      status: 'authenticated',
      user: { id: 'u2', username: 'acme-admin' },
    }, {
      signedIn: true,
      displayName: 'Acme Admin',
      email: '',
      username: 'acme-admin',
      accountId: 'u2',
      organizationId: 'org-1',
      organizationName: 'Acme Works',
      organizationVerificationStatus: 'unverified',
      tenantId: 'tenant-1',
      accountKind: 'enterprise',
      enterpriseCertificationUrl: 'https://platform.birdcoder.com/console/enterprise-certification?organizationId=org-1&resubmit=false&returnTo=/console/user',
      enterpriseSeats: undefined,
      appId: 'sdkwork-birdcoder',
      environment: 'production',
      managementCenterUrl: 'https://platform.birdcoder.com',
      signOutAvailable: true,
      signOutUrl: 'https://platform.birdcoder.com/oauth/sign-out',
    })
    expect(profile).toMatchObject({
      signedIn: true,
      username: 'acme-admin',
      accountKind: 'enterprise',
      organizationId: 'org-1',
      organizationName: 'Acme Works',
      enterpriseVerificationStatus: 'unverified',
      enterpriseCertificationAvailable: true,
    })
  })

  it('publishes enterprise seat facts on the account profile', () => {
    const enterpriseSeats = {
      ownSeatKnown: true,
      assignment: {
        seatNo: 3,
        state: 'active' as const,
        assignedAt: '2026-11-01T12:34:56Z',
        primarySource: 'direct' as const,
        supportingSources: ['direct' as const],
        firstSource: 'direct' as const,
      },
      pool: {
        hasSubscription: true,
        planName: 'Team Pro',
        status: 'active',
        expiresAt: '2027-01-01T00:00:00Z',
        seatsPurchased: 5,
        seatsUsed: 2,
        seatsAvailable: 3,
        managementScope: 'all_organization' as const,
        inScopeSeatsUsed: 2,
      },
    }
    const profile = toAccountProfile({
      ...ANONYMOUS,
      isAuthenticated: true,
      status: 'authenticated',
      user: { id: 'u2', username: 'acme-admin' },
    }, {
      signedIn: true,
      displayName: 'Acme Admin',
      email: '',
      username: 'acme-admin',
      accountId: 'u2',
      organizationId: 'org-1',
      organizationName: 'Acme Works',
      organizationVerificationStatus: 'verified',
      tenantId: 'tenant-1',
      accountKind: 'enterprise',
      enterpriseCertificationUrl: 'https://platform.birdcoder.com/console/enterprise-certification?organizationId=org-1&resubmit=false&returnTo=/console/user',
      enterpriseSeats,
      appId: 'sdkwork-birdcoder',
      environment: 'production',
      managementCenterUrl: 'https://platform.birdcoder.com',
      signOutAvailable: true,
      signOutUrl: 'https://platform.birdcoder.com/oauth/sign-out',
    })
    expect(profile.enterpriseSeats).toEqual(enterpriseSeats)
  })

  it('falls back through username, email, then id', () => {
    expect(toAccountProfile({
      ...ANONYMOUS,
      isAuthenticated: true,
      status: 'authenticated',
      user: { id: 'u1', username: 'bird' },
    }).username).toBe('bird')
    expect(toAccountProfile({
      ...ANONYMOUS,
      isAuthenticated: true,
      status: 'authenticated',
      user: { id: 'u1', email: 'bird@example.com' },
    }).username).toBe('bird@example.com')
    expect(toAccountProfile({
      ...ANONYMOUS,
      isAuthenticated: true,
      status: 'authenticated',
      user: { id: 'u1' },
    }).username).toBe('u1')
  })
})

function envOf(profile: Partial<{ apiBaseUrl: string; appId: string; appKey: string; accessToken: string }> = {}): EnvService {
  const current = { apiBaseUrl: 'https://api.birdcoder.com', appId: 'sdkwork-birdcoder', appKey: 'sdkwork-birdcoder', accessToken: '', ...profile }
  return {
    isConfigured: () => current.apiBaseUrl.trim() !== '',
    apiBaseUrl: () => current.apiBaseUrl,
    appId: () => current.appId,
    appKey: () => current.appKey,
    accessToken: () => current.accessToken,
    cloudRouterUrl: () => 'https://platform.birdcoder.com',
    currentEnvironment: () => 'production',
    subscribe: () => () => {},
  } as unknown as EnvService
}

describe('createIamAccountSource', () => {
  it('advertises the sign-in gesture while the base URL is unconfigured', () => {
    const service = new IamService(scopeWith(''), envOf({ apiBaseUrl: '' }), layout())
    const source = createIamAccountSource(service)
    expect(source.getSnapshot()).toEqual({ signedIn: false, signInAvailable: true })
  })

  it('keeps a stable snapshot until the controller state moves', () => {
    const service = new IamService(scopeWith('https://iam.example'), envOf({ apiBaseUrl: 'https://iam.example' }), layout())
    const source = createIamAccountSource(service)
    const first = source.getSnapshot()
    expect(source.getSnapshot()).toBe(first)
    service.controller.applySession({
      accessToken: 'at',
      authToken: 'auth',
      user: { id: 'u1', displayName: 'Bird' },
    })
    const second = source.getSnapshot()
    expect(second).toEqual({ signedIn: true, username: 'Bird', accountKind: 'personal' })
    expect(second).not.toBe(first)
  })

  it('routes logout through the confirmation gesture and signIn through the service', async () => {
    const service = new IamService(scopeWith('https://iam.example'), envOf({ apiBaseUrl: 'https://iam.example' }), layout())
    const source = createIamAccountSource(service)
    // The menu row asks for confirmation instead of ending the session on the
    // first click; the dialog's confirm step performs the sign-out.
    const requestSignOut = vi.spyOn(service, 'requestSignOut')
    const openSignIn = vi.spyOn(service, 'openSignIn').mockResolvedValue(undefined)
    await source.logout()
    expect(requestSignOut).toHaveBeenCalledTimes(1)
    await source.signIn()
    expect(openSignIn).toHaveBeenCalledTimes(1)
  })
})
