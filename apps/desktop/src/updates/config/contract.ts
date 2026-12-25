/**
 * Wire contract of the Deployments public update-configuration document.
 *
 * The document is read by the desktop main process before every update check. It
 * is deliberately a small, versioned mirror of
 * `deploy_download_update` + its installer, and it never carries a secret: the
 * feed URL, the channel and the update flags are the only facts the client acts
 * on. `schemaVersion` is an exact match: a document from a newer deployment
 * contract is refused, and the client falls back to its packaged feed.
 */

/** Version token the client accepts; bump together with the server constant. */
export const UPDATE_CONFIG_SCHEMA_VERSION = '2026-11-10.sdkwork-download-update-config.v1'

/**
 * Version token of the application update-target document Deploy serves from
 * `/app/v3/api/updates/config`.
 *
 * It is a different document, not a newer spelling of the one above: it is keyed
 * by `(platform, architecture)` instead of catalog/item, carries the delivery
 * standard and rollout state, and names its manifest directly. The client
 * accepts both and normalizes the target document into the same internal shape,
 * so a deployment can migrate without shipping a new build.
 */
export const UPDATE_TARGET_SCHEMA_VERSION = '2026-12-02.sdkwork-app-update-target.v1'

export type UpdateProvider = 'deployments' | 'generic' | 'github' | 'none'

/**
 * Release channels, ordered `internal < nightly < beta < stable < ltc`.
 *
 * The client reads the channel Deploy publishes rather than assuming one; an
 * operator adding a `beta` channel must not require a new build to receive it.
 */
export type UpdateChannel = 'internal' | 'nightly' | 'beta' | 'stable' | 'ltc'

/** Operator rollout control: `paused` stops new automatic offers, `halted` withdraws the release. */
export type UpdateRolloutState = 'active' | 'paused' | 'halted'

/** The update facts one installer publishes for desktop clients. */
export interface PublicUpdateConfig {
  enabled: boolean
  provider: UpdateProvider
  /** Feed directory for `deployments`; external feed URL for `generic`. */
  feedUrl: string
  githubOwner: string
  githubRepo: string
  channel: UpdateChannel
  channelFile: string
  allowedChannels: readonly UpdateChannel[]
  allowPrerelease: boolean
  allowDowngrade: boolean
  /** Empty string means "no floor". */
  minimumSupportedVersion: string
  checkIntervalMinutes: number
  rolloutPercentage: number
  /** Defaults to `active` for catalog-era documents that predate rollout state. */
  rolloutState: UpdateRolloutState
  releaseNotesUrl: string
}

/** One installer's published update configuration. */
export interface UpdateConfigDocument {
  schemaVersion: string
  catalogKey: string
  itemKey: string
  productKey: string
  platform: string
  architecture: string
  version?: string
  /** Opaque revision token used for cache ETag comparison and diagnostics. */
  revision: string
  update: PublicUpdateConfig
}
