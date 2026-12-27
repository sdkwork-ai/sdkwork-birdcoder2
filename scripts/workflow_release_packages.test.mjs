import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { describe, it } from 'node:test'
import {
  backupTagNameFor,
  changelogVersionHeadings,
  currentVersionChangelogSection,
  classifyReleaseJobs,
  containerRepairInputs,
  desktopRunCovers,
  failedJobNames,
  normalizeOemDomain,
  parseReleaseTag,
  pickPackagingBaseRun,
  RELEASE_RETENTION_LIMIT,
  resolveOemBinding,
  resolveReleaseTag,
  selectReleasesToPrune,
} from './workflow_release_packages.mjs'

const ROOT = fileURLToPath(new URL('..', import.meta.url))

describe('workflow_release_packages', () => {
  it('parses canonical BirdCoder release tags', () => {
    assert.equal(parseReleaseTag('birdcoder-v0.3.0-rc.6'), '0.3.0-rc.6')
    assert.equal(parseReleaseTag('birdcoder-v1.2.3'), '1.2.3')
  })

  it('defaults the release tag to the package.json version, never an older tag', () => {
    assert.equal(resolveReleaseTag('0.4.0-alpha.1', undefined), 'birdcoder-v0.4.0-alpha.1')
    assert.throws(() => resolveReleaseTag('0.4.0-alpha.1', 'birdcoder-v0.3.0-rc.6'), /package\.json/u)
  })

  it('rejects changelogs or notes that accumulate historical version headings', () => {
    assert.deepEqual(changelogVersionHeadings('# Log\n\n## 0.4.0-alpha.1（2026-12-23）\n\n* item\n'), ['0.4.0-alpha.1'])
    assert.deepEqual(changelogVersionHeadings('## 0.4.0-alpha.1\n\n## 0.3.0-rc.6\n'), ['0.4.0-alpha.1', '0.3.0-rc.6'])
  })

  it('extracts only the current version section for release-note freshness checks', () => {
    const changelog = '# BirdCoder 更新日志\n\n## 0.4.0-alpha.1（2026-12-24）\n\n* new item\n\n## 0.3.0-rc.6\n\n* old item\n'
    assert.equal(currentVersionChangelogSection(changelog, '0.4.0-alpha.1'), '## 0.4.0-alpha.1（2026-12-24）\n\n* new item')
    assert.equal(currentVersionChangelogSection('## 0.4.0-alpha.1\n\n* only\n', '0.4.0-alpha.1'), '## 0.4.0-alpha.1\n\n* only')
    assert.equal(currentVersionChangelogSection(changelog, '0.3.0-rc.5'), '')
  })

  it('selects a full packaging run rather than a repair dispatch as base run', () => {
    const repairRun = { id: 2, jobs: [{ name: 'Publish one verified GitHub Release', conclusion: 'failure' }] }
    const fullRun = { id: 1, jobs: [{ name: 'Package Desktop targets / Package win-x64 / Package win-x64', conclusion: 'failure' }] }
    assert.equal(pickPackagingBaseRun([repairRun, fullRun])?.id, 1)
  })

  it('rejects legacy or malformed tags', () => {
    assert.throws(() => parseReleaseTag('dsh-v0.3.0-rc.6'), /birdcoder-v/u)
    assert.throws(() => parseReleaseTag('birdcoder-vlatest'), /valid version/u)
  })

  it('normalizes and validates the explicit OEM domain', () => {
    assert.equal(normalizeOemDomain('  BirdCoder.COM '), 'birdcoder.com')
    assert.throws(() => normalizeOemDomain('https://birdcoder.com'), /not a valid OEM primary domain/u)
    assert.throws(() => normalizeOemDomain('birdcoder'), /not a valid OEM primary domain/u)
  })

  it('resolves the OEM binding that declares the domain', () => {
    assert.equal(resolveOemBinding(ROOT, 'birdcoder.com'), 'birdcoder')
    assert.throws(() => resolveOemBinding(ROOT, 'unknown.example'), /not declared/u)
  })

  it('classifies desktop target failures and container failures separately', () => {
    const summary = classifyReleaseJobs([
      { name: 'Resolve release version', conclusion: 'success' },
      { name: 'Package Compose and Kubernetes bundle', conclusion: 'success' },
      { name: 'Package container linux/amd64', conclusion: 'success' },
      { name: 'Package Desktop targets / Resolve version and targets', conclusion: 'success' },
      { name: 'Package Desktop targets / Package mac-x64 / Package mac-x64', conclusion: 'failure' },
      { name: 'Package Desktop targets / Package win-x64 / Package win-x64', conclusion: 'success' },
      { name: 'Publish one verified GitHub Release', conclusion: 'skipped' },
      { name: 'Mirror release to ModelScope', conclusion: 'skipped' },
    ])
    assert.deepEqual(summary.desktopTargets, { 'mac-x64': 'failure', 'win-x64': 'success' })
    assert.deepEqual(summary.desktopFailures, ['mac-x64'])
    assert.deepEqual(summary.containerFailures, [])
    assert.equal(summary.release?.conclusion, 'skipped')
    assert.equal(summary.mirror?.conclusion, 'skipped')
  })

  it('reports a non-desktop failure instead of treating it as a desktop repair', () => {
    const summary = classifyReleaseJobs([
      { name: 'Package container linux/arm64', conclusion: 'failure' },
      { name: 'Package Desktop targets / Package mac-x64 / Package mac-x64', conclusion: 'success' },
    ])
    assert.deepEqual(summary.desktopFailures, [])
    assert.deepEqual(summary.containerFailures, ['Package container linux/arm64'])
  })

  it('names the jobs that keep a published run red', () => {
    assert.deepEqual(failedJobNames({
      jobs: [
        { name: 'Publish one verified GitHub Release', conclusion: 'success' },
        { name: 'Mirror release to ModelScope / Sync 0.3.0-rc.6 to ModelScope', conclusion: 'failure' },
        { name: 'Package Desktop targets', conclusion: 'skipped' },
      ],
    }), ['Mirror release to ModelScope / Sync 0.3.0-rc.6 to ModelScope'])
  })

  it('recognizes target coverage in standalone desktop-release runs without counting skipped lanes', () => {
    const run = {
      jobs: [
        { name: 'Resolve version and targets', conclusion: 'success' },
        { name: 'Package mac-x64 / Package mac-x64', conclusion: 'success' },
        { name: 'Package win-x64', conclusion: 'success' },
        { name: 'Package win-arm64', conclusion: 'skipped' },
      ],
    }
    assert.equal(desktopRunCovers(run, ['mac-x64', 'win-x64']), true)
    assert.equal(desktopRunCovers(run, ['win-arm64']), false)
    assert.equal(desktopRunCovers(run, ['mac-arm64']), false)
  })

  it('builds container-only repair inputs without touching green desktop lanes', () => {
    assert.deepEqual(
      containerRepairInputs('0.4.0-rc.1', 'birdcoder.com', 100, 200, false),
      {
        version: '0.4.0-rc.1',
        oem_domain: 'birdcoder.com',
        'repair-base-run': '100',
        'repair-container-run': '200',
      },
    )
    assert.equal(containerRepairInputs('0.4.0-rc.1', 'birdcoder.com', 100, 200, true).publish, 'true')
  })

  it('names local-only audit backups for same-version tag moves', () => {
    assert.equal(
      backupTagNameFor('birdcoder-v0.4.0-alpha.1', new Date('2026-12-24T12:00:00Z')),
      'backup/birdcoder-v0.4.0-alpha.1-pre-20261224',
    )
  })

  it('keeps only the latest 10 releases by creation time', () => {
    assert.equal(RELEASE_RETENTION_LIMIT, 10)
    const releases = Array.from({ length: 13 }, (_, index) => ({
      id: index + 1,
      created_at: `2026-12-${String(index + 1).padStart(2, '0')}T00:00:00Z`,
    }))
    assert.deepEqual(selectReleasesToPrune(releases), [3, 2, 1])
    assert.deepEqual(selectReleasesToPrune(releases, 12), [1])
    assert.deepEqual(selectReleasesToPrune(releases.slice(0, 5)), [])
    assert.throws(() => selectReleasesToPrune(releases, 0), /--keep-releases/u)
  })
})
