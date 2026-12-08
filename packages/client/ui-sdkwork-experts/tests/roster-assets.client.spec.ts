/**
 * The bundled persona assets and the generated roster index cover the same
 * experts, and the entries upstream changed in v1.4.5 carry the upstream
 * bilingual description in both places. The roster's display descriptions are
 * curated for the market and need not repeat the persona frontmatter, so this
 * checks coverage plus the entries this repository explicitly synced.
 */
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { ROSTER } from '../src/client/roster.ts'

const ASSETS = fileURLToPath(new URL('../assets', import.meta.url))

/** The frontmatter fields this check compares. */
interface AssetFrontmatter {
  name: string
  description: string
  descriptionEn?: string
}

/** The entries upstream v1.4.5 added a bilingual description to. */
const SYNCED = {
  'engineering-knowledge-graph-engineer': {
    nameEn: 'Knowledge Graph Engineer',
    description: '将信息与能力建模为相互连接的实体和关系，支持动态上下文导航、模块化能力组合，并降低 token 成本与模型幻觉。',
    descriptionEn: 'Structures information and capabilities into interconnected nodes (entities) and edges (relationships) — enabling dynamic context navigation, modular competency chaining, lower token costs, and hallucination reduction.',
  },
  'research-synthesist': {
    nameEn: 'Research Synthesist',
    description: '开展文献检索、信源评价与证据综合，将分散材料整理为结构清晰、权重诚实的研究结论。',
    descriptionEn: 'Expert in literature review, source evaluation, and evidence synthesis — turns a scattered pile of sources into a structured, honestly-weighted map of what the evidence actually supports',
  },
  'specialized-master-plan-architect': {
    nameEn: 'Master Plan Architect',
    description: '负责总体方案规划、技术讲解与风险审查，编写完整、可执行的 Markdown 实施计划，不直接执行代码。',
    descriptionEn: 'Master planning architect, technical educator, and ruthless plan critic who specializes in deep architectural teaching, Red Teaming / risk critique, and crafting comprehensive Implementation Plans in Markdown with ZERO code execution.',
  },
} as const

/** Strip one layer of YAML quotes and the escapes this corpus uses. */
function unquote(raw: string): string {
  const value = raw.trim()
  if (value.length >= 2 && value.startsWith('"') && value.endsWith('"')) {
    try { return JSON.parse(value) as string } catch { return value.slice(1, -1) }
  }
  if (value.length >= 2 && value.startsWith("'") && value.endsWith("'")) {
    return value.slice(1, -1).replace(/''/g, "'")
  }
  return value
}

/** Parse the simple `key: value` frontmatter these persona files carry. */
function frontmatter(text: string): Record<string, string> | undefined {
  const match = /^---\r?\n([\s\S]*?)\r?\n---/u.exec(text)
  if (match === null) return undefined
  const fields: Record<string, string> = {}
  for (const line of match[1]!.split(/\r?\n/u)) {
    const field = /^([A-Za-z][\w-]*):\s*(.*)$/u.exec(line)
    if (field !== null) fields[field[1]!] = unquote(field[2]!)
  }
  return fields
}

/** Index every persona file under one asset tree by its filename stem. */
function assetIndex(tree: 'agency-agents' | 'agency-agents-zh'): Map<string, AssetFrontmatter> {
  const index = new Map<string, AssetFrontmatter>()
  const walk = (directory: string): void => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name)
      if (entry.isDirectory()) { walk(path); continue }
      if (!entry.name.endsWith('.md')) continue
      const fields = frontmatter(readFileSync(path, 'utf8'))
      if (fields === undefined || fields.name === undefined || fields.description === undefined) continue
      index.set(entry.name.slice(0, -3), {
        name: fields.name,
        description: fields.description,
        ...(fields.descriptionEn === undefined ? {} : { descriptionEn: fields.descriptionEn }),
      })
    }
  }
  walk(join(ASSETS, tree))
  return index
}

describe('the bundled expert data plane', () => {
  it('covers every roster entry in both asset trees and carries the v1.4.5 entries verbatim', () => {
    const english = assetIndex('agency-agents')
    const chinese = assetIndex('agency-agents-zh')
    expect(english.size).toBe(331)
    expect(chinese.size).toBe(331)
    expect(ROSTER).toHaveLength(331)

    const missing = ROSTER
      .filter(entry => !english.has(entry.slug) || !chinese.has(entry.slug))
      .map(entry => entry.slug)
    expect(missing).toEqual([])

    const mismatches: string[] = []
    for (const entry of ROSTER) {
      const expected = (SYNCED as Record<string, { nameEn: string; description: string; descriptionEn: string }>)[entry.slug]
      if (expected === undefined) continue
      if (entry.nameEn !== expected.nameEn) mismatches.push(`${entry.slug}: roster English name differs`)
      if (entry.description !== expected.description) mismatches.push(`${entry.slug}: roster Chinese description differs`)
      if (entry.descriptionEn !== expected.descriptionEn) mismatches.push(`${entry.slug}: roster English description differs`)
      const en = english.get(entry.slug)
      const zh = chinese.get(entry.slug)
      if (en?.name !== expected.nameEn) mismatches.push(`${entry.slug}: English asset name differs`)
      if (en?.descriptionEn !== expected.descriptionEn) mismatches.push(`${entry.slug}: English asset description differs`)
      if (zh?.description !== expected.description) mismatches.push(`${entry.slug}: Chinese asset description differs`)
    }
    expect(mismatches).toEqual([])
  })
})
