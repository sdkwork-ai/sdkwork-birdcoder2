/**
 * OEM profile: one deployment-owned JSON file that names the DeepSeek
 * platform, inference, and helper endpoints plus the display brand. The
 * official DeepSeek login flow (PKCE paths, auth endpoints, headers) is never
 * reconfigured here — only the origins it runs against, so an OEM deployment
 * that implements the same contract behind its own domain keeps the official
 * verification flow byte for byte.
 *
 * @module @deepseek-ai/dsh-sdkwork-oem/config
 */
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { MODEL_GATEWAY_ENDPOINTS } from './generated/modelGatewayEndpoints'

/** Environment variable naming an OEM profile file outside the Harness home. */
export const OEM_CONFIG_ENV = 'DSH_OEM_CONFIG'
/** File name of the OEM profile inside the Harness home. */
export const OEM_CONFIG_FILENAME = 'oem.json'
/** Page global carrying the browser-visible OEM projection. */
export const OEM_BOOT_GLOBAL = '__DSH_OEM__'
/**
 * Environment variable the packaged shell sets to the running brand's URL
 * scheme (`desktop.protocol` in the brand manifest). The Host inherits it, so
 * the OEM profile is validated against the brand this installation actually is
 * instead of the scheme compiled into the build.
 */
export const BRAND_PROTOCOL_ENV = 'DSH_BRAND_PROTOCOL'
/**
 * Environment variable the packaged shell sets to the running brand's
 * application id (`desktop.appId` in the brand manifest, for example
 * `com.sdkwork.birdcoder`). It is the brand's reverse-domain identity, and the
 * one additional scheme RFC 8252 sections 7.1 and 8.4 recommend for the
 * private-use login redirect: a profile that wants the interoperable callback
 * names it as `sdkwork.iamRedirectUri`'s scheme.
 */
export const BRAND_APP_ID_ENV = 'DSH_BRAND_APP_ID'
/** Brand shipped without an OEM profile. */
export const DEFAULT_BRAND_NAME = 'BirdCoder'
/** Company shipped without an OEM profile. */
export const DEFAULT_COMPANY_NAME = 'SDKWork'
/** Official browser login origin a deployment can explicitly restore; the shipped profile uses BirdCoder. */
export const OFFICIAL_PLATFORM_ORIGIN = 'https://platform.deepseek.com'
/** Official model, file, and model-listing origin a deployment can explicitly restore. */
export const OFFICIAL_INFERENCE_ORIGIN = MODEL_GATEWAY_ENDPOINTS.DEEPSEEK_API_ORIGIN
/** Deployment lifecycle whose domains the shipped profile follows. */
export type OemEnvironment = 'development' | 'testing' | 'staging' | 'demo' | 'production'

/** Login and account origin shipped for production. */
export const DEFAULT_PLATFORM_ORIGIN = 'https://platform.birdcoder.com'
/** Account-route inference origin shipped for production. */
export const DEFAULT_INFERENCE_ORIGIN = 'https://api.birdcoder.com'
/** Application origin shipped without an OEM profile: the fork's product domain. */
export const DEFAULT_APPLICATION_ORIGINS: readonly string[] = Object.freeze(['https://birdcoder.com'])
/** SDKWork IAM app-api origin shipped by this fork (PC login paths; env profile follows the tier). */
export const DEFAULT_IAM_BASE_URL = 'https://api.birdcoder.com'
/** Hosted SDKWork IAM authorization origin shipped for production. */
export const DEFAULT_IAM_AUTHORIZE_BASE_URL = 'https://platform.birdcoder.com'
/**
 * OAuth client the shipped brand's desktop browser login presents. A launch that
 * reports the brand it runs as (`DSH_BRAND_PROTOCOL`) uses that brand's scheme
 * instead, so this value only decides a launch that reports none.
 */
export const DEFAULT_IAM_CLIENT_ID = 'birdcoder'
/**
 * Deep-link callback the shipped brand's hosted SDKWork IAM login returns
 * through. Its scheme is the desktop application's registered URL scheme
 * (`desktop.protocol` in the brand manifest); a launch that reports its brand
 * derives `<scheme>://auth/callback` from that report instead. A profile may
 * name the brand's reverse-domain application id (`desktop.appId`) as the
 * scheme instead — the form RFC 8252 sections 7.1 and 8.4 recommend.
 */
export const DEFAULT_IAM_REDIRECT_URI = 'birdcoder://auth/callback'

