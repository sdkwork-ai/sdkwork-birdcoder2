// @vitest-environment jsdom
/**
 * Markdown editor behavior for the collection text kinds: initial Markdown
 * parsing, serialization back to Markdown, formatting toolbar actions, link
 * editing and controlled-value synchronization.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react'

import { MarkdownEditor } from '../src/client/MarkdownEditor.tsx'
import { en } from '../src/client/locales.ts'

let restoreGeometry: (() => void) | undefined

beforeEach(() => { restoreGeometry = installRangeGeometry() })
afterEach(() => {
  cleanup()
  restoreGeometry?.()
  restoreGeometry = undefined
})

/** jsdom omits Range layout; ProseMirror scrolls its selection through it. */
function installRangeGeometry(): () => void {
  const keys = ['getClientRects', 'getBoundingClientRect'] as const
  const originals = keys.map(key => Object.getOwnPropertyDescriptor(Range.prototype, key))
  Object.defineProperty(Range.prototype, 'getClientRects', { configurable: true, value: () => [] })
  Object.defineProperty(Range.prototype, 'getBoundingClientRect', { configurable: true, value: () => new DOMRect() })
  return () => {
    keys.forEach((key, index) => {
      const descriptor = originals[index]
      if (descriptor === undefined) Reflect.deleteProperty(Range.prototype, key)
      else Object.defineProperty(Range.prototype, key, descriptor)
    })
  }
}

/** Read one dictionary entry. */
const t = (key: keyof typeof en): string => en[key]

describe('markdown editor', () => {
  it('parses initial Markdown into formatted content', () => {
    const view = render(
      <MarkdownEditor value={'# Title\n\n**bold** text'} onChange={vi.fn()} ariaLabel={en.fieldText} t={t} />,
    )
    const body = view.getByRole('textbox', { name: en.fieldText })
    expect(body.querySelector('h1')?.textContent).toBe('Title')
    expect(body.querySelector('strong')?.textContent).toBe('bold')
    expect(view.getByRole('toolbar', { name: en.markdownToolbar })).toBeTruthy()
    expect(view.getByRole('button', { name: en.markdownBold })).toBeTruthy()
    expect(view.getByRole('button', { name: en.markdownUndo })).toBeTruthy()
  })

  it('shows the placeholder while the document is empty', () => {
    const view = render(
      <MarkdownEditor
        value=""
        onChange={vi.fn()}
        ariaLabel={en.fieldText}
        placeholder={en.fieldTextPlaceholder}
        t={t}
      />,
    )
    const body = view.getByRole('textbox', { name: en.fieldText })
    const paragraph = body.querySelector('p')
    expect(paragraph?.getAttribute('data-placeholder')).toBe(en.fieldTextPlaceholder)
  })

  it('serializes edits back to Markdown', async () => {
    const onChange = vi.fn()
    const view = render(
      <MarkdownEditor value="hello" onChange={onChange} ariaLabel={en.fieldText} t={t} />,
    )
    const body = view.getByRole('textbox', { name: en.fieldText })
    const paragraph = body.querySelector('p')
    expect(paragraph).toBeTruthy()
    paragraph!.textContent = 'hello world'
    fireEvent.input(body)
    await waitFor(() => { expect(onChange).toHaveBeenLastCalledWith('hello world') })
  })

  it('applies a heading from the formatting toolbar', async () => {
    const onChange = vi.fn()
    const view = render(
      <MarkdownEditor value="hello" onChange={onChange} ariaLabel={en.fieldText} t={t} />,
    )
    fireEvent.click(view.getByRole('button', { name: en.markdownHeading1 }))
    await waitFor(() => { expect(onChange).toHaveBeenLastCalledWith('# hello') })
    expect(view.getByRole('textbox', { name: en.fieldText }).querySelector('h1')?.textContent).toBe('hello')
  })

  it('edits a link through the inline link row', async () => {
    const onChange = vi.fn()
    const view = render(
      <MarkdownEditor value="docs" onChange={onChange} ariaLabel={en.fieldText} t={t} />,
    )
    const body = view.getByRole('textbox', { name: en.fieldText })
    body.focus()
    fireEvent.keyDown(body, { key: 'a', ctrlKey: true })
    fireEvent.click(view.getByRole('button', { name: en.markdownLink }))
    const input = view.getByLabelText(en.markdownLinkPlaceholder)
    fireEvent.change(input, { target: { value: 'https://example.com' } })
    fireEvent.click(view.getByRole('button', { name: en.markdownLinkApply }))
    await waitFor(() => { expect(onChange).toHaveBeenLastCalledWith('[docs](https://example.com)') })
    expect(view.getByRole('textbox', { name: en.fieldText }).querySelector('a')?.getAttribute('href'))
      .toBe('https://example.com')
  })

  it('synchronizes an external value change into the editor', async () => {
    const props = { onChange: vi.fn(), ariaLabel: en.fieldText, t }
    const view = render(<MarkdownEditor value="first" {...props} />)
    view.rerender(<MarkdownEditor value="**second**" {...props} />)
    await waitFor(() => {
      expect(view.getByRole('textbox', { name: en.fieldText }).querySelector('strong')?.textContent)
        .toBe('second')
    })
  })

  it('reports Escape to the owning editor', () => {
    const onEscape = vi.fn()
    const view = render(
      <MarkdownEditor value="draft" onChange={vi.fn()} ariaLabel={en.fieldText} t={t} onEscape={onEscape} />,
    )
    fireEvent.keyDown(view.getByRole('textbox', { name: en.fieldText }), { key: 'Escape' })
    expect(onEscape).toHaveBeenCalledTimes(1)
  })
})
