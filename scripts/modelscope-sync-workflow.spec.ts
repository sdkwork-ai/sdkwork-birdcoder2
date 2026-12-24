/**
 * ModelScope mirror contract.
 *
 * A tag release publishes the GitHub Release; mirroring the Desktop assets into
 * the ModelScope dataset is an explicit opt-in hook in the tag pipeline. These
 * assertions keep the hook, the reusable workflow's inputs and credentials, the pinned upload
 * client, and the two filename rules the dataset depends on from drifting apart:
 * the target table, and the architecture spelling a Linux artifact carries.
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import yaml from 'js-yaml'
import { describe, expect, it } from 'vitest'
import { DESKTOP_TARGET_NAMES } from '../apps/desktop/scripts/desktop-build-paths.mjs'
import { expectedReleaseAssetNames } from './release/assemble-github-release.ts'
import {
  MIRROR_TARGETS,
  channelForVersion,
  isDesktopReleaseAsset,
  parseReleaseAssetName,
  publishedPath,
} from './release/stage-release-mirror.ts'

const root = resolve(import.meta.dirname, '..')
const SYNC_WORKFLOW = '.github/workflows/modelscope-sync.yml'
const RELEASE_WORKFLOW = '.github/workflows/container-release.yml'
const DOCUMENTATION = 'apps/desktop/docs/RELEASE_MATRIX.md'

interface Workflow {
  readonly on?: Record<string, unknown>
  readonly permissions?: Record<string, unknown>
  readonly concurrency?: Record<string, unknown>
  readonly jobs?: Record<string, Job>
}

interface Job {
  readonly name?: string
  readonly needs?: string | readonly string[]
  readonly if?: string
  readonly uses?: string
  readonly with?: Record<string, unknown>
  readonly secrets?: unknown
  readonly permissions?: Record<string, unknown>
  readonly 'runs-on'?: string
  readonly 'timeout-minutes'?: number
  readonly environment?: string
  readonly steps?: readonly Step[]
}

interface Step {
  readonly id?: string
  readonly name?: string
  readonly uses?: string
  readonly if?: string
  readonly env?: Record<string, string>
  readonly run?: string
}

function loadWorkflow(path: string): Workflow {
  const document: unknown = yaml.load(readFileSync(resolve(root, path), 'utf8'))
  if (typeof document !== 'object' || document === null) throw new TypeError(`${path} must define a workflow`)
  return document
}

function job(workflow: Workflow, id: string): Job {
  const selected = workflow.jobs?.[id]
  if (selected === undefined) throw new TypeError(`missing job ${id}`)
  return selected
}

function workflowCall(workflow: Workflow, key: 'inputs' | 'secrets'): Record<string, unknown> {
  const call = workflow.on?.workflow_call
  if (typeof call !== 'object' || call === null) throw new TypeError('workflow must be callable')
  const mapping = (call as Record<string, unknown>)[key]
  if (typeof mapping !== 'object' || mapping === null) throw new TypeError(`workflow_call.${key} must be a mapping`)
  return mapping as Record<string, unknown>
}

describe('ModelScope mirror', () => {
  it('mirrors a tag release after the GitHub Release is published', () => {
    const release = loadWorkflow(RELEASE_WORKFLOW)
    const mirror = job(release, 'modelscope')
    expect(mirror.uses).toBe('./.github/workflows/modelscope-sync.yml')
    expect(mirror.needs).toEqual(['resolve', 'release'])
    // `secrets: inherit` is what carries MODELSCOPE_API_TOKEN into the reusable workflow.
    expect(mirror.secrets).toBe('inherit')
    expect(mirror.with).toEqual({
      version: '${{ needs.resolve.outputs.version }}',
      oem_domain: '${{ needs.resolve.outputs.oem-domain }}',
    })
    expect(mirror.if).toContain("needs.release.result == 'success'")
    expect(mirror.if).toContain("startsWith(github.ref, 'refs/tags/birdcoder-v')")
    expect(mirror.if).toContain("vars.MODELSCOPE_SYNC_ENABLED == 'true'")
    expect(mirror.permissions).toEqual({ contents: 'read' })
  })

  it('is callable from the tag pipeline and dispatchable on its own', () => {
    const workflow = loadWorkflow(SYNC_WORKFLOW)
    expect(Object.keys(workflow.on ?? {}).sort()).toEqual(['workflow_call', 'workflow_dispatch'])
    const dispatch = (workflow.on?.workflow_dispatch ?? {}) as {
      readonly inputs?: Record<string, Record<string, unknown>>
    }
    expect(dispatch.inputs).toMatchObject({
      oem_domain: { required: true, type: 'string' },
      version: { required: false, type: 'string' },
      channel: { required: false, type: 'string', default: '' },
      targets: { required: false, type: 'string', default: 'all' },
      dataset: { required: false, type: 'string' },
      'dry-run': { required: false, type: 'boolean', default: false },
    })
    // This repository is public: dispatch inputs are retained in its run event.
    // A prompt-supplied token must go through the secret-storing helper instead.
    expect(dispatch.inputs).not.toHaveProperty('token')
    expect(workflow.permissions).toEqual({ contents: 'read' })
    expect(workflow.concurrency).toEqual({ group: 'modelscope-sync', 'cancel-in-progress': false })
    expect(workflowCall(workflow, 'inputs')).toMatchObject({
      oem_domain: { required: false, type: 'string' },
      version: { required: false, type: 'string' },
      channel: { required: false, type: 'string' },
      targets: { required: false, type: 'string', default: 'all' },
      dataset: { required: false, type: 'string' },
      'dry-run': { required: false, type: 'boolean', default: false },
    })
    expect(Object.keys(workflowCall(workflow, 'secrets'))).toEqual([
      'MODELSCOPE_API_TOKEN',
      'SDKWORK_APP_PUBLISHER_USERNAME',
      'SDKWORK_APP_PUBLISHER_PASSWORD',
    ])
    expect(workflowCall(workflow, 'secrets')).toMatchObject({
      MODELSCOPE_API_TOKEN: { required: false },
      SDKWORK_APP_PUBLISHER_USERNAME: { required: false },
      SDKWORK_APP_PUBLISHER_PASSWORD: { required: false },
    })
  })

  it('stages, uploads through the pinned client, then verifies the links', () => {
    const workflow = loadWorkflow(SYNC_WORKFLOW)
    const sync = job(workflow, 'sync')
    expect(sync.if).toBe("vars.MODELSCOPE_SYNC_ENABLED != 'false'")
    expect(sync.environment).toBe('oem-${{ inputs.oem_domain }}')
    expect(sync['runs-on']).toContain('MODELSCOPE_SYNC_RUNNER')
    expect(sync['timeout-minutes']).toBe(120)
    const steps = sync.steps ?? []
    const pinned = steps.flatMap(step => (step.uses === undefined ? [] : [step.uses]))
    for (const pin of ['actions/checkout@v7.0.1', 'actions/setup-node@v7.0.0']) {
      expect(pinned, pin).toContain(pin)
    }
    expect(steps.find(step => step.name === 'Clone SDKWork ecosystem siblings')).toBeUndefined()
    const install = steps.find(step => step.name === 'Install the release tooling')
    expect(install?.run).toContain('npm install')
    expect(install?.run).toContain('tsx@4.23.13')
    expect(install?.run).toContain('semver@7.8.5')
    expect(install?.run).toContain('js-yaml@4.3.2')
    expect(install?.run).not.toContain('pnpm install')
    const upload = steps.find(step => step.name === 'Upload to the ModelScope dataset')
    expect(upload?.if).toBe("steps.plan.outputs.dry-run != 'true'")
    expect(upload?.run).toContain('modelscope-hub==0.6.1')
    expect(upload?.run).toContain('--repo-type dataset')
    expect(upload?.run).toContain('"$MODELSCOPE_DATASET"')
    const verify = steps.find(step => step.name === 'Verify the published links')
    const stage = steps.find(step => step.name === 'Stage the mirror tree')
    const publisherCredential = steps.find(step => step.name === 'Require the app publisher credential')
    expect(publisherCredential?.env?.APP_PUBLISHER_PASSWORD).toBe('${{ secrets.SDKWORK_APP_PUBLISHER_PASSWORD }}')
    const publish = steps.find(step => step.name === 'Publish the CloudRouter application downloads')
    expect(publish?.if).toBe("steps.plan.outputs.dry-run != 'true'")
    expect(publish?.env?.OEM_DOMAIN).toBe('${{ steps.plan.outputs.oem-domain }}')
    expect(publish?.run).toContain('scripts/release/publish-download-catalog.ts')
    expect(publish?.run).toContain('--oem-domain "$OEM_DOMAIN"')
    expect(publish?.run).toContain('--password-stdin')
    expect(publish?.run).not.toContain('--password ')
    expect(stage?.run).toContain('scripts/release/stage-release-mirror.ts')
    expect(stage?.run).toContain('--provider modelscope')
    expect(stage?.run).toContain('modelscope-mirror-tools/node_modules/.bin/tsx')
    expect(verify?.run).toContain('scripts/release/verify-release-mirror.mjs')
    // A partial selection stages for inspection; publishing it would refresh some
    // catalog names beside a checksum file listing others.
    const plan = steps.find(step => step.id === 'plan')
    expect(plan?.env?.GH_TOKEN).toBe('${{ github.token }}')
    expect(plan?.env?.OEM_DOMAIN).toBe('${{ inputs.oem_domain }}')
    expect(plan?.run).toContain('oem_domain is required')
    expect(plan?.run).toContain('release?.enabled')
    expect(plan?.run).toContain('gh release list')
    expect(plan?.run).toContain('--exclude-drafts')
    expect(plan?.run).toContain('birdcoder-v*')
    expect(plan?.run).not.toContain("require('./package.json').version")
    expect(plan?.run).toContain('invalid ModelScope dataset')
    expect(plan?.run).toContain('a partial target selection cannot update')
    expect(plan?.run).toContain('dry-run')
  })

  it('keeps one target entry per packaged target', () => {
    expect([...MIRROR_TARGETS.map(target => target.target)].sort()).toEqual([...DESKTOP_TARGET_NAMES].sort())
    expect(new Set(MIRROR_TARGETS.map(target => `${target.os}-${target.arch}`)).size).toBe(MIRROR_TARGETS.length)
  })

  it('maps every Desktop release asset of a prerelease onto a target', () => {
    const version = '0.2.3-rc.1'
    const assets = expectedReleaseAssetNames(version)
      .filter(isDesktopReleaseAsset)
      .filter(name => !name.endsWith('.yml'))
    expect(assets.length).toBeGreaterThan(0)
    for (const name of assets) {
      const parsed = parseReleaseAssetName(name, version)
      expect(parsed.name, name).toBe(name)
      expect(`${parsed.prefix}-${parsed.os}-${parsed.arch}.${parsed.extension}`, name)
        .toMatch(/^BirdCoder-(win|mac|linux)-(x64|arm64)\./)
    }
  })

  it('keeps the distributor architecture spelling out of the catalog name', () => {
    const parsed = parseReleaseAssetName('BirdCoder-0.2.3-linux-x86_64.AppImage', '0.2.3')
    expect(parsed.arch).toBe('x64')
    expect(parsed.extension).toBe('AppImage')
    expect(`${parsed.prefix}-${parsed.os}-${parsed.arch}.${parsed.extension}`).toBe('BirdCoder-linux-x64.AppImage')
    expect(parseReleaseAssetName('BirdCoder-0.2.3-mac-arm64.dmg.blockmap', '0.2.3').extension).toBe('dmg.blockmap')
  })

  it('keeps prerelease builds off the version-free download names', () => {
    expect(channelForVersion('0.2.3')).toBe('stable')
    expect(channelForVersion('0.2.3-rc.1')).toBe('nightly')
    expect(publishedPath('stable', 'BirdCoder-win-x64.exe')).toBe('BirdCoder-win-x64.exe')
    expect(publishedPath('nightly', 'BirdCoder-win-x64.exe')).toBe('nightly/BirdCoder-win-x64.exe')
  })

  it('documents the published name of every target', () => {
    const documentation = readFileSync(resolve(root, DOCUMENTATION), 'utf8')
    for (const target of MIRROR_TARGETS) {
      expect(documentation, target.target).toContain(`BirdCoder-${target.os}-${target.arch}.${target.extension}`)
    }
  })

  it('documents the prompt-safe dispatch helper', () => {
    const documentation = readFileSync(resolve(root, DOCUMENTATION), 'utf8')
    expect(documentation).toContain('dispatch-modelscope-sync.ts')
    expect(documentation).toContain('--token-stdin')
    expect(documentation).toContain('repository secret')
    expect(documentation).toContain('latest published')
  })
})
