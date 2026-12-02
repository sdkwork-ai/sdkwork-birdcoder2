/**
 * The brand the embedded Bot surface presents.
 *
 * One integration ships one brand, and a later one ships another: the product
 * name, its relay address, its credential variable, its home directory, its
 * default model and its icon are inputs — never constants inside the module. The
 * shell supplies them from its own brand manifest, and a deployment may restate
 * any of them with `DSH_DESKTOP_OPENMAUSBOT_BRAND` (a JSON object), so a second
 * OEM needs configuration, not code.
 *
 * Precedence, lowest first: the built-in defaults below, the shell's brand
 * manifest, then that JSON object.
 */
import { BIRDCODER_PROVIDER_ICON } from './birdcoder-icon.ts'
import { BIRDCODER_MODEL_IDS } from './birdcoder-models.ts'

/** Environment variable holding a JSON object that restates the brand. */
export const BOT_BRAND_ENV = 'DSH_DESKTOP_OPENMAUSBOT_BRAND'

/** Environment variable naming the ACP command the agent route runs. */
export const BOT_ACP_CLI_ENV = 'DSH_DESKTOP_OPENMAUSBOT_ACP_CLI'

/** Environment variable holding the signed-in session token. */
export const BOT_TOKEN_ENV = 'DSH_DESKTOP_OPENMAUSBOT_TOKEN'

/** Everything the module needs to know about the brand it presents. */
export interface BotBrandProfile {
  /** Stable brand key: names the provider instances and its own settings. */
  readonly key: string
  /** Name the application shows for this product. */
  readonly displayName: string
  /** OpenAI-compatible relay the provider lists. */
  readonly relayUrl: string
  /** Provider icon, as a data URL the application accepts. */
  readonly iconDataUrl: string
  /** The model a new bot starts on. */
  readonly defaultModel: string
  /** Directory name under the person's home holding the mirrored session. */
  readonly homeDirName: string
  /** Variable the provider reads its credential from. */
  readonly credentialEnv: string
  /** Variable the module reads a session token from, when a deployment supplies one. */
  readonly tokenEnv: string
  /** Models to list when the relay answers with none. */
  readonly models: readonly string[]
}

/** The brand this repository ships without configuration. */
export const BIRDCODER_BRAND: BotBrandProfile = {
  key: 'birdcoder',
  displayName: 'BirdCoder',
  relayUrl: 'https://api.birdcoder.com/v1',
  iconDataUrl: BIRDCODER_PROVIDER_ICON,
  defaultModel: 'deepseek/deepseek-flash',
  homeDirName: '.birdcoder',
  credentialEnv: 'BIRDCODER_API_KEY',
  tokenEnv: 'BIRDCODER_AUTH_TOKEN',
  models: BIRDCODER_MODEL_IDS,
}

/** The brand facts a shell's manifest supplies, all optional. */
export interface ShellBrandFacts {
  readonly key?: string | undefined
  readonly displayName?: string | undefined
  readonly homeDirName?: string | undefined
  /** The product's own gateway, e.g. `https://api.birdcoder.com/app/v3/...`. */
  readonly gatewayUrl?: string | undefined
}

/**
 * Resolve the brand this integration presents.
 * @param options - launch environment, the shell's brand facts, and diagnostics.
 * @returns the profile, with every field filled.
 */
export function resolveBotBrandProfile(options: {
  readonly environment: NodeJS.ProcessEnv
  readonly shell?: ShellBrandFacts | undefined
  readonly report?: ((message: string) => void) | undefined
}): BotBrandProfile {
  const report = options.report ?? (() => {})
  let profile: BotBrandProfile = overlay(BIRDCODER_BRAND, fromShell(options.shell))
  const stated = (options.environment[BOT_BRAND_ENV] ?? '').trim()
  if (stated !== '') {
    try {
      const parsed: unknown = JSON.parse(stated)
      if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
        report('openmausbot: DSH_DESKTOP_OPENMAUSBOT_BRAND is not an object; the brand manifest stands')
      } else {
        profile = overlay(profile, fromJson(parsed as Record<string, unknown>))
      }
    } catch (error) {
      report(`openmausbot: DSH_DESKTOP_OPENMAUSBOT_BRAND is not JSON (${error instanceof Error ? error.message : String(error)}); the brand manifest stands`)
    }
  }
  return profile
}

/** Overlay defined fields of `next` onto `base`. */
function overlay(base: BotBrandProfile, next: Partial<BotBrandProfile>): BotBrandProfile {
  const merged: Record<string, unknown> = { ...base }
  for (const [key, value] of Object.entries(next)) {
    if (typeof value === 'string' && value === '') continue
    merged[key] = value
  }
  return merged as unknown as BotBrandProfile
}

/** Brand facts a shell manifest states, in the module's vocabulary. */
function fromShell(shell: ShellBrandFacts | undefined): Partial<BotBrandProfile> {
  if (shell === undefined) return {}
  const gateway = (shell.gatewayUrl ?? '').trim()
  const relay = gateway === '' ? undefined : relayFromGateway(gateway)
  return {
    ...(shell.key === undefined || shell.key === '' ? {} : { key: shell.key }),
    ...(shell.displayName === undefined || shell.displayName === '' ? {} : { displayName: shell.displayName }),
    ...(shell.homeDirName === undefined || shell.homeDirName === '' ? {} : { homeDirName: shell.homeDirName }),
    ...(relay === undefined ? {} : { relayUrl: relay }),
  }
}

/**
 * The relay address a product's own gateway implies.
 *
 * A product that answers its API at `https://host/...` serves the OpenAI-compatible
 * relay at `https://host/v1` (`packages/llm/llm-pi-ai/src/relay.ts`).
 * @param gatewayUrl - the product's gateway address.
 * @returns the relay's base URL, or `undefined` when the address is not a URL.
 */
export function relayFromGateway(gatewayUrl: string): string | undefined {
  try {
    return `${new URL(gatewayUrl).origin}/v1`
  } catch {
    return undefined
  }
}

/** Fields an explicit JSON object may restate, with the module's own names. */
function fromJson(raw: Record<string, unknown>): Partial<BotBrandProfile> {
  const text = (value: unknown): string | undefined => (typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined)
  const models = Array.isArray(raw.models)
    ? raw.models.filter((model): model is string => typeof model === 'string' && model !== '')
    : undefined
  const stated: Record<string, unknown> = {
    key: text(raw.key),
    displayName: text(raw.displayName),
    relayUrl: text(raw.relayUrl),
    iconDataUrl: text(raw.iconDataUrl),
    defaultModel: text(raw.defaultModel),
    homeDirName: text(raw.homeDirName),
    credentialEnv: text(raw.credentialEnv),
    tokenEnv: text(raw.tokenEnv),
    models: models === undefined || models.length === 0 ? undefined : models,
  }
  const defined = Object.fromEntries(Object.entries(stated).filter(([, value]) => value !== undefined))
  return defined
}
