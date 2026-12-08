/**
 * The markets search field.
 *
 * One control for every text filter this page draws: the category row's own
 * search and the connector row's. The parent owns the query and decides what it
 * filters; this component owns only the field's anatomy — the leading glyph,
 * the input, and the clear affordance a typed query raises so the filter can be
 * dropped without selecting the text back out.
 *
 * The clear control is a real button rather than the browser's native search
 * cross: the native one is drawn by the platform, cannot carry a localized
 * accessible name, and disappears under the bundled Chromium's own styling.
 */
import { useRef } from 'react'
import { IconCloseOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { SearchIcon } from './icons.tsx'
import css from './MarketsSearch.module.css'

/** Inputs of the markets search field. */
export interface MarketsSearchProps {
  /** The query the field shows. */
  value: string
  /**
   * Placeholder and accessible name, in the reader's language. One string for
   * both: the field is asked about the same catalog either way.
   */
  label: string
  /** Accessible name of the clear affordance. */
  clearLabel: string
  /** Receives every edit, including the empty string a clear sends. */
  onChange: (value: string) => void
  /**
   * Which surface the field belongs to, carried on the element so a page that
   * draws several fields (the category row and the connector row) can tell them
   * apart.
   */
  name?: string
}

/**
 * Render the markets search field.
 * @param props - see {@link MarketsSearchProps}.
 * @returns the field element tree.
 */
export function MarketsSearch({ value, label, clearLabel, onChange, name }: MarketsSearchProps) {
  const input = useRef<HTMLInputElement>(null)
  return (
    <div className={css.field} data-markets-search={name}>
      <SearchIcon size={14} className={css.icon} />
      <input
        ref={input}
        className={css.input}
        type="search"
        value={value}
        placeholder={label}
        aria-label={label}
        // Escape is the keyboard reader's clear: it drops the filter without
        // leaving the field, which is where the pointer's cross also stays.
        onKeyDown={(event) => {
          if (event.key !== 'Escape' || value === '') return
          event.stopPropagation()
          onChange('')
        }}
        onChange={(event) => { onChange(event.target.value) }}
      />
      {value === '' ? null : (
        <button
          type="button"
          className={css.clear}
          aria-label={clearLabel}
          title={clearLabel}
          onClick={() => {
            onChange('')
            input.current?.focus()
          }}
        >
          <IconCloseOutlineRegular size={12} />
        </button>
      )}
    </div>
  )
}
