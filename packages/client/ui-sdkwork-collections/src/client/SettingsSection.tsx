/**
 * Collections settings card: owns the composer add-menu switch.
 *
 * The entry is hidden by default; this page is where a user turns it on.
 */
import type { ReactNode } from 'react'

import type { CollectionsSnapshot } from './store.ts'
import type { CollectionsKey } from './locales.ts'
import css from './SettingsSection.module.css'

/** Injected face the settings card reads and calls. */
export interface CollectionsSettingsInjected {
  /** Reserved reactive compartment: the renderer binds `useCollections`. */
  hooks: {
    /** Observable source over the plugin store snapshot. */
    collections: {
      getSnapshot(): CollectionsSnapshot
      subscribe(listener: () => void): () => void
    }
  }
  /** Enable or disable the composer add-menu entry. */
  setShowInComposer: (enabled: boolean) => void
}

/** Props rendered by the settings card. */
export interface CollectionsSettingsSectionProps {
  /** Live store snapshot. */
  /** Selector hook over the plugin store snapshot. */
  useCollections: <T>(selector: (snapshot: CollectionsSnapshot) => T) => T
  /** Enable or disable the composer add-menu entry. */
  setShowInComposer: (enabled: boolean) => void
  /** Localized copy seat. */
  t: (key: CollectionsKey) => string
}

/**
 * Render the Collections settings card.
 * @param props - live snapshot, switch callback and localized copy.
 * @returns the card element.
 */
export function CollectionsSettingsSection({
  useCollections,
  setShowInComposer,
  t,
}: CollectionsSettingsSectionProps): ReactNode {
  const snapshot = useCollections(state => state)

  return (
    <div className={css.card}>
      <div className={css.head}>
        <div className={css.title}>{t('settingsTitle')}</div>
        <div className={css.description}>{t('settingsDescription')}</div>
      </div>
      <label className={css.row}>
        <span className={css.rowText}>
          <span className={css.rowLabel}>{t('showInComposer')}</span>
          <span className={css.rowHint}>{t('showInComposerHint')}</span>
        </span>
        <input
          type="checkbox"
          className={css.switch}
          checked={snapshot.showInComposer}
          onChange={(event) => { setShowInComposer(event.currentTarget.checked) }}
        />
      </label>
    </div>
  )
}
