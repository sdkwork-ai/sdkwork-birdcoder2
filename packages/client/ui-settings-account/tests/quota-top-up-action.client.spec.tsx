// @vitest-environment jsdom
/** The account top-up gesture the Chat quota failure row keeps in view. */
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import type { GlobalStandardProps, SessionStandardProps } from '@deepseek-ai/dsh-client-ui-slots/client'
import type {} from '../src/client/index.ts'
import { QuotaTopUpAction } from '../src/client/QuotaTopUpAction.tsx'

// The entry reads no framework hook: the gesture arrives through its inject face.
const standard = { ...({} as GlobalStandardProps & SessionStandardProps) }

afterEach(() => {
  cleanup()
})

/** Mount the entry the way the Chat row does: failure code, label, and the purchase gesture. */
function mount(options: { code?: string; label?: string } = {}) {
  const openMembershipPurchase = vi.fn()
  const rendered = render(
    <QuotaTopUpAction
      {...standard}
      code={options.code ?? 'ACCOUNT_QUOTA'}
      label={options.label ?? 'Top up'}
      openMembershipPurchase={openMembershipPurchase}
    />,
  )
  return { rendered, openMembershipPurchase }
}

it('opens the in-app membership purchase page', () => {
  const { openMembershipPurchase } = mount()
  fireEvent.click(screen.getByRole('button', { name: 'Top up' }))
  expect(openMembershipPurchase).toHaveBeenCalledOnce()
})

it('keeps the gesture available without a stored credential', () => {
  // The purchase page owns its sign-in, so the durable row never withholds the
  // gesture while its own account state is unloaded or signed out.
  const { openMembershipPurchase } = mount({ code: 'QUOTA' })
  fireEvent.click(screen.getByRole('button', { name: 'Top up' }))
  expect(openMembershipPurchase).toHaveBeenCalledOnce()
})

it('serves both quota codes and declines every other failure', () => {
  for (const code of ['QUOTA', 'ACCOUNT_QUOTA']) {
    const mounted = mount({ code })
    expect(screen.getByRole('button', { name: 'Top up' })).toBeTruthy()
    mounted.rendered.unmount()
  }
  for (const code of ['AUTH', 'MISSING_CREDENTIAL', 'ACCOUNT_SIGN_OUT']) {
    const { rendered } = mount({ code })
    expect(screen.queryByRole('button')).toBeNull()
    rendered.unmount()
  }
})
