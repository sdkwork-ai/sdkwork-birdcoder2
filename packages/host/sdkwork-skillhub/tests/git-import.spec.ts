import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Context } from '@deepseek-ai/cordis'

vi.mock('../src/git.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/git.ts')>()
  const { mkdir, writeFile } = await import('node:fs/promises')
  const { join: pathJoin } = await import('node:path')
  const cloneGitSource = vi.fn(async (
    source: { repositoryPath: string },
    directory: string,
  ) => {
    const base = source.repositoryPath === '.'
      ? directory
      : pathJoin(directory, ...source.repositoryPath.split('/'))
    await mkdir(base, { recursive: true })
    await mkdir(pathJoin(directory, '.git'), { recursive: true })
    await writeFile(pathJoin(directory, '.git', 'config'), '[core]\n')
    await writeFile(pathJoin(base, 'SKILL.md'), '---\nname: git-skill\ndescription: From git\n---\n')
    await writeFile(pathJoin(base, 'notes.md'), 'notes\n')
  })
  return { ...actual, cloneGitSource }
})

import { apply, type Config } from '../src/index.ts'
import { cloneGitSource } from '../src/git.ts'
import {
  SKILLHUB_IMPORT_GIT_PATH, SKILLHUB_INSTALLED_PATH,
} from '../src/shared.ts'

interface Registration {
  path: string
  handler: (req: IncomingMessage, res: ServerResponse, peer?: { principal: { kind: string } }) => Promise<void>
}

const roots: string[] = []

afterEach(async () => {
  vi.unstubAllGlobals()
  await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true })))
})

beforeEach(() => {
  vi.mocked(cloneGitSource).mockClear()
})

async function call(
  route: Registration | undefined,
  body?: unknown,
  method = 'POST',
): Promise<{ status: number; body: unknown }> {
  if (route === undefined) throw new Error('route not registered')
  const payload = body === undefined ? '' : JSON.stringify(body)
  const req = {
    method,
    url: route.path,
    async *[Symbol.asyncIterator]() { if (payload !== '') yield Buffer.from(payload) },
  } as unknown as IncomingMessage
  let status = 0
  let text = ''
  const res = {
    set statusCode(value: number) { status = value },
    get statusCode() { return status },
    setHeader: () => res,
    end: (chunk?: string) => { text = chunk ?? '' },
  } as unknown as ServerResponse
  await route.handler(req, res, { principal: { kind: 'owner' } })
  return { status: status === 0 ? 200 : status, body: text === '' ? undefined : JSON.parse(text) as unknown }
}

async function harness() {
  const root = await mkdtemp(join(tmpdir(), 'skillhub-git-'))
  roots.push(root)
  const registrations: Registration[] = []
  const emitted: string[] = []
  const ctx = {
    effect: (callback: () => unknown) => { callback() },
    emit: (event: string) => { emitted.push(event) },
    get: () => undefined,
    webServer: {
      register: (registration: Registration) => {
        registrations.push(registration)
        return () => {}
      },
    },
  } as unknown as Context
  const config: Config = {
    skillsRoot: join(root, 'skills'),
    disabledRoot: join(root, 'disabled'),
    ledgerPath: join(root, 'installed.json'),
    favoritesPath: join(root, 'favorites.json'),
    stagingRoot: join(root, 'staging'),
  }
  apply(ctx, config)
  return { registrations, emitted, root }
}

describe('skillhub Git artifact import', () => {
  it('clones a repository path, validates the package, and records the catalog identity', async () => {
    const { registrations, emitted, root } = await harness()
    const route = registrations.find(entry => entry.path === SKILLHUB_IMPORT_GIT_PATH)
    const result = await call(route, {
      repositoryUrl: 'https://example.com/team/skills.git',
      repositoryPath: 'skills/git-skill',
      gitRef: 'v1.2.0',
      catalogKey: 'sdkwork-skills:package-git',
      version: '1.2.0',
    })

    expect(result.status).toBe(200)
    expect(result.body).toMatchObject({
      restartRequired: false,
      imported: {
        name: 'git-skill',
        skill: {
          id: 'local--git-skill',
          catalogKey: 'sdkwork-skills:package-git',
          version: '1.2.0',
          enabled: true,
          files: 2,
        },
      },
    })
    expect(vi.mocked(cloneGitSource)).toHaveBeenCalledWith(
      {
        repositoryUrl: 'https://example.com/team/skills.git',
        repositoryPath: 'skills/git-skill',
        gitRef: 'v1.2.0',
      },
      expect.stringContaining('.git-'),
      undefined,
    )
    expect(await readFile(join(root, 'skills', 'local--git-skill', 'SKILL.md'), 'utf8'))
      .toContain('name: git-skill')
    expect(await readFile(join(root, 'skills', 'local--git-skill', 'notes.md'), 'utf8')).toBe('notes\n')
    expect(emitted).toEqual(['skills/change'])
    const installed = await call(registrations.find(entry => entry.path === SKILLHUB_INSTALLED_PATH), undefined, 'GET')
    expect(installed.body).toMatchObject({
      skills: [{ id: 'local--git-skill', catalogKey: 'sdkwork-skills:package-git', version: '1.2.0' }],
    })
    // The staged clone is removed after publication.
    expect(await readdir(join(root, 'staging')).catch(() => [])).toEqual([])
  })

  it('excludes the cloned .git directory when installing a repository-root skill', async () => {
    const { registrations, root } = await harness()
    const route = registrations.find(entry => entry.path === SKILLHUB_IMPORT_GIT_PATH)
    const result = await call(route, {
      repositoryUrl: 'https://example.com/team/skills.git',
      repositoryPath: '.',
    })

    expect(result.status).toBe(200)
    expect(result.body).toMatchObject({
      imported: { skill: { id: 'local--git-skill', files: 2 } },
    })
    const installedEntries = await readdir(join(root, 'skills', 'local--git-skill'))
    expect(installedEntries.sort()).toEqual(['SKILL.md', 'notes.md'])
  })

  it('rejects an unsafe repository descriptor before cloning', async () => {
    const { registrations } = await harness()
    const route = registrations.find(entry => entry.path === SKILLHUB_IMPORT_GIT_PATH)
    expect(await call(route, {
      repositoryUrl: 'http://example.com/team/skills.git',
      repositoryPath: '.',
    })).toMatchObject({ status: 400, body: { code: 'invalid-request' } })
    expect(await call(route, {
      repositoryUrl: 'https://example.com/team/skills.git',
      repositoryPath: '../outside',
    })).toMatchObject({ status: 400, body: { code: 'invalid-request' } })
    expect(await call(route, {
      repositoryUrl: 'https://example.com/team/skills.git',
      repositoryPath: '.',
      gitRef: '--upload-pack=evil',
    })).toMatchObject({ status: 400, body: { code: 'invalid-request' } })
    expect(vi.mocked(cloneGitSource)).not.toHaveBeenCalled()
  })
})
