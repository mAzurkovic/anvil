import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type MouseEvent,
  type RefObject
} from 'react'
import logo from '../../design/logo/logo.svg'
import { colors } from '../colors'
import { inboxStates, showsDot } from '../states'
import { ColorPicker } from './ColorPicker'
import { StateDot } from './StateDot'
import { CloseSession, IconButton, SidebarButton } from './Tabs'
import { UsageRing } from './Usage'

const MINUTE_MS = 60_000

function age(time: number) {
  const minutes = Math.floor((Date.now() - time) / MINUTE_MS)
  if (minutes < 1) return 'now'
  if (minutes < 60) return `${minutes}m`
  if (minutes < 24 * 60) return `${Math.floor(minutes / 60)}h`
  return `${Math.floor(minutes / (24 * 60))}d`
}

export function isRenaming() {
  return document.activeElement?.matches('.sidebar input')
}

export function Sidebar({ state, open, width, onHide, onSearch, onSettings, onPoint, focusPrompt }: {
  state: StateEvent
  open: boolean
  width: number
  onHide: () => void
  onSearch: () => void
  onSettings: () => void
  onPoint: (sessionId: string) => void
  focusPrompt: () => void
}) {
  const list = useRef<HTMLElement>(null)
  const firstClick = useRef<Element>(null)
  const [, updateAges] = useState(0)

  useEffect(() => {
    const timer = setInterval(() => updateAges((count) => count + 1), MINUTE_MS / 2)
    return () => clearInterval(timer)
  }, [])

  useEffect(() => {
    list.current?.querySelector('[aria-current="true"]')?.scrollIntoView({ block: 'nearest' })
  }, [state.front, open])

  function onClickCapture(event: MouseEvent) {
    if (event.detail < 2) {
      firstClick.current = event.target as Element
    } else if (firstClick.current?.closest('.inbox-row')) {
      event.preventDefault()
      event.stopPropagation()
      focusPrompt()
    }
  }

  return (
    <div
      className="sidebar"
      inert={!open}
      style={{ width, '--width': `${width}px` } as CSSProperties}
      onClickCapture={onClickCapture}
    >
      <div className="window-bar">
        <SidebarButton label="Hide sidebar" arrow="M11 6L9 8l2 2" onClick={onHide} />
        <img className="logo" src={logo} alt="Anvil" />
        <IconButton
          className="compose"
          label="New session"
          onClick={() => {
            window.anvil.createSession()
            focusPrompt()
          }}
        >
          <path d="M8 2.5H4A1.5 1.5 0 0 0 2.5 4v8A1.5 1.5 0 0 0 4 13.5h8a1.5 1.5 0 0 0 1.5-1.5V8M6 10l.5-2.2 5.6-5.6a1.2 1.2 0 0 1 1.7 1.7L8.2 9.5z" />
        </IconButton>
      </div>
      <nav className="workspaces" ref={list} aria-label="Workspaces">
        <button type="button" className="open-search" onClick={onSearch}>
          <svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16">
            <circle cx="7" cy="7" r="4.5" />
            <path d="M10.5 10.5L14 14" />
          </svg>
          <span className="sidebar-text">Search</span>
          <kbd>⌘K</kbd>
        </button>
        <div className="sidebar-title">
          <span className="sidebar-text">Workspaces</span>
          <IconButton
            className="add"
            label="New workspace"
            onClick={() => {
              window.anvil.createWorkspace()
              focusPrompt()
            }}
          >
            <path d="M14 7V5.5a1 1 0 0 0-1-1H8L6.5 3H3a1 1 0 0 0-1 1v8a1 1 0 0 0 1 1h5M12 9.5v5M9.5 12h5" />
          </IconButton>
        </div>
        {state.workspaces.map((workspace, index) => (
          <WorkspaceGroup
            key={workspace.id}
            workspace={workspace}
            isFirst={index === 0}
            isLast={index === state.workspaces.length - 1}
            sessions={state.sessions.filter(({ workspaceId }) => workspaceId === workspace.id)}
            front={state.front}
            firstClick={firstClick}
            onPoint={onPoint}
            focusPrompt={focusPrompt}
          />
        ))}
      </nav>
      <Inbox state={state} onPoint={onPoint} focusPrompt={focusPrompt} />
      <div className="settings-row">
        <button type="button" onClick={onSettings}>
          <svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16">
            <path d="M2 5h6M12 5h2M2 11h2M8 11h6" />
            <circle cx="10" cy="5" r="2" />
            <circle cx="6" cy="11" r="2" />
          </svg>
          Settings
        </button>
        <UsageRing
          usage={state.usage}
          agent={state.sessions.find(({ id }) => id === state.front)!.options.agent}
          codexProblem={state.codexProblem}
          focusPrompt={focusPrompt}
        />
      </div>
    </div>
  )
}

