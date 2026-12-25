/**
 * Option rows for the three composer capability pickers.
 *
 * Each builder maps one catalog snapshot to popupSelect rows: skills from the
 * session's `skills/list` catalog, MCP servers from the manager's `watch`
 * stream, and knowledge bases from the SDKWork Knowledge Base selection
 * projection. Builders are pure: the popup shell filters these rows locally,
 * and the row id is the value a settled pick carries back.
 */

import type { McpManagedServerView, SkillEntry } from '@deepseek-ai/dsh-api-remotes/client'
import type { SelectOption } from '@deepseek-ai/dsh-client-ui-commands/client'
import type { TranslateNS } from '@deepseek-ai/dsh-client-locale/client'
import type { DriveFileSummary } from '@deepseek-ai/dsh-client-ui-sdkwork-drive/client'
import type {
  KnowledgeBaseKind, KnowledgeBaseSummary, KnowledgeDocumentSummary, KnowledgeRagSelection,
} from '@deepseek-ai/dsh-client-ui-sdkwork-knowledge/client'

/** Translator of this plugin's dictionary namespace. */
type CapabilityTranslator = TranslateNS<'composerCapabilities'>

/** Group headings, in the order the knowledge base projection lists them. */
const KNOWLEDGE_GROUPS = {
  team: 'knowledge.group.team',
  personal: 'knowledge.group.personal',
} as const satisfies Record<KnowledgeBaseKind, string>

/** Option id for the all-accessible-knowledge scope; space ids are numeric, so it cannot collide. */
export const ALL_KNOWLEDGE_ID = '__sdkwork_all_knowledge__'

/**
 * Escape one literal skill name for a gesture pattern.
 * @param name - skill name.
 * @returns the name with regular-expression metacharacters escaped.
 */
function escapePattern(name: string): string {
  return name.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')
}

/**
 * Test whether the draft already carries one skill's `/name` gesture.
 * @param draft - current composer draft.
 * @param name - skill name without its slash.
 * @returns whether a word-bounded gesture for that exact name is present.
 */
function carriesGesture(draft: string, name: string): boolean {
  if (draft === '') return false
  return new RegExp(`(?:^|\\s)/${escapePattern(name)}(?=\\s|$)`, 'u').test(draft)
}

/**
 * Build the skill rows: user-invocable catalog entries only, because this menu
 * is the human-facing composer surface.
 * @param skills - the session's skill catalog.
 * @param draft - current composer draft, used to mark an already-inserted skill.
 * @returns one row per selectable skill, in catalog order.
 */
export function skillOptions(skills: readonly SkillEntry[], draft: string): readonly SelectOption[] {
  return skills
    .filter(skill => skill.userInvocable)
    .map(skill => ({
      id: skill.name,
      label: skill.name,
      detail: skill.description,
      ...(carriesGesture(draft, skill.name) ? { active: true } : {}),
    }))
}

/**
 * Localized status line of one managed server.
 * @param server - managed server view.
 * @param t - namespace translator.
 * @returns a short state label, with the live tool count when connected.
 */
function mcpState(server: McpManagedServerView, t: CapabilityTranslator): string {
  const status = server.status
  switch (status.state) {
    case 'connected': return t('mcp.state.connected', { count: status.toolCount })
    case 'connecting': return t('mcp.state.connecting')
    case 'reconnecting': return t('mcp.state.reconnecting')
    case 'waiting-credentials': return t('mcp.state.credentials')
    case 'waiting-authorization': return t('mcp.state.authorization')
    case 'closed': return t('mcp.state.closed')
    case 'disabled': return t('mcp.state.disabled')
    case 'failed': return t('mcp.state.failed')
  }
}

/**
 * Build the MCP rows: every server the manager reports, with its live state and
 * the `mcp__server__` tool prefix the model addresses the server through.
 * @param servers - managed server views from `mcpManager/watch`.
 * @param t - namespace translator.
 * @returns one row per managed server, in manager order.
 */
export function mcpOptions(servers: readonly McpManagedServerView[], t: CapabilityTranslator): readonly SelectOption[] {
  return servers.map((server) => {
    const prefix = `mcp__${server.name}__`
    return {
      id: server.name,
      label: server.name,
      detail: `${mcpState(server, t)} · ${t('mcp.detail.prefix', { prefix })}`,
    }
  })
}

/**
 * Build the knowledge base rows, grouped by the projection's team/personal
 * split and ordered as the application lists them.
 * @param bases - knowledge bases from `ctx.knowledgeBases`.
 * @param selection - the conversation's current RAG scope, used to mark active rows.
 * @param t - namespace translator.
 * @returns one row per knowledge base.
 */
export function knowledgeOptions(
  bases: readonly KnowledgeBaseSummary[],
  selection: KnowledgeRagSelection | undefined,
  t: CapabilityTranslator,
): readonly SelectOption[] {
  const selected = new Set(selection?.mode === 'spaces' ? selection.spaces.map(space => space.id) : [])
  const groups = new Map<KnowledgeBaseKind, SelectOption[]>()
  for (const base of bases) {
    const rows = groups.get(base.kind) ?? []
    rows.push({
      id: base.id,
      label: base.name,
      group: { name: base.kind, label: t(KNOWLEDGE_GROUPS[base.kind]) },
      ...(base.documentCount === undefined
        ? {}
        : { detail: t('knowledge.detail.documents', { count: base.documentCount }) }),
      ...(selected.has(base.id) ? { active: true } : {}),
    })
    groups.set(base.kind, rows)
  }
  const all: SelectOption = {
    id: ALL_KNOWLEDGE_ID,
    label: t('knowledge.option.all'),
    detail: t('knowledge.detail.all'),
    ...(selection?.mode === 'all' ? { active: true } : {}),
  }
  return [all, ...[...groups.values()].flat()]
}

/**
 * Build the Drive file rows. Files keep Drive's returned order and are grouped
 * under their space title when the spaces list resolved one.
 * @param files - readable Drive files from `ctx.driveFiles`.
 * @returns one row per Drive file.
 */
export function driveFileOptions(files: readonly DriveFileSummary[]): readonly SelectOption[] {
  return files.map(file => ({
    id: file.id,
    label: file.name,
    ...(file.spaceName === undefined
      ? {}
      : { group: { name: `drive-space:${file.spaceId}`, label: file.spaceName } }),
    ...(file.contentType === undefined ? {} : { detail: file.contentType }),
  }))
}

/**
 * Build the knowledge document rows grouped by their knowledge space.
 * @param documents - ready documents from `ctx.knowledgeBases`.
 * @returns one row per selectable document.
 */
export function knowledgeDocumentOptions(
  documents: readonly KnowledgeDocumentSummary[],
): readonly SelectOption[] {
  return documents.map(document => ({
    id: document.id,
    label: document.title,
    ...(document.spaceName === undefined
      ? {}
      : { group: { name: `knowledge-space:${document.spaceId}`, label: document.spaceName } }),
  }))
}
