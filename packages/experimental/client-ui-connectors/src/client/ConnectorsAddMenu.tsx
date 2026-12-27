/**
 * The Connectors tab's add dropdown: a trigger that opens a two-row menu for adding a custom MCP server or importing
 * servers from other tools. The actions call the same creation and import dialogs the Connectors package owns.
 *
 * FORK DIVERGENCE: the SDKWork market's Connectors header renders this control through the `connectors.add` seat, so
 * the top add button offers both MCP server flows rather than only the embedded SDKWork panel's add dialog.
 */
import { useCallback, useState, type ReactNode } from 'react'
import {
  IconChevronDownOutlineRegular, IconPlusOutlineRegular, IconUploadOutlineRegular, Menu,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { InjectFace, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import css from './ConnectorsAddMenu.module.css'

/** Dialog openers the Connectors package supplies to the market header. */
export interface ConnectorsAddFace {
  /** Open the add-MCP-server dialog. */
  openAdd: () => void
  /** Open the import-MCP-servers dialog. */
  openImport: () => void
}

/** Props derived from the `connectors.add` slot and its injected openers. */
export type ConnectorsAddMenuProps = PropsRuntime<'connectors.add'> & InjectFace<ConnectorsAddFace>

/**
 * Render the add-connector trigger and its menu. Hover opens the menu on a mouse or pen pointer; click toggles it for
 * keyboard and touch, and the primer menu handles outside dismissal, Escape, and pointer-leave grace.
 * @param props - the owner-supplied labels and the package's dialog openers.
 * @returns the trigger with its conditional menu.
 */
export function ConnectorsAddMenu({ label, addLabel, importLabel, openAdd, openImport }: ConnectorsAddMenuProps): ReactNode {
  const [open, setOpen] = useState(false)
  const close = useCallback((): void => { setOpen(false) }, [])
  return (
    <Menu
      open={open}
      onClose={close}
      closeOnPointerLeave
      align="end"
      items={[
        { id: 'add', label: addLabel, icon: <IconPlusOutlineRegular size={16} /> },
        { id: 'import', label: importLabel, icon: <IconUploadOutlineRegular size={16} /> },
      ]}
      onSelect={(id) => {
        close()
        if (id === 'add') openAdd()
        else openImport()
      }}
      anchor={(
        <button
          type="button"
          className={css.trigger}
          aria-haspopup="menu"
          aria-expanded={open}
          data-connectors-add=""
          onPointerEnter={(event) => {
            if (event.pointerType !== 'touch') setOpen(true)
          }}
          onClick={() => { setOpen(value => !value) }}
        >
          <IconPlusOutlineRegular size={14} className={css.icon} />
          {label}
          <IconChevronDownOutlineRegular size={12} className={css.caret} />
        </button>
      )}
    />
  )
}
