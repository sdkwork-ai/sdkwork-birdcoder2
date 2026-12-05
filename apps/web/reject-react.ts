/** Build rule of the Web and Desktop browser shell: React is never a shell input. */

import type { Plugin } from 'vite'

/** `react` and `react-dom`, alone or with a subpath such as `react/jsx-runtime` or `react-dom/client`. */
const REACT_SPECIFIER = /^react(?:-dom)?(?:\/|$)/u

/**
 * FORK DIVERGENCE: the shell seeds four SDKWork client modules from source
 * (`packages/client/web/src/seed.ts`, `apps/web/vite-source-aliases.ts`) so every
 * SDKWork plugin shares one glyph and token identity. Those sources are `.tsx`
 * and therefore the only React-bearing edge in the shell graph; the React they
 * reach is the single deduped copy the web shell has always shipped. Upstream
 * carries no such seed, so its rule can be stricter than the fork's graph.
 */
const FORK_SEEDED_MODULE_SOURCES = [
  'packages/client/ui-renderer/',
  'packages/client/ui-sdkwork-iam/',
  'packages/client/ui-sdkwork-settings-menu/',
  'packages/client/ui-sdkwork-app-modes/',
]

/**
 * Whether the importer is one of the shell-linked fork seed modules.
 * @param importer - absolute path of the importing module.
 * @returns true when the edge belongs to a fork-seeded module.
 */
function isForkSeededModule(importer: string | undefined): boolean {
  if (importer === undefined) return false
  const path = importer.replaceAll('\\', '/')
  if (FORK_SEEDED_MODULE_SOURCES.some(source => path.includes(`/${source}`))) return true
  // The rule polices first-party edges: once the shell links the seeded modules
  // it carries the React packages the browser has always shipped, and every
  // React-ecosystem vendor file they reach (`react-dom`, `use-sync-external-store`,
  // `scheduler`) imports `react` itself — vendor plumbing, not shell code.
  return path.includes('/node_modules/')
}

/**
 * Reject a build whose module graph imports `react` or `react-dom`, directly or through a dependency. The
 * `@deepseek-ai/dsh-client-ui-react` Client row supplies React to every plugin through the module table, so the
 * shell bundles no copy of it.
 * @returns Vite plugin for one bundle; the page build and `worker.plugins` each take their own instance.
 */
export function rejectShellReact(): Plugin {
  return {
    name: 'dsh-reject-shell-react',
    enforce: 'pre',
    resolveId(source, importer) {
      if (!REACT_SPECIFIER.test(source)) return null
      if (isForkSeededModule(importer)) return null
      this.error(
        `web shell: ${importer ?? 'a build entry'} imports ${JSON.stringify(source)}. `
        + 'The @deepseek-ai/dsh-client-ui-react Client row supplies React through the module table, '
        + 'so the shell must not bundle react or react-dom; move the React code into a Client plugin package.',
      )
    },
  }
}
