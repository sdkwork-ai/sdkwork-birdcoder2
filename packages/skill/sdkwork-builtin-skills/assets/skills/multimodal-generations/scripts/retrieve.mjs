#!/usr/bin/env node
import process from 'node:process'

import { emitResponse, localError, readJsonInput } from './lib/capability-bridge.mjs'
import {
  InputError,
  pollOptions,
  readInputObject,
  requiredText,
  waitForGeneration,
} from './lib/generation-flow.mjs'

const ALLOWED = ['generationId', 'poll']

async function main() {
  if (process.argv.includes('--help')) {
    process.stdout.write('Retrieves one existing generation and polls it to settlement. Reads one JSON object on stdin.\n')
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
    const input = readInputObject(raw, ALLOWED)
    const generationId = requiredText(input, 'generationId', 'generation.id_required')
    emitResponse(await waitForGeneration(generationId, pollOptions(input), 'generations.retrieve'))
  } catch (error) {
    if (error instanceof InputError) {
      emitResponse(localError('invalid-input', error.code, error.message, false, error.details))
      return
    }
    emitResponse(localError('failed', 'generation.retrieve_failed', 'The generation retrieval script could not complete.'))
  }
}

main().catch((error) => {
  try {
    emitResponse(localError('failed', 'generation.retrieve_failed', error instanceof Error && error.message ? error.message : 'The generation retrieval script could not complete.'))
  } catch { /* stdout unavailable */ }
})
