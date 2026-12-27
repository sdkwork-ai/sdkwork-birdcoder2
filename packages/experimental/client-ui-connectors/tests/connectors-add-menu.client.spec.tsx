// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { ConnectorsAddMenu, type ConnectorsAddMenuProps } from '../src/client/ConnectorsAddMenu.tsx'

afterEach(cleanup)

function renderMenu() {
  const openAdd = vi.fn()
  const openImport = vi.fn()
  const props = {
    label: 'Add connector',
    addLabel: 'Add MCP server',
    importLabel: 'Import MCP servers',
    openAdd,
    openImport,
  } as ConnectorsAddMenuProps
  const view = render(<ConnectorsAddMenu {...props} />)
  return { view, openAdd, openImport, props }
}

it('opens the add menu on hover and runs the add action from its first row', () => {
  const { openAdd, openImport, props } = renderMenu()
  const trigger = screen.getByRole('button', { name: props.label })
  expect(screen.queryByRole('menu')).toBeNull()
  fireEvent.pointerEnter(trigger)
  expect(screen.getByRole('menu')).not.toBeNull()
  fireEvent.click(screen.getByRole('menuitem', { name: props.addLabel }))
  expect(openAdd).toHaveBeenCalledOnce()
  expect(openImport).not.toHaveBeenCalled()
  expect(screen.queryByRole('menu')).toBeNull()
})

it('opens on click and runs the import action from its second row', () => {
  const { openAdd, openImport, props } = renderMenu()
  fireEvent.click(screen.getByRole('button', { name: props.label }))
  fireEvent.click(screen.getByRole('menuitem', { name: props.importLabel }))
  expect(openImport).toHaveBeenCalledOnce()
  expect(openAdd).not.toHaveBeenCalled()
})
