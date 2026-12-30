import { useRef, type ToggleEvent } from 'react'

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

function emptyReason({ limits, extra, failed, updatedAt }: Usage) {
  if (limits.length || extra) return null
  if (failed) return 'Anvil cannot get the usage from Claude Code.'
  return updatedAt ? 'Claude Code gives no plan limits for this account.' : 'Loading usage...'
}

export function UsageRing({ usage, focusPrompt }: { usage: Usage; focusPrompt: () => void }) {
  const ring = useRef<HTMLButtonElement>(null)
  const { plan, session, limits, extra, failed, updatedAt } = usage
  const reason = emptyReason(usage)

  function onToggle({ newState }: ToggleEvent) {
    if (newState === 'open') window.anvil.updateUsage()
    else if ([ring.current, document.body].includes(document.activeElement as HTMLElement)) focusPrompt()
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
        <section aria-label="Claude Code">
          <div className="usage-line">
            <h2>Claude Code</h2>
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
      </div>
    </>
  )
}
