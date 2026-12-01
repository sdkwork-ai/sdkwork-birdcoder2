/**
 * Host half of the browser backend: a real Chromium page streamed to the
 * client over a WebSocket the DSH web server admits.
 *
 * The Web deployment has no browser engine inside the page, and an iframe
 * cannot show the sites that refuse framing. So the host starts the machine's
 * own Chrome (or Edge) headless, attaches over the DevTools protocol, and
 * streams the rendered page to the tab as JPEG frames while the tab's mouse,
 * keyboard and wheel events go the other way. Every site behaves exactly as
 * it does in Chrome.
 */
import { createHash } from 'node:crypto'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Duplex } from 'node:stream'
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-host-webserver'
import { connectCdp, type CdpConnection } from './browser-cdp/cdp.ts'
import { chromiumCandidates, launchChromium } from './browser-cdp/launch.ts'
import { openBrowserSession, type BrowserInputEvent, type BrowserSession } from './browser-cdp/session.ts'

/** Path the browser backend answers with an upgrade. */
export const BROWSER_WS_PATH = '/browser-stream'

/** Path that reports whether this deployment has a browser engine. */
export const BROWSER_STATUS_PATH = '/browser-status'

/** Upper bound on one client frame; input messages are tiny. */
const MAX_MESSAGE_BYTES = 64 * 1024

/** The initial page viewport, matching the chrome's default column. */
const INITIAL_VIEWPORT = { width: 1280, height: 800 }

/** Services this plugin needs. */
export const inject = ['webServer']

/** One RFC 6455 server frame. */
function frame(payload: Buffer, opcode: 0x1 | 0x2): Buffer {
  const length = payload.length
  const header = length < 126 ? Buffer.alloc(2)
    : length < 65_536 ? Buffer.alloc(4) : Buffer.alloc(10)
  header[0] = 0x80 | opcode
  if (length < 126) header[1] = length
  else if (length < 65_536) { header[1] = 126; header.writeUInt16BE(length, 2) }
  else { header[1] = 127; header.writeBigUInt64BE(BigInt(length), 2) }
  return Buffer.concat([header, payload])
}

/** One accepted browser socket. */
interface BrowserSocket {
  send(payload: Readonly<Record<string, unknown>>): void
  close(code: number, reason: string): void
}

/**
 * Complete the WebSocket handshake for an admitted upgrade.
 * @param request - the upgrade request.
 * @param socket - the raw connection.
 * @param head - bytes the server already read.
 * @param onMessage - receives every decoded text message.
 * @returns the open socket.
 */
