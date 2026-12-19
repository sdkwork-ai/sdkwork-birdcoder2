#!/usr/bin/env node
/**
 * Host-neutral SDKWork capability CLI.
 *
 * The CLI owns its own SDKWork user session and invokes generated app SDK
 * operations. Skill scripts only speak the versioned capability protocol; they
 * never store credentials or depend on BirdCoder2 being installed.
 */
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import process from 'node:process'

import { createClient as createGenerationsClient } from '@sdkwork/generations-app-sdk'
import { createClient as createIamClient } from '@sdkwork/iam-app-sdk'
import { createTokenManager } from '@sdkwork/sdk-common'

const PROTOCOL_VERSION = '1.0'
const GENERATIONS_SDK = '@sdkwork/generations-app-sdk'
const REFRESH_BUFFER_MS = 60_000
const CREATION_OPERATIONS = new Set([
  'generations.images.textToImage',
  'generations.images.imageEdit',
  'generations.videos.textToVideo',
  'generations.videos.imageToVideo',
  'generations.videos.videoExtend',
  'generations.videos.avatar',
  'generations.videos.motionMimicry',
  'generations.music.textToMusic',
  'generations.music.lyricsToMusic',
  'generations.soundEffects.create',
  'generations.voice.speech',
  'generations.voice.transcription',
  'generations.voice.translation',
])
const MUTATION_OPERATIONS = new Set([
  'generations.cancel',
  'generations.retry',
  'generations.favorite',
  'generations.results.saveToAssets',
])
const READ_OPERATIONS = new Set([
  'generations.list',
  'generations.retrieve',
  'generations.results.list',
  'generations.timeline.list',
  'generations.pricing.estimate',
])

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function fail(status, code, message, requestId = null, retryable = false, extra = {}) {
  return {
    protocolVersion: PROTOCOL_VERSION,
    requestId,
    status,
    error: {
      code,
      message,
      retryable,
      ...(extra.traceId === undefined ? {} : { traceId: extra.traceId }),
      ...(extra.details === undefined ? {} : { details: extra.details }),
    },
  }
}

function homeDirectory() {
  return process.env.SDKWORK_CAPABILITY_HOME
    || join(homedir(), '.sdkwork', 'capability')
}

function sessionPath() {
  return join(homeDirectory(), 'session.json')
}

function readSession() {
  const file = sessionPath()
  if (!existsSync(file)) return undefined
  try {
    const value = JSON.parse(readFileSync(file, 'utf8'))
    return isRecord(value) && typeof value.accessToken === 'string' ? value : undefined
  } catch {
    return undefined
  }
}

