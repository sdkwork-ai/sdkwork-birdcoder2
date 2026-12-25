import { describe, expect, it, vi, type Mock } from 'vitest'
import type { McpManagedServerView, SkillEntry } from '@deepseek-ai/dsh-api-remotes/client'
import type { CommandContribution, PopupSelectSpec } from '@deepseek-ai/dsh-client-ui-commands/client'
import type { ClientSessionContext } from '@deepseek-ai/dsh-client-ui-input-trigger/client'
import type { TranslateNS } from '@deepseek-ai/dsh-client-locale/client'
import type { DriveFileCatalog, DriveFileSummary } from '@deepseek-ai/dsh-client-ui-sdkwork-drive/client'
import type {
  KnowledgeBaseCatalog, KnowledgeBaseSummary, KnowledgeDocumentContent, KnowledgeDocumentSummary,
  KnowledgeRagSelection,
} from '@deepseek-ai/dsh-client-ui-sdkwork-knowledge/client'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { zh } from '../src/client/locales.ts'
import {
  createCapabilityRows, type CapabilityRowDeps,
} from '../src/client/rows.ts'

const t: TranslateNS<'composerCapabilities'> = makeTranslate(zh)

const session: ClientSessionContext = { sessionId: 'session-1' as SessionId }

const skill: SkillEntry = {
  name: 'code-review',
  description: 'Review a diff',
  userInvocable: true,
  modelInvocable: true,
  source: 'user',
  provider: 'filesystem',
}

const server: McpManagedServerView = {
  name: 'github',
  configured: true,
  status: { state: 'connected', toolCount: 3, connectedAt: 1 },
}

/** Build an in-memory selection store for the knowledge row tests. */
function createRagStore(): KnowledgeBaseCatalog['rag'] {
  let bySession: Record<string, KnowledgeRagSelection> = {}
  const listeners = new Set<() => void>()
  const notify = () => { for (const listener of listeners) listener() }
  const assign = (sessionId: string, selection: KnowledgeRagSelection | undefined) => {
    const next = { ...bySession }
    if (selection === undefined) Reflect.deleteProperty(next, sessionId)
    else next[sessionId] = selection
    bySession = next
    notify()
  }
  return {
    getSnapshot: () => ({ bySession }),
    subscribe(listener) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    get(sessionId) {
      return sessionId === undefined ? undefined : bySession[sessionId]
    },
    toggleAll(sessionId) {
      assign(sessionId, bySession[sessionId]?.mode === 'all' ? undefined : { mode: 'all' })
    },
    toggleSpace(sessionId, space) {
      const current = bySession[sessionId]
      if (current?.mode === 'all') {
        assign(sessionId, { mode: 'spaces', spaces: [space] })
        return
      }
      const spaces = [...(current?.spaces ?? [])]
      const index = spaces.findIndex(candidate => candidate.id === space.id)
      if (index >= 0) spaces.splice(index, 1)
      else spaces.push(space)
      assign(sessionId, spaces.length === 0 ? undefined : { mode: 'spaces', spaces })
    },
    clear(sessionId) {
      if (sessionId === undefined) {
        bySession = {}
        notify()
        return
      }
      assign(sessionId, undefined)
    },
  }
}

interface Harness {
  readonly deps: CapabilityRowDeps
  readonly catalog: {
    list: Mock<KnowledgeBaseCatalog['list']>
    retrieve: Mock<KnowledgeBaseCatalog['retrieve']>
    listDocuments: Mock<KnowledgeBaseCatalog['listDocuments']>
    readDocument: Mock<KnowledgeBaseCatalog['readDocument']>
  }
  readonly drive: {
    list: Mock<DriveFileCatalog['list']>
    download: Mock<DriveFileCatalog['download']>
  }
  readonly rag: KnowledgeBaseCatalog['rag']
  readonly appendDraft: ReturnType<typeof vi.fn>
  readonly addFiles: ReturnType<typeof vi.fn>
}

