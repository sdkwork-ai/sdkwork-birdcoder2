// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, render, screen } from '@testing-library/react'
import { createSdkworkAuthController } from '@sdkwork/auth-pc-react'
import { AccountModePage, type AccountModePageProps } from '../src/client/AccountModePage.tsx'
import type { IamProfileSnapshot } from '../src/client/iam-service.ts'
import { zh } from '../src/client/locales.ts'
import type { SdkworkAuthControllerState, SdkworkAuthRuntimeConfig } from '@sdkwork/auth-pc-react'

afterEach(cleanup)

const t = (key: string, params?: Record<string, string>): string => {
  const template = (zh as Record<string, string>)[key] ?? key
  return params === undefined ? template : template.replace(/\{(\w+)\}/gu, (_, name: string) => params[name] ?? `{${name}}`)
}

const ANONYMOUS: SdkworkAuthControllerState = {
  isAuthenticated: false,
  isBootstrapped: true,
  isBusy: false,
  session: null,
  status: 'anonymous',
  user: null,
}

const AUTHENTICATED: SdkworkAuthControllerState = {
  isAuthenticated: true,
  isBootstrapped: true,
  isBusy: false,
  session: null,
  status: 'authenticated',
  user: { id: 'u1', username: 'bird', displayName: 'Bird Coder', email: 'bird@example.com' },
}

/** A real controller whose network-backed methods stay inert for jsdom. */
function controller(): ReturnType<typeof createSdkworkAuthController> {
  return createSdkworkAuthController({
    initialState: { ...ANONYMOUS, isBootstrapped: true },
    service: {
      getCurrentSession: async () => null,
      getCurrentUser: async () => null,
      listScanLoginModes: async () => [],
      listOAuthProviders: async () => [],
      getVerificationPolicy: async () => ({
        emailCodeLoginEnabled: false,
        emailRegistrationVerificationRequired: false,
        phoneCodeLoginEnabled: false,
        phoneRegistrationVerificationRequired: false,
      }),
    },
  })
}

const RUNTIME_CONFIG: SdkworkAuthRuntimeConfig = {
  leftRailMode: 'highlights-only',
  loginMethods: ['password'],
}

function page(over: {
  available?: boolean
  state?: SdkworkAuthControllerState
  profile?: Partial<IamProfileSnapshot>
  onSignOut?: () => void
  openEnterpriseCertification?: () => void
} = {}) {
  const onSignOut = over.onSignOut ?? vi.fn()
  const openEnterpriseCertification = over.openEnterpriseCertification ?? vi.fn()
  const profile: IamProfileSnapshot = {
    signedIn: true,
    displayName: 'Bird Coder',
    email: 'bird@example.com',
    username: 'bird',
    accountId: 'u1',
    organizationId: undefined,
    organizationName: undefined,
    organizationVerificationStatus: undefined,
    tenantId: 'tenant-1',
    accountKind: 'personal',
    enterpriseCertificationUrl: undefined,
    enterpriseSeats: undefined,
    appId: 'sdkwork-birdcoder',
    environment: 'production',
    managementCenterUrl: 'https://platform.birdcoder.com',
    signOutAvailable: true,
    signOutUrl: 'https://platform.birdcoder.com/oauth/sign-out',
    ...over.profile,
  }
  const props = {
    mode: 'account' as const,
    controller: controller(),
    runtimeConfig: RUNTIME_CONFIG,
    onSignOut,
    openEnterpriseCertification,
    locale: 'zh-CN',
    useAvailable: vi.fn((sel: (v: boolean) => boolean) => sel(over.available ?? true)),
    useAuthState: vi.fn((sel: (s: SdkworkAuthControllerState) => SdkworkAuthControllerState) => sel(over.state ?? ANONYMOUS)),
    useProfile: vi.fn((sel: (p: IamProfileSnapshot) => IamProfileSnapshot) => sel(profile)),
    useTheme: vi.fn((sel: (s: { active: { colorScheme: 'light' | 'dark' } }) => { active: { colorScheme: 'light' | 'dark' } }) =>
      sel({ active: { colorScheme: 'light' } })),
    t,
  }
  render(<AccountModePage {...props as unknown as AccountModePageProps} />)
  return { onSignOut, openEnterpriseCertification }
}

