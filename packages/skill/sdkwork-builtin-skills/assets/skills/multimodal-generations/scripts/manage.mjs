#!/usr/bin/env node
import { randomUUID } from 'node:crypto'
import process from 'node:process'

import { emitResponse, invokeCapability, localError, readJsonInput } from './lib/capability-bridge.mjs'
import {
  GENERATIONS_SDK,
  InputError,
  optionalNumber,
  optionalText,
  optionalTextArray,
  readInputObject,
  requiredText,
} from './lib/generation-flow.mjs'

const KEY = ['idempotencyKey']
const FIELDS = {
  'generation.list': ['action', 'cursor', 'pageSize', 'status', 'modality', 'operationType', 'q', 'conversationId'],
  'generation.timeline': ['action', 'generationId', 'cursor', 'pageSize'],
  'generation.cancel': ['action', 'generationId', 'reason', ...KEY],
  'generation.retry': ['action', 'generationId', 'reason', ...KEY],
  'generation.favorite': ['action', 'generationId', 'favorite', ...KEY],
  'generation.saveToAssets': ['action', 'generationId', 'resultId', 'collectionId', 'title', 'tags', ...KEY],
  'pricing.estimate': ['action', 'modality', 'operationType', 'model', 'parameters', 'prompt'],
}
const ALL_FIELDS = [...new Set(Object.values(FIELDS).flat())]
const MUTATIONS = new Set(['generation.cancel', 'generation.retry', 'generation.favorite', 'generation.saveToAssets'])
const MODALITIES = new Set(['image', 'video', 'music', 'voice', 'audio', 'sfx'])
const STATUSES = new Set(['queued', 'running', 'requires_action', 'succeeded', 'failed', 'canceled'])

function optionalBoolean(input, key, required = false) {
  const value = input[key]
  if (value === undefined) {
    if (required) throw new InputError('skill.missing_field', `${key} is required.`, { field: key })
    return undefined
  }
  if (typeof value !== 'boolean') throw new InputError('skill.invalid_field', `${key} must be a boolean.`, { field: key })
  return value
}

function page(input) {
  const query = {}
  const cursor = optionalText(input, 'cursor')
  const pageSize = optionalNumber(input, 'pageSize', { integer: true, minimum: 1, maximum: 100 })
  if (cursor !== undefined) query.cursor = cursor
  if (pageSize !== undefined) query.pageSize = pageSize
  return query
}

function buildList(input) {
  const query = page(input)
  const status = optionalText(input, 'status')
  if (status !== undefined) {
    if (!STATUSES.has(status)) throw new InputError('skill.invalid_field', 'status is not a generation status.', { field: 'status' })
    query.status = status
  }
  const modality = optionalText(input, 'modality')
  if (modality !== undefined) {
    if (!MODALITIES.has(modality)) throw new InputError('skill.invalid_field', 'modality is not a generation modality.', { field: 'modality' })
    query.modality = modality
  }
  for (const [field, key] of [['operationType', 'operationType'], ['q', 'q'], ['conversationId', 'conversationId']]) {
    const value = optionalText(input, field)
    if (value !== undefined) query[key] = value
  }
  return { operationId: 'generations.list', input: { query } }
}

function buildTimeline(input) {
  return {
    operationId: 'generations.timeline.list',
    input: { path: { generationId: requiredText(input, 'generationId', 'generation.id_required') }, query: page(input) },
  }
}

function actionBody(input) {
  const reason = optionalText(input, 'reason')
  return reason === undefined ? undefined : { reason }
}

function buildFavorite(input) {
  return {
    operationId: 'generations.favorite',
    input: {
      path: { generationId: requiredText(input, 'generationId', 'generation.id_required') },
      body: { favorite: optionalBoolean(input, 'favorite', true) },
    },
  }
}

function buildSaveToAssets(input) {
  const body = {}
  const collectionId = optionalText(input, 'collectionId')
  const title = optionalText(input, 'title')
  const tags = optionalTextArray(input, 'tags')
  if (collectionId !== undefined) body.collectionId = collectionId
  if (title !== undefined) body.title = title
  if (tags.length > 0) body.tags = tags
  return {
    operationId: 'generations.results.saveToAssets',
    input: {
      path: {
        generationId: requiredText(input, 'generationId', 'generation.id_required'),
        resultId: requiredText(input, 'resultId', 'generation.result_id_required'),
      },
      body,
    },
  }
}