/**
 * Build one row harness.
 * @param overrides - dependency overrides for the case under test.
 * @param capabilities - knowledge base catalog behavior for the case under test.
 * @returns the deps plus the spies a case asserts on.
 */
function harness(
  overrides: Partial<CapabilityRowDeps> = {},
  capabilities: {
    bases?: readonly KnowledgeBaseSummary[]
    documents?: readonly KnowledgeDocumentSummary[]
    documentContents?: Readonly<Record<string, KnowledgeDocumentContent>>
    driveFiles?: readonly DriveFileSummary[]
    driveDownloads?: Readonly<Record<string, File>>
  } = {},
): Harness {
  const bases = capabilities.bases ?? []
  const documents = capabilities.documents ?? []
  const driveFiles = capabilities.driveFiles ?? []
  const catalog = {
    list: vi.fn(async () => bases),
    retrieve: vi.fn(async () => []),
    listDocuments: vi.fn(async () => documents),
    readDocument: vi.fn(async (id: string) => {
      const content = capabilities.documentContents?.[id]
      if (content === undefined) throw new Error(`missing document ${id}`)
      return content
    }),
  }
  const drive = {
    list: vi.fn(async () => driveFiles),
    download: vi.fn(async (id: string) => {
      const file = capabilities.driveDownloads?.[id]
      if (file === undefined) throw new Error(`missing Drive file ${id}`)
      return file
    }),
  }
  const rag = createRagStore()
  const appendDraft = vi.fn()
  const addFiles = vi.fn((_sessionId: SessionId, _files: readonly File[]): string | null => null)
  const deps: CapabilityRowDeps = {
    t,
    available: () => true,
    loadSkills: async () => [skill],
    loadMcpServers: async () => [server],
    knowledgeBases: () => ({
      list: catalog.list,
      retrieve: catalog.retrieve,
      listDocuments: catalog.listDocuments,
      readDocument: catalog.readDocument,
      rag,
    }),
    driveFiles: () => drive,
    addFiles,
    readDraft: () => '',
    appendDraft,
    ...overrides,
  }
  return { deps, catalog, drive, rag, appendDraft, addFiles }
}

/**
 * Narrow one contribution to its popupSelect spec.
 * @param row - contribution under test.
 * @returns the popup spec.
 */
function popupOf(row: CommandContribution): PopupSelectSpec {
  if (row.ui.kind !== 'popupSelect') throw new Error('expected a popupSelect contribution')
  return row.ui
}

function signal(): AbortSignal {
  return new AbortController().signal
}

describe('capability rows', () => {
  it('registers the three top-level rows and two File submenu rows with localized copy', () => {
    const { deps } = harness()
    const rows = createCapabilityRows(deps)

    expect(rows.map(row => row.name)).toEqual([
      'skills', 'mcp', 'knowledge', 'file.drive', 'file.knowledge',
    ])
    expect(rows.map(row => row.label?.())).toEqual([
      '技能', 'MCP', '知识库', '网盘文件', '知识库文件',
    ])
    expect(rows.map(row => row.description?.())).toEqual([
      '选一条技能，把它的调用插入本轮输入',
      '关联一个 MCP 服务器，让本轮使用它的工具',
      '选择本会话用于 RAG 检索的知识库；可多选，也可选择全部知识',
      '从网盘选择一个文件加入当前会话',
      '从知识库选择一个文档，作为 Markdown 文件加入当前会话',
    ])
    for (const row of rows) {
      expect(row.icon).toBeTypeOf('function')
      expect(row.available(session)).toBe(true)
    }
  })

  it('asks the deployment whether a session may carry a pick', () => {
    const { deps } = harness({ available: () => false })
    for (const row of createCapabilityRows(deps)) expect(row.available(session)).toBe(false)
  })

  it('hides the knowledge row when the deployment has no Knowledge Base', () => {
    const { deps } = harness({ knowledgeBases: () => undefined })
    const rows = createCapabilityRows(deps)
    expect(rows[0]?.available(session)).toBe(true)
    expect(rows[1]?.available(session)).toBe(true)
    expect(rows[2]?.available(session)).toBe(false)
  })
})

