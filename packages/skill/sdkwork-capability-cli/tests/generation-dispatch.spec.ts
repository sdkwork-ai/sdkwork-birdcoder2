// @vitest-environment node
// Real bundled CLI ↔ local HTTP. Only the session fixture is synthetic.
import { createServer } from 'node:http'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { spawn } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'

const cli = resolve(import.meta.dirname, '..', 'dist', 'sdkwork-capability.mjs')
const roots: string[] = []
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }) })

async function fixture() {
  const directory = mkdtempSync(join(tmpdir(), 'capability-generation-'))
  roots.push(directory)
  const calls: Array<{ url?: string; method?: string; key?: string; body?: string }> = []
  const record = { id: 'local-generation', tenantId: 'tenant-1', userId: 'user-1', modality: 'image', operationType: 'text_to_image', status: 'succeeded', favorite: false, resultCount: 1, createdAt: '2026-12-20T00:00:00Z', updatedAt: '2026-12-20T00:00:00Z' }
  const server = createServer(async (request, response) => {
    const chunks: Buffer[] = []
    for await (const chunk of request) chunks.push(Buffer.from(chunk))
    const key = request.headers['idempotency-key']
    calls.push({
      ...(request.url === undefined ? {} : { url: request.url }),
      ...(request.method === undefined ? {} : { method: request.method }),
      ...(key === undefined ? {} : { key: Array.isArray(key) ? key.join(',') : key }),
      body: Buffer.concat(chunks).toString(),
    })
    const listing = request.method === 'GET' && (request.url?.includes('/results') || request.url?.includes('/timeline') || request.url?.split('?')[0]?.endsWith('/api/generations'))
    response.writeHead(request.method === 'POST' ? 202 : 200, { 'content-type': 'application/json' })
    response.end(JSON.stringify({ code: 0, traceId: 'trace-local', data: listing ? { items: [], pageInfo: { mode: 'cursor', hasMore: false } } : { item: record } }))
  })
  await new Promise<void>(done => server.listen(0, '127.0.0.1', done))
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('loopback listener did not expose an address')
  writeFileSync(
    join(directory, 'session.json'),
    JSON.stringify({
      apiBaseUrl: `http://127.0.0.1:${address.port}`,
      authToken: 'local-auth',
      accessToken: 'local-access',
    }),
  )
  type InvokeReply = { exit: number | null; reply: Record<string, unknown>; stderr: string }
  const invoke = (request: Record<string, unknown>) => new Promise<InvokeReply>((done, fail) => {
    const child = spawn(process.execPath, [cli, 'invoke'], {
      env: { ...process.env, SDKWORK_CAPABILITY_HOME: directory },
      stdio: ['pipe', 'pipe', 'pipe'],
    })
    let out = ''
    let error = ''
    child.stdout.on('data', (chunk) => { out += String(chunk) })
    child.stderr.on('data', (chunk) => { error += String(chunk) })
    child.on('error', fail)
    child.on('close', (exit) => {
      try { done({ exit, reply: JSON.parse(out), stderr: error }) } catch { fail(new Error(`CLI did not return JSON: ${error}`)) }
    })
    child.stdin.end(JSON.stringify(request))
  })
  return { calls, invoke, close: () => server.close(), directory }
}

const cases = [
  ['generations.images.textToImage', '/app/v3/api/generations/images/text_to_image', 'images', 'textToImage'],
  ['generations.images.imageEdit', '/app/v3/api/generations/images/image_edit', 'images', 'imageEdit'],
  ['generations.videos.textToVideo', '/app/v3/api/generations/videos/text_to_video', 'videos', 'textToVideo'],
  ['generations.videos.imageToVideo', '/app/v3/api/generations/videos/image_to_video', 'videos', 'imageToVideo'],
  ['generations.videos.videoExtend', '/app/v3/api/generations/videos/video_extend', 'videos', 'videoExtend'],
  ['generations.videos.avatar', '/app/v3/api/generations/videos/avatar', 'videos', 'avatar'],
  ['generations.videos.motionMimicry', '/app/v3/api/generations/videos/motion_mimicry', 'videos', 'motionMimicry'],
  ['generations.music.textToMusic', '/app/v3/api/generations/music/text_to_music', 'music', 'textToMusic'],
  ['generations.music.lyricsToMusic', '/app/v3/api/generations/music/lyrics_to_music', 'music', 'lyricsToMusic'],
  ['generations.soundEffects.create', '/app/v3/api/generations/sound_effects', 'soundEffects', 'create'],
  ['generations.voice.speech', '/app/v3/api/generations/voice/speech', 'voice', 'speech'],
  ['generations.voice.transcription', '/app/v3/api/generations/voice/transcription', 'voice', 'transcription'],
  ['generations.voice.translation', '/app/v3/api/generations/voice/translation', 'voice', 'translation'],
] as const

