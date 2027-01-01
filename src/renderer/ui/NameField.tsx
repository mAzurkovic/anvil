import type { KeyboardEvent } from 'react'

export function isRenaming() {
  return document.activeElement?.matches(':is(.sidebar, .tabs) input')
}

export function NameField({ label, name, current, focusPrompt, onSave }: {
  label: string
  name: string
  current: boolean
  focusPrompt: () => void
  onSave: (name: string) => void
}) {
  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing || !['Enter', 'Escape'].includes(event.key)) return
    event.preventDefault()
    if (event.key === 'Escape') event.currentTarget.value = ''
    focusPrompt()
  }

  return (
    <input
      aria-label={label}
      aria-current={current}
      defaultValue={name}
      autoFocus
      onFocus={({ target }) => target.select()}
      onKeyDown={onKeyDown}
      onBlur={({ target }) => onSave(target.value)}
    />
  )
}
