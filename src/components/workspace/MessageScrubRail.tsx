import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { CalendarDays } from "lucide-react"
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

type RailEntry =
  | { kind: "message"; key: string; turn: SessionTurnNavItem }
  | {
      kind: "day"
      key: string
      dayKey: string
      shortLabel: string
      fullLabel: string
      turns: SessionTurnNavItem[]
    }

const MESSAGE_SLOT_PX = 8

function cleanTurnPreview(raw: string | undefined): string {
  const cleaned = String(raw || "")
    .replace(/<\/?USER_REQUEST>/gi, "")
    .replace(/\s+/g, " ")
    .trim()
  return cleaned || "Вложение / пустой запрос"
}

function getLocalDayInfo(iso: string | undefined): {
  dayKey: string
  shortLabel: string
  fullLabel: string
} {
  const ts = iso ? Date.parse(iso) : NaN
  if (!Number.isFinite(ts)) {
    return { dayKey: "unknown", shortLabel: "Ранее", fullLabel: "Ранние сообщения" }
  }
  const d = new Date(ts)
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, "0")
  const day = String(d.getDate()).padStart(2, "0")
  const dayKey = `${y}-${m}-${day}`

  const now = new Date()
  const isToday =
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate()
  const yesterday = new Date(now)
  yesterday.setDate(now.getDate() - 1)
  const isYesterday =
    d.getFullYear() === yesterday.getFullYear() &&
    d.getMonth() === yesterday.getMonth() &&
    d.getDate() === yesterday.getDate()

  if (isToday) {
    return { dayKey, shortLabel: "Сегодня", fullLabel: "Сегодня" }
  }
  if (isYesterday) {
    return { dayKey, shortLabel: "Вчера", fullLabel: "Вчера" }
  }
  const sameYear = d.getFullYear() === now.getFullYear()
  const shortLabel = d
    .toLocaleDateString("ru-RU", { day: "numeric", month: "short" })
    .replace(/\.$/, "")
  const fullLabel = d.toLocaleDateString("ru-RU", {
    day: "numeric",
    month: "long",
    ...(sameYear ? {} : { year: "numeric" }),
  })
  return { dayKey, shortLabel, fullLabel }
}

function pluralMessagesRu(n: number): string {
  const mod100 = n % 100
  const mod10 = n % 10
  if (mod100 >= 11 && mod100 <= 14) return `${n} сообщ.`
  if (mod10 === 1) return `${n} сообщ.`
  return `${n} сообщ.`
}

/**
 * Right-side vertical message navigator:
 * - Individual message ticks occupy at most 50% of the chat-to-composer height.
 * - Older turns beyond that half-height budget collapse into Day markers above a subtle divider.
 * - Hovering a message shows its preview card on the left; hovering a Day opens an interactive
 *   left popover listing all prompts from that day so the user can click any message directly.
 * - Navigation happens strictly on click (never yanks scroll on accidental hover), while mouse
 *   wheel over the rail still scrolls the chat feed smoothly.
 */
