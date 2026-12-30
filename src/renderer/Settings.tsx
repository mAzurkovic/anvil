import { useLayoutEffect, useRef, type MouseEvent } from 'react'
import { codexProblems, EffortSelect, levelName, ModeSelect, modeName } from './Options'
import { agentName, agents } from './ProviderIcon'

export function Settings({ defaults, claudeModel, models, codexProblem, onClose }: {
  defaults: ShownOptions
  claudeModel: string | null
  models: StateEvent['models']
  codexProblem: StateEvent['codexProblem']
  onClose: () => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const { own, agent, model, modelName, effort, efforts } = defaults
  const from = (agent: Agent, name?: string | null) =>
    name ? `${name} (from ${agentName(agent)})` : 'Default'
  const listed = model === null || models[agent].some(({ value }) => value === model)

  function selectModel(model: string | null) {
    const isCodex = models.codex.some(({ value }) => value === model)
    window.anvil.setDefaults({ agent: isCodex ? 'codex' : 'claude', model })
  }

  useLayoutEffect(() => dialog.current!.showModal(), [])

  function onMouseDown(event: MouseEvent) {
    if (event.target !== dialog.current) return
    event.preventDefault()
    if (event.detail < 2) onClose()
  }

  return (
    <dialog ref={dialog} aria-label="Settings" onClose={onClose} onMouseDown={onMouseDown}>
      <div className="settings">
        <h2>Settings</h2>
        <fieldset>
          <legend>Defaults for new sessions</legend>
          <label>
            Model
            <select
              value={model ?? ''}
              onChange={({ target }) => selectModel(target.value || null)}
            >
              <option value="">{from('claude', claudeModel)}</option>
              {agents.map((group) => (
                <optgroup key={group} label={agentName(group)}>
                  {models[group].map(({ value, name }) => (
                    <option key={value} value={value}>{name}</option>
                  ))}
                  {group === 'codex' && codexProblem && (
                    <option disabled>{codexProblems[codexProblem]}</option>
                  )}
                </optgroup>
              ))}
              {!listed && <option value={model}>{modelName}</option>}
            </select>
          </label>
          {efforts && (
            <label>
              Effort
              <EffortSelect
                effort={effort}
                efforts={efforts}
                unselected={from(agent, own?.effort && levelName(own.effort))}
                onChange={window.anvil.setDefaults}
              />
            </label>
          )}
          <label>
            Permission mode
            <ModeSelect
              options={defaults}
              isNew
              unselected={from(agent, own?.mode && modeName(own.mode))}
              onChange={window.anvil.setDefaults}
            />
          </label>
        </fieldset>
      </div>
    </dialog>
  )
}
