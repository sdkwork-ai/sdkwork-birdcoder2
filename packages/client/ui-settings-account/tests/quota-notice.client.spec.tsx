// @vitest-environment jsdom
/** Account take-over of the frame-wide quota notice, and its generic fallback. */
import { act, cleanup, render, fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import type { GlobalStandardProps } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { QuotaNoticeOwnerProps } from '@deepseek-ai/dsh-client-ui-chat/client'
import type { AccountView } from '@deepseek-ai/dsh-deepseek-account/types'
import type { AccountSnapshot } from '../src/client/AccountSection.tsx'
import type {} from '../src/client/index.ts'
import { AccountQuotaNotice } from '../src/client/AccountQuotaNotice.tsx'
import { createPlatformPages, type PlatformPages } from '../src/client/platform-pages.ts'
import { en, zh, type AccountKey } from '../src/client/locales.ts'

/** Subscriptions opened by one mounted entry, released with the entry. */
const mountedSubscriptions: Array<() => void> = []

afterEach(() => {
  for (const unsubscribe of mountedSubscriptions.splice(0)) unsubscribe()
  cleanup()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

/** Notice copy supplied by the Chat-owned host; this entry never restates it. */
const noticeMessage = 'Request quota exhausted.'

function snapshot(status?: 'signed-out' | 'credential-stored'): AccountSnapshot {
  const view: AccountView = { status: status ?? 'signed-out', attempt: null, links: { usageUrl: '', topUpUrl: '' } }
  return { view: status === undefined ? undefined : view, details: undefined, avatar: undefined, failed: false }
}

/**
 * Mount the entry the way the quota chain does: claiming owner, live account
 * snapshot, the purchase gesture, and the page observable its shared host
 * serves. Page changes re-render through the channel's own subscription,
 * standing in for the renderer's framework hook.
 */
function mount(options: {
  account?: 'unloaded' | 'signed-out' | 'credential-stored'
  pages?: PlatformPages
  copy?: typeof en | typeof zh
} = {}) {
  const copy = options.copy ?? en
  const pages = options.pages ?? createPlatformPages()
  const initial = options.account ?? 'credential-stored'
  let account = snapshot(initial === 'unloaded' ? undefined : initial)
  const openMembershipPurchase = vi.fn()
  let live = true
  let rerender = () => {}
  const dismiss = vi.fn(() => { live = false; rerender() })
  const keepOpen = vi.fn(() => vi.fn())
  // The chain renderer passes the owner share and the selector's match, which
  // here is that same owner, so the entry receives both.
  const owner: QuotaNoticeOwnerProps = { code: 'ACCOUNT_QUOTA', message: noticeMessage, dismiss, keepOpen }
  const element = () => live
    ? <AccountQuotaNotice {...({} as GlobalStandardProps)} {...owner} matched={owner}
      openMembershipPurchase={openMembershipPurchase}
      useAccount={selector => selector(account)}
      usePlatformPage={selector => selector(pages.getSnapshot())}
      t={key => copy[key as AccountKey]} />
    : null
  const rendered = render(element())
  rerender = () => { rendered.rerender(element()) }
  // Page changes re-render through the channel's subscription, the way the
  // renderer's framework hook does; release it so no callback reaches an
  // unmounted instance.
  mountedSubscriptions.push(pages.subscribe(rerender))
  return {
    dismiss,
    keepOpen,
    openMembershipPurchase,
    pages,
    rendered,
    setStatus: (status: 'signed-out' | 'credential-stored') => { account = snapshot(status); rerender() },
    failStream: () => { account = { ...account, failed: true }; rerender() },
  }
}

it.each([en, zh])('opens the in-app membership purchase page for the claimed account notice', (copy) => {
  const { dismiss, openMembershipPurchase, pages } = mount({ copy })
  expect(screen.getByRole('dialog', { name: copy.quotaTitle }).textContent).toContain(copy.quotaDescription)
  fireEvent.click(screen.getByRole('button', { name: copy.quotaTopUp }))
  // The purchase page is a mode of its own, so the notice answers itself in the
  // same gesture: leaving it on screen would cover the page it opens.
  expect(dismiss).toHaveBeenCalledOnce()
  expect(openMembershipPurchase).toHaveBeenCalledOnce()
  // No native page is requested for a top-up any more.
  expect(pages.getSnapshot()).toBeNull()
  expect(screen.queryByRole('dialog')).toBeNull()
})

it.each([en, zh])('dismisses the account notice without buying', (copy) => {
  const { dismiss, openMembershipPurchase } = mount({ copy })
  fireEvent.click(screen.getByRole('button', { name: copy.cancel }))
  expect(dismiss).toHaveBeenCalledOnce()
  expect(openMembershipPurchase).not.toHaveBeenCalled()
  expect(screen.queryByRole('dialog')).toBeNull()
})

it.each([en, zh])('dismisses the account notice through its close button', (copy) => {
  const { dismiss, openMembershipPurchase } = mount({ copy })
  fireEvent.click(screen.getByRole('button', { name: copy.close }))
  expect(dismiss).toHaveBeenCalledOnce()
  expect(openMembershipPurchase).not.toHaveBeenCalled()
  expect(screen.queryByRole('dialog')).toBeNull()
})

it.each([en, zh])('defers the balance Modal while any Platform page is showing', async (copy) => {
  const { dismiss, pages } = mount({ copy })
  expect(screen.getByRole('dialog', { name: copy.quotaTitle })).toBeTruthy()
  // Another surface already shows a native page: its opaque view covers this
  // document, so the notice must not paint a Modal the user cannot see or click.
  await act(async () => { pages.open('usage', () => {}) })
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(screen.queryByRole('button', { name: copy.quotaTopUp })).toBeNull()
  expect(dismiss).not.toHaveBeenCalled()
  // Returning from the page reveals the still-live notice.
  await act(async () => { pages.close() })
  expect(screen.getByRole('dialog', { name: copy.quotaTitle })).toBeTruthy()
  expect(dismiss).not.toHaveBeenCalled()
})

it.each(['credential-stored', 'signed-out'] as const)('waits for the first account snapshot: %s', (status) => {
  vi.useFakeTimers()
  const { dismiss, setStatus } = mount({ account: 'unloaded' })
  act(() => { vi.advanceTimersByTime(10_000) })
  expect(dismiss).not.toHaveBeenCalled()
  expect(screen.queryByRole('alert')).toBeNull()
  expect(screen.queryByRole('dialog')).toBeNull()
  act(() => { setStatus(status) })
  if (status === 'credential-stored') {
    expect(screen.getByRole('dialog', { name: en.quotaTitle })).toBeTruthy()
    expect(dismiss).not.toHaveBeenCalled()
  } else {
    expect(screen.getByRole('alert').textContent).toBe(noticeMessage)
    act(() => { vi.runAllTimers() })
    expect(dismiss).toHaveBeenCalledOnce()
  }
})

it('shows a timed Toast when the account stream fails before its first snapshot', () => {
  vi.useFakeTimers()
  const { dismiss, failStream } = mount({ account: 'unloaded' })
  act(() => { vi.advanceTimersByTime(10_000) })
  expect(screen.queryByRole('alert')).toBeNull()
  expect(dismiss).not.toHaveBeenCalled()
  act(() => { failStream() })
  expect(screen.getByRole('alert').textContent).toBe(noticeMessage)
  expect(screen.queryByRole('dialog')).toBeNull()
  act(() => { vi.runAllTimers() })
  expect(dismiss).toHaveBeenCalledOnce()
  expect(screen.queryByRole('alert')).toBeNull()
})

it('uses a timed Toast while the account is signed out', () => {
  vi.useFakeTimers()
  const { dismiss } = mount({ account: 'signed-out' })
  expect(screen.getByRole('alert').textContent).toBe(noticeMessage)
  expect(screen.queryByRole('button')).toBeNull()
  act(() => { vi.runAllTimers() })
  expect(dismiss).toHaveBeenCalledOnce()
  expect(screen.queryByRole('alert')).toBeNull()
})

// FORK DIVERGENCE: this React build defers the root update the sign-out effect
// queues, so the synchronous `act` returns before the fallback Toast unmounts;
// awaiting the act gives that update its microtask.
it.each([en, zh])('takes the balance Modal down when the account signs out', async (copy) => {
  const { dismiss, setStatus } = mount({ copy })
  expect(screen.getByRole('dialog', { name: copy.quotaTitle })).toBeTruthy()
  await act(async () => { setStatus('signed-out') })
  expect(dismiss).toHaveBeenCalledOnce()
  expect(screen.queryByRole('dialog')).toBeNull()
  // dismiss() re-renders the root from the entry's effect; React 19 commits that nested render after the act.
  await waitFor(() => { expect(screen.queryByRole('alert')).toBeNull() })
})