export function MessageScrubRail({
  turns,
  loadedMinSeq,
  scrollContainerRef,
  onJumpToSeq,
  loadingOlder = false,
}: MessageScrubRailProps) {
  const outerRef = useRef<HTMLDivElement | null>(null)
  const railRef = useRef<HTMLDivElement | null>(null)
  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const [viewportHeight, setViewportHeight] = useState<number>(600)
  const [activeSeq, setActiveSeq] = useState<number | null>(null)
  const [hoveredKey, setHoveredKey] = useState<string | null>(null)
  const [popoverOffsetY, setPopoverOffsetY] = useState<number>(0)

  const clearCloseTimer = useCallback(() => {
    if (closeTimerRef.current !== null) {
      clearTimeout(closeTimerRef.current)
      closeTimerRef.current = null
    }
  }, [])

  const scheduleClosePopover = useCallback(() => {
    clearCloseTimer()
    closeTimerRef.current = setTimeout(() => {
      closeTimerRef.current = null
      setHoveredKey(null)
    }, 260)
  }, [clearCloseTimer])

  useEffect(() => {
    return () => clearCloseTimer()
  }, [clearCloseTimer])

  // Measure the available chat height (between chat top and message composer)
  useEffect(() => {
    const outer = outerRef.current
    const container = scrollContainerRef.current
    const target = outer || container
    if (!target) return
    const update = () => {
      const h = outer?.clientHeight || container?.clientHeight || 0
      if (h > 0) setViewportHeight(h)
    }
    update()
    if (typeof ResizeObserver === "undefined") {
      window.addEventListener("resize", update)
      return () => window.removeEventListener("resize", update)
    }
    const ro = new ResizeObserver(update)
    if (outer) ro.observe(outer)
    if (container && container !== outer) ro.observe(container)
    return () => ro.disconnect()
  }, [scrollContainerRef])

  // Keep active indicator synced with the currently visible user prompt in the chat viewport
  const syncActiveFromScroll = useCallback(() => {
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
  }, [scrollContainerRef])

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

  // Allow mouse-wheel scrolling directly over the right rail (never blocks scrolling inside the left Day popover)
  useEffect(() => {
    const rail = railRef.current
    if (!rail) return
    const onWheel = (e: WheelEvent) => {
      const container = scrollContainerRef.current
      if (!container) return
      e.preventDefault()
      const deltaY =
        e.deltaMode === 1
          ? e.deltaY * 32
          : e.deltaMode === 2
            ? e.deltaY * container.clientHeight
            : e.deltaY
      container.scrollTop += deltaY
    }
    rail.addEventListener("wheel", onWheel, { passive: false })
    return () => rail.removeEventListener("wheel", onWheel)
  }, [scrollContainerRef])

  // Half-height budget rule:
  // Up to 50% of chat-to-composer height shows individual message ticks (newest prompts);
  // everything older than that half-height budget collapses into Day ticks above the divider.
  const { dayEntries, messageEntries, allEntries } = useMemo(() => {
    const halfHeightPx = Math.max(120, Math.floor(viewportHeight * 0.5))
    const maxMessageSlots = Math.max(6, Math.floor((halfHeightPx - 16) / MESSAGE_SLOT_PX))

    if (turns.length <= maxMessageSlots) {
      const msgs: Extract<RailEntry, { kind: "message" }>[] = turns.map((turn) => ({
        kind: "message",
        key: `m:${turn.id}`,
        turn,
      }))
      return { dayEntries: [] as Extract<RailEntry, { kind: "day" }>[], messageEntries: msgs, allEntries: msgs as RailEntry[] }
    }

    const splitIdx = turns.length - maxMessageSlots
    const olderTurns = turns.slice(0, splitIdx)
    const recentTurns = turns.slice(splitIdx)

    const grouped = new Map<string, Extract<RailEntry, { kind: "day" }>>()
    const days: Extract<RailEntry, { kind: "day" }>[] = []
    for (const turn of olderTurns) {
      const info = getLocalDayInfo(turn.createdAt)
      let bucket = grouped.get(info.dayKey)
      if (!bucket) {
        bucket = {
          kind: "day",
          key: `d:${info.dayKey}`,
          dayKey: info.dayKey,
          shortLabel: info.shortLabel,
          fullLabel: info.fullLabel,
          turns: [],
        }
        grouped.set(info.dayKey, bucket)
        days.push(bucket)
      }
      bucket.turns.push(turn)
    }

    const msgs: Extract<RailEntry, { kind: "message" }>[] = recentTurns.map((turn) => ({
      kind: "message",
      key: `m:${turn.id}`,
      turn,
    }))
    return {
      dayEntries: days,
      messageEntries: msgs,
      allEntries: [...days, ...msgs] as RailEntry[],
    }
  }, [turns, viewportHeight])

  const hoveredEntry = useMemo(
    () => (hoveredKey ? allEntries.find((e) => e.key === hoveredKey) || null : null),
    [allEntries, hoveredKey]
  )

  const handleHoverEntry = useCallback(
    (entry: RailEntry, el: HTMLElement) => {
      clearCloseTimer()
      setHoveredKey(entry.key)
      const outer = outerRef.current
      if (!outer) return
      const outerRect = outer.getBoundingClientRect()
      const elRect = el.getBoundingClientRect()
      const centerRel = elRect.top + elRect.height / 2 - (outerRect.top + outerRect.height / 2)
      const estHalfPopover = entry.kind === "day" ? 155 : 44
      const maxShift = Math.max(0, outerRect.height / 2 - estHalfPopover - 8)
      setPopoverOffsetY(Math.max(-maxShift, Math.min(maxShift, Math.round(centerRel))))
    },
    [clearCloseTimer]
  )

  const handleJump = useCallback(
    (seq: number, closeAfter = false) => {
      setActiveSeq(seq)
      onJumpToSeq(seq)
      if (closeAfter) {
        clearCloseTimer()
        setHoveredKey(null)
      }
    },
    [onJumpToSeq, clearCloseTimer]
  )

  if (turns.length < 2) return null

  const hoveredMsgTs =
    hoveredEntry?.kind === "message" ? formatMessageTimestamp(hoveredEntry.turn.createdAt) : null

  return (
    <div
      ref={outerRef}
      className="hidden sm:flex absolute right-1.5 top-2 bottom-2 z-50 items-center select-none pointer-events-none"
    >
      {/* Left floating preview (single message) OR interactive day message picker */}
      {hoveredEntry && (
        <div
          onMouseEnter={clearCloseTimer}
          onMouseLeave={scheduleClosePopover}
          className={hoveredEntry.kind === "day" ? "pointer-events-auto pr-2" : "pointer-events-none pr-2"}
          style={{
            transform: `translateY(${popoverOffsetY}px)`,
            transition: "transform 90ms ease-out",
          }}
        >
          {hoveredEntry.kind === "message" ? (
            <div className="w-[268px] max-w-[44vw] rounded-xl border border-white/[0.15] bg-[#11121a]/96 backdrop-blur-xl px-3 py-2 shadow-2xl shadow-black/85">
              <div className="flex items-center justify-between gap-2 text-[10px] font-mono text-zinc-400 mb-1 whitespace-nowrap">
                <span className="text-zinc-200 font-semibold shrink-0 whitespace-nowrap">
                  #{hoveredEntry.turn.index} / {turns.length}
                </span>
                <div className="flex items-center gap-1.5 shrink-0 whitespace-nowrap">
                  {loadingOlder && (
                    <span className="text-[10px] text-zinc-400 whitespace-nowrap">Загрузка…</span>
                  )}
                  {hoveredMsgTs && (
                    <span className="text-zinc-400 whitespace-nowrap">{hoveredMsgTs.short}</span>
                  )}
                </div>
              </div>
              <div className="text-xs text-zinc-100 leading-snug line-clamp-2 break-words">
                {cleanTurnPreview(hoveredEntry.turn.preview)}
              </div>
            </div>
          ) : (
            <div className="w-[304px] max-w-[50vw] rounded-xl border border-white/[0.15] bg-[#11121a]/96 backdrop-blur-xl shadow-2xl shadow-black/85 overflow-hidden">
              <div className="px-3 py-2 border-b border-white/[0.08] flex items-center justify-between gap-2 bg-white/[0.025]">
                <div className="flex items-center gap-1.5 min-w-0">
                  <CalendarDays className="w-3.5 h-3.5 text-violet-300 shrink-0" />
                  <span className="text-xs font-semibold text-zinc-100 truncate">
                    {hoveredEntry.fullLabel}
                  </span>
                </div>
                <span className="text-[10px] font-mono text-zinc-400 shrink-0 whitespace-nowrap">
                  {loadingOlder ? "Загрузка…" : pluralMessagesRu(hoveredEntry.turns.length)}
                </span>
              </div>
              <div className="max-h-[min(320px,54vh)] overflow-y-auto p-1 space-y-0.5">
                {hoveredEntry.turns.map((turn) => {
                  const isTurnActive = activeSeq === turn.seq
                  const ts = formatMessageTimestamp(turn.createdAt)
                  const timeOnly = ts ? ts.short.split(",").pop()?.trim() || ts.short : ""
                  return (
                    <button
                      key={turn.id}
                      type="button"
                      onClick={() => handleJump(turn.seq, true)}
                      className={`w-full text-left rounded-lg px-2.5 py-1.5 transition cursor-pointer ${
                        isTurnActive
                          ? "bg-violet-500/20 border border-violet-400/35 text-white"
                          : "border border-transparent hover:bg-white/[0.07] text-zinc-200"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2 text-[10px] font-mono text-zinc-400 mb-0.5">
                        <span className={isTurnActive ? "text-violet-200 font-semibold" : "text-zinc-300"}>
                          #{turn.index}
                        </span>
                        {timeOnly && <span className="text-zinc-500">{timeOnly}</span>}
                      </div>
                      <div className="text-[11px] leading-snug line-clamp-2 break-words text-zinc-100">
                        {cleanTurnPreview(turn.preview)}
                      </div>
                    </button>
                  )
                })}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Interactive vertical tick rail strictly clamped within chat viewport */}
      <div
        ref={railRef}
        onMouseEnter={clearCloseTimer}
        onMouseLeave={scheduleClosePopover}
        role="navigation"
        aria-label="Навигация по сообщениям в чате"
        className={`pointer-events-auto max-h-full flex flex-col items-end py-1.5 px-1 rounded-full border transition-colors duration-150 overflow-y-auto ${
          hoveredKey !== null
            ? "bg-[#12131c]/90 border-white/[0.14] shadow-xl shadow-black/70 backdrop-blur-md"
            : "bg-transparent border-transparent hover:bg-[#12131c]/75"
        }`}
        style={{
          maxHeight: Math.max(180, viewportHeight - 16),
          scrollbarWidth: "none",
        }}
      >
        {dayEntries.map((day) => {
          const isHovered = hoveredKey === day.key
          const containsActive = activeSeq !== null && day.turns.some((t) => t.seq === activeSeq)
          const widthClass = isHovered ? "w-6" : containsActive ? "w-[18px]" : "w-3.5"
          const colorClass = isHovered
            ? "bg-violet-300 shadow-[0_0_8px_rgba(196,181,253,0.8)]"
            : containsActive
              ? "bg-violet-300/90"
              : "bg-violet-400/55"
          return (
            <button
              key={day.key}
              type="button"
              onMouseEnter={(e) => handleHoverEntry(day, e.currentTarget)}
              onClick={() => {
                const target =
                  (activeSeq !== null && day.turns.find((t) => t.seq === activeSeq)) ||
                  day.turns[0]
                if (target) handleJump(target.seq)
              }}
              aria-label={`${day.fullLabel} (${day.turns.length})`}
              className="w-7 h-[10px] shrink-0 flex items-center justify-end pr-0.5 cursor-pointer focus:outline-none"
            >
              <span
                className={`block rounded-full h-[4px] transition-all duration-100 ${widthClass} ${colorClass}`}
              />
            </button>
          )
        })}

        {dayEntries.length > 0 && messageEntries.length > 0 && (
          <div className="w-4 my-1 h-px bg-white/[0.16] shrink-0 mr-0.5" />
        )}

        {messageEntries.map((entry, idx) => {
          const turn = entry.turn
          const isHovered = hoveredKey === entry.key
          const hoveredMsgIdx =
            hoveredEntry?.kind === "message"
              ? messageEntries.findIndex((m) => m.key === hoveredEntry.key)
              : -1
          const isNearHovered = hoveredMsgIdx >= 0 && Math.abs(hoveredMsgIdx - idx) === 1
          const isActive = activeSeq === turn.seq
          const isLoaded = loadedMinSeq === null || turn.seq >= loadedMinSeq

          const widthClass = isHovered
            ? "w-5"
            : isNearHovered
              ? "w-3.5"
              : isActive
                ? "w-4"
                : "w-2.5"
          const colorClass = isHovered
            ? "bg-white shadow-[0_0_8px_rgba(255,255,255,0.65)]"
            : isActive
              ? "bg-zinc-200"
              : isLoaded
                ? "bg-zinc-500/70"
                : "bg-zinc-700/55"

          return (
            <button
              key={entry.key}
              type="button"
              onMouseEnter={(e) => handleHoverEntry(entry, e.currentTarget)}
              onClick={() => handleJump(turn.seq)}
              aria-label={`Сообщение #${turn.index}`}
              className="w-7 h-[8px] shrink-0 flex items-center justify-end pr-0.5 cursor-pointer focus:outline-none"
            >
              <span
                className={`block rounded-full h-[3px] transition-all duration-100 ${widthClass} ${colorClass}`}
              />
            </button>
          )
        })}
      </div>
    </div>
  )
}
