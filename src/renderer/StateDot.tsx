import { showsDot } from '../states'

const texts = { needs: 'Needs your answer', ready: 'Ready', working: 'Working' }
const byImportance = ['needs', 'ready', 'working'] as const

// A subagent or a command can continue after the turn. Then the session is not ready yet.
function shows(session: Session, state: keyof typeof texts) {
  if (!session.background.length || session.state !== 'ready') return showsDot(session, state)
  return state === 'working'
}

export function StateDot({ sessions }: { sessions: Session[] }) {
  const state = byImportance.find((state) => sessions.some((session) => shows(session, state)))
  if (!state) return null
  return (
    <span className={`state ${state}-dot`} role="img" aria-label={texts[state]} title={texts[state]} />
  )
}
