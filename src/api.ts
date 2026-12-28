interface TextItem {
  id: string
  kind: 'user' | 'text' | 'notice'
  text: string
}

interface ToolItem {
  id: string
  kind: 'tool'
  name: string
  summary: string
  state: 'running' | 'done' | 'failed'
  lines?: number
  changes?: Change[]
  output?: string
}

type Item = TextItem | ToolItem

interface Change {
  path: string
  lines: string[]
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
