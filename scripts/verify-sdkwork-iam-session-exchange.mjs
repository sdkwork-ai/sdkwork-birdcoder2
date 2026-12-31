/**
 * Verify that the pinned SDKWork IAM sources expose the unified desktop login
 * exchange used by BirdCoder OAuth callbacks.
 *
 * CI materializes `scripts/sdkwork-sources.manifest.json` pins into sibling
 * checkouts. A stale pin can still typecheck the local BirdCoder sources against
 * their declaration facades while bundling an older `@sdkwork/iam-desktop-auth`
 * implementation that calls the retired `oauth.desktopSessions.create`
 * resource. This gate checks the actual sibling source that the client bundle
 * compiles, so a stale pin fails before a package is produced.
 */

import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const IAM_ROOT = resolve(ROOT, '..', 'sdkwork-iam')
const DESKTOP_AUTH_TYPES = join(
  IAM_ROOT,
  'apps', 'sdkwork-iam-common', 'packages', 'sdkwork-iam-desktop-auth', 'src', 'types.ts',
)
const APP_SDK_OAUTH = join(
  IAM_ROOT,
  'sdks', 'sdkwork-iam-app-sdk', 'sdkwork-iam-app-sdk-typescript',
  'generated', 'server-openapi', 'src', 'api', 'oauth.ts',
)

/**
 * @param {string} path - Absolute path to read.
 * @returns {string} The UTF-8 source.
 */
function readSource(path) {
  if (!existsSync(path)) {
    throw new Error(`verify-sdkwork-iam-session-exchange: missing ${relative(ROOT, path)}`)
  }
  return readFileSync(path, 'utf8')
}

/**
 * @param {boolean} condition - Assertion result.
 * @param {string} message - Failure detail.
 */
function assert(condition, message) {
  if (!condition) throw new Error(`verify-sdkwork-iam-session-exchange: ${message}`)
}

const desktopAuth = readSource(DESKTOP_AUTH_TYPES)
assert(
  desktopAuth.includes('client.oauth?.sessionExchanges?.create'),
  'the pinned @sdkwork/iam-desktop-auth does not bind oauth.sessionExchanges.create; '
    + 'advance the sdkwork-iam pin to a commit carrying the unified session exchange',
)
assert(
  !desktopAuth.includes('desktopSessions'),
  'the pinned @sdkwork/iam-desktop-auth still references retired oauth.desktopSessions; '
    + 'advance the sdkwork-iam pin to a commit carrying the unified session exchange',
)

const appSdkOAuth = readSource(APP_SDK_OAUTH)
assert(
  appSdkOAuth.includes('public readonly sessionExchanges: OauthSessionExchangesApi'),
  'the pinned sdkwork-iam app SDK does not expose oauth.sessionExchanges.create; '
    + 'advance the sdkwork-iam pin to a commit carrying the regenerated app SDK',
)
assert(
  !appSdkOAuth.includes('desktopSessions'),
  'the pinned sdkwork-iam app SDK still exposes retired oauth.desktopSessions; '
    + 'advance the sdkwork-iam pin to a commit carrying the regenerated app SDK',
)

console.log('verify-sdkwork-iam-session-exchange: pinned IAM desktop auth and app SDK expose oauth.sessionExchanges.create')
