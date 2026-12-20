/**
 * OEM download publication contract.
 *
 * The verified ModelScope manifest is the only source of installer facts. The
 * publication target comes from the explicit OEM domain's binding, and logging
 * in to that domain must yield the tokens used for that domain's app-api call.
 */
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  buildDownloadPublication,
  publishDownloadCatalog,
  resolveOemPublicationTarget,
} from './release/publish-download-catalog.ts'

const roots: string[] = []

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

function writeOemFixture(): string {
  const root = mkdtempSync(join(tmpdir(), 'oem-download-publication-'))
  roots.push(root)
  mkdirSync(join(root, 'etc', 'oem', 'alpha'), { recursive: true })
  mkdirSync(join(root, 'etc', 'oem', 'beta'), { recursive: true })
  writeFileSync(join(root, 'etc', 'oem', 'oem.catalog.json'), JSON.stringify({
    schemaVersion: 1,
    kind: 'sdkwork.oem.catalog',
    default: 'alpha',
    oems: {
      alpha: { label: 'Alpha', binding: 'alpha/oem.json' },
      beta: { label: 'Beta', binding: 'beta/oem.json' },
    },
  }))
  const binding = (domain: string, displayName: string, enabled: boolean) => ({
    schemaVersion: 1,
    kind: 'sdkwork.oem.binding',
    key: domain.split('.')[0],
    release: { enabled },
    brand: { displayName, primaryDomain: domain },
    environments: {
      production: {
        apiBaseUrl: `https://api.${domain}`,
        iamBaseUrl: `https://api.${domain}`,
        tenantId: '100001',
        organizationId: '0',
      },
    },
    surfaces: {
      'sdkwork-birdcoder2-desktop': {
        deployApplicationUuid: domain.startsWith('alpha')
          ? 'aaaaaaaa-0000-4000-8000-000000000001'
          : 'bbbbbbbb-0000-4000-8000-000000000001',
      },
    },
  })
  writeFileSync(join(root, 'etc', 'oem', 'alpha', 'oem.json'),
    JSON.stringify(binding('alpha.example.com', 'Alpha App', true)))
  writeFileSync(join(root, 'etc', 'oem', 'beta', 'oem.json'),
    JSON.stringify(binding('beta.example.com', 'Beta App', false)))
  return root
}

function manifest() {
  const targets = [
    ['win-x64', 'Windows x64', 'windows-x64'],
    ['win-arm64', 'Windows ARM64', 'windows-arm64'],
    ['mac-x64', 'macOS Intel', 'mac-intel'],
    ['mac-arm64', 'macOS Apple Silicon', 'mac-arm'],
    ['linux-x64', 'Linux x64', 'linux-x64'],
    ['linux-arm64', 'Linux ARM64', 'linux-arm'],
  ] as const
  return {
    provider: 'modelscope',
    dataset: 'sdkwork/birdcoder',
    version: '0.3.0-rc.3',
    channel: 'nightly',
    tag: 'birdcoder-v0.3.0-rc.3',
    files: targets.map(([target, label, slug], index) => ({
      target,
      label,
      path: `nightly/BirdCoder-${slug}.bin`,
      release: `BirdCoder-0.3.0-rc.3-${target}.bin`,
      sha256: String(index + 1).padStart(64, '0'),
      size: 1000 + index,
      url: `https://www.modelscope.cn/datasets/sdkwork/birdcoder/resolve/master/nightly/BirdCoder-${slug}.bin?view=false`,
    })),
  }
}

