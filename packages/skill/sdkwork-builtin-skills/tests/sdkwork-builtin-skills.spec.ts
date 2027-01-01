// The packaged scene-skill root is the fork's contract with the composer tag
// strip: `ui-sdkwork-app-modes` inserts `/birdcoder-…` tokens, and only a
// catalog entry makes one a decorated, openable reference. These assertions
// cover the discovery shape a user actually depends on (name, invocation,
// absolute SKILL.md path) plus the two ways the shipped set can rot: a skill
// dropped from the package, and a packaged copy drifting from its authoring
// source under `.agents/skills`.
import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { join, relative, resolve, sep } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { describe, expect, it } from 'vitest'
import SkillRegistry from '@deepseek-ai/dsh-skill'
import * as BuiltinSkills from '@deepseek-ai/dsh-sdkwork-builtin-skills'
import { fileURLToPath } from 'node:url'

/** Package root, resolved from this spec's own location. */
const PACKAGE_ROOT = new URL('../', import.meta.url)
const PACKAGE_ROOT_PATH = fileURLToPath(PACKAGE_ROOT)

/** Authoring home of the same skills; the packaged copies must match it. */
const AUTHORING_SKILLS_DIR = new URL('../../../../.agents/skills/', import.meta.url)
const BUILTIN_LOCK = JSON.parse(readFileSync(join(PACKAGE_ROOT_PATH, 'assets', 'builtin-skills.lock.json'), 'utf8')) as {
  schemaVersion: number
  kind: string
  bindings: Array<{
    name: string
    default: boolean
    source: { repository: string; path: string }
    snapshotPath: string
    files: Array<{ path: string; sha256: string }>
    digest: string
  }>
}
const BOUND_SKILLS = new Set(BUILTIN_LOCK.bindings.map(binding => binding.name))

/**
 * Every skill the composer tag strip can insert. Sorted by code point, the
 * order `ctx.skills.list()` guarantees.
 */
const SHIPPED_SKILLS = [
  'birdcoder-agent-app',
  'birdcoder-android-app',
  'birdcoder-app-deploy',
  'birdcoder-business-plan',
  'birdcoder-cicd',
  'birdcoder-codex-plugin',
  'birdcoder-content-publish',
  'birdcoder-courseware',
  'birdcoder-daily-dev',
  'birdcoder-docs',
  'birdcoder-dsh-plugin',
  'birdcoder-flutter-app',
  'birdcoder-harmonyos',
  'birdcoder-html-web',
  'birdcoder-ios-app',
  'birdcoder-knowledge-article',
  'birdcoder-lesson-plan',
  'birdcoder-meeting-notes',
  'birdcoder-miniprogram',
  'birdcoder-ppt-design',
  'birdcoder-product-ppt',
  'birdcoder-react-web',
  'birdcoder-skill-dev',
  'birdcoder-uniapp',
  'birdcoder-unity-app',
  'birdcoder-vue-web',
  'birdcoder-web-dev',
  'birdcoder-workbuddy-app',
  'birdcoder-workbuddy-plugin',
  'multimodal-generations',
] as const

function listFiles(root: string, current = root): string[] {
  const files: string[] = []
  for (const entry of readdirSync(current, { withFileTypes: true })) {
    const absolute = join(current, entry.name)
    if (entry.isDirectory()) files.push(...listFiles(root, absolute))
    else if (entry.isFile()) files.push(relative(root, absolute).split(sep).join('/'))
  }
  return files.sort()
}

function sha256(file: string): string {
  return createHash('sha256').update(readFileSync(file)).digest('hex')
}

