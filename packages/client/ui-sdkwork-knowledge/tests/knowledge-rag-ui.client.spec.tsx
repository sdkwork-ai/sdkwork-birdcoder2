// @vitest-environment jsdom
/**
 * The composer chip shows the conversation's knowledge scope, and the search
 * card deterministically lists every cited file from the tool's presentation
 * metadata. Both read only typed injected/recorded values, never model prose.
 */
import { useSyncExternalStore } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render } from '@testing-library/react'
import { KnowledgeRagChip, type KnowledgeRagChipProps } from '../src/client/KnowledgeRagChip.tsx'
import { KnowledgeSearchCard, readKnowledgeSearchMeta, type KnowledgeSearchCardProps } from '../src/client/KnowledgeSearchCard.tsx'
import { createKnowledgeRagSelectionStore } from '../src/client/knowledgeRagSelection.ts'
import { zh } from '../src/client/locales.ts'

/** Locale seat stand-in with placeholder interpolation. */
function translator(): KnowledgeRagChipProps['t'] {
  return ((key: string, params?: Record<string, string | number>) => {
    const template = (zh as Record<string, string>)[key] ?? key
    return template.replace(/\{(\w+)\}/gu, (_match, name: string) => String(params?.[name] ?? ''))
  }) as KnowledgeRagChipProps['t']
}

describe('KnowledgeRagChip', () => {
  it('renders nothing when the conversation has no knowledge scope', () => {
    const store = createKnowledgeRagSelectionStore({ storage: null })
    const useKnowledgeRag = ((selector: (snapshot: ReturnType<typeof store.getSnapshot>) => unknown) => (
      selector(useSyncExternalStore(store.subscribe, store.getSnapshot))
    )) as KnowledgeRagChipProps['useKnowledgeRag']
    const { container } = render(
      <KnowledgeRagChip {...({
        sessionId: 's-1', useKnowledgeRag, clear: () => {}, t: translator(),
      } as unknown as KnowledgeRagChipProps)} />,
    )
    expect(container.querySelector('[data-knowledge-rag-chip]')).toBeNull()
  })

  it('shows all-knowledge or the selected space names and clears on click', () => {
    const store = createKnowledgeRagSelectionStore({ storage: null })
    const useKnowledgeRag = ((selector: (snapshot: ReturnType<typeof store.getSnapshot>) => unknown) => (
      selector(useSyncExternalStore(store.subscribe, store.getSnapshot))
    )) as KnowledgeRagChipProps['useKnowledgeRag']
    const clear = vi.fn()
    const { container, rerender } = render(
      <KnowledgeRagChip {...({
        sessionId: 's-1', useKnowledgeRag, clear, t: translator(),
      } as unknown as KnowledgeRagChipProps)} />,
    )
    expect(container.querySelector('[data-knowledge-rag-chip]')).toBeNull()

    store.toggleAll('s-1')
    rerender(
      <KnowledgeRagChip {...({
        sessionId: 's-1', useKnowledgeRag, clear, t: translator(),
      } as unknown as KnowledgeRagChipProps)} />,
    )
    const chip = container.querySelector('[data-knowledge-rag-chip]')!
    expect(chip.textContent).toContain('全部知识')
    fireEvent.click(chip)
    expect(clear).toHaveBeenCalledWith('s-1')

    store.toggleSpace('s-1', { id: '7', name: 'Product' })
    store.toggleSpace('s-1', { id: '8', name: 'Handbook' })
    rerender(
      <KnowledgeRagChip {...({
        sessionId: 's-1', useKnowledgeRag, clear, t: translator(),
      } as unknown as KnowledgeRagChipProps)} />,
    )
    expect(container.querySelector('[data-knowledge-rag-chip]')?.textContent).toContain('Product、Handbook')
  })
})

