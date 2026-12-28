// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ReactNode } from 'react'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { bindSnapshotSelector } from '@deepseek-ai/dsh-client-test-runtime'
import { SettingsMenuRoot } from '../src/client/SettingsMenuRoot.tsx'
import type { SettingsMenuRootComponentProps, SettingsOnboardingStep, SettingsSectionRow } from '../src/client/shell-contract.ts'
import { createSettingsMenuStore } from '../src/client/menu-store.ts'
import { zh } from '../src/client/locales.ts'
import type { AccountProfile } from '../src/client/account.ts'
import type { FeedbackProfile } from '../src/client/feedback.ts'
import type { PersonaMenuProfile } from '../src/client/persona.ts'
import type { ThemeMenuSnapshot } from '../src/client/theme-source.ts'

class TestResizeObserver implements ResizeObserver {
  constructor(private readonly callback: ResizeObserverCallback) {}
  observe(target: Element): void {
    const box = { inlineSize: 180, blockSize: 48 }
    this.callback([{
      target,
      borderBoxSize: [box],
      contentBoxSize: [box],
      devicePixelContentBoxSize: [box],
      contentRect: new DOMRect(0, 0, box.inlineSize, box.blockSize),
    }], this)
  }
  unobserve(): void {}
  disconnect(): void {}
}

