/**
 * Session-bound input registry and default-send routing for Conversation.
 * Each retained Session binding owns one shell, its input listeners, and its
 * catalog subscription. Saved drafts enter the model before the first lookup
 * returns; Session-scope disposal releases the shell and its resources.
 */
import type {} from '@deepseek-ai/dsh-client-product-analytics/client'
import type { PlanProjection } from '@deepseek-ai/dsh-plan-mode/types'
import type { GoalProjection } from '@deepseek-ai/dsh-goal/types'
import type { Context } from '@deepseek-ai/cordis'
import type {
  ISessions, SessionBinding, SessionFace, SessionReference, SessionSnapshot,
} from '@deepseek-ai/dsh-api-session-controller/client'
import type { SessionId, SessionSeq } from '@deepseek-ai/dsh-session/types'
import type { TranslateNS } from '@deepseek-ai/dsh-client-locale/client'
import type { InboxState } from '@deepseek-ai/dsh-agent/types'
import type { ModelSelectionProjection } from '@deepseek-ai/dsh-agent/types'
import type { ObservableSnapshot } from '@deepseek-ai/dsh-client-store'
import type {
  DraftAttachmentId, DraftAttachmentSerializationResult, DraftInitializationOptions, DraftInitializationResult, InputState,
  InputTriggerController, SessionInputResolver, SessionInput, SubmitOutcome,
} from '../contract/input.ts'
import type { ComposerAttachment } from '../contract/slots.ts'
import type { ComposerKeyboard, ReferenceInsert } from '../contract/draft-editor.ts'
import type { ComposerBlocks } from '../contract/composer-blocks.ts'
import type { InputSubmitMode } from '../contract/composer-submission.ts'
import { formatFileMention } from '@deepseek-ai/dsh-file-reference/grammar'
import { workspaceTitleOf } from '@deepseek-ai/dsh-util-workspace-path'
import { UnsupportedImageMediaTypeError, isImageMediaType } from '../service.ts'
import type { PopupDismissFace } from './facade.ts'
import { SessionInputShell } from './facade.ts'
import { reportMessageSubmission } from './submission-analytics.ts'
import { readConversationDraft } from '../stores.ts'

/** Structural command face for per-session popup resolution. */
interface CommandFace {
  popupFor(actx: Context): PopupDismissFace
}

/** Optional input-trigger service resolved without importing its implementation. */
interface InputTriggerServiceFace {
  /** @param actx - Session scope. @returns that Session's trigger provider. */
  sessionOf(actx: Context): InputTriggerController
}

/** Attachment-send face resolved lazily to keep hub/service construction acyclic. */
interface ConversationAttachmentFace {
  readonly blocks: ComposerBlocks
  createDrafts(sessionId: SessionId, files: readonly File[], uploadImages: boolean): readonly ComposerAttachment[]
  releaseDraftAttachments(attachments: readonly ComposerAttachment[]): void
  sendSession(
    session: SessionFace,
    text: string,
    attachmentIds: readonly DraftAttachmentId[],
    mode: InputSubmitMode,
    signal?: AbortSignal,
    accept?: () => void,
  ): Promise<SubmitOutcome>
  serializeDraftAttachments(attachmentIds: readonly DraftAttachmentId[]): Promise<DraftAttachmentSerializationResult>
  releaseDraftAttachment(id: DraftAttachmentId): void
}

/** Browser-shell bridge reporting the harness-host path of a picked file. */
interface HostPathBridge {
  /** Absolute harness-host path of one picked file, or empty when the shell has none for it. */
  pathFor(file: File): string
}

/** The shell-installed bridge, when this document runs inside the Desktop application. */
function hostPathBridge(): HostPathBridge | undefined {
  return (globalThis as { __DSH_HOST_PATHS__?: HostPathBridge }).__DSH_HOST_PATHS__
}

