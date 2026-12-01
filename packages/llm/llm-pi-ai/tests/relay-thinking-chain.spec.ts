import { describe, expect, it, vi } from 'vitest'
import type { Api, Model, OpenAICompletionsCompat } from '@earendil-works/pi-ai'
import { getSupportedThinkingLevels } from '../src/models.ts'
import { resolveProfiles } from '../src/config.ts'
import { capturePayload, VENDOR_CONTRACTS } from './relay-vendor-contract.ts'

const KEY_ENV = 'PI_RELAY_THINKING_KEY'
vi.stubEnv(KEY_ENV, 'test-key')

/**
 * The reasoning levels a Settings/Model-picker surface renders for a model,
 * which is exactly what `getSupportedThinkingLevels` answers.
 */
function offeredLevels(model: Model<Api>): string[] {
  return [...getSupportedThinkingLevels(model)]
}

/** One model per vendor on the BirdCoder OpenAI face. */
function openAiFaceByVendor(): Map<string, Model<Api>> {
  const models = resolveProfiles({
    birdcoder: { api: 'openai-completions', apiKeyEnv: KEY_ENV },
  }).get('birdcoder')?.piProvider?.getModels() ?? []
  const byVendor = new Map<string, Model<Api>>()
  for (const model of models) {
    const vendor = model.id.slice(0, model.id.indexOf('/'))
    if (!byVendor.has(vendor)) byVendor.set(vendor, model)
  }
  return byVendor
}

describe('a level the picker offers always travels to the vendor', () => {
  it('offers at least one thinking level for every reasoning model the seed carries', () => {
    for (const [vendor, model] of openAiFaceByVendor()) {
      if (!model.reasoning) {
        // A non-reasoning model offers "off" alone, and its request carries no switch.
        expect(`${vendor}:${JSON.stringify(offeredLevels(model))}`).toBe(`${vendor}:["off"]`)
        continue
      }
      const levels = offeredLevels(model).filter(level => level !== 'off')
      expect(`${vendor}:${levels.length > 0}`).toBe(`${vendor}:true`)
      // Every offered level must have a wire spelling; otherwise the picker
      // shows a choice the request cannot express.
      for (const level of levels) {
        const wire = model.thinkingLevelMap?.[level as keyof typeof model.thinkingLevelMap]
        expect(`${vendor}/${level}:${typeof wire}`).toBe(`${vendor}/${level}:string`)
      }
    }
  })

  it.each(Object.entries(VENDOR_CONTRACTS))(
    'sends what the %s picker selected, in that vendor’s own field',
    async (vendor, contract) => {
      const model = openAiFaceByVendor().get(vendor)
      expect(model, `${vendor} is seeded`).toBeDefined()
      if (model!.reasoning !== true) return

      for (const level of offeredLevels(model!).filter(entry => entry !== 'off')) {
        const { body } = await capturePayload(model!, level, 8192)
        switch (contract.thinking) {
          case 'deepseek':
            expect(`${vendor}/${level}:${JSON.stringify(body['thinking'])}`).toBe(`${vendor}/${level}:{"type":"enabled"}`)
            break
          case 'qwen':
            expect(`${vendor}/${level}:${String(body['enable_thinking'])}`).toBe(`${vendor}/${level}:true`)
            break
          case 'moonshot-thinking':
            expect(`${vendor}/${level}:${typeof body['thinking']}`).toBe(`${vendor}/${level}:string`)
            break
          case 'reasoning-effort':
            expect(`${vendor}/${level}:${typeof body['reasoning_effort']}`).toBe(`${vendor}/${level}:string`)
            break
          default:
            // The vendor publishes no thinking field, so nothing may be sent.
            expect(body).not.toHaveProperty('thinking')
            expect(body).not.toHaveProperty('reasoning')
            expect(body).not.toHaveProperty('enable_thinking')
            break
        }
      }
    },
  )

  it('turns thinking off in the dialect each vendor reads', async () => {
    for (const [vendor, model] of openAiFaceByVendor()) {
      const contract = VENDOR_CONTRACTS[vendor]
      if (contract?.thinking === undefined || model.reasoning !== true) continue
      const levels = offeredLevels(model)
      // "off" is only selectable when the model maps it to a wire value.
      if (!levels.includes('off')) continue
      const { body } = await capturePayload(model, undefined, 8192)
      switch (contract.thinking) {
        case 'deepseek':
          expect(`${vendor}:${JSON.stringify(body['thinking'])}`).toBe(`${vendor}:{"type":"disabled"}`)
          break
        case 'qwen':
          expect(`${vendor}:${String(body['enable_thinking'])}`).toBe(`${vendor}:false`)
          break
        case 'moonshot-thinking':
          expect(body['thinking']).toBe('none')
          break
        case 'reasoning-effort':
          // An OpenAI-style vendor expresses "off" by omitting the effort.
          expect(body).not.toHaveProperty('reasoning_effort')
          break
      }
    }
  })

  it('never offers a level the vendor cannot be told about', () => {
    // A vendor with no published thinking field must not advertise thinking
    // levels, because choosing one would change nothing on the wire.
    const silent = Object.entries(VENDOR_CONTRACTS)
      .filter(([, contract]) => contract.thinking === undefined)
      .map(([vendor]) => vendor)
    for (const vendor of silent) {
      const model = openAiFaceByVendor().get(vendor)
      expect(model, `${vendor} is seeded`).toBeDefined()
      expect(`${vendor}:${model!.reasoning ?? false}`).toBe(`${vendor}:false`)
    }
  })
})

