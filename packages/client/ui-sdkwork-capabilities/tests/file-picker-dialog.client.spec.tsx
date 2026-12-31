// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import type { DriveFileCatalog, DriveFileSummary } from '@deepseek-ai/dsh-client-ui-sdkwork-drive/client'
import type {
  KnowledgeBaseCatalog, KnowledgeDocumentContent, KnowledgeDocumentSummary,
} from '@deepseek-ai/dsh-client-ui-sdkwork-knowledge/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { zh } from '../src/client/locales.ts'
import { RemoteFilePickerError, type FileSourceDeps } from '../src/client/fileSources.ts'
import type { FilePickerRequest } from '../src/client/filePickerStore.ts'
import { FilePickerDialog, type FilePickerDialogProps } from '../src/client/FilePickerDialog.tsx'

const t = makeTranslate(zh)
const sessionId = 'session-1' as SessionId

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

function knowledgeDeps(options: {
  documents?: readonly KnowledgeDocumentSummary[]
  contents?: Readonly<Record<string, KnowledgeDocumentContent>>
} = {}) {
  const documents = options.documents ?? []
  const contents = options.contents ?? {}
  const listDocuments = vi.fn(async () => documents)
  const readDocument = vi.fn(async (id: string) => {
    const content = contents[id]
    if (content === undefined) throw new Error(`missing document ${id}`)
    return content
  })
  const catalog = {
    list: vi.fn(),
    retrieve: vi.fn(),
    listDocuments,
    readDocument,
    rag: {},
  } as unknown as KnowledgeBaseCatalog
  const addFiles = vi.fn((_sessionId: SessionId, _files: readonly File[]): string | null => null)
  const deps: FileSourceDeps = {
    driveFiles: () => undefined,
    knowledgeBases: () => catalog,
    addFiles,
  }
  return { deps, listDocuments, readDocument, addFiles }
}

function driveDeps(files: readonly DriveFileSummary[], downloads: Readonly<Record<string, File>>) {
  const list = vi.fn(async () => files)
  const download = vi.fn(async (id: string) => {
    const file = downloads[id]
    if (file === undefined) throw new Error(`missing Drive file ${id}`)
    return file
  })
  const catalog = { list, download } as unknown as DriveFileCatalog
  const addFiles = vi.fn((_sessionId: SessionId, _files: readonly File[]): string | null => null)
  const deps: FileSourceDeps = {
    driveFiles: () => catalog,
    knowledgeBases: () => undefined,
    addFiles,
  }
  return { deps, list, download, addFiles }
}

function mount(request: FilePickerRequest, deps: FileSourceDeps) {
  const onClose = vi.fn()
  const useStore = vi.fn((selector: (state: { request: FilePickerRequest | null }) => unknown) =>
    selector({ request }))
  render(<FilePickerDialog {...({
    useStore,
    deps,
    onClose,
    t,
  } as unknown as FilePickerDialogProps)} />)
  return { onClose }
}

const document = (id: string, title: string, spaceName: string, spaceKind: 'team' | 'personal'): KnowledgeDocumentSummary => ({
  id,
  title,
  spaceId: `${spaceKind}-space`,
  spaceName,
  spaceKind,
})

