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

/** The Host's gesture grammar: a lowercase kebab name it resolves as a skill. */
const GESTURE_TOKEN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/u

/** The minimum a skill needs for a "try it" draft: its display name and market key. */
export interface SkillTryTarget {
  readonly name: string
  readonly skillKey: string
}

/**
 * Compose the text a "try it" press leaves in the new conversation's composer.
 *
 * The market cannot invoke a skill itself: the composer's reference rule renders
 * a draft `/name` token as a skill reference, and the same literal carries the
 * request when the reader sends it — the Host's pre-step boundary recognizes a
 * `/name` gesture written after whitespace or the line start and injects the
 * rendered skill body. The draft is therefore the bare token, so the reader sees
 * the skill in the input box and finishes the sentence in their own words.
 *
 * The token is the name the Host registered, which is the installed `SKILL.md`'s
 * own frontmatter name — not the catalog key, which names nothing when the two
 * differ. A skill whose frontmatter refuses user invocation, a name outside the
 * Host's token grammar, and a record with no key all resolve no token; those
 * cases draft the wording that asks the agent to use the skill by name, which is
 * still a real request rather than a token that would do nothing.
 * @param t - the market's translate seat.
 * @param skill - the catalog record the reader pressed "try it" on.
 * @param identity - the installed skill's own frontmatter identity, when it was read.
 * @returns the unsent draft text placed in the composer.
 */
export function skillTryDraft(
  t: Translate,
  skill: SkillTryTarget,
  identity?: InstalledSkillIdentity,
): string {
  const token = identity === undefined
    ? skill.skillKey.trim()
    : identity.userInvocable ? (identity.name ?? '') : ''
  return GESTURE_TOKEN.test(token)
    ? `/${token} `
    : t('prompt.skills.try.nameless').replace('{name}', skill.name)
}

/**
 * Compose the prompt an installed skill's "Edit" action sends to a fresh
 * conversation. The agent edits the installed files directly; the directory is
 * the authoritative copy the Host registers.
 * @param t - the market's translate seat.
 * @param skill - the installed skill's display name and directory.
 * @returns the prompt text sent as one queued user turn.
 */
export function editInstalledSkillPrompt(
  t: Translate,
  skill: { readonly name: string; readonly directory: string },
): string {
  return t('prompt.skills.edit')
    .replace('{name}', skill.name)
    .replace('{directory}', skill.directory)
}

/** The identity an installed skill registers under, as its `SKILL.md` declares it. */
export interface InstalledSkillIdentity {
  /** Frontmatter name the Host registers; undefined when the file declares none. */
  readonly name: string | undefined
  /** Whether `/name` is a gesture the Host resolves; its own default is true. */
  readonly userInvocable: boolean
}

/** One Host-registered skill's fields the composer hand-off validates. */
export interface RegisteredSkill {
  readonly name: string
  readonly userInvocable: boolean
}

/**
 * Match an installed skill to the catalog the composer will actually offer.
 *
 * The installed file is only a hint: the Host's registered catalog decides
 * whether `/name` is offered by the composer at all. The returned identity is
 * the catalog's canonical entry, so callers compose the token from the same
 * name the slash menu and draft reference rule use.
 * @param catalog - the Host skill catalog for the target conversation.
 * @param skill - the market record whose "try it" was pressed.
 * @param identity - frontmatter read from the installed file, when available.
 * @returns the registered identity ready for a clickable draft, or undefined
 *   when the skill is absent, not user-invocable, or outside the gesture grammar.
 */
export function resolveRegisteredSkill(
  catalog: readonly RegisteredSkill[],
  skill: SkillTryTarget,
  identity?: InstalledSkillIdentity,
): InstalledSkillIdentity | undefined {
  const name = identity === undefined ? skill.skillKey.trim() : identity.name ?? ''
  if (!GESTURE_TOKEN.test(name)) return undefined
  const registered = catalog.find(entry => entry.name === name)
  if (registered === undefined || !registered.userInvocable) return undefined
  return { name: registered.name, userInvocable: true }
}

/**
 * Read the identity an installed skill registers under.
 *
 * The runtime names a skill by its `SKILL.md` frontmatter, and its
 * `user-invocable` flag decides whether a leading `/name` is a load gesture at
 * all. Both facts live in the file the Host installed, never in the catalog
 * record, so the "try it" press reads them from the installed file.
 * @param text - the installed `SKILL.md`.
 * @returns the declared name (when there is one) and the invocation flag.
 */
export function installedSkillIdentity(text: string): InstalledSkillIdentity {
  const frontmatter = /^---\r?\n([\s\S]*?)\r?\n---/u.exec(text)?.[1] ?? ''
  const name = readFrontmatterField(frontmatter, 'name')
  const userInvocable = readFrontmatterField(frontmatter, 'user-invocable')
    ?? readFrontmatterField(frontmatter, 'userInvocable')
  return {
    name: name === undefined || name === '' ? undefined : name,
    userInvocable: userInvocable?.toLowerCase() !== 'false',
  }
}

/**
 * Read the description an installed skill's `SKILL.md` carries. The market
 * catalog cannot describe a user-defined skill, so the installed files are the
 * only source for its card copy.
 * @param text - the installed `SKILL.md`.
 * @returns the frontmatter description, or undefined when absent or empty.
 */
export function installedSkillDescription(text: string): string | undefined {
  const frontmatter = /^---\r?\n([\s\S]*?)\r?\n---/u.exec(text)?.[1] ?? ''
  const description = readFrontmatterField(frontmatter, 'description')
  return description === undefined || description === '' ? undefined : description
}

/**
 * @param frontmatter - the document's frontmatter body, without its fences.
 * @param key - the field name, matched at the start of a line.
 * @returns the field's value without quotes, or undefined when it is absent.
 */
function readFrontmatterField(frontmatter: string, key: string): string | undefined {
  const value = new RegExp(`^${key}\\s*:\\s*(.*)$`, 'mu').exec(frontmatter)?.[1]?.trim()
  if (value === undefined || value === '') return undefined
  return /^(['"])(.*)\1$/u.exec(value)?.[2] ?? value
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
