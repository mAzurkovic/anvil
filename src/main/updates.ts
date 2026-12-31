const UPDATE_MS = 16

export function createUpdates(onItem: (item: Item) => void) {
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
    if (item) onItem(item)
  }

  function show(item: Item) {
    if (soon?.id === item.id) soon = null
    showNow()
    onItem(item)
  }

  return { show, showSoon, showNow }
}