describe('packaged generation runtime', () => {
  it('binds each generated API method to its receiver and returns the unwrapped record', async () => {
    const local = await fixture()
    try {
      for (const [operationId, url, , method] of cases) {
        const before = local.calls.length
        const { exit, reply, stderr } = await local.invoke({
          protocolVersion: '1.0', requestId: `fixture-${operationId}`, idempotencyKey: `key-${method}`,
          target: { sdk: '@sdkwork/generations-app-sdk', surface: 'app', operationId },
          input: { body: { prompt: 'Local contract' } },
        })
        expect(stderr).toBe('')
        expect(exit).toBe(0)
        expect(reply).toMatchObject({ status: 'ok', result: { id: 'local-generation', status: 'succeeded' } })
        expect(local.calls.slice(before).map(call => ({ method: call.method, url: call.url, key: call.key })))
          .toEqual([{ method: 'POST', url, key: `key-${method}` }])
      }
    } finally { local.close() }
  }, 20_000)

  it('reads retrieve and results through the generated client without creating a job', async () => {
    const local = await fixture()
    try {
      for (const operationId of ['generations.retrieve', 'generations.results.list']) {
        const before = local.calls.length
        const { reply, stderr } = await local.invoke({
          protocolVersion: '1.0', requestId: operationId,
          target: { sdk: '@sdkwork/generations-app-sdk', surface: 'app', operationId },
          input: { path: { generationId: 'local-generation' }, ...(operationId.endsWith('.list') ? { query: { pageSize: 100 } } : {}) },
        })
        expect(stderr).toBe('')
        expect(reply.status).toBe('ok')
        expect(local.calls.slice(before)).toHaveLength(1)
        expect(local.calls[before]).toMatchObject({ method: 'GET', key: undefined })
      }
    } finally { local.close() }
  })

  it('covers existing-generation management and pricing through the generated client', async () => {
    const local = await fixture()
    try {
      const listing = await local.invoke({
        protocolVersion: '1.0', requestId: 'list', target: { sdk: '@sdkwork/generations-app-sdk', surface: 'app', operationId: 'generations.list' },
        input: { query: { pageSize: 20, status: 'failed', modality: 'video', operationType: 'video_extend', q: 'lighthouse', conversationId: 'conversation-1' } },
      })
      expect(listing.stderr).toBe('')
      expect(listing.reply).toMatchObject({ status: 'ok', result: { items: [], pageInfo: { hasMore: false } } })
      expect(local.calls.at(-1)).toMatchObject({
        method: 'GET',
        url: '/app/v3/api/generations?page_size=20&status=failed&modality=video&operation_type=video_extend&q=lighthouse&conversation_id=conversation-1',
        key: undefined,
      })

      const timeline = await local.invoke({
        protocolVersion: '1.0', requestId: 'timeline', target: { sdk: '@sdkwork/generations-app-sdk', surface: 'app', operationId: 'generations.timeline.list' },
        input: { path: { generationId: 'local-generation' }, query: { pageSize: 10 } },
      })
      expect(timeline.reply).toMatchObject({ status: 'ok', result: { items: [], pageInfo: { hasMore: false } } })
      expect(local.calls.at(-1)).toMatchObject({ method: 'GET', url: '/app/v3/api/generations/local-generation/timeline?page_size=10', key: undefined })

      const mutations = [
        ['generations.cancel', '/app/v3/api/generations/local-generation/cancel', { path: { generationId: 'local-generation' }, body: { reason: 'No longer needed' } }],
        ['generations.retry', '/app/v3/api/generations/local-generation/retry', { path: { generationId: 'local-generation' } }],
        ['generations.favorite', '/app/v3/api/generations/local-generation/favorite', { path: { generationId: 'local-generation' }, body: { favorite: true } }],
        ['generations.results.saveToAssets', '/app/v3/api/generations/local-generation/results/result-1/save_to_assets', { path: { generationId: 'local-generation', resultId: 'result-1' }, body: { title: 'Poster', tags: ['launch'] } }],
      ] as const
      for (const [operationId, url, input] of mutations) {
        const before = local.calls.length
        const reply = await local.invoke({
          protocolVersion: '1.0', requestId: operationId, idempotencyKey: `key-${operationId}`,
          target: { sdk: '@sdkwork/generations-app-sdk', surface: 'app', operationId }, input,
        })
        expect(reply.stderr).toBe('')
        expect(reply.reply).toMatchObject({ status: 'ok', result: { id: 'local-generation' } })
        expect(local.calls.slice(before)).toHaveLength(1)
        expect(local.calls[before]).toMatchObject({ method: 'POST', url, key: `key-${operationId}` })
      }

      const estimate = await local.invoke({
        protocolVersion: '1.0', requestId: 'estimate', target: { sdk: '@sdkwork/generations-app-sdk', surface: 'app', operationId: 'generations.pricing.estimate' },
        input: { body: { modality: 'image', model: 'gpt-image-2', prompt: 'A lighthouse' } },
      })
      expect(estimate.reply.status).toBe('ok')
      expect(local.calls.at(-1)).toMatchObject({ method: 'POST', url: '/app/v3/api/generations/pricing/estimate', key: undefined })
    } finally { local.close() }
  })
})
