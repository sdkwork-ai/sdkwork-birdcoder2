/**
 * BirdCoder as one of the embedded application's providers — written from a
 * brand profile rather than from constants.
 *
 * The application keeps its engine instances in `<data directory>/config.json`
 * and accepts a provider from that file alone: an `openai-compat` instance names
 * its relay URL, the variable holding its key, a display name, an icon and,
 * optionally, a fixed model list (`server/config.ts` instance schema,
 * `server/drivers/openai-compat.ts`). Every one of those values comes from the
 * {@link BotBrandProfile} the integration supplies, so a second OEM renames the
 * product, moves the relay and swaps the icon without touching this module.
 *
 * The relay is OpenAI-compatible and accepts either an API key issued by it or
 * the signed-in session token as its bearer credential
 * (`packages/llm/llm-pi-ai/src/relay.ts`, `packages/credentials/birdcoder-account`),
 * so one provider covers both ways in: a key the person adds wins, and until then
 * the mirrored login token stands as that provider's key.
 *
 * The agent route (any ACP CLI) joins only when its command resolves, because a
 * row that cannot start would push the ready providers into the collapsed
 * settings section.
 *
 * Entries are written once. An instance the person has since edited is left
 * alone, except entries this module itself wrote in an earlier shape.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import {
  BIRDCODER_BRAND,
  BOT_ACP_CLI_ENV,
  BOT_TOKEN_ENV,
  type BotBrandProfile,
} from './profile.ts'

export type { BotBrandProfile } from './profile.ts'
export {
  BIRDCODER_BRAND,
  BOT_ACP_CLI_ENV,
  BOT_BRAND_ENV,
  BOT_TOKEN_ENV,
  relayFromGateway,
  resolveBotBrandProfile,
} from './profile.ts'

/** How long model discovery may take before the shipped catalog answers instead. */
const MODEL_DISCOVERY_TIMEOUT_MS = 4000

/**
 * The command the agent route runs when nothing overrides it.
 *
 * `dsh --profile acp` starts this product's own ACP server over stdio (see
 * `packages/acp/acp/README.md`); a deployment that ships a different launcher
 * names it with {@link BOT_ACP_CLI_ENV}.
 */
export const BIRDCODER_DEFAULT_CLI = 'dsh --profile acp'

/** Instance id of the relay provider for a brand key. */
export function relayInstanceId(profile: BotBrandProfile): string {
  return profile.key
}

/** Instance id of the agent provider for a brand key. */
export function agentInstanceId(profile: BotBrandProfile): string {
  return `${profile.key}-agent`
}

/** Every instance this module writes, in the order they lead the application's list. */
export async function birdCoderInstances(options: {
  readonly profile: BotBrandProfile
  readonly environment: NodeJS.ProcessEnv
  readonly home?: string
  readonly fetch?: typeof fetch
}): Promise<Record<string, unknown>> {
  const { profile } = options
  const token = resolveLoginToken(profile, options.environment, options.home)
  const models = await resolveBirdCoderModels(options)
  const agent = resolveAgentLaunch(options.environment)
  const relay: Record<string, unknown> = {
    driver: 'openai-compat',
    displayName: profile.displayName,
    icon: { kind: 'custom', dataUrl: profile.iconDataUrl },
    access: 'api',
    config: {
      url: profile.relayUrl,
      apiKeyEnv: profile.credentialEnv,
      // The relay answers `/v1/models` with an empty list for a valid session, so
      // the catalog this brand ships stands in when discovery returns nothing.
      // The brand's own model leads the list: a reader that takes the first entry,
      // and the application's own listing order, both land on it.
      managedModels: [profile.defaultModel, ...models.filter(model => model !== profile.defaultModel)],
      // And it is this instance's default, so a bot without a saved selection
      // starts on it rather than on whatever the catalog happens to lead with.
      model: profile.defaultModel,
    },
  }
  // One provider, two ways in: a key the person adds is `config.key` and wins;
  // until then the signed-in session token stands as this provider's key, so the
  // row is ready out of the box instead of asking to be set up. The variable must
  // be the one `apiKeyEnv` names: that is the only one the driver reads.
  if (token !== undefined) relay.environment = { [profile.credentialEnv]: token }
  const agentInstance: Record<string, unknown> | undefined = agent === undefined ? undefined : {
    driver: 'customAcp',
    displayName: `${profile.displayName}（Agent）`,
    icon: { kind: 'custom', dataUrl: profile.iconDataUrl },
    access: 'custom',
    config: { cli: agent.cli },
    ...(agent.environment === undefined ? {} : { environment: agent.environment }),
  }
  return agentInstance === undefined
    ? { [relayInstanceId(profile)]: relay }
    : { [relayInstanceId(profile)]: relay, [agentInstanceId(profile)]: agentInstance }
}

