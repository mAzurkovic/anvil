import { useLayoutEffect, useRef, type KeyboardEvent } from 'react'

export function CloseQuestion({ title, text, button, onAnswer }: Omit<CloseQuestion, 'id'> & {
  onAnswer: (confirmed: boolean) => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)

  useLayoutEffect(() => dialog.current!.showModal(), [])

  function closeOnlyQuestion(event: KeyboardEvent) {
    if (event.key !== 'Escape') return
    event.preventDefault()
    dialog.current!.close()
  }

  return (
    <dialog
      ref={dialog}
      className="close-question"
      aria-labelledby="close-question-title"
      aria-describedby="close-question-text"
      onKeyDown={closeOnlyQuestion}
      onMouseDown={(event) => event.preventDefault()}
      onClose={({ currentTarget }) => onAnswer(currentTarget.returnValue === 'confirm')}
    >
      <h2 id="close-question-title">{title}</h2>
      <p id="close-question-text">{text}</p>
      <form method="dialog" className="approval-buttons">
        <button>Cancel</button>
        <button value="confirm" className="allow">{button}</button>
      </form>
    </dialog>
  )
}
