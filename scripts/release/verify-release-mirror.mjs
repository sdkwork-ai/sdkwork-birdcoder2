#!/usr/bin/env node
/**
 * Verify the dataset download links one mirror run published.
 *
 * A dataset file answers its raw resolve URL with a redirect to the hub's CDN.
 * ModelScope normally puts the object's SHA-256 in `X-Linked-ETag`, but some CDN
 * points omit it and serve only an unrelated multipart `ETag`. Its dataset tree
 * API still records the committed LFS object's size and SHA-256, so that metadata
 * is the fallback proof for ModelScope links. Hugging Face puts the hash (with
 * `X-Linked-Size`) on the redirect that leaves huggingface.co. Following the
 * redirects by hand and collecting every hop lets the check require HTTP status,
 * byte length, and a SHA-256-backed identity for both hubs.
 *
 * Usage:
 *   node scripts/release/verify-release-mirror.mjs \
 *     --root mirror --manifest mirror/releases/0.2.3/mirror.json
 */

import { createHash } from 'node:crypto'
import { appendFileSync, createReadStream, existsSync, readFileSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'

const REDIRECT_LIMIT = 6
const REQUEST_TIMEOUT_MS = 60000

function fail(message) {
  throw new Error(`release mirror verify: ${message}`)
}

function formatBytes(bytes) {
  return `${(bytes / (1024 * 1024)).toFixed(1)} MiB`
}

/**
 * Read the committed file metadata a public ModelScope dataset exposes.
 * @param origin - URL origin serving the raw dataset files.
 * @param dataset - dataset repository in owner/name form.
 * @param directory - dataset-relative directory to list.
 * @returns Map of dataset-relative path to the file's committed size and SHA-256.
 */
async function loadModelscopeFileMetadata(origin, dataset, directory) {
  const repo = dataset.split('/').map(encodeURIComponent).join('/')
  const url = `${origin}/api/v1/datasets/${repo}/repo/tree?Revision=master&Root=${encodeURIComponent(directory)}`
  const response = await fetch(url, { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) })
  if (!response.ok) fail(`${url} answered ${String(response.status)} while reading dataset metadata`)
  const body = await response.json()
  if (body === null || typeof body !== 'object' || body.Code !== 200
    || body.Data === null || typeof body.Data !== 'object' || !Array.isArray(body.Data.Files)) {
    fail(`${url} did not return a ModelScope dataset file listing`)
  }
  const files = new Map()
  for (const entry of body.Data.Files) {
    if (entry !== null && typeof entry === 'object' && typeof entry.Path === 'string'
      && typeof entry.Sha256 === 'string' && typeof entry.Size === 'number') {
      files.set(entry.Path, { sha256: entry.Sha256.toLowerCase(), size: entry.Size })
    }
  }
  return files
}

function sleep(milliseconds) {
  return new Promise((resolveSleep) => {
    setTimeout(resolveSleep, milliseconds)
  })
}

/** Hash a local file the same way `sha256sum` does. */
async function sha256File(path) {
  const hash = createHash('sha256')
  await new Promise((resolveHash, rejectHash) => {
    const stream = createReadStream(path)
    stream.on('data', (chunk) => hash.update(chunk))
    stream.once('error', rejectHash)
    stream.once('end', resolveHash)
  })
  return hash.digest('hex')
}

