/**
 * Draft text one settled capability pick inserts.
 *
 * A skill pick inserts the `/name ` gesture the Host already recognizes and
 * expands, so nothing else is needed. An MCP pick inserts a short directive
 * sentence naming the server whose tools this message is linked to. A knowledge
 * base pick does not edit the draft: it toggles the conversation's RAG scope,
 * which the composer chip shows and the knowledge-search tool reads. Every
 * builder returns plain text: the composer appends it as a new paragraph, which
 * the user can edit or delete like any other typed text.
 */

import type { TranslateNS } from '@deepseek-ai/dsh-client-locale/client'

/**
 * Build the skill gesture a pick inserts.
 * @param name - skill name without its slash.
 * @returns the `/name ` gesture with a trailing separator.
 */
export function skillInsertion(name: string): string {
  return `/${name} `
}

/**
 * Build the MCP directive a pick inserts.
 * @param name - MCP server name.
 * @param t - namespace translator.
 * @returns the sentence inserted into the draft.
 */
export function mcpInsertion(name: string, t: TranslateNS<'composerCapabilities'>): string {
  return `${t('insert.mcp', { name, prefix: `mcp__${name}__` })}\n`
}
