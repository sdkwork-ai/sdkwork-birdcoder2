/**
 * Rail glyphs for the Collections mode: a bookmark outline when the mode is
 * idle and a filled weight while it is current, matching the other rail cells.
 */
import type { FC } from 'react'

/** Glyph geometry. */
export interface CollectionsIconProps {
  /** Square edge in pixels. */
  size: number
}

/**
 * Draw the collections bookmark outline.
 * @param props - requested edge length.
 * @returns the glyph element.
 */
export const CollectionsIcon: FC<CollectionsIconProps> = ({ size }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true" focusable="false">
    <path
      d="M6.75 4.5h10.5a1.5 1.5 0 0 1 1.5 1.5v13.2l-6.75-3.9-6.75 3.9V6a1.5 1.5 0 0 1 1.5-1.5Z"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinejoin="round"
    />
  </svg>
)

/**
 * Draw the plus mark that leads the New entry.
 * @param props - requested edge length.
 * @returns the glyph element.
 */
export const CollectionsAddIcon: FC<CollectionsIconProps> = ({ size }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true" focusable="false">
    <path
      d="M12 5.5v13M5.5 12h13"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
    />
  </svg>
)

/**
 * Draw the tag glyph leading the tag filter and the tag rows.
 * @param props - requested edge length.
 * @returns the glyph element.
 */
export const CollectionsTagIcon: FC<CollectionsIconProps> = ({ size }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true" focusable="false">
    <path
      d="M12.586 2.586A2 2 0 0 0 11.172 2H4a2 2 0 0 0-2 2v7.172a2 2 0 0 0 .586 1.414l8.704 8.704a2.426 2.426 0 0 0 3.42 0l6.58-6.58a2.426 2.426 0 0 0 0-3.42z"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinejoin="round"
    />
    <circle cx="7.5" cy="7.5" r="1" fill="currentColor" />
  </svg>
)

/**
 * Draw the close mark that removes one tag chip.
 * @param props - requested edge length.
 * @returns the glyph element.
 */
export const CollectionsCloseIcon: FC<CollectionsIconProps> = ({ size }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true" focusable="false">
    <path
      d="M18 6 6 18M6 6l12 12"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
    />
  </svg>
)

/**
 * Draw the filled collections bookmark used while the mode is current.
 * @param props - requested edge length.
 * @returns the glyph element.
 */
export const CollectionsIconFilled: FC<CollectionsIconProps> = ({ size }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true" focusable="false">
    <path
      d="M6.75 4.5h10.5a1.5 1.5 0 0 1 1.5 1.5v13.2l-6.75-3.9-6.75 3.9V6a1.5 1.5 0 0 1 1.5-1.5Z"
      fill="currentColor"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinejoin="round"
    />
  </svg>
)
