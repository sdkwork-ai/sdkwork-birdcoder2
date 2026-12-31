import { describe, expect, it, vi } from 'vitest'
import type { DriveFileCatalog, DriveFileSummary } from '@deepseek-ai/dsh-client-ui-sdkwork-drive/client'
import type {
  KnowledgeBaseCatalog, KnowledgeDocumentContent, KnowledgeDocumentSummary,
} from '@deepseek-ai/dsh-client-ui-sdkwork-knowledge/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { createFilePickerUiStore } from '../src/client/filePickerStore.ts'
import type { FileSourceDeps } from '../src/client/fileSources.ts'
import {
  knowledgeDocumentFileName, loadRemoteFileEntries, readRemoteFiles, RemoteFilePickerError,
} from '../src/client/fileSources.ts'

function deps(overrides: Partial<FileSourceDeps> = {}): FileSourceDeps {
  return {
    driveFiles: () => undefined,
    knowledgeBases: () => undefined,
    addFiles: () => null,
    ...overrides,
  }
}

describe('remote file entries', () => {
  it('normalizes Drive files with space, kind, type, extension, and update metadata', async () => {
    const list = vi.fn(async () => [{
      id: 'node-1',
      name: 'Report.pdf',
      spaceId: 'space-1',
      spaceName: 'Team Drive',
      contentType: 'application/pdf',
      contentLength: '42',
      spaceType: 'team',
      fileExtension: 'pdf',
      updatedAt: '2026-12-18T08:30:00Z',
    } satisfies DriveFileSummary])
    const catalog = { list, download: vi.fn() } as unknown as DriveFileCatalog
    const signal = new AbortController().signal

    await expect(loadRemoteFileEntries('drive', deps({ driveFiles: () => catalog }), signal)).resolves.toEqual([{
      id: 'node-1',
      name: 'Report.pdf',
      location: 'Team Drive',
      category: 'team',
      mimeType: 'application/pdf',
      extension: 'pdf',
      updatedAt: '2026-12-18T08:30:00Z',
    }])
    expect(list).toHaveBeenCalledWith(signal)
  })

  it('normalizes knowledge documents with their space kind and MIME type', async () => {
    const listDocuments = vi.fn(async () => [
      {
        id: 'doc-1',
        title: 'Handbook',
        spaceId: 'kb-1',
        spaceName: 'Team Handbook',
        spaceKind: 'team',
        mimeType: 'text/markdown',
      },
      {
        id: 'doc-2',
        title: 'Loose note',
        spaceId: 'kb-2',
        spaceKind: 'personal',
      },
    ] satisfies KnowledgeDocumentSummary[])
    const catalog = {
      list: vi.fn(),
      retrieve: vi.fn(),
      listDocuments,
      readDocument: vi.fn(),
      rag: {},
    } as unknown as KnowledgeBaseCatalog
    const signal = new AbortController().signal

    await expect(loadRemoteFileEntries('knowledge', deps({ knowledgeBases: () => catalog }), signal)).resolves.toEqual([
      {
        id: 'doc-1',
        name: 'Handbook',
        location: 'Team Handbook',
        category: 'team',
        mimeType: 'text/markdown',
      },
      {
        id: 'doc-2',
        name: 'Loose note',
        location: '',
        category: 'personal',
      },
    ])
    expect(listDocuments).toHaveBeenCalledWith(signal)
  })

  it('reports unavailable catalogs with a typed reason', async () => {
    const signal = new AbortController().signal
    await expect(loadRemoteFileEntries('drive', deps(), signal)).rejects.toMatchObject({
      name: 'RemoteFilePickerError',
      reason: 'unavailable',
    })
    await expect(loadRemoteFileEntries('knowledge', deps(), signal)).rejects.toBeInstanceOf(RemoteFilePickerError)
    await expect(loadRemoteFileEntries('knowledge', deps(), signal)).rejects.toMatchObject({ reason: 'unavailable' })
  })

  it('classifies knowledge catalog and document failures and preserves a typed picker error', async () => {
    const signal = new AbortController().signal
    const typed = new RemoteFilePickerError('unavailable')
    const failingCatalog = (listDocuments: () => Promise<never>, readDocument: () => Promise<never>) => ({
      list: vi.fn(), retrieve: vi.fn(), listDocuments, readDocument, rag: {},
    }) as unknown as KnowledgeBaseCatalog

    await expect(loadRemoteFileEntries(
      'knowledge',
      deps({ knowledgeBases: () => failingCatalog(async () => { throw typed }, vi.fn()) }),
      signal,
    )).rejects.toBe(typed)
    await expect(loadRemoteFileEntries(
      'knowledge',
      deps({ knowledgeBases: () => failingCatalog(async () => { throw Object.assign(new Error('offline'), { code: 'network.offline' }) }, vi.fn()) }),
      signal,
    )).rejects.toMatchObject({ reason: 'offline' })
    await expect(loadRemoteFileEntries(
      'knowledge',
      deps({ knowledgeBases: () => failingCatalog(async () => { throw new Error('unknown') }, vi.fn()) }),
      signal,
    )).rejects.toThrow('unknown')
    await expect(readRemoteFiles(
      'knowledge',
      ['doc-1'],
      deps({ knowledgeBases: () => failingCatalog(vi.fn(), async () => { throw Object.assign(new Error('expired'), { code: 'http.unauthorized', httpStatus: 401 }) }) }),
    )).rejects.toMatchObject({ reason: 'unauthorized' })
  })
})

