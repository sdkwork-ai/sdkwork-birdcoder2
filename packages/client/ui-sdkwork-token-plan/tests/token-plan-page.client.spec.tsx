// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createSnapshotStore, type SessionListState } from '@deepseek-ai/dsh-client-runtime/client'
import type { WorkspaceSnapshot } from '@deepseek-ai/dsh-api-workspace-controller/client'
import { bindSnapshotSelector } from '@deepseek-ai/dsh-client-ui-renderer/client'
import { createTokenManager } from '@sdkwork/sdk-common'
import { TokenPlanPage, type TokenPlanPageProps } from '../src/client/TokenPlanPage.tsx'

let capturedTeam: { port: object } | undefined
let capturedAngel: { translate: (key: string, defaultValue?: string) => string } | undefined
vi.mock('@sdkwork/membership-pc-subscription/catalog', () => ({
  SdkworkSubscriptionCatalogPage: (props: {
    angel?: { translate: (key: string, defaultValue?: string) => string }
    currentPoints?: number | null
    notifyOutlet?: () => unknown
    onLoginRequired?: () => void
    onNotify?: (message: string, tone: 'error' | 'info' | 'success') => void
    team?: { port: object }
  }) => {
    const Outlet = props.notifyOutlet
    capturedAngel = props.angel
    capturedTeam = props.team
    return (
      <div data-testid="token-plan-catalog">
        {Outlet ? <Outlet /> : null}
        {props.team ? <div data-testid="token-plan-team-port" /> : null}
        <div data-testid="token-plan-points">{String(props.currentPoints)}</div>
        <button type="button" onClick={() => props.onLoginRequired?.()}>login</button>
        <button type="button" onClick={() => props.onNotify?.('paid', 'success')}>notify-success</button>
        <button type="button" onClick={() => props.onNotify?.('wait', 'info')}>notify-info</button>
        <button type="button" onClick={() => props.onNotify?.('fail', 'error')}>notify-error</button>
      </div>
    )
  },
  sdkworkSubscriptionCatalogHostComponents: {},
}))

vi.mock('@sdkwork/ui-pc-react', () => ({
  // The sibling kit's provider resolves React from its own checkout's store,
  // which is a second instance inside this process. The chrome surface under
  // test only reads the provider's marker attributes and its children, so the
  // stub republishes exactly those.
  SdkworkThemeProvider: ({
    children,
    className,
    themeColor,
    themeSelection,
  }: {
    children?: React.ReactNode
    className?: string
    themeColor?: string
    themeSelection?: string
  }) => (
    <div
      className={className}
      data-sdk-theme-provider=""
      data-theme={themeColor}
      data-theme-selection={themeSelection}
    >
      {children}
    </div>
  ),
}))

let capturedOnCompleted: (() => Promise<void> | void) | undefined
let capturedCommerceOptions: {
  onCompleted: () => Promise<void> | void
  openSignIn?: () => void
} | undefined
vi.mock('../src/client/commerce-components.tsx', () => ({
  createTokenPlanCommerceComponents: (options: {
    onCompleted: () => Promise<void> | void
    openSignIn?: () => void
  }) => {
    capturedOnCompleted = options.onCompleted
    capturedCommerceOptions = options
    // The catalog host components this page consumes: the points purchase
    // dialog it renders whenever the purchase entry asked for it.
    return {
      pointsPurchaseModal: (props: { currentPoints?: number | null; isOpen: boolean; onClose: () => void }) => (
        <div data-testid="points-purchase" data-points={String(props.currentPoints)}>
          <button type="button" onClick={props.onClose}>close-points</button>
        </div>
      ),
    }
  },
}))

let configured = false
let signedIn = false
let membershipEnabled = true
let serviceListener: (() => void) | undefined
let capturedServiceArgs: unknown[] | undefined
const openSignIn = vi.fn()
const openSignInInPlace = vi.fn()
const teamPort = { kind: 'token-plan-team-port' }
const readTeamSubscriptionPort = vi.fn(() => teamPort)
const readComputeAccount = vi.fn<() => Promise<unknown>>()
let pointsPurchasePending = false
const clearPointsPurchase = vi.fn(() => { pointsPurchasePending = false })

