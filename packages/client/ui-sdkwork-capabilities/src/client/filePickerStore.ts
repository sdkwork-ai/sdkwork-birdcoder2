/**
 * Composer file picker UI state shared by the Add-menu actions and the
 * shell.overlay dialog host. The request carries the target Session and remote
 * source; catalog rows, search, and selection stay local to the dialog mount.
 */
import { defineStore, type EngineStoreHandle } from '@deepseek-ai/dsh-client-store'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { RemoteFileSource } from './fileSources.ts'

/** One picker opening addressed to a Session and remote file source. */
export interface FilePickerRequest {
  readonly source: RemoteFileSource
  readonly sessionId: SessionId
}

/** Shared file picker surface state. */
export interface FilePickerUiState {
  /** The picker to show, or null while closed. */
  request: FilePickerRequest | null
}

/** Declared action shape giving the exported factory a stable return type. */
type FilePickerUiActions = {
  openPicker: (draft: FilePickerUiState, request: FilePickerRequest) => void
  closePicker: (draft: FilePickerUiState) => void
}

/**
 * Declares the file picker request state and its open/close actions.
 * @returns the store handle.
 */
export function createFilePickerUiStore(): EngineStoreHandle<FilePickerUiState, FilePickerUiActions> {
  return defineStore({
    init: (): FilePickerUiState => ({ request: null }),
    actions: {
      openPicker: (draft, request) => { draft.request = request },
      closePicker: (draft) => { draft.request = null },
    },
  })
}
