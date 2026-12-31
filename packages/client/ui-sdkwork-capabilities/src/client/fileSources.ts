/**
 * Remote file catalog adapters for the composer file picker.
 *
 * The picker keeps source-specific catalog calls here: the shared dialog only
 * renders normalized rows, while Drive nodes and Knowledge Base documents keep
 * their own download and Markdown conversion paths before entering the normal
 * composer attachment pipeline.
 */
import type { DriveFileCatalog } from '@deepseek-ai/dsh-client-ui-sdkwork-drive/client'
import type { KnowledgeBaseCatalog } from '@deepseek-ai/dsh-client-ui-sdkwork-knowledge/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { classifyKnowledgeFailure } from './knowledgeFailure.ts'

/** Remote file sources offered by the composer's File submenu. */
export type RemoteFileSource = 'drive' | 'knowledge'

/** File source capabilities shared by the rows and the picker dialog. */
export interface FileSourceDeps {
  /** @returns the Drive file catalog, or undefined when Drive is unavailable. */
  driveFiles(): DriveFileCatalog | undefined
  /** @returns the Knowledge Base catalog, or undefined when it is unavailable. */
  knowledgeBases(): KnowledgeBaseCatalog | undefined
  /**
   * Add files to the target Session's draft through the composer intake path.
   * @param sessionId - target session.
   * @param files - files to upload or reference.
   * @returns localized refusal text when the draft rejects the batch, else null.
   */
  addFiles(sessionId: SessionId, files: readonly File[]): string | null
}

/** Picker grouping for one remote file. */
export type RemoteFileCategory = 'personal' | 'team' | 'other'

/** One normalized row shown by the shared file picker dialog. */
export interface RemoteFileEntry {
  readonly id: string
  readonly name: string
  readonly location: string
  readonly category: RemoteFileCategory
  readonly mimeType?: string
  readonly extension?: string
  readonly updatedAt?: string
}

/** User-visible failure reason owned by the source adapter. */
export type RemoteFilePickerErrorReason =
  | 'unavailable'
  | 'empty'
  | 'signedOut'
  | 'unauthorized'
  | 'offline'
  | 'serviceUnavailable'

/** Typed failure the dialog can translate without exposing SDK diagnostics. */
export class RemoteFilePickerError extends Error {
  /**
   * @param reason - translation key selection for the failure.
   * @param options - optional underlying cause for diagnostics.
   */
  constructor(readonly reason: RemoteFilePickerErrorReason, options?: ErrorOptions) {
    super(reason, options)
    this.name = 'RemoteFilePickerError'
  }
}

/**
 * Wrap a rejected Knowledge Base operation in the picker's typed failure when
 * its SDKWork code identifies a localized reason; an unclassified failure stays
 * untouched for the dialog's generic failure copy.
 * @param error - the rejection from a knowledge catalog call.
 * @returns a classified picker error, or the original rejection.
 */
function knowledgePickerError(error: unknown): unknown {
  if (error instanceof RemoteFilePickerError) return error
  const kind = classifyKnowledgeFailure(error)
  if (kind === undefined) return error
  return new RemoteFilePickerError(kind, { cause: error })
}

/**
 * Resolve the knowledge catalog only when it also exposes the document
 * catalog used by the knowledge-file source.
 * @param deps - file source capabilities.
 * @returns the catalog, or undefined for a catalog without document access.
 */
export function knowledgeDocumentCatalog(deps: FileSourceDeps): KnowledgeBaseCatalog | undefined {
  const catalog = deps.knowledgeBases()
  return catalog !== undefined
    && typeof catalog.listDocuments === 'function'
    && typeof catalog.readDocument === 'function'
    ? catalog
    : undefined
}

/**
 * Turn a knowledge document title into a safe Markdown attachment name.
 * @param title - document title reported by the knowledge application.
 * @returns a non-empty file name with a single `.md` suffix.
 */
export function knowledgeDocumentFileName(title: string): string {
  const sanitized = title
    .replace(/[<>:"/\\|?*\u0000-\u001F]/gu, '_')
    .replace(/[. ]+$/u, '')
    .trim()
  const name = sanitized.slice(0, 120).replace(/[. ]+$/u, '') || 'knowledge-document'
  return /\.md$/iu.test(name) ? name : `${name}.md`
}

/**
 * Load and normalize the rows for one file source.
 * @param source - remote file source to read.
 * @param deps - file source capabilities.
 * @param signal - cancels the catalog requests.
 * @returns normalized rows for the picker.
 */
export async function loadRemoteFileEntries(
  source: RemoteFileSource,
  deps: FileSourceDeps,
  signal: AbortSignal,
): Promise<readonly RemoteFileEntry[]> {
  signal.throwIfAborted()
  if (source === 'drive') {
    const catalog = deps.driveFiles()
    if (catalog === undefined) throw new RemoteFilePickerError('unavailable')
    const files = await catalog.list(signal)
    signal.throwIfAborted()
    return files.map(file => ({
      id: file.id,
      name: file.name,
      location: file.spaceName ?? '',
      category: file.spaceType === 'personal'
        ? 'personal'
        : file.spaceType === undefined ? 'other' : 'team',
      ...(file.contentType === undefined ? {} : { mimeType: file.contentType }),
      ...(file.fileExtension === undefined ? {} : { extension: file.fileExtension }),
      ...(file.updatedAt === undefined ? {} : { updatedAt: file.updatedAt }),
    }))
  }
  const catalog = knowledgeDocumentCatalog(deps)
  if (catalog === undefined) throw new RemoteFilePickerError('unavailable')
  let documents: Awaited<ReturnType<KnowledgeBaseCatalog['listDocuments']>>
  try {
    documents = await catalog.listDocuments(signal)
  } catch (error) {
    throw knowledgePickerError(error)
  }
  signal.throwIfAborted()
  return documents.map(document => ({
    id: document.id,
    name: document.title,
    location: document.spaceName ?? '',
    category: document.spaceKind === 'personal'
      ? 'personal'
      : document.spaceKind === 'team' ? 'team' : 'other',
    ...(document.mimeType === undefined ? {} : { mimeType: document.mimeType }),
  }))
}

/**
 * Download or materialize the selected rows as browser Files in selection
 * order. The caller adds the batch through the shared composer intake path.
 * @param source - remote file source to read.
 * @param ids - selected row ids, in the order to add.
 * @param deps - file source capabilities.
 * @returns browser files ready for `conversation.input.addFiles`.
 */
export async function readRemoteFiles(
  source: RemoteFileSource,
  ids: readonly string[],
  deps: FileSourceDeps,
): Promise<File[]> {
  if (ids.length === 0) return []
  if (source === 'drive') {
    const catalog = deps.driveFiles()
    if (catalog === undefined) throw new RemoteFilePickerError('unavailable')
    const files: File[] = []
    for (const id of ids) files.push(await catalog.download(id))
    return files
  }
  const catalog = knowledgeDocumentCatalog(deps)
  if (catalog === undefined) throw new RemoteFilePickerError('unavailable')
  const files: File[] = []
  for (const id of ids) {
    let document: Awaited<ReturnType<KnowledgeBaseCatalog['readDocument']>>
    try {
      document = await catalog.readDocument(id, new AbortController().signal)
    } catch (error) {
      throw knowledgePickerError(error)
    }
    if (document.markdown.trim() === '') throw new RemoteFilePickerError('empty')
    files.push(new File([document.markdown], knowledgeDocumentFileName(document.title), {
      type: 'text/markdown;charset=utf-8',
    }))
  }
  return files
}
