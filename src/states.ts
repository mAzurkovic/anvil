export function showsDot({ state, unread }: Session, wanted: Session['state']) {
  return state === wanted && (state !== 'ready' || unread)
}

export function inboxState(session: Session) {
  return (['needs', 'ready'] as const).find((state) => showsDot(session, state))
}
