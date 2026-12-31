import { useEffect, useRef, useState, type RefObject } from "react"
import { useI18n } from "../i18n"

export function useResizableWidth(storageKey: string, defaultWidth: number, min: number, max: number) {
  const [width, setWidth] = useState<number>(() => {
    try {
      const saved = Number(localStorage.getItem(storageKey))
      if (Number.isFinite(saved) && saved >= min) {
        const viewportCap =
          typeof window !== "undefined" ? Math.max(min, Math.round(window.innerWidth * 0.85)) : max
        const effectiveMax = Math.min(max, viewportCap)
        return Math.max(min, Math.min(saved, effectiveMax))
      }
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
  panelRef,
  min = 160,
  max = 800,
  onCommit,
  onDragRawWidth,
  onDelta,
  onReset,
}: {
  /** Which side of the panel this handle sits on: "right" expands when dragging right, "left" expands when dragging left */
  side: "left" | "right"
  /** Optional ref to the resized panel element for zero-rerender 1:1 pointer-locked dragging */
  panelRef?: RefObject<HTMLElement | null>
  min?: number
  max?: number | (() => number)
  /** Called once on pointerup with the final clamped width */
  onCommit?: (finalWidth: number) => void
  /** Optional hook called during drag with exact raw pointer width & clamped width (e.g. nav collapse / full-expand threshold) */
  onDragRawWidth?: (
    rawWidth: number,
    clampedWidth: number,
    meta: { startWidth: number }
  ) => boolean | void
  /** Legacy incremental delta callback (used only if onCommit is not provided) */
  onDelta?: (deltaPx: number) => void
  onReset?: () => void
}) {
  const { L } = useI18n()
  const [dragging, setDragging] = useState(false)
  const handleElRef = useRef<HTMLDivElement>(null)
  const dragSessionRef = useRef<{
    pointerId: number
    startX: number
    startWidth: number
    lastX: number
    latestClamped: number
    targetEl: HTMLElement | null
  } | null>(null)

  const onCommitRef = useRef(onCommit)
  onCommitRef.current = onCommit
  const onDragRawWidthRef = useRef(onDragRawWidth)
  onDragRawWidthRef.current = onDragRawWidth
  const onDeltaRef = useRef(onDelta)
  onDeltaRef.current = onDelta
  const maxRef = useRef(max)
  maxRef.current = max

  const resolveTargetEl = (): HTMLElement | null => {
    if (panelRef?.current) return panelRef.current
    const el = handleElRef.current
    if (!el) return null
    const sib = side === "right" ? el.previousElementSibling : el.nextElementSibling
    return sib instanceof HTMLElement ? sib : null
  }

  const endDrag = (commit: boolean) => {
    const sess = dragSessionRef.current
    if (!sess) return
    dragSessionRef.current = null
    setDragging(false)
    document.body.classList.remove("lg-resizing")
    document.body.style.cursor = ""
    if (commit && onCommitRef.current) {
      onCommitRef.current(Math.round(sess.latestClamped))
    }
  }

  useEffect(() => {
    return () => {
      if (dragSessionRef.current) {
        dragSessionRef.current = null
        document.body.classList.remove("lg-resizing")
        document.body.style.cursor = ""
      }
    }
  }, [])

  return (
    <div
      ref={handleElRef}
      role="separator"
      aria-orientation="vertical"
      title={L("Потяните для изменения ширины (двойной клик — сброс)", "Drag to resize (double-click to reset)")}
      onPointerDown={(e) => {
        if (e.button !== 0) return
        e.preventDefault()
        e.stopPropagation()
        const targetEl = resolveTargetEl()
        const startWidth = targetEl ? targetEl.getBoundingClientRect().width : min
        dragSessionRef.current = {
          pointerId: e.pointerId,
          startX: e.clientX,
          startWidth,
          lastX: e.clientX,
          latestClamped: startWidth,
          targetEl,
        }
        try {
          e.currentTarget.setPointerCapture(e.pointerId)
        } catch {
          // ignore if capture not supported
        }
        document.body.classList.add("lg-resizing")
        document.body.style.cursor = "col-resize"
        setDragging(true)
      }}
      onPointerMove={(e) => {
        const sess = dragSessionRef.current
        if (!sess || sess.pointerId !== e.pointerId) return
        const resolvedMax = typeof maxRef.current === "function" ? maxRef.current() : maxRef.current
        const totalDelta = side === "right" ? e.clientX - sess.startX : sess.startX - e.clientX
        const rawWidth = sess.startWidth + totalDelta
        const clamped = Math.max(min, Math.min(resolvedMax, Math.round(rawWidth)))
        sess.latestClamped = clamped

        if (onDragRawWidthRef.current) {
          const handled = onDragRawWidthRef.current(rawWidth, clamped, { startWidth: sess.startWidth })
          if (handled === true) return
        }

        if (sess.targetEl && onCommitRef.current) {
          // Direct 1:1 DOM width update — zero React re-renders, zero lag, pixel-locked to cursor
          sess.targetEl.style.width = `${clamped}px`
        } else if (onDeltaRef.current) {
          const dx = e.clientX - sess.lastX
          sess.lastX = e.clientX
          if (dx !== 0) {
            onDeltaRef.current(side === "right" ? dx : -dx)
          }
        }
      }}
      onPointerUp={(e) => {
        const sess = dragSessionRef.current
        if (!sess || sess.pointerId !== e.pointerId) return
        try {
          e.currentTarget.releasePointerCapture(e.pointerId)
        } catch {
          // ignore
        }
        endDrag(true)
      }}
      onPointerCancel={(e) => {
        const sess = dragSessionRef.current
        if (!sess || sess.pointerId !== e.pointerId) return
        endDrag(true)
      }}
      onDoubleClick={() => {
        endDrag(false)
        onReset?.()
      }}
      className="relative w-1.5 -mx-[3px] shrink-0 cursor-col-resize group z-[36] flex items-center justify-center touch-none"
    >
      <div
        className={`w-[2px] h-full transition-colors duration-150 ${
          dragging
            ? "bg-white/60"
            : "bg-transparent group-hover:bg-white/30"
        }`}
      />
    </div>
  )
}
