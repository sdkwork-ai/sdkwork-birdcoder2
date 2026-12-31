import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  BIRDCODER_BRAND,
  BIRDCODER_DEFAULT_CLI,
  BOT_ACP_CLI_ENV,
  BOT_BRAND_ENV,
  agentInstanceId,
  relayInstanceId,
  resolveAgentLaunch,
  resolveBirdCoderModels,
  resolveBotBrandProfile,
  resolveLoginToken,
  seedBirdCoderProvider,
} from '../src/openmausbot/seed.ts'
import type { BotBrandProfile } from '../src/openmausbot/seed.ts'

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

/** A second OEM: another name, another relay, another home, its own icon and model. */
const OTHER_BRAND: BotBrandProfile = {
  key: 'acmebot',
  displayName: 'AcmeBot',
  relayUrl: 'https://relay.acme.example/v1',
  iconDataUrl: 'data:image/png;base64,AAAA',
  defaultModel: 'acme/standard',
  homeDirName: '.acmebot',
  credentialEnv: 'ACMEBOT_API_KEY',
  tokenEnv: 'ACMEBOT_AUTH_TOKEN',
  models: ['acme/standard', 'acme/pro'],
}

const reports: string[] = []
const report = (message: string): void => { reports.push(message) }

afterEach(() => {
  while (created.length > 0) rmSync(created.pop() as string, { recursive: true, force: true })
  reports.length = 0
})

