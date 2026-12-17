/** Composer model selection injection and inline label extension. */
import type { RemoteResult } from '@deepseek-ai/dsh-typert-protocol'
import type { ModelSelection } from '@deepseek-ai/dsh-api-remotes/client'
import type { ModelCatalogModel, ModelProviderGroup } from '@deepseek-ai/dsh-api-settings-controller/types'
import type { SnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { ModelDirectoryState } from './directory.ts'

/** Square size the model seat reserves for the Team icon. */
export interface ModelTeamIconOwner {
  /** Icon edge length in CSS pixels. */
  size: number
}

/** Catalog data for a model name inside the composer's existing controls. */
export interface ModelLabelOwner {
  /** Provider identity and localized display name; contains no connection configuration. */
  provider: Pick<ModelProviderGroup, 'id' | 'name'>
  /** The exact provider's model catalog entry. */
  model: ModelCatalogModel
  /** Trigger caption, root-menu current value, or selectable model row. */
  placement: 'trigger' | 'menu' | 'option'
  /** Whether this provider/model pair is the current selection. */
  selected: boolean
}

/** One model a menu surface can describe: a catalog row, or the hovered row's detail panel. */
export interface ModelMenuSurface {
  /** Provider route the model belongs to. */
  provider: string
  /** Provider-owned model id. */
  model: string
}

/** The provider/model pair a model detail panel or a detail pane describes. */
export type ModelMenuTarget = ModelMenuSurface

/** Data identifying a keyed contribution displayed as a detail pane of the model menu. */
export interface ModelMenuPaneRef {
  /** Registration key in conversation.input.model.pane; also marks its root button's data-model-menu-pane. */
  key: string
  /** Localized accessible name of the detail pane. */
  title: string
  /**
   * The model the pane was opened for. Absent means the Session's current
   * selection, which is what a pane's own projection reports.
   */
  target?: ModelMenuTarget
}

/** Selection state and feedback shared by menu option entries and detail panes. */
export interface ModelMenuControls {
  /** Whether the composer refuses changes, including while a model selection is saving. */
  locked: boolean
  /** Close the menu and focus its trigger synchronously before opening another overlay. */
  dismiss: () => void
  /** Report a failed selection through the menu owner's persistent toast. */
  reportFailure: (message: string) => void
}

/** Detail-pane controls: the shared menu controls plus the model the pane was opened for. */
export type ModelMenuPaneOptions = ModelMenuControls & {
  /**
   * The model this pane was opened for, when the surface opened it for one
   * catalog row (a hovered model row's detail panel). Absent means the pane
   * describes the Session's current selection.
   */
  target?: ModelMenuTarget
}

/** Root-menu controls for opening plugin-owned settings panes. */
export type ModelMenuOptions = ModelMenuControls & {
  /**
   * Open pane.key in conversation.input.model.pane with pane.title as its localized accessible name.
   * The root button's data-model-menu-pane must match pane.key for focus return.
   */
  openPane: (pane: ModelMenuPaneRef) => void
}

/**
 * Owner share of the model list's detail panel: the model the panel describes
 * plus the root-menu controls that open its panes.
 */
export type ModelDetailOwner = ModelMenuOptions & ModelMenuTarget & {
  /**
   * The key of the flyout that is currently open, or `''` when none is. A row
   * that opens a flyout marks itself `data-model-flyout` with that key, so it
   * can tell whether its own flyout is the open one.
   */
  flyout: string
}

/**
 * Owner share of a detail panel's own flyout: the contribution that keeps the
 * flyout open (so its rows stay mounted while the pointer is inside), the
 * model the panel describes, and the pane controls. It is a pane's share plus
 * the flyout key, so a flyout receives the same `target` a drilled pane does.
 */
export interface ModelDetailFlyoutOwner extends ModelMenuPaneOptions, ModelMenuTarget {
  /**
   * The key of the open flyout — the contribution's own key, since only one
   * flyout is open at a time.
   */
  flyout: string
  /**
   * Open pane.key in conversation.input.model.pane with pane.title as its
   * localized accessible name. A flyout that offers more than a quick pick
   * drills into the full pane for the same model.
   */
  openPane: (pane: ModelMenuPaneRef) => void
}

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface SlotMap {
    /**
     * Session options appended after model and reasoning controls in the root menu.
     * Render each interactive entry as a `button` with role `menuitem`, `menuitemradio`, or `switch`:
     * Arrow keys and Tab reach only those rows.
     */
    'conversation.input.model.options': {
      kind: 'list'
      scope: 'session'
      owner: ModelMenuOptions
    }
    /**
     * Session options rendered directly below the model row and above reasoning.
     * Render each interactive entry as a `button` with role `menuitem`:
     * Arrow keys and Tab reach only those rows.
     */
    'conversation.input.model.afterModel': {
      kind: 'list'
      scope: 'session'
      owner: ModelMenuOptions
    }
    /**
     * Rows describing one model inside the model list's detail panel, which
     * follows the hovered (or keyboard-highlighted) row.
     * The owner carries that row's provider and id, so a contribution answers
     * for the model being previewed rather than for the Session's current one.
     * Render each interactive entry as a `button` with role `menuitem`:
     * Arrow keys and Tab reach them. `openPane` receives the previewed model as
     * its `target`, so the pane it opens describes that model too.
     * Without hover (phones and tablets) the same rows render in the root menu
     * for the current selection, which keeps them reachable on touch.
     */
    'conversation.input.model.details': {
      kind: 'list'
      scope: 'session'
      owner: ModelDetailOwner
    }
    /**
     * Flyout of the model list's detail panel: opened beside the panel when
     * the pointer enters the row whose `data-model-flyout` names this entry, and
     * kept open while the pointer stays inside that row or the flyout. Rows are
     * reached by pointing, exactly like the panel they hang off, so a flyout is
     * a quick pick: it shows what can be chosen and choosing closes the menu.
     * The owner names the model the panel describes, so a choice applies to that
     * model rather than to the Session's current one.
     */
    'conversation.input.model.detail.flyout': {
      kind: 'keyed'
      scope: 'session'
      owner: ModelDetailFlyoutOwner
    }
    /**
     * Plugin-owned content displayed as a model-menu detail pane.
     * The pane places its own initial focus, for example with `autoFocus`; without one,
     * focus stays on the menu surface, where Escape and Shift+Tab still return to the root menu.
     */
    'conversation.input.model.pane': {
      kind: 'keyed'
      scope: 'session'
      owner: ModelMenuPaneOptions
    }
    /**
     * Non-interactive inline model label; selection controls remain owner-managed.
     * Without a contribution, the badge precedes the catalog name in the trigger
     * and follows it in menus.
     * @example
     * return {
     *   inject: ['slots'],
     *   apply(ctx) {
     *     ctx.slots.inject('conversation.input.model.label', () => ctx.slots.register(
     *       { name: 'conversation.input.model.label' },
     *       ({ provider, model }) => React.createElement('span', { title: provider.name }, model.name),
     *     ))
     *   },
     * }
     */
    'conversation.input.model.label': {
      kind: 'single'
      scope: 'session'
      inline: true
      owner: ModelLabelOwner
    }
    /**
     * Inline Team indicator shown before the trigger's effort caption, and as
     * the compact trigger icon when the composer collapses the text. The
     * model seat decides visibility and color; contributions render only the
     * icon. Without a contribution the expanded trigger omits the icon and
     * the compact trigger shows the Models icon.
     */
    'conversation.input.model.teamIcon': {
      kind: 'single'
      scope: 'session'
      inline: true
      owner: ModelTeamIconOwner
    }
  }
}

