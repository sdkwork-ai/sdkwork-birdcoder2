/**
 * Where the embedded application may be serving.
 *
 * OpenMausBot binds the first free of these loopback ports for its web UI
 * (`desktop-ports.mjs` upstream), so the panel probes them in order rather than
 * assuming one. They are loopback-only by construction: the payload never binds
 * a public address.
 *
 * The list lives in its own module — free of the layout package's types — so a
 * spec can assert the contract without resolving the frame's vocabulary.
 */
export const BOT_ORIGIN_CANDIDATES: readonly string[] = Object.freeze([
  'http://127.0.0.1:8799/',
  'http://127.0.0.1:18799/',
  'http://127.0.0.1:28799/',
])
