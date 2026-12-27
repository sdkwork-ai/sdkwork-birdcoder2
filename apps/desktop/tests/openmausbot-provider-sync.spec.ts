import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { readComposedProviders } from '../src/openmausbot/composition.ts'
import { mirroredInstanceId, providerInstances, syncComposedProviders } from '../src/openmausbot/provider-sync.ts'
import type { BotBrandProfile } from '../src/openmausbot/profile.ts'

const created: string[] = []

function scratch(): string {
  const directory = mkdtempSync(join(tmpdir(), 'omb-sync-test-'))
  created.push(directory)
  return directory
}

/** A profile patch declaring the routes the user added through the Models page. */
const PATCH = `
- id: llm-pi-ai
  config:
    providers:
      birdcoder:
        apiKeyEnv: BIRDCODER_API_KEY
      deepseek-official:
        displayName: DeepSeek Official
        apiKeyEnv: DEEPSEEK_API_KEY
        baseURL: https://api.deepseek.com/v1
        api: openai-completions
        models:
          - id: deepseek-chat
          - id: deepseek-reasoner
      claude-official:
        displayName: Claude
        apiKeyEnv: ANTHROPIC_API_KEY
        baseURL: https://api.anthropic.com
        api: anthropic-messages
        models:
          - id: claude-sonnet
`

const PROFILE: BotBrandProfile = {
  key: 'birdcoder',
  displayName: 'BirdCoder',
  relayUrl: 'https://api.birdcoder.com/v1',
  iconDataUrl: 'data:image/png;base64,AAAA',
  defaultModel: 'deepseek/deepseek-flash',
  homeDirName: '.birdcoder',
  credentialEnv: 'BIRDCODER_API_KEY',
  tokenEnv: 'BIRDCODER_AUTH_TOKEN',
  models: ['deepseek/deepseek-flash'],
}

const reports: string[] = []
const report = (message: string): void => { reports.push(message) }

afterEach(() => {
  while (created.length > 0) rmSync(created.pop() as string, { recursive: true, force: true })
  reports.length = 0
})

describe('readComposedProviders', () => {
  it('reads every route a layer declares, keeping the last layer\'s value', () => {
    const root = scratch()
    const base = join(root, 'bundle.yml')
    const patch = join(root, 'cordis.patch.yml')
    writeFileSync(base, '- id: llm-pi-ai\n  config:\n    providers:\n      birdcoder:\n        apiKeyEnv: BIRDCODER_API_KEY\n')
    writeFileSync(patch, PATCH)
    const routes = readComposedProviders([base, patch], report)
    expect(Object.keys(routes).sort()).toEqual(['birdcoder', 'claude-official', 'deepseek-official'])
    expect(routes['deepseek-official']).toMatchObject({
      displayName: 'DeepSeek Official',
      baseURL: 'https://api.deepseek.com/v1',
      api: 'openai-completions',
      models: ['deepseek-chat', 'deepseek-reasoner'],
    })
    expect(routes['claude-official']?.api).toBe('anthropic-messages')
  })

  it('reports a layer it cannot read, and keeps the others', () => {
    const root = scratch()
    const broken = join(root, 'broken.yml')
    const patch = join(root, 'cordis.patch.yml')
    writeFileSync(broken, 'a: [unclosed')
    writeFileSync(patch, PATCH)
    const routes = readComposedProviders([broken, patch], report)
    expect(Object.keys(routes)).toContain('deepseek-official')
    expect(reports.join(' ')).toContain('could not read')
  })
})

describe('providerInstances', () => {
  it('mirrors the chat routes and skips the relay and the protocols it cannot speak', () => {
    const routes = readComposedProviders([], report)
    expect(routes).toEqual({})
    const instances = providerInstances(PROFILE, {
      birdcoder: { id: 'birdcoder', displayName: 'BirdCoder', baseURL: PROFILE.relayUrl, apiKeyEnv: 'X', api: 'openai-completions', models: [] },
      'deepseek-official': { id: 'deepseek-official', displayName: 'DeepSeek Official', baseURL: 'https://api.deepseek.com/v1', apiKeyEnv: 'DEEPSEEK_API_KEY', api: 'openai-completions', models: ['deepseek-chat'] },
      'claude-official': { id: 'claude-official', displayName: 'Claude', baseURL: 'https://api.anthropic.com', apiKeyEnv: 'ANTHROPIC_API_KEY', api: 'anthropic-messages', models: [] },
    }, report)
    expect(Object.keys(instances)).toEqual([mirroredInstanceId(PROFILE, 'deepseek-official')])
    expect(instances[mirroredInstanceId(PROFILE, 'deepseek-official')]).toMatchObject({
      driver: 'openai-compat',
      displayName: 'DeepSeek Official',
      icon: { kind: 'custom', dataUrl: PROFILE.iconDataUrl },
      config: { url: 'https://api.deepseek.com/v1', apiKeyEnv: 'DEEPSEEK_API_KEY', managedModels: ['deepseek-chat'] },
    })
    expect(reports.join(' ')).toContain('anthropic-messages')
  })
})

describe('syncComposedProviders', () => {
  it('writes a route the product added, and drops one it removed', () => {
    const root = scratch()
    const dataDirectory = root
    const patch = join(root, 'cordis.patch.yml')
    writeFileSync(patch, PATCH)
    writeFileSync(join(dataDirectory, 'config.json'), JSON.stringify({
      instances: {
        birdcoder: { driver: 'openai-compat' },
        'birdcoder-old-route': { driver: 'openai-compat' },
        'hand-made': { driver: 'customAcp' },
      },
    }))
    const result = syncComposedProviders({ dataDirectory, profile: PROFILE, files: [patch], report })
    const config = JSON.parse(readFileSync(join(dataDirectory, 'config.json'), 'utf8')) as { instances: Record<string, unknown> }
    expect(result.written).toEqual([mirroredInstanceId(PROFILE, 'deepseek-official')])
    expect(result.dropped).toEqual(['birdcoder-old-route'])
    expect(Object.keys(config.instances).sort()).toEqual(['birdcoder', 'birdcoder-deepseek-official', 'hand-made'])
    // A second pass finds nothing to do.
    expect(syncComposedProviders({ dataDirectory, profile: PROFILE, files: [patch], report }))
      .toEqual({ written: [], dropped: [] })
  })

  it('leaves a configuration it cannot parse untouched', () => {
    const root = scratch()
    writeFileSync(join(root, 'cordis.patch.yml'), PATCH)
    writeFileSync(join(root, 'config.json'), '{ not json')
    const result = syncComposedProviders({ dataDirectory: root, profile: PROFILE, files: [join(root, 'cordis.patch.yml')], report })
    expect(result).toEqual({ written: [], dropped: [] })
    expect(readFileSync(join(root, 'config.json'), 'utf8')).toBe('{ not json')
  })

  it('creates the data directory when mirroring routes into a first-run workspace', () => {
    const root = scratch()
    const patch = join(root, 'cordis.patch.yml')
    const dataDirectory = join(root, 'not-created-yet', '.openmausbot')
    writeFileSync(patch, PATCH)
    const result = syncComposedProviders({ dataDirectory, profile: PROFILE, files: [patch], report })
    expect(result.written).toEqual([mirroredInstanceId(PROFILE, 'deepseek-official')])
    const config = JSON.parse(readFileSync(join(dataDirectory, 'config.json'), 'utf8')) as { instances: Record<string, unknown> }
    expect(config.instances[mirroredInstanceId(PROFILE, 'deepseek-official')]).toBeDefined()
  })
})