function acceptSocket(
  request: IncomingMessage,
  socket: Duplex,
  head: Buffer,
  onMessage: (message: string) => void,
): BrowserSocket {
  const key = request.headers['sec-websocket-key']
  const accept = typeof key === 'string'
    ? createHash('sha1').update(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest('base64')
    : ''
  socket.write([
    'HTTP/1.1 101 Switching Protocols',
    'Upgrade: websocket',
    'Connection: Upgrade',
    `Sec-WebSocket-Accept: ${accept}`,
    '', '',
  ].join('\r\n'))

  let buffered = head
  let closed = false
  const close = (code: number, reason: string): void => {
    if (closed && socket.destroyed) return
    closed = true
    try {
      const payload = Buffer.alloc(2 + Buffer.byteLength(reason))
      payload.writeUInt16BE(code, 0)
      payload.write(reason, 2)
      socket.write(frame(payload, 0x1))
      socket.end()
    } catch { /* already gone */ }
  }
  /** Decode every complete frame currently buffered. */
  const parse = (): void => {
    while (buffered.length >= 2) {
      const opcode = buffered.readUInt8(0) & 0x0f
      const masked = (buffered.readUInt8(1) & 0x80) !== 0
      let length = buffered.readUInt8(1) & 0x7f
      let offset = 2
      if (length === 126) {
        if (buffered.length < 4) return
        length = buffered.readUInt16BE(2)
        offset = 4
      } else if (length === 127) {
        if (buffered.length < 10) return
        length = Number(buffered.readBigUInt64BE(2))
        offset = 10
      }
      if (length > MAX_MESSAGE_BYTES) { close(1009, 'message too large'); return }
      const maskOffset = masked ? 4 : 0
      if (buffered.length < offset + maskOffset + length) return
      const mask = masked ? buffered.subarray(offset, offset + 4) : undefined
      const payload = Buffer.from(buffered.subarray(offset + maskOffset, offset + maskOffset + length))
      if (mask !== undefined) {
        for (let index = 0; index < payload.length; index++) payload[index] = payload.readUInt8(index) ^ mask.readUInt8(index % 4)
      }
      buffered = buffered.subarray(offset + maskOffset + length)
      if (opcode === 0x8) { close(1000, ''); return }
      if (opcode === 0x9) { socket.write(frame(payload, 0x1)); continue }
      if (opcode === 0x1) onMessage(payload.toString('utf8'))
    }
  }
  socket.on('data', (chunk: Buffer) => {
    buffered = buffered.length === 0 ? chunk : Buffer.concat([buffered, chunk])
    parse()
  })
  socket.on('error', () => { closed = true })
  socket.on('close', () => { closed = true })
  return {
    send(payload) {
      if (closed) return
      try { socket.write(frame(Buffer.from(JSON.stringify(payload), 'utf8'), 0x1)) } catch { closed = true }
    },
    close,
  }
}

/** One WebSocket's owned browser resources. */
interface StreamOwnership {
  connection: CdpConnection | undefined
  /** The address to open once the browser is up, remembered across launches. */
  pendingOpen?: string | undefined
  session: BrowserSession | undefined
  browserDispose: (() => Promise<void>) | undefined
  disposed: boolean
  readonly ws: BrowserSocket
}

/**
 * Host plugin body: answer the status probe, then serve one browser stream per
 * connecting tab on the admitted upgrade route.
 * @param ctx - host context.
 */
export function apply(ctx: Context): void {
  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    auth: 'required',
    path: BROWSER_STATUS_PATH,
    handler: (_request: IncomingMessage, response: ServerResponse, peer?: { readonly principal: { readonly kind: string } }) => {
      if (peer?.principal.kind !== 'owner') {
        response.writeHead(403, { 'content-type': 'application/json' })
        response.end(JSON.stringify({ available: false, reason: 'forbidden' }))
        return
      }
      const candidates = chromiumCandidates()
      response.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' })
      response.end(JSON.stringify({ available: candidates.length > 0, binary: candidates[0] ?? null }))
    },
  }), `ui-sidebar-browser: GET ${BROWSER_STATUS_PATH}`)

  /** Every live stream, so an unload can release their browsers. */
  const streams = new Set<StreamOwnership>()

  /** Release one stream's browser, page and socket. */
  const teardown = (owned: StreamOwnership): void => {
    if (owned.disposed) return
    owned.disposed = true
    streams.delete(owned)
    void owned.session?.close().catch(() => {})
    owned.connection?.close()
    void owned.browserDispose?.().catch(() => {
      // A browser that will not exit is reported, never retried forever.
    })
    owned.browserDispose = undefined
    owned.session = undefined
    owned.connection = undefined
  }

  ctx.effect(() => ctx.webServer.registerUpgrade({
    path: BROWSER_WS_PATH,
    auth: 'required',
    handler: (request: IncomingMessage, socket: Duplex, head: Buffer) => {
      const owned: StreamOwnership = {
        connection: undefined, session: undefined, browserDispose: undefined, disposed: false,
        ws: undefined as unknown as BrowserSocket,
      }
      const ws = acceptSocket(request, socket, head, (message) => {
        void handleMessage(owned, message)
      })
      ;(owned as { ws: BrowserSocket }).ws = ws
      streams.add(owned)
      socket.on('close', () => { teardown(owned) })
      void start(owned)
    },
  }), `ui-sidebar-browser: upgrade ${BROWSER_WS_PATH}`)

  ctx.effect(() => () => {
    for (const owned of [...streams]) teardown(owned)
  }, 'ui-sidebar-browser: close browser streams')

  /** Launch this stream's browser and announce readiness. */
  async function start(owned: StreamOwnership): Promise<void> {
    try {
      const browser = await launchChromium(INITIAL_VIEWPORT)
      const dispose = (): Promise<void> => browser.dispose()
      if (owned.disposed) { await dispose(); return }
      owned.browserDispose = dispose
      const connection = await connectCdp(browser.endpoint)
      if (isGone(owned)) { connection.close(); return }
      owned.connection = connection
      owned.ws.send({ type: 'ready' })
      // A request that arrived during launch is served now.
      if (owned.pendingOpen !== undefined) await openPage(owned)
    } catch (error) {
      owned.ws.send({ type: 'error', message: error instanceof Error ? error.message : String(error) })
      owned.ws.close(1011, 'browser unavailable')
      teardown(owned)
    }
  }

  /**
   * Open this stream's page once the browser connection exists.
   * @param owned - the stream.
   */
  async function openPage(owned: StreamOwnership): Promise<void> {
    const connection = owned.connection
    if (connection === undefined || owned.session !== undefined) return
    const url = owned.pendingOpen
    try {
      const ws = owned.ws
      const session = await openBrowserSession(
        connection,
        url,
        (frameMessage) => { ws.send({ ...frameMessage }) },
        (state) => { ws.send({ type: 'state', state }) },
      )
      owned.session = session
      ws.send({ type: 'state', state: session.getState() })
    } catch (error) {
      owned.ws.send({ type: 'error', message: error instanceof Error ? error.message : String(error) })
    }
  }

  /**
   * Whether a stream was torn down while an await was pending. The socket
   * close handler can fire at any point during launch, so this reads the flag
   * through a helper that the compiler cannot fold.
   * @param owned - the stream.
   * @returns whether it is gone.
   */
  function isGone(owned: StreamOwnership): boolean {
    return owned.disposed
  }

  /** Apply one client message to this stream's page. */
  async function handleMessage(owned: StreamOwnership, message: string): Promise<void> {
    let parsed: {
      readonly type?: string
      readonly url?: unknown
      readonly width?: unknown
      readonly height?: unknown
    } & Record<string, unknown>
    try { parsed = JSON.parse(message) as typeof parsed }
    catch { return }
    if (parsed.type === 'open') {
      // The client asks to open as soon as its socket is up, which can beat
      // this side's browser launch. Remember the address and open it once the
      // connection exists, instead of dropping the request.
      owned.pendingOpen = typeof parsed.url === 'string' ? parsed.url : owned.pendingOpen
      if (owned.connection !== undefined) await openPage(owned)
      return
    }
    if (owned.session === undefined) return
    if (parsed.type === 'input') {
      await owned.session.input(parsed as unknown as BrowserInputEvent)
      return
    }
    if (parsed.type === 'resize' && typeof parsed.width === 'number' && typeof parsed.height === 'number') {
      await owned.session.resize(parsed.width, parsed.height)
    }
  }
}