/** Strip the quotes and weak-validator prefix some CDNs add to an entity tag. */
function normalizeTag(value) {
  if (value === null) return ''
  return value.trim().replace(/^W\//u, '').replace(/^"|"$/gu, '').toLowerCase()
}

/** The SHA-256 an entity tag names, when the tag is a SHA-256 rather than a git blob id. */
function sha256FromTag(value) {
  const tag = normalizeTag(value)
  return /^[0-9a-f]{64}$/u.test(tag) ? tag : ''
}

/** A non-negative integer header, or null when the header is absent or unreadable. */
function headerNumber(headers, name) {
  const value = headers.get(name)
  if (value === null || value.trim() === '') return null
  const parsed = Number(value)
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : null
}

/**
 * Ask one URL for its metadata, following redirects by hand.
 *
 * A HEAD may be refused by the final CDN, and the SHA-256 may live on any hop
 * (ModelScope's final response, Hugging Face's redirect). Each hop's headers are
 * collected before moving on.
 * @param url - dataset resolve URL.
 * @returns Status, size, SHA-256 tag and range support of the final hop.
 */
async function probeHead(url) {
  let current = url
  let sha256 = ''
  let linkedSize = null
  for (let hop = 0; hop <= REDIRECT_LIMIT; hop += 1) {
    const response = await fetch(current, {
      method: 'HEAD',
      redirect: 'manual',
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    })
    const hopHash = sha256FromTag(response.headers.get('x-linked-etag'))
    if (hopHash !== '') sha256 = hopHash
    const hopSize = headerNumber(response.headers, 'x-linked-size')
    if (hopSize !== null) linkedSize = hopSize
    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get('location')
      if (location === null) fail(`${current} answered ${response.status} without a location`)
      current = new URL(location, current).href
      continue
    }
    const length = headerNumber(response.headers, 'content-length')
    return {
      status: response.status,
      size: length ?? linkedSize,
      sha256: sha256 !== '' ? sha256 : sha256FromTag(response.headers.get('etag')),
      acceptRanges: (response.headers.get('accept-ranges') ?? '').includes('bytes'),
    }
  }
  fail(`${url} redirects more than ${REDIRECT_LIMIT} times`)
}

/**
 * Fallback for a CDN that refuses HEAD: read one byte and use `Content-Range`.
 *
 * The redirects stay manual so the link metadata on the way to the CDN is still
 * visible, and the response body is cancelled instead of downloaded in full
 * when a server ignores the Range header.
 * @param url - dataset resolve URL.
 * @returns Status, size, SHA-256 tag and range support of the final hop.
 */
async function probeRange(url) {
  let current = url
  let sha256 = ''
  let linkedSize = null
  for (let hop = 0; hop <= REDIRECT_LIMIT; hop += 1) {
    const response = await fetch(current, {
      method: 'GET',
      headers: { Range: 'bytes=0-0' },
      redirect: 'manual',
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    })
    const hopHash = sha256FromTag(response.headers.get('x-linked-etag'))
    if (hopHash !== '') sha256 = hopHash
    const hopSize = headerNumber(response.headers, 'x-linked-size')
    if (hopSize !== null) linkedSize = hopSize
    if (response.status >= 300 && response.status < 400) {
      await response.body?.cancel()
      const location = response.headers.get('location')
      if (location === null) fail(`${current} answered ${response.status} without a location`)
      current = new URL(location, current).href
      continue
    }
    const contentRange = response.headers.get('content-range') ?? ''
    const total = /\/(\d+)$/u.exec(contentRange)
    const length = headerNumber(response.headers, 'content-length')
    const size = response.status === 206 && total !== null ? Number(total[1]) : length ?? linkedSize
    await response.body?.cancel()
    return {
      status: response.status === 206 ? 200 : response.status,
      size,
      sha256: sha256 !== '' ? sha256 : sha256FromTag(response.headers.get('etag')),
      acceptRanges: true,
    }
  }
  fail(`${url} redirects more than ${REDIRECT_LIMIT} times`)
}

async function probe(url) {
  const head = await probeHead(url)
  if (head.status === 200 && head.size !== null && head.sha256 !== '') return head
  return probeRange(url)
}

/** Compare one published link against the staged bytes until it matches or runs out of attempts. */
async function verifyFile(root, file, attempts, delayMs, committedMetadata) {
  const local = join(root, file.path)
  if (!existsSync(local)) fail(`the staged tree has no ${file.path}`)
  const size = statSync(local).size
  if (size !== file.size) fail(`${file.path} is ${String(size)} bytes but the manifest says ${String(file.size)}`)
  const sha256 = await sha256File(local)
  if (sha256 !== file.sha256) fail(`${file.path} hashes ${sha256} but the manifest says ${file.sha256}`)

  let last = ''
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      const result = await probe(file.url)
      const linkServesSize = result.status === 200 && result.size === file.size
      const headerMatches = result.sha256 === sha256
      const metadataMatches = committedMetadata !== undefined
        && committedMetadata.size === file.size && committedMetadata.sha256 === sha256
      if (linkServesSize && (headerMatches || metadataMatches)) {
        const proof = headerMatches ? 'CDN SHA-256 header' : 'dataset metadata SHA-256'
        return {
          file,
          ok: true,
          attempt,
          detail: `${formatBytes(file.size)} (${proof})${result.acceptRanges ? '' : ' (no Range support)'}`,
        }
      }
      const metadata = committedMetadata === undefined
        ? 'metadata (none)'
        : `metadata ${metadataMatches ? 'sha256 matches' : `size ${String(committedMetadata.size)}, sha256 ${committedMetadata.sha256}`}`
      last = `status ${result.status}, ${result.size === null ? 'no length' : formatBytes(result.size)}, ` +
        `etag ${result.sha256 === '' ? '(none)' : result.sha256}, ${metadata}`
    } catch (error) {
      last = error instanceof Error ? error.message : String(error)
    }
    if (attempt < attempts) await sleep(delayMs)
  }
  return { file, ok: false, attempt: attempts, detail: last }
}

