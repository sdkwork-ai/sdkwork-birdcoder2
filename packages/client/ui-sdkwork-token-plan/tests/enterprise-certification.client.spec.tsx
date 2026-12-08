// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createTokenManager } from '@sdkwork/sdk-common'
import { EnterpriseCertificationDialog } from '../src/client/enterprise-certification.tsx'

const companyState = {
  create: vi.fn(() => Promise.resolve({ id: 'join-1' })),
}

vi.mock('@sdkwork/company-app-sdk', () => ({
  createClient: () => ({
    company: {
      industries: { list: async () => ({ items: [], pageInfo: {} }) },
      joinApplications: { create: companyState.create },
    },
  }),
}))

vi.mock('@sdkwork/iam-app-sdk', () => ({
  createClient: () => ({}),
}))

vi.mock('@sdkwork/iam-pc-enterprise-certification', () => ({
  SdkworkIamPcEnterpriseCertification: ({ organizationId }: { organizationId: string }) => (
    <div data-testid="iam-certification-wizard">{organizationId}</div>
  ),
}))

afterEach(() => {
  cleanup()
  companyState.create.mockClear()
})

const t = ((key: string) => key) as never

function renderDialog(memberships: readonly { organizationId: string; isPrimary?: boolean }[]) {
  return render(
    <EnterpriseCertificationDialog
      baseUrl="https://api.example.test"
      onClose={() => {}}
      onCompleted={() => {}}
      onLoginRequired={() => {}}
      open
      signedIn
      t={t}
      teamPort={{ listOwnMemberships: async () => memberships } as never}
      tokenManager={createTokenManager()}
    />,
  )
}

describe('EnterpriseCertificationDialog', () => {
  it('opens the IAM wizard when the account already owns an organization', async () => {
    renderDialog([{ isPrimary: true, organizationId: 'org-1' }])
    await waitFor(() => {
      expect(screen.getByTestId('iam-certification-wizard').textContent).toBe('org-1')
    })
  })

  it('submits a company onboarding application when the account has no organization', async () => {
    renderDialog([])
    await waitFor(() => {
      expect(screen.getByText('enterprise.onboardingTitle')).toBeTruthy()
    })

    fireEvent.change(screen.getByLabelText('enterprise.companyName'), { target: { value: '示例科技' } })
    fireEvent.change(screen.getByLabelText('enterprise.industry'), { target: { value: '软件' } })
    fireEvent.change(screen.getByLabelText('enterprise.contactName'), { target: { value: '张三' } })
    fireEvent.change(screen.getByLabelText('enterprise.contactPhone'), { target: { value: '+86 138 0000 0000' } })
    fireEvent.click(screen.getByText('enterprise.submit'))

    await waitFor(() => {
      expect(companyState.create).toHaveBeenCalledWith({
        companyName: '示例科技',
        contactName: '张三',
        contactPhone: '+8613800000000',
        industry: '软件',
      })
      expect(screen.getByText('enterprise.submittedTitle')).toBeTruthy()
    })
  })
})
