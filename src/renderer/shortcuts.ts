import { useLayoutEffect, type Dispatch, type SetStateAction } from 'react'

export type Dialog = 'search' | 'settings' | 'folder' | null

export function useShortcuts(
  state: StateEvent | undefined,
  tabs: Session[],
  setDialog: Dispatch<SetStateAction<Dialog>>,
  focusPrompt: () => void
) {
  // A layout effect, so a shortcut never uses the tabs from before the last change.
  useLayoutEffect(() => {
    if (!state) return
    const { closeQuestion } = state

    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape' && document.querySelector('.usage:popover-open')) focusPrompt()
      if (!event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return
      const key = event.key.toLowerCase()
      const position = /^Digit([1-9])$/.exec(event.code)?.[1]
      if (!['k', ',', 't', 'w'].includes(key) && !position) return
      event.preventDefault()
      if (closeQuestion) return
      const wanted = key === 'k' ? 'search' : key === ',' ? 'settings' : null
      if (wanted && !event.repeat) {
        setDialog((current) => (current === wanted ? null : (current ?? wanted)))
      }
      // Escape closes the dialog before the state changes.
      if (wanted || document.querySelector('dialog[open]')) return
      if (position) {
        const session = tabs[Number(position) - 1]
        if (!session) return
        window.anvil.showSession(session.id)
      } else if (key === 't') {
        window.anvil.createSession()
      } else if (!event.repeat) {
        window.anvil.closeSession()
      }
      focusPrompt()
    }

    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [state])
}
