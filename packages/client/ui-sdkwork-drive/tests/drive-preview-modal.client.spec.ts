/**
 * The Drive preview modal sizing as CSS text. jsdom has no layout, so this
 * reads the declaration that keeps the SDKWork modal inside the mode page.
 */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'

const css = readFileSync(
  fileURLToPath(new URL('../src/client/DrivePage.module.css', import.meta.url)),
  'utf8',
).replace(/\/\*[\s\S]*?\*\//g, ' ')

/** The selector and declaration block of the rule whose selector list names `needle`. */
function ruleOf(needle: string): { selector: string; body: string } {
  const rule = new RegExp(`(?:^|[{}])\\s*([^{}]*${needle}[^{}]*)\\{([^{}]*)\\}`).exec(css)
  if (rule === null) throw new Error(`no rule naming ${needle}`)
  return { selector: rule[1] ?? '', body: rule[2] ?? '' }
}

it('sizes the Drive preview modal to its containing block, not the viewport', () => {
  // SDKWork's FileDetailModal carries Tailwind `w-screen`/`h-screen`
  // (100vw/100vh). Under Desktop layout containment its containing block is
  // the surface box, which starts after the mode rail and sidebar, so a
  // viewport width overflows the window's right edge. Dropping to
  // width/height auto lets its `inset-0` stretch to the containing block.
  const { selector, body } = ruleOf('#file-detail-modal')
  expect(selector).toContain('.page')
  expect(body).toContain('width: auto')
  expect(body).toContain('height: auto')
  expect(body).not.toContain('100vw')
  expect(body).not.toContain('100vh')
})
