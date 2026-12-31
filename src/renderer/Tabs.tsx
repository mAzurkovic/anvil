import { useEffect, useRef, type ReactNode } from 'react'
import { ProviderIcon } from './ProviderIcon'
import { StateDot } from './StateDot'

export function CloseButton({ label, title = label, onClick }: {
  label: string
  title?: string
  onClick: () => void
}) {
  return (
    <button
      type="button"
      className="close"
      aria-label={label}
      title={title}
      onClick={({ detail }) => detail < 2 && onClick()}
    >
      <svg aria-hidden="true" width="12" height="12" viewBox="0 0 12 12">
        <path d="M2.5 2.5l7 7M9.5 2.5l-7 7" />
      </svg>
    </button>
  )
}

export function CloseSession({ id, title }: Pick<Session, 'id' | 'title'>) {
  return (
    <CloseButton
      label={`Close ${title}`}
      title="Close"
      onClick={() => window.anvil.closeSession(id)}
    />
  )
}

export function IconButton({ className, label, onClick, children }: {
  className: string
  label: string
  onClick: () => void
  children: ReactNode
}) {
  return (
    <button type="button" className={className} aria-label={label} title={label} onClick={onClick}>
      <svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16">{children}</svg>
    </button>
  )
}

export function SidebarButton({ label, arrow, onClick }: {
  label: string
  arrow: string
  onClick: () => void
}) {
  return (
    <IconButton className="toggle-sidebar" label={label} onClick={onClick}>
      <rect x="2" y="2" width="12" height="12" rx="2" />
      <path d={`M6 2v12${arrow}`} />
    </IconButton>
  )
}

export function Tabs({ sessions, front, sidebarOpen, onShowSidebar, onClick }: {
  sessions: Session[]
  front: string
  sidebarOpen: boolean
  onShowSidebar: () => void
  onClick: () => void
}) {
  const frontTab = useRef<HTMLDivElement>(null)
  const frontSession = sessions.find(({ id }) => id === front)

  useEffect(() => {
    frontTab.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [front, frontSession?.title, ['working', 'needs'].includes(frontSession?.state ?? '')])

  return (
    <div className={sidebarOpen ? 'tabs' : 'tabs beside-buttons'} role="group" aria-label="Sessions" onClick={onClick}>
      {!sidebarOpen && (
        <SidebarButton label="Show sidebar" arrow="M9 6l2 2-2 2" onClick={onShowSidebar} />
      )}
      {sessions.map((session) => (
        <div
          key={session.id}
          className="tab"
          ref={session.id === front ? frontTab : undefined}
        >
          <button
            type="button"
            className="tab-name"
            aria-current={session.id === front}
            title={session.title}
            onClick={({ detail }) => detail < 2 && window.anvil.showSession(session.id)}
          >
            <StateDot sessions={[session]} />
            <span className="tab-title">{session.title}</span>
            <ProviderIcon provider={session.options.agent} />
          </button>
          <CloseSession id={session.id} title={session.title} />
        </div>
      ))}
      <IconButton className="add" label="New session" onClick={() => window.anvil.createSession()}>
        <path d="M8 3v10M3 8h10" />
      </IconButton>
    </div>
  )
}
