// @vitest-environment jsdom
/**
 * Prompt hand-off actions: new task reuses the Workspace new-session flow and
 * send-to-session opens the target Session with the prompt in its composer.
 */
import { describe, expect, it, vi } from 'vitest'
import type { SessionId } from '@deepseek-ai/dsh-client-runtime/client'

import {
  createPromptDispatch,
  type PromptDispatchWorkspace,
} from '../src/client/promptDispatch.ts'

const sid = (id: string): SessionId => id as SessionId

/**
 * Build prompt-dispatch services with observation spies.
 * @returns services and spies.
 */
function fixture() {
  const setMode = vi.fn()
  const startSession = vi.fn()
  const openSession = vi.fn()
  const uiWorkspace: PromptDispatchWorkspace = { startSession, openSession }
  const actions = createPromptDispatch({
    uiWorkspace,
    layout: { setMode },
  })
  return { actions, setMode, startSession, openSession }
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

  it('opens the target Session with the prompt in its composer and focuses it', () => {
    const fx = fixture()

    fx.actions.openSessionWithPrompt(sid('s1'), 'Fill this prompt')

    expect(fx.openSession).toHaveBeenCalledWith(sid('s1'), {
      prompt: 'Fill this prompt',
      whenDraftExists: 'append',
      focusComposer: true,
    })
    expect(fx.startSession).not.toHaveBeenCalled()
    expect(fx.setMode).not.toHaveBeenCalled()
  })

  it('ignores a blank prompt when opening an existing Session', () => {
    const fx = fixture()

    fx.actions.openSessionWithPrompt(sid('s1'), '  ')

    expect(fx.openSession).not.toHaveBeenCalled()
  })

  it('propagates a navigation failure to the dialog', () => {
    const fx = fixture()
    fx.openSession.mockImplementationOnce(() => { throw new Error('composer is busy') })

    expect(() => { fx.actions.openSessionWithPrompt(sid('s1'), 'Fill this prompt') })
      .toThrow('composer is busy')
  })
})
