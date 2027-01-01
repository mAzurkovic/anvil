import type { MouseEvent } from 'react'
import { ChangeBox, TextBox } from './Action'

export function Approval({ sessionId, item }: { sessionId: string; item: ApprovalItem }) {
  function answer(event: MouseEvent, allow: boolean) {
    if (event.detail <= 1) window.anvil.answer(sessionId, item.id, allow)
  }

  return (
    <section className="approval" aria-label={item.title}>
      <div className="approval-title">{item.title}</div>
      {item.changes ? <ChangeBox changes={item.changes} /> : <TextBox text={item.detail} />}
      {item.reason && <div className="approval-reason">{item.reason}</div>}
      <div className="approval-buttons">
        <button type="button" className="allow" onClick={(event) => answer(event, true)}>
          Allow
        </button>
        <button type="button" onClick={(event) => answer(event, false)}>Deny</button>
      </div>
    </section>
  )
}
