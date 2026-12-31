import { useLayoutEffect, useRef, type MouseEvent } from 'react'
import { ModelMenu } from './ModelMenu'
import { EffortSelect, levelName, ModeSelect, modeName } from './Options'
import { agentName } from './ProviderIcon'

export function Settings({ defaults, claudeModel, models, codexProblem, sound, onClose }: {
  defaults: ShownOptions
  claudeModel: string | null
  models: StateEvent['models']
  codexProblem: StateEvent['codexProblem']
  sound: boolean
  onClose: () => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const { own, agent, model, modelName, effort, efforts } = defaults
  const from = (agent: Agent, name?: string | null) =>
    name ? `${name} (from ${agentName(agent)})` : 'Default'
  const claudeDefault = from('claude', claudeModel)
  const shownModel = model === null ? claudeDefault : modelName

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
          <div className="settings-line">
            Model
            <ModelMenu
              label={`Model: ${shownModel}`}
              control={shownModel}
              agent={agent}
              model={model}
              models={models}
              codexProblem={codexProblem}
              defaultName={claudeDefault}
              onSelect={window.anvil.setDefaults}
            />
          </div>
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
        <fieldset>
          <legend>Alerts</legend>
          <label>
            Sound when a session needs you or is ready
            <input
              type="checkbox"
              role="switch"
              checked={sound}
              onChange={({ target }) => window.anvil.setSound(target.checked)}
            />
          </label>
        </fieldset>
      </div>
    </dialog>
  )
}
