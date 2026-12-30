import type { Rolldown, UserConfig } from 'tsdown'
import { clientBundle } from '../tsdown.client.ts'

/**
 * Derive a deterministic `CLIENT_CHUNK_FILE`-compliant stem for one split chunk.
 * The Markdown editor keeps one stable lazy chunk name; any other dynamic
 * chunk falls back to its own source-derived name.
 */
function selectChunkStem(chunk: Rolldown.PreRenderedChunk): string {
  if (chunk.name === 'MarkdownEditor' || chunk.name === 'markdown-editor') return 'markdown-editor'
  const stem = chunk.name.replace(/^[^A-Za-z0-9]+/u, '')
  return stem === '' ? 'chunk' : stem
}

export default (options: Parameters<ReturnType<typeof clientBundle>>[0]): UserConfig[] => {
  return clientBundle(import.meta.dirname, ['lib/types/index.js'])(options).map((config) => {
    if (config.name?.endsWith('/client') !== true) return config
    const baseOutput = config.outputOptions && !Array.isArray(config.outputOptions) ? config.outputOptions : {}
    return {
      ...config,
      outputOptions: {
        ...baseOutput,
        codeSplitting: true,
        chunkFileNames: chunk => `client.${selectChunkStem(chunk)}.js`,
      },
    }
  })
}
