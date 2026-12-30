import { agentName, agents } from './ProviderIcon'

const modes = [
  { value: 'default', name: 'Ask' },
  { value: 'acceptEdits', name: 'Accept edits' },
  { value: 'plan', name: 'Plan' },
  { value: 'auto', name: 'Auto' }
]

const reportedModes: Record<string, string> = { fullAccess: 'Full access', custom: 'Custom' }

export const codexProblems = {
  missing: 'Codex is not installed',
  failed: 'Anvil cannot get the models from Codex.'
}

export function levelName(level: string) {
  return level[0].toUpperCase() + level.slice(1)
}

export function modeName(mode: string) {
  return modes.find(({ value }) => value === mode)?.name ?? reportedModes[mode] ?? mode
}

export function ModeSelect({ options: { mode, auto }, isNew, unselected, onChange }: {
  options: ShownOptions
  isNew: boolean
  unselected?: string
  onChange: (patch: Partial<Options>) => void
}) {
  const offeredModes = modes.filter(({ value }) => value !== 'auto' || auto)
  const modeOffered = offeredModes.some(({ value }) => value === mode)

  return (
    <select
      aria-label="Permission mode"
      value={mode ?? ''}
      onChange={({ target }) => onChange({ mode: target.value || null })}
    >
      {unselected && <option value="" hidden={!isNew}>{unselected}</option>}
      {offeredModes.map(({ value, name }) => <option key={value} value={value}>{name}</option>)}
      {mode !== null && !modeOffered && (
        <option value={mode} hidden>
          {modeName(mode)}
        </option>
      )}
    </select>
  )
}

export function EffortSelect({ effort, efforts, unselected, onChange }: {
  effort: string | null
  efforts: string[]
  unselected?: string
  onChange: (patch: Partial<Options>) => void
}) {
  return (
    <select
      value={effort ?? ''}
      onChange={({ target }) => onChange({ effort: target.value || null })}
    >
      {unselected && <option value="">{unselected}</option>}
      {efforts.map((level) => <option key={level} value={level}>{levelName(level)}</option>)}
      {effort !== null && !efforts.includes(effort) && (
        <option value={effort} hidden>{levelName(effort)}</option>
      )}
    </select>
  )
}

export function Options({ session, models, codexProblem }: {
  session: Session
  models: StateEvent['models']
  codexProblem: StateEvent['codexProblem']
}) {
  const { own, agent, model, modelName, effort, efforts, mode } = session.options
  const isNew = session.state === 'new'
  const groups = isNew ? agents : [agent]
  const defaultModel = { value: null, name: 'Default model' }
  const menuId = `options-${session.id}`
  // "Default" shows only if the agent does not say what it uses.
  const unselected = own === undefined ? '…' : 'Default'
  const shownModel = modelName ?? (own === undefined ? '…' : 'Default model')
  const shownEffort =
    efforts && (effort || own === null) && `${effort ? levelName(effort) : 'Default'} effort`

  function change(patch: Partial<Options>) {
    window.anvil.setOptions(session.id, patch)
  }

  return (
    <div className="session-options">
      <label>
        {isNew && mode === null && 'Mode: '}
        <ModeSelect
          options={session.options}
          isNew={isNew}
          unselected={own && mode ? undefined : unselected}
          onChange={change}
        />
      </label>
      <button
        type="button"
        aria-label={`Model and effort: ${[shownModel, shownEffort].filter(Boolean).join(', ')}`}
        popoverTarget={menuId}
      >
        <b>{shownModel}</b>
        {shownEffort && ` · ${shownEffort}`}
        <svg aria-hidden="true" width="10" height="10" viewBox="0 0 10 10">
          <path d="M2 3.5l3 3 3-3" />
        </svg>
      </button>
      <div id={menuId} className={isNew ? 'menu' : 'menu above'} popover="auto">
        <div role="group" aria-label="Model">
          {groups.map((group) => (
            <div key={group} role="group" aria-label={agentName(group)}>
              <div className="model-group">{agentName(group)}</div>
              {[
                ...(group === 'claude' && !(own && agent === 'claude') ? [defaultModel] : []),
                ...models[group]
              ].map(({ value, name }) => (
                <button
                  key={value}
                  type="button"
                  aria-pressed={group === agent && value === model}
                  popoverTarget={menuId}
                  onClick={() => change({ agent: group, model: value })}
                >
                  {name}
                </button>
              ))}
              {group === 'codex' && codexProblem && (
                <div className="codex-problem">{codexProblems[codexProblem]}</div>
              )}
            </div>
          ))}
        </div>
        {efforts && (
          <label className="effort">
            Effort
            <EffortSelect
              effort={effort}
              efforts={efforts}
              unselected={own && effort ? undefined : unselected}
              onChange={change}
            />
          </label>
        )}
      </div>
    </div>
  )
}