declare module '@deepseek-ai/dsh-api-session-controller/client' {
  interface SessionReferenceSourceMap {
    /** A Session whose composer draft holds attachments, kept without its event connection. */
    draft: unknown
  }
}

/** Whether a draft must keep its Session: it holds browser-owned attachments that nothing can restore. */
function draftNeedsHold(input: InputState, session: SessionSnapshot): boolean {
  return input.attachmentIds.length > 0 && !session.removed
}

/** Per-Session marker that a page unload discarded the draft's browser-owned attachments. */
const UNLOAD_MARK_PREFIX = 'dsh.composer-draft-attachments-unloaded'

/** Record that an unloading page held draft attachments for these Sessions. */
function writeUnloadMarks(sessionIds: readonly SessionId[]): void {
  try {
    for (const sessionId of sessionIds) localStorage.setItem(`${UNLOAD_MARK_PREFIX}.${sessionId}`, '1')
  } catch (error) {
    console.error('conversation draft attachment unload marks could not be saved; a reload cannot report the loss', error)
  }
}

/** Remove one Session's unload marker. @returns whether the marker was present. */
function takeUnloadMark(sessionId: SessionId): boolean {
  try {
    const key = `${UNLOAD_MARK_PREFIX}.${sessionId}`
    const marked = localStorage.getItem(key) !== null
    localStorage.removeItem(key)
    return marked
  } catch (error) {
    console.error('conversation draft attachment unload mark could not be read', error)
    return false
  }
}

/** Session-addressed input facade registry (SessionInputResolver face + composer-layer extras). */
export class InputHub implements SessionInputResolver {
  private readonly shells = new WeakMap<SessionBinding, SessionInputShell>()

  /**
   * @param ctx - client root context (services resolved lazily per call — boot order stays free).
   * @param t - conversation-namespace translate thunk (reads the active locale at call time).
   */
  constructor(
    private readonly rootCtx: Context,
    private readonly t: TranslateNS<'conversation'>,
  ) {
    // An unloading page discards the attachments of every draft that holds its Session.
    rootCtx.effect(() => {
      const onHide = (): void => { writeUnloadMarks(this.draftHeldSessions()) }
      // A back-forward cache restore keeps the drafts, so the marks just written are stale.
      const onShow = (event: PageTransitionEvent): void => {
        if (!event.persisted) return
        for (const sessionId of this.draftHeldSessions()) takeUnloadMark(sessionId)
      }
      window.addEventListener('pagehide', onHide)
      window.addEventListener('pageshow', onShow)
      return () => {
        window.removeEventListener('pagehide', onHide)
        window.removeEventListener('pageshow', onShow)
      }
    }, 'conversation.input: draft attachment unload marks')
  }

  /**
   * Resolve the facade for one session-scope ctx (SessionInputResolver face).
   * @param actx - session-scope context.
   * @returns the resident per-session facade.
   */
  for(actx: Context): SessionInput {
    const sessions = this.sessions()
    const session = sessions.sessionOf(actx)
    const binding = session === undefined ? undefined : sessions.binding(session.sessionId)
    if (binding === undefined || binding.session !== session) {
      throw new Error('conversation.input.for requires a retained Session scope')
    }
    return this.shellFor(binding)
  }

  requestDraftInitialization(binding: SessionBinding, options: DraftInitializationOptions): DraftInitializationResult {
    if (this.sessions().binding(binding.sessionId) !== binding) {
      throw new Error('conversation.input.requestDraftInitialization requires a retained Session binding')
    }
    return this.shellFor(binding).requestDraftInitialization(options)
  }

