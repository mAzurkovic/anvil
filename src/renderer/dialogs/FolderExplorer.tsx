import { Fragment, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type MouseEvent } from 'react'
import { CloseButton } from '../ui/buttons'
import { Icon } from '../ui/Icon'

const plain = (text: string) => text.normalize().toLowerCase()
const inHome = (path: string, home: string) => Boolean(home && home !== '/' && `${path}/`.startsWith(`${home}/`))
const shorten = (path: string, home: string) => (inHome(path, home) ? `~${path.slice(home.length)}` : path)

function pathSegments(path: string, home: string) {
  if (inHome(path, home)) {
    const rest = path.slice(home.length).split('/').filter(Boolean)
    return [
      { label: '~', path: home },
      ...rest.map((label, index) => ({ label, path: `${home}/${rest.slice(0, index + 1).join('/')}` }))
    ]
  }
  const parts = path.split('/').filter(Boolean)
  return [
    { label: '/', path: '/' },
    ...parts.map((label, index) => ({ label, path: `/${parts.slice(0, index + 1).join('/')}` }))
  ]
}

function parentPath(path: string) {
  if (!path || path === '/') return '/'
  const index = path.lastIndexOf('/')
  return index <= 0 ? '/' : path.slice(0, index)
}

export function FolderExplorer({ sessionId, onClose }: {
  sessionId: string
  onClose: () => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const filterRef = useRef<HTMLInputElement>(null)
  const pathInputRef = useRef<HTMLInputElement>(null)
  const breadcrumbsRef = useRef<HTMLElement>(null)
  const requestId = useRef(0)
  const confirming = useRef(false)
  const currentPath = useRef('')

  const [listing, setListing] = useState<FolderListing | null>(null)
  const [loading, setLoading] = useState(true)
  const [filter, setFilter] = useState('')
  const [showHidden, setShowHidden] = useState(false)
  const [selected, setSelected] = useState<string | null>(null)
  const [editingPath, setEditingPath] = useState(false)
  const [pathInput, setPathInput] = useState('')
  const [pathError, setPathError] = useState<string | null>(null)

  const path = listing?.path ?? ''
  const home = listing?.home ?? ''
  const entries = listing?.entries ?? []
  const loadError = listing?.error ?? null
  const query = plain(filter)
  const visibleEntries = entries.filter(
    (entry) => (showHidden || !entry.name.startsWith('.')) && (!query || plain(entry.name).includes(query))
  )
  const visibleFolders = visibleEntries.filter((entry) => entry.folder)
  const selectedEntry = visibleFolders.find((entry) => entry.name === selected) ?? null
  const selectedIndex = selectedEntry ? visibleEntries.indexOf(selectedEntry) : -1
  const canSelect = listing !== null && !loading && !loadError
  const canGoUp = path !== '' && path !== '/'
  const segments = path ? pathSegments(path, home) : []

  async function load(target?: string, options?: { fromInput?: boolean; base?: string }) {
    const id = ++requestId.current
    if (!options?.fromInput) setLoading(true)
    const result = await window.anvil.listFolder(sessionId, target, options?.base)
    if (id !== requestId.current) return
    setLoading(false)
    if (result.listing) {
      const changedFolder = currentPath.current !== result.listing.path
      currentPath.current = result.listing.path
      setListing(result.listing)
      setEditingPath(false)
      setPathError(null)
      if (changedFolder) {
        setFilter('')
        setSelected(null)
      }
      filterRef.current?.focus()
      return
    }
    setPathError(result.error ?? 'Anvil cannot open this folder.')
  }

  useLayoutEffect(() => {
    dialog.current!.showModal()
    filterRef.current?.focus()
  }, [])

  useEffect(() => void load(), [sessionId])

  useLayoutEffect(() => {
    if (editingPath) {
      pathInputRef.current?.focus()
      pathInputRef.current?.select()
    } else if (breadcrumbsRef.current) {
      breadcrumbsRef.current.scrollLeft = breadcrumbsRef.current.scrollWidth
    }
  }, [path, editingPath])

  useLayoutEffect(() => {
    dialog.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' })
  }, [selectedEntry?.path])

  function startEditingPath() {
    if (!path) return
    setPathInput(shorten(path, home))
    setPathError(null)
    setEditingPath(true)
  }

  function goUp() {
    if (canGoUp) void load(parentPath(path))
  }

  async function confirm() {
    if (!canSelect || confirming.current) return
    confirming.current = true
    await window.anvil.selectFolder(sessionId, selectedEntry?.path ?? path)
    onClose()
  }

  function onPathKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing || event.key !== 'Enter') return
    if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return
    event.preventDefault()
    if (!event.repeat) void load(pathInput.trim(), { fromInput: true, base: path })
  }

  function onKeyDown(event: KeyboardEvent<HTMLDialogElement>) {
    if (event.nativeEvent.isComposing) return
    const inPathInput = event.target === pathInputRef.current
    const onButton = event.target instanceof HTMLButtonElement
    const { key, metaKey, ctrlKey, altKey, shiftKey } = event
    const plainKey = !(metaKey || ctrlKey || altKey || shiftKey)
    const cmd = metaKey && !ctrlKey && !altKey && !shiftKey

    if (cmd && key.toLowerCase() === 'l') {
      event.preventDefault()
      return startEditingPath()
    }
    if (cmd && key === 'ArrowUp') {
      event.preventDefault()
      return goUp()
    }
    if (cmd && key === 'Enter') {
      event.preventDefault()
      if (!event.repeat) void confirm()
      return
    }
    if (inPathInput) return
    if (plainKey && (key === 'ArrowDown' || key === 'ArrowUp')) {
      event.preventDefault()
      if (!visibleFolders.length) return
      const index = selectedEntry ? visibleFolders.indexOf(selectedEntry) : -1
      const next =
        key === 'ArrowDown'
          ? visibleFolders[index < 0 ? 0 : Math.min(index + 1, visibleFolders.length - 1)]
          : visibleFolders[index < 0 ? visibleFolders.length - 1 : Math.max(index - 1, 0)]
      if (next) {
        setSelected(next.name)
        filterRef.current?.focus()
      }
      return
    }
    if (plainKey && key === 'Backspace' && filter === '') {
      event.preventDefault()
      return goUp()
    }
    if (plainKey && key === 'Enter' && !onButton) {
      event.preventDefault()
      if (event.repeat) return
      if (selectedEntry) void load(selectedEntry.path)
      else void confirm()
    }
  }

  function onMouseDown(event: MouseEvent<HTMLDialogElement>) {
    if (event.target === dialog.current) {
      event.preventDefault()
      if (event.detail < 2) onClose()
      return
    }
    if (event.target instanceof Element && event.target.closest('input, button, label')) return
    event.preventDefault()
    if (editingPath && !pathError) {
      setEditingPath(false)
      filterRef.current?.focus()
    }
  }

  function selectRow(name: string) {
    if (editingPath) setEditingPath(false)
    setSelected(name)
    filterRef.current?.focus()
  }

  function openRow(target: string) {
    if (editingPath) setEditingPath(false)
    void load(target)
  }

  return (
    <dialog
      ref={dialog}
      aria-labelledby="folder-explorer-title"
      onCancel={onClose}
      onClose={onClose}
      onKeyDown={onKeyDown}
      onMouseDown={onMouseDown}
    >
      <div className="folder-explorer">
        <div className="folder-explorer-bar">
          <h2 id="folder-explorer-title">Select a folder</h2>
          <CloseButton label="Close folder explorer" title="Close" onClick={onClose} />
        </div>
        <div className="folder-path-bar">
          <button type="button" className="folder-up" aria-label="Up" title="Up" disabled={!canGoUp} onClick={goUp}>
            <Icon size={14} box={16}><path d="M8 13V3M4 7l4-4 4 4" /></Icon>
          </button>
          {editingPath ? (
            <input
              ref={pathInputRef}
              type="text"
              className="folder-path-input path"
              aria-label="Folder path"
              value={pathInput}
              onChange={({ target }) => {
                setPathInput(target.value)
                if (pathError) setPathError(null)
              }}
              onKeyDown={onPathKeyDown}
              onBlur={(event) => {
                if (!document.hasFocus() || pathError) return
                setEditingPath(false)
                if (!event.relatedTarget || !dialog.current?.contains(event.relatedTarget)) {
                  filterRef.current?.focus()
                }
              }}
            />
          ) : (
            <>
              <nav
                ref={breadcrumbsRef}
                className="folder-breadcrumbs"
                aria-label="Current folder"
                onClick={({ target, currentTarget }) => target === currentTarget && startEditingPath()}
              >
                {segments.map((segment, index) => (
                  <Fragment key={segment.path}>
                    {index > (segments[0].label === '/' ? 1 : 0) && (
                      <span className="folder-separator" aria-hidden="true">/</span>
                    )}
                    <button
                      type="button"
                      className="path"
                      onClick={() => {
                        setPathError(null)
                        if (segment.path !== path || loadError) void load(segment.path)
                        else filterRef.current?.focus()
                      }}
                    >
                      {segment.label}
                    </button>
                  </Fragment>
                ))}
              </nav>
              <button
                type="button"
                className="folder-edit-path"
                aria-label="Edit path"
                title="Edit path"
                disabled={!path}
                onClick={startEditingPath}
              >
                <Icon size={14} box={16}><path d="M3 13l.6-2.8 7.1-7.1 2.2 2.2-7.1 7.1z" /></Icon>
              </button>
            </>
          )}
        </div>
        {pathError && <div className="folder-path-error" role="alert">{pathError}</div>}
        <div className="folder-filter-bar">
          <input
            ref={filterRef}
            type="text"
            className="folder-filter"
            aria-label="Filter this folder"
            aria-controls="folder-list"
            aria-activedescendant={selectedIndex >= 0 ? `folder-item-${selectedIndex}` : undefined}
            placeholder="Filter this folder..."
            value={filter}
            onFocus={() => editingPath && setEditingPath(false)}
            onClick={() => pathError && setPathError(null)}
            onChange={({ target }) => {
              if (pathError) setPathError(null)
              setFilter(target.value)
              setSelected(null)
            }}
          />
        </div>
        <div id="folder-list" className="folder-list" role="listbox" aria-label="Folder contents">
          {loadError ? (
            <div className="folder-load-error" role="alert">{loadError}</div>
          ) : listing === null ? null : visibleEntries.length === 0 ? (
            <p className="folder-empty" role="status">
              {filter ? 'No items match.' : 'This folder is empty.'}
            </p>
          ) : (
            visibleEntries.map((entry, index) => (
              <div
                key={entry.path}
                id={entry.folder ? `folder-item-${index}` : undefined}
                className={entry.folder ? 'folder-row is-folder' : 'folder-row is-file'}
                role="option"
                aria-selected={entry.folder && selectedEntry?.path === entry.path}
                aria-disabled={entry.folder ? undefined : true}
                onClick={entry.folder ? () => selectRow(entry.name) : undefined}
                onDoubleClick={entry.folder ? () => openRow(entry.path) : undefined}
              >
                <Icon size={15} box={16}>
                  {entry.folder ? (
                    <path d="M2 13V3.5h4.5L8 5.5h6V13z" />
                  ) : (
                    <path d="M4 2.5h5.5L12.5 5.5V13.5H4zM9.5 2.5v3h3" />
                  )}
                </Icon>
                <span className="folder-row-name">{entry.name}</span>
              </div>
            ))
          )}
        </div>
        <div className="folder-explorer-footer">
          <label className="folder-hidden">
            <input type="checkbox" checked={showHidden} onChange={({ target }) => setShowHidden(target.checked)} />
            Show hidden
          </label>
          <div className="approval-buttons">
            <button type="button" onClick={({ detail }) => detail < 2 && onClose()}>Cancel</button>
            <button type="button" className="allow" disabled={!canSelect} onClick={({ detail }) => detail < 2 && void confirm()}>
              Select
            </button>
          </div>
        </div>
      </div>
    </dialog>
  )
}
