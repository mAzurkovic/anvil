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

interface Workspace {
  id: string
  name: string
  color: string
  front: string
}

interface Session {
  id: string
  workspaceId: string
  title: string
  folder: string | null
  state: 'new' | 'working' | 'ready'
}

interface StateEvent {
  type: 'state'
  workspaces: Workspace[]
  sessions: Session[]
  front: string
}

interface ItemEvent {
  type: 'item'
  sessionId: string
  item: Item
}

interface AnvilApi {
  getState(): Promise<StateEvent>
  createWorkspace(): Promise<void>
  renameWorkspace(workspaceId: string, name: string): Promise<void>
  closeWorkspace(workspaceId: string): Promise<void>
  createSession(workspaceId?: string): Promise<void>
  showSession(sessionId: string): Promise<void>
  closeSession(sessionId?: string): Promise<void>
  selectFolder(sessionId: string): Promise<void>
  loadItems(sessionId: string): Promise<Item[]>
  send(sessionId: string, text: string): Promise<void>
  answer(sessionId: string, itemId: string, allow: boolean): Promise<void>
  stop(sessionId: string): Promise<void>
  onEvent(listener: (event: StateEvent | ItemEvent) => void): void
}

interface Window {
  anvil: AnvilApi
}