describe('the engine a relay model declares reaches the wire', () => {
  it('honours the configured thinking level for a OpenAI-face relay model', async () => {
    // A profile can name `reasoningEfforts` per model; the wire must carry the
    // mapped spelling, not the raw level id.
    const models = resolveProfiles({
      birdcoder: {
        api: 'openai-completions',
        apiKeyEnv: KEY_ENV,
        modelOverrides: { 'deepseek/deepseek-flash': { reasoningEfforts: { off: null, high: 'high', max: 'ultra' } } },
      },
    }).get('birdcoder')?.piProvider?.getModels() ?? []
    const model = models.find(entry => entry.id === 'deepseek/deepseek-flash')
    expect(model).toBeDefined()
    expect(offeredLevels(model!)).toEqual(['off', 'high', 'max'])
    const { body } = await capturePayload(model!, 'max', 8192)
    // `max` is mapped to the deployment's own spelling.
    expect(body['reasoning_effort']).toBe('ultra')
    expect(body['max_tokens']).toBe(8192)
    expect((model!.compat as OpenAICompletionsCompat | undefined)?.maxTokensField).toBe('max_tokens')
  })
})

/**
 * DeepSeek's thinking-mode tool-call rule.
 *
 * Every assistant message that carries `tool_calls` and is immediately followed
 * by a `role: "tool"` message MUST travel back with a `reasoning_content` key,
 * or the provider answers
 * `400 invalid_request_error: The reasoning_content in the thinking mode must
 * be passed back to the API.`  The relay route must be indistinguishable from
 * the official endpoint on this point — that is the whole reason the relay
 * declares a vendor dialect.
 */
describe('a DeepSeek tool-call replay satisfies the reasoning_content rule', () => {
  function deepseekModel() {
    const models = resolveProfiles({
      birdcoder: { api: 'openai-completions', apiKeyEnv: KEY_ENV },
    }).get('birdcoder')?.piProvider?.getModels() ?? []
    const model = models.find(entry => entry.id === 'deepseek/deepseek-flash')
    expect(model, 'deepseek/deepseek-flash is seeded').toBeDefined()
    return model!
  }

  /** The assistant/tool pair a real agent session replays after a tool call. */
  const toolCallHistory = [
    { role: 'user' as const, content: 'read the file', timestamp: 1 },
    {
      role: 'assistant' as const,
      // A tool call is a content block, which is where pi-ai reads it from.
      content: [
        { type: 'text', text: 'reading' },
        { type: 'toolCall', id: 'call_1', name: 'read', arguments: { path: 'a.ts' } },
      ],
      // pi-ai estimates the remaining context from the last assistant usage.
      usage: { input: 10, output: 5, cacheRead: 0, cacheWrite: 0, totalTokens: 15 },
      timestamp: 2,
    },
    {
      role: 'toolResult' as const,
      toolCallId: 'call_1',
      toolName: 'read',
      isError: false,
      content: [{ type: 'text', text: 'file contents' }],
      timestamp: 3,
    },
  ]

  it('replays reasoning_content on the assistant message that owns the tool call', async () => {
    const captured = await capturePayload(deepseekModel(), 'high', 8192, toolCallHistory)
    const { body } = captured
    expect(captured.error, 'the probe reached the payload stage').toBeUndefined()
    const messages = body['messages'] as Array<Record<string, unknown>>
    expect(Array.isArray(messages), 'the probe produced a message list').toBe(true)

    const toolCallIndex = messages.findIndex(message =>
      message['role'] === 'assistant' && Array.isArray(message['tool_calls']))
    expect(toolCallIndex, 'the tool-calling assistant message survived').toBeGreaterThanOrEqual(0)

    const next = messages[toolCallIndex + 1]
    expect(next?.['role'], 'the tool result still follows its call').toBe('tool')

    // Without this key DeepSeek refuses the whole request with invalid_request_error.
    expect(messages[toolCallIndex]).toHaveProperty('reasoning_content')
    // DeepSeek documents the empty string as the accepted value when the adapter
    // did not retain the original reasoning, so the key's presence is the rule.
    expect(typeof messages[toolCallIndex]!['reasoning_content']).toBe('string')
    // The call itself must still be on the wire: a `tool` message whose id no
    // assistant message declares is rejected just as hard.
    const toolCalls = messages[toolCallIndex]!['tool_calls'] as Array<Record<string, unknown>>
    expect(toolCalls.map(call => call['id'])).toEqual(['call_1'])
  })

  it('keeps the vendor dialect wiring that drives the rule', () => {
    const compat = deepseekModel().compat as OpenAICompletionsCompat | undefined
    expect(compat?.thinkingFormat).toBe('deepseek')
    // The relay must ask pi-ai for the field rather than hoping the vendor tolerates it.
    expect(compat?.requiresReasoningContentOnAssistantMessages).toBe(true)
    // pi-ai only appends `reasoning_content` while `model.reasoning` is true, so a
    // seed that drops the flag silently disables the whole rule.
    expect(deepseekModel().reasoning, 'the seed must declare reasoning').toBe(true)
  })
})
