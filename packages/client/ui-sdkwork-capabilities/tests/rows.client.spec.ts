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
  readonly openFilePicker: ReturnType<typeof vi.fn>
  readonly experts: {
    createExpert: ReturnType<typeof vi.fn>
    openMarket: ReturnType<typeof vi.fn>
    openMine: ReturnType<typeof vi.fn>
  }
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
  const openFilePicker = vi.fn()
  const experts = { createExpert: vi.fn(), openMarket: vi.fn(), openMine: vi.fn() }
  const deps: CapabilityRowDeps = {
    t,
    available: () => true,
    experts: () => experts,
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
    openFilePicker,
    readDraft: () => '',
    appendDraft,
    ...overrides,
  }
  return { deps, catalog, drive, rag, appendDraft, addFiles, openFilePicker, experts }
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

function actionOf(row: CommandContribution) {
  if (row.ui.kind !== 'action') throw new Error('expected an action contribution')
  return row.ui
}

function signal(): AbortSignal {
  return new AbortController().signal
}

describe('capability rows', () => {
  it('registers the four top-level rows and two File submenu rows with localized copy', () => {
    const { deps } = harness()
    const rows = createCapabilityRows(deps)

    expect(rows.map(row => row.name)).toEqual([
      'experts', 'skills', 'mcp', 'knowledge', 'file.drive', 'file.knowledge',
    ])
    expect(rows.map(row => row.label?.())).toEqual([
      '专家', '技能', 'MCP', '知识库', '网盘文件', '知识库文件',
    ])
    expect(rows.map(row => row.description?.())).toEqual([
      '添加一位专家，让它参与本轮任务',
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
    expect(rows[2]?.available(session)).toBe(true)
    expect(rows[3]?.available(session)).toBe(false)
  })
})

describe('expert row', () => {
  it('lists the three expert-adding entries with localized copy', async () => {
    const { deps } = harness()
    const popup = popupOf(createCapabilityRows(deps)[0])

    await expect(popup.options(session, signal())).resolves.toEqual([
      { id: 'create', label: '创建专家', detail: '通过对话引导，创建一位本地运行的专家' },
      { id: 'market', label: '专家市场', detail: '打开云端专家目录，浏览并添加专家' },
      { id: 'mine', label: '我的专家', detail: '查看我的专家，或在这里创建与管理专家' },
    ])
    expect(popup.searchLabels?.()).toEqual({
      placeholder: '搜索专家…',
      empty: '没有可用的专家入口',
      noResults: '没有匹配项',
    })
    expect(popup.keepOpen).toBeUndefined()
  })

  it('hands each pick to the expert center without touching the draft', async () => {
    const { deps, experts, appendDraft } = harness()
    const popup = popupOf(createCapabilityRows(deps)[0])

    await popup.onSelect({ id: 'create', label: '创建专家' }, session)
    await popup.onSelect({ id: 'market', label: '专家市场' }, session)
    await popup.onSelect({ id: 'mine', label: '我的专家' }, session)

    expect(experts.createExpert).toHaveBeenCalledOnce()
    expect(experts.openMarket).toHaveBeenCalledOnce()
    expect(experts.openMine).toHaveBeenCalledOnce()
    expect(appendDraft).not.toHaveBeenCalled()
  })

  it('reports a localized refusal when the expert center is absent or the choice is unknown', async () => {
    const { deps } = harness({ experts: () => undefined })
    const popup = popupOf(createCapabilityRows(deps)[0])
    expect(() => popup.onSelect({ id: 'mine', label: '我的专家' }, session))
      .toThrow('专家中心暂不可用，请稍后重试')

    const services = harness()
    const known = popupOf(createCapabilityRows(services.deps)[0])
    expect(() => known.onSelect({ id: 'removed', label: 'Removed' }, session))
      .toThrow('专家中心暂不可用，请稍后重试')
    expect(services.experts.createExpert).not.toHaveBeenCalled()
    expect(services.experts.openMarket).not.toHaveBeenCalled()
    expect(services.experts.openMine).not.toHaveBeenCalled()
  })

  it('stays available when the expert center has not mounted yet', () => {
    const { deps } = harness({ experts: () => undefined })
    expect(createCapabilityRows(deps)[0]?.available(session)).toBe(true)
  })
})

describe('skill row', () => {
  it('loads the catalog for this session and maps the rows', async () => {
    const loadSkills = vi.fn(async () => [skill])
    const { deps } = harness({ loadSkills })
    const popup = popupOf(createCapabilityRows(deps)[1])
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
    const popup = popupOf(createCapabilityRows(deps)[1])
    await expect(popup.options(session, signal())).resolves.toMatchObject([{ active: true }])
  })

  it('reports the retryable failure and drops a superseded opening', async () => {
    const failure = harness({ loadSkills: async () => { throw new Error('offline') } })
    const failing = popupOf(createCapabilityRows(failure.deps)[1])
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
    const superseded = popupOf(createCapabilityRows(aborted.deps)[1])
    await expect(superseded.options(session, controller.signal)).resolves.toEqual([])
    errorSpy.mockRestore()
  })

  it('inserts the chosen skill gesture', async () => {
    const { deps, appendDraft } = harness()
    const popup = popupOf(createCapabilityRows(deps)[1])
    await popup.onSelect({ id: 'code-review', label: 'code-review' }, session)
    expect(appendDraft).toHaveBeenCalledWith(session.sessionId, '/code-review ')
  })
})

describe('MCP row', () => {
  it('lists the managed servers and inserts the chosen server directive', async () => {
    const { deps, appendDraft } = harness()
    const popup = popupOf(createCapabilityRows(deps)[2])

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
    const popup = popupOf(createCapabilityRows(deps)[3])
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
    expect(popup.keepOpen).toBe(true)
    expect(popup.searchLabels?.()).toEqual({
      placeholder: '搜索知识库…',
      empty: '没有可用的知识库',
      noResults: '没有匹配项',
      hint: '可多选；点击行切换，按 Esc 或点击外部完成',
    })
  })

  it('fails the popup and the pick when the catalog disappeared after the menu opened', async () => {
    const { deps } = harness({ knowledgeBases: () => undefined })
    const popup = popupOf(createCapabilityRows(deps)[3])
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    await expect(popup.options(session, signal())).rejects.toThrow('知识库暂不可用，无法关联')
    await expect(popup.onSelect({ id: '11', label: 'KB' }, session)).rejects.toThrow('知识库暂不可用，无法关联')
    errorSpy.mockRestore()
  })

  it('toggles one space in the conversation scope and never edits the draft', async () => {
    const { deps, rag, appendDraft } = harness()
    const popup = popupOf(createCapabilityRows(deps)[3])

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
    const popup = popupOf(createCapabilityRows(deps)[3])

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
    const popup = popupOf(createCapabilityRows(deps)[3])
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
    })[3])

    await expect(popup.options(session, signal())).resolves.toContainEqual(allRow)
    await expect(popup.onSelect({ id: '11', label: 'Team Handbook' }, session))
      .rejects.toThrow('知识库暂不可用，无法关联')
  })

  it('keeps the real failure as the cause and classifies the SDKWork failure', async () => {
    const cases: { failure: unknown; message: string }[] = [
      { failure: Object.assign(new Error('tenant'), { code: 'runtime.tenantMissing' }), message: '请先登录 SDKWork 后再选择知识库' },
      { failure: Object.assign(new Error('expired'), { code: 'http.unauthorized' }), message: '登录已失效，请重新登录 SDKWork 后重试' },
      { failure: Object.assign(new Error('denied'), { code: 'http.forbidden', httpStatus: 403 }), message: '没有权限访问该知识库，请切换账号或联系管理员后重试' },
      { failure: Object.assign(new Error('offline'), { code: 'network.offline' }), message: '网络不可用，请检查网络连接后重试' },
      { failure: Object.assign(new Error('down'), { code: 'api.unavailable' }), message: 'SDKWork 知识库服务暂不可用，请稍后重试' },
      { failure: { response: { status: 503 } }, message: 'SDKWork 知识库服务暂不可用，请稍后重试' },
    ]
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      for (const { failure, message } of cases) {
        const { deps, catalog } = harness()
        catalog.list.mockRejectedValueOnce(failure)
        const popup = popupOf(createCapabilityRows(deps)[3])
        const error = await popup.options(session, signal()).then(() => undefined, (reason: unknown) => reason)
        expect(error).toBeInstanceOf(Error)
        expect((error as Error).message).toBe(message)
        expect((error as Error).cause).toBe(failure)
      }

      const { deps, catalog } = harness()
      catalog.list.mockRejectedValueOnce(new Error('unexpected'))
      const popup = popupOf(createCapabilityRows(deps)[3])
      const error = await popup.options(session, signal()).then(() => undefined, (reason: unknown) => reason)
      expect((error as Error).message).toBe('目录加载失败，请重试')
      expect((error as Error).cause).toBeInstanceOf(Error)
    } finally {
      errorSpy.mockRestore()
    }
  })
})

describe('file source rows', () => {
  it('opens the Drive picker modal as a File submenu action', () => {
    const { deps, openFilePicker } = harness()
    const row = createCapabilityRows(deps)[4]!
    expect(row.name).toBe('file.drive')
    expect(row.parent).toBe('file')
    expect(row.parentOrder).toBe(1)
    actionOf(row).run(session)
    expect(openFilePicker).toHaveBeenCalledWith('drive', session.sessionId)
  })

  it('opens the Knowledge Base picker modal as a File submenu action', () => {
    const { deps, openFilePicker } = harness()
    const row = createCapabilityRows(deps)[5]!
    expect(row.name).toBe('file.knowledge')
    expect(row.parent).toBe('file')
    expect(row.parentOrder).toBe(2)
    actionOf(row).run(session)
    expect(openFilePicker).toHaveBeenCalledWith('knowledge', session.sessionId)
  })

  it('hides the Drive row without a Drive catalog', () => {
    const { deps } = harness({ driveFiles: () => undefined })
    expect(createCapabilityRows(deps)[4]?.available(session)).toBe(false)
  })

  it('hides the knowledge row when the catalog does not expose document access', () => {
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
    expect(rows[5]?.available(session)).toBe(false)
  })
})
