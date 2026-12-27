import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import LlmRuntime, { createUserMessage, type ReasoningEffortId } from '@deepseek-ai/dsh-llm'
import type { StreamChunk } from '@deepseek-ai/dsh-llm'
import { liveConfig } from '../../../settings/settings/tests/live-config.ts'
const configurations = new WeakMap<Context, Awaited<ReturnType<typeof liveConfig>>>()
import * as LlmPiAi from '@deepseek-ai/dsh-llm-pi-ai'
import { PiAiAdapter } from '@deepseek-ai/dsh-llm-pi-ai'
import type { ContextFormed } from '@deepseek-ai/dsh-llm'
import { getAllBuiltinModels, getBuiltinModels, getBuiltinProviders } from '@earendil-works/pi-ai/providers/all'
import { AssistantMessageEventStream } from '@earendil-works/pi-ai/utils/event-stream'
import { normalizeContext } from '@earendil-works/pi-ai/utils/transcript'
import type { Api, Model, OpenAICompletionsCompat, Provider } from '@earendil-works/pi-ai'
import { catalogModels, catalogProvider, catalogProviderIds } from '../src/catalog.ts'
import { resolveProfiles } from '../src/config.ts'
import { createModels, createProvider, getSupportedThinkingLevels } from '../src/models.ts'
import { buildProvider, supportedProtocols } from '../src/provider.ts'
import { RELAY_MODEL_CATALOG_VERSION, RELAY_MODEL_PRESETS } from '../src/relay-models.generated.ts'
import { relayVendorDialect } from '../src/relay.ts'
import { assemble } from './assemble.ts'
import { memoryAuth } from './auth-double.ts'
import { closeMockServers, mockServer, anthropicTextEvents, textEvents } from './mock-server.ts'

declare module '@deepseek-ai/dsh-llm/types' {
  interface MessageSourceMap {
    'test': { kind: 'test' } & ContextFormed
  }
}

// Routes name their credential by reference; the value lives in the
// environment, which is the layer the adapter falls back to without a
// mounted credentials seam.
const KEY_ENV = 'PI_TEST_KEY'

beforeEach(() => {
  vi.stubEnv(KEY_ENV, 'test-key')
})

afterEach(async () => {
  vi.unstubAllEnvs()
  await closeMockServers()
})

/** The dormant composition with Loader-managed live Config. */
async function bootWithSettings(config: LlmPiAi.Options): Promise<Context> {
  const ctx = new Context()
  await ctx.plugin(LlmRuntime)
  configurations.set(ctx, await liveConfig(ctx, LlmPiAi, config))
  return ctx
}

/** A complete hand-declared route: nothing about it exists in pi-ai's catalog. */
function gateway(baseURL: string, overrides: Record<string, unknown> = {}): LlmPiAi.Options {
  return {
    providers: {
      'acme-gateway': {
        apiKeyEnv: KEY_ENV,
        displayName: 'Acme Gateway',
        api: 'openai-completions',
        baseURL,
        models: [{ id: 'acme-large', name: 'Acme Large', contextWindow: 65_536, maxTokens: 4096 }],
        ...overrides,
      },
    },
  }
}

async function harness(config: LlmPiAi.Options): Promise<Context> {
  const ctx = new Context()
  await ctx.plugin(LlmRuntime)
  await ctx.plugin(LlmPiAi, config)
  return ctx
}

