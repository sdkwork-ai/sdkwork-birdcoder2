import { createHash } from 'node:crypto'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { deflateRawSync } from 'node:zlib'
import { afterEach, describe, expect, it } from 'vitest'
import {
  createLocalExpertPackageService,
  type LocalExpertPackageDescriptor,
} from '../src/local-expert-package.ts'

function buildZip(entries: Record<string, string>, compress = false): Uint8Array<ArrayBuffer> {
  const encoder = new TextEncoder()
  const localParts: Uint8Array[] = []
  const centralParts: Uint8Array[] = []
  let offset = 0
  for (const [name, content] of Object.entries(entries)) {
    const nameBytes = encoder.encode(name)
    const raw = encoder.encode(content)
    const body = compress ? deflateRawSync(raw) : raw
    const method = compress ? 8 : 0
    const local = new Uint8Array(30 + nameBytes.length + body.length)
    const localView = new DataView(local.buffer)
    localView.setUint32(0, 0x04034b50, true)
    localView.setUint16(4, 20, true)
    localView.setUint16(6, 0x0800, true)
    localView.setUint16(8, method, true)
    localView.setUint32(18, body.length, true)
    localView.setUint32(22, raw.length, true)
    localView.setUint16(26, nameBytes.length, true)
    local.set(nameBytes, 30)
    local.set(body, 30 + nameBytes.length)
    localParts.push(local)

    const central = new Uint8Array(46 + nameBytes.length)
    const centralView = new DataView(central.buffer)
    centralView.setUint32(0, 0x02014b50, true)
    centralView.setUint16(4, 20, true)
    centralView.setUint16(6, 20, true)
    centralView.setUint16(8, 0x0800, true)
    centralView.setUint16(10, method, true)
    centralView.setUint32(20, body.length, true)
    centralView.setUint32(24, raw.length, true)
    centralView.setUint16(28, nameBytes.length, true)
    centralView.setUint32(42, offset, true)
    central.set(nameBytes, 46)
    centralParts.push(central)
    offset += local.length
  }
  const centralSize = centralParts.reduce((sum, part) => sum + part.length, 0)
  const eocd = new Uint8Array(22)
  const eocdView = new DataView(eocd.buffer)
  eocdView.setUint32(0, 0x06054b50, true)
  eocdView.setUint16(8, centralParts.length, true)
  eocdView.setUint16(10, centralParts.length, true)
  eocdView.setUint32(12, centralSize, true)
  eocdView.setUint32(16, offset, true)
  const output = new Uint8Array(offset + centralSize + eocd.length)
  let cursor = 0
  for (const part of [...localParts, ...centralParts, eocd]) {
    output.set(part, cursor)
    cursor += part.length
  }
  return output
}

function checksum(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex')
}

const tempDirs: string[] = []

async function tempRoot(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'sdkwork-local-expert-'))
  tempDirs.push(dir)
  return dir
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir !== undefined) await rm(dir, { recursive: true, force: true })
  }
})

function descriptor(version: string, archiveUrl: string, archiveChecksum: string): LocalExpertPackageDescriptor {
  return {
    agentId: 'agent.expert.local-reviewer',
    slug: 'local-reviewer',
    engine: 'openclaw',
    version,
    entrypoint: 'openclaw/manifest.json',
    fileName: `local-reviewer-${version}.zip`,
    archiveUrl,
    checksum: archiveChecksum,
  }
}

