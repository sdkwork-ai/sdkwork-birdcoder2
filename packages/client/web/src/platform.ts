/**
 * Shared browser platform modules. Shell seeding and client bundle externals
 * consume these lists so their module identities cannot drift.
 * @module @deepseek-ai/dsh-client-web/src/platform
 */

/**
 * Module specifiers every dynamic Client bundle requires from the module table without declaring them: the shell
 * seeds Cordis under its published name `@deepseek-ai/cordis` and its upstream name `cordis` as one module, Zod, and
 * the `staticLinked` client-store; the `immediately` row `@deepseek-ai/dsh-client-ui-react`
 * provides React, React DOM, and TanStack Virtual from its own bundle; and each other workspace package in the list
 * is a dynamic Client package with `immediately: true` that registers through its own Client row.
 */
export const PLATFORM_MODULES = [
  'react', 'react/jsx-runtime', 'react-dom', 'react-dom/client', '@deepseek-ai/cordis', 'cordis',
  'zod', '@tanstack/react-virtual',
  '@deepseek-ai/dsh-client-store',
  '@deepseek-ai/dsh-client-ui-slots',
  '@deepseek-ai/dsh-client-ui-primitives',
  // NOTE: '@deepseek-ai/dsh-client-ui-renderer/client' must NOT be listed. That
  // package is an `immediately` dynamic row registering
  // '@deepseek-ai/dsh-client-ui-renderer', and `stripClientSuffix` answers a
  // consumer's '<pkg>/client' request from it. Listing the '/client' spelling made
  // the shell seed the renderer twice and bundle its React sources, so slots drawn
  // from the shell copy called a hook on a null dispatcher.
  // NOTE: '@deepseek-ai/dsh-client-ui-attachment' must NOT be seeded here.
  // The seed key would equal the plugin's loader name, and import() resolves
  // seed-first — a seeded bare-name entry would shadow the dynamic client
  // bundle with whatever the alias points at, leaving the attachment slots
  // unregistered (uploads succeed but never display). Upstream removed this
  // seed row added by an upstream change; keep it dynamic.
  '@deepseek-ai/dsh-client-ui-dockkit',
  // FORK DIVERGENCE: the fork used to list three SDKWork feature modules here and
  // seed them, so sibling plugins shared one glyph, token-manager, and tooltip
  // identity. `packages/client/AGENTS.md` forbids a feature plugin from
  // runtime-importing another feature plugin's values, and seeding a name here
  // externalizes it for every consumer and forces the shell to carry the React
  // those sources import. Every consumer now owns what it renders: the sign-out
  // glyph moved into `ui-sdkwork-iam`, and the rail tooltip and token manager are
  // the remaining two items of the same migration.
] as const

/**
 * Named export carrying the module manifest of a `staticLinked` library. The library keeps its ordinary
 * exports; the manifest's factory returns those exports, without this one, and its `meta` describes the
 * library's compiled stylesheets.
 */
export const STATIC_MODULE_MANIFEST_EXPORT = '__$dsh_client_module_manifest'

/** Client-bundle specifiers whose factories the parser preloads before the shell starts. */
export const PRELOADED_CLIENT_EXTERNALS = [
] as const

/** One platform module specifier. */
export type PlatformModule = (typeof PLATFORM_MODULES)[number]
