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
} from './contract.ts'

const PROVIDERS: readonly UpdateProvider[] = ['deployments', 'generic', 'github', 'none']
const CHANNELS: readonly UpdateChannel[] = ['internal', 'nightly', 'beta', 'stable', 'ltc']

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

function publicUpdate(value: unknown): PublicUpdateConfig | undefined {
  if (!isRecord(value)) return undefined
  const provider = providerOf(value.provider)
  const channel = channelOf(value.channel)
  if (provider === undefined || channel === undefined) return undefined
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
  if (revision === '' || productKey === '' || platform === '' || architecture === '') {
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
 * Normalizes an application update-target document into the resolver's shape.
 *
 * The target document is a superset keyed by `(platform, architecture)` rather
 * than by catalog/item. Three facts need translating:
 *
 * - **The manifest address is a file, the resolver wants a directory.**
 *   `manifestUrl` names `<channel>.yml`; electron-updater appends the channel
 *   file itself, so the directory is what the feed URL must be.
 * - **A paused rollout is not a paused provider.** `paused` keeps a release
 *   valid for clients that already hold it, so it stays `enabled` and only the
 *   rollout percentage carries the decision; `halted` withdraws the release and
 *   therefore pauses the provider.
 * - **`provider = store` publishes no electron-updater feed.** It is recorded as
 *   disabled rather than pointed at a manifest that does not exist.
 * @param value - Parsed update-target document.
 * @returns The normalized document, or `undefined` when the client must not use it.
 */
function updateConfigFromTargetDocument(value: Record<string, unknown>): UpdateConfigDocument | undefined {
  const revision = text(value.revision)
  const productKey = text(value.productKey)
  const platform = text(value.platform)
  const architecture = text(value.architecture)
  if (revision === '' || productKey === '' || platform === '' || architecture === '') {
    return undefined
  }
  const supported = value.supported !== false
  const enabled = value.enabled !== false
  const rolloutState = text(value.rolloutState) || 'active'
  const provider = text(value.provider)
  const channel = channelOf(value.channel)
  if (channel === undefined) return undefined
  const allowed = Array.isArray(value.allowedChannels)
    ? value.allowedChannels.filter((entry): entry is UpdateChannel => channelOf(entry) !== undefined)
    : []
  const manifestUrl = text(value.manifestUrl)
  const publishable = supported
    && enabled
    && provider !== 'none'
    && provider !== 'store'
    && rolloutState !== 'halted'
  const feedUrl = publishable ? manifestDirectory(manifestUrl) : undefined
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
    allowedChannels: allowed.length > 0 ? allowed : [channel],
    allowPrerelease: value.allowPrerelease === true,
    allowDowngrade: value.allowDowngrade === true,
    minimumSupportedVersion: text(value.minimumSupportedVersion),
    checkIntervalMinutes: clamp(num(value.checkIntervalMinutes, 240), 15, 1440),
    rolloutPercentage: clamp(num(value.rolloutPercentage, 100), 0, 100),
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
 * Reduces a `<channel>.yml` manifest address to the directory it lives in.
 * @param manifestUrl - Absolute manifest file URL, or an empty string.
 * @returns The directory with a trailing slash, or `undefined` when unusable.
 */
function manifestDirectory(manifestUrl: string): string | undefined {
  if (!manifestUrl.startsWith('https://')) return undefined
  const separator = manifestUrl.lastIndexOf('/')
  if (separator <= 'https://'.length - 1) return undefined
  const directory = manifestUrl.slice(0, separator + 1)
  return directory.endsWith('/') ? directory : `${directory}/`
}

function clamp(value: number, minimum: number, maximum: number): number {
  return Math.min(maximum, Math.max(minimum, Math.round(value)))
}
