#!/usr/bin/env node
/**
 * Submit and track the BirdCoder GitHub release packaging workflows.
 *
 * The script resolves the release version from the latest `birdcoder-v*` tag,
 * validates the explicit OEM domain against `etc/oem/oem.catalog.json`, and
 * drives the existing GitHub Actions release path:
 *
 *   1. reuse the tag's successful packaging run and its artifacts;
 *   2. build only the failed desktop targets from the fixed source ref;
 *   3. dispatch the repair release run so the successful lanes are not rebuilt;
 *   4. verify the published GitHub Release has the exact asset set and Latest.
 *
 * Successful lanes are never rebuilt. The script is idempotent: a rerun after
 * a partial failure reuses the completed replacement run and only dispatches
 * what is still missing. All changes must be committed and pushed to main
 * before it submits a workflow.
 *
 * Usage:
 *   node scripts/workflow_release_packages.mjs --oem-domain birdcoder.com
 *   pnpm run release:workflow -- --oem-domain birdcoder.com
 *
 * Options:
 *   --oem-domain <domain>   Explicit OEM primary domain (required; never inferred)
 *   --tag <tag>             Release tag; defaults to the latest birdcoder-v* tag
 *   --repo <owner/name>     GitHub repository; defaults to origin
 *   --source-ref <ref>      Ref providing replacement desktop lanes (default main)
 *   --poll-seconds <n>      Poll interval while watching runs (default 30)
 *   --timeout-minutes <n>   Per-run wait ceiling (default 240)
 *   --status                Report the current release state and exit
 *   --dry-run               Print the plan without dispatching a workflow
 *   --help                  Show this help
 */

import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')

export const RELEASE_WORKFLOW = 'container-release.yml'
export const DESKTOP_WORKFLOW = 'desktop-release.yml'
export const RELEASE_TAG_PREFIX = 'birdcoder-v'
export const DESKTOP_TARGETS = ['mac-arm64', 'mac-x64', 'win-x64', 'win-arm64', 'linux-x64', 'linux-arm64']
export const EXPECTED_RELEASE_ASSET_COUNT = 31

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

