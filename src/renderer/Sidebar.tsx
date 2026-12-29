import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { StateDot } from './StateDot'
import { AddButton, CloseSession, PlusIcon } from './Tabs'

export function Sidebar({ state, focusPrompt }: { state: StateEvent; focusPrompt: () => void }) {
  const list = useRef<HTMLElement>(null)

  useEffect(() => {
    list.current?.querySelector('[aria-current="true"]')?.scrollIntoView({ block: 'nearest' })
  }, [state.front])

  return (
    <nav className="sidebar" ref={list} aria-label="Workspaces">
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
          focusPrompt={focusPrompt}
        />
      ))}
    </nav>
  )
}

function WorkspaceGroup({ workspace, sessions, front, focusPrompt }: {
  workspace: Workspace
  sessions: Session[]
  front: string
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

  function onRenameKey(event: KeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing || !['Enter', 'Escape'].includes(event.key)) return
    event.preventDefault()
    if (event.key === 'Escape') event.currentTarget.value = ''
    focusPrompt()
  }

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
            <input
              aria-label="Workspace name"
              aria-current={current}
              defaultValue={name}
              autoFocus
              onFocus={({ target }) => target.select()}
              onKeyDown={onRenameKey}
              onBlur={({ target }) => {
                window.anvil.renameWorkspace(id, target.value)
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
        <div className="sidebar-sessions" role="group" aria-label={name} onClick={focusPrompt}>
          {sessions.map((session) => (
            <div key={session.id} className="sidebar-row">
              <button
                type="button"
                className="sidebar-name"
                aria-current={session.id === front}
                title={session.title}
                onClick={({ detail }) => detail < 2 && window.anvil.showSession(session.id)}
              >
                <StateDot sessions={[session]} />
                <span className="sidebar-text">{session.title}</span>
              </button>
              {session.id === front && <CloseSession id={session.id} title={session.title} />}
            </div>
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
