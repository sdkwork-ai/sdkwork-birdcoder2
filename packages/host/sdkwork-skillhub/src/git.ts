/**
 * Git skill sources: validate the descriptor the browser sends, materialize the
 * repository tip into a scratch directory, and leave package validation to the
 * importer that consumes that directory.
 *
 * Repository URLs are restricted to credential-free https endpoints. The
 * browser never runs a shell for this work; the Host invokes `git` directly
 * with an explicit argument vector and a bounded wall-clock timeout.
 * @module @deepseek-ai/dsh-sdkwork-skillhub/git
 */
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import type { SkillhubGitSource } from './shared.ts'
import { SkillhubError } from './skillhub.ts'

/** The Host's injected Git command runner (tests replace this seam). */
export type SkillhubGitRunner = (args: readonly string[], cwd?: string) => Promise<void>

const execFileAsync = promisify(execFile)
const GIT_TIMEOUT_MS = 120_000
const MAX_URL_LENGTH = 2048
const MAX_PATH_LENGTH = 1024
const MAX_REF_LENGTH = 255
const GIT_REF = /^[A-Za-z0-9._/-]+$/u
const COMMIT_ID = /^[0-9a-f]{7,64}$/iu

/** A descriptor after the closed grammar has removed absent optional values. */
export interface NormalizedGitSource {
  readonly repositoryUrl: string
  readonly repositoryPath: string
  readonly gitRef?: string
}

/**
 * Validate one source descriptor against the same closed grammar the Skills
 * service uses. The Host repeats it because this route is callable directly.
 * @param source - the descriptor sent by the browser.
 * @returns the normalized descriptor.
 * @throws {SkillhubError} when the URL, path, or ref is outside the grammar.
 */
export function validateGitSource(source: SkillhubGitSource): NormalizedGitSource {
  const repositoryUrl = source.repositoryUrl.trim()
  if (repositoryUrl.length === 0 || repositoryUrl.length > MAX_URL_LENGTH || /\s/u.test(repositoryUrl)) {
    throw new SkillhubError('invalid-request', 'repositoryUrl must be a non-empty https URL without whitespace', 400)
  }
  let url: URL
  try {
    url = new URL(repositoryUrl)
  } catch {
    throw new SkillhubError('invalid-request', 'repositoryUrl must be an absolute https URL', 400)
  }
  if (url.protocol !== 'https:' || url.username !== '' || url.password !== '') {
    throw new SkillhubError('invalid-request', 'repositoryUrl must be an absolute https URL without credentials', 400)
  }

  const repositoryPath = source.repositoryPath.trim()
  if (
    repositoryPath.length === 0
    || repositoryPath.length > MAX_PATH_LENGTH
    || /[\u0000-\u001f\u007f\\]/u.test(repositoryPath)
    || repositoryPath.startsWith('/')
    || repositoryPath.endsWith('/')
  ) {
    throw new SkillhubError('invalid-request', 'repositoryPath must be a relative POSIX path', 400)
  }
  if (repositoryPath !== '.') {
    for (const segment of repositoryPath.split('/')) {
      if (segment === '' || segment === '.' || segment === '..') {
        throw new SkillhubError('invalid-request', 'repositoryPath must not contain empty, . or .. segments', 400)
      }
    }
  }

  const rawRef = source.gitRef
  let gitRef: string | undefined
  if (rawRef !== undefined && rawRef !== null) {
    const ref = rawRef.trim()
    if (
      ref.length === 0
      || ref.length > MAX_REF_LENGTH
      || !GIT_REF.test(ref)
      || ref.startsWith('-')
      || ref.startsWith('/')
      || ref.endsWith('/')
      || ref.includes('..')
    ) {
      throw new SkillhubError('invalid-request', 'gitRef must be a safe branch, tag, or commit id', 400)
    }
    gitRef = ref
  }

  return { repositoryUrl, repositoryPath, ...(gitRef === undefined ? {} : { gitRef }) }
}

/** Run Git with an explicit argument vector and no interactive credentials prompt. */
export async function defaultGitRunner(args: readonly string[], cwd?: string): Promise<void> {
  await execFileAsync('git', [...args], {
    ...(cwd === undefined ? {} : { cwd }),
    timeout: GIT_TIMEOUT_MS,
    windowsHide: true,
    maxBuffer: 16 * 1024 * 1024,
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
  })
}

/**
 * Clone the requested repository revision into a new directory.
 *
 * A branch or tag uses a shallow single-branch clone; a commit id uses a
 * shallow fetch by id so servers that do not expose commits as clone branches
 * still work. The directory must not exist yet.
 * @param source - the validated source descriptor.
 * @param directory - new empty directory to receive the repository.
 * @param run - the Git runner seam.
 * @returns after the working tree is checked out.
 * @throws {SkillhubError} when the descriptor is invalid or Git fails.
 */
export async function cloneGitSource(
  source: SkillhubGitSource,
  directory: string,
  run: SkillhubGitRunner = defaultGitRunner,
): Promise<void> {
  const normalized = validateGitSource(source)
  const ref = normalized.gitRef
  const commit = ref !== undefined && COMMIT_ID.test(ref)
  try {
    if (!commit) {
      await run([
        'clone',
        '--quiet',
        '--depth',
        '1',
        '--no-tags',
        '--single-branch',
        ...(ref === undefined ? [] : ['--branch', ref]),
        normalized.repositoryUrl,
        directory,
      ])
      return
    }
    await run(['init', '--quiet', directory])
    await run(['-C', directory, 'remote', 'add', 'origin', normalized.repositoryUrl])
    await run(['-C', directory, 'fetch', '--quiet', '--depth', '1', '--no-tags', 'origin', ref])
    await run(['-C', directory, 'checkout', '--quiet', '--detach', 'FETCH_HEAD'])
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error)
    throw new SkillhubError('install-failed', `could not fetch the Git skill source: ${detail.slice(0, 500)}`, 502)
  }
}