describe('local expert package host service', () => {
  it('downloads, verifies, extracts and activates a package version', async () => {
    const root = await tempRoot()
    const archive = buildZip({
      'openclaw/manifest.json': JSON.stringify({ version: '1.2.0', systemPrompt: 'You review contracts.' }),
      'openclaw/notes.txt': 'supporting material',
    }, true)
    const fetchImpl = (async () => new Response(archive, { status: 200 })) as typeof fetch
    const service = createLocalExpertPackageService(root, { fetchImpl })

    const installed = await service.install(descriptor('1.2.0', 'https://drive.example/archive.zip', checksum(archive)))
    expect(installed.reused).toBe(false)
    expect(installed.package.activeVersion).toBe('1.2.0')
    expect(installed.package.versions).toHaveLength(1)
    expect(await readFile(join(root, 'local-reviewer', '1.2.0', 'openclaw', 'notes.txt'), 'utf8')).toBe('supporting material')
    expect(await service.readActiveInstructions('local-reviewer')).toBe('You review contracts.')
    // A Host-disambiguated catalog slug still resolves the installed package
    // through its stable managed-agent id.
    expect(await service.readActiveInstructions('local-reviewer-disambiguated', 'agent.expert.local-reviewer'))
      .toBe('You review contracts.')
    expect(await service.readActiveInstructions('local-reviewer', 'agent.expert.someone-else'))
      .toBeUndefined()

    // Installing the same version again reuses the extracted directory.
    const reused = await service.install(descriptor('1.2.0', 'https://drive.example/archive.zip', checksum(archive)))
    expect(reused.reused).toBe(true)
    expect(reused.package.versions).toHaveLength(1)
  })

  it('keeps prior versions when upgrading and activates the new one', async () => {
    const root = await tempRoot()
    const v1 = buildZip({ 'openclaw/manifest.json': JSON.stringify({ version: '1.0.0', prompt: 'v1 instructions' }) })
    const v2 = buildZip({
      'openclaw/manifest.json': JSON.stringify({ version: '2.0.0' }),
      'openclaw/INSTRUCTIONS.md': 'v2 instructions',
    })
    const archives = new Map([
      ['https://drive.example/v1.zip', v1],
      ['https://drive.example/v2.zip', v2],
    ])
    const fetchImpl = (async (input: string | URL | Request) => {
      let url: string
      if (typeof input === 'string') url = input
      else if (input instanceof URL) url = input.href
      else url = input.url
      const archive = archives.get(url)
      if (archive === undefined) return new Response(null, { status: 404 })
      return new Response(archive, { status: 200 })
    }) as typeof fetch
    const service = createLocalExpertPackageService(root, { fetchImpl })

    await service.install(descriptor('1.0.0', 'https://drive.example/v1.zip', checksum(v1)))
    const upgraded = await service.install(descriptor('2.0.0', 'https://drive.example/v2.zip', checksum(v2)))
    expect(upgraded.package.activeVersion).toBe('2.0.0')
    expect(upgraded.package.versions.map(item => item.version)).toEqual(['2.0.0', '1.0.0'])
    expect(await service.readActiveInstructions('local-reviewer')).toBe('v2 instructions')

    // Returning to the older version keeps both extracts and activates v1.
    const rolledBack = await service.install(descriptor('1.0.0', 'https://drive.example/v1.zip', checksum(v1)))
    expect(rolledBack.reused).toBe(true)
    expect(rolledBack.package.activeVersion).toBe('1.0.0')
    expect(await service.readActiveInstructions('local-reviewer')).toBe('v1 instructions')

    const listed = await service.list()
    expect(listed).toHaveLength(1)
    expect(listed[0]?.slug).toBe('local-reviewer')
  })

  it('ignores an instructionsFile that escapes the extracted package', async () => {
    const root = await tempRoot()
    const archive = buildZip({
      'openclaw/manifest.json': JSON.stringify({ instructionsFile: '../../../outside.txt' }),
    })
    const service = createLocalExpertPackageService(root, {
      fetchImpl: (async () => new Response(archive, { status: 200 })) as typeof fetch,
    })
    await service.install(descriptor('1.0.0', 'https://drive.example/escape.zip', checksum(archive)))
    expect(await service.readActiveInstructions('local-reviewer')).toBeUndefined()
  })

  it('accepts the full 128-character managed-agent slug', async () => {
    const root = await tempRoot()
    const slug = 'a'.repeat(128)
    const archive = buildZip({ 'openclaw/manifest.json': JSON.stringify({ prompt: 'long slug instructions' }) })
    const service = createLocalExpertPackageService(root, {
      fetchImpl: (async () => new Response(archive, { status: 200 })) as typeof fetch,
    })
    await service.install({
      ...descriptor('1.0.0', 'https://drive.example/long.zip', checksum(archive)),
      slug,
    })
    expect(await service.readActiveInstructions(slug)).toBe('long slug instructions')
  })

  it('enforces the package archive limits and caps instructions', async () => {
    const root = await tempRoot()
    const oversized = buildZip({
      'openclaw/manifest.json': '{}',
      'openclaw/big.bin': 'x'.repeat(8 * 1024 * 1024 + 1),
    })
    const limited = createLocalExpertPackageService(root, {
      fetchImpl: (async () => new Response(oversized, { status: 200 })) as typeof fetch,
    })
    await expect(limited.install(descriptor('1.0.0', 'https://drive.example/big.zip', checksum(oversized))))
      .rejects.toThrow(/too large/u)

    const longPrompt = 'p'.repeat(200_001)
    const archive = buildZip({ 'openclaw/manifest.json': JSON.stringify({ prompt: longPrompt }) })
    const service = createLocalExpertPackageService(root, {
      fetchImpl: (async () => new Response(archive, { status: 200 })) as typeof fetch,
    })
    await service.install(descriptor('1.0.0', 'https://drive.example/long.zip', checksum(archive)))
    expect(await service.readActiveInstructions('local-reviewer')).toHaveLength(200_000)
  })

  it('rejects checksum mismatches, missing entrypoints and path traversal entries', async () => {
    const root = await tempRoot()
    const archive = buildZip({ 'openclaw/manifest.json': '{}' })
    const service = createLocalExpertPackageService(root, {
      fetchImpl: (async () => new Response(archive, { status: 200 })) as typeof fetch,
    })
    await expect(
      service.install(descriptor('1.0.0', 'https://drive.example/v1.zip', '0'.repeat(64))),
    ).rejects.toThrow(/checksum mismatch/u)

    const missingEntrypoint = buildZip({ 'other/manifest.json': '{}' })
    const serviceMissing = createLocalExpertPackageService(root, {
      fetchImpl: (async () => new Response(missingEntrypoint, { status: 200 })) as typeof fetch,
    })
    await expect(
      serviceMissing.install(descriptor('1.0.0', 'https://drive.example/v1.zip', checksum(missingEntrypoint))),
    ).rejects.toThrow(/missing the declared entrypoint/u)

    const traversal = buildZip({ '../escape.txt': 'x', 'openclaw/manifest.json': '{}' })
    const serviceTraversal = createLocalExpertPackageService(root, {
      fetchImpl: (async () => new Response(traversal, { status: 200 })) as typeof fetch,
    })
    await expect(
      serviceTraversal.install(descriptor('1.0.0', 'https://drive.example/v1.zip', checksum(traversal))),
    ).rejects.toThrow(/not normalized/u)
  })

  it('switches the active version explicitly and keeps the published pointer for rollback pins', async () => {
    const root = await tempRoot()
    const v1 = buildZip({ 'openclaw/manifest.json': JSON.stringify({ prompt: 'v1 instructions' }) })
    const v2 = buildZip({ 'openclaw/manifest.json': JSON.stringify({ prompt: 'v2 instructions' }) })
    const archives = new Map([
      ['https://drive.example/v1.zip', v1],
      ['https://drive.example/v2.zip', v2],
    ])
    let downloads = 0
    const fetchImpl = (async (input: string | URL | Request) => {
      downloads += 1
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
      const archive = archives.get(url)
      return archive === undefined ? new Response(null, { status: 404 }) : new Response(archive, { status: 200 })
    }) as typeof fetch
    const service = createLocalExpertPackageService(root, { fetchImpl })
    await service.install(descriptor('1.0.0', 'https://drive.example/v1.zip', checksum(v1)))
    const upgraded = await service.install(descriptor('2.0.0', 'https://drive.example/v2.zip', checksum(v2)))
    expect(upgraded.package.lastSyncedVersion).toBe('2.0.0')
    const beforeActivate = downloads

    const rolledBack = await service.activate({
      agentId: 'agent.expert.local-reviewer',
      slug: 'local-reviewer',
      version: '1.0.0',
    })
    expect(rolledBack.activeVersion).toBe('1.0.0')
    // The published pointer stays at v2 so automatic sync does not undo the
    // explicit rollback until another version is published.
    expect(rolledBack.lastSyncedVersion).toBe('2.0.0')
    expect(downloads).toBe(beforeActivate)
    expect(await service.readActiveInstructions('local-reviewer')).toBe('v1 instructions')

    await expect(service.activate({
      agentId: 'agent.expert.local-reviewer',
      slug: 'local-reviewer',
      version: '9.9.9',
    })).rejects.toThrow(/not installed/u)
    await expect(service.activate({
      agentId: 'agent.expert.someone-else',
      slug: 'local-reviewer',
      version: '1.0.0',
    })).rejects.toThrow(/not installed/u)
  })

  it('re-downloads a same-version package when its published checksum changes', async () => {
    const root = await tempRoot()
    const first = buildZip({ 'openclaw/manifest.json': JSON.stringify({ prompt: 'first body' }) })
    const replacement = buildZip({ 'openclaw/manifest.json': JSON.stringify({ prompt: 'replacement body' }) })
    const responses = [first, replacement]
    let fetches = 0
    const service = createLocalExpertPackageService(root, {
      fetchImpl: (async () => {
        const archive = responses[Math.min(fetches, responses.length - 1)]!
        fetches += 1
        return new Response(archive, { status: 200 })
      }) as typeof fetch,
    })
    await service.install(descriptor('1.0.0', 'https://drive.example/v1.zip', checksum(first)))
    expect(await service.readActiveInstructions('local-reviewer')).toBe('first body')

    const updated = await service.install(descriptor('1.0.0', 'https://drive.example/v1.zip', checksum(replacement)))
    expect(updated.reused).toBe(false)
    expect(updated.package.activeVersion).toBe('1.0.0')
    expect(updated.package.lastSyncedVersion).toBe('1.0.0')
    expect(updated.package.versions).toHaveLength(1)
    expect(updated.package.versions[0]?.checksum).toBe(checksum(replacement))
    expect(fetches).toBe(2)
    expect(await service.readActiveInstructions('local-reviewer')).toBe('replacement body')
  })

  it('surfaces a ProblemDetail body from a refused archive download', async () => {
    const root = await tempRoot()
    const service = createLocalExpertPackageService(root, {
      fetchImpl: (async () => new Response(JSON.stringify({
        problem: {
          status: 404,
          title: 'Archive missing',
          detail: 'The published expert archive is unavailable.',
          errors: [{ field: 'archive', message: 'was removed' }],
        },
      }), { status: 404, headers: { 'content-type': 'application/problem+json' } })) as typeof fetch,
    })
    await expect(service.install(descriptor('1.0.0', 'https://drive.example/missing.zip', '0'.repeat(64))))
      .rejects.toThrow(/HTTP 404: The published expert archive is unavailable\. \(archive: was removed\)/u)
  })

  it('keeps the previous active version when an update fails verification', async () => {
    const root = await tempRoot()
    const v1 = buildZip({ 'openclaw/manifest.json': JSON.stringify({ prompt: 'stable v1' }) })
    const v2 = buildZip({ 'openclaw/manifest.json': JSON.stringify({ prompt: 'broken v2' }) })
    const service = createLocalExpertPackageService(root, {
      fetchImpl: (async (input: string | URL | Request) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
        return new Response(url.includes('v2') ? v2 : v1, { status: 200 })
      }) as typeof fetch,
    })
    await service.install(descriptor('1.0.0', 'https://drive.example/v1.zip', checksum(v1)))
    await expect(
      service.install(descriptor('2.0.0', 'https://drive.example/v2.zip', '0'.repeat(64))),
    ).rejects.toThrow(/checksum mismatch/u)
    const listed = await service.list()
    expect(listed).toHaveLength(1)
    expect(listed[0]?.activeVersion).toBe('1.0.0')
    expect(listed[0]?.lastSyncedVersion).toBe('1.0.0')
    expect(listed[0]?.versions.map(item => item.version)).toEqual(['1.0.0'])
    expect(await service.readActiveInstructions('local-reviewer')).toBe('stable v1')
  })
})