describe('hand-declared providers', () => {
  it('serves a route pi-ai has never heard of from its own declaration', async () => {
    const server = await mockServer([{ events: textEvents }])
    const ctx = await harness(gateway(`${server.url}/v1`))

    const result = await assemble(ctx, {
      provider: 'acme-gateway',
      model: 'acme-large',
      messages: [createUserMessage({
        content: [{ type: 'text', text: 'hi' }],
        source: { kind: 'test' },
      })],
    })

    expect(result.message.content).toEqual([{ type: 'text', text: 'hello' }])
    expect(result.finish).toEqual({ kind: 'stop' })
    expect(server.paths).toEqual(['/v1/chat/completions'])
    // The reference resolved through the environment and reached the wire.
    expect(server.headers[0]?.authorization).toBe('Bearer test-key')
  })

  it('lists and resolves the declared models rather than a catalog', async () => {
    const server = await mockServer([])
    const ctx = await harness(gateway(`${server.url}/v1`))

    expect(await ctx.llm.listModels('acme-gateway')).toEqual([
      { provider: 'acme-gateway', id: 'acme-large', name: 'Acme Large', inputModalities: ['text'] },
    ])
    const info = await ctx.llm.resolveModelInfo('acme-gateway', 'acme-large')
    expect(info).toMatchObject({
      provider: 'acme-gateway',
      id: 'acme-large',
      name: 'Acme Large',
      context: { contextWindow: 65_536 },
      defaultMaxTokens: 4096,
    })
  })

  it('offers no reasoning control it could not honour', async () => {
    const server = await mockServer([])
    const ctx = await harness(gateway(`${server.url}/v1`))

    // pi-ai reports a model with no reasoning metadata as supporting the single
    // level `off`, but `off` is translated to *omitting* the reasoning option —
    // byte-for-byte the same request as naming no effort — so a provider whose
    // own default is to think would keep thinking with `off` selected. The
    // capability is reported unavailable instead of offering that control.
    expect((await ctx.llm.resolveModelInfo('acme-gateway', 'acme-large')).reasoning).toBeUndefined()

    // A catalog route is unaffected: its models carry the metadata that makes
    // `off` actually disable thinking.
    const withCatalog = await harness({ providers: { deepseek: { baseURL: server.url } } })
    const [catalogModel] = getBuiltinModels('deepseek')
    if (catalogModel === undefined) throw new Error('the installed catalog ships no deepseek model')
    expect((await withCatalog.llm.resolveModelInfo('deepseek', catalogModel.id)).reasoning?.efforts.map(e => e.id))
      .toContain('off')
  })

  it('joins the configurable-provider directory so a settings surface can reach it', async () => {
    const server = await mockServer([])
    const ctx = await harness(gateway(`${server.url}/v1`))
    const directory = ctx.llm.listConfigurableProviders()

    expect(directory).toContainEqual({
      provider: 'acme-gateway',
      displayName: 'Acme Gateway',
      settingsNs: 'llm-pi-ai',
      settingsPath: ['providers', 'acme-gateway'],
      // Nothing in the installed catalog answers for this route, which is what
      // configuration surfaces mark as a route this deployment declared.
      declared: true,
    })
    // Membership of the catalog, not of the settings document: a shipped
    // provider carries a stored profile the moment anyone corrects it.
    expect(directory.filter(entry => entry.declared).map(entry => entry.provider))
      .toEqual(['acme-gateway'])
    expect(directory.find(entry => entry.provider === 'deepseek')?.declared).toBe(false)
  })

  it('sizes a model the catalog cannot describe from the route\u2019s own fallbacks', () => {
    const resolved = resolveProfiles({
      'acme-gateway': {
        api: 'openai-completions',
        baseURL: 'https://acme.test',
        // A listing endpoint that discloses nothing but ids still yields a
        // serviceable route.
        models: [{ id: 'bare' }, { id: 'sized', contextWindow: 8192, maxTokens: 512 }],
      },
      'tuned-gateway': {
        api: 'openai-completions',
        baseURL: 'https://tuned.test',
        defaultContextWindow: 4096,
        defaultMaxTokens: 256,
        models: [{ id: 'bare' }],
      },
    })
    const modelsOf = (route: string): readonly { id: string; contextWindow: number; maxTokens: number }[] =>
      resolved.get(route)?.piProvider?.getModels() ?? []

    expect(modelsOf('acme-gateway')).toMatchObject([
      { id: 'bare', contextWindow: 1_000_000, maxTokens: 128_000 },
      { id: 'sized', contextWindow: 8192, maxTokens: 512 },
    ])
    // The fallback is a guess, so a deployment whose gateway serves smaller
    // models corrects it once for the whole route.
    expect(modelsOf('tuned-gateway')).toMatchObject([{ id: 'bare', contextWindow: 4096, maxTokens: 256 }])
    // Only an explicitly configured cap is a request default; a fallback is
    // the model's capability and stops there.
    expect(resolved.get('acme-gateway')?.configuredMaxTokens.get('bare')).toBeUndefined()
    expect(resolved.get('acme-gateway')?.configuredMaxTokens.get('sized')).toBe(512)
  })

  it('takes a model’s declared modalities, then the catalog’s, then the route’s', () => {
    const vision = getBuiltinModels('anthropic').find(model => model.input.includes('image'))
    if (vision === undefined) throw new Error('the installed catalog ships no anthropic vision model')
    const resolved = resolveProfiles({
      'acme-gateway': {
        api: 'openai-completions',
        baseURL: 'https://acme.test',
        // One route, two modality sets: the entry field is what says so.
        models: [{ id: 'bare' }, { id: 'seeing', input: ['text', 'image'] }, { id: 'deaf', input: ['text'] }],
      },
      'seeing-gateway': {
        api: 'openai-completions',
        baseURL: 'https://seeing.test',
        // A gateway whose undescribed models all take images says so once
        // rather than on every entry; an entry still outranks it.
        defaultInput: ['text', 'image'],
        models: [{ id: 'bare' }, { id: 'deaf', input: ['text'] }],
      },
      // The route value is a fallback, never an override: a catalog model
      // keeps what the catalog records even under a narrower route default,
      // exactly as it keeps its own contextWindow.
      'anthropic': { defaultInput: ['text'] },
    })
    const inputOf = (route: string, id: string): readonly string[] | undefined =>
      resolved.get(route)?.piProvider?.getModels().find(model => model.id === id)?.input

    expect(inputOf('acme-gateway', 'bare')).toEqual(['text'])
    expect(inputOf('acme-gateway', 'seeing')).toEqual(['text', 'image'])
    expect(inputOf('acme-gateway', 'deaf')).toEqual(['text'])
    expect(inputOf('seeing-gateway', 'bare')).toEqual(['text', 'image'])
    expect(inputOf('seeing-gateway', 'deaf')).toEqual(['text'])
    expect(inputOf('anthropic', vision.id)).toEqual(vision.input)
  })

  it('carries a written modality declaration all the way to the seam’s model metadata', async () => {
    // The resolver-level cases above cannot see a break between the settings
    // document and `LlmModelInfo`, so each rung is asserted once more through
    // a written section, the plugin's own registration, and `ctx.llm`.
    const ctx = await bootWithSettings({})
    await configurations.get(ctx)!.update({
      providers: {
        'acme-gateway': {
          api: 'openai-completions',
          baseURL: 'https://acme.test/v1',
          models: [{ id: 'bare' }, { id: 'seeing', input: ['text', 'image'] }],
        },
        'vision-gateway': {
          api: 'openai-completions',
          baseURL: 'https://vision.test/v1',
          defaultInput: ['text', 'image'],
          models: [{ id: 'bare' }, { id: 'deaf', input: ['text'] }],
        },
        'anthropic': { defaultInput: ['text'] },
      },
    })

    const listed = async (provider: string): Promise<Record<string, readonly string[] | undefined>> =>
      Object.fromEntries((await ctx.llm.listModels(provider)).map(model => [model.id, model.inputModalities]))

    expect(await listed('acme-gateway')).toEqual({ bare: ['text'], seeing: ['text', 'image'] })
    expect(await listed('vision-gateway')).toEqual({ bare: ['text', 'image'], deaf: ['text'] })
    expect((await ctx.llm.resolveModelInfo('acme-gateway', 'seeing')).inputModalities).toEqual(['text', 'image'])

    // A catalog vision model keeps what the catalog records even under a
    // narrower route default: the route value is a fallback, not an override.
    const vision = getBuiltinModels('anthropic').find(model => model.input.includes('image'))
    if (vision === undefined) throw new Error('the installed catalog ships no anthropic vision model')
    expect((await ctx.llm.resolveModelInfo('anthropic', vision.id)).inputModalities).toEqual(vision.input)
  })

  it('reads an entry’s empty modality list as no answer, and the route’s as unserviceable', () => {
    // Absent and empty are the same request on an entry, exactly as they are
    // for the route's `models` list — which matters because the config schema
    // materializes `[]` for an absent array, so an entry naming a catalog
    // model without declaring modalities must keep the catalog's rather than
    // describe a model that accepts nothing.
    const [catalogModel] = getBuiltinModels('deepseek')
    if (catalogModel === undefined) throw new Error('the installed catalog ships no deepseek model')
    const resolved = resolveProfiles({
      'deepseek': { baseURL: 'https://catalog.test', models: [{ id: catalogModel.id, input: [] }] },
      'acme-gateway': {
        api: 'openai-completions',
        baseURL: 'https://acme.test',
        models: [{ id: 'bare', input: [] }],
      },
    })
    expect(resolved.get('acme-gateway')?.piProvider?.getModels()[0]?.input).toEqual(['text'])
    expect(resolved.get('deepseek')?.piProvider?.getModels()[0]?.input).toEqual(catalogModel.input)

    // Nothing sits below the route value, so its empty list states no answer
    // anything could take, and is refused where it is written.
    expect(() => resolveProfiles({
      'acme-gateway': {
        api: 'openai-completions',
        baseURL: 'https://acme.test',
        defaultInput: [],
        models: [{ id: 'bare' }],
      },
    })).toThrow(/defaultInput must name at least one modality/)
  })

  it('rejects a model the route cannot identify', () => {
    const declare = (model: LlmPiAi.PiAiModelProfile): (() => unknown) =>
      () => resolveProfiles({ 'acme-gateway': { api: 'openai-completions', baseURL: 'https://acme.test', models: [model] } })

    expect(declare({ id: '' })).toThrow(/empty id/)
    expect(() => resolveProfiles({
      'acme-gateway': {
        api: 'openai-completions',
        baseURL: 'https://acme.test',
        models: [{ id: 'dup', contextWindow: 1, maxTokens: 1 }, { id: 'dup', contextWindow: 2, maxTokens: 2 }],
      },
    })).toThrow(/more than once/)
  })

  it('retains duplicate-id diagnostics without offering the ambiguous model after loading', () => {
    const profile = resolveProfiles({
      'acme-gateway': {
        api: 'openai-completions',
        baseURL: 'https://acme.test',
        models: [{ id: 'dup' }, { id: 'valid' }, { id: 'dup' }],
      },
    }, 'deferred').get('acme-gateway')
    expect(profile?.modelErrors.get('dup')).toContain('lists model "dup" more than once')
    expect(profile?.piProvider?.getModels().map(model => model.id)).toEqual(['valid'])
  })

  it('rejects a declaration that names no wire protocol or endpoint', () => {
    expect(() => resolveProfiles({
      'acme-gateway': { baseURL: 'https://acme.test', models: [{ id: 'm', contextWindow: 1, maxTokens: 1 }] },
    })).toThrow(/needs an api/)
    expect(() => resolveProfiles({
      'acme-gateway': { api: 'openai-completions', models: [{ id: 'm', contextWindow: 1, maxTokens: 1 }] },
    })).toThrow(/needs a baseURL/)
  })

  it('retains the missing-api model diagnostic when a stored custom provider cannot be built', () => {
    const profile = resolveProfiles({
      'acme-gateway': { baseURL: 'https://acme.test', models: [{ id: '111' }] },
    }, 'deferred').get('acme-gateway')!
    const failure = 'llm-pi-ai: provider "acme-gateway" model "111" needs an api; '
      + 'the installed catalog does not describe it, so set the route\'s api to the wire protocol its endpoint speaks'

    expect(profile.catalogError).toBe(failure)
    expect(profile.modelErrors.get('111')).toBe(failure)
    expect(profile.piProvider).toBeUndefined()
  })

  it.each(['bedrock-converse-stream', 'google-vertex', 'azure-openai-responses', 'openai-codex-responses'])(
    'refuses %s, whose authentication a profile cannot express',
    (api) => {
      // These need SigV4 credentials and a region, a project plus ADC, provider
      // environment and an api-version, or OAuth — none of which a key, an
      // endpoint, and headers can carry, so a route naming one would be built
      // unable to authenticate.
      expect(supportedProtocols()).not.toContain(api)
      expect(() => buildProvider({ provider: 'acme-gateway', displayName: 'Acme', api, models: [], namesCredential: true }))
        .toThrow(/cannot serve; supported protocols are/)
    },
  )

  it('rejects a protocol this build cannot serve, and a route that names none', () => {
    const spec = { provider: 'acme-gateway', displayName: 'Acme Gateway', models: [], namesCredential: true }
    expect(() => buildProvider({ ...spec, api: 'quantum-telepathy' }))
      .toThrow(/cannot serve; supported protocols are/)
    expect(() => buildProvider(spec)).toThrow(/cannot serve; supported protocols are/)
  })

  it('delegates both stream methods from a static provider', () => {
    const [model] = getBuiltinModels('deepseek')
    if (model === undefined) throw new Error('the installed catalog ships no deepseek model')
    const direct = new AssistantMessageEventStream()
    const simple = new AssistantMessageEventStream()
    const stream = vi.fn(() => direct)
    const streamSimple = vi.fn(() => simple)
    const provider = createProvider({
      id: 'local',
      name: 'Local',
      models: [model],
      auth: { apiKey: { name: 'Local', resolve: () => Promise.resolve({ auth: {}, source: 'Local' }) } },
      api: { stream, streamSimple },
    })
    const context = normalizeContext({ messages: [] })

    expect(provider.stream(model, context)).toBe(direct)
    expect(provider.streamSimple(model, context)).toBe(simple)
    expect(stream).toHaveBeenCalledOnce()
    expect(streamSimple).toHaveBeenCalledOnce()
  })

  it('leaves an unauthenticated route to its protocol rather than inventing a credential', async () => {
    const server = await mockServer([{ events: textEvents }])
    // Naming no credential is the deliberately unauthenticated posture — a
    // named reference that resolved to nothing would have failed with
    // MISSING_CREDENTIAL long before this point. The route resolves as
    // configured and the protocol decides: pi-ai's OpenAI-compatible
    // implementation wants a key or an Authorization header of its own, and
    // says so instead of the harness guessing a placeholder.
    const ctx = await harness({
      providers: {
        'local-llm': {
          api: 'openai-completions',
          baseURL: `${server.url}/v1`,
          models: [{ id: 'qwen3', contextWindow: 32_768, maxTokens: 2048 }],
        },
      },
    })

    const result = await assemble(ctx, { provider: 'local-llm', model: 'qwen3', messages: [] })
    expect(result.finish).toMatchObject({
      kind: 'error',
      failure: { message: 'No API key for provider: local-llm' },
    })
    expect(server.requests).toHaveLength(0)
  })

  it('authenticates an unauthenticated route through a configured header', async () => {
    const server = await mockServer([{ events: textEvents }])
    const ctx = await harness({
      providers: {
        'local-llm': {
          api: 'openai-completions',
          baseURL: `${server.url}/v1`,
          headers: { Authorization: 'Bearer local' },
          models: [{ id: 'qwen3', contextWindow: 32_768, maxTokens: 2048 }],
        },
      },
    })

    const result = await assemble(ctx, { provider: 'local-llm', model: 'qwen3', messages: [] })
    expect(result.finish).toEqual({ kind: 'stop' })
    expect(server.headers[0]?.authorization).toBe('Bearer local')
  })

  it('rejects a capacity that is not a positive integer', () => {
    const declare = (model: LlmPiAi.PiAiModelProfile): (() => unknown) =>
      () => resolveProfiles({ 'acme-gateway': { api: 'openai-completions', baseURL: 'https://acme.test', models: [model] } })

    expect(declare({ id: 'm', contextWindow: 0, maxTokens: 1 })).toThrow(/contextWindow must be a positive integer/)
    expect(declare({ id: 'm', contextWindow: 1.5, maxTokens: 1 })).toThrow(/contextWindow must be a positive integer/)
    expect(declare({ id: 'm', contextWindow: 1, maxTokens: 0 })).toThrow(/maxTokens must be a positive integer/)
    expect(declare({ id: 'm', contextWindow: 1, maxTokens: 1.5 })).toThrow(/maxTokens must be a positive integer/)
  })

  it('names the route key when no displayName is configured', () => {
    const resolved = resolveProfiles({
      'acme-gateway': {
        api: 'openai-completions',
        baseURL: 'https://acme.test',
        models: [{ id: 'm', contextWindow: 1, maxTokens: 1 }],
      },
    })
    expect(resolved.get('acme-gateway')?.displayName).toBe('acme-gateway')
    expect(() => resolveProfiles({ 'acme-gateway': { displayName: '' } })).toThrow(/empty displayName/)
  })
})

