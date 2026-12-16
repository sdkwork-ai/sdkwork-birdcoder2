// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react'
import type { SkillhubLocalImport } from '@deepseek-ai/dsh-sdkwork-skillhub/shared'
import {
  ImportSkillDialog,
  type ImportSkillDialogProps,
  type SkillImportSelection,
} from '../src/client/ImportSkillDialog.tsx'
import { SkillInstallerError } from '../src/client/skillsInstaller.ts'
import type { MarketsKey } from '../src/client/locales.ts'

/** The templates the assertions read, so a placeholder becomes the fact. */
const TEMPLATES: Partial<Record<MarketsKey, string>> = {
  'skills.import.tooLarge': 'The skill package is larger than {limit}',
}

/** The test translate seat. */
const t = (key: MarketsKey, params?: Record<string, string>): string => {
  const template = TEMPLATES[key] ?? key
  if (params === undefined) return template
  return template.replace(/\{(\w+)\}/gu, (_match, name: string) => params[name] ?? `{${name}}`)
}

/** The result a successful local import returns. */
function installed(name = 'demo-skill'): SkillhubLocalImport {
  return {
    name,
    description: 'A demo skill',
    files: [{ path: 'SKILL.md', size: 10 }],
    skill: {
      id: `local--${name}`,
      namespace: 'local',
      slug: name,
      packageKey: '',
      version: '',
      enabled: true,
      directory: `/skills/local--${name}`,
      files: 1,
      bytes: 10,
      installedAt: '2026-01-01T00:00:00.000Z',
    },
  }
}

/** A ZIP file the picker callback would produce. */
function zipFile(name = 'demo-skill.zip', bytes = 8): File {
  return new File([new Uint8Array(bytes)], name, { type: 'application/zip' })
}

/** A folder file with the browser-relative path a directory picker supplies. */
function folderFile(path: string): File {
  const file = new File([path.endsWith('SKILL.md') ? '---\nname: demo-skill\ndescription: d\n---\n' : 'notes'], path.split('/').at(-1) ?? 'file')
  Object.defineProperty(file, 'webkitRelativePath', { value: path })
  return file
}

/** The dialog with the given local import callbacks, everything else inert. */
function view(overrides: Partial<ImportSkillDialogProps> = {}) {
  const props: ImportSkillDialogProps = {
    t,
    onImport: vi.fn(async (selection: SkillImportSelection) => installed(
      selection.kind === 'zip' ? selection.file.name.replace(/\.zip$/u, '') : selection.name,
    )),
    onImported: vi.fn(),
    onClose: vi.fn(),
    ...overrides,
  }
  return { props, ...render(<ImportSkillDialog {...props} />) }
}

/** Pick files through the hidden input the dialog owns. */
function pick(kind: 'folder' | 'zip', files: File[]): void {
  const found = document.body.querySelector(`input[data-import-file="${kind}"]`)
  if (found === null) throw new Error(`the ${kind} input is missing`)
  fireEvent.change(found, { target: { files } })
}

/** The commit control, once a selection is in hand. */
function submit(): void {
  const button = document.body.querySelector('[data-import-submit]')
  if (button === null) throw new Error('the commit control is missing')
  fireEvent.click(button)
}

afterEach(() => { cleanup() })