vi.mock('../src/client/token-plan-service.ts', () => ({
  // The page's account store derives the displayed total through this helper,
  // so the module mock keeps the same arithmetic as the real service.
  computeAccountTotal: (account?: { available?: number; frozen?: number }) =>
    account?.available === undefined ? undefined : account.available + (account.frozen ?? 0),
  TokenPlanService: class {
    constructor(...args: unknown[]) { capturedServiceArgs = args }
    isConfigured(): boolean { return configured }
    openSignIn(): void { openSignIn() }
    openSignInInPlace(): void { openSignInInPlace() }
    readCommerce(): { checkout: object; membership: object } { return { checkout: {}, membership: {} } }
    readComputeAccount(): Promise<unknown> { return readComputeAccount() }
    readTeamSubscriptionPort(): object { return readTeamSubscriptionPort() }
    subscribe(listener: () => void): () => void {
      serviceListener = listener
      return () => { serviceListener = undefined }
    }
  },
}))

vi.mock('../src/client/enterprise-certification.tsx', () => ({
  EnterpriseCertificationDialog: ({ open }: { open: boolean }) => (
    open ? <div data-testid="enterprise-certification-dialog" /> : null
  ),
}))

// The page mounts the membership catalog's i18next provider. That provider
// lives in a sibling checkout whose react-i18next resolves its own React copy,
// which cannot run in this jsdom renderer; the passthrough keeps the tree shape.
vi.mock('react-i18next', () => ({
  I18nextProvider: ({ children }: { children?: React.ReactNode }) => children,
}))

function emptySessions() {
  return bindSnapshotSelector(createSnapshotStore<SessionListState>({
    ids: [], byId: {}, current: undefined, phase: 'ready', subagentsByParent: {},
    jobsBySession: {}, currentAddress: undefined,
  }))
}

function emptyWorkspaces() {
  return bindSnapshotSelector(createSnapshotStore<WorkspaceSnapshot>({
    items: [], archivedSessionIds: [], pinnedSessionIds: [], state: 'idle', phase: 'ready', error: null,
  }))
}

const t = ((key: string) => key) as TokenPlanPageProps['t']
const standard = { useSessions: emptySessions(), useWorkspaces: emptyWorkspaces() }
const env = { isConfigured: () => configured, apiBaseUrl: () => '', accessToken: () => '', subscribe: () => () => {} }
const tokenManager = createTokenManager()
const iam = {
  controller: {
    getState: () => ({ session: signedIn ? { authToken: 'test-auth-token' } : null }),
    subscribe: () => () => {},
  },
  openSignIn,
  requireSignedInInPlace: async () => undefined,
}

function renderPage(colorScheme: 'light' | 'dark', schemeRef?: { current: 'light' | 'dark' }) {
  let themeListener: (() => void) | undefined
  const theme = {
    getColorScheme: () => schemeRef?.current ?? colorScheme,
    subscribe: (listener: () => void) => {
      themeListener = listener
      return () => { themeListener = undefined }
    },
  }
  const element = () => (
    <TokenPlanPage
      {...standard}
      clearPointsPurchase={clearPointsPurchase}
      env={env}
      iam={iam}
      mode="token-plan"
      t={t}
      theme={theme}
      tokenManager={tokenManager}
      useMembershipEnabled={selector => selector(membershipEnabled)}
      usePointsPurchase={selector => selector(pointsPurchasePending)}
    />
  )
  const view = render(
    element(),
  )
  return {
    ...view,
    fireTheme: () => { themeListener?.() },
    requestPointsPurchase: () => { pointsPurchasePending = true; view.rerender(element()) },
    sync: () => { view.rerender(element()) },
  }
}