/** Service domains per SDKWork lifecycle. */
const ENVIRONMENT_ORIGINS: Readonly<Record<OemEnvironment, {
  readonly platform: string
  readonly inference: string
  readonly iamAuthorize: string
}>> = Object.freeze({
  development: Object.freeze({
    platform: 'http://platform-dev.birdcoder.com',
    inference: 'http://api-dev.birdcoder.com',
    iamAuthorize: 'http://platform-dev.birdcoder.com',
  }),
  testing: Object.freeze({
    platform: 'https://platform-test.birdcoder.com',
    inference: 'https://api-test.birdcoder.com',
    iamAuthorize: 'https://platform-test.birdcoder.com',
  }),
  staging: Object.freeze({
    platform: 'https://platform-staging.birdcoder.com',
    inference: 'https://api-staging.birdcoder.com',
    iamAuthorize: 'https://platform-staging.birdcoder.com',
  }),
  demo: Object.freeze({
    platform: 'https://platform-demo.birdcoder.com',
    inference: 'https://api-demo.birdcoder.com',
    iamAuthorize: 'https://platform-demo.birdcoder.com',
  }),
  production: Object.freeze({
    platform: DEFAULT_PLATFORM_ORIGIN,
    inference: DEFAULT_INFERENCE_ORIGIN,
    iamAuthorize: DEFAULT_IAM_AUTHORIZE_BASE_URL,
  }),
})

function normalizedEnvironment(value: string | undefined): OemEnvironment | undefined {
  switch (value?.trim().toLowerCase()) {
    case 'development':
    case 'dev':
      return 'development'
    case 'testing':
    case 'test':
      return 'testing'
    case 'staging':
    case 'stage':
      return 'staging'
    case 'demo':
      return 'demo'
    case 'production':
    case 'prod':
      return 'production'
    default:
      return undefined
  }
}

/**
 * Resolve the launch lifecycle from the SDKWork identity keys, falling back to
 * the source/dev application flags and finally production.
 * @param env - launch environment (the Host and Desktop share it).
 * @returns the lifecycle whose domains the defaults follow.
 */
export function resolveOemEnvironment(env: Readonly<Record<string, string | undefined>> = process.env): OemEnvironment {
  const profile = env.SDKWORK_BIRDCODER_PROFILE_ID ?? env.SDKWORK_PROFILE_ID
  const fromProfile = profile?.split('.')[1]
  const declared = normalizedEnvironment(fromProfile)
    ?? normalizedEnvironment(env.SDKWORK_BIRDCODER_ENVIRONMENT ?? env.SDKWORK_ENVIRONMENT)
  if (declared !== undefined) return declared
  if (env.NODE_ENV === 'development' || env.DSH_DESKTOP_DEV_APP === '1') return 'development'
  return 'production'
}

/** SDKWork deployment services one OEM can repoint. */
export interface OemSdkworkConfig {
  /**
   * SDKWork IAM app-api origin. The generated client appends its PC login
   * paths (`/app/v3/api/auth/...`, `X-Platform: pc`) unchanged; only this
   * domain moves.
   */
  readonly iamBaseUrl: string
  /**
   * Hosted IAM authorization origin for the desktop browser-login flow. The
   * app appends the versionless `/iam/oauth/authorize`; the hosted login pages keep their
   * `/auth/...` paths and deep-link completion. Its OAuth group also ends the
   * session — `/oauth/logout` scoped by {@link iamClientId} for a desktop
   * client, `/oauth/sign-out` for a page-local session — so login and sign-out
   * both land on the one domain the deployment serves its auth pages from.
   */
  readonly iamAuthorizeBaseUrl: string
  /**
   * OAuth client id the hosted authorization receives. One brand registers one
   * public client named after its `desktop.protocol`, so this value equals
   * {@link iamRedirectUri}'s scheme and stays independent of the
   * `ui-sdkwork-env` app id, which remains the API tenant key.
   */
  readonly iamClientId: string
  /**
   * Registered deep-link callback the hosted login returns through, e.g.
   * `birdcoder://auth/callback`. Its scheme is the desktop application's URL
   * scheme from the brand manifest, so a callback from another brand never
   * reaches this application.
   */
  readonly iamRedirectUri: string
  /**
   * Whether the desktop login may present an RFC 8252 loopback redirect
   * (`http://127.0.0.1:<port>/auth/callback`). The deployment sets this only
   * after its IAM OAuth client allows loopback redirects for the desktop
   * public client; when false the shell keeps the registered custom scheme.
   */
  readonly iamLoopbackRedirect: boolean
}

/** Display identity an OEM deployment publishes. */
export interface OemBrandConfig {
  /** Product name every display surface renders in place of `BirdCoder`. */
  readonly name: string
  /** Vendor or company name for surfaces that need it. */
  readonly companyName: string
  /**
   * Whether the login surfaces offer the "Add API Key" entry next to Sign in.
   * The SDKWork account login is the product's path, so the fallback stays
   * hidden unless a deployment explicitly asks for it.
   */
  readonly showApiKeyEntry: boolean
}

/** The deployment's own hosted application surface. */
export interface OemApplicationConfig {
  /**
   * Public origins the Web application is served from. The account login uses
   * them as allowed callback origins, so a hosted deployment on its own domain
   * completes the official browser flow without a loopback redirect.
   */
  readonly origins: readonly string[]
}

