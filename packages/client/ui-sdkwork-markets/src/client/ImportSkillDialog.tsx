/**
 * The import-skill dialog: install a skill folder or `.zip` from this machine
 * into this application's skill root.
 *
 * A skill is a folder whose root carries `SKILL.md` with YAML `name` and
 * `description` frontmatter. The picker and drop target take either that folder
 * or a `.zip` of it; the local Host validates the Agent Skills layout and
 * installs the skill into `$DSH_HOME/skills`. Nothing is uploaded to the cloud
 * market.
 */
import { useCallback, useRef, useState } from 'react'
import type { DragEvent } from 'react'
import type { SkillhubLocalImport } from '@deepseek-ai/dsh-sdkwork-skillhub/shared'
import type { PickedSkillFile } from './skillsInstaller.ts'
import type { MarketsKey } from './locales.ts'
import { SkillInstallerError } from './skillsInstaller.ts'
import { marketErrorMessage } from './marketErrors.ts'
import { FolderUploadIcon } from './icons.tsx'
import { MarketsDialog } from './MarketsDialog.tsx'
import css from './ImportSkillDialog.module.css'

/** Translate seat (the locale render currency, keys rendered verbatim in tests). */
type Translate = (key: MarketsKey, params?: Record<string, string>) => string

/** One picked ZIP or one picked folder, ready to hand to the Host importer. */
export type SkillImportSelection =
  | { readonly kind: 'zip'; readonly file: File }
  | { readonly kind: 'folder'; readonly name: string; readonly files: readonly PickedSkillFile[] }

/** Full props for the dialog. */
export interface ImportSkillDialogProps {
  /** The locale seat. */
  t: Translate
  /**
   * Install one picked skill through the local Host importer.
   *
   * Validation, unpacking, replacement and runtime registration all happen in
   * the local Host route; this dialog never publishes the package.
   */
  onImport: (selection: SkillImportSelection) => Promise<SkillhubLocalImport>
  /** The skill was installed in this application's skill root. */
  onImported: (result: SkillhubLocalImport) => void
  /** Dismiss without importing. */
  onClose: () => void
}

/** The ZIP picker's accepted archive kind. */
const ACCEPT = '.zip'

/** Files one package may contain, matched to the Host importer's bound. */
const MAX_ENTRIES = 2_000

/**
 * Upper bound the dialog refuses locally, matching the Host importer's
 * unpacked-package bound. The Host still enforces its own per-file and package
 * bounds; this check only keeps an obviously oversized pick out of memory.
 */
const MAX_PACKAGE_BYTES = 64 * 1024 * 1024

/** A stable dismiss action while a submit owns the dialog. */
const NOOP = (): void => {}

/**
 * Codes the dialog words itself, because the fix is the reader's own file.
 * A request-level refusal (including a Host that predates the `files` body)
 * is not evidence about the package, so its message stays verbatim like
 * every other code: only the Host knows what it rejected.
 */
const WORDED_IMPORT_CODES: Readonly<Record<string, MarketsKey | undefined>> = {
  'invalid-package': 'skills.import.invalid',
  'unreachable': 'skills.import.unreachable',
}

/** A coded refusal the dialog words itself, or the Host's own sentence. */
function failureText(t: Translate, error: unknown): string {
  if (error instanceof SkillInstallerError) {
    const key = WORDED_IMPORT_CODES[error.code]
    return key === undefined ? marketErrorMessage(error, error.message) : t(key)
  }
  return marketErrorMessage(error, error instanceof Error ? error.message : String(error))
}

