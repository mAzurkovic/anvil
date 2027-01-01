import { useEffect, useRef, useState, type CSSProperties, type MouseEvent } from 'react'
import logo from '../../../design/logo/logo.svg'
import { IconButton, SidebarButton } from '../ui/buttons'
import { Icon, slidersIcon } from '../ui/Icon'
import { Inbox } from './Inbox'
import { UsageRing } from './Usage'
import { WorkspaceGroup } from './WorkspaceGroup'

const UPDATE_AGES_MS = 30_000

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
    const timer = setInterval(() => updateAges((count) => count + 1), UPDATE_AGES_MS)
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
          <Icon>
            <circle cx="7" cy="7" r="4.5" />
            <path d="M10.5 10.5L14 14" />
          </Icon>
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
          <Icon>{slidersIcon}</Icon>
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
