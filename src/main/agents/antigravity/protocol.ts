export interface ConfigSelectOption {
  value: string
  name: string
}

export interface ConfigOption {
  id: string
  type: 'select' | 'boolean'
  category?: string | null
  currentValue?: string | boolean
  options?: (ConfigSelectOption | { options: ConfigSelectOption[] })[]
}

export interface SessionReply {
  sessionId?: string
  configOptions?: ConfigOption[] | null
  modes?: { currentModeId: string; availableModes: { id: string }[] } | null
  models?: { currentModelId: string; availableModels: { modelId: string; name: string }[] } | null
}

export interface ToolCallDiff {
  type: 'diff'
  path: string
  oldText?: string | null
  newText: string
}

export type ToolCallContent =
  | { type: 'content'; content: { type: string; text?: string } }
  | ToolCallDiff
  | { type: 'terminal' }

export interface ToolCall {
  toolCallId: string
  title?: string | null
  name?: string | null
  kind?: string | null
  status?: string | null
  content?: ToolCallContent[] | null
  locations?: { path: string }[] | null
  rawInput?: unknown
  rawOutput?: unknown
}

export interface PermissionOption {
  optionId: string
  name: string
  kind: 'allow_once' | 'allow_always' | 'reject_once' | 'reject_always'
}

export interface SchemaOption {
  const: string
  title?: string
  description?: string
}

export interface SchemaProperty {
  type?: string
  title?: string
  description?: string
  format?: string
  writeOnly?: boolean
  enum?: string[]
  enumNames?: string[]
  oneOf?: SchemaOption[]
  anyOf?: SchemaOption[]
  items?: {
    type?: string
    enum?: string[]
    enumNames?: string[]
    oneOf?: SchemaOption[]
    anyOf?: SchemaOption[]
  }
}

export interface ElicitationParams {
  sessionId?: string
  toolCallId?: string
  mode?: string
  message?: string
  requestedSchema?: {
    type?: string
    properties?: Record<string, SchemaProperty>
    required?: string[]
  }
  url?: string
  elicitationId?: string
}

export interface AvailableCommand {
  name: string
  description?: string
  input?: { hint?: string } | null
}

export type SessionUpdate =
  | { sessionUpdate: 'agent_message_chunk'; content: { type: string; text?: string }; messageId?: string | null }
  | { sessionUpdate: 'agent_thought_chunk' }
  | ({ sessionUpdate: 'tool_call' | 'tool_call_update' } & ToolCall)
  | { sessionUpdate: 'current_mode_update'; currentModeId: string }
  | { sessionUpdate: 'config_option_update'; configOptions: ConfigOption[] }
  | { sessionUpdate: 'available_commands_update'; availableCommands?: AvailableCommand[] }
  | { sessionUpdate: 'compaction_update'; status?: string; inProgress?: boolean }
  | { sessionUpdate: 'prompt_suggestions_update'; suggestions?: (string | { text: string })[] }
  | { sessionUpdate: 'notice'; message?: string; text?: string }

export type Message =
  | {
      id: number | string
      method: 'session/request_permission'
      params: { sessionId?: string; toolCall?: ToolCall; options?: PermissionOption[] }
    }
  | {
      id: number | string
      method: 'elicitation/create'
      params?: ElicitationParams
    }
  | { id: number | string; method: string; params?: Record<string, unknown> }
  | {
      id?: undefined
      method: 'session/update'
      params?: { sessionId?: string; update?: SessionUpdate }
    }
  | { id?: undefined; method: string; params?: Record<string, unknown> }

export interface UsageBucket {
  id?: string
  name?: string
  window?: string
  remaining_fraction?: number | null
  reset_time?: string | null
}

export interface UsageData {
  plan?: string | null
  groups?: { name?: string; buckets?: UsageBucket[] }[]
  extra?: string | null
}
