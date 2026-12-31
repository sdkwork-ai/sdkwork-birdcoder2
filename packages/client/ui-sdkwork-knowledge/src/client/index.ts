/**
 * Knowledge Base mode plugin, browser half: registers its rail entry into
 * the keyed `mode.rail.entry` seat (declared by ui-sdkwork-app-modes' rail shell)
 * and its SDKWork-backed page into the keyed `mode.page` seat (declared by
 * ui-layout's frame), both keyed by the `knowledge` mode id. The host adapter
 * is configured from the shared environment, IAM, and locale services before
 * the page can mount.
 */
import type { Context as ClientContext } from '@deepseek-ai/cordis'
// Type-only: pulls the runtime's `ctx.slots` service augmentation into this program.
import type {} from '@deepseek-ai/dsh-client-runtime/client'
// Type-only: the rail-entry slot contract (ui-sdkwork-app-modes' declaration) and
// the AppModeId vocabulary (ui-layout's frame contract).
import type {} from '@deepseek-ai/dsh-client-ui-sdkwork-app-modes/client'
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
// Type-only: pulls ctx.env and ctx.iam into this program.
import type {} from '@deepseek-ai/dsh-client-ui-sdkwork-env/client'
import type {} from '@deepseek-ai/dsh-client-ui-sdkwork-iam/client'
import type {} from '@deepseek-ai/dsh-client-ui-theme/client'
// Type-only: pulls ctx.remote and its forwarded knowledge request into this program.
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import type { EnvService } from '@deepseek-ai/dsh-client-ui-sdkwork-env/client'
import type { LocaleRuntime } from '@deepseek-ai/dsh-client-locale/client'
import type { ThemeRuntime } from '@deepseek-ai/dsh-client-ui-theme/client'
import type { AuthTokenManager } from '@sdkwork/sdk-common'
import { injectAuthenticatedModePage } from '@deepseek-ai/dsh-client-ui-sdkwork-iam/client'
import { knowledgeSelectionService } from '@sdkwork/knowledgebase-pc-knowledge'
import type {
  KnowledgebaseHostAdapter,
  KnowledgebaseHostIam,
  KnowledgebaseHostSession,
  KnowledgebaseHostTheme,
} from './knowledgebaseHost.ts'
import { configureKnowledgebaseHost } from './knowledgebaseHost.ts'
import {
  createKnowledgeBaseCatalog,
  listKnowledgeBaseRecords,
  type KnowledgeBaseCatalog,
  type KnowledgeBaseRecord,
} from './knowledgeCatalog.ts'
import { runKnowledgeConversation } from './knowledgeConversation.ts'
import { createKnowledgeRagSelectionStore } from './knowledgeRagSelection.ts'
import { KnowledgeRagChip, type KnowledgeRagChipInjected } from './KnowledgeRagChip.tsx'
import { KnowledgeSearchCard } from './KnowledgeSearchCard.tsx'
import { KnowledgeRailEntry, type KnowledgeRailEntryInjected } from './RailEntry.tsx'
import { KnowledgePage, type KnowledgePageInjected } from './KnowledgePage.tsx'
import { en, zh, type KnowledgeKey } from './locales.ts'

export type {
  KnowledgeBaseCatalog,
  KnowledgeBaseKind,
  KnowledgeBaseSummary,
  KnowledgeDocumentContent,
  KnowledgeDocumentSummary,
  KnowledgeExcerpt,
} from './knowledgeCatalog.ts'
export type {
  KnowledgePageInjected, KnowledgePageProps,
} from './KnowledgePage.tsx'
export type {
  KnowledgeRailEntryInjected, KnowledgeRailEntryProps,
} from './RailEntry.tsx'
export type { KnowledgeKey } from './locales.ts'
export type {
  KnowledgeRagSelection, KnowledgeRagSelectionSnapshot, KnowledgeRagSelectionStore, KnowledgeRagSpace,
} from './knowledgeRagSelection.ts'

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** The SDKWork Knowledge Base selection and retrieval capability (absent until this plugin applies). */
    knowledgeBases: KnowledgeBaseCatalog
  }
}

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface LocaleNamespaceMap {
    /** The Knowledge Base mode's copy (rail entry + page). */
    knowledge: KnowledgeKey
  }
}

/** Dictionary namespace owned by this plugin. */
const NS = 'knowledge'

/**
 * Stable `tenant:user` key of one host session, or an empty string before the
 * session carries both identity parts.
 * @param session - current host IAM session, or null when signed out.
 * @returns the identity key.
 */
function knowledgeIdentityKey(session: KnowledgebaseHostSession | null): string {
  const tenantId = session?.context?.tenantId?.trim() ?? ''
  const userId = (session?.context?.userId ?? session?.user?.id ?? '').trim()
  return tenantId === '' || userId === '' ? '' : `${tenantId}:${userId}`
}

/** Services required by the Knowledge Base mode plugin. */
export const inject = ['slots', 'locale', 'env', 'iam', 'theme', 'remote', 'sdkworkTokenManager']

/**
 * Configure the SDKWork host adapter through an injectable test seam.
 * @param env - active BirdCoder deployment environment service.
 * @param iam - active BirdCoder IAM session provider.
 * @param locale - BirdCoder locale runtime.
 * @param theme - BirdCoder theme runtime bridge.
 * @param tokenManager - the shared credential transport, from `ctx.sdkworkTokenManager`.
 * @returns Configured SDKWork host adapter and its disposer.
 */
