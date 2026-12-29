/** SDKWork IAM integration settings stored in the Host user-settings document. */

import z from '@deepseek-ai/schemastery'

/** Settings namespace owned by the ui-sdkwork-iam plugin. */
export const UI_IAM_NAMESPACE = 'ui-sdkwork-iam'

/** Field carrying the sign-in presentation in the ui-sdkwork-iam section. */
export const UI_IAM_PRESENTATION_FIELD = 'presentation'
/** Field carrying the login gesture's flow in the ui-sdkwork-iam section. */
export const UI_IAM_SIGN_IN_METHOD_FIELD = 'signInMethod'
/** Field carrying the QR-login toggle in the ui-sdkwork-iam section. */
export const UI_IAM_QR_LOGIN_FIELD = 'qrLoginEnabled'
/** Field carrying the OAuth-login toggle in the ui-sdkwork-iam section. */
export const UI_IAM_OAUTH_LOGIN_FIELD = 'oauthLoginEnabled'

/** How the settings-menu sign-in gesture presents the auth surface. */
export type UiIamPresentation = 'page' | 'modal'

/**
 * What the product login panel's Sign in button starts:
 *
 * - `auto` (default) — keep the surface's native login entry: the desktop
 *   shell's hosted browser hand-off (deep link or loopback) when its preload
 *   bridge exists, otherwise the Web page's built-in in-app login form.
 * - `browser` — force the hosted OAuth hand-off: the system browser plus deep
 *   link/loopback on desktop, and the full-page OAuth redirect on a plain Web
 *   page (the web-deployed desktop shell). Requires the tenant application to
 *   carry its OAuth relying-party registration.
 * - `modal` — raise the in-app account method form without leaving the app.
 *   The explicit built-in login for a deployment that prefers or has not yet
 *   registered the OAuth client.
 */
export type UiIamSignInMethod = 'auto' | 'browser' | 'modal'

/**
 * Durable ui-sdkwork-iam section shared by the Host schema and the browser scope.
 * The IAM base URL and tenant application id come from the shared ui-sdkwork-env
 * profile (see @deepseek-ai/dsh-client-ui-sdkwork-env), so a deployment switches
 * environments in one place instead of per-plugin settings.
 */
export interface UiIamSettings {
  /** How the settings-menu sign-in opens: full-page account mode or the modal. */
  presentation: UiIamPresentation
  /** What the login panel's Sign in button starts: the in-app form or the system browser. */
  signInMethod: UiIamSignInMethod
  /** Whether the auth page offers QR-code login. */
  qrLoginEnabled: boolean
  /** Whether the auth page offers OAuth provider login. */
  oauthLoginEnabled: boolean
}

/**
 * Durable ui-sdkwork-iam fields, shared by the Host Config (which marks them
 * volatile so the browser scope can read them) and the wire envelope below.
 */
export const UiIamSettingsFields = {
  [UI_IAM_PRESENTATION_FIELD]: z.union([z.const('page'), z.const('modal')]).default('modal'),
  // `auto` keeps the desktop shell's hosted browser hand-off when its bridge
  // exists and the Web page's built-in in-app login form otherwise. Explicit
  // `browser` selects the Web OAuth redirect too, which needs the tenant
  // application's OAuth relying-party registration (`oauth.relyingParty`);
  // a deployment that has not applied it selects `modal` instead of sending
  // users to an unregistered-client error page.
  [UI_IAM_SIGN_IN_METHOD_FIELD]: z.union([z.const('auto'), z.const('browser'), z.const('modal')]).default('auto'),
  // QR sign-in is the desktop product's primary entry, so a fresh profile
  // offers it; a deployment or user can still switch it off.
  [UI_IAM_QR_LOGIN_FIELD]: z.boolean().default(true),
  [UI_IAM_OAUTH_LOGIN_FIELD]: z.boolean().default(false),
}

/** Durable ui-sdkwork-iam schema; also the wire envelope the browser scope validates against. */
export const UiIamSettingsSchema: z<UiIamSettings> = z.object(UiIamSettingsFields)

/** The schema defaults, for reads before the settings scope resolves. */
export const DEFAULT_UI_IAM_SETTINGS: UiIamSettings = {
  [UI_IAM_PRESENTATION_FIELD]: 'modal',
  [UI_IAM_SIGN_IN_METHOD_FIELD]: 'auto',
  [UI_IAM_QR_LOGIN_FIELD]: true,
  [UI_IAM_OAUTH_LOGIN_FIELD]: false,
}
