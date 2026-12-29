import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Context } from '@deepseek-ai/cordis'
import { zipSync, strToU8 } from 'fflate'
import { apply, name, type Config } from '../src/index.ts'
import {
  SKILLHUB_CATEGORY_COUNTS_PATH,
  SKILLHUB_ENABLED_PATH,
  SKILLHUB_FAVORITES_PATH,
  SKILLHUB_FILE_PATH,
  SKILLHUB_IMPORT_PATH,
  SKILLHUB_INSTALL_PATH,
  SKILLHUB_INSTALLED_PATH,
  SKILLHUB_UNINSTALL_PATH,
} from '../src/shared.ts'

type Handler = (req: IncomingMessage, res: ServerResponse, peer?: { principal: { kind: string } }) => Promise<void>

interface Registration {
  path: string
  handler: Handler
}

const SKILL_FILES: Record<string, Buffer> = {
  'SKILL.md': Buffer.from('---\nname: demo-example\ndescription: A demo skill\n---\n\n# demo\n'),
}

function sha256(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex')
}

/** Build a zip archive from text files, the way a person's skill package looks. */
function zipOf(files: Record<string, string>): Uint8Array<ArrayBuffer> {
  const zipped = zipSync(Object.fromEntries(Object.entries(files).map(([path, text]) => [path, strToU8(text)])))
  const archive = new Uint8Array(zipped.byteLength)
  archive.set(zipped)
  return archive
}

/** Encode one folder file the way the browser's local installer route receives it. */
function folderFile(path: string, text: string) {
  return { path, content: Buffer.from(text).toString('base64') }
}

function stubUpstream(): ReturnType<typeof vi.fn> {
  const mock = vi.fn(async (input: string | URL | Request) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url)
    const version = url.searchParams.get('version') ?? '1.0.0'
    if (url.pathname === '/api/v1/categories') {
      return Response.json({
        count: 3,
        items: [
          { key: 'office-efficiency', name: '办公效率', nameEn: 'Office', sortOrder: 2, active: true },
          { key: 'pay-skill', name: '付费', nameEn: 'Paid', sortOrder: 1, active: true },
          { key: 'dev-programming', name: '开发', nameEn: 'Dev', sortOrder: 3, active: true },
          { key: 'retired', name: '退役', nameEn: 'Retired', sortOrder: 4, active: false },
        ],
      })
    }
    if (url.pathname === '/api/skills') {
      const category = url.searchParams.get('category')
      return Response.json({ code: 0, message: 'ok', data: { skills: [], total: category === 'dev-programming' ? 42 : 7 } })
    }
    if (url.pathname.endsWith('/files')) {
      return Response.json({
        version,
        namespace: 'demo',
        slug: 'example',
        count: 1,
        files: [{ path: 'SKILL.md', size: SKILL_FILES['SKILL.md']!.byteLength, sha256: sha256(SKILL_FILES['SKILL.md']!) }],
      })
    }
    if (url.pathname.endsWith('/file')) return new Response(new Uint8Array(SKILL_FILES['SKILL.md']!))
    if (url.pathname.endsWith('/versions')) return Response.json({ versions: [] })
    return Response.json({ latestVersion: { version }, skill: { displayName: 'Demo', summary_zh: '演示' } })
  })
  vi.stubGlobal('fetch', mock)
  return mock
}

function harnessContext(skills?: { register: (skill: unknown) => () => void }) {
  const registrations: Registration[] = []
  const emitted: string[] = []
  const ctx = {
    effect: (callback: () => unknown) => { callback() },
    emit: (event: string) => { emitted.push(event) },
    // A composition without the skill registry: the installer routes must still
    // serve the catalog and the file operations.
    get: (service: string) => (service === 'skills' ? skills : undefined),
    webServer: {
      register: (registration: Registration) => {
        registrations.push(registration)
        return () => {}
      },
    },
  } as unknown as Context
  return { ctx, registrations, emitted }
}

interface CallResult {
  status: number
  body: unknown
}

