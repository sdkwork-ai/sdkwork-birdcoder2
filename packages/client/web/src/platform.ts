/**
 * Shared browser platform modules. Shell seeding and client bundle externals
 * consume these lists so their module identities cannot drift.
 * @module @deepseek-ai/dsh-client-web/src/platform
 */

/**
 * Module specifiers every dynamic Client bundle requires from the module table without declaring them: the shell
 * seeds Cordis, Zod, and the `staticLinked` client-store; the `immediately` row `@deepseek-ai/dsh-client-ui-react`
 * provides React, React DOM, and TanStack Virtual from its own bundle; and each other workspace package in the list
 * is a dynamic Client package with `immediately: true` that registers through its own Client row.
 */
export const PLATFORM_MODULES = [
  'react', 'react/jsx-runtime', 'react-dom', 'react-dom/client', '@deepseek-ai/cordis',
  'zod', '@tanstack/react-virtual',
  '@deepseek-ai/dsh-client-store',
  '@deepseek-ai/dsh-client-ui-slots',
  '@deepseek-ai/dsh-client-ui-primitives',
  '@deepseek-ai/dsh-client-ui-renderer/client',
  // NOTE: '@deepseek-ai/dsh-client-ui-attachment' must NOT be seeded here.
  // The seed key would equal the plugin's loader name, and import() resolves
  // seed-first — a seeded bare-name entry would shadow the dynamic client
  // bundle with whatever the alias points at, leaving the attachment slots
  // unregistered (uploads succeed but never display). Upstream removed this
  // seed row added by an upstream change; keep it dynamic.
  '@deepseek-ai/dsh-client-ui-dockkit',
  '@deepseek-ai/dsh-client-ui-sdkwork-iam/sdkwork-global-token-manager',
  '@deepseek-ai/dsh-client-ui-sdkwork-settings-menu/sdkwork-icons',
  '@deepseek-ai/dsh-client-ui-sdkwork-app-modes/sdkwork-rail-tooltip',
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
