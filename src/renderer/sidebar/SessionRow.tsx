import { useState, type RefObject } from 'react'
import { shownAge } from '../time'
import { CloseSession } from '../ui/buttons'
import { Icon } from '../ui/Icon'
import { NameField } from '../ui/NameField'
import { StateDot } from '../ui/StateDot'

export function SessionRow({ session, current, firstClick, onPoint, focusPrompt }: {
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
            {updatedAt && <span className="age" aria-hidden="true">{shownAge(updatedAt)}</span>}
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
                <Icon size={14} box={16}>
                  <path d="M3 13l.6-2.8 7.1-7.1 2.2 2.2-7.1 7.1z" />
                </Icon>
              </button>
              <CloseSession id={id} title={title} />
            </>
          )}
        </>
      )}
    </div>
  )
}
