import { useId, useRef, useState, type ReactNode } from 'react'
import { hasDefaultModelRow } from '../../shared/providers'
import { Icon } from './Icon'
import { agentName, agents, ProviderIcon } from './ProviderIcon'

const missingMessages: Record<Agent, string> = {
  claude: 'Anvil cannot find Claude Code.',
  codex: 'ChatGPT needs Codex, which is not installed.',
  antigravity: 'Antigravity needs agy, which is not installed.'
}

const signedOutMessages: Record<Agent, string> = {
  claude: 'Sign in to Claude Code in the terminal.',
  codex: 'Sign in to ChatGPT: run `codex login` in the terminal.',
  antigravity: 'Sign in to Antigravity: run `agy` in the terminal.'
}

export function problemText(agent: Agent, problem: AgentProblem) {
  if (problem === 'missing') return missingMessages[agent]
  if (problem === 'signedOut') return signedOutMessages[agent]
  return `Anvil cannot get the models from ${agentName(agent)}.`
}

export function ModelMenu({
  label, control, agent, model, models, problems, defaultName, fixedAgent, effort, onSelect
}: {
  label: string
  control: ReactNode
  agent: Agent
  model: string | null
  models: StateEvent['models']
  problems: StateEvent['problems']
  defaultName?: string | ((agent: Agent) => string | undefined)
  fixedAgent?: boolean
  effort?: ReactNode
  onSelect: (choice: Pick<Options, 'agent' | 'model'>) => void
}) {
  const menuId = useId()
  const moreId = useId()
  const moreLine = useRef<HTMLButtonElement>(null)
  const [shown, setShown] = useState(agent)
  const problem = problems[shown]
  const first = models[shown].filter(({ extra }) => !extra)
  const more = models[shown].filter(({ extra }) => extra)
  const shownEffort = shown === agent && effort
  const shownDefault = typeof defaultName === 'function' ? defaultName(shown) : defaultName

  function isSelected(value: string | null) {
    return shown === agent && value === model
  }

  function row(value: string | null, name: string) {
    return (
      <button
        key={value}
        type="button"
        aria-pressed={isSelected(value)}
        popoverTarget={menuId}
        onClick={() => onSelect({ agent: shown, model: value })}
      >
        {name}
      </button>
    )
  }

  return (
    <>
      <button type="button" className="model-control" aria-label={label} popoverTarget={menuId}>
        {control}
        <Icon size={10}>
          <path d="M2 3.5l3 3 3-3" />
        </Icon>
      </button>
      <div
        id={menuId}
        className="menu model-menu"
        popover="auto"
        onBeforeToggle={({ newState }) => {
          if (newState === 'open') setShown(agent)
        }}
      >
        {!fixedAgent && (
          <div className="providers" role="group" aria-label="Provider">
            {agents.map((provider) => (
              <button
                key={provider}
                type="button"
                aria-pressed={provider === shown}
                onClick={() => setShown(provider)}
              >
                <ProviderIcon provider={provider} />
              </button>
            ))}
          </div>
        )}
        <div className="models">
          <div role="group" aria-label="Model">
            {hasDefaultModelRow(shown) && shownDefault && row(null, shownDefault)}
            {first.map(({ value, name }) => row(value, name))}
            {problem && <p>{problemText(shown, problem)}</p>}
          </div>
          {(shownEffort || more.length > 0) && (
            <div className="models-end">
              {shownEffort}
              {more.length > 0 && (
                <button
                  ref={moreLine}
                  type="button"
                  aria-current={more.some(({ value }) => isSelected(value)) || undefined}
                  popoverTarget={moreId}
                >
                  More models
                  <Icon size={10}>
                    <path d="M3.5 2l3 3-3 3" />
                  </Icon>
                </button>
              )}
            </div>
          )}
        </div>
      </div>
      <div
        key={shown}
        id={moreId}
        className="menu more-models"
        role="group"
        aria-label="More models"
        popover="auto"
        onBeforeToggle={({ currentTarget, newState }) => {
          if (newState === 'closed' && currentTarget.contains(document.activeElement)) {
            moreLine.current?.focus()
          }
        }}
        onToggle={({ currentTarget, newState }) => {
          if (newState === 'open') currentTarget.querySelector('button')?.focus()
        }}
      >
        {more.map(({ value, name }) => row(value, name))}
      </div>
    </>
  )
}