describe('FilePickerDialog — knowledge', () => {
  it('renders the reference-style centered dialog and adds the selected document as Markdown', async () => {
    const { deps, readDocument, addFiles } = knowledgeDeps({
      documents: [document('doc-1', 'Handbook.md', 'Team Handbook', 'team')],
      contents: {
        'doc-1': { id: 'doc-1', title: 'Handbook.md', markdown: '# Handbook\n\nBody' },
      },
    })
    const { onClose } = mount({ source: 'knowledge', sessionId }, deps)

    const dialog = screen.getByRole('dialog', { name: '从知识库中选择' })
    expect(within(dialog).getByRole('tab', { name: '最近' })).toBeTruthy()
    expect(within(dialog).getByRole('tab', { name: '我的资料' })).toBeTruthy()
    expect(within(dialog).getByRole('tab', { name: '团队空间' })).toBeTruthy()
    const search = within(dialog).getByRole('searchbox', { name: '搜索文档' }) as HTMLInputElement
    expect(search.placeholder).toBe('搜索文档')

    await vi.waitFor(() => { expect(within(dialog).getByText('Handbook.md')).toBeTruthy() })
    const grid = within(dialog).getByRole('grid', { name: '从知识库中选择' })
    expect(within(grid).getAllByRole('columnheader').map(cell => cell.textContent)).toEqual([
      '选择当前列表中的全部文件', '名称', '位置', '类型', '状态',
    ])
    const confirm = within(dialog).getByRole('button', { name: '确定' }) as HTMLButtonElement
    expect(confirm.disabled).toBe(true)
    expect(within(dialog).getByText('已选择 0 项')).toBeTruthy()

    fireEvent.click(within(grid).getByRole('checkbox', { name: '选择 Handbook.md' }))
    expect(confirm.disabled).toBe(false)
    expect(within(dialog).getByText('已选择 1 项')).toBeTruthy()
    fireEvent.click(confirm)

    await vi.waitFor(() => { expect(addFiles).toHaveBeenCalledTimes(1) })
    expect(readDocument).toHaveBeenCalledWith('doc-1', expect.any(AbortSignal))
    const [targetSession, files] = addFiles.mock.calls[0]!
    expect(targetSession).toBe(sessionId)
    expect(files).toHaveLength(1)
    expect(files[0]!.name).toBe('Handbook.md')
    expect(files[0]!.type).toBe('text/markdown;charset=utf-8')
    await expect(files[0]!.text()).resolves.toBe('# Handbook\n\nBody')
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('filters by personal/team tabs and searches the active tab', async () => {
    const { deps } = knowledgeDeps({
      documents: [
        document('doc-1', 'Personal note', 'My documents', 'personal'),
        document('doc-2', 'Team guide', 'Team Handbook', 'team'),
        document('doc-3', 'Team retrospective', 'Team Handbook', 'team'),
      ],
    })
    mount({ source: 'knowledge', sessionId }, deps)
    await vi.waitFor(() => { expect(screen.getByText('Personal note')).toBeTruthy() })
    const dialog = screen.getByRole('dialog')

    fireEvent.click(within(dialog).getByRole('tab', { name: '我的资料' }))
    expect(screen.getByText('Personal note')).toBeTruthy()
    expect(screen.queryByText('Team guide')).toBeNull()

    fireEvent.click(within(dialog).getByRole('tab', { name: '团队空间' }))
    expect(screen.queryByText('Personal note')).toBeNull()
    expect(screen.getByText('Team guide')).toBeTruthy()

    fireEvent.click(within(dialog).getByRole('tab', { name: '最近' }))
    fireEvent.change(within(dialog).getByRole('searchbox'), { target: { value: 'guide' } })
    expect(screen.getByText('Team guide')).toBeTruthy()
    expect(screen.queryByText('Personal note')).toBeNull()
    expect(screen.queryByText('Team retrospective')).toBeNull()

    fireEvent.change(within(dialog).getByRole('searchbox'), { target: { value: 'zzz' } })
    expect(within(dialog).getByText('没有匹配的文件')).toBeTruthy()
  })

  it('selects all visible rows and preserves selected rows across tabs', async () => {
    const { deps } = knowledgeDeps({
      documents: [
        document('doc-1', 'Personal note', 'My documents', 'personal'),
        document('doc-2', 'Team guide', 'Team Handbook', 'team'),
      ],
    })
    mount({ source: 'knowledge', sessionId }, deps)
    await vi.waitFor(() => { expect(screen.getByText('Team guide')).toBeTruthy() })
    const selectAll = screen.getByRole('checkbox', { name: '选择当前列表中的全部文件' }) as HTMLInputElement

    fireEvent.click(selectAll)
    expect(screen.getByText('已选择 2 项')).toBeTruthy()
    fireEvent.click(screen.getByRole('tab', { name: '我的资料' }))
    expect(screen.getByText('已选择 2 项')).toBeTruthy()
    expect(screen.getByRole('checkbox', { name: '选择 Personal note' })).toHaveProperty('checked', true)
  })

  it('shows localized load failure with retry, and keeps a composer refusal visible', async () => {
    const { deps, listDocuments, addFiles } = knowledgeDeps({
      documents: [document('doc-1', 'Handbook', 'Team Handbook', 'team')],
      contents: { 'doc-1': { id: 'doc-1', title: 'Handbook', markdown: '# Handbook' } },
    })
    listDocuments.mockRejectedValueOnce(new Error('offline'))
    mount({ source: 'knowledge', sessionId }, deps)
    const dialog = await screen.findByRole('dialog')
    await vi.waitFor(() => { expect(within(dialog).getByRole('alert').textContent).toContain('文件列表加载失败，请重试') })
    fireEvent.click(within(dialog).getByRole('button', { name: '重试' }))
    await vi.waitFor(() => { expect(within(dialog).getByText('Handbook')).toBeTruthy() })

    addFiles.mockReturnValueOnce('当前无法添加附件')
    fireEvent.click(within(dialog).getByRole('checkbox', { name: '选择 Handbook' }))
    fireEvent.click(within(dialog).getByRole('button', { name: '确定' }))
    await vi.waitFor(() => { expect(within(dialog).getByRole('alert').textContent).toBe('当前无法添加附件') })
    expect(addFiles).toHaveBeenCalledTimes(1)
    expect(screen.getByRole('dialog')).toBeTruthy()
  })

  it('classifies knowledge list and read failures with the localized knowledge copy', async () => {
    const { deps, listDocuments, readDocument, addFiles } = knowledgeDeps({
      documents: [document('doc-1', 'Handbook', 'Team Handbook', 'team')],
      contents: { 'doc-1': { id: 'doc-1', title: 'Handbook', markdown: '# Handbook' } },
    })
    listDocuments.mockRejectedValueOnce(Object.assign(new Error('runtime.tenantMissing'), { code: 'runtime.tenantMissing' }))
    mount({ source: 'knowledge', sessionId }, deps)
    const dialog = await screen.findByRole('dialog')
    await vi.waitFor(() => {
      expect(within(dialog).getByRole('alert').textContent).toContain('请先登录 SDKWork 后再选择知识库')
    })
    fireEvent.click(within(dialog).getByRole('button', { name: '重试' }))
    await vi.waitFor(() => { expect(within(dialog).getByText('Handbook')).toBeTruthy() })

    readDocument.mockRejectedValueOnce(Object.assign(new Error('expired'), { code: 'http.unauthorized', httpStatus: 401 }))
    fireEvent.click(within(dialog).getByRole('checkbox', { name: '选择 Handbook' }))
    fireEvent.click(within(dialog).getByRole('button', { name: '确定' }))
    await vi.waitFor(() => {
      expect(within(dialog).getByRole('alert').textContent).toContain('登录已失效，请重新登录 SDKWork 后重试')
    })
    expect(addFiles).not.toHaveBeenCalled()
  })

  it('maps every remote failure reason and keeps the generic fallback for unknown failures', async () => {
    const cases: { failure: unknown; message: string }[] = [
      { failure: new RemoteFilePickerError('unavailable'), message: '文件来源暂不可用，无法添加' },
      { failure: new RemoteFilePickerError('empty'), message: '文件列表加载失败，请重试' },
      { failure: Object.assign(new Error('forbidden'), { code: 'http.forbidden', httpStatus: 403 }), message: '没有权限访问该知识库，请切换账号或联系管理员后重试' },
      { failure: Object.assign(new Error('offline'), { code: 'network.offline' }), message: '网络不可用，请检查网络连接后重试' },
      { failure: Object.assign(new Error('down'), { code: 'api.unavailable' }), message: 'SDKWork 知识库服务暂不可用，请稍后重试' },
      { failure: new Error('unknown'), message: '文件列表加载失败，请重试' },
    ]
    for (const entry of cases) {
      const { deps, listDocuments } = knowledgeDeps()
      listDocuments.mockRejectedValueOnce(entry.failure)
      mount({ source: 'knowledge', sessionId }, deps)
      const dialog = await screen.findByRole('dialog')
      await vi.waitFor(() => {
        expect(within(dialog).getByRole('alert').textContent).toContain(entry.message)
      })
      cleanup()
    }
  })

  it('reports an empty knowledge document without calling the composer intake', async () => {
    const { deps, addFiles } = knowledgeDeps({
      documents: [document('doc-1', 'Empty', 'Team Handbook', 'team')],
      contents: { 'doc-1': { id: 'doc-1', title: 'Empty', markdown: '  \n' } },
    })
    mount({ source: 'knowledge', sessionId }, deps)
    await vi.waitFor(() => { expect(screen.getByText('Empty')).toBeTruthy() })
    fireEvent.click(screen.getByRole('checkbox', { name: '选择 Empty' }))
    fireEvent.click(screen.getByRole('button', { name: '确定' }))
    await vi.waitFor(() => { expect(screen.getByRole('alert').textContent).toBe('该知识库文档没有可添加的内容') })
    expect(addFiles).not.toHaveBeenCalled()
  })
})

describe('FilePickerDialog — Drive', () => {
  it('aligns Drive with the same modal and adds multiple selected files in one batch', async () => {
    const first = new File(['first'], 'Report.pdf', { type: 'application/pdf' })
    const second = new File(['second'], 'Notes.txt', { type: 'text/plain' })
    const { deps, list, download, addFiles } = driveDeps([
      {
        id: 'node-1',
        name: 'Report.pdf',
        spaceId: 'space-1',
        spaceName: 'Team Drive',
        spaceType: 'team',
        contentType: 'application/pdf',
        fileExtension: 'pdf',
        updatedAt: '2026-12-18T08:30:00Z',
      },
      {
        id: 'node-2',
        name: 'Notes.txt',
        spaceId: 'space-2',
        spaceName: 'My Drive',
        spaceType: 'personal',
        contentType: 'text/plain',
        fileExtension: 'txt',
        updatedAt: '2026-12-19T08:30:00Z',
      },
    ], { 'node-1': first, 'node-2': second })
    const { onClose } = mount({ source: 'drive', sessionId }, deps)
    const dialog = screen.getByRole('dialog', { name: '从网盘中选择' })
    expect(within(dialog).getByRole('tab', { name: '我的网盘' })).toBeTruthy()
    expect(within(dialog).getByPlaceholderText('搜索文件')).toBeTruthy()
    await vi.waitFor(() => { expect(within(dialog).getByText('Report.pdf')).toBeTruthy() })
    expect(list).toHaveBeenCalledWith(expect.any(AbortSignal))
    const grid = within(dialog).getByRole('grid', { name: '从网盘中选择' })
    expect(within(grid).getAllByRole('columnheader').map(cell => cell.textContent)).toEqual([
      '选择当前列表中的全部文件', '名称', '位置', '类型', '更新时间',
    ])
    expect(within(grid).getAllByText('PDF')).toHaveLength(1)
    expect(within(grid).getByText('Team Drive')).toBeTruthy()

    fireEvent.click(within(grid).getByRole('checkbox', { name: '选择 Report.pdf' }))
    fireEvent.click(within(grid).getByRole('checkbox', { name: '选择 Notes.txt' }))
    expect(within(dialog).getByText('已选择 2 项')).toBeTruthy()
    fireEvent.click(within(dialog).getByRole('button', { name: '确定' }))

    await vi.waitFor(() => { expect(addFiles).toHaveBeenCalledTimes(1) })
    expect(download).toHaveBeenCalledTimes(2)
    expect(download.mock.calls.map(call => call[0])).toEqual(['node-1', 'node-2'])
    const [, files] = addFiles.mock.calls[0]!
    expect(files).toEqual([first, second])
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('filters Drive files into My Drive and Team spaces and fades unavailable sources', async () => {
    const { deps } = driveDeps([
      { id: 'p', name: 'Personal.pdf', spaceId: 'personal', spaceType: 'personal' },
      { id: 't', name: 'Team.pdf', spaceId: 'team', spaceType: 'team' },
      { id: 'o', name: 'Other.pdf', spaceId: 'other', spaceType: 'ai_generated' },
    ], {})
    mount({ source: 'drive', sessionId }, deps)
    await vi.waitFor(() => { expect(screen.getByText('Personal.pdf')).toBeTruthy() })
    fireEvent.click(screen.getByRole('tab', { name: '我的网盘' }))
    expect(screen.getByText('Personal.pdf')).toBeTruthy()
    expect(screen.queryByText('Team.pdf')).toBeNull()
    fireEvent.click(screen.getByRole('tab', { name: '团队空间' }))
    expect(screen.getByText('Team.pdf')).toBeTruthy()
    expect(screen.getByText('Other.pdf')).toBeTruthy()
    expect(screen.queryByText('Personal.pdf')).toBeNull()
  })
})