describe('catalog routes with per-model configuration', () => {
  it('keeps both Azure protocols under the azure catalog route', () => {
    const provider = resolveProfiles({ azure: {} }).get('azure')?.piProvider
    if (provider === undefined) throw new Error('the installed catalog ships no azure provider')
    const models = provider.getModels()
    const protocols = new Set(models.map(model => model.api))

    expect(provider.id).toBe('azure')
    expect(protocols).toContain('azure-openai-responses')
    expect(protocols).toContain('openai-completions')
    expect(models.every(model => model.provider === 'azure')).toBe(true)
    expect(catalogProvider('azure-openai-responses')).toBeUndefined()
  })

  it('refuses an uncataloged model on the mixed Azure route and names a custom model API', () => {
    expect(() => resolveProfiles({ azure: { models: [{ id: 'private-deployment' }] } }))
      .toThrow('llm-pi-ai: provider "azure" cannot serve model "private-deployment"; the installed catalog does not '
        + 'list it, and this provider\'s models use more than one API protocol, so its protocol cannot be inferred; '
        + 'add the model through a custom model API instead')
  })

  it.each(['azure-openai-responses', 'openai-completions'])(
    'sends Azure %s requests with the configured deployment name',
    async (api) => {
      const events = api === 'openai-completions' ? textEvents : [
        '{"type":"response.created","response":{"id":"resp_azure"}}',
        '{"type":"response.completed","response":{"id":"resp_azure","status":"completed","output":[],"usage":{"input_tokens":3,"output_tokens":1,"total_tokens":4}}}',
      ]
      const server = await mockServer([{ events }])
      const provider = resolveProfiles({ azure: {} }).get('azure')!.piProvider!
      const model = provider.getModels().find(model => model.api === api)!
      const stream = provider.streamSimple(model, normalizeContext({ messages: [] }), {
        apiKey: 'test-key',
        env: {
          AZURE_OPENAI_BASE_URL: server.url,
          AZURE_OPENAI_API_VERSION: 'v1',
          AZURE_OPENAI_DEPLOYMENT_NAME_MAP: `${model.id}=private-deployment`,
        },
      })

      expect(await stream.result()).toMatchObject({ provider: 'azure', stopReason: 'stop' })
      expect(server.requests).toEqual([expect.objectContaining({ model: 'private-deployment' })])
      expect(server.paths).toEqual([api === 'openai-completions' ? '/chat/completions' : '/responses?api-version=v1'])
    },
  )

  it('serves the installed catalog untouched when the profile lists no models', async () => {
    const server = await mockServer([])
    const ctx = await harness({ providers: { deepseek: { baseURL: server.url } } })

    const listed = await ctx.llm.listModels('deepseek')
    expect(listed.map(model => model.id).sort())
      .toEqual(getBuiltinModels('deepseek').map(model => model.id).sort())
  })

  it('overrides one catalog model field and defaults the rest from the catalog', async () => {
    const server = await mockServer([])
    const [catalogModel] = getBuiltinModels('deepseek')
    if (catalogModel === undefined) throw new Error('the installed catalog ships no deepseek model')
    const ctx = await harness({
      providers: {
        deepseek: {
          baseURL: server.url,
          models: [{ id: catalogModel.id, contextWindow: 4096 }],
        },
      },
    })

    const info = await ctx.llm.resolveModelInfo('deepseek', catalogModel.id)
    // The configured field wins and the name still comes from the catalog. The
    // catalog's own output cap is the model's capability, not a cap anyone
    // chose, so it must not arrive as the request default.
    expect(info.context).toEqual({ contextWindow: 4096 })
    expect(info.name).toBe(catalogModel.name)
    expect(info.defaultMaxTokens).toBeUndefined()
    // An explicit list replaces the catalog rather than adding to it.
    expect((await ctx.llm.listModels('deepseek')).map(model => model.id)).toEqual([catalogModel.id])
  })

  it('materializes a request default only from a configured output cap', async () => {
    const server = await mockServer([])
    const [catalogModel] = getBuiltinModels('deepseek')
    if (catalogModel === undefined) throw new Error('the installed catalog ships no deepseek model')
    const ctx = await harness({
      providers: {
        deepseek: {
          baseURL: server.url,
          models: [{ id: catalogModel.id, maxTokens: 4096 }],
        },
      },
    })

    // Configuring the cap is the deployment choosing one, so it becomes the
    // default the seam materializes into requests that name none.
    expect((await ctx.llm.resolveModelInfo('deepseek', catalogModel.id)).defaultMaxTokens).toBe(4096)
  })

  it('adds a model the installed catalog does not describe to a catalog route', async () => {
    const server = await mockServer([{ events: textEvents }])
    const ctx = await harness({
      providers: {
        deepseek: {
          apiKeyEnv: KEY_ENV,
          baseURL: `${server.url}/v1`,
          models: [{ id: 'deepseek-preview', contextWindow: 200_000, maxTokens: 8192 }],
        },
      },
    })

    const result = await assemble(ctx, { provider: 'deepseek', model: 'deepseek-preview', messages: [] })
    expect(result.finish).toEqual({ kind: 'stop' })
    // The catalog route keeps its catalog protocol, so the new model reaches
    // the same endpoint shape the shipped models use.
    expect(server.paths).toEqual(['/v1/chat/completions'])
  })

  it('fails an unconfigured model id before any provider request', async () => {
    const server = await mockServer([])
    const ctx = await harness({
      providers: {
        deepseek: { baseURL: server.url, models: [{ id: 'deepseek-preview', contextWindow: 1, maxTokens: 1 }] },
      },
    })

    const result = await assemble(ctx, { provider: 'deepseek', model: 'not-configured', messages: [] })

    expect(result.finish).toMatchObject({ kind: 'error', failure: { code: 'UNKNOWN_MODEL' } })
    expect(server.requests).toHaveLength(0)
  })

  it('preserves catalog-only model metadata the profile cannot express', () => {
    // Some catalog models carry provider-required request headers; overriding a
    // capacity must not drop them, because configuration has no way to restate
    // them.
    const headered = (getBuiltinModels('nvidia') as { id: string; headers?: unknown }[])
      .find(model => model.headers !== undefined)
    if (headered === undefined) throw new Error('the installed catalog ships no nvidia model with headers')

    const resolved = resolveProfiles({
      nvidia: { models: [{ id: headered.id, contextWindow: 4096 }] },
    })
    const [model] = resolved.get('nvidia')?.piProvider?.getModels() ?? []
    expect(model?.headers).toEqual(headered.headers)
    expect(model?.contextWindow).toBe(4096)
  })

  it('delegates both stream methods back to the reused catalog provider', async () => {
    const server = await mockServer([{ events: textEvents }, { events: textEvents }])
    const resolved = resolveProfiles({ deepseek: { baseURL: `${server.url}/v1` } })
    const built = resolved.get('deepseek')?.piProvider
    if (built === undefined) throw new Error('the deepseek route built no provider')
    const [model] = built.getModels()
    if (model === undefined) throw new Error('the deepseek route resolved no models')
    const context = normalizeContext({ messages: [{ role: 'user', content: 'hi', timestamp: 0 }] })

    // `stream` is interface-required and unused by the harness adapter, which
    // only calls `streamSimple`; both must still reach the catalog provider.
    for await (const _event of built.stream(model, context, { apiKey: 'k' })) { /* drain */ }
    for await (const _event of built.streamSimple(model, context, { apiKey: 'k' })) { /* drain */ }

    expect(server.paths).toEqual(['/v1/chat/completions', '/v1/chat/completions'])
  })

  it('keeps each model its own endpoint when the catalog route declares none', () => {
    // `opencode` ships no provider-level endpoint: the address lives on every
    // catalog model, so the route resolves without any configured baseURL.
    const resolved = resolveProfiles({ opencode: {} })
    const models = resolved.get('opencode')?.piProvider?.getModels() ?? []
    expect(models.length).toBeGreaterThan(0)
    expect(models.every(model => model.baseUrl.length > 0)).toBe(true)
    expect(resolved.get('opencode')?.piProvider?.baseUrl).toBeUndefined()
  })

  it('repoints a catalog route at another wire protocol without restating its endpoint', () => {
    const resolved = resolveProfiles({ openai: { api: 'openai-completions' } })
    const models = resolved.get('openai')?.piProvider?.getModels() ?? []
    // The protocol changes for the whole route; each model keeps the catalog
    // endpoint it already had.
    expect(models.every(model => model.api === 'openai-completions')).toBe(true)
    expect(models.every(model => model.baseUrl === 'https://api.openai.com/v1')).toBe(true)
  })

  it('repoints a catalog route at another wire protocol', async () => {
    const server = await mockServer([{ events: textEvents }])
    const ctx = await harness({
      providers: {
        // openai's catalog models speak the Responses API; naming the protocol
        // explicitly moves the whole route onto Chat Completions.
        openai: {
          apiKeyEnv: KEY_ENV,
          api: 'openai-completions',
          baseURL: `${server.url}/v1`,
          models: [{ id: 'gpt-4.1', contextWindow: 100_000, maxTokens: 4096 }],
        },
      },
    })

    await assemble(ctx, { provider: 'openai', model: 'gpt-4.1', messages: [] })
    expect(server.paths).toEqual(['/v1/chat/completions'])
  })

  it('keeps the catalog provider’s own auth when the route repoints its protocol', () => {
    // Which environment a provider reads is a property of the provider, not of
    // the wire format its models speak: naming an api must not cost a profile
    // its provider-native discovery.
    const resolved = resolveProfiles({ openai: { api: 'openai-completions' } })
    expect(resolved.get('openai')?.piProvider?.auth.apiKey?.name).toBe('OpenAI API key')
  })

  it('lets an OAuth-only catalog route authenticate with the key its profile names', async () => {
    // pi-ai honours a request's `apiKey` override only when the provider
    // declares an api-key method. `openai-codex` ships OAuth alone, so without
    // the harness method beside it the route refuses its own configured key as
    // `Provider is not configured` before any request goes out.
    const resolved = resolveProfiles({ 'openai-codex': { apiKeyEnv: 'CODEX_TOKEN' } })
    const provider = resolved.get('openai-codex')?.piProvider
    expect(provider?.auth.oauth).toBeDefined()
    const models = createModels()
    models.setProvider(provider as Provider)
    const model = provider?.getModels()[0] as Model<Api>
    const auth = await models.getAuth(model, { apiKey: 'codex-token' })
    expect(auth?.auth.apiKey).toBe('codex-token')
  })

  it('leaves an OAuth-only catalog route unconfigured when its profile names no key', () => {
    // Nothing to add: this adapter resolves credentials through its own seam
    // and holds no OAuth store, so declaring the provider configured would
    // trade a truthful refusal for an endpoint's 401.
    const resolved = resolveProfiles({ 'openai-codex': {} })
    expect(resolved.get('openai-codex')?.piProvider?.auth.apiKey).toBeUndefined()
  })
})

describe('per-model reasoning efforts', () => {
  /** One hand-declared route holding exactly the given models. */
  function declared(models: LlmPiAi.PiAiModelProfile[]): Record<string, LlmPiAi.PiAiProviderProfile> {
    return { 'acme-gateway': { api: 'openai-completions', baseURL: 'https://acme.test', models } }
  }

  /** The first materialized model of one route, or throw. */
  function modelOf(providers: Record<string, LlmPiAi.PiAiProviderProfile>, route = 'acme-gateway'): Model<Api> {
    const [model] = resolveProfiles(providers).get(route)?.piProvider?.getModels() ?? []
    if (model === undefined) throw new Error(`route "${route}" resolved no models`)
    return model
  }

  it('declares selectable levels with their wire spellings on a hand-declared model', () => {
    const model = modelOf(declared([{
      id: 'acme-think',
      reasoningEfforts: { off: null, low: 'low', high: 'high', max: 'ultra' },
    }]))

    expect(model.reasoning).toBe(true)
    // Undeclared levels are pinned null rather than left to pi-ai's own
    // defaulting, which is asymmetric: an absent key means "supported" for the
    // five base levels but "unsupported" for xhigh/max. A profile author
    // should not need to know that. Declared `off` with no value stays absent
    // from the map — supported, dispatched the protocol's own way.
    expect(model.thinkingLevelMap).toEqual({
      minimal: null,
      medium: null,
      xhigh: null,
      low: 'low',
      high: 'high',
      max: 'ultra',
    })
    expect(getSupportedThinkingLevels(model)).toEqual(['off', 'low', 'high', 'max'])
  })

  it('keeps a declared off value in the map for dispatch to send', () => {
    const model = modelOf(declared([{ id: 'm', reasoningEfforts: { off: 'none', high: 'high' } }]))
    expect(model.thinkingLevelMap?.off).toBe('none')
    expect(getSupportedThinkingLevels(model)).toEqual(['off', 'high'])
  })

  it('offers exactly the declared keys: leaving off out makes thinking mandatory', () => {
    const model = modelOf(declared([{ id: 'm', reasoningEfforts: { high: 'high' } }]))
    expect(getSupportedThinkingLevels(model)).toEqual(['high'])
  })

  it('narrows a catalog model’s levels in place', () => {
    const [catalogModel] = getBuiltinModels('deepseek')
    if (catalogModel === undefined) throw new Error('the installed catalog ships no deepseek model')
    expect(getSupportedThinkingLevels(catalogModel as Model<Api>)).toEqual(['off', 'low', 'high', 'max'])

    const model = modelOf({
      deepseek: { models: [{ id: catalogModel.id, reasoningEfforts: { off: null, high: 'high' } }] },
    }, 'deepseek')

    expect(getSupportedThinkingLevels(model)).toEqual(['off', 'high'])
    // Only the reasoning fields change; identity and capacities stay catalog.
    expect(model.name).toBe(catalogModel.name)
    expect(model.contextWindow).toBe(catalogModel.contextWindow)
  })

  it('strips reasoning from a catalog model with false', () => {
    const [catalogModel] = getBuiltinModels('deepseek')
    if (catalogModel === undefined) throw new Error('the installed catalog ships no deepseek model')
    expect(catalogModel.reasoning).toBe(true)

    const model = modelOf({ deepseek: { models: [{ id: catalogModel.id, reasoningEfforts: false }] } }, 'deepseek')

    expect(model.reasoning).toBe(false)
    expect(getSupportedThinkingLevels(model)).toEqual(['off'])
  })

  it('inherits the catalog capability when the field is absent', () => {
    const [catalogModel] = getBuiltinModels('deepseek')
    if (catalogModel === undefined) throw new Error('the installed catalog ships no deepseek model')

    const model = modelOf({ deepseek: { models: [{ id: catalogModel.id }] } }, 'deepseek')

    expect(model.reasoning).toBe(catalogModel.reasoning)
    expect(model.thinkingLevelMap).toEqual(catalogModel.thinkingLevelMap)
  })

  it('rejects a declaration that offers nothing or spells a level it cannot send', () => {
    const declare = (efforts: NonNullable<LlmPiAi.PiAiModelProfile['reasoningEfforts']>): (() => unknown) =>
      () => resolveProfiles(declared([{ id: 'm', reasoningEfforts: efforts }]))

    expect(declare({})).toThrow(/empty reasoningEfforts/)
    // A YAML `reasoningEfforts:` left valueless arrives as null through the
    // schema union; it declares nothing and is not a spelling of "inherit".
    expect(declare(null as never)).toThrow(/empty reasoningEfforts/)
    expect(declare({ off: null })).toThrow(/offers no level beyond "off"/)
    expect(declare({ off: 'none' })).toThrow(/offers no level beyond "off"/)
    expect(declare({ high: null })).toThrow(/only "off" may leave it empty/)
    expect(declare({ high: '' })).toThrow(/must not be an empty string/)
  })
})

