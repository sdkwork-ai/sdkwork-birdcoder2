// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react'
import { ImportSkillDialog } from '../src/client/ImportSkillDialog.tsx'
import { SkillUploadError } from '../src/client/skillUpload.ts'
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

/** A file the picker callback would produce. */
function zipFile(name = 'demo-skill.zip', bytes = 8): File {
  const file = new File([new Uint8Array(bytes)], name, { type: 'application/zip' })
  return file
}

/** The dialog with the given publish/install callbacks, everything else inert. */
function view(overrides: Partial<Parameters<typeof ImportSkillDialog>[0]> = {}) {
  const props = {
    t,
    onUpload: vi.fn(async () => ({
      package: { id: '201', packageKey: 'skillhub.demo/demo-skill', displayName: 'Demo skill' },
      artifact: { id: '301', versionLabel: '1.0.0' },
    })),
    onInstallLocal: vi.fn(async () => true),
    onImported: vi.fn(),
    onClose: vi.fn(),
    ...overrides,
  }
  return { props, ...render(<ImportSkillDialog {...props} />) }
}

/** Pick one file through the hidden input the dialog owns. */
function pick(file: File): void {
  const found = document.body.querySelector('input[type="file"]')
  if (found === null) throw new Error('the package input is missing')
  fireEvent.change(found, { target: { files: [file] } })
}

afterEach(() => { cleanup() })

describe('ImportSkillDialog', () => {
  it('states the file requirements and offers the ZIP picker', () => {
    const { getByText, getByRole } = view()
    expect(getByText('dialog.skill.title')).toBeTruthy()
    expect(getByText('dialog.skill.requirements')).toBeTruthy()
    expect(getByText('dialog.skill.req.zip')).toBeTruthy()
    expect(getByText('dialog.skill.req.md')).toBeTruthy()
    expect(document.body.querySelector('[data-import-dropzone]')).not.toBeNull()
    expect(getByRole('button', { name: 'skills.import.pickZip' })).toBeTruthy()
  })

  it('refuses a file that is not a zip before anything uploads', async () => {
    const { getByText, props } = view()
    pick(new File(['---\nname: d\n---\n'], 'SKILL.md'))
    await waitFor(() => { expect(getByText('skills.import.needZip')).toBeTruthy() })
    expect(props.onUpload).not.toHaveBeenCalled()
  })

  it('refuses an oversized archive before anything uploads', async () => {
    const { findByText, props } = view()
    // 10 MiB + 1 byte, without materializing the bytes in the JS heap.
    const oversized = zipFile('big.zip')
    Object.defineProperty(oversized, 'size', { value: 10 * 1024 * 1024 + 1 })
    pick(oversized)
    expect(await findByText('The skill package is larger than 10 MB')).toBeTruthy()
    expect(props.onUpload).not.toHaveBeenCalled()
  })

  it('publishes the picked archive and installs it when the switch is on', async () => {
    const onInstallLocal = vi.fn(async () => true)
    const { getByRole, props } = view({ onInstallLocal })
    const submit = () => getByRole('button', { name: 'dialog.skill.submit' })
    pick(zipFile())
    fireEvent.click(submit())

    await waitFor(() => { expect(props.onUpload).toHaveBeenCalledTimes(1) })
    await waitFor(() => {
      expect(props.onImported).toHaveBeenCalledWith({
        packageKey: 'skillhub.demo/demo-skill',
        displayName: 'Demo skill',
        installed: true,
      })
    })
    // The switch defaults on, so the same archive is installed from disk after
    // the publish commits — the package key names a cloud package the local
    // installer cannot fetch.
    expect(onInstallLocal).toHaveBeenCalledTimes(1)
    expect(onInstallLocal.mock.calls[0]?.[0]).toBeInstanceOf(File)
  })

  it('publishes without installing when the switch is turned off', async () => {
    const { getByRole, getByLabelText, props } = view()
    const submit = () => getByRole('button', { name: 'dialog.skill.submit' })
    pick(zipFile())
    fireEvent.click(getByLabelText('skills.import.autoInstall'))
    fireEvent.click(submit())

    await waitFor(() => { expect(props.onUpload).toHaveBeenCalledTimes(1) })
    await waitFor(() => {
      expect(props.onImported).toHaveBeenCalledWith(expect.objectContaining({ installed: false }))
    })
    expect(props.onInstallLocal).not.toHaveBeenCalled()
  })

  it('keeps the upload a success when the follow-up install fails', async () => {
    const onInstallLocal = vi.fn(async () => false)
    const { getByRole, props } = view({ onInstallLocal })
    const submit = () => getByRole('button', { name: 'dialog.skill.submit' })
    pick(zipFile())
    fireEvent.click(submit())

    // The publish committed; a failed install must not read as a failed upload.
    await waitFor(() => {
      expect(props.onImported).toHaveBeenCalledWith(expect.objectContaining({ installed: false }))
    })
  })

  it('shows the gateway reason for a refused archive and stays open', async () => {
    // The gateway's own coded refusal: 40001 is "not a usable skill package".
    const onUpload = vi.fn(async () => { throw new SkillUploadError('40001', 'archive does not contain SKILL.md') })
    const { getByRole, findByText, props } = view({ onUpload })
    const submit = () => getByRole('button', { name: 'dialog.skill.submit' })
    pick(zipFile())
    fireEvent.click(submit())

    // 40001 is worded by the dialog, because the fix is the file.
    expect(await findByText('skills.import.invalid')).toBeTruthy()
    expect(props.onImported).not.toHaveBeenCalled()
  })

  it('words the gateway codes whose fix is the archive or the name', async () => {
    const cases: ReadonlyArray<[code: string, text: string]> = [
      // Over the archive budget, and a skill key that already exists.
      ['40003', 'skills.import.badArchive'],
      ['40901', 'skills.import.conflict'],
    ]
    for (const [code, text] of cases) {
      const onUpload = vi.fn(async () => { throw new SkillUploadError(code, `gateway ${code}`) })
      const { findByText, unmount } = view({ onUpload })
      pick(zipFile())
      const submit = document.body.querySelector('[data-import-submit]')
      if (submit === null) throw new Error('the commit control is missing')
      fireEvent.click(submit)
      expect(await findByText(text)).toBeTruthy()
      unmount()
      cleanup()
    }
  })

  it('shows an uncoded refusal with the gateway sentence', async () => {
    const onUpload = vi.fn(async () => { throw new SkillUploadError('50001', 'the archive store is unavailable') })
    const { findByText, props } = view({ onUpload })
    pick(zipFile())
    const submit = document.body.querySelector('[data-import-submit]')
    if (submit === null) throw new Error('the commit control is missing')
    fireEvent.click(submit)
    expect(await findByText('the archive store is unavailable')).toBeTruthy()
    expect(props.onImported).not.toHaveBeenCalled()
  })

  it('says a deployment that serves no publish route cannot upload', () => {
    const { getByText } = view({ onUpload: undefined })
    expect(getByText('skills.import.unavailable')).toBeTruthy()
    const dropzone = document.body.querySelector('[data-import-dropzone]') as HTMLElement
    expect(dropzone.getAttribute('aria-disabled')).toBe('true')
  })
})