/** DeepSeek endpoints one deployment runs its login and inference against. */
export interface OemDeepSeekConfig {
  /** Browser sign-in and account origin; must expose the official `/dsh` auth paths. */
  readonly platformOrigin: string
  /** Model and file request origin; receives the stored account grant. */
  readonly inferenceOrigin: string
  /** Allow loopback HTTP for the origins above (development only). */
  readonly allowLoopbackHttp: boolean
  /** Allow non-loopback HTTP service origins in a development launch. */
  readonly allowInsecureHttp: boolean
  /** Map Platform browser pages onto `platformOrigin` for a reverse proxy. */
  readonly rewriteBrowserOrigin: boolean
  /** Messages endpoint base; empty keeps the provider default or `DEEPSEEK_BASE_URL`. */
  readonly messagesBaseUrl: string
  /** Anthropic-compatible search endpoint base; empty keeps the provider default. */
  readonly webSearchBaseUrl: string
  /** Search and Fetch API base; empty keeps the provider default. */
  readonly webApiBaseUrl: string
}

/** Resolved OEM configuration. */
export interface OemConfig {
  readonly environment: OemEnvironment
  readonly brand: OemBrandConfig
  readonly application: OemApplicationConfig
  readonly sdkwork: OemSdkworkConfig
  readonly deepseek: OemDeepSeekConfig
}

/** Browser-visible subset injected into the page bootstrap: the display brand, IAM origins, OAuth client, and lifecycle. */
export interface OemBootConfig {
  readonly environment: OemEnvironment
  readonly brand: OemBrandConfig
  readonly sdkwork: OemSdkworkConfig
}

/** Raw OEM fields one environment can override; every field is optional. */
export interface OemEnvironmentOverride {
  readonly brand?: { readonly name?: unknown; readonly companyName?: unknown; readonly showApiKeyEntry?: unknown }
  readonly application?: { readonly origins?: unknown }
  readonly sdkwork?: {
    readonly iamBaseUrl?: unknown
    readonly iamAuthorizeBaseUrl?: unknown
    readonly iamClientId?: unknown
    readonly iamRedirectUri?: unknown
    readonly iamLoopbackRedirect?: unknown
  }
  readonly deepseek?: {
    readonly platformOrigin?: unknown
    readonly inferenceOrigin?: unknown
    readonly allowLoopbackHttp?: unknown
    readonly allowInsecureHttp?: unknown
    readonly rewriteBrowserOrigin?: unknown
    readonly messagesBaseUrl?: unknown
    readonly webSearchBaseUrl?: unknown
    readonly webApiBaseUrl?: unknown
  }
}

/** Raw OEM file fields; every field is optional and absent fields keep the shipped default. */
export interface OemConfigFile extends OemEnvironmentOverride {
  /** Per-lifecycle overrides layered over the root fields for the active tier. */
  readonly environments?: Partial<Record<OemEnvironment, OemEnvironmentOverride>>
}

/**
 * Deployment values the selected OEM binding (`etc/oem/<key>/oem.json`)
 * materialized into the launch environment. They are the deployment's own
 * servers, so they replace the shipped default for each field they name, while
 * an OEM profile file still overrides them per field.
 */
export interface OemBindingDefaults {
  /** Display brand the binding names (`SDKWORK_OEM_BRAND_NAME`). */
  readonly brandName?: string
  /** Vendor the binding names (`SDKWORK_OEM_VENDOR_NAME`). */
  readonly companyName?: string
  /** IAM app-api origin the launch resolves (`SDKWORK_OEM_IAM_BASE_URL` or the launch gateway). */
  readonly iamBaseUrl?: string
}

/** Launch keys carrying the deployment's IAM app-api origin, most specific first. */
const BINDING_IAM_BASE_KEYS = [
  'SDKWORK_BIRDCODER_PLATFORM_API_GATEWAY_HTTP_URL',
  'SDKWORK_BIRDCODER_APP_API_BASE_URL',
  'SDKWORK_OEM_IAM_BASE_URL',
] as const

/** First absolute HTTPS origin of a launch value (a `;` list names candidates). */
function bindingHttpsOrigin(value: string | undefined): string | undefined {
  const first = (value ?? '').split(';')[0]?.trim() ?? ''
  if (first === '' || first === '/') return undefined
  try {
    const url = new URL(first)
    return url.protocol === 'https:' ? url.origin : undefined
  } catch {
    return undefined
  }
}

/** Whether a launch value names a loopback HTTP server, not a deployment edge. */
function bindingLoopbackHttp(value: string | undefined): boolean {
  const first = (value ?? '').split(';')[0]?.trim() ?? ''
  if (first === '' || first === '/') return false
  try {
    const url = new URL(first)
    return url.protocol === 'http:'
      && (url.hostname === '127.0.0.1' || url.hostname === 'localhost' || url.hostname === '[::1]' || url.hostname === '::1')
  } catch {
    return false
  }
}

/**
 * Read the deployment the selected OEM binding projected into a launch.
 * An empty repository (`etc/oem` absent) contributes nothing, so the shipped
 * defaults and the OEM profile file keep deciding.
 * @param env - launch environment carrying the materialized binding keys.
 * @returns the binding values this launch carries; absent keys stay absent.
 */
