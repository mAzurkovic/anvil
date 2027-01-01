import { capitalize } from '../../shared/text'

const modes = [
  { value: 'default', name: 'Ask' },
  { value: 'acceptEdits', name: 'Accept edits' },
  { value: 'plan', name: 'Plan' },
  { value: 'auto', name: 'Auto' }
]

const reportedModes: Record<string, string> = { fullAccess: 'Full access', custom: 'Custom' }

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
      {efforts.map((level) => <option key={level} value={level}>{capitalize(level)}</option>)}
      {effort !== null && !efforts.includes(effort) && (
        <option value={effort} hidden>{capitalize(effort)}</option>
      )}
    </select>
  )
}