async function call(
  registration: Registration | undefined,
  options: {
    method?: string
    url?: string
    body?: unknown
    rawBody?: string
    owner?: boolean
  } = {},
): Promise<CallResult> {
  if (registration === undefined) throw new Error('route not registered')
  const owner = options.owner ?? true
  const payload = options.rawBody ?? (options.body === undefined ? '' : JSON.stringify(options.body))
  const req = {
    method: options.method ?? 'GET',
    url: options.url ?? registration.path,
    async *[Symbol.asyncIterator]() {
      if (payload !== '') yield Buffer.from(payload)
    },
  } as unknown as IncomingMessage
  let status = 0
  let text = ''
  const res = {
    set statusCode(value: number) { status = value },
    get statusCode() { return status },
    setHeader: () => res,
    end: (chunk?: string) => { text = chunk ?? '' },
  } as unknown as ServerResponse
  await registration.handler(req, res, owner ? { principal: { kind: 'owner' } } : { principal: { kind: 'guest' } })
  return { status: status === 0 ? 200 : status, body: text === '' ? undefined : JSON.parse(text) as unknown }
}

function routeOf(registrations: Registration[], path: string): Registration | undefined {
  return registrations.find(entry => entry.path === path)
}

const temporaryRoots: string[] = []

afterEach(async () => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  await Promise.all(temporaryRoots.splice(0).map(root => rm(root, { recursive: true, force: true })))
})

async function harness(skills?: { register: (skill: unknown) => () => void }) {
  const fetchMock = stubUpstream()
  const root = await mkdtemp(join(tmpdir(), 'skillhub-routes-'))
  temporaryRoots.push(root)
  const { ctx, registrations, emitted } = harnessContext(skills)
  const config: Config = {
    apiBaseUrl: 'https://fixture.example',
    skillsRoot: join(root, 'skills'),
    disabledRoot: join(root, 'disabled'),
    ledgerPath: join(root, 'installed.json'),
    favoritesPath: join(root, 'favorites.json'),
    stagingRoot: join(root, 'staging'),
    concurrency: 2,
    requestTimeoutMs: 5_000,
  }
  apply(ctx, config)
  return { registrations, emitted, root, skills, fetchMock }
}