export function oemBindingDefaults(
  env: Readonly<Record<string, string | undefined>> = process.env,
): OemBindingDefaults {
  const brandName = env.SDKWORK_OEM_BRAND_NAME?.trim()
  const companyName = env.SDKWORK_OEM_VENDOR_NAME?.trim()
  // A launch that selected the local development gateway keeps its own tier:
  // overriding the IAM edge would route a developer's login traffic at the
  // deployed development server behind the local gateway's back.
  const localGateway = bindingLoopbackHttp(env.SDKWORK_BIRDCODER_PLATFORM_API_GATEWAY_HTTP_URL)
  const iamBaseUrl = localGateway
    ? undefined
    : BINDING_IAM_BASE_KEYS
      .map(key => bindingHttpsOrigin(env[key]))
      .find(value => value !== undefined)
  return {
    ...brandName === undefined || brandName === '' ? {} : { brandName },
    ...companyName === undefined || companyName === '' ? {} : { companyName },
    ...iamBaseUrl === undefined ? {} : { iamBaseUrl },
  }
}

/**
 * Create a detached copy of the shipped profile for one lifecycle.
 * @param environment - SDKWork lifecycle whose service domains the defaults follow.
 * @param binding - deployment values the selected OEM binding materialized into
 *   the launch environment; they replace the shipped default for the fields they
 *   name, and a profile file still overrides them per field.
 * @returns a fresh copy of the shipped OEM defaults.
 */
export function defaultOemConfig(
  environment: OemEnvironment = 'production',
  binding: OemBindingDefaults = {},
): OemConfig {
  const origins = ENVIRONMENT_ORIGINS[environment]
  return {
    environment,
    brand: {
      name: binding.brandName ?? DEFAULT_BRAND_NAME,
      companyName: binding.companyName ?? DEFAULT_COMPANY_NAME,
      showApiKeyEntry: false,
    },
    application: { origins: [...DEFAULT_APPLICATION_ORIGINS] },
    sdkwork: {
      // The IAM app-api origin follows the deployment's API edge, not a fixed
      // production host: a `cloud.development` launch talks to the development
      // gateway, and only a launch with no binding falls back to production.
      iamBaseUrl: binding.iamBaseUrl ?? DEFAULT_IAM_BASE_URL,
      iamAuthorizeBaseUrl: origins.iamAuthorize,
      iamClientId: DEFAULT_IAM_CLIENT_ID,
      iamRedirectUri: DEFAULT_IAM_REDIRECT_URI,
      iamLoopbackRedirect: false,
    },
    deepseek: {
      platformOrigin: origins.platform,
      inferenceOrigin: origins.inference,
      allowLoopbackHttp: false,
      allowInsecureHttp: environment === 'development',
      rewriteBrowserOrigin: false,
      messagesBaseUrl: `${origins.inference}/anthropic`,
      webSearchBaseUrl: `${origins.inference}/anthropic/v1`,
      webApiBaseUrl: `${origins.inference}/v1/tools`,
    },
  }
}

function record(value: unknown, where: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error(`oem: ${where} must be a JSON object`)
  }
  return value as Record<string, unknown>
}

function optionalRecord(value: unknown, where: string): Record<string, unknown> {
  return value === undefined ? {} : record(value, where)
}

function optionalString(source: Record<string, unknown>, key: string, where: string): string | undefined {
  const value = source[key]
  if (value === undefined) return undefined
  if (typeof value !== 'string') throw new Error(`oem: ${where} must be a string`)
  return value
}

function optionalBoolean(source: Record<string, unknown>, key: string, where: string): boolean | undefined {
  const value = source[key]
  if (value === undefined) return undefined
  if (typeof value !== 'boolean') throw new Error(`oem: ${where} must be a boolean`)
  return value
}

function brandText(value: string | undefined, where: string, fallback: string): string {
  const text = (value ?? fallback).trim()
  if (text === '') throw new Error(`oem: ${where} must not be empty`)
  if (text.length > 64) throw new Error(`oem: ${where} must be at most 64 characters`)
  // Control characters would corrupt native window titles and locale copy.
  if (/[\u0000-\u001f\u007f]/u.test(text)) throw new Error(`oem: ${where} must not contain control characters`)
  return text
}

function isLoopback(hostname: string): boolean {
  return ['localhost', '127.0.0.1', '[::1]'].includes(hostname)
}

function origin(value: string, where: string, allowLoopbackHttp: boolean, allowInsecureHttp = false): string {
  let url: URL
  try {
    url = new URL(value)
  } catch {
    throw new Error(`oem: ${where} must be an absolute URL`)
  }
  const loopback = isLoopback(url.hostname)
  const allowedProtocol = url.protocol === 'https:'
    || (allowInsecureHttp && url.protocol === 'http:')
    || (allowLoopbackHttp && loopback && url.protocol === 'http:')
  if (!allowedProtocol || url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
    throw new Error(
      `oem: ${where} must be an HTTPS origin without credentials, path, query, or fragment`
      + ' (HTTP is allowed only for a development launch or explicitly enabled loopback)',
    )
  }
  return url.origin
}

