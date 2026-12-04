/**
 * The market's composed-prompt helpers: the flows that author files (find a
 * skill, create one, open a plugin's settings) ride the page's prompt-dispatch
 * channel and the agent-side skills execute the request. Installing a package
 * that already exists on disk does not belong here — that is a Host route
 * (`/sdkwork-skillhub/api/import`), not a prompt. Each helper fills its
 * template's placeholders from the flow's inputs, with fallbacks for the
 * optional ones.
 */
import type { MarketsKey } from './locales.ts'

/** Translate seat (the locale render currency, keys rendered verbatim in tests). */
type Translate = (key: MarketsKey) => string

/**
 * Compose the find-skills prompt from the catalog search query; a blank
 * query falls back to the generic popular-skills wording.
 */
export function skillSearchPrompt(t: Translate, query: string): string {
  return t('prompt.skills.find')
    .replace('{query}', query.trim() === '' ? t('prompt.skills.query.fallback') : query.trim())
}

/**
 * Compose the open-plugin-settings prompt from an inventory row and the
 * settings namespace the Host serves for it. The market owns no plugin
 * configuration form of its own — plugin configuration lives behind the
 * settings scope — so the row's Settings affordance hands the namespace to
 * the conversation, the same channel the market's other flows use.
 */
export function pluginSettingsPrompt(t: Translate, name: string, namespace: string): string {
  return t('prompt.plugin.settings')
    .replace('{name}', name)
    .replace('{namespace}', namespace)
}
