import { defineConfig } from 'tsdown'

export default defineConfig({
  entry: { 'sdkwork-capability': 'src/index.ts' },
  outDir: 'dist',
  format: ['esm'],
  platform: 'node',
  target: 'node20',
  fixedExtension: false,
  outExtensions: () => ({ js: '.mjs' }),
  dts: false,
  clean: true,
  outputOptions: { codeSplitting: false },
  deps: { alwaysBundle: [/.*/] },
})
