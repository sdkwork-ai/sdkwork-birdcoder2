// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import type { SdkworkCapabilityRequest } from '@deepseek-ai/dsh-sdkwork-capability-bridge/types'
import type { SdkworkGenerationsAppClient } from '@sdkwork/agents-pc-core/sdk/generationsAppSdkClient'

import {
  mapGenerationError,
  runGenerationCapability,
  type GenerationCapabilityDeps,
} from '../src/client/generationCapabilityBridge.ts'

const SDK = '@sdkwork/generations-app-sdk'

function request(operationId: string, input: SdkworkCapabilityRequest['input'], idempotencyKey?: string): SdkworkCapabilityRequest {
  return {
    protocolVersion: '1.0',
    requestId: 'request-1',
    target: { sdk: SDK, surface: 'app', operationId },
    input,
    ...(idempotencyKey === undefined ? {} : { idempotencyKey }),
  }
}

function fakeClient() {
  const calls: Array<{ method: string; args: unknown[] }> = []
  const ok = (method: string) => vi.fn(async (...args: unknown[]) => {
    calls.push({ method, args })
    return { id: 'generation-1', status: 'queued' }
  })
  const client = {
    generations: {
      images: { textToImage: ok('textToImage'), imageEdit: ok('imageEdit') },
      videos: {
        textToVideo: ok('textToVideo'),
        imageToVideo: ok('imageToVideo'),
        videoExtend: ok('videoExtend'),
        avatar: ok('avatar'),
        motionMimicry: ok('motionMimicry'),
      },
      music: { textToMusic: ok('textToMusic'), lyricsToMusic: ok('lyricsToMusic') },
      soundEffects: { create: ok('soundEffects.create') },
      voice: { speech: ok('speech'), transcription: ok('transcription'), translation: ok('translation') },
      list: ok('list'),
      retrieve: ok('retrieve'),
      cancel: ok('cancel'),
      retry: ok('retry'),
      favorite: ok('favorite'),
      timeline: { list: ok('timeline.list') },
      pricing: { estimate: ok('pricing.estimate') },
      results: { list: ok('results.list'), saveToAssets: ok('results.saveToAssets') },
    },
  }
  return { client: client as unknown as SdkworkGenerationsAppClient, calls, raw: client }
}

function deps(client: SdkworkGenerationsAppClient, signedIn = true): GenerationCapabilityDeps & { getClient: ReturnType<typeof vi.fn> } {
  const getClient = vi.fn(() => client)
  return { isSignedIn: () => signedIn, getClient }
}

