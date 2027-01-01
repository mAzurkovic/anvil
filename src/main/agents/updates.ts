import { randomUUID } from 'node:crypto'
import type { AgentEvent } from './agent'

const UPDATE_MS = 16

export function createUpdates(onEvent: (event: AgentEvent) => void) {
  let soon: TextItem | null = null
  let timer: NodeJS.Timeout | undefined

  // Many small pieces of text can arrive for one update of the screen.
  function showSoon(item: TextItem) {
    if (soon?.id !== item.id) showNow()
    soon = item
    timer ??= setTimeout(showNow, UPDATE_MS)
  }

  function showNow() {
    clearTimeout(timer)
    timer = undefined
    const item = soon
    soon = null
    if (item) onEvent({ type: 'item', item })
  }

  function show(item: Item) {
    if (soon?.id === item.id) soon = null
    showNow()
    onEvent({ type: 'item', item })
  }

  function showNotice(text: string) {
    show({ id: randomUUID(), kind: 'notice', text })
  }

  function showActivity(text: string | null) {
    onEvent({ type: 'activity', text })
  }

  return { show, showSoon, showNow, showNotice, showActivity }
}
