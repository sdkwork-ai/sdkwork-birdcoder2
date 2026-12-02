/**
 * Project the sibling `sdkwork-models` catalog into `llm-pi-ai`'s relay seed
 * module.
 *
 * The relay routes this build ships (`sdkwork` and `birdcoder`) advertise a
 * model catalog before any configuration exists, so the seed decides what the
 * model picker offers a user who has not fetched an endpoint's own listing.
 * That seed is projected from the catalog rather than hand-kept: every current
 * general-purpose chat model of every vendor — rows the catalog deprecates,
 * retires, or hides are excluded, so is a row the catalog replaced with another
 * offered row, and so is a specialized endpoint the catalog keeps off code
 * surfaces (`codingVisible: false`: OCR, translation, role-play, character,
 * live audio, or robotics) — in the catalog's own mainstream order (vendor
 * `sortOrder`, then lifecycle, then `rankScore`), with the DeepSeek block
 * hoisted to the top because BirdCoder's picker keeps DeepSeek first.
 *
 *   node scripts/generate-sdkwork-relay-models.mjs
 *   node scripts/generate-sdkwork-relay-models.mjs --check   # fail when stale
 *
 * Regenerate after a catalog bump. The sibling checkout is resolved from this
 * repository's parent directory (the `sdkwork-space` workspace layout) and can
 * be overridden with `SDKWORK_MODELS_ROOT`.
 */
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const modelsRoot = process.env.SDKWORK_MODELS_ROOT
  ?? resolve(repositoryRoot, '..', 'sdkwork-models', 'models')
const outputFile = join(repositoryRoot, 'packages', 'llm', 'llm-pi-ai', 'src', 'relay-models.generated.ts')

/** Vendor whose block leads the relay catalog in the picker. */
const LEADING_VENDOR = 'deepseek'

/** Modalities pi-ai models can accept; every other catalog modality is dropped. */
const INPUT_MODALITIES = new Set(['text', 'image'])

/**
 * The catalog protocol a relay model is served on, chosen preferred-first.
 *
 * A relay stands in for each vendor's own endpoint, so it must be asked in a
 * protocol that endpoint publishes. Anthropic Messages leads because it is the
 * one face every coding-agent vendor now ships and the one this product's
 * gateway is built around; OpenAI Chat Completions is the fallback for the
 * vendors that publish no Anthropic-compatible Messages face.
 */
const PROTOCOL_PREFERENCE = ['anthropic_messages', 'openai_compatible']

/**
 * The relay protocol for one catalog model, from the protocols its vendor
 * declares in `vendor.json#/supportedProtocols`.
 *
 * The preference order is the product's; the availability is the vendor's. A
 * vendor that publishes no Anthropic-compatible face is never claimed to have
 * one, because the resulting `/v1/messages` request would 404 rather than
 * degrade. A vendor declaring neither preferred protocol (an image, audio, or
 * otherwise native-only vendor) is refused: the relay cannot serve it, and
 * silently defaulting would invent a wire format.
 * @param {string} vendorCode - the model's vendor code.
 * @param {Map<string, object>} vendorFrontiers - each vendor's `vendor.json` by code.
 * @returns {'anthropic-messages' | 'openai-completions'} the relay wire protocol.
 */
function relayProtocol(vendorCode, vendorFrontiers) {
  const declared = vendorFrontiers.get(vendorCode)?.supportedProtocols ?? []
  for (const protocolCode of PROTOCOL_PREFERENCE) {
    if (declared.includes(protocolCode)) return PROTOCOL_WIRE[protocolCode]
  }
  throw new Error(
    `vendor "${vendorCode}" declares ${declared.length === 0 ? 'no protocols' : declared.join('/')};`
    + ` the relay serves a model only over ${PROTOCOL_PREFERENCE.join(' or ')}`,
  )
}

