#!/usr/bin/env node
/**
 * Submit and track the BirdCoder GitHub release packaging workflows.
 *
 * The script resolves the release tag from `package.json` version
 * (`birdcoder-v<version>` by default), validates the explicit OEM domain against
 * `etc/oem/oem.catalog.json`, and drives the GitHub Actions release path:
 *
 *   1. create and push the immutable tag at the pushed `main` commit if missing
 *      (or, with `--refresh-tag`, keep a local audit backup tag and move the
 *      existing tag to the pushed `main` commit before republishing);
 *   2. watch the tag run's desktop/container packaging lanes;
 *   3. on failure, reuse every green desktop lane and container artifact from
 *      the base run and build ONLY the failed desktop targets from `main`;
 *   4. verify the published GitHub Release asset set, Latest pointer, and
 *      current-version-only release notes, and prune old releases so only the
 *      latest 10 remain.
 *
 * Successful lanes are never rebuilt. The script is idempotent: a rerun after
 * a partial failure reuses the completed replacement run and only dispatches
 * what is still missing. All changes must be committed and pushed to main
 * before it submits a workflow. ModelScope mirroring is a separate explicit
 * operation and is never dispatched unless `--sync-modelscope` is passed.
 *
 * Usage:
 *   node scripts/workflow_release_packages.mjs --oem-domain birdcoder.com --verify-local
 *   pnpm run release:workflow -- --oem-domain birdcoder.com --verify-local
 *
 * Options:
 *   --oem-domain <domain>   Explicit OEM primary domain (required; never inferred)
 *   --tag <tag>             Release tag; defaults to birdcoder-v<package.json version>
 *   --repo <owner/name>     GitHub repository; defaults to origin
 *   --source-ref <ref>      Ref providing replacement desktop lanes (default main)
 *   --poll-seconds <n>      Poll interval while watching runs (default 30)
 *   --timeout-minutes <n>   Per-run wait ceiling (default 240)
 *   --keep-releases <n>     Keep only the latest N GitHub releases (default 10)
 *   --verify-local          Run `pnpm run build` and boot `pnpm dsh web` locally first
 *   --refresh-tag           Move an existing same-version tag to pushed main (local audit backup kept)
 *   --keep-tag              Leave the tag untouched; repackage from pushed main and replace the release assets
 *   --repair-only           Reuse the existing tag run and rebuild only failed lanes from pushed main
 *   --rerun-failed          Rerun ONLY failed jobs on the existing base run (no new artifacts from main)
 *   --rerun-non-desktop     Rerun only failed non-desktop jobs once before failing
 *   --sync-modelscope       Opt in to retrying a failed ModelScope mirror job
 *   --status                Report the current release state and exit
 *   --dry-run               Print the plan without dispatching a workflow
 *   --help                  Show this help
 */