describe('skill row', () => {
  it('loads the catalog for this session and maps the rows', async () => {
    const loadSkills = vi.fn(async () => [skill])
    const { deps } = harness({ loadSkills })
    const popup = popupOf(createCapabilityRows(deps)[0])
    const controller = new AbortController()

    await expect(popup.options(session, controller.signal)).resolves.toEqual([
      { id: 'code-review', label: 'code-review', detail: 'Review a diff' },
    ])
    expect(loadSkills).toHaveBeenCalledWith(session.sessionId, controller.signal)
    expect(popup.searchLabels?.()).toEqual({
      placeholder: '搜索技能…',
      empty: '没有可用的技能',
      noResults: '没有匹配项',
    })
    // The shell owns the matching rule now (one multilingual fuzzy filter over
    // labels, substring over details), so a row states copy and rows only.
    expect(popup).not.toHaveProperty('searchMode')
  })

  it('marks a skill the draft already invokes', async () => {
    const { deps } = harness({ readDraft: () => '/code-review now' })
    const popup = popupOf(createCapabilityRows(deps)[0])
    await expect(popup.options(session, signal())).resolves.toMatchObject([{ active: true }])
  })

  it('reports the retryable failure and drops a superseded opening', async () => {
    const failure = harness({ loadSkills: async () => { throw new Error('offline') } })
    const failing = popupOf(createCapabilityRows(failure.deps)[0])
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    await expect(failing.options(session, signal())).rejects.toThrow('目录加载失败，请重试')
    expect(errorSpy).toHaveBeenCalled()

    const controller = new AbortController()
    const aborted = harness({
      loadSkills: async () => {
        controller.abort()
        throw new Error('aborted')
      },
    })
    const superseded = popupOf(createCapabilityRows(aborted.deps)[0])
    await expect(superseded.options(session, controller.signal)).resolves.toEqual([])
    errorSpy.mockRestore()
  })

  it('inserts the chosen skill gesture', async () => {
    const { deps, appendDraft } = harness()
    const popup = popupOf(createCapabilityRows(deps)[0])
    await popup.onSelect({ id: 'code-review', label: 'code-review' }, session)
    expect(appendDraft).toHaveBeenCalledWith(session.sessionId, '/code-review ')
  })
})

describe('MCP row', () => {
  it('lists the managed servers and inserts the chosen server directive', async () => {
    const { deps, appendDraft } = harness()
    const popup = popupOf(createCapabilityRows(deps)[1])

    await expect(popup.options(session, signal())).resolves.toEqual([
      { id: 'github', label: 'github', detail: '已连接 · 3 个工具 · 工具前缀 mcp__github__' },
    ])
    expect(popup.searchLabels?.()).toEqual({
      placeholder: '搜索MCP…',
      empty: '还没有连接 MCP 服务器',
      noResults: '没有匹配项',
    })

    await popup.onSelect({ id: 'github', label: 'github' }, session)
    expect(appendDraft).toHaveBeenCalledWith(
      session.sessionId,
      '请使用 MCP 服务器「github」的工具（mcp__github__）来完成这条输入。\n',
    )
  })
})