describe('TokenPlanPage host chrome', () => {
  afterEach(() => {
    cleanup()
    vi.useRealTimers()
    capturedTeam = undefined
    capturedAngel = undefined
    capturedCommerceOptions = undefined
    openSignIn.mockClear()
    openSignInInPlace.mockClear()
    readTeamSubscriptionPort.mockClear()
    readComputeAccount.mockReset()
    readComputeAccount.mockResolvedValue(undefined)
    clearPointsPurchase.mockClear()
    pointsPurchasePending = false
    configured = false
    signedIn = false
    membershipEnabled = true
    serviceListener = undefined
    capturedServiceArgs = undefined
  })

  it('constructs the service with the shared token manager the host injected', () => {
    renderPage('light')
    // Regression: the service needs the same transport IAM publishes; without
    // it every generated client throws before dispatch with
    // "non-open-api request requires Access-Token".
    expect(capturedServiceArgs?.[3]).toBe(tokenManager)
  })

  it('shows the unavailable notice instead of the catalog when the runtime switch is off', () => {
    configured = true
    membershipEnabled = false
    pointsPurchasePending = true
    const view = renderPage('light')

    expect(view.container.querySelector('[data-testid="token-plan-catalog"]')).toBeNull()
    expect(view.container.querySelector('[data-token-plan-disabled]')).not.toBeNull()
    expect(view.getByText('page.disabled')).toBeTruthy()
    expect(clearPointsPurchase).toHaveBeenCalled()
  })

  it('opens the enterprise certification dialog from the team purchase port', () => {
    configured = true
    renderPage('light')
    const openEnterpriseCertification = capturedServiceArgs?.[4] as (() => void) | undefined
    expect(typeof openEnterpriseCertification).toBe('function')
    act(() => { openEnterpriseCertification?.() })
    expect(document.querySelector('[data-testid="enterprise-certification-dialog"]')).not.toBeNull()
  })

  it('hands the angel membership capability to the catalog even without a team port', () => {
    configured = true
    readTeamSubscriptionPort.mockReturnValueOnce(undefined as never)
    renderPage('light')
    // The angel catalog is user-scoped, so its capability must not depend on
    // the organization (team) port being available.
    expect(capturedTeam).toBeUndefined()
    expect(typeof capturedAngel?.translate).toBe('function')
    // The host lookup echoes the key when it has no entry; the shared surface's
    // default copy is then the correct fallback.
    expect(capturedAngel?.translate('token_plan.audience.angel', '天使会员')).toBe('天使会员')
  })

  it('keeps light mode without the dark class and shows the unconfigured copy', () => {
    configured = false
    const { container } = renderPage('light')
    const surface = container.querySelector('[data-token-plan-surface="sdkwork"]')!
    expect(surface.classList.contains('dark')).toBe(false)
    expect(surface.getAttribute('data-sdk-color-mode')).toBe('light')
    expect(container.querySelector('[data-sdk-theme-provider]')?.getAttribute('data-theme')).toBe('orange')
    expect(document.documentElement.classList.contains('dark')).toBe(false)
    expect(document.documentElement.getAttribute('data-sdk-color-mode')).toBe('light')
    expect(surface.textContent).toContain('page.unconfigured')
    expect(container.querySelector('[data-testid="token-plan-team-port"]')).toBeNull()
    expect(capturedTeam).toBeUndefined()
    const catalog = surface.querySelector('[data-token-plan-catalog]')
    expect(catalog).not.toBeNull()
    expect(catalog?.className).toContain('max-w-7xl')
  })

  it('declares a four-column catalog plan grid that does not wait on the lg viewport', () => {
    const css = readFileSync(resolve(process.cwd(), 'packages/client/ui-sdkwork-token-plan/src/client/tokenPlan.css'), 'utf8')
    expect(css).toContain('[data-token-plan-catalog] .grid[class*="lg:grid-cols-4"]')
    expect(css).toContain('[data-token-plan-catalog] .grid[class*="md:grid-cols-2"][class*="lg:grid-cols-4"]')
    expect(css).toContain('repeat(4, minmax(0, 1fr))')
  })

  it('pins the angel package row and both intro-banner surfaces', () => {
    const css = readFileSync(resolve(process.cwd(), 'packages/client/ui-sdkwork-token-plan/src/client/tokenPlan.css'), 'utf8')
    // Another Tailwind sheet in the shell re-declares `md:grid-cols-2` after this
    // one, so the shared angel surface's own `lg:grid-cols-3` loses above `lg`
    // and the third package wraps onto a row of its own.
    expect(css).toContain('[data-token-plan-catalog] :where(.grid:has([data-angel-package]))')
    expect(css).toContain('repeat(3, minmax(0, 1fr)) !important')
    // The same fight costs the banner its `dark:` gradient stops, which leaves
    // `dark:text-white` heading ink on a cream card.
    expect(css).toContain('[data-token-plan-surface] [data-angel-subscription-surface] > .border-amber-200')
    expect(css).toContain('[data-token-plan-surface].dark [data-angel-subscription-surface] > .border-amber-200')
    expect(css).toContain('var(--sdk-color-surface-panel, #18181b)')
  })

  it('keeps dark variants ahead of the light utilities other sheets re-declare', () => {
    const css = readFileSync(resolve(process.cwd(), 'packages/client/ui-sdkwork-token-plan/src/client/tokenPlan.css'), 'utf8')
    // Tailwind's stock `:where(.dark, ...)` variant adds no specificity, so a
    // sibling sheet that re-declares a base utility after this one repaints a
    // dark surface with its light fill while the dark ink stays. `:is()` adds
    // the one class that keeps every `dark:` rule on top.
    expect(css).toContain('@custom-variant dark (&:is(.dark, .dark *));')
    expect(css).not.toContain('@custom-variant dark (&:where(.dark, .dark *));')
  })

  it('lets the board catalog size its own package tracks', () => {
    const css = readFileSync(resolve(process.cwd(), 'packages/client/ui-sdkwork-token-plan/src/client/tokenPlan.css'), 'utf8')
    // One annual package must fill the row; several must tile. A sibling sheet
    // re-declares the base single track after the shared `md:grid-cols-2`
    // media query, which is what left the lone card in half a row.
    expect(css).toContain('[data-token-plan-catalog] :where(.grid:has([data-board-package]))')
    expect(css).toContain('repeat(auto-fit, minmax(min(100%, 22rem), 1fr))')
  })

  it('hides organization chrome but keeps the unbound recovery panel', () => {
    const css = readFileSync(resolve(process.cwd(), 'packages/client/ui-sdkwork-token-plan/src/client/tokenPlan.css'), 'utf8')
    expect(css).toContain('[data-team-plan-surface] > header')
    expect(css).toContain('[data-team-organization-selector]')
    expect(css).toContain('[data-team-plan-error="organization_scope_required"] > :first-child')
    // A team subscription paid before this rule must still have a bind path.
    expect(css).not.toContain('[data-team-organization-bind]')
  })

  it('centers the purchase-organization confirmation dialog', () => {
    const css = readFileSync(resolve(process.cwd(), 'packages/client/ui-sdkwork-token-plan/src/client/tokenPlan.css'), 'utf8')
    expect(css).toContain('[data-team-organization-confirmation]')
    expect(css).toContain('align-items: center !important')
    // The step confirms the payment; it never asks the buyer to choose a payer.
    expect(css).toContain('[data-team-organization-confirmation] .space-y-2')
  })

  it('keeps the Tailwind entry structure the catalog utilities compile against', () => {
    const css = readFileSync(resolve(process.cwd(), 'packages/client/ui-sdkwork-token-plan/src/client/tokenPlan.css'), 'utf8')
    // The catalog and the embedded SDKWork surfaces draw with spacing, radius,
    // and breakpoint utilities that all resolve through Tailwind's theme
    // variables. An earlier attempt to fold every source into one
    // `source(none)` import dropped the theme variables from the compiled
    // sheet, and the whole catalog collapsed: cards lost their padding and
    // four-across rows packed together. Pin the entry shape that compiles them.
    expect(css).toContain('@import "tailwindcss/theme.css" layer(theme);')
    expect(css).toContain('@import "tailwindcss/utilities.css" layer(utilities);')
    expect(css).not.toContain('source(none)')
    // The team plan row keeps the personal grid's pinned track on both sides of
    // the md breakpoint, because several plugin sheets own that breakpoint.
    expect(css).toContain(':where(.grid:has([data-team-plan-card]))')
    expect(css).toContain('repeat(var(--sdkwork-team-plan-columns, 4), minmax(0, 1fr)) !important')
    for (const source of [
      'sdkwork-membership-pc-subscription/src',
      'sdkwork-order-pc-checkout/src',
      'sdkwork-order-pc-recharge/src',
      'sdkwork-ui-pc-react/src',
    ]) {
      expect(css).toContain(source)
    }
  })
  it('sends the catalog sign-in request through the in-place overlay', async () => {
    configured = true
    signedIn = false
    const view = renderPage('light')
    await waitFor(() => { expect(view.getByTestId('token-plan-catalog')).toBeTruthy() })
    // A guest who buys must come back to this catalog with the choice the
    // team surface kept, so the handoff may not switch the shell to a full
    // account page.
    fireEvent.click(view.getByText('login'))
    expect(openSignInInPlace).toHaveBeenCalledTimes(1)
    expect(openSignIn).not.toHaveBeenCalled()
  })
  it('publishes the team catalog to a guest and marks the viewer signed out', async () => {
    configured = true
    signedIn = false
    const view = renderPage('light')
    await waitFor(() => {
      expect(view.getByTestId('token-plan-catalog')).toBeTruthy()
    })
    // The team catalog is public: a guest prices plans and picks seats exactly
    // like a signed-in buyer, and the surface decides which reads it may make
    // from this flag.
    expect(view.getByTestId('token-plan-team-port')).toBeTruthy()
    expect(capturedTeam?.port).toBe(teamPort)
    expect(capturedTeam?.signedIn).toBe(false)
  })

  it('marks a signed-in viewer on the team catalog', async () => {
    configured = true
    signedIn = true
    readComputeAccount.mockResolvedValue({
      assetType: 'token_bank',
      available: 1,
      frozen: 0,
      pending: 0,
    })
    const view = renderPage('light')
    await waitFor(() => {
      expect(capturedTeam?.signedIn).toBe(true)
    })
    expect(view.getByTestId('token-plan-team-port')).toBeTruthy()
  })

  it('applies the dark class and mounts checkout after sign-in and payment completion', async () => {
    vi.useFakeTimers()
    configured = true
    signedIn = true
    const scheme = { current: 'dark' as 'light' | 'dark' }
    const view = renderPage('dark', scheme)
    const surface = view.container.querySelector('[data-token-plan-surface="sdkwork"]')!
    expect(surface.classList.contains('dark')).toBe(true)
    expect(surface.getAttribute('data-sdk-color-mode')).toBe('dark')
    expect(document.documentElement.classList.contains('dark')).toBe(true)
    expect(document.documentElement.getAttribute('data-sdk-color-mode')).toBe('dark')
    expect(view.getByTestId('token-plan-catalog')).toBeTruthy()
    // The desktop host hands the shared catalog page its team port, so the
    // personal/team audience switch is available in this window.
    expect(view.getByTestId('token-plan-team-port')).toBeTruthy()
    expect(capturedTeam?.port).toBe(teamPort)
    expect(readTeamSubscriptionPort).toHaveBeenCalled()
    act(() => { serviceListener?.() })
    fireEvent.click(view.getByText('login'))
    // The catalog's own sign-in handoff stays in place so the buyer returns to it.
    expect(openSignInInPlace).toHaveBeenCalled()
    await act(async () => { await capturedOnCompleted?.() })
    fireEvent.click(view.getByText('notify-success'))
    expect(view.getByRole('status').textContent).toContain('paid')
    fireEvent.click(view.getByLabelText('notify.close'))
    fireEvent.click(view.getByText('notify-info'))
    expect(view.getByRole('status').textContent).toContain('wait')
    act(() => { vi.runOnlyPendingTimers() })
    fireEvent.click(view.getByText('notify-error'))
    expect(view.getByRole('status').textContent).toContain('fail')
    scheme.current = 'light'
    act(() => { view.fireTheme() })
    expect(view.container.querySelector('[data-token-plan-surface="sdkwork"]')?.classList.contains('dark')).toBe(false)
    vi.useRealTimers()
  })

  it('reads the Token Bank account and refills the catalog figure after completion', async () => {
    configured = true
    signedIn = true
    readComputeAccount.mockResolvedValue({
      assetType: 'token_bank',
      available: 42.5,
      frozen: 0,
      pending: 0,
    })
    const view = renderPage('light')
    await waitFor(() => {
      expect(view.getByTestId('token-plan-points').textContent).toBe('42.5')
    })
    expect(readComputeAccount).toHaveBeenCalledTimes(1)

    // A settled recharge/redemption asks the page to refresh; the new account
    // figure must flow into every points dialog without reloading the catalog.
    readComputeAccount.mockResolvedValue({
      assetType: 'token_bank',
      available: 100,
      frozen: 0,
      pending: 0,
    })
    await act(async () => { await capturedOnCompleted?.() })
    await waitFor(() => {
      expect(view.getByTestId('token-plan-points').textContent).toBe('100')
    })
  })

  it('keeps the points figure empty while signed out', async () => {
    configured = true
    signedIn = false
    const view = renderPage('light')
    await waitFor(() => {
      expect(view.getByTestId('token-plan-points').textContent).toBe('null')
    })
    expect(readComputeAccount).not.toHaveBeenCalled()
  })

  it('offers the points purchase dialog the purchase entry asked for', async () => {
    configured = true
    signedIn = true
    readComputeAccount.mockResolvedValue({
      assetType: 'token_bank',
      available: 12.5,
      frozen: 0,
      pending: 0,
    })
    const view = renderPage('light')
    await waitFor(() => {
      expect(view.getByTestId('token-plan-points').textContent).toBe('12.5')
    })
    // A plain visit keeps the subscription catalog unobstructed.
    expect(view.queryByTestId('points-purchase')).toBeNull()
    act(() => { view.requestPointsPurchase() })
    // The dialog reads the same settled wallet figure the catalog shows.
    expect(view.getByTestId('points-purchase').getAttribute('data-points')).toBe('12.5')
    act(() => { fireEvent.click(view.getByText('close-points')) })
    expect(clearPointsPurchase).toHaveBeenCalled()
    act(() => { view.sync() })
    expect(view.queryByTestId('points-purchase')).toBeNull()
  })

  it('opens the host sign-in surface from the account dialogs', async () => {
    configured = true
    signedIn = false
    renderPage('light')
    await waitFor(() => { expect(capturedCommerceOptions).toBeDefined() })
    act(() => { capturedCommerceOptions?.openSignIn?.() })
    expect(openSignIn).toHaveBeenCalledTimes(1)
  })
})
