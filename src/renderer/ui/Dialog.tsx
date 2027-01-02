import {
  useLayoutEffect,
  useRef,
  type ComponentPropsWithoutRef,
  type MouseEvent,
  type RefObject
} from 'react'

const interactive = 'input, textarea, select, button, label, a'

export function Dialog({
  dialogRef,
  onBackdropClose,
  onNonInteractiveMouseDown,
  onMouseDown,
  ...props
}: Omit<ComponentPropsWithoutRef<'dialog'>, 'ref'> & {
  dialogRef?: RefObject<HTMLDialogElement | null>
  onBackdropClose?: () => void
  onNonInteractiveMouseDown?: () => void
}) {
  const internalRef = useRef<HTMLDialogElement>(null)
  const ref = dialogRef ?? internalRef

  useLayoutEffect(() => ref.current!.showModal(), [ref])

  function handleMouseDown(event: MouseEvent<HTMLDialogElement>) {
    onMouseDown?.(event)
    if (event.defaultPrevented) return
    if (event.target === ref.current) {
      event.preventDefault()
      if (event.detail < 2) onBackdropClose?.()
      return
    }
    if (event.target instanceof Element && event.target.closest(interactive)) return
    event.preventDefault()
    onNonInteractiveMouseDown?.()
  }

  return <dialog ref={ref} {...props} onMouseDown={handleMouseDown} />
}