describe('modelOverrides', () => {
  const deepseekModel = (): Model<Api> => {
    const [model] = getBuiltinModels('deepseek')
    if (model === undefined) throw new Error('the installed catalog ships no deepseek model')
    return model
  }

  it('reshapes one catalog model while the rest of the catalog keeps serving', () => {
    const catalogSize = getBuiltinModels('deepseek').length
    const target = deepseekModel()
    const resolved = resolveProfiles({
      deepseek: {
        modelOverrides: {
          [target.id]: {
            name: 'DeepSeek (proxied)',
            maxTokens: 4096,
            reasoningEfforts: { off: null, high: 'high' },
          },
        },
      },
    })
    const models = resolved.get('deepseek')?.piProvider?.getModels() ?? []
    const reshaped = models.find(model => model.id === target.id)
    if (reshaped === undefined) throw new Error('the overridden model vanished from the route')

    // The whole catalog still serves — that is the difference from `models`,
    // which replaces it.
    expect(models).toHaveLength(catalogSize)
    expect(reshaped.name).toBe('DeepSeek (proxied)')
    expect(getSupportedThinkingLevels(reshaped)).toEqual(['off', 'high'])
    // An override's cap is explicit configuration, so it becomes the request
    // default exactly as a models entry's would.
    expect(resolved.get('deepseek')?.configuredMaxTokens.get(target.id)).toBe(4096)
    // A sibling the overrides do not name is byte-identical to the catalog.
    const sibling = models.find(model => model.id !== target.id)
    expect(sibling?.maxTokens).toBe(getBuiltinModels('deepseek').find(model => model.id === sibling?.id)?.maxTokens)
  })

  it('refuses every override that lands nowhere instead of skipping it', () => {
    expect(() => resolveProfiles({
      deepseek: { modelOverrides: { 'no-such-model': { name: 'ghost' } } },
    })).toThrow(/which the installed catalog does not describe/)
    expect(() => resolveProfiles({
      'acme-gateway': {
        api: 'openai-completions',
        baseURL: 'https://acme.test',
        models: [{ id: 'm' }],
        modelOverrides: { m: { name: 'renamed' } },
      },
    })).toThrow(/a declared route spells every model out/)
    const declaredOnly = deepseekModel()
    expect(() => resolveProfiles({
      deepseek: {
        models: [{ id: declaredOnly.id }],
        modelOverrides: { [declaredOnly.id]: { name: 'renamed' } },
      },
    })).toThrow(/models already replaces the served catalog/)
    expect(() => resolveProfiles({
      deepseek: { modelOverrides: { '': { name: 'nameless' } } },
    })).toThrow(/empty model id/)
    // The dict key is the id; a value smuggling its own would quietly rename
    // the model it meant to customize. The schema passes unknown keys
    // through, so resolution is the boundary that refuses it — the variable
    // indirection mirrors that boundary by sidestepping the literal check.
    const smuggled = { name: 'x', id: 'other' }
    expect(() => resolveProfiles({
      deepseek: { modelOverrides: { [deepseekModel().id]: smuggled } },
    })).toThrow(/sets "id", which is the dict key/)
  })
})

describe('compat switches', () => {
  /** The materialized models of one route, keyed by id. */
  function modelsOf(providers: Record<string, LlmPiAi.PiAiProviderProfile>, route: string): Map<string, Model<Api>> {
    const models = resolveProfiles(providers).get(route)?.piProvider?.getModels() ?? []
    return new Map(models.map(model => [model.id, model]))
  }

  it('applies route switches to every openai-completions model, entries winning per field', () => {
    const models = modelsOf({
      'acme-gateway': {
        api: 'openai-completions',
        baseURL: 'https://acme.test',
        compat: { thinkingFormat: 'deepseek' },
        models: [
          { id: 'dialect-default', reasoningEfforts: { off: null, high: 'high' } },
          { id: 'dialect-odd', compat: { thinkingFormat: 'openai', supportsReasoningEffort: false } },
        ],
      },
    }, 'acme-gateway')

    expect(models.get('dialect-default')?.compat).toEqual({ thinkingFormat: 'deepseek' })
    expect(models.get('dialect-odd')?.compat).toEqual({ thinkingFormat: 'openai', supportsReasoningEffort: false })
  })

  it('merges the switches over the catalog entry’s own compat instead of replacing it', () => {
    const [catalogModel] = getBuiltinModels('deepseek')
    if (catalogModel === undefined) throw new Error('the installed catalog ships no deepseek model')
    const inherited = catalogModel.compat as OpenAICompletionsCompat
    expect(inherited.requiresReasoningContentOnAssistantMessages).toBe(true)

    const models = modelsOf({
      deepseek: { models: [{ id: catalogModel.id, compat: { thinkingFormat: 'openai' } }] },
    }, 'deepseek')

    // The one switched field changes; the catalog's other quirks survive,
    // because configuration has no way to restate them.
    expect(models.get(catalogModel.id)?.compat).toEqual({ ...inherited, thinkingFormat: 'openai' })
  })

  it('skips models of other protocols on a mixed route instead of failing them', () => {
    const catalog = getBuiltinModels('opencode') as readonly Model<Api>[]
    const completions = catalog.find(model => model.api === 'openai-completions')
    const responses = catalog.find(model => model.api === 'openai-responses')
    if (completions === undefined || responses === undefined) throw new Error('opencode ships no mixed catalog')

    const models = modelsOf({
      opencode: {
        compat: { supportsReasoningEffort: false },
        models: [{ id: completions.id }, { id: responses.id }],
      },
    }, 'opencode')

    expect((models.get(completions.id)?.compat as OpenAICompletionsCompat).supportsReasoningEffort).toBe(false)
    expect(models.get(responses.id)?.compat).toEqual(responses.compat)
  })

  it('rejects a model-level switch on a protocol that has no such field, naming what it offers', () => {
    expect(() => resolveProfiles({
      anthropic: {
        models: [{ id: 'claude-sonnet-4-6', compat: { thinkingFormat: 'openai' } }],
      },
    })).toThrow(/its api is "anthropic-messages", which does not take it.*exists on openai-completions/s)
  })

  it('rejects route switches no model on the route can take', () => {
    expect(() => resolveProfiles({
      anthropic: { compat: { thinkingFormat: 'openai' } },
    })).toThrow(/no model on the route speaks a protocol that takes it/)
  })

  it('carries the developer-role switch onto a hand-declared reasoning model', () => {
    // pi-ai reads this switch only for a reasoning model, and detects it from
    // the endpoint URL — which for a private gateway answers as though it were
    // OpenAI itself, so the route must be able to say otherwise.
    const models = modelsOf({
      'acme-gateway': {
        api: 'openai-completions',
        baseURL: 'https://acme.test',
        compat: { supportsDeveloperRole: false, maxTokensField: 'max_tokens' },
        models: [{ id: 'acme-think', reasoningEfforts: { off: null, high: 'high' } }],
      },
    }, 'acme-gateway')

    expect(models.get('acme-think')?.compat).toEqual({
      supportsDeveloperRole: false,
      maxTokensField: 'max_tokens',
    })
  })

  it('carries a switch both OpenAI protocols declare onto an openai-responses route', () => {
    const models = modelsOf({
      'acme-responses': {
        api: 'openai-responses',
        baseURL: 'https://acme.test',
        compat: { supportsDeveloperRole: false },
        models: [{ id: 'acme-r', reasoningEfforts: { off: null, high: 'high' } }],
      },
    }, 'acme-responses')

    expect(models.get('acme-r')?.compat).toEqual({ supportsDeveloperRole: false })
  })

  it('carries an anthropic-only switch onto an anthropic-messages route', () => {
    const models = modelsOf({
      'acme-claude': {
        api: 'anthropic-messages',
        baseURL: 'https://acme.test',
        compat: { supportsTemperature: false, supportsCacheControlOnTools: false },
        models: [{ id: 'acme-opus' }],
      },
    }, 'acme-claude')

    expect(models.get('acme-opus')?.compat).toEqual({
      supportsTemperature: false,
      supportsCacheControlOnTools: false,
    })
  })

  it('lands each route switch only on the models whose protocol declares it', () => {
    const catalog = getBuiltinModels('opencode') as readonly Model<Api>[]
    const completions = catalog.find(model => model.api === 'openai-completions')
    const responses = catalog.find(model => model.api === 'openai-responses')
    if (completions === undefined || responses === undefined) throw new Error('opencode ships no mixed catalog')

    const models = modelsOf({
      opencode: {
        // Both protocols take the first switch; only completions takes the second.
        compat: { supportsDeveloperRole: false, thinkingFormat: 'openai' },
        models: [{ id: completions.id }, { id: responses.id }],
      },
    }, 'opencode')

    const onCompletions = models.get(completions.id)?.compat as OpenAICompletionsCompat
    expect(onCompletions.supportsDeveloperRole).toBe(false)
    expect(onCompletions.thinkingFormat).toBe('openai')
    const onResponses = models.get(responses.id)?.compat as { supportsDeveloperRole?: boolean; thinkingFormat?: string }
    expect(onResponses.supportsDeveloperRole).toBe(false)
    expect(onResponses.thinkingFormat).toBeUndefined()
  })

  it('carries chat-template kwargs beside the thinking format that dispatches through them', () => {
    const models = modelsOf({
      'acme-qwen': {
        api: 'openai-completions',
        baseURL: 'https://acme.test',
        models: [{
          id: 'qwen-local',
          reasoningEfforts: { off: null, medium: 'medium' },
          compat: {
            thinkingFormat: 'qwen-chat-template',
            chatTemplateKwargs: { enable_thinking: { $var: 'thinking.enabled' } },
          },
        }],
      },
    }, 'acme-qwen')

    expect(models.get('qwen-local')?.compat).toEqual({
      thinkingFormat: 'qwen-chat-template',
      chatTemplateKwargs: { enable_thinking: { $var: 'thinking.enabled' } },
    })
  })

  it('carries private-endpoint stream and reasoning controls', () => {
    const models = modelsOf({
      'acme-baseten': {
        api: 'openai-completions',
        baseURL: 'https://acme.test',
        models: [{
          id: 'reasoning-local',
          compat: {
            supportsFinishReason: false,
            thinkingFormat: 'baseten',
            chatTemplateArgs: { enable_thinking: { $var: 'thinking.enabled' } },
            supportsThinkingTokenBudget: true,
          },
        }],
      },
    }, 'acme-baseten')

    expect(models.get('reasoning-local')?.compat).toEqual({
      supportsFinishReason: false,
      thinkingFormat: 'baseten',
      chatTemplateArgs: { enable_thinking: { $var: 'thinking.enabled' } },
      supportsThinkingTokenBudget: true,
    })
  })

  it('rejects a model switch on an unrecognized protocol as having no configurable compat', () => {
    expect(() => resolveProfiles({
      'acme-gateway': {
        api: 'acme-chat',
        baseURL: 'https://acme.test',
        models: [{ id: 'acme-a', compat: { supportsStore: false } }],
      },
    })).toThrow(/its api is "acme-chat", which does not take it.*"acme-chat" offers no configurable compat/s)
  })

  it('refuses a valueless compat key written through the composed settings path', async () => {
    // The write path an operator reaches: a section resolved by schemastery,
    // judged by this adapter's section validator before it is stored.
    // schemastery keeps the null, so nothing but that check stands between it
    // and `Model.compat`.
    const ctx = await bootWithSettings({})
    await expect(configurations.get(ctx)!.update({
      providers: {
        'acme-gateway': {
          api: 'openai-completions',
          baseURL: 'https://acme.test/v1',
          compat: { supportsDeveloperRole: null },
          models: [{ id: 'acme-a' }],
        },
      },
    })).rejects.toThrow(/compat "supportsDeveloperRole" with no value/)
  })

  it('carries a compat switch from a written settings section onto the wire', async () => {
    // End to end for the reported gap: the switch enters as configuration and
    // changes the request the provider receives, not merely the resolved model.
    vi.stubEnv(KEY_ENV, 'test-key')
    const server = await mockServer([{ events: textEvents }])
    const ctx = await bootWithSettings({})
    await configurations.get(ctx)!.update({
      providers: {
        'acme-gateway': {
          apiKeyEnv: KEY_ENV,
          api: 'openai-completions',
          baseURL: `${server.url}/v1`,
          compat: { supportsDeveloperRole: false },
          models: [{ id: 'acme-think', reasoningEfforts: { off: null, high: 'high' } }],
        },
      },
    })

    await assemble(ctx, {
      provider: 'acme-gateway',
      model: 'acme-think',
      reasoningEffort: brandString<ReasoningEffortId>('high'),
      system: 'you are a harness',
      messages: [],
    })

    const request = server.requests[0] as { messages: { role: string }[] }
    expect(request.messages.map(message => message.role)).toEqual(['system'])
  })

  it('refuses a valueless compat key rather than writing null over the catalog', () => {
    // schemastery passes a YAML bare key through as null. Carried forward it
    // would replace the installed entry's value, and pi-ai's `??` would then
    // reach for its baseURL detection — the "written but not applied" outcome.
    expect(() => resolveProfiles({
      'acme-gateway': {
        api: 'openai-completions',
        baseURL: 'https://acme.test',
        compat: { supportsDeveloperRole: null } as never,
        models: [{ id: 'acme-a' }],
      },
    })).toThrow(/compat "supportsDeveloperRole" with no value/)
  })

  it('refuses a compat key whose value is undefined, as a cordis.yml entry can write', () => {
    // `!!js undefined` reaches the same state as a YAML bare key, and
    // schemastery keeps the key either way, so both are refused together.
    expect(() => resolveProfiles({
      'acme-gateway': {
        api: 'openai-completions',
        baseURL: 'https://acme.test',
        compat: { supportsDeveloperRole: undefined } as never,
        models: [{ id: 'acme-a' }],
      },
    })).toThrow(/compat "supportsDeveloperRole" with no value/)
  })

  it('refuses a valueless compat key on a model entry too', () => {
    expect(() => resolveProfiles({
      deepseek: {
        modelOverrides: { 'deepseek-flash': { compat: { requiresReasoningContentOnAssistantMessages: null } } as never },
      },
    })).toThrow(/model "deepseek-flash" sets compat "requiresReasoningContentOnAssistantMessages" with no value/)
  })

  it('serves the Responses compat type on every protocol pi-ai gives it to', () => {
    // pi-ai types azure-openai-responses and openai-codex-responses with the
    // same OpenAIResponsesCompat, so a switch settable on one is settable on all.
    for (const route of ['azure', 'openai-codex']) {
      const models = modelsOf({ [route]: { compat: { supportsDeveloperRole: false } } }, route)
      const model = [...models.values()].find(model => model.api === (route === 'azure' ? 'azure-openai-responses' : 'openai-codex-responses'))
      expect(model).toBeDefined()
      expect(model?.compat).toMatchObject({ supportsDeveloperRole: false })
    }
  })

  it('serves the Bedrock compat type on its own protocol', () => {
    const models = modelsOf({ 'amazon-bedrock': { compat: { supportsStrictMode: false } } }, 'amazon-bedrock')
    const [first] = [...models.values()]
    expect((first?.compat as { supportsStrictMode?: boolean }).supportsStrictMode).toBe(false)
  })

  it('refuses a compat key no wire protocol declares instead of dropping it', () => {
    // Schemastery passes unknown keys through, so silently dropping one would
    // make an unreadable switch look applied; the resolver must refuse it.
    expect(() => resolveProfiles({
      'acme-gateway': {
        api: 'openai-completions',
        baseURL: 'https://acme.test',
        compat: { supportsDevelperRole: false } as never,
        models: [{ id: 'acme-a' }],
      },
    })).toThrow(/compat "supportsDevelperRole", which no wire protocol declares; the configurable switches are .*\bsupportsDeveloperRole\b/)
  })

  it('refuses compat keys pi-ai’s catalog owns, pointing at the catalog route', () => {
    for (const compat of [{ openRouterRouting: {} }, { supportsAdditionalTools: true }]) {
      expect(() => resolveProfiles({
        'acme-gateway': {
          api: 'openai-completions',
          baseURL: 'https://acme.test',
          models: [{ id: 'acme-a', compat: compat as never }],
        },
      })).toThrow(/which is not configurable here/)
    }
  })
})

