import { useState } from 'react'

const MIN_WIDTH = 240
const MAX_WIDTH = 480
const DEFAULT_WIDTH = 296
const STEP = 16
const SAVED = 'sidebar-width'

export function useSidebarWidth() {
  const [width, setWidth] = useState(() => Number(localStorage.getItem(SAVED)) || DEFAULT_WIDTH)

  function resize(newWidth: number) {
    const allowed = Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, Math.round(newWidth)))
    setWidth(allowed)
    localStorage.setItem(SAVED, String(allowed))
  }

  return [width, resize] as const
}

export function Resizer({ width, onResize }: { width: number; onResize: (width: number) => void }) {
  return (
    <div
      className="resizer"
      role="separator"
      aria-label="Sidebar width"
      aria-orientation="vertical"
      aria-valuenow={width}
      aria-valuemin={MIN_WIDTH}
      aria-valuemax={MAX_WIDTH}
      tabIndex={0}
      onMouseDown={(event) => event.preventDefault()}
      onPointerDown={({ button, currentTarget, pointerId }) => {
        if (button === 0) currentTarget.setPointerCapture(pointerId)
      }}
      onPointerMove={({ clientX, currentTarget, pointerId }) => {
        if (currentTarget.hasPointerCapture(pointerId)) onResize(clientX)
      }}
      onKeyDown={({ key }) => {
        if (key === 'ArrowLeft') onResize(width - STEP)
        if (key === 'ArrowRight') onResize(width + STEP)
      }}
    />
  )
}
