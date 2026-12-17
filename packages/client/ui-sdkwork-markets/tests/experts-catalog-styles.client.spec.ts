import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const css = readFileSync(
  fileURLToPath(new URL('../src/client/ExpertsCatalogPage.module.css', import.meta.url)),
  'utf8',
).replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/\s+/g, ' ')

/** The declarations of the first rule whose selector list ends in `selector`. */
function rule(selector: string): string {
  const start = css.indexOf(`${selector} {`)
  if (start < 0) throw new Error(`missing CSS rule: ${selector}`)
  const open = css.indexOf('{', start)
  const end = css.indexOf('}', open)
  return css.slice(open + 1, end)
}

describe('ExpertsCatalogPage curated shelf edge bands', () => {
  it('centers each band on the shelf instead of parking it on a card edge', () => {
    const band = rule('.collectionEdge')
    // The band spans the shelf's full height and centers its arrow, so the
    // smudge reads as an edge of the row rather than as a button floating over
    // one card's footer.
    expect(band).toContain('top: 0')
    expect(band).toContain('bottom: 0')
    expect(band).toContain('align-items: center')
    expect(rule(".collectionEdge[data-edge='left']")).toContain('left: 0')
    expect(rule(".collectionEdge[data-edge='right']")).toContain('right: 0')
    // The band is a pass-through for drags; only its arrow takes the pointer.
    expect(band).toContain('pointer-events: none')
    expect(rule(".collectionEdge[data-edge='left']")).toContain('padding-left')
    expect(rule('.collectionEdgeButton')).toContain('pointer-events: auto')
  })

  it('fades cards into the page through a page-coloured radial wash and a blur', () => {
    const band = rule('.collectionEdge')
    expect(band).toContain('radial-gradient')
    // The wash is the page's own fill, so it melts into the surface in both
    // schemes instead of painting a visible grey rectangle.
    expect(band).toContain('var(--dsw-alias-bg-base)')
    expect(band).toContain('transparent 100%')
    expect(band).toContain('opacity: 0')
    // The blur is applied only while the band is showing, so an idle shelf
    // never pays for a backdrop filter.
    expect(css).toContain('backdrop-filter: blur(6px)')
    expect(rule('.collectionEdge')).not.toContain('backdrop-filter')
  })

  it('reveals a band only over a shelf that holds more that way', () => {
    expect(css).toContain('.collectionShelf[data-scrolling]:hover')
    expect(css).toContain('.collectionEdge:not([aria-hidden])')
    // A touch screen has no hover, so its bands stay visible.
    expect(css).toContain('(hover: none), (pointer: coarse)')
  })

  it('sizes a collection card so six fill the row including their borders', () => {
    const card = rule('.collectionCard')
    expect(card).toContain('box-sizing: border-box')
    expect(card).toContain('width: calc((100% - 60px) / 6)')
  })

  it('layers the card action below its curated expert shortcuts', () => {
    expect(rule('.collectionCard')).toContain('position: relative')
    const open = rule('.collectionCardOpen')
    expect(open).toContain('position: absolute')
    expect(open).toContain('inset: 0')
    expect(open).toContain('z-index: 1')
    const shortcut = rule('.collectionLink')
    expect(shortcut).toContain('position: relative')
    expect(shortcut).toContain('z-index: 2')
  })

  it('truncates a collection name that outgrows its cover', () => {
    const mark = rule('.collectionCoverMark')
    expect(mark).toContain('text-overflow: ellipsis')
    expect(mark).toContain('white-space: nowrap')
    // The cover is a flex container, so the mark must be allowed to shrink
    // below its content width or the ellipsis never engages.
    expect(mark).toContain('min-width: 0')
    expect(mark).toContain('max-width: 100%')
  })
})

describe('ExpertsCatalogPage card summon actions', () => {
  it('uses the always-visible expert summon treatment for the team card action', () => {
    const summon = rule('.summonButton')
    expect(summon).toContain('border: 1px solid var(--dsw-alias-border-l2)')
    expect(summon).toContain('background: var(--dsw-alias-bg-base)')
    expect(summon).not.toContain('opacity: 0')
    // The team action no longer has its own hover-only reveal style.
    expect(css).not.toContain('.useButton')
    expect(css).not.toContain('.card:hover .summonButton')
  })
})
