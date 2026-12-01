import { expect, it } from 'vitest'
import { apply } from '../src/index.ts'

it('keeps the Browser Host Loader entry inert', () => {
  // The Host half only registers routes when the fiber runs; importing it must
  // not touch the network or spawn a browser.
  expect(apply).toBeTypeOf('function')
})