  /**
   * Resolve the resident shell for an already-retained, addressable Session binding.
   * Draft import completes before return. The Session scope owns input listeners,
   * the inject-managed catalog subscription, and shell teardown.
   * @param binding - session assembly handle.
   * @returns the shell.
   */
  shellFor(binding: SessionBinding): SessionInputShell {
    const existing = this.shells.get(binding)
    if (existing !== undefined) return existing
    const { session, ctx: actx } = binding
    const shell = new SessionInputShell({
      actx,
      submissionState: () => {
        const state = session.getSnapshot()
        const model = session.projections.faceOf('modelSelection').getSnapshot() as ModelSelectionProjection | undefined
        const plan = session.projections.faceOf('plan').getSnapshot() as PlanProjection | undefined
        const goal = session.projections.faceOf('goal').getSnapshot() as GoalProjection | null | undefined
        const agentPreset = session.projections.faceOf('agentPreset').getSnapshot()
        const selection = model?.next ?? model?.lastUsed
        return Object.freeze({
          ...state.blank ? {} : { sessionId: state.sessionId },
          ...selection == null ? {} : { model: Object.freeze({
            provider: selection.provider, name: selection.model,
            ...selection.reasoningEffort === undefined ? {} : { effort: selection.reasoningEffort },
          }) },
          runMode: plan?.active ? 'plan' : goal?.goal.phase === 'active' ? 'goal' : 'default',
          running: state.running,
          newSession: state.blank,
          ...typeof agentPreset === 'string' ? { agentPreset } : {},
        })
      },
      messageSubmitted: (submission) => { reportMessageSubmission(this.rootCtx, submission) },
      // FORK DIVERGENCE: the input-history plugin hears accepted ordinary
      // messages on the shared event bus. UI-only observers (input history,
      // recent-input lists) consume it; the composer stays the only sender,
      // and a blank draft never belongs in an input history.
      messageAccepted: (attempt) => {
        const text = attempt.draftSnapshot
        if (text.trim() === '') return
        this.rootCtx.emit('conversation/input-accepted', {
          sessionId: session.sessionId,
          text,
          submittedAt: Date.now(),
        })
      },
      inputTriggers: () => this.controller(actx),
      popup: () => this.popup(actx),
      inbox: session.projections.faceOf('inbox') as ObservableSnapshot<InboxState | undefined>,
      events: binding.eventSource,
      defaultSink: (text, attachmentIds, mode, signal, accept) => this.sink(session, text, attachmentIds, mode, signal, accept),
      quoteRemoveLabel: () => this.t('quote.remove'),
      session: () => session.getSnapshot(),
      composerBlock: () => this.conversation().blocks.storeFor(session.sessionId).getSnapshot(),
      steerQueue: () => { void this.steerQueue(session, shell) },
      commandAttachments: {
        serialize: async (ids) => {
          const result = await this.conversation().serializeDraftAttachments(ids)
          return result.attachments
        },
        // Asymmetric with serialize on purpose: release settles AFTER the
        // submit RPC, where session teardown may already have unloaded the
        // conversation service (the same tolerance as the scope disposer
        // above); leaked preview URLs then die with the document.
        release: (ids) => {
          const conversation = this.rootCtx.get('conversation') as ConversationAttachmentFace | undefined
          for (const attachmentId of ids) conversation?.releaseDraftAttachment(attachmentId)
        },
        unsupportedNotice: token => this.t('command.attachmentsUnsupported', {
          command: token.trim().replace(/^\//u, ''),
        }),
      },
    })
    this.shells.set(binding, shell)
    // The one teardown axis: listeners, shell, and map entries all ride the
    // scope fiber (nothing here outlives the scope).
    actx.effect(() => {
      const offs = [
        actx.on('slash/input-begin-command', req =>
          shell.beginCommand(req.claim, req.span) ? true : undefined),
        actx.on('slash/input-insert-reference', req =>
          shell.insertReference(req.reference, req.span) ? true : undefined),
        actx.on('slash/input-consume-token', req =>
          shell.consumeToken(req.guard) ? true : undefined),
        actx.on('slash/input-insert-text', req =>
          shell.insertText(req.text, req.span, req.continue === true) ? true : undefined),
      ]
      return () => {
        for (const off of offs) off()
        const drafts = shell.dispose()
        this.shells.delete(binding)
        // The draft hold keeps this scope while the draft has attachments, so teardown releases them for good.
        const conversation = this.rootCtx.get('conversation') as ConversationAttachmentFace | undefined
        for (const attachmentId of drafts) conversation?.releaseDraftAttachment(attachmentId)
      }
    }, 'conversation.input: session shell')
    actx.effect(() => this.holdDraft(binding, shell), 'conversation.input: draft hold')
    actx.inject(['inputTriggers'], (scope) => {
      scope.effect(() => {
        shell.refreshLexiconSubscription()
        return () => { shell.refreshLexiconSubscription() }
      }, 'conversation.input: reference catalogs')
    })
    shell.setDraft(readConversationDraft(binding.sessionId))
    // A reload discarded the browser-owned attachments; say so instead of dropping them silently.
    if (takeUnloadMark(binding.sessionId)) shell.notify('error', this.t('attachments.unavailable'))
    return shell
  }

  /**
   * Hold the Session without its event connection while its draft has attachments, so leaving the recent views
   * keeps the scope, and with it the shell and its attachments.
   * @returns disposer releasing the hold.
   */
  private holdDraft(binding: SessionBinding, shell: SessionInputShell): () => void {
    const sessions = this.sessions()
    let reference: SessionReference | undefined
    const release = (): void => {
      const held = reference
      reference = undefined
      held?.release()
    }
    const sync = (): void => {
      const needed = draftNeedsHold(shell.snapshot, binding.session.getSnapshot())
      if (needed === (reference !== undefined)) return
      if (!needed) {
        release()
        return
      }
      const target = sessions.subagentAddress(binding.sessionId) ?? binding.sessionId
      reference = sessions.retain(target, { source: 'draft', connection: false })
    }
    const stops = [shell.state.subscribe(sync), binding.session.subscribe(sync)]
    sync()
    return () => {
      for (const stop of stops) stop()
      release()
    }
  }

  /** Sessions a draft reference currently holds. */
  private draftHeldSessions(): SessionId[] {
    const sessions = this.sessions()
    // byId also lists retained subagent Sessions outside the Host list.
    return (Object.keys(sessions.list.getSnapshot().byId) as SessionId[])
      .filter(id => (sessions.retainInfo(id).getSnapshot().retainedBy.draft ?? 0) > 0)
  }

  /**
   * Resident shell by session id (service-face path; the provide channel has
   * normally created it already — this covers direct id-addressed access).
   * @param id - session id.
   * @returns the shell.
   */
  shell(id: SessionId): SessionInputShell {
    const binding = this.sessions().binding(id)
    if (binding === undefined) throw new Error(`conversation.input: session "${id}" resolved no binding`)
    return this.shellFor(binding)
  }

  /**
   * The InputBar-exclusive keyboard command face: the shell
   * satisfies it structurally; package-internal — handed through the
   * composer-bar entry's inject, never across a plugin boundary.
   * @param id - session id.
   * @returns the shell as the keyboard face.
   */
  keyboard(id: SessionId): ComposerKeyboard {
    return this.shell(id)
  }

  /**
   * Submit empty input to retry a failed generation through the ordinary composer. Stale
   * failures, active work, and drafts keep their current input unchanged.
   * @param id - retained ordinary Session identity.
   * @param failureSeq - failed turn/end sequence the displayed button addresses.
   */
  retry(id: SessionId, failureSeq: SessionSeq): void {
    const binding = this.sessions().binding(id)
    if (binding === undefined
      || binding.session.projections.faceOf('conversationContinuation').getSnapshot() !== failureSeq) return
    const session = binding.session.getSnapshot()
    const shell = this.shellFor(binding)
    const input = shell.snapshot
    const inbox = binding.session.projections.faceOf('inbox').getSnapshot() as InboxState | undefined
    if (session.running || session.removed || session.openState !== 'open' || session.subagent !== null
      || session.pendingSubmissions.length > 0 || input.phase !== 'plain'
      || input.draft.trim() !== '' || input.attachmentIds.length > 0
      || (inbox?.['next-turn'].length ?? 0) > 0
      || inbox?.['next-step'].some(message => message.source.kind === 'user')
      || this.conversation().blocks.storeFor(id).getSnapshot() !== undefined) return
    shell.submit('queue', 'click', true)
  }

  /**
   * Query file intake without creating a Session input.
   * @param id - target Session.
   * @returns whether its mounted composer currently accepts files.
   */
  canPickFiles(id: SessionId): boolean {
    const binding = this.sessions().binding(id)
    return binding !== undefined && this.shells.get(binding)?.canPickFiles() === true
  }

  /**
   * Open the target composer's file dialog under its live intake policy.
   * @param id - target Session.
   */
  pickFiles(id: SessionId): void {
    const binding = this.sessions().binding(id)
    if (binding !== undefined) this.shells.get(binding)?.pickFiles()
  }

  /**
   * Add files to the target Session's composer under its live intake policy.
   * This is the programmatic counterpart of the composer's file picker, used
   * by remote file sources (Drive, Knowledge Base) to hand selected files to
   * the same upload and reference pipeline as local picks and drops.
   * @param sessionId - target Session.
   * @param files - browser files to upload or reference.
   * @param directories - subset of `files` originating from folder drops.
   * @returns localized refusal text, or null when the composer accepted the batch.
   */
  addFiles(sessionId: SessionId, files: readonly File[], directories: ReadonlySet<File> = new Set()): string | null {
    const sessions = this.sessions()
    const binding = sessions.binding(sessionId)
    if (binding === undefined) return this.t('file.sessionUnavailable')
    const shell = this.shellFor(binding)
    const { phase } = shell.snapshot
    if (phase === 'adjudicating' || phase === 'submitting' || phase === 'sending') {
      return this.t('attachment.dropBlocked')
    }
    const bridge = hostPathBridge()
    const uploads: File[] = []
    const references: ReferenceInsert[] = []
    for (const file of files) {
      const directory = directories.has(file)
      if (bridge === undefined && directory) return this.t('attachment.directoryDesktopOnly')
      const path = bridge?.pathFor(file) ?? ''
      if (directory && path === '') return this.t('attachment.pathUnavailable')
      if (path === '' || (!directory && isImageMediaType(file.type))) {
        uploads.push(file)
        continue
      }
      // The dropped path stays absolute, so the sent text names the same file after the Session's directory moves.
      // A completed directory chip needs closed quotes; the directory grammar keeps them open for drill.
      const mention = formatFileMention({ path: directory ? `${path}/` : path, kind: 'file' }, false)
      if (mention === undefined) return this.t('attachment.pathUnsupported')
      const label = workspaceTitleOf(path) || file.name
      references.push({
        source: 'reference', ref: mention, label: directory ? `${label}/` : label,
        appearance: directory ? 'folder' : 'file', clipboardText: mention,
      })
    }
    try {
      // The Host stages uploads for ordinary Sessions only; a subagent continuation's images travel inline.
      const ordinary = binding.session.getSnapshot().subagent === null
      const drafts = this.conversation().createDrafts(sessionId, uploads, ordinary)
      if (!shell.addFiles(references, drafts.map(draft => draft.id))) {
        this.conversation().releaseDraftAttachments(drafts)
        return this.t('attachment.dropBlocked')
      }
      return null
    } catch (error: unknown) {
      if (error instanceof UnsupportedImageMediaTypeError) return this.t('image.unsupportedType')
      return error instanceof Error ? error.message : String(error)
    }
  }

  /**
   * Resolve the optional slash controller for composer chrome that launches
   * the shared candidate menu without typing a trigger.
   * @param id - session id.
   * @returns the resident controller, or undefined when no trigger provider is installed.
   */
  inputTriggers(id: SessionId): InputTriggerController | undefined {
    const binding = this.sessions().binding(id)
    return binding === undefined ? undefined : this.controller(binding.ctx)
  }

  /**
   * Default sink: prompt while the composer holds the sent draft. The session
   * is always a real host entity (materialized when its workspace was picked),
   * so there is exactly one path; a refused or failed prompt is an ordinary
   * prompt failure (banner via promptError, draft kept in the composer).
   */
  private sink(
    session: SessionFace,
    text: string,
    attachmentIds: readonly DraftAttachmentId[],
    mode: InputSubmitMode,
    signal: AbortSignal,
    accept: () => void,
  ): Promise<SubmitOutcome> {
    if (text === '' && attachmentIds.length === 0) {
      return session.prompt([], mode, signal).then(result => result.ok ? { kind: 'success' } : { kind: 'error' })
    }
    return this.conversation().sendSession(session, text, attachmentIds, mode, signal, accept)
  }

  /**
   * Submit pending rows in FIFO order. An Agent may stop or claim a row before its request arrives,
   * including during a repeated gesture. Ignore those two outcomes and report other failures once.
   * @param session - the addressed host session.
   * @param shell - the resident shell (notice outlet).
   */
  private async steerQueue(session: SessionFace, shell: SessionInputShell): Promise<void> {
    const inbox = session.projections.faceOf('inbox').getSnapshot() as InboxState | undefined
    const queued = inbox?.['next-turn'] ?? []
    if (queued.length === 0) return
    for (const item of queued) {
      const result = await session.updateQueue(item.id, { kind: 'steer' })
      if (result.ok) continue
      if (result.error.code === 'session/steer-unavailable' || result.error.code === 'session/queue-item-not-found') return
      shell.notify('error', this.t('queue.steerFailed'))
      return
    }
  }

  /**
   * Resolve the composer's optional trigger controller. Both accessors below
   * answer `undefined` across a Session-provider gap (boot ordering, a
   * client-plugin reload, or a withdrawn provider): the composer reads them
   * from store subscribers, where an absent menu face is an ordinary absence.
   * @param actx - Session-scope ctx of the composer.
   * @returns the resident controller, or undefined without a Session scope.
   */
  private controller(actx: Context): InputTriggerController | undefined {
    if (this.sessionsOrUndefined()?.sessionOf(actx) === undefined) return undefined
    const inputTriggers = this.rootCtx.get('inputTriggers') as InputTriggerServiceFace | undefined
    return inputTriggers?.sessionOf(actx)
  }

  /**
   * Resolve the composer's optional popup-select shell.
   * @param actx - Session-scope ctx of the composer.
   * @returns the dismissable popup, or undefined without a Session scope.
   */
  private popup(actx: Context): PopupDismissFace | undefined {
    if (this.sessionsOrUndefined()?.sessionOf(actx) === undefined) return undefined
    const command = this.rootCtx.get('commandUi') as CommandFace | undefined
    return command?.popupFor(actx)
  }

  /**
   * Read the Client Session object layer for an operation that must not proceed
   * without it: id-addressed entry points, and a binding check whose whole
   * purpose is to reject a stale handle. A missing service there is a failure.
   * @returns the live service.
   * @throws when no provider is installed.
   */
  private sessions(): ISessions {
    const sessions = this.rootCtx.get('sessions')
    if (sessions === undefined) throw new Error('conversation.input: sessions service unavailable')
    return sessions
  }

  /**
   * Read the same service for faces a live composer keeps asking for on its own
   * schedule. A provider gap is an ordinary absence here: the Session scope
   * outlives the service, so the answer is "nothing to resolve right now".
   * @returns the live service, or undefined without a provider.
   */
  private sessionsOrUndefined(): ISessions | undefined {
    return this.rootCtx.get('sessions')
  }

  private conversation(): ConversationAttachmentFace {
    const conversation = this.rootCtx.get('conversation') as ConversationAttachmentFace | undefined
    if (conversation === undefined) throw new Error('conversation.input: conversation service unavailable')
    return conversation
  }
}