/**
 * Whether one vendor declares the Anthropic Messages face.
 *
 * Recorded next to the derived protocol rather than inferred from it, so a
 * reader can tell "the vendor publishes this face" from "this is the face the
 * relay happened to choose". A credential is admitted to an Anthropic face only
 * where the vendor declares one, and that answer has to survive independently
 * of the preference order above.
 * @param {string} vendorCode - the model's vendor code.
 * @param {Map<string, object>} vendorFrontiers - each vendor's `vendor.json` by code.
 * @returns {boolean} whether the vendor lists `anthropic_messages`.
 */
function declaresAnthropicMessages(vendorCode, vendorFrontiers) {
  return (vendorFrontiers.get(vendorCode)?.supportedProtocols ?? []).includes('anthropic_messages')
}

/** The pi-ai protocol id each catalog protocol code maps to. */
const PROTOCOL_WIRE = {
  anthropic_messages: 'anthropic-messages',
  openai_compatible: 'openai-completions',
}

function readJson(path) {
  return JSON.parse(readFileSync(path, 'utf8'))
}

function compareText(left, right) {
  const normalizedLeft = left.toLowerCase()
  const normalizedRight = right.toLowerCase()
  return normalizedLeft < normalizedRight ? -1 : normalizedLeft > normalizedRight ? 1 : 0
}

function lifecycleOrder(value) {
  return value === 'active' ? 0 : value === 'preview' ? 1 : 2
}

/** The catalog entry to read for one vendor: the global region wins over a regional one. */
function preferredVendorEntries(index) {
  const byCode = new Map()
  for (const entry of index.vendors) {
    const current = byCode.get(entry.vendorCode)
    if (current === undefined || entry.regionCode === 'global') byCode.set(entry.vendorCode, entry)
  }
  return byCode
}

/**
 * Whether the catalog itself calls one row current: offered in that region and
 * neither deprecated nor retired. A row missing either status field is not
 * treated as current, so an older catalog schema cannot leak a legacy model
 * into the picker.
 * @param {object} model - one catalog model row.
 * @returns {boolean} whether the row is current.
 */
function isCurrentOffer(model) {
  return model.shelfState === 'listed'
    && model.routingState === 'enabled'
    && ['active', 'preview'].includes(model.lifecycle)
    && ['active', 'preview'].includes(model.releaseStage)
}

/**
 * Whether the catalog offers one row to code and agent surfaces. A chat model
 * the catalog marks `codingVisible: false` is a specialized endpoint — OCR,
 * translation, role-play, character, live audio, or robotics — rather than a
 * general-purpose LLM, so the model picker behind a coding agent must not list
 * it.
 * @param {object} model - one catalog model row.
 * @returns {boolean} whether the row is a general-purpose LLM.
 */
function isGeneralLlm(model) {
  return model.codingVisible === true
}

/**
 * The catalog key a row's `replacementModel` names. The field is a vendor-local
 * model id, so it is qualified with the row's vendor unless it already carries
 * a vendor prefix.
 * @param {object} model - one catalog model row.
 * @returns {string | undefined} the replacement's catalog key.
 */
function replacementKey(model) {
  const target = model.replacementModel
  if (!target) return undefined
  return target.includes('/') ? target : `${model.vendorCode}/${target}`
}

/**
 * Hide a model the catalog has replaced, when the model it names as its
 * successor is itself offered. The picker then shows the head of each
 * replacement chain instead of every legacy member of it. A model whose named
 * successor is not offered stays, so nothing disappears without a visible
 * replacement, and a cycle in the catalog's links cannot loop.
 * @param {Map<string, object>} rowsByKey - every chat row by catalog key.
 * @param {object[]} models - rows the catalog calls current, in mainstream order.
 * @returns {object[]} the rows to show: current and not superseded by another shown row.
 */
function hideSuperseded(rowsByKey, models) {
  const offered = new Map(models.map(row => [row.model.catalogKey, row.model]))
  const superseded = new Set()
  for (const [key, model] of offered) {
    const seen = new Set([key])
    let nextKey = replacementKey(model)
    while (nextKey !== undefined && !seen.has(nextKey)) {
      if (offered.has(nextKey)) {
        superseded.add(key)
        break
      }
      seen.add(nextKey)
      const next = rowsByKey.get(nextKey)
      nextKey = next === undefined ? undefined : replacementKey(next)
    }
  }
  return models.filter(row => !superseded.has(row.model.catalogKey))
}

