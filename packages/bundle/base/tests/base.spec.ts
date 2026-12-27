/**
 * The bundle's substance is its patch file: the `dsh.bundle.patch` manifest
 * field must name a real, parseable patch list.
 */

import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { applyEntryPatches, parseEntryYaml, type PatchOptions } from '@deepseek-ai/cordis-plugin-include'
import { evaluate } from '@deepseek-ai/cordis-plugin-loader'

describe('dsh-base bundle', () => {
  it('declares a parseable patch list through the dsh.bundle.patch manifest field', () => {
    const root = fileURLToPath(new URL('..', import.meta.url))
    const manifest = JSON.parse(
      readFileSync(resolve(root, 'package.json'), 'utf8'),
    ) as {
      dependencies?: Record<string, string>
      dsh?: { bundle?: { patch?: string } }
    }
    expect(manifest.dsh?.bundle?.patch).toBe('./cordis.patch.yml')
    const parsed = parseEntryYaml(readFileSync(resolve(root, manifest.dsh!.bundle!.patch!), 'utf8'))
    expect(Array.isArray(parsed)).toBe(true)
    // The base layer is one insert list over the empty profile root.
    const rows = (parsed as { insert?: { id?: string; name?: string; config?: Record<string, unknown>; disabled?: boolean }[] }[]).flatMap(
      patch => patch.insert ?? [],
    )
    expect(rows.length).toBeGreaterThan(50)
    expect(rows.some(row => row.id === 'agent-loop')).toBe(true)
    expect(rows.filter(row => row.name?.startsWith('@deepseek-ai/dsh-tool-registry-'))
      .map(({ id, name, disabled = false }) => [id, name, disabled])).toEqual([
      ['tool-registry-native', '@deepseek-ai/dsh-tool-registry-native', false],
      ['tool-registry-ptc', '@deepseek-ai/dsh-tool-registry-ptc', true],
    ])
    expect(rows.find(row => row.id === 'session-search-sqlite')?.config).toEqual({ warmup: false })
    expect(rows.find(row => row.id === 'session-telemetry-otel')?.disabled).toBeUndefined()
    expect(rows.find(row => row.id === 'session-telemetry-otel')?.config?.['mode']).toBe('FEEDBACK_ONLY')
    expect(rows.find(row => row.id === 'hmr')).toMatchObject({
      config: { root: [] },
    })
    expect(rows.filter(row => row.id === 'subagent-codex')).toHaveLength(0)
    expect(rows.filter(row => row.id === 'subagent-claude-code')).toHaveLength(0)
    expect(rows.find(row => row.id === 'web')?.config).toEqual({ fetchProvider: 'http' })
    expect(rows.find(row => row.id === 'web-deepseek-api')).toEqual({ id: 'web-deepseek-api', name: '@deepseek-ai/dsh-web-deepseek-api' })
    expect(rows.find(row => row.id === 'web-fetch-http')).toBeDefined()
    expect(rows.find(row => row.id === 'web-search-deepseek')).toMatchObject({
      name: '@deepseek-ai/dsh-web-search-deepseek', config: { apiKeyEnv: 'DEEPSEEK_API_KEY' },
    })
    expect(rows.find(row => row.id === 'tool-web')?.config).toMatchObject({ fetch: true })
    expect(manifest.dependencies).not.toHaveProperty('@deepseek-ai/dsh-subagent-codex')
    expect(manifest.dependencies).not.toHaveProperty('@deepseek-ai/dsh-subagent-claude-code')
    expect(manifest.dependencies).toHaveProperty('@deepseek-ai/dsh-web-fetch-http')
    expect(manifest.dependencies).toHaveProperty('@deepseek-ai/dsh-web-deepseek-api')
    expect(manifest.dependencies).toHaveProperty('@deepseek-ai/dsh-web-search-deepseek')
  })

  // FORK DIVERGENCE (AGENTS.md, "OEM profile"): the base rows read every
  // DeepSeek origin from the deployment profile, and each reader declares the
  // `oem` injection that makes its `!!js` expression wait for the service.
  it('feeds the DeepSeek origins and endpoint bases from the OEM profile', () => {
    const root = fileURLToPath(new URL('..', import.meta.url))
    const parsed = parseEntryYaml(readFileSync(resolve(root, 'cordis.patch.yml'), 'utf8'))
    if (!Array.isArray(parsed)) throw new TypeError('base patch must parse to a patch list')
    const rows = parsed.flatMap((patch): Record<string, unknown>[] =>
      typeof patch === 'object' && patch !== null
        ? (patch as { insert?: Record<string, unknown>[] }).insert ?? []
        : [],
    )
    const oem = rows.find(row => row.id === 'sdkwork-oem')
    expect(oem?.config).toEqual({
      configFile: { __jsExpr: "process.env.DSH_OEM_CONFIG ?? dshHomePath('oem.json')" },
    })
    const account = rows.find(row => row.id === 'deepseek-account')
    expect(account?.inject).toEqual(['oem'])
    expect(account?.config).toMatchObject({
      platformOrigin: { __jsExpr: 'ctx.oem.deepseek.platformOrigin' },
      inferenceOrigin: { __jsExpr: 'ctx.oem.deepseek.inferenceOrigin' },
      applicationOrigins: { __jsExpr: 'ctx.oem.application.origins' },
      allowLoopbackHttp: { __jsExpr: 'ctx.oem.deepseek.allowLoopbackHttp' },
      allowInsecureHttp: { __jsExpr: 'ctx.oem.deepseek.allowInsecureHttp' },
      rewriteBrowserOrigin: { __jsExpr: 'ctx.oem.deepseek.rewriteBrowserOrigin' },
    })
    // The DeepSeek API-key vendor route never follows the OEM profile: its
    // endpoint and displayed placeholder stay DeepSeek.
    const vendor = rows.find(row => row.id === 'llm-deepseek')
    expect(vendor?.inject).toBeUndefined()
    expect(vendor?.config).toBeUndefined()
    for (const id of ['llm-deepseek-account', 'web-search-deepseek']) {
      const row = rows.find(candidate => candidate.id === id)
      if (row === undefined) throw new Error(`base patch must mount ${id}`)
      expect(row.inject).toEqual(['oem'])
      const baseURL = (row.config as { baseURL?: { __jsExpr?: unknown } } | undefined)?.baseURL?.__jsExpr
      expect(baseURL).toMatch(/^ctx\.oem\.deepseek\.(messagesBaseUrl|webSearchBaseUrl) \|\| undefined$/u)
    }
    // Upstream moved this provider's endpoint and credential fields into settings
    // (`searchBaseURL`/`fetchBaseURL`), so its row carries no OEM override any more
    // and the profile's `deepseek.webApiBaseUrl` no longer applies here.
    const webApi = rows.find(candidate => candidate.id === 'web-deepseek-api')
    if (webApi === undefined) throw new Error('base patch must mount web-deepseek-api')
    expect(webApi.inject).toBeUndefined()
    expect(webApi.config).toBeUndefined()
  })

  it('keeps each auxiliary task preference when separate bundles override different rows', () => {
    const base = parseEntryYaml(readFileSync(new URL('../cordis.patch.yml', import.meta.url), 'utf8')) as PatchOptions[]
    const title = { model: 'primary', reasoningEffort: 'off' }
    const translation = { model: { provider: 'translator', model: 'small' } }
    const shared = { model: 'automatic', reasoningEffort: 'low' }
    const { data: entries } = applyEntryPatches([], [
      ...base,
      { id: 'auxiliary-model-session-title', config: title },
      { id: 'auxiliary-model-translation', config: translation },
      { id: 'auxiliary-model', config: shared },
    ])
    const row = (id: string) => entries.find(entry => entry.id === id)
    expect(row('auxiliary-model')?.config).toEqual(shared)
    const name = '@deepseek-ai/dsh-auxiliary-model/slot'
    expect(row('auxiliary-model-session-title')).toMatchObject({ name, config: title })
    expect(row('auxiliary-model-translation')).toMatchObject({ name, config: translation })
    expect(row('auxiliary-model-timeline-report')?.name).toBe(name)
    expect(row('auxiliary-model-auto-review')?.name).toBe(name)
  })

  it('gates each shell stack by platform with a symmetric disabled expression', () => {
    const root = fileURLToPath(new URL('..', import.meta.url))
    const parsed = parseEntryYaml(readFileSync(resolve(root, 'cordis.patch.yml'), 'utf8'))
    if (!Array.isArray(parsed)) throw new TypeError('base patch must parse to a patch list')
    const rows = parsed.flatMap((patch): Record<string, unknown>[] =>
      typeof patch === 'object' && patch !== null
        ? (patch as { insert?: Record<string, unknown>[] }).insert ?? []
        : [],
    )
    // Symmetric gating: each stack's executor and tool rows carry the same
    // platform fact, inverted between the bash and pwsh twins, so exactly one
    // shell stack mounts per host. Evaluate with a platform-scoped context
    // (the `with` scope shadows the global `process`) so both outcomes pin on
    // every host.
    for (const [id, win32, linux] of [
      ['bash-sandbox', true, false],
      ['tool-bash', true, false],
      ['pwsh-sandbox', false, true],
      ['tool-pwsh', false, true],
    ] as const) {
      const row = rows.find(candidate => candidate.id === id)
      if (row === undefined) throw new Error(`base patch must mount ${id}`)
      const expression = (row.disabled as { __jsExpr?: string } | undefined)?.__jsExpr
      if (expression === undefined) throw new Error(`${id} must gate on a !!js disabled expression`)
      expect(Boolean(evaluate({ process: { platform: 'win32' } }, expression)), `${id} on win32`).toBe(win32)
      expect(Boolean(evaluate({ process: { platform: 'linux' } }, expression)), `${id} on linux`).toBe(linux)
    }
    // The platform layer folded into these rows: no separate patch file ships.
    expect(existsSync(resolve(root, 'windows.cordis.patch.yml'))).toBe(false)
  })
})
