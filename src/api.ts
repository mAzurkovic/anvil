interface Item {
  id: string
  kind: 'user' | 'text' | 'notice'
  text: string
}

interface Session {
  folder: string | null
  state: 'new' | 'working' | 'ready'
}

interface StateEvent {
  type: 'state'
  workspaces: []
  sessions: [Session]
}

interface ItemEvent {
  type: 'item'
  item: Item
}

interface AnvilApi {
  getState(): Promise<StateEvent>
  selectFolder(): Promise<void>
  loadItems(): Promise<Item[]>
  send(text: string): Promise<void>
  onEvent(listener: (event: StateEvent | ItemEvent) => void): void
}

interface Window {
  anvil: AnvilApi
}
