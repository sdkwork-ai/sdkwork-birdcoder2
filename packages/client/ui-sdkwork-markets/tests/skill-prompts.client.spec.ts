// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import {
  editInstalledSkillPrompt, installedSkillDescription, installedSkillIdentity, resolveRegisteredSkill,
  skillTryDraft,
} from '../src/client/skillPrompts.ts'

/** The test translate seat: keys are rendered verbatim with placeholders filled. */
const t = (key: string): string => ({
  'prompt.skills.try.nameless': '请使用技能「{name}」完成下面这件事：',
} as Record<string, string>)[key] ?? key

describe('skillTryDraft', () => {
  it('drafts the bare slash token the composer renders as the skill', () => {
    const draft = skillTryDraft(t, { name: 'AI 开工前全自动自检技能', skillKey: 'preflight' })
    // The composer's reference rule needs whitespace or the line start before the
    // token and whitespace after it; the trailing space is also where the caret
    // lands, so the reader continues in their own words.
    expect(draft).toBe('/preflight ')
  })

  it('names the installed skill rather than the catalog key', () => {
    // The Host resolves the registered frontmatter name; a catalog key that
    // differs from it would name nothing.
    expect(skillTryDraft(t, { name: 'Alpha', skillKey: 'catalog-alpha' }, { name: 'installed-alpha', userInvocable: true }))
      .toBe('/installed-alpha ')
  })

  it('drops the token for a skill that refuses user invocation', () => {
    // A `/name` the Host does not treat as a gesture would leave a dead chip.
    expect(skillTryDraft(t, { name: 'Alpha', skillKey: 'alpha' }, { name: 'alpha', userInvocable: false }))
      .toBe('请使用技能「Alpha」完成下面这件事：')
  })

  it('drops a token the Host cannot resolve', () => {
    // The composer's rule is broader than the Host's gesture grammar, so a name
    // outside it would draw a reference the send step ignores.
    expect(skillTryDraft(t, { name: 'Alpha', skillKey: 'Alpha_Skill' }, { name: 'Alpha_Skill', userInvocable: true }))
      .toBe('请使用技能「Alpha」完成下面这件事：')
    expect(skillTryDraft(t, { name: 'Alpha', skillKey: 'Alpha' }))
      .toBe('请使用技能「Alpha」完成下面这件事：')
  })

  it('falls back to the name-only wording when the installed file declares no name', () => {
    expect(skillTryDraft(t, { name: 'Alpha', skillKey: 'alpha' }, { name: undefined, userInvocable: true }))
      .toBe('请使用技能「Alpha」完成下面这件事：')
  })

  it('treats a whitespace-only key as absent', () => {
    expect(skillTryDraft(t, { name: 'Padded', skillKey: '   ' })).toBe('请使用技能「Padded」完成下面这件事：')
  })

  it('leaves no unresolved placeholder behind', () => {
    const prose = skillTryDraft(t, { name: 'Alpha', skillKey: '' })
    expect(prose).not.toContain('{name}')
    expect(skillTryDraft(t, { name: 'Alpha', skillKey: 'alpha' })).toBe('/alpha ')
  })
})

describe('installedSkillIdentity', () => {
  it('reads the registered name and the invocation flag', () => {
    const identity = installedSkillIdentity('---\nname: self-improvement\ndescription: d\n---\n\n# Body\n')
    expect(identity).toEqual({ name: 'self-improvement', userInvocable: true })
  })

  it('reads a quoted name and the legacy invocation spelling', () => {
    const identity = installedSkillIdentity('---\nname: "preflight"\nuserInvocable: false\n---\n')
    // The Host's own default is user-invocable; only an explicit false removes it.
    expect(identity).toEqual({ name: 'preflight', userInvocable: false })
  })

  it('keeps a document without frontmatter nameless and invocable', () => {
    expect(installedSkillIdentity('# Just a body\n')).toEqual({ name: undefined, userInvocable: true })
    expect(installedSkillIdentity('---\nname:\n---\n')).toEqual({ name: undefined, userInvocable: true })
  })
})

describe('resolveRegisteredSkill', () => {
  const catalog = [
    { name: 'alpha-installed', userInvocable: true },
    { name: 'model-only', userInvocable: false },
  ]

  it('returns the catalog identity the composer can offer', () => {
    expect(resolveRegisteredSkill(
      catalog,
      { name: 'Alpha', skillKey: 'alpha' },
      { name: 'alpha-installed', userInvocable: true },
    )).toEqual({ name: 'alpha-installed', userInvocable: true })
  })

  it('rejects a skill the live catalog omits or marks non-user-invocable', () => {
    expect(resolveRegisteredSkill(
      catalog,
      { name: 'Alpha', skillKey: 'alpha' },
      { name: 'not-registered', userInvocable: true },
    )).toBeUndefined()
    expect(resolveRegisteredSkill(
      catalog,
      { name: 'Model only', skillKey: 'model-only' },
      { name: 'model-only', userInvocable: true },
    )).toBeUndefined()
  })

  it('trusts the live catalog policy over a stale installed-file flag', () => {
    expect(resolveRegisteredSkill(
      catalog,
      { name: 'Alpha', skillKey: 'alpha' },
      { name: 'alpha-installed', userInvocable: false },
    )).toEqual({ name: 'alpha-installed', userInvocable: true })
  })

  it('matches the market key only when no installed identity was read', () => {
    expect(resolveRegisteredSkill(
      [{ name: 'alpha', userInvocable: true }],
      { name: 'Alpha', skillKey: 'alpha' },
    )).toEqual({ name: 'alpha', userInvocable: true })
    expect(resolveRegisteredSkill(
      [{ name: 'alpha', userInvocable: true }],
      { name: 'Alpha', skillKey: 'alpha' },
      { name: undefined, userInvocable: true },
    )).toBeUndefined()
  })
})

describe('installedSkillDescription', () => {
  it('reads the description an installed SKILL.md carries', () => {
    expect(installedSkillDescription('---\nname: demo\ndescription: 用户自定义技能\n---\n# Body\n'))
      .toBe('用户自定义技能')
    expect(installedSkillDescription('# Body without frontmatter\n')).toBeUndefined()
    expect(installedSkillDescription('---\nname: demo\ndescription:\n---\n')).toBeUndefined()
  })
})

describe('editInstalledSkillPrompt', () => {
  it('names the installed skill and its directory for the editing conversation', () => {
    const prompt = editInstalledSkillPrompt(
      key => key === 'prompt.skills.edit'
        ? 'Help me edit the installed skill "{name}". Its directory is {directory}.'
        : key,
      { name: '中国邮政', directory: 'D:\\skills\\local--soe-china-post' },
    )
    expect(prompt).toBe(
      'Help me edit the installed skill "中国邮政". Its directory is D:\\skills\\local--soe-china-post.',
    )
    expect(prompt).not.toContain('{name}')
    expect(prompt).not.toContain('{directory}')
  })
})
