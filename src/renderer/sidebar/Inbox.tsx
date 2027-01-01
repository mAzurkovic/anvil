import { inboxStates, showsDot } from '../../shared/states'
import { Icon } from '../ui/Icon'
import { StateDot } from '../ui/StateDot'

export function Inbox({ state, onPoint, focusPrompt }: {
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
          <Icon size={14} box={16}>
            <circle cx="8" cy="8" r="6" />
            <path d="M5.5 8.2l1.8 1.8 3.4-3.8" />
          </Icon>
          Nothing is waiting for you
        </div>
      )}
    </div>
  )
}