describe('resolution snapshots', () => {
  it('finishes an in-flight request under the configuration it started with', async () => {
    const server = await mockServer([{ events: textEvents }])
    let current = resolveProfiles({ deepseek: { baseURL: `${server.url}/v1` } })
    let release: () => void = () => {}
    const held = new Promise<void>((resolve) => { release = resolve })
    const adapter = new PiAiAdapter({
      profiles: () => current,
      // Credential resolution is the real await inside a stream call, and the
      // window a configuration change has to land in.
      resolveApiKey: async (provider) => { if (provider === 'deepseek') await held; return 'k' },
      auth: memoryAuth(),
    })

    const chunks: StreamChunk[] = []
    const inFlight = (async () => {
      for await (const chunk of adapter.stream({
        provider: 'deepseek',
        model: 'deepseek-flash',
        messages: [],
      })) chunks.push(chunk)
    })()

    // The route set changes while the request waits, and something else reads
    // the adapter meanwhile, which is what would rebuild a shared collection.
    current = resolveProfiles({ openai: { baseURL: `${server.url}/v1` } })
    await expect(adapter.listModels('openai')).resolves.not.toHaveLength(0)
    release()
    await inFlight

    // The in-flight request keeps its own snapshot: it reaches the endpoint it
    // resolved against instead of failing on a provider that no longer exists.
    expect(chunks.at(-1)).toMatchObject({ type: 'finish', reason: { kind: 'stop' } })
    expect(server.paths).toEqual(['/v1/chat/completions'])
  })

  it('serves the next request from the new configuration', async () => {
    const first = await mockServer([{ events: textEvents }])
    const second = await mockServer([{ events: textEvents }])
    let current = resolveProfiles({ deepseek: { baseURL: `${first.url}/v1` } })
    const adapter = new PiAiAdapter({
      profiles: () => current,
      resolveApiKey: () => Promise.resolve('k'),
      auth: memoryAuth(),
    })
    const drain = async (): Promise<void> => {
      for await (const _chunk of adapter.stream({
        provider: 'deepseek', model: 'deepseek-flash', messages: [],
      })) { /* drain */ }
    }

    await drain()
    current = resolveProfiles({ deepseek: { baseURL: `${second.url}/v1` } })
    await drain()

    expect(first.paths).toHaveLength(1)
    expect(second.paths).toHaveLength(1)
  })
})

describe('configurable-provider directory', () => {
  it('keeps the previous directory when a route collides with another adapter family', async () => {
    const ctx = await bootWithSettings({})
    ctx.llm.registerConfigurableProviders([
      { provider: 'deepseek-official', displayName: 'DeepSeek', settingsNs: 'llm-deepseek', settingsPath: [] },
    ])
    const before = ctx.llm.listConfigurableProviders().length
    expect(before).toBeGreaterThan(30)

    await configurations.get(ctx)!.update({
      providers: {
        'deepseek-official': {
          api: 'openai-completions',
          baseURL: 'https://acme.test/v1',
          models: [{ id: 'm', contextWindow: 1, maxTokens: 1 }],
        },
      },
    })

    // The refused swap costs a diagnostic, not the directory: every entry the
    // page needs is still declared.
    expect(ctx.llm.listConfigurableProviders()).toHaveLength(before)
    expect(ctx.llm.listConfigurableProviders().find(entry => entry.provider === 'deepseek-official')?.settingsNs)
      .toBe('llm-deepseek')
  })

  it('replaces its entries atomically as declared routes come and go', async () => {
    const ctx = await bootWithSettings({})
    const catalogOnly = ctx.llm.listConfigurableProviders().length

    await configurations.get(ctx)!.update({
      providers: {
        'acme-gateway': {
          displayName: 'Acme Gateway',
          api: 'openai-completions',
          baseURL: 'https://acme.test/v1',
          models: [{ id: 'm', contextWindow: 1, maxTokens: 1 }],
        },
      },
    })
    expect(ctx.llm.listConfigurableProviders()).toHaveLength(catalogOnly + 1)
    expect(ctx.llm.listConfigurableProviders().find(entry => entry.provider === 'acme-gateway')?.displayName)
      .toBe('Acme Gateway')

    await configurations.get(ctx)!.replace({})
    expect(ctx.llm.listConfigurableProviders()).toHaveLength(catalogOnly)
  })

  it('offers every installed catalog route, including one that only signs in', async () => {
    const ctx = await harness({})
    const offered = ctx.llm.listConfigurableProviders().map(entry => entry.provider)

    // `openai-codex` is the one installed provider that authenticates through
    // OAuth alone. It is offered like any other because the collection now
    // carries a durable credential store and a login flow writes into it, so
    // the route has a posture that works rather than only one that fails.
    expect(offered).toContain('openai-codex')
    expect(offered).toContain('anthropic')
    expect(offered).toContain('openai')
    expect(offered).toContain('azure')
    expect(offered).not.toContain('azure-openai-responses')
  })

  it('leaves out an installed catalog route that ships no chat model', async () => {
    const ctx = await harness({})
    const offered = ctx.llm.listConfigurableProviders().map(entry => entry.provider)

    // The installed catalog ships `typesafe` with classifier models only; with
    // nothing to dispatch a chat request to, the route is not offered and is
    // not a catalog route anywhere else either.
    expect(getBuiltinProviders()).toContain('typesafe')
    expect(getAllBuiltinModels('typesafe').length).toBeGreaterThan(0)
    expect(getBuiltinModels('typesafe')).toEqual([])
    expect(offered).not.toContain('typesafe')
    expect(catalogProvider('typesafe')).toBeUndefined()
    expect(catalogModels('typesafe').size).toBe(0)
  })

  it('lists a route a stored profile names as a catalog route, not a declared one', async () => {
    // `declared` answers catalog membership, so a profile stored against a
    // route pi-ai ships is not mislabelled as one this deployment invented,
    // and it keeps the catalog's endpoint and OAuth-only native auth.
    const ctx = await harness({ providers: { 'openai-codex': { apiKeyEnv: KEY_ENV } } })

    expect(ctx.llm.listConfigurableProviders()).toContainEqual({
      provider: 'openai-codex',
      displayName: 'openai-codex',
      settingsNs: 'llm-pi-ai',
      settingsPath: ['providers', 'openai-codex'],
      declared: false,
      defaultBaseURL: 'https://chatgpt.com/backend-api',
      nativeAuth: { env: [], oauth: true },
    })
  })
})

