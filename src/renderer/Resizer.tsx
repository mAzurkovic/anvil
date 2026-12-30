import { useState } from 'react'

const STEP = 16
const MIN_PANEL_WIDTH = 320

export interface Size {
  width: number
  min: number
  max: number
  resize: (width: number) => void
}

function useSavedWidth(key: string, min: number, max: number, initial: number): Size {
  const [chosen, setChosen] = useState(() => Number(localStorage.getItem(key)) || null)
  const allow = (width: number) => Math.round(Math.min(max, Math.max(min, width)))

  function resize(width: number) {
    setChosen(allow(width))
    localStorage.setItem(key, String(allow(width)))
  }

  return { width: allow(chosen ?? initial), min, max, resize }
}

export function useSidebarWidth() {
  return useSavedWidth('sidebar-width', 240, 480, 296)
}

export function usePanelWidth(space: number) {
  const min = Math.min(MIN_PANEL_WIDTH, space / 2)
  return useSavedWidth('panel-width', min, space - min, space / 2)
}

export function Resizer({ label, size: { width, min, max, resize }, fromRight = false }: {
  label: string
  size: Size
  fromRight?: boolean
}) {
  return (
    <div
      className="resizer"
      role="separator"
      aria-label={label}
      aria-orientation="vertical"
      aria-valuenow={width}
      aria-valuemin={min}
      aria-valuemax={max}
      tabIndex={0}
      onMouseDown={(event) => event.preventDefault()}
      onPointerDown={({ button, currentTarget, pointerId }) => {
        if (button === 0) currentTarget.setPointerCapture(pointerId)
      }}
      onPointerMove={({ clientX, currentTarget, pointerId }) => {
        if (!currentTarget.hasPointerCapture(pointerId)) return
        resize(fromRight ? window.innerWidth - clientX : clientX)
      }}
      onKeyDown={({ key }) => {
        if (key === (fromRight ? 'ArrowRight' : 'ArrowLeft')) resize(width - STEP)
        if (key === (fromRight ? 'ArrowLeft' : 'ArrowRight')) resize(width + STEP)
      }}
    />
  )
}
