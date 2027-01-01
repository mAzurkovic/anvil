import type { Query, SlashCommand } from '@anthropic-ai/claude-agent-sdk'
import { findCommands, toFile } from '../completions'
import { openHelper } from './info'

const IDLE_MS = 60_000

// The types of the SDK do not have this request yet.
type FilesQuery = Query & {
  request(request: { subtype: 'file_suggestions'; query: string }): Promise<{
    response: { suggestions: { path: string }[] }
  }>
}

// Stays open while the user types, because Claude Code then keeps the list of files.
let helper: { folder?: string; messages: Promise<Query>; timer?: NodeJS.Timeout } | undefined

function closeHelper() {
  clearTimeout(helper?.timer)
  helper?.messages.then((messages) => messages.close(), () => {})
  helper = undefined
}

function helperFor(folder?: string) {
  if (!helper || helper.folder !== folder) {
    closeHelper()
    helper = { folder, messages: openHelper(folder) }
  }
  clearTimeout(helper!.timer)
  helper!.timer = setTimeout(closeHelper, IDLE_MS)
  return helper!.messages
}

const sideQuestion: SlashCommand = {
  name: 'btw',
  description: 'Ask a quick question while the work continues',
  argumentHint: '<question>'
}

export async function complete(folder: string | undefined, word: string, canAskSideQuestion: boolean) {
  if (word[0] !== '/' && word[0] !== '@') return []
  try {
    const messages = (await helperFor(folder)) as FilesQuery
    if (word[0] === '/') {
      const commands = await messages.supportedCommands()
      return findCommands(canAskSideQuestion ? [sideQuestion, ...commands] : commands, word.slice(1))
    }
    const query = word.replace(/^@"?/, '')
    const { response } = await messages.request({ subtype: 'file_suggestions', query })
    return response.suggestions.map(({ path }) => toFile(path))
  } catch (error) {
    console.error(error)
    closeHelper()
    return []
  }
}
