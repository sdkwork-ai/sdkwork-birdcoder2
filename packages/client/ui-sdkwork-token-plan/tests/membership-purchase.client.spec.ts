import { describe, expect, it, vi } from 'vitest'
import {
  createMembershipPurchase,
  createPointsPurchaseRequest,
} from '../src/client/membership-purchase.ts'

describe('createMembershipPurchase', () => {
  it('opens the page on the gesture, then offers points to a subscribed account', async () => {
    const openPage = vi.fn()
    const requestPoints = vi.fn()
    let settle: (active: boolean) => void = () => {}
    const readActiveMembership = vi.fn(() => new Promise<boolean>((resolve) => { settle = resolve }))
    createMembershipPurchase({ openPage, readActiveMembership, requestPoints }).open()
    // The page must not wait on the membership read: the catalog is the content
    // for every account, and the dialog is an addition to it.
    expect(openPage).toHaveBeenCalledOnce()
    expect(readActiveMembership).toHaveBeenCalledOnce()
    expect(requestPoints).not.toHaveBeenCalled()
    settle(true)
    await vi.waitFor(() => { expect(requestPoints).toHaveBeenCalledOnce() })
  })

  it.each([false, undefined])('leaves the subscription catalog alone for an account without a membership: %s', async (active) => {
    const openPage = vi.fn()
    const requestPoints = vi.fn()
    createMembershipPurchase({
      openPage,
      readActiveMembership: async () => active === true,
      requestPoints,
    }).open()
    await vi.waitFor(() => { expect(openPage).toHaveBeenCalledOnce() })
    await Promise.resolve()
    expect(requestPoints).not.toHaveBeenCalled()
  })

  it('keeps the page usable when the membership read fails', async () => {
    const openPage = vi.fn()
    const requestPoints = vi.fn()
    createMembershipPurchase({
      openPage,
      readActiveMembership: async () => { throw new Error('gateway unavailable') },
      requestPoints,
    }).open()
    await vi.waitFor(() => { expect(openPage).toHaveBeenCalledOnce() })
    await Promise.resolve()
    expect(requestPoints).not.toHaveBeenCalled()
  })
})

describe('createPointsPurchaseRequest', () => {
  it('publishes one pending dialog per request and clears it once', () => {
    const request = createPointsPurchaseRequest()
    const listener = vi.fn()
    expect(request.getSnapshot()).toBe(false)
    const release = request.subscribe(listener)
    request.request()
    expect(request.getSnapshot()).toBe(true)
    expect(listener).toHaveBeenCalledOnce()
    // A second request while the dialog is already owed changes nothing.
    request.request()
    expect(listener).toHaveBeenCalledOnce()
    request.clear()
    expect(request.getSnapshot()).toBe(false)
    expect(listener).toHaveBeenCalledTimes(2)
    release()
    request.request()
    expect(listener).toHaveBeenCalledTimes(2)
  })
})
