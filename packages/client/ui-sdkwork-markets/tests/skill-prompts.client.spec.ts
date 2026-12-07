// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { skillTryPrompt } from '../src/client/skillPrompts.ts'

/** The test translate seat: keys are rendered verbatim with placeholders filled. */
const t = (key: string): string => ({
  'prompt.skills.try': '请使用技能「{name}」（/{key}）完成下面这件事：',
  'prompt.skills.try.nameless': '请使用技能「{name}」完成下面这件事：',
} as Record<string, string>)[key] ?? key

describe('skillTryPrompt', () => {
  it('names the skill by its slash token and its catalog name', () => {
    const prompt = skillTryPrompt(t, { name: 'AI 开工前全自动自检技能', skillKey: 'preflight-no-false-start' })
    // The slash token is what the Host's pre-step boundary resolves; the name
    // is what the reader recognizes in the conversation.
    expect(prompt).toContain('/preflight-no-false-start')
    expect(prompt).toContain('AI 开工前全自动自检技能')
  })

  it('falls back to the name-only wording when the record has no key', () => {
    const prompt = skillTryPrompt(t, { name: 'Cloud-only skill', skillKey: '' })
    // A record with no key has no token to resolve; the prompt must still be a
    // real request rather than a fabricated `/` that would do nothing.
    expect(prompt).toBe('请使用技能「Cloud-only skill」完成下面这件事：')
    expect(prompt).not.toContain('（/')
  })

  it('treats a whitespace-only key as absent', () => {
    expect(skillTryPrompt(t, { name: 'Padded', skillKey: '   ' })).toBe('请使用技能「Padded」完成下面这件事：')
  })

  it('leaves no unresolved placeholder behind', () => {
    const prompt = skillTryPrompt(t, { name: 'Alpha', skillKey: 'alpha' })
    expect(prompt).not.toContain('{name}')
    expect(prompt).not.toContain('{key}')
  })
})