function buildEstimate(input) {
  const modality = requiredText(input, 'modality', 'pricing.modality_required')
  if (!MODALITIES.has(modality)) throw new InputError('skill.invalid_field', 'modality is not a generation modality.', { field: 'modality' })
  const body = { modality }
  for (const [field, key] of [['operationType', 'operationType'], ['model', 'model'], ['prompt', 'prompt']]) {
    const value = optionalText(input, field)
    if (value !== undefined) body[key] = value
  }
  const parameters = input.parameters
  if (parameters !== undefined) {
    if (parameters === null || typeof parameters !== 'object' || Array.isArray(parameters)) {
      throw new InputError('skill.invalid_field', 'parameters must be an object.', { field: 'parameters' })
    }
    body.parameters = parameters
  }
  return { operationId: 'generations.pricing.estimate', input: { body } }
}

function buildRequest(input) {
  switch (input.action) {
    case 'generation.list': return buildList(input)
    case 'generation.timeline': return buildTimeline(input)
    case 'generation.cancel': return {
      operationId: 'generations.cancel',
      input: { path: { generationId: requiredText(input, 'generationId', 'generation.id_required') }, ...(actionBody(input) === undefined ? {} : { body: actionBody(input) }) },
    }
    case 'generation.retry': return {
      operationId: 'generations.retry',
      input: { path: { generationId: requiredText(input, 'generationId', 'generation.id_required') }, ...(actionBody(input) === undefined ? {} : { body: actionBody(input) }) },
    }
    case 'generation.favorite': return buildFavorite(input)
    case 'generation.saveToAssets': return buildSaveToAssets(input)
    case 'pricing.estimate': return buildEstimate(input)
    default: throw new InputError('multimodal.unknown_action', 'action is not a supported generation management action.', { field: 'action' })
  }
}

async function main() {
  if (process.argv.includes('--help')) {
    process.stdout.write([
      'Inspect or act on existing SDKWork Generations records; estimate a planned generation.',
      'Reads one JSON object on stdin with an action and its fields; see references/operations.md.',
      'Actions: generation.list, generation.timeline, generation.cancel, generation.retry, generation.favorite, generation.saveToAssets, pricing.estimate.',
      '',
    ].join('\n'))
    return
  }
  let raw
  try {
    raw = await readJsonInput()
  } catch {
    emitResponse(localError('invalid-input', 'protocol.invalid_json', 'Standard input must be one JSON object.'))
    return
  }
  try {
    const input = readInputObject(raw, ALL_FIELDS)
    const action = optionalText(input, 'action')
    if (action === undefined || !Object.hasOwn(FIELDS, action)) {
      throw new InputError('multimodal.unknown_action', 'action is missing or is not a supported generation management action.', { field: 'action' })
    }
    const allowed = new Set(FIELDS[action])
    for (const key of Object.keys(input)) {
      if (!allowed.has(key)) throw new InputError('multimodal.field_not_supported', `${key} is not supported for ${action}.`, { field: key, action })
    }
    const request = buildRequest({ ...input, action })
    let idempotencyKey
    if (MUTATIONS.has(action)) {
      idempotencyKey = optionalText(input, 'idempotencyKey') ?? randomUUID()
      if (idempotencyKey.length > 128) throw new InputError('multimodal.invalid_idempotency_key', 'idempotencyKey is too long.', { field: 'idempotencyKey' })
    }
    const response = await invokeCapability({
      sdk: GENERATIONS_SDK,
      operationId: request.operationId,
      input: request.input,
      ...(idempotencyKey === undefined ? {} : { idempotencyKey }),
    })
    emitResponse(response)
  } catch (error) {
    if (error instanceof InputError) {
      emitResponse(localError('invalid-input', error.code, error.message, false, error.details))
      return
    }
    emitResponse(localError('failed', 'multimodal.manage_failed', 'The generation management script could not complete.'))
  }
}

main().catch((error) => {
  try {
    emitResponse(localError('failed', 'multimodal.manage_failed', error instanceof Error && error.message ? error.message : 'The generation management script could not complete.'))
  } catch { /* stdout unavailable */ }
})
