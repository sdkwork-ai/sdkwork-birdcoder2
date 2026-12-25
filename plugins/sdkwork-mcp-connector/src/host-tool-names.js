/**
 * Name-only Host adapter. Never materialize schemas on the visibility event path.
 *
 * Current Hosts expose `getAll(scope)`; older published Hosts expose
 * `definitions()` or the runtime-only `view()`. Keep those legacy dependencies
 * here, read-only and shape-checked; never patch the Host or retain its
 * definitions. Pinned real-Host tests cover the bridge.
 */
import { createTranslator, DEFAULT_LOCALE } from './i18n/index.js';
const tZh = createTranslator(DEFAULT_LOCALE);

export function supportsHostToolNames(tools) {
  return typeof tools?.definitions === 'function'
    || typeof tools?.view === 'function'
    || typeof tools?.getAll === 'function';
}

export function readHostToolNames(tools, { t = tZh } = {}) {
  let names;
  if (typeof tools?.definitions === 'function') {
    const definitions = tools.definitions();
    if (!Array.isArray(definitions)) throw new Error(t("Host tools.definitions() 返回格式不兼容"));
    names = definitions.map((definition) => definition?.name);
  } else if (typeof tools?.view === 'function') {
    const view = tools.view();
    if (!(view?.visible instanceof Map)
        || !(view.knownNames instanceof Set)
        || !(view.restrictableNames instanceof Set)) {
      throw new Error(t("Host tools.view() 返回格式不兼容"));
    }
    names = [...view.visible.keys()];
  } else if (typeof tools?.getAll === 'function') {
    const definitions = tools.getAll();
    if (!Array.isArray(definitions)) {
      throw new Error(t("Host tools.definitions() 返回格式不兼容"));
    }
    names = definitions.map((definition) => definition?.name);
  } else {
    // A schema fallback would reintroduce #178. Callers retain existing masks
    // on error and their independent execution guards remain active.
    throw new Error(t("当前 Host 不支持轻量工具名称读取，无法刷新工具可见性限制"));
  }
  if (names.some((name) => typeof name !== 'string' || !name)) {
    throw new Error(t("Host 工具名称格式不兼容"));
  }
  return [...new Set(names)].sort();
}

/** Pinned smart-mode contract: pre-restriction names, never schema materialization. */
export function readHostRestrictionNames(tools, agent) {
  let result;
  if (typeof tools?.view === 'function') {
    const view = tools.view(agent);
    if (!(view?.visible instanceof Map) || !(view.knownNames instanceof Set)
        || !(view.restrictableNames instanceof Set)) throw new Error('Host restrictable name view incompatible');
    result = {
      visible: [...view.visible.keys()].sort(),
      known: [...view.knownNames].sort(),
      restrictable: [...view.restrictableNames].sort(),
    };
  } else if (typeof tools?.getAll === 'function') {
    const visible = readDefinitions(tools.getAll(agent), 'visible');
    // The unscoped root carries the inherited global registrations. A
    // per-Agent restriction does not change it, so this stays the
    // pre-restriction universe the visibility mask is computed against.
    const inherited = readDefinitions(tools.getAll(), 'restrictable');
    result = {
      visible: [...new Set(visible)].sort(),
      known: [...new Set([...inherited, ...visible])].sort(),
      restrictable: [...new Set(inherited)].sort(),
    };
  } else {
    throw new Error('Host restrictable name view unavailable');
  }
  if (Object.values(result).some((names) => names.some((name) => typeof name !== 'string' || !name))) {
    throw new Error('Host restrictable name format incompatible');
  }
  return result;
}

/** Read and shape-check the names a tool registry view returned. */
function readDefinitions(definitions, label) {
  if (!Array.isArray(definitions)) throw new Error(`Host ${label} tool view incompatible`);
  return definitions.map((definition) => definition?.name);
}
