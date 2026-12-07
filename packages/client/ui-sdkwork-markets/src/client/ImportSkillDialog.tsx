/**
 * The import-skill dialog: hand a skill package to this account's cloud
 * market, and optionally install it on this machine right away.
 *
 * A package is one `.zip` bundle holding a `SKILL.md`; the picker and the drop
 * target both take it, and a folder dropped onto the target is recognized and
 * told plainly that it has to be compressed first — a browser cannot read a
 * directory tree as an archive, and pretending otherwise would produce an
 * upload the Host rejects for a confusing reason.
 *
 * The upload goes to the market's publish route, which creates the package and
 * its first published artifact from the archive. That is what makes the skill
 * installable by anyone; the "非高风险自动安装" switch additionally installs it
 * here, so the reader can use their own skill without a second trip through the
 * catalog. Unchecked, the dialog only publishes.
 *
 * A refusal stays on screen with the gateway's reason, because the file is
 * still in the reader's hands and the fix is on their side.
 */
import { useCallback, useRef, useState } from 'react'
import type { DragEvent } from 'react'
import type { SkillhubLocalImport } from '@deepseek-ai/dsh-sdkwork-skillhub/shared'
import type { SkillUploadRequest, SkillUploadResult } from './skillUpload.ts'
import type { MarketsKey } from './locales.ts'
import { SkillInstallerError } from './skillsInstaller.ts'
import { SkillUploadError } from './skillUpload.ts'
import { FolderUploadIcon } from './icons.tsx'
import { MarketsDialog } from './MarketsDialog.tsx'
import css from './ImportSkillDialog.module.css'

/** Translate seat (the locale render currency, keys rendered verbatim in tests). */
type Translate = (key: MarketsKey, params?: Record<string, string>) => string

/** Full props for the dialog. */
export interface ImportSkillDialogProps {
  /** The locale seat. */
  t: Translate
  /**
   * Publish one archive to the cloud market.
   *
   * Absent on a client built without the upload route, and the dialog then says
   * so rather than offering a control that cannot work.
   */
  onUpload?: (request: SkillUploadRequest, options?: { signal?: AbortSignal }) => Promise<SkillUploadResult>
  /**
   * Install the same archive on this machine after the publish commits.
   *
   * The archive the reader picked is what gets installed, through the Host's
   * local import route — the published package key names a cloud package, which
   * is not something the local installer can fetch, so installing from the bytes
   * already in hand is both what the reader asked for and what actually works.
   * @returns whether the install succeeded. A failure is not the publish's
   *   failure: the package exists either way, so the result reports
   *   `installed: false` instead of failing the upload.
   */
  onInstallLocal?: (file: File) => Promise<boolean>
  /** The package was published (and installed, when the switch was on). */
  onImported: (result: ImportSkillResult) => void
  /** Dismiss without importing. */
  onClose: () => void
}

/** What one successful run produced. */
export interface ImportSkillResult {
  /** The published package key. */
  packageKey: string
  /** The package name the market will show. */
  displayName: string
  /** Whether the follow-up local install ran and succeeded. */
  installed: boolean
  /** The local install record, when the follow-up install ran. */
  local?: SkillhubLocalImport
}

/** The picker's accepted archive kind. */
const ACCEPT = '.zip'

/**
 * Upper bound the dialog refuses locally, so an obviously oversized pick never
 * uploads.
 *
 * The Host's ceiling is 10 MiB of decoded archive: its web framework caps the
 * whole request body at 16 MiB, and base64 inflates by 4/3, so a larger archive
 * would be rejected by the framework before the route could answer with a
 * readable reason. Refusing here keeps the two limits one number.
 */
const MAX_ARCHIVE_BYTES = 10 * 1024 * 1024

/** A stable dismiss action while a submit owns the dialog. */
const NOOP = (): void => {}

/**
 * Codes the dialog words itself, because the fix is the reader's own file.
 *
 * The gateway answers a coded RFC 9457 problem: `40001` is "the archive is not
 * a usable skill package", `40003` "the body was not an acceptable archive", and
 * `40901` "this skill key already exists". Everything else is shown verbatim —
 * only the Host knows what it rejected.
 */
const WORDED_UPLOAD_CODES: Readonly<Record<string, MarketsKey>> = {
  '40001': 'skills.import.invalid',
  '40003': 'skills.import.badArchive',
  '40901': 'skills.import.conflict',
  'invalid-package': 'skills.import.invalid',
  // The local installer's own vocabulary, unchanged.
  'unsupported-coordinate': 'skills.import.invalid',
}

/** A coded refusal the dialog words itself, or the gateway's own sentence. */
function failureText(t: Translate, error: unknown): string {
  if (error instanceof SkillUploadError) {
    if (error.code === 'unreachable') return t('skills.import.unreachable')
    const key = WORDED_UPLOAD_CODES[error.code]
    return key === undefined ? error.message : t(key)
  }
  if (error instanceof SkillInstallerError) {
    if (error.code === 'unreachable') return t('skills.import.unreachable')
    const key = WORDED_UPLOAD_CODES[error.code]
    return key === undefined ? error.message : t(key)
  }
  return error instanceof Error ? error.message : String(error)
}

/** @returns whether the drag carried a directory rather than files. */
function carriesDirectory(transfer: DataTransfer): boolean {
  const items = Array.from(transfer.items ?? [])
  return items.some((item) => {
    const entry = (item as DataTransferItem & { webkitGetAsEntry?: () => { isDirectory: boolean } | null })
      .webkitGetAsEntry?.()
    return entry?.isDirectory === true
  })
}