describe('KnowledgeSearchCard', () => {
  const sources = [
    {
      documentId: 'doc-41',
      title: 'Launch notes',
      spaceId: '7',
      spaceName: 'Product',
      sourceUri: 'https://docs.example/launch',
      locator: 'p. 4',
      score: 0.9,
      passages: 2,
    },
    { documentId: 'doc-42', title: 'Runbook', spaceId: '7', spaceName: 'Product', passages: 1 },
  ]

  /** Render the card with a minimal phase/block share. */
  function props(overrides: Record<string, unknown>): KnowledgeSearchCardProps {
    return {
      sessionId: 's-1',
      callId: 'c-1',
      toolName: 'sdkwork_knowledge_search',
      t: translator() as KnowledgeSearchCardProps['t'],
      ...overrides,
    } as unknown as KnowledgeSearchCardProps
  }

  it('reads the recorded search summary and rejects older metadata', () => {
    expect(readKnowledgeSearchMeta({ knowledgeSearch: { query: 'launch', sources } })).toEqual({
      query: 'launch',
      sources,
    })
    expect(readKnowledgeSearchMeta(undefined)).toBeUndefined()
    expect(readKnowledgeSearchMeta({ deploy: {} })).toBeUndefined()
    expect(readKnowledgeSearchMeta({ knowledgeSearch: { query: 1, sources: [] } })).toBeUndefined()
  })

  it('accepts OKF answers and warnings and rejects malformed ones', () => {
    const okfAnswers = [{ spaceId: '8', spaceName: 'Playbook', traceId: 'trace-1' }]
    expect(readKnowledgeSearchMeta({
      knowledgeSearch: { query: 'launch', sources: [], okfAnswers, warnings: ['partial'] },
    })).toEqual({ query: 'launch', sources: [], okfAnswers, warnings: ['partial'] })
    expect(readKnowledgeSearchMeta({
      knowledgeSearch: { query: 'launch', sources: [], okfAnswers: [{ spaceId: '8' }] },
    })).toEqual({ query: 'launch', sources: [], okfAnswers: [{ spaceId: '8' }] })

    for (const malformed of [
      { query: 'q', sources: [], okfAnswers: 'answers' },
      { query: 'q', sources: [], okfAnswers: [{}] },
      { query: 'q', sources: [], okfAnswers: [{ spaceId: 8 }] },
      { query: 'q', sources: [], okfAnswers: [{ spaceId: '8', spaceName: 1 }] },
      { query: 'q', sources: [], okfAnswers: [{ spaceId: '8', traceId: 1 }] },
      { query: 'q', sources: [], warnings: 'warn' },
      { query: 'q', sources: [], warnings: [1] },
    ]) {
      expect(readKnowledgeSearchMeta({ knowledgeSearch: malformed })).toBeUndefined()
    }
  })

  it('lists every cited file with its document id, space, provenance and passage count', () => {
    const { container } = render(
      <KnowledgeSearchCard {...props({
        phase: 'result',
        block: {
          kind: 'tool-result', meta: { knowledgeSearch: { query: 'when is launch?', retrievalId: 'ret-1', sources } },
          content: [], isError: false, error: undefined,
        },
      })} />,
    )
    const card = container.querySelector('[data-tool="sdkwork_knowledge_search"]')!
    expect(card.textContent).toContain('知识库检索')
    expect(card.textContent).toContain('2 个引用文件')
    expect(card.textContent).toContain('检索：when is launch?')
    expect(card.textContent).toContain('Launch notes')
    expect(card.textContent).toContain('文档 doc-41')
    expect(card.textContent).toContain('Product')
    expect(card.textContent).toContain('2 段')
    expect(card.textContent).toContain('https://docs.example/launch')
    expect(card.textContent).toContain('p. 4')
    expect(card.querySelectorAll('li')).toHaveLength(2)
  })

  it('shows the query while running and reports an empty or failed search', () => {
    const running = render(
      <KnowledgeSearchCard {...props({
        phase: 'start',
        block: { args: { text: (name: string) => name === 'query' ? 'launch checklist' : undefined } },
      })} />,
    )
    expect(running.container.textContent).toContain('正在检索知识库：launch checklist')

    const empty = render(
      <KnowledgeSearchCard {...props({
        phase: 'result',
        block: { kind: 'tool-result', meta: { knowledgeSearch: { query: 'nothing', sources: [] } }, content: [], isError: false },
      })} />,
    )
    const emptyCard = empty.container.querySelector('[data-tool="sdkwork_knowledge_search"]')!
    expect(emptyCard.getAttribute('data-state')).toBe('empty')
    expect(emptyCard.textContent).toContain('没有检索到匹配的知识库内容')
    expect(emptyCard.textContent).toContain('检索：nothing')

    const emptyWithoutQuery = render(
      <KnowledgeSearchCard {...props({
        phase: 'result',
        block: { kind: 'tool-result', meta: { knowledgeSearch: { query: '', sources: [] } }, content: [], isError: false },
      })} />,
    )
    expect(emptyWithoutQuery.container.querySelector('[data-tool="sdkwork_knowledge_search"]')?.textContent)
      .not.toContain('检索：')

    const failed = render(
      <KnowledgeSearchCard {...props({
        phase: 'result',
        block: {
          kind: 'tool-result', content: [], isError: false,
          meta: { knowledgeSearch: { query: 'x', sources: [], error: { stage: 'retrieval', code: 'NO_KNOWLEDGE_SCOPE', message: 'attach a base' } } },
        },
      })} />,
    )
    expect(failed.container.textContent).toContain('知识库检索失败')
    expect(failed.container.textContent).toContain('attach a base')
  })

  it('renders an OKF-only search as done with its answers instead of empty', () => {
    const { container } = render(
      <KnowledgeSearchCard {...props({
        phase: 'result',
        block: {
          kind: 'tool-result',
          content: [],
          isError: false,
          meta: {
            knowledgeSearch: {
              query: 'launch plan',
              sources: [],
              okfAnswers: [{ spaceId: '8', spaceName: 'Playbook', traceId: 'trace-1' }],
            },
          },
        },
      })} />,
    )
    const card = container.querySelector('[data-tool="sdkwork_knowledge_search"]')!
    expect(card.getAttribute('data-state')).toBe('done')
    expect(card.textContent).toContain('1 个 OKF 回答')
    expect(card.textContent).toContain('Playbook')
    expect(card.textContent).toContain('OKF 回答')
    expect(card.textContent).toContain('追踪 trace-1')
    expect(card.textContent).not.toContain('没有检索到匹配的知识库内容')
    expect(card.textContent).not.toContain('个引用文件')
  })

  it('renders RAG sources and OKF answers together and falls back for missing attribution', () => {
    const { container } = render(
      <KnowledgeSearchCard {...props({
        phase: 'result',
        block: {
          kind: 'tool-result',
          content: [],
          isError: false,
          meta: {
            knowledgeSearch: {
              query: 'launch plan',
              sources,
              okfAnswers: [{ spaceId: '8' }],
            },
          },
        },
      })} />,
    )
    const card = container.querySelector('[data-tool="sdkwork_knowledge_search"]')!
    expect(card.getAttribute('data-state')).toBe('done')
    expect(card.textContent).toContain('2 个引用文件 · 1 个 OKF 回答')
    expect(card.textContent).toContain('Launch notes')
    expect(card.textContent).toContain('知识空间 8')
    expect(card.textContent).not.toContain('追踪')
    expect(card.querySelectorAll('ol li')).toHaveLength(2)
    expect(card.querySelectorAll('ul li')).toHaveLength(1)
  })

  it('shows partial-degradation warnings in the card', () => {
    const { container } = render(
      <KnowledgeSearchCard {...props({
        phase: 'result',
        block: {
          kind: 'tool-result',
          content: [],
          isError: false,
          meta: {
            knowledgeSearch: {
              query: 'launch plan',
              sources,
              warnings: ['OKF knowledge query failed for 1 of 2 selected knowledge spaces.'],
            },
          },
        },
      })} />,
    )
    const card = container.querySelector('[data-tool="sdkwork_knowledge_search"]')!
    expect(card.textContent).toContain('部分知识空间未完成检索')
    expect(card.textContent).toContain('OKF knowledge query failed for 1 of 2 selected knowledge spaces.')
  })
})