/**
 * One authoritative row per chat model, keyed by catalog key. Every region's
 * model files contribute, because a vendor may publish a model in only one
 * region; the vendor's preferred region (the global region when it has one)
 * decides a key's status. A model the preferred region retires is therefore
 * not offered even when a regional catalog still lists it as active, while a
 * model that exists only in a regional catalog keeps that region's row. Only
 * rows the catalog calls current survive, a row the catalog replaced with
 * another current row is left out, and the survivors are narrowed to
 * general-purpose LLMs so a specialized endpoint never reaches a coding picker.
 * The vendor metadata (display name, ordering) comes from the preferred entry.
 * @param {{ catalog: object, vendorEntries: Map<string, object> }} input - catalog index and vendor regions.
 * @returns {{ models: object[], excluded: Record<string, number> }} current general-purpose chat models in mainstream order, plus why other rows were dropped.
 */
function collectModels({ catalog, vendorEntries }) {
  const rowsByKey = new Map()
  const vendors = new Map()
  for (const [vendorCode, entry] of vendorEntries) {
    const vendorPath = join(modelsRoot, entry.path)
    if (existsSync(vendorPath)) vendors.set(vendorCode, readJson(vendorPath))
  }
  for (const entry of catalog.vendors) {
    const preferred = vendorEntries.get(entry.vendorCode) === entry
    for (const file of entry.modelFiles) {
      const modelPath = join(modelsRoot, file)
      if (!existsSync(modelPath)) continue
      const model = readJson(modelPath)
      if (model.primaryCapability !== 'chat') continue
      const current = rowsByKey.get(model.catalogKey)
      if (current === undefined || preferred) rowsByKey.set(model.catalogKey, model)
    }
  }
  const excluded = { deprecated: 0, retired: 0, hidden: 0, disabled: 0, superseded: 0, specialized: 0, other: 0 }
  const currentRows = []
  for (const model of rowsByKey.values()) {
    if (isCurrentOffer(model)) {
      currentRows.push({ model, vendor: vendors.get(model.vendorCode) })
      continue
    }
    if (model.lifecycle === 'retired' || model.releaseStage === 'retired') {
      excluded.retired += 1
    } else if (model.lifecycle === 'deprecated' || model.releaseStage === 'deprecated') {
      excluded.deprecated += 1
    } else if (model.shelfState !== 'listed') {
      excluded.hidden += 1
    } else if (model.routingState !== 'enabled') {
      excluded.disabled += 1
    } else {
      excluded.other += 1
    }
  }
  // Supersession resolves over every current offer, including the specialized
  // rows this projection drops: a legacy preview is replaced by a live-audio
  // model, and it must not resurface because its head is filtered out.
  const offered = hideSuperseded(rowsByKey, currentRows)
  excluded.superseded = currentRows.length - offered.length
  const models = offered.filter(row => isGeneralLlm(row.model))
  excluded.specialized = offered.length - models.length
  models.sort((left, right) => (
    (left.vendor?.sortOrder ?? Number.MAX_SAFE_INTEGER) - (right.vendor?.sortOrder ?? Number.MAX_SAFE_INTEGER)
    || lifecycleOrder(left.model.lifecycle) - lifecycleOrder(right.model.lifecycle)
    || Number(right.model.rankScore ?? 0) - Number(left.model.rankScore ?? 0)
    || compareText(left.model.modelId, right.model.modelId)
  ))
  // The relay protocol is a property of the vendor's published faces, resolved
  // once per row so the projection states which wire format serves it.
  const shown = new Set(models.map(row => row.model.vendorCode))
  const vendorFrontiers = new Map([...vendors].filter(([vendorCode]) => shown.has(vendorCode)))
  const projected = models.map(row => ({
    ...row,
    api: relayProtocol(row.model.vendorCode, vendorFrontiers),
    supportsAnthropicMessages: declaresAnthropicMessages(row.model.vendorCode, vendorFrontiers),
  }))
  return { models: projected, excluded }
}

