/**
 * Build the connector's cloud-catalog module with its SDK inlined.
 *
 * Every shipped module under `src/` is vendored build output of the SDKWork MCP
 * connector product; the repository copies all but one of them into `lib/`
 * unchanged. `src/sdkwork-catalog.js` is the exception: it reads the connector
 * market from the `sdkwork-mcp` application through that application's
 * generated App SDK (`@sdkwork/mcp-app-sdk/generated`), and those SDKWork
 * sibling packages are **source-only** workspace members — they publish
 * TypeScript entries and are never installed into a packaged runtime.
 *
 * A bare `@sdkwork/*` import in a shipped artifact therefore cannot resolve in
 * the packaged application (and the Desktop package closure refuses to ship a
 * workspace-only dependency at all). The repository's shared bundle preset
 * states the same rule for every other bundle: `@sdkwork/*` is never external
 * (see `tsdown.config.ts` at the repository root). This config applies that
 * rule to the one module that reaches the SDK, so the artifact carries the
 * generated client inside it and resolves nothing at runtime.
 *
 * Rebuilding is content-addressed in `scripts/build-sdkwork-mcp-connector.mjs`:
 * its stamp hashes these sources **and** the resolved version of the SDK
 * packages, so a dependency bump rebuilds the module instead of leaving a stale
 * client in the shipped plugin.
 */

import { defineConfig } from 'tsdown'

/**
 * The App SDK's `./generated` subpath resolves to build output its own
 * repository gitignores, so a clean checkout has nothing to bundle and tsdown
 * would leave the bare import in the artifact. The build script resolves the
 * SDK package and hands the committed TypeScript source of that subpath over
 * instead; the bytes inlined are the ones the sibling generated its `dist` from.
 */
const generatedSource = process.env.DSH_SDKWORK_MCP_SDK_GENERATED_SOURCE

export default defineConfig({
  entry: { 'sdkwork-catalog': 'src/sdkwork-catalog.js' },
  outDir: 'lib',
  format: ['esm'],
  platform: 'node',
  target: 'node22',
  dts: false,
  sourcemap: false,
  // The plugin's manifest is `"type": "module"`, so the artifact is `.js`.
  fixedExtension: false,
  // The module list is copied into lib/ by the build script; clean must not
  // delete it when only the catalog module is rebuilt.
  clean: false,
  ...generatedSource === undefined || generatedSource === ''
    ? {}
    : { alias: { '@sdkwork/mcp-app-sdk/generated': generatedSource } },
  // Inline every SDKWork package: the packaged runtime installs none of them.
  deps: { alwaysBundle: [/^@sdkwork\//] },
})
