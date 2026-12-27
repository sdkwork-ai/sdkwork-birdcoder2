import { defineConfig } from 'tsdown'

/** The Node provider and its private process bootstraps are published bundles. */
export default defineConfig([
  { entry: ['lib/types/index.js'], outDir: 'lib', format: ['esm'], platform: 'node', target: 'es2024', fixedExtension: false, dts: false, clean: false },
  {
    entry: { process: 'lib/types/process-entry.js' },
    outDir: 'lib',
    format: ['esm'],
    platform: 'node',
    target: 'es2024',
    fixedExtension: false,
    dts: false,
    clean: false,
    // FORK DIVERGENCE: the root tsdown config sets `deps.alwaysBundle` for
    // `@sdkwork/*` sibling inlining, which tsdown rejects together with
    // upstream's `noExternal`. Keep `alwaysBundle` with upstream's bundle list.
    deps: {
      alwaysBundle: ['@deepseek-ai/dsh-subprocess/control', 'acorn', 'birpc'],
    },
  },
  {
    entry: { 'persistent-process': 'lib/types/persistent-process-entry.js' },
    outDir: 'lib',
    format: ['esm'],
    platform: 'node',
    target: 'es2024',
    fixedExtension: false,
    dts: false,
    clean: false,
    deps: {
      alwaysBundle: ['@deepseek-ai/dsh-subprocess/control', 'acorn', 'birpc'],
    },
  },
])