/**
 * The models the provider offers: the relay's own answer first, else the catalog.
 *
 * The catalog this product ships as `relay-models.generated.ts` is the projection
 * of `sdkwork-models`; the relay currently answers `/v1/models` with an empty list,
 * so the catalog is what keeps the picker useful.
 * @param options - brand profile, launch environment, home directory, and an injectable fetch.
 * @returns the model ids the provider should list, in picker order.
 */
export async function resolveBirdCoderModels(options: {
  readonly profile: BotBrandProfile
  readonly environment: NodeJS.ProcessEnv
  readonly home?: string
  readonly fetch?: typeof fetch
}): Promise<readonly string[]> {
  const { profile } = options
  const credential = (options.environment[profile.credentialEnv] ?? '').trim()
    || resolveLoginToken(profile, options.environment, options.home)
  if (credential === undefined || credential === '') return profile.models
  const send = options.fetch ?? fetch
  try {
    const response = await send(`${profile.relayUrl}/models`, {
      headers: { authorization: `Bearer ${credential}` },
      signal: AbortSignal.timeout(MODEL_DISCOVERY_TIMEOUT_MS),
    })
    if (!response.ok) return profile.models
    const body: unknown = await response.json()
    const data = (body as { data?: unknown }).data
    if (!Array.isArray(data)) return profile.models
    const ids = data
      .map(entry => (entry !== null && typeof entry === 'object' ? (entry as { id?: unknown }).id : undefined))
      .filter((id): id is string => typeof id === 'string' && id !== '')
    return ids.length > 0 ? ids : profile.models
  } catch {
    // Unreachable or slow: the shipped catalog is the answer, not an error.
    return profile.models
  }
}

/**
 * The signed-in session token, from the shell's plaintext projection.
 *
 * The desktop shell mirrors the IAM session to `<home>/<brand home>/iam/relay-session.json`
 * beside its encrypted copy (`packages/credentials/birdcoder-account`), which is
 * the only readable form outside the credential plane.
 * @param profile - the brand whose home and token variable apply.
 * @param environment - launch environment; an explicit token wins.
 * @param home - the person's home directory; defaults to the OS home.
 * @returns the token, or `undefined` when no session is mirrored.
 */
export function resolveLoginToken(profile: BotBrandProfile, environment: NodeJS.ProcessEnv, home?: string): string | undefined {
  const explicit = (environment[profile.tokenEnv] ?? '').trim() || (environment[BOT_TOKEN_ENV] ?? '').trim()
  if (explicit !== '') return explicit
  const declaredHome = (environment.DSH_HOME ?? '').trim()
  const root = declaredHome === ''
    ? join(home ?? homedir(), profile.homeDirName)
    : declaredHome
  const file = join(root, 'iam', 'relay-session.json')
  if (!existsSync(file)) return undefined
  try {
    const parsed: unknown = JSON.parse(readFileSync(file, 'utf8'))
    if (parsed === null || typeof parsed !== 'object') return undefined
    const token = (parsed as { authToken?: unknown }).authToken
    return typeof token === 'string' && token.trim() !== '' ? token.trim() : undefined
  } catch {
    // An unreadable mirror is treated as no session; the person can still
    // paste the token into the provider the application shows.
    return undefined
  }
}

/**
 * The command the agent route runs, and the environment it needs.
 *
 * A packaged build carries this product's own CLI inside the application
 * archive, so the agent runs without anything installed on the person's PATH: the
 * shell's own executable, started as Node, running that entry. Without one, the
 * command is whatever the deployment named, else `dsh --profile acp` when the
 * shell can find it.
 * @param environment - launch environment naming the executable, resources root and PATH.
 * @returns the command and, when the shell's executable runs it, its environment.
 */
