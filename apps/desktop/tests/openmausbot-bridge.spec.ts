/**
 * The Bot panel's IPC decoding: the page hands over a rectangle and, when it has
 * just established a session, that session's token. Both cross a trust boundary,
 * so each payload is decoded to exactly the shape this shell can use.
 */
import { describe, expect, it } from 'vitest'
import { readSessionToken, viewBounds } from '../src/openmausbot/bridge.ts'

describe('readSessionToken', () => {
  it('accepts one bounded line and trims the edge whitespace', () => {
    expect(readSessionToken('  header.payload.signature ')).toBe('header.payload.signature')
    expect(readSessionToken('a'.repeat(8192))).toBe('a'.repeat(8192))
  })

  it('ignores everything a token cannot be', () => {
    expect(readSessionToken(undefined)).toBeUndefined()
    expect(readSessionToken(null)).toBeUndefined()
    expect(readSessionToken(42)).toBeUndefined()
    expect(readSessionToken('')).toBeUndefined()
    expect(readSessionToken('   ')).toBeUndefined()
    expect(readSessionToken('a'.repeat(8193))).toBeUndefined()
    // A newline or a NUL would break the header the shell writes it into.
    expect(readSessionToken('token\nInjected: 1')).toBeUndefined()
    expect(readSessionToken('token\u0000x')).toBeUndefined()
  })
})

describe('viewBounds', () => {
  it('rounds a reported rectangle to integers', () => {
    expect(viewBounds({ x: 56.4, y: 40.6, width: 1224.5, height: 782.2 }))
      .toEqual({ x: 56, y: 41, width: 1225, height: 782 })
  })

  it('rejects a rectangle it cannot place', () => {
    expect(() => viewBounds(undefined)).toThrow('Invalid Bot panel bounds')
    expect(() => viewBounds({ x: -1, y: 0, width: 10, height: 10 })).toThrow('Invalid Bot panel bounds')
    expect(() => viewBounds({ x: 0, y: 0, width: Number.POSITIVE_INFINITY, height: 10 }))
      .toThrow('Invalid Bot panel bounds')
    expect(() => viewBounds({ x: 0, y: 0, width: 200_000, height: 10 })).toThrow('Invalid Bot panel bounds')
  })
})
