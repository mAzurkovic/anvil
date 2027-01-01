import type { Query, SlashCommand } from '@anthropic-ai/claude-agent-sdk'
import { openHelper } from './claude'
import type { Terminal } from './terminal'

const IDLE_MS = 60_000

// The types of the SDK do not have this request yet.
type FilesQuery = Query & {
  request(request: { subtype: 'file_suggestions'; query: string }): Promise<{
    response: { suggestions: { path: string }[] }
  }>
}

// Stays open while the user types, because Claude Code then keeps the list of files.
let helper: { folder: string; messages: Promise<Query>; timer?: NodeJS.Timeout } | undefined

function closeHelper() {
  clearTimeout(helper?.timer)
  helper?.messages.then((messages) => messages.close(), () => {})
  helper = undefined
}

function helperFor(folder: string, terminal?: Promise<Terminal>) {
  if (helper?.folder !== folder) {
    closeHelper()
    helper = { folder, messages: openHelper(folder, terminal) }
  }
  clearTimeout(helper!.timer)
  helper!.timer = setTimeout(closeHelper, IDLE_MS)
  return helper!.messages
}

function findCommands(commands: SlashCommand[], typed: string): Completion[] {
  const text = typed.toLowerCase()
  const starts = ({ name, aliases = [] }: SlashCommand) =>
    [name, ...aliases].some((name) => name.toLowerCase().startsWith(text))
  const includes = ({ name }: SlashCommand) => name.toLowerCase().includes(text)
  const first = commands.filter(starts)
  const others = commands.filter((command) => !starts(command) && includes(command))
  return [...first, ...others].map(({ name, description, argumentHint }) => ({
    text: `/${name} `,
    name: `/${name} ${argumentHint}`.trim(),
    description
  }))
}

// Claude Code does not list this command, because Anvil must show its answer.
const sideQuestion: SlashCommand = {
  name: 'btw',
  description: 'Ask a quick question while the work continues',
  argumentHint: '<question>'
}

// A folder has no space after it, so the user can continue with a file in it.
function toFile({ path }: { path: string }): Completion {
  const quote = /\s/.test(path) ? '"' : ''
  const end = path.endsWith('/') ? '' : `${quote} `
  return { text: `@${quote}${path}${end}`, name: path, description: '' }
}

export async function complete(
  folder: string,
  word: string,
  canAskSideQuestion: boolean,
  terminal?: Promise<Terminal>
) {
  try {
    const messages = (await helperFor(folder, terminal)) as FilesQuery
    if (word[0] === '/') {
      const commands = await messages.supportedCommands()
      return findCommands(canAskSideQuestion ? [sideQuestion, ...commands] : commands, word.slice(1))
    }
    const query = word.replace(/^@"?/, '')
    const { response } = await messages.request({ subtype: 'file_suggestions', query })
    return response.suggestions.map(toFile)
  } catch (error) {
    console.error(error)
    closeHelper()
    return []
  }
}
