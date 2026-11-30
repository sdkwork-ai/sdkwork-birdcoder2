/**
 * App-mode surface plugin, browser half: registers the mode rail shell into
 * the frame's `mode.rail` track (including the bottom-pinned
 * `mode.rail.settings` seat, occupied by ui-settings-general's trigger +
 * panel, and the `mode.rail.panel` shortcut seat above it, occupied by feature
 * packages such as ui-sdkwork-message-center), the base rail entries into the
 * keyed `mode.rail.entry` seat (later modes come from their own packages), the
 * placeholder pages into the keyed `mode.page` slot (one entry per non-code
 * base mode), the new-session hero's scene switcher into ui-conversation's
 * `conversation.hero.modeSwitch` seat, the staged scene's skill-tag strip
 * into the composer-dock seat below the input card, the hero scene switcher's
 * submission observer (a staged scene navigates when the session's first
 * message lands, without the Code surface opening the sign-in overlay), and
 * the display-preference rows (sidebar, hero scene switcher) into the settings
 * General section. The active mode state lives in the layout store (the
 * frame's own store — AppFrame reads it for the center column and hands it to
 * the rail as owner props), so this plugin holds no mode state of its own.
 * Which entries the rail's top group shows, and in what order, is the user's
 * rail-layout preference: the plugin owns the persisted store, the rail's
 * plus button opens its customize dialog (the only writer), and the plugin
 * also mirrors the registered `mode.rail.entry` keys into the shell so only
 * live modes render and are offered.
 * Neither surface opens a sign-in surface: the rail writes the mode, the hero
 * stages a scene, and a mode page that needs a signed-in session states that
 * requirement on its own page.
 * The persisted sidebar preference is applied as the boot default once the
 * settings scope resolves, and live on row changes.
 */
import type { Context as ClientContext } from '@deepseek-ai/cordis'
import type { BoundActions } from '@deepseek-ai/dsh-client-ui-slots/client'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
// Type-only: the mode-rail/mode.page slot declarations (the frame's own
// slots live in ui-layout; the rail's entry seat is this package's contract).
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
// Type-only: pulls the sessions Context merge (ctx.sessions — the hero scene
// submission observer reads the current session's blank flip from the list)
// and the list snapshot shape.
import type {} from '@deepseek-ai/dsh-client-runtime/client'
import type { SessionListState } from '@deepseek-ai/dsh-client-runtime/client'
// Type-only: the settings.general.item slot declaration and the
// ctx.configForms Context merge (cross-plugin collaboration via services).
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'
// Type-only: pulls the ctx.skillPreferences Context merge. The skill manager
// owns that service; this package only reads it, and tolerates its absence.
import type {} from '@deepseek-ai/dsh-client-ui-sdkwork-skills/client'
// Type-only: pulls the locale plugin's Context merge (ctx.locale).
import type {} from '@deepseek-ai/dsh-client-locale/client'
import { ModeRail } from './ModeRail.tsx'
import { RailEntry, type RailEntryInjected } from './RailEntry.tsx'
import { ModePage, type ModePageInjected } from './ModePage.tsx'
import { HeroModeSwitch, type HeroModeSwitchInjected } from './HeroModeSwitch.tsx'
import { HeroSceneSkillTags, SceneSkillTags, type SceneSkillTagsInjected } from './SceneSkillTags.tsx'
import { createHeroSceneStore } from './hero-scene-store.ts'
import { createScenePrefsStore } from './scene-prefs-store.ts'
import { SettingsToggleRow, type SettingsToggleRowInjected } from './SettingsToggleRow.tsx'
import { createSettingsToggleStore } from './settings-toggle-store.ts'
import { createRailLayoutStore } from './rail-layout-store.ts'
import { BASE_MODES, type BaseAppModeId } from './base-modes.ts'
import { en, zh, type AppModeKey } from './locales.ts'
import {
  HERO_SWITCH_VISIBLE_FIELD, SIDEBAR_VISIBLE_FIELD, UI_APP_MODES_NAMESPACE, type UiAppModesSettings,
} from '../app-modes-settings.ts'

