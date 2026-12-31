/**
 * The feedback submission service: owns the sdkwork appstore feedback client
 * over the runtime adapter and dispatches the dialog presentation. The client
 * is (re)built lazily from the shared ui-sdkwork-env profile so an environment switch
 * takes effect without reload. Requests use the shared SDKWork token manager
 * (`ctx.sdkworkTokenManager`), which `ui-sdkwork-iam` keeps current from the
 * mounted IAM session and the environment access token; an anonymous submission
 * still reaches the collector's auth wall and surfaces its error.
 */
import {
  createAppStoreClient,
  type AppStoreClient,
} from '@sdkwork/appstore-app-sdk'
import type { AuthTokenManager } from '@sdkwork/sdk-common'
// Type-only: pulls ctx.env (the shared deployment environment) into this program.
import type {} from '@deepseek-ai/dsh-client-ui-sdkwork-env/client'
import type { EnvService } from '@deepseek-ai/dsh-client-ui-sdkwork-env/client'

/** One user feedback submission, mirroring the collector's create request. */
export interface FeedbackDraft {
  /** Feedback category the dialog offers (bug / suggestion / other). */
  type: string
  /** Free-form feedback text; non-blank required by the collector. */
  content: string
  /** Optional contact channel (email or phone) for follow-up. */
  contact?: string
}

/** The dialog open/close actions, bound by the overlay registration. */
export interface FeedbackModalActions {
  open: () => void
  close: () => void
}

/**
 * Feedback service: shared environment and token manager + lazily built
 * appstore client + submit + dialog presentation dispatch.
 */
export class FeedbackService {
  private readonly env: EnvService
  private readonly tokenManager: AuthTokenManager
  private client: AppStoreClient | undefined
  private clientBaseUrl: string | undefined
  private modal: FeedbackModalActions | undefined

  /**
   * @param env - the deployment environment service.
   * @param tokenManager - the shared credential transport, from `ctx.sdkworkTokenManager`.
   */
  constructor(env: EnvService, tokenManager: AuthTokenManager) {
    this.env = env
    this.tokenManager = tokenManager
  }

  /** Whether the feedback channel is configured (a non-empty base URL). */
  isConfigured(): boolean {
    return this.env.isConfigured()
  }

  /** Adopt the dialog open/close actions (overlay registration's bound store). */
  attachModal(actions: FeedbackModalActions): void {
    this.modal = actions
  }

  /** Open the feedback dialog through the bound overlay actions. */
  open(): void {
    this.modal?.open()
  }

  /**
   * Submit feedback to the configured collector.
   * @param draft - the user's feedback (content must be non-blank).
   * @returns a promise resolving on acceptance; rejects with the collector
   * or transport error otherwise.
   */
  async submit(draft: FeedbackDraft): Promise<void> {
    const content = draft.content.trim()
    if (content === '') {
      throw new Error('Feedback content is required')
    }
    const client = this.readClient()
    const contact = draft.contact?.trim()
    await client.catalog.submitFeedback({
      type: draft.type,
      content,
      ...(contact !== undefined && contact !== '' ? { contact } : {}),
      appKey: this.env.appKey(),
    })
  }

  /** The lazily built appstore client for the active environment. */
  private readClient(): AppStoreClient {
    const baseUrl = this.env.apiBaseUrl()
    if (baseUrl.trim() === '') {
      throw new Error('ui-sdkwork-feedback: baseUrl is not configured')
    }
    if (this.client === undefined || this.clientBaseUrl !== baseUrl) {
      this.clientBaseUrl = baseUrl
      this.client = createAppStoreClient({
        baseUrl,
        tokenManager: this.tokenManager,
      })
    }
    return this.client
  }

}
