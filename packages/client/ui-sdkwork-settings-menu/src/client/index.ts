/**
 * Settings menu + settings shell plugin, browser half: occupies the
 * `mode.rail.settings` seat with the hover settings menu (account header,
 * membership/points group, settings/appearance/help/check-updates group,
 * sign-out footer) and the centered settings panel with section navigation
 * and the onboarding coordinator, declares the settings slots, provides the
 * `ctx.account` anonymous-profile service, and registers the chrome content,
 * the local-document action, and the General section. The web bundle patch
 * keeps upstream's `ui-settings-general` row id — a profile-backed settings
 * namespace IS the live loader row id, so the row may not move — and points
 * that row at this package instead of upstream's shell: the upstream plugin
 * never loads, every namespace this package re-declares stays addressable, and
 * the shell re-declares every settings seat so feature-owned sections, rows,
 * and onboarding steps mount unchanged. The extra root-scoped feature-modal
 * seats — `settings.dns`, `settings.certificates`, `settings.myDeployments`,
 * and `settings.miniPrograms` — sit beside the account and credential seats so
 * the domain, certificate, deployed-application, and mini-program surfaces
 * keep their own dialogs while sharing this menu's chrome.
 * Export discipline: packages/client/AGENTS.md.
 */
import type { Context as ClientContext } from '@deepseek-ai/cordis'
import type { ConnectionHandle } from '@deepseek-ai/dsh-api-remotes/client'
import type { DesktopUpdates } from '@deepseek-ai/dsh-client-connection/client'
import { resolveSlotLabel } from '@deepseek-ai/dsh-client-ui-slots/client'
// Type-only: pulls the settings slot declarations (settings.* SlotMap rows).
// Cross-plugin collaboration goes through the service, never a value import
// (client bundle purity gate).
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'
// Type-only: pulls the rail seat declaration (mode.rail.settings).
import type {} from '@deepseek-ai/dsh-client-ui-sdkwork-app-modes/client'
// Type-only: pulls ctx.locale into this program.
import type {} from '@deepseek-ai/dsh-client-locale/client'
// Type-only: pulls ctx.theme + theme/change into this program.
import type {} from '@deepseek-ai/dsh-client-ui-theme/client'
import { AccountRuntime } from './account.ts'
import { FeedbackRuntime } from './feedback.ts'
import { PersonaRuntime } from './persona.ts'
import { createThemeSource } from './theme-source.ts'
import { createSettingsMenuStore } from './menu-store.ts'
import type {
  AboutDialogService, SettingsMenuRootInjected, SettingsMenuService, SettingsOnboardingStep, SettingsSectionRow,
} from './shell-contract.ts'
import { SettingsMenuRoot } from './SettingsMenuRoot.tsx'
import { CloseLabel, HeaderContent, TriggerContent } from './chrome.tsx'
import { GeneralSection } from './GeneralSection.tsx'
import { SettingsDocumentAction } from './SettingsDocumentAction.tsx'
import type { SettingsDocumentActionInjected } from './SettingsDocumentAction.tsx'
import { refreshDocumentIfLoaded, SettingsDocumentStore } from './settings-document-store.ts'
import { en, zh, type SettingsMenuKey } from './locales.ts'

export type {
  CloseLabelProps, HeaderContentProps, TriggerContentProps,
} from './chrome.tsx'
export type {
  GeneralSectionComponentProps,
} from './GeneralSection.tsx'
export type { SettingsDocumentActionInjected, SettingsDocumentActionProps } from './SettingsDocumentAction.tsx'
export type { SettingsDocumentState } from './settings-document-store.ts'
export { SettingsDocumentStore } from './settings-document-store.ts'
export type { SettingsMenuKey } from './locales.ts'
export type {
  AccountKind,
  AccountProfile,
  AccountRuntime,
  AccountSource,
  EnterpriseSeatAssignment,
  EnterpriseSeatPool,
  EnterpriseSeatProfile,
  EnterpriseSeatSource,
  EnterpriseVerificationStatus,
} from './account.ts'
export type { FeedbackProfile, FeedbackRuntime, FeedbackSource } from './feedback.ts'
export type { PersonaMenuProfile, PersonaMenuSource, PersonaRuntime } from './persona.ts'

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface LocaleNamespaceMap {
    /** Shell chrome + menu copy owned by this package. */
    'settings.menu': SettingsMenuKey
  }
}

