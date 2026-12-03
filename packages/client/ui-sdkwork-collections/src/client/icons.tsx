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
