import { capitalize } from '../../shared/text'

const kindsOfWork = [
  { tools: ['Read'], verb: 'read', unit: 'file' },
  { tools: ['Grep', 'Glob', 'WebSearch'], verb: 'searched', unit: 'time' },
  { tools: ['Edit', 'Write', 'NotebookEdit'], verb: 'edited', unit: 'file' },
  { tools: ['Bash'], verb: 'ran', unit: 'command' },
  { tools: ['AskUserQuestion'], verb: 'asked', unit: 'time' }
]

// "mcp__claude_ai_Slack__read_thread" is a tool of Slack.
function providerOf(name: string) {
  const server = /^mcp__(?:claude_ai_)?(.+?)__/.exec(name)?.[1]
  return server?.replaceAll('_', ' ') ?? name
}

export function groupTitle(actions: ToolItem[]) {
  const count = (total: number, unit: string) => `${total} ${unit}${total === 1 ? '' : 's'}`
  const known = kindsOfWork.flatMap(({ tools, verb, unit }) => {
    const used = actions.filter(({ name }) => tools.includes(name))
    const total = unit === 'file' ? new Set(used.map(({ summary }) => summary)).size : used.length
    return total ? `${verb} ${count(total, unit)}` : []
  })
  const others = Map.groupBy(
    actions.filter(({ name }) => !kindsOfWork.some(({ tools }) => tools.includes(name))),
    ({ name }) => providerOf(name)
  )
  const used = [...others].map(([name, { length }]) => `used ${name} ${count(length, 'time')}`)
  return capitalize([...known, ...used].join(', '))
}

export function groupState(actions: ToolItem[]) {
  const running = actions.findLast(({ state }) => state === 'running')
  if (running?.description) return running.description
  if (running) return `${providerOf(running.name)} ${running.summary}`.trim()
  const failed = actions.filter(({ state }) => state === 'failed').length
  const denied = actions.filter(({ state }) => state === 'denied').length
  return [failed && `${failed} failed`, denied && `${denied} denied`].filter(Boolean).join(', ')
}
