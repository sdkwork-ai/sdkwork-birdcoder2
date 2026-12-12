/** The quit path must stop the shared Computer Use service before setup replaces the payload directory. */

import { EventEmitter } from 'node:events'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const { spawnMock, existsMock } = vi.hoisted(() => ({ spawnMock: vi.fn(), existsMock: vi.fn() }))
vi.mock('node:child_process', () => ({ spawn: spawnMock }))
vi.mock('node:fs', () => ({ existsSync: existsMock }))

import { computerUseHelperPath, stopComputerUseService } from '../src/computer-use-service.ts'

interface FakeChild extends EventEmitter {
  kill: ReturnType<typeof vi.fn>
}

function fakeChild(): FakeChild {
  const child = new EventEmitter() as FakeChild
  child.kill = vi.fn()
  return child
}

beforeEach(() => {
  spawnMock.mockReset()
  existsMock.mockReset()
})

afterEach(() => {
  vi.useRealTimers()
})

it('resolves the bundled helper under the unpacked payload', () => {
  expect(computerUseHelperPath('/app/resources/app.asar.unpacked', 'arm64'))
    .toBe(join('/app/resources/app.asar.unpacked', 'dsh', 'node_modules', '@deepseek-ai', 'dsh-cua-windows',
      'native', 'bin', 'win-arm64', 'dsh-cua-windows.exe'))
})

it.skipIf(process.platform !== 'win32')('asks the installed helper to stop the shared service', async () => {
  existsMock.mockReturnValue(true)
  const child = fakeChild()
  spawnMock.mockReturnValue(child)
  const stopping = stopComputerUseService('/app/resources/app.asar.unpacked', 'x64')
  child.emit('exit', 0)
  await expect(stopping).resolves.toBe(true)
  expect(spawnMock).toHaveBeenCalledWith(
    computerUseHelperPath('/app/resources/app.asar.unpacked', 'x64'),
    ['--stop-shared-server', '--connect-timeout-ms', '5000'],
    expect.objectContaining({ stdio: 'ignore', windowsHide: true }),
  )
})

it.skipIf(process.platform !== 'win32')('reports nothing to stop when the payload has no helper', async () => {
  existsMock.mockReturnValue(false)
  await expect(stopComputerUseService('/missing', 'x64')).resolves.toBe(false)
  expect(spawnMock).not.toHaveBeenCalled()
})

it.skipIf(process.platform !== 'win32')('treats a failed stop as a cleanup that quit must not wait on', async () => {
  existsMock.mockReturnValue(true)
  const child = fakeChild()
  spawnMock.mockReturnValue(child)
  const stopping = stopComputerUseService('/app/resources/app.asar.unpacked', 'x64')
  child.emit('exit', 1)
  await expect(stopping).resolves.toBe(false)
})

it.skipIf(process.platform !== 'win32')('kills a helper that never reports its exit', async () => {
  vi.useFakeTimers()
  existsMock.mockReturnValue(true)
  const child = fakeChild()
  spawnMock.mockReturnValue(child)
  const stopping = stopComputerUseService('/app/resources/app.asar.unpacked', 'x64')
  await vi.advanceTimersByTimeAsync(10_000)
  await expect(stopping).resolves.toBe(false)
  expect(child.kill).toHaveBeenCalled()
})
