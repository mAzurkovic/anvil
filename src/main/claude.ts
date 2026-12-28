import { query, type SDKMessage, type SDKResultMessage } from '@anthropic-ai/claude-agent-sdk'
import { randomUUID } from 'node:crypto'
import { PassThrough } from 'node:stream'
import { completeAction, startAction } from './actions'

export type AgentEvent =
  | { type: 'started'; resumeId: string }
  | ItemEvent
  | { type: 'turnEnd' }
  | { type: 'closed' }

export function start(
  { folder, resumeId }: { folder: string; resumeId?: string },
  onEvent: (event: AgentEvent) => void
) {
  const prompts = new PassThrough({ objectMode: true })
  let working = false
  let signedOut = false
  let openText: TextItem | null = null
  let root: string | undefined
  const running = new Map<string, ToolItem>()

  function show(item: Item) {
    onEvent({ type: 'item', item })
  }

  function showNotice(text: string) {
    show({ id: randomUUID(), kind: 'notice', text })
  }

  function failRunningActions() {
    for (const action of running.values()) show({ ...action, state: 'failed' })
    running.clear()
  }

  function endTurn(result: SDKResultMessage) {
    failRunningActions()
    if (result.is_error) {
      const reason =
        result.subtype === 'success' ? result.result : result.errors.join('\n') || result.subtype
      showNotice(signedOut ? `${reason}\nSign in to Claude Code in the terminal.` : reason)
    }
    working = false
    signedOut = false
    openText = null
    onEvent({ type: 'turnEnd' })
  }

  function handle(message: SDKMessage) {
    if (message.type === 'system' && message.subtype === 'init') {
      root ??= message.cwd
      onEvent({ type: 'started', resumeId: message.session_id })
    } else if (
      message.type === 'system' &&
      message.subtype === 'informational' &&
      message.prevent_continuation
    ) {
      showNotice(message.content)
    } else if (message.type === 'stream_event') {
      const { event } = message
      if (event.type === 'content_block_start' && event.content_block.type === 'text') {
        openText = { id: openText?.id ?? randomUUID(), kind: 'text', text: '' }
      } else if (
        event.type === 'content_block_delta' &&
        event.delta.type === 'text_delta' &&
        openText
      ) {
        openText.text += event.delta.text
        show(openText)
      }
    } else if (message.type === 'assistant' && message.error) {
      signedOut = message.error === 'authentication_failed'
    } else if (message.type === 'assistant') {
      for (const block of message.message.content) {
        if (block.type === 'text') {
          show({ id: openText?.id ?? randomUUID(), kind: 'text', text: block.text })
          openText = null
        } else if (block.type === 'tool_use') {
          const action = startAction(block, root ?? folder)
          running.set(action.id, action)
          show(action)
        }
      }
    } else if (message.type === 'user' && typeof message.message.content !== 'string') {
      for (const block of message.message.content) {
        const action = block.type === 'tool_result' && running.get(block.tool_use_id)
        if (action) {
          running.delete(action.id)
          show(completeAction(action, block, message.tool_use_result))
        }
      }
    } else if (message.type === 'result') {
      endTurn(message)
    }
  }

  async function run() {
    let reason = 'Claude Code stopped.'
    try {
      const messages = query({
        prompt: prompts,
        options: {
          cwd: folder,
          resume: resumeId,
          tools: ['Read', 'Grep', 'Glob'],
          disallowedTools: ['mcp__*'],
          permissionMode: 'dontAsk',
          includePartialMessages: true,
          systemPrompt: { type: 'preset', preset: 'claude_code' },
          pathToClaudeCodeExecutable: process.env.ANVIL_CLAUDE_PATH
        }
      })
      for await (const message of messages) handle(message)
    } catch (error) {
      reason = error instanceof Error ? error.message : String(error)
    }
    failRunningActions()
    if (working) showNotice(reason)
    onEvent({ type: 'closed' })
  }

  run()

  return {
    send(text: string) {
      working = true
      prompts.write({
        type: 'user',
        message: { role: 'user', content: text },
        parent_tool_use_id: null
      })
    }
  }
}