export type {
  ModePageInjected, ModePageProps,
} from './ModePage.tsx'
export type {
  ModeRailInjected, ModeRailProps,
} from './ModeRail.tsx'
export type {
  RailEntryInjected, RailEntryProps,
} from './RailEntry.tsx'
export {
  HeroModeSwitch, HERO_SWITCH_MODES,
} from './HeroModeSwitch.tsx'
export type {
  HeroModeSwitchInjected, HeroModeSwitchProps,
} from './HeroModeSwitch.tsx'
export {
  HeroSceneSkillTags,
  SceneSkillTags,
} from './SceneSkillTags.tsx'
export type {
  HeroSceneSkillTagsProps, SceneSkillTagsInjected, SceneSkillTagsProps,
} from './SceneSkillTags.tsx'
export {
  createHeroSceneStore,
} from './hero-scene-store.ts'
export type {
  HeroScene, HeroSceneStore,
} from './hero-scene-store.ts'
export {
  SCENE_SKILLS,
} from './scene-skills.ts'
export type {
  SceneSkillTag,
} from './scene-skills.ts'
export { RailTooltip } from './RailTooltip.tsx'
export type { RailTooltipSide } from './RailTooltip.tsx'
export { RailCustomizeDialog } from './RailCustomizeDialog.tsx'
export type { RailCustomizeDialogProps } from './RailCustomizeDialog.tsx'
export { createRailLayoutStore } from './rail-layout-store.ts'
export type { RailLayoutState, RailLayoutStore } from './rail-layout-store.ts'
export {
  CUSTOMIZABLE_MODES, DEFAULT_HIDDEN, DEFAULT_VISIBLE_COUNT, DEFAULT_VISIBLE_MODES, FIXED_MODES,
  MODE_ORDER, PINNED_MODE, isFixedMode, isRailModeId,
} from './rail-modes.ts'
export type { RailModeId } from './rail-modes.ts'
export type {
  SettingsToggleRowInjected, SettingsToggleRowProps,
} from './SettingsToggleRow.tsx'
export type { SettingsToggleState } from './settings-toggle-store.ts'
export type { BaseAppModeId } from './base-modes.ts'
export type { ModeIconProps } from './icons.tsx'
export type { AppModeKey } from './locales.ts'
export type {
  ModeRailEntryOwnerProps, ModeRailPanelOwnerProps, ModeRailSettingsOwnerProps,
} from './contract/slots.ts'
export type { UiAppModesSettings } from '../app-modes-settings.ts'

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface LocaleNamespaceMap {
    /** The app-mode surface's copy (rail shell, base entries, pages, settings row). */
    appMode: AppModeKey
  }
}

/** Dictionary namespace owned by this plugin. */
const NS = 'appMode'

/** The non-code base modes get placeholder pages; `code` renders the conversation. */
const RAIL_STUB_MODE_IDS: readonly BaseAppModeId[] = ['work', 'document']

/** Services required by the app-mode surface plugin. */
export const inject = ['slots', 'locale', 'configForms', 'layout', 'sessions']

/** The bound actions one mounted strip seat exposes for the preference mirror. */
type StripActions = BoundActions<ReturnType<typeof createScenePrefsStore>>

/** The suggestion preference as the strip mirrors it: the two name lists plus the strip's master switch. */
interface StripPreference {
  readonly hiddenTags: readonly string[]
  readonly pinnedTags: readonly string[]
  readonly showSceneTags: boolean
}

/**
 * Client plugin body: register the rail shell, the base rail entries, the
 * placeholder pages, the hero scene switcher with its submission observer, the
 * skill-tag strip, and the display-preference rows, each once its slot
 * declaration is on the ledger.
 * @param ctx - client root context.
 */
