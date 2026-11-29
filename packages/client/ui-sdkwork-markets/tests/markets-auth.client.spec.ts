// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { hasUserBearer, isAuthRequiredFailure } from '../src/client/marketsAuth.ts'

describe('isAuthRequiredFailure', () => {
  it('recognizes the gateway credential rejection', () => {
    // The exact problem message the SDKWork gateway returns for an app-api call
    // that carries an Access-Token but no user bearer.
    expect(isAuthRequiredFailure(new Error(
      'app-api and backend-api requests require Authorization: Bearer <auth_token>',
    ))).toBe(true)
    expect(isAuthRequiredFailure({ message: 'app-api and backend-api requests require Authorization: Bearer <auth_token>' })).toBe(true)
  })

  it('recognizes a 401 regardless of the message', () => {
    expect(isAuthRequiredFailure({ status: 401 })).toBe(true)
    expect(isAuthRequiredFailure(Object.assign(new Error('nope'), { status: 401 }))).toBe(true)
    expect(isAuthRequiredFailure({ response: { status: 401 } })).toBe(true)
  })

  it('recognizes the machine codes the client wraps around it', () => {
    expect(isAuthRequiredFailure({ message: 'request failed', code: 'missing-auth-token' })).toBe(true)
    expect(isAuthRequiredFailure(new Error('UNAUTHORIZED'))).toBe(true)
  })

  it('leaves ordinary failures alone', () => {
    expect(isAuthRequiredFailure(new Error('network down'))).toBe(false)
    expect(isAuthRequiredFailure({ status: 500, message: 'gateway exploded' })).toBe(false)
    expect(isAuthRequiredFailure({ status: 404 })).toBe(false)
    expect(isAuthRequiredFailure(undefined)).toBe(false)
    expect(isAuthRequiredFailure(null)).toBe(false)
    expect(isAuthRequiredFailure('')).toBe(false)
    expect(isAuthRequiredFailure(42)).toBe(false)
  })
})

describe('hasUserBearer', () => {
  it('requires an IAM auth or access token', () => {
    expect(hasUserBearer({ authToken: 'auth' })).toBe(true)
    expect(hasUserBearer({ accessToken: 'access' })).toBe(true)
    expect(hasUserBearer({ authToken: '  ' })).toBe(false)
    expect(hasUserBearer({})).toBe(false)
    expect(hasUserBearer(null)).toBe(false)
    expect(hasUserBearer(undefined)).toBe(false)
  })
})