describe('ImportSkillDialog', () => {
  it('states the file requirements and offers folder and ZIP pickers', () => {
    const { getByText, getByRole } = view()
    expect(getByText('dialog.skill.title')).toBeTruthy()
    expect(getByText('dialog.skill.requirements')).toBeTruthy()
    expect(getByText('dialog.skill.req.zip')).toBeTruthy()
    expect(getByText('dialog.skill.req.md')).toBeTruthy()
    expect(document.body.querySelector('[data-import-dropzone]')).not.toBeNull()
    expect(getByRole('button', { name: 'skills.import.pickZip' })).toBeTruthy()
    // The dropzone picks a folder; the footer link picks a ZIP. Folder picking
    // is the directory input, not a file input that only reads one file.
    expect(document.body.querySelector('input[data-import-file="folder"]')?.hasAttribute('webkitdirectory')).toBe(true)
    expect(document.body.querySelector('input[data-import-file="zip"]')?.getAttribute('accept')).toBe('.zip')
    // Installation is always local now; the old publish-time automatic-install
    // switch has no meaning in this dialog.
    expect(document.body.querySelector('input[type="checkbox"]')).toBeNull()
  })

  it('imports a picked ZIP through the local installer', async () => {
    const { getByText, props } = view()
    const file = zipFile()
    pick('zip', [file])
    await waitFor(() => { expect(getByText(file.name)).toBeTruthy() })
    submit()

    await waitFor(() => { expect(props.onImport).toHaveBeenCalledTimes(1) })
    expect(props.onImport).toHaveBeenCalledWith({ kind: 'zip', file })
    await waitFor(() => {
      expect(props.onImported).toHaveBeenCalledWith(installed('demo-skill'))
    })
  })

  it('imports a picked folder with its folder-relative files', async () => {
    const { getByText, props } = view()
    const skillMd = folderFile('demo-skill/SKILL.md')
    const notes = folderFile('demo-skill/references/notes.md')
    pick('folder', [skillMd, notes])
    await waitFor(() => { expect(getByText('demo-skill')).toBeTruthy() })
    submit()

    await waitFor(() => { expect(props.onImport).toHaveBeenCalledTimes(1) })
    expect(props.onImport).toHaveBeenCalledWith({
      kind: 'folder',
      name: 'demo-skill',
      files: [
        { path: 'demo-skill/SKILL.md', file: skillMd },
        { path: 'demo-skill/references/notes.md', file: notes },
      ],
    })
    await waitFor(() => {
      expect(props.onImported).toHaveBeenCalledWith(installed('demo-skill'))
    })
  })

  it('refuses a file that is not a zip before anything imports', async () => {
    const { getByText, props } = view()
    pick('zip', [new File(['---\nname: d\n---\n'], 'SKILL.md')])
    await waitFor(() => { expect(getByText('skills.import.needZip')).toBeTruthy() })
    expect(props.onImport).not.toHaveBeenCalled()
  })

  it('refuses an oversized archive before anything imports', async () => {
    const { findByText, props } = view()
    // 64 MiB + 1 byte, without materializing the bytes in the JS heap.
    const oversized = zipFile('big.zip')
    Object.defineProperty(oversized, 'size', { value: 64 * 1024 * 1024 + 1 })
    pick('zip', [oversized])
    expect(await findByText('The skill package is larger than 64 MB')).toBeTruthy()
    expect(props.onImport).not.toHaveBeenCalled()
  })

  it('shows the Host refusal and stays open', async () => {
    const onImport = vi.fn(async () => {
      throw new SkillInstallerError('invalid-package', 'SKILL.md needs a kebab-case name')
    })
    const { findByText, props } = view({ onImport })
    pick('zip', [zipFile()])
    submit()

    // A missing or invalid SKILL.md is worded for the local package, and the
    // dialog stays open so the reader can choose another file.
    expect(await findByText('skills.import.invalid')).toBeTruthy()
    expect(props.onImported).not.toHaveBeenCalled()
    expect(document.body.querySelector('[data-import-submit]')).not.toBeNull()
  })

  it('shows a request-level Host refusal verbatim instead of blaming SKILL.md', async () => {
    const onImport = vi.fn(async () => {
      throw new SkillInstallerError('invalid-request', 'archive is required')
    })
    const { findByText, props } = view({ onImport })
    pick('folder', [folderFile('demo-skill/SKILL.md')])
    submit()

    // An old Host that predates folder import refuses the request itself; its
    // message must survive so the mismatch is visible, not read as a bad skill.
    expect(await findByText('archive is required')).toBeTruthy()
    expect(document.body.querySelector('[data-import-error]')?.textContent)
      .toBe('archive is required')
    expect(props.onImported).not.toHaveBeenCalled()
  })

  it('words an unreachable local installer and shows an uncoded failure verbatim', async () => {
    const unreachable = vi.fn(async () => {
      throw new SkillInstallerError('unreachable', 'fetch failed')
    })
    const first = view({ onImport: unreachable })
    pick('zip', [zipFile()])
    submit()
    expect(await first.findByText('skills.import.unreachable')).toBeTruthy()
    first.unmount()
    cleanup()

    const failed = vi.fn(async () => { throw new Error('the skill root is not writable') })
    const second = view({ onImport: failed })
    pick('zip', [zipFile()])
    submit()
    expect(await second.findByText('the skill root is not writable')).toBeTruthy()
    expect(second.props.onImported).not.toHaveBeenCalled()
  })

  it('reports a drop that is not one folder or one ZIP', async () => {
    const { findByText, props } = view()
    const dropzone = document.body.querySelector('[data-import-dropzone]') as HTMLElement
    fireEvent.drop(dropzone, {
      dataTransfer: { items: [], files: [zipFile('one.zip'), zipFile('two.zip')] },
    })
    expect(await findByText('skills.import.dropHint')).toBeTruthy()
    expect(props.onImport).not.toHaveBeenCalled()
  })

  it('imports a dropped folder by reading its directory entries', async () => {
    const { findByText, props } = view()
    const skill = folderFile('SKILL.md')
    const fileEntry = {
      isDirectory: false,
      isFile: true,
      name: 'SKILL.md',
      file: (resolve: (file: File) => void) => { resolve(skill) },
    }
    let drained = false
    const directoryEntry = {
      isDirectory: true,
      isFile: false,
      name: 'demo-skill',
      createReader: () => ({
        readEntries: (resolve: (entries: unknown[]) => void) => {
          if (drained) resolve([])
          else {
            drained = true
            resolve([fileEntry])
          }
        },
      }),
    }
    const dropzone = document.body.querySelector('[data-import-dropzone]') as HTMLElement
    fireEvent.drop(dropzone, {
      dataTransfer: {
        items: [{ kind: 'file', webkitGetAsEntry: () => directoryEntry }],
        files: [],
      },
    })
    expect(await findByText('demo-skill')).toBeTruthy()
    submit()

    await waitFor(() => { expect(props.onImport).toHaveBeenCalledTimes(1) })
    expect(props.onImport).toHaveBeenCalledWith({
      kind: 'folder',
      name: 'demo-skill',
      files: [{ path: 'SKILL.md', file: skill }],
    })
  })
})
