import { describe, expect, it, vi } from 'vitest'
import { cloneGitSource, validateGitSource, type SkillhubGitRunner } from '../src/git.ts'
import { SkillhubError } from '../src/skillhub.ts'

describe('Git skill source validation and clone commands', () => {
  it('accepts a credential-free https repository and rejects unsafe descriptors', () => {
    expect(validateGitSource({
      repositoryUrl: 'https://example.com/team/skills.git',
      repositoryPath: 'skills/demo',
      gitRef: 'v1.2.0',
    })).toEqual({
      repositoryUrl: 'https://example.com/team/skills.git',
      repositoryPath: 'skills/demo',
      gitRef: 'v1.2.0',
    })
    expect(validateGitSource({
      repositoryUrl: 'https://example.com/team/skills.git',
      repositoryPath: '.',
    })).toEqual({
      repositoryUrl: 'https://example.com/team/skills.git',
      repositoryPath: '.',
    })

    for (const [source, message] of [
      [{ repositoryUrl: 'http://example.com/skills.git', repositoryPath: '.' }, 'https'],
      [{ repositoryUrl: 'https://user:pass@example.com/skills.git', repositoryPath: '.' }, 'credentials'],
      [{ repositoryUrl: 'https://example.com/skills.git', repositoryPath: '../outside' }, 'repositoryPath'],
      [{ repositoryUrl: 'https://example.com/skills.git', repositoryPath: '/' }, 'repositoryPath'],
      [{ repositoryUrl: 'https://example.com/skills.git', repositoryPath: '.', gitRef: '--upload-pack=evil' }, 'gitRef'],
      [{ repositoryUrl: 'https://example.com/skills.git', repositoryPath: '.', gitRef: 'feature..next' }, 'gitRef'],
    ] as const) {
      expect(() => validateGitSource(source)).toThrowError(SkillhubError)
      expect(() => validateGitSource(source)).toThrowError(new RegExp(message, 'u'))
    }
  })

  it('clones a branch or tag shallowly and a commit id through a fetched revision', async () => {
    const branchRuns: string[][] = []
    const branchRunner: SkillhubGitRunner = async (args) => { branchRuns.push([...args]) }
    await cloneGitSource({
      repositoryUrl: 'https://example.com/skills.git',
      repositoryPath: '.',
      gitRef: 'release-1',
    }, '/tmp/skills-clone', branchRunner)
    expect(branchRuns).toEqual([[
      'clone', '--quiet', '--depth', '1', '--no-tags', '--single-branch',
      '--branch', 'release-1', 'https://example.com/skills.git', '/tmp/skills-clone',
    ]])

    const defaultRuns: string[][] = []
    await cloneGitSource({
      repositoryUrl: 'https://example.com/skills.git',
      repositoryPath: '.',
    }, '/tmp/skills-default', async (args) => { defaultRuns.push([...args]) })
    expect(defaultRuns[0]).not.toContain('--branch')
    expect(defaultRuns[0]).toContain('--depth')

    const commitRuns: string[][] = []
    await cloneGitSource({
      repositoryUrl: 'https://example.com/skills.git',
      repositoryPath: '.',
      gitRef: '0123456789abcdef0123456789abcdef01234567',
    }, '/tmp/skills-commit', async (args) => { commitRuns.push([...args]) })
    expect(commitRuns).toEqual([
      ['init', '--quiet', '/tmp/skills-commit'],
      ['-C', '/tmp/skills-commit', 'remote', 'add', 'origin', 'https://example.com/skills.git'],
      ['-C', '/tmp/skills-commit', 'fetch', '--quiet', '--depth', '1', '--no-tags', 'origin',
        '0123456789abcdef0123456789abcdef01234567'],
      ['-C', '/tmp/skills-commit', 'checkout', '--quiet', '--detach', 'FETCH_HEAD'],
    ])
  })

  it('maps a Git command failure onto the importer error vocabulary', async () => {
    const run = vi.fn(async () => { throw new Error('fatal: repository not found') })
    await expect(cloneGitSource({
      repositoryUrl: 'https://example.com/missing.git',
      repositoryPath: '.',
    }, '/tmp/skills-missing', run)).rejects.toMatchObject({
      code: 'install-failed',
      message: expect.stringContaining('repository not found'),
    })
  })
})
