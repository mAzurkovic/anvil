import { ModelMenu } from './ModelMenu'

const modes = [
  { value: 'default', name: 'Ask' },
  { value: 'acceptEdits', name: 'Accept edits' },
  { value: 'plan', name: 'Plan' },
  { value: 'auto', name: 'Auto' }
]

const reportedModes: Record<string, string> = { fullAccess: 'Full access', custom: 'Custom' }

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
      <ModelMenu
        label={`Model and effort: ${[shownModel, shownEffort].filter(Boolean).join(', ')}`}
        control={<><b>{shownModel}</b>{shownEffort && ` · ${shownEffort}`}</>}
        agent={agent}
        model={model}
        models={models}
        codexProblem={codexProblem}
        defaultName={own && agent === 'claude' ? undefined : 'Default model'}
        fixedAgent={!isNew}
        effort={efforts && (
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
        onSelect={change}
      />
    </div>
  )
}
