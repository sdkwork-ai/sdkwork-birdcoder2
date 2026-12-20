/**
 * Store a prompt-supplied ModelScope token and dispatch the standalone release
 * mirror workflow without putting the token in a workflow input or command line.
 *
 * The token is read from stdin (or MODELSCOPE_API_TOKEN in the environment), sent
 * to `gh secret set` through its stdin, and then used by the workflow from the
 * repository secret. The workflow-run event payload therefore never contains it.
 *
 * Usage:
 *   pnpm exec tsx scripts/release/dispatch-modelscope-sync.ts \
 *     --oem-domain <domain> [--repo owner/name] [--ref main] [--version x.y.z] \
 *     [--dataset owner/name] [--channel nightly|stable] \
 *     [--targets all] [--dry-run] [--token-stdin]
 *
 * Without --token-stdin, MODELSCOPE_API_TOKEN in the environment supplies the
 * token. With neither, the workflow uses the repository secret already stored.
 */

import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { parseArgs } from 'node:util'
import { isEntry } from './process.ts'

export const MODELSCOPE_WORKFLOW = 'modelscope-sync.yml'
export const MODELSCOPE_TOKEN_SECRET = 'MODELSCOPE_API_TOKEN'

const REPO_PATTERN = /^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/u
const VERSION_PATTERN = /^[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.-]+)?$/u
const REF_PATTERN = /^[A-Za-z0-9._/-]+$/u
const TARGET_PATTERN = /^[a-z0-9-]+(?:,[a-z0-9-]+)*$/u
const DOMAIN_PATTERN = /^(?=.{4,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/u

/** Normalize the only supported OEM selector: an explicit DNS primary domain. */
export function normalizeOemDomain(raw: string, source = '--oem-domain'): string {
  const domain = raw.trim().toLowerCase()
  if (!DOMAIN_PATTERN.test(domain)) {
    fail(`${source} is not a valid OEM primary domain; expected a DNS hostname, not a URL, key, or catalog default`)
  }
  return domain
}

type GhResult = {
  readonly status: number | null
  readonly stdout: string
  readonly stderr: string
  readonly error?: Error
}

/** One `gh` invocation; tests substitute this to inspect arguments and stdin. */
export type GhRunner = (args: readonly string[], input?: string) => GhResult

/** One dispatch request after its inputs have been parsed and validated. */
export interface DispatchOptions {
  readonly repo: string
  readonly ref: string
  readonly oemDomain: string
  readonly version?: string
  readonly dataset?: string
  readonly channel?: 'nightly' | 'stable'
  readonly targets?: string
  readonly dryRun: boolean
  readonly token?: string
}

/** What a dispatch performed without exposing the token. */
export interface DispatchResult {
  readonly secretUpdated: boolean
  readonly workflowUrl: string
}

function fail(message: string): never {
  throw new Error(`ModelScope dispatch: ${message}`)
}

/** Run the real gh CLI, keeping a supplied token on stdin only. */
export function runGh(args: readonly string[], input?: string): GhResult {
  const result = spawnSync('gh', [...args], {
    encoding: 'utf8',
    ...(input === undefined ? {} : { input }),
  })
  if (result.error !== undefined) {
    return { status: result.status, stdout: '', stderr: '', error: result.error }
  }
  return {
    status: result.status,
    stdout: result.stdout,
    stderr: result.stderr,
  }
}

function ensureOk(result: GhResult, action: string): void {
  if (result.status === 0) return
  const detail = result.stderr.trim() || result.error?.message || `exit ${String(result.status)}`
  fail(`${action} failed: ${detail}`)
}

function isRepositoryId(value: string): boolean {
  return REPO_PATTERN.test(value) && !value.split('/').some(part => part === '.' || part === '..')
}

/**
 * Parse one GitHub remote URL into the owner/name both gh commands require.
 * @param remote - HTTPS, SSH, or scp-style GitHub remote URL.
 * @returns Repository in owner/name form, or undefined for another host or shape.
 */
export function githubRepositoryFromRemote(remote: string): string | undefined {
  const scp = /^(?:[^@\s]+@)?github\.com:(.+)$/iu.exec(remote.trim())
  let remotePath: string | undefined
  if (scp !== null) {
    remotePath = scp[1]
  } else {
    try {
      const parsed = new URL(remote.trim())
      if (parsed.hostname.toLowerCase() === 'github.com') remotePath = parsed.pathname
    } catch {
      return undefined
    }
  }
  if (remotePath === undefined) return undefined
  const repository = remotePath.replace(/^\/+/u, '').replace(/\/+$/u, '').replace(/\.git$/u, '')
  return isRepositoryId(repository) ? repository : undefined
}

function originRemote(): string | undefined {
  const result = spawnSync('git', ['remote', 'get-url', 'origin'], { encoding: 'utf8' })
  if (result.error !== undefined || result.status !== 0) return undefined
  const remote = result.stdout.trim()
  return remote === '' ? undefined : remote
}

/** Validate every dispatch input before mutating the repository secret. */
export function validateDispatchOptions(options: DispatchOptions): void {
  if (!isRepositoryId(options.repo)) fail(`invalid repository ${options.repo}; expected owner/name`)
  if (!REF_PATTERN.test(options.ref) || options.ref.startsWith('/') || options.ref.includes('..')) {
    fail(`invalid workflow ref ${options.ref}`)
  }
  if (!DOMAIN_PATTERN.test(options.oemDomain) || options.oemDomain !== options.oemDomain.toLowerCase()) {
    fail(`invalid OEM domain ${options.oemDomain}; expected a lowercase DNS hostname`)
  }
  if (options.version !== undefined && !VERSION_PATTERN.test(options.version)) {
    fail(`invalid release version ${options.version}; expected x.y.z or a prerelease of it`)
  }
  if (options.dataset !== undefined && !isRepositoryId(options.dataset)) {
    fail(`invalid ModelScope dataset ${options.dataset}; expected owner/name`)
  }
  const channels: readonly string[] = ['nightly', 'stable']
  if (options.channel !== undefined && !channels.includes(options.channel)) {
    fail(`invalid channel ${options.channel}; expected nightly or stable`)
  }
  if (options.targets !== undefined && options.targets !== 'all' && !TARGET_PATTERN.test(options.targets)) {
    fail(`invalid target selection ${options.targets}; expected all or comma-separated target names`)
  }
  if (options.token !== undefined) {
    if (options.token === '') fail('the supplied ModelScope token is empty')
    if (/[\r\n]/u.test(options.token)) fail('the supplied ModelScope token contains a line break')
  }
}

/**
 * Resolve the repository from GITHUB_REPOSITORY, the checkout's origin remote, or gh.
 *
 * This checkout also has an `upstream` remote for deepseek-ai/deepseek-harness,
 * which `gh repo view` can select by default. Prefer origin so a prompt-triggered
 * dispatch cannot mutate the upstream repository by accident.
 * @param gh - command runner.
 * @returns Repository in owner/name form.
 */
export function resolveRepository(gh: GhRunner = runGh): string {
  const fromEnvironment = process.env.GITHUB_REPOSITORY?.trim()
  if (fromEnvironment !== undefined && fromEnvironment !== '') return fromEnvironment
  const remote = originRemote()
  const fromOrigin = remote === undefined ? undefined : githubRepositoryFromRemote(remote)
  if (fromOrigin !== undefined) return fromOrigin
  const result = gh(['repo', 'view', '--json', 'nameWithOwner', '--jq', '.nameWithOwner'])
  ensureOk(result, 'resolving the GitHub repository')
  return result.stdout.trim()
}

/**
 * Resolve the workflow branch that `gh workflow run` needs explicitly.
 * @param repo - repository in owner/name form.
 * @param gh - command runner.
 * @returns Default branch name of the repository.
 */
export function resolveDefaultBranch(repo: string, gh: GhRunner = runGh): string {
  const result = gh([
    'repo', 'view', repo,
    '--json', 'defaultBranchRef',
    '--jq', '.defaultBranchRef.name',
  ])
  ensureOk(result, 'resolving the default branch')
  const branch = result.stdout.trim()
  if (branch === '') fail('the repository has no default branch')
  return branch
}

/**
 * Store the optional token as the repository secret, then dispatch the workflow.
 *
 * The token is passed to `gh secret set` as stdin, never in argv. It is never
 * added to the dispatch inputs, which become part of the public run event.
 * @param options - validated repository, ref, version and optional token.
 * @param gh - command runner; tests provide a recording fake.
 * @returns Whether the secret changed and the workflow's run-list URL.
 */
export function dispatchModelscopeSync(
  options: DispatchOptions,
  gh: GhRunner = runGh,
): DispatchResult {
  validateDispatchOptions(options)
  const workflowUrl = `https://github.com/${options.repo}/actions/workflows/${MODELSCOPE_WORKFLOW}`
  if (options.token === undefined) {
    return dispatchWorkflow(options, workflowUrl, false, gh)
  }
  ensureOk(
    gh(['secret', 'set', MODELSCOPE_TOKEN_SECRET, '--repo', options.repo], `${options.token}\n`),
    `storing ${MODELSCOPE_TOKEN_SECRET}`,
  )
  return dispatchWorkflow(options, workflowUrl, true, gh)
}

function dispatchWorkflow(
  options: DispatchOptions,
  workflowUrl: string,
  secretUpdated: boolean,
  gh: GhRunner,
): DispatchResult {
  const args = [
    'workflow', 'run', MODELSCOPE_WORKFLOW,
    '--repo', options.repo,
    '--ref', options.ref,
  ]
  args.push('-f', `oem_domain=${options.oemDomain}`)
  if (options.version !== undefined) args.push('-f', `version=${options.version}`)
  if (options.dataset !== undefined) args.push('-f', `dataset=${options.dataset}`)
  if (options.channel !== undefined) args.push('-f', `channel=${options.channel}`)
  if (options.targets !== undefined) args.push('-f', `targets=${options.targets}`)
  if (options.dryRun) args.push('-f', 'dry-run=true')
  ensureOk(gh(args), 'dispatching the ModelScope mirror workflow')
  return { secretUpdated, workflowUrl }
}

/** Strip only line endings; a token's other characters are significant. */
function cleanToken(value: string): string {
  return value.replace(/(?:\r?\n)+$/u, '')
}

/** Read the token from stdin or the environment, never from argv. */
function loadToken(tokenStdin: boolean): string | undefined {
  if (tokenStdin) {
    if (process.stdin.isTTY) {
      fail('--token-stdin expects the token piped on stdin; interactive input is not supported')
    }
    const token = cleanToken(readFileSync(0, 'utf8'))
    if (token === '') fail('stdin carried no ModelScope token')
    return token
  }
  const fromEnvironment = cleanToken(process.env.MODELSCOPE_API_TOKEN ?? '')
  return fromEnvironment === '' ? undefined : fromEnvironment
}

function usage(): string {
  return [
    'Usage: tsx scripts/release/dispatch-modelscope-sync.ts [options]',
    '  --repo <owner/name>       GitHub repository (default: current gh repository)',
    '  --ref <branch>            Workflow ref (default: repository default branch)',
    '  --oem-domain <domain>     OEM primary domain (or SDKWORK_OEM_DOMAIN); no catalog default',
    '  --version <x.y.z>         Release version; omit for the latest published Release',
    '  --dataset <owner/name>    ModelScope dataset; omit for the workflow default',
    '  --channel nightly|stable  Confirm the channel derived from the version',
    '  --targets all|a,b         Target selection; non-all uploads require --dry-run',
    '  --dry-run                 Stage the mirror tree without uploading',
    '  --token-stdin             Read MODELSCOPE_API_TOKEN from stdin and store the secret',
    '                            (otherwise read the environment; never pass a token in argv)',
  ].join('\n')
}

function runCli(): void {
  const { values } = parseArgs({
    options: {
      repo: { type: 'string' },
      ref: { type: 'string' },
      'oem-domain': { type: 'string' },
      version: { type: 'string' },
      dataset: { type: 'string' },
      channel: { type: 'string' },
      targets: { type: 'string' },
      'dry-run': { type: 'boolean', default: false },
      'token-stdin': { type: 'boolean', default: false },
      help: { type: 'boolean', default: false },
    },
    allowPositionals: false,
  })
  if (values.help) {
    console.log(usage())
    return
  }
  const repo = (values.repo ?? resolveRepository()).trim()
  const ref = (values.ref ?? resolveDefaultBranch(repo)).trim()
  const rawOemDomain = values['oem-domain'] ?? process.env.SDKWORK_OEM_DOMAIN ?? ''
  if (rawOemDomain.trim() === '') {
    fail('--oem-domain is required for release publication; pass the selected OEM domain or set SDKWORK_OEM_DOMAIN')
  }
  const oemDomain = normalizeOemDomain(rawOemDomain, values['oem-domain'] === undefined ? 'SDKWORK_OEM_DOMAIN' : '--oem-domain')
  const channel = values.channel
  if (channel !== undefined && channel !== 'nightly' && channel !== 'stable') {
    fail(`invalid channel ${channel}; expected nightly or stable`)
  }
  const token = loadToken(values['token-stdin'])
  const options: DispatchOptions = {
    repo,
    ref,
    oemDomain,
    ...(values.version === undefined ? {} : { version: values.version }),
    ...(values.dataset === undefined ? {} : { dataset: values.dataset }),
    ...(channel === undefined ? {} : { channel }),
    ...(values.targets === undefined ? {} : { targets: values.targets }),
    dryRun: values['dry-run'],
    ...(token === undefined ? {} : { token }),
  }
  validateDispatchOptions(options)
  const result = dispatchModelscopeSync(options)
  if (result.secretUpdated) {
    console.log(`Stored ${MODELSCOPE_TOKEN_SECRET} as a repository secret without displaying it.`)
  } else if (options.token === undefined) {
    console.log(`No token supplied; the workflow will use the existing ${MODELSCOPE_TOKEN_SECRET} secret.`)
  }
  console.log(`Dispatched ${MODELSCOPE_WORKFLOW} on ${ref}: ${result.workflowUrl}`)
}

if (isEntry(import.meta.url)) {
  try {
    runCli()
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error))
    process.exitCode = 1
  }
}