describe('remote file materialization', () => {
  it('downloads selected Drive files in order and returns browser Files', async () => {
    const files = [
      new File(['one'], 'one.txt', { type: 'text/plain' }),
      new File(['two'], 'two.txt', { type: 'text/plain' }),
    ]
    const download = vi.fn(async (id: string) => files[id === 'a' ? 0 : 1]!)
    const catalog = { list: vi.fn(), download } as unknown as DriveFileCatalog

    const result = await readRemoteFiles('drive', ['a', 'b'], deps({ driveFiles: () => catalog }))

    expect(result).toEqual(files)
    expect(download.mock.calls.map(call => call[0])).toEqual(['a', 'b'])
  })

  it('reads knowledge Markdown as a safe-named Markdown File', async () => {
    const readDocument = vi.fn(async (id: string) => {
      const contents: Record<string, KnowledgeDocumentContent> = {
        'doc-1': { id, title: 'Release/Notes', markdown: '# Release notes\n\nShipped.' },
        'doc-2': { id, title: 'Empty', markdown: '  \n' },
      }
      return contents[id]!
    })
    const catalog = {
      list: vi.fn(),
      retrieve: vi.fn(),
      listDocuments: vi.fn(),
      readDocument,
      rag: {},
    } as unknown as KnowledgeBaseCatalog
    const source = deps({ knowledgeBases: () => catalog })

    const files = await readRemoteFiles('knowledge', ['doc-1'], source)

    expect(files).toHaveLength(1)
    expect(files[0]!.name).toBe('Release_Notes.md')
    expect(files[0]!.type).toBe('text/markdown;charset=utf-8')
    await expect(files[0]!.text()).resolves.toBe('# Release notes\n\nShipped.')
    expect(readDocument).toHaveBeenCalledWith('doc-1', expect.any(AbortSignal))
    await expect(readRemoteFiles('knowledge', ['doc-2'], source)).rejects.toMatchObject({ reason: 'empty' })
  })

  it('sanitizes illegal Windows file-name characters and always ends in .md', () => {
    expect(knowledgeDocumentFileName('a<b>c:d"e/f\\g|h?i*')).toBe('a_b_c_d_e_f_g_h_i_.md')
    expect(knowledgeDocumentFileName('Notes.MD')).toBe('Notes.MD')
    expect(knowledgeDocumentFileName('   ')).toBe('knowledge-document.md')
  })

  it('refuses materialization when the selected source disappeared', async () => {
    await expect(readRemoteFiles('drive', ['a'], deps())).rejects.toMatchObject({ reason: 'unavailable' })
    await expect(readRemoteFiles('knowledge', ['a'], deps())).rejects.toMatchObject({ reason: 'unavailable' })
    await expect(readRemoteFiles('drive', [], deps())).resolves.toEqual([])
  })
})

describe('file picker store', () => {
  it('opens one request and clears it on close', () => {
    const store = createFilePickerUiStore().create()
    expect(store.getSnapshot()).toEqual({ request: null })
    const request = { source: 'knowledge' as const, sessionId: 'session-1' as SessionId }
    store.actions.openPicker(request)
    expect(store.getSnapshot()).toEqual({ request })
    store.actions.closePicker()
    expect(store.getSnapshot()).toEqual({ request: null })
  })
})
