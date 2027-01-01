import { effortName, modeName } from '../../shared/providers'

export { effortName, modeName }

export function ModeSelect({ options: { agent, mode, modes }, isNew, unselected, onChange }: {
  options: ShownOptions
  isNew: boolean
  unselected?: string
  onChange: (patch: Partial<Options>) => void
}) {
  return (
    <select
      aria-label="Permission mode"
      value={mode ?? ''}
      onChange={({ target }) => onChange({ mode: target.value || null })}
    >
      {unselected && <option value="" hidden={!isNew}>{unselected}</option>}
      {modes.map((value) => <option key={value} value={value}>{modeName(agent, value)}</option>)}
      {mode !== null && !modes.includes(mode) && (
        <option value={mode} hidden>{modeName(agent, mode)}</option>
      )}
    </select>
  )
}

export function EffortSelect({ agent, effort, efforts, unselected, onChange }: {
  agent: Agent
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
      {efforts.map((level) => (
        <option key={level} value={level}>{effortName(agent, level)}</option>
      ))}
      {effort !== null && !efforts.includes(effort) && (
        <option value={effort} hidden>{effortName(agent, effort)}</option>
      )}
    </select>
  )
}
