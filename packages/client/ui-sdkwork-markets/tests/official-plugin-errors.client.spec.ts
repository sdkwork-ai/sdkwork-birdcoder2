import { describe, expect, it } from 'vitest'
import { outcomeOf } from '../src/client/OfficialPluginsPanel.tsx'

describe('plugin write outcome error alignment', () => {
  it('surfaces the Host diagnostic for an operation error', () => {
    expect(outcomeOf({
      changed: false,
      application: 'failed',
      stage: 'enable',
      target: 'demo',
      error: { code: 'operation-error', diagnostic: 'pnpm output failed' },
    })).toEqual({ status: 'failed', detail: 'pnpm output failed' })
  })

  it('surfaces a nested server ProblemDetail with field errors from a failed change', () => {
    expect(outcomeOf({
      changed: false,
      application: 'failed',
      stage: 'remove',
      target: 'demo',
      error: {
        code: 'VALIDATION_ERROR',
        message: 'HTTP 422',
        detail: 'The plugin row is locked.',
        errors: [{ field: 'entryId', message: 'must be writable' }],
      },
    } as never)).toEqual({
      status: 'failed',
      detail: 'The plugin row is locked. (entryId: must be writable)',
    })
  })

  it('keeps the code when a management error carries no readable text', () => {
    expect(outcomeOf({
      changed: false,
      application: 'failed',
      stage: 'install',
      target: 'demo',
      error: { code: 'not-bundle' },
    })).toEqual({ status: 'failed', detail: 'not-bundle' })
  })
})
