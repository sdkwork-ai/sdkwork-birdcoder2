/**
 * Prompt hand-off actions behind the Collections detail header.
 *
 * "New task" reuses the Workspace new-session flow with the prompt in the
 * composer. "Send to session" opens an existing Session, appends the prompt
 * to that Session's composer and focuses the composer, leaving the user to
 * review and send the message.
 */
import type { SessionId, WorkspaceId } from '@deepseek-ai/dsh-client-runtime/client'

/** Workspace navigation capability used by the prompt hand-off. */
export interface PromptDispatchWorkspace {
  /**
   * Open a blank conversation, reusing the current blank when one exists.
   * @param workspaceId - target Workspace; undefined takes the current one.
   * @param options - initial composer text and draft replacement policy.
   */
  startSession(
    workspaceId: WorkspaceId | undefined,
    options: { readonly prompt: string; readonly whenDraftExists: 'replace' },
  ): void
  /**
   * Open an existing Session and prepare its composer without sending.
   * @param sessionId - target Session.
   * @param options - composer text, existing-draft handling and focus request.
   */
  openSession(
    sessionId: SessionId,
    options: { readonly prompt: string; readonly whenDraftExists: 'append'; readonly focusComposer: true },
  ): void
}

/** Layout mode switch that leaves a mode page for the conversation surface. */
export interface PromptDispatchLayout {
  /** @param mode - always `code`, the conversation workbench. */
  setMode(mode: 'code'): void
}

/** Services the prompt hand-off drives. */
export interface PromptDispatchServices {
  /** Workspace navigation capability. */
  readonly uiWorkspace: PromptDispatchWorkspace
  /** Layout mode switch. */
  readonly layout: PromptDispatchLayout
}

/** Actions exposed to the Collections page. */
export interface PromptDispatchActions {
  /**
   * Open a new task with the prompt in the composer.
   * @param prompt - current prompt text.
   */
  startNewTask(prompt: string): void
  /**
   * Open an existing Session with the prompt appended to its composer.
   * @param sessionId - target Session.
   * @param prompt - prompt text.
   */
  openSessionWithPrompt(sessionId: SessionId, prompt: string): void
}

/**
 * Build the prompt hand-off actions over the live client services.
 * @param services - Workspace navigation and layout mode.
 * @returns the two header actions.
 */
export function createPromptDispatch(services: PromptDispatchServices): PromptDispatchActions {
  return {
    startNewTask(prompt) {
      if (prompt.trim() === '') return
      services.layout.setMode('code')
      services.uiWorkspace.startSession(undefined, { prompt, whenDraftExists: 'replace' })
    },

    openSessionWithPrompt(sessionId, prompt) {
      if (prompt.trim() === '') return
      services.uiWorkspace.openSession(sessionId, {
        prompt,
        whenDraftExists: 'append',
        focusComposer: true,
      })
    },
  }
}
