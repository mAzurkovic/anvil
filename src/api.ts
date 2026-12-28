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
  state: 'running' | 'done' | 'failed' | 'denied'
  lines?: number
  changes?: Change[]
  output?: string
}

interface ApprovalItem {
  id: string
  kind: 'approval'
  actionId: string
  title: string
  detail: string
  changes?: Change[]
  reason?: string
  answer: 'allow' | 'deny' | 'closed' | null
}

type Item = TextItem | ToolItem | ApprovalItem

interface Change {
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
  answer(itemId: string, allow: boolean): Promise<void>
  stop(): Promise<void>
  onEvent(listener: (event: StateEvent | ItemEvent) => void): void
}

interface Window {
  anvil: AnvilApi
}
