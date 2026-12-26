// @vitest-environment jsdom
/**
 * Prompt hand-off actions: new task reuses the Workspace new-session flow and
 * send-to-session queues into the target Session under a retained reference.
 */
import { describe, expect, it, vi } from 'vitest'
import type { SessionId } from '@deepseek-ai/dsh-client-runtime/client'

import {
  createPromptDispatch,
  type PromptAdmission,
  type PromptDeliveryReference,
  type PromptDispatchSessions,
  type PromptDispatchWorkspace,
} from '../src/client/promptDispatch.ts'
import { en } from '../src/client/locales.ts'

const t = (key: keyof typeof en): string => en[key]
const sid = (id: string): SessionId => id as SessionId

/**
 * Build prompt-dispatch services with observation spies.
 * @param admission - prompt admission or a producer for it.
 * @param titles - Session titles keyed by id.
 * @returns services, spies and the recorded reference calls.
 */
function fixture(
  admission: PromptAdmission | (() => Promise<PromptAdmission>) = { ok: true },
  titles: Readonly<Record<string, string>> = { s1: 'Project task' },
) {
  const prompt = vi.fn(async (
    _content: readonly { readonly type: 'text'; readonly text: string }[],
    _mode: 'queue',
  ): Promise<PromptAdmission> => (
    typeof admission === 'function' ? await admission() : admission
  ))
  const usingCalls: { target: SessionId; source: string }[] = []
  const sessions: PromptDispatchSessions = {
    async using<T>(
      target: SessionId,
      options: { readonly source: 'collectionsSend' },
      operation: (reference: PromptDeliveryReference) => T | Promise<T>,
    ): Promise<T> {
      usingCalls.push({ target, source: options.source })
      return await operation({ binding: { session: { prompt } } })
    },
    list: {
      getSnapshot: () => ({
        byId: Object.fromEntries(
          Object.entries(titles).map(([id, displayTitle]) => [sid(id), { displayTitle }]),
        ),
      }),
    },
  }
  const setMode = vi.fn()
  const startSession = vi.fn()
  const uiWorkspace: PromptDispatchWorkspace = { startSession }
  const notify = vi.fn()
  const actions = createPromptDispatch({
    sessions,
    uiWorkspace,
    layout: { setMode },
    notify,
    t,
  })
  return { actions, prompt, usingCalls, setMode, startSession, notify }
}

describe('prompt dispatch actions', () => {
  it('opens a new task through the Workspace new-session flow', () => {
    const fx = fixture()

    fx.actions.startNewTask('Write the report')

    expect(fx.setMode).toHaveBeenCalledWith('code')
    expect(fx.startSession).toHaveBeenCalledWith(undefined, {
      prompt: 'Write the report',
      whenDraftExists: 'replace',
    })
  })

  it('ignores a blank prompt when starting a new task', () => {
    const fx = fixture()

    fx.actions.startNewTask('   ')

    expect(fx.setMode).not.toHaveBeenCalled()
    expect(fx.startSession).not.toHaveBeenCalled()
  })

  it('queues the prompt into an existing Session and reports the target title', async () => {
    const fx = fixture()

    await fx.actions.sendToSession(sid('s1'), 'Send this prompt')

    expect(fx.usingCalls).toEqual([{ target: sid('s1'), source: 'collectionsSend' }])
    expect(fx.prompt).toHaveBeenCalledWith([{ type: 'text', text: 'Send this prompt' }], 'queue')
    expect(fx.notify).toHaveBeenCalledWith({
      kind: 'success',
      text: 'Sent to "Project task"',
    })
  })

  it('falls back to the Session id when no title is listed', async () => {
    const fx = fixture({ ok: true }, {})

    await fx.actions.sendToSession(sid('s9'), 'hello')

    expect(fx.notify).toHaveBeenCalledWith({ kind: 'success', text: 'Sent to "s9"' })
  })

  it('rejects a refused admission without reporting success', async () => {
    const fx = fixture({ ok: false, error: { message: 'session is unavailable' } })

    await expect(fx.actions.sendToSession(sid('s1'), 'hello')).rejects.toThrow('session is unavailable')
    expect(fx.notify).not.toHaveBeenCalled()
  })
})