describe('generation capability client bridge', () => {
  it('requires an application session and never asks the SDK client when signed out', async () => {
    const { client } = fakeClient()
    const getClient = vi.fn(() => client)
    const response = await runGenerationCapability(
      request('generations.images.textToImage', { body: { prompt: 'A lighthouse' } }, 'key-1'),
      { isSignedIn: () => false, getClient },
    )
    expect(response).toMatchObject({
      status: 'auth-required',
      error: { code: 'iam.login_required', retryable: false },
    })
    expect(getClient).not.toHaveBeenCalled()
  })

  it('dispatches image, video, audio, and read operations through the generated SDK', async () => {
    const { client, calls, raw } = fakeClient()
    const noBackgroundRetry = expect.objectContaining({
      retry: { maxRetries: 0 },
      timeout: 120000,
    })
    const d = deps(client)
    const image = await runGenerationCapability(
      request('generations.images.textToImage', { body: { prompt: 'A lighthouse' } }, 'key-image'),
      d,
    )
    assertOk(image)
    expect(raw.generations.images.textToImage).toHaveBeenCalledTimes(1)
    expect(raw.generations.images.textToImage.mock.calls[0]).toEqual([
      { prompt: 'A lighthouse' },
      { idempotencyKey: 'key-image' },
      noBackgroundRetry,
    ])

    const video = await runGenerationCapability(
      request('generations.videos.imageToVideo', { body: { prompt: 'A slow push' } }, 'key-video'),
      d,
    )
    assertOk(video)
    expect(raw.generations.videos.imageToVideo).toHaveBeenCalledTimes(1)
    expect(raw.generations.videos.imageToVideo.mock.calls[0]).toEqual([
      { prompt: 'A slow push' },
      { idempotencyKey: 'key-video' },
      noBackgroundRetry,
    ])

    const extended = await runGenerationCapability(
      request('generations.videos.videoExtend', { body: { prompt: 'Continue the scene' } }, 'key-extend'),
      d,
    )
    assertOk(extended)
    expect(raw.generations.videos.videoExtend).toHaveBeenCalledTimes(1)
    expect(raw.generations.videos.videoExtend.mock.calls[0]).toEqual([
      { prompt: 'Continue the scene' },
      { idempotencyKey: 'key-extend' },
      noBackgroundRetry,
    ])

    const audio = await runGenerationCapability(
      request('generations.voice.transcription', { body: { prompt: '' } }, 'key-audio'),
      d,
    )
    assertOk(audio)
    expect(raw.generations.voice.transcription).toHaveBeenCalled()

    const retrieved = await runGenerationCapability(
      request('generations.retrieve', { path: { generationId: 'generation-1' } }),
      d,
    )
    assertOk(retrieved)
    expect(raw.generations.retrieve).toHaveBeenCalledWith('generation-1')

    const results = await runGenerationCapability(
      request('generations.results.list', {
        path: { generationId: 'generation-1' },
        query: { pageSize: 100, cursor: 'cursor-1' },
      }),
      d,
    )
    assertOk(results)
    expect(raw.generations.results.list).toHaveBeenCalledWith('generation-1', {
      cursor: 'cursor-1',
      pageSize: 100,
    })
    const listed = await runGenerationCapability(
      request('generations.list', { query: { status: 'failed', modality: 'video', pageSize: 20, operationType: 'video_extend', q: 'lighthouse', conversationId: 'conversation-1' } }),
      d,
    )
    assertOk(listed)
    expect(raw.generations.list).toHaveBeenCalledWith({
      pageSize: 20,
      status: 'failed',
      modality: 'video',
      operationType: 'video_extend',
      q: 'lighthouse',
      conversationId: 'conversation-1',
    })
    const timeline = await runGenerationCapability(
      request('generations.timeline.list', { path: { generationId: 'generation-1' }, query: { pageSize: 10, cursor: 'cursor-2' } }),
      d,
    )
    assertOk(timeline)
    expect(raw.generations.timeline.list).toHaveBeenCalledWith('generation-1', { cursor: 'cursor-2', pageSize: 10 })
    const cancelled = await runGenerationCapability(
      request('generations.cancel', { path: { generationId: 'generation-1' }, body: { reason: 'No longer needed' } }, 'key-cancel'),
      d,
    )
    assertOk(cancelled)
    expect(raw.generations.cancel).toHaveBeenCalledWith(
      'generation-1',
      { idempotencyKey: 'key-cancel' },
      { reason: 'No longer needed' },
    )
    const retried = await runGenerationCapability(
      request('generations.retry', { path: { generationId: 'generation-1' } }, 'key-retry'),
      d,
    )
    assertOk(retried)
    expect(raw.generations.retry).toHaveBeenCalledWith('generation-1', { idempotencyKey: 'key-retry' }, undefined)
    const favorited = await runGenerationCapability(
      request('generations.favorite', { path: { generationId: 'generation-1' }, body: { favorite: true } }, 'key-favorite'),
      d,
    )
    assertOk(favorited)
    expect(raw.generations.favorite).toHaveBeenCalledWith(
      'generation-1',
      { favorite: true },
      { idempotencyKey: 'key-favorite' },
    )
    const saved = await runGenerationCapability(
      request('generations.results.saveToAssets', {
        path: { generationId: 'generation-1', resultId: 'result-1' },
        body: { collectionId: 'collection-1', title: 'Poster', tags: ['launch'] },
      }, 'key-save'),
      d,
    )
    assertOk(saved)
    expect(raw.generations.results.saveToAssets).toHaveBeenCalledWith(
      'generation-1',
      'result-1',
      { collectionId: 'collection-1', title: 'Poster', tags: ['launch'] },
      { idempotencyKey: 'key-save' },
    )
    const estimate = await runGenerationCapability(
      request('generations.pricing.estimate', { body: { modality: 'image', model: 'gpt-image-2', prompt: 'A lighthouse' } }),
      d,
    )
    assertOk(estimate)
    expect(raw.generations.pricing.estimate).toHaveBeenCalledWith({ modality: 'image', model: 'gpt-image-2', prompt: 'A lighthouse' })
    expect(calls.map(entry => entry.method)).toContain('textToImage')
  })

  it('dispatches every creation operation through its generated SDK method', async () => {
    const { client, raw } = fakeClient()
    const d = deps(client)
    const cases: Array<[string, Record<string, unknown>]> = [
      ['generations.images.textToImage', raw.generations.images],
      ['generations.images.imageEdit', raw.generations.images],
      ['generations.videos.textToVideo', raw.generations.videos],
      ['generations.videos.imageToVideo', raw.generations.videos],
      ['generations.videos.videoExtend', raw.generations.videos],
      ['generations.videos.avatar', raw.generations.videos],
      ['generations.videos.motionMimicry', raw.generations.videos],
      ['generations.music.textToMusic', raw.generations.music],
      ['generations.music.lyricsToMusic', raw.generations.music],
      ['generations.soundEffects.create', raw.generations.soundEffects],
      ['generations.voice.speech', raw.generations.voice],
      ['generations.voice.transcription', raw.generations.voice],
      ['generations.voice.translation', raw.generations.voice],
    ]
    for (const [operationId, owner] of cases) {
      const method = owner[operationId.split('.').at(-1)!] as ReturnType<typeof vi.fn>
      const response = await runGenerationCapability(
        request(operationId, { body: { prompt: 'Create media' } }, `key-${operationId}`),
        d,
      )
      assertOk(response)
      expect(method).toHaveBeenCalledTimes(1)
      expect(method.mock.calls[0]?.[0]).toEqual({ prompt: 'Create media' })
      expect(method.mock.calls[0]?.[1]).toEqual({ idempotencyKey: `key-${operationId}` })
    }
  })

  it('rejects unregistered operations and create requests without an idempotency key', async () => {
    const { client } = fakeClient()
    const d = deps(client)
    const unknown = await runGenerationCapability(
      request('generations.analytics.unknown', { body: {} }, 'key-1'),
      d,
    )
    expect(unknown).toMatchObject({ status: 'invalid-input', error: { code: 'generation.invalid_input' } })
    expect(d.getClient).not.toHaveBeenCalled()

    const missingKey = await runGenerationCapability(
      request('generations.images.textToImage', { body: { prompt: 'A lighthouse' } }),
      d,
    )
    expect(missingKey).toMatchObject({ status: 'invalid-input' })
    expect(d.getClient).not.toHaveBeenCalled()
  })

  it('maps generated SDK failures into semantic protocol outcomes', async () => {
    expect(mapGenerationError({ httpStatus: 401, code: 'UNAUTHORIZED' })).toMatchObject({
      status: 'auth-required',
      retryable: false,
    })
    expect(mapGenerationError({ httpStatus: 403, code: 'FORBIDDEN' })).toMatchObject({
      status: 'permission-denied',
      retryable: false,
    })
    expect(mapGenerationError({ httpStatus: 402, code: 'INSUFFICIENT_BALANCE' })).toMatchObject({
      status: 'insufficient-balance',
      retryable: false,
    })
    expect(mapGenerationError({ httpStatus: 429, code: 'RATE_LIMITED' })).toMatchObject({
      status: 'rate-limited',
      retryable: true,
    })
    expect(mapGenerationError({ code: 'NETWORK_ERROR' })).toMatchObject({
      status: 'unavailable',
      retryable: true,
    })
    expect(mapGenerationError({ httpStatus: 500, code: 'SERVER_ERROR' })).toMatchObject({
      status: 'unavailable',
      retryable: true,
    })
    expect(mapGenerationError({ problem: { status: 429, code: 'quota_exceeded', traceId: 'trace-1' } })).toMatchObject({
      status: 'quota-exceeded',
      traceId: 'trace-1',
    })
  })
})

function assertOk(response: Awaited<ReturnType<typeof runGenerationCapability>>): void {
  expect(response.status).toBe('ok')
  expect(response).toHaveProperty('result')
}
