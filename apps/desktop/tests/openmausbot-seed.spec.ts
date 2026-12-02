import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  BIRDCODER_AGENT_INSTANCE_ID,
  BIRDCODER_API_INSTANCE_ID,
  BIRDCODER_API_KEY_ENV,
  BIRDCODER_CLI_ENV,
  BIRDCODER_DEFAULT_CLI,
  BIRDCODER_DEFAULT_MODEL,
  BIRDCODER_LOGIN_INSTANCE_ID,
  BIRDCODER_MODEL_IDS,
  BIRDCODER_PROVIDER_ICON,
  BIRDCODER_RELAY_URL,
  BIRDCODER_TOKEN_ENV,
  resolveLoginToken,
  seedBirdCoderProvider,
} from '../src/openmausbot/seed.ts'

const created: string[] = []

function workspace(config?: unknown): { data: string; home: string } {
  const root = mkdtempSync(join(tmpdir(), 'omb-seed-test-'))
  created.push(root)
  const data = join(root, 'data')
  const home = join(root, 'home')
  mkdirSync(data, { recursive: true })
  mkdirSync(home, { recursive: true })
  if (config !== undefined) writeFileSync(join(data, 'config.json'), JSON.stringify(config), 'utf8')
  return { data, home }
}

function stored(data: string): Record<string, unknown> {
  return JSON.parse(readFileSync(join(data, 'config.json'), 'utf8')) as Record<string, unknown>
}

const reports: string[] = []
const report = (message: string): void => { reports.push(message) }

afterEach(() => {
  while (created.length > 0) rmSync(created.pop() as string, { recursive: true, force: true })
  reports.length = 0
})