describe('knowledge row', () => {
  const allRow = {
    id: '__sdkwork_all_knowledge__',
    label: '全部知识',
    detail: '检索你可以访问的全部知识库',
  }

  it('lists the all-knowledge row before the grouped knowledge bases', async () => {
    const { deps, catalog } = harness({}, {
      bases: [{ id: '11', name: 'Team Handbook', kind: 'team', documentCount: 2 }],
    })
    const popup = popupOf(createCapabilityRows(deps)[2])
    const controller = new AbortController()

    await expect(popup.options(session, controller.signal)).resolves.toEqual([
      allRow,
      {
        id: '11',
        label: 'Team Handbook',
        detail: '2 个文档',
        group: { name: 'team', label: '团队知识库' },
      },
    ])
    expect(catalog.list).toHaveBeenCalledWith(controller.signal)
  })

  it('fails the popup and the pick when the catalog disappeared after the menu opened', async () => {
    const { deps } = harness({ knowledgeBases: () => undefined })
    const popup = popupOf(createCapabilityRows(deps)[2])
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    await expect(popup.options(session, signal())).rejects.toThrow('知识库暂不可用，无法关联')
    await expect(popup.onSelect({ id: '11', label: 'KB' }, session)).rejects.toThrow('知识库暂不可用，无法关联')
    errorSpy.mockRestore()
  })

  it('toggles one space in the conversation scope and never edits the draft', async () => {
    const { deps, rag, appendDraft } = harness()
    const popup = popupOf(createCapabilityRows(deps)[2])

    await popup.onSelect({ id: '11', label: 'Team Handbook' }, session)
    expect(rag.get(session.sessionId)).toEqual({
      mode: 'spaces',
      spaces: [{ id: '11', name: 'Team Handbook' }],
    })
    await popup.onSelect({ id: '11', label: 'Team Handbook' }, session)
    expect(rag.get(session.sessionId)).toBeUndefined()
    expect(appendDraft).not.toHaveBeenCalled()
  })

  it('collects several spaces and lets the all-knowledge row replace then clear the scope', async () => {
    const { deps, rag } = harness()
    const popup = popupOf(createCapabilityRows(deps)[2])

    await popup.onSelect({ id: '11', label: 'Handbook' }, session)
    await popup.onSelect({ id: '22', label: 'Notes' }, session)
    expect(rag.get(session.sessionId)).toEqual({
      mode: 'spaces',
      spaces: [{ id: '11', name: 'Handbook' }, { id: '22', name: 'Notes' }],
    })

    await popup.onSelect({ id: '__sdkwork_all_knowledge__', label: '全部知识' }, session)
    expect(rag.get(session.sessionId)).toEqual({ mode: 'all' })

    await popup.onSelect({ id: '11', label: 'Handbook' }, session)
    expect(rag.get(session.sessionId)).toEqual({
      mode: 'spaces',
      spaces: [{ id: '11', name: 'Handbook' }],
    })

    await popup.onSelect({ id: '__sdkwork_all_knowledge__', label: '全部知识' }, session)
    await popup.onSelect({ id: '__sdkwork_all_knowledge__', label: '全部知识' }, session)
    expect(rag.get(session.sessionId)).toBeUndefined()
  })

  it('marks the conversation scope in the next opening and keeps sessions separate', async () => {
    const { deps } = harness({}, {
      bases: [
        { id: '11', name: 'Team Handbook', kind: 'team' },
        { id: '22', name: 'Personal Notes', kind: 'personal' },
      ],
    })
    const popup = popupOf(createCapabilityRows(deps)[2])
    const other: ClientSessionContext = { sessionId: 'session-2' as SessionId }

    await popup.onSelect({ id: '11', label: 'Team Handbook' }, session)
    await popup.onSelect({ id: '22', label: 'Personal Notes' }, session)

    expect((await popup.options(session, signal())).map(option => [option.id, option.active === true])).toEqual([
      ['__sdkwork_all_knowledge__', false],
      ['11', true],
      ['22', true],
    ])
    expect((await popup.options(other, signal())).map(option => [option.id, option.active === true])).toEqual([
      ['__sdkwork_all_knowledge__', false],
      ['11', false],
      ['22', false],
    ])
  })

  it('lists knowledge bases when the catalog predates the RAG selection store', async () => {
    const { deps, catalog } = harness({}, {
      bases: [{ id: '11', name: 'Team Handbook', kind: 'team' }],
    })
    const old: Omit<KnowledgeBaseCatalog, 'rag'> = {
      list: catalog.list,
      retrieve: catalog.retrieve,
      listDocuments: catalog.listDocuments,
      readDocument: catalog.readDocument,
    }
    const popup = popupOf(createCapabilityRows({
      ...deps,
      knowledgeBases: () => old as KnowledgeBaseCatalog,
    })[2])

    await expect(popup.options(session, signal())).resolves.toContainEqual(allRow)
    await expect(popup.onSelect({ id: '11', label: 'Team Handbook' }, session))
      .rejects.toThrow('知识库暂不可用，无法关联')
  })

  it('keeps the real failure as the cause and classifies the SDKWork failure', async () => {
    const cases: { failure: unknown; message: string }[] = [
      { failure: Object.assign(new Error('tenant'), { code: 'runtime.tenantMissing' }), message: '请先登录 SDKWork 后再选择知识库' },
      { failure: Object.assign(new Error('expired'), { code: 'http.unauthorized' }), message: '登录已失效，请重新登录 SDKWork 后重试' },
      { failure: Object.assign(new Error('offline'), { code: 'network.offline' }), message: '网络不可用，请检查网络连接后重试' },
      { failure: Object.assign(new Error('down'), { code: 'api.unavailable' }), message: 'SDKWork 知识库服务暂不可用，请稍后重试' },
      { failure: { response: { status: 503 } }, message: 'SDKWork 知识库服务暂不可用，请稍后重试' },
    ]
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      for (const { failure, message } of cases) {
        const { deps, catalog } = harness()
        catalog.list.mockRejectedValueOnce(failure)
        const popup = popupOf(createCapabilityRows(deps)[2])
        const error = await popup.options(session, signal()).then(() => undefined, (reason: unknown) => reason)
        expect(error).toBeInstanceOf(Error)
        expect((error as Error).message).toBe(message)
        expect((error as Error).cause).toBe(failure)
      }

      const { deps, catalog } = harness()
      catalog.list.mockRejectedValueOnce(new Error('unexpected'))
      const popup = popupOf(createCapabilityRows(deps)[2])
      const error = await popup.options(session, signal()).then(() => undefined, (reason: unknown) => reason)
      expect((error as Error).message).toBe('目录加载失败，请重试')
      expect((error as Error).cause).toBeInstanceOf(Error)
    } finally {
      errorSpy.mockRestore()
    }
  })
})

