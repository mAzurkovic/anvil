export const inboxStates = ['needs', 'ready'] as const

// A subagent or a command can continue after the turn. Then the session is not ready yet.
export function showsDot({ state, unread, background }: Session, wanted: Session['state']) {
  if (state === 'ready' && background.length) return wanted === 'working'
  return state === wanted && (state !== 'ready' || unread)
}

export function inboxState(session: Session) {
  return inboxStates.find((state) => showsDot(session, state))
}
