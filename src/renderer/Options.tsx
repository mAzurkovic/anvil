const modes = [
  { value: 'default', name: 'Ask' },
  { value: 'acceptEdits', name: 'Accept edits' },
  { value: 'plan', name: 'Plan' },
  { value: 'auto', name: 'Auto' }
]

function levelName(level: string) {
  return level[0].toUpperCase() + level.slice(1)
}

export function ModeSelect({ options: { mode, auto }, isNew, onChange }: {
  options: ShownOptions
  isNew: boolean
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
      {(isNew || mode === null) && <option value="" hidden={!isNew}>Default</option>}
      {offeredModes.map(({ value, name }) => <option key={value} value={value}>{name}</option>)}
      {mode !== null && !modeOffered && (
        <option value={mode} hidden>
          {modes.find(({ value }) => value === mode)?.name ?? mode}
        </option>
      )}
    </select>
  )
}

export function EffortSelect({ effort, efforts, onChange }: {
  effort: string | null
  efforts: string[]
  onChange: (patch: Partial<Options>) => void
}) {
  return (
    <select
      value={effort ?? ''}
      onChange={({ target }) => onChange({ effort: target.value || null })}
    >
      <option value="">Default</option>
      {efforts.map((level) => <option key={level} value={level}>{levelName(level)}</option>)}
      {effort !== null && !efforts.includes(effort) && (
        <option value={effort} hidden>{levelName(effort)}</option>
      )}
    </select>
  )
}

export function Options({ session, models }: { session: Session; models: Model[] }) {
  const { model, modelName, effort, efforts, mode } = session.options
  const isNew = session.state === 'new'
  const menuId = `options-${session.id}`
  const shownModel = modelName ?? 'Default model'
  const shownEffort = efforts && `${effort ? levelName(effort) : 'Default'} effort`

  function change(patch: Partial<Options>) {
    window.anvil.setOptions(session.id, patch)
  }

  return (
    <div className="session-options">
      <label>
        {isNew && mode === null && 'Mode: '}
        <ModeSelect options={session.options} isNew={isNew} onChange={change} />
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
          {[{ value: null, name: 'Default model' }, ...models].map(({ value, name }) => (
            <button
              key={value}
              type="button"
              aria-pressed={value === model}
              popoverTarget={menuId}
              onClick={() => change({ model: value })}
            >
              {name}
            </button>
          ))}
        </div>
        {efforts && (
          <label className="effort">
            Effort
            <EffortSelect effort={effort} efforts={efforts} onChange={change} />
          </label>
        )}
      </div>
    </div>
  )
}
