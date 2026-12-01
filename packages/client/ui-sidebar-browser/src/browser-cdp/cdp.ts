/**
 * Minimal Chrome DevTools Protocol client: one WebSocket session, a request
 * map, and protocol events delivered to subscribers.
 *
 * The browser backend speaks CDP directly instead of through a driver
 * library: it needs exactly three things from the protocol — commands with
 * replies, domain events, and a bounded wait for one specific event.
 */
import WebSocket from 'ws'

/** A CDP request or event frame as the protocol defines it. */
interface CdpFrame {
  readonly id?: number
  readonly method?: string
  readonly params?: unknown
  readonly result?: unknown
  readonly error?: { readonly code: number; readonly message: string }
  readonly sessionId?: string
}

/** One protocol event, as delivered to a subscriber. */
export interface CdpEvent {
  /** The protocol method, e.g. `Page.loadEventFired`. */
  readonly method: string
  /** The event payload. */
  readonly params: unknown
}

/** A live CDP connection. */
export interface CdpConnection {
  /**
   * Run one protocol command.
   * @param method - the protocol method.
   * @param params - its payload.
   * @returns the command's result payload.
   */
  send(method: string, params?: Readonly<Record<string, unknown>>): Promise<unknown>
  /**
   * Run one command in a flattened browser session (a page target).
   * @param sessionId - the target session.
   * @param method - the protocol method.
   * @param params - its payload.
   * @returns the command's result payload.
   */
  sendTo(sessionId: string, method: string, params?: Readonly<Record<string, unknown>>): Promise<unknown>
  /**
   * Observe protocol events.
   * @param listener - receives every event for the connection's lifetime.
   * @returns the unsubscribe disposer.
   */
  subscribe(listener: (event: CdpEvent) => void): () => void
  /**
   * Resolve on the next event whose method matches.
   * @param method - the protocol method to await.
   * @param timeoutMs - how long to wait before giving up.
   * @returns whether the event arrived in time.
   */
  waitFor(method: string, timeoutMs: number): Promise<boolean>
  /** Close the socket and reject everything still in flight. */
  close(): void
}

/** Upper bound on one command's reply, so a hung browser cannot wedge a tab. */
export const CDP_COMMAND_TIMEOUT_MS = 30_000

/**
 * Connect to a DevTools endpoint.
 * @param url - the target's `webSocketDebuggerUrl`.
 * @returns the open connection.
 * @throws when the socket cannot be opened.
 */
export async function connectCdp(url: string): Promise<CdpConnection> {
  const socket = new WebSocket(url, { perMessageDeflate: false, maxPayload: 64 * 1024 * 1024 })
  await new Promise<void>((resolve, reject) => {
    const fail = (error: unknown): void => { reject(error instanceof Error ? error : new Error(String(error))) }
    socket.once('open', () => { socket.off('error', fail); resolve() })
    socket.once('error', fail)
  })

  let sequence = 0
  let closed = false
  const pending = new Map<number, { resolve: (value: unknown) => void; reject: (error: Error) => void; timer: NodeJS.Timeout }>()
  const listeners = new Set<(event: CdpEvent) => void>()
  const waiters = new Set<{ method: string; resolve: () => void }>()

  /** Fail every in-flight command; called once, when the socket dies. */
  const failAll = (error: Error): void => {
    for (const entry of pending.values()) {
      clearTimeout(entry.timer)
      entry.reject(error)
    }
    pending.clear()
  }

  socket.on('message', (data: WebSocket.RawData) => {
    let frame: CdpFrame
    try {
      frame = JSON.parse(Buffer.from(data as Buffer).toString('utf8')) as CdpFrame
    } catch {
      return
    }
    if (typeof frame.id === 'number') {
      const entry = pending.get(frame.id)
      if (entry === undefined) return
      pending.delete(frame.id)
      clearTimeout(entry.timer)
      if (frame.error !== undefined) entry.reject(new Error(`CDP ${frame.error.code}: ${frame.error.message}`))
      else entry.resolve(frame.result)
      return
    }
    if (typeof frame.method !== 'string') return
    const event: CdpEvent = { method: frame.method, params: frame.params,
      ...(frame.sessionId === undefined ? {} : { sessionId: frame.sessionId }) }
    for (const listener of [...listeners]) {
      try { listener(event) } catch (error) { console.error('browser: protocol listener failed', error) }
    }
    for (const waiter of [...waiters]) {
      if (waiter.method !== frame.method) continue
      waiters.delete(waiter)
      waiter.resolve()
    }
  })
  socket.on('close', () => {
    closed = true
    failAll(new Error('CDP connection closed'))
  })
  socket.on('error', (error) => {
    console.error('browser: CDP socket error', error)
  })

  /**
   * Send one frame and track its reply.
   *
   * `ws` reports a write failure through its callback, and this promise also
   * settles on the protocol reply, so the callback only has to fail a request
   * the socket could not write. A late callback for an already-settled id is
   * ignored.
   */
  const dispatch = (payload: Record<string, unknown>): Promise<unknown> => {
    if (closed) return Promise.reject(new Error('CDP connection closed'))
    const id = ++sequence
    const text = JSON.stringify({ id, ...payload })
    return new Promise<unknown>((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(id)
        reject(new Error(`CDP ${String(payload.method)} timed out`))
      }, CDP_COMMAND_TIMEOUT_MS)
      timer.unref()
      pending.set(id, { resolve, reject, timer })
      try {
        socket.send(text, (error?: Error | null) => {
          // ws settles its callback with no error on a clean write; only a
          // reported failure rejects the command still waiting for its reply.
          if (error === undefined || error === null) return
          const entry = pending.get(id)
          if (entry === undefined) return
          pending.delete(id)
          clearTimeout(entry.timer)
          entry.reject(error)
        })
      } catch (error) {
        const entry = pending.get(id)
        if (entry === undefined) return
        pending.delete(id)
        clearTimeout(entry.timer)
        entry.reject(error instanceof Error ? error : new Error(String(error)))
      }
    })
  }

  return {
    send: (method, params) => dispatch({ method, params: params ?? {} }),
    sendTo: (sessionId, method, params) => dispatch({ sessionId, method, params: params ?? {} }),
    subscribe(listener) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    async waitFor(method, timeoutMs) {
      return await new Promise<boolean>((resolve) => {
        const waiter = { method, resolve: () => { resolve(true) } }
        waiters.add(waiter)
        const timer = setTimeout(() => {
          waiters.delete(waiter)
          resolve(false)
        }, timeoutMs)
        timer.unref()
        // The waiter resolves through this wrapper so its timeout is cleared
        // exactly once, whether the event or the deadline came first.
        const settle = waiter.resolve
        waiter.resolve = () => { clearTimeout(timer); settle() }
      })
    },
    close() {
      closed = true
      failAll(new Error('CDP connection closed'))
      try { socket.close() } catch { /* already gone */ }
    },
  }
}
