#!/usr/bin/env node
/**
 * Verify the ModelScope download links one staging run published.
 *
 * A dataset file answers `/datasets/<owner>/<name>/resolve/master/<path>` with a
 * 302 to the domestic LFS CDN, and that CDN reports the object's SHA-256 in
 * `X-Linked-ETag`. Following the redirect by hand and comparing three things —
 * HTTP status, byte length, and that header — proves the link a user clicks in
 * mainland China serves exactly the bytes this release staged.
 *
 * Usage:
 *   node scripts/release/verify-modelscope-mirror.mjs \
 *     --root mirror --manifest mirror/releases/0.2.3/mirror.json
 */

import { createHash } from 'node:crypto'
import { appendFileSync, createReadStream, existsSync, readFileSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'

const REDIRECT_LIMIT = 4
const REQUEST_TIMEOUT_MS = 60000

function fail(message) {
  throw new Error(`modelscope verify: ${message}`)
}

function formatBytes(bytes) {
  return `${(bytes / (1024 * 1024)).toFixed(1)} MiB`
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

/**
 * Ask one URL for its metadata, following the dataset redirect by hand.
 *
 * The resolve URL answers a 302 with a short-lived signed CDN URL, so the final
 * hop is followed explicitly: automatic redirect following may rewrite a HEAD
 * into a GET, which would download a full installer to read its headers.
 * @param url - dataset resolve URL.
 * @param depth - redirects already followed.
 * @returns Status, size, SHA-256 tag and range support of the final hop.
 */
async function probeHead(url, depth = 0) {
  if (depth > REDIRECT_LIMIT) fail(`${url} redirects more than ${REDIRECT_LIMIT} times`)
  const response = await fetch(url, {
    method: 'HEAD',
    redirect: 'manual',
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  })
  if (response.status >= 300 && response.status < 400) {
    const location = response.headers.get('location')
    if (location === null) fail(`${url} answered ${response.status} without a location`)
    return probeHead(new URL(location, url).href, depth + 1)
  }
  const length = response.headers.get('content-length')
  return {
    status: response.status,
    size: length === null ? null : Number(length),
    sha256: normalizeTag(response.headers.get('x-linked-etag')),
    acceptRanges: (response.headers.get('accept-ranges') ?? '').includes('bytes'),
  }
}

/** Fallback for a CDN that refuses HEAD: read one byte and use `Content-Range`. */
async function probeRange(url) {
  const response = await fetch(url, {
    method: 'GET',
    headers: { Range: 'bytes=0-0' },
    redirect: 'follow',
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  })
  const contentRange = response.headers.get('content-range') ?? ''
  const total = /\/(\d+)$/u.exec(contentRange)
  await response.arrayBuffer()
  return {
    status: response.status,
    size: total === null ? null : Number(total[1]),
    sha256: normalizeTag(response.headers.get('x-linked-etag')),
    acceptRanges: true,
  }
}

async function probe(url) {
  const head = await probeHead(url)
  if (head.status === 200) return head
  const ranged = await probeRange(url)
  return { ...ranged, status: ranged.status === 206 ? 200 : ranged.status }
}

/** Compare one published link against the staged bytes until it matches or runs out of attempts. */
async function verifyFile(root, file, attempts, delayMs) {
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
      if (result.status === 200 && result.size === file.size && result.sha256 === sha256) {
        return { file, ok: true, attempt, detail: `${formatBytes(file.size)}${result.acceptRanges ? '' : ' (no Range support)'}` }
      }
      last = `status ${result.status}, ${result.size === null ? 'no length' : formatBytes(result.size)}, ` +
        `etag ${result.sha256 === '' ? '(none)' : result.sha256}`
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
  console.log(`modelscope verify: ${manifest.version} (${manifest.channel}) from ${manifest.dataset}`)

  const results = []
  for (const file of manifest.files) {
    const result = await verifyFile(root, file, attempts, delayMs)
    results.push(result)
    console.log(`  ${result.ok ? 'ok  ' : 'FAIL'} ${file.path}  ${result.detail}`)
  }

  const failures = results.filter(result => !result.ok)
  const lines = [
    `### ModelScope 镜像校验：${manifest.version}（${manifest.channel}）`,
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
  console.log(`modelscope verify: ${String(results.length)} links serve the staged bytes`)
}

void main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error))
  process.exitCode = 1
})