function baseUrl(value: string, where: string): string {
  let url: URL
  try {
    url = new URL(value)
  } catch {
    throw new Error(`oem: ${where} must be an absolute URL`)
  }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
    throw new Error(`oem: ${where} must be an HTTP(S) URL without credentials, query, or fragment`)
  }
  return url.href.replace(/\/+$/u, '')
}

function explicitOrDefault(
  source: Record<string, unknown>,
  key: string,
  where: string,
  derived: string,
): string {
  const declared = optionalString(source, key, where)?.trim()
  if (declared === undefined || declared === '') return derived
  return baseUrl(declared, where)
}

/** OAuth public-client ids are lower-case keys in the IAM console, so the profile rejects casing drift at load. */
const IAM_CLIENT_ID_PATTERN = /^[a-z][a-z0-9._-]{0,63}$/u

/**
 * Resolve the OAuth client id the desktop login presents.
 *
 * The id is deliberately not derived from the API tenant app id: the hosted
 * IAM registers its own public OAuth client, and one brand owns one public
 * client named after its deep-link scheme. A profile that names no client is
 * resolved to the running brand's scheme; one that names a different client is
 * rejected, because the host application could never present its login.
 * @param value - declared profile value, or undefined for the running brand's scheme.
 * @param where - field path named in validation errors.
 * @param expected - scheme of the brand this application runs as.
 * @returns the validated client id.
 * @throws Error when the value is not a usable lower-case client id.
 */
function iamClientId(value: string | undefined, where: string, expected: string): string {
  const text = (value ?? expected).trim()
  if (!IAM_CLIENT_ID_PATTERN.test(text)) {
    throw new Error(`oem: ${where} must be a lower-case OAuth client id of at most 64 characters`)
  }
  return text
}

/**
 * Resolve the deep-link redirect the hosted login returns through.
 *
 * It must be a custom-scheme absolute URI the operating-system protocol handler
 * delivers — an HTTP(S) redirect never reaches the app. Two private-use forms
 * are accepted (RFC 8252 section 7.1): `scheme://authority/path`, on either
 * scheme this brand owns, and the single-slash `scheme:/path` form on the
 * brand's reverse-domain application id. The scheme is build-time brand
 * identity (the desktop protocol, or the application id — the form sections 7.1
 * and 8.4 recommend); a scheme belonging to another brand never reaches this
 * app, so the profile is rejected before any login surface can present it.
 * @param value - declared profile value, or undefined for the running brand's callback.
 * @param where - field path named in validation errors.
 * @param allowedSchemes - schemes this application's brand owns; the second entry, when present, is the application id.
 * @returns the validated redirect URI, trimmed but otherwise unchanged.
 * @throws Error when the value is not a custom-scheme absolute URI on this brand.
 */
function iamRedirectUri(value: string | undefined, where: string, allowedSchemes: readonly string[]): string {
  const text = (value ?? `${allowedSchemes[0]}://auth/callback`).trim()
  let url: URL
  try {
    url = new URL(text)
  } catch {
    throw new Error(`oem: ${where} must be an absolute URI such as ${allowedSchemes[0]}://auth/callback`)
  }
  if (url.protocol === 'http:' || url.protocol === 'https:') {
    throw new Error(`oem: ${where} must use the desktop application's custom URL scheme, not HTTP(S)`)
  }
  if (url.username || url.password || url.search || url.hash) {
    throw new Error(`oem: ${where} must be scheme://authority/path without credentials, query, or fragment`)
  }
  if (url.pathname === '' || url.pathname === '/') {
    throw new Error(`oem: ${where} must name the login callback path, such as /auth/callback`)
  }
  const scheme = url.protocol.replace(/:$/u, '')
  if (!allowedSchemes.includes(scheme)) {
    throw new Error(
      `oem: ${where} is ${JSON.stringify(text)} but this application runs as the `
      + `${JSON.stringify(allowedSchemes[0])} brand (${allowedSchemes.map(entry => JSON.stringify(entry)).join(' or ')}); `
      + "a login callback on another brand's URL scheme never reaches the app",
    )
  }
  // The single-slash form has no authority. RFC 8252 section 7.1 uses it for a
  // private-use scheme, where there is no naming authority to name; only the
  // reverse-domain application id may present it, and it must still name a path.
  if (url.host === '' && scheme !== allowedSchemes[1]) {
    throw new Error(
      `oem: ${where} must be scheme://authority/path unless it uses this application's reverse-domain id `
      + `(${JSON.stringify(allowedSchemes[1] ?? allowedSchemes[0])}) in the scheme:/path form`,
    )
  }
  return text
}

/**
 * URL scheme of one already-validated absolute URI.
 * @param uri - absolute URI such as `birdcoder://auth/callback`.
 * @returns the lower-case scheme without its trailing colon.
 */
function schemeOf(uri: string): string {
  return new URL(uri).protocol.replace(/:$/u, '')
}

/**
 * Read the URL scheme the packaged shell reports for the brand it runs as.
 * @param value - `DSH_BRAND_PROTOCOL` value, or undefined outside a packaged launch.
 * @returns the lower-case scheme, or undefined when the shell reported none.
 * @throws Error when the value is not a lower-case URL scheme.
 */
