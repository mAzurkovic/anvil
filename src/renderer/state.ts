import { useEffect, useState } from 'react'

const REPLY_TIMEOUT_MS = 5000

// Keeps the objects that did not change, so their views do not render again.
function keepSame<T>(old: T, next: T): T {
  return JSON.stringify(old) === JSON.stringify(next) ? old : next
}

function mergeState(old: StateEvent | undefined, next: StateEvent): StateEvent {
  if (!old) return next
  const sessions = new Map(old.sessions.map((session) => [session.id, session]))
  return {
    ...next,
    models: keepSame(old.models, next.models),
    sessions: next.sessions.map((session) => keepSame(sessions.get(session.id) ?? session, session))
  }
}

async function load() {
  const state = await window.anvil.getState()
  if (
    state.type !== 'state' ||
    !Array.isArray(state.workspaces) ||
    !Array.isArray(state.sessions)
  ) {
    throw new Error('The reply is not a state')
  }
  const items = await Promise.all(
    state.sessions.map(async ({ id }) => [id, await window.anvil.loadItems(id)] as const)
  )
  return { state, items }
}

async function connect() {
  try {
    const timeout = new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error('No reply in 5 seconds')), REPLY_TIMEOUT_MS)
    )
    return await Promise.race([load(), timeout])
  } catch (error) {
    console.error(error)
    return null
  }
}

function mergeItems(older: Item[], newer: Item[]) {
  return [...new Map([...older, ...newer].map((item) => [item.id, item])).values()]
}

// The state and the chats, kept up to date with the app process.
export function useAnvil(onSettings: (toggle: boolean) => void) {
  const [failed, setFailed] = useState(false)
  const [state, setState] = useState<StateEvent>()
  const [items, setItems] = useState<ReadonlyMap<string, Item[]>>(new Map())

  useEffect(() => {
    const replaced = new Set<string>()
    window.anvil.onEvent((event) => {
      if (event.type === 'state') {
        const open = new Set(event.sessions.map(({ id }) => id))
        setState((current) => mergeState(current, event))
        setItems((current) =>
          [...current.keys()].every((id) => open.has(id))
            ? current
            : new Map([...current].filter(([id]) => open.has(id)))
        )
      } else if (event.type === 'settings') {
        onSettings(event.toggle)
      } else if (event.type === 'items') {
        replaced.add(event.sessionId)
        setItems((current) => new Map(current).set(event.sessionId, event.items))
      } else {
        const { sessionId, item } = event
        setItems((current) =>
          new Map(current).set(sessionId, mergeItems(current.get(sessionId) ?? [], [item]))
        )
      }
    })
    connect().then((loaded) => {
      if (!loaded) return setFailed(true)
      setState((current) => current ?? loaded.state)
      setItems((current) => {
        const merged = new Map(current)
        for (const [id, older] of loaded.items) {
          if (!replaced.has(id)) merged.set(id, mergeItems(older, current.get(id) ?? []))
        }
        return merged
      })
    })
  }, [])

  return { failed, state, items }
}