beforeEach(() => {
  vi.stubGlobal('matchMedia', vi.fn(() => ({ matches: true })))
  vi.stubGlobal('ResizeObserver', TestResizeObserver)
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

/** Shipped Chinese copy — the component spec asserts user-visible copy. */
const t = (key: string, params?: Record<string, string>): string => {
  const template = (zh as Record<string, string>)[key] ?? key
  return params === undefined ? template : template.replace(/\{(\w+)\}/gu, (_, name: string) => params[name] ?? `{${name}}`)
}

const EMPTY_SESSIONS = { phase: 'ready', current: 's1', byId: {} } as { phase: string; current: string | undefined; byId: Record<string, unknown> }
const EMPTY_ACCOUNT: AccountProfile = { signedIn: false }
const UNAVAILABLE_FEEDBACK: FeedbackProfile = { available: false }
const UNAVAILABLE_PERSONA: PersonaMenuProfile = { available: false }

interface RootOverrides {
  sections?: readonly SettingsSectionRow[]
  steps?: readonly SettingsOnboardingStep[]
  theme?: ThemeMenuSnapshot
  account?: AccountProfile
  feedback?: FeedbackProfile
  persona?: PersonaMenuProfile
  sessions?: typeof EMPTY_SESSIONS
  updatesAvailable?: boolean
  desktopPluginsAvailable?: boolean
  desktopPluginsUsable?: boolean
  quitAvailable?: boolean
  aboutAvailable?: boolean
}

/** Render the root with stubbed framework hooks and inject callbacks. */
function root(over: RootOverrides = {}) {
  const setTheme = vi.fn()
  const signIn = vi.fn()
  const logout = vi.fn()
  const refreshAccount = vi.fn()
  const openEnterpriseCertification = vi.fn()
  const checkForUpdates = vi.fn()
  const openFeedback = vi.fn()
  const openPersona = vi.fn()
  const openAbout = vi.fn()
  const openDesktopPlugins = vi.fn()
  const quitApp = vi.fn()
  const useSections = vi.fn((sel: (rows: readonly SettingsSectionRow[]) => readonly SettingsSectionRow[]) => sel(over.sections ?? []))
  const useOnboardingSteps = vi.fn(
    (sel: (steps: readonly SettingsOnboardingStep[]) => readonly SettingsOnboardingStep[]) => sel(over.steps ?? []),
  )
  const useTheme = vi.fn((sel: (theme: ThemeMenuSnapshot) => ThemeMenuSnapshot) => sel(over.theme ?? { preference: 'system', revision: 0 }))
  const useAccount = vi.fn((sel: (account: AccountProfile) => AccountProfile) => sel(over.account ?? EMPTY_ACCOUNT))
  const useFeedback = vi.fn((sel: (feedback: FeedbackProfile) => FeedbackProfile) => sel(over.feedback ?? UNAVAILABLE_FEEDBACK))
  const usePersona = vi.fn((sel: (persona: PersonaMenuProfile) => PersonaMenuProfile) => sel(over.persona ?? UNAVAILABLE_PERSONA))
  const useSessions = vi.fn((sel: (sessions: typeof EMPTY_SESSIONS) => boolean) => sel(over.sessions ?? EMPTY_SESSIONS))
  const renderSlot = vi.fn((name: string, _owner: unknown, opts?: { only?: string }): ReactNode => (
    <span data-slot={name}>{name}{opts?.only !== undefined ? `:${opts.only}` : ''}</span>
  ))
  const menu = createSettingsMenuStore().create()
  const props = {
    useStore: bindSnapshotSelector(menu),
    actions: menu.actions,
    useSections: useSections as never,
    useOnboardingSteps: useOnboardingSteps as never,
    useTheme: useTheme as never,
    useAccount: useAccount as never,
    useFeedback: useFeedback as never,
    usePersona: usePersona as never,
    useSessions: useSessions as never,
    renderSlot: renderSlot as never,
    setTheme,
    signIn,
    logout,
    refreshAccount,
    openEnterpriseCertification,
    checkForUpdates,
    openFeedback,
    openPersona,
    openAbout,
    aboutAvailable: over.aboutAvailable ?? false,
    updatesAvailable: over.updatesAvailable ?? false,
    openDesktopPlugins,
    desktopPluginsAvailable: over.desktopPluginsAvailable ?? false,
    desktopPluginsUsable: over.desktopPluginsUsable ?? false,
    quitApp,
    quitAvailable: over.quitAvailable ?? false,
    t,
  }
  render(<SettingsMenuRoot {...props as unknown as SettingsMenuRootComponentProps} />)
  return {
    setTheme, signIn, logout, refreshAccount, openEnterpriseCertification, checkForUpdates, openFeedback, openPersona,
    openAbout, openDesktopPlugins, quitApp, renderSlot, menu,
  }
}

function trigger(): HTMLButtonElement {
  const button = document.querySelector('button[aria-haspopup="menu"]')
  if (button === null) throw new Error('settings trigger not rendered')
  return button as HTMLButtonElement
}

function openMenu() {
  act(() => { fireEvent.pointerEnter(trigger()) })
}

/** Row labels of the card behind the trigger, in render order. */
function menuLabels(): string[] {
  const card = screen.getByRole('menu')
  return [...card.querySelectorAll<HTMLElement>('[role="menuitem"]')].map(row => row.textContent ?? '')
}

/** Hover a row to open the flyout it parents, then return the flyout's body. */
function openFlyout(name: string): HTMLElement {
  act(() => { fireEvent.mouseEnter(screen.getByRole('menuitem', { name })) })
  const menus = screen.getAllByRole('menu')
  expect(menus).toHaveLength(2)
  return menus[1] as HTMLElement
}

describe('SettingsMenuRoot', () => {
  it('renders the rail trigger with the trigger slot content and menu semantics', () => {
    const { renderSlot } = root()
    const button = trigger()
    expect(button.getAttribute('aria-haspopup')).toBe('menu')
    expect(button.getAttribute('aria-expanded')).toBe('false')
    expect(renderSlot).toHaveBeenCalledWith('settings.trigger', {})
    expect(screen.queryByRole('menu')).toBeNull()
  })

  it('opens the hover menu with no account identity header, two destinations and three families, and a disabled sign-out footer', () => {
    const { logout } = root()
    openMenu()
    expect(screen.getByRole('menu')).not.toBeNull()
    // No account identity header while signed out: the signed-out surface is
    // the sign-in row, which the anonymous default does not advertise.
    expect(screen.queryByText('未登录')).toBeNull()
    // The card is two ungrouped destinations and three destination families
    // (`menuLabels` walks the pinned footer too, which owns sign-out). The
    // flat per-destination list is gone: the card stays one screen tall.
    expect(menuLabels()).toEqual([
      '设置', '账号与平台', '业务与部署', '偏好与支持', '退出登录',
    ])
    // The families advertise their second level before being hovered.
    for (const family of ['账号与平台', '业务与部署', '偏好与支持']) {
      const row = screen.getByRole('menuitem', { name: family })
      expect(row.getAttribute('aria-haspopup')).toBe('menu')
      expect(row.getAttribute('aria-expanded')).toBe('false')
    }
    // The destinations live in their family's flyout, not the root list.
    expect(screen.queryByRole('menuitem', { name: '中转站 API Key 管理' })).toBeNull()
    expect(screen.queryByRole('menuitem', { name: '我的应用' })).toBeNull()
    expect(screen.queryByRole('menuitem', { name: '外观' })).toBeNull()
    expect(screen.queryByRole('menuitem', { name: '帮助' })).toBeNull()
    // No feedback row without a feedback provider; no update row without the
    // desktop preload surface; no account group.
    expect(screen.queryByRole('menuitem', { name: '反馈' })).toBeNull()
    expect(screen.queryByRole('menuitem', { name: '检查更新' })).toBeNull()
    expect(screen.queryByRole('menuitem', { name: '会员等级' })).toBeNull()
    expect(screen.queryByRole('menuitem', { name: '登录 / 注册' })).toBeNull()
    // Footer: the anonymous default disables sign-out.
    const signOut = screen.getByRole('menuitem', { name: '退出登录' })
    expect((signOut as HTMLButtonElement).disabled).toBe(true)
    act(() => { signOut.click() })
    expect(logout).not.toHaveBeenCalled()
  })

  it('opens the About dialog from the app menu row when the About service is mounted', () => {
    const { openAbout } = root({ aboutAvailable: true })
    openMenu()
    openFlyout('偏好与支持')
    act(() => { screen.getByRole('menuitem', { name: '关于' }).click() })
    expect(openAbout).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('menu')).toBeNull()
  })

  it('hides the About row without the About service', () => {
    root()
    openMenu()
    openFlyout('偏好与支持')
    expect(screen.queryByRole('menuitem', { name: '关于' })).toBeNull()
  })

  it('opens the official-account modal seat from its row', () => {
    const { renderSlot } = root()
    openMenu()
    openFlyout('账号与平台')
    act(() => { screen.getByRole('menuitem', { name: '公众号账号' }).click() })
    // The shell owns visibility for both feature modals; the row flips this
    // seat open and every dismissal path comes back through onClose.
    expect(renderSlot).toHaveBeenCalledWith(
      'settings.officialAccounts',
      { open: true, onClose: expect.any(Function) as () => void },
    )
    expect(screen.queryByRole('menu')).toBeNull()
  })

  it('groups the account, mini-program and relay-key rows under 账号与平台 and opens their seats', () => {
    const { renderSlot } = root()
    openMenu()
    const flyout = openFlyout('账号与平台')
    // Account order inside the family: account, mini program, relay credential.
    expect([...flyout.querySelectorAll<HTMLElement>('[role="menuitem"]')].map(row => row.textContent))
      .toEqual(['公众号账号', '小程序账号', '中转站 API Key 管理'])
    // All seats are mounted closed by the shell before any row opens them.
    for (const seat of ['settings.officialAccounts', 'settings.miniPrograms', 'settings.apiKeys']) {
      expect(renderSlot).toHaveBeenCalledWith(seat, { open: false, onClose: expect.any(Function) as () => void })
    }

    act(() => { screen.getByRole('menuitem', { name: '小程序账号' }).click() })
    const miniProgramCall = renderSlot.mock.calls.findLast(([name]) => name === 'settings.miniPrograms')!
    expect(miniProgramCall[1]).toMatchObject({ open: true })
    act(() => { (miniProgramCall[1] as { onClose: () => void }).onClose() })
    expect(renderSlot).toHaveBeenCalledWith('settings.miniPrograms', { open: false, onClose: expect.any(Function) as () => void })
    expect(screen.queryByRole('menu')).toBeNull()
  })

  it('groups the domain, certificate and deployed-app rows under 业务与部署 and opens their seats', () => {
    const { renderSlot } = root()
    openMenu()
    const flyout = openFlyout('业务与部署')
    // Deployment surfaces: domain, certificate, deployed apps.
    expect([...flyout.querySelectorAll<HTMLElement>('[role="menuitem"]')].map(row => row.textContent))
      .toEqual(['域名管理', '证书管理', '我的应用'])
    for (const seat of ['settings.dns', 'settings.certificates', 'settings.myDeployments']) {
      expect(renderSlot).toHaveBeenCalledWith(seat, { open: false, onClose: expect.any(Function) as () => void })
    }

    act(() => { screen.getByRole('menuitem', { name: '域名管理' }).click() })
    const dnsCall = renderSlot.mock.calls.findLast(([name]) => name === 'settings.dns')!
    expect(dnsCall[1]).toMatchObject({ open: true })
    act(() => { (dnsCall[1] as { onClose: () => void }).onClose() })
    expect(renderSlot).toHaveBeenCalledWith('settings.dns', { open: false, onClose: expect.any(Function) as () => void })
    expect(screen.queryByRole('menu')).toBeNull()

    openMenu()
    openFlyout('业务与部署')
    act(() => { screen.getByRole('menuitem', { name: '证书管理' }).click() })
    const certificateCall = renderSlot.mock.calls.findLast(([name]) => name === 'settings.certificates')!
    expect(certificateCall[1]).toMatchObject({ open: true })
    act(() => { (certificateCall[1] as { onClose: () => void }).onClose() })
    expect(renderSlot).toHaveBeenCalledWith('settings.certificates', { open: false, onClose: expect.any(Function) as () => void })
    expect(screen.queryByRole('menu')).toBeNull()

    openMenu()
    openFlyout('业务与部署')
    act(() => { screen.getByRole('menuitem', { name: '我的应用' }).click() })
    const deploymentsCall = renderSlot.mock.calls.findLast(([name]) => name === 'settings.myDeployments')!
    expect(deploymentsCall[1]).toMatchObject({ open: true })
    act(() => { (deploymentsCall[1] as { onClose: () => void }).onClose() })
    expect(renderSlot).toHaveBeenCalledWith('settings.myDeployments', { open: false, onClose: expect.any(Function) as () => void })
    expect(screen.queryByRole('menu')).toBeNull()
  })

  it('renders the account card seat directly under the identity row, above the feature group', () => {
    const { renderSlot } = root({ account: { signedIn: true, username: 'Super Administrator' } })
    openMenu()

    const identity = screen.getByText('Super Administrator')
    const card = document.querySelector('[data-slot="settings.menu.account"]')
    expect(card).not.toBeNull()
    // The card sits below the user name and above the first command row.
    expect(identity.compareDocumentPosition(card!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    const settingsRow = screen.getByRole('menuitem', { name: '设置' })
    expect(card!.compareDocumentPosition(settingsRow) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    // The card is a block, not a row: it never joins the menuitem walk.
    expect(card!.closest('[role="menuitem"]')).toBeNull()

    // The shell hands the card exactly one affordance: dismissing the menu it
    // was drawn in (the card opens the billing dashboard over it).
    const owner = renderSlot.mock.calls.find(([name]) => name === 'settings.menu.account')![1] as { close: () => void }
    act(() => { owner.close() })
    expect(screen.queryByRole('menu')).toBeNull()
  })

  it('renders the wallet card under the usage card, above the feature group', () => {
    const { renderSlot } = root({ account: { signedIn: true, username: 'Super Administrator' } })
    openMenu()

    const usage = document.querySelector('[data-slot="settings.menu.account"]')
    const wallet = document.querySelector('[data-slot="settings.menu.plan"]')
    expect(wallet).not.toBeNull()
    // The wallet follows the spend card: the account group answers both
    // "what did I spend" and "what do I have left" before the commands.
    expect(usage!.compareDocumentPosition(wallet!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(wallet!.compareDocumentPosition(screen.getByRole('menuitem', { name: '设置' })) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    // It stays out of the menuitem walk like the account card.
    expect(wallet!.closest('[role="menuitem"]')).toBeNull()

    const owner = renderSlot.mock.calls.find(([name]) => name === 'settings.menu.plan')![1] as { close: () => void }
    act(() => { owner.close() })
    expect(screen.queryByRole('menu')).toBeNull()
  })

  it('opens the points purchase modal from the wallet card and closes it by every path', () => {
    const { renderSlot } = root({ account: { signedIn: true, username: 'Super Administrator' } })
    openMenu()
    // The modal is a seat of its own: the popover unmounts its content on
    // close, so a purchase surface hosted inside the card would vanish under
    // the user mid-payment. The shell renders it closed until asked.
    expect(renderSlot).toHaveBeenCalledWith(
      'settings.pointsRecharge',
      { open: false, onClose: expect.any(Function) as () => void },
    )
    const owner = renderSlot.mock.calls.find(([name]) => name === 'settings.menu.plan')![1] as {
      close: () => void
      openPointsRecharge: () => void
    }
    // The card dismisses the menu and asks for the modal in the same gesture.
    act(() => {
      owner.close()
      owner.openPointsRecharge()
    })
    expect(screen.queryByRole('menu')).toBeNull()
    const opened = renderSlot.mock.calls.findLast(([name]) => name === 'settings.pointsRecharge')!
    expect(opened[1]).toMatchObject({ open: true })

    // Dismissal is the shell's write: the modal's own close paths (Escape,
    // mask, header control) all end in this callback.
    act(() => { (opened[1] as { onClose: () => void }).onClose() })
    expect(renderSlot).toHaveBeenLastCalledWith(
      'settings.pointsRecharge',
      { open: false, onClose: expect.any(Function) as () => void },
    )
  })

  it('opens the settings dialog from the settings row and closes it by every path', () => {
    const { renderSlot } = root({
      sections: [
        { id: 'general', order: 0, label: '通用' },
        { id: 'models', order: 10, label: '模型' },
      ],
    })
    openMenu()
    act(() => { screen.getByRole('menuitem', { name: '设置' }).click() })
    // The menu closes and the modal opens on the first section.
    expect(screen.queryByRole('menu')).toBeNull()
    const dialog = screen.getByRole('dialog', { name: 'settings.header' })
    expect(dialog).not.toBeNull()
    expect(renderSlot).toHaveBeenCalledWith('settings.section', { close: expect.any(Function) as () => void }, { only: 'general' })
    expect(screen.getByRole('button', { name: '通用' }).getAttribute('aria-current')).toBe('true')

    // Section switch moves the aria-current and the filtered section seat.
    act(() => { screen.getByRole('button', { name: '模型' }).click() })
    expect(screen.getByRole('button', { name: '模型' }).getAttribute('aria-current')).toBe('true')
    expect(screen.getByRole('button', { name: '通用' }).getAttribute('aria-current')).toBeNull()
    expect(renderSlot).toHaveBeenLastCalledWith('settings.section', { close: expect.any(Function) as () => void }, { only: 'models' })

    // Close path 1: Escape.
    act(() => { fireEvent.keyDown(document, { key: 'Escape' }) })
    expect(screen.queryByRole('dialog')).toBeNull()
    // Reopen; close path 2: the mask.
    act(() => { fireEvent.pointerEnter(trigger()) })
    act(() => { screen.getByRole('menuitem', { name: '设置' }).click() })
    const mask = document.querySelector('[aria-hidden="true"]')
    act(() => { fireEvent.click(mask!) })
    expect(screen.queryByRole('dialog')).toBeNull()
    // Reopen; close path 3: the header close button (focused on open).
    act(() => { fireEvent.pointerEnter(trigger()) })
    act(() => { screen.getByRole('menuitem', { name: '设置' }).click() })
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'settings.close' }))
    act(() => { screen.getByRole('button', { name: 'settings.close' }).click() })
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('opens a deep-linked section and hands its provider focus to that section', () => {
    const { menu, renderSlot } = root({
      sections: [
        { id: 'general', order: 0, label: '通用' },
        { id: 'models', order: 10, label: '模型' },
      ],
    })
    const sectionCall = () => renderSlot.mock.calls.findLast(([name]) => name === 'settings.section')
    act(() => { menu.actions.openSection('models', 'birdcoder') })
    expect(screen.getByRole('dialog')).not.toBeNull()
    expect(sectionCall()).toEqual([
      'settings.section',
      { close: expect.any(Function) as () => void, focusProvider: 'birdcoder' },
      { only: 'models' },
    ])
    // Choosing another row by hand is an ordinary visit: the reveal target
    // does not follow the user to the next section.
    act(() => { screen.getByRole('button', { name: '通用' }).click() })
    expect(sectionCall()).toEqual([
      'settings.section',
      { close: expect.any(Function) as () => void },
      { only: 'general' },
    ])
    // Closing forgets the reveal target, so a later open keeps the page's position.
    act(() => { screen.getByRole('button', { name: 'settings.close' }).click() })
    act(() => { menu.actions.openSection('models') })
    expect(sectionCall()).toEqual([
      'settings.section',
      { close: expect.any(Function) as () => void },
      { only: 'models' },
    ])
  })

  it('gives the Skills settings row its own glyph instead of the fallback gear', () => {
    root({
      sections: [
        { id: 'general', order: 0, label: '通用' },
        { id: 'skills', order: 12, label: '技能设置' },
        { id: 'skill-manager', order: 13, label: '技能' },
      ],
    })
    openMenu()
    act(() => { screen.getByRole('menuitem', { name: '设置' }).click() })
    // The fork's own page reads as skills, not as another gear row.
    expect(screen.getByRole('button', { name: '技能设置' }).querySelector('svg')?.getAttribute('data-icon'))
      .toBe('dsw-icon-skill-outline-regular')
    // Unknown section ids keep the settings gear, so a third-party page still
    // has a stable fallback glyph.
    expect(screen.getByRole('button', { name: '技能' }).querySelector('svg')?.getAttribute('data-icon'))
      .toBe('dsw-icon-settings-outline-regular')
  })

  it('switches the theme through the appearance submenu with the current preference checked', () => {
    const { setTheme } = root({ theme: { preference: 'light', revision: 2 } })
    openMenu()
    openFlyout('偏好与支持')
    // Appearance is a third level: its own flyout opens from the support family.
    act(() => { fireEvent.mouseEnter(screen.getByRole('menuitem', { name: '外观' })) })
    expect(screen.getAllByRole('menu')).toHaveLength(3)
    const dark = screen.getByRole('menuitem', { name: '深色' })
    const light = screen.getByRole('menuitem', { name: '浅色' })
    const system = screen.getByRole('menuitem', { name: '跟随系统' })
    // The current preference carries the trailing check marker.
    expect(light.querySelector('svg[class*="check"]')).not.toBeNull()
    expect(dark.querySelector('svg[class*="check"]')).toBeNull()
    expect(system.querySelector('svg[class*="check"]')).toBeNull()
    act(() => { dark.click() })
    expect(setTheme).toHaveBeenCalledWith('dark')
    expect(screen.queryByRole('menu')).toBeNull()
  })

  it('renders the account group and enables sign-out when a provider publishes a profile', () => {
    const { logout } = root({
      account: { signedIn: true, username: 'birdcoder', membership: 'Pro', points: 128 },
    })
    openMenu()
    expect(screen.getByText('birdcoder')).not.toBeNull()
    expect(screen.getByRole('menuitem', { name: 'Pro' })).not.toBeNull()
    expect(screen.getByRole('menuitem', { name: '积分余额' })).not.toBeNull()
    // A signed-in profile never shows the sign-in row.
    expect(screen.queryByRole('menuitem', { name: '登录 / 注册' })).toBeNull()
    const signOut = screen.getByRole('menuitem', { name: '退出登录' })
    expect((signOut as HTMLButtonElement).disabled).toBe(false)
    act(() => { signOut.click() })
    expect(logout).toHaveBeenCalledTimes(1)
  })

  it('labels a personal login username with the personal badge', () => {
    const { refreshAccount } = root({ account: { signedIn: true, username: 'Super Administrator', accountKind: 'personal' } })
    openMenu()
    expect(refreshAccount).toHaveBeenCalledTimes(1)
    expect(screen.getByText('Super Administrator')).not.toBeNull()
    expect(screen.getByText('个人')).not.toBeNull()
    expect(screen.queryByRole('menuitem', { name: '企业认证' })).toBeNull()
  })

  it('shows the enterprise name and certification state and opens the certification page while unverified', () => {
    const { openEnterpriseCertification } = root({
      account: {
        signedIn: true,
        username: 'Acme Admin',
        accountKind: 'enterprise',
        organizationId: 'org-1',
        organizationName: 'Acme Works',
        enterpriseVerificationStatus: 'unverified',
        enterpriseCertificationAvailable: true,
      },
    })
    openMenu()
    expect(screen.getByText('企业')).not.toBeNull()
    expect(screen.getByText('Acme Works')).not.toBeNull()
    expect(screen.getByText('未认证')).not.toBeNull()
    const certification = screen.getByRole('menuitem', { name: '企业认证' })
    act(() => { certification.click() })
    expect(openEnterpriseCertification).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('menu')).toBeNull()
  })

  it('collapses the enterprise seat facts to a badge whose hover popover shows the details', async () => {
    root({
      account: {
        signedIn: true,
        username: 'Acme Admin',
        accountKind: 'enterprise',
        organizationId: 'org-1',
        organizationName: 'Acme Works',
        enterpriseVerificationStatus: 'verified',
        enterpriseSeats: {
          ownSeatKnown: true,
          assignment: {
            seatNo: 3,
            state: 'active',
            assignedAt: '2026-11-01T12:34:56Z',
            primarySource: 'direct',
            supportingSources: ['direct'],
            firstSource: 'direct',
          },
          pool: {
            hasSubscription: true,
            planName: 'Team Pro',
            seatsPurchased: 5,
            seatsUsed: 2,
            seatsAvailable: 3,
            managementScope: 'all_organization',
            inScopeSeatsUsed: 2,
          },
        },
      },
    })
    openMenu()
    expect(screen.getByText('席位已分配')).not.toBeNull()
    expect(screen.queryByText('席位 3 · 生效中 · 直接分配')).toBeNull()
    expect(screen.queryByText('席位 2/5 · 剩余 3')).toBeNull()
    expect(screen.queryByText('套餐 · Team Pro')).toBeNull()
    fireEvent.pointerEnter(screen.getByRole('button', { name: '席位已分配' }), { pointerType: 'mouse' })
    await vi.waitFor(() => {
      expect(screen.getByRole('tooltip')).not.toBeNull()
    })
    const detail = screen.getByRole('tooltip').textContent
    expect(detail).toContain('席位 3 · 生效中 · 直接分配')
    expect(detail).toContain('席位 2/5 · 剩余 3')
    expect(detail).toContain('套餐 · Team Pro')
  })

  it('shows the compact restricted seat badge and its hover popover details', async () => {
    root({
      account: {
        signedIn: true,
        username: 'Acme Manager',
        accountKind: 'enterprise',
        organizationId: 'org-1',
        organizationName: 'Acme Works',
        enterpriseVerificationStatus: 'verified',
        enterpriseSeats: {
          ownSeatKnown: false,
          assignment: undefined,
          pool: {
            hasSubscription: true,
            seatsAvailable: 2,
            managementScope: 'departments',
            inScopeSeatsUsed: 1,
          },
        },
      },
    })
    openMenu()
    expect(screen.getByText('席位暂不可见')).not.toBeNull()
    expect(screen.queryByText('部门已用 1 · 剩余 2')).toBeNull()
    fireEvent.pointerEnter(screen.getByRole('button', { name: '席位暂不可见' }), { pointerType: 'mouse' })
    await vi.waitFor(() => {
      expect(screen.getByRole('tooltip').textContent).toContain('部门已用 1 · 剩余 2')
    })
  })

  it('keeps the certification entry away once the enterprise is verified', () => {
    root({
      account: {
        signedIn: true,
        username: 'Acme Admin',
        accountKind: 'enterprise',
        organizationId: 'org-1',
        organizationName: 'Acme Works',
        enterpriseVerificationStatus: 'verified',
        enterpriseCertificationAvailable: true,
      },
    })
    openMenu()
    expect(screen.getByText('已认证')).not.toBeNull()
    expect(screen.queryByRole('menuitem', { name: '企业认证' })).toBeNull()
  })

  it('shows the sign-in row for a signed-out provider that advertises one and opens the flow on click', () => {
    const { signIn } = root({ account: { signedIn: false, signInAvailable: true } })
    openMenu()
    // Mutual exclusivity: the sign-in row replaces the account identity
    // header while signed out.
    expect(screen.queryByText('未登录')).toBeNull()
    const signInRow = screen.getByRole('menuitem', { name: '登录 / 注册' })
    expect(signInRow).not.toBeNull()
    // The footer sign-out stays disabled without a session.
    const signOut = screen.getByRole('menuitem', { name: '退出登录' })
    expect((signOut as HTMLButtonElement).disabled).toBe(true)
    act(() => { signInRow.click() })
    expect(signIn).toHaveBeenCalledTimes(1)
    // The selection closes the menu.
    expect(screen.queryByRole('menu')).toBeNull()
  })

  it('shows the help placeholder toast and asks the desktop updater when available', () => {
    const { checkForUpdates } = root({ updatesAvailable: true })
    openMenu()
    expect(screen.getByRole('menuitem', { name: '检查更新' })).not.toBeNull()
    act(() => { screen.getByRole('menuitem', { name: '检查更新' }).click() })
    expect(checkForUpdates).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('menu')).toBeNull()
    openMenu()
    openFlyout('偏好与支持')
    act(() => { screen.getByRole('menuitem', { name: '帮助' }).click() })
    const toast = screen.getByRole('alert')
    expect(toast.textContent).toContain('帮助功能即将上线')
    expect(screen.queryByRole('menu')).toBeNull()
  })

  it('renders the feedback row for an available provider and opens the surface on click', () => {
    const { openFeedback } = root({ feedback: { available: true } })
    openMenu()
    const flyout = openFlyout('偏好与支持')
    // Appearance, help, and feedback share the support family, in that order.
    expect([...flyout.querySelectorAll<HTMLElement>('[role="menuitem"]')].map(row => row.textContent))
      .toEqual(['外观', '帮助', '反馈'])
    act(() => { screen.getByRole('menuitem', { name: '反馈' }).click() })
    expect(openFeedback).toHaveBeenCalledTimes(1)
    // The selection closes the menu.
    expect(screen.queryByRole('menu')).toBeNull()
  })

  it('renders the persona row only for a mounted persona feature and opens the picker on click', () => {
    // Without the persona provider the row is absent (broken-composition state
    // renders nothing rather than a dead row).
    root()
    openMenu()
    expect(screen.queryByRole('menuitem', { name: '角色与兴趣' })).toBeNull()
    cleanup()
    const { openPersona } = root({ persona: { available: true } })
    openMenu()
    const personaRow = screen.getByRole('menuitem', { name: '角色与兴趣' })
    expect(personaRow).not.toBeNull()
    act(() => { personaRow.click() })
    expect(openPersona).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('menu')).toBeNull()
    // A chosen role rides the row label, so the menu answers who the person is.
    cleanup()
    root({ persona: { available: true, roleLabel: '学员' } })
    openMenu()
    expect(screen.getByRole('menuitem', { name: '角色与兴趣 · 学员' })).not.toBeNull()
  })

  it('renders the desktop shell group from the native menu migration and fires its callbacks', () => {
    const { checkForUpdates, openDesktopPlugins, quitApp } = root({
      updatesAvailable: true,
      desktopPluginsAvailable: true,
      desktopPluginsUsable: true,
      quitAvailable: true,
    })
    openMenu()
    // Native menu order preserved: plugins, check for updates, quit.
    const pluginsRow = screen.getByRole('menuitem', { name: '桌面插件…' })
    expect(screen.getByRole('menuitem', { name: '检查更新' })).not.toBeNull()
    expect(screen.getByRole('menuitem', { name: '退出应用' })).not.toBeNull()
    act(() => { pluginsRow.click() })
    expect(openDesktopPlugins).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('menu')).toBeNull()
    openMenu()
    act(() => { screen.getByRole('menuitem', { name: '退出应用' }).click() })
    expect(quitApp).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('menu')).toBeNull()
    openMenu()
    act(() => { screen.getByRole('menuitem', { name: '检查更新' }).click() })
    expect(checkForUpdates).toHaveBeenCalledTimes(1)
  })

  it('disables the desktop plugins row outside packaged applications', () => {
    const { openDesktopPlugins } = root({
      desktopPluginsAvailable: true,
      desktopPluginsUsable: false,
      quitAvailable: true,
    })
    openMenu()
    // The dev build keeps the row visible with the packaged-only copy.
    const pluginsRow = screen.getByRole('menuitem', { name: '桌面插件…（打包应用中可用）' })
    expect((pluginsRow as HTMLButtonElement).disabled).toBe(true)
    act(() => { pluginsRow.click() })
    expect(openDesktopPlugins).not.toHaveBeenCalled()
    // Quit stays usable regardless of the packaging fact.
    act(() => { screen.getByRole('menuitem', { name: '退出应用' }).click() })
    expect(openDesktopPlugins).not.toHaveBeenCalled()
  })

  it('mounts the first unfinished onboarding step while the empty-hero fact is active', () => {
    const { renderSlot } = root({
      sessions: { phase: 'ready', current: undefined, byId: {} },
      steps: [
        { id: 'first', order: 0 },
        { id: 'second', order: 1 },
      ],
    })
    const step = renderSlot.mock.calls.find(([name]) => name === 'settings.onboarding')
    expect(step).not.toBeUndefined()
    expect(step![1]).toMatchObject({ stepId: 'first' })
    expect(step![2]).toEqual({ only: 'first' })
    const owner = step![1] as { complete: () => void; openSection: (id: string) => void }
    // Completing the step transfers ownership to the next one.
    act(() => { owner.complete() })
    const next = renderSlot.mock.calls.findLast(([name, _owner, opts]) => name === 'settings.onboarding' && opts?.only === 'second')
    expect(next).not.toBeUndefined()
    // openSection opens the panel directly on the requested section.
    const firstOwner = renderSlot.mock.calls.find(([name]) => name === 'settings.onboarding')![1] as { openSection: (id: string) => void }
    act(() => { firstOwner.openSection('models') })
    expect(screen.getByRole('dialog')).not.toBeNull()
  })

  it('skips the coordinator without a blank hero and closes the menu via outside click', () => {
    const { renderSlot } = root()
    expect(renderSlot).not.toHaveBeenCalledWith('settings.onboarding', expect.anything(), expect.anything())
    openMenu()
    act(() => { fireEvent.pointerDown(document.body) })
    expect(screen.queryByRole('menu')).toBeNull()
  })

  it('reopens the menu after a selection closes it', () => {
    root()
    openMenu()
    openFlyout('偏好与支持')
    act(() => { screen.getByRole('menuitem', { name: '帮助' }).click() })
    expect(screen.queryByRole('menu')).toBeNull()
    openMenu()
    expect(screen.getByRole('menu')).not.toBeNull()
    // The flyout does not survive the reopen: only the root card comes back.
    expect(screen.getAllByRole('menu')).toHaveLength(1)
  })
})