function brandProtocol(value: string | undefined): string | undefined {
  const text = value?.trim().toLowerCase()
  if (text === undefined || text === '') return undefined
  if (!/^[a-z][a-z0-9+.-]*$/u.test(text)) {
    throw new Error(`oem: ${BRAND_PROTOCOL_ENV} must be the application brand's URL scheme, such as birdcoder`)
  }
  return text
}

/**
 * Read the reverse-domain application id the packaged shell reports.
 *
 * It is a second scheme this brand owns: RFC 8252 sections 7.1 and 8.4
 * recommend a private-use login redirect on a scheme based on a domain under
 * the publisher's control, and the application id is exactly that identity.
 * @param value - `DSH_BRAND_APP_ID` value, or undefined outside a packaged launch.
 * @returns the lower-case id, or undefined when the shell reported none.
 * @throws Error when the value is not a lower-case scheme-shaped identifier.
 */
function brandApplicationId(value: string | undefined): string | undefined {
  const text = value?.trim().toLowerCase()
  if (text === undefined || text === '') return undefined
  if (!/^[a-z][a-z0-9+.-]*$/u.test(text)) {
    throw new Error(`oem: ${BRAND_APP_ID_ENV} must be the application's reverse-domain id, such as com.example.app`)
  }
  return text
}

function originList(value: unknown, where: string, allowLoopbackHttp: boolean, allowInsecureHttp: boolean): string[] {
  if (value === undefined) return [...DEFAULT_APPLICATION_ORIGINS]
  if (!Array.isArray(value)) throw new Error(`oem: ${where} must be an array of origins`)
  const origins = new Set<string>()
  for (const entry of value) {
    if (typeof entry !== 'string') throw new Error(`oem: ${where} entries must be strings`)
    origins.add(origin(entry, where, allowLoopbackHttp, allowInsecureHttp))
  }
  return [...origins]
}

/**
 * Resolve one OEM profile value.
 *
 * A deployment login portal may issue its own grants for the official API, so
 * a custom platform origin with the official inference origin is allowed and
 * keeps the endpoint bases on their defaults. The reverse — an official
 * account grant sent to a deployment inference endpoint — is rejected instead
 * of silently forwarding credentials to a third party.
 *
 * @param raw - parsed JSON value, or undefined for the shipped defaults.
 * @param source - file or label named in validation errors.
 * @param environment - SDKWork lifecycle whose defaults and `environments` override apply.
 * @param reportedBrandProtocol - URL scheme the desktop shell reports for the
 *   brand it runs as (`DSH_BRAND_PROTOCOL`); it supplies the default OAuth
 *   client and callback, and is omitted outside a packaged launch, where the
 *   shipped brand's scheme decides.
 * @param reportedBrandAppId - reverse-domain application id the desktop shell
 *   reports (`DSH_BRAND_APP_ID`); the callback may use it as its scheme.
 * @param binding - deployment values the selected OEM binding materialized into
 *   the launch (see {@link oemBindingDefaults}); they are the fallback layer
 *   under the profile.
 * @returns the validated profile.
 * @throws Error when a field is malformed, the origin pairing is unsafe, or the
 *   OAuth client and callback do not belong to this application's brand.
 */
