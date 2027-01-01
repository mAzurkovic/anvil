import type { ReactNode } from 'react'

export function Icon({ size = 16, box = size, children }: {
  size?: number
  box?: number
  children: ReactNode
}) {
  return (
    <svg aria-hidden="true" width={size} height={size} viewBox={`0 0 ${box} ${box}`}>
      {children}
    </svg>
  )
}

export const slidersIcon = (
  <>
    <path d="M2 5h6M12 5h2M2 11h2M8 11h6" />
    <circle cx="10" cy="5" r="2" />
    <circle cx="6" cy="11" r="2" />
  </>
)
