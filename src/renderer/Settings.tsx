import { useLayoutEffect, useRef, type MouseEvent } from 'react'
import { EffortSelect, ModeSelect } from './Options'

export function Settings({ defaults, models, onClose }: {
  defaults: ShownOptions
  models: Model[]
  onClose: () => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const { model, modelName, effort, efforts } = defaults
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
              <option value="">Default</option>
              {models.map(({ value, name }) => <option key={value} value={value}>{name}</option>)}
              {!listed && <option value={model}>{modelName}</option>}
            </select>
          </label>
          {efforts && (
            <label>
              Effort
              <EffortSelect effort={effort} efforts={efforts} onChange={window.anvil.setDefaults} />
            </label>
          )}
          <label>
            Permission mode
            <ModeSelect options={defaults} isNew onChange={window.anvil.setDefaults} />
          </label>
        </fieldset>
      </div>
    </dialog>
  )
}