describe('sdkwork-skillhub plugin', () => {
  it('registers the installer, import, favourites and count routes under one prefix', async () => {
    const { registrations } = await harness()
    expect(name).toBe('sdkwork-skillhub')
    expect(registrations.map(entry => entry.path).sort()).toEqual([
      '/sdkwork-skillhub/api/category-counts',
      '/sdkwork-skillhub/api/detail',
      '/sdkwork-skillhub/api/enabled',
      '/sdkwork-skillhub/api/favorites',
      '/sdkwork-skillhub/api/file',
      '/sdkwork-skillhub/api/import',
      '/sdkwork-skillhub/api/import-git',
      '/sdkwork-skillhub/api/install',
      '/sdkwork-skillhub/api/installed',
      '/sdkwork-skillhub/api/uninstall',
    ])
  })

  it('refuses callers that are not the owner and methods the route does not serve', async () => {
    const { registrations, emitted } = await harness()
    const installed = routeOf(registrations, SKILLHUB_INSTALLED_PATH)
    expect(await call(installed, { owner: false })).toMatchObject({ status: 403, body: { code: 'forbidden' } })
    expect(await call(routeOf(registrations, SKILLHUB_INSTALL_PATH), { method: 'GET' })).toMatchObject({ status: 405 })
    expect(emitted).toEqual([])
  })

  it('installs a skill through the route and emits skills/change', async () => {
    const { registrations, emitted, root } = await harness()
    const result = await call(routeOf(registrations, SKILLHUB_INSTALL_PATH), {
      method: 'POST',
      body: { packageKey: 'skillhub.demo/example' },
    })
    expect(result.status).toBe(200)
    expect(result.body).toMatchObject({ restartRequired: false, skill: { id: 'demo--example', version: '1.0.0', enabled: true } })
    expect(emitted).toEqual(['skills/change'])
    const installed = await call(routeOf(registrations, SKILLHUB_INSTALLED_PATH))
    expect(installed.body).toMatchObject({ skills: [{ id: 'demo--example' }] })
    void root
  })

  it('publishes an install as a live registration and withdraws it on uninstall', async () => {
    const register = vi.fn<(...args: unknown[]) => () => void>(() => vi.fn())
    const { registrations } = await harness({ register })
    const installed = await call(routeOf(registrations, SKILLHUB_INSTALL_PATH), {
      method: 'POST',
      body: { packageKey: 'skillhub.demo/example' },
    })
    expect(installed.status).toBe(200)
    // The running session sees the skill immediately: the install is a runtime
    // registration, not only a directory on disk.
    expect(register).toHaveBeenCalledTimes(1)
    expect(register.mock.calls[0]![0]).toMatchObject({ name: 'demo-example', source: 'skillhub', provider: 'skillhub' })
    expect((await call(routeOf(registrations, SKILLHUB_INSTALLED_PATH))).body).toMatchObject({ live: 1 })

    await call(routeOf(registrations, SKILLHUB_UNINSTALL_PATH), { method: 'POST', body: { packageKey: 'skillhub.demo/example' } })
    expect((await call(routeOf(registrations, SKILLHUB_INSTALLED_PATH))).body).toMatchObject({ live: 0 })
  })
  it('reports invalid requests instead of throwing', async () => {
    const { registrations } = await harness()
    const install = routeOf(registrations, SKILLHUB_INSTALL_PATH)
    expect(await call(install, { method: 'POST', rawBody: '{oops' })).toMatchObject({ status: 400, body: { code: 'invalid-request' } })
    expect(await call(install, { method: 'POST', body: {} })).toMatchObject({ status: 400, body: { code: 'invalid-request' } })
    expect(await call(install, { method: 'POST', body: { packageKey: 'skillhub.demo.dev' } }))
      .toMatchObject({ status: 400, body: { code: 'unsupported-coordinate' } })
  })

  it('toggles an installed skill by directory id when it has no catalog key', async () => {
    // The batch controls of the installed shelf write every row through this
    // route, including packages that never came from the market.
    const { registrations, root } = await harness()
    await mkdir(join(root, 'skills', 'local--picked'), { recursive: true })
    await writeFile(
      join(root, 'skills', 'local--picked', 'SKILL.md'),
      '---\nname: picked\ndescription: d\n---\n',
    )

    const off = await call(routeOf(registrations, SKILLHUB_ENABLED_PATH), {
      method: 'POST',
      body: { id: 'local--picked', enabled: false },
    })
    expect(off.status).toBe(200)
    expect(off.body).toMatchObject({ skill: { id: 'local--picked', enabled: false } })

    const on = await call(routeOf(registrations, SKILLHUB_ENABLED_PATH), {
      method: 'POST',
      body: { id: 'local--picked', enabled: true },
    })
    expect(on.body).toMatchObject({ skill: { id: 'local--picked', enabled: true } })

    // Exactly one address names the record, and it must be present.
    expect(await call(routeOf(registrations, SKILLHUB_ENABLED_PATH), {
      method: 'POST',
      body: { enabled: true },
    })).toMatchObject({ status: 400, body: { code: 'invalid-request' } })
    expect(await call(routeOf(registrations, SKILLHUB_ENABLED_PATH), {
      method: 'POST',
      body: { packageKey: 'skillhub.demo/example', id: 'demo--example', enabled: true },
    })).toMatchObject({ status: 400, body: { code: 'invalid-request' } })
  })

  it('imports a picked package into the skill root and publishes it live', async () => {
    const register = vi.fn<(...args: unknown[]) => () => void>(() => vi.fn())
    const { registrations, emitted, root } = await harness({ register })
    const archive = Buffer.from(zipOf({
      'picked-skill/SKILL.md': '---\nname: picked-skill\ndescription: Picked from disk\n---\n\n# body\n',
      'picked-skill/scripts/run.mjs': 'console.log(1)\n',
    })).toString('base64')
    const result = await call(routeOf(registrations, SKILLHUB_IMPORT_PATH), {
      method: 'POST',
      body: { archive, fileName: 'picked-skill.zip' },
    })
    expect(result.status).toBe(200)
    expect(result.body).toMatchObject({
      restartRequired: false,
      imported: {
        name: 'picked-skill',
        description: 'Picked from disk',
        skill: { id: 'local--picked-skill', enabled: true, files: 2 },
      },
    })
    // The archive's own folder is the package root, so both files land at the
    // top of the published directory.
    expect(await readFile(join(root, 'skills', 'local--picked-skill', 'SKILL.md'), 'utf8'))
      .toBe('---\nname: picked-skill\ndescription: Picked from disk\n---\n\n# body\n')
    expect(await readFile(join(root, 'skills', 'local--picked-skill', 'scripts', 'run.mjs'), 'utf8')).toBe('console.log(1)\n')
    expect(register).toHaveBeenCalledTimes(1)
    expect(register.mock.calls[0]![0]).toMatchObject({ name: 'picked-skill', source: 'skillhub' })
    expect(emitted).toEqual(['skills/change'])
    expect((await call(routeOf(registrations, SKILLHUB_INSTALLED_PATH))).body).toMatchObject({
      skills: [{ id: 'local--picked-skill' }],
    })
  })

  it('replaces the live registration when the same skill is imported again', async () => {
    const register = vi.fn<(...args: unknown[]) => () => void>(() => vi.fn())
    const { registrations, root } = await harness({ register })
    const route = routeOf(registrations, SKILLHUB_IMPORT_PATH)
    // A UTF-8 BOM must not hide the frontmatter from the importer.
    const first = Buffer.from(zipOf({
      'SKILL.md': '\uFEFF---\nname: refreshable\ndescription: First version\n---\n\n# v1\n',
    })).toString('base64')
    expect((await call(route, {
      method: 'POST',
      body: { archive: first, fileName: 'refreshable.zip' },
    })).status).toBe(200)
    expect(register).toHaveBeenCalledTimes(1)
    const disposeFirst = register.mock.results[0]!.value as ReturnType<typeof vi.fn>

    const second = Buffer.from(zipOf({
      'refreshable/SKILL.md': '---\nname: refreshable\ndescription: Second version\n---\n\n# v2\n',
      'refreshable/scripts/run.mjs': 'console.log(2)\n',
    })).toString('base64')
    expect((await call(route, {
      method: 'POST',
      body: { archive: second, fileName: 'refreshable.zip' },
    })).status).toBe(200)
    expect(disposeFirst).toHaveBeenCalledTimes(1)
    expect(register).toHaveBeenCalledTimes(2)
    expect(register.mock.calls[1]![0]).toMatchObject({
      name: 'refreshable',
      description: 'Second version',
    })
    expect(await readFile(join(root, 'skills', 'local--refreshable', 'scripts', 'run.mjs'), 'utf8'))
      .toBe('console.log(2)\n')
  })

  it('normalizes a BOM-prefixed SKILL.md on import', async () => {
    const { registrations, root } = await harness()
    const archive = Buffer.from(zipOf({
      'SKILL.md': '\uFEFF---\nname: bom-skill\ndescription: BOM package\n---\n\n# body\n',
    })).toString('base64')
    const result = await call(routeOf(registrations, SKILLHUB_IMPORT_PATH), {
      method: 'POST',
      body: { archive, fileName: 'bom-skill.zip' },
    })
    expect(result.status).toBe(200)
    const written = await readFile(join(root, 'skills', 'local--bom-skill', 'SKILL.md'))
    expect(written[0]).toBe(0x2d)
    expect(written.toString('utf8').startsWith('---\n')).toBe(true)
  })

  it('imports a picked folder after validating SKILL.md and keeps supporting files', async () => {
    const register = vi.fn<(...args: unknown[]) => () => void>(() => vi.fn())
    const { registrations, emitted, root } = await harness({ register })
    const result = await call(routeOf(registrations, SKILLHUB_IMPORT_PATH), {
      method: 'POST',
      body: {
        files: [
          folderFile('folder-skill/SKILL.md', '---\nname: folder-skill\ndescription: Picked from a folder\n---\n\n# body\n'),
          folderFile('folder-skill/references/notes.md', 'notes\n'),
        ],
      },
    })
    expect(result.status).toBe(200)
    expect(result.body).toMatchObject({
      restartRequired: false,
      imported: {
        name: 'folder-skill',
        description: 'Picked from a folder',
        skill: { id: 'local--folder-skill', enabled: true, files: 2 },
      },
    })
    expect(await readFile(join(root, 'skills', 'local--folder-skill', 'SKILL.md'), 'utf8'))
      .toBe('---\nname: folder-skill\ndescription: Picked from a folder\n---\n\n# body\n')
    expect(await readFile(join(root, 'skills', 'local--folder-skill', 'references', 'notes.md'), 'utf8'))
      .toBe('notes\n')
    expect(register).toHaveBeenCalledTimes(1)
    expect(emitted).toEqual(['skills/change'])
  })

  it('downloads an archive from a signed URL and records the market artifact metadata', async () => {
    const { registrations, root } = await harness()
    const archive = zipOf({
      'SKILL.md': '---\nname: drive-skill\ndescription: Drive archive\n---\n',
      'notes.md': 'notes\n',
    })
    const download = vi.fn(async (_input: string | URL | Request) => new Response(archive, {
      headers: {
        'content-type': 'application/zip',
        'content-length': String(archive.byteLength),
      },
    }))
    vi.stubGlobal('fetch', download)

    const result = await call(routeOf(registrations, SKILLHUB_IMPORT_PATH), {
      method: 'POST',
      body: {
        archiveUrl: 'https://fixture.example/artifacts/drive-skill.zip',
        fileName: 'drive-skill.zip',
        checksumSha256: sha256(archive),
        catalogKey: 'sdkwork-skills:package-drive',
        version: '2.0.0',
      },
    })
    expect(result.status).toBe(200)
    expect(result.body).toMatchObject({
      restartRequired: false,
      imported: {
        name: 'drive-skill',
        skill: {
          id: 'local--drive-skill',
          packageKey: '',
          catalogKey: 'sdkwork-skills:package-drive',
          version: '2.0.0',
          enabled: true,
          files: 2,
        },
      },
    })
    expect(download).toHaveBeenCalledTimes(1)
    expect(String(download.mock.calls[0]?.[0])).toBe('https://fixture.example/artifacts/drive-skill.zip')
    expect(await readFile(join(root, 'skills', 'local--drive-skill', 'notes.md'), 'utf8')).toBe('notes\n')
    expect((await call(routeOf(registrations, SKILLHUB_INSTALLED_PATH))).body)
      .toMatchObject({
        skills: [{
          id: 'local--drive-skill',
          catalogKey: 'sdkwork-skills:package-drive',
          version: '2.0.0',
        }],
      })

    // A market artifact install is still addressed by its directory id.
    await call(routeOf(registrations, SKILLHUB_UNINSTALL_PATH), {
      method: 'POST',
      body: { id: 'local--drive-skill' },
    })
    expect(await readdir(join(root, 'skills'))).toEqual([])
  })

  it('imports a Drive-folder archive with its wrapper folder stripped', async () => {
    const { registrations, root } = await harness()
    const archive = zipOf({
      'drive-folder/SKILL.md': '---\nname: drive-folder-skill\ndescription: Drive folder\n---\n',
      'drive-folder/references/guide.md': 'guide\n',
    })
    const download = vi.fn(async () => new Response(archive, {
      headers: { 'content-type': 'application/zip', 'content-length': String(archive.byteLength) },
    }))
    vi.stubGlobal('fetch', download)

    const result = await call(routeOf(registrations, SKILLHUB_IMPORT_PATH), {
      method: 'POST',
      body: {
        archiveUrl: 'https://fixture.example/packages/drive-folder.zip',
        fileName: 'skill.zip',
        catalogKey: 'sdkwork-skills:package-folder',
        version: '1.0.0',
      },
    })
    expect(result.status).toBe(200)
    expect(result.body).toMatchObject({
      imported: {
        name: 'drive-folder-skill',
        skill: {
          id: 'local--drive-folder-skill',
          catalogKey: 'sdkwork-skills:package-folder',
          version: '1.0.0',
          files: 2,
        },
      },
    })
    expect(await readFile(join(root, 'skills', 'local--drive-folder-skill', 'SKILL.md'), 'utf8'))
      .toContain('name: drive-folder-skill')
    expect(await readFile(join(root, 'skills', 'local--drive-folder-skill', 'references', 'guide.md'), 'utf8'))
      .toBe('guide\n')
  })

  it('imports an uploaded archive with a checksum and records its catalog identity', async () => {
    const { registrations } = await harness()
    const archive = zipOf({
      'SKILL.md': '---\nname: upload-skill\ndescription: Uploaded archive\n---\n',
    })
    const result = await call(routeOf(registrations, SKILLHUB_IMPORT_PATH), {
      method: 'POST',
      body: {
        archive: Buffer.from(archive).toString('base64'),
        fileName: 'upload-skill.zip',
        checksumSha256: sha256(archive),
        catalogKey: 'sdkwork-skills:package-upload',
        version: '1.0.0',
      },
    })
    expect(result.status).toBe(200)
    expect(result.body).toMatchObject({
      imported: {
        name: 'upload-skill',
        skill: {
          id: 'local--upload-skill',
          catalogKey: 'sdkwork-skills:package-upload',
          version: '1.0.0',
        },
      },
    })
  })

  it('refuses a mismatched archive checksum and a non-https archive URL', async () => {
    const { registrations, root } = await harness()
    const archive = zipOf({ 'SKILL.md': '---\nname: refused\ndescription: d\n---\n' })
    vi.stubGlobal('fetch', vi.fn(async () => new Response(archive)))
    const route = routeOf(registrations, SKILLHUB_IMPORT_PATH)

    expect(await call(route, {
      method: 'POST',
      body: {
        archiveUrl: 'https://fixture.example/refused.zip',
        fileName: 'refused.zip',
        checksumSha256: '0'.repeat(64),
      },
    })).toMatchObject({ status: 502, body: { code: 'checksum' } })
    expect(await call(route, {
      method: 'POST',
      body: { archiveUrl: 'http://fixture.example/refused.zip', fileName: 'refused.zip' },
    })).toMatchObject({ status: 400, body: { code: 'invalid-request' } })
    expect(await readdir(join(root, 'skills')).catch(() => [])).toEqual([])
  })

  it('refuses a picked folder that is not an Agent Skills package', async () => {
    const { registrations, emitted, root } = await harness()
    const importRoute = routeOf(registrations, SKILLHUB_IMPORT_PATH)

    // No SKILL.md at all.
    expect(await call(importRoute, {
      method: 'POST',
      body: { files: [folderFile('not-a-skill/README.md', 'not a skill\n')] },
    })).toMatchObject({ status: 422, body: { code: 'invalid-package' } })

    // SKILL.md exists but its frontmatter is not an Agent Skills name/description.
    expect(await call(importRoute, {
      method: 'POST',
      body: {
        files: [folderFile('broken/SKILL.md', '---\nname: Not A Name\ndescription: broken\n---\n')],
      },
    })).toMatchObject({ status: 422, body: { code: 'invalid-package' } })

    // A traversal path never reaches the skill root.
    expect(await call(importRoute, {
      method: 'POST',
      body: {
        files: [folderFile('../escape/SKILL.md', '---\nname: escape\ndescription: d\n---\n')],
      },
    })).toMatchObject({ status: 400, body: { code: 'invalid-package' } })

    expect(await readdir(join(root, 'skills')).catch(() => [])).toEqual([])
    expect(emitted).toEqual([])
  })

  it('removes a local install by its directory id and refuses an id that escapes the root', async () => {
    const { registrations } = await harness()
    const uninstall = routeOf(registrations, SKILLHUB_UNINSTALL_PATH)
    expect(await call(uninstall, { method: 'POST', body: { id: '../escape' } }))
      .toMatchObject({ status: 400, body: { code: 'invalid-request' } })

    await call(routeOf(registrations, SKILLHUB_IMPORT_PATH), {
      method: 'POST',
      body: {
        archive: Buffer.from('---\nname: loose-skill\ndescription: One file\n---\n').toString('base64'),
        fileName: 'SKILL.md',
      },
    })
    expect((await call(routeOf(registrations, SKILLHUB_INSTALLED_PATH))).body)
      .toMatchObject({ skills: [{ id: 'local--loose-skill' }] })
    // A local package has no upstream coordinate, so the ledger's directory id
    // is what a removal addresses.
    expect((await call(uninstall, { method: 'POST', body: { id: 'local--loose-skill' } })).body)
      .toEqual({ removed: true })
    expect((await call(routeOf(registrations, SKILLHUB_INSTALLED_PATH))).body).toMatchObject({ skills: [] })
  })

  it('imports a single loose SKILL.md and refuses a package the registry cannot load', async () => {
    const { registrations } = await harness()
    const imported = await call(routeOf(registrations, SKILLHUB_IMPORT_PATH), {
      method: 'POST',
      body: {
        archive: Buffer.from('---\nname: loose-skill\ndescription: One file\n---\n').toString('base64'),
        fileName: 'SKILL.md',
      },
    })
    expect(imported.body).toMatchObject({ imported: { name: 'loose-skill', files: [{ path: 'SKILL.md' }] } })

    const broken = await call(routeOf(registrations, SKILLHUB_IMPORT_PATH), {
      method: 'POST',
      body: { archive: Buffer.from('---\nname: Not A Name\ndescription: d\n---\n').toString('base64'), fileName: 'SKILL.md' },
    })
    expect(broken).toMatchObject({ status: 422, body: { code: 'invalid-package' } })
    expect(await call(routeOf(registrations, SKILLHUB_IMPORT_PATH), { method: 'POST', body: {} }))
      .toMatchObject({ status: 400, body: { code: 'invalid-request' } })
    expect(await call(routeOf(registrations, SKILLHUB_IMPORT_PATH), {
      method: 'POST',
      body: {
        archive: Buffer.from('---\nname: loose-skill\ndescription: One file\n---\n').toString('base64'),
        files: [folderFile('SKILL.md', '---\nname: other\ndescription: d\n---\n')],
      },
    })).toMatchObject({ status: 400, body: { code: 'invalid-request' } })
    expect(await call(routeOf(registrations, SKILLHUB_IMPORT_PATH), { method: 'GET' })).toMatchObject({ status: 405 })
  })

  it('keeps favourites and refuses a malformed one', async () => {
    const { registrations, emitted } = await harness()
    const favorites = routeOf(registrations, SKILLHUB_FAVORITES_PATH)
    expect((await call(favorites)).body).toEqual({ favorites: [] })
    const favorite = { id: 'rec-1', name: 'Demo', summary: 's', version: '1.0.0', packageKey: 'skillhub.demo/example', addedAt: '2026-01-01T00:00:00.000Z' }
    const added = await call(favorites, { method: 'POST', body: { favorite, on: true } })
    expect(added.body).toMatchObject({ favorites: [{ id: 'rec-1', name: 'Demo' }] })
    expect((await call(favorites)).body).toMatchObject({ favorites: [{ id: 'rec-1' }] })
    const removed = await call(favorites, { method: 'POST', body: { favorite, on: false } })
    expect(removed.body).toEqual({ favorites: [] })
    // A favourite is catalog metadata: it never moves a skill, so it must not
    // invalidate the skill catalog.
    expect(emitted).toEqual([])
    expect(await call(favorites, { method: 'POST', body: { favorite: { name: 'no id' }, on: true } }))
      .toMatchObject({ status: 400, body: { code: 'invalid-request' } })
    expect(await call(favorites, { method: 'POST', body: { favorite, on: 'yes' } }))
      .toMatchObject({ status: 400, body: { code: 'invalid-request' } })
    expect(await call(favorites, { method: 'DELETE' })).toMatchObject({ status: 405 })
  })

  it('counts each catalog category once and caches the answer', async () => {
    const { registrations, fetchMock } = await harness()
    const counts = routeOf(registrations, SKILLHUB_CATEGORY_COUNTS_PATH)
    expect((await call(counts)).body).toEqual({ counts: { 'office-efficiency': 7, 'dev-programming': 42 } })
    const probes = fetchMock.mock.calls.filter(([input]) => String(input).includes('/api/skills?'))
    // One probe per kept category: the paid tier and an inactive category are
    // not catalogue subjects and are never counted.
    expect(probes).toHaveLength(2)
    fetchMock.mockClear()
    expect((await call(counts)).body).toEqual({ counts: { 'office-efficiency': 7, 'dev-programming': 42 } })
    expect(fetchMock).not.toHaveBeenCalled()
    expect(await call(counts, { method: 'POST' })).toMatchObject({ status: 405 })
  })

  it('surfaces a ProblemDetail body from a refused archive download', async () => {
    const { registrations } = await harness()
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({
      problem: {
        status: 404,
        detail: 'The artifact has expired.',
        errors: [{ field: 'artifact', message: 'not published' }],
      },
    }), { status: 404, headers: { 'content-type': 'application/problem+json' } })))
    const result = await call(routeOf(registrations, SKILLHUB_IMPORT_PATH), {
      method: 'POST',
      body: { archiveUrl: 'https://fixture.example/expired.zip', fileName: 'skill.zip' },
    })
    expect(result.status).toBe(502)
    expect(result.body).toMatchObject({ code: 'unavailable' })
    expect(String((result.body as { message?: string }).message))
      .toContain('the skill archive download answered 404: The artifact has expired. (artifact: not published)')
  })

  it('reads one file from a package version and from this machine', async () => {
    const { registrations, root } = await harness()
    const file = routeOf(registrations, SKILLHUB_FILE_PATH)
    // The drawer's overview is the package's own SKILL.md, pinned to a version.
    const upstream = await call(file, {
      method: 'GET',
      url: `${SKILLHUB_FILE_PATH}?packageKey=skillhub.demo/example&version=1.0.0&path=SKILL.md`,
    })
    expect(upstream.status).toBe(200)
    expect(upstream.body).toMatchObject({ path: 'SKILL.md', truncated: false })
    expect(String((upstream.body as { text: string }).text)).toContain('demo-example')

    // A local package has no upstream left to read from, so it is addressed by
    // the directory id the ledger reports.
    await call(routeOf(registrations, SKILLHUB_IMPORT_PATH), {
      method: 'POST',
      body: {
        archive: Buffer.from('---\nname: loose-skill\ndescription: One file\n---\nbody\n').toString('base64'),
        fileName: 'SKILL.md',
      },
    })
    expect(await call(file, { method: 'GET', url: `${SKILLHUB_FILE_PATH}?id=local--loose-skill` }))
      .toMatchObject({ status: 200, body: { path: 'SKILL.md', text: '---\nname: loose-skill\ndescription: One file\n---\nbody\n' } })
    expect(await call(file, { method: 'GET', url: `${SKILLHUB_FILE_PATH}?id=local--loose-skill&path=../escape` }))
      .toMatchObject({ status: 400, body: { code: 'invalid-request' } })
    expect(await call(file, { method: 'GET', url: `${SKILLHUB_FILE_PATH}?id=local--loose-skill&path=missing.md` }))
      .toMatchObject({ status: 404, body: { code: 'not-found' } })
    expect(await call(file, { method: 'GET', url: SKILLHUB_FILE_PATH }))
      .toMatchObject({ status: 400, body: { code: 'invalid-request' } })
    void root
  })
})
