import { useEffect, useRef } from 'react'
import { CloseSession, IconButton, SidebarButton } from './ui/buttons'
import { ProviderIcon } from './ui/ProviderIcon'
import { StateDot } from './ui/StateDot'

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
