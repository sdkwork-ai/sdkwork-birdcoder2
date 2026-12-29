/**
 * Desktop OEM packaging context.
 */

/** One resolved packaging selection derived from an explicit OEM domain. */
export interface DesktopOemPackagingSelection {
  readonly domain: string
  readonly key: string
  readonly bindingPath: string
  readonly brandKey: string
  readonly brandManifest: string
  readonly oemProfilePath: string | undefined
  readonly anchors: Record<string, string>
}

/** Whether this repository hosts OEM deployment bindings. */
export function oemHostingEnabled(root: string): boolean

/**
 * Resolve the release brand one packaging run ships from its explicit OEM domain.
 * @throws Error when the domain is missing, matches no (or several) release-enabled binding, conflicts with `DSH_BRAND`, or selects a brand without a valid manifest/profile.
 */
export function resolveOemPackagingSelection(options: {
  readonly root: string
  readonly env?: NodeJS.ProcessEnv
  readonly domain: string
}): DesktopOemPackagingSelection

/**
 * Run the standard OEM build-context materializer or its read-only check.
 * @throws Error when the tool is missing or exits non-zero.
 */
export function prepareOemBuildContext(options: {
  readonly root: string
  readonly domain: string
  readonly check?: boolean
}): void
