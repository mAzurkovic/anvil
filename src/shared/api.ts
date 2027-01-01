interface LimitNotice {
  resetsAt: number | null
  interrupted: boolean
}

interface TextItem {
  id: string
  kind: 'user' | 'text' | 'notice' | 'info'
  text: string
  pictures?: string[]
  limit?: LimitNotice
}

interface ToolItem {
  id: string
  kind: 'tool'
  name: string
  summary: string
  // What the command is for, in the words of the agent.
  description?: string
  state: 'running' | 'done' | 'failed' | 'denied'
  lines?: number
  changes?: Change[]
  output?: string
}

interface Question {
  question: string
  options: { label: string; description: string }[]
  multiSelect: boolean
  allowOther?: boolean
  secret?: boolean
}

interface QuestionAnswer {
  selected: string[]
  other: string
  skipped: boolean
}

interface QuestionReply {
  itemId: string
  answers: QuestionAnswer[]
}

interface ApprovalItem {
  id: string
  kind: 'approval'
  actionId: string
  title: string
  detail: string
  changes?: Change[]
  reason?: string
  questions?: Question[]
  blocking?: boolean
  answer: 'allow' | 'deny' | 'closed' | null
}

// A question that does not change the work. The agent does not remember it.
interface SideItem {
  id: string
  kind: 'side'
  question: string
  state: 'running' | 'done' | 'failed'
  // The answer, or why there is none.
  text: string
}

// Saved after the last item of a turn.
interface TurnItem {
  id: string
  kind: 'turn'
  startedAt: number
  endedAt: number
}

type Item = TextItem | ToolItem | ApprovalItem | SideItem | TurnItem

interface Change {
  // The file, in an approval of more than one file.
  file?: string
  lines: string[]
}

interface FileContent {
  text?: string
  picture?: string
  problem?: string
}

interface FolderEntry {
  name: string
  path: string
  folder: boolean
}

interface FolderListing {
  path: string
  home: string
  entries: FolderEntry[]
  error?: string
}

interface FolderResult {
  listing?: FolderListing
  error?: string
}

interface Prompt {
  text: string
  pictures: string[]
}

// A command or a file name that the user can put in the prompt.
interface Completion {
  text: string
  name: string
  description: string
}

interface Workspace {
  id: string
  name: string
  color: string
  front: string
}

interface Model {
  value: string
  name: string
  extra: boolean
}

type Agent = 'claude' | 'codex' | 'antigravity'

type AgentProblem = 'missing' | 'signedOut' | 'failed'

interface Options {
  agent: Agent
  model: string | null
  effort: string | null
  mode: string | null
}

interface ShownOptions extends Options {
  // What the agent uses without a selection. Undefined while it loads, null if the agent does not say it.
  own?: Options | null
  modelName: string | null
  efforts: string[] | null
  modes: string[]
  supportsSideQuestions?: boolean
}

interface Session {
  id: string
  workspaceId: string
  title: string
  folder: string | null
  state: 'new' | 'working' | 'needs' | 'ready'
  unread: boolean
  // What the session wants from the user, while it is in the Inbox.
  need: string | null
  updatedAt: number | null
  question: Prompt | null
  suggestion: string | null
  // Null when no turn runs.
  workingSince: number | null
  // What the agent reports, when it is not an action in the chat.
  activity: string | null
  // The work that continues after the turn, for example a command.
  background: string[]
  options: ShownOptions
}

interface Limit {
  name: string
  percent: number
  resetsAt: string | null
}

interface PlanUsage {
  plan: string | null
  session: number | null
  limits: Limit[]
  extra: string | null
}

interface Usage extends PlanUsage {
  updatedAt: number | null
  failed: boolean
}

interface CloseQuestion {
  id: string
  title: string
  text: string
  button: string
}

interface StateEvent {
  type: 'state'
  workspaces: Workspace[]
  sessions: Session[]
  models: Record<Agent, Model[]>
  problems: Record<Agent, AgentProblem | null>
  defaults: ShownOptions
  sound: boolean
  defaultModels: Record<Agent, string | null>
  usage: Record<Agent, Usage>
  front: string
  saveError: string | null
  closeQuestion: CloseQuestion | null
}

interface ItemEvent {
  type: 'item'
  sessionId: string
  item: Item
}

interface ItemsEvent {
  type: 'items'
  sessionId: string
  items: Item[]
}

interface SettingsEvent {
  type: 'settings'
  toggle: boolean
}

type AnvilEvent = StateEvent | ItemEvent | ItemsEvent | SettingsEvent

interface AnvilApi {
  startTheme: string
  getState(): Promise<StateEvent>
  createWorkspace(): Promise<void>
  renameWorkspace(workspaceId: string, name: string): Promise<void>
  setWorkspaceColor(workspaceId: string, color: string): Promise<void>
  moveWorkspace(workspaceId: string, step: -1 | 1): Promise<void>
  closeWorkspace(workspaceId: string): Promise<void>
  createSession(workspaceId?: string): Promise<void>
  renameSession(sessionId: string, title: string): Promise<void>
  showSession(sessionId: string): Promise<void>
  closeSession(sessionId?: string): Promise<void>
  answerCloseQuestion(id: string, confirmed: boolean): Promise<void>
  listFolder(sessionId: string, path?: string, base?: string): Promise<FolderResult>
  selectFolder(sessionId: string, folder: string): Promise<void>
  setOptions(sessionId: string, patch: Partial<Options>): Promise<void>
  setDefaults(patch: Partial<Options>): Promise<void>
  setTheme(theme: string): Promise<void>
  setSound(on: boolean): Promise<void>
  updateUsage(): Promise<void>
  loadItems(sessionId: string): Promise<Item[]>
  // The short path of a file that a message names, if the file exists.
  findFile(sessionId: string, itemId: string, name: string): Promise<string | undefined>
  // A message can name many files, so it also needs the name.
  readFile(sessionId: string, itemId: string, name?: string): Promise<FileContent | undefined>
  complete(sessionId: string, word: string): Promise<Completion[]>
  isOnDisk(file: File): boolean
  addPicture(data: Uint8Array<ArrayBuffer>): Promise<string>
  send(sessionId: string, text: string, pictures?: string[]): Promise<void>
  askSideQuestion(sessionId: string, question: string): Promise<void>
  answer(sessionId: string, itemId: string, allow: boolean): Promise<void>
  answerQuestions(sessionId: string, replies: QuestionReply[]): Promise<void>
  answerQuestion(sessionId: string, start: boolean): Promise<void>
  stop(sessionId: string): Promise<void>
  removeNotice(sessionId: string, itemId: string): Promise<void>
  onEvent(listener: (event: AnvilEvent) => void): void
}

interface Window {
  anvil: AnvilApi
}
