import { useLayoutEffect, useRef, type MouseEvent } from 'react'
import { EffortSelect, levelName, ModeSelect, modeName } from './Options'

export function Settings({ defaults, claudeModel, models, sound, onClose }: {
  defaults: ShownOptions
  claudeModel: string | null
  models: Model[]
  sound: boolean
  onClose: () => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const { claude, model, modelName, effort, efforts } = defaults
  const fromClaude = (name?: string | null) => (name ? `${name} (from Claude Code)` : 'Default')
  const listed = model === null || models.some(({ value }) => value === model)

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
              onChange={({ target }) => window.anvil.setDefaults({ model: target.value || null })}
            >
              <option value="">{fromClaude(claudeModel)}</option>
              {models.map(({ value, name }) => <option key={value} value={value}>{name}</option>)}
              {!listed && <option value={model}>{modelName}</option>}
            </select>
          </label>
          {efforts && (
            <label>
              Effort
              <EffortSelect
                effort={effort}
                efforts={efforts}
                unselected={fromClaude(claude?.effort && levelName(claude.effort))}
                onChange={window.anvil.setDefaults}
              />
            </label>
          )}
          <label>
            Permission mode
            <ModeSelect
              options={defaults}
              isNew
              unselected={fromClaude(claude?.mode && modeName(claude.mode))}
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
