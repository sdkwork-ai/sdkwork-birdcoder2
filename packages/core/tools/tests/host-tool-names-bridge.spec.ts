/**
 * The SDKWork MCP connector reads Host tool names without materializing
 * schemas. It is a downstream consumer of the public ToolsService surface, so
 * this real-Host regression pins the current `getAll(scope)` contract after
 * the scoped-registry refactor removed `view()`.
 */
import { onTestFinished, describe, expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { createScope, type Scope } from '@deepseek-ai/dsh-scope'
import PersistedSessionDataService from '@deepseek-ai/dsh-session-data-persisted'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import ToolRuntime from '@deepseek-ai/dsh-tools'
import type { ToolDefinition } from '@deepseek-ai/dsh-tools'
import * as NativeToolRegistry from '@deepseek-ai/dsh-tool-registry-native'

/** The bridge's runtime exports, loaded from the connector plugin source. */
interface HostToolNameBridge {
  supportsHostToolNames(tools: unknown): boolean
  readHostToolNames(tools: unknown): string[]
  readHostRestrictionNames(tools: unknown, agent: unknown): {
    visible: string[]
    known: string[]
    restrictable: string[]
  }
}

/** One minimal tool definition; the bridge reads names only. */
function tool(name: string): ToolDefinition {
  return {
    name,
    description: `tool ${name}`,
    parameters: { type: 'object', properties: {} },
    output: {
      schema: { type: 'string' },
      render: (_args, value) => [{ type: 'text', text: value as string }],
    },
    execute: (): Promise<string> => Promise.resolve(`ran:${name}`),
  }
}

/** Import the connector's plain-JS adapter without a static type dependency on the plugin. */
async function loadBridge(): Promise<HostToolNameBridge> {
  const url = new URL('../../../../plugins/sdkwork-mcp-connector/src/host-tool-names.js', import.meta.url).href
  return await import(url) as HostToolNameBridge
}

describe('SDKWork MCP connector host tool-name bridge', () => {
  it('reads getAll(scope) names and keeps a restricted inherited name restrictable', async () => {
    const bridge = await loadBridge()
    const ctx = new Context()
    onTestFinished(() => ctx.fiber.dispose())
    await ctx.plugin(PersistedSessionDataService)
    await ctx.plugin(SessionProjectionRegistry)
    await ctx.plugin(SystemPrompt, {})
    await ctx.plugin(ToolRuntime)
    await ctx.plugin(NativeToolRegistry)

    const key = { id: 'mcp-bridge-agent' } as unknown as Agent
    let scope!: Scope
    await ctx.plugin(Object.assign((inner: Context) => {
      scope = createScope(inner, key)
    }, { inject: ['tools', 'systemPrompt'] }))

    ctx.tools.register(tool('mcp__alpha__search'))
    ctx.tools.register(tool('mcp__alpha__write'))
    ctx.tools.register(tool('plain'))
    scope.ctx.tools.restrict({ deny: ['mcp__alpha__write'] })

    expect(bridge.supportsHostToolNames(ctx.tools)).toBe(true)
    expect(bridge.readHostToolNames(ctx.tools)).toEqual([
      'mcp__alpha__search',
      'mcp__alpha__write',
      'plain',
    ])
    expect(bridge.readHostRestrictionNames(ctx.tools, key)).toEqual({
      visible: ['mcp__alpha__search', 'plain'],
      known: ['mcp__alpha__search', 'mcp__alpha__write', 'plain'],
      restrictable: ['mcp__alpha__search', 'mcp__alpha__write', 'plain'],
    })
  })
})
