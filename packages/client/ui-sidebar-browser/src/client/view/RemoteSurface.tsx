/**
 * The host-rendered page: paints the host's frames onto a canvas placed in the
 * chrome's content container and forwards the reader's input.
 *
 * The page lives in a real Chromium on the host, so this canvas is a monitor,
 * not a document: every pointer, key and wheel event is translated from the
 * canvas box into the page's own CSS pixels and sent back over the carrier.
 */
import type { RemoteFrame, RemotePage } from '../browser/remote.ts'
import type { BrowserPresentation } from './BrowserPresentation.ts'
import css from './RemoteSurface.module.css'


/** The carrier-backed presentation: a canvas fed by the host's frames. */
/**
 * The DOM modifier bits the protocol expects, from any DOM event.
 * @param event - a mouse, wheel or keyboard event.
 * @returns the Alt/Control/Meta/Shift bit mask.
 */
interface ModifierKeys {
  readonly altKey: boolean
  readonly ctrlKey: boolean
  readonly metaKey: boolean
  readonly shiftKey: boolean
}

function modifierBits(event: ModifierKeys): number {
  return (event.altKey ? 1 : 0) | (event.ctrlKey ? 2 : 0) | (event.metaKey ? 4 : 0) | (event.shiftKey ? 8 : 0)
}
export class RemotePresentation implements BrowserPresentation {
  private host: HTMLElement | undefined
  private readonly canvas = document.createElement('canvas')
  private frameWidth = 1280
  private frameHeight = 800
  private readonly cleanups: (() => void)[] = []

  constructor(readonly page: RemotePage) {}

  /** @param viewportId - the chrome's content container. @returns the detach cleanup. */
  mount(viewportId: string): () => void {
    const host = document.getElementById(viewportId)
    if (host === null) throw new Error('remote presentation: the content container is not mounted')
    this.host = host
    this.canvas.className = css.canvas
    this.canvas.tabIndex = 0
    this.canvas.setAttribute('data-browser-remote-surface', '')
    host.append(this.canvas)
    this.bindInput()
    this.reportSize()
    const observer = new ResizeObserver(() => { this.reportSize() })
    observer.observe(this.canvas)
    this.cleanups.push(() => { observer.disconnect() })
    return () => {
      for (const cleanup of this.cleanups.splice(0)) cleanup()
      if (this.host !== host) return
      this.canvas.remove()
      this.host = undefined
    }
  }

  /** Paint one decoded frame. */
  paint(frame: RemoteFrame): void {
    this.frameWidth = frame.width
    this.frameHeight = frame.height
    const image = new Image()
    image.onload = () => {
      if (this.canvas.width !== image.naturalWidth || this.canvas.height !== image.naturalHeight) {
        this.canvas.width = image.naturalWidth
        this.canvas.height = image.naturalHeight
      }
      this.canvas.getContext('2d')?.drawImage(image, 0, 0)
    }
    image.src = `data:image/jpeg;base64,${frame.data}`
  }

  /** @returns the page's own CSS-pixel size, as last painted. */
  pageSize(): { readonly width: number; readonly height: number } {
    return { width: this.frameWidth, height: this.frameHeight }
  }

  /** Remove the canvas and every input listener. */
  dispose(): void {
    for (const cleanup of this.cleanups.splice(0)) cleanup()
    this.canvas.remove()
    this.host = undefined
  }

  /** Translate one client position into the page's CSS pixels. */
  private point(event: MouseEvent): { readonly x: number; readonly y: number } {
    const box = this.canvas.getBoundingClientRect()
    const page = this.pageSize()
    const scale = Math.min(box.width / page.width, box.height / page.height)
    const offsetX = (box.width - page.width * scale) / 2
    const offsetY = (box.height - page.height * scale) / 2
    return {
      x: Math.max(0, Math.min(page.width, (event.clientX - box.left - offsetX) / scale)),
      y: Math.max(0, Math.min(page.height, (event.clientY - box.top - offsetY) / scale)),
    }
  }

  /** Forward the reader's size so the host renders at the right scale. */
  private reportSize(): void {
    const width = this.canvas.clientWidth
    const height = this.canvas.clientHeight
    if (width > 0 && height > 0) this.page.resize(width, height)
  }

  /** Attach the input layer: pointer, wheel and keyboard. */
  private bindInput(): void {
    const canvas = this.canvas
    const send = (event: Record<string, unknown>): void => { this.page.input(event) }
    const onMouse = (action: 'down' | 'up' | 'move') => (event: MouseEvent): void => {
      const { x, y } = this.point(event)
      send({
        type: 'mouse', action, x, y, modifiers: modifierBits(event),
        button: event.button === 2 ? 'right' : event.button === 1 ? 'middle' : 'left',
      })
    }
    const down = onMouse('down')
    const up = onMouse('up')
    const move = onMouse('move')
    const wheel = (event: WheelEvent): void => {
      event.preventDefault()
      const { x, y } = this.point(event)
      send({ type: 'wheel', x, y, deltaX: event.deltaX, deltaY: event.deltaY, modifiers: modifierBits(event) })
    }
    const keydown = (event: KeyboardEvent): void => {
      // The address bar and other chrome controls keep their own keys.
      if (!canvas.contains(document.activeElement)) return
      event.preventDefault()
      send({ type: 'key', key: event.key, code: event.code, modifiers: modifierBits(event) })
    }
    const contextmenu = (event: MouseEvent): void => { event.preventDefault() }
    const focus = (): void => { canvas.focus() }
    canvas.addEventListener('mousedown', down)
    window.addEventListener('mouseup', up)
    canvas.addEventListener('mousemove', move)
    canvas.addEventListener('wheel', wheel, { passive: false })
    canvas.addEventListener('keydown', keydown)
    canvas.addEventListener('contextmenu', contextmenu)
    canvas.addEventListener('click', focus)
    this.cleanups.push(
      () => { canvas.removeEventListener('mousedown', down) },
      () => { window.removeEventListener('mouseup', up) },
      () => { canvas.removeEventListener('mousemove', move) },
      () => { canvas.removeEventListener('wheel', wheel) },
      () => { canvas.removeEventListener('keydown', keydown) },
      () => { canvas.removeEventListener('contextmenu', contextmenu) },
      () => { canvas.removeEventListener('click', focus) },
    )
  }
}
