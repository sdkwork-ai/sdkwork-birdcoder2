/**
 * Left-column glyph for the Collections page.
 *
 * The row draws a bookmark mark that fills when the page is current, matching
 * how the other sidebar pages signal selection.
 */
import type { ReactNode } from 'react'

/** Glyph geometry and selection state. */
export interface CollectionsPageGlyphProps {
  /** Requested square edge in pixels. */
  size: number
  /** Whether the Collections page is current. */
  active: boolean
}

/**
 * Draw the collections glyph.
 * @param props - glyph geometry and selection state.
 * @returns the glyph element.
 */
export function CollectionsPageGlyph({ size, active }: CollectionsPageGlyphProps): ReactNode {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      focusable="false"
    >
      <path
        d="M6.75 4.5h10.5a1.5 1.5 0 0 1 1.5 1.5v13.2l-6.75-3.9-6.75 3.9V6a1.5 1.5 0 0 1 1.5-1.5Z"
        fill={active ? 'currentColor' : 'none'}
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
    </svg>
  )
}

/**
 * Draw the save-state glyph used by the message action: an outlined bookmark
 * when unsaved and a filled one when saved.
 * @param props - saved state.
 * @returns the glyph element.
 */
export function SaveBookmarkGlyph({ saved }: { saved: boolean }): ReactNode {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true" focusable="false">
      <path
        d="M6.75 4.5h10.5a1.5 1.5 0 0 1 1.5 1.5v13.2l-6.75-3.9-6.75 3.9V6a1.5 1.5 0 0 1 1.5-1.5Z"
        fill={saved ? 'currentColor' : 'none'}
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
    </svg>
  )
}