export function createKnowledgebaseAdapter(
  env: EnvService,
  iam: KnowledgebaseHostIam,
  locale: LocaleRuntime,
  theme: KnowledgebaseHostTheme,
  tokenManager: AuthTokenManager,
): KnowledgebaseHostAdapter {
  return configureKnowledgebaseHost({ env, iam, locale, theme, tokenManager })
}

/**
 * Register the Knowledge Base host adapter, rail entry, and page.
 * @param ctx - client root context.
 */
export function apply(ctx: ClientContext): void {
  ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'ui-sdkwork-knowledge: dictionaries')
  const themeRuntime = ctx.get('theme') as ThemeRuntime
  const theme: KnowledgebaseHostTheme = {
    getColorScheme: () => themeRuntime.getTheme().active.colorScheme,
    subscribe: listener => ctx.on('theme/change', listener),
  }
  const env = ctx.get('env') as EnvService
  const iam = ctx.get('iam') as KnowledgebaseHostIam
  const adapter = createKnowledgebaseAdapter(
    env,
    iam,
    ctx.locale,
    theme,
    ctx.sdkworkTokenManager,
  )
  ctx.effect(() => () => { adapter.dispose() }, 'ui-sdkwork-knowledge: SDKWork host adapter')

  // The composer picker and the agent's knowledge-search tool share one
  // per-conversation scope; the browser owns it because the retrieval call
  // needs the signed-in SDKWork credentials held here.
  const rag = createKnowledgeRagSelectionStore()
  let identityKey = knowledgeIdentityKey(iam.controller.getState().session)
  ctx.effect(() => iam.controller.subscribe(() => {
    const next = knowledgeIdentityKey(iam.controller.getState().session)
    if (next === identityKey) return
    const previous = identityKey
    identityKey = next
    // Drop another account's space ids so automatic RAG never searches a
    // previous tenant's spaces with the new account's credentials. Booting
    // from the unknown state keeps the browser-persisted scope on restore.
    if (previous !== '') rag.clear()
  }), 'ui-sdkwork-knowledge: clear RAG scope on account change')

  // The app API is the authentic knowledge-space catalog: it carries each
  // space's knowledge mode (RAG / OKF / external) and sees the caller's spaces
  // across devices. The application's local selection projection is the
  // fallback for a fresh or offline-list-free account, where it preserves
  // group-managed spaces and provisions the default personal space.
  const listBases = async (signal?: AbortSignal): Promise<readonly KnowledgeBaseRecord[]> => {
    adapter.ensureRuntime()
    const client = adapter.knowledgebaseClient()
    const remote = await listKnowledgeBaseRecords(client, signal)
    if (remote.length > 0) return remote
    return knowledgeSelectionService.getBases()
  }

  // The Host tools `sdkwork_knowledge_write` and `sdkwork_content_publish` forward
  // each article or media operation over the `sdkwork-knowledge/request`
  // waterfall. It runs here because the generated Knowledge Base app client is
  // bound to the credentials this client already holds: an IAM user session, or
  // the environment's static access token on a non-interactive deployment.
  ctx.effect(() => ctx.remote.$on('sdkwork-knowledge/request', request => runKnowledgeConversation({
    isSignedIn: () => {
      const session = iam.controller.getState().session
      return session !== null || env.accessToken().trim() !== ''
    },
    listBases,
    client: () => adapter.knowledgebaseClient(),
    selection: sessionId => rag.get(sessionId),
  }, request)), 'ui-sdkwork-knowledge: conversation bridge')

  // Composer capability surfaces read this service to offer the user's knowledge
  // bases and to retrieve passages for the message being composed.
  ctx.provide('knowledgeBases', createKnowledgeBaseCatalog({
    listBases,
    client: () => adapter.knowledgebaseClient(),
    rag,
  }))

  ctx.slots.inject('mode.rail.entry', () => ctx.slots.register({
    name: 'mode.rail.entry',
    key: 'knowledge',
    locale: NS,
    inject: (): KnowledgeRailEntryInjected => ({ mode: 'knowledge' }),
  }, KnowledgeRailEntry))

  ctx.slots.inject('mode.page', () => ctx.slots.register({
    name: 'mode.page',
    key: 'knowledge',
    locale: NS,
    inject: (): KnowledgePageInjected => injectAuthenticatedModePage(ctx, 'knowledge'),
  }, KnowledgePage))

  // Composer chip: show the conversation's attached knowledge scope and let
  // the user clear it in one click.
  ctx.slots.inject('conversation.input.left', () => ctx.slots.register({
    name: 'conversation.input.left',
    id: 'knowledge-rag',
    locale: NS,
    inject: (): KnowledgeRagChipInjected => ({
      hooks: { knowledgeRag: rag },
      clear: (sessionId) => { rag.clear(sessionId) },
    }),
  }, KnowledgeRagChip))

  // Conversation card: every search result renders its distinct cited files
  // deterministically from the tool's presentation metadata.
  ctx.slots.inject('tool.call.toolview', () => ctx.slots.register({
    name: 'tool.call.toolview',
    key: 'sdkwork_knowledge_search',
    locale: NS,
  }, KnowledgeSearchCard))
}
