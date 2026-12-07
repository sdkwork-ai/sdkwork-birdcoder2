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
 * Compose the "try it" prompt for one catalog skill.
 *
 * The market cannot invoke a skill itself: invocation is the Host's
 * pre-step boundary on the conversation's first line, and the canonical form
 * of that line is the literal slash name the composer inserts when a skill is
 * picked (`/name `, see `ui-skill`'s `onPick`). So the button opens a fresh
 * conversation and sends the same literal — naming the skill both by its slash
 * token and by its catalog name, because the token is what the Host matches and
 * the name is what the reader recognizes.
 *
 * A record that does not reach the conversation as a user-invocable skill (a
 * catalog-only record with no slug, or a cloud-library record) cannot be named
 * that way; it gets the wording that asks the agent to find and use it, which
 * is still a real request rather than a fabricated token that would do nothing.
 * @param t - the market's translate seat.
 * @param skill - the catalog record the reader pressed "try it" on.
 * @returns the prompt the new conversation starts from.
 */
export function skillTryPrompt(
  t: Translate,
  skill: { readonly name: string; readonly skillKey: string },
): string {
  const key = skill.skillKey.trim()
  return key === ''
    ? t('prompt.skills.try.nameless').replace('{name}', skill.name)
    : t('prompt.skills.try').replace('{name}', skill.name).replace('{key}', key)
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
