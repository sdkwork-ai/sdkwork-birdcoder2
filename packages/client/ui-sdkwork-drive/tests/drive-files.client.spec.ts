import { afterEach, describe, expect, it, vi } from 'vitest'
import type { DriveNode, DriveSpace } from '@sdkwork/drive-app-sdk'
import {
  createDriveFileCatalog,
  type DriveFileCatalogClient,
} from '../src/client/driveFiles.ts'

function fileNode(overrides: Partial<DriveNode> & { id: string; nodeName: string }): DriveNode {
  return {
    spaceId: 'space-1',
    nodeType: 'file',
    lifecycleStatus: 'active',
    version: '1',
    spaceType: 'personal',
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
    ...overrides,
  }
}

function space(id: string, displayName: string): DriveSpace {
  return {
    id,
    ownerSubjectType: 'tenant',
    ownerSubjectId: 'tenant-1',
    displayName,
    spaceType: 'personal',
    lifecycleStatus: 'active',
    version: '1',
  }
}

function client(pages: readonly DriveNode[][] = [], spaces: readonly DriveSpace[] = []) {
  const search = vi.fn(async (_params: unknown, _options?: unknown) => {
    const index = search.mock.calls.length - 1
    return {
      items: pages[index] ?? [],
      pageInfo: index + 1 < pages.length ? { hasMore: true, nextCursor: `cursor-${index + 2}` } : {},
    }
  })
  const listSpaces = vi.fn(async () => ({ items: spaces }))
  const retrieve = vi.fn(async () => fileNode({ id: 'node-1', nodeName: 'Report.pdf', contentType: 'application/pdf' }))
  const retrieveDownload = vi.fn(async () => ({
    downloadUrl: 'https://files.example/fallback',
    signedSourceUrl: 'https://files.example/signed',
  }))
  const value: DriveFileCatalogClient = {
    drive: {
      search: { list: search },
      spaces: { list: listSpaces },
      nodes: { retrieve, downloadUrls: { retrieve: retrieveDownload } },
    },
  }
  return { value, search, listSpaces, retrieve, retrieveDownload }
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('Drive file catalog', () => {
  it('lists only active ready files across pages, deduplicated and grouped by space name', async () => {
    const fake = client([
      [
        fileNode({ id: 'n1', nodeName: 'Report.pdf', contentType: 'application/pdf', contentLength: '42' }),
        fileNode({ id: 'n1', nodeName: 'Duplicate.pdf' }),
        fileNode({ id: 'n2', nodeName: 'Draft.md', contentState: 'uploading' }),
        fileNode({ id: 'n3', nodeName: 'Folder', nodeType: 'folder' }),
        fileNode({ id: 'n4', nodeName: 'Trash.txt', lifecycleStatus: 'trashed' }),
        fileNode({ id: 'n5', nodeName: '   ', spaceId: 'space-2' }),
      ],
      [fileNode({ id: 'n6', nodeName: 'Notes.txt', spaceId: 'space-2', contentType: 'text/plain' })],
    ], [space('space-1', 'Team Drive'), space('space-2', 'Personal')])
    const catalog = createDriveFileCatalog({ client: () => fake.value })
    const signal = new AbortController().signal

    await expect(catalog.list(signal)).resolves.toEqual([
      {
        id: 'n1',
        name: 'Report.pdf',
        spaceId: 'space-1',
        spaceName: 'Team Drive',
        contentType: 'application/pdf',
        contentLength: '42',
        spaceType: 'personal',
        updatedAt: '2026-01-01T00:00:00Z',
      },
      {
        id: 'n6',
        name: 'Notes.txt',
        spaceId: 'space-2',
        spaceName: 'Personal',
        contentType: 'text/plain',
        spaceType: 'personal',
        updatedAt: '2026-01-01T00:00:00Z',
      },
    ])
    expect(fake.search).toHaveBeenNthCalledWith(1, { q: '', pageSize: '200' }, { signal })
    expect(fake.search).toHaveBeenNthCalledWith(2, { q: '', pageSize: '200', cursor: 'cursor-2' }, { signal })
    expect(fake.listSpaces).toHaveBeenCalledWith({ pageSize: 100 }, { signal })
  })

  it('downloads a node through its signed URL as a browser File', async () => {
    const fake = client()
    const fetchMock = vi.fn(async () => new Response(new Blob(['report body'], { type: 'application/octet-stream' }), { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)
    const catalog = createDriveFileCatalog({ client: () => fake.value })
    const signal = new AbortController().signal

    const file = await catalog.download('node-1', signal)

    expect(fake.retrieve).toHaveBeenCalledWith('node-1', { signal })
    expect(fake.retrieveDownload).toHaveBeenCalledWith('node-1', undefined, { signal })
    expect(fetchMock).toHaveBeenCalledWith('https://files.example/signed', { method: 'GET', signal })
    expect(file.name).toBe('Report.pdf')
    expect(file.type).toBe('application/pdf')
    await expect(file.text()).resolves.toBe('report body')
  })

  it('fails a download on an unsuccessful byte response', async () => {
    const fake = client()
    vi.stubGlobal('fetch', vi.fn(async () => new Response('missing', { status: 404 })))
    const catalog = createDriveFileCatalog({ client: () => fake.value })

    await expect(catalog.download('node-1')).rejects.toThrow('status 404')
  })

  it('rejects without starting the listing when already aborted', async () => {
    const fake = client()
    const catalog = createDriveFileCatalog({ client: () => fake.value })
    const controller = new AbortController()
    controller.abort()

    await expect(catalog.list(controller.signal)).rejects.toThrow()
    expect(fake.search).not.toHaveBeenCalled()
    expect(fake.listSpaces).not.toHaveBeenCalled()
  })
})
