import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import vm from 'node:vm';

/**
 * The browser half must load and apply.
 *
 * `src/client.js` is the connector product's compiled browser bundle, shipped
 * verbatim into `lib/` by `scripts/build-sdkwork-mcp-connector.mjs`. A syntax or
 * scope defect inside it is invisible to artifact-level checks — the file is
 * read as text — and only shows up in the running application, where a throwing
 * `apply()` is caught and logged and the connector's surfaces silently never
 * register. These tests execute the bundle the way the Host's module loader
 * does and assert the effects `apply()` must leave behind, so a bundle that no
 * longer runs fails here instead of at startup.
 */

const BUNDLE = fileURLToPath(new URL('../src/client.js', import.meta.url));

/** Style element ids the browser half installs; one per stylesheet it owns. */
const STYLE_IDS = ['dsh-mcp-connector-overlay', 'dsh-mcp-connector-settings'];

/** Slot registrations the browser half must request. */
const SLOT_REQUESTS = [
  'inject:settings.section',
  'inject:settings.plugin.item',
  'inject:shell.overlay',
];

/**
 * Build the globals the browser half boots against.
 * @returns sandbox and the records it collects.
 */
function createSandbox() {
  const styles = [];
  const sandbox = {
    URL,
    URLSearchParams,
    clearInterval,
    clearTimeout,
    console,
    crypto: globalThis.crypto,
    document: {
      addEventListener() {},
      body: {},
      createElement: () => ({ dataset: {}, textContent: '', remove() {} }),
      head: { append: (style) => styles.push(style) },
      querySelector: () => null,
      removeEventListener() {},
    },
    queueMicrotask,
    setInterval,
    setTimeout,
  };
  sandbox.window = {
    addEventListener() {},
    fetch: async () => ({ ok: true, json: async () => ({}) }),
    localStorage: { getItem: () => null, removeItem() {}, setItem() {} },
    location: { hash: '', href: 'http://127.0.0.1/', origin: 'http://127.0.0.1', pathname: '/', search: '' },
    matchMedia: () => ({ addEventListener() {}, matches: false, removeEventListener() {} }),
    removeEventListener() {},
    sessionStorage: { getItem: () => null, removeItem() {}, setItem() {} },
  };
  sandbox.globalThis = sandbox;
  sandbox.window.window = sandbox.window;
  return { sandbox, styles };
}

/**
 * Stub the runtime modules the bundle imports from its Host.
 * @param id - requested module id.
 * @returns the module namespace the Host would provide.
 */
function requireStub(id) {
  if (id === 'react/jsx-runtime') return { Fragment: 'Fragment', jsx: () => ({}), jsxs: () => ({}) };
  if (id === 'react') {
    return { createElement: () => ({}), default: {}, useEffect: () => {}, useState: () => [undefined, () => {}] };
  }
  if (id === 'react-dom') return { createPortal: () => ({}) };
  throw new Error(`client-bundle: unexpected runtime import ${id}`);
}

/**
 * Load one bundle file as the Host's module loader would.
 * @returns the module exports the bundle publishes.
 */
function loadBundle() {
  const { sandbox, styles } = createSandbox();
  let factory;
  sandbox.window.__ModuleLoader__ = { load: (entry) => { factory = entry.factory; } };
  vm.runInNewContext(readFileSync(BUNDLE, 'utf8'), sandbox, { filename: BUNDLE });
  assert.equal(typeof factory, 'function', 'the bundle must publish a module factory');
  return { styles, exports: factory(requireStub) };
}

/**
 * Run the bundle's `apply()` against a stubbed plugin context.
 * @returns what the half installed and registered.
 */
function applyBundle() {
  const { styles, exports } = loadBundle();
  const effects = [];
  const slots = [];
  const ctx = {
    effect(fn) {
      const dispose = fn();
      effects.push(typeof dispose === 'function');
      return typeof dispose === 'function' ? dispose : () => {};
    },
    get: () => undefined,
    inject() {},
    on: () => () => {},
    slots: {
      inject: (name) => slots.push(`inject:${name}`),
      register: (entry) => {
        slots.push(`register:${entry.name}:${entry.id}`);
        return () => {};
      },
    },
  };
  exports.apply(ctx);
  return { effects, exports, slots, styles };
}

test('the browser half exports the apply and inject halves', () => {
  const { exports } = loadBundle();
  assert.equal(typeof exports.apply, 'function');
  assert.ok(Array.isArray(exports.inject));
});

test('apply() runs to completion and installs both stylesheets', () => {
  const { effects, styles } = applyBundle();
  assert.equal(styles.length, STYLE_IDS.length, 'each owned stylesheet is installed once');
  for (const id of STYLE_IDS) {
    assert.ok(styles.some((style) => style.dataset.plugin === id), `${id} is installed`);
  }
  assert.ok(effects.every(Boolean), 'every effect returns a disposer');
});

test('apply() registers the overlay and settings slots', () => {
  const { slots } = applyBundle();
  for (const request of SLOT_REQUESTS) assert.ok(slots.includes(request), `${request} is registered`);
});
