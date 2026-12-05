/**
 * Source-only platform registrations for in-process browser assembly tests: exactly the modules the shell seeds,
 * Cordis, Zod, and the `staticLinked` client-store. Every other platform module, React among them, arrives from a
 * Client row of the page's own composition; a page that resolves those rows through the module table registers them,
 * as production does, and a page that needs the test process's React mounts the test runtime's provider row.
 *
 * `packages/client/web/tests/source-static-modules.client.ts` holds an identical copy:
 * a TypeScript test project cannot include a file outside its `rootDir`, so the `apps/web` project and
 * the package test projects each need their own. Change both together.
 */
import * as Cordis from '@deepseek-ai/cordis'
import * as Zod from 'zod'
import * as ClientStore from '@deepseek-ai/dsh-client-store'
import * as UiSlots from '@deepseek-ai/dsh-client-ui-slots/client'
import * as UiPrimitives from '@deepseek-ai/dsh-client-ui-primitives/client'
import * as UiDockkit from '@deepseek-ai/dsh-client-ui-dockkit/client'
import type { ClientModuleCreateOptions } from '@deepseek-ai/dsh-client-modules/client'
import type { PlatformModule } from '@deepseek-ai/dsh-client-web/src/platform.ts'

// FORK DIVERGENCE: the fork seeds four extra fork-owned platform modules in
// production (`seed.ts` uses `platform()` for them). They are compiled client
// bundles whose source imports reach ../sdkwork-* siblings; importing them
// here would drag those sources outside this project's rootDir. Source-only
// assembly tests deliberately leave them to the dynamic client loader, so the
// key check below excludes them: naming one here is a compile error.
type ForkSeededPlatformModule =
  | '@deepseek-ai/dsh-client-ui-renderer/client'
  | '@deepseek-ai/dsh-client-ui-sdkwork-iam/sdkwork-global-token-manager'
  | '@deepseek-ai/dsh-client-ui-sdkwork-settings-menu/sdkwork-icons'
  | '@deepseek-ai/dsh-client-ui-sdkwork-app-modes/sdkwork-rail-tooltip'

type SourcePlatformModule = Exclude<PlatformModule, ForkSeededPlatformModule>

/**
 * Adapt source namespaces to the module registration protocol without compiled metadata.
 * @returns Registrations retaining the real source module namespace identities.
 */
export function getStaticModules(): ClientModuleCreateOptions['staticModules'] {
  // A subset, never the whole list: React, React DOM and TanStack Virtual are
  // provided by the `immediately` Client row of `@deepseek-ai/dsh-client-ui-react`
  // rather than by the shell seed, so a source-only assembly registers only what
  // `seed.ts` itself answers.
  const sources = {
    '@deepseek-ai/cordis': Cordis,
    'zod': Zod,
    '@deepseek-ai/dsh-client-store': ClientStore,
    '@deepseek-ai/dsh-client-ui-slots': UiSlots,
    '@deepseek-ai/dsh-client-ui-primitives': UiPrimitives,
    '@deepseek-ai/dsh-client-ui-dockkit': UiDockkit,
  } satisfies Partial<Record<SourcePlatformModule, Record<string, unknown>>>
  return Object.entries(sources).map(([id, exports]) => ({ id, factory: () => exports }))
}
