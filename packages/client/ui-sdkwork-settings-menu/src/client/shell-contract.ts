/**
 * Settings shell contract — the types of the `mode.rail.settings` occupant
 * this package renders. The settings SLOT types (what registrants contribute)
 * stay in ui-settings; this package declares the same seat names the shell it
 * replaces declared, so feature-owned sections and rows mount unchanged.
 */
import type { HostObservable, InjectFace, PropsLocale, PropsRenderSlots, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { PropsStore } from '@deepseek-ai/dsh-client-store'
// Type-only: pulls ui-sdkwork-app-modes' SlotMap merge (the 'mode.rail.settings'
// entry) into every program that sees this contract.
import type {} from '@deepseek-ai/dsh-client-ui-sdkwork-app-modes/client'
// Type-only: pulls the settings slot declarations the shell renders into.
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'
import type { createSettingsMenuStore } from './menu-store.ts'
import type { AccountProfile } from './account.ts'
import type { FeedbackProfile } from './feedback.ts'
import type { PersonaMenuProfile } from './persona.ts'
import type { ThemeMenuSnapshot } from './theme-source.ts'

/**
 * The settings shell's deep-link face: a surface outside the rail opens the
 * dialog on one registered section and optionally names the provider row that
 * section should reveal. Provided by this package while it is mounted, so a
 * composition without the settings shell has no such service and the caller
 * keeps its own navigation.
 */
export interface SettingsMenuService {
  /**
   * Show the settings dialog on one section.
   * @param id - registered `settings.section` id (an unregistered id falls back to the first row).
   * @param options.focusProvider - provider route the section should reveal, when it lists providers.
   */
  openSection(id: string, options?: { focusProvider?: string }): void
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** Open the settings dialog from another surface (optional: only the mounted shell provides it). */
    settingsMenu: SettingsMenuService
  }
}

/**
 * The About dialog service surface this shell probes. `ui-sdkwork-about`
 * provides it as `ctx.about`, and the plugin is optional: a composition without
 * it has no About row. The shell declares the one operation its row needs and
 * reads the service by name, so the About page stays below this shell in the
 * project graph.
 */
export interface AboutDialogService {
  /** Show the About dialog. */
  open(): void
}

/** One nav row projected from a settings.section registration's options. */
export interface SettingsSectionRow {
  id: string
  order: number
  label: string
}

/** One ordered onboarding step projected from a slot registration. */
export interface SettingsOnboardingStep {
  id: string
  order: number
}

/**
 * Registrant-private injected share of the settings menu root (assembled in
 * apply): the ledger projections as hooks-compartment sources — the shell
 * reads no locale state and subscribes through the bound hooks — plus the
 * menu's callbacks and update-surface fact.
 */
export type SettingsMenuRootInjected = {
  hooks: {
    /** settings.section ledger projected into ordered nav rows. */
    sections: HostObservable<readonly SettingsSectionRow[]>
    /** settings.onboarding ledger projected into coordinator order. */
    onboardingSteps: HostObservable<readonly SettingsOnboardingStep[]>
    /** theme/change mirror feeding the appearance submenu's selection. */
    theme: HostObservable<ThemeMenuSnapshot>
    /** account profile feeding the username header and account group. */
    account: HostObservable<AccountProfile>
    /** feedback channel profile feeding the menu's feedback row. */
    feedback: HostObservable<FeedbackProfile>
    /** persona profile feeding the role & interests row (unavailable without ui-sdkwork-persona). */
    persona: HostObservable<PersonaMenuProfile>
  }
  /** Switch the theme preference (light/dark/system). */
  setTheme: (id: string) => void
  /** Open the feedback surface through the feedback provider (no-op while unavailable). */
  openFeedback: () => void
  /** Open the identity management surface through the persona provider (no-op while unavailable). */
  openPersona: () => void
  /**
   * Open the product About dialog through the ui-sdkwork-about service. The row
   * is the desktop shell's application-menu About command in the web surface, so
   * every platform reaches one About design.
   */
  openAbout: () => void
  /** Whether the About service exists in this composition (web-only builds without the plugin hide the row). */
  aboutAvailable: boolean
  /** Start the sign-in flow through the account provider (no-op while anonymous). */
  signIn: () => void
  /** End the session through the account provider. */
  logout: () => void
  /** Re-read account facts that may have changed while the menu was closed. */
  refreshAccount: () => void
  /** Open the platform's enterprise certification page through the account provider. */
  openEnterpriseCertification: () => void
  /** Ask the desktop updater for a check (no-op without the preload surface). */
  checkForUpdates: () => void
  /** Whether the desktop update surface exists (web compositions hide the row). */
  updatesAvailable: boolean
  /** Open the desktop plugin manager window (no-op without the app bridge). */
  openDesktopPlugins: () => void
  /** Whether the desktop plugin manager surface exists (web compositions hide the row). */
  desktopPluginsAvailable: boolean
  /** Whether the plugin manager is usable in this build (packaged apps only; dev disables the row). */
  desktopPluginsUsable: boolean
  /** Quit the desktop application through the shell (no-op without the app bridge). */
  quitApp: () => void
  /** Whether the quit entry exists (web compositions hide the row). */
  quitAvailable: boolean
}

/**
 * Full component props of the settings menu root: the rail owner share (the
 * seat carries no facts — the trigger is always the compact rail form) plus
 * the declared render shares, the menu dictionary seat, the injected face, and
 * the declared store sharing dialog visibility and section selection with
 * surfaces outside the rail. The hover-menu open state stays local.
 */
export type SettingsMenuRootComponentProps =
  PropsRuntime<'mode.rail.settings'>
  & PropsRenderSlots<
    | 'settings.trigger'
    | 'settings.header'
    | 'settings.action'
    | 'settings.close'
    | 'settings.section'
    | 'settings.onboarding'
    | 'settings.menu.account'
    | 'settings.menu.plan'
    | 'settings.pointsRecharge'
    | 'settings.apiKeys'
    | 'settings.officialAccounts'
    | 'settings.miniPrograms'
    | 'settings.dns'
    | 'settings.certificates'
    | 'settings.myDeployments'
  >
  & PropsLocale<'settings.menu'>
  & InjectFace<SettingsMenuRootInjected>
  & PropsStore<ReturnType<typeof createSettingsMenuStore>>
