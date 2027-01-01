// The parts of the Antigravity ACP (Agent Client Protocol v1) that Anvil uses.

export interface ConfigSelectOption {
  value: string
  name: string
  description?: string | null
}

export interface ConfigSelectGroup {
  group: string
  name: string
  options: ConfigSelectOption[]
}

export interface ConfigOption {
  id: string
  name: string
  type: 'select' | 'boolean'
  category?: string | null
  currentValue?: string | boolean
  options?: (ConfigSelectOption | ConfigSelectGroup)[]
}

export interface SessionMode {
  id: string
  name: string
  description?: string | null
}

export interface SessionModeState {
  currentModeId: string
  availableModes: SessionMode[]
}

export interface SessionModel {
  modelId: string
  name: string
  description?: string | null
}

export interface SessionModelState {
  currentModelId: string
  availableModels: SessionModel[]
}

export interface SessionReply {
  sessionId?: string
  configOptions?: ConfigOption[] | null
  modes?: SessionModeState | null
  models?: SessionModelState | null
}

export type ContentBlock =
  | { type: 'text'; text: string }
  | { type: 'image'; data: string; mimeType: string }
  | { type: string; text?: string }

export interface ToolCallDiff {
  type: 'diff'
  path: string
  oldText?: string | null
  newText: string
}

export type ToolCallContent =
  | { type: 'content'; content: ContentBlock }
  | ToolCallDiff
  | { type: 'terminal'; terminalId?: string }

export interface ToolCallLocation {
  path: string
  line?: number | null
}

export interface ToolCall {
  toolCallId: string
  title?: string | null
  name?: string | null
  kind?: string | null
  status?: string | null
  content?: ToolCallContent[] | null
  locations?: ToolCallLocation[] | null
  rawInput?: unknown
  rawOutput?: unknown
}

export interface PermissionOption {
  optionId: string
  name: string
  kind: 'allow_once' | 'allow_always' | 'reject_once' | 'reject_always'
}

export type SessionUpdate =
  | { sessionUpdate: 'agent_message_chunk'; content: ContentBlock; messageId?: string | null }
  | { sessionUpdate: 'agent_thought_chunk'; content: ContentBlock }
  | ({ sessionUpdate: 'tool_call' } & ToolCall)
  | ({ sessionUpdate: 'tool_call_update' } & ToolCall)
  | { sessionUpdate: 'current_mode_update'; currentModeId: string }
  | { sessionUpdate: 'config_option_update'; configOptions: ConfigOption[] }
  | { sessionUpdate: 'compaction_update'; status?: string; inProgress?: boolean }
  | {
      sessionUpdate: 'prompt_suggestions_update'
      suggestions?: (string | { text: string })[]
    }
  | { sessionUpdate: 'notice'; message?: string; text?: string }
  | { sessionUpdate: string; [key: string]: unknown }

export type Message = { id?: number | string; method: string; params?: Record<string, any> }

export interface UsageBucket {
  id?: string
  name?: string
  window?: string
  remaining_fraction?: number | null
  used_fraction?: number | null
  used_percent?: number | null
  remaining_percent?: number | null
  reset_time?: string | null
  resets_at?: string | null
  resetsAt?: string | null
}

export interface UsageGroup {
  name?: string
  buckets?: UsageBucket[]
}

export interface UsageData {
  plan?: string | null
  groups?: UsageGroup[]
  credits?: { balance?: string | number; label?: string } | null
  extra?: string | null
}