async function main() {
  const { values } = parseArgs({
    options: {
      root: { type: 'string' },
      manifest: { type: 'string' },
      attempts: { type: 'string', default: '6' },
      'delay-ms': { type: 'string', default: '15000' },
      summary: { type: 'string', default: process.env.GITHUB_STEP_SUMMARY ?? '' },
    },
    allowPositionals: false,
  })
  if (values.root === undefined || values.manifest === undefined) {
    fail('--root and --manifest are required')
  }
  const root = resolve(values.root)
  const attempts = Number(values.attempts)
  const delayMs = Number(values['delay-ms'])
  if (!Number.isInteger(attempts) || attempts < 1) fail('--attempts must be a positive integer')
  if (!Number.isFinite(delayMs) || delayMs < 0) fail('--delay-ms must be a non-negative number')

  const manifestPath = resolve(values.manifest)
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
  if (!Array.isArray(manifest.files) || manifest.files.length === 0) fail(`${manifestPath} lists no files`)
  if (manifest.provider !== undefined && manifest.provider !== 'modelscope' && manifest.provider !== 'huggingface') {
    fail(`${manifestPath} names an unknown provider ${String(manifest.provider)}`)
  }
  const provider = manifest.provider === 'huggingface' ? 'huggingface' : 'modelscope'
  const providerName = provider === 'huggingface' ? 'Hugging Face' : 'ModelScope'
  console.log(`release mirror verify: ${manifest.version} (${manifest.channel}) from ${providerName} ${manifest.dataset}`)

  const results = []
  const modelscopeMetadata = new Map()
  const metadataOrigin = new URL(manifest.files[0].url).origin
  for (const file of manifest.files) {
    let committed
    if (provider === 'modelscope') {
      const directory = file.path.includes('/') ? file.path.slice(0, file.path.lastIndexOf('/')) : ''
      if (!modelscopeMetadata.has(directory)) {
        try {
          modelscopeMetadata.set(directory, await loadModelscopeFileMetadata(metadataOrigin, manifest.dataset, directory))
        } catch (error) {
          console.log(`  warning: ${error instanceof Error ? error.message : String(error)}`)
          modelscopeMetadata.set(directory, new Map())
        }
      }
      committed = modelscopeMetadata.get(directory)?.get(file.path)
    }
    const result = await verifyFile(root, file, attempts, delayMs, committed)
    results.push(result)
    console.log(`  ${result.ok ? 'ok  ' : 'FAIL'} ${file.path}  ${result.detail}`)
  }

  const failures = results.filter(result => !result.ok)
  const lines = [
    `### Release 镜像校验：${manifest.version}（${manifest.channel}，${providerName}）`,
    '',
    '| 结果 | 文件 | 说明 |',
    '| --- | --- | --- |',
    ...results.map(result =>
      `| ${result.ok ? '✅' : '❌'} | \`${result.file.path}\` | ${result.detail} |`),
    '',
  ]
  if (values.summary !== '') appendFileSync(values.summary, `${lines.join('\n')}\n`, 'utf8')
  if (failures.length > 0) {
    fail(`${String(failures.length)} of ${String(results.length)} links do not serve the staged bytes`)
  }
  console.log(`release mirror verify: ${String(results.length)} links serve the staged bytes`)
}

void main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error))
  process.exitCode = 1
})