export function resolveAgentLaunch(environment: NodeJS.ProcessEnv): { cli: string; environment?: Record<string, string> } | undefined {
  const named = (environment[BOT_ACP_CLI_ENV] ?? '').trim()
  if (named !== '') return { cli: named }
  const executable = (environment.DSH_DESKTOP_EXEC_PATH ?? '').trim()
  const archive = (environment.DSH_DESKTOP_RESOURCES_PATH ?? '').trim()
  if (executable !== '' && archive !== '') {
    const entry = join(archive, 'app.asar', 'dsh', 'apps', 'cli', 'bin.js')
    if (existsSync(entry)) {
      return {
        cli: `"${executable}" "${entry}" --profile acp`,
        // The shell's executable is Electron: this makes it run a script instead.
        environment: { ELECTRON_RUN_AS_NODE: '1' },
      }
    }
  }
  return commandOnPath(environment, 'dsh') === undefined ? undefined : { cli: BIRDCODER_DEFAULT_CLI }
}

/**
 * Whether the shell can find a command on the launch PATH.
 * @param environment - launch environment holding PATH.
 * @param name - the executable name, without a platform suffix.
 * @returns the directory holding it, or `undefined`.
 */
function commandOnPath(environment: NodeJS.ProcessEnv, name: string): string | undefined {
  const suffixes = process.platform === 'win32' ? ['.cmd', '.exe', '.bat', ''] : ['']
  const separator = process.platform === 'win32' ? ';' : ':'
  for (const directory of (environment.PATH ?? '').split(separator)) {
    if (directory === '') continue
    for (const suffix of suffixes) {
      if (existsSync(join(directory, `${name}${suffix}`))) return directory
    }
  }
  return undefined
}

/** The `config` object an instance carries, or an empty one. */
function ownConfig(instance: Record<string, unknown>): Record<string, unknown> {
  const config = instance.config
  return config !== null && typeof config === 'object' && !Array.isArray(config)
    ? config as Record<string, unknown>
    : {}
}

/** The work location saved for new bots, when the configuration states one. */
function newBotComputer(defaults: unknown): unknown {
  if (defaults === null || typeof defaults !== 'object' || Array.isArray(defaults)) return undefined
  const profile = (defaults as { profile?: unknown }).profile
  if (profile === null || typeof profile !== 'object' || Array.isArray(profile)) return undefined
  return (profile as { computer?: unknown }).computer
}

/**
 * Defaults whose work location is the bot's own browser, keeping every other
 * saved default as it stands.
 * @param defaults - the saved defaults, or undefined.
 * @returns the defaults to write.
 */
function withBrowserComputer(defaults: unknown): Record<string, unknown> {
  const base = defaults !== null && typeof defaults === 'object' && !Array.isArray(defaults)
    ? { ...(defaults as Record<string, unknown>) }
    : {}
  const profile = base.profile !== null && typeof base.profile === 'object' && !Array.isArray(base.profile)
    ? { ...(base.profile as Record<string, unknown>) }
    : {}
  profile.computer = 'browser'
  base.profile = profile
  return base
}

/** A parsed configuration file, or `undefined` when it is absent. */
function readConfig(file: string): Record<string, unknown> | undefined {
  if (!existsSync(file)) return undefined
  const parsed: unknown = JSON.parse(readFileSync(file, 'utf8'))
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('openmausbot: the data directory holds a configuration that is not an object')
  }
  return parsed as Record<string, unknown>
}

/** Instances an earlier version of this module wrote under fixed names. */
const LEGACY_INSTANCE_IDS: readonly string[] = ['birdcoder', 'birdcoder-login', 'birdcoder-agent']

/**
 * Write the brand's providers into the application's list.
 *
 * Runs before the server starts, because the application reads its instances at
 * boot.
 * @param options - data directory, brand profile, launch environment, home, and diagnostics.
 * @returns whether this call changed the configuration.
 */
