/** Initial module manifests; owned Client libraries are compiled before shell assembly. */
import * as Cordis from '@deepseek-ai/cordis'
import * as Zod from 'zod'
import * as ClientStore from '@deepseek-ai/dsh-client-store'
import type { DshClientModuleManifest } from '@deepseek-ai/dsh-package-manifest'
import { STATIC_MODULE_MANIFEST_EXPORT, type PlatformModule } from './platform.ts'

/** Read the manifest a `staticLinked` library exports beside its ordinary exports. */
function compiledModule(id: string, namespace: object): DshClientModuleManifest {
  const manifest: unknown = Reflect.get(namespace, STATIC_MODULE_MANIFEST_EXPORT)
  if (typeof manifest !== 'object' || manifest === null
    || !('id' in manifest) || manifest.id !== id
    || !('factory' in manifest) || typeof manifest.factory !== 'function'
    || ('meta' in manifest && manifest.meta !== undefined && typeof manifest.meta !== 'function')) {
    throw new Error(`web boot: ${id} must be built with staticLinked before shell assembly`)
  }
  return manifest as DshClientModuleManifest
}

function platform(id: string, exports: Record<string, unknown>): DshClientModuleManifest {
  return { id, factory: () => exports }
}

/**
 * Supply the shell-linked identities and package-generated manifests through one protocol: Cordis, Zod, and the
 * `staticLinked` client-store. Cordis answers both its published and its upstream module id with one namespace object,
 * so bundles importing either name share one module instance. Every other `PLATFORM_MODULES` entry is answered by a
 * Client row of the composition, and the shell imports no React.
 * @returns Initial module registrations; JavaScript and metadata factories are not evaluated here.
 */
export function getStaticModules(): readonly DshClientModuleManifest[] {
  // The satisfies pin is the projection contract: a word added to
  // PLATFORM_MODULES without a static import here (or vice versa) fails to
  // compile instead of drifting into a runtime require miss.
  return Object.values({
    '@deepseek-ai/cordis': platform('@deepseek-ai/cordis', Cordis),
    'cordis': platform('cordis', Cordis),
    'zod': platform('zod', Zod),
    '@deepseek-ai/dsh-client-store': compiledModule('@deepseek-ai/dsh-client-store', ClientStore),
    // `ui-renderer` is deliberately absent: it is an `immediately` dynamic row
    // that registers '@deepseek-ai/dsh-client-ui-renderer', and `stripClientSuffix`
    // answers a consumer's '<pkg>/client' request from it — verified in the page,
    // where that request still yields `bindSnapshotSelector`. Seeding the
    // '/client' spelling as well put a second registration of the renderer in the
    // shell and compiled its React sources into the shell bundle, which is what
    // made the rail slots call a hook on a null dispatcher.
    // `ui-slots`, `ui-primitives` and `ui-dockkit` are absent for the same reason:
    // their own `lib/client.js` registers the package name, and seeding it would
    // shadow the row and fail the second registration.
  } satisfies Partial<Record<PlatformModule, DshClientModuleManifest>>)
}
