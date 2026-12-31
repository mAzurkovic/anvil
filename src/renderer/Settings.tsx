import { useLayoutEffect, useRef, useState, type MouseEvent } from 'react'
import { themes } from '../themes'
import { EffortSelect, levelName, ModeSelect, modeName } from './Options'
import { CloseButton } from './Tabs'

const sections = [
  {
    name: 'General',
    icon: (
      <>
        <path d="M2 5h6M12 5h2M2 11h2M8 11h6" />
        <circle cx="10" cy="5" r="2" />
        <circle cx="6" cy="11" r="2" />
      </>
    )
  },
  {
    name: 'Appearance',
    icon: (
      <>
        <circle cx="8" cy="8" r="6" />
        <path d="M8 2v12M8 5h4.8M8 8h6M8 11h4.8" />
      </>
    )
  }
]

export function Settings({ state: { defaults, claudeModel, models, theme }, onClose }: {
  state: StateEvent
  onClose: () => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [section, setSection] = useState(sections[0].name)
  const { claude, model, modelName, effort, efforts } = defaults
  const fromClaude = (name?: string | null) => (name ? `${name} (from Claude Code)` : 'Default')
  const listed = model === null || models.some(({ value }) => value === model)

  useLayoutEffect(() => {
    dialog.current!.showModal()
    dialog.current!.querySelector('select')!.focus()
  }, [])

  function onMouseDown(event: MouseEvent) {
    if (event.target !== dialog.current) return
    event.preventDefault()
    if (event.detail < 2) onClose()
  }

  return (
    <dialog ref={dialog} aria-label="Settings" onClose={onClose} onMouseDown={onMouseDown}>
      <div className="settings">
        <div className="settings-bar">
          <h2>Settings</h2>
          <CloseButton label="Close Settings" title="Close" onClick={onClose} />
        </div>
        <div className="settings-body">
          <nav aria-label="Settings sections">
            {sections.map(({ name, icon }) => (
              <button
                key={name}
                type="button"
                aria-current={name === section}
                onClick={() => setSection(name)}
              >
                <svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16">{icon}</svg>
                {name}
              </button>
            ))}
          </nav>
          {section === 'General' ? (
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
          ) : (
            <fieldset>
              <legend>Appearance</legend>
              <label>
                Theme
                <select value={theme} onChange={({ target }) => window.anvil.setTheme(target.value)}>
                  {themes.map(({ value, name }) => <option key={value} value={value}>{name}</option>)}
                </select>
              </label>
            </fieldset>
          )}
        </div>
      </div>
    </dialog>
  )
}