/** Dictionary namespace owned by this plugin (shell chrome + menu + General copy). */
const NS = 'settings.menu'

/**
 * Required services (cordis fiber inject). The target slots are declared by
 * other entries whose activation order relative to this one is NOT
 * constrained; registrations depend on their slots through `slots.inject()`.
 */
export const inject = ['slots', 'locale', 'theme', 'connection']

/** Read the preload's update surface; undefined in the web composition. */
function updatesOf(): DesktopUpdates | { check(): void } | undefined {
  const globals = globalThis as {
    desktopBridge?: { updates?: DesktopUpdates }
    dshDesktop?: { updates?: { check(): void } }
  }
  return globals.desktopBridge?.updates ?? globals.dshDesktop?.updates
}

/**
 * The app-window bridge exposed by the desktop shell's app preload
 * (`window.dshDesktop`): the settings popover's desktop rows (plugin manager,
 * quit). The full carrier bridge (`window.desktopBridge`) stays owned by the
 * connection plugin; this face never selects a transport.
 */
function appBridgeOf(): {
  plugins?: { open(): void; available: boolean }
  quit?: () => void
} | undefined {
  return (globalThis as {
    dshDesktop?: { plugins?: { open(): void; available: boolean }; quit?: () => void }
  }).dshDesktop
}

/**
 * Register the `settings.menu` dictionaries, the account service, the chrome
 * content, the General section, and the settings shell, each once its slot
 * declaration is on the ledger.
 * @param ctx - client root context.
 */