describe('Drive file row', () => {
  it('is a File submenu row that lists Drive files and downloads the pick into the draft', async () => {
    const file = new File(['quarterly report'], 'report.pdf', { type: 'application/pdf' })
    const { deps, drive, addFiles } = harness({}, {
      driveFiles: [{
        id: 'node-1',
        name: 'report.pdf',
        spaceId: 'space-1',
        spaceName: 'Team Drive',
        contentType: 'application/pdf',
      }],
      driveDownloads: { 'node-1': file },
    })
    const rows = createCapabilityRows(deps)
    const row = rows[3]
    expect(row.parent).toBe('file')
    expect(row.parentOrder).toBe(1)
    const popup = popupOf(row)

    await expect(popup.options(session, signal())).resolves.toEqual([{
      id: 'node-1',
      label: 'report.pdf',
      detail: 'application/pdf',
      group: { name: 'drive-space:space-1', label: 'Team Drive' },
    }])
    expect(drive.list).toHaveBeenCalledWith(expect.any(AbortSignal))

    await popup.onSelect({ id: 'node-1', label: 'report.pdf' }, session)
    expect(drive.download).toHaveBeenCalledWith('node-1')
    expect(addFiles).toHaveBeenCalledWith(session.sessionId, [file])
  })

  it('hides the row without a Drive catalog and reports a failed download without adding', async () => {
    const missing = harness({ driveFiles: () => undefined })
    expect(createCapabilityRows(missing.deps)[3]?.available(session)).toBe(false)

    const { deps, drive, addFiles } = harness()
    drive.download.mockRejectedValueOnce(new Error('offline'))
    const popup = popupOf(createCapabilityRows(deps)[3])
    await expect(popup.onSelect({ id: 'node-1', label: 'report.pdf' }, session))
      .rejects.toThrow('文件添加失败，请重试')
    expect(addFiles).not.toHaveBeenCalled()
  })

  it('surfaces a composer intake refusal as the pick error', async () => {
    const file = new File(['content'], 'notes.txt', { type: 'text/plain' })
    const { deps, addFiles } = harness({}, {
      driveFiles: [{ id: 'node-1', name: 'notes.txt', spaceId: 'space-1' }],
      driveDownloads: { 'node-1': file },
    })
    addFiles.mockReturnValueOnce('当前无法添加附件')
    const popup = popupOf(createCapabilityRows(deps)[3])
    await expect(popup.onSelect({ id: 'node-1', label: 'notes.txt' }, session))
      .rejects.toThrow('当前无法添加附件')
  })
})

