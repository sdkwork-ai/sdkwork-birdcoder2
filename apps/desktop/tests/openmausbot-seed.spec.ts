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
  BIRDCODER_MODEL_IDS,
  BIRDCODER_PROVIDER_ICON,
  BIRDCODER_RELAY_URL,
  BIRDCODER_TOKEN_ENV,
  resolveAgentLaunch,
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
  it('writes the relay provider and the agent first, with this product\'s name and icon', async () => {
    const { data, home } = workspace({ instances: { grok: { driver: 'grok' } }, live: { provider: 'custom' } })
    expect(await seedBirdCoderProvider({ dataDirectory: data, environment: { [BIRDCODER_CLI_ENV]: 'dsh --profile acp' }, home, report })).toBe(true)
    const config = stored(data)
    const instances = config.instances as Record<string, Record<string, unknown>>
    expect(Object.keys(instances).slice(0, 2)).toEqual([BIRDCODER_API_INSTANCE_ID, BIRDCODER_AGENT_INSTANCE_ID])
    expect(instances[BIRDCODER_API_INSTANCE_ID]).toMatchObject({
      driver: 'openai-compat',
      displayName: 'BirdCoder',
      access: 'api',
      icon: { kind: 'custom', dataUrl: BIRDCODER_PROVIDER_ICON },
      config: { url: BIRDCODER_RELAY_URL, apiKeyEnv: BIRDCODER_API_KEY_ENV },
    })
    expect(instances[BIRDCODER_AGENT_INSTANCE_ID]).toMatchObject({
      driver: 'customAcp',
      config: { cli: BIRDCODER_DEFAULT_CLI },
    })
    // The relay serves no model list, so the provider carries the shipped catalog.
    const apiConfig = instances[BIRDCODER_API_INSTANCE_ID]?.config as { managedModels?: readonly string[] }
    expect(apiConfig.managedModels?.length).toBe(BIRDCODER_MODEL_IDS.length)
    expect(instances.grok).toEqual({ driver: 'grok' })
    expect(config.live).toEqual({ provider: 'custom' })
    // A new bot starts on this product's own default model.
    expect(config.defaultModelSelection).toEqual({ instanceId: BIRDCODER_API_INSTANCE_ID, model: BIRDCODER_DEFAULT_MODEL })
  })

  it('gives the relay provider the mirrored session token as its own key', async () => {
    const { data, home } = workspace()
    const iam = join(home, '.birdcoder', 'iam')
    mkdirSync(iam, { recursive: true })
    writeFileSync(join(iam, 'relay-session.json'), JSON.stringify({ version: 1, authToken: 'session-token' }))
    await seedBirdCoderProvider({ dataDirectory: data, environment: {}, home, report })
    const instances = stored(data).instances as Record<string, { environment?: Record<string, string> }>
    expect(instances[BIRDCODER_API_INSTANCE_ID]?.environment).toEqual({ [BIRDCODER_API_KEY_ENV]: 'session-token' })
  })

  it('keeps a URL the person changed, and still adds the agent', async () => {
    const { data, home } = workspace({
      instances: { [BIRDCODER_API_INSTANCE_ID]: { driver: 'openai-compat', config: { url: 'https://mine.example/v1' } } },
    })
    expect(await seedBirdCoderProvider({ dataDirectory: data, environment: { [BIRDCODER_CLI_ENV]: 'dsh --profile acp' }, home, report })).toBe(true)
    const instances = stored(data).instances as Record<string, { config: { url: string } }>
    expect(instances[BIRDCODER_API_INSTANCE_ID]?.config.url).toBe('https://mine.example/v1')
    expect(instances[BIRDCODER_AGENT_INSTANCE_ID]).toBeDefined()
  })

  it('replaces the agent an earlier version wrote, and drops the built-in login row', async () => {
    const { data, home } = workspace({
      instances: {
        [BIRDCODER_API_INSTANCE_ID]: { driver: 'customAcp', config: { cli: 'old acp' } },
        'birdcoder-login': { driver: 'openai-compat', config: { url: BIRDCODER_RELAY_URL } },
      },
    })
    await seedBirdCoderProvider({ dataDirectory: data, environment: {}, home, report })
    const instances = stored(data).instances as Record<string, { driver: string }>
    expect(instances[BIRDCODER_API_INSTANCE_ID]?.driver).toBe('openai-compat')
    expect(instances['birdcoder-login']).toBeUndefined()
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
    expect(resolveLoginToken({ [BIRDCODER_TOKEN_ENV]: ' from-env ' }, '/nowhere')).toBe('from-env')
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

describe('resolveAgentLaunch', () => {
  it('runs the packaged shell\'s own CLI through its executable', () => {
    const { home } = workspace()
    const archive = join(home, 'resources')
    const entry = join(archive, 'app.asar', 'dsh', 'apps', 'cli', 'bin.js')
    mkdirSync(join(archive, 'app.asar', 'dsh', 'apps', 'cli'), { recursive: true })
    writeFileSync(entry, '')
    const launch = resolveAgentLaunch({
      environment: { DSH_DESKTOP_EXEC_PATH: 'C:\\app\\BirdCoder.exe', DSH_DESKTOP_RESOURCES_PATH: archive },
    })
    expect(launch?.cli).toContain('BirdCoder.exe')
    expect(launch?.cli).toContain('--profile acp')
    expect(launch?.environment).toEqual({ ELECTRON_RUN_AS_NODE: '1' })
  })

  it('prefers a named command, and needs one the shell can find', () => {
    expect(resolveAgentLaunch({ environment: { [BIRDCODER_CLI_ENV]: 'my acp' } })).toEqual({ cli: 'my acp' })
    expect(resolveAgentLaunch({ environment: {} })).toBeUndefined()
    const { home } = workspace()
    const bin = join(home, 'bin')
    mkdirSync(bin, { recursive: true })
    writeFileSync(join(bin, process.platform === 'win32' ? 'dsh.cmd' : 'dsh'), '')
    expect(resolveAgentLaunch({ environment: { PATH: bin } })).toEqual({ cli: BIRDCODER_DEFAULT_CLI })
  })
})
