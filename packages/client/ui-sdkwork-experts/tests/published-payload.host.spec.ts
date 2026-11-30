/**
 * The published payload must be closed over its own build output.
 *
 * The Host half is bundled into shared chunks (`lib/types-<hash>.js`) that
 * `lib/index.js` and `lib/remote.js` import. Those chunks are not entry points,
 * so nothing in `exports` names them, and a `files` list that omits them ships a
 * package that fails to import with ERR_MODULE_NOT_FOUND — which is exactly how
 * the expert plugin went missing from the installed desktop app.
 *
 * This spec pins the two halves that keep it from happening again: the `files`
 * patterns cover the chunk output, and every relative import of a shipped entry
 * resolves to a file the same `files` patterns publish.
 */
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const PACKAGE_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const MANIFEST = JSON.parse(readFileSync(join(PACKAGE_ROOT, 'package.json'), 'utf8')) as {
  files: string[]
  exports: Record<string, { types?: string; default?: string }>
}

/**
 * Match one package-relative path against a `files` entry's glob.
 * @param entry - one `files` pattern (`*`, `**` and `?` supported).
 * @param candidate - the package-relative path with forward slashes.
 * @returns whether the entry publishes the path.
 */
function matches(entry: string, candidate: string): boolean {
  // Tokenize the glob syntax before escaping, so the regex fragments inserted
  // for one token are not rewritten by a later token's replacement.
  const pattern = entry
    .replace(/[.+^${}()|[\]\\]/gu, '\\$&')
    .replace(/\*\*\//gu, '\u0000')
    .replace(/\*\*/gu, '\u0001')
    .replace(/\*/gu, '\u0002')
    .replace(/\?/gu, '\u0003')
    // npm's `files` globs treat `**/` as zero or more directories, so a file
    // directly under the prefix (`lib/types/remote.d.ts`) matches `lib/types/**/*.d.ts`.
    .replace(/\u0000/gu, '(?:[^/]*/)*')
    .replace(/\u0001/gu, '.*')
    .replace(/\u0002/gu, '[^/]*')
    .replace(/\u0003/gu, '[^/]')
  return new RegExp(`^${pattern}$`, 'u').test(candidate)
}

/** Whether the manifest publishes one package-relative path. */
function published(path: string): boolean {
  return MANIFEST.files.some(entry => matches(entry, path))
}

/** Entry files the package exports for runtime use. */
function entryFiles(): string[] {
  return Object.values(MANIFEST.exports)
    .map(entry => entry.default)
    .filter((value): value is string => typeof value === 'string')
    .map(value => value.replace(/^\.\//u, ''))
}

/**
 * The relative modules one built file imports.
 * @param file - absolute path of the built entry.
 * @returns package-relative import targets with forward slashes.
 */
function relativeImports(file: string): string[] {
  const source = readFileSync(file, 'utf8')
  const specifiers = [...source.matchAll(/(?:from\s*|require\()\s*["'](\.{1,2}\/[^"']+)["']/gu)]
    .map(match => match[1]!)
  return specifiers.map(specifier => relative(PACKAGE_ROOT, resolve(dirname(file), specifier)).split('\\').join('/'))
}

describe('published payload', () => {
  it('lists a pattern that covers the Host bundle\'s shared chunks', () => {
    // The chunk names carry a content hash, so only a glob can cover them.
    expect(MANIFEST.files).toContain('lib/*.js')
    expect(published('lib/types-abc12345.js')).toBe(true)
  })

  it('publishes the declaration file the ./remote export points at', () => {
    const types = MANIFEST.exports['./remote']?.types
    expect(types).toBeDefined()
    expect(published(types!.replace(/^\.\//u, ''))).toBe(true)
    expect(existsSync(join(PACKAGE_ROOT, types!))).toBe(true)
  })

  it.skipIf(!existsSync(join(PACKAGE_ROOT, 'lib', 'index.js')))(
    'publishes every relative import of the built entries',
    () => {
      const missing: string[] = []
      for (const entry of entryFiles()) {
        const file = join(PACKAGE_ROOT, entry)
        if (!existsSync(file)) continue
        for (const target of relativeImports(file)) {
          if (!published(target)) missing.push(`${entry} imports ${target}`)
        }
      }
      expect(missing).toEqual([])
    },
  )
})