describe('OEM download publication', () => {
  it('resolves explicit domains to their own binding without using the catalog default', () => {
    const root = writeOemFixture()
    const alpha = resolveOemPublicationTarget(root, ' Alpha.Example.com ', 'production')
    expect(alpha).toMatchObject({
      domain: 'alpha.example.com',
      key: 'alpha',
      displayName: 'Alpha App',
      apiBaseUrl: 'https://api.alpha.example.com',
      iamBaseUrl: 'https://api.alpha.example.com',
    })
    expect(() => resolveOemPublicationTarget(root, '', 'production')).toThrow(/OEM primary domain/)
    expect(() => resolveOemPublicationTarget(root, 'alpha', 'production')).toThrow(/OEM primary domain/)
    expect(() => resolveOemPublicationTarget(root, 'https://alpha.example.com', 'production')).toThrow(/OEM primary domain/)
    expect(() => resolveOemPublicationTarget(root, 'unknown.example.com', 'production')).toThrow(/matches 0 bindings/)
    expect(() => resolveOemPublicationTarget(root, 'beta.example.com', 'production')).toThrow(/is staged/)
  })

  it('maps every mirrored target to the Deploy download catalog shape', () => {
    const target = resolveOemPublicationTarget(writeOemFixture(), 'alpha.example.com', 'production')
    const body = buildDownloadPublication(manifest(), target, {
      dataset: 'sdkwork/birdcoder',
      version: '0.3.0-rc.3',
      channel: 'nightly',
    })
    expect(body.catalog).toMatchObject({
      app_id: 'aaaaaaaa-0000-4000-8000-000000000001',
      product_name: 'Alpha App',
      product_version: '0.3.0-rc.3',
      default_channel_key: 'nightly',
    })
    expect(body.items.map(item => item.itemKey)).toEqual([
      'win-x64', 'win-arm64', 'macos-x64', 'macos-arm64', 'linux-x64', 'linux-arm64',
    ])
    expect(body.items.map(item => item.item.platform)).toEqual([
      'windows', 'windows', 'macos', 'macos', 'linux', 'linux',
    ])
    expect(body.items.filter(item => item.item.primary_action)).toHaveLength(1)
    expect(body.items[0]?.item).toMatchObject({
      file_name: 'BirdCoder-windows-x64.bin',
      version: '0.3.0-rc.3',
      checksum_sha256: '1'.padStart(64, '0'),
      size_bytes: '1000',
    })
    expect(() => buildDownloadPublication({ ...manifest(), version: '9.9.9' }, target, {
      dataset: 'sdkwork/birdcoder',
      version: '0.3.0-rc.3',
      channel: 'nightly',
    })).toThrow(/does not match/)
  })

  it('uses the tokens issued by each selected OEM IAM only against that OEM API', async () => {
    const root = writeOemFixture()
    const alpha = resolveOemPublicationTarget(root, 'alpha.example.com', 'production')
    const alphaLogin = {
      ...alpha,
      domain: 'alpha.example.com',
    }
    const otherDomain = { ...alphaLogin, domain: 'other.example.com', apiBaseUrl: 'https://api.other.example.com', iamBaseUrl: 'https://api.other.example.com' }
    const calls: { url: string; body?: string; access?: string | null; auth?: string | null }[] = []
    const fetchImpl: typeof fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
      const headers = new Headers(init?.headers)
      const body = typeof init?.body === 'string' ? init.body : undefined
      calls.push({ url, ...(body === undefined ? {} : { body }), access: headers.get('access-token'), auth: headers.get('authorization') })
      const host = new URL(url).hostname
      if (url.endsWith('/app/v3/api/auth/sessions')) {
        return new Response(JSON.stringify({
          code: 0,
          data: { item: { accessToken: `access-${host}`, authToken: `auth-${host}` } },
          traceId: 'trace',
        }), { status: 201, headers: { 'content-type': 'application/json' } })
      }
      if (url.includes('/app/v3/api/download_publications/')) {
        return new Response(JSON.stringify({ code: 0, data: { status: 'PUBLISHED' }, traceId: 'trace' }), {
          status: 200, headers: { 'content-type': 'application/json' },
        })
      }
      if (url.includes('/app/v3/api/downloads/catalog/')) {
        return new Response(JSON.stringify({
          code: 0,
          data: {
            product: { id: 'app.sdkwork.birdcoder', name: 'Alpha App', version: '0.3.0-rc.3' },
            cards: [{ actions: manifest().files.map((_file, index) => ({ id: String(index) })) }],
          },
          traceId: 'trace',
        }), { status: 200, headers: { 'content-type': 'application/json' } })
      }
      return new Response('unexpected', { status: 500 })
    }
    const run = (target: typeof alphaLogin) => publishDownloadCatalog({
      target,
      manifest: manifest(),
      version: '0.3.0-rc.3',
      channel: 'nightly',
      dataset: 'sdkwork/birdcoder',
      username: 'publisher',
      password: 'prompt-only-password',
    }, fetchImpl)

    const result = await run(alphaLogin)
    expect(result).toMatchObject({ oemDomain: 'alpha.example.com', installers: 6 })
    const alphaPublish = calls.find(call => call.url.includes('/download_publications/'))
    expect(alphaPublish?.url).toContain('api.alpha.example.com')
    expect(alphaPublish?.access).toBe('access-api.alpha.example.com')
    expect(alphaPublish?.auth).toBe('Bearer auth-api.alpha.example.com')
    expect(calls.some(call => call.url.includes('other.example.com'))).toBe(false)
    expect(calls.filter(call => call.url.includes('/download_publications/'))
      .every(call => !call.body?.includes('prompt-only-password'))).toBe(true)

    calls.length = 0
    await run(otherDomain)
    const otherPublish = calls.find(call => call.url.includes('/download_publications/'))
    expect(otherPublish?.url).toContain('api.other.example.com')
    expect(otherPublish?.access).toBe('access-api.other.example.com')
    expect(otherPublish?.access).not.toContain('alpha.example.com')
  })
})
