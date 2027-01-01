import { useLayoutEffect, useRef, useState, type KeyboardEvent, type MouseEvent } from 'react'
import { ProviderIcon } from '../ui/ProviderIcon'
import { StateDot } from '../ui/StateDot'

const plain = (text: string) => text.normalize().toLowerCase()

export function Search({ state: { workspaces, sessions }, onClose }: {
  state: StateEvent
  onClose: () => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [text, setText] = useState('')
  const [selectedId, setSelectedId] = useState<string>()

  const query = plain(text.trim())
  const results = [
    ...workspaces.map(({ id, name, color, front }) => ({
      id,
      name,
      detail: 'Workspace',
      sessionId: front,
      mark: <span className="color" style={{ background: color }} />,
      icon: null
    })),
    ...workspaces.flatMap((workspace) =>
      sessions
        .filter(({ workspaceId }) => workspaceId === workspace.id)
        .map((session) => ({
          id: session.id,
          name: session.title,
          detail: workspace.name,
          sessionId: session.id,
          mark: <StateDot sessions={[session]} />,
          icon: <ProviderIcon provider={session.options.agent} />
        }))
    )
  ].filter(({ name }) => plain(name).includes(query))
  const selected = results.find(({ id }) => id === selectedId) ?? results[0]

  useLayoutEffect(() => dialog.current!.showModal(), [])

  useLayoutEffect(() => {
    dialog.current!.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' })
  }, [selected?.id, text])

  function open(sessionId: string) {
    window.anvil.showSession(sessionId)
    onClose()
  }

  function onKeyDown(event: KeyboardEvent) {
    if (event.nativeEvent.isComposing || !['ArrowDown', 'ArrowUp', 'Enter'].includes(event.key)) return
    event.preventDefault()
    if (!selected) return
    if (event.key === 'Enter') return event.repeat || open(selected.sessionId)
    const next = results[results.indexOf(selected) + (event.key === 'ArrowDown' ? 1 : -1)]
    if (next) setSelectedId(next.id)
  }

  function onMouseDown(event: MouseEvent) {
    if (event.target instanceof HTMLInputElement) return
    event.preventDefault()
    if (event.target === dialog.current && event.detail < 2) onClose()
  }

  // Escape sends cancel immediately, but close only later. Until then, Anvil ignores shortcuts.
  return (
    <dialog
      ref={dialog}
      className="search"
      aria-label="Search"
      onCancel={onClose}
      onClose={onClose}
      onMouseDown={onMouseDown}
    >
      <input
        role="combobox"
        aria-label="Search sessions and workspaces"
        aria-expanded={results.length > 0}
        aria-controls="search-results"
        aria-activedescendant={selected && `result-${selected.id}`}
        placeholder="Search sessions and workspaces"
        value={text}
        onChange={({ target }) => {
          setText(target.value)
          setSelectedId(undefined)
        }}
        onKeyDown={onKeyDown}
      />
      <div id="search-results" className="results" role="listbox" aria-label="Results" tabIndex={-1}>
        {results.map(({ id, name, detail, sessionId, mark, icon }) => (
          <div
            key={id}
            id={`result-${id}`}
            className="result"
            role="option"
            aria-selected={id === selected.id}
            onClick={() => open(sessionId)}
          >
            <span className="result-mark">{mark}</span>
            <div className="result-text">
              <div className="result-name">{name}</div>
              <div className="result-detail">{detail}</div>
            </div>
            {icon}
          </div>
        ))}
      </div>
      <p role="status">{!results.length && 'No sessions or workspaces match.'}</p>
    </dialog>
  )
}
