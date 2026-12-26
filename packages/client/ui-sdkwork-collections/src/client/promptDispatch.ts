/**
 * Prompt hand-off actions behind the Collections detail header.
 *
 * "New task" reuses the Workspace new-session flow with the prompt in the
 * composer. "Send to session" queues the prompt into an existing Session
 * through a retained Session reference, so the Host receives it even when
 * that Session is not open in the browser.
 */
import type { SessionId, WorkspaceId } from '@deepseek-ai/dsh-client-runtime/client'
import type { CollectionsKey } from './locales.ts'

declare module '@deepseek-ai/dsh-api-session-controller/client' {
  interface SessionReferenceSourceMap {
    /** Collections prompt delivery into an existing Session. */
    collectionsSend: unknown
  }
}

/** Remote admission result returned by one Session prompt. */
export type PromptAdmission =
  | { readonly ok: true }
  | { readonly ok: false; readonly error: { readonly message: string } }

/** The minimal retained Session reference used for one delivery. */
export interface PromptDeliveryReference {
  /** Live Session binding owned by the reference. */
  readonly binding: {
    /** Session face accepting the prompt. */
    readonly session: {
      /**
       * Queue one text turn into the Session.
       * @param content - text content parts.
       * @param mode - always queue so a running turn is not interrupted.
       * @returns acceptance or a business error.
       */
      prompt(
        content: readonly { readonly type: 'text'; readonly text: string }[],
        mode: 'queue',
      ): Promise<PromptAdmission>
    }
  }
}

/** Sessions capability used by the prompt hand-off. */
export interface PromptDispatchSessions {
  /**
   * Hold one Session reference through a delivery.
   * @param target - destination Session.
   * @param options - reference owner label.
   * @param operation - delivery performed under the reference.
   * @returns the operation result.
   */
  using<T>(
    target: SessionId,
    options: { readonly source: 'collectionsSend' },
    operation: (reference: PromptDeliveryReference) => T | Promise<T>,
  ): Promise<T>
  /** Session list snapshot used for the success notice title. */
  readonly list: {
    getSnapshot(): {
      readonly byId: Readonly<Record<SessionId, { readonly displayTitle: string } | undefined>>
    }
  }
}

/** Workspace new-session capability used by "New task". */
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
}

/** Layout mode switch that leaves a mode page for the conversation surface. */
export interface PromptDispatchLayout {
  /** @param mode - always `code`, the conversation workbench. */
  setMode(mode: 'code'): void
}

/** Services the prompt hand-off drives. */
export interface PromptDispatchServices {
  /** Session delivery capability. */
  readonly sessions: PromptDispatchSessions
  /** Workspace new-session capability. */
  readonly uiWorkspace: PromptDispatchWorkspace
  /** Layout mode switch. */
  readonly layout: PromptDispatchLayout
  /** Surface notice sink. */
  readonly notify: (notice: { readonly kind: 'error' | 'success'; readonly text: string }) => void
  /** Localized copy seat. */
  readonly t: (key: CollectionsKey) => string
}

/** Actions exposed to the Collections page. */
export interface PromptDispatchActions {
  /**
   * Open a new task with the prompt in the composer.
   * @param prompt - current prompt text.
   */
  startNewTask(prompt: string): void
  /**
   * Queue the prompt into an existing Session.
   * @param sessionId - target Session.
   * @param prompt - prompt text.
   * @returns completion after the Host accepts the prompt.
   */
  sendToSession(sessionId: SessionId, prompt: string): Promise<void>
}

/**
 * Build the prompt hand-off actions over the live client services.
 * @param services - Sessions, Workspace navigation, layout and copy.
 * @returns the two header actions.
 */
export function createPromptDispatch(services: PromptDispatchServices): PromptDispatchActions {
  return {
    startNewTask(prompt) {
      if (prompt.trim() === '') return
      services.layout.setMode('code')
      services.uiWorkspace.startSession(undefined, { prompt, whenDraftExists: 'replace' })
    },

    async sendToSession(sessionId, prompt) {
      const result = await services.sessions.using(
        sessionId,
        { source: 'collectionsSend' },
        async reference => await reference.binding.session.prompt([{ type: 'text', text: prompt }], 'queue'),
      )
      if (!result.ok) {
        throw new Error(result.error.message)
      }
      const summary = services.sessions.list.getSnapshot().byId[sessionId]
      const title = summary === undefined || summary.displayTitle.trim() === ''
        ? sessionId
        : summary.displayTitle
      services.notify({
        kind: 'success',
        text: services.t('noticeSentToSession').replace('{title}', title),
      })
    },
  }
}
