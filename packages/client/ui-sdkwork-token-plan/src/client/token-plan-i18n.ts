/**
 * The i18next instance the embedded SDKWork membership surfaces read.
 *
 * Both the shared subscription catalog and the IAM enterprise certification
 * wizard call `useTranslation()` directly. Without a provider they run without
 * an i18next instance: react-i18next warns `NO_I18NEXT_INSTANCE`, and the wizard
 * falls back to Chinese copy even on an English host. This module builds one
 * instance from the membership package's own resource bundle, keyed so the
 * flat `commerce.subscription.*` keys resolve verbatim.
 */
import { createInstance, type i18n as I18nInstance } from 'i18next'
import { sdkworkSubscriptionCheckoutMessages } from '@sdkwork/membership-pc-subscription/i18n'

/** Locale names the membership bundle carries. */
const SUPPORTED_LOCALES = new Set(['zh-CN', 'en-US'])

/** Maps a BirdCoder locale tag onto a membership bundle locale. */
function bundleLocale(locale: string): 'zh-CN' | 'en-US' {
  return locale.toLowerCase().startsWith('zh') ? 'zh-CN' : 'en-US'
}

/**
 * Build the catalog's i18next instance.
 *
 * @param locale - active BirdCoder locale tag, such as `zh-CN` or `en`.
 * @returns an initialized instance carrying the membership copy.
 */
export function createTokenPlanI18n(locale: string): I18nInstance {
  const active = bundleLocale(locale)
  const instance = createInstance()
  void instance.init({
    // Keys are flat (`commerce.subscription.title`), so the separator must not
    // split them into a nested lookup that the bundle does not have.
    keySeparator: false,
    lng: SUPPORTED_LOCALES.has(active) ? active : 'en-US',
    resources: {
      'en-US': { translation: sdkworkSubscriptionCheckoutMessages['en-US'] },
      'zh-CN': { translation: sdkworkSubscriptionCheckoutMessages['zh-CN'] },
    },
    returnNull: false,
  })
  return instance
}
