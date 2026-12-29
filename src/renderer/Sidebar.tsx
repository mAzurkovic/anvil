import { useEffect, useRef, useState, type KeyboardEvent, type RefObject } from 'react'
import { colors } from '../colors'
import { StateDot } from './StateDot'
import { AddButton, CloseSession, PlusIcon } from './Tabs'

export function isRenaming() {
  return document.activeElement?.matches('.sidebar input')
}

export function Sidebar({ state, focusPrompt }: { state: StateEvent; focusPrompt: () => void }) {
  const list = useRef<HTMLElement>(null)
  const firstClick = useRef<Node>(null)

  useEffect(() => {
    list.current?.querySelector('[aria-current="true"]')?.scrollIntoView({ block: 'nearest' })
  }, [state.front])

  return (
    <nav
      className="sidebar"
      ref={list}
      aria-label="Workspaces"
      onClickCapture={({ detail, target }) => {
        if (detail < 2) firstClick.current = target as Node
      }}
    >
      <div className="sidebar-title">
        Workspaces
        <AddButton
          label="New workspace"
          onClick={() => {
            window.anvil.createWorkspace()
            focusPrompt()
          }}
        />
      </div>
      {state.workspaces.map((workspace) => (
        <WorkspaceGroup
          key={workspace.id}
          workspace={workspace}
          sessions={state.sessions.filter(({ workspaceId }) => workspaceId === workspace.id)}
          front={state.front}
          firstClick={firstClick}
          focusPrompt={focusPrompt}
        />
      ))}
    </nav>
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

function SessionRow({ session, current, firstClick, focusPrompt }: {
  session: Session
  current: boolean
  firstClick: RefObject<Node | null>
  focusPrompt: () => void
}) {
  const { id, title } = session
  const [renaming, setRenaming] = useState(false)

  return (
    <div
      className="sidebar-row"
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

function WorkspaceGroup({ workspace, sessions, front, firstClick, focusPrompt }: {
  workspace: Workspace
  sessions: Session[]
  front: string
  firstClick: RefObject<Node | null>
  focusPrompt: () => void
}) {
  const { id, name, color } = workspace
  const [open, setOpen] = useState(true)
  const [renaming, setRenaming] = useState(false)
  const square = <span className="color" style={{ background: color }} />
  const current = !open && workspace.front === front
  const summary = (
    <>
      {!open && <span className="count">{sessions.length}</span>}
      <StateDot sessions={sessions} />
    </>
  )

  return (
    <div>
      <div className="sidebar-row">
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
            {square}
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
            {square}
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
        <div id={`menu-${id}`} className="menu" popover="auto">
          <button
            type="button"
            popoverTarget={`menu-${id}`}
            onClick={() => setRenaming(true)}
          >
            Rename
          </button>
          <div className="colors" role="group" aria-label="Color">
            {colors.map(({ name, value }) => (
              <button
                key={value}
                type="button"
                aria-label={name}
                aria-pressed={value === color}
                style={{ background: value }}
                onClick={() => window.anvil.setWorkspaceColor(id, value)}
              />
            ))}
          </div>
          <button
            type="button"
            onClick={() => {
              window.anvil.closeWorkspace(id)
              focusPrompt()
            }}
          >
            Close
          </button>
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
              focusPrompt={focusPrompt}
            />
          ))}
          {sessions.every(({ state }) => state !== 'new') && (
            <button
              type="button"
              className="new-session"
              aria-label={`New session in ${name}`}
              onClick={({ detail }) => detail < 2 && window.anvil.createSession(id)}
            >
              <PlusIcon size={12} />
              New session
            </button>
          )}
        </div>
      )}
    </div>
  )
}
