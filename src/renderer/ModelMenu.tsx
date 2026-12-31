import { useId, useRef, useState, type ReactNode } from 'react'
import { agents, ProviderIcon } from './ProviderIcon'

export const codexProblems = {
  missing: 'ChatGPT needs Codex, which is not installed.',
  failed: 'Anvil cannot get the models from ChatGPT.'
}

export function ModelMenu({
  label, control, agent, model, models, codexProblem, defaultName, fixedAgent, effort, onSelect
}: {
  label: string
  control: ReactNode
  agent: Agent
  model: string | null
  models: StateEvent['models']
  codexProblem: StateEvent['codexProblem']
  defaultName?: string
  fixedAgent?: boolean
  effort?: ReactNode
  onSelect: (choice: Pick<Options, 'agent' | 'model'>) => void
}) {
  const menuId = useId()
  const moreId = useId()
  const moreLine = useRef<HTMLButtonElement>(null)
  const [shown, setShown] = useState(agent)
  const problem = shown === 'codex' && codexProblem
  const first = models[shown].filter(({ extra }) => !extra)
  const more = models[shown].filter(({ extra }) => extra)
  const shownEffort = shown === agent && effort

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
        <svg aria-hidden="true" width="10" height="10" viewBox="0 0 10 10">
          <path d="M2 3.5l3 3 3-3" />
        </svg>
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
            {shown === 'claude' && defaultName && row(null, defaultName)}
            {first.map(({ value, name }) => row(value, name))}
            {problem && <p>{codexProblems[problem]}</p>}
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
                  <svg aria-hidden="true" width="10" height="10" viewBox="0 0 10 10">
                    <path d="M3.5 2l3 3-3 3" />
                  </svg>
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
