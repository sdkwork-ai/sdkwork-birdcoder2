/**
 * Professional-chrome contracts of the Sidebar Browser: address resolution
 * (address vs web search), the bookmark and history lists, the visit recorder,
 * and the zoom ladder. These are pure functions, so the spec asserts policy
 * without a carrier.
 */
import { describe, expect, it } from 'vitest'
import {
  parseBrowserAddress, resolveBrowserAddress, searchEngineOf, DEFAULT_SEARCH_ENGINE,
} from '../src/client/browser/url.ts'
import {
  addBookmark, bookmarkKeyOf, hasBookmark, matchBookmarks, MAX_BOOKMARKS, removeBookmark,
} from '../src/client/browser/bookmarks.ts'
import {
  forgetVisit, matchHistory, MAX_HISTORY, recordVisit, rememberFavicon, suggestFromHistory,
} from '../src/client/browser/history.ts'
import { rememberSuggestion, MAX_ADDRESS_SUGGESTIONS } from '../src/client/browser/BrowserPersistence.ts'
import { readSearchEnginePreference, SEARCH_ENGINE_STORAGE_KEY, writeSearchEnginePreference } from '../src/client/preferences.ts'

const APP = 'https://dsh.example'
const NOW = 1_700_000_000_000

/** A tiny in-memory Storage for preference tests. */
function memoryStorage(seed: Readonly<Record<string, string>> = {}): Storage {
  const data = new Map(Object.entries(seed))
  return {
    get length() { return data.size },
    clear: () => { data.clear() },
    getItem: key => data.get(key) ?? null,
    key: index => [...data.keys()][index] ?? null,
    removeItem: (key) => { data.delete(key) },
    setItem: (key, value) => { data.set(key, value) },
  } as Storage
}

describe('address resolution', () => {
  it('treats a bare word as a web search and a host as an address', () => {
    expect(parseBrowserAddress('react hooks', APP)).toEqual({ ok: false, reason: 'invalid' })
    expect(parseBrowserAddress('example.com/path', APP)).toMatchObject({ ok: true })
    const search = resolveBrowserAddress('react hooks', DEFAULT_SEARCH_ENGINE, APP)
    expect(search).toEqual({ kind: 'search', url: 'https://duckduckgo.com/?q=react%20hooks' })
    expect(resolveBrowserAddress('example.com/path', DEFAULT_SEARCH_ENGINE, APP))
      .toMatchObject({ kind: 'url', target: { url: 'https://example.com/path' } })
  })

  it('keeps privileged schemes refused instead of searching for them', () => {
    expect(resolveBrowserAddress('javascript:alert(1)', DEFAULT_SEARCH_ENGINE, APP))
      .toEqual({ kind: 'failure', reason: 'protocol' })
    expect(resolveBrowserAddress('file:///etc/passwd', DEFAULT_SEARCH_ENGINE, APP))
      .toEqual({ kind: 'failure', reason: 'protocol' })
    expect(resolveBrowserAddress('   ', DEFAULT_SEARCH_ENGINE, APP))
      .toEqual({ kind: 'failure', reason: 'empty' })
    expect(resolveBrowserAddress('https://user:secret@example.com', DEFAULT_SEARCH_ENGINE, APP))
      .toEqual({ kind: 'failure', reason: 'credentials' })
  })

  it('uses the reader-chosen engine for searches', () => {
    const engine = searchEngineOf('baidu')
    expect(resolveBrowserAddress('深度求索', engine, APP)).toEqual({
      kind: 'search', url: 'https://www.baidu.com/s?wd=%E6%B7%B1%E5%BA%A6%E6%B1%82%E7%B4%A2',
    })
    expect(searchEngineOf('unknown-engine')).toBe(DEFAULT_SEARCH_ENGINE)
  })

  it('reads loopback and IPv6 hosts as addresses without a space or dot', () => {
    expect(parseBrowserAddress('localhost:5173', APP)).toMatchObject({ ok: true })
    expect(parseBrowserAddress('[::1]:8080', APP)).toMatchObject({ ok: true })
    expect(parseBrowserAddress('127.0.0.1:9000', APP)).toMatchObject({ ok: true })
  })
})

describe('bookmarks', () => {
  it('saves, dedupes by fragment-free identity, and removes', () => {
    let list = addBookmark([], 'https://example.com/a#top', 'Example', NOW)
    expect(list).toHaveLength(1)
    expect(list[0]).toMatchObject({ url: 'https://example.com/a', title: 'Example' })
    list = addBookmark(list, 'https://example.com/a#other', 'Renamed', NOW + 1)
    expect(list).toHaveLength(1)
    expect(list[0]?.title).toBe('Renamed')
    expect(hasBookmark(list, 'https://example.com/a#x')).toBe(true)
    expect(hasBookmark(list, undefined)).toBe(false)
    expect(removeBookmark(list, 'https://example.com/a')).toEqual([])
  })

  it('bounds the list and searches on title, address, and folder', () => {
    let list = addBookmark([], 'https://example.com/first', 'First', NOW)
    for (let index = 0; index < MAX_BOOKMARKS + 5; index++) {
      list = addBookmark(list, `https://example.com/${String(index)}`, `Page ${String(index)}`, NOW + index)
    }
    expect(list).toHaveLength(MAX_BOOKMARKS)
    expect(list[0]?.title).toBe(`Page ${String(MAX_BOOKMARKS + 4)}`)
    expect(matchBookmarks(list, 'page 7').length).toBeGreaterThanOrEqual(1)
    expect(matchBookmarks(list, 'example.com/12').length).toBeGreaterThanOrEqual(1)
    expect(matchBookmarks(list, '')).toHaveLength(MAX_BOOKMARKS)
  })

  it('keeps an unusable address verbatim rather than throwing', () => {
    expect(bookmarkKeyOf('not a url')).toBe('not a url')
  })
})