/**
 * Reject a projection that would show a model twice, show a model beside the
 * successor the catalog names for it, split a vendor across the list, or lead
 * with a vendor other than the DeepSeek block.
 * @param {object[]} rows - projected rows in picker order.
 */
function assertProjection(rows) {
  const keys = new Set()
  const vendors = new Set()
  let previousVendor
  for (const { model } of rows) {
    if (keys.has(model.catalogKey)) {
      throw new Error(`duplicate catalog key in the relay projection: ${model.catalogKey} (is a vendor published in two regions?)`)
    }
    keys.add(model.catalogKey)
    if (model.vendorCode !== previousVendor) {
      if (vendors.has(model.vendorCode)) {
        throw new Error(`vendor "${model.vendorCode}" is not a contiguous block; the picker would interleave providers`)
      }
      vendors.add(model.vendorCode)
      previousVendor = model.vendorCode
    }
  }
  for (const { model } of rows) {
    const target = replacementKey(model)
    if (target !== undefined && keys.has(target)) {
      throw new Error(`"${model.catalogKey}" names "${target}" as its replacement, but the projection would show both`)
    }
  }
  if (rows[0]?.model.vendorCode !== LEADING_VENDOR) {
    throw new Error(`the relay projection must lead with "${LEADING_VENDOR}", not "${rows[0]?.model.vendorCode ?? 'nothing'}"`)
  }
}

/**
 * Lead with the one vendor the product keeps on top, keeping every other
 * vendor's catalog order.
 * @param {object[]} rows - catalog rows in mainstream order.
 * @returns {object[]} rows with the leading vendor's block first.
 */
function hoistLeadingVendor(rows) {
  const leading = rows.filter(row => row.model.vendorCode === LEADING_VENDOR)
  if (leading.length === 0) return rows
  return [...leading, ...rows.filter(row => row.model.vendorCode !== LEADING_VENDOR)]
}

/**
 * Emit one string literal in the repository's single-quoted style. The JSON
 * form is the escaping source of truth (control characters, backslashes), so
 * only the delimiters change.
 * @param value - catalog text to emit.
 * @returns the TypeScript literal.
 */
function js(value) {
  const json = JSON.stringify(value)
  if (!json.startsWith('"')) return json
  return `'${json.slice(1, -1).replaceAll('\'', '\\\'')}'`
}

function renderModel(row) {
  const { model, vendor } = row
  const input = (model.inputModalities ?? []).filter(modality => INPUT_MODALITIES.has(modality))
  return [
    '  {',
    `    catalogKey: ${js(model.catalogKey)},`,
    `    modelId: ${js(model.modelId)},`,
    `    displayName: ${js(model.displayName)},`,
    `    vendorCode: ${js(model.vendorCode)},`,
    `    vendorName: ${js(vendor?.displayName ?? model.vendorName ?? model.vendorCode)},`,
    `    api: ${js(row.api)},`,
    `    supportsAnthropicMessages: ${row.supportsAnthropicMessages},`,
    `    contextWindow: ${Number(model.contextTokens ?? 0)},`,
    `    maxTokens: ${Number(model.maxOutputTokens ?? 0)},`,
    `    input: [${input.map(js).join(', ')}],`,
    '  },',
  ].join('\n')
}

