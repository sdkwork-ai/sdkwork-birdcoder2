/**
 * Release mirror workflow contract.
 *
 * The manual release-mirror workflow publishes one GitHub Release's Desktop
 * assets into a dataset on ModelScope (the default) or Hugging Face. These
 * assertions pin the dispatch inputs, both provider branches, the token
 * handoff, the pinned upload clients, and the provider-specific staging and
 * link-verification rules.
 */
import { createHash } from 'node:crypto'
import { spawn } from 'node:child_process'
import { createServer } from 'node:http'
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import yaml from 'js-yaml'
import { afterEach, describe, expect, it } from 'vitest'
import { expectedReleaseAssetNames } from './release/assemble-github-release.ts'
import { providerBaseUrl, stageReleaseMirror } from './release/stage-release-mirror.ts'

const root = resolve(import.meta.dirname, '..')
const WORKFLOW = '.github/workflows/release-mirror.yml'
const VERIFY_SCRIPT = 'scripts/release/verify-release-mirror.mjs'

interface Workflow {
  readonly on?: Record<string, unknown>
  readonly permissions?: Record<string, unknown>
  readonly concurrency?: Record<string, unknown>
  readonly jobs?: Record<string, Job>
}

interface Job {
  readonly if?: string
  readonly uses?: string
  readonly with?: Record<string, unknown>
  readonly secrets?: Record<string, unknown>
  readonly permissions?: Record<string, unknown>
  readonly 'runs-on'?: string
  readonly 'timeout-minutes'?: number
  readonly env?: Record<string, string>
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

const temporaryRoots: string[] = []

afterEach(() => {
  for (const path of temporaryRoots.splice(0)) rmSync(path, { recursive: true, force: true })
})

function loadWorkflow(): Workflow {
  const document: unknown = yaml.load(readFileSync(resolve(root, WORKFLOW), 'utf8'))
  if (typeof document !== 'object' || document === null) throw new TypeError(`${WORKFLOW} must define a workflow`)
  return document
}

function job(workflow: Workflow, id: string): Job {
  const selected = workflow.jobs?.[id]
  if (selected === undefined) throw new TypeError(`missing job ${id}`)
  return selected
}

function writeReleaseAssets(version: string): string {
  const base = mkdtempSync(join(tmpdir(), 'release-mirror-'))
  temporaryRoots.push(base)
  const source = join(base, 'assets')
  mkdirSync(source)
  const sums: string[] = []
  for (const name of expectedReleaseAssetNames(version)) {
    if (name === 'SHA256SUMS') continue
    const content = `fixture:${version}:${name}`
    writeFileSync(join(source, name), content)
    sums.push(`${createHash('sha256').update(content).digest('hex')}  ${name}`)
  }
  writeFileSync(join(source, 'SHA256SUMS'), `${sums.join('\n')}\n`)
  return source
}

function runVerify(args: readonly string[]): Promise<{ status: number | null; stdout: string; stderr: string }> {
  return new Promise((resolveRun, rejectRun) => {
    const child = spawn(process.execPath, [resolve(root, VERIFY_SCRIPT), ...args], {
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    let stdout = ''
    let stderr = ''
    child.stdout.setEncoding('utf8')
    child.stderr.setEncoding('utf8')
    child.stdout.on('data', (chunk: string) => { stdout += chunk })
    child.stderr.on('data', (chunk: string) => { stderr += chunk })
    child.once('error', rejectRun)
    child.once('close', (status) => { resolveRun({ status, stdout, stderr }) })
  })
}

describe('Release mirror workflow', () => {
  it('dispatches manually with ModelScope as the default provider', () => {
    const workflow = loadWorkflow()
    expect(Object.keys(workflow.on ?? {})).toEqual(['workflow_dispatch'])
    const dispatch = workflow.on?.workflow_dispatch as {
      readonly inputs?: Record<string, Record<string, unknown>>
    }
    const inputs = dispatch.inputs ?? {}
    expect(inputs.provider).toMatchObject({ type: 'choice', required: true, default: 'modelscope' })
    expect(inputs.provider?.options).toEqual(['modelscope', 'huggingface'])
    expect(inputs.oem_domain).toMatchObject({ type: 'string', required: false })
    expect(inputs.version).toMatchObject({ type: 'string', required: false })
    expect(inputs.repo).toMatchObject({ type: 'string', required: false })
    expect(inputs).not.toHaveProperty('token')
    expect(inputs['dry-run']).toMatchObject({ type: 'boolean', default: false })
    expect(workflow.permissions).toEqual({ contents: 'read' })
    expect(workflow.concurrency).toEqual({
      group: "${{ inputs.provider == 'modelscope' && 'modelscope-sync' || 'huggingface-sync' }}",
      'cancel-in-progress': false,
    })
  })

  it('routes ModelScope through the reusable workflow the tag pipeline calls', () => {
    const workflow = loadWorkflow()
    const modelscope = job(workflow, 'modelscope')
    expect(modelscope.if).toBe("inputs.provider == 'modelscope'")
    expect(modelscope.uses).toBe('./.github/workflows/modelscope-sync.yml')
    expect(modelscope.with).toEqual({
      oem_domain: '${{ inputs.oem_domain }}',
      version: '${{ inputs.version }}',
      dataset: '${{ inputs.repo }}',
      'dry-run': '${{ inputs.dry-run }}',
    })
    expect(modelscope.secrets).toBe('inherit')
    expect(modelscope.permissions).toEqual({ contents: 'read' })
  })

  it('uploads the Hugging Face branch through the pinned client without the token in argv', () => {
    const workflow = loadWorkflow()
    const huggingface = job(workflow, 'huggingface')
    expect(huggingface.if).toBe("inputs.provider == 'huggingface'")
    expect(huggingface['runs-on']).toContain('RELEASE_MIRROR_RUNNER')
    expect(huggingface['timeout-minutes']).toBe(120)
    expect(huggingface.env).toEqual({
      HF_TOKEN: '${{ secrets.HF_TOKEN }}',
      HUGGINGFACE_DATASET: "${{ inputs.repo || vars.HUGGINGFACE_DATASET || 'sdkwork/birdcoder' }}",
    })
    const steps = huggingface.steps ?? []
    const pinned = steps.flatMap(step => (step.uses === undefined ? [] : [step.uses]))
    for (const pin of ['actions/checkout@v7.0.1', 'pnpm/action-setup@v5.0.0', 'actions/setup-node@v7.0.0']) {
      expect(pinned, pin).toContain(pin)
    }
    const plan = steps.find(step => step.id === 'plan')
    expect(plan?.run).toContain('HF_TOKEN is empty')
    expect(plan?.run).toContain('gh release list')
    expect(plan?.run).toContain('--exclude-drafts')
    expect(plan?.run).toContain('invalid Hugging Face dataset')
    expect(plan?.run).toContain('DISPATCH_DRY_RUN')
    expect(plan?.env?.GH_TOKEN).toBe('${{ github.token }}')
    const stage = steps.find(step => step.name === 'Stage the mirror tree')
    expect(stage?.run).toContain('scripts/release/stage-release-mirror.ts')
    expect(stage?.run).toContain('--provider huggingface')
    const upload = steps.find(step => step.name === 'Upload to the Hugging Face dataset')
    expect(upload?.if).toBe("steps.plan.outputs.dry-run != 'true'")
    expect(upload?.run).toContain('huggingface_hub==2.8.0')
    expect(upload?.run).toContain('"$venv/bin/hf" upload "$HUGGINGFACE_DATASET" mirror')
    expect(upload?.run).toContain('--repo-type dataset')
    expect(upload?.run).not.toContain('--token')
    const verify = steps.find(step => step.name === 'Verify the published links')
    expect(verify?.run).toContain(VERIFY_SCRIPT)
  })

  it('stages the same tree with provider-specific download links and cards', () => {
    const version = '1.2.3-rc.4'
    const source = writeReleaseAssets(version)
    const base = resolve(source, '..')

    const huggingface = stageReleaseMirror({
      source,
      output: join(base, 'mirror-hf'),
      version,
      targets: 'all',
      provider: 'huggingface',
      dataset: 'sdkwork/birdcoder',
      repository: 'sdkwork-ai/sdkwork-birdcoder2',
      runId: '7',
      publishedAt: '2026-12-19T00:00:00.000Z',
    })

    expect(huggingface.manifest.provider).toBe('huggingface')
    expect(huggingface.manifest.channel).toBe('nightly')
    expect(huggingface.manifest.baseUrl).toBe('https://huggingface.co/datasets/sdkwork/birdcoder/resolve/main')
    expect(huggingface.manifest.files.length).toBeGreaterThan(0)
    for (const file of huggingface.manifest.files) {
      expect(file.url).toBe(
        `https://huggingface.co/datasets/sdkwork/birdcoder/resolve/main/${file.path}?download=true`)
      expect(file.path.startsWith('nightly/')).toBe(true)
    }
    const written: unknown = JSON.parse(readFileSync(join(base, 'mirror-hf', 'releases', version, 'mirror.json'), 'utf8'))
    expect(written).toMatchObject({ provider: 'huggingface' })
    expect(readFileSync(join(base, 'mirror-hf', 'README.md'), 'utf8')).toContain('Hugging Face')

    const modelscope = stageReleaseMirror({
      source,
      output: join(base, 'mirror-ms'),
      version,
      targets: 'all',
      dataset: 'sdkwork/birdcoder',
    })

    expect(modelscope.manifest.provider).toBe('modelscope')
    expect(modelscope.manifest.baseUrl).toBe('https://www.modelscope.cn/datasets/sdkwork/birdcoder/resolve/master')
    for (const file of modelscope.manifest.files) {
      expect(file.url).toBe(
        `https://www.modelscope.cn/datasets/sdkwork/birdcoder/resolve/master/${file.path}?view=false`)
    }
    expect(readFileSync(join(base, 'mirror-ms', 'README.md'), 'utf8')).toContain('ModelScope')
    expect(providerBaseUrl('huggingface', 'a/b')).toBe('https://huggingface.co/datasets/a/b/resolve/main')
    expect(providerBaseUrl('modelscope', 'a/b')).toBe('https://www.modelscope.cn/datasets/a/b/resolve/master')
  })

  it('verifies links from both hubs, including a redirect hash and ModelScope metadata fallback', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'release-mirror-verify-'))
    temporaryRoots.push(directory)
    const content = Buffer.from('installer-bytes')
    const sha256 = createHash('sha256').update(content).digest('hex')
    mkdirSync(join(directory, 'mirror'))
    writeFileSync(join(directory, 'mirror', 'BirdCoder-win-x64.exe'), content)

    const server = createServer((request, response) => {
      const url = new URL(request.url ?? '/', 'http://127.0.0.1')
      if (url.pathname === '/resolve/main/BirdCoder-win-x64.exe') {
        // Hugging Face: the linked metadata is on the redirect, not the CDN response.
        response.writeHead(302, {
          Location: '/cdn/object',
          'X-Linked-Size': String(content.length),
          'X-Linked-ETag': `"${sha256}"`,
        })
        response.end()
        return
      }
      if (url.pathname === '/cdn/object') {
        response.writeHead(200, {
          'Content-Length': String(content.length),
          ETag: `"${'0'.repeat(64)}"`,
          'Accept-Ranges': 'bytes',
        })
        response.end(request.method === 'HEAD' ? undefined : content)
        return
      }
      if (url.pathname === '/resolve/master/BirdCoder-win-x64.exe') {
        // ModelScope: some CDN points omit X-Linked-ETag; metadata must still prove the object.
        response.writeHead(200, {
          'Content-Length': String(content.length),
          ETag: `"${'0'.repeat(64)}-2"`,
          'Accept-Ranges': 'bytes',
        })
        response.end(request.method === 'HEAD' ? undefined : content)
        return
      }
      if (url.pathname === '/api/v1/datasets/sdkwork/birdcoder/repo/tree'
        && url.searchParams.get('Revision') === 'master'
        && url.searchParams.get('Root') === '') {
        response.writeHead(200, { 'Content-Type': 'application/json' })
        response.end(JSON.stringify({
          Code: 200,
          Data: {
            Files: [{
              Path: 'BirdCoder-win-x64.exe',
              Size: content.length,
              Sha256: sha256,
            }],
          },
        }))
        return
      }
      response.writeHead(404)
      response.end()
    })
    await new Promise<void>(resolveListening => server.listen(0, '127.0.0.1', resolveListening))

    try {
      const address = server.address()
      if (address === null || typeof address === 'string') throw new Error('the probe server has no port')
      const base = `http://127.0.0.1:${String(address.port)}`
      for (const [provider, url] of [
        ['huggingface', `${base}/resolve/main/BirdCoder-win-x64.exe?download=true`],
        ['modelscope', `${base}/resolve/master/BirdCoder-win-x64.exe?view=false`],
      ] as const) {
        const manifestPath = join(directory, `${provider}.json`)
        const summaryPath = join(directory, `${provider}.md`)
        writeFileSync(manifestPath, JSON.stringify({
          provider,
          version: '1.2.3',
          channel: 'stable',
          dataset: 'sdkwork/birdcoder',
          files: [{
            path: 'BirdCoder-win-x64.exe',
            release: 'BirdCoder-1.2.3-win-x64.exe',
            target: 'win-x64',
            label: 'Windows x64',
            sha256,
            size: content.length,
            url,
          }],
        }))
        const result = await runVerify([
          '--root', join(directory, 'mirror'),
          '--manifest', manifestPath,
          '--attempts', '1',
          '--delay-ms', '0',
          '--summary', summaryPath,
        ])
        expect(result.status, result.stderr).toBe(0)
        expect(result.stdout).toContain('1 links serve the staged bytes')
        expect(result.stdout).toContain(provider === 'huggingface' ? 'CDN SHA-256 header' : 'dataset metadata SHA-256')
        expect(readFileSync(summaryPath, 'utf8')).toContain(provider === 'huggingface' ? 'Hugging Face' : 'ModelScope')
      }
    } finally {
      await new Promise<void>((resolveClosed, rejectClosed) => {
        server.close((error) => {
          if (error !== undefined) rejectClosed(error)
          else resolveClosed()
        })
      })
    }
  })
})
