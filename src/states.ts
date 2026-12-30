export const inboxStates = ['needs', 'ready'] as const

export function showsDot({ state, unread }: Session, wanted: Session['state']) {
  return state === wanted && (state !== 'ready' || unread)
}

export function inboxState(session: Session) {
  return inboxStates.find((state) => showsDot(session, state))
}
