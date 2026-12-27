// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { ProfileSection, type ProfileSectionComponentProps } from '../src/client/ProfileSection.tsx'
import type { IamProfileSnapshot } from '@deepseek-ai/dsh-client-ui-sdkwork-iam/client'
import { zh } from '../src/client/locales.ts'

afterEach(cleanup)

/** Shipped Chinese copy — the component spec asserts user-visible copy. */
const t = (key: string, params?: Record<string, string>): string => {
  const template = (zh as Record<string, string>)[key] ?? key
  return params === undefined ? template : template.replace(/\{(\w+)\}/gu, (_, name: string) => params[name] ?? `{${name}}`)
}

const PERSONAL: IamProfileSnapshot = {
  signedIn: true,
  displayName: 'momo',
  email: 'momo@example.com',
  username: 'momo',
  accountId: 'user-1',
  organizationId: undefined,
  organizationName: undefined,
  organizationVerificationStatus: undefined,
  tenantId: '100001',
  accountKind: 'personal',
  enterpriseCertificationUrl: undefined,
  enterpriseSeats: undefined,
  appId: 'sdkwork-birdcoder',
  environment: 'production',
  managementCenterUrl: 'https://platform.birdcoder.com',
  signOutAvailable: true,
  signOutUrl: 'https://platform.birdcoder.com/oauth/sign-out',
}

interface Overrides {
  profile?: IamProfileSnapshot
}

/** Render the section with a stubbed profile hook and inject callbacks. */
function section(over: Overrides = {}) {
  const profile = over.profile ?? PERSONAL
  const requestSignOut = vi.fn()
  const signIn = vi.fn()
  const openExternal = vi.fn()
  const openEnterpriseCertification = vi.fn()
  const useProfile = vi.fn((selector: (snapshot: IamProfileSnapshot) => IamProfileSnapshot) => selector(profile))
  const props = {
    useProfile: useProfile as never,
    requestSignOut,
    signIn,
    openExternal,
    openEnterpriseCertification,
    t,
  }
  render(<ProfileSection {...props as unknown as ProfileSectionComponentProps} />)
  return { requestSignOut, signIn, openExternal, openEnterpriseCertification }
}

describe('ProfileSection', () => {
  it('offers the sign-in entry while signed out', () => {
    const { signIn } = section({ profile: { ...PERSONAL, signedIn: false } })
    expect(screen.getByText('未登录')).not.toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '登录 / 注册' }))
    expect(signIn).toHaveBeenCalledTimes(1)
  })

  it('presents the personal account with its details and linked products', () => {
    const { openExternal } = section()
    // The name and the personal badge each appear in the header and in the
    // account-information rows, so both are matched as a set.
    expect(screen.getAllByText('momo').length).toBeGreaterThan(0)
    expect(screen.getAllByText('个人').length).toBeGreaterThan(0)
    expect(screen.getAllByText('momo@example.com').length).toBeGreaterThan(0)
    expect(screen.getByText('user-1')).not.toBeNull()
    expect(screen.getByText('production')).not.toBeNull()
    expect(screen.getByText('BirdCoder')).not.toBeNull()
    expect(screen.getByText('平台')).not.toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /前往管理中心/ }))
    expect(openExternal).toHaveBeenCalledWith('https://platform.birdcoder.com')
  })

  it('switches to the enterprise tab and explains the personal empty state', () => {
    section()
    fireEvent.click(screen.getByRole('tab', { name: '企业' }))
    expect(screen.getByText('当前为个人版账号')).not.toBeNull()
    expect(screen.queryByText('组织 ID')).toBeNull()
  })

  it('shows the organization name and certification status for an enterprise session', () => {
    const { openEnterpriseCertification } = section({
      profile: {
        ...PERSONAL,
        accountKind: 'enterprise',
        organizationId: 'org-1',
        organizationName: 'Acme Works',
        organizationVerificationStatus: 'unverified',
        enterpriseCertificationUrl: 'https://platform.birdcoder.com/console/enterprise-certification?organizationId=org-1&resubmit=false&returnTo=/console/user',
        tenantId: 'tenant-9',
        username: '',
      },
    })
    expect(screen.getAllByText('企业').length).toBeGreaterThan(0)
    expect(screen.getAllByText('Acme Works').length).toBeGreaterThan(0)
    expect(screen.getAllByText('未认证').length).toBeGreaterThan(0)
    fireEvent.click(screen.getByRole('tab', { name: '企业' }))
    expect(screen.getByText('org-1')).not.toBeNull()
    expect(screen.getByText('tenant-9')).not.toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /前往企业认证/ }))
    expect(openEnterpriseCertification).toHaveBeenCalledTimes(1)
  })

  it('hides the enterprise certification action once certified', () => {
    section({
      profile: {
        ...PERSONAL,
        accountKind: 'enterprise',
        organizationId: 'org-1',
        organizationName: 'Acme Works',
        organizationVerificationStatus: 'verified',
        enterpriseCertificationUrl: 'https://platform.birdcoder.com/console/enterprise-certification?organizationId=org-1&resubmit=false&returnTo=/console/user',
      },
    })
    expect(screen.getAllByText('已认证').length).toBeGreaterThan(0)
    fireEvent.click(screen.getByRole('tab', { name: '企业' }))
    expect(screen.queryByRole('button', { name: /前往企业认证/ })).toBeNull()
  })

  it('shows the enterprise seat allocation, assignment detail, and pool in the enterprise tab', () => {
    section({
      profile: {
        ...PERSONAL,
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
            primarySource: 'dept_auto',
            supportingSources: ['dept_auto'],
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
    expect(screen.getAllByText('已分配').length).toBeGreaterThan(0)
    fireEvent.click(screen.getByRole('tab', { name: '企业' }))
    expect(screen.getByText('席位 3')).not.toBeNull()
    expect(screen.getByText('生效中')).not.toBeNull()
    expect(screen.getByText('部门自动分配')).not.toBeNull()
    expect(screen.getByText('2026-11-01')).not.toBeNull()
    expect(screen.getByText('已用 2 / 共 5 · 剩余 3')).not.toBeNull()
    expect(screen.getByText('Team Pro')).not.toBeNull()
    expect(screen.getByText('2027-01-01')).not.toBeNull()
  })

  it('routes the footer sign-out button through the confirmation gesture', () => {
    const { requestSignOut } = section()
    fireEvent.click(screen.getByTestId('profile-sign-out'))
    expect(requestSignOut).toHaveBeenCalledTimes(1)
  })

  it('omits the management-center actions without a configured origin', () => {
    section({ profile: { ...PERSONAL, managementCenterUrl: undefined } })
    expect(screen.queryByRole('button', { name: /前往管理中心/ })).toBeNull()
    expect(screen.queryByText('平台')).toBeNull()
  })
})

describe('profile dictionaries', () => {
  it('ships both locales for every key', async () => {
    const { en } = await import('../src/client/locales.ts')
    expect(Object.keys(en).sort()).toEqual(Object.keys(zh).sort())
  })
})
