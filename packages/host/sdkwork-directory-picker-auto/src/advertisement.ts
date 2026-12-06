/**
 * Boot-time advertisement between this chooser's Host face, which resolves the
 * interaction, and its browser face, which selects the surface Factory. The
 * value travels as a structured index-injection global, so it must stay
 * JSON-serializable.
 *
 * Upstream's `@deepseek-ai/dsh-host-directory-picker-auto` owns the same
 * contract, but this fork package replaces that row, and the module that
 * declares the key (`src/advertisement.ts`) is not one of its exported
 * subpaths: the Host face cannot import it, so this package carries the key
 * itself. The spelling is a page-global name that the desktop preload, the web
 * scaffold and the browser e2e all know, so it stays byte-for-byte upstream's.
 * @module @deepseek-ai/dsh-sdkwork-directory-picker-auto/advertisement
 */

/**
 * The interaction the Host resolved, spelled as the wire vocabulary rather
 * than imported from upstream's `DirectoryPickerKind`: this file is compiled
 * into both faces (`tsconfig.host.json` and `tsconfig.client.json`), and a
 * client-face import into the upstream Host project would make every browser
 * build depend on that project's emitted declarations. The Host face assigns
 * its own `DirectoryPickerBackendKind` here, so a divergence fails the Host
 * typecheck rather than drifting silently.
 */
export type AdvertisedPickerKind = 'native' | 'browse'

/**
 * Page-global property carrying the advertisement. `__DSH_DIRECTORY_PICKER__`
 * already names the desktop preload's directory-picker bridge and must not be
 * reused here.
 */
export const DIRECTORY_PICKER_BACKEND_KEY = '__DSH_DIRECTORY_PICKER_BACKEND__'

/** Value assigned to {@link DIRECTORY_PICKER_BACKEND_KEY} for every rendered page. */
export interface DirectoryPickerAdvertisement {
  /** The single interaction the Host mounted this boot. */
  readonly kind: AdvertisedPickerKind
}