export function apply(ctx: ClientContext): void {
  ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'ui-sdkwork-settings-menu: dictionaries')

  // Copy freshness is framework-owned: components read the standard `t`
  // seat, and the nav label is a thunk the owner resolves per render — no
  // locale/change re-registration wiring.
  const t = ctx.locale.bind(NS)
  const connection = ctx.get('connection') as ConnectionHandle

  // The account service seam: the anonymous default profile; the ui-sdkwork-iam
  // plugin replaces the source behind the same snapshot face.
  const account = new AccountRuntime()
  ctx.provide('account', account)

  // The feedback channel seam: the unavailable default; the ui-sdkwork-feedback
  // plugin replaces the source behind the same snapshot face.
  const feedback = new FeedbackRuntime()
  ctx.provide('feedback', feedback)

  // The persona seam: the unavailable default; the ui-sdkwork-persona plugin
  // replaces the source behind the same snapshot face, so the role row exists
  // exactly while that feature is mounted — whatever order the entries activate.
  const persona = new PersonaRuntime()
  ctx.provide('persona', persona)

  // The dialog's visibility and active section are shared viewing state: the
  // shell renders them, and a surface outside the rail (the Chat failure row's
  // configure gesture) opens them through `ctx.settingsMenu`. One instance is
  // created here and handed to the registration, so the service and the
  // rendered panel can never disagree about which section is showing.
  const menuHandle = createSettingsMenuStore()
  const menuInstance = menuHandle.create()
  const menuStore: typeof menuHandle = { ...menuHandle, create: () => menuInstance }
  const settingsMenu: SettingsMenuService = {
    openSection: (id, options) => { menuInstance.actions.openSection(id, options?.focusProvider) },
  }
  ctx.provide('settingsMenu', settingsMenu)

  // Theme mirror for the appearance submenu's selection; the service's own
  // snapshot is the seed, the event keeps it current.
  const themeSource = createThemeSource({
    preference: ctx.theme.getTheme().preference,
    revision: ctx.theme.getTheme().revision,
  })
  ctx.on('theme/change', (snapshot) => {
    themeSource.set({ preference: snapshot.preference, revision: snapshot.revision })
  })

  const documentController = connection.isLoopback
    ? new SettingsDocumentStore(connection.api as NonNullable<ConnectionHandle['api']>)
    : undefined
  const documentInjected = documentController === undefined
    ? undefined
    : (): SettingsDocumentActionInjected => ({
      controller: documentController,
      hooks: { snapshot: documentController.store },
    })
  ctx.effect(() => ctx.on('connection/reset', () => {
    refreshDocumentIfLoaded(documentController)
  }), 'ui-sdkwork-settings-menu: metadata invalidations')

  // The settings shell: this package occupies the rail-owned hole (the mode
  // rail's bottom-pinned settings seat) and declares the settings slots.
  // Ledger → nav-row projection as an observable
  // source (uSES contract: getSnapshot returns the cached rows until the
  // ledger version moves). Labels may be locale-following thunks, so the cache
  // key includes the locale revision and subscribers ride both sources.
  let rowsVersion = -1
  let rowsRevision = -1
  let rows: readonly SettingsSectionRow[] = []
  let onboardingVersion = -1
  let onboardingSteps: readonly SettingsOnboardingStep[] = []
  /**
   * The About dialog service in this composition, or undefined when the optional
   * `ui-sdkwork-about` plugin is not mounted.
   * @returns the About dialog surface the menu's About row opens.
   */
  function aboutService(): AboutDialogService | undefined {
    return ctx.get('about') as AboutDialogService | undefined
  }

  const shellInjected = (): SettingsMenuRootInjected => ({
    hooks: {
      sections: {
        getSnapshot: () => {
          const version = ctx.slots.getVersion('settings.section')
          const revision = ctx.locale.getSnapshot().revision
          if (version !== rowsVersion || revision !== rowsRevision) {
            rowsVersion = version
            rowsRevision = revision
            rows = ctx.slots.entries('settings.section')
              .map(e => ({
                /* v8 ignore next -- list-slot registration requires id (SlotCore rejects an entry without one) */
                id: e.options.id ?? '',
                order: e.options.order ?? 0,
                label: resolveSlotLabel(e.options.label) ?? '',
              }))
              .sort((a, b) => a.order - b.order)
          }
          return rows
        },
        subscribe: (listener) => {
          const offLedger = ctx.slots.subscribe('settings.section', listener)
          const offLocale = ctx.locale.subscribe(listener)
          return () => {
            offLedger()
            offLocale()
          }
        },
      },
      onboardingSteps: {
        getSnapshot: () => {
          const version = ctx.slots.getVersion('settings.onboarding')
          if (version !== onboardingVersion) {
            onboardingVersion = version
            onboardingSteps = ctx.slots.entries('settings.onboarding')
              .map(e => ({
                /* v8 ignore next -- list-slot registration requires id */
                id: e.options.id ?? '',
                order: e.options.order ?? 0,
              }))
              .sort((a, b) => a.order - b.order)
          }
          return onboardingSteps
        },
        subscribe: listener => ctx.slots.subscribe('settings.onboarding', listener),
      },
      theme: themeSource,
      account,
      feedback,
      persona,
    },
    setTheme: (id) => { ctx.theme.setTheme(id) },
    signIn: () => { void account.signIn() },
    logout: () => { void account.logout() },
    refreshAccount: () => { account.refresh() },
    openEnterpriseCertification: () => { account.openEnterpriseCertification() },
    openFeedback: () => { feedback.open() },
    openPersona: () => { persona.open() },
    openAbout: () => { aboutService()?.open() },
    aboutAvailable: aboutService() !== undefined,
    checkForUpdates: () => {
      const updates = updatesOf()
      if (updates === undefined) return
      // The desktop-carrier bridge owns `check` directly; the Electron
      // preload's face exposes status/open instead, so opening the update
      // presentation is the equivalent act there.
      if ('check' in updates && typeof updates.check === 'function') {  updates.check(); return }
      (updates as { open?: () => void }).open?.()
    },
    updatesAvailable: updatesOf() !== undefined,
    openDesktopPlugins: () => { appBridgeOf()?.plugins?.open() },
    desktopPluginsAvailable: appBridgeOf()?.plugins !== undefined,
    desktopPluginsUsable: appBridgeOf()?.plugins?.available === true,
    quitApp: () => { appBridgeOf()?.quit?.() },
    quitAvailable: appBridgeOf()?.quit !== undefined,
  })
  ctx.slots.inject('mode.rail.settings', () => ctx.slots.register({
    name: 'mode.rail.settings',
    store: menuStore,
    children: {
      'settings.trigger': { kind: 'single', scope: 'root' },
      'settings.header': { kind: 'single', scope: 'root' },
      'settings.action': { kind: 'list', scope: 'root' },
      'settings.close': { kind: 'single', scope: 'root' },
      'settings.section': { kind: 'list', scope: 'root' },
      'settings.onboarding': { kind: 'list', scope: 'root' },
      // The account-card seat: one contribution rendered directly under the
      // menu's account identity row (the usage/cost card in this fork). The
      // shell owns the placement and hands the card `close`, so a card that
      // opens a wider surface takes the menu with it.
      'settings.menu.account': { kind: 'single', scope: 'root' },
      // The account-wallet seat: the membership plan and compute-points card
      // (ui-sdkwork-token-plan registers the single contribution; the shell
      // owns placement directly under the usage card). Same close-contract as
      // the account card above.
      'settings.menu.plan': { kind: 'single', scope: 'root' },
      // The points purchase modal seat the wallet card's top-up action opens
      // (ui-sdkwork-token-plan registers the single contribution; the shell
      // owns visibility). It is a seat rather than card content because the
      // popover unmounts its own content on close and a payment surface must
      // outlive it.
      'settings.pointsRecharge': { kind: 'single', scope: 'root' },
      // The API-key management modal seat (ui-sdkwork-apikey registers the
      // single contribution; the shell owns visibility). Missing this row
      // throws SlotOwnershipError at registration and crashes the whole
      // mode.rail.settings entry — the children table IS the runtime grant.
      'settings.apiKeys': { kind: 'single', scope: 'root' },
      // The official-account management modal seat (ui-sdkwork-official-accounts
      // registers the single contribution; the shell owns visibility). Same
      // grant contract as the API-key seat above.
      'settings.officialAccounts': { kind: 'single', scope: 'root' },
      // The mini-program account modal seat (ui-sdkwork-mini-program-accounts
      // registers the single contribution; the shell owns visibility).
      'settings.miniPrograms': { kind: 'single', scope: 'root' },
      // The domain (DNS) management modal seat (ui-sdkwork-dns registers the
      // single contribution; the shell owns visibility). Same grant contract
      // as the seats above.
      'settings.dns': { kind: 'single', scope: 'root' },
      // The certificate management modal seat (ui-sdkwork-certificate
      // registers the single contribution; the shell owns visibility).
      'settings.certificates': { kind: 'single', scope: 'root' },
      // The deployed-applications drawer seat (ui-sdkwork-deploy registers the
      // single contribution; the shell owns visibility). Same grant contract
      // as the seats above.
      'settings.myDeployments': { kind: 'single', scope: 'root' },
    },
    inject: shellInjected,
    locale: NS,
  }, SettingsMenuRoot))

  ctx.slots.inject('settings.trigger', () =>
    ctx.slots.register({ name: 'settings.trigger', locale: NS }, TriggerContent))
  ctx.slots.inject('settings.header', () =>
    ctx.slots.register({ name: 'settings.header', locale: NS }, HeaderContent))
  if (documentInjected !== undefined) {
    ctx.slots.inject('settings.action', () => ctx.slots.register({
      name: 'settings.action',
      id: 'open-document',
      order: 0,
      locale: NS,
      inject: documentInjected,
    }, SettingsDocumentAction))
  }
  ctx.slots.inject('settings.close', () =>
    ctx.slots.register({ name: 'settings.close', locale: NS }, CloseLabel))
  ctx.slots.inject('settings.section', () => ctx.slots.register({
    name: 'settings.section',
    id: 'general',
    // The nav opens with General: it holds the deployment-wide preferences
    // (language, appearance, composer), so it is the page a user lands on
    // rather than one they scroll to. Everything else, the 个人主页 included,
    // follows below it.
    order: -200,
    label: () => t('general.nav'),
    locale: NS,
    children: { 'settings.general.item': { kind: 'list', scope: 'root' } },
  }, GeneralSection))
}
