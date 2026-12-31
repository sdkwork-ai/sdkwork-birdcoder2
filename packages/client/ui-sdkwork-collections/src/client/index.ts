/**
 * Collections plugin, browser half.
 *
 * Collections is a rail mode: its leftmost-column icon comes from the keyed
 * `mode.rail.entry` seat and its page from `mode.page`. It deliberately does
 * not register a `ctx.sdkworkSidebar` page — that seat renders rows inside the
 * session-list column, above the workspace list, which is not a mode entry.
 *
 * The plugin also contributes a save control before the message copy control
 * and a composer add-menu entry that stays hidden until the user enables it.
 *
 * The store holds view state; remote items stay behind the injected
 * {@link CollectionsPort}.
 */
import type { Context as ClientContext } from '@deepseek-ai/cordis'
// Type-only: pulls the environment, IAM and slot contracts this plugin
// contributes into, without importing their values.
import type {} from '@deepseek-ai/dsh-client-ui-sdkwork-env/client'
import type {} from '@deepseek-ai/dsh-client-ui-sdkwork-iam/client'
import type {} from '@deepseek-ai/dsh-client-ui-chat/client'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'
// Type-only: registers `ctx.slots` and `ctx.locale` on Context, plus ui-layout's
// `ctx.layout` (`setMode`).
import type {} from '@deepseek-ai/dsh-client-ui-slots/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
// Type-only: pulls `ctx.uiWorkspace`, `ctx.sessions` and `ctx.workspaces`.
import type {} from '@deepseek-ai/dsh-client-ui-workspace/client'
import type {} from '@deepseek-ai/dsh-client-runtime/client'

import { RemoteCollectionsPort, type CollectionsPort } from './collectionsPort.ts'
import { createCollectionsStore, type CreateItemInput } from './store.ts'
import { CollectionsMode, type CollectionsPageInjected } from './CollectionsMode.tsx'
import { CollectionsSettingsSection, type CollectionsSettingsInjected } from './SettingsSection.tsx'
import { SaveMessageAction, type SaveMessageActionInjected } from './SaveMessageAction.tsx'
import { ComposerEntry, type ComposerEntryInjected } from './ComposerEntry.tsx'
import { CollectionsRailEntry, type CollectionsRailEntryInjected } from './RailEntry.tsx'
import { CollectionsNoticeHost, type CollectionsNoticeInjected } from './NoticeHost.tsx'
import { createPromptDispatch } from './promptDispatch.ts'
import { en, zh, type CollectionsKey } from './locales.ts'

export type { CollectionItemView, CollectionKind, CollectionsPort } from './collectionsPort.ts'
export type { CollectionsSnapshot, CollectionsActions, CreateItemInput, UpdateItemPatch } from './store.ts'
export type { CollectionsKey } from './locales.ts'

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface LocaleNamespaceMap {
    /** The Collections surface copy. */
    collections: CollectionsKey
  }
}

/** Dictionary namespace owned by this plugin. */
const NS = 'collections'

/** Services required by the Collections plugin. */
export const inject = [
  'slots', 'locale', 'env', 'iam', 'layout', 'sdkworkTokenManager',
  'sessions', 'workspaces', 'uiWorkspace',
]

/**
 * Render a rejection as one line of diagnostic text.
 *
 * The generated SDK surfaces HTTP and network failures as errors, so the
 * message is what tells a maintainer whether the route is missing, the
 * credential expired or the network is down.
 * @param cause - the rejection a call produced.
 * @param fallback - localized text used when the rejection carries no message.
 * @returns the most specific text available.
 */
function diagnosticText(cause: unknown, fallback: string): string {
  if (cause instanceof Error && cause.message !== '') return cause.message
  if (typeof cause === 'string' && cause !== '') return cause
  return fallback
}

/**
 * Register the Collections surfaces.
 * @param ctx - client root context.
 */