describe('seedBirdCoderProvider', () => {
  it('writes the relay provider and the agent first, from the brand profile', async () => {
    const { data, home } = workspace({ instances: { grok: { driver: 'grok' } }, live: { provider: 'custom' } })
    expect(await seedBirdCoderProvider({ dataDirectory: data, environment: { [BOT_ACP_CLI_ENV]: 'dsh --profile acp' }, home, report })).toBe(true)
    const config = stored(data)
    const instances = config.instances as Record<string, Record<string, unknown>>
    expect(Object.keys(instances).slice(0, 2)).toEqual([relayInstanceId(BIRDCODER_BRAND), agentInstanceId(BIRDCODER_BRAND)])
    expect(instances[relayInstanceId(BIRDCODER_BRAND)]).toMatchObject({
      driver: 'openai-compat',
      displayName: BIRDCODER_BRAND.displayName,
      access: 'api',
      icon: { kind: 'custom', dataUrl: BIRDCODER_BRAND.iconDataUrl },
      config: { url: BIRDCODER_BRAND.relayUrl, apiKeyEnv: BIRDCODER_BRAND.credentialEnv },
    })
    expect(instances[agentInstanceId(BIRDCODER_BRAND)]).toMatchObject({
      driver: 'customAcp',
      config: { cli: BIRDCODER_DEFAULT_CLI },
    })
    const apiConfig = instances[relayInstanceId(BIRDCODER_BRAND)]?.config as { managedModels?: readonly string[] }
    expect(apiConfig.managedModels?.length).toBe(BIRDCODER_BRAND.models.length)
    // The brand's own model leads the list and is the instance default, so neither
    // a "first entry" reader nor the application listing can start a bot on another.
    const relayConfig = instances[relayInstanceId(BIRDCODER_BRAND)]?.config as { managedModels?: readonly string[]; model?: string }
    expect(relayConfig.managedModels?.[0]).toBe(BIRDCODER_BRAND.defaultModel)
    expect(relayConfig.model).toBe(BIRDCODER_BRAND.defaultModel)
    // A new bot works in its own browser: this computer is never granted here.
    expect((config.newBotDefaults as { profile?: { computer?: string } }).profile?.computer).toBe('browser')
    expect(instances.grok).toEqual({ driver: 'grok' })
    expect(config.live).toEqual({ provider: 'custom' })
    expect(config.defaultModelSelection).toEqual({ instanceId: relayInstanceId(BIRDCODER_BRAND), model: BIRDCODER_BRAND.defaultModel })
  })

  it('writes a second brand entirely from its profile, and prunes the first brand\'s rows', async () => {
    const { data, home } = workspace({
      instances: {
        [relayInstanceId(BIRDCODER_BRAND)]: { driver: 'openai-compat' },
        'birdcoder-login': { driver: 'openai-compat' },
      },
    })
    await seedBirdCoderProvider({ dataDirectory: data, profile: OTHER_BRAND, environment: {}, home, report })
    const config = stored(data)
    const instances = config.instances as Record<string, Record<string, unknown>>
    expect(instances[BIRDCODER_BRAND.key]).toBeUndefined()
    expect(instances['birdcoder-login']).toBeUndefined()
    const relay = instances[relayInstanceId(OTHER_BRAND)]
    expect(relay).toMatchObject({
      displayName: 'AcmeBot',
      icon: { kind: 'custom', dataUrl: OTHER_BRAND.iconDataUrl },
      config: { url: OTHER_BRAND.relayUrl, apiKeyEnv: OTHER_BRAND.credentialEnv },
    })
    expect((relay?.config as { managedModels: readonly string[] }).managedModels).toEqual(OTHER_BRAND.models)
    expect(config.defaultModelSelection).toEqual({ instanceId: relayInstanceId(OTHER_BRAND), model: OTHER_BRAND.defaultModel })
  })

  it('repairs a selection that names a provider this brand no longer writes', async () => {
    const { data, home } = workspace({
      instances: { 'birdcoder-login': { driver: 'openai-compat' } },
      defaultModelSelection: { instanceId: 'birdcoder-login', model: 'deepseek/deepseek-flash' },
    })
    await seedBirdCoderProvider({ dataDirectory: data, environment: {}, home, report })
    expect(stored(data).defaultModelSelection)
      .toEqual({ instanceId: relayInstanceId(BIRDCODER_BRAND), model: BIRDCODER_BRAND.defaultModel })
  })

  it('gives the relay provider the mirrored session token under the variable its driver reads', async () => {
    const { data, home } = workspace()
    const iam = join(home, OTHER_BRAND.homeDirName, 'iam')
    mkdirSync(iam, { recursive: true })
    writeFileSync(join(iam, 'relay-session.json'), JSON.stringify({ version: 1, authToken: 'session-token' }))
    await seedBirdCoderProvider({ dataDirectory: data, profile: OTHER_BRAND, environment: {}, home, report })
    const instances = stored(data).instances as Record<string, { environment?: Record<string, string> }>
    expect(instances[relayInstanceId(OTHER_BRAND)]?.environment).toEqual({ [OTHER_BRAND.credentialEnv]: 'session-token' })
  })

  it('keeps a URL the person changed, and still adds the agent', async () => {
    const { data, home } = workspace({
      instances: { [relayInstanceId(BIRDCODER_BRAND)]: { driver: 'openai-compat', config: { url: 'https://mine.example/v1' } } },
    })
    expect(await seedBirdCoderProvider({ dataDirectory: data, environment: { [BOT_ACP_CLI_ENV]: 'dsh --profile acp' }, home, report })).toBe(true)
    const instances = stored(data).instances as Record<string, { config: { url: string } }>
    expect(instances[relayInstanceId(BIRDCODER_BRAND)]?.config.url).toBe('https://mine.example/v1')
    expect(instances[agentInstanceId(BIRDCODER_BRAND)]).toBeDefined()
  })

  it('drops an agent row whose command no longer resolves', async () => {
    const { data, home } = workspace({
      instances: { [agentInstanceId(BIRDCODER_BRAND)]: { driver: 'customAcp', config: { cli: 'gone acp' } } },
    })
    await seedBirdCoderProvider({ dataDirectory: data, environment: {}, home, report })
    expect((stored(data).instances as Record<string, unknown>)[agentInstanceId(BIRDCODER_BRAND)]).toBeUndefined()
  })

  it('keeps the work location a person chose for new bots', async () => {
    const { data, home } = workspace({ newBotDefaults: { profile: { computer: 'off' }, memory: {}, skills: [], routines: [] } })
    await seedBirdCoderProvider({ dataDirectory: data, environment: {}, home, report })
    expect((stored(data).newBotDefaults as { profile: { computer: string } }).profile.computer).toBe('off')
  })

  it('leaves a configuration it cannot parse untouched', async () => {
    const { data, home } = workspace()
    writeFileSync(join(data, 'config.json'), '{ not json', 'utf8')
    expect(await seedBirdCoderProvider({ dataDirectory: data, environment: {}, home, report })).toBe(false)
    expect(readFileSync(join(data, 'config.json'), 'utf8')).toBe('{ not json')
    expect(reports.join(' ')).toContain('left config.json alone')
  })

  it('creates the data directory when seeding a first-run workspace', async () => {
    const { data, home } = workspace()
    const fresh = join(data, 'not-created-yet', '.openmausbot')
    expect(await seedBirdCoderProvider({ dataDirectory: fresh, environment: {}, home, report })).toBe(true)
    expect((stored(fresh).instances as Record<string, unknown>)[relayInstanceId(BIRDCODER_BRAND)]).toBeDefined()
  })
})

describe('resolveBotBrandProfile', () => {
  it('takes the shell\'s brand facts, deriving the relay from its gateway', () => {
    const profile = resolveBotBrandProfile({
      environment: {},
      shell: { key: 'acme', displayName: 'AcmeBot', homeDirName: '.acme', gatewayUrl: 'https://api.acme.example/app/v3/api/x' },
    })
    expect(profile).toMatchObject({
      key: 'acme',
      displayName: 'AcmeBot',
      homeDirName: '.acme',
      relayUrl: 'https://api.acme.example/v1',
    })
    // Values the shell did not state keep the shipped brand's.
    expect(profile.defaultModel).toBe(BIRDCODER_BRAND.defaultModel)
    expect(profile.iconDataUrl).toBe(BIRDCODER_BRAND.iconDataUrl)
  })

  it('lets a deployment restate any field, and ignores a malformed restatement', () => {
    const restated = resolveBotBrandProfile({
      environment: { [BOT_BRAND_ENV]: JSON.stringify({ displayName: 'Restated', relayUrl: 'https://r.example/v1', models: ['r/one'] }) },
      report,
    })
    expect(restated.displayName).toBe('Restated')
    expect(restated.relayUrl).toBe('https://r.example/v1')
    expect(restated.models).toEqual(['r/one'])
    const broken = resolveBotBrandProfile({ environment: { [BOT_BRAND_ENV]: '{nope' }, report })
    expect(broken.displayName).toBe(BIRDCODER_BRAND.displayName)
    expect(reports.join(' ')).toContain('is not JSON')
  })
})

