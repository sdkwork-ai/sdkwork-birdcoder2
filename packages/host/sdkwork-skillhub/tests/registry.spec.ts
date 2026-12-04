import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { SkillhubSkillRegistry, isSkillName, parseSkillFrontmatter } from '../src/registry.ts'
import type { SkillhubInstalledSkill } from '../src/shared.ts'

const roots: string[] = []

afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true })
})

function installed(id: string, directory: string, enabled: boolean): SkillhubInstalledSkill {
  return { id, namespace: 'demo', slug: id, packageKey: `skillhub.demo/${id}`, version: '1.0.0', enabled, directory, files: 1, bytes: 1, installedAt: '' }
}

async function skillDirectory(root: string, id: string, manifest: string): Promise<string> {
  const directory = join(root, id)
  await mkdir(directory, { recursive: true })
  await writeFile(join(directory, 'SKILL.md'), manifest, 'utf8')
  return directory
}

const VALID = '---\nname: demo-skill\ndescription: Helps with demos\nwhenToUse: When a demo is needed\n---\n\n# body\n'

describe('parseSkillFrontmatter', () => {
  it('reads the registry fields and the invocation flags', () => {
    expect(parseSkillFrontmatter(VALID)).toEqual({
      name: 'demo-skill',
      description: 'Helps with demos',
      whenToUse: 'When a demo is needed',
      modelInvocable: true,
      userInvocable: true,
    })
    const disabled = parseSkillFrontmatter('---\nname: demo-skill\ndescription: d\ndisable-model-invocation: true\nuser-invocable: "no"\n---\n')
    expect(disabled).toMatchObject({ modelInvocable: false, userInvocable: false })
  })

  it('rejects a name the registry would refuse and a missing description', () => {
    expect(parseSkillFrontmatter('---\nname: Demo Skill\ndescription: d\n---\n')).toBeUndefined()
    expect(parseSkillFrontmatter('---\nname: demo-skill\n---\n')).toBeUndefined()
    expect(parseSkillFrontmatter('# no frontmatter')).toBeUndefined()
    expect(isSkillName('demo-skill')).toBe(true)
    expect(isSkillName('demo--skill')).toBe(false)
  })
})

describe('SkillhubSkillRegistry', () => {
  it('registers enabled installs and withdraws them when disabled or removed', async () => {
    const root = await mkdtemp(join(tmpdir(), 'skillhub-registry-'))
    roots.push(root)
    const enabledDirectory = await skillDirectory(root, 'demo--one', VALID)
    const disabledDirectory = await skillDirectory(root, 'demo--two', VALID)
    const register = vi.fn<(...args: unknown[]) => () => void>(() => vi.fn())
    const registry = new SkillhubSkillRegistry({ register })
    const summary = await registry.sync([
      installed('demo--one', enabledDirectory, true),
      installed('demo--two', disabledDirectory, false),
    ])
    expect(summary.registered).toEqual(['demo-skill'])
    expect(summary.skipped).toEqual([])
    expect(register).toHaveBeenCalledTimes(1)
    expect(register.mock.calls[0]![0]).toMatchObject({
      name: 'demo-skill',
      description: 'Helps with demos',
      whenToUse: 'When a demo is needed',
      source: 'skillhub',
      provider: 'skillhub',
      // The Skills settings page opens this path in the right-hand resource
      // pane, so it must be the directory the installer manages.
      path: enabledDirectory,
      resourceBase: { kind: 'directory', path: enabledDirectory },
      content: VALID,
    })
    const dispose = register.mock.results[0]!.value as ReturnType<typeof vi.fn>
    expect(dispose).not.toHaveBeenCalled()

    // Disabling the only enabled skill withdraws its registration; an unchanged
    // sync is a no-op.
    await registry.sync([installed('demo--one', enabledDirectory, false)])
    expect(dispose).toHaveBeenCalledTimes(1)
    await registry.sync([installed('demo--one', enabledDirectory, false)])
    expect(register).toHaveBeenCalledTimes(1)
  })

  it('skips an install whose SKILL.md the registry would reject', async () => {
    const root = await mkdtemp(join(tmpdir(), 'skillhub-registry-'))
    roots.push(root)
    const directory = await skillDirectory(root, 'demo--broken', '---\nname: Not A Name\ndescription: d\n---\n')
    const register = vi.fn<(...args: unknown[]) => () => void>(() => vi.fn())
    const registry = new SkillhubSkillRegistry({ register })
    const summary = await registry.sync([installed('demo--broken', directory, true)])
    expect(summary).toEqual({ registered: [], skipped: ['demo--broken'] })
    expect(register).not.toHaveBeenCalled()
  })
})