describe('AccountModePage', () => {
  it('fails loud with the configuration notice while the base URL is unconfigured', () => {
    page({ available: false })
    expect(screen.getByText('未配置 IAM 服务')).not.toBeNull()
  })

  it('mounts the full-page auth surface while signed out', () => {
    page()
    // The sdkwork auth page renders the password login form in the column.
    expect(screen.getByRole('button', { name: /登录/i })).not.toBeNull()
  })

  it('shows the account summary and signs out while authenticated', () => {
    const { onSignOut } = page({ state: AUTHENTICATED })
    expect(screen.getByText('Bird Coder')).not.toBeNull()
    expect(screen.getByText('个人')).not.toBeNull()
    expect(screen.getByText('bird')).not.toBeNull()
    expect(screen.getByText('bird@example.com')).not.toBeNull()
    act(() => { screen.getByRole('button', { name: '退出登录' }).click() })
    expect(onSignOut).toHaveBeenCalledTimes(1)
  })

  it('shows the enterprise organization and opens the certification flow while unverified', () => {
    const { openEnterpriseCertification } = page({
      state: AUTHENTICATED,
      profile: {
        accountKind: 'enterprise',
        organizationId: 'org-1',
        organizationName: 'Acme Works',
        organizationVerificationStatus: 'unverified',
        enterpriseCertificationUrl: 'https://platform.birdcoder.com/console/enterprise-certification?organizationId=org-1&resubmit=false&returnTo=/console/user',
      },
    })
    expect(screen.getByText('企业')).not.toBeNull()
    expect(screen.getAllByText('Acme Works').length).toBeGreaterThan(0)
    expect(screen.getAllByText('未认证').length).toBeGreaterThan(0)
    act(() => { screen.getByRole('button', { name: '前往企业认证' }).click() })
    expect(openEnterpriseCertification).toHaveBeenCalledTimes(1)
  })

  it('shows the enterprise seat assignment and pool facts', () => {
    page({
      state: AUTHENTICATED,
      profile: {
        accountKind: 'enterprise',
        organizationId: 'org-1',
        organizationName: 'Acme Works',
        organizationVerificationStatus: 'verified',
        enterpriseSeats: {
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
        },
      },
    })
    expect(screen.getByText('席位分配')).not.toBeNull()
    expect(screen.getByText('已分配')).not.toBeNull()
    expect(screen.getByText('席位 3')).not.toBeNull()
    expect(screen.getByText('生效中')).not.toBeNull()
    expect(screen.getByText('直接分配')).not.toBeNull()
    expect(screen.getByText('2026-11-01')).not.toBeNull()
    expect(screen.getByText('已用 2 / 共 5 · 剩余 3')).not.toBeNull()
    expect(screen.getByText('Team Pro')).not.toBeNull()
    expect(screen.getByText('2027-01-01')).not.toBeNull()
  })

  it('shows the unallocated seat state when the member holds no seat', () => {
    page({
      state: AUTHENTICATED,
      profile: {
        accountKind: 'enterprise',
        organizationId: 'org-1',
        organizationName: 'Acme Works',
        organizationVerificationStatus: 'verified',
        enterpriseSeats: {
          ownSeatKnown: true,
          assignment: undefined,
          pool: {
            hasSubscription: true,
            seatsPurchased: 5,
            seatsUsed: 2,
            seatsAvailable: 3,
            managementScope: 'all_organization',
            inScopeSeatsUsed: 2,
          },
        },
      },
    })
    expect(screen.getByText('未分配')).not.toBeNull()
    expect(screen.queryByText('席位号')).toBeNull()
  })

  it('reports unreadable seat facts without claiming the member is unseated', () => {
    page({
      state: AUTHENTICATED,
      profile: {
        accountKind: 'enterprise',
        organizationId: 'org-1',
        organizationName: 'Acme Works',
        organizationVerificationStatus: 'verified',
        enterpriseSeats: {
          ownSeatKnown: false,
          assignment: undefined,
          pool: undefined,
        },
      },
    })
    expect(screen.getByText('暂不可见')).not.toBeNull()
    expect(screen.queryByText('未分配')).toBeNull()
  })
})