/**
 * Base64-encode an archive without a per-character string concatenation, which
 * would blow the call stack on a multi-megabyte package.
 * @param bytes - the archive bytes.
 * @returns the base64 text.
 */
function base64Of(bytes: Uint8Array): string {
  const chunk = 0x8000
  let binary = ''
  for (let offset = 0; offset < bytes.length; offset += chunk) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunk))
  }
  return btoa(binary)
}

/**
 * Render the modal form.
 * @param props - the locale seat, the publish and install callbacks, and the dismiss action.
 * @returns the dialog element tree.
 */
export function ImportSkillDialog({
  t, onUpload, onInstallLocal, onImported, onClose,
}: ImportSkillDialogProps) {
  const [file, setFile] = useState<File | undefined>(undefined)
  const [dragOver, setDragOver] = useState(false)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  // On by default: a person uploading their own skill almost always wants to
  // use it, and the switch is a visible opt-out rather than a hidden step.
  const [autoInstall, setAutoInstall] = useState(true)
  const input = useRef<HTMLInputElement>(null)
  const abort = useRef<AbortController | undefined>(undefined)

  const pick = useCallback((picked: File | undefined): void => {
    if (picked === undefined) return
    setNotice(null)
    if (!picked.name.toLowerCase().endsWith('.zip')) {
      setFile(undefined)
      setNotice(t('skills.import.needZip'))
      return
    }
    if (picked.size > MAX_ARCHIVE_BYTES) {
      setFile(undefined)
      setNotice(t('skills.import.tooLarge', { limit: '10 MB' }))
      return
    }
    setFile(picked)
  }, [t])

  const onDrop = (event: DragEvent<HTMLDivElement>): void => {
    event.preventDefault()
    setDragOver(false)
    if (busy) return
    if (carriesDirectory(event.dataTransfer)) {
      setFile(undefined)
      setNotice(t('skills.import.folder'))
      return
    }
    pick(event.dataTransfer.files[0])
  }

  const submit = useCallback((): void => {
    if (file === undefined || busy || onUpload === undefined) return
    setBusy(true)
    setNotice(null)
    const controller = new AbortController()
    abort.current = controller
    void (async () => {
      const bytes = new Uint8Array(await file.arrayBuffer())
      const result = await onUpload(
        { fileName: file.name, archive: base64Of(bytes) },
        { signal: controller.signal },
      )
      // The follow-up install is the switch's only meaning: the publish already
      // succeeded, so a failed install must not read as a failed upload.
      let installed = false
      if (autoInstall && onInstallLocal !== undefined) {
        installed = await onInstallLocal(file)
      }
      onImported({
        packageKey: result.package.packageKey,
        displayName: result.package.displayName,
        installed,
      })
    })().catch((error: unknown) => {
      if (controller.signal.aborted) return
      setNotice(failureText(t, error))
      setBusy(false)
    })
  }, [autoInstall, busy, file, onImported, onInstallLocal, onUpload, t])

  const close = (): void => {
    abort.current?.abort()
    onClose()
  }

  // A client without the publish route says so instead of showing a control
  // that cannot work.
  const unavailable = onUpload === undefined

  return (
    <MarketsDialog
      open
      onClose={busy ? NOOP : close}
      title={t('dialog.skill.title')}
      closeLabel={t('dialog.close')}
      contentClassName={css.content}
    >
      <div
        className={css.dropzone}
        data-drag-over={dragOver || undefined}
        data-import-dropzone=""
        role="button"
        tabIndex={0}
        aria-label={t('dialog.skill.dropzone')}
        aria-disabled={busy || unavailable || undefined}
        onClick={() => { if (!busy && !unavailable) input.current?.click() }}
        onKeyDown={(e) => {
          if ((e.key === 'Enter' || e.key === ' ') && !busy && !unavailable) input.current?.click()
        }}
        onDragOver={(e) => { e.preventDefault(); if (!busy && !unavailable) setDragOver(true) }}
        onDragLeave={() => { setDragOver(false) }}
        onDrop={onDrop}
      >
        <FolderUploadIcon size={30} className={css.dropzoneIcon} />
        <span className={css.dropzoneText}>
          {file === undefined ? t('dialog.skill.dropzone') : file.name}
        </span>
        {busy && <span className={css.spinner} role="status" aria-label={t('skills.import.installing')} />}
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

      <label className={css.autoInstall}>
        <input
          type="checkbox"
          checked={autoInstall}
          disabled={busy || unavailable}
          onChange={(event) => { setAutoInstall(event.target.checked) }}
        />
        <span>{t('skills.import.autoInstall')}</span>
      </label>

      {notice !== null && (
        <p className={css.notice} role="alert" data-import-error="">{notice}</p>
      )}
      {unavailable && (
        <p className={css.notice} role="alert">{t('skills.import.unavailable')}</p>
      )}

      <div className={css.requirements}>
        <p className={css.requirementsTitle}>{t('dialog.skill.requirements')}</p>
        <ul className={css.requirementsList}>
          <li>{t('dialog.skill.req.zip')}</li>
          <li>{t('dialog.skill.req.md')}</li>
        </ul>
      </div>

      <div className={css.footer}>
        <button
          type="button"
          className={css.link}
          disabled={busy || unavailable}
          data-import-pick=""
          onClick={() => { input.current?.click() }}
        >
          {t('skills.import.pickZip')}
        </button>
        {file !== undefined && (
          <button
            type="button"
            className={css.submit}
            disabled={busy}
            data-import-submit=""
            onClick={submit}
          >
            {busy ? t('skills.import.installing') : t('dialog.skill.submit')}
          </button>
        )}
      </div>
    </MarketsDialog>
  )
}