function writeSession(session) {
  const file = sessionPath()
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 })
  writeFileSync(file, `${JSON.stringify(session, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 })
  try { chmodSync(file, 0o600) } catch { /* Windows mode is advisory. */ }
}

function parseOptions(argv) {
  const options = {}
  const positional = []
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]
    if (arg.startsWith('--')) {
      const key = arg.slice(2)
      if (key === 'password-stdin' || key === 'help') options[key] = true
      else options[key] = argv[++index] ?? ''
    } else positional.push(arg)
  }
  return { options, positional }
}

async function readStandardInput() {
  const chunks = []
  for await (const chunk of process.stdin) chunks.push(Buffer.from(chunk))
  return Buffer.concat(chunks).toString('utf8')
}

function pickTokens(response) {
  const layers = [response, response?.tokens, response?.session, response?.data, response?.result, response?.item]
    .filter(isRecord)
  const pick = (...keys) => {
    for (const layer of layers) {
      for (const key of keys) {
        if (typeof layer[key] === 'string' && layer[key].trim() !== '') return layer[key].trim()
      }
    }
    return undefined
  }
  const authToken = pick('authToken', 'auth_token')
  const accessToken = pick('accessToken', 'access_token')
  if (authToken === undefined || accessToken === undefined) {
    throw new Error('The IAM response did not contain both authToken and accessToken.')
  }
  const refreshToken = pick('refreshToken', 'refresh_token')
  const expiresInRaw = pick('expiresIn', 'expires_in')
  const expiresIn = expiresInRaw !== undefined && /^\d+$/u.test(expiresInRaw) ? Number(expiresInRaw) : undefined
  return {
    authToken,
    accessToken,
    ...(refreshToken === undefined ? {} : { refreshToken }),
    ...(expiresIn === undefined ? {} : { expiresAt: Date.now() + expiresIn * 1000 }),
  }
}

function iamClient(session, userSession = false) {
  if (userSession) {
    const tokenManager = createTokenManager({
      authToken: session.authToken,
      accessToken: session.accessToken,
      ...(session.refreshToken === undefined ? {} : { refreshToken: session.refreshToken }),
    })
    return createIamClient({
      baseUrl: session.iamBaseUrl,
      authMode: 'dual-token',
      platform: 'agent',
      tokenManager,
    })
  }
  return createIamClient({
    baseUrl: session.iamBaseUrl,
    accessToken: session.appAccessToken,
    authMode: 'apikey',
    platform: 'agent',
  })
}

async function refreshIfNeeded(session) {
  if (session.expiresAt === undefined || session.expiresAt > Date.now() + REFRESH_BUFFER_MS) return session
  if (session.refreshToken === undefined) return session
  try {
    const response = await iamClient(session).auth.sessions.refresh({ refreshToken: session.refreshToken })
    const tokens = pickTokens(response)
    const next = {
      ...session,
      ...tokens,
      refreshToken: tokens.refreshToken ?? session.refreshToken,
    }
    writeSession(next)
    return next
  } catch {
    return session
  }
}

function mapError(error) {
  const value = isRecord(error) ? error : {}
  const problem = isRecord(value.problem) ? value.problem : {}
  const httpStatus = typeof problem.status === 'number' ? problem.status : value.httpStatus
  const platformCode = typeof problem.code === 'string' ? problem.code : value.code
  const trace = typeof problem.traceId === 'string' ? problem.traceId : value.traceId
  const normalized = String(platformCode ?? '').toLowerCase()
  let status = 'failed'
  let retryable = false
  if (httpStatus === 401 || normalized.includes('unauthorized') || normalized.includes('token_')) status = 'auth-required'
  else if (normalized.includes('quota')) status = 'quota-exceeded'
  else if (normalized.includes('balance') || httpStatus === 402) status = 'insufficient-balance'
  else if (httpStatus === 403) status = 'permission-denied'
  else if (httpStatus === 400 || httpStatus === 422) status = 'invalid-input'
  else if (httpStatus === 404) status = 'not-found'
  else if (httpStatus === 409) status = 'conflict'
  else if (httpStatus === 429) { status = 'rate-limited'; retryable = true }
  else if (normalized === 'network_error' || normalized === 'timeout' || (typeof httpStatus === 'number' && httpStatus >= 500)) { status = 'unavailable'; retryable = true }
  return {
    status,
    retryable,
    ...(typeof platformCode === 'string' ? { code: platformCode } : { code: 'generation.request_failed' }),
    ...(typeof trace === 'string' ? { traceId: trace } : {}),
    ...(httpStatus === undefined ? {} : { httpStatus }),
  }
}

async function dispatchGeneration(client, request) {
  const { operationId } = request.target
  const path = isRecord(request.input.path) ? request.input.path : {}
  const query = isRecord(request.input.query) ? request.input.query : {}
  const body = isRecord(request.input.body) ? request.input.body : undefined
  const key = typeof request.idempotencyKey === 'string' ? request.idempotencyKey.trim() : ''
  const generationId = typeof path.generationId === 'string' && path.generationId !== '' ? path.generationId : undefined
  const page = () => ({
    ...(typeof query.cursor === 'string' && query.cursor !== '' ? { cursor: query.cursor } : {}),
    ...(Number.isInteger(query.pageSize) ? { pageSize: query.pageSize } : {}),
  })
  if (CREATION_OPERATIONS.has(operationId)) {
    if (body === undefined || key === '') return undefined
    const creators = {
      'generations.images.textToImage': c => c.generations.images,
      'generations.images.imageEdit': c => c.generations.images,
      'generations.videos.textToVideo': c => c.generations.videos,
      'generations.videos.imageToVideo': c => c.generations.videos,
      'generations.videos.videoExtend': c => c.generations.videos,
      'generations.videos.avatar': c => c.generations.videos,
      'generations.videos.motionMimicry': c => c.generations.videos,
      'generations.music.textToMusic': c => c.generations.music,
      'generations.music.lyricsToMusic': c => c.generations.music,
      'generations.soundEffects.create': c => c.generations.soundEffects,
      'generations.voice.speech': c => c.generations.voice,
      'generations.voice.transcription': c => c.generations.voice,
      'generations.voice.translation': c => c.generations.voice,
    }
    const receiver = creators[operationId]
    if (receiver === undefined) return undefined
    const method = operationId.split('.').at(-1)
    // The generated SDK owns replay semantics only when it accepts the request
    // options; an older transport cannot apply maxRetries and must not be used
    // to silently resend a paid create.
    const action = receiver(client)[method](body, { idempotencyKey: key }, { retry: { maxRetries: 0 }, timeout: 120_000 })
    return action && typeof action.then === 'function' ? action : undefined
  }
  if (MUTATION_OPERATIONS.has(operationId)) {
    if (generationId === undefined || key === '') return undefined
    const params = { idempotencyKey: key }
    if (operationId === 'generations.cancel') return client.generations.cancel(generationId, params, body)
    if (operationId === 'generations.retry') return client.generations.retry(generationId, params, body)
    if (operationId === 'generations.favorite') return body === undefined ? undefined : client.generations.favorite(generationId, body, params)
    const resultId = typeof path.resultId === 'string' && path.resultId !== '' ? path.resultId : undefined
    return resultId === undefined || body === undefined ? undefined
      : client.generations.results.saveToAssets(generationId, resultId, body, params)
  }
  if (operationId === 'generations.retrieve') return generationId === undefined ? undefined : client.generations.retrieve(generationId)
  if (operationId === 'generations.results.list') return generationId === undefined ? undefined : client.generations.results.list(generationId, page())
  if (operationId === 'generations.timeline.list') return generationId === undefined ? undefined : client.generations.timeline.list(generationId, page())
  if (operationId === 'generations.list') {
    return client.generations.list({
      ...page(),
      ...(typeof query.status === 'string' && query.status !== '' ? { status: query.status } : {}),
      ...(typeof query.modality === 'string' && query.modality !== '' ? { modality: query.modality } : {}),
      ...(typeof query.operationType === 'string' && query.operationType !== '' ? { operationType: query.operationType } : {}),
      ...(typeof query.q === 'string' && query.q !== '' ? { q: query.q } : {}),
      ...(typeof query.conversationId === 'string' && query.conversationId !== '' ? { conversationId: query.conversationId } : {}),
    })
  }
  if (operationId === 'generations.pricing.estimate') return body === undefined ? undefined : client.generations.pricing.estimate(body)
  return undefined
}

async function invoke(request) {
  const requestId = typeof request.requestId === 'string' ? request.requestId : null
  if (!isRecord(request) || request.protocolVersion !== PROTOCOL_VERSION) {
    return fail('invalid-input', 'protocol.unsupported_version', 'Only capability protocol version 1.0 is supported.', requestId)
  }
  if (!isRecord(request.target) || request.target.sdk !== GENERATIONS_SDK || request.target.surface !== 'app') {
    return fail('invalid-input', 'generation.invalid_target', 'The target is not an SDKWork Generations app operation.', requestId)
  }
  const operationId = request.target.operationId
  if (!CREATION_OPERATIONS.has(operationId) && !MUTATION_OPERATIONS.has(operationId) && !READ_OPERATIONS.has(operationId)) {
    return fail('invalid-input', 'generation.invalid_operation', 'This operation is not registered for SDKWork Skills.', requestId)
  }
  if (!isRecord(request.input)) {
    return fail('invalid-input', 'protocol.invalid_input', 'input must be an object.', requestId)
  }
  let session = readSession()
  if (session === undefined) {
    return fail('auth-required', 'iam.login_required', 'Sign in with sdkwork-capability login before invoking this capability.', requestId)
  }
  session = await refreshIfNeeded(session)
  const tokenManager = createTokenManager({
    authToken: session.authToken,
    accessToken: session.accessToken,
    ...(session.refreshToken === undefined ? {} : { refreshToken: session.refreshToken }),
  })
  const client = createGenerationsClient({
    baseUrl: session.apiBaseUrl,
    authMode: 'dual-token',
    platform: 'agent',
    tokenManager,
  })
  try {
    const result = await dispatchGeneration(client, request)
    if (result === undefined) {
      return fail('invalid-input', 'generation.invalid_input', 'The operation requires its documented path, body, and idempotencyKey inputs.', requestId)
    }
    return { protocolVersion: PROTOCOL_VERSION, requestId: requestId ?? '', status: 'ok', result }
  } catch (error) {
    const mapped = mapError(error)
    return fail(mapped.status, mapped.code, 'The SDKWork generation operation failed.', requestId, mapped.retryable, {
      ...(mapped.traceId === undefined ? {} : { traceId: mapped.traceId }),
      ...(mapped.httpStatus === undefined ? {} : { details: { httpStatus: mapped.httpStatus } }),
    })
  }
}

async function login(options) {
  const iamBaseUrl = String(options['iam-base-url'] ?? process.env.SDKWORK_CAPABILITY_IAM_BASE_URL ?? '').replace(/\/+$/u, '')
  const apiBaseUrl = String(options['api-base-url'] ?? process.env.SDKWORK_CAPABILITY_API_BASE_URL ?? '').replace(/\/+$/u, '')
  let appAccessToken = String(options['app-access-token'] ?? process.env.SDKWORK_CAPABILITY_APP_ACCESS_TOKEN ?? '').trim()
  const tokenFile = options['app-access-token-file']
  if (appAccessToken === '' && typeof tokenFile === 'string' && tokenFile !== '') {
    appAccessToken = readFileSync(tokenFile, 'utf8').trim()
  }
  if (iamBaseUrl === '' || apiBaseUrl === '' || appAccessToken === '') {
    throw new Error('login requires --iam-base-url, --api-base-url and --app-access-token (or their SDKWORK_CAPABILITY_* environment variables).')
  }
  const account = String(options.account ?? '').trim()
  const password = await readStandardInput()
  if (account === '' || password.trim() === '') throw new Error('login requires --account and the password on standard input.')
  const client = createIamClient({
    baseUrl: iamBaseUrl,
    accessToken: appAccessToken,
    authMode: 'apikey',
    platform: 'agent',
  })
  const response = await client.auth.sessions.create({ account, password })
  const tokens = pickTokens(response)
  writeSession({ ...tokens, iamBaseUrl, apiBaseUrl, appAccessToken })
  process.stdout.write(`${JSON.stringify({ signedIn: true, expiresAt: tokens.expiresAt ?? null })}\n`)
}

function help() {
  process.stdout.write([
    'sdkwork-capability — host-neutral SDKWork Agent Skill capability runtime',
    '',
    'Commands:',
    '  login --iam-base-url URL --api-base-url URL --app-access-token TOKEN --account ACCOUNT < password',
    '  invoke                 read one version 1.0 capability request from stdin',
    '  whoami                 show whether a local SDKWork session is present',
    '  logout                 revoke the local session when possible and remove it',
    '',
    'Environment: SDKWORK_CAPABILITY_HOME overrides ~/.sdkwork/capability.',
    'The app access token is public application-isolation material; never pass a user token here.',
    '',
  ].join('\n'))
}

async function main() {
  const { options, positional } = parseOptions(process.argv.slice(2))
  const command = positional[0]
  if (command === undefined || command === 'help' || options.help === true) {
    help()
    return
  }
  if (command === 'login') {
    await login(options)
    return
  }
  if (command === 'whoami') {
    const session = readSession()
    process.stdout.write(`${JSON.stringify(session === undefined ? { signedIn: false } : {
      signedIn: true,
      expiresAt: session.expiresAt ?? null,
      iamBaseUrl: session.iamBaseUrl,
      apiBaseUrl: session.apiBaseUrl,
    })}\n`)
    return
  }
  if (command === 'logout') {
    const session = readSession()
    if (session !== undefined) {
      try {
        const client = iamClient(session, true)
        await client.auth.sessions.current.logout(session.refreshToken === undefined ? {} : { refreshToken: session.refreshToken })
      } catch { /* Local removal is still the user's requested sign-out. */ }
      if (existsSync(sessionPath())) rmSync(sessionPath(), { force: true })
    }
    process.stdout.write(`${JSON.stringify({ signedOut: true })}\n`)
    return
  }
  if (command === 'invoke') {
    let request
    try {
      request = JSON.parse(await readStandardInput())
    } catch {
      process.stdout.write(`${JSON.stringify(fail('invalid-input', 'protocol.invalid_json', 'Standard input must be one JSON object.'))}\n`)
      return
    }
    process.stdout.write(`${JSON.stringify(await invoke(request))}\n`)
    return
  }
  throw new Error(`unknown command: ${command}`)
}

main().catch((error) => {
  process.stderr.write(`sdkwork-capability: ${error instanceof Error ? error.message : String(error)}\n`)
  process.exitCode = 1
})
