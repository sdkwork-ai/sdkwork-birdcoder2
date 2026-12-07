/**
 * The sign-out glyph this package renders, owned by this package.
 *
 * `packages/client/AGENTS.md` forbids one feature plugin from runtime-importing
 * another feature plugin's values, and `dsh-doc` states the reason a plugin that
 * does is a hazard: a throwing component blanks its whole slot entry with
 * `slot entry crashed in '<slot>'`. The glyph lived in
 * `@deepseek-ai/dsh-client-ui-sdkwork-settings-menu/sdkwork-icons`, which made this
 * page depend on another feature package's runtime values and on the shell seeding
 * that name.
 *
 * Copying the markup is the pattern the same guidance prescribes. The path data is
 * the identity of the glyph, so it stays byte-identical to the settings menu's
 * `IconLogoutOutline14`; only the module that carries it changes.
 *
 * @module @deepseek-ai/dsh-client-ui-sdkwork-iam/client/icons
 */

import type { CSSProperties } from 'react'

/** Props every icon in this package accepts. */
interface IconProps {
  /** Rendered width and height in px. */
  size?: number
  /** Optional class name. */
  className?: string
  /** Optional inline style. */
  style?: CSSProperties
}

/**
 * ic_ds_logout_outline_14: door panel + handle + arrow exiting right.
 * @param props - size, class name, and inline style.
 * @returns the glyph.
 */
export function IconLogoutOutline14({ size = 14, className, style }: IconProps) {
  return (
    <svg width={size} height={size} className={className} style={style} viewBox="0 0 14 14" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
      <path
        d="M2 2.5H5.5V5.8H4.3V8.2H5.5V11.5H2C1.72 11.5 1.5 11.28 1.5 11V3C1.5 2.72 1.72 2.5 2 2.5Z"
        fill="currentColor"
      />
      <path d="M3.7 6.3H4.3V7.7H3.7V6.3Z" fill="currentColor" />
      <path d="M4.4 6.3H9.6V7.7H4.4V6.3Z" fill="currentColor" />
      <path d="M9.6 4.2L12.7 7L9.6 9.8V4.2Z" fill="currentColor" />
    </svg>
  )
}
