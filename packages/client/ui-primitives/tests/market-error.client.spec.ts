import { describe, expect, it } from 'vitest'
import { marketErrorMessage, normalizeMarketError, readMarketError, withReadableClientErrors } from '../src/client/index.ts'

describe('shared market error normalization', () => {
  it('reads a ProblemDetail with field errors and Host diagnostics', () => {
    expect(readMarketError({
      problem: {
        status: 422,
        detail: 'The record is invalid.',
        errors: [{ field: 'name', message: 'must not be blank' }],
      },
    })).toMatchObject({
      status: 422,
      detail: 'The record is invalid.',
      message: 'The record is invalid. (name: must not be blank)',
      fieldErrors: ['name: must not be blank'],
      kind: 'validation',
    })
    expect(marketErrorMessage({ code: 'operation-error', diagnostic: 'pnpm failed' })).toBe('pnpm failed')
  })

  it('normalizes thrown objects and rejected client calls into readable errors', async () => {
    const normalized = normalizeMarketError({
      code: 'VALIDATION_ERROR',
      problem: { status: 422, detail: 'The plugin record is invalid.', traceId: 'trace-1' },
    })
    expect(normalized).toBeInstanceOf(Error)
    expect(normalized.message).toBe('The plugin record is invalid.')

    const client = withReadableClientErrors({
      agents: {
        create: async () => {
          throw Object.assign(new Error('request failed'), {
            problem: { status: 409, detail: 'An expert with this name already exists.' },
          })
        },
      },
    })
    await expect(client.agents.create()).rejects.toMatchObject({
      message: 'An expert with this name already exists.',
    })
  })
})
