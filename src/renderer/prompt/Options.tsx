import { capitalize } from '../../shared/text'
import { ModelMenu } from '../ui/ModelMenu'
import { EffortSelect, ModeSelect } from '../ui/selects'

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
    efforts && (effort || own === null) && `${effort ? capitalize(effort) : 'Default'} effort`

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