export function apply(ctx: ClientContext): void {
  ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'ui-sdkwork-app-modes: dictionaries')

  // The hero scene staging: the pills write it, the submission observer below
  // consumes it. The instance lives with the plugin so a staged pick survives
  // the hero's mount cycles (the first submission unmounts the hero).
  const heroScene = createHeroSceneStore()

  // The plugin's durable display preferences: two General rows and the hero
  // switcher's own seat render them. One store handle per mounting position —
  // a declared store mounts under exactly one slot scope, so the row and the
  // seat cannot share one even though they carry the same fact.
  const scope = ctx.configForms.get<UiAppModesSettings>(UI_APP_MODES_NAMESPACE)
  const sidebarRowStore = createSettingsToggleStore()
  const heroSwitchRowStore = createSettingsToggleStore()
  const heroSwitchStore = createSettingsToggleStore()
  let sidebarRowActions: BoundActions<typeof sidebarRowStore> | undefined
  let heroSwitchRowActions: BoundActions<typeof heroSwitchRowStore> | undefined
  let heroSwitchSeatActions: BoundActions<typeof heroSwitchStore> | undefined

  /** Push the current preferences into whichever consumers are mounted. */
  const syncAppModes = (): void => {
    const snapshot = scope.getSnapshot()
    const value = snapshot.status === 'ready' ? snapshot.value : undefined
    const writable = snapshot.status === 'ready' && snapshot.writable
    const revision = snapshot.revision ?? -1
    sidebarRowActions?.sync({ value: value?.sidebarVisible, writable, revision })
    heroSwitchRowActions?.sync({ value: value?.heroSwitchVisible, writable, revision })
    heroSwitchSeatActions?.sync({ value: value?.heroSwitchVisible, writable, revision })
  }
  ctx.effect(() => scope.subscribe(syncAppModes), 'ui-sdkwork-app-modes: settings mirror')

  // The user's rail layout (which entries show, in what order): created once
  // per plugin so the preference survives rail mount cycles, persisted to
  // localStorage by the store itself, and written only by the customize
  // dialog behind the rail's plus button.
  const railLayout = createRailLayoutStore()

  // The mirror of the entry keys registered on the keyed `mode.rail.entry`
  // seat: the rail and its customize dialog offer exactly the modes whose
  // entries exist, so a deployment that drops a mode plugin never shows a
  // dead seat or offers it in the dialog. Registrations arrive across plugin
  // load order, so the mirror subscribes instead of reading once.
  const registeredEntries = createSnapshotStore<readonly string[]>([])
  ctx.effect(() => {
    const syncRegistered = () => {
      registeredEntries.set(
        ctx.slots.entriesOfSlot('mode.rail.entry')
          .map(entry => entry.options.key)
          .filter((key): key is string => key !== undefined),
      )
    }
    syncRegistered()
    return ctx.slots.subscribe('mode.rail.entry', syncRegistered)
  }, 'ui-sdkwork-app-modes: registered rail-entry mirror')

  // The mode rail shell: the frame's fixed leftmost track (declared by
  // ui-layout's root entry); the frame hands it the live mode state as owner
  // props, and it renders one keyed entry per visible mode id, the
  // global-panel shortcuts above settings (registered by their own feature
  // packages), and the bottom-pinned settings seat (occupied by
  // ui-settings-general). The inject face carries the preference stores
  // only — a mode switch is a plain mode write, and a mode whose page needs a
  // session states that on its own page.
  ctx.slots.inject('mode.rail', () => ctx.slots.register({
    name: 'mode.rail',
    locale: NS,
    inject: () => ({ layout: railLayout, registered: registeredEntries }),
    children: {
      'mode.rail.entry': { kind: 'keyed', scope: 'root' },
      'mode.rail.panel': { kind: 'list', scope: 'root' },
      'mode.rail.settings': { kind: 'single', scope: 'root' },
    },
  }, ModeRail))

  // The base entries; later modes register their own from their
  // packages.
  for (const mode of BASE_MODES) {
    ctx.slots.inject('mode.rail.entry', () => ctx.slots.register({
      name: 'mode.rail.entry',
      key: mode,
      locale: NS,
      inject: (): RailEntryInjected => ({ mode }),
    }, RailEntry))
  }

  // One placeholder page per non-code base mode, keyed by the mode id so the
  // frame's keyed dispatch (entryKey = active mode) selects it.
  for (const mode of RAIL_STUB_MODE_IDS) {
    ctx.slots.inject('mode.page', () => ctx.slots.register({
      name: 'mode.page',
      key: mode,
      locale: NS,
      inject: (): ModePageInjected => ({ mode }),
    }, ModePage))
  }

  // The new-session hero's scene switcher: the segmented pill bar under the
  // headline (seat declared by ui-conversation). Clicking a pill stages the
  // scene and keeps the conversation on screen; the submission observer below
  // navigates when the session's first message lands. Nothing on the Code
  // surface raises the sign-in overlay: a staged scene whose destination page
  // needs a session lands on that page's signed-out notice. The seat carries a
  // store so the General page's switch can hide the pills live.
  ctx.slots.inject('conversation.hero.modeSwitch', () => ctx.slots.register({
    name: 'conversation.hero.modeSwitch',
    locale: NS,
    store: heroSwitchStore,
    // Root-scoped and store-bearing, so the inject factory receives its baked
    // actions alone (ui-slots' InjectParams).
    inject: (actions: BoundActions<typeof heroSwitchStore>): HeroModeSwitchInjected => {
      heroSwitchSeatActions = actions
      syncAppModes()
      return { scene: heroScene }
    },
  }, HeroModeSwitch))

  // The skill manager's suggestion preference, mirrored for the strip. The
  // injection is optional by construction: a deployment that does not compose
  // the skill manager leaves this fiber pending forever, every tag shows, and
  // nothing else in this plugin waits on it.
  //
  // One store handle per seat, not per plugin: a declared store mounts under
  // exactly one slot scope, and the two strip seats sit in different scopes —
  // the below-card composer dock is session-scoped, the cold-start hero dock is
  // root-scoped. `syncPrefs` is what keeps the two mirrors one fact with one
  // writer.
  const stripStore = createScenePrefsStore()
  const heroStore = createScenePrefsStore()
  let stripActions: StripActions | undefined
  let heroActions: StripActions | undefined
  let readTagPreference: () => StripPreference = () => ({ hiddenTags: [], pinnedTags: [], showSceneTags: true })

  /** Push the current suggestion preference into whichever seats are mounted. */
  const syncPrefs = (): void => {
    const tags = readTagPreference()
    stripActions?.sync(tags)
    heroActions?.sync(tags)
  }

  ctx.inject(['skillPreferences'], (prefsCtx) => {
    const prefs = prefsCtx.skillPreferences
    readTagPreference = () => {
      const snapshot = prefs.getSnapshot()
      return {
        hiddenTags: snapshot.hiddenTags,
        pinnedTags: snapshot.pinnedTags,
        showSceneTags: snapshot.showSceneTags,
      }
    }
    prefsCtx.effect(
      () => prefs.subscribe(syncPrefs),
      'ui-sdkwork-app-modes: skill preference mirror',
    )
    syncPrefs()
  })

  // The staged scene's skill tags: the strip docked below the composer card
  // (ui-conversation's composer dock, which the hero card renders too).
  // Clicking a tag lands the same `/name ` literal a '/'-menu pick lands, in
  // replace mode, through the session's public draft write; the strip follows
  // the staged scene and vanishes with the hero once the session engages.
  ctx.slots.inject('conversation.composer.dock', () => ctx.slots.register({
    name: 'conversation.composer.dock',
    id: 'hero-scene-skills',
    locale: NS,
    store: stripStore,
    // This seat is session-scoped AND declares a store, so the declaration
    // derives a TWO-parameter factory list — `(sessionId, actions)` (ui-slots'
    // InjectParams, realized in that order by ui-renderer's runInject). The id
    // is not needed here; the baked actions are, and they arrive SECOND.
    // Reading only the first parameter would bind the session id String into
    // `stripActions`, and the first `syncPrefs` below would die on
    // `stripActions?.sync is not a function`.
    inject: (_sessionId, actions: StripActions): SceneSkillTagsInjected => {
      stripActions = actions
      // Re-sync at registration so no snapshot is lost between the service
      // subscription above and the first render.
      syncPrefs()
      return { scene: heroScene }
    },
  }, SceneSkillTags))

  // The same strip's cold-start half. Before a Workspace is picked there is no
  // Session at all, so the session-scoped composer dock above cannot render —
  // ui-conversation mounts its root-scope `conversation.hero.dock` seat in
  // exactly that state, carrying the below-card position instead. The two
  // seats are exclusive by construction, so the strip never doubles; with no
  // draft to write to yet, this variant's tags render disabled.
  ctx.slots.inject('conversation.hero.dock', () => ctx.slots.register({
    name: 'conversation.hero.dock',
    id: 'hero-scene-skills-cold',
    locale: NS,
    store: heroStore,
    // Root-scoped, so the derived list is `[actions]` alone — the same store
    // declaration, one parameter fewer than the session seat above.
    inject: (actions: StripActions): SceneSkillTagsInjected => {
      heroActions = actions
      syncPrefs()
      return { scene: heroScene }
    },
  }, HeroSceneSkillTags))

  // The submission observer: a non-code staging is consumed when the current
  // session's first message lands (the list row's blank bit flips), and the
  // frame navigates to that scene through the layout store. The Code surface
  // never opens the sign-in overlay on this path — a gated destination page
  // states its own requirement once the frame is on it.
  // The flip — not "row is non-blank" — is the trigger, so an already-active
  // session (or another plugin dispatching a prompt into a fresh one) never
  // consumes a staging by accident; a session switch re-arms the baseline.
  ctx.effect(() => {
    // Baseline on the snapshot as it stands at setup: the first notification
    // must be able to carry the flip, not re-arm an empty baseline.
    const initial = ctx.sessions.list.getSnapshot()
    let lastCurrent: SessionListState['current'] = initial.current
    let lastBlank: boolean | undefined
      = initial.current === undefined ? undefined : initial.byId[initial.current]?.blank
    return ctx.sessions.list.subscribe(() => {
      const snapshot = ctx.sessions.list.getSnapshot()
      const current = snapshot.current
      const summary = current === undefined ? undefined : snapshot.byId[current]
      if (current !== lastCurrent) {
        // Another session became current: re-arm on its own blank bit instead
        // of letting the previous session's history trigger a navigation.
        lastCurrent = current
        lastBlank = summary?.blank
        return
      }
      const staged = heroScene.get()
      if (lastBlank === true && summary?.blank === false && staged !== 'code') {
        heroScene.set('code')
        ctx.layout.setMode(staged)
      }
      lastBlank = summary?.blank
    })
  }, 'ui-sdkwork-app-modes: hero scene submission observer')

  // The sidebar-visibility boot default: once the scope resolves, apply the
  // persisted value to the frame (off collapses the sidebar to its control
  // rail; the mode rail stays visible). The row's own switch writes the scope
  // AND applies the frame change immediately.
  let bootDefaultApplied = false
  ctx.effect(() => scope.subscribe(() => {
    const snapshot = scope.getSnapshot()
    if (snapshot.status !== 'ready' || bootDefaultApplied) return
    bootDefaultApplied = true
    if (snapshot.value?.sidebarVisible === false) ctx.layout.setSidebarVisible(false)
  }), 'ui-sdkwork-app-modes: sidebar visibility boot default')

  // Two display-preference rows for the General settings column. Both are the
  // same component over different scope fields: the sidebar row's write also
  // applies the frame change, the scene-switcher row is a pure settings write.
  // Registration injects the copy keys instead of the component knowing which
  // row it is, so a third boolean row is a registration and two dictionary
  // entries, not another component.
  const injectSidebarRow = (actions: BoundActions<typeof sidebarRowStore>): SettingsToggleRowInjected => {
    sidebarRowActions = actions
    // Re-sync at registration so no snapshot is lost between subscription and
    // first render (the store's revision guard drops stale duplicates).
    syncAppModes()
    return {
      titleKey: 'sidebar.show',
      descriptionKey: 'sidebar.show.description',
      setVisible: (value) => {
        void scope.set(SIDEBAR_VISIBLE_FIELD, value)
        ctx.layout.setSidebarVisible(value)
      },
    }
  }
  ctx.slots.inject('settings.general.item', () => ctx.slots.register({
    name: 'settings.general.item',
    id: 'app-modes-sidebar',
    // After the tray row (order 20); the General column stacks rows.
    order: 30,
    locale: NS,
    store: sidebarRowStore,
    inject: injectSidebarRow,
  }, SettingsToggleRow))

  const injectHeroSwitchRow = (actions: BoundActions<typeof heroSwitchRowStore>): SettingsToggleRowInjected => {
    heroSwitchRowActions = actions
    syncAppModes()
    return {
      titleKey: 'heroSwitch.show',
      descriptionKey: 'heroSwitch.show.description',
      setVisible: (value) => { void scope.set(HERO_SWITCH_VISIBLE_FIELD, value) },
    }
  }
  ctx.slots.inject('settings.general.item', () => ctx.slots.register({
    name: 'settings.general.item',
    id: 'app-modes-hero-switch',
    order: 31,
    locale: NS,
    store: heroSwitchRowStore,
    inject: injectHeroSwitchRow,
  }, SettingsToggleRow))
}