export function apply(ctx: ClientContext): void {
  ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'ui-sdkwork-collections: dictionaries')

  const port: CollectionsPort = new RemoteCollectionsPort(
    {
      apiBaseUrl: () => ctx.env.apiBaseUrl(),
      accessToken: () => ctx.env.accessToken(),
      subscribe: (listener: () => void) => ctx.env.subscribe(listener),
    },
    {
      controller: {
        getState: () => ctx.iam.controller.getState(),
        subscribe: (listener: () => void) => ctx.iam.controller.subscribe(listener),
      },
    },
    ctx.sdkworkTokenManager,
  )

  const store = createCollectionsStore({ port })
  const t = ctx.locale.bind(NS)
  const promptDispatch = createPromptDispatch({
    uiWorkspace: ctx.uiWorkspace,
    layout: ctx.layout,
  })

  /** Observable source the renderer binds to `useCollections`. */
  const collectionsSource = {
    getSnapshot: () => store.getSnapshot(),
    subscribe: (listener: () => void) => store.subscribe(listener),
  }

  // The `collections` mode page: the center-column surface.
  ctx.slots.inject('mode.page', () => ctx.slots.register({
    name: 'mode.page',
    key: 'collections',
    locale: NS,
    inject: (): CollectionsPageInjected => ({
      hooks: { collections: collectionsSource },
      actions: store.actions,
      ensureLoaded: () => { void store.actions.reload() },
      create: async (input: CreateItemInput) => { await store.actions.createItem(input) },
      startNewTask: (prompt) => { promptDispatch.startNewTask(prompt) },
      openSessionWithPrompt: (sessionId, prompt) => { promptDispatch.openSessionWithPrompt(sessionId, prompt) },
    }),
  }, CollectionsMode))

  // Collections is a rail mode, not a sidebar page: a `registerPage` row would
  // render inside the session-list column (above the workspace list), which is
  // not where a mode belongs. The keyed `mode.rail.entry` below is the entry.

  // Mode-rail cell: without this the mode is absent from 自定义模式栏, because
  // the customize dialog lists only modes whose rail entry is registered.
  ctx.slots.inject('mode.rail.entry', () => ctx.slots.register({
    name: 'mode.rail.entry',
    key: 'collections',
    locale: NS,
    inject: (): CollectionsRailEntryInjected => ({ mode: 'collections' }),
  }, CollectionsRailEntry))

  // Save action after the branch (share) control, on both speaker sides. Each
  // side owns its own trailing seat because a slot is declared once; the owner
  // share is identical, so one component serves both.
  const saveInjected = (): SaveMessageActionInjected => ({
    hooks: { collections: collectionsSource },
    save: async (payload) => {
      try {
        await store.actions.saveMessage({
          sourceMessageId: payload.messageId,
          text: payload.text,
          ...(payload.conversationId === undefined
            ? {}
            : { sourceConversationId: payload.conversationId }),
        })
      } catch (cause) {
        // The banner carries the cause so a maintainer can act on it; the
        // control's own tooltip keeps naming the action it performs.
        store.actions.notify({
          kind: 'error',
          text: `${t('noticeSaveFailed')} — ${diagnosticText(cause, t('noticeUnknownError'))}`,
        })
        throw cause
      }
    },
    onError: () => {
      // Already reported by `save`; swallow so the control stays idle.
    },
  })
  for (const seat of ['conversation.chat.message.trailing', 'conversation.chat.user.trailing'] as const) {
    ctx.slots.inject(seat, () => ctx.slots.register({
      name: seat,
      id: 'collections-save',
      locale: NS,
      inject: saveInjected,
    }, SaveMessageAction))
  }

  // The surface's own transient feedback, drawn over the frame.
  ctx.slots.inject('shell.overlay', () => ctx.slots.register({
    name: 'shell.overlay',
    id: 'collections-notice',
    locale: NS,
    inject: (): CollectionsNoticeInjected => ({
      hooks: { collections: collectionsSource },
      dismiss: () => { store.actions.dismissNotice() },
    }),
  }, CollectionsNoticeHost))

  // Composer add-menu entry, hidden until enabled on the Collections page.
  ctx.slots.inject('conversation.input.left', () => ctx.slots.register({
    name: 'conversation.input.left',
    id: 'collections',
    locale: NS,
    inject: (): ComposerEntryInjected => ({
      hooks: { collections: collectionsSource },
      open: () => { ctx.layout.setMode('collections') },
    }),
  }, ComposerEntry))

  const settingsInjected = (): CollectionsSettingsInjected => ({
    hooks: { collections: collectionsSource },
    setShowInComposer: (enabled) => { store.actions.setShowInComposer(enabled) },
  })

  ctx.slots.inject('settings.section', () => ctx.slots.register({
    name: 'settings.section',
    // Beside the composer-preference block owned by the input-history page.
    id: 'collections',
    order: 27,
    label: () => t('settingsTitle'),
    locale: NS,
    inject: settingsInjected,
  }, CollectionsSettingsSection))
}
