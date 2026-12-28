import { useState, type KeyboardEvent } from 'react'
import { CloseSession } from './Tabs'

export function Sidebar({ state, focusPrompt }: { state: StateEvent; focusPrompt: () => void }) {
  return (
    <nav className="sidebar" aria-label="Workspaces">
      <div className="sidebar-title">
        Workspaces
        <button
          type="button"
          className="new-session"
          aria-label="New workspace"
          title="New workspace"
          onClick={() => {
            window.anvil.createWorkspace()
            focusPrompt()
          }}
        >
          <svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16">
            <path d="M8 3v10M3 8h10" />
          </svg>
        </button>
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
              defaultValue={name}
              autoFocus
              onFocus={({ target }) => target.select()}
              onKeyDown={onRenameKey}
              onBlur={({ target }) => {
                window.anvil.renameWorkspace(id, target.value)
                setRenaming(false)
              }}
            />
          </>
        ) : (
          <button
            type="button"
            className="sidebar-name"
            aria-current={!open && workspace.front === front}
            title={name}
            onClick={({ detail }) => {
              if (detail < 2) window.anvil.showSession(workspace.front)
              focusPrompt()
            }}
          >
            {square}
            <span className="sidebar-text">{name}</span>
            {!open && <span className="count">{sessions.length}</span>}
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
            popoverTargetAction="hide"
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
          {sessions.map(({ id, title }) => (
            <div key={id} className="sidebar-row">
              <button
                type="button"
                className="sidebar-name"
                aria-current={id === front}
                title={title}
                onClick={({ detail }) => detail < 2 && window.anvil.showSession(id)}
              >
                <span className="sidebar-text">{title}</span>
              </button>
              {id === front && <CloseSession id={id} title={title} />}
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