function ghText(args) {
  const result = runGh(args)
  if (result.status !== 0) {
    fail(`gh ${args.join(' ')} failed: ${result.stderr.trim() || `exit ${String(result.status)}`}`)
  }
  return result.stdout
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

function resolveLatestTag() {
  const tags = runGit(['tag', '--list', `${RELEASE_TAG_PREFIX}*`, '--sort=-v:refname'])
    .split(/\r?\n/u)
    .map(tag => tag.trim())
    .filter(tag => tag !== '')
  if (tags.length === 0) fail(`no ${RELEASE_TAG_PREFIX}* tag exists`)
  return tags[0]
}

function assertCleanMainAndPushed() {
  const status = runGit(['status', '--porcelain'])
  if (status.trim() !== '') {
    fail('the working tree is not clean; commit every change before submitting the workflow')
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

function assertTagExists(tag) {
  const result = spawn('git', ['rev-parse', '--verify', `refs/tags/${tag}^{commit}`])
  if (result.status !== 0) fail(`release tag ${tag} does not exist locally`)
  const remote = runGit(['ls-remote', '--tags', 'origin', `refs/tags/${tag}`, `refs/tags/${tag}^{}`])
  if (!remote.split(/\r?\n/u).some(line => line.endsWith(`refs/tags/${tag}`))) {
    fail(`release tag ${tag} does not exist on origin`)
  }
  return remote
}

function assertChangelogHasVersion(version) {
  const changelog = readFileSync(join(ROOT, 'CHANGELOG.md'), 'utf8')
  if (!changelog.includes(`## ${version}`)) {
    fail(`CHANGELOG.md has no current-version heading "## ${version}"`)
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
    '--json', 'databaseId,status,conclusion,jobs,url,headSha,headBranch,event,displayTitle,workflowName,attempt',
  ])
  return { ...run, id: run.databaseId ?? run.id ?? runId }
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
    const run = getRun(repo, runId)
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

function releaseIsComplete(repo, tag) {
  const release = getRelease(repo, tag)
  if (release === undefined) return { ok: false, reason: 'no GitHub Release exists for the tag' }
  if (release.draft === true) return { ok: false, reason: 'the GitHub Release is still a draft' }
  const assets = Array.isArray(release.assets) ? release.assets : []
  if (assets.length !== EXPECTED_RELEASE_ASSET_COUNT) {
    return { ok: false, reason: `the GitHub Release has ${assets.length} assets, expected ${EXPECTED_RELEASE_ASSET_COUNT}` }
  }
  const latestTag = getLatestReleaseTag(repo)
  if (latestTag !== tag) {
    return { ok: false, reason: `GitHub Latest is ${latestTag ?? 'unavailable'}, expected ${tag}` }
  }
  return { ok: true, release }
}

function assertPublishedRelease(repo, tag) {
  const state = releaseIsComplete(repo, tag)
  if (!state.ok) fail(`release ${tag} is not complete: ${state.reason}`)
  const release = state.release
  log(`release ${tag} is published with ${release.assets.length} assets and is GitHub Latest: ${release.html_url}`)
  return release
}

async function ensureDesktopRun(context, targets) {
  const { repo, version, oemDomain, sourceRef, sourceSha, pollSeconds, timeoutMinutes, dryRun } = context
  const runs = listWorkflowRuns(repo, DESKTOP_WORKFLOW)
    .filter(run => run.head_sha === sourceSha && run.head_branch === sourceRef)
    .sort((left, right) => right.id - left.id)

  for (const run of runs) {
    if (run.status !== 'completed' || run.conclusion !== 'success') continue
    const detail = getRun(repo, run.id)
    const jobs = Array.isArray(detail.jobs) ? detail.jobs : []
    const covered = targets.every(target => jobs.some(job =>
      job.conclusion === 'success' && typeof job.name === 'string' && job.name.includes(`/ Package ${target} /`)))
    if (covered) {
      log(`reusing successful desktop run ${run.id} for ${targets.join(', ')} at ${sourceSha.slice(0, 12)}`)
      return detail
    }
  }

  for (const run of runs) {
    if (!['queued', 'in_progress', 'waiting', 'pending', 'requested'].includes(run.status)) continue
    log(`waiting for in-progress desktop run ${run.id} at ${sourceSha.slice(0, 12)}`)
    const detail = await watchRun(repo, run.id, pollSeconds, timeoutMinutes, 'desktop')
    if (detail.conclusion === 'success') {
      const jobs = Array.isArray(detail.jobs) ? detail.jobs : []
      const covered = targets.every(target => jobs.some(job =>
        job.conclusion === 'success' && typeof job.name === 'string' && job.name.includes(`/ Package ${target} /`)))
      if (covered) return detail
    }
  }

  if (sourceSha === context.baseRun.head_sha) {
    fail('the fixed source ref still points at the failed tag run commit; commit and push the fix before repairing')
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
  --tag <tag>             Release tag; defaults to the latest ${RELEASE_TAG_PREFIX}* tag
  --repo <owner/name>     GitHub repository; defaults to origin
  --source-ref <ref>      Ref providing replacement desktop lanes (default main)
  --poll-seconds <n>      Poll interval while watching runs (default 30)
  --timeout-minutes <n>   Per-run wait ceiling (default 240)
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
        status: { type: 'boolean', default: false },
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
  const tag = values.tag ?? resolveLatestTag()
  const version = parseReleaseTag(tag)
  const manifest = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'))
  if (manifest.version !== version) {
    fail(`tag ${tag} names version ${version} but package.json is ${String(manifest.version)}`)
  }
  assertChangelogHasVersion(version)

  const rawDomain = values['oem-domain'] ?? process.env.SDKWORK_OEM_DOMAIN
  if (typeof rawDomain !== 'string' || rawDomain.trim() === '') {
    fail('--oem-domain is required; pass the explicit OEM primary domain for this release')
  }
  const oemDomain = normalizeOemDomain(rawDomain)
  const oemKey = resolveOemBinding(ROOT, oemDomain)
  const pollSeconds = Number.parseInt(values['poll-seconds'], 10)
  const timeoutMinutes = Number.parseInt(values['timeout-minutes'], 10)
  if (!Number.isFinite(pollSeconds) || pollSeconds < 5) fail('--poll-seconds must be an integer >= 5')
  if (!Number.isFinite(timeoutMinutes) || timeoutMinutes < 5) fail('--timeout-minutes must be an integer >= 5')

  const sourceRef = values['source-ref']
  if (!REF_PATTERN.test(sourceRef) || sourceRef.startsWith('/') || sourceRef.includes('..')) {
    fail(`invalid --source-ref ${JSON.stringify(sourceRef)}`)
  }

  log(`repository=${repo} tag=${tag} version=${version} oem=${oemKey} (${oemDomain})`)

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

  const sourceSha = runGit(['rev-parse', sourceRef]).trim()
  if (values['dry-run'] !== true) {
    assertCleanMainAndPushed()
    assertSubmodulesClean()
  }
  assertTagExists(tag)
  log(`sourceRef=${sourceRef} sourceSha=${sourceSha.slice(0, 12)}`)

  const beforeState = releaseIsComplete(repo, tag)
  if (beforeState.ok) {
    log(`release ${tag} is already published with ${beforeState.release.assets.length} assets and is GitHub Latest: ${beforeState.release.html_url}`)
    return
  }
  log(`release ${tag} is not complete yet: ${beforeState.reason}`)

  const tagRuns = listWorkflowRuns(repo, RELEASE_WORKFLOW)
    .filter(run => run.head_branch === tag && run.event === 'push')
    .sort((left, right) => right.id - left.id)
  let baseRun = tagRuns.length === 0 ? undefined : getRun(repo, tagRuns[0].id)
  if (baseRun === undefined) {
    const beforeIds = new Set(listWorkflowRuns(repo, RELEASE_WORKFLOW).map(run => run.id))
    dispatchWorkflow(repo, RELEASE_WORKFLOW, tag, { version, oem_domain: oemDomain }, values['dry-run'])
    if (values['dry-run'] === true) return
    const created = await waitForNewRun(
      repo,
      RELEASE_WORKFLOW,
      run => run.head_branch === tag,
      beforeIds,
      'release packaging',
    )
    baseRun = await watchRun(repo, created.id, pollSeconds, timeoutMinutes, 'release')
  } else if (baseRun.status !== 'completed') {
    log(`waiting for existing tag run ${baseRun.id}`)
    baseRun = await watchRun(repo, baseRun.id, pollSeconds, timeoutMinutes, 'release')
  } else {
    log(`latest tag run ${describeRun(baseRun)}`)
  }

  if (baseRun.conclusion === 'success') {
    assertPublishedRelease(repo, tag)
    return
  }
  const publishedAfterBase = releaseIsComplete(repo, tag)
  if (publishedAfterBase.ok) {
    log(`release ${tag} is published with ${publishedAfterBase.release.assets.length} assets and is GitHub Latest: ${publishedAfterBase.release.html_url}`)
    log(`warning: run ${baseRun.id} still has failed post-release jobs: ${failedJobNames(baseRun).join(', ') || '(none)'}`)
    return
  }

  const summary = classifyReleaseJobs(Array.isArray(baseRun.jobs) ? baseRun.jobs : [])
  log(`failed desktop targets: ${summary.desktopFailures.join(', ') || '(none)'}; failed non-desktop jobs: ${summary.containerFailures.join(', ') || '(none)'}`)

  if (summary.desktopFailures.length === 0) {
    const releaseFailed = summary.release !== null && FAILED_CONCLUSIONS.has(summary.release.conclusion)
    if (releaseFailed) {
      log(`the packaging lanes are green but the release job failed; rerun the failed job on run ${baseRun.id}`)
      const rerun = runGh(['run', 'rerun', String(baseRun.id), '--repo', repo, '--failed'])
      if (rerun.status !== 0) fail(`gh run rerun failed: ${rerun.stderr.trim() || `exit ${String(rerun.status)}`}`)
      const rerunDetail = await watchRun(repo, baseRun.id, pollSeconds, timeoutMinutes, 'release retry')
      if (rerunDetail.conclusion !== 'success') fail(`release retry run ${baseRun.id} concluded ${String(rerunDetail.conclusion)}`)
      assertPublishedRelease(repo, tag)
      return
    }
    fail(`run ${baseRun.id} failed without a desktop target failure; fix the non-desktop failure and rebuild the tag`)
  }
  if (summary.containerFailures.length > 0) {
    fail(`run ${baseRun.id} has non-desktop failures (${summary.containerFailures.join(', ')}); the desktop-only repair path cannot replace them`)
  }

  let replacement
  let repairInputs
  if (summary.desktopFailures.length === 1 && summary.desktopFailures[0] === 'mac-x64') {
    replacement = await ensureDesktopRun({
      repo, version, oemDomain, sourceRef, sourceSha, pollSeconds, timeoutMinutes,
      dryRun: values['dry-run'], baseRun,
    }, ['mac-x64'])
    repairInputs = {
      version,
      oem_domain: oemDomain,
      'repair-base-run': String(baseRun.id),
      'repair-mac-x64-run': String(replacement?.id ?? '<new-mac-x64-run>'),
    }
  } else {
    log(`multiple or non-mac desktop failures (${summary.desktopFailures.join(', ')}); rebuilding all six desktop lanes for the repair run`)
    replacement = await ensureDesktopRun({
      repo, version, oemDomain, sourceRef, sourceSha, pollSeconds, timeoutMinutes,
      dryRun: values['dry-run'], baseRun,
    }, DESKTOP_TARGETS)
    repairInputs = {
      version,
      oem_domain: oemDomain,
      'repair-base-run': String(baseRun.id),
      'repair-desktop-run': String(replacement?.id ?? '<new-desktop-run>'),
    }
  }
  if (replacement !== undefined && replacement.conclusion !== 'success') {
    fail(`replacement desktop run ${replacement.id} concluded ${String(replacement.conclusion)}; fix the failure and rerun this script`)
  }

  const beforeRepairIds = new Set(listWorkflowRuns(repo, RELEASE_WORKFLOW).map(run => run.id))
  dispatchWorkflow(repo, RELEASE_WORKFLOW, tag, repairInputs, values['dry-run'])
  if (values['dry-run'] === true) return
  const repairRun = await waitForNewRun(
    repo,
    RELEASE_WORKFLOW,
    run => run.head_branch === tag,
    beforeRepairIds,
    'repair release',
  )
  const completedRepair = await watchRun(repo, repairRun.id, pollSeconds, timeoutMinutes, 'repair release')
  if (completedRepair.conclusion !== 'success') {
    const publishedAfterRepair = releaseIsComplete(repo, tag)
    if (publishedAfterRepair.ok) {
      log(`release ${tag} is published with ${publishedAfterRepair.release.assets.length} assets and is GitHub Latest: ${publishedAfterRepair.release.html_url}`)
      log(`warning: run ${repairRun.id} still has failed post-release jobs: ${failedJobNames(completedRepair).join(', ') || '(none)'}`)
      return
    }
    fail(`repair release run ${repairRun.id} concluded ${String(completedRepair.conclusion)}; inspect the failed job and rerun this script after fixing it`)
  }
  assertPublishedRelease(repo, tag)
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(error => {
    console.error(error instanceof Error ? error.message : String(error))
    process.exitCode = 1
  })
}
