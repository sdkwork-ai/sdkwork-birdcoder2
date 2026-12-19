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
        avatar: ok('avatar'),
        motionMimicry: ok('motionMimicry'),
      },
      music: { textToMusic: ok('textToMusic'), lyricsToMusic: ok('lyricsToMusic') },
      soundEffects: { create: ok('soundEffects.create') },
      voice: { speech: ok('speech'), transcription: ok('transcription'), translation: ok('translation') },
      retrieve: ok('retrieve'),
      results: { list: ok('results.list') },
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
    const d = deps(client)
    const image = await runGenerationCapability(
      request('generations.images.textToImage', { body: { prompt: 'A lighthouse' } }, 'key-image'),
      d,
    )
    assertOk(image)
    expect(raw.generations.images.textToImage).toHaveBeenCalledWith(
      { prompt: 'A lighthouse' },
      { idempotencyKey: 'key-image' },
    )

    const video = await runGenerationCapability(
      request('generations.videos.imageToVideo', { body: { prompt: 'A slow push' } }, 'key-video'),
      d,
    )
    assertOk(video)
    expect(raw.generations.videos.imageToVideo).toHaveBeenCalledWith(
      { prompt: 'A slow push' },
      { idempotencyKey: 'key-video' },
    )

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
    expect(calls.map(entry => entry.method)).toContain('textToImage')
  })

  it('rejects unregistered operations and create requests without an idempotency key', async () => {
    const { client } = fakeClient()
    const d = deps(client)
    const unknown = await runGenerationCapability(
      request('generations.pricing.estimate', { body: {} }, 'key-1'),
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