describe('visit history', () => {
  it('records repeats as one row with a visit count', () => {
    let list = recordVisit([], 'https://example.com/a#one', 'First title', NOW)
    list = recordVisit(list, 'https://example.com/a', 'Second title', NOW + 1)
    expect(list).toHaveLength(1)
    expect(list[0]).toMatchObject({ url: 'https://example.com/a', title: 'Second title', visits: 2 })
  })

  it('ignores addresses a browser does not record', () => {
    const list = recordVisit([], 'javascript:alert(1)', 'no', NOW)
    expect(list).toEqual([])
  })

  it('drops expired rows, bounds the list, and forgets one page', () => {
    const stale = NOW - 40 * 24 * 60 * 60 * 1000
    let list = recordVisit([], 'https://old.example/', 'Old', stale)
    list = recordVisit(list, 'https://new.example/', 'New', NOW)
    expect(list.map(entry => entry.url)).toEqual(['https://new.example/'])
    for (let index = 0; index < MAX_HISTORY + 5; index++) {
      list = recordVisit(list, `https://example.com/${String(index)}`, `Page ${String(index)}`, NOW + index)
    }
    expect(list).toHaveLength(MAX_HISTORY)
    const forgotten = forgetVisit(list, 'https://example.com/3')
    expect(forgotten.some(entry => entry.url === 'https://example.com/3')).toBe(false)
  })

  it('ranks suggestions by prefix, then substring, then recency', () => {
    const rows = recordVisit(recordVisit([], 'https://docs.example/guide', 'Docs guide', NOW), 'https://example.com/docs', 'Example docs', NOW + 1)
    expect(suggestFromHistory(rows, 'docs.example')[0]?.url).toBe('https://docs.example/guide')
    expect(suggestFromHistory(rows, 'docs')).toHaveLength(2)
    expect(suggestFromHistory(rows, 'nothing')).toEqual([])
    expect(matchHistory(rows, 'GUIDE')).toHaveLength(1)
  })

  it('carries a site icon on the visit row and keeps it across re-visits', () => {
    const icon = 'https://example.com/icon.png'
    let list = recordVisit([], 'https://example.com/a', 'A', NOW, icon)
    expect(list[0]?.favicon).toBe(icon)
    // A later visit that publishes no icon keeps the one already known.
    list = recordVisit(list, 'https://example.com/a', 'A again', NOW + 1)
    expect(list[0]?.favicon).toBe(icon)
    expect(list[0]?.visits).toBe(2)
  })

  it('attaches a late icon to the recorded page only, and never re-renders unchanged rows', () => {
    const list = recordVisit(recordVisit([], 'https://example.com/a', 'A', NOW), 'https://example.com/b', 'B', NOW + 1)
    const updated = rememberFavicon(list, 'https://example.com/a#fragment', 'https://example.com/a.png')
    expect(updated.find(entry => entry.url === 'https://example.com/a')?.favicon).toBe('https://example.com/a.png')
    expect(updated.find(entry => entry.url === 'https://example.com/b')?.favicon).toBeUndefined()
    // The same icon again leaves the list reference untouched, so the chrome
    // does not re-render for every carrier repeat.
    expect(rememberFavicon(updated, 'https://example.com/a', 'https://example.com/a.png')).toBe(updated)
  })
})

describe('address-bar suggestion history', () => {
  it('keeps the most recent values, newest first and deduped', () => {
    let list = rememberSuggestion(undefined, 'example.com')
    list = rememberSuggestion(list, 'other.example')
    list = rememberSuggestion(list, 'example.com')
    expect(list).toEqual(['example.com', 'other.example'])
    const many = Array.from({ length: MAX_ADDRESS_SUGGESTIONS + 3 }, (_value, index) => `v${String(index)}`)
      .reduce<readonly string[]>((all, value) => rememberSuggestion(all, value), [])
    expect(many).toHaveLength(MAX_ADDRESS_SUGGESTIONS)
    expect(rememberSuggestion(list, '   ')).toEqual(list)
  })
})

describe('search engine preference', () => {
  it('round-trips the choice through storage and defaults on bad input', () => {
    const storage = memoryStorage()
    expect(readSearchEnginePreference(storage)).toBe(DEFAULT_SEARCH_ENGINE)
    expect(writeSearchEnginePreference(storage, 'bing')).toMatchObject({ id: 'bing' })
    expect(storage.getItem(SEARCH_ENGINE_STORAGE_KEY)).toBe('bing')
    expect(readSearchEnginePreference(storage).id).toBe('bing')
    expect(writeSearchEnginePreference(storage, 'gone').id).toBe(DEFAULT_SEARCH_ENGINE.id)
    expect(readSearchEnginePreference(undefined)).toBe(DEFAULT_SEARCH_ENGINE)
  })
})
