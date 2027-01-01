import type { ReactNode } from 'react'
import { Icon } from './Icon'

export function CloseButton({ label, title = label, onClick }: {
  label: string
  title?: string
  onClick: () => void
}) {
  return (
    <button
      type="button"
      className="close"
      aria-label={label}
      title={title}
      onClick={({ detail }) => detail < 2 && onClick()}
    >
      <Icon size={12}>
        <path d="M2.5 2.5l7 7M9.5 2.5l-7 7" />
      </Icon>
    </button>
  )
}

export function CloseSession({ id, title }: Pick<Session, 'id' | 'title'>) {
  return (
    <CloseButton
      label={`Close ${title}`}
      title="Close"
      onClick={() => window.anvil.closeSession(id)}
    />
  )
}

export function IconButton({ className, label, onClick, children }: {
  className: string
  label: string
  onClick: () => void
  children: ReactNode
}) {
  return (
    <button type="button" className={className} aria-label={label} title={label} onClick={onClick}>
      <Icon>{children}</Icon>
    </button>
  )
}

export function SidebarButton({ label, arrow, onClick }: {
  label: string
  arrow: string
  onClick: () => void
}) {
  return (
    <IconButton className="toggle-sidebar" label={label} onClick={onClick}>
      <rect x="2" y="2" width="12" height="12" rx="2" />
      <path d={`M6 2v12${arrow}`} />
    </IconButton>
  )
}
