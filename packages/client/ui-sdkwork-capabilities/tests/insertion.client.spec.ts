import { describe, expect, it } from 'vitest'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import { mcpInsertion, skillInsertion } from '../src/client/insertion.ts'
import { zh } from '../src/client/locales.ts'

const t = makeTranslate(zh)

describe('skill insertion', () => {
  it('inserts the slash gesture the Host expands', () => {
    expect(skillInsertion('code-review')).toBe('/code-review ')
  })
})

describe('MCP insertion', () => {
  it('names the server and the tool prefix it exposes', () => {
    expect(mcpInsertion('github', t)).toBe('请使用 MCP 服务器「github」的工具（mcp__github__）来完成这条输入。\n')
  })
})
