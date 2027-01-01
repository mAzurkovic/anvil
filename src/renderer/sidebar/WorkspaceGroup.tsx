import { useRef, useState, type KeyboardEvent, type RefObject } from 'react'
import { colors } from '../../shared/colors'
import { Icon } from '../ui/Icon'
import { isRenaming, NameField } from '../ui/NameField'
import { StateDot } from '../ui/StateDot'
import { ColorPicker } from './ColorPicker'
import { SessionRow } from './SessionRow'

export function WorkspaceGroup({ workspace, isFirst, isLast, sessions, front, firstClick, onPoint, focusPrompt }: {
  workspace: Workspace
  isFirst: boolean
  isLast: boolean
  onPoint: (sessionId: string) => void
  sessions: Session[]
  front: string
  firstClick: RefObject<Node | null>
  focusPrompt: () => void
}) {
  const { id, name, color } = workspace
  const [open, setOpen] = useState(true)
  const [renaming, setRenaming] = useState(false)
  const menu = useRef<HTMLDivElement>(null)
  const isOwn = !colors.some(({ value }) => value === color)
  const swatches = isOwn ? [...colors, { name: 'Your color', value: color }] : colors
  const line = <span className="color" style={{ background: color }} />
  const current = !open && workspace.front === front
  const summary = (
    <>
      {!open && <span className="count">{sessions.length}</span>}
      <StateDot sessions={sessions} />
    </>
  )

  function move(step: -1 | 1) {
    window.anvil.moveWorkspace(id, step)
    focusPrompt()
  }

  function item(label: string, key: string, onClick: () => void, disabled = false) {
    return (
      <button
        type="button"
        className={label === 'Close' ? 'danger' : undefined}
        aria-keyshortcuts={key}
        popoverTarget={`menu-${id}`}
        disabled={disabled}
        // In a short window, the menu covers its button. Then a double click also hits the menu.
        onClick={({ detail }) => detail < 2 && onClick()}
      >
        {label}
        <span className="shortcut" aria-hidden="true">{key === 'Backspace' ? '⌫' : key}</span>
      </button>
    )
  }

  // The keys operate only while the menu is open.
  function onKeyDown(event: KeyboardEvent) {
    if (event.metaKey || event.ctrlKey || event.altKey || event.repeat) return
    if (!menu.current?.matches(':popover-open')) return
    if ((event.target as Element).closest('.color-picker')) return
    const key = event.key.length === 1 ? event.key.toUpperCase() : event.key
    const button = [...menu.current.querySelectorAll<HTMLButtonElement>('[aria-keyshortcuts]')].find(
      ({ ariaKeyShortcuts }) => ariaKeyShortcuts === key
    )
    if (!button) return
    event.preventDefault()
    button.click()
  }

  return (
    <div>
      <div className="sidebar-row workspace-row" onKeyDown={onKeyDown}>
        <button
          type="button"
          className="arrow"
          aria-label={`Sessions in ${name}`}
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        >
          <Icon size={12}>
            <path d="M4.5 3l3 3-3 3" />
          </Icon>
        </button>
        {renaming ? (
          <>
            {line}
            <NameField
              label="Workspace name"
              name={name}
              current={current}
              focusPrompt={focusPrompt}
              onSave={(name) => {
                window.anvil.renameWorkspace(id, name)
                setRenaming(false)
              }}
            />
            {summary}
          </>
        ) : (
          <button
            type="button"
            className="sidebar-name"
            aria-current={current}
            title={name}
            onClick={({ detail }) => {
              if (detail < 2) window.anvil.showSession(workspace.front)
              focusPrompt()
            }}
          >
            {line}
            <span className="sidebar-text">{name}</span>
            {summary}
          </button>
        )}
        <button
          type="button"
          className="options"
          aria-label={`Options for ${name}`}
          popoverTarget={`menu-${id}`}
        >
          <Icon>
            <circle cx="3.5" cy="8" r=".55" />
            <circle cx="8" cy="8" r=".55" />
            <circle cx="12.5" cy="8" r=".55" />
          </Icon>
        </button>
        <div id={`menu-${id}`} ref={menu} className="menu workspace-menu" popover="auto">
          {item('New session', 'N', () => {
            window.anvil.createSession(id)
            focusPrompt()
          })}
          {item('Rename', 'R', () => setRenaming(true))}
          <hr />
          <div className="colors" role="group" aria-label="Color">
            {swatches.map(({ name, value }) => (
              <button
                key={value}
                type="button"
                aria-label={name}
                aria-pressed={value === color}
                style={{ background: value }}
                onClick={() => window.anvil.setWorkspaceColor(id, value)}
              />
            ))}
            <button
              type="button"
              className="pick-color"
              aria-label="Pick a color"
              title="Pick a color"
              popoverTarget={`picker-${id}`}
            >
              <Icon>
                <path d="M9 4.5L11.5 7M10.2 5.8L4.5 11.5 3 13l1.5-.3L10.9 6.4M8.2 3.8l4 4M10 4.6l1.2-1.4a1.3 1.3 0 0 1 1.8 1.8L11.5 6.2" />
              </Icon>
            </button>
            <ColorPicker
              id={`picker-${id}`}
              color={color}
              onPick={(value) => window.anvil.setWorkspaceColor(id, value)}
            />
          </div>
          <hr />
          {item('Move up', 'U', () => move(-1), isFirst)}
          {item('Move down', 'D', () => move(1), isLast)}
          <hr />
          {item('Close', 'Backspace', () => {
            window.anvil.closeWorkspace(id)
            focusPrompt()
          })}
        </div>
      </div>
      {open && (
        <div
          className="sidebar-sessions"
          role="group"
          aria-label={name}
          onClick={() => !isRenaming() && focusPrompt()}
        >
          {sessions.map((session) => (
            <SessionRow
              key={session.id}
              session={session}
              current={session.id === front}
              firstClick={firstClick}
              onPoint={onPoint}
              focusPrompt={focusPrompt}
            />
          ))}
        </div>
      )}
    </div>
  )
}
