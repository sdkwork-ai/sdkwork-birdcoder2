/**
 * Wide modal used by both remote file sources: browse recent files, filter by
 * personal/team space, search, multi-select rows, and add the selected files
 * to the current conversation draft in one confirm.
 */
import { useCallback, useEffect, useId, useMemo, useState } from 'react'
import clsx from 'clsx'
import {
  Button, Checkbox, IconDatabaseOutlineRegular, IconFolderOpenOutlineRegular, IconSearchOutlineRegular,
  Modal, SegmentedTabs,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import { TextSearchIndex } from '@deepseek-ai/dsh-util-text-search'
import type { InjectFace, PropsLocale, PropsRuntime, PropsStore } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { SegmentedTab } from '@deepseek-ai/dsh-client-ui-primitives/client'
// Type-only: pulls the shell.overlay slot contract into this program.
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
import type { createFilePickerUiStore } from './filePickerStore.ts'
import type { FileSourceDeps, RemoteFileEntry, RemoteFileSource } from './fileSources.ts'
import { loadRemoteFileEntries, readRemoteFiles, RemoteFilePickerError } from './fileSources.ts'
import type { ComposerCapabilitiesKey } from './locales.ts'
import css from './FilePickerDialog.module.css'

/** Categories shared by the Knowledge Base and Drive pickers. */
type PickerTab = 'recent' | 'personal' | 'team'

/** Injected business face of the composer file picker host. */
export interface FilePickerDialogInjected {
  /** Source catalogs and the shared composer intake verb. */
  readonly deps: FileSourceDeps
  /** Close the picker request in the shared UI store. */
  readonly onClose: () => void
}

/** Full component props: overlay runtime + store + injected face + locale seat. */
export type FilePickerDialogProps =
  PropsRuntime<'shell.overlay'>
  & PropsStore<ReturnType<typeof createFilePickerUiStore>>
  & InjectFace<FilePickerDialogInjected>
  & PropsLocale<'composerCapabilities'>

/** Date-only presentation for Drive's last modification column. */
const FILE_DATE_FORMAT = new Intl.DateTimeFormat(undefined, {
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
})

function formatUpdatedAt(value: string): string {
  const parsed = Date.parse(value)
  return Number.isFinite(parsed) ? FILE_DATE_FORMAT.format(new Date(parsed)) : value
}

/**
 * Choose the localized copy for one picker failure.
 * @param error - rejection from the source adapter or document reader.
 * @param fallback - copy for an unclassified failure.
 * @param mode - whether the failure happened while loading rows or adding files.
 * @returns the dictionary key to render.
 */
function pickerFailureKey(
  error: unknown,
  fallback: ComposerCapabilitiesKey,
  mode: 'load' | 'submit',
): ComposerCapabilitiesKey {
  if (!(error instanceof RemoteFilePickerError)) return fallback
  switch (error.reason) {
    case 'unavailable': return 'notice.fileSourceUnavailable'
    case 'empty': return mode === 'submit' ? 'notice.fileEmpty' : fallback
    case 'signedOut': return 'knowledge.error.signedOut'
    case 'unauthorized': return 'knowledge.error.unauthorized'
    case 'forbidden': return 'knowledge.error.forbidden'
    case 'offline': return 'knowledge.error.networkOffline'
    case 'serviceUnavailable': return 'knowledge.error.serviceUnavailable'
  }
}

/**
 * Render the shell-level remote file picker modal.
 * @param props - store share, source capabilities, close verb, and locale seat.
 * @returns the modal while a request is open; null otherwise.
 */
export function FilePickerDialog({ useStore, deps, onClose, t }: FilePickerDialogProps) {
  const request = useStore(state => state.request)
  const idBase = useId()
  const [entries, setEntries] = useState<readonly RemoteFileEntry[]>([])
  const [tab, setTab] = useState<PickerTab>('recent')
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState<ReadonlySet<string>>(() => new Set())
  const [loading, setLoading] = useState(false)
  const [reloadKey, setReloadKey] = useState(0)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [submitError, setSubmitError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const source: RemoteFileSource = request?.source ?? 'drive'
  const title = source === 'knowledge' ? t('filePicker.title.knowledge') : t('filePicker.title.drive')

  useEffect(() => {
    if (request === null) {
      setEntries([])
      setTab('recent')
      setQuery('')
      setSelected(new Set())
      setLoadError(null)
      setSubmitError(null)
      setSubmitting(false)
      setLoading(false)
      return
    }
    const controller = new AbortController()
    setEntries([])
    setTab('recent')
    setQuery('')
    setSelected(new Set())
    setLoadError(null)
    setSubmitError(null)
    setSubmitting(false)
    setLoading(true)
    void loadRemoteFileEntries(request.source, deps, controller.signal).then(
      (rows) => {
        if (controller.signal.aborted) return
        setEntries(rows)
        setLoading(false)
      },
      (error: unknown) => {
        if (controller.signal.aborted) return
        console.error(`[composer-capabilities] ${request.source} file picker load failed:`, error)
        setEntries([])
        setLoading(false)
        setLoadError(t(pickerFailureKey(error, 'filePicker.loadFailed', 'load')))
      },
    )
    return () => { controller.abort() }
  }, [request, reloadKey, deps, t])

  const tabs: [SegmentedTab<PickerTab>, ...SegmentedTab<PickerTab>[]] = [
    { value: 'recent', label: t('filePicker.tab.recent'), id: `${idBase}-recent-tab`, panelId: `${idBase}-files` },
    {
      value: 'personal',
      label: t(source === 'knowledge' ? 'filePicker.tab.myKnowledge' : 'filePicker.tab.myDrive'),
      id: `${idBase}-personal-tab`,
      panelId: `${idBase}-files`,
    },
    { value: 'team', label: t('filePicker.tab.team'), id: `${idBase}-team-tab`, panelId: `${idBase}-files` },
  ]

  const tabbed = useMemo(() => {
    const byTab = entries.filter(entry => tab === 'recent' || entry.category === tab)
    if (tab !== 'recent' || source !== 'drive') return byTab
    return [...byTab].sort((left, right) => {
      const leftTime = left.updatedAt ?? ''
      const rightTime = right.updatedAt ?? ''
      return rightTime.localeCompare(leftTime)
    })
  }, [entries, source, tab])

  const visible = useMemo(() => {
    if (query.trim() === '') return tabbed
    return new TextSearchIndex(tabbed, entry => ({
      fuzzy: [entry.name],
      substring: [entry.location, entry.mimeType ?? '', entry.extension ?? ''],
    })).search(query)
  }, [query, tabbed])

  const selectedEntries = useMemo(
    () => entries.filter(entry => selected.has(entry.id)),
    [entries, selected],
  )
  const visibleIds = visible.map(entry => entry.id)
  const selectedVisibleCount = visibleIds.filter(id => selected.has(id)).length
  const allVisibleSelected = visibleIds.length > 0 && selectedVisibleCount === visibleIds.length
  const someVisibleSelected = selectedVisibleCount > 0 && !allVisibleSelected
  const busy = loading || submitting

  const toggle = useCallback((id: string, checked: boolean): void => {
    setSubmitError(null)
    setSelected((current) => {
      const next = new Set(current)
      if (checked) next.add(id)
      else next.delete(id)
      return next
    })
  }, [])
  const toggleVisible = useCallback((checked: boolean): void => {
    setSubmitError(null)
    setSelected((current) => {
      const next = new Set(current)
      for (const id of visibleIds) {
        if (checked) next.add(id)
        else next.delete(id)
      }
      return next
    })
  }, [visibleIds])
  const close = useCallback((): void => {
    if (!submitting) onClose()
  }, [submitting, onClose])
  const confirm = useCallback(async (): Promise<void> => {
    if (request === null || submitting || selectedEntries.length === 0) return
    setSubmitting(true)
    setSubmitError(null)
    try {
      const files = await readRemoteFiles(request.source, selectedEntries.map(entry => entry.id), deps)
      const refusal = deps.addFiles(request.sessionId, files)
      if (refusal !== null) {
        setSubmitError(refusal)
        setSubmitting(false)
        return
      }
      setSubmitting(false)
      onClose()
    } catch (error) {
      console.error(`[composer-capabilities] ${request.source} file picker add failed:`, error)
      setSubmitError(t(pickerFailureKey(error, 'notice.fileAddFailed', 'submit')))
      setSubmitting(false)
    }
  }, [request, submitting, selectedEntries, deps, onClose, t])
  const confirmClick = useCallback((): void => { void confirm() }, [confirm])
  const changeTab = useCallback((next: PickerTab): void => { setSubmitError(null); setTab(next) }, [])
  const retry = useCallback((): void => { setReloadKey(key => key + 1) }, [])
  const toggleHandlers = useMemo(() => new Map(
    visible.map(entry => [entry.id, (next: boolean): void => { toggle(entry.id, next) }] as const),
  ), [visible, toggle])

  const displayLocation = (entry: RemoteFileEntry): string =>
    entry.location.trim() === '' ? t('filePicker.unknownLocation') : entry.location
  const displayType = (entry: RemoteFileEntry): string => {
    if (source === 'knowledge') {
      if (entry.mimeType?.toLowerCase().includes('markdown') === true) return t('filePicker.type.markdown')
      return entry.mimeType ?? t('filePicker.type.document')
    }
    return entry.extension?.trim() ? entry.extension.toUpperCase() : entry.mimeType ?? t('filePicker.type.file')
  }
  const lastColumn = (entry: RemoteFileEntry): string => source === 'knowledge'
    ? t('filePicker.status.ready')
    : entry.updatedAt === undefined ? '—' : formatUpdatedAt(entry.updatedAt)

  const emptyText = query.trim() !== ''
    ? t('filePicker.noResults')
    : source === 'knowledge' ? t('search.empty.knowledgeFile') : t('search.empty.driveFile')

  return (
    <Modal
      open={request !== null}
      onClose={close}
      title={title}
      closeLabel={t('filePicker.close')}
      className={css.dialog}
      contentClassName={css.content}
      footer={(
        <div className={css.footerBar}>
          <span className={css.selectedCount} aria-live="polite">{t('filePicker.selected', { count: selected.size })}</span>
          <div className={css.footerActions}>
            <Button variant="outline" onClick={close} disabled={submitting}>{t('filePicker.cancel')}</Button>
            <Button
              variant="primary"
              onClick={confirmClick}
              disabled={busy || loadError !== null || selectedEntries.length === 0}
            >
              {submitting ? t('filePicker.adding') : t('filePicker.confirm')}
            </Button>
          </div>
        </div>
      )}
    >
      {request !== null && (
        <div className={css.body} aria-busy={busy || undefined}>
          <div className={css.toolbar}>
            <SegmentedTabs
              className={css.tabs}
              label={t('filePicker.tabs.aria')}
              value={tab}
              onChange={changeTab}
              items={tabs}
            />
            <label className={css.searchBox}>
              <IconSearchOutlineRegular size={16} className={css.searchIcon} aria-hidden="true" />
              <input
                className={css.search}
                type="search"
                data-modal-autofocus=""
                aria-label={t(source === 'knowledge' ? 'filePicker.search.ariaKnowledge' : 'filePicker.search.aria')}
                placeholder={t(source === 'knowledge' ? 'filePicker.search.knowledge' : 'filePicker.search.drive')}
                value={query}
                readOnly={submitting}
                onChange={(event) => { setSubmitError(null); setQuery(event.currentTarget.value) }}
              />
            </label>
          </div>
          {submitError !== null && <div className={css.errorBanner} role="alert">{submitError}</div>}
          <div className={css.tableCard} id={`${idBase}-files`} role="tabpanel" aria-labelledby={`${idBase}-${tab}-tab`}>
            {loading
              ? (
                <div className={css.loading} role="status" aria-label={t('filePicker.loading')}>
                  {[0, 1, 2, 3].map(index => <span key={index} className={css.skeleton} />)}
                </div>
              )
              : loadError !== null
                ? (
                  <div className={css.state} role="alert">
                    <span>{loadError}</span>
                    <Button variant="outline" size="sm" onClick={retry}>
                      {t('filePicker.retry')}
                    </Button>
                  </div>
                )
                : visible.length === 0
                  ? <div className={css.state} role="status">{emptyText}</div>
                  : (
                    <div className={css.tableScroll}>
                      <table className={css.table} role="grid" aria-multiselectable="true" aria-label={title}>
                        <colgroup>
                          <col className={css.checkColumn} />
                          <col />
                          <col className={css.locationColumn} />
                          <col className={css.typeColumn} />
                          <col className={css.lastColumn} />
                        </colgroup>
                        <thead>
                          <tr>
                            <th scope="col" className={css.checkCell}>
                              <Checkbox
                                className={css.visuallyHiddenLabel}
                                checked={allVisibleSelected}
                                indeterminate={someVisibleSelected}
                                disabled={submitting}
                                label={t('filePicker.selectAll')}
                                onChange={toggleVisible}
                              />
                            </th>
                            <th scope="col">{t('filePicker.column.name')}</th>
                            <th scope="col">{t('filePicker.column.location')}</th>
                            <th scope="col">{t('filePicker.column.type')}</th>
                            <th scope="col">
                              {source === 'knowledge' ? t('filePicker.column.status') : t('filePicker.column.updated')}
                            </th>
                          </tr>
                        </thead>
                        <tbody>
                          {visible.map((entry) => {
                            const checked = selected.has(entry.id)
                            return (
                              <tr
                                key={entry.id}
                                className={clsx(css.row, checked && css.rowSelected)}
                                aria-selected={checked}
                                onClick={(event) => {
                                  if ((event.target as HTMLElement).closest('label, input') !== null) return
                                  if (!submitting) toggle(entry.id, !checked)
                                }}
                              >
                                <td className={css.checkCell} onClick={(event) => { event.stopPropagation() }}>
                                  <Checkbox
                                    className={css.visuallyHiddenLabel}
                                    checked={checked}
                                    disabled={submitting}
                                    label={t('filePicker.selectFile', { name: entry.name })}
                                    onChange={toggleHandlers.get(entry.id)}
                                  />
                                </td>
                                <td className={css.nameCell}>
                                  <span className={css.fileIcon} data-source={source} aria-hidden="true">
                                    {source === 'knowledge'
                                      ? <IconDatabaseOutlineRegular size={16} />
                                      : <IconFolderOpenOutlineRegular size={16} />}
                                  </span>
                                  <span className={css.fileName} title={entry.name}>{entry.name}</span>
                                </td>
                                <td className={css.cellText} title={displayLocation(entry)}>{displayLocation(entry)}</td>
                                <td className={css.cellText} title={displayType(entry)}>{displayType(entry)}</td>
                                <td className={css.cellText} title={lastColumn(entry)}>{lastColumn(entry)}</td>
                              </tr>
                            )
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}
          </div>
        </div>
      )}
    </Modal>
  )
}