describe('seedBirdCoderProvider', () => {
  it('writes both relay modes and the agent first, each with BirdCoder\'s name and icon', async () => {
    const { data, home } = workspace({ instances: { grok: { driver: 'grok' } }, live: { provider: 'custom' } })
    expect(await seedBirdCoderProvider({ dataDirectory: data, environment: {}, home, report })).toBe(true)
    const config = stored(data)
    const instances = config.instances as Record<string, Record<string, unknown>>
    expect(Object.keys(instances).slice(0, 3)).toEqual([
      BIRDCODER_API_INSTANCE_ID,
      BIRDCODER_LOGIN_INSTANCE_ID,
      BIRDCODER_AGENT_INSTANCE_ID,
    ])
    expect(instances[BIRDCODER_API_INSTANCE_ID]).toMatchObject({
      driver: 'openai-compat',
      displayName: 'BirdCoder',
      access: 'api',
      icon: { kind: 'custom', dataUrl: BIRDCODER_PROVIDER_ICON },
      config: { url: BIRDCODER_RELAY_URL, apiKeyEnv: BIRDCODER_API_KEY_ENV },
    })
    expect(instances[BIRDCODER_LOGIN_INSTANCE_ID]).toMatchObject({
      driver: 'openai-compat',
      config: { url: BIRDCODER_RELAY_URL, apiKeyEnv: BIRDCODER_TOKEN_ENV },
    })
    expect(instances[BIRDCODER_AGENT_INSTANCE_ID]).toMatchObject({
      driver: 'customAcp',
      config: { cli: BIRDCODER_DEFAULT_CLI },
    })
    // The relay serves no model list, so both providers carry the shipped catalog.
    const apiConfig = instances[BIRDCODER_API_INSTANCE_ID]?.config as { managedModels?: readonly string[] }
    const loginConfig = instances[BIRDCODER_LOGIN_INSTANCE_ID]?.config as { managedModels?: readonly string[] }
    expect(apiConfig.managedModels?.length).toBe(BIRDCODER_MODEL_IDS.length)
    expect(loginConfig.managedModels?.length).toBe(BIRDCODER_MODEL_IDS.length)
    expect(instances.grok).toEqual({ driver: 'grok' })
    expect(config.live).toEqual({ provider: 'custom' })
    // A new bot starts on this product's own default model.
    expect(config.defaultModelSelection).toEqual({ instanceId: BIRDCODER_LOGIN_INSTANCE_ID, model: BIRDCODER_DEFAULT_MODEL })
  })

  it('gives the login provider the mirrored session token as its own environment', async () => {
    const { data, home } = workspace()
    const iam = join(home, '.birdcoder', 'iam')
    mkdirSync(iam, { recursive: true })
    writeFileSync(join(iam, 'relay-session.json'), JSON.stringify({ version: 1, authToken: 'session-token' }))
    await seedBirdCoderProvider({ dataDirectory: data, environment: {}, home, report })
    const instances = stored(data).instances as Record<string, { environment?: Record<string, string> }>
    expect(instances[BIRDCODER_LOGIN_INSTANCE_ID]?.environment).toEqual({ [BIRDCODER_TOKEN_ENV]: 'session-token' })
    // The API-key provider never carries a token.
    expect(instances[BIRDCODER_API_INSTANCE_ID]?.environment).toBeUndefined()
  })

  it('leaves both relay providers alone once they exist', async () => {
    const { data, home } = workspace({
      instances: {
        [BIRDCODER_API_INSTANCE_ID]: { driver: 'openai-compat', config: { url: 'https://mine.example/v1' } },
        [BIRDCODER_LOGIN_INSTANCE_ID]: { driver: 'openai-compat', config: { url: 'https://mine.example/v1' } },
      },
    })
    expect(await seedBirdCoderProvider({ dataDirectory: data, environment: {}, home, report })).toBe(true)
    const instances = stored(data).instances as Record<string, { config: { url: string } }>
    expect(instances[BIRDCODER_API_INSTANCE_ID]?.config.url).toBe('https://mine.example/v1')
    // The agent provider had not been written yet, so it is added.
    expect(instances[BIRDCODER_AGENT_INSTANCE_ID]).toBeDefined()
  })

  it('replaces the agent provider an earlier version wrote under the API id', async () => {
    const { data, home } = workspace({
      instances: { [BIRDCODER_API_INSTANCE_ID]: { driver: 'customAcp', config: { cli: 'old acp' } } },
    })
    await seedBirdCoderProvider({ dataDirectory: data, environment: {}, home, report })
    const instances = stored(data).instances as Record<string, { driver: string }>
    expect(instances[BIRDCODER_API_INSTANCE_ID]?.driver).toBe('openai-compat')
  })

  it('takes the agent command from the environment', async () => {
    const { data, home } = workspace()
    await seedBirdCoderProvider({ dataDirectory: data, environment: { [BIRDCODER_CLI_ENV]: '  birdcoder acp  ' }, home, report })
    const instances = stored(data).instances as Record<string, { config: { cli: string } }>
    expect(instances[BIRDCODER_AGENT_INSTANCE_ID]?.config.cli).toBe('birdcoder acp')
  })

  it('leaves a configuration it cannot parse untouched', async () => {
    const { data, home } = workspace()
    writeFileSync(join(data, 'config.json'), '{ not json', 'utf8')
    expect(await seedBirdCoderProvider({ dataDirectory: data, environment: {}, home, report })).toBe(false)
    expect(readFileSync(join(data, 'config.json'), 'utf8')).toBe('{ not json')
    expect(reports.join(' ')).toContain('left config.json alone')
  })
})

describe('resolveLoginToken', () => {
  it('prefers an explicit environment token', () => {
    expect(resolveLoginToken({ [BIRDCODER_TOKEN_ENV]: ' from-env ' }, '/nowhere'))
      .toBe('from-env')
  })

  it('reads the mirrored session, and answers undefined without one', () => {
    const { home } = workspace()
    expect(resolveLoginToken({}, home)).toBeUndefined()
    const iam = join(home, '.birdcoder', 'iam')
    mkdirSync(iam, { recursive: true })
    writeFileSync(join(iam, 'relay-session.json'), JSON.stringify({ authToken: 'mirrored' }))
    expect(resolveLoginToken({}, home)).toBe('mirrored')
  })
})
