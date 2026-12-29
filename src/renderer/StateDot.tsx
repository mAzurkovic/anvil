const texts = { needs: 'Needs your answer', ready: 'Ready', working: 'Working' }
const byImportance = ['needs', 'ready', 'working'] as const

export function StateDot({ sessions }: { sessions: Session[] }) {
  const state = byImportance.find((state) =>
    sessions.some((session) => session.state === state && (state !== 'ready' || session.unread))
  )
  if (!state) return null
  return (
    <span className={`state ${state}-dot`} role="img" aria-label={texts[state]} title={texts[state]} />
  )
}
