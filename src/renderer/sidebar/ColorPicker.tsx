import { useState, type KeyboardEvent, type PointerEvent } from 'react'

// Hue from 0 to 360. Saturation and brightness from 0 to 1.
interface Shade {
  hue: number
  saturation: number
  brightness: number
}

function toHex({ hue, saturation, brightness }: Shade) {
  const channel = (offset: number) => {
    const position = (offset + hue / 60) % 6
    const share = Math.max(0, Math.min(position, 4 - position, 1))
    const value = brightness * (1 - saturation * share)
    return Math.round(value * 255).toString(16).padStart(2, '0')
  }
  return `#${channel(5)}${channel(3)}${channel(1)}`
}

function toShade(hex: string): Shade {
  const [red, green, blue] = [1, 3, 5].map((start) => parseInt(hex.slice(start, start + 2), 16) / 255)
  const brightness = Math.max(red, green, blue)
  const range = brightness - Math.min(red, green, blue)
  let hue = 0
  if (range > 0) {
    if (brightness === red) hue = ((green - blue) / range + 6) % 6
    else if (brightness === green) hue = (blue - red) / range + 2
    else hue = (red - green) / range + 4
  }
  return { hue: hue * 60, saturation: brightness && range / brightness, brightness }
}

const limit = (value: number) => Math.min(1, Math.max(0, value))

const steps: Record<string, [number, number]> = {
  ArrowLeft: [-0.02, 0],
  ArrowRight: [0.02, 0],
  ArrowUp: [0, 0.02],
  ArrowDown: [0, -0.02]
}

export function ColorPicker({ id, color, onPick }: {
  id: string
  color: string
  onPick: (color: string) => void
}) {
  const [open, setOpen] = useState(false)

  return (
    <div
      id={id}
      className="color-picker"
      popover="auto"
      onBeforeToggle={({ newState }) => setOpen(newState === 'open')}
    >
      {open && <Controls color={color} onPick={onPick} />}
    </div>
  )
}

function Controls({ color, onPick }: { color: string; onPick: (color: string) => void }) {
  const [shade, setShade] = useState(() => toShade(color))
  const [text, setText] = useState(color)

  function show(next: Shade) {
    setShade(next)
    setText(toHex(next))
  }

  // Anvil saves the color only when the user releases the pointer or the key.
  const pick = () => toHex(shade) !== color && onPick(toHex(shade))

  function point({ currentTarget, clientX, clientY }: PointerEvent) {
    const { left, top, width, height } = currentTarget.getBoundingClientRect()
    show({
      ...shade,
      saturation: limit((clientX - left) / width),
      brightness: limit(1 - (clientY - top) / height)
    })
  }

  function onKeyDown(event: KeyboardEvent) {
    const step = steps[event.key]
    if (!step) return
    event.preventDefault()
    show({
      ...shade,
      saturation: limit(shade.saturation + step[0]),
      brightness: limit(shade.brightness + step[1])
    })
  }

  function type(value: string) {
    setText(value)
    const hex = /^#?([0-9a-f]{6})$/i.exec(value.trim())?.[1].toLowerCase()
    if (!hex) return
    setShade(toShade(`#${hex}`))
    onPick(`#${hex}`)
  }

  return (
    <>
      <div
        className="shades"
        role="slider"
        tabIndex={0}
        aria-label="Saturation and brightness"
        aria-valuenow={Math.round(shade.saturation * 100)}
        aria-valuetext={`Saturation ${Math.round(shade.saturation * 100)}%, brightness ${Math.round(shade.brightness * 100)}%`}
        style={{ backgroundColor: `hsl(${shade.hue} 100% 50%)` }}
        onPointerDown={(event) => {
          event.currentTarget.setPointerCapture(event.pointerId)
          point(event)
        }}
        onPointerMove={(event) => event.buttons === 1 && point(event)}
        onPointerUp={pick}
        onKeyDown={onKeyDown}
        onKeyUp={pick}
      >
        <span
          style={{
            left: `${shade.saturation * 100}%`,
            top: `${(1 - shade.brightness) * 100}%`,
            background: toHex(shade)
          }}
        />
      </div>
      <input
        type="range"
        aria-label="Hue"
        max={359}
        value={Math.round(shade.hue)}
        onChange={({ target }) => show({ ...shade, hue: Number(target.value) })}
        onPointerUp={pick}
        onKeyUp={pick}
      />
      <div className="color-code">
        <span style={{ background: toHex(shade) }} />
        <input
          type="text"
          aria-label="Color code"
          spellCheck={false}
          value={text}
          onChange={({ target }) => type(target.value)}
          onBlur={() => setText(toHex(shade))}
        />
      </div>
    </>
  )
}
