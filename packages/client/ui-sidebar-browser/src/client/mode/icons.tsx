/**
 * The Browser mode's rail glyphs, in the two weights every mode entry uses:
 * an outline globe at rest and a filled globe while the mode is selected, so
 * the active cell swaps weight like the rest of the rail.
 */
/** Shared props for every mode glyph: a square edge and an optional class, color riding currentColor. */
interface ModeIconProps {
  readonly size?: number | undefined
  readonly className?: string | undefined
}

/** Browser mode, outline: a globe with a latitude ring and an equator. */
export const BrowserIcon = ({ size = 24, className }: ModeIconProps) => (
  <svg width={size} height={size} className={className} viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
    <circle cx="12" cy="12" r="8.2" stroke="currentColor" strokeWidth="1.8" />
    <path d="M3.8 12h16.4" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
    <path
      d="M12 3.8c2.4 2.2 3.7 5 3.7 8.2s-1.3 6-3.7 8.2c-2.4-2.2-3.7-5-3.7-8.2S9.6 6 12 3.8Z"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinejoin="round"
    />
  </svg>
)

/** Browser mode, filled: the same globe as one solid mark with its bands knocked out. */
export const BrowserIconFilled = ({ size = 24, className }: ModeIconProps) => (
  <svg width={size} height={size} className={className} viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
    <path
      fillRule="evenodd"
      clipRule="evenodd"
      d="M12 3.8a8.2 8.2 0 1 0 0 16.4 8.2 8.2 0 0 0 0-16.4Zm0 1.8c1.6 1.9 2.5 4 2.5 6.4h3.9a6.4 6.4 0 0 0-5.3-6.2 7.6 7.6 0 0 1-1.1-.2Zm0 12.8c-1.6-1.9-2.5-4-2.5-6.4H5.6a6.4 6.4 0 0 0 5.3 6.2 7.6 7.6 0 0 1 1.1.2Zm-2.5-8.2h5c-.2-1.9-.8-3.5-2.5-5-1.7 1.5-2.3 3.1-2.5 5Zm0 3.6h5c-.2 1.9-.8 3.5-2.5 5-1.7-1.5-2.3-3.1-2.5-5Z"
      fill="currentColor"
    />
  </svg>
)
