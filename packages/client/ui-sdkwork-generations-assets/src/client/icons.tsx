/**
 * Self-contained 24px glyphs for the generated-assets mode, in two weights:
 * the outline set (stroke) for the idle rail entry and the filled set (solid)
 * for the rail's active entry. They follow the shared icon contract
 * ({size, className}, color rides currentColor).
 */
import type { ModeIconProps } from '@deepseek-ai/dsh-client-ui-sdkwork-app-modes/client'

/** Generated-assets mode, outline: a three-dimensional asset package. */
export const AssetsGenIcon = ({ size = 24, className }: ModeIconProps) => (
  <svg width={size} height={size} className={className} viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
    <path
      d="M12 3.1 20 7.65v8.7L12 20.9l-8-4.55v-8.7L12 3.1Z"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinejoin="round"
    />
    <path
      d="m4.35 7.85 7.65 4.4 7.65-4.4M12 12.25v8.1"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
)

/** Generated-assets mode, filled: three solid faces separated by the package seams. */
export const AssetsGenIconFilled = ({ size = 24, className }: ModeIconProps) => (
  <svg width={size} height={size} className={className} viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
    <path
      d="M11.2 3.03a1.6 1.6 0 0 1 1.6 0l7.1 4.05c.25.14.45.34.59.59L12 12.15 3.51 7.67c.14-.25.34-.45.59-.59l7.1-4.05Z"
      fill="currentColor"
    />
    <path
      d="M3.4 8.83c-.11.25-.17.52-.17.8v6.15a1.6 1.6 0 0 0 .8 1.39l6.6 3.77c.18.1.37.17.57.21V13.3L3.4 8.83Z"
      fill="currentColor"
    />
    <path
      d="M20.6 8.83c.11.25.17.52.17.8v6.15a1.6 1.6 0 0 1-.8 1.39l-6.6 3.77c-.18.1-.37.17-.57.21V13.3l7.8-4.47Z"
      fill="currentColor"
    />
  </svg>
)
