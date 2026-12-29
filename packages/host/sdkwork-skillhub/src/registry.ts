/**
 * Live publication of installed SkillHub skills into the Harness skill registry.
 *
 * Writing a directory under `$DSH_HOME/skills` is not enough on its own: in a
 * profile without a file-watching skill provider, nothing re-reads the root, so
 * a freshly installed skill stays invisible until the process restarts.
 * Registering each installed skill as a runtime skill (`ctx.skills.register()`),
 * with a disposer that withdraws it again, is what makes install, enable and
 * disable take effect in the running session.
 *
 * `sync()` reads the enabled installs, registers the ones that are not live
 * yet, refreshes a live registration whose content or directory changed, and
 * disposes registrations whose directory disappeared or moved to the disabled
 * root.
 * @module @deepseek-ai/dsh-sdkwork-skillhub/registry
 */
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { SkillhubInstalledSkill } from './shared.ts'

/** The skill-name grammar the registry enforces (`@deepseek-ai/dsh-skill`). */
const SKILL_NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/

/** Instruction file every installed skill carries. */
export const SKILL_INSTRUCTION_FILE = 'SKILL.md'

/** Parsed `SKILL.md` frontmatter fields the registry needs. */
export interface SkillManifest {
  readonly name: string
  readonly description: string
  readonly whenToUse?: string
  readonly modelInvocable: boolean
  readonly userInvocable: boolean
}

/** Structural view of the `skills` registry service this package publishes into. */
export interface SkillRegistrar {
  register(skill: {
    name: string
    description: string
    whenToUse?: string
    /**
     * The skill directory, not its instruction file: the Skills settings page
     * calls `openReference('/<name>')`, which opens this path in the right-hand
     * resource pane, and a directory is what that pane lists. The registry
     * resolves its siblings through `resourceBase`, which carries the same
     * directory.
     */
    path?: string
    resourceBase?: { kind: 'directory'; path: string }
    content: string
    source: string
    provider?: string
    invocation: { modelInvocable: boolean; userInvocable: boolean }
  }): () => void
}

/** Whether a value is a registry-accepted kebab-case skill name. */
export function isSkillName(name: string): boolean {
  return SKILL_NAME.test(name)
}

/**
 * Parse the YAML-ish frontmatter block of a `SKILL.md`.
 *
 * Handles the subset skills actually use: `key: value` pairs, quoted values and
 * folded continuations. A file without frontmatter, or without both `name` and
 * `description`, is not a usable skill and answers undefined.
 * @param text - full `SKILL.md` contents.
 * @returns the parsed manifest, or undefined when the header is missing or incomplete.
 */