describe('dsh-sdkwork-builtin-skills', () => {
  it('registers every shipped scene skill at the bundled rank', async () => {
    const ctx = new Context()
    await ctx.plugin(SkillRegistry)
    const fiber = ctx.plugin(BuiltinSkills)
    await fiber

    const skills = await ctx.skills.list()
    expect(skills.map(skill => skill.name)).toEqual([...SHIPPED_SKILLS])
    for (const skill of skills) {
      expect(skill.source).toBe('bundled')
      expect(skill.provider).toBe(BuiltinSkills.PROVIDER_NAME)
      expect(skill.invocation).toEqual({ modelInvocable: true, userInvocable: true })
      // The absolute instruction path is what `skills/list` forwards for the
      // composer's reference preview, so it is part of the shipped contract.
      expect(skill.path).toBe(join(BuiltinSkills.BUNDLED_SKILLS_DIR, skill.name, 'SKILL.md'))
      expect(skill.resourceBase).toEqual({
        kind: 'directory',
        path: join(BuiltinSkills.BUNDLED_SKILLS_DIR, skill.name),
      })
      expect(skill.description.length).toBeGreaterThan(0)
    }

    await fiber.dispose()
    expect(await ctx.skills.list()).toEqual([])
  })

  it('loads a packaged body through the registry', async () => {
    const ctx = new Context()
    await ctx.plugin(SkillRegistry)
    const fiber = ctx.plugin(BuiltinSkills)
    await fiber

    const loaded = await ctx.skills.get('multimodal-generations')
    expect(loaded?.content).toContain('# Multimodal Generations')
    expect(loaded?.path).toBe(join(BuiltinSkills.BUNDLED_SKILLS_DIR, 'multimodal-generations', 'SKILL.md'))

    await fiber.dispose()
  })

  it('keeps app-authored packaged bodies identical to their .agents/skills sources', async () => {
    await Promise.all(SHIPPED_SKILLS.filter(name => !BOUND_SKILLS.has(name)).map(async (name) => {
      const shipped = await readFile(new URL(`assets/skills/${name}/SKILL.md`, PACKAGE_ROOT), 'utf8')
      const authoring = await readFile(new URL(`${name}/SKILL.md`, AUTHORING_SKILLS_DIR), 'utf8')
      expect(shipped, `${name} drifted from .agents/skills`).toBe(authoring)
    }))
  }, 20_000)

  it('packages multimodal-generations as the default aggregate without decomposed variants', () => {
    expect(SHIPPED_SKILLS).toContain('multimodal-generations')
    for (const name of ['image-generation', 'image-editing', 'video-generation']) {
      expect(SHIPPED_SKILLS).not.toContain(name)
    }
    const defaults = BUILTIN_LOCK.bindings.filter(binding => binding.default).map(binding => binding.name)
    expect(defaults).toContain('multimodal-generations')
    for (const name of SHIPPED_SKILLS) {
      if (BOUND_SKILLS.has(name)) continue
      expect(defaults).not.toContain(name)
    }
  })

  it('routes every multimodal request through one skill and loads modality guidance on demand', async () => {
    const ctx = new Context()
    await ctx.plugin(SkillRegistry)
    const fiber = ctx.plugin(BuiltinSkills)
    await fiber
    try {
      const loaded = await ctx.skills.get('multimodal-generations')
      expect(loaded?.content).toContain('references/audio.md')
      const prefix = loaded?.resourceBase?.kind === 'directory' ? loaded.resourceBase.path : ''
      expect(await readFile(join(prefix, 'SKILL.md'), 'utf8')).toContain('references/poster.md')
      const poster = await readFile(join(prefix, 'references/poster.md'), 'utf8')
      expect(poster).toContain('image.edit')
      expect(poster).toContain('CTA')
      expect(poster).toContain('layout spec')
      expect(poster).toContain('copy per block')
      expect(poster).toContain('text may be unreliable')
      const image = await readFile(join(prefix, 'references/image.md'), 'utf8')
      expect(image).toContain('`poster.md`')
      expect(image).toContain('specification text')
      const video = await readFile(join(prefix, 'references/video.md'), 'utf8')
      expect(video).toContain('video/short-video.md')
      expect(video).toContain('assembled edit')
      const audio = await readFile(join(prefix, 'references/audio.md'), 'utf8')
      expect(audio).toContain('voice/settings')
      expect(audio).toContain('one source per effect')
      expect(await ctx.skills.get('birdcoder-tts')).toBeUndefined()
      expect(await ctx.skills.get('birdcoder-marketing-poster')).toBeUndefined()
    } finally {
      await fiber.dispose()
    }
  })

  it('keeps every domain-builtin snapshot traceable to its source bytes', () => {
    expect(BUILTIN_LOCK.schemaVersion).toBe(1)
    expect(BUILTIN_LOCK.kind).toBe('sdkwork.app-builtin-skills')
    for (const binding of BUILTIN_LOCK.bindings) {
      expect(SHIPPED_SKILLS.includes(binding.name as typeof SHIPPED_SKILLS[number])).toBe(binding.default)
      const snapshotRoot = join(PACKAGE_ROOT_PATH, binding.snapshotPath)
      const actualPaths = listFiles(snapshotRoot)
      expect(actualPaths).toEqual(binding.files.map(file => file.path))
      for (const file of binding.files) {
        expect(sha256(join(snapshotRoot, file.path)), `${binding.name}/${file.path}`).toBe(file.sha256)
      }
      const digest = createHash('sha256')
        .update(binding.files.map(file => `${file.sha256}  ${file.path}\n`).join(''))
        .digest('hex')
      expect(digest, `${binding.name} digest`).toBe(binding.digest)

      const sourceRoot = resolve(PACKAGE_ROOT_PATH, '../../../../', binding.source.repository, binding.source.path)
      if (!existsSync(sourceRoot)) continue
      expect(listFiles(sourceRoot), `${binding.name} source files`).toEqual(actualPaths)
      for (const file of binding.files) {
        expect(sha256(join(sourceRoot, file.path)), `${binding.name}/${file.path} source drift`).toBe(file.sha256)
      }
    }
  })

  it('bounds domain built-ins to their locked defaults and keeps default inclusion explicit', () => {
    for (const binding of BUILTIN_LOCK.bindings) {
      expect(typeof binding.default).toBe('boolean')
      expect(binding.source.repository.length).toBeGreaterThan(0)
      expect(binding.source.path.startsWith('skills/')).toBe(true)
      expect(binding.snapshotPath.startsWith('assets/skills/')).toBe(true)
      expect(binding.files.length).toBeGreaterThan(0)
    }
  })
})