/** The folder-relative path a browser gives a picked directory file. */
function relativePathOf(file: File): string {
  return (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name
}

/** Map a folder picker's file list to the shape the Host importer accepts. */
function pickedFiles(list: FileList | readonly File[]): PickedSkillFile[] {
  return Array.from(list).map(file => ({ path: relativePathOf(file), file }))
}

/** Read one directory entry's entries. */
function readDirectory(reader: FileSystemDirectoryReader): Promise<FileSystemEntry[]> {
  return new Promise((resolve, reject) => {
    reader.readEntries(resolve, reject)
  })
}

/** Resolve one file entry to its File. */
function entryFile(entry: FileSystemFileEntry): Promise<File> {
  return new Promise((resolve, reject) => {
    entry.file(resolve, reject)
  })
}

/** Read a dropped directory tree into files with folder-relative paths. */
async function collectDirectory(
  entry: FileSystemDirectoryEntry,
  prefix: string,
): Promise<PickedSkillFile[]> {
  const entries: FileSystemEntry[] = []
  const reader = entry.createReader()
  for (;;) {
    const batch = await readDirectory(reader)
    if (batch.length === 0) break
    entries.push(...batch)
  }
  entries.sort((left, right) => left.name.localeCompare(right.name))
  const files: PickedSkillFile[] = []
  for (const child of entries) {
    const path = prefix === '' ? child.name : `${prefix}/${child.name}`
    if (child.isDirectory) {
      files.push(...await collectDirectory(child as FileSystemDirectoryEntry, path))
    } else if (child.isFile) {
      files.push({ path, file: await entryFile(child as FileSystemFileEntry) })
    }
  }
  return files
}

/**
 * Read one drop as a skill selection.
 *
 * A drop is accepted only when it carries exactly one folder or one `.zip`;
 * anything else is reported by the caller as a drop hint instead of guessing
 * which of several items the reader meant to import.
 */
async function selectionFromDrop(transfer: DataTransfer): Promise<SkillImportSelection | undefined> {
  // `webkitGetAsEntry` is Chromium's directory entry accessor; it is optional
  // at runtime on browsers that only expose plain dropped files.
  const items = Array.from(transfer.items) as unknown as readonly {
    readonly kind: string
    readonly webkitGetAsEntry?: () => FileSystemEntry | null
  }[]
  const entries = items
    .filter(item => item.kind === 'file')
    .map(item => item.webkitGetAsEntry?.() ?? null)
    .filter((entry): entry is FileSystemEntry => entry !== null)
  if (entries.length === 1) {
    const entry = entries[0]
    if (entry.isDirectory) {
      const files = await collectDirectory(entry as FileSystemDirectoryEntry, '')
      return { kind: 'folder', name: entry.name, files }
    }
    if (entry.isFile) {
      const file = await entryFile(entry as FileSystemFileEntry)
      return file.name.toLowerCase().endsWith('.zip') ? { kind: 'zip', file } : undefined
    }
  }
  const files = Array.from(transfer.files)
  if (entries.length === 0 && files.length === 1) {
    const file = files[0]
    return file.name.toLowerCase().endsWith('.zip') ? { kind: 'zip', file } : undefined
  }
  return undefined
}

/**
 * Render the modal form.
 * @param props - the locale seat, the local import callback, and the dismiss action.
 * @returns the dialog element tree.
 */
export function ImportSkillDialog({
  t, onImport, onImported, onClose,
}: ImportSkillDialogProps) {
  const [selection, setSelection] = useState<SkillImportSelection | undefined>(undefined)
  const [dragOver, setDragOver] = useState(false)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const folderInput = useRef<HTMLInputElement>(null)
  const zipInput = useRef<HTMLInputElement>(null)

  /** Check the selection against the bounds whose failure is the reader's to fix. */
  const choose = useCallback((next: SkillImportSelection): void => {
    setNotice(null)
    if (next.kind === 'zip') {
      if (!next.file.name.toLowerCase().endsWith('.zip')) {
        setSelection(undefined)
        setNotice(t('skills.import.needZip'))
        return
      }
      if (next.file.size > MAX_PACKAGE_BYTES) {
        setSelection(undefined)
        setNotice(t('skills.import.tooLarge', { limit: '64 MB' }))
        return
      }
      setSelection(next)
      return
    }
    if (next.files.length === 0) {
      setSelection(undefined)
      setNotice(t('skills.import.invalid'))
      return
    }
    if (next.files.length > MAX_ENTRIES) {
      setSelection(undefined)
      setNotice(t('skills.import.tooMany'))
      return
    }
    const bytes = next.files.reduce((total, entry) => total + entry.file.size, 0)
    if (bytes > MAX_PACKAGE_BYTES) {
      setSelection(undefined)
      setNotice(t('skills.import.tooLarge', { limit: '64 MB' }))
      return
    }
    setSelection(next)
  }, [t])

  const pickZip = useCallback((picked: File | undefined): void => {
    if (picked === undefined) return
    choose({ kind: 'zip', file: picked })
  }, [choose])

  const pickFolder = useCallback((list: FileList | null): void => {
    if (list === null) return
    const files = pickedFiles(list)
    if (files.length === 0) return
    const first = files[0]
    const root = first.path.split('/')[0]
    const name = root === '' ? first.file.name : root
    choose({ kind: 'folder', name, files })
  }, [choose])

  const onDrop = (event: DragEvent<HTMLDivElement>): void => {
    event.preventDefault()
    setDragOver(false)
    if (busy) return
    void (async () => {
      try {
        const next = await selectionFromDrop(event.dataTransfer)
        if (next === undefined) {
          setSelection(undefined)
          setNotice(t('skills.import.dropHint'))
          return
        }
        choose(next)
      } catch {
        setSelection(undefined)
        setNotice(t('skills.import.readFailed'))
      }
    })()
  }

  const submit = useCallback((): void => {
    if (selection === undefined || busy) return
    setBusy(true)
    setNotice(null)
    void (async () => {
      try {
        const imported = await onImport(selection)
        onImported(imported)
      } catch (error) {
        setNotice(failureText(t, error))
        setBusy(false)
      }
    })()
  }, [busy, onImport, onImported, selection, t])

  const selectionLabel = selection === undefined
    ? t('dialog.skill.dropzone')
    : selection.kind === 'zip' ? selection.file.name : selection.name

  return (
    <MarketsDialog
      open
      onClose={busy ? NOOP : onClose}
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
        aria-disabled={busy || undefined}
        onClick={() => { if (!busy) folderInput.current?.click() }}
        onKeyDown={(e) => {
          if ((e.key === 'Enter' || e.key === ' ') && !busy) folderInput.current?.click()
        }}
        onDragOver={(e) => { e.preventDefault(); if (!busy) setDragOver(true) }}
        onDragLeave={() => { setDragOver(false) }}
        onDrop={onDrop}
      >
        <FolderUploadIcon size={30} className={css.dropzoneIcon} />
        <span className={css.dropzoneText}>{selectionLabel}</span>
        {busy && <span className={css.spinner} role="status" aria-label={t('skills.import.installing')} />}
      </div>
      <input
        ref={folderInput}
        type="file"
        multiple
        {...{ webkitdirectory: '' }}
        className={css.hiddenInput}
        aria-hidden="true"
        tabIndex={-1}
        data-import-file="folder"
        onChange={(e) => { pickFolder(e.target.files); e.target.value = '' }}
      />
      <input
        ref={zipInput}
        type="file"
        accept={ACCEPT}
        className={css.hiddenInput}
        aria-hidden="true"
        tabIndex={-1}
        data-import-file="zip"
        onChange={(e) => { pickZip(e.target.files?.[0]); e.target.value = '' }}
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

      <div className={css.footer}>
        <button
          type="button"
          className={css.link}
          disabled={busy}
          data-import-pick=""
          onClick={() => { zipInput.current?.click() }}
        >
          {t('skills.import.pickZip')}
        </button>
        {selection !== undefined && (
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
