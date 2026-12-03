/**
 * Collections mode page: the center-column surface for the `collections` mode.
 *
 * The page renders only when the frame selects the mode; the store handle and
 * localized copy arrive through the inject face, so the component itself owns
 * no subscriptions and never reaches for ctx.
 */
import type { ReactNode } from 'react'

import type { CollectionsActions, CollectionsSnapshot, CreateItemInput } from './store.ts'
import type { CollectionsKey } from './locales.ts'
import { CollectionsPage } from './CollectionsPage.tsx'

/** Injected face the mode page reads. */
export interface CollectionsPageInjected {
  /** Reserved reactive compartment: the renderer binds `useCollections`. */
  hooks: {
    /** Observable source over the plugin store snapshot. */
    collections: {
      getSnapshot(): CollectionsSnapshot
      subscribe(listener: () => void): () => void
    }
  }
  /** Store mutation API. */
  actions: CollectionsActions
  /** Loads the first page when the page mounts. */
  ensureLoaded: () => void
  /** Store creation action for the new-item dialog. */
  create: (input: CreateItemInput) => Promise<void>
}

/** Props rendered by the collections mode page. */
export interface CollectionsModeProps {
  /** Live store snapshot. */
  /** Selector hook over the plugin store snapshot. */
  useCollections: <T>(selector: (snapshot: CollectionsSnapshot) => T) => T
  /** Store mutation API. */
  actions: CollectionsActions
  /** Loads the first page when the page mounts. */
  ensureLoaded: () => void
  /** Store creation action for the new-item dialog. */
  create: (input: CreateItemInput) => Promise<void>
  /** Localized copy seat. */
  t: (key: CollectionsKey) => string
}

/**
 * Render the collections mode page.
 * @param props - live snapshot, mutation API and localized copy.
 * @returns the page element.
 */
export function CollectionsMode({
  useCollections,
  actions,
  ensureLoaded,
  create,
  t,
}: CollectionsModeProps): ReactNode {
  const snapshot = useCollections(state => state)
  // The first visit issues exactly one load; repeat visits keep the loaded
  // list so switching modes does not refetch what the user just browsed.
  if (snapshot.page === 0 && !snapshot.loading && snapshot.error === undefined) {
    ensureLoaded()
  }
  return <CollectionsPage snapshot={snapshot} actions={actions} create={create} t={t} />
}