/** Injected business face of the composer model seat. */
export interface ModelSelectInjected {
  /** Whether this session supports Agent-bound model inspection and selection. */
  available: boolean
  /** The session's shared directory store (same instance the /model popup reads). */
  directory: SnapshotStore<ModelDirectoryState>
  /** Ensure the shared advisory catalog is loaded (errors land on the store). */
  load: () => void
  /**
   * Choose a catalog badge's provider-authored text for the active locale.
   * @param text - the badge's literal text or translations.
   * @returns the text to display.
   */
  resolveText: (text: NonNullable<ModelCatalogModel['badge']>['text']) => string
  /**
   * Select a complete provider/model/reasoning selection.
   * @param selection - model selection and optional adapter-owned effort.
   * @returns the Host outcome, or undefined when this Session cannot select a model.
   */
  select: (selection: ModelSelection) => Promise<RemoteResult<void> | undefined>
  /**
   * Ask the product's sign-in surface for a session before a
   * `requiresSignIn` model can be submitted. Absent when the deployment mounts
   * no sign-in surface, in which case the Host's own refusal is the outcome.
   * @returns true once a session exists, false when the user dismissed the surface.
   */
  requestSignIn?: () => Promise<boolean>
  /**
   * Wait until a just-signed-in model stops being a sign-in preview and the
   * shared catalog advertises it as selectable.
   * @param selection - the model the user picked before signing in.
   * @param timeoutMs - longest wait; omit for the full credential-propagation budget. A short
   *   budget distinguishes a stored-credential gesture from a dismissal.
   * @returns true once the catalog advertises the route as selectable.
   */
  waitForSignedInModel?: (selection: ModelSelection, timeoutMs?: number) => Promise<boolean>
}
