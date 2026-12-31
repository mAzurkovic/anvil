import { useEffect, useState } from 'react'
import { agentColor } from './ProviderIcon'

const verbs: Record<string, string> = {
  Agent: 'Waiting for a subagent',
  Task: 'Waiting for a subagent',
  Bash: 'Running a command',
  Read: 'Reading a file',
  Edit: 'Editing a file',
  Write: 'Editing a file',
  NotebookEdit: 'Editing a file',
  Grep: 'Searching',
  Glob: 'Searching',
  WebSearch: 'Searching the web',
  WebFetch: 'Reading a web page'
}

export function shownDuration(startedAt: number, endedAt: number) {
  const seconds = Math.max(1, Math.round((endedAt - startedAt) / 1000))
  const minutes = Math.floor(seconds / 60)
  if (minutes >= 60) return `${Math.floor(minutes / 60)}h ${minutes % 60}m`
  return minutes ? `${minutes}m ${seconds % 60}s` : `${seconds}s`
}

function Timer({ since }: { since: number }) {
  const [now, setNow] = useState(Date.now)

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [])

  return <span className="work-time">{shownDuration(since, now)}</span>
}

export function WorkStatus({ session, items }: { session: Session; items: Item[] }) {
  const { state, workingSince, activity, background } = session
  if (state === 'needs') return null
  if (workingSince === null && !background.length) return null
  const action = items.findLast((item) => item.kind === 'tool' && item.state === 'running') as
    | ToolItem
    | undefined
  const doing = action ? (verbs[action.name] ?? 'Using a tool') : (activity ?? 'Thinking')
  const others = background.length > 1 ? ` and ${background.length - 1} more` : ''

  return (
    <div className="work-status" role="status">
      <span className="work-dots" aria-hidden="true" style={{ color: agentColor(session.options.agent) }}>
        <i /><i /><i />
      </span>
      {workingSince === null ? (
        <span className="work-text">Still running in the background: {background[0]}{others}</span>
      ) : (
        <>
          <span className="work-text">{doing}</span>
          <Timer since={workingSince} />
        </>
      )}
    </div>
  )
}
