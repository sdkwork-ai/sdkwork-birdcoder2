#!/usr/bin/env node
import { randomUUID } from 'node:crypto'
import process from 'node:process'

import { emitResponse, localError, readJsonInput } from './lib/capability-bridge.mjs'
import {
  InputError,
  createAndWait,
  optionalNumber,
  optionalText,
  optionalTextArray,
  pollOptions,
  readInputObject,
  requiredText,
} from './lib/generation-flow.mjs'

const BASE = ['action', 'model', 'conversationId', 'idempotencyKey', 'poll']
const FIELDS = {
  'image.generate': [...BASE, 'prompt', 'vendor', 'size', 'aspectRatio', 'resolution', 'imageCount', 'quality', 'style', 'watermark', 'seed', 'negativePrompt', 'background', 'moderation', 'outputFormat', 'responseFormat'],
  'image.edit': [...BASE, 'prompt', 'referenceImages', 'vendor', 'size', 'aspectRatio', 'resolution', 'imageCount', 'quality', 'seed', 'negativePrompt', 'mask', 'background', 'moderation', 'inputFidelity', 'outputFormat', 'responseFormat'],
  'video.generate': [...BASE, 'prompt', 'referenceImages', 'lastFrame', 'referenceAssets', 'vendor', 'durationSeconds', 'aspectRatio', 'resolution', 'watermark', 'seed', 'negativePrompt', 'mode', 'generationMode', 'cfgScale', 'audio'],
  'video.extend': [...BASE, 'prompt', 'referenceImages', 'referenceVideos', 'referenceAssets', 'vendor', 'durationSeconds', 'aspectRatio', 'resolution', 'watermark', 'seed', 'negativePrompt', 'mode', 'generationMode', 'cfgScale', 'audio'],
  'video.avatar': [...BASE, 'prompt', 'referenceImages', 'audioUrl', 'language', 'vendor'],
  'video.motion': [...BASE, 'prompt', 'referenceImages', 'referenceVideos', 'referenceAssets', 'vendor'],
  'music.generate': [...BASE, 'prompt', 'lyrics', 'audioUrl', 'vendor', 'tags', 'title', 'durationSeconds', 'negativeTags', 'isInstrumental', 'lyricsOptimizer', 'sampleRate', 'audioBitrate', 'audioFormat'],
  'soundEffect.generate': [...BASE, 'prompt', 'vendor', 'durationSeconds', 'responseFormat', 'loop', 'promptInfluence'],
  'speech.generate': [...BASE, 'model', 'text', 'voice', 'voiceId', 'language', 'responseFormat', 'speed', 'stability', 'similarity', 'style', 'seed'],
  'audio.transcribe': [...BASE, 'audioUrl', 'language', 'prompt', 'responseFormat'],
  'audio.translate': [...BASE, 'audioUrl', 'language', 'prompt', 'responseFormat'],
}
const ALL_FIELDS = [...new Set(Object.values(FIELDS).flat())]

