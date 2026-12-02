/**
 * The loopback proxy that makes the embedded application framable.
 *
 * The application's server refuses framing on purpose — `frame-ancestors
 * 'none'` plus `X-Frame-Options: DENY` on every page — and it treats a request
 * that carries browser fetch metadata as a foreign browser rather than as its
 * own desktop window. Embedding it in an `<iframe>` therefore needs one hop in
 * between: this proxy owns the origin the page frames, forwards to the server,
 * presents the owner capability on every request, and answers without the two
 * framing refusals.
 *
 * A proxy is also what keeps the shell's own chrome above the application: a
 * native view always paints above the page, so a rail tooltip, popover or dialog
 * opened over that column used to be unreachable behind it. An iframe is page
 * content, so those surfaces draw over it exactly like they draw over any other
 * mode page.
 *
 * The hop is transport-only: request and response bodies stream through
 * untouched (so the upstream's `content-encoding` and `content-length` stay
 * valid), and WebSocket upgrades are piped socket to socket — the application's
 * live streams do not work through a buffering proxy.
 */

import { request as httpRequest, type IncomingMessage, type Server, type ServerResponse, createServer } from 'node:http'
import type { Duplex } from 'node:stream'

/**
 * Request headers that name the browser, its origin, or its framing context.
 *
 * The application accepts a loopback request as its own desktop window only when
 * it does not arrive dressed as a browser page: a forwarded `origin` or
 * `sec-fetch-site` would make every request of the framed page look foreign and
 * land on its pairing screen.
 */
const BROWSER_HEADERS = new Set([
  'origin',
  'referer',
  'sec-fetch-site',
  'sec-fetch-mode',
  'sec-fetch-dest',
  'sec-fetch-user',
  'sec-ch-ua',
  'sec-ch-ua-mobile',
  'sec-ch-ua-platform',
])

/** Connection-scoped headers `node:http` manages itself on each hop. */
const HOP_HEADERS = new Set(['connection', 'keep-alive', 'proxy-authenticate', 'proxy-authorization', 'te', 'trailer', 'upgrade'])

/** Framing refusals this hop answers without: the page frames the proxy origin. */
const FRAMING_HEADERS = new Set(['x-frame-options', 'content-security-policy-report-only'])

/**
 * Listen on one loopback port.
 * @param server - the listener to start.
 * @param port - the port, or `0` for a free one.
 * @returns once the socket is accepting connections.
 */
function listen(server: Server, port: number): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(port, '127.0.0.1', () => {
      server.off('error', reject)
      resolve()
    })
  })
}

/** What one proxy instance needs to stand in front of the server child. */
export interface PanelProxyOptions {
  /** Origin the server child answers on, such as `http://127.0.0.1:49152`. */
  readonly upstream: URL
  /** Header the server child reads as the desktop owner. */
  readonly ownerHeader: string
  /** Capability value that header must carry. */
  readonly ownerToken: string
  /** Diagnostics sink; defaults to the shell's stderr. */
  readonly report?: ((line: string) => void) | undefined
  /**
   * Loopback port to listen on, so the framed origin — and the application's
   * storage under it — survives a restart. Omitted or `0` asks for a free port.
   */
  readonly port?: number | undefined
}

/**
 * Rewrite one inbound request for the upstream hop.
 * @param headers - the browser's request headers.
 * @param options - upstream origin and owner capability.
 * @returns headers the application's server reads as its own desktop window.
 */
export function upstreamRequestHeaders(
  headers: IncomingMessage['headers'],
  options: Pick<PanelProxyOptions, 'upstream' | 'ownerHeader' | 'ownerToken'>,
): Record<string, string> {
  const forwarded: Record<string, string> = {}
  for (const [name, value] of Object.entries(headers)) {
    const key = name.toLowerCase()
    if (value === undefined || BROWSER_HEADERS.has(key) || HOP_HEADERS.has(key)) continue
    forwarded[key] = Array.isArray(value) ? value.join(', ') : value
  }
  // The upstream is reached over loopback, so the Host it routes on is its own.
  forwarded.host = options.upstream.host
  forwarded[options.ownerHeader.toLowerCase()] = options.ownerToken
  return forwarded
}

/**
 * Rewrite one upstream response for the framed page.
 * @param headers - the upstream response headers.
 * @returns headers whose framing refusals are gone.
 */
export function downstreamResponseHeaders(headers: IncomingMessage['headers']): Record<string, string> {
  const forwarded: Record<string, string> = {}
  for (const [name, value] of Object.entries(headers)) {
    const key = name.toLowerCase()
    if (value === undefined || HOP_HEADERS.has(key) || FRAMING_HEADERS.has(key)) continue
    if (key === 'content-security-policy') {
      const kept = (Array.isArray(value) ? value.join('; ') : value)
        .split(';')
        .map((directive: string) => directive.trim())
        .filter((directive: string) => directive !== '' && !directive.toLowerCase().startsWith('frame-ancestors'))
      if (kept.length === 0) continue
      forwarded[key] = kept.join('; ')
      continue
    }
    forwarded[key] = Array.isArray(value) ? value.join(', ') : value
  }
  return forwarded
}

