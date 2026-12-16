// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  SKILLHUB_IMPORT_GIT_ROUTE, SKILLHUB_IMPORT_ROUTE,
} from '@deepseek-ai/dsh-sdkwork-skillhub/shared'
import {
  SkillInstallerError,
  importSkillArchive,
  importSkillFromUrl,
  importSkillGit,
  importSkillFolder,
  importSkillPackage,
} from '../src/client/skillsInstaller.ts'

/** One minimal successful import response. */
function imported(name: string) {
  return {
    imported: {
      name,
      description: 'A demo skill',
      files: [{ path: 'SKILL.md', size: 10 }],
      skill: {
        id: `local--${name}`,
        namespace: 'local',
        slug: name,
        packageKey: '',
        version: '',
        enabled: true,
        directory: `/skills/local--${name}`,
        files: 1,
        bytes: 10,
        installedAt: '2026-01-01T00:00:00.000Z',
      },
    },
    restartRequired: false,
  }
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('local skill import client', () => {
  it('posts a picked folder to the local Host import route', async () => {
    const fetchMock = vi.fn(async () => Response.json(imported('demo-skill')))
    vi.stubGlobal('fetch', fetchMock)
    const skillMd = new File(['---\nname: demo-skill\ndescription: d\n---\n'], 'SKILL.md')
    const notes = new File(['notes\n'], 'notes.md')

    const result = await importSkillFolder([
      { path: 'demo-skill/SKILL.md', file: skillMd },
      { path: 'demo-skill/references/notes.md', file: notes },
    ])

    expect(result.imported.name).toBe('demo-skill')
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [route, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    // Same-origin Host path, never the SDKWork cloud endpoint.
    expect(route).toBe(SKILLHUB_IMPORT_ROUTE)
    expect(route.startsWith('http')).toBe(false)
    expect(init.method).toBe('POST')
    const body = JSON.parse(init.body as string) as {
      files: { path: string; content: string }[]
    }
    expect(body.files.map(entry => entry.path)).toEqual([
      'demo-skill/SKILL.md',
      'demo-skill/references/notes.md',
    ])
    expect(body.files.every(entry => !('file' in entry))).toBe(true)
    expect(atob(body.files[1].content)).toBe('notes\n')
  })

  it('posts a picked ZIP archive to the same local route', async () => {
    const fetchMock = vi.fn(async () => Response.json(imported('demo-skill')))
    vi.stubGlobal('fetch', fetchMock)
    const archive = new File([new Uint8Array([1, 2, 3])], 'demo-skill.zip')
    await importSkillPackage(archive)
    const [route, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(route).toBe(SKILLHUB_IMPORT_ROUTE)
    expect(JSON.parse(init.body as string)).toEqual({
      archive: 'AQID',
      fileName: 'demo-skill.zip',
    })
  })

  it('carries the market catalog identity and checksum with an archive import', async () => {
    const fetchMock = vi.fn(async () => Response.json(imported('demo-skill')))
    vi.stubGlobal('fetch', fetchMock)
    await importSkillArchive(new Uint8Array([1, 2, 3]), 'demo-skill.zip', {
      catalogKey: 'sdkwork-skills:package-demo',
      version: '1.2.0',
      checksumSha256: 'a'.repeat(64),
    })
    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(JSON.parse(init.body as string)).toEqual({
      archive: 'AQID',
      fileName: 'demo-skill.zip',
      catalogKey: 'sdkwork-skills:package-demo',
      version: '1.2.0',
      checksumSha256: 'a'.repeat(64),
    })
  })

  it('asks the Host to download a signed archive URL', async () => {
    const fetchMock = vi.fn(async () => Response.json(imported('demo-skill')))
    vi.stubGlobal('fetch', fetchMock)
    await importSkillFromUrl('https://fixture.example/demo.zip', 'demo.zip', {
      catalogKey: 'sdkwork-skills:package-demo',
      version: '1.2.0',
      checksumSha256: 'b'.repeat(64),
    })
    const [route, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(route).toBe(SKILLHUB_IMPORT_ROUTE)
    expect(JSON.parse(init.body as string)).toEqual({
      archiveUrl: 'https://fixture.example/demo.zip',
      fileName: 'demo.zip',
      catalogKey: 'sdkwork-skills:package-demo',
      version: '1.2.0',
      checksumSha256: 'b'.repeat(64),
    })
  })

  it('posts a Git artifact descriptor to the Host Git import route', async () => {
    const fetchMock = vi.fn(async () => Response.json(imported('demo-skill')))
    vi.stubGlobal('fetch', fetchMock)
    await importSkillGit({
      repositoryUrl: 'https://fixture.example/skills.git',
      repositoryPath: 'skills/demo',
      gitRef: 'v1.2.0',
    }, {
      catalogKey: 'sdkwork-skills:package-demo',
      version: '1.2.0',
    })
    const [route, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(route).toBe(SKILLHUB_IMPORT_GIT_ROUTE)
    expect(JSON.parse(init.body as string)).toEqual({
      repositoryUrl: 'https://fixture.example/skills.git',
      repositoryPath: 'skills/demo',
      gitRef: 'v1.2.0',
      catalogKey: 'sdkwork-skills:package-demo',
      version: '1.2.0',
    })
  })

  it('surfaces the Host refusal code and message', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json(
      { code: 'invalid-package', message: 'SKILL.md needs a kebab-case name' },
      { status: 422 },
    )))
    const failure = await importSkillPackage(new File(['x'], 'broken.zip')).catch((error: unknown) => error)
    expect(failure).toBeInstanceOf(SkillInstallerError)
    expect(failure).toMatchObject({
      code: 'invalid-package',
      message: 'SKILL.md needs a kebab-case name',
    })
  })
})