function object(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function optionalBoolean(input, key) {
  const value = input[key]
  if (value === undefined) return undefined
  if (typeof value !== 'boolean') throw new InputError('multimodal.invalid_field', `${key} must be a boolean.`, { field: key })
  return value
}

function requiredReferences(input, key, code) {
  const values = optionalTextArray(input, key)
  if (values.length === 0) throw new InputError(code, `${key} must contain at least one URL.`, { field: key })
  return values
}

function commonBody(input, prompt) {
  const body = { prompt }
  const model = optionalText(input, 'model')
  const conversationId = optionalText(input, 'conversationId')
  if (model !== undefined) body.model = model
  if (conversationId !== undefined) body.conversationId = conversationId
  return body
}

function set(parameters, key, value) {
  if (value !== undefined) parameters[key] = value
}

function addImageConfiguration(parameters, input) {
  const aspectRatio = optionalText(input, 'aspectRatio')
  const imageCount = optionalNumber(input, 'imageCount', { integer: true, minimum: 1, maximum: Number.MAX_SAFE_INTEGER })
  const quality = optionalText(input, 'quality')
  const resolution = optionalText(input, 'resolution')
  const generationConfig = {}
  set(generationConfig, 'aspectRatio', aspectRatio)
  set(generationConfig, 'resolution', resolution)
  set(generationConfig, 'imageCount', imageCount)
  set(generationConfig, 'quality', quality)
  if (Object.keys(generationConfig).length > 0) parameters.generationConfig = generationConfig
}

function imageParameters(input, references, edit) {
  const parameters = {}
  set(parameters, 'vendor', optionalText(input, 'vendor'))
  set(parameters, 'size', optionalText(input, 'size'))
  set(parameters, 'seed', optionalNumber(input, 'seed', { integer: true, minimum: Number.MIN_SAFE_INTEGER, maximum: Number.MAX_SAFE_INTEGER }))
  set(parameters, 'negativePrompt', optionalText(input, 'negativePrompt'))
  set(parameters, 'background', optionalText(input, 'background'))
  set(parameters, 'moderation', optionalText(input, 'moderation'))
  if (!edit) {
    set(parameters, 'style', optionalText(input, 'style'))
    set(parameters, 'watermark', optionalBoolean(input, 'watermark'))
  }
  set(parameters, 'outputFormat', optionalText(input, 'outputFormat'))
  set(parameters, 'responseFormat', optionalText(input, 'responseFormat'))
  if (edit) {
    set(parameters, 'mask', optionalText(input, 'mask'))
    set(parameters, 'inputFidelity', optionalText(input, 'inputFidelity'))
  }
  if (references.length > 0) parameters.referenceImages = references.map((url) => ({ url }))
  addImageConfiguration(parameters, input)
  return parameters
}

function buildImage(input, edit) {
  const prompt = requiredText(input, 'prompt', 'image.prompt_required')
  const references = edit ? requiredReferences(input, 'referenceImages', 'image.reference_images_required') : []
  const body = commonBody(input, prompt)
  const parameters = imageParameters(input, references, edit)
  if (Object.keys(parameters).length > 0) body.parameters = parameters
  return { operationId: edit ? 'generations.images.imageEdit' : 'generations.images.textToImage', body }
}

function buildVideo(input) {
  const prompt = requiredText(input, 'prompt', 'video.prompt_required')
  const references = optionalTextArray(input, 'referenceImages')
  const lastFrame = optionalText(input, 'lastFrame')
  const assets = optionalTextArray(input, 'referenceAssets')
  if (assets.length % 2 !== 0) throw new InputError('multimodal.invalid_field', 'Use [role, url] pairs in referenceAssets.', { field: 'referenceAssets' })
  const allowedRoles = new Set(['audio', 'video', 'first_frame', 'start_frame', 'last_frame'])
  const tagged = []
  for (let index = 0; index < assets.length; index += 2) {
    const role = assets[index].toLowerCase().replaceAll('-', '_').replaceAll(' ', '_')
    if (!allowedRoles.has(role)) throw new InputError('multimodal.invalid_field', 'referenceAssets requires audio, video, first_frame, or last_frame roles.', { field: 'referenceAssets' })
    tagged.push({ role, url: assets[index + 1] })
  }
  const hasFirstFrame = references.length > 0
    || tagged.some((asset) => asset.role === 'first_frame' || asset.role === 'start_frame')
  const hasLastFrame = lastFrame !== undefined || tagged.some((asset) => asset.role === 'last_frame')
  if (hasLastFrame && !hasFirstFrame) {
    throw new InputError('video.first_frame_required', 'lastFrame requires at least one first-frame reference image.', { field: 'lastFrame' })
  }
  const body = commonBody(input, prompt)
  const parameters = {}
  set(parameters, 'vendor', optionalText(input, 'vendor'))
  set(parameters, 'seed', optionalNumber(input, 'seed', { integer: true, minimum: Number.MIN_SAFE_INTEGER, maximum: Number.MAX_SAFE_INTEGER }))
  set(parameters, 'watermark', optionalBoolean(input, 'watermark'))
  set(parameters, 'negativePrompt', optionalText(input, 'negativePrompt'))
  set(parameters, 'mode', optionalText(input, 'mode'))
  set(parameters, 'generationMode', optionalText(input, 'generationMode'))
  set(parameters, 'audio', optionalBoolean(input, 'audio'))
  set(parameters, 'cfgScale', optionalNumber(input, 'cfgScale', { minimum: 0 }))
  if (references.length > 0) parameters.referenceImages = references.map((url) => ({ url }))
  set(parameters, 'imageTail', lastFrame)
  if (tagged.length > 0) {
    parameters.referenceAssets = tagged
    if (lastFrame === undefined) {
      const tail = tagged.find(asset => asset.role === 'last_frame')
      if (tail !== undefined) parameters.imageTail = tail.url
    }
  }
  const generationConfig = {}
  set(generationConfig, 'durationSeconds', optionalNumber(input, 'durationSeconds', { integer: true, minimum: 1, maximum: Number.MAX_SAFE_INTEGER }))
  set(generationConfig, 'aspectRatio', optionalText(input, 'aspectRatio'))
  set(generationConfig, 'resolution', optionalText(input, 'resolution'))
  if (Object.keys(generationConfig).length > 0) parameters.generationConfig = generationConfig
  if (Object.keys(parameters).length > 0) body.parameters = parameters
  return {
    operationId: hasFirstFrame ? 'generations.videos.imageToVideo' : 'generations.videos.textToVideo',
    body,
  }
}

function buildVideoExtend(input) {
  const prompt = requiredText(input, 'prompt', 'video.prompt_required')
  const references = optionalTextArray(input, 'referenceImages')
  const videos = requiredReferences(input, 'referenceVideos', 'video.reference_videos_required')
  const assets = optionalTextArray(input, 'referenceAssets')
  if (assets.length % 2 !== 0) throw new InputError('multimodal.invalid_field', 'Use [role, url] pairs in referenceAssets.', { field: 'referenceAssets' })
  const allowedRoles = new Set(['audio', 'video', 'first_frame', 'start_frame', 'last_frame'])
  const tagged = []
  for (let index = 0; index < assets.length; index += 2) {
    const role = assets[index].toLowerCase().replaceAll('-', '_').replaceAll(' ', '_')
    if (!allowedRoles.has(role)) throw new InputError('multimodal.invalid_field', 'referenceAssets requires audio, video, first_frame, or last_frame roles.', { field: 'referenceAssets' })
    tagged.push({ role, url: assets[index + 1] })
  }
  const body = commonBody(input, prompt)
  const parameters = { referenceVideos: videos.map((url) => ({ url })) }
  set(parameters, 'vendor', optionalText(input, 'vendor'))
  set(parameters, 'seed', optionalNumber(input, 'seed', { integer: true, minimum: Number.MIN_SAFE_INTEGER, maximum: Number.MAX_SAFE_INTEGER }))
  set(parameters, 'watermark', optionalBoolean(input, 'watermark'))
  set(parameters, 'negativePrompt', optionalText(input, 'negativePrompt'))
  set(parameters, 'mode', optionalText(input, 'mode'))
  set(parameters, 'generationMode', optionalText(input, 'generationMode'))
  set(parameters, 'audio', optionalBoolean(input, 'audio'))
  set(parameters, 'cfgScale', optionalNumber(input, 'cfgScale', { minimum: 0 }))
  if (references.length > 0) parameters.referenceImages = references.map((url) => ({ url }))
  if (tagged.length > 0) parameters.referenceAssets = tagged
  const generationConfig = {}
  set(generationConfig, 'durationSeconds', optionalNumber(input, 'durationSeconds', { integer: true, minimum: 1, maximum: Number.MAX_SAFE_INTEGER }))
  set(generationConfig, 'aspectRatio', optionalText(input, 'aspectRatio'))
  set(generationConfig, 'resolution', optionalText(input, 'resolution'))
  if (Object.keys(generationConfig).length > 0) parameters.generationConfig = generationConfig
  body.parameters = parameters
  return { operationId: 'generations.videos.videoExtend', body }
}

function buildAvatar(input) {
  const prompt = optionalText(input, 'prompt')
  const audioUrl = optionalText(input, 'audioUrl')
  if ((prompt === undefined) === (audioUrl === undefined)) {
    throw new InputError('video.avatar_driver_required', 'Provide exactly one of prompt or audioUrl as the digital-human driver.', { field: 'audioUrl' })
  }
  const references = requiredReferences(input, 'referenceImages', 'video.reference_images_required')
  const body = commonBody(input, prompt ?? '')
  const parameters = {
    vendor: optionalText(input, 'vendor'),
    referenceImages: references.map((url) => ({ url })),
  }
  if (parameters.vendor === undefined) delete parameters.vendor
  set(parameters, 'audioUrl', audioUrl)
  set(parameters, 'language', optionalText(input, 'language'))
  body.parameters = parameters
  return { operationId: 'generations.videos.avatar', body }
}

function buildMotion(input) {
  const references = requiredReferences(input, 'referenceImages', 'video.reference_images_required')
  const videos = requiredReferences(input, 'referenceVideos', 'video.reference_videos_required')
  const assets = optionalTextArray(input, 'referenceAssets')
  if (assets.length % 2 !== 0) throw new InputError('multimodal.invalid_field', 'Use [role, url] pairs in referenceAssets.', { field: 'referenceAssets' })
  const tagged = []
  for (let index = 0; index < assets.length; index += 2) {
    const role = assets[index].toLowerCase().replaceAll('-', '_').replaceAll(' ', '_')
    if (!['audio', 'video', 'first_frame', 'start_frame', 'last_frame'].includes(role)) throw new InputError('multimodal.invalid_field', 'referenceAssets requires audio, video, first_frame, or last_frame roles.', { field: 'referenceAssets' })
    tagged.push({ role, url: assets[index + 1] })
  }
  const body = commonBody(input, optionalText(input, 'prompt') ?? '')
  const parameters = { referenceImages: references.map((url) => ({ url })) }
  set(parameters, 'vendor', optionalText(input, 'vendor'))
  parameters.referenceVideos = videos.map((url) => ({ url }))
  if (tagged.length > 0) parameters.referenceAssets = tagged
  body.parameters = parameters
  return { operationId: 'generations.videos.motionMimicry', body }
}

function buildMusic(input) {
  const prompt = optionalText(input, 'prompt')
  const lyrics = optionalText(input, 'lyrics')
  if (prompt === undefined && lyrics === undefined) {
    throw new InputError('music.prompt_or_lyrics_required', 'Provide prompt or lyrics for music generation.')
  }
  const body = commonBody(input, prompt ?? '')
  const parameters = {}
  set(parameters, 'vendor', optionalText(input, 'vendor'))
  set(parameters, 'tags', optionalText(input, 'tags'))
  set(parameters, 'title', optionalText(input, 'title'))
  set(parameters, 'lyrics', lyrics)
  set(parameters, 'audioUrl', optionalText(input, 'audioUrl'))
  set(parameters, 'negativeTags', optionalText(input, 'negativeTags'))
  set(parameters, 'isInstrumental', optionalBoolean(input, 'isInstrumental'))
  set(parameters, 'lyricsOptimizer', optionalBoolean(input, 'lyricsOptimizer'))
  set(parameters, 'sampleRate', optionalNumber(input, 'sampleRate', { integer: true, minimum: 1 }))
  set(parameters, 'audioBitrate', optionalNumber(input, 'audioBitrate', { integer: true, minimum: 1 }))
  set(parameters, 'audioFormat', optionalText(input, 'audioFormat'))
  const durationSeconds = optionalNumber(input, 'durationSeconds', { minimum: 0.1 })
  if (durationSeconds !== undefined) parameters.generationConfig = { durationSeconds }
  if (Object.keys(parameters).length > 0) body.parameters = parameters
  return {
    operationId: lyrics !== undefined ? 'generations.music.lyricsToMusic' : 'generations.music.textToMusic',
    body,
  }
}

function buildSoundEffect(input) {
  const prompt = requiredText(input, 'prompt', 'sound_effect.prompt_required')
  const body = commonBody(input, prompt)
  const parameters = {}
  set(parameters, 'vendor', optionalText(input, 'vendor'))
  set(parameters, 'responseFormat', optionalText(input, 'responseFormat'))
  const generationConfig = {}
  set(generationConfig, 'durationSeconds', optionalNumber(input, 'durationSeconds', { minimum: 0.1 }))
  set(generationConfig, 'loop', optionalBoolean(input, 'loop'))
  set(generationConfig, 'promptInfluence', optionalNumber(input, 'promptInfluence', { minimum: 0 }))
  if (Object.keys(generationConfig).length > 0) parameters.generationConfig = generationConfig
  if (Object.keys(parameters).length > 0) body.parameters = parameters
  return { operationId: 'generations.soundEffects.create', body }
}

function buildSpeech(input) {
  const body = commonBody(input, requiredText(input, 'text', 'speech.text_required'))
  const parameters = {}
  set(parameters, 'voice', optionalText(input, 'voice'))
  set(parameters, 'voiceId', optionalText(input, 'voiceId'))
  set(parameters, 'language', optionalText(input, 'language'))
  set(parameters, 'responseFormat', optionalText(input, 'responseFormat'))
  set(parameters, 'speed', optionalNumber(input, 'speed', { minimum: 0.1 }))
  set(parameters, 'stability', optionalNumber(input, 'stability', { minimum: 0, maximum: 1 }))
  set(parameters, 'similarity', optionalNumber(input, 'similarity', { minimum: 0, maximum: 1 }))
  set(parameters, 'style', optionalNumber(input, 'style', { minimum: 0, maximum: 1 }))
  set(parameters, 'seed', optionalNumber(input, 'seed', { integer: true, minimum: Number.MIN_SAFE_INTEGER, maximum: Number.MAX_SAFE_INTEGER }))
  if (Object.keys(parameters).length > 0) body.parameters = parameters
  return { operationId: 'generations.voice.speech', body }
}

function buildAudioAnalysis(input, operationId) {
  const audioUrl = requiredText(input, 'audioUrl', 'audio.url_required')
  const body = commonBody(input, optionalText(input, 'prompt') ?? '')
  const parameters = { audioUrl }
  set(parameters, 'language', optionalText(input, 'language'))
  set(parameters, 'responseFormat', optionalText(input, 'responseFormat'))
  body.parameters = parameters
  return { operationId, body }
}

function buildOperation(input) {
  const action = input.action
  switch (action) {
    case 'image.generate': return buildImage(input, false)
    case 'image.edit': return buildImage(input, true)
    case 'video.generate': return buildVideo(input)
    case 'video.extend': return buildVideoExtend(input)
    case 'video.avatar': return buildAvatar(input)
    case 'video.motion': return buildMotion(input)
    case 'music.generate': return buildMusic(input)
    case 'soundEffect.generate': return buildSoundEffect(input)
    case 'speech.generate': return buildSpeech(input)
    case 'audio.transcribe': return buildAudioAnalysis(input, 'generations.voice.transcription')
    case 'audio.translate': return buildAudioAnalysis(input, 'generations.voice.translation')
    default: throw new InputError('multimodal.unknown_action', 'action is not a supported multimodal generation action.', { field: 'action' })
  }
}

async function main() {
  if (process.argv.includes('--help')) {
    process.stdout.write([
      'Multimodal generation through the owning Generations app-api.',
      'Reads one JSON object on stdin with an action and its fields; see references/request-contract.md.',
      'Actions: image.generate, image.edit, video.generate, video.extend, video.avatar, video.motion, music.generate, soundEffect.generate, speech.generate, audio.transcribe, audio.translate.',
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
      throw new InputError('multimodal.unknown_action', 'action is missing or is not a supported multimodal generation action.', { field: 'action' })
    }
    const allowed = new Set(FIELDS[action])
    for (const key of Object.keys(input)) {
      if (!allowed.has(key)) throw new InputError('multimodal.field_not_supported', `${key} is not supported for ${action}.`, { field: key, action })
    }
    const { operationId, body } = buildOperation(input)
    const idempotencyKey = optionalText(input, 'idempotencyKey') ?? randomUUID()
    if (idempotencyKey.length > 128) throw new InputError('multimodal.invalid_idempotency_key', 'idempotencyKey is too long.')
    const response = await createAndWait({
      operationId,
      body,
      idempotencyKey,
      poll: pollOptions(input),
    })
    if (response.status === 'ok') response.result.action = action
    emitResponse(response)
  } catch (error) {
    if (error instanceof InputError) {
      emitResponse(localError('invalid-input', error.code, error.message, false, error.details))
      return
    }
    emitResponse(localError('failed', 'multimodal.script_failed', 'The multimodal generation script could not complete.'))
  }
}

main().catch((error) => {
  try {
    emitResponse(localError('failed', 'multimodal.script_failed', error instanceof Error && error.message ? error.message : 'The multimodal generation script could not complete.'))
  } catch { /* stdout unavailable */ }
})