export function parseSkillFrontmatter(text: string): SkillManifest | undefined {
  const match = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text.replace(/^\uFEFF/u, ''))
  if (match === null) return undefined
  const header = match[1] ?? ''
  const fields: Record<string, string> = {}
  let current: string | undefined
  for (const line of header.split(/\r?\n/)) {
    const keyed = /^([A-Za-z][A-Za-z0-9_-]*):\s*(.*)$/.exec(line)
    if (keyed !== null) {
      const key = keyed[1] ?? ''
      current = key
      fields[key] = (keyed[2] ?? '').trim().replace(/^["']|["']$/g, '')
      continue
    }
    // A folded scalar continues under the previous key.
    if (current !== undefined && /^\s+\S/.test(line)) fields[current] = `${fields[current]} ${line.trim()}`
  }
  const name = fields.name?.trim()
  const description = fields.description?.trim()
  if (name === undefined || name === '' || description === undefined || description === '') return undefined
  if (!SKILL_NAME.test(name)) return undefined
  const boolean = (value: string | undefined): boolean =>
    value !== undefined && ['true', 'yes', 'on', '1'].includes(value.trim().toLowerCase())
  const whenToUse = fields.whenToUse?.trim() ?? fields['when-to-use']?.trim()
  return {
    name,
    description,
    ...(whenToUse === undefined || whenToUse === '' ? {} : { whenToUse }),
    modelInvocable: !boolean(fields['disable-model-invocation']),
    userInvocable: fields['user-invocable'] === undefined ? true : boolean(fields['user-invocable']),
  }
}

/** Result of one registry synchronization. */
export interface SkillhubRegistrySummary {
  /** Registered skill names, sorted. */
  readonly registered: string[]
  /** Enabled installs whose manifest is not registrable. */
  readonly skipped: string[]
}

interface LiveEntry {
  readonly name: string
  readonly content: string
  readonly path: string
  readonly dispose: () => void
}

/**
 * Keeps the live registry in step with the installed directories.
 *
 * The registration is the state: the enabled set is exactly what is registered,
 * so a toggle only has to move the directory and call `sync()`.
 */
export class SkillhubSkillRegistry {
  readonly #skills: SkillRegistrar | undefined
  readonly #live = new Map<string, LiveEntry>()

  constructor(skills: SkillRegistrar | undefined) {
    this.#skills = skills
  }

  /**
   * Bring the registrations in line with the install list.
   * @param installed - everything the two roots hold, as the installer reports it.
   * @returns what ended up registered and which enabled installs were skipped.
   */
  async sync(installed: readonly SkillhubInstalledSkill[]): Promise<SkillhubRegistrySummary> {
    const wanted = new Set<string>()
    const skipped: string[] = []
    const registered: string[] = []
    const skills = this.#skills
    if (skills === undefined) return { registered, skipped }
    for (const installedSkill of installed) {
      if (!installedSkill.enabled) continue
      wanted.add(installedSkill.id)
      const definition = await this.#readDefinition(installedSkill.directory)
      if (definition === undefined) {
        const stale = this.#live.get(installedSkill.id)
        if (stale !== undefined) {
          this.#live.delete(installedSkill.id)
          stale.dispose()
        }
        skipped.push(installedSkill.id)
        continue
      }
      const existing = this.#live.get(installedSkill.id)
      if (
        existing !== undefined
        && existing.content === definition.content
        && existing.path === installedSkill.directory
      ) {
        registered.push(existing.name)
        continue
      }
      if (existing !== undefined) {
        this.#live.delete(installedSkill.id)
        existing.dispose()
      }
      try {
        const dispose = skills.register({
          name: definition.manifest.name,
          description: definition.manifest.description,
          ...(definition.manifest.whenToUse === undefined ? {} : { whenToUse: definition.manifest.whenToUse }),
          path: installedSkill.directory,
          resourceBase: { kind: 'directory', path: installedSkill.directory },
          content: definition.content,
          source: 'skillhub',
          provider: 'skillhub',
          invocation: {
            modelInvocable: definition.manifest.modelInvocable,
            userInvocable: definition.manifest.userInvocable,
          },
        })
        this.#live.set(installedSkill.id, {
          name: definition.manifest.name,
          content: definition.content,
          path: installedSkill.directory,
          dispose,
        })
        registered.push(definition.manifest.name)
      } catch {
        // A duplicate or rejected name must not prevent the remaining installed
        // skills from registering; retry this one on the next sync.
        skipped.push(installedSkill.id)
      }
    }
    for (const [id, entry] of [...this.#live]) {
      if (wanted.has(id)) continue
      this.#live.delete(id)
      entry.dispose()
    }
    return { registered, skipped }
  }

  /** Number of live registrations. */
  get count(): number {
    return this.#live.size
  }

  /** Withdraw every registration, for plugin teardown. */
  dispose(): void {
    for (const entry of this.#live.values()) entry.dispose()
    this.#live.clear()
  }

  async #readDefinition(directory: string): Promise<{ manifest: SkillManifest; content: string } | undefined> {
    try {
      const content = await readFile(join(directory, SKILL_INSTRUCTION_FILE), 'utf8')
      const manifest = parseSkillFrontmatter(content)
      if (manifest === undefined) return undefined
      return { manifest, content }
    } catch {
      return undefined
    }
  }
}
