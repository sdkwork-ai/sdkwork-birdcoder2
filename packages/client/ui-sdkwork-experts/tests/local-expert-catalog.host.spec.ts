/**
 * Local expert catalog regression: the bundled roster, the default HOST
 * divisions, the persona files and the name resolver must describe the same
 * expert set so a listed expert can actually be summoned by name.
 */
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { DEFAULT_DIVISIONS, loadCatalog, readLocalizedExpertPrompt, resolveExpert } from '../src/index.ts'
import { ROSTER } from '../src/client/roster.ts'
import { ZH_NAME } from '../src/names.ts'

const ENGLISH_ROOT = fileURLToPath(new URL('../assets/agency-agents/', import.meta.url))
const CHINESE_ROOT = fileURLToPath(new URL('../assets/agency-agents-zh/', import.meta.url))

describe('the local expert catalog', () => {
  it('loads every roster entry with the default host divisions', async () => {
    const rosterDivisions = [...new Set(ROSTER.map(entry => entry.division))]
    expect(DEFAULT_DIVISIONS).toEqual(expect.arrayContaining(rosterDivisions))
    const catalog = await loadCatalog(ENGLISH_ROOT, DEFAULT_DIVISIONS, 'zh')
    expect(catalog.size).toBe(ROSTER.length)
    for (const entry of ROSTER) {
      expect(catalog.get(entry.slug)?.division, entry.slug).toBe(entry.division)
    }
  })

  it('resolves every roster name and localized name to its own expert', async () => {
    const catalog = await loadCatalog(ENGLISH_ROOT, DEFAULT_DIVISIONS, 'zh')
    const experts = [...catalog.values()]
    for (const entry of ROSTER) {
      const name = ZH_NAME[entry.slug]
      expect(name, `missing Chinese name for ${entry.slug}`).toBeTruthy()
      expect(resolveExpert(experts, name, 'zh').slug, name).toBe(entry.slug)
      expect(resolveExpert(experts, entry.nameEn, 'en').slug, entry.nameEn).toBe(entry.slug)
    }
  })

  it('reads both locale personas for every roster expert at summon boundaries', async () => {
    for (const entry of ROSTER) {
      const zh = await readLocalizedExpertPrompt(ENGLISH_ROOT, CHINESE_ROOT, entry.slug, entry.division, 'zh')
      const en = await readLocalizedExpertPrompt(ENGLISH_ROOT, CHINESE_ROOT, entry.slug, entry.division, 'en')
      expect(zh.prompt.trim().length, entry.slug).toBeGreaterThan(0)
      expect(en.prompt.trim().length, entry.slug).toBeGreaterThan(0)
    }
  })
})
