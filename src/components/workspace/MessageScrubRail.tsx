import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { formatMessageTimestamp } from "../AgentTimeline"

export interface SessionTurnNavItem {
  id: string
  seq: number
  index: number
  preview: string
  createdAt: string
}

interface MessageScrubRailProps {
  turns: SessionTurnNavItem[]
  loadedMinSeq: number | null
  scrollContainerRef: React.RefObject<HTMLDivElement | null>
  onJumpToSeq: (seq: number) => void
  loadingOlder?: boolean
}

/**
 * Right-side vertical message minimap / hover-scrub navigator (inspired by modern AI harness apps).
 * - Displays one horizontal tick per user prompt in the conversation.
 * - Gliding the mouse vertically over the rail scrubs/scrolls smoothly through loaded prompts in real time
 *   while showing a crisp floating preview tooltip of the hovered prompt.
 * - Clicking any tick (including unloaded older turns) loads history down to that prompt and jumps straight to it.
 */
export function MessageScrubRail({
  turns,
  loadedMinSeq,
  scrollContainerRef,
  onJumpToSeq,
  loadingOlder = false,
}: MessageScrubRailProps) {
  const railRef = useRef<HTMLDivElement | null>(null)
  const scrubRafRef = useRef<number | null>(null)
  const lastScrubSeqRef = useRef<number | null>(null)
  const isHoveringRef = useRef(false)

  const [activeSeq, setActiveSeq] = useState<number | null>(null)
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null)
  const [pointerRatio, setPointerRatio] = useState<number>(0.5)

  // Keep active tick synced with the currently visible user prompt in the chat viewport
  const syncActiveFromScroll = useCallback(
    (force = false) => {
      if (isHoveringRef.current && !force) return
      const container = scrollContainerRef.current
      if (!container) return
      const nodes = container.querySelectorAll<HTMLElement>("[data-lg-user-seq]")
      if (nodes.length === 0) return

      const containerRect = container.getBoundingClientRect()
      const anchorY = containerRect.top + Math.min(180, containerRect.height * 0.3)
      let bestSeq: number | null = null
      let bestDist = Infinity

      for (const node of nodes) {
        const seq = Number(node.dataset.lgUserSeq || 0)
        if (!seq) continue
        const rect = node.getBoundingClientRect()
        // Prefer the last prompt at or above the reading anchor line
        if (rect.top <= anchorY + 24) {
          bestSeq = seq
        } else if (bestSeq === null) {
          const d = Math.abs(rect.top - anchorY)
          if (d < bestDist) {
            bestDist = d
            bestSeq = seq
          }
        }
      }
      if (bestSeq !== null) {
        setActiveSeq((prev) => (prev === bestSeq ? prev : bestSeq))
      }
    },
    [scrollContainerRef]
  )

  useEffect(() => {
    const container = scrollContainerRef.current
    if (!container) return
    let rafId: number | null = null
    const onScroll = () => {
      if (rafId !== null) return
      rafId = requestAnimationFrame(() => {
        rafId = null
        syncActiveFromScroll()
      })
    }
    container.addEventListener("scroll", onScroll, { passive: true })
    syncActiveFromScroll()
    return () => {
      container.removeEventListener("scroll", onScroll)
      if (rafId !== null) cancelAnimationFrame(rafId)
    }
  }, [scrollContainerRef, syncActiveFromScroll, turns.length, loadedMinSeq])

  useEffect(() => {
    return () => {
      if (scrubRafRef.current !== null) cancelAnimationFrame(scrubRafRef.current)
    }
  }, [])

  // Allow mouse-wheel scrolling directly over the right-side scrub rail (scrolls the chat feed smoothly
  // in place and keeps the active tick & preview synchronized with the scrolled prompt).
  useEffect(() => {
    const rail = railRef.current
    if (!rail) return
    const onWheel = (e: WheelEvent) => {
      const container = scrollContainerRef.current
      if (!container) return
      e.preventDefault()
      const deltaY = e.deltaMode === 1 ? e.deltaY * 32 : e.deltaMode === 2 ? e.deltaY * container.clientHeight : e.deltaY
      container.scrollTop += deltaY
      // Also step the hovered preview smoothly when scrolling the rail directly
      syncActiveFromScroll(true)
      const nodes = container.querySelectorAll<HTMLElement>("[data-lg-user-seq]")
      if (nodes.length > 0 && turns.length > 0) {
        const cRect = container.getBoundingClientRect()
        const anchorY = cRect.top + Math.min(180, cRect.height * 0.3)
        let bestSeq: number | null = null
        for (const node of nodes) {
          const seq = Number(node.dataset.lgUserSeq || 0)
          if (!seq) continue
          if (node.getBoundingClientRect().top <= anchorY + 24) bestSeq = seq
        }
        if (bestSeq !== null) {
          const idx = turns.findIndex((t) => t.seq === bestSeq)
          if (idx >= 0) {
            setHoveredIdx(idx)
            setPointerRatio(turns.length > 1 ? idx / (turns.length - 1) : 0.5)
            lastScrubSeqRef.current = bestSeq
          }
        }
      }
    }
    rail.addEventListener("wheel", onWheel, { passive: false })
    return () => rail.removeEventListener("wheel", onWheel)
  }, [scrollContainerRef, syncActiveFromScroll, turns])

  const scrollToLoadedSeq = useCallback(
    (seq: number) => {
      const container = scrollContainerRef.current
      if (!container) return false
      const target = container.querySelector<HTMLElement>(`[data-lg-user-seq="${seq}"]`)
      if (!target) return false
      const cRect = container.getBoundingClientRect()
      const tRect = target.getBoundingClientRect()
      const nextTop = Math.max(0, container.scrollTop + (tRect.top - cRect.top) - 20)
      container.scrollTop = nextTop
      setActiveSeq(seq)
      return true
    },
    [scrollContainerRef]
  )

  const resolveIndexFromClientY = useCallback(
    (clientY: number): { idx: number; ratio: number } => {
      const el = railRef.current
      if (!el || turns.length === 0) return { idx: 0, ratio: 0 }
      const rect = el.getBoundingClientRect()
      const pad = 6
      const usable = Math.max(1, rect.height - pad * 2)
      const ratio = Math.max(0, Math.min(1, (clientY - rect.top - pad) / usable))
      const idx = Math.min(turns.length - 1, Math.max(0, Math.round(ratio * (turns.length - 1))))
      return { idx, ratio }
    },
    [turns.length]
  )

  const handlePointerMove = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      if (turns.length === 0) return
      isHoveringRef.current = true
      const { idx, ratio } = resolveIndexFromClientY(e.clientY)
      setHoveredIdx(idx)
      setPointerRatio(ratio)

      const item = turns[idx]
      if (!item || lastScrubSeqRef.current === item.seq) return
      lastScrubSeqRef.current = item.seq

      const isLoaded = loadedMinSeq === null || item.seq >= loadedMinSeq
      if (!isLoaded) return

      if (scrubRafRef.current !== null) cancelAnimationFrame(scrubRafRef.current)
      scrubRafRef.current = requestAnimationFrame(() => {
        scrubRafRef.current = null
        scrollToLoadedSeq(item.seq)
      })
    },
    [turns, loadedMinSeq, resolveIndexFromClientY, scrollToLoadedSeq]
  )

  const handlePointerLeave = useCallback(() => {
    isHoveringRef.current = false
    lastScrubSeqRef.current = null
    setHoveredIdx(null)
    if (scrubRafRef.current !== null) {
      cancelAnimationFrame(scrubRafRef.current)
      scrubRafRef.current = null
    }
    syncActiveFromScroll()
  }, [syncActiveFromScroll])

  const handleClick = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      if (turns.length === 0) return
      const { idx } = resolveIndexFromClientY(e.clientY)
      const item = turns[idx]
      if (!item) return
      if (!scrollToLoadedSeq(item.seq)) {
        onJumpToSeq(item.seq)
      }
    },
    [turns, resolveIndexFromClientY, scrollToLoadedSeq, onJumpToSeq]
  )

  // Compact density when sessions have dozens/hundreds of prompts so the rail stays elegant and fits the viewport
  const dense = turns.length > 36
  const ultraDense = turns.length > 75

  const hoveredItem = hoveredIdx !== null ? turns[hoveredIdx] || null : null
  const hoveredTs = useMemo(
    () => (hoveredItem ? formatMessageTimestamp(hoveredItem.createdAt) : null),
    [hoveredItem]
  )

  if (turns.length < 2) return null

  return (
    <div
      className="hidden sm:flex absolute right-1.5 top-1/2 -translate-y-1/2 z-50 items-center select-none pointer-events-none"
      style={{ maxHeight: "62%" }}
    >
      {/* Floating hovered prompt preview tooltip */}
      {hoveredItem && (
        <div
          className="pointer-events-none mr-2 w-[268px] max-w-[44vw] rounded-xl border border-white/[0.15] bg-[#11121a]/96 backdrop-blur-xl px-3 py-2 shadow-2xl shadow-black/85 transition-[transform,opacity] duration-100"
          style={{
            transform: `translateY(${Math.round((pointerRatio - 0.5) * Math.min(220, turns.length * 8))}px)`,
          }}
        >
          <div className="flex items-center justify-between gap-2 text-[10px] font-mono text-zinc-400 mb-1 whitespace-nowrap">
            <span className="text-zinc-200 font-semibold shrink-0 whitespace-nowrap">
              #{hoveredItem.index} / {turns.length}
            </span>
            <div className="flex items-center gap-1.5 shrink-0 whitespace-nowrap">
              {loadingOlder && (
                <span className="text-[10px] text-zinc-400 whitespace-nowrap">Загрузка…</span>
              )}
              {hoveredTs && <span className="text-zinc-400 whitespace-nowrap">{hoveredTs.short}</span>}
            </div>
          </div>
          <div className="text-xs text-zinc-100 leading-snug line-clamp-2 break-words">
            {hoveredItem.preview || "Вложение / пустой запрос"}
          </div>
        </div>
      )}

      {/* Interactive vertical tick rail */}
      <div
        ref={railRef}
        onMouseMove={handlePointerMove}
        onMouseLeave={handlePointerLeave}
        onClick={handleClick}
        role="slider"
        aria-label="Навигация по запросам в чате"
        aria-valuemin={1}
        aria-valuemax={turns.length}
        aria-valuenow={(hoveredIdx ?? Math.max(0, turns.findIndex((t) => t.seq === activeSeq))) + 1}
        className={`pointer-events-auto flex flex-col items-end justify-center py-2 px-1.5 rounded-full border transition-colors duration-150 cursor-ns-resize overflow-hidden ${
          hoveredIdx !== null
            ? "bg-[#12131c]/88 border-white/[0.14] shadow-xl shadow-black/70 backdrop-blur-md"
            : "bg-transparent border-transparent hover:bg-[#12131c]/70"
        } ${ultraDense ? "gap-[2px]" : dense ? "gap-[3px]" : "gap-[5px]"}`}
        style={{ maxHeight: "100%" }}
      >
        {turns.map((turn, idx) => {
          const isHovered = hoveredIdx === idx
          const isNearHovered = hoveredIdx !== null && Math.abs(hoveredIdx - idx) === 1
          const isActive = activeSeq === turn.seq
          const isLoaded = loadedMinSeq === null || turn.seq >= loadedMinSeq

          const widthClass = isHovered
            ? "w-5"
            : isNearHovered
              ? "w-3.5"
              : isActive
                ? "w-4"
                : "w-2.5"
          const heightClass = ultraDense ? "h-[2px]" : "h-[3px]"
          const colorClass = isHovered
            ? "bg-white shadow-[0_0_8px_rgba(255,255,255,0.65)]"
            : isActive
              ? "bg-zinc-200"
              : isLoaded
                ? "bg-zinc-500/70"
                : "bg-zinc-700/55"

          return (
            <span
              key={turn.id}
              className={`block rounded-full transition-all duration-100 ${widthClass} ${heightClass} ${colorClass}`}
            />
          )
        })}
      </div>
    </div>
  )
}
