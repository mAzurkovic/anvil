import { useRef, type ToggleEvent } from 'react'
import { codexProblems } from './ModelMenu'
import { agentName, agents } from './ProviderIcon'

const WARNING_PERCENT = 80

function shownTime(value: string | number) {
  const time = new Date(value)
  const today = time.toDateString() === new Date().toDateString()
  const clock = time.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
  return today ? clock : `${time.toLocaleDateString('en-GB', { weekday: 'short' })} ${clock}`
}

function colorClass(percent: number) {
  return percent >= WARNING_PERCENT ? 'usage-color warning' : 'usage-color'
}

function emptyReason(agent: Agent, missing: boolean, { limits, extra, failed, updatedAt }: Usage) {
  if (missing) return codexProblems.missing
  if (limits.length || extra) return null
  if (failed) return `Anvil cannot get the usage from ${agentName(agent)}.`
  return updatedAt
    ? `${agentName(agent)} gives no plan limits for this account.`
    : 'Loading usage...'
}

function UsageSection({ agent, usage, missing }: {
  agent: Agent
  usage: Usage
  missing: boolean
}) {
  const { plan, limits, extra, failed, updatedAt } = usage
  const reason = emptyReason(agent, missing, usage)

  return (
    <section aria-label={agentName(agent)}>
      <div className="usage-line">
        <h2>{agentName(agent)}</h2>
        {!reason && plan}
      </div>
      {reason && <p>{reason}</p>}
      <ul>
        {limits.map(({ name, percent, resetsAt }) => (
          <li key={name}>
            <div className="usage-line">
              <span>{name}</span>
              <span>{percent}%</span>
            </div>
            <div className="usage-line">
              <div className="usage-bar">
                <div className={colorClass(percent)} style={{ width: `${percent}%` }} />
              </div>
              <span className="usage-reset">{resetsAt && `Resets ${shownTime(resetsAt)}`}</span>
            </div>
          </li>
        ))}
        {extra && (
          <li className="usage-line">
            <span>Extra usage</span>
            <span>{extra}</span>
          </li>
        )}
      </ul>
      {!reason && failed && <p>Last update {shownTime(updatedAt!)}</p>}
    </section>
  )
}

export function UsageRing({ usage, agent, codexProblem, focusPrompt }: {
  usage: StateEvent['usage']
  agent: Agent
  codexProblem: StateEvent['codexProblem']
  focusPrompt: () => void
}) {
  const ring = useRef<HTMLButtonElement>(null)
  const { session } = usage[agent]

  function onToggle({ newState }: ToggleEvent) {
    if (newState === 'open') window.anvil.updateUsage()
    else if (document.activeElement === ring.current) focusPrompt()
  }

  return (
    <>
      <button
        ref={ring}
        type="button"
        className="usage-ring"
        aria-label={session === null ? 'Usage' : `Usage: ${session}%`}
        title="Usage"
        popoverTarget="usage"
      >
        <svg aria-hidden="true" width="28" height="28" viewBox="0 0 28 28">
          <circle cx="14" cy="14" r="12" />
          {session !== null && (
            <>
              <circle
                className={colorClass(session)}
                cx="14"
                cy="14"
                r="12"
                pathLength="100"
                strokeDasharray={`${session} 100`}
                transform="rotate(-90 14 14)"
              />
              <text x="14" y="14">{session}</text>
            </>
          )}
        </svg>
      </button>
      <div id="usage" className="menu usage" role="group" aria-label="Usage" popover="auto" onToggle={onToggle}>
        {agents.map((agent) => (
          <UsageSection
            key={agent}
            agent={agent}
            usage={usage[agent]}
            missing={agent === 'codex' && codexProblem === 'missing'}
          />
        ))}
      </div>
    </>
  )
}
