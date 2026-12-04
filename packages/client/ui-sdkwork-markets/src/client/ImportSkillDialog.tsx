/**
 * The import-skill dialog: pick a skill package from disk and install it on
 * this machine.
 *
 * A package is a `.zip` bundle or a single `SKILL.md`; the picker accepts both,
 * and a drag & drop does the same. The upload goes to the Host installer route
 * (`/sdkwork-skillhub/api/import`), which unpacks, validates `SKILL.md` against
 * the registry's rules and publishes the directory — so the result is a real
 * skill on disk, not a promise to a model. Success closes the dialog through
 * {@link ImportSkillDialogProps.onImported}; a refusal stays on screen with the
 * Host's reason, because the file is still in the reader's hands.
 */
import { useCallback, useRef, useState } from 'react'
import type { DragEvent } from 'react'
import type { SkillhubLocalImport } from '@deepseek-ai/dsh-sdkwork-skillhub/shared'
import type { MarketsKey } from './locales.ts'
import { SkillInstallerError, importSkillPackage } from './skillsInstaller.ts'
import { UploadIcon } from './icons.tsx'
import { MarketsDialog } from './MarketsDialog.tsx'
import css from './ImportSkillDialog.module.css'

/** Translate seat (the locale render currency, keys rendered verbatim in tests). */
type Translate = (key: MarketsKey, params?: Record<string, string>) => string

/** Full props for the dialog. */
export interface ImportSkillDialogProps {
  /** The locale seat. */
  t: Translate
  /** The package was installed; the page refreshes its installed list. */
  onImported: (imported: SkillhubLocalImport) => void
  /** Dismiss without importing. */
  onClose: () => void
}

/** The picker's accepted package kinds. */
const ACCEPT = '.zip,.md'

/** A coded refusal the dialog words itself, or the Host's own sentence. */
function failureText(t: Translate, error: unknown): string {
  if (error instanceof SkillInstallerError) {
    if (error.code === 'invalid-package') return t('skills.import.invalid')
    if (error.code === 'unreachable') return t('skills.import.unreachable')
    return error.message
  }
  return error instanceof Error ? error.message : String(error)
}

/**
 * Render the modal form.
 * @param props - the locale seat plus the imported and dismiss callbacks.
 * @returns the dialog element tree.
 */
export function ImportSkillDialog({ t, onImported, onClose }: ImportSkillDialogProps) {
  const [file, setFile] = useState<File | undefined>(undefined)
  const [dragOver, setDragOver] = useState(false)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const input = useRef<HTMLInputElement>(null)

  const pick = (picked: File | undefined): void => {
    if (picked === undefined) return
    setNotice(null)
    setFile(picked)
  }

  const onDrop = (event: DragEvent<HTMLDivElement>): void => {
    event.preventDefault()
    setDragOver(false)
    pick(event.dataTransfer.files[0])
  }

  const submit = useCallback((): void => {
    if (file === undefined || busy) return
    setBusy(true)
    setNotice(null)
    void importSkillPackage(file).then((result) => {
      onImported(result.imported)
    }).catch((error: unknown) => {
      setNotice(failureText(t, error))
      setBusy(false)
    })
  }, [busy, file, onImported, t])

  return (
    <MarketsDialog
      open
      onClose={busy ? () => {} : onClose}
      title={t('dialog.skill.title')}
      closeLabel={t('dialog.close')}
      footer={(
        <div className={css.footer}>
          <button type="button" className={css.cancel} disabled={busy} onClick={onClose}>{t('dialog.cancel')}</button>
          <button
            type="button"
            className={css.submit}
            disabled={file === undefined || busy}
            data-import-submit=""
            onClick={submit}
          >
            {busy ? t('skills.import.installing') : t('dialog.skill.submit')}
          </button>
        </div>
      )}
    >
      <div
        className={css.dropzone}
        data-drag-over={dragOver || undefined}
        role="button"
        tabIndex={0}
        aria-label={t('dialog.skill.dropzone')}
        onClick={() => { input.current?.click() }}
        onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') input.current?.click() }}
        onDragOver={(e) => { e.preventDefault(); setDragOver(true) }}
        onDragLeave={() => { setDragOver(false) }}
        onDrop={onDrop}
      >
        <UploadIcon size={26} className={css.dropzoneIcon} />
        <span className={css.dropzoneText}>
          {file === undefined ? t('dialog.skill.dropzone') : file.name}
        </span>
      </div>
      <input
        ref={input}
        type="file"
        accept={ACCEPT}
        className={css.hiddenInput}
        aria-hidden="true"
        tabIndex={-1}
        onChange={(e) => { pick(e.target.files?.[0]); e.target.value = '' }}
      />
      {notice !== null && (
        <p className={css.notice} role="alert" data-import-error="">{notice}</p>
      )}
      <div className={css.requirements}>
        <p className={css.requirementsTitle}>{t('dialog.skill.requirements')}</p>
        <ul className={css.requirementsList}>
          <li>{t('dialog.skill.req.zip')}</li>
          <li>{t('dialog.skill.req.md')}</li>
        </ul>
      </div>
    </MarketsDialog>
  )
}