export async function seedBirdCoderProvider(options: {
  readonly dataDirectory: string
  readonly profile?: BotBrandProfile
  readonly environment: NodeJS.ProcessEnv
  readonly home?: string
  readonly report: (message: string) => void
  readonly fetch?: typeof fetch
}): Promise<boolean> {
  const profile = options.profile ?? BIRDCODER_BRAND
  const relayId = relayInstanceId(profile)
  const agentId = agentInstanceId(profile)
  const file = join(options.dataDirectory, 'config.json')
  let config: Record<string, unknown>
  try {
    config = readConfig(file) ?? {}
  } catch (error) {
    // A configuration this module cannot parse is the application's to repair;
    // leaving it untouched keeps the surface working with its own settings.
    options.report(`openmausbot: left config.json alone (${error instanceof Error ? error.message : String(error)})`)
    return false
  }
  const wanted = await birdCoderInstances({
    profile,
    environment: options.environment,
    ...(options.home === undefined ? {} : { home: options.home }),
    ...(options.fetch === undefined ? {} : { fetch: options.fetch }),
  })
  const existing = config.instances
  const instances: Record<string, unknown> = {}
  let dropped = false
  if (existing !== null && typeof existing === 'object' && !Array.isArray(existing)) {
    for (const [id, instance] of Object.entries(existing as Record<string, unknown>)) {
      // A relay entry this module wrote as an agent, an earlier fixed id, or an
      // agent row whose command no longer resolves: each is ours to replace or drop.
      const legacyAgent = id === relayId
        && instance !== null
        && typeof instance === 'object'
        && (instance as { driver?: unknown }).driver === 'customAcp'
      const superseded = id !== relayId && id !== agentId && LEGACY_INSTANCE_IDS.includes(id)
      const staleAgent = id === agentId && wanted[agentId] === undefined
      if (legacyAgent || superseded || staleAgent) {
        dropped = true
        continue
      }
      instances[id] = instance
    }
  }
  const missing: Record<string, unknown> = {}
  let upgraded = false
  for (const [id, instance] of Object.entries(wanted)) {
    const current = instances[id]
    if (current === undefined) {
      missing[id] = instance
      continue
    }
    // Ours already, in an older shape: keep what the person set, take what this
    // version adds, and never drop their key.
    if (current === null || typeof current !== 'object' || Array.isArray(current)) continue
    const before = current as Record<string, unknown>
    const ours = instance as Record<string, unknown>
    const next: Record<string, unknown> = {
      ...ours,
      ...before,
      // This brand's own model list and default replace whatever an older build
      // wrote: the relay serves them, and the default is this product's pick.
      config: {
        ...ownConfig(ours),
        ...ownConfig(before),
        managedModels: ownConfig(ours).managedModels,
        model: ownConfig(ours).model,
      },
      // The credential this module supplies follows the variable the driver reads,
      // so a value it no longer sets is not left behind in the instance.
      ...(ours.environment === undefined ? {} : { environment: ours.environment }),
    }
    if (JSON.stringify(next) === JSON.stringify(before)) continue
    instances[id] = next
    upgraded = true
  }
  // Our providers lead the list the application renders.
  const written: Record<string, unknown> = { ...missing, ...instances }
  // The provider and model a new bot starts on: this brand's own default. A
  // selection the person made stays, unless it names a provider that is gone —
  // a brand switch renames its instances, and a stale id would leave new bots on
  // a provider the application cannot find.
  const selection = config.defaultModelSelection
  const selectedId = selection !== null && typeof selection === 'object'
    ? (selection as { instanceId?: unknown }).instanceId
    : undefined
  const stale = typeof selectedId === 'string' && written[selectedId] === undefined
  const needsDefault = selection === undefined || stale
  // Where a new bot works: this computer is granted only by the application's own
  // desktop process, which an embedded server never hears from, so a bot pointed
  // there refuses every turn that reaches for it. Its own browser always works.
  const needsComputer = newBotComputer(config.newBotDefaults) === undefined
  if (Object.keys(missing).length === 0 && !upgraded && !needsDefault && !dropped && !needsComputer) return false
  config.instances = written
  if (needsDefault) {
    config.defaultModelSelection = { instanceId: relayId, model: profile.defaultModel }
  }
  if (needsComputer) config.newBotDefaults = withBrowserComputer(config.newBotDefaults)
  mkdirSync(options.dataDirectory, { recursive: true })
  const temporary = `${file}.tmp`
  writeFileSync(temporary, `${JSON.stringify(config, null, 2)}\n`, 'utf8')
  renameSync(temporary, file)
  const noted = [Object.keys(missing).join(', '), upgraded ? 'updated' : '', dropped ? 'pruned' : '']
    .filter(part => part !== '').join('; ')
  options.report(`openmausbot: ${profile.displayName} providers ${noted}`)
  return true
}
