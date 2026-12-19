/** Import the factory without evaluating an ordinary release configuration. */
export { createElectronBuilderConfig } from '../electron-builder.config.mjs'

/** Write the pre-0.3.0 brand-manifest fallback beside a packaged app's resources. */
export function writeLegacyBrandManifest(resourcesDir: string, brandManifest: string, brandKey: string): void
