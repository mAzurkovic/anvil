const MAX_LENGTH = 120

function plain(markdown: string) {
  return markdown
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/^\s*(?:#{1,6}|>|[-*+]|\d+[.)])\s+/, '')
    .replace(/\*\*|__|`/g, '')
    .trim()
}

function shorten(text: string) {
  const line = text.replace(/\s+/g, ' ').trim()
  return line.length > MAX_LENGTH ? `${line.slice(0, MAX_LENGTH - 1).trimEnd()}…` : line
}

// An answer often ends with a question to the user. If not, its start says the result.
function gist(answer: string) {
  const lines = answer
    .replace(/^(`{3,}|~{3,})[\s\S]*?^\1.*$/gm, '')
    .split('\n')
    .map(plain)
    .filter((line) => /[\p{L}\p{N}]/u.test(line))
  const question = lines.at(-1)?.split(/(?<=[.!?])\s+/).at(-1)
  return question?.endsWith('?') ? question : lines[0]
}

function asks({ title, detail, questions, actionId }: ApprovalItem, items: Map<string, Item>) {
  if (questions?.length) return questions[0].question
  if (title !== 'Run this command?') return title
  const action = items.get(actionId)
  return (action?.kind === 'tool' && action.description) || `Run ${detail}`
}

// What the session wants from the user, in one short line for the Inbox.
export function needOf(items: Map<string, Item>, question: Prompt | null) {
  if (question) return 'Start a new conversation?'
  const list = [...items.values()]
  const open = list.filter(
    (item) => item.kind === 'approval' && item.answer === null && item.blocking !== false
  ) as ApprovalItem[]
  if (open.length) {
    const more = open.length > 1 ? ` (+${open.length - 1} more)` : ''
    return shorten(asks(open[0], items)) + more
  }
  const last = list.findLast(({ kind }) => ['user', 'text', 'notice'].includes(kind)) as TextItem | undefined
  if (!last || last.kind === 'user') return null
  return shorten(gist(last.text) ?? '') || null
}
