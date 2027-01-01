import { useLayoutEffect, useRef, useState, type MouseEvent } from 'react'
import { themes } from '../../shared/themes'
import { CloseButton } from '../ui/buttons'
import { Icon, slidersIcon } from '../ui/Icon'
import { ModelMenu } from '../ui/ModelMenu'
import { agentName } from '../ui/ProviderIcon'
import { effortName, EffortSelect, ModeSelect, modeName } from '../ui/selects'

const sections = [
  { name: 'General', icon: slidersIcon },
  {
    name: 'Appearance',
    icon: (
      <>
        <circle cx="8" cy="8" r="6" />
        <path d="M8 2v12M8 5h4.8M8 8h6M8 11h4.8" />
      </>
    )
  },
  {
    name: 'Alerts',
    icon: <path d="M4 11.5V7a4 4 0 0 1 8 0v4.5h1.5h-11zM6.5 14h3" />
  }
]

const { dataset } = document.documentElement
let latestTheme: string

async function selectTheme(theme: string) {
  latestTheme = theme
  if (theme !== 'system') dataset.theme = theme
  await window.anvil.setTheme(theme)
  if (theme === latestTheme) dataset.theme = theme
}

export function Settings({ state: { defaults, defaultModels, models, problems, sound }, onClose }: {
  state: StateEvent
  onClose: () => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [section, setSection] = useState(sections[0].name)
  const { own, agent, model, modelName, effort, efforts } = defaults
  const from = (provider: Agent, name?: string | null) =>
    name ? `${name} (from ${agentName(provider)})` : 'Default'
  const defaultLabel = (provider: Agent) => from(provider, defaultModels[provider])
  const shownModel = model === null ? defaultLabel(agent) : modelName

  useLayoutEffect(() => {
    dialog.current!.showModal()
    dialog.current!.querySelector<HTMLElement>('.model-control')!.focus()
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
                <Icon>{icon}</Icon>
                {name}
              </button>
            ))}
          </nav>
          {section === 'General' ? (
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
                  problems={problems}
                  defaultName={defaultLabel}
                  onSelect={window.anvil.setDefaults}
                />
              </div>
              {efforts && (
                <label>
                  Effort
                  <EffortSelect
                    agent={agent}
                    effort={effort}
                    efforts={efforts}
                    unselected={from(agent, own?.effort && effortName(agent, own.effort))}
                    onChange={window.anvil.setDefaults}
                  />
                </label>
              )}
              <label>
                Permission mode
                <ModeSelect
                  options={defaults}
                  isNew
                  unselected={from(agent, own?.mode && modeName(agent, own.mode))}
                  onChange={window.anvil.setDefaults}
                />
              </label>
            </fieldset>
          ) : section === 'Appearance' ? (
            <fieldset>
              <legend>Appearance</legend>
              <label>
                Theme
                <select defaultValue={dataset.theme} onChange={({ target }) => selectTheme(target.value)}>
                  {themes.map(({ value, name }) => <option key={value} value={value}>{name}</option>)}
                </select>
              </label>
            </fieldset>
          ) : (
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
          )}
        </div>
      </div>
    </dialog>
  )
}
