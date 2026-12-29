import { useEffect, useRef } from 'react'
import { StateDot } from './StateDot'

export function CloseSession({ id, title }: Pick<Session, 'id' | 'title'>) {
  return (
    <button
      type="button"
      className="close"
      aria-label={`Close ${title}`}
      title="Close"
      onClick={({ detail }) => detail < 2 && window.anvil.closeSession(id)}
    >
      <svg aria-hidden="true" width="12" height="12" viewBox="0 0 12 12">
        <path d="M2.5 2.5l7 7M9.5 2.5l-7 7" />
      </svg>
    </button>
  )
}

export function PlusIcon({ size }: { size: number }) {
  return (
    <svg aria-hidden="true" width={size} height={size} viewBox="0 0 16 16">
      <path d="M8 3v10M3 8h10" />
    </svg>
  )
}

export function AddButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button type="button" className="add" aria-label={label} title={label} onClick={onClick}>
      <PlusIcon size={16} />
    </button>
  )
}

export function Tabs({ sessions, front, onClick }: {
  sessions: Session[]
  front: string
  onClick: () => void
}) {
  const frontTab = useRef<HTMLDivElement>(null)
  const frontSession = sessions.find(({ id }) => id === front)

  useEffect(() => {
    frontTab.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [front, frontSession?.title, ['working', 'needs'].includes(frontSession?.state ?? '')])

  return (
    <div className="tabs" role="group" aria-label="Sessions" onClick={onClick}>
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
            <span className="agent">claude</span>
          </button>
          <CloseSession id={session.id} title={session.title} />
        </div>
      ))}
      <AddButton label="New session" onClick={() => window.anvil.createSession()} />
    </div>
  )
}