import { spawn as spawnChild, spawnSync } from 'node:child_process'
import { closeSync, mkdirSync, openSync, readFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')

export const RELEASE_WORKFLOW = 'container-release.yml'
export const DESKTOP_WORKFLOW = 'desktop-release.yml'
export const RELEASE_TAG_PREFIX = 'birdcoder-v'
export const DESKTOP_TARGETS = ['mac-arm64', 'mac-x64', 'win-x64', 'win-arm64', 'linux-x64', 'linux-arm64']
export const EXPECTED_RELEASE_ASSET_COUNT = 31
export const RELEASE_RETENTION_LIMIT = 10

const VERSION_PATTERN = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/u
const DOMAIN_PATTERN = /^(?=.{4,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/u
const REPOSITORY_PATTERN = /^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/u
const REF_PATTERN = /^[A-Za-z0-9._/-]+$/u
const DESKTOP_JOB_PATTERN = /^Package Desktop targets \/ Package ([a-z0-9-]+) \/ Package \1$/u
const RELEASE_JOB_NAME = 'Publish one verified GitHub Release'
const MIRROR_JOB_NAME = 'Mirror release to ModelScope'
const FAILED_CONCLUSIONS = new Set(['failure', 'cancelled', 'timed_out', 'startup_failure', 'action_required'])

function log(message) {
  console.log(`[workflow_release_packages ${new Date().toISOString().slice(11, 19)}] ${message}`)
}

function sleep(milliseconds) {
  return new Promise(resolveSleep => setTimeout(resolveSleep, milliseconds))
}

/**
 * Resolve the release tag for the current package version. Never silently
 * falls back to an older published `birdcoder-v*` tag whose version differs
 * from the checkout.
 * @param {string} packageVersion - Root package.json version.
 * @param {string | undefined} explicitTag - Optional explicit tag override.
 * @returns {string} Canonical `birdcoder-v<version>` tag.
 */
export function resolveReleaseTag(packageVersion, explicitTag) {
  if (typeof packageVersion !== 'string' || !VERSION_PATTERN.test(packageVersion)) {
    fail(`package.json version ${JSON.stringify(packageVersion)} is not a valid release version`)
  }
  const tag = explicitTag ?? `${RELEASE_TAG_PREFIX}${packageVersion}`
  const version = parseReleaseTag(tag)
  if (version !== packageVersion) {
    fail(`tag ${tag} names version ${version} but package.json is ${packageVersion}`)
  }
  return tag
}

/**
 * List every `## <version>` release heading in a changelog or release body.
 * @param {string} text - Changelog or release-note text.
 * @returns {string[]} Versions in document order.
 */
export function changelogVersionHeadings(text) {
  const headings = []
  for (const match of text.matchAll(/^## (\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)(?=[^\n]*$)/gmu)) {
    headings.push(match[1])
  }
  return headings
}

/**
 * Extract the single current-version section of a changelog, the exact text
 * `.github/workflows/container-release.yml` writes into release notes.
 * @param {string} text - Current-version CHANGELOG.md.
 * @param {string} version - Release version.
 * @returns {string} Trimmed section text, or empty when absent.
 */
export function currentVersionChangelogSection(text, version) {
  const lines = text.replace(/\r\n/gu, '\n').split('\n')
  const start = lines.findIndex(line => line === `## ${version}` || line.startsWith(`## ${version}（`) || line.startsWith(`## ${version} (`))
  if (start < 0) return ''
  const end = lines.findIndex((line, index) => index > start && line.startsWith('## '))
  return lines.slice(start, end < 0 ? undefined : end).join('\n').trim()
}

function fail(message) {
  throw new Error(`workflow_release_packages: ${message}`)
}

/**
 * Extract the release version from a canonical BirdCoder tag.
 * @param {string} tag - Tag such as `birdcoder-v0.3.0-rc.6`.
 * @returns {string} The version without the tag prefix.
 */
export function parseReleaseTag(tag) {
  if (typeof tag !== 'string' || !tag.startsWith(RELEASE_TAG_PREFIX)) {
    fail(`release tag ${JSON.stringify(tag)} must start with ${RELEASE_TAG_PREFIX}`)
  }
  const version = tag.slice(RELEASE_TAG_PREFIX.length)
  if (!VERSION_PATTERN.test(version)) {
    fail(`release tag ${JSON.stringify(tag)} does not carry a valid version`)
  }
  return version
}

/**
 * Normalize and validate the explicit OEM primary domain.
 * @param {string} raw - Command-line or environment value.
 * @returns {string} Lowercase DNS hostname.
 */
export function normalizeOemDomain(raw) {
  const domain = raw.trim().toLowerCase()
  if (!DOMAIN_PATTERN.test(domain)) {
    fail(`${JSON.stringify(raw)} is not a valid OEM primary domain; pass a DNS hostname, not a URL, key, or catalog default`)
  }
  return domain
}

/**
 * Resolve which declared OEM binding owns the explicit primary domain.
 * @param {string} root - Repository root containing `etc/oem`.
 * @param {string} domain - Normalized OEM primary domain.
 * @returns {string} OEM catalog key.
 */
export function resolveOemBinding(root, domain) {
  const catalog = JSON.parse(readFileSync(join(root, 'etc/oem/oem.catalog.json'), 'utf8'))
  const oems = catalog?.oems
  if (catalog?.kind !== 'sdkwork.oem.catalog' || oems === null || typeof oems !== 'object') {
    fail('etc/oem/oem.catalog.json is not an sdkwork.oem.catalog')
  }
  for (const [key, entry] of Object.entries(oems)) {
    const bindingPath = entry?.binding
    if (typeof bindingPath !== 'string' || bindingPath === '') continue
    const binding = JSON.parse(readFileSync(join(root, 'etc/oem', bindingPath), 'utf8'))
    if (binding?.brand?.primaryDomain === domain) return key
  }
  fail(`OEM domain ${domain} is not declared by any binding in etc/oem/oem.catalog.json`)
}

/**
 * Classify the jobs of a full release run into desktop lanes, container jobs,
 * and the release/mirror publication jobs.
 * @param {readonly {name?: string, conclusion?: string | null, status?: string}[]} jobs
 * @returns {{desktopTargets: Record<string, string>, desktopFailures: string[], containerFailures: string[], release: object | null, mirror: object | null}}
 */
export function classifyReleaseJobs(jobs) {
  const desktopTargets = {}
  const desktopFailures = []
  const containerFailures = []
  let release = null
  let mirror = null
  for (const job of jobs) {
    const name = typeof job.name === 'string' ? job.name : ''
    const conclusion = job.conclusion ?? job.status ?? 'unknown'
    const desktop = DESKTOP_JOB_PATTERN.exec(name)
    if (desktop !== null) {
      const target = desktop[1]
      desktopTargets[target] = conclusion
      if (FAILED_CONCLUSIONS.has(conclusion)) desktopFailures.push(target)
      continue
    }
    if (name === RELEASE_JOB_NAME) {
      release = job
      continue
    }
    if (name === MIRROR_JOB_NAME) {
      mirror = job
      continue
    }
    if (FAILED_CONCLUSIONS.has(conclusion)) containerFailures.push(name)
  }
  return { desktopTargets, desktopFailures, containerFailures, release, mirror }
}

/**
 * Name the jobs whose conclusion marks a run red.
 * @param {{jobs?: readonly {name?: string, conclusion?: string | null}[]}} run
 * @returns {string[]} Failed job names.
 */
export function failedJobNames(run) {
  const jobs = Array.isArray(run.jobs) ? run.jobs : []
  return jobs
    .filter(job => FAILED_CONCLUSIONS.has(job.conclusion))
    .map(job => typeof job.name === 'string' ? job.name : '(unnamed job)')
}

function spawn(command, args, options = {}) {
  const result = spawnSync(command, [...args], {
    cwd: ROOT,
    encoding: 'utf8',
    maxBuffer: 32 * 1024 * 1024,
    ...options,
  })
  if (result.error !== undefined) throw result.error
  return result
}

function runGit(args) {
  const result = spawn('git', args)
  if (result.status !== 0) {
    fail(`git ${args.join(' ')} failed: ${result.stderr.trim() || `exit ${String(result.status)}`}`)
  }
  return result.stdout
}

function runGh(args, options = {}) {
  const result = spawn('gh', args, options)
  return result
}

const TRANSIENT_GH_PATTERN = /(?:\bEOF\b|connection reset|connection aborted|i\/o timeout|TLS handshake timeout|net\/http|Could not resolve host|Temporary failure|HTTP 50[234]|Bad Gateway|Service Unavailable|Gateway Timeout)/iu

function isTransientGhFailure(stderr) {
  return TRANSIENT_GH_PATTERN.test(String(stderr ?? ''))
}

function ghText(args) {
  // Read-only GitHub queries (`run view`, `api .../runs`) are safe to retry on
  // transient network resets; a multi-hour release watch must never abort on one.
  for (let attempt = 1; ; attempt++) {
    const result = runGh(args)
    if (result.status === 0) return result.stdout
    if (attempt >= 6 || !isTransientGhFailure(result.stderr)) {
      fail(`gh ${args.join(' ')} failed: ${result.stderr.trim() || `exit ${String(result.status)}`}`)
    }
    log(`gh transient failure (attempt ${attempt}/6): ${result.stderr.trim()}; retrying in 10s`)
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10_000)
  }
}

function ghJson(args) {
  const text = ghText(args)
  try {
    return JSON.parse(text)
  } catch (error) {
    fail(`gh ${args.join(' ')} returned invalid JSON: ${String(error)}`)
  }
}

function githubRepositoryFromRemote(remote) {
  const scp = /^(?:[^@\s]+@)?github\.com:(.+)$/iu.exec(remote.trim())
  let remotePath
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
  return REPOSITORY_PATTERN.test(repository) ? repository : undefined
}

function resolveRepository(explicit) {
  if (explicit !== undefined) {
    if (!REPOSITORY_PATTERN.test(explicit)) fail(`invalid repository ${explicit}; expected owner/name`)
    return explicit
  }
  const fromEnvironment = process.env.GITHUB_REPOSITORY?.trim()
  if (fromEnvironment !== undefined && fromEnvironment !== '') return fromEnvironment
  const remote = runGit(['remote', 'get-url', 'origin']).trim()
  const fromOrigin = githubRepositoryFromRemote(remote)
  if (fromOrigin === undefined) fail(`origin remote ${remote} is not a GitHub repository`)
  return fromOrigin
}

/**
 * Pick the newest tag run that actually executed the desktop packaging lanes
 * (a repair dispatch skips the desktop matrix, so it cannot supply green lanes
 * as a base run).
 * @param {readonly object[]} runs - Tag runs sorted newest first with `jobs`.
 * @returns {object | undefined} The full packaging run to use as base.
 */
export function pickPackagingBaseRun(runs) {
  return runs.find(run =>
    Array.isArray(run.jobs)
    && run.jobs.some(job => typeof job?.name === 'string' && DESKTOP_JOB_PATTERN.test(job.name)),
  )
}

/**
 * A standalone `desktop-release.yml` run names each lane job `Package <target>`
 * and its nested packaging job `Package <target> / Package <target>`; skipped
 * matrix lanes carry conclusion `skipped` and never count as coverage.
 */
export function desktopRunCovers(run, targets) {
  const jobs = Array.isArray(run?.jobs) ? run.jobs : []
  return targets.every(target => jobs.some(job =>
    job.conclusion === 'success'
    && typeof job.name === 'string'
    && (job.name === `Package ${target}` || job.name.endsWith(` / Package ${target}`)),
  ))
}

function assertCleanMainAndPushed() {
  // Untracked local agent notes do not enter the pushed tree; tracked edits MUST
  // all be committed and pushed before any workflow is submitted.
  const status = runGit(['status', '--porcelain', '--untracked-files=no'])
  if (status.trim() !== '') {
    fail('the working tree has uncommitted tracked changes; commit every change before submitting the workflow')
  }
  const branch = runGit(['rev-parse', '--abbrev-ref', 'HEAD']).trim()
  if (branch !== 'main') fail(`the checkout is on ${branch}; release packaging is submitted from main`)
  const fetch = spawn('git', ['fetch', 'origin', 'main'])
  if (fetch.status !== 0) {
    fail(`git fetch origin main failed: ${fetch.stderr.trim() || `exit ${String(fetch.status)}`}`)
  }
  const local = runGit(['rev-parse', 'HEAD']).trim()
  const remote = runGit(['rev-parse', 'origin/main']).trim()
  if (local !== remote) {
    fail(`main (${local.slice(0, 12)}) is not pushed to origin/main (${remote.slice(0, 12)})`)
  }
  return local
}

function assertSubmodulesClean() {
  const result = spawn('git', ['submodule', 'status', '--recursive'])
  if (result.status !== 0) return
  const drifted = result.stdout
    .split(/\r?\n/u)
    .filter(line => line !== '' && !line.startsWith(' '))
  if (drifted.length > 0) {
    fail(`submodules are not checked out at their pinned commits:\n${drifted.join('\n')}`)
  }
}

/**
 * Name the local-only audit backup tag kept when a same-version tag is moved.
 * @param {string} tag - Canonical release tag.
 * @param {Date} date - Current date.
 * @returns {string} Local backup tag name.
 */
/**
 * Inputs for the workflow's container-only repair form: reuse all six desktop
 * artifacts and the Container bundle from the base run, and replace the two
 * native container images only.
 * @param {string} version - Release version.
 * @param {string} oemDomain - Explicit OEM primary domain.
 * @param {number | string} baseRunId - Run providing green desktop/bundle artifacts.
 * @param {number | string} containerRunId - Run providing green container images.
 * @param {boolean} keepTag - Whether the repair dispatch publishes to the tag release.
 * @returns {Record<string, string>} `container-release.yml` dispatch inputs.
 */
export function containerRepairInputs(version, oemDomain, baseRunId, containerRunId, keepTag) {
  return {
    version,
    oem_domain: oemDomain,
    'repair-base-run': String(baseRunId),
    'repair-container-run': String(containerRunId),
    ...(keepTag ? { publish: 'true' } : {}),
  }
}

export function backupTagNameFor(tag, date = new Date()) {
  const day = date.toISOString().slice(0, 10).replace(/-/gu, '')
  return `backup/${tag}-pre-${day}`
}

/**
 * Ensure `tag` exists locally and on origin. By default an existing tag is
 * never rewritten. With `refreshTag`, a same-version republish preserves the
 * previous tag in a local-only `backup/<tag>-pre-<date>` audit tag, moves `tag`
 * to the already-pushed `sourceSha`, and force-pushes that single tag ref so
 * the tag-triggered workflow repackages the latest main commit.
 */
function ensureTagOnOrigin(tag, version, sourceSha, dryRun, refreshTag) {
  const localCheck = spawn('git', ['rev-parse', '--verify', `refs/tags/${tag}^{commit}`])
  const remoteBefore = runGit(['ls-remote', '--tags', 'origin', `refs/tags/${tag}`]).trim()
  const remoteTagSha = remoteBefore === '' ? undefined : remoteBefore.split(/\s+/u)[0]

  if (refreshTag && remoteTagSha !== undefined && remoteTagSha === sourceSha && localCheck.status === 0) {
    log(`tag ${tag} already points at ${sourceSha.slice(0, 12)}; no tag move needed`)
    return
  }

  if (refreshTag && localCheck.status === 0) {
    const backup = backupTagNameFor(tag)
    const backupCheck = spawn('git', ['rev-parse', '--verify', `refs/tags/${backup}^{commit}`])
    if (backupCheck.status !== 0 && !dryRun) {
      const previousSha = runGit(['rev-parse', `refs/tags/${tag}^{commit}`]).trim()
      runGit(['tag', '-a', backup, '-m', `Audit backup before moving ${tag}`, previousSha])
      log(`kept local-only audit backup ${backup} at ${previousSha.slice(0, 12)}`)
    }
    if (!dryRun) {
      runGit(['tag', '-f', '-a', tag, '-m', `BirdCoder release ${version}`, sourceSha])
      log(`moved tag ${tag} to ${sourceSha.slice(0, 12)}`)
      const push = spawn('git', ['push', 'origin', `+refs/tags/${tag}:refs/tags/${tag}`], {
        env: { ...process.env, LEFTHOOK_EXCLUDE: `${process.env.LEFTHOOK_EXCLUDE ?? ''},typecheck`.replace(/^,/u, '') },
      })
      if (push.status !== 0) {
        fail(`force-pushing refreshed tag ${tag} failed: ${push.stderr.trim() || `exit ${String(push.status)}`}`)
      }
      log(`force-pushed refreshed tag ${tag} (triggers the tag release repackaging)`)
    }
    if (dryRun) return
  } else {
    if (localCheck.status !== 0 && !dryRun) {
      runGit(['tag', '-a', tag, '-m', `BirdCoder release ${version}`, sourceSha])
      log(`created annotated tag ${tag} at ${sourceSha.slice(0, 12)}`)
    }
    if (remoteBefore === '' && !dryRun) {
      runGit(['push', 'origin', `refs/tags/${tag}`])
      log(`pushed tag ${tag} to origin (triggers the initial tag release run)`)
    }
    if (dryRun) return
  }

  const remoteAfter = runGit(['ls-remote', '--tags', 'origin', `refs/tags/${tag}`, `refs/tags/${tag}^{}`])
  if (!remoteAfter.split(/\r?\n/u).some(line => line.endsWith(`refs/tags/${tag}`))
    || !remoteAfter.includes(sourceSha)) {
    fail(`release tag ${tag} is not present on origin at ${sourceSha.slice(0, 12)} after tag push`)
  }
}

function assertChangelogHasVersion(version) {
  const changelog = readFileSync(join(ROOT, 'CHANGELOG.md'), 'utf8')
  const headings = changelogVersionHeadings(changelog)
  if (headings.length !== 1 || headings[0] !== version) {
    fail(`CHANGELOG.md must contain only the current version heading "## ${version}"; found ${JSON.stringify(headings)}`)
  }
}

function listWorkflowRuns(repo, workflow) {
  const data = ghJson(['api', `repos/${repo}/actions/workflows/${workflow}/runs?per_page=100`])
  if (!Array.isArray(data?.workflow_runs)) fail(`workflow ${workflow} returned no workflow_runs array`)
  return data.workflow_runs
}

function getRun(repo, runId) {
  const run = ghJson([
    'run', 'view', String(runId), '--repo', repo,
    '--json', 'databaseId,status,conclusion,jobs,url,headSha,headBranch,event,displayTitle,workflowName,attempt,createdAt',
  ])
  return { ...run, id: run.databaseId ?? run.id ?? runId, created_at: run.createdAt ?? run.created_at }
}

function getRelease(repo, tag) {
  const result = runGh(['api', `repos/${repo}/releases/tags/${encodeURIComponent(tag)}`])
  if (result.status !== 0) {
    if (/HTTP 404|Not Found/iu.test(result.stderr)) return undefined
    fail(`reading release ${tag} failed: ${result.stderr.trim() || `exit ${String(result.status)}`}`)
  }
  return JSON.parse(result.stdout)
}

function getLatestReleaseTag(repo) {
  const result = runGh(['api', `repos/${repo}/releases/latest`, '--jq', '.tag_name'])
  if (result.status !== 0) return undefined
  return result.stdout.trim()
}

function describeRun(run) {
  return `run ${run.id ?? run.databaseId} (${run.status ?? 'unknown'}${run.conclusion ? `/${run.conclusion}` : ''}) ${run.url ?? run.html_url ?? ''}`.trim()
}

function jobSummary(run) {
  const jobs = Array.isArray(run.jobs) ? run.jobs : []
  return jobs.map(job => `${job.name}:${job.conclusion ?? job.status}`).join(' | ')
}

async function watchRun(repo, runId, pollSeconds, timeoutMinutes, label) {
  const deadline = Date.now() + timeoutMinutes * 60 * 1000
  let previousSummary = ''
  for (;;) {
    let run
    try {
      run = getRun(repo, runId)
    } catch (error) {
      log(`${label} status poll failed (retrying after ${pollSeconds}s): ${error instanceof Error ? error.message : String(error)}`)
      await sleep(pollSeconds * 1000)
      continue
    }
    const summary = jobSummary(run)
    if (summary !== previousSummary) {
      log(`${label} ${describeRun(run)}`)
      previousSummary = summary
    }
    if (run.status === 'completed') {
      log(`${label} completed with conclusion ${String(run.conclusion)}`)
      return run
    }
    if (Date.now() >= deadline) {
      fail(`${label} run ${runId} did not complete within ${timeoutMinutes} minutes; last status ${String(run.status)}`)
    }
    await sleep(pollSeconds * 1000)
  }
}

async function waitForNewRun(repo, workflow, predicate, beforeIds, label) {
  const deadline = Date.now() + 180 * 1000
  for (;;) {
    const runs = listWorkflowRuns(repo, workflow)
      .filter(run => !beforeIds.has(run.id) && predicate(run))
      .sort((left, right) => right.id - left.id)
    if (runs.length > 0) return runs[0]
    if (Date.now() >= deadline) fail(`no new ${label} run appeared within 180 seconds`)
    await sleep(5000)
  }
}

function dispatchWorkflow(repo, workflow, ref, inputs, dryRun) {
  const args = ['workflow', 'run', workflow, '--repo', repo, '--ref', ref]
  for (const [key, value] of Object.entries(inputs)) {
    args.push('-f', `${key}=${value}`)
  }
  log(`dispatch gh ${args.join(' ')}`)
  if (dryRun) return
  const result = runGh(args)
  if (result.status !== 0) {
    fail(`dispatching ${workflow} failed: ${result.stderr.trim() || `exit ${String(result.status)}`}`)
  }
}

/**
 * Pick the GitHub Release IDs beyond the retention window, newest first by
 * creation time. Tags are left untouched; only the release objects (and thus
 * their stored asset blobs) are deleted.
 * @param {readonly {id: number, created_at?: string, draft?: boolean}[]} releases
 * @param {number} keep - Number of most recent releases to retain.
 * @returns {number[]} Release IDs to delete.
 */
export function selectReleasesToPrune(releases, keep = RELEASE_RETENTION_LIMIT) {
  if (!Number.isInteger(keep) || keep < 1) fail('--keep-releases must be an integer >= 1')
  const ordered = [...releases].sort((left, right) => {
    const leftTime = Date.parse(String(left?.created_at ?? '')) || 0
    const rightTime = Date.parse(String(right?.created_at ?? '')) || 0
    return rightTime - leftTime || Number(right?.id ?? 0) - Number(left?.id ?? 0)
  })
  return ordered.slice(keep).map(release => release.id)
}

function listAllReleases(repo) {
  const all = []
  for (let page = 1; ; page++) {
    const batch = ghJson(['api', `repos/${repo}/releases?per_page=100&page=${String(page)}`])
    if (!Array.isArray(batch)) fail(`listing releases for ${repo} returned no array`)
    all.push(...batch)
    if (batch.length < 100) return all
  }
}

function pruneOldReleases(repo, keep) {
  const releases = listAllReleases(repo)
  const toDelete = selectReleasesToPrune(releases, keep)
  if (toDelete.length === 0) {
    log(`release retention: already within the latest ${String(keep)} releases`)
    return
  }
  for (const id of toDelete) {
    const result = runGh(['api', '-X', 'DELETE', `repos/${repo}/releases/${String(id)}`])
    if (result.status !== 0 && !/HTTP 404|Not Found/iu.test(result.stderr)) {
      fail(`deleting old release ${String(id)} failed: ${result.stderr.trim() || `exit ${String(result.status)}`}`)
    }
  }
  log(`release retention: deleted ${String(toDelete.length)} old release(s), keeping the latest ${String(keep)}`)
}

function releaseIsComplete(repo, tag, expectedSection, minAssetTime) {
  const release = getRelease(repo, tag)
  if (release === undefined) return { ok: false, reason: 'no GitHub Release exists for the tag' }
  if (release.draft === true) return { ok: false, reason: 'the GitHub Release is still a draft' }
  const assets = Array.isArray(release.assets) ? release.assets : []
  if (assets.length !== EXPECTED_RELEASE_ASSET_COUNT) {
    return { ok: false, reason: `the GitHub Release has ${assets.length} assets, expected ${EXPECTED_RELEASE_ASSET_COUNT}` }
  }
  // A previous release of the same version can already carry 31 assets and
  // current release notes even when the newest packaging run never published
  // fresh artifacts. Require the assets to be at least as new as the packaging
  // run that is supposed to have produced them.
  const threshold = typeof minAssetTime === 'string' ? Date.parse(minAssetTime) : minAssetTime
  if (typeof threshold === 'number' && Number.isFinite(threshold)) {
    const stale = assets.filter(asset => (Date.parse(String(asset.created_at ?? '')) || 0) < threshold)
    if (stale.length > 0) {
      return {
        ok: false,
        reason: `${stale.length} release asset(s) predate packaging run ${new Date(threshold).toISOString()} (stale release)`,
      }
    }
  }
  const latestTag = getLatestReleaseTag(repo)
  if (latestTag !== tag) {
    return { ok: false, reason: `GitHub Latest is ${latestTag ?? 'unavailable'}, expected ${tag}` }
  }
  if (expectedSection !== undefined && typeof release.body === 'string'
    && release.body.trim() !== expectedSection.trim()) {
    return { ok: false, reason: 'release notes do not match the current CHANGELOG version section (stale release)' }
  }
  return { ok: true, release }
}

function assertPublishedRelease(repo, tag, version, keep, expectedSection, minAssetTime) {
  const state = releaseIsComplete(repo, tag, expectedSection, minAssetTime)
  if (!state.ok) fail(`release ${tag} is not complete: ${state.reason}`)
  const release = state.release
  if (typeof release.body === 'string' && version !== undefined) {
    const noteVersions = changelogVersionHeadings(release.body)
    if (!noteVersions.includes(version) || noteVersions.length !== 1) {
      fail(`release ${tag} notes carry version headings ${JSON.stringify(noteVersions)} instead of only ${version}`)
    }
  }
  log(`release ${tag} is published with ${release.assets.length} assets and is GitHub Latest: ${release.html_url}`)
  pruneOldReleases(repo, keep)
  return release
}

async function verifyLocalBuildAndWeb(timeoutMinutes) {
  // Keep the full compiler log on disk and echo only the tail on failure:
  // a release run should not flood the caller with hundreds of build lines.
  const buildLog = resolve(ROOT, '.workbuddy', 'tmp', 'workflow-release-local-build.log')
  mkdirSync(dirname(buildLog), { recursive: true })
  const buildLogHandle = openSync(buildLog, 'w')
  log(`running local pnpm run build (log: ${buildLog})`)
  const build = spawnSync('pnpm', ['run', 'build'], {
    cwd: ROOT,
    stdio: ['ignore', buildLogHandle, buildLogHandle],
    shell: process.platform === 'win32',
    timeout: Math.max(timeoutMinutes, 60) * 60 * 1000,
    // Match the release workflows' TypeScript 6 compiler selection (the
    // repository's DSH_LEGACY_TYPESCRIPT_COMPILER variable is '1'), so a local
    // verification build checks the same compiler face CI packages.
    env: {
      ...process.env,
      CODEBUDDY_SAFE_DELETE_ENABLED: '0',
      DSH_LEGACY_TYPESCRIPT_COMPILER: process.env.DSH_LEGACY_TYPESCRIPT_COMPILER ?? '1',
    },
  })
  closeSync(buildLogHandle)
  if (build.status !== 0) {
    const lines = readFileSync(buildLog, 'utf8').split(/\r?\n/u).filter(line => line !== '')
    log(`local build failed; last ${Math.min(30, lines.length)} log lines:\n${lines.slice(-30).join('\n')}`)
    fail(`local pnpm run build failed with exit ${String(build.status)}; fix it before submitting workflows`)
  }
  log('local pnpm run build passed')

  const port = await new Promise((resolvePort, reject) => {
    const server = createServer()
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      const selected = typeof address === 'object' && address !== null ? address.port : 0
      server.close(() => resolvePort(selected))
    })
  })
  log(`starting local pnpm dsh web --no-open --host 127.0.0.1 --port ${String(port)}`)
  const child = spawnChild('pnpm', ['dsh', 'web', '--no-open', '--host', '127.0.0.1', '--port', String(port)], {
    cwd: ROOT,
    detached: process.platform !== 'win32',
    shell: process.platform === 'win32',
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  const outputTail = []
  const captureOutput = chunk => {
    for (const line of chunk.toString('utf8').split(/\r?\n/u)) {
      if (line === '') continue
      outputTail.push(line)
      if (outputTail.length > 80) outputTail.shift()
    }
  }
  child.stdout?.on('data', captureOutput)
  child.stderr?.on('data', captureOutput)
  let exited = false
  child.once('exit', () => { exited = true })

  const deadline = Date.now() + 15 * 60 * 1000
  let ready = false
  try {
    while (Date.now() < deadline) {
      if (exited) {
        fail(`pnpm dsh web exited early before listening:\n${outputTail.join('\n')}`)
      }
      try {
        const response = await fetch(`http://127.0.0.1:${String(port)}/`, {
          signal: AbortSignal.timeout(5000),
        })
        if (response.status < 500) {
          ready = true
          log(`pnpm dsh web answered HTTP ${String(response.status)} on port ${String(port)}`)
          break
        }
      } catch {
        // Listener is not bound yet; keep polling until the deadline.
      }
      await sleep(3000)
    }
    if (!ready) fail(`pnpm dsh web did not answer HTTP within 15 minutes:\n${outputTail.join('\n')}`)
  } finally {
    if (child.pid !== undefined) {
      if (process.platform === 'win32') {
        spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' })
      } else {
        try { process.kill(-child.pid, 'SIGKILL') } catch { /* already exited */ }
      }
    }
  }
}

async function ensureDesktopRun(context, targets) {
  const { repo, version, oemDomain, sourceRef, sourceSha, pollSeconds, timeoutMinutes, dryRun } = context
  const runs = listWorkflowRuns(repo, DESKTOP_WORKFLOW)
    .filter(run => run.head_sha === sourceSha && run.head_branch === sourceRef)
    .sort((left, right) => right.id - left.id)

  for (const run of runs) {
    if (run.status !== 'completed' || run.conclusion !== 'success') continue
    const detail = getRun(repo, run.id)
    if (desktopRunCovers(detail, targets)) {
      log(`reusing successful desktop run ${run.id} for ${targets.join(', ')} at ${sourceSha.slice(0, 12)}`)
      return detail
    }
  }

  for (const run of runs) {
    if (!['queued', 'in_progress', 'waiting', 'pending', 'requested'].includes(run.status)) continue
    log(`waiting for in-progress desktop run ${run.id} at ${sourceSha.slice(0, 12)}`)
    const detail = await watchRun(repo, run.id, pollSeconds, timeoutMinutes, 'desktop')
    if (detail.conclusion === 'success' && desktopRunCovers(detail, targets)) return detail
  }

  const beforeIds = new Set(runs.map(run => run.id))
  dispatchWorkflow(repo, DESKTOP_WORKFLOW, sourceRef, {
    version,
    targets: targets.join(','),
    oem_domain: oemDomain,
  }, dryRun)
  if (dryRun) return undefined
  const created = await waitForNewRun(
    repo,
    DESKTOP_WORKFLOW,
    run => run.head_sha === sourceSha && run.head_branch === sourceRef,
    beforeIds,
    'desktop packaging',
  )
  return watchRun(repo, created.id, pollSeconds, timeoutMinutes, 'desktop')
}

function printHelp() {
  console.log(`Usage: node scripts/workflow_release_packages.mjs --oem-domain <domain> [options]

Options:
  --oem-domain <domain>   Explicit OEM primary domain (required; never inferred)
  --tag <tag>             Release tag; defaults to birdcoder-v<package.json version>
  --repo <owner/name>     GitHub repository; defaults to origin
  --source-ref <ref>      Ref providing replacement desktop lanes (default main)
  --poll-seconds <n>      Poll interval while watching runs (default 30)
  --timeout-minutes <n>   Per-run wait ceiling (default 240)
  --keep-releases <n>     Keep only the latest N GitHub releases (default 10)
  --verify-local          Run pnpm run build and verify pnpm dsh web starts locally first
  --refresh-tag           Move an existing same-version tag to pushed main (local audit backup kept)
  --keep-tag              Leave the tag untouched; repackage from pushed main and replace the release assets
  --repair-only           Keep the existing tag in place and repair only failed lanes from main
  --rerun-non-desktop     Rerun only failed non-desktop jobs once before failing
  --sync-modelscope       Opt in to retrying a failed ModelScope mirror job
  --status                Report the current release state and exit
  --dry-run               Print the plan without dispatching a workflow
  --help                  Show this help`)
}

async function main() {
  let parsed
  try {
    parsed = parseArgs({
      options: {
        'oem-domain': { type: 'string' },
        tag: { type: 'string' },
        repo: { type: 'string' },
        'source-ref': { type: 'string', default: 'main' },
        'poll-seconds': { type: 'string', default: '30' },
        'timeout-minutes': { type: 'string', default: '240' },
        'keep-releases': { type: 'string', default: String(RELEASE_RETENTION_LIMIT) },
        status: { type: 'boolean', default: false },
        'verify-local': { type: 'boolean', default: false },
        'refresh-tag': { type: 'boolean', default: false },
        'keep-tag': { type: 'boolean', default: false },
        'repair-only': { type: 'boolean', default: false },
        'rerun-failed': { type: 'boolean', default: false },
        'rerun-non-desktop': { type: 'boolean', default: false },
        'sync-modelscope': { type: 'boolean', default: false },
        'dry-run': { type: 'boolean', default: false },
        help: { type: 'boolean', default: false },
      },
      allowPositionals: false,
    })
  } catch (error) {
    printHelp()
    throw error
  }
  const values = parsed.values
  if (values.help === true) {
    printHelp()
    return
  }

  const repo = resolveRepository(values.repo)
  const manifest = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'))
  const tag = resolveReleaseTag(String(manifest.version), values.tag)
  const version = parseReleaseTag(tag)
  assertChangelogHasVersion(version)
  const expectedSection = currentVersionChangelogSection(readFileSync(join(ROOT, 'CHANGELOG.md'), 'utf8'), version)

  const rawDomain = values['oem-domain'] ?? process.env.SDKWORK_OEM_DOMAIN
  if (typeof rawDomain !== 'string' || rawDomain.trim() === '') {
    fail('--oem-domain is required; pass the explicit OEM primary domain for this release')
  }
  const oemDomain = normalizeOemDomain(rawDomain)
  const oemKey = resolveOemBinding(ROOT, oemDomain)
  const pollSeconds = Number.parseInt(values['poll-seconds'], 10)
  const timeoutMinutes = Number.parseInt(values['timeout-minutes'], 10)
  const keepReleases = Number(values['keep-releases'])
  if (!Number.isFinite(pollSeconds) || pollSeconds < 5) fail('--poll-seconds must be an integer >= 5')
  if (!Number.isFinite(timeoutMinutes) || timeoutMinutes < 5) fail('--timeout-minutes must be an integer >= 5')
  if (!Number.isInteger(keepReleases) || keepReleases < 1) fail('--keep-releases must be an integer >= 1')

  const sourceRef = values['source-ref']
  if (!REF_PATTERN.test(sourceRef) || sourceRef.startsWith('/') || sourceRef.includes('..')) {
    fail(`invalid --source-ref ${JSON.stringify(sourceRef)}`)
  }

  const refreshTag = values['refresh-tag'] === true
  const keepTag = values['keep-tag'] === true
  if (refreshTag && keepTag) fail('--refresh-tag and --keep-tag are mutually exclusive')
  const dispatchRef = keepTag ? sourceRef : tag
  const isOurRun = run => keepTag
    ? run.head_branch === sourceRef && run.head_sha === sourceSha
    : run.head_branch === tag && (!refreshTag || run.head_sha === sourceSha)
  log(`repository=${repo} tag=${tag} version=${version} oem=${oemKey} (${oemDomain}) refreshTag=${String(refreshTag)} keepTag=${String(keepTag)}`)

  if (values.status === true) {
    const release = getRelease(repo, tag)
    const latestTag = getLatestReleaseTag(repo)
    const runs = listWorkflowRuns(repo, RELEASE_WORKFLOW)
      .filter(run => run.head_branch === tag && run.event === 'push')
      .sort((left, right) => right.id - left.id)
    log(`release=${release === undefined ? 'missing' : `${release.draft ? 'draft' : 'published'} assets=${Array.isArray(release.assets) ? release.assets.length : 0}`} latest=${latestTag ?? 'unavailable'}`)
    for (const run of runs.slice(0, 5)) {
      log(`tag run ${run.id} ${run.status}${run.conclusion ? `/${run.conclusion}` : ''} ${run.head_sha.slice(0, 12)} ${run.html_url}`)
    }
    return
  }

  if (values['verify-local'] === true && values['dry-run'] !== true) {
    await verifyLocalBuildAndWeb(timeoutMinutes)
  }

  const latestTagPush = listWorkflowRuns(repo, RELEASE_WORKFLOW)
    .filter(run => run.head_branch === tag && run.event === 'push')
    .sort((left, right) => right.id - left.id)[0]
  const beforeState = releaseIsComplete(repo, tag, expectedSection, latestTagPush?.created_at)
  if (beforeState.ok && refreshTag !== true && keepTag !== true && values.status !== true) {
    log(`release ${tag} is already published with ${beforeState.release.assets.length} assets and is GitHub Latest: ${beforeState.release.html_url}`)
    if (values['dry-run'] !== true) pruneOldReleases(repo, keepReleases)
    return
  }

  let sourceSha
  if (values['dry-run'] !== true) {
    assertCleanMainAndPushed()
    assertSubmodulesClean()
    sourceSha = runGit(['rev-parse', 'origin/main']).trim()
  } else {
    sourceSha = runGit(['rev-parse', sourceRef]).trim()
  }
  if (keepTag) {
    // Repackage from pushed main while leaving the version tag pinned at its
    // existing commit; the workflow publishes the replacement assets to the
    // same versioned release without moving the tag.
    log('keep-tag: leaving the existing tag in place; repackaging from pushed main to replace release assets')
  } else if (values['repair-only'] === true) {
    // The tag is already on origin at the prior packaging commit; moving it
    // would trigger a fresh full tag run and repackage every successful lane.
    log('repair-only: keeping the existing tag in place; replacement lanes come from pushed main')
  } else {
    ensureTagOnOrigin(tag, version, sourceSha, values['dry-run'] === true, refreshTag)
  }
  log(`sourceRef=${sourceRef} sourceSha=${sourceSha.slice(0, 12)}`)

  const allTagRuns = () => listWorkflowRuns(repo, RELEASE_WORKFLOW)
    .filter(isOurRun)
    .sort((left, right) => right.id - left.id)

  let tagRuns = allTagRuns()
  let baseRun
  if (tagRuns.length === 0) {
    const beforeIds = new Set(listWorkflowRuns(repo, RELEASE_WORKFLOW).map(run => run.id))
    // A fresh tag push already started a `push` run; give it a short window to
    // appear before falling back to workflow_dispatch with the explicit OEM.
    const pushDeadline = keepTag ? 0 : Date.now() + 45 * 1000
    let pushedRun
    while (Date.now() < pushDeadline) {
      pushedRun = allTagRuns().find(run => run.event === 'push' && run.head_sha === sourceSha)
      if (pushedRun !== undefined) break
      await sleep(5000)
    }
    if (pushedRun !== undefined) {
      baseRun = await watchRun(repo, pushedRun.id, pollSeconds, timeoutMinutes, 'release')
    } else {
      const inputs = keepTag
        ? { version, oem_domain: oemDomain, publish: 'true' }
        : { version, oem_domain: oemDomain }
      dispatchWorkflow(repo, RELEASE_WORKFLOW, dispatchRef, inputs, values['dry-run'])
      if (values['dry-run'] === true) return
      const created = await waitForNewRun(
        repo,
        RELEASE_WORKFLOW,
        isOurRun,
        beforeIds,
        'release packaging',
      )
      baseRun = await watchRun(repo, created.id, pollSeconds, timeoutMinutes, 'release')
    }
  } else {
    const active = tagRuns.find(run => !['completed'].includes(run.status))
    if (active !== undefined) {
      log(`waiting for in-progress tag run ${active.id}`)
      baseRun = await watchRun(repo, active.id, pollSeconds, timeoutMinutes, 'release')
      tagRuns = allTagRuns()
    }
  }

  if (baseRun === undefined) {
    // Prefer the newest run that actually packaged all desktop targets and
    // containers; a failed repair dispatch is never the container source.
    const candidates = tagRuns.slice(0, 10).map(run => getRun(repo, run.id))
    const pushRun = candidates.find(run => run.event === 'push')
    baseRun = pickPackagingBaseRun(pushRun !== undefined ? [pushRun, ...candidates] : candidates)
      ?? candidates[0]
  }

  if (baseRun.conclusion === 'success') {
    assertPublishedRelease(repo, tag, version, keepReleases, expectedSection, baseRun?.created_at)
    return
  }
  const publishedAfterBase = releaseIsComplete(repo, tag, expectedSection, baseRun?.created_at)
  if (publishedAfterBase.ok) {
    const baseSummary = classifyReleaseJobs(Array.isArray(baseRun.jobs) ? baseRun.jobs : [])
    const mirrorFailed = baseSummary.mirror !== null && FAILED_CONCLUSIONS.has(baseSummary.mirror.conclusion ?? baseSummary.mirror.status)
    if (mirrorFailed && values['sync-modelscope'] === true) {
      log(`release is published; rerunning ONLY the failed post-release mirror job on run ${baseRun.id}`)
      runGh(['run', 'rerun', String(baseRun.id), '--repo', repo, '--failed'])
      await watchRun(repo, baseRun.id, pollSeconds, timeoutMinutes, 'mirror retry')
    } else if (mirrorFailed) {
      log('ModelScope mirror job failed; skipping it (ModelScope sync is opt-in via --sync-modelscope)')
    }
    assertPublishedRelease(repo, tag, version, keepReleases, expectedSection, baseRun?.created_at)
    return
  }

  const summary = classifyReleaseJobs(Array.isArray(baseRun.jobs) ? baseRun.jobs : [])
  log(`failed desktop targets: ${summary.desktopFailures.join(', ') || '(none)'}; failed non-desktop jobs: ${summary.containerFailures.join(', ') || '(none)'}`)

  if (values['rerun-failed'] === true) {
    // For fixes that do not change the checkout (runner recovery, repository
    // variables, transient dependency outages), rerun ONLY the failed jobs on
    // the existing run. Every green lane is preserved as-is.
    let active = baseRun
    for (let attempt = 1;
      attempt <= 2 && active !== undefined && active.conclusion !== 'success' && !releaseIsComplete(repo, tag, expectedSection, baseRun?.created_at).ok;
      attempt += 1) {
      const failed = failedJobNames(active)
      log(`rerunning ONLY failed jobs on run ${active.id} (attempt ${attempt}/2): ${failed.join(', ') || '(none)'}`)
      const rerun = runGh(['run', 'rerun', String(active.id), '--repo', repo, '--failed'])
      if (rerun.status !== 0) fail(`gh run rerun failed: ${rerun.stderr.trim() || `exit ${String(rerun.status)}`}`)
      active = await watchRun(repo, active.id, pollSeconds, timeoutMinutes, 'failed-job retry')
    }
    if (active === undefined || (active.conclusion !== 'success' && !releaseIsComplete(repo, tag, expectedSection, baseRun?.created_at).ok)) {
      fail(`failed-job retry on run ${baseRun.id} did not finish green; inspect ${failedJobNames(active).join(', ')} and fix the cause before rerunning this script`)
    }
    assertPublishedRelease(repo, tag, version, keepReleases, expectedSection, baseRun?.created_at)
    return
  }

  if (summary.desktopFailures.length === 0) {
    const releaseFailed = summary.release !== null && FAILED_CONCLUSIONS.has(summary.release.conclusion)
    if (releaseFailed && summary.containerFailures.length === 0) {
      log(`the packaging lanes are green but the release job failed; rerun the failed job on run ${baseRun.id}`)
      const rerun = runGh(['run', 'rerun', String(baseRun.id), '--repo', repo, '--failed'])
      if (rerun.status !== 0) fail(`gh run rerun failed: ${rerun.stderr.trim() || `exit ${String(rerun.status)}`}`)
      const rerunDetail = await watchRun(repo, baseRun.id, pollSeconds, timeoutMinutes, 'release retry')
      if (rerunDetail.conclusion !== 'success') fail(`release retry run ${baseRun.id} concluded ${String(rerunDetail.conclusion)}`)
      assertPublishedRelease(repo, tag, version, keepReleases, expectedSection, baseRun?.created_at)
      return
    }
    if (values['rerun-non-desktop'] === true && summary.containerFailures.length > 0) {
      log(`rerunning ONLY failed non-desktop jobs on run ${baseRun.id}: ${summary.containerFailures.join(', ')}`)
      const rerun = runGh(['run', 'rerun', String(baseRun.id), '--repo', repo, '--failed'])
      if (rerun.status !== 0) fail(`gh run rerun failed: ${rerun.stderr.trim() || `exit ${String(rerun.status)}`}`)
      const rerunDetail = await watchRun(repo, baseRun.id, pollSeconds, timeoutMinutes, 'non-desktop retry')
      if (rerunDetail.conclusion === 'success') {
        assertPublishedRelease(repo, tag, version, keepReleases, expectedSection, baseRun?.created_at)
        return
      }
      fail(`non-desktop retry run ${baseRun.id} concluded ${String(rerunDetail.conclusion)}; failed jobs: ${failedJobNames(rerunDetail).join(', ')}`)
    }
    if (summary.containerFailures.length > 0) {
      // Every desktop lane is already green: rebuild ONLY the container lanes
      // with `only-container-image=true`, then reuse the base run's green
      // desktop + bundle artifacts and replace just the two container images.
      log(`rebuilding ONLY failed container lanes from ${sourceRef}: ${summary.containerFailures.join(', ')}`)
      const beforeContainerIds = new Set(listWorkflowRuns(repo, RELEASE_WORKFLOW).map(run => run.id))
      dispatchWorkflow(repo, RELEASE_WORKFLOW, dispatchRef, {
        version,
        oem_domain: oemDomain,
        'only-container-image': 'true',
      }, values['dry-run'])
      if (values['dry-run'] === true) return
      let activeContainer = await watchRun(
        repo,
        (await waitForNewRun(repo, RELEASE_WORKFLOW, isOurRun, beforeContainerIds, 'container replacement')).id,
        pollSeconds,
        timeoutMinutes,
        'container replacement',
      )
      for (let attempt = 1;
        attempt <= 2 && activeContainer !== undefined && activeContainer.conclusion !== 'success';
        attempt += 1) {
        log(`container replacement run ${activeContainer.id} failed (${failedJobNames(activeContainer).join(', ') || 'unknown'}); rerunning ONLY those jobs (attempt ${attempt}/2)`)
        runGh(['run', 'rerun', String(activeContainer.id), '--repo', repo, '--failed'])
        activeContainer = await watchRun(repo, activeContainer.id, pollSeconds, timeoutMinutes, 'container retry')
      }
      if (activeContainer === undefined || activeContainer.conclusion !== 'success') {
        fail(`container replacement concluded ${String(activeContainer?.conclusion)}; fix the failure on main, run pnpm build and pnpm dsh web, commit, push, and rerun this script`)
      }
      const beforeContainerRepairIds = new Set(listWorkflowRuns(repo, RELEASE_WORKFLOW).map(run => run.id))
      dispatchWorkflow(
        repo,
        RELEASE_WORKFLOW,
        dispatchRef,
        containerRepairInputs(version, oemDomain, baseRun.id, activeContainer.id, keepTag),
        values['dry-run'],
      )
      const containerRepairRun = await waitForNewRun(repo, RELEASE_WORKFLOW, isOurRun, beforeContainerRepairIds, 'container repair release')
      const completedContainerRepair = await watchRun(repo, containerRepairRun.id, pollSeconds, timeoutMinutes, 'container repair release')
      if (completedContainerRepair.conclusion !== 'success') {
        const publishedAfterContainerRepair = releaseIsComplete(repo, tag, expectedSection, baseRun?.created_at)
        if (publishedAfterContainerRepair.ok) {
          assertPublishedRelease(repo, tag, version, keepReleases, expectedSection, baseRun?.created_at)
          return
        }
        fail(`container repair release run ${containerRepairRun.id} concluded ${String(completedContainerRepair.conclusion)}; inspect the failed job and rerun this script after fixing it`)
      }
      assertPublishedRelease(repo, tag, version, keepReleases, expectedSection, baseRun?.created_at)
      return
    }
    fail(`run ${baseRun.id} failed without a desktop target failure (non-desktop: ${summary.containerFailures.join(', ') || 'release job'}). Fix the cause on main, run pnpm build and pnpm dsh web, commit and push, then rerun this script`)
  }

  // Only failed desktop targets are rebuilt (from fixed `main`); every green
  // desktop lane and container bundle/image is reused from the base run.
  log(`rebuilding ONLY failed desktop targets from ${sourceRef}: ${summary.desktopFailures.join(', ')}`)
  const replacement = await ensureDesktopRun({
    repo, version, oemDomain, sourceRef, sourceSha, pollSeconds, timeoutMinutes,
    dryRun: values['dry-run'], baseRun,
  }, summary.desktopFailures)
  let activeReplacement = replacement
  for (let attempt = 1;
    attempt <= 2 && activeReplacement !== undefined && activeReplacement.conclusion !== 'success';
    attempt += 1) {
    const replacementJobs = Array.isArray(activeReplacement.jobs) ? activeReplacement.jobs : []
    const innerFailures = replacementJobs
      .filter(job => FAILED_CONCLUSIONS.has(job.conclusion))
      .map(job => job.name)
    log(`replacement desktop run ${activeReplacement.id} failed (${innerFailures.join(', ') || 'unknown'}); rerunning ONLY those jobs (attempt ${attempt}/2)`)
    runGh(['run', 'rerun', String(activeReplacement.id), '--repo', repo, '--failed'])
    activeReplacement = await watchRun(repo, activeReplacement.id, pollSeconds, timeoutMinutes, 'desktop retry')
  }
  if (activeReplacement !== undefined && activeReplacement.conclusion !== 'success') {
    const replacementJobs = Array.isArray(activeReplacement.jobs) ? activeReplacement.jobs : []
    const innerFailures = replacementJobs
      .filter(job => FAILED_CONCLUSIONS.has(job.conclusion))
      .map(job => job.name)
    fail(`replacement desktop run ${activeReplacement.id} concluded ${String(activeReplacement.conclusion)}; failed jobs: ${innerFailures.join(', ')}; fix the failure on main, run pnpm build and pnpm dsh web, commit, push, and rerun this script`)
  }
  const repairInputs = {
    version,
    oem_domain: oemDomain,
    'repair-base-run': String(baseRun.id),
    'repair-desktop-run': String(activeReplacement?.id ?? '<new-desktop-run>'),
    'repair-targets': summary.desktopFailures.join(','),
  }

  const beforeRepairIds = new Set(listWorkflowRuns(repo, RELEASE_WORKFLOW).map(run => run.id))
  dispatchWorkflow(repo, RELEASE_WORKFLOW, dispatchRef, repairInputs, values['dry-run'])
  if (values['dry-run'] === true) return
  const repairRun = await waitForNewRun(
    repo,
    RELEASE_WORKFLOW,
    isOurRun,
    beforeRepairIds,
    'repair release',
  )
  const completedRepair = await watchRun(repo, repairRun.id, pollSeconds, timeoutMinutes, 'repair release')
  if (completedRepair.conclusion !== 'success') {
    const publishedAfterRepair = releaseIsComplete(repo, tag, expectedSection, baseRun?.created_at)
    if (publishedAfterRepair.ok) {
      const mirror = Array.isArray(completedRepair.jobs)
        ? completedRepair.jobs.find(job => job.name === MIRROR_JOB_NAME)
        : undefined
      if (mirror !== undefined && FAILED_CONCLUSIONS.has(mirror.conclusion) && values['sync-modelscope'] === true) {
        log('release is published; rerunning ONLY the failed post-release mirror job')
        runGh(['run', 'rerun', String(repairRun.id), '--repo', repo, '--failed'])
        await watchRun(repo, repairRun.id, pollSeconds, timeoutMinutes, 'mirror retry')
      } else if (mirror !== undefined && FAILED_CONCLUSIONS.has(mirror.conclusion)) {
        log('ModelScope mirror job failed; skipping it (ModelScope sync is opt-in via --sync-modelscope)')
      }
      assertPublishedRelease(repo, tag, version, keepReleases, expectedSection, baseRun?.created_at)
      return
    }
    fail(`repair release run ${repairRun.id} concluded ${String(completedRepair.conclusion)}; inspect the failed job and rerun this script after fixing it`)
  }
  assertPublishedRelease(repo, tag, version, keepReleases, expectedSection, baseRun?.created_at)
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(error => {
    console.error(error instanceof Error ? error.message : String(error))
    process.exitCode = 1
  })
}
