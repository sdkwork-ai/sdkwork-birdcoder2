import { describe, expect, it, vi } from 'vitest'
import {
  marketErrorMessage, normalizeMarketError, readMarketError, withReadableClientErrors,
} from '../src/client/marketErrors.ts'

describe('market error normalization', () => {
  it('reads an SDK ProblemDetail with field errors and metadata', () => {
    const error = Object.assign(new Error('One or more fields are invalid.'), {
      httpStatus: 422,
      code: 'VALIDATION_ERROR',
      problem: {
        type: 'about:blank',
        title: 'Validation failed',
        status: 422,
        code: 40001,
        detail: 'One or more fields are invalid.',
        i18nKey: 'errors.result.40001',
        locale: 'en-US',
        traceId: '0195f2a0-7c44-7b2e-9f3a-2a6f5d8e91ab',
        errors: [{ field: 'name', message: 'must not be blank', code: 40011 }],
      },
    })

    expect(readMarketError(error)).toMatchObject({
      message: 'One or more fields are invalid. (name: must not be blank)',
      status: 422,
      code: '40001',
      platformCode: '40001',
      sdkCode: 'VALIDATION_ERROR',
      i18nKey: 'errors.result.40001',
      traceId: '0195f2a0-7c44-7b2e-9f3a-2a6f5d8e91ab',
      kind: 'validation',
      fieldErrors: ['name: must not be blank'],
    })
  })

  it('reads legacy Host codes and Remote error envelopes', () => {
    const legacy = Object.assign(new Error('tampered'), { code: 'checksum' })
    expect(readMarketError(legacy)).toMatchObject({
      message: 'tampered',
      code: 'checksum',
      sdkCode: 'checksum',
    })

    const remote = readMarketError({
      ok: false,
      error: { code: 'not_found', message: 'The skill package was removed.' },
    })
    expect(remote).toMatchObject({
      message: 'The skill package was removed.',
      code: 'not_found',
      kind: 'not-found',
    })
  })

  it('walks nested problem documents without losing their detail', () => {
    const error = Object.assign(new Error('request failed'), {
      cause: {
        problem: {
          title: 'Organization login required',
          status: 403,
          code: 40304,
          detail: 'This operation requires an organization login.',
          traceId: 'trace-40304',
        },
      },
    })
    expect(readMarketError(error)).toMatchObject({
      message: 'This operation requires an organization login.',
      status: 403,
      code: '40304',
      platformCode: '40304',
      traceId: 'trace-40304',
      kind: 'organization',
    })
  })

  it('falls back to title, auth markers, and remote status classes', () => {
    expect(readMarketError({
      httpStatus: 503,
      problem: { status: 503, code: 50301, title: 'Service unavailable' },
    })).toMatchObject({
      message: 'Service unavailable',
      status: 503,
      code: '50301',
      kind: 'server',
    })

    expect(readMarketError(new Error('Missing Authorization: Bearer <token>'))).toMatchObject({
      kind: 'auth',
    })
    expect(readMarketError({ code: 'NETWORK_ERROR', message: 'offline' })).toMatchObject({
      kind: 'network',
    })
    expect(readMarketError({ code: 'TIMEOUT', message: 'timed out' })).toMatchObject({
      kind: 'timeout',
    })
  })

  it('formats field-only errors and preserves a fallback for empty values', () => {
    expect(readMarketError({
      errors: [{ field: 'archive', message: 'must be a zip file' }],
    })).toMatchObject({
      message: 'archive: must be a zip file',
      fieldErrors: ['archive: must be a zip file'],
    })
    expect(marketErrorMessage(undefined, 'fallback')).toBe('fallback')
    expect(marketErrorMessage({}, 'fallback')).toBe('fallback')
  })

  it('reads Host diagnostics, object-shaped field maps, and string error wrappers', () => {
    expect(readMarketError({ code: 'operation-error', diagnostic: 'build scripts blocked' })).toMatchObject({
      message: 'build scripts blocked',
      code: 'operation-error',
      sdkCode: 'operation-error',
    })
    expect(readMarketError({
      code: 'VALIDATION_ERROR',
      problem: {
        status: 422,
        errors: { name: ['must not be blank'], archive: 'must be a zip file' },
      },
    })).toMatchObject({
      message: 'name: must not be blank; archive: must be a zip file',
      fieldErrors: ['name: must not be blank', 'archive: must be a zip file'],
      kind: 'validation',
    })
    expect(readMarketError({ ok: false, error: 'gateway refused the upload' })).toMatchObject({
      message: 'gateway refused the upload',
    })
  })

  it('normalizes thrown objects and client rejections while preserving error metadata', async () => {
    const plain = {
      code: 'VALIDATION_ERROR',
      message: 'HTTP 422',
      problem: { status: 422, detail: 'The plugin record is invalid.', traceId: 'trace-1' },
    }
    const normalized = normalizeMarketError(plain)
    expect(normalized).toBeInstanceOf(Error)
    expect(normalized.message).toBe('The plugin record is invalid.')
    expect((normalized as { code?: string }).code).toBe('VALIDATION_ERROR')

    const client = withReadableClientErrors({
      agents: {
        create: vi.fn(async () => {
          throw Object.assign(new Error('request failed'), {
            httpStatus: 409,
            problem: { status: 409, detail: 'An expert with this name already exists.' },
          })
        }),
      },
    })
    await expect(client.agents.create()).rejects.toMatchObject({
      message: 'An expert with this name already exists.',
      httpStatus: 409,
    })
  })
})