describe('resolveBirdCoderModels', () => {
  it('prefers the relay\'s answer and falls back to the brand catalog', async () => {
    const { env } = { env: { [OTHER_BRAND.credentialEnv]: 'key' } }
    const answered = await resolveBirdCoderModels({
      profile: OTHER_BRAND, environment: env, home: '/nowhere',
      fetch: async () => new Response(JSON.stringify({ data: [{ id: 'relay/one' }, { id: 'relay/two' }] }), { status: 200 }),
    })
    expect(answered).toEqual(['relay/one', 'relay/two'])
    const empty = await resolveBirdCoderModels({
      profile: OTHER_BRAND, environment: env, home: '/nowhere',
      fetch: async () => new Response(JSON.stringify({ data: [] }), { status: 200 }),
    })
    expect(empty).toEqual(OTHER_BRAND.models)
    const failing = await resolveBirdCoderModels({
      profile: OTHER_BRAND, environment: env, home: '/nowhere',
      fetch: async () => { throw new Error('offline') },
    })
    expect(failing).toEqual(OTHER_BRAND.models)
  })
})

describe('resolveLoginToken', () => {
  it('prefers an explicit token, then reads the mirrored session', () => {
    expect(resolveLoginToken(OTHER_BRAND, { [OTHER_BRAND.tokenEnv]: ' from-env ' }, '/nowhere')).toBe('from-env')
    const { home } = workspace()
    expect(resolveLoginToken(OTHER_BRAND, {}, home)).toBeUndefined()
    const iam = join(home, OTHER_BRAND.homeDirName, 'iam')
    mkdirSync(iam, { recursive: true })
    writeFileSync(join(iam, 'relay-session.json'), JSON.stringify({ authToken: 'mirrored' }))
    expect(resolveLoginToken(OTHER_BRAND, {}, home)).toBe('mirrored')
  })

  it('never reads the upstream ~/.dsh session for another brand and honors an explicit DSH_HOME', () => {
    const { home } = workspace()
    const upstream = join(home, '.dsh', 'iam')
    mkdirSync(upstream, { recursive: true })
    writeFileSync(join(upstream, 'relay-session.json'), JSON.stringify({ authToken: 'upstream-token' }))
    expect(resolveLoginToken(OTHER_BRAND, {}, home)).toBeUndefined()

    const declared = join(home, 'custom-home')
    const iam = join(declared, 'iam')
    mkdirSync(iam, { recursive: true })
    writeFileSync(join(iam, 'relay-session.json'), JSON.stringify({ authToken: 'declared-token' }))
    expect(resolveLoginToken(OTHER_BRAND, { DSH_HOME: declared }, home)).toBe('declared-token')
  })
})

describe('resolveAgentLaunch', () => {
  it('runs the packaged shell\'s own CLI through its executable', () => {
    const { home } = workspace()
    const archive = join(home, 'resources')
    const entry = join(archive, 'app.asar', 'dsh', 'apps', 'cli', 'bin.js')
    mkdirSync(join(archive, 'app.asar', 'dsh', 'apps', 'cli'), { recursive: true })
    writeFileSync(entry, '')
    const launch = resolveAgentLaunch({ DSH_DESKTOP_EXEC_PATH: 'C:\\app\\AcmeBot.exe', DSH_DESKTOP_RESOURCES_PATH: archive })
    expect(launch?.cli).toContain('AcmeBot.exe')
    expect(launch?.cli).toContain('--profile acp')
    expect(launch?.environment).toEqual({ ELECTRON_RUN_AS_NODE: '1' })
  })

  it('prefers a named command, and needs one the shell can find', () => {
    expect(resolveAgentLaunch({ [BOT_ACP_CLI_ENV]: 'my acp' })).toEqual({ cli: 'my acp' })
    expect(resolveAgentLaunch({})).toBeUndefined()
    const { home } = workspace()
    const bin = join(home, 'bin')
    mkdirSync(bin, { recursive: true })
    writeFileSync(join(bin, process.platform === 'win32' ? 'dsh.cmd' : 'dsh'), '')
    expect(resolveAgentLaunch({ PATH: bin })).toEqual({ cli: BIRDCODER_DEFAULT_CLI })
  })
})