describe('knowledge file row', () => {
  it('is a File submenu row that lists documents and adds a selected document as Markdown', async () => {
    const { deps, catalog, addFiles } = harness({}, {
      documents: [{ id: 'doc-1', title: 'Release/Notes', spaceId: 'space-1', spaceName: 'Handbook' }],
      documentContents: {
        'doc-1': { id: 'doc-1', title: 'Release/Notes', markdown: '# Release notes\n\nShipped.' },
      },
    })
    const rows = createCapabilityRows(deps)
    const row = rows[4]
    expect(row.parent).toBe('file')
    expect(row.parentOrder).toBe(2)
    const popup = popupOf(row)

    await expect(popup.options(session, signal())).resolves.toEqual([{
      id: 'doc-1',
      label: 'Release/Notes',
      group: { name: 'knowledge-space:space-1', label: 'Handbook' },
    }])
    expect(catalog.listDocuments).toHaveBeenCalledWith(expect.any(AbortSignal))

    await popup.onSelect({ id: 'doc-1', label: 'Release/Notes' }, session)
    expect(catalog.readDocument).toHaveBeenCalledWith('doc-1', expect.any(AbortSignal))
    expect(addFiles).toHaveBeenCalledTimes(1)
    const file = addFiles.mock.calls[0]?.[1]?.[0] as File
    expect(file.name).toBe('Release_Notes.md')
    expect(file.type).toBe('text/markdown;charset=utf-8')
    await expect(file.text()).resolves.toBe('# Release notes\n\nShipped.')
  })

  it('rejects an empty document without adding and localizes a read failure', async () => {
    const { deps, catalog, addFiles } = harness({}, {
      documents: [{ id: 'doc-1', title: 'Empty', spaceId: 'space-1' }],
      documentContents: { 'doc-1': { id: 'doc-1', title: 'Empty', markdown: '  \n' } },
    })
    const popup = popupOf(createCapabilityRows(deps)[4])
    await expect(popup.onSelect({ id: 'doc-1', label: 'Empty' }, session))
      .rejects.toThrow('该知识库文档没有可添加的内容')
    expect(addFiles).not.toHaveBeenCalled()

    catalog.readDocument.mockRejectedValueOnce(new Error('expired'))
    await expect(popup.onSelect({ id: 'doc-1', label: 'Empty' }, session))
      .rejects.toThrow('文件添加失败，请重试')
    expect(addFiles).not.toHaveBeenCalled()
  })

  it('hides the row when the catalog does not expose document access', () => {
    const { deps, catalog, rag } = harness()
    const old: KnowledgeBaseCatalog = {
      list: catalog.list,
      retrieve: catalog.retrieve,
      listDocuments: undefined as never,
      readDocument: undefined as never,
      rag,
    }
    const rows = createCapabilityRows({
      ...deps,
      knowledgeBases: () => old,
    })
    expect(rows[4]?.available(session)).toBe(false)
  })
})
