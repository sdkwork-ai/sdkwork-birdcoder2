// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { bindSnapshotSelector } from '@deepseek-ai/dsh-client-ui-renderer/client'
import { createSummonToastSource, SummonToast, type SummonToastProps } from '../src/client/SummonToast.tsx'

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

/** Mount the overlay entry over one source. */
function mount(source: ReturnType<typeof createSummonToastSource>) {
  const props = {
    useToast: bindSnapshotSelector(source.hooks.toast),
    dismiss: source.dismiss,
  } as SummonToastProps
  return render(<SummonToast {...props} />)
}

describe('SummonToast', () => {
  it('shows the failure reason and sequences repeated reports', () => {
    const source = createSummonToastSource()
    mount(source)
    expect(screen.queryByRole('alert')).toBeNull()

    act(() => { source.report('无法把专家团“产品方案评审团”绑定到当前会话：refused') })
    expect(screen.getByRole('alert').textContent)
      .toContain('无法把专家团“产品方案评审团”绑定到当前会话：refused')
    expect(source.hooks.toast.getSnapshot()).toEqual({
      message: '无法把专家团“产品方案评审团”绑定到当前会话：refused',
      seq: 1,
    })

    act(() => { source.report('第二次失败') })
    expect(source.hooks.toast.getSnapshot()).toEqual({ message: '第二次失败', seq: 2 })
  })

  it('dismisses itself after the toast lifetime', () => {
    vi.useFakeTimers()
    const source = createSummonToastSource()
    mount(source)
    act(() => { source.report('无法打开召唤会话：connect failed') })
    expect(screen.getByRole('alert').textContent).toContain('connect failed')

    act(() => { vi.runAllTimers() })
    expect(source.hooks.toast.getSnapshot()).toBeNull()
    expect(screen.queryByRole('alert')).toBeNull()
  })
})