function render(rows, catalog) {
  return `/**
 * Generated relay seed catalog for the harness-shipped relay routes
 * (\`sdkwork\`, \`birdcoder\`): every current general-purpose chat model the
 * SDKWork models catalog offers — no deprecated, retired, hidden,
 * already-replaced, or specialized (non-LLM) row — in the catalog's own
 * mainstream order, with the DeepSeek block leading.
 *
 * Source: sdkwork-models catalog ${catalog.catalogVersion} (generatedAt ${catalog.generatedAt}).
 * Regenerate with \`node scripts/generate-sdkwork-relay-models.mjs\`; do not edit by hand.
 */

/** One catalog model the relay routes seed, in picker order. */
export interface SdkworkRelayModelPreset {
  /** Catalog key (\`<vendor>/<modelId>\`); also the relay's wire model id. */
  readonly catalogKey: string
  /** Vendor-local model id. */
  readonly modelId: string
  /** Model name as the catalog spells it, without the vendor prefix. */
  readonly displayName: string
  /** Owning sdkwork-models vendor code. */
  readonly vendorCode: string
  /** Vendor name as the catalog spells it. */
  readonly vendorName: string
  /**
   * Wire protocol the relay serves this model on: the vendor's
   * \`anthropic_messages\` face when it declares one, otherwise its
   * \`openai_compatible\` face. Projected from
   * \`vendor.json#/supportedProtocols\`, so a vendor that publishes no
   * Anthropic-compatible Messages endpoint is never asked for one.
   */
  readonly api: 'anthropic-messages' | 'openai-completions'
  /**
   * Whether this model's vendor declares the Anthropic Messages face in
   * \`vendor.json#/supportedProtocols\`. The vendor's own answer, kept apart
   * from {@link api}: a credential may be presented to an Anthropic face only
   * where the vendor publishes one, and that check must not depend on the
   * relay's protocol preference.
   */
  readonly supportsAnthropicMessages: boolean
  /** Context window in tokens; \`0\` when the catalog states none. */
  readonly contextWindow: number
  /** Maximum output tokens; \`0\` when the catalog states none. */
  readonly maxTokens: number
  /** Accepted input modalities. */
  readonly input: readonly ('text' | 'image')[]
}

/** Catalog version the seed was projected from. */
export const RELAY_MODEL_CATALOG_VERSION = ${js(catalog.catalogVersion)}

/** Relay seed models in picker order: the DeepSeek block first, then the catalog's own order. */
export const RELAY_MODEL_PRESETS: readonly SdkworkRelayModelPreset[] = [
${rows.map(renderModel).join('\n')}
]
`
}

const catalog = readJson(join(modelsRoot, 'index.json'))
const vendorEntries = preferredVendorEntries(catalog)
const { models, excluded } = collectModels({ catalog, vendorEntries })
if (models.length === 0) {
  throw new Error(`no current chat models under ${modelsRoot}; is the catalog checkout present?`)
}
const rows = hoistLeadingVendor(models)
assertProjection(rows)
const rendered = render(rows, catalog)
const checkOnly = process.argv.includes('--check')
if (checkOnly) {
  // `--check` is the regression gate for a catalog bump that was not followed by
  // a regeneration: the committed seed must equal what the catalog projects today.
  const committed = existsSync(outputFile) ? readFileSync(outputFile, 'utf8').replaceAll('\r\n', '\n') : ''
  if (committed !== rendered) {
    console.error(
      `sdkwork relay models are stale against catalog ${catalog.catalogVersion};`
      + ' run `node scripts/generate-sdkwork-relay-models.mjs` and review the diff',
    )
    process.exitCode = 1
  } else {
    console.log(`sdkwork relay models match catalog ${catalog.catalogVersion} (${rows.length} current models)`)
  }
} else {
  writeFileSync(outputFile, rendered)
}
const vendors = new Set(rows.map(row => row.model.vendorCode))
const skipped = Object.entries(excluded)
  .filter(([, count]) => count > 0)
  .map(([reason, count]) => `${count} ${reason}`)
  .join(', ')
console.log(
  `sdkwork relay models from catalog ${catalog.catalogVersion}:`
  + ` ${rows.length} current models across ${vendors.size} vendors`
  + ` (excluded ${skipped || 'none'})`
  + (checkOnly ? '' : ` -> ${outputFile.slice(repositoryRoot.length + 1)}`),
)
console.log(`  leading block: ${rows.filter(row => row.model.vendorCode === LEADING_VENDOR).map(row => row.model.catalogKey).join(', ')}`)