function Inbox({ state, onPoint, focusPrompt }: {
  state: StateEvent
  onPoint: (sessionId: string) => void
  focusPrompt: () => void
}) {
  const rows = inboxStates.flatMap((wanted) =>
    state.workspaces.flatMap((workspace) =>
      state.sessions
        .filter((session) => session.workspaceId === workspace.id && showsDot(session, wanted))
        .map((session) => ({ session, workspace }))
    )
  )

  return (
    <div className="inbox">
      <div className="inbox-title">
        Inbox
        {rows.length > 0 && <span className="inbox-count">{rows.length}</span>}
      </div>
      {rows.length > 0 ? (
        <ul aria-label="Inbox">
          {rows.map(({ session, workspace }) => (
            <li key={session.id}>
              <button
                type="button"
                className="inbox-row"
                title={session.title}
                onMouseEnter={() => onPoint(session.id)}
                onClick={({ detail }) => {
                  if (detail < 2) window.anvil.showSession(session.id)
                  focusPrompt()
                }}
              >
                <StateDot sessions={[session]} />
                <span className="sidebar-text">{session.title}</span>
                <span className="inbox-workspace">{workspace.name}</span>
                {session.need && <span className="inbox-need" title={session.need}>{session.need}</span>}
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <div className="inbox-empty">
          <svg aria-hidden="true" width="14" height="14" viewBox="0 0 16 16">
            <circle cx="8" cy="8" r="6" />
            <path d="M5.5 8.2l1.8 1.8 3.4-3.8" />
          </svg>
          Nothing is waiting for you
        </div>
      )}
    </div>
  )
}

function NameField({ label, name, current, focusPrompt, onSave }: {
  label: string
  name: string
  current: boolean
  focusPrompt: () => void
  onSave: (name: string) => void
}) {
  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing || !['Enter', 'Escape'].includes(event.key)) return
    event.preventDefault()
    if (event.key === 'Escape') event.currentTarget.value = ''
    focusPrompt()
  }

  return (
    <input
      aria-label={label}
      aria-current={current}
      defaultValue={name}
      autoFocus
      onFocus={({ target }) => target.select()}
      onKeyDown={onKeyDown}
      onBlur={({ target }) => onSave(target.value)}
    />
  )
}

function SessionRow({ session, current, firstClick, onPoint, focusPrompt }: {
  session: Session
  current: boolean
  onPoint: (sessionId: string) => void
  firstClick: RefObject<Node | null>
  focusPrompt: () => void
}) {
  const { id, title, updatedAt } = session
  const [renaming, setRenaming] = useState(false)

  return (
    <div
      className="sidebar-row"
      onMouseEnter={() => onPoint(id)}
      onDoubleClick={({ currentTarget }) => {
        if (currentTarget.contains(firstClick.current)) setRenaming(true)
      }}
    >
      {renaming ? (
        <>
          <StateDot sessions={[session]} />
          <NameField
            label="Session name"
            name={title}
            current={current}
            focusPrompt={focusPrompt}
            onSave={(name) => {
              window.anvil.renameSession(id, name)
              setRenaming(false)
            }}
          />
        </>
      ) : (
        <>
          <button
            type="button"
            className="sidebar-name"
            aria-current={current}
            title={title}
            onClick={({ detail }) => detail < 2 && window.anvil.showSession(id)}
          >
            <StateDot sessions={[session]} />
            <span className="sidebar-text">{title}</span>
            {updatedAt && <span className="age" aria-hidden="true">{age(updatedAt)}</span>}
          </button>
          {current && (
            <>
              <button
                type="button"
                className="rename"
                aria-label={`Rename ${title}`}
                title="Rename"
                onClick={({ detail }) => detail < 2 && setRenaming(true)}
              >
                <svg aria-hidden="true" width="14" height="14" viewBox="0 0 16 16">
                  <path d="M3 13l.6-2.8 7.1-7.1 2.2 2.2-7.1 7.1z" />
                </svg>
              </button>
              <CloseSession id={id} title={title} />
            </>
          )}
        </>
      )}
    </div>
  )
}

function WorkspaceGroup({ workspace, isFirst, isLast, sessions, front, firstClick, onPoint, focusPrompt }: {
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
          <svg aria-hidden="true" width="12" height="12" viewBox="0 0 12 12">
            <path d="M4.5 3l3 3-3 3" />
          </svg>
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
          <svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16">
            <circle cx="3.5" cy="8" r=".55" />
            <circle cx="8" cy="8" r=".55" />
            <circle cx="12.5" cy="8" r=".55" />
          </svg>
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
              <svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16">
                <path d="M9 4.5L11.5 7M10.2 5.8L4.5 11.5 3 13l1.5-.3L10.9 6.4M8.2 3.8l4 4M10 4.6l1.2-1.4a1.3 1.3 0 0 1 1.8 1.8L11.5 6.2" />
              </svg>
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