export function resolveOemConfig(
  raw: unknown,
  source = 'oem profile',
  environment: OemEnvironment = 'production',
  reportedBrandProtocol?: string,
  reportedBrandAppId?: string,
  binding: OemBindingDefaults = {},
): OemConfig {
  const defaults = defaultOemConfig(environment, binding)
  const root = raw === undefined ? {} : record(raw, source)
  const environments = optionalRecord(root.environments, 'environments')
  for (const key of Object.keys(environments)) {
    if (!Object.hasOwn(ENVIRONMENT_ORIGINS, key)) throw new Error(`oem: environments.${key} is not a supported lifecycle`)
  }
  const override = optionalRecord(environments[environment], `environments.${environment}`)
  const section = (key: 'brand' | 'application' | 'sdkwork' | 'deepseek'): Record<string, unknown> => ({
    ...optionalRecord(root[key], key),
    ...optionalRecord(override[key], `environments.${environment}.${key}`),
  })
  const brand = section('brand')
  const application = section('application')
  const sdkwork = section('sdkwork')
  const deepseek = section('deepseek')
  const allowLoopbackHttp = optionalBoolean(deepseek, 'allowLoopbackHttp', 'deepseek.allowLoopbackHttp') ?? false
  // Plain HTTP service origins are a development-tier affordance only; a
  // production/staging profile cannot opt back into them.
  const allowInsecureHttp = environment === 'development'
    && (optionalBoolean(deepseek, 'allowInsecureHttp', 'deepseek.allowInsecureHttp') ?? true)
  const declaredPlatform = optionalString(deepseek, 'platformOrigin', 'deepseek.platformOrigin')
  const declaredInference = optionalString(deepseek, 'inferenceOrigin', 'deepseek.inferenceOrigin')
  const declaredAuthorize = optionalString(sdkwork, 'iamAuthorizeBaseUrl', 'sdkwork.iamAuthorizeBaseUrl')
  const declaredIamBase = optionalString(sdkwork, 'iamBaseUrl', 'sdkwork.iamBaseUrl')
  if (environment !== 'production') {
    const productionEndpoint = (value: string | undefined, field: string): void => {
      if (value === undefined) return
      let origin: string | undefined
      try { origin = new URL(value).origin } catch { return }
      if ([DEFAULT_PLATFORM_ORIGIN, DEFAULT_INFERENCE_ORIGIN, DEFAULT_IAM_BASE_URL,
        DEFAULT_IAM_AUTHORIZE_BASE_URL].includes(origin)) {
        throw new Error(
          `oem: ${field} cannot target a production BirdCoder endpoint in a ${environment} launch;`
          + ' move that value under environments.production',
        )
      }
    }
    productionEndpoint(declaredPlatform, 'deepseek.platformOrigin')
    productionEndpoint(declaredInference, 'deepseek.inferenceOrigin')
    productionEndpoint(declaredAuthorize, 'sdkwork.iamAuthorizeBaseUrl')
    productionEndpoint(declaredIamBase, 'sdkwork.iamBaseUrl')
  }
  const platformOrigin = origin(
    declaredPlatform ?? defaults.deepseek.platformOrigin,
    'deepseek.platformOrigin',
    allowLoopbackHttp,
    allowInsecureHttp,
  )
  const inferenceOrigin = origin(
    declaredInference ?? defaults.deepseek.inferenceOrigin,
    'deepseek.inferenceOrigin',
    allowLoopbackHttp,
    allowInsecureHttp,
  )
  const platformIsOfficial = platformOrigin === OFFICIAL_PLATFORM_ORIGIN
  const inferenceIsOfficial = inferenceOrigin === OFFICIAL_INFERENCE_ORIGIN
  if (platformIsOfficial && !inferenceIsOfficial) {
    throw new Error(
      'oem: a customized deepseek.inferenceOrigin also requires a customized deepseek.platformOrigin;'
      + ' otherwise an official account grant would be forwarded to the deployment inference endpoint',
    )
  }
  const messagesBaseUrl = explicitOrDefault(
    deepseek, 'messagesBaseUrl', 'deepseek.messagesBaseUrl', inferenceIsOfficial ? '' : `${inferenceOrigin}/anthropic`,
  )
  if (messagesBaseUrl !== '' && new URL(messagesBaseUrl).origin !== new URL(inferenceOrigin).origin) {
    throw new Error('oem: deepseek.messagesBaseUrl must share the origin of deepseek.inferenceOrigin')
  }
  const webSearchBaseUrl = explicitOrDefault(
    deepseek, 'webSearchBaseUrl', 'deepseek.webSearchBaseUrl', inferenceIsOfficial ? '' : `${inferenceOrigin}/anthropic/v1`,
  )
  const webApiBaseUrl = explicitOrDefault(
    deepseek, 'webApiBaseUrl', 'deepseek.webApiBaseUrl', inferenceIsOfficial ? '' : `${inferenceOrigin}/v1/tools`,
  )
  // One brand owns one OAuth identity: the client id names the brand, and the
  // deep-link callback may use either scheme the brand owns — the desktop
  // protocol, or the reverse-domain application id RFC 8252 sections 7.1 and
  // 8.4 recommend for the private-use login redirect. The running brand
  // supplies the default pair, and a profile that carries another brand's
  // client or callback into this home is rejected here, before any login
  // surface can present it. That keeps two brands built from the same sources
  // (a fork and its upstream, for example) from needing either a per-brand patch
  // or a per-brand profile.
  const expectedScheme = brandProtocol(reportedBrandProtocol) ?? schemeOf(DEFAULT_IAM_REDIRECT_URI)
  const applicationScheme = brandApplicationId(reportedBrandAppId)
  const redirectSchemes = applicationScheme === undefined
    ? [expectedScheme]
    : [...new Set([expectedScheme, applicationScheme])]
  const iamClient = iamClientId(
    optionalString(sdkwork, 'iamClientId', 'sdkwork.iamClientId'),
    'sdkwork.iamClientId',
    expectedScheme,
  )
  const iamRedirect = iamRedirectUri(
    optionalString(sdkwork, 'iamRedirectUri', 'sdkwork.iamRedirectUri'),
    'sdkwork.iamRedirectUri',
    redirectSchemes,
  )
  const iamLoopbackRedirect = optionalBoolean(sdkwork, 'iamLoopbackRedirect', 'sdkwork.iamLoopbackRedirect') ?? false
  if (iamClient !== expectedScheme) {
    throw new Error(
      `oem: sdkwork.iamClientId is ${JSON.stringify(iamClient)} but this application runs as the `
      + `${JSON.stringify(expectedScheme)} brand; each brand registers one public OAuth client named after its brand`,
    )
  }
  return {
    environment,
    brand: {
      // `defaults.brand` already carries the selected OEM binding's display
      // brand, so an omitted profile field names the deployment, not the
      // shipped constant.
      name: brandText(optionalString(brand, 'name', 'brand.name'), 'brand.name', defaults.brand.name),
      companyName: brandText(
        optionalString(brand, 'companyName', 'brand.companyName'), 'brand.companyName', defaults.brand.companyName,
      ),
      showApiKeyEntry: optionalBoolean(brand, 'showApiKeyEntry', 'brand.showApiKeyEntry')
        ?? defaults.brand.showApiKeyEntry,
    },
    application: {
      origins: originList(application.origins, 'application.origins', allowLoopbackHttp, allowInsecureHttp),
    },
    sdkwork: {
      iamBaseUrl: origin(
        optionalString(sdkwork, 'iamBaseUrl', 'sdkwork.iamBaseUrl') ?? defaults.sdkwork.iamBaseUrl,
        'sdkwork.iamBaseUrl',
        allowLoopbackHttp,
        allowInsecureHttp,
      ),
      iamAuthorizeBaseUrl: origin(
        optionalString(sdkwork, 'iamAuthorizeBaseUrl', 'sdkwork.iamAuthorizeBaseUrl')
          ?? defaults.sdkwork.iamAuthorizeBaseUrl,
        'sdkwork.iamAuthorizeBaseUrl',
        allowLoopbackHttp,
        allowInsecureHttp,
      ),
      iamClientId: iamClient,
      iamRedirectUri: iamRedirect,
      iamLoopbackRedirect,
    },
    deepseek: {
      platformOrigin,
      inferenceOrigin,
      allowLoopbackHttp,
      allowInsecureHttp,
      rewriteBrowserOrigin: optionalBoolean(deepseek, 'rewriteBrowserOrigin', 'deepseek.rewriteBrowserOrigin') ?? false,
      messagesBaseUrl,
      webSearchBaseUrl,
      webApiBaseUrl,
    },
  }
}