/** One running proxy, from the first framed request to its close. */
export class OpenMausBotProxy {
  private server: Server | undefined
  private origin: string | undefined
  private readonly sockets = new Set<Duplex>()

  /** @param options - upstream origin, owner capability, and diagnostics. */
  constructor(private readonly options: PanelProxyOptions) {}

  /** The origin the page frames, once listening. */
  get url(): string | undefined {
    return this.origin
  }

  /**
   * Listen on the preferred loopback port and forward to the server child.
   *
   * The port matters: the page frames this origin, and the application keeps its
   * interface state — the advanced-mode flag among it — in the origin's
   * `localStorage`. A new port each launch is a new origin, so every run would
   * start from a blank application. A caller that wants the state to survive
   * passes the port it used last; a taken port falls back to a free one.
   * @returns the origin the page should frame.
   */
  async start(): Promise<string> {
    const existing = this.origin
    if (existing !== undefined) return existing
    const server = createServer((request, response) => { this.forward(request, response) })
    server.on('upgrade', (request, socket, head) => { this.upgrade(request, socket, head) })
    const preferred = this.options.port ?? 0
    try {
      await listen(server, preferred)
    } catch (error) {
      if (preferred === 0) throw error
      // The old port is held by something else; a free one keeps the panel
      // working, at the cost of the frame's stored state.
      this.options.report?.(`openmausbot: ${String(preferred)} is taken (${error instanceof Error ? error.message : String(error)}); using a free port`)
      await listen(server, 0)
    }
    server.on('connection', (socket) => {
      this.sockets.add(socket)
      socket.on('close', () => { this.sockets.delete(socket) })
    })
    this.server = server
    const address = server.address()
    const port = typeof address === 'object' && address !== null ? address.port : 0
    this.origin = `http://127.0.0.1:${String(port)}`
    return this.origin
  }

  /** Close the listener and every socket it still holds. Safe to call twice. */
  stop(): void {
    const server = this.server
    this.server = undefined
    this.origin = undefined
    for (const socket of this.sockets) socket.destroy()
    this.sockets.clear()
    server?.close()
  }

  /**
   * Forward one request and stream its body both ways.
   * @param request - the browser's request.
   * @param response - the response the page reads.
   */
  private forward(request: IncomingMessage, response: ServerResponse): void {
    const upstream = httpRequest({
      protocol: this.options.upstream.protocol,
      hostname: this.options.upstream.hostname,
      port: this.options.upstream.port,
      method: request.method,
      path: request.url,
      headers: upstreamRequestHeaders(request.headers, this.options),
    })
    upstream.on('response', (answer) => {
      response.writeHead(answer.statusCode ?? 502, downstreamResponseHeaders(answer.headers))
      answer.pipe(response)
    })
    upstream.on('error', (error) => {
      this.report(`openmausbot: panel proxy request failed: ${error.message}`)
      if (!response.headersSent) response.writeHead(502)
      response.end()
    })
    request.pipe(upstream)
  }

  /**
   * Pipe one WebSocket upgrade socket to socket.
   * @param request - the handshake the page sent.
   * @param socket - the page's socket.
   * @param head - bytes the page already sent.
   */
  private upgrade(request: IncomingMessage, socket: Duplex, head: Buffer): void {
    this.sockets.add(socket)
    socket.on('close', () => { this.sockets.delete(socket) })
    const upstream = httpRequest({
      protocol: this.options.upstream.protocol,
      hostname: this.options.upstream.hostname,
      port: this.options.upstream.port,
      method: request.method,
      path: request.url,
      headers: upstreamRequestHeaders(request.headers, this.options),
    })
    upstream.on('upgrade', (answer, answerSocket: Duplex, answerHead: Buffer) => {
      const head2 = [`HTTP/1.1 ${String(answer.statusCode ?? 101)} ${answer.statusMessage ?? 'Switching Protocols'}`]
      for (let index = 0; index < answer.rawHeaders.length; index += 2) {
        head2.push(`${String(answer.rawHeaders[index])}: ${String(answer.rawHeaders[index + 1])}`)
      }
      head2.push('', '')
      socket.write(head2.join('\r\n'))
      if (answerHead.length > 0) socket.write(answerHead)
      if (head.length > 0) answerSocket.write(head)
      this.sockets.add(answerSocket)
      answerSocket.on('close', () => { this.sockets.delete(answerSocket) })
      answerSocket.pipe(socket)
      socket.pipe(answerSocket)
    })
    upstream.on('error', (error) => {
      this.report(`openmausbot: panel proxy upgrade failed: ${error.message}`)
      socket.destroy()
    })
    upstream.end()
  }

  /** Forward one diagnostic line to the configured sink. */
  private report(line: string): void {
    const sink = this.options.report ?? ((text: string) => { process.stderr.write(`${text}\n`) })
    sink(line)
  }
}
