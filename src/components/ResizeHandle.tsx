import { useEffect, useRef, useState } from "react"
import { useI18n } from "../i18n"

export function useResizableWidth(storageKey: string, defaultWidth: number, min: number, max: number) {
  const [width, setWidth] = useState<number>(() => {
    try {
      const saved = Number(localStorage.getItem(storageKey))
      if (Number.isFinite(saved) && saved >= min && saved <= max) return saved
    } catch {
      // ignore
    }
    return defaultWidth
  })

  useEffect(() => {
    try {
      localStorage.setItem(storageKey, String(Math.round(width)))
    } catch {
      // ignore
    }
  }, [storageKey, width])

  const reset = () => setWidth(defaultWidth)
  return { width, setWidth, reset }
}

export function ResizeHandle({
  side,
  onDelta,
  onReset,
}: {
  /** Which side of the panel this handle sits on: "right" expands when dragging right, "left" expands when dragging left */
  side: "left" | "right"
  onDelta: (deltaPx: number) => void
  onReset?: () => void
}) {
  const { L } = useI18n()
  const [dragging, setDragging] = useState(false)
  const lastXRef = useRef(0)
  const onDeltaRef = useRef(onDelta)
  onDeltaRef.current = onDelta

  useEffect(() => {
    if (!dragging) return

    const handleMove = (e: MouseEvent) => {
      const dx = e.clientX - lastXRef.current
      lastXRef.current = e.clientX
      if (dx !== 0) {
        onDeltaRef.current(side === "right" ? dx : -dx)
      }
    }

    const handleUp = () => {
      setDragging(false)
    }

    document.body.style.cursor = "col-resize"
    document.body.style.userSelect = "none"
    window.addEventListener("mousemove", handleMove)
    window.addEventListener("mouseup", handleUp)

    return () => {
      document.body.style.cursor = ""
      document.body.style.userSelect = ""
      window.removeEventListener("mousemove", handleMove)
      window.removeEventListener("mouseup", handleUp)
    }
  }, [dragging, side])

  return (
    <div
      role="separator"
      aria-orientation="vertical"
      title={L("Потяните для изменения ширины (двойной клик — сброс)", "Drag to resize (double-click to reset)")}
      onMouseDown={(e) => {
        e.preventDefault()
        lastXRef.current = e.clientX
        setDragging(true)
      }}
      onDoubleClick={onReset}
      className="relative w-1.5 -mx-[3px] shrink-0 cursor-col-resize group z-20 flex items-center justify-center"
    >
      <div
        className={`w-[2px] h-full transition-colors duration-150 ${
          dragging
            ? "bg-violet-500 shadow-[0_0_10px_rgba(139,92,246,0.8)]"
            : "bg-transparent group-hover:bg-violet-500/60"
        }`}
      />
    </div>
  )
}
