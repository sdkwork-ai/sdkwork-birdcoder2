/**
 * Collections plugin, browser half.
 *
 * Registers four surfaces through their own public seats, never by reaching
 * into another package's internals:
 *
 * - the `collections` mode page and its mode-rail entry;
 * - a left-column page row through `ctx.sdkworkSidebar.registerPage`;
 * - a save control beside the message copy button, through
 *   `conversation.chat.assistant-actions` and `conversation.chat.user.actions`;
 * - a composer add-menu entry that stays hidden until the user enables it.
 *
 * The store holds view state; remote items stay behind the injected
 * {@link CollectionsPort}.
 */
import type { Context as ClientContext } from '@deepseek-ai/cordis'
// Type-only: pulls the sidebar registry, environment, IAM and slot contracts
// this plugin contributes into, without importing their values.
import type {} from '@deepseek-ai/dsh-client-ui-sdkwork-sidebar/client'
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

import { RemoteCollectionsPort, type CollectionsPort } from './collectionsPort.ts'
import { createCollectionsStore, type CreateItemInput } from './store.ts'
import { CollectionsPageGlyph } from './glyph.tsx'
import { CollectionsMode, type CollectionsPageInjected } from './CollectionsMode.tsx'
import { CollectionsSettingsSection, type CollectionsSettingsInjected } from './SettingsSection.tsx'
import { SaveMessageAction, type SaveMessageActionInjected } from './SaveMessageAction.tsx'
import { ComposerEntry, type ComposerEntryInjected } from './ComposerEntry.tsx'
import { CollectionsRailEntry, type CollectionsRailEntryInjected } from './RailEntry.tsx'
import { en, zh, type CollectionsKey } from './locales.ts'

export type { CollectionItemView, CollectionKind, CollectionsPort } from './collectionsPort.ts'
export type { CollectionsSnapshot, CollectionsActions, CreateItemInput } from './store.ts'
export type { CollectionsKey } from './locales.ts'

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface LocaleNamespaceMap {
    /** The Collections surface copy. */
    collections: CollectionsKey
  }
}

/** Dictionary namespace owned by this plugin. */
const NS = 'collections'

/** Insertion order for the left-column row. */
const PAGE_ORDER = 600

/** Services required by the Collections plugin. */
export const inject = ['slots', 'locale', 'sdkworkSidebar', 'env', 'iam', 'layout']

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
  )

  const store = createCollectionsStore({ port })
  const t = ctx.locale.bind(NS)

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
    }),
  }, CollectionsMode))

  // Left-column row: opens the collections mode.
  ctx.effect(
    () => ctx.sdkworkSidebar.registerPage({
      id: 'collections',
      title: () => t('title'),
      icon: ({ size, active }) => CollectionsPageGlyph({ size, active }),
      order: PAGE_ORDER,
      open: () => { ctx.layout.setMode('collections') },
    }),
    'ui-sdkwork-collections: sidebar page',
  )

  // Mode-rail cell: without this the mode is absent from 自定义模式栏, because
  // the customize dialog lists only modes whose rail entry is registered.
  ctx.slots.inject('mode.rail.entry', () => ctx.slots.register({
    name: 'mode.rail.entry',
    key: 'collections',
    locale: NS,
    inject: (): CollectionsRailEntryInjected => ({ mode: 'collections' }),
  }, CollectionsRailEntry))

  // Save action before the message copy control on finalized assistant turns.
  ctx.slots.inject('conversation.chat.message.leading', () => ctx.slots.register({
    name: 'conversation.chat.message.leading',
    id: 'collections-save',
    locale: NS,
    inject: (): SaveMessageActionInjected => ({
      hooks: { collections: collectionsSource },
      save: async (payload) => {
        await store.actions.saveMessage({
          sourceMessageId: payload.messageId,
          text: payload.text,
          ...(payload.conversationId === undefined
            ? {}
            : { sourceConversationId: payload.conversationId }),
        })
      },
    }),
  }, SaveMessageAction))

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