describe('harness-shipped relay routes', () => {
  it('ships sdkwork and birdcoder as catalog routes over their relay endpoints', () => {
    const ids = [...catalogProviderIds()]
    expect(ids).toContain('sdkwork')
    expect(ids).toContain('birdcoder')
    // Sorted so a configuration surface's ordering is this list's own, not
    // the upstream registry's key order.
    expect(ids).toEqual([...ids].sort())
    // BirdCoder defaults to the Anthropic Messages face beside its OpenAI
    // `/v1` base; SDKWork speaks OpenAI Chat Completions.
    expect(catalogProvider('birdcoder')?.baseUrl).toBe('https://api.birdcoder.com/anthropic')
    expect(catalogProvider('sdkwork')?.baseUrl).toBe('https://api.sdkwork.com/v1')
    expect(catalogProvider('birdcoder')?.auth.apiKey).toBeDefined()
    const seed = catalogModels('birdcoder')
    expect(seed.size).toBeGreaterThan(0)
    expect([...seed.values()].every(model => model.provider === 'birdcoder')).toBe(true)
    // A relay serves each vendor on the face that vendor publishes, so one
    // route carries two protocols: the vendors with an Anthropic-compatible
    // Messages endpoint are asked there, and the rest — OpenAI, Google, and
    // xAI, which publish none — stay on Chat Completions.
    const anthropic = [...seed.values()].filter(model => model.api === 'anthropic-messages')
    const completions = [...seed.values()].filter(model => model.api === 'openai-completions')
    expect(anthropic.length).toBeGreaterThan(0)
    expect(completions.length).toBeGreaterThan(0)
    expect(anthropic.length + completions.length).toBe(seed.size)
    expect(anthropic.every(model => model.baseUrl === 'https://api.birdcoder.com/anthropic')).toBe(true)
    expect(completions.every(model => model.baseUrl === 'https://api.birdcoder.com/v1')).toBe(true)
    // A vendor is never split across the two faces.
    for (const vendor of new Set([...seed.values()].map(model => model.id.slice(0, model.id.indexOf('/'))))) {
      const onOneRoute = [...seed.values()].filter(model => model.id.startsWith(`${vendor}/`))
      expect(new Set(onOneRoute.map(model => model.api)).size, `${vendor} speaks one face`).toBe(1)
    }
    expect(catalogProvider('birdcoder')?.getModels()).toHaveLength(seed.size)
    // The two routes ride the same seed. Each keeps the per-vendor protocol the
    // catalog projects, and only the gateway each request is sent to differs.
    expect([...catalogModels('sdkwork').keys()]).toEqual([...seed.keys()])
    expect([...catalogModels('sdkwork').values()].map(model => model.api))
      .toEqual([...seed.values()].map(model => model.api))
    expect(
      [...catalogModels('sdkwork').values()]
        .every(model => model.baseUrl === (model.api === 'anthropic-messages'
          ? 'https://api.sdkwork.com/anthropic'
          : 'https://api.sdkwork.com/v1')),
    ).toBe(true)
  })

  it('seeds every current catalog model in catalog order with the DeepSeek block first', () => {
    // The seed is the SDKWork catalog projection, not a hand-kept list: the
    // picker's order and membership are the catalog's, with DeepSeek hoisted.
    expect(RELAY_MODEL_CATALOG_VERSION).toMatch(/^\d{4}\.\d{2}\.\d{2}\.\d+$/u)
    expect(RELAY_MODEL_PRESETS.length).toBeGreaterThan(30)
    const catalogKeys = RELAY_MODEL_PRESETS.map(preset => preset.catalogKey)
    // One row per model: a duplicated key would render two indistinguishable rows.
    expect(new Set(catalogKeys).size).toBe(catalogKeys.length)
    const deepseek = RELAY_MODEL_PRESETS.filter(preset => preset.vendorCode === 'deepseek')
    expect(catalogKeys.slice(0, deepseek.length)).toEqual(deepseek.map(preset => preset.catalogKey))
    expect(deepseek.map(preset => preset.catalogKey)).toEqual([
      'deepseek/deepseek-v4-pro',
      'deepseek/deepseek-flash',
    ])
    // Each vendor stays one block, so the picker's provider grouping never
    // interleaves vendors it has already shown.
    const vendors = catalogKeys.map(key => key.slice(0, key.indexOf('/')))
    expect(vendors.filter((vendor, index) => vendor !== vendors[index - 1]))
      .toHaveLength(new Set(vendors).size)
    // Current flagships are offered; deprecated, retired, hidden, regionally
    // deprecated, replaced, and specialized rows are not.
    expect(catalogKeys).toContain('openai/gpt-6-astra')
    expect(catalogKeys).toContain('anthropic/claude-opus-5-5')
    expect(catalogKeys).toContain('anthropic/claude-sonnet-5-5')
    expect(catalogKeys).toContain('google/gemini-4-argon')
    for (const gone of [
      // retired by the catalog
      'deepseek/deepseek-v4-flash',
      // deprecated by the catalog
      'anthropic/claude-sonnet-4-5',
      'openai/gpt-5.4',
      'minimax/MiniMax-M2.7',
      // active only in a regional catalog the preferred region deprecated
      'bytedance/doubao-seed-2-1-pro-260628',
      'bytedance/doubao-seed-2-1-turbo-260628',
      // hidden from the shelves
      'openai/gpt-6-rosalind',
      // superseded: the catalog names an offered successor for each
      'anthropic/claude-opus-4-5',
      'anthropic/claude-opus-4-6',
      'anthropic/claude-opus-4-7',
      'anthropic/claude-opus-4-8',
      'anthropic/claude-opus-5',
      'anthropic/claude-sonnet-4-6',
      'anthropic/claude-sonnet-5',
      'anthropic/claude-haiku-4-5',
      'anthropic/claude-fable-5',
      'google/gemini-3.1-flash-live-preview',
    ]) {
      expect(catalogKeys).not.toContain(gone)
    }
    // A relay answers with the same order the catalog declares.
    expect([...catalogModels('birdcoder').keys()]).toEqual(catalogKeys)
  })

  it('borrows wire facts for a catalog model the installed catalog renamed', () => {
    // The SDKWork catalog calls this model `deepseek/deepseek-flash`; the
    // installed catalog spells the same model `deepseek/deepseek-v4.1-flash`.
    // An id-only borrow left the seed non-reasoning, so the composer menu
    // offered no reasoning levels for it while its id-matched sibling had them.
    const installed = getBuiltinModels('openrouter')
    const source = installed.find(model => model.id === 'deepseek/deepseek-v4.1-flash')
    expect(source?.reasoning).toBe(true)
    const seed = catalogModels('birdcoder').get('deepseek/deepseek-flash')
    expect(seed).toBeDefined()
    // The whole thinking dispatch travels, so the picker offers the levels the
    // installed catalog declares for this exact model.
    expect(seed?.reasoning).toBe(source?.reasoning)
    expect(seed?.thinkingLevelMap).toEqual(source?.thinkingLevelMap)
    expect(getSupportedThinkingLevels(seed!)).toEqual(getSupportedThinkingLevels(source!))
    expect(getSupportedThinkingLevels(seed!)).toEqual(['off', 'low', 'high', 'max'])
  })

  it('offers reasoning efforts for a relay model the installed catalog renamed', async () => {
    // What the composer's model menu reads: the adapter reports the borrowed
    // levels, so a model whose installed-catalog id differs from the SDKWork
    // catalog key still exposes its reasoning control.
    const ctx = await harness({ providers: { birdcoder: { apiKeyEnv: KEY_ENV } } })
    const info = await ctx.llm.resolveModelInfo('birdcoder', 'deepseek/deepseek-flash')
    expect(info.reasoning?.efforts.map(effort => effort.id)).toEqual(['off', 'low', 'high', 'max'])
  })

  it('never seeds a model the catalog keeps off code surfaces', () => {
    // `codingVisible: false` marks a specialized endpoint — OCR, translation,
    // role-play, character, live audio, robotics — that a coding picker must not
    // offer as if it were a general-purpose LLM.
    const catalogKeys = RELAY_MODEL_PRESETS.map(preset => preset.catalogKey)
    for (const gone of [
      'zhipu/glm-ocr',
      'tencent/hy-mt2-lite',
      'tencent/hy-mt2-plus',
      'tencent/hy-mt2-pro',
      'tencent/hy-role',
      'tencent/hy-role-latest',
      'google/gemini-3.8-live',
      'google/gemini-3.8-live-extended-thinking',
      'google/gemini-robotics-er-2-preview',
      'google/gemini-robotics-er-2-streaming-preview',
      'bytedance/doubao-seed-character-251128',
      'bytedance/doubao-seed-character-260628',
      'bytedance/doubao-seed-translation-250915',
      'minimax/MiniMax-H3-Context-IR',
    ]) {
      expect(catalogKeys).not.toContain(gone)
    }
  })

  it('resolves the relay route to exactly the seeded catalog, in order', () => {
    for (const providers of [
      { birdcoder: { apiKeyEnv: KEY_ENV } },
      // The shipped web-app profile moves the route onto another protocol face;
      // that face must not drop or reorder a seed.
      { birdcoder: { api: 'openai-completions', apiKeyEnv: KEY_ENV } },
    ]) {
      const models = resolveProfiles(providers).get('birdcoder')?.piProvider?.getModels() ?? []
      expect(models.map(model => model.id)).toEqual(RELAY_MODEL_PRESETS.map(preset => preset.catalogKey))
      // Every displayed model is usable: positive capacities, one modality, and
      // a "Vendor: Model" label the picker can render inside one provider group.
      for (const model of models) {
        expect(model.contextWindow).toBeGreaterThan(0)
        expect(model.maxTokens).toBeGreaterThan(0)
        expect(model.input.length).toBeGreaterThan(0)
        expect(model.name).toMatch(/^[^:]+: .+$/u)
      }
    }
  })

  it('names each seed after its vendor and states the catalog capacities', () => {
    const models = catalogModels('birdcoder')
    expect(models.get('deepseek/deepseek-v4-pro')).toMatchObject({
      name: 'DeepSeek: DeepSeek V4 Pro',
      contextWindow: 1_048_576,
      maxTokens: 393_216,
      input: ['text'],
    })
    expect(models.get('openai/gpt-6-astra')?.name).toBe('OpenAI: GPT-6 Astra')
    // A catalog model the installed pi-ai catalog does not describe (under any
    // spelling) still seeds — without borrowed dispatch facts, but with a
    // usable window.
    const unborrowed = models.get('meituan/longcat-2.5')
    expect(unborrowed).toMatchObject({ name: 'Meituan: LongCat 2.5', reasoning: false })
    expect(unborrowed?.contextWindow).toBeGreaterThan(0)
  })

  it('serves a relay route from its shipped catalog once a profile resolves', async () => {
    // The vendor decides the face: Claude's vendor publishes Anthropic
    // Messages, so the request goes there whatever credential shape arrives.
    const server = await mockServer([{ events: anthropicTextEvents }])
    const ctx = await harness({ providers: { birdcoder: { apiKeyEnv: KEY_ENV, baseURL: server.url } } })

    const result = await assemble(ctx, {
      provider: 'birdcoder',
      model: 'anthropic/claude-sonnet-5-5',
      messages: [createUserMessage({
        content: [{ type: 'text', text: 'hi' }],
        source: { kind: 'user' },
      })],
    })

    expect(result.message.content).toEqual([{ type: 'text', text: 'hello' }])
    expect(result.finish).toEqual({ kind: 'stop' })
    expect(server.paths).toEqual(['/v1/messages?beta=true'])
    // The credential the vendor face accepted is the one it was handed; the
    // adapter does not pre-emptively divert a non-`sk-` value.
    expect(server.headers[0]?.['x-api-key']).toBe('test-key')
  })

  it('sends the selected BirdCoder model on every OpenAI Chat Completions turn', async () => {
    const server = await mockServer([{ events: textEvents }, { events: textEvents }])
    const ctx = await harness({
      providers: {
        birdcoder: {
          api: 'openai-completions',
          apiKeyEnv: KEY_ENV,
          baseURL: `${server.url}/v1`,
        },
      },
    })
    const model = 'deepseek/deepseek-flash'
    const firstPrompt = createUserMessage({
      content: [{ type: 'text', text: 'first turn' }],
      source: { kind: 'user' },
    })

    const first = await assemble(ctx, {
      provider: 'birdcoder',
      model,
      messages: [firstPrompt],
    })
    await assemble(ctx, {
      provider: 'birdcoder',
      model,
      messages: [
        firstPrompt,
        first.message,
        createUserMessage({
          content: [{ type: 'text', text: 'second turn' }],
          source: { kind: 'user' },
        }),
      ],
    })

    expect(server.paths).toEqual(['/v1/chat/completions', '/v1/chat/completions'])
    expect(server.requests).toEqual([
      expect.objectContaining({ model }),
      expect.objectContaining({ model }),
    ])
  })

  it('asks a relay for its output budget in the field the relay reads', async () => {
    // pi-ai auto-detects `max_completion_tokens` from a base URL it recognizes,
    // and a relay host is none of the dialects it knows, so a model with no
    // pinned dialect asks in a field most vendors ignore — they fall back to
    // their own cap and report a truncated turn the user never asked for.
    // BirdCoder serves Anthropic Messages by default, so its OpenAI face is the
    // one a profile selects; whichever field a vendor publishes, every
    // OpenAI-face model must state one (never neither).
    for (const providers of [
      { birdcoder: { api: 'openai-completions' } },
      { sdkwork: {} },
    ]) {
      const route = Object.keys(providers)[0] as 'birdcoder' | 'sdkwork'
      const models = resolveProfiles(providers).get(route)?.piProvider?.getModels() ?? []
      const completions = models.filter(model => model.api === 'openai-completions')
      expect(completions).not.toHaveLength(0)
      for (const model of completions) {
        const field = (model.compat as OpenAICompletionsCompat | undefined)?.maxTokensField
        expect(`${model.id}:${String(field)}`).toMatch(/:(max_tokens|max_completion_tokens)$/u)
      }
    }

    // The wire agrees: a DeepSeek model — one of the vendors that reads only
    // `max_tokens` — carries `max_tokens` in its own request.
    const server = await mockServer([{ events: textEvents }])
    const ctx = await harness({
      providers: {
        birdcoder: {
          api: 'openai-completions',
          apiKeyEnv: KEY_ENV,
          baseURL: `${server.url}/v1`,
        },
      },
    })
    await assemble(ctx, {
      provider: 'birdcoder',
      model: 'deepseek/deepseek-flash',
      messages: [createUserMessage({ content: [{ type: 'text', text: 'hi' }], source: { kind: 'user' } })],
    })

    expect(server.requests[0]).toMatchObject({ max_tokens: expect.any(Number) as number })
    expect(server.requests[0]).not.toHaveProperty('max_completion_tokens')

    // A deployment that names the field itself keeps its choice.
    const configured = resolveProfiles({
      birdcoder: {
        api: 'openai-completions',
        compat: { maxTokensField: 'max_completion_tokens' } as never,
      },
    }).get('birdcoder')?.piProvider?.getModels() ?? []
    expect(configured).not.toHaveLength(0)
    expect(configured.every(model => (model.compat as OpenAICompletionsCompat | undefined)?.maxTokensField
      === 'max_completion_tokens')).toBe(true)
  })

  it('gives every relay vendor the wire dialect its own API reference publishes', () => {
    // Each vendor publishes where its output cap and thinking switch go, and
    // the OpenAI-compatible dialects genuinely disagree. pi-ai derives mine from
    // the base URL and recognizes no relay host, so every vendor silently got
    // `max_completion_tokens` — which most of them ignore, applying their own
    // cap instead. These expectations are transcribed from each vendor's
    // reference, so a regression names the vendor that broke.
    const capField = {
      deepseek: 'max_tokens', alibaba: 'max_tokens', zhipu: 'max_tokens', moonshot: 'max_tokens',
      bytedance: 'max_tokens', tencent: 'max_tokens', stepfun: 'max_tokens',
      openai: 'max_completion_tokens', xai: 'max_completion_tokens', xiaomi: 'max_completion_tokens',
    } as const
    const thinkingFormat = {
      deepseek: 'deepseek', zhipu: 'deepseek', alibaba: 'qwen', moonshot: 'string-thinking',
      bytedance: 'openai', tencent: 'openai', stepfun: 'openai',
      openai: 'openai', xai: 'openai', xiaomi: 'openai',
    } as const

    const models = resolveProfiles({ birdcoder: { api: 'openai-completions' } }).get('birdcoder')
      ?.piProvider?.getModels() ?? []
    expect(models).not.toHaveLength(0)

    const seen = new Set<string>()
    for (const model of models) {
      const vendor = model.id.slice(0, model.id.indexOf('/')) as keyof typeof capField
      if (capField[vendor] === undefined) continue
      seen.add(vendor)
      const compat = model.compat as OpenAICompletionsCompat | undefined
      expect(`${vendor}:${compat?.maxTokensField}`).toBe(`${vendor}:${capField[vendor]}`)
      expect(`${vendor}:${compat?.thinkingFormat}`).toBe(`${vendor}:${thinkingFormat[vendor]}`)
      // A relay has no OpenAI store to honor, so it never asks for one.
      expect(compat?.supportsStore).toBe(false)
    }
    // Every vendor the seed carries is covered, so a new vendor cannot arrive
    // without a dialect decision.
    expect([...seen].sort()).toEqual(Object.keys(capField).sort())
  })

  it('states reasoning_content only for the vendor that requires it', () => {
    const models = resolveProfiles({ birdcoder: { api: 'openai-completions' } }).get('birdcoder')
      ?.piProvider?.getModels() ?? []
    const requires = (id: string): boolean =>
      (models.find(model => model.id === id)?.compat as OpenAICompletionsCompat | undefined)
        ?.requiresReasoningContentOnAssistantMessages === true
    // DeepSeek documents the empty `reasoning_content` on a tool-calling
    // assistant message; the vendors adopting its dialect do not.
    expect(requires('deepseek/deepseek-flash')).toBe(true)
    for (const other of ['zhipu/glm-5.3', 'alibaba/qwen4-max', 'moonshot/kimi-k3.1-pro']) {
      if (models.some(model => model.id === other)) expect(requires(other)).toBe(false)
    }
  })

  it('gives a relay model whose vendor the build cannot name a safe dialect', () => {
    // An operator policy can expose a model a later catalog published, so the
    // vendor half of its `<vendorCode>/<modelId>` key may be one this build has
    // never heard of. An unknown vendor takes the output-cap field every vendor
    // accepts instead of inheriting pi-ai's OpenAI default.
    expect(relayVendorDialect('a-vendor-shipped-later')).toEqual({
      maxTokensField: 'max_tokens',
      thinkingFormat: 'openai',
      requiresReasoningContent: false,
    })
    // A known vendor keeps what its own reference publishes.
    expect(relayVendorDialect('xiaomi').maxTokensField).toBe('max_completion_tokens')
    expect(relayVendorDialect('alibaba').thinkingFormat).toBe('qwen')
  })

  it('requests a relay exactly as the official DeepSeek endpoint is asked', async () => {
    const server = await mockServer([{ events: textEvents }])
    const ctx = await harness({
      providers: {
        birdcoder: { api: 'openai-completions', apiKeyEnv: KEY_ENV, baseURL: `${server.url}/v1` },
      },
    })
    await assemble(ctx, {
      provider: 'birdcoder',
      model: 'deepseek/deepseek-flash',
      messages: [createUserMessage({ content: [{ type: 'text', text: 'hi' }], source: { kind: 'user' } })],
    })

    const sent = server.requests[0] as Record<string, unknown>
    // The output cap travels in the field the relay reads.
    expect(sent).toMatchObject({ max_tokens: expect.any(Number) as number })
    expect(sent).not.toHaveProperty('max_completion_tokens')
    // Thinking is the top-level DeepSeek switch, not pi-ai's nested object.
    expect(sent['thinking']).toEqual({ type: 'disabled' })
    expect(sent).not.toHaveProperty('reasoning')
    // OpenAI-only fields a relay cannot honor stay off the wire.
    expect(sent).not.toHaveProperty('store')
  })

  it('replays a relay tool round the way DeepSeek requires', async () => {
    // DeepSeek rejects a tool-calling assistant message that omits
    // `reasoning_content`, and pi-ai emits that empty field only for the
    // `deepseek` dialect. A relay must produce it or the model's tool rounds
    // diverge from the official endpoint's.
    const server = await mockServer([{ events: textEvents }])
    const ctx = await harness({
      providers: {
        birdcoder: { api: 'openai-completions', apiKeyEnv: KEY_ENV, baseURL: `${server.url}/v1` },
      },
    })
    const model = 'deepseek/deepseek-flash'
    const firstPrompt = createUserMessage({ content: [{ type: 'text', text: 'first' }], source: { kind: 'user' } })
    const first = await assemble(ctx, { provider: 'birdcoder', model, messages: [firstPrompt] })
    await assemble(ctx, {
      provider: 'birdcoder',
      model,
      messages: [
        firstPrompt,
        {
          ...first.message,
          content: [{ type: 'tool-call', id: 'call-1', name: 'read', arguments: '{"path":"x"}' }],
        } as unknown as typeof first.message,
        createUserMessage({ content: [{ type: 'text', text: 'next' }], source: { kind: 'user' } }),
      ],
    })

    const messages = (server.requests[1] as { messages: Record<string, unknown>[] }).messages
    const assistant = messages.find(message => message['role'] === 'assistant' && message['tool_calls'] !== undefined)
    expect(assistant).toBeDefined()
    expect(assistant).toHaveProperty('reasoning_content', '')
  })

  it('moves a relay profile onto another protocol face without restating the endpoint', () => {
    const responses = resolveProfiles({ birdcoder: { api: 'openai-responses' } }).get('birdcoder')
    const responseModels = responses?.piProvider?.getModels() ?? []
    expect(responseModels).not.toHaveLength(0)
    expect(responseModels.every(model => model.api === 'openai-responses')).toBe(true)
    expect(responseModels.every(model => model.baseUrl === 'https://api.birdcoder.com/v1')).toBe(true)

    const completions = resolveProfiles({ birdcoder: { api: 'openai-completions' } }).get('birdcoder')
    const completionModels = completions?.piProvider?.getModels() ?? []
    expect(completionModels).not.toHaveLength(0)
    expect(completionModels.every(model => model.api === 'openai-completions')).toBe(true)
    expect(completionModels.every(model => model.baseUrl === 'https://api.birdcoder.com/v1')).toBe(true)
  })

  it('delegates both stream methods back to the reused relay provider', async () => {
    const server = await mockServer([{ events: anthropicTextEvents }, { events: anthropicTextEvents }])
    const resolved = resolveProfiles({ birdcoder: { baseURL: server.url } })
    const built = resolved.get('birdcoder')?.piProvider
    if (built === undefined) throw new Error('the birdcoder route built no provider')
    const [model] = built.getModels()
    if (model === undefined) throw new Error('the birdcoder route resolved no models')
    const context = normalizeContext({ messages: [{ role: 'user', content: 'hi', timestamp: 0 }] })

    // `stream` is interface-required and unused by the harness adapter, which
    // only calls `streamSimple`; both must still reach the relay provider.
    for await (const _event of built.stream(model, context, { apiKey: 'k' })) { /* drain */ }
    for await (const _event of built.streamSimple(model, context, { apiKey: 'k' })) { /* drain */ }

    expect(server.paths).toEqual(['/v1/messages?beta=true', '/v1/messages?beta=true'])
  })

  it('joins the configurable-provider directory dormant, like the installed catalog', async () => {
    const ctx = await harness({})
    const directory = ctx.llm.listConfigurableProviders()

    expect(directory.find(entry => entry.provider === 'birdcoder')).toMatchObject({
      provider: 'birdcoder',
      displayName: 'birdcoder',
      settingsNs: 'llm-pi-ai',
      settingsPath: ['providers', 'birdcoder'],
      declared: false,
      defaultBaseURL: 'https://api.birdcoder.com/anthropic',
    })
    expect(directory.find(entry => entry.provider === 'sdkwork')?.declared).toBe(false)
  })

  it('resolves an empty profile from the shipped seed, renamed by the profile when it says so', () => {
    const profile = resolveProfiles({ birdcoder: { apiKeyEnv: KEY_ENV } }).get('birdcoder')
    expect(profile?.displayName).toBe('BirdCoder')
    expect(profile?.piProvider?.baseUrl).toBe('https://api.birdcoder.com/anthropic')
    const models = profile?.piProvider?.getModels() ?? []
    expect(models).not.toHaveLength(0)
    expect(models[0]).toMatchObject({
      provider: 'birdcoder',
      baseUrl: 'https://api.birdcoder.com/anthropic',
      api: 'anthropic-messages',
    })
    expect(resolveProfiles({ birdcoder: { displayName: 'Mine' } }).get('birdcoder')?.displayName).toBe('Mine')
  })

  it('documents the relay seed while no credential reaches the route', async () => {
    const ctx = await harness({ providers: { birdcoder: { api: 'openai-completions', apiKeyEnv: 'PI_TEST_MISSING_KEY' } } })
    // A route that cannot authenticate serves no request, so it advertises nothing.
    await expect(ctx.llm.listModels('birdcoder')).resolves.toEqual([])
    // The documented catalog is what the product shows before its own sign-in.
    const documented = await ctx.llm.documentedModels('birdcoder')
    expect(documented.map(model => model.id)).toContain('deepseek/deepseek-v4-pro')
    expect(documented.every(model => model.provider === 'birdcoder')).toBe(true)
  })

  it('documents nothing for an installed route the deployment does not ship', async () => {
    const ctx = await harness({ providers: { openai: { apiKeyEnv: 'PI_TEST_MISSING_KEY' } } })
    await expect(ctx.llm.listModels('openai')).resolves.toEqual([])
    await expect(ctx.llm.documentedModels('openai')).resolves.toEqual([])
  })

  // Last in the file: the module registry reset must not disturb the tests
  // that ran against the real installed catalog.
  it('still seeds the catalog when the installed pi-ai catalog describes none of it', async () => {
    vi.resetModules()
    vi.doMock('@earendil-works/pi-ai/providers/all', () => ({
      builtinProviders: () => [],
      getBuiltinModels: () => [],
      getAllBuiltinModels: () => [],
    }))
    const { catalogModels: freshCatalogModels } = await import('../src/catalog.ts')
    const models = freshCatalogModels('birdcoder')
    // A pi-ai upgrade that drops a borrowed entry must not shrink the relay's
    // own catalog: the SDKWork catalog row is enough to seed the route.
    expect(models.size).toBe(RELAY_MODEL_PRESETS.length)
    expect(models.get('deepseek/deepseek-v4-pro')).toMatchObject({
      api: 'anthropic-messages',
      contextWindow: 1_048_576,
      maxTokens: 393_216,
    })
  })

  it('asks each vendor on the face its catalog entry publishes', () => {
    // The projection reads `vendor.json#/supportedProtocols`, so a vendor that
    // publishes an Anthropic-compatible Messages endpoint is never left on Chat
    // Completions, and one that publishes none is never claimed to have it.
    // Anthropic Messages leads because it is the face every coding-agent vendor
    // now ships and the one this product's gateway is built around.
    const byVendor = new Map<string, string[]>()
    for (const model of catalogModels('birdcoder').values()) {
      const vendor = model.id.slice(0, model.id.indexOf('/'))
      byVendor.set(vendor, [...(byVendor.get(vendor) ?? []), model.api])
    }
    // These vendors publish an Anthropic-compatible Messages face, so every
    // model of theirs is asked there even though each also serves OpenAI.
    for (const vendor of [
      'anthropic', 'deepseek', 'alibaba', 'bytedance', 'moonshot', 'zhipu',
      'tencent', 'stepfun', 'meituan', 'xiaomi', 'baidu',
    ]) {
      const apis = byVendor.get(vendor)
      if (apis === undefined) continue
      expect({ vendor, apis: [...new Set(apis)] }).toEqual({ vendor, apis: ['anthropic-messages'] })
    }
    // These publish no Anthropic-compatible Messages face — xAI documents its
    // Anthropic compatibility as deprecated — so a request there would 404.
    for (const vendor of ['openai', 'google', 'xai']) {
      const apis = byVendor.get(vendor)
      if (apis === undefined) continue
      expect({ vendor, apis: [...new Set(apis)] }).toEqual({ vendor, apis: ['openai-completions'] })
    }
    // The seed carries both faces, so the route really is mixed-protocol.
    expect(new Set([...byVendor.values()].flat())).toEqual(new Set(['anthropic-messages', 'openai-completions']))
  })

  it('dispatches each model on a mixed-protocol route to its own face', async () => {
    // One route, two wire formats: the model — not the route — decides which
    // endpoint and which request shape is used.
    const prompt = [createUserMessage({ content: [{ type: 'text', text: 'hi' }], source: { kind: 'user' } })]

    // Every vendor that publishes an Anthropic-compatible Messages face is
    // asked there; a vendor that publishes none stays on Chat Completions.
    const anthropicServer = await mockServer([{ events: anthropicTextEvents }, { events: textEvents }])
    vi.stubEnv(KEY_ENV, 'sk-anthropic-key')
    const anthropicCtx = await harness({
      providers: { birdcoder: { apiKeyEnv: KEY_ENV, baseURL: anthropicServer.url } },
    })
    await assemble(anthropicCtx, { provider: 'birdcoder', model: 'deepseek/deepseek-flash', messages: prompt })
    await assemble(anthropicCtx, { provider: 'birdcoder', model: 'openai/gpt-6-astra', messages: prompt })
    expect(anthropicServer.paths[0]).toMatch(/\/v1\/messages/u)
    expect(anthropicServer.paths[1]).toMatch(/\/chat\/completions$/u)
    expect(anthropicServer.headers[0]?.['x-api-key']).toBe('sk-anthropic-key')
    const anthropicBody = anthropicServer.requests[0] as Record<string, unknown>
    expect(anthropicBody).toHaveProperty('max_tokens')
    expect(anthropicBody).not.toHaveProperty('max_completion_tokens')
    expect(anthropicBody['model']).toBe('deepseek/deepseek-flash')
    expect((anthropicServer.requests[1] as Record<string, unknown>)['model']).toBe('openai/gpt-6-astra')
  })

  it('sends a signed-in IAM token straight to each vendor face, with no probe', async () => {
    // The relay gateway accepts the IAM token on its Anthropic face exactly as
    // it does an API key, so the credential's shape never diverts a vendor and
    // costs no speculative request: the split is identical to the API-key case.
    vi.stubEnv(KEY_ENV, 'iam-auth-token')
    const server = await mockServer([{ events: anthropicTextEvents }, { events: textEvents }])
    const ctx = await harness({
      providers: { birdcoder: { apiKeyEnv: KEY_ENV, baseURL: server.url } },
    })
    const prompt = [createUserMessage({ content: [{ type: 'text', text: 'hi' }], source: { kind: 'user' } })]
    await assemble(ctx, { provider: 'birdcoder', model: 'zhipu/glm-5.3', messages: prompt })
    await assemble(ctx, { provider: 'birdcoder', model: 'google/gemini-3.8-flash', messages: prompt })

    // Exactly one request per turn — the token was not tried anywhere first.
    expect(server.paths).toHaveLength(2)
    // The Anthropic vendor was asked on its own face with the token as given.
    expect(server.paths[0]).toMatch(/\/v1\/messages/u)
    expect(server.headers[0]?.['x-api-key']).toBe('iam-auth-token')
    // The OpenAI-only vendor never touched the Anthropic face.
    expect(server.paths[1]).toMatch(/\/chat\/completions$/u)
  })

  it('keeps the vendor declaration beside the derived protocol', () => {
    // The two facts are recorded separately on purpose. `api` is the face the
    // relay chose; `supportsAnthropicMessages` is the vendor's own declaration.
    // A reader that only inspected the derived protocol could not tell a
    // vendor that publishes an Anthropic face from one that never did.
    const byKey = new Map(RELAY_MODEL_PRESETS.map(preset => [preset.catalogKey, preset]))
    for (const preset of RELAY_MODEL_PRESETS) {
      // Whatever the preference order produced, the declaration is the vendor's.
      if (preset.api === 'anthropic-messages') {
        expect({ key: preset.catalogKey, declared: preset.supportsAnthropicMessages })
          .toEqual({ key: preset.catalogKey, declared: true })
      }
    }
    // Vendors with no Anthropic-compatible Messages face declare none.
    for (const key of ['openai/gpt-6-astra', 'google/gemini-3.8-flash']) {
      if (!byKey.has(key)) continue
      expect({ key, declared: byKey.get(key)?.supportsAnthropicMessages })
        .toEqual({ key, declared: false })
    }
    // Every vendor the catalog ships is decided, one way or the other.
    expect(RELAY_MODEL_PRESETS.every(preset => typeof preset.supportsAnthropicMessages === 'boolean'))
      .toBe(true)
  })

  it('only sends a vendor that declares the Anthropic face to it', async () => {
    // The declaration check is what admits a credential to `/anthropic`. An
    // OpenAI-only vendor must never be asked there, whatever credential shape
    // the request carries.
    for (const token of ['sk-relay-key', 'iam-auth-token']) {
      vi.stubEnv(KEY_ENV, token)
      const server = await mockServer([{ events: textEvents }])
      const ctx = await harness({
        providers: { birdcoder: { apiKeyEnv: KEY_ENV, baseURL: server.url } },
      })
      await assemble(ctx, {
        provider: 'birdcoder',
        model: 'openai/gpt-6-astra',
        messages: [createUserMessage({ content: [{ type: 'text', text: 'hi' }], source: { kind: 'user' } })],
      })
      expect(server.paths).toHaveLength(1)
      expect(server.paths[0]).toMatch(/\/chat\/completions$/u)
      expect(server.paths[0]).not.toMatch(/messages/u)
      vi.unstubAllEnvs()
      vi.stubEnv('PI_TEST_KEY', token)
    }
  })

  it('moves only the refused request to the sibling face, not the whole vendor', async () => {
    // A gateway that refuses the credential on `/anthropic` must still let an
    // Anthropic-featured vendor answer, so that one request retries on the
    // sibling face — and nothing else changes.
    vi.stubEnv(KEY_ENV, 'iam-auth-token')
    // First request: the Anthropic face rejects the token. Second: the sibling
    // face answers the same turn normally.
    const server = await mockServer([
      { status: 401, body: JSON.stringify({ type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } }) },
      { events: textEvents },
    ])
    const ctx = await harness({
      providers: { birdcoder: { apiKeyEnv: KEY_ENV, baseURL: server.url } },
    })
    const result = await assemble(ctx, {
      provider: 'birdcoder',
      model: 'deepseek/deepseek-flash',
      messages: [createUserMessage({ content: [{ type: 'text', text: 'hi' }], source: { kind: 'user' } })],
    })

    expect(result.finish).toEqual({ kind: 'stop' })
    expect(result.message.content).toEqual([{ type: 'text', text: 'hello' }])
    // The Anthropic face was tried first and refused, then the sibling face
    // served the same request.
    expect(server.paths[0]).toMatch(/\/v1\/messages/u)
    expect(server.paths[1]).toMatch(/\/chat\/completions$/u)
    // The retry carries the vendor's own OpenAI dialect, not the Anthropic one.
    const retried = server.requests[1] as Record<string, unknown>
    expect(retried['model']).toBe('deepseek/deepseek-flash')
    expect(retried).not.toHaveProperty('anthropic_version')
  })
})
