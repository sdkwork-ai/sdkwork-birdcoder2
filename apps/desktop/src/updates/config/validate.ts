/**
 * Runtime validation of the update-configuration document.
 *
 * The main process trusts nothing it receives: every field the resolver later
 * acts on is checked here, and an unexpected shape returns `undefined` so the
 * caller can fall back instead of propagating `any` into the updater.
 */

import {
  UPDATE_CONFIG_SCHEMA_VERSION,
  UPDATE_TARGET_SCHEMA_VERSION,
  type PublicUpdateConfig,
  type UpdateChannel,
  type UpdateConfigDocument,
  type UpdateProvider,
  type UpdateRolloutState,
} from './contract.ts'

const PROVIDERS: readonly UpdateProvider[] = ['deployments', 'generic', 'github', 'none']
const CHANNELS: readonly UpdateChannel[] = ['internal', 'nightly', 'beta', 'stable', 'ltc']
const ROLLOUT_STATES: readonly UpdateRolloutState[] = ['active', 'paused', 'halted']
const TARGET_PROVIDERS: readonly string[] = ['deployments', 'external', 'store', 'none']

/** Largest document the client will consider; the server stays far below it. */
export const MAX_UPDATE_CONFIG_BYTES = 256 * 1024

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function text(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

function bool(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback
}

function num(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback
}

function channelOf(value: unknown): UpdateChannel | undefined {
  return CHANNELS.find(channel => channel === value)
}

function providerOf(value: unknown): UpdateProvider | undefined {
  return PROVIDERS.find(provider => provider === value)
}

function rolloutStateOf(value: unknown): UpdateRolloutState | undefined {
  return ROLLOUT_STATES.find(state => state === value)
}

function optionalBool(value: unknown, fallback: boolean): boolean | undefined {
  if (value === undefined) return fallback
  return typeof value === 'boolean' ? value : undefined
}

function publicUpdate(value: unknown): PublicUpdateConfig | undefined {
  if (!isRecord(value)) return undefined
  const provider = providerOf(value.provider)
  const channel = channelOf(value.channel)
  const rolloutState = value.rolloutState === undefined ? 'active' : rolloutStateOf(value.rolloutState)
  if (provider === undefined || channel === undefined || rolloutState === undefined) return undefined
  const allowed = Array.isArray(value.allowedChannels)
    ? value.allowedChannels.filter((entry): entry is UpdateChannel => channelOf(entry) !== undefined)
    : []
  const rollout = num(value.rolloutPercentage, 100)
  const interval = num(value.checkIntervalMinutes, 10)
  return {
    enabled: bool(value.enabled, true),
    provider,
    feedUrl: text(value.feedUrl),
    githubOwner: text(value.githubOwner),
    githubRepo: text(value.githubRepo),
    channel,
    channelFile: text(value.channelFile),
    allowedChannels: allowed.length > 0 ? allowed : [channel],
    allowPrerelease: bool(value.allowPrerelease, true),
    allowDowngrade: bool(value.allowDowngrade, false),
    minimumSupportedVersion: text(value.minimumSupportedVersion),
    checkIntervalMinutes: Math.min(1440, Math.max(1, Math.round(interval))),
    rolloutPercentage: Math.min(100, Math.max(0, Math.round(rollout))),
    rolloutState,
    releaseNotesUrl: text(value.releaseNotesUrl),
  }
}

/**
 * Validates one document received from the Deployments API.
 * @param value - Parsed JSON body.
 * @returns The typed document, or `undefined` when the client must not use it.
 */
export function parseUpdateConfigDocument(value: unknown): UpdateConfigDocument | undefined {
  if (!isRecord(value)) return undefined
  // Two document shapes are accepted: the catalog-era
  // `2026-11-10.sdkwork-download-update-config.v1` and the application
  // update-target `2026-12-02.sdkwork-app-update-target.v1` that Deploy serves
  // from `/app/v3/api/updates/config`. The second is normalized into the same
  // internal shape so the resolver and the feed application have one path.
  if (value.schemaVersion === UPDATE_TARGET_SCHEMA_VERSION) {
    return updateConfigFromTargetDocument(value)
  }
  if (value.schemaVersion !== UPDATE_CONFIG_SCHEMA_VERSION) return undefined
  const update = publicUpdate(value.update)
  if (update === undefined) return undefined
  const revision = text(value.revision)
  const productKey = text(value.productKey)
  const platform = text(value.platform)
  const architecture = text(value.architecture)
  if (revision.trim() === '' || productKey.trim() === '' || platform.trim() === '' || architecture.trim() === '') {
    return undefined
  }
  return {
    schemaVersion: UPDATE_CONFIG_SCHEMA_VERSION,
    catalogKey: text(value.catalogKey),
    itemKey: text(value.itemKey),
    productKey,
    platform,
    architecture,
    ...(typeof value.version === 'string' && value.version !== '' ? { version: value.version } : {}),
    revision,
    update,
  }
}

/**
 * Validates the allowed-channel list of a target document.
 * @param value - Wire value; an absent list means only the selected channel.
 * @param channel - Selected target channel used as the fallback and fallback when the list is empty.
 * @returns Deduplicated channels, or `undefined` when any entry is outside the closed set.
 */
function targetChannels(value: unknown, channel: UpdateChannel): readonly UpdateChannel[] | undefined {
  if (value === undefined) return [channel]
  if (!Array.isArray(value)) return undefined
  const allowed: UpdateChannel[] = []
  for (const entry of value) {
    const parsed = channelOf(entry)
    if (parsed === undefined) return undefined
    if (!allowed.includes(parsed)) allowed.push(parsed)
  }
  return allowed.length > 0 ? allowed : [channel]
}

/**
 * Normalizes an application update-target document into the resolver's shape.
 *
 * The target document is keyed by `(platform, architecture)` rather than by
 * catalog/item and carries the closed delivery vocabulary:
 *
 * - **The manifest address is a file, the resolver wants a directory.**
 *   `manifestUrl` names `<channel>.yml`; electron-updater appends the channel
 *   file itself, so the directory is what the feed URL must be.
 * - **`paused` keeps the release downloadable but withdraws automatic offers.**
 *   The rollout state travels into the resolver, which refuses new automatic
 *   checks while still letting an explicit user check inspect the release.
 *   `halted` withdraws the release entirely.
 * - **`provider = store` and `comingSoon` publish no electron-updater feed.**
 *   They are recorded as disabled rather than pointed at a manifest that does
 *   not exist. A publishable target with an invalid manifest URL is an invalid
 *   document, so the client falls back to its cache or packaged feed instead of
 *   reporting a silent "no update" success.
 * @param value - Parsed update-target document.
 * @returns The normalized document, or `undefined` when the client must not use it.
 */
function updateConfigFromTargetDocument(value: Record<string, unknown>): UpdateConfigDocument | undefined {
  const revision = text(value.revision)
  const productKey = text(value.productKey)
  const platform = text(value.platform)
  const architecture = text(value.architecture)
  if (revision.trim() === '' || productKey.trim() === '' || platform.trim() === '' || architecture.trim() === '') {
    return undefined
  }
  const supported = optionalBool(value.supported, true)
  const enabled = optionalBool(value.enabled, true)
  const comingSoon = optionalBool(value.comingSoon, false)
  const allowPrerelease = optionalBool(value.allowPrerelease, false)
  const allowDowngrade = optionalBool(value.allowDowngrade, false)
  const rolloutState = value.rolloutState === undefined ? 'active' : rolloutStateOf(value.rolloutState)
  const provider = text(value.provider)
  const channel = channelOf(value.channel)
  if (supported === undefined || enabled === undefined || comingSoon === undefined
    || allowPrerelease === undefined || allowDowngrade === undefined || rolloutState === undefined
    || channel === undefined || !TARGET_PROVIDERS.includes(provider)) {
    return undefined
  }
  const allowed = targetChannels(value.allowedChannels, channel)
  if (allowed === undefined) return undefined
  const publishable = supported
    && enabled
    && !comingSoon
    && provider !== 'store'
    && provider !== 'none'
    && rolloutState !== 'halted'
  const feedUrl = publishable ? manifestDirectory(text(value.manifestUrl)) : undefined
  if (publishable && feedUrl === undefined) return undefined
  const update: PublicUpdateConfig = {
    // The client only ever applies a generic feed: the generated manifest and
    // the operator's external manifest are both plain HTTPS directories.
    enabled: publishable,
    provider: feedUrl === undefined ? 'none' : 'generic',
    feedUrl: feedUrl ?? '',
    githubOwner: '',
    githubRepo: '',
    channel,
    channelFile: '',
    allowedChannels: allowed,
    allowPrerelease,
    allowDowngrade,
    minimumSupportedVersion: text(value.minimumSupportedVersion),
    checkIntervalMinutes: clamp(num(value.checkIntervalMinutes, 240), 15, 1440),
    rolloutPercentage: clamp(num(value.rolloutPercentage, 100), 0, 100),
    rolloutState,
    releaseNotesUrl: text(value.releaseNotesUrl),
  }
  return {
    schemaVersion: UPDATE_CONFIG_SCHEMA_VERSION,
    catalogKey: '',
    itemKey: '',
    productKey,
    platform,
    architecture,
    ...(text(value.currentVersion) === '' ? {} : { version: text(value.currentVersion) }),
    revision,
    update,
  }
}

/**
 * Reduces a `<channel>.yml` manifest address to the HTTPS directory it lives in.
 * @param manifestUrl - Absolute manifest file URL, or an empty string.
 * @returns The directory with a trailing slash, or `undefined` when unusable.
 */
function manifestDirectory(manifestUrl: string): string | undefined {
  if (manifestUrl === '') return undefined
  let url: URL
  try {
    url = new URL(manifestUrl)
  } catch {
    return undefined
  }
  if (url.protocol !== 'https:' || url.username !== '' || url.password !== ''
    || url.search !== '' || url.hash !== '') {
    return undefined
  }
  const separator = url.pathname.lastIndexOf('/')
  const file = url.pathname.slice(separator + 1)
  if (file.length <= '.yml'.length || !file.endsWith('.yml')) return undefined
  const directory = url.pathname.slice(0, separator + 1)
  if (directory === '') return undefined
  return `${url.origin}${directory}`
}

function clamp(value: number, minimum: number, maximum: number): number {
  return Math.min(maximum, Math.max(minimum, Math.round(value)))
}