/**
 * Read one OEM profile file. A missing file keeps every shipped default, which
 * is what makes the fork's own builds OEM-free; an unreadable or malformed file
 * fails loud so a typo cannot silently fall back to the official endpoints.
 *
 * The shipped defaults are validated and completed against the running brand
 * too: a build whose compiled OAuth client or callback does not match the brand
 * it runs as would otherwise present a login whose callback the shell never
 * receives, and a profile that names neither gets this brand's pair.
 * @param filename - absolute profile path, or undefined for the defaults.
 * @param environment - SDKWork lifecycle whose defaults and `environments` override apply.
 * @param reportedBrandProtocol - URL scheme the desktop shell reports for the
 *   brand it runs as; omitted outside a packaged launch.
 * @param reportedBrandAppId - reverse-domain application id the desktop shell
 *   reports; the callback may use it as its scheme.
 * @param env - launch environment carrying the selected OEM binding's
 *   materialized values; they become the profile defaults under the file.
 * @returns the validated profile.
 * @throws Error when the file exists but cannot be read, parsed, or validated.
 */
export function readOemConfig(
  filename: string | undefined,
  environment: OemEnvironment = 'production',
  reportedBrandProtocol?: string,
  reportedBrandAppId?: string,
  env: Readonly<Record<string, string | undefined>> = process.env,
): OemConfig {
  const binding = oemBindingDefaults(env)
  if (filename === undefined || filename.trim() === '') {
    return resolveOemConfig(undefined, 'oem defaults', environment, reportedBrandProtocol, reportedBrandAppId, binding)
  }
  let text: string
  try {
    text = readFileSync(filename, 'utf8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return resolveOemConfig(undefined, filename, environment, reportedBrandProtocol, reportedBrandAppId, binding)
    }
    throw new Error(`oem: cannot read ${filename}: ${String(error)}`, { cause: error })
  }
  let raw: unknown
  try {
    raw = JSON.parse(text.replace(/^\uFEFF/u, ''))
  } catch (error) {
    throw new Error(`oem: ${filename} is not valid JSON`, { cause: error })
  }
  return resolveOemConfig(raw, filename, environment, reportedBrandProtocol, reportedBrandAppId, binding)
}

/**
 * Resolve the profile path from `DSH_OEM_CONFIG`, then the Harness home.
 * @param env - launch environment carrying an optional override.
 * @param dshHome - the Harness home directory.
 * @returns an absolute profile path.
 */
export function oemConfigPath(env: Readonly<Record<string, string | undefined>>, dshHome: string): string {
  const override = env[OEM_CONFIG_ENV]?.trim()
  return override === undefined || override === '' ? join(dshHome, OEM_CONFIG_FILENAME) : resolve(override)
}

/**
 * Project the browser-visible subset: the resolved lifecycle, display brand,
 * and IAM origins the browser client dispatches against. Host-only DeepSeek
 * endpoints stay out of the page bootstrap.
 * @param config - resolved profile.
 * @returns the page-bootstrap value.
 */
export function oemBootConfig(config: OemConfig): OemBootConfig {
  return {
    environment: config.environment,
    brand: { ...config.brand },
    sdkwork: { ...config.sdkwork },
  }
}
