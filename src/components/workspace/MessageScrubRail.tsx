import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { ChevronDown, ChevronUp } from "lucide-react"
import { useI18n, type ResolvedLanguage } from "../../i18n"

export interface SessionTurnNavItem {
  id: string
  seq: number
  index: number
  preview: string
  createdAt: string
}

interface MessageScrubRailProps {
  sessionId?: string | null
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
      title: string
      metaLabel: string
      fullDateLabel: string
      turns: SessionTurnNavItem[]
    }

const COMPACT_DIRECT_DOT_LIMIT = 14
const TRIVIAL_PROMPT_RE =
  /^(?:продолж\w*|да|ок|окей|пуш\w*|готово|спасибо|понял\w*|ага|угу|дальше|continue|ok|okay|yes|push|go|done|thanks|next)[.!?…\s]*$/i

function cleanTurnPreview(raw: string | undefined, fallback: string): string {
  const cleaned = String(raw || "")
    .replace(/<\/?USER_REQUEST>/gi, "")
    .replace(/\s+/g, " ")
    .trim()
  return cleaned || fallback
}

function getLocalDayKey(d: Date): string {
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, "0")
  const day = String(d.getDate()).padStart(2, "0")
  return `${y}-${m}-${day}`
}

function formatTimeHM(iso: string | undefined, locale: string): string {
  const ts = iso ? Date.parse(iso) : NaN
  if (!Number.isFinite(ts)) return ""
  return new Date(ts).toLocaleTimeString(locale, {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  })
}

function formatDayShortMeta(
  isoFirst: string | undefined,
  isoLast: string | undefined,
  count: number,
  lang: ResolvedLanguage,
  locale: string
): { fullDateLabel: string; metaLabel: string } {
  const tsFirst = isoFirst ? Date.parse(isoFirst) : NaN
  const tsLast = isoLast ? Date.parse(isoLast) : NaN
  const turnsText =
    lang === "en"
      ? count === 1
        ? "1 turn"
        : `${count} turns`
      : `${count} сообщ.`

  if (!Number.isFinite(tsFirst)) {
    const label = lang === "en" ? "Earlier" : "Ранее"
    return { fullDateLabel: label, metaLabel: `${label} · ${turnsText}` }
  }

  const dFirst = new Date(tsFirst)
  const now = new Date()
  const todayKey = getLocalDayKey(now)
  const yesterday = new Date(now)
  yesterday.setDate(now.getDate() - 1)
  const yesterdayKey = getLocalDayKey(yesterday)
  const key = getLocalDayKey(dFirst)
  const sameYear = dFirst.getFullYear() === now.getFullYear()

  let dayPart: string
  let fullDateLabel: string
  if (key === todayKey) {
    dayPart = lang === "en" ? "Today" : "Сегодня"
    fullDateLabel = dayPart
  } else if (key === yesterdayKey) {
    dayPart = lang === "en" ? "Yesterday" : "Вчера"
    fullDateLabel = dayPart
  } else {
    dayPart = dFirst.toLocaleDateString(locale, {
      weekday: "short",
      day: "numeric",
      month: "short",
      ...(sameYear ? {} : { year: "numeric" }),
    })
    fullDateLabel = dFirst.toLocaleDateString(locale, {
      day: "numeric",
      month: "long",
      ...(sameYear ? {} : { year: "numeric" }),
    })
  }

  const t1 = formatTimeHM(isoFirst, locale)
  const t2 = Number.isFinite(tsLast) ? formatTimeHM(isoLast, locale) : ""
  const timeRange = t1 && t2 && t1 !== t2 ? `${t1} – ${t2}` : t1

  return {
    fullDateLabel,
    metaLabel: timeRange ? `${dayPart}, ${timeRange} · ${turnsText}` : `${dayPart} · ${turnsText}`,
  }
}

function pickDayTitle(turns: SessionTurnNavItem[], fullDateLabel: string, fallback: string): string {
  for (const t of turns) {
    const cleaned = cleanTurnPreview(t.preview, "")
    if (cleaned.length >= 10 && !TRIVIAL_PROMPT_RE.test(cleaned)) {
      return cleaned.length > 68 ? `${cleaned.slice(0, 67).trimEnd()}…` : cleaned
    }
  }
  const first = cleanTurnPreview(turns[0]?.preview, "")
  if (first && !TRIVIAL_PROMPT_RE.test(first)) return first
  return fullDateLabel || fallback
}

/**
 * Right-side vertical message navigator:
 * - Compact chats render sleek individual message dots.
 * - Longer multi-day chats collapse earlier days into vertical pill capsules above,
 *   while keeping today's (or the most recent day's) messages as dots at the bottom.
 * - The rail itself scrolls smoothly (wheel + top/bottom chevrons + edge fade) when long,
 *   staying strictly inside the chat viewport above the composer.
 * - Hovering a Day capsule opens an interactive floating card on the left listing all
 *   turns from that day with timestamps so you can click directly to any message.
 * - Navigation occurs strictly on click (hover never yanks scroll).
 */
export function MessageScrubRail({
  sessionId = null,
  turns,
  loadedMinSeq,
  scrollContainerRef,
  onJumpToSeq,
  loadingOlder = false,
}: MessageScrubRailProps) {
  const { lang, locale, L } = useI18n()
  const outerRef = useRef<HTMLDivElement | null>(null)
  const railBoxRef = useRef<HTMLDivElement | null>(null)
  const trackRef = useRef<HTMLDivElement | null>(null)
  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const isRailHoveredRef = useRef(false)
  const manualRailScrollUntilRef = useRef(0)
  const lastUserChatScrollAtRef = useRef(0)
  const prevSyncedActiveSeqRef = useRef<number | null>(null)
  const initializedSessionKeyRef = useRef<string | null>(null)
  const entriesRef = useRef<RailEntry[]>([])

  const [viewportHeight, setViewportHeight] = useState<number>(600)
  const [activeSeq, setActiveSeq] = useState<number | null>(null)
  const [hoveredKey, setHoveredKey] = useState<string | null>(null)
  const [popoverOffsetY, setPopoverOffsetY] = useState<number>(0)
  const [canScrollUp, setCanScrollUp] = useState(false)
  const [canScrollDown, setCanScrollDown] = useState(false)

  const clearCloseTimer = useCallback(() => {
    isRailHoveredRef.current = true
    if (closeTimerRef.current !== null) {
      clearTimeout(closeTimerRef.current)
      closeTimerRef.current = null
    }
  }, [])

  const scheduleClosePopover = useCallback(() => {
    isRailHoveredRef.current = false
    if (closeTimerRef.current !== null) {
      clearTimeout(closeTimerRef.current)
    }
    closeTimerRef.current = setTimeout(() => {
      closeTimerRef.current = null
      setHoveredKey(null)
    }, 260)
  }, [])

  useEffect(() => {
    return () => clearCloseTimer()
  }, [clearCloseTimer])

  const syncTrackScrollEdges = useCallback(() => {
    const el = trackRef.current
    if (!el) return
    const overflow = el.scrollHeight - el.clientHeight > 2
    setCanScrollUp(overflow && el.scrollTop > 2)
    setCanScrollDown(overflow && el.scrollTop + el.clientHeight < el.scrollHeight - 2)
  }, [])

  const isVisible = turns.length >= 2

  // Measure the available chat height (between chat top and message composer)
  useEffect(() => {
    if (!isVisible) return
    const outer = outerRef.current
    const container = scrollContainerRef.current
    const target = outer || container
    if (!target) return
    const update = () => {
      const h = outer?.clientHeight || container?.clientHeight || 0
      if (h > 0) setViewportHeight(h)
      syncTrackScrollEdges()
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
  }, [isVisible, scrollContainerRef, syncTrackScrollEdges])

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
    const markUserChatScroll = () => {
      lastUserChatScrollAtRef.current = Date.now()
    }
    const onScroll = () => {
      if (rafId !== null) return
      rafId = requestAnimationFrame(() => {
        rafId = null
        syncActiveFromScroll()
      })
    }
    container.addEventListener("wheel", markUserChatScroll, { passive: true })
    container.addEventListener("touchmove", markUserChatScroll, { passive: true })
    container.addEventListener("pointerdown", markUserChatScroll, { passive: true })
    container.addEventListener("scroll", onScroll, { passive: true })
    syncActiveFromScroll()
    return () => {
      container.removeEventListener("wheel", markUserChatScroll)
      container.removeEventListener("touchmove", markUserChatScroll)
      container.removeEventListener("pointerdown", markUserChatScroll)
      container.removeEventListener("scroll", onScroll)
      if (rafId !== null) cancelAnimationFrame(rafId)
    }
  }, [scrollContainerRef, syncActiveFromScroll, turns.length, loadedMinSeq])

  // Build rail entries:
  // - If total messages fit compactly (<= 14) or belong to a single short day, render individual dots.
  // - When there are many messages: bottom dots = today's messages (or latest day if none today);
  //   earlier days above collapse into vertical pill capsules!
  const entries = useMemo<RailEntry[]>(() => {
    if (turns.length === 0) return []

    const emptyFallback = lang === "en" ? "Attachment / empty prompt" : "Вложение / пустой запрос"
    const todayKey = getLocalDayKey(new Date())

    const dayKeyOf = (t: SessionTurnNavItem) => {
      const ts = t.createdAt ? Date.parse(t.createdAt) : NaN
      return Number.isFinite(ts) ? getLocalDayKey(new Date(ts)) : "unknown"
    }

    const uniqueDays = new Set<string>()
    for (const t of turns) uniqueDays.add(dayKeyOf(t))

    if (turns.length <= COMPACT_DIRECT_DOT_LIMIT && uniqueDays.size <= 1) {
      return turns.map((turn) => ({ kind: "message", key: `m:${turn.id}`, turn }))
    }

    const hasTodayTurns = uniqueDays.has(todayKey)
    const latestDayKey = dayKeyOf(turns[turns.length - 1])
    const dotDayKey = hasTodayTurns ? todayKey : latestDayKey

    // If all turns belong to a single day (e.g. >14 messages all sent today), keep dots scrollable!
    if (uniqueDays.size <= 1) {
      return turns.map((turn) => ({ kind: "message", key: `m:${turn.id}`, turn }))
    }

    // Separate older days (pills) from today / latest day (dots at the bottom)
    const dayBuckets = new Map<string, SessionTurnNavItem[]>()
    const dayOrder: string[] = []
    const dotTurns: SessionTurnNavItem[] = []

    for (const turn of turns) {
      const dk = dayKeyOf(turn)
      if (dk === dotDayKey) {
        dotTurns.push(turn)
      } else {
        let arr = dayBuckets.get(dk)
        if (!arr) {
          arr = []
          dayBuckets.set(dk, arr)
          dayOrder.push(dk)
        }
        arr.push(turn)
      }
    }

    const result: RailEntry[] = []
    for (const dk of dayOrder) {
      const bucketTurns = dayBuckets.get(dk) || []
      if (bucketTurns.length === 0) continue
      const first = bucketTurns[0]
      const last = bucketTurns[bucketTurns.length - 1]
      const { fullDateLabel, metaLabel } = formatDayShortMeta(
        first.createdAt,
        last.createdAt,
        bucketTurns.length,
        lang,
        locale
      )
      result.push({
        kind: "day",
        key: `d:${dk}`,
        dayKey: dk,
        title: pickDayTitle(bucketTurns, fullDateLabel, emptyFallback),
        metaLabel,
        fullDateLabel,
        turns: bucketTurns,
      })
    }

    for (const turn of dotTurns) {
      result.push({ kind: "message", key: `m:${turn.id}`, turn })
    }

    return result
  }, [turns, lang, locale])
  entriesRef.current = entries

  // Sync track overflow state whenever entries or viewport height change
  useEffect(() => {
    const id = requestAnimationFrame(() => syncTrackScrollEdges())
    return () => cancelAnimationFrame(id)
  }, [entries.length, viewportHeight, syncTrackScrollEdges])

  // On initial mount / session switch ONLY, scroll the rail once to the bottom so newest dots are visible.
  // Never re-snap to bottom when messages are deleted/appended or while the user is browsing older days!
  const sessionInitKey = sessionId ?? "__default__"
  useEffect(() => {
    const el = trackRef.current
    if (!el || entries.length === 0) return
    if (initializedSessionKeyRef.current !== sessionInitKey) {
      initializedSessionKeyRef.current = sessionInitKey
      manualRailScrollUntilRef.current = 0
      prevSyncedActiveSeqRef.current = null
      el.scrollTop = el.scrollHeight
      syncTrackScrollEdges()
    }
  }, [entries.length, sessionInitKey, syncTrackScrollEdges])

  // Keep active pill/dot visible inside the rail ONLY when the user actively scrolled the main chat feed
  // and is NOT hovering or manually scrolling the rail (prevents ever snapping back down after arrow/wheel clicks!).
  useEffect(() => {
    if (activeSeq === null) return
    if (prevSyncedActiveSeqRef.current === activeSeq) return
    prevSyncedActiveSeqRef.current = activeSeq
    const now = Date.now()
    if (
      isRailHoveredRef.current ||
      now < manualRailScrollUntilRef.current ||
      now - lastUserChatScrollAtRef.current > 1500
    ) {
      return
    }

    const track = trackRef.current
    if (!track || track.scrollHeight <= track.clientHeight + 2) return
    const activeEntry = entriesRef.current.find((e) =>
      e.kind === "message"
        ? e.turn.seq === activeSeq
        : e.turns.some((t) => t.seq === activeSeq)
    )
    if (!activeEntry) return
    const btn = track.querySelector<HTMLElement>(`[data-rail-key="${CSS.escape(activeEntry.key)}"]`)
    if (!btn) return
    const tRect = track.getBoundingClientRect()
    const bRect = btn.getBoundingClientRect()
    if (bRect.top < tRect.top + 22) {
      const targetTop = Math.max(0, track.scrollTop - (tRect.top + 24 - bRect.top))
      track.scrollTo({ top: targetTop, behavior: "smooth" })
    } else if (bRect.bottom > tRect.bottom - 22) {
      const targetTop = track.scrollTop + (bRect.bottom - (tRect.bottom - 24))
      track.scrollTo({ top: targetTop, behavior: "smooth" })
    }
  }, [activeSeq])

  // Wheel over the entire rail box: when the rail overflows, ALWAYS scroll ONLY the rail
  // (never leak scroll at top/bottom to the chat behind it, which would fight the user and yank activeSeq!).
  useEffect(() => {
    if (!isVisible) return
    const box = railBoxRef.current
    if (!box) return
    const onWheel = (e: WheelEvent) => {
      const track = trackRef.current
      if (!track) return
      const overflows = track.scrollHeight > track.clientHeight + 2
      if (overflows) {
        e.preventDefault()
        e.stopPropagation()
        manualRailScrollUntilRef.current = Date.now() + 15_000
        const dy = e.deltaMode === 1 ? e.deltaY * 24 : e.deltaY
        track.scrollTop += dy
        syncTrackScrollEdges()
        return
      }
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
    box.addEventListener("wheel", onWheel, { passive: false })
    return () => box.removeEventListener("wheel", onWheel)
  }, [isVisible, scrollContainerRef, syncTrackScrollEdges])

  const scrollTrackBy = useCallback(
    (delta: number) => {
      const el = trackRef.current
      if (!el) return
      isRailHoveredRef.current = true
      manualRailScrollUntilRef.current = Date.now() + 15_000
      const maxTop = Math.max(0, el.scrollHeight - el.clientHeight)
      const targetTop = Math.max(0, Math.min(maxTop, el.scrollTop + delta))
      el.scrollTo({ top: targetTop, behavior: "smooth" })
      setTimeout(syncTrackScrollEdges, 260)
    },
    [syncTrackScrollEdges]
  )

  const hoveredEntry = useMemo(
    () => (hoveredKey ? entries.find((e) => e.key === hoveredKey) || null : null),
    [entries, hoveredKey]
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
      const estHalfPopover = entry.kind === "day" ? 165 : 46
      const maxShift = Math.max(0, outerRect.height / 2 - estHalfPopover - 10)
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

  const emptyFallback = L("Вложение / пустой запрос", "Attachment / empty prompt")
  const trackMaxHeight = Math.max(160, Math.min(viewportHeight - 64, Math.floor(viewportHeight * 0.78)))

  // Soft vertical edge fade mask matching the reference UI when scrollable
  const maskImage =
    canScrollUp && canScrollDown
      ? "linear-gradient(to bottom, transparent 0px, black 22px, black calc(100% - 22px), transparent 100%)"
      : canScrollUp
        ? "linear-gradient(to bottom, transparent 0px, black 22px, black 100%)"
        : canScrollDown
          ? "linear-gradient(to bottom, black 0px, black calc(100% - 22px), transparent 100%)"
          : undefined

  return (
    <div
      ref={outerRef}
      className="hidden sm:flex absolute right-1.5 top-3 bottom-3 z-40 items-center select-none pointer-events-none"
    >
      {/* Left floating preview (single today message) OR interactive Day card */}
      {hoveredEntry && (
        <div
          onMouseEnter={clearCloseTimer}
          onMouseLeave={scheduleClosePopover}
          className={hoveredEntry.kind === "day" ? "pointer-events-auto pr-2.5" : "pointer-events-none pr-2.5"}
          style={{
            transform: `translateY(${popoverOffsetY}px)`,
            transition: "transform 90ms ease-out",
          }}
        >
          {hoveredEntry.kind === "message" ? (
            <div className="w-[300px] max-w-[46vw] rounded-2xl border border-white/[0.11] bg-[#18191f]/96 backdrop-blur-xl px-3.5 py-2.5 shadow-2xl shadow-black/80">
              <div className="flex items-center justify-between gap-2 text-[11px] font-mono text-zinc-400 mb-1 whitespace-nowrap">
                <span className="text-zinc-200 font-medium shrink-0">
                  #{hoveredEntry.turn.index} / {turns.length}
                </span>
                <div className="flex items-center gap-2 shrink-0">
                  {loadingOlder && (
                    <span className="text-[10px] text-zinc-400">{L("Загрузка…", "Loading…")}</span>
                  )}
                  {formatTimeHM(hoveredEntry.turn.createdAt, locale) && (
                    <span className="text-zinc-500 tabular-nums">
                      {formatTimeHM(hoveredEntry.turn.createdAt, locale)}
                    </span>
                  )}
                </div>
              </div>
              <div className="text-[13px] text-zinc-100 leading-snug line-clamp-2 break-words">
                {cleanTurnPreview(hoveredEntry.turn.preview, emptyFallback)}
              </div>
            </div>
          ) : (
            <div className="w-[356px] max-w-[54vw] rounded-2xl border border-white/[0.11] bg-[#18191f]/96 backdrop-blur-xl px-4 py-3.5 shadow-2xl shadow-black/85 overflow-hidden">
              <div className="min-w-0">
                <div className="text-[15px] font-semibold text-zinc-100 leading-snug truncate">
                  {hoveredEntry.title}
                </div>
                <div className="mt-0.5 flex items-center justify-between gap-2 text-xs text-zinc-400 tabular-nums">
                  <span className="truncate">{hoveredEntry.metaLabel}</span>
                  {loadingOlder && (
                    <span className="text-[10px] text-zinc-400 shrink-0">
                      {L("Загрузка…", "Loading…")}
                    </span>
                  )}
                </div>
              </div>
              <div className="mt-3 max-h-[min(320px,52vh)] overflow-y-auto space-y-0.5 -mx-2 px-1">
                {hoveredEntry.turns.map((turn) => {
                  const isTurnActive = activeSeq === turn.seq
                  const hm = formatTimeHM(turn.createdAt, locale)
                  return (
                    <button
                      key={turn.id}
                      type="button"
                      onClick={() => handleJump(turn.seq, true)}
                      className={`w-full text-left flex items-baseline gap-3 rounded-lg px-2 py-1.5 transition cursor-pointer ${
                        isTurnActive
                          ? "bg-white/[0.1] text-white"
                          : "hover:bg-white/[0.06] text-zinc-200 hover:text-white"
                      }`}
                    >
                      <span className="text-xs font-mono text-zinc-500 shrink-0 w-[38px] tabular-nums">
                        {hm || `#${turn.index}`}
                      </span>
                      <span className="text-[13px] leading-snug truncate flex-1 min-w-0">
                        {cleanTurnPreview(turn.preview, emptyFallback)}
                      </span>
                    </button>
                  )
                })}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Sleek vertical rail with top/bottom scroll chevrons, vertical day capsules, and today message dots */}
      <div
        ref={railBoxRef}
        onMouseEnter={clearCloseTimer}
        onMouseLeave={scheduleClosePopover}
        role="navigation"
        aria-label={L("Навигация по сообщениям в чате", "Chat message navigator")}
        className={`pointer-events-auto flex flex-col items-center py-1 px-0.5 rounded-full border transition-colors duration-150 ${
          hoveredKey !== null
            ? "bg-[#14151c]/88 border-white/[0.1] shadow-xl shadow-black/70 backdrop-blur-md"
            : "bg-transparent border-transparent hover:bg-[#14151c]/65"
        }`}
      >
        {(canScrollUp || canScrollDown) && (
          <button
            type="button"
            onClick={() => scrollTrackBy(-140)}
            disabled={!canScrollUp}
            aria-label={L("Прокрутить список вверх", "Scroll list up")}
            className={`w-6 h-5 flex items-center justify-center rounded-full transition ${
              canScrollUp
                ? "text-zinc-400 hover:text-zinc-100 cursor-pointer"
                : "text-zinc-700/40 cursor-default"
            }`}
          >
            <ChevronUp className="w-3.5 h-3.5" />
          </button>
        )}

        <div
          ref={trackRef}
          onScroll={syncTrackScrollEdges}
          className="flex flex-col items-center overflow-y-auto py-1"
          style={{
            maxHeight: trackMaxHeight,
            scrollbarWidth: "none",
            WebkitMaskImage: maskImage,
            maskImage,
          }}
        >
          {entries.map((entry) => {
            if (entry.kind === "day") {
              const isHovered = hoveredKey === entry.key
              const containsActive = activeSeq !== null && entry.turns.some((t) => t.seq === activeSeq)
              return (
                <button
                  key={entry.key}
                  data-rail-key={entry.key}
                  type="button"
                  onMouseEnter={(e) => handleHoverEntry(entry, e.currentTarget)}
                  onClick={() => {
                    const target =
                      (activeSeq !== null && entry.turns.find((t) => t.seq === activeSeq)) ||
                      entry.turns[0]
                    if (target) handleJump(target.seq)
                  }}
                  aria-label={`${entry.fullDateLabel} (${entry.turns.length})`}
                  className="w-6 h-[19px] shrink-0 flex items-center justify-center cursor-pointer focus:outline-none"
                >
                  <span
                    className={`block rounded-full transition-all duration-120 ${
                      isHovered
                        ? "w-[5px] h-[14px] bg-zinc-100 shadow-[0_0_8px_rgba(255,255,255,0.5)]"
                        : containsActive
                          ? "w-[5px] h-[13px] bg-zinc-200"
                          : "w-[4px] h-[12px] bg-zinc-600/80 hover:bg-zinc-400"
                    }`}
                  />
                </button>
              )
            }

            const turn = entry.turn
            const isHovered = hoveredKey === entry.key
            const isActive = activeSeq === turn.seq
            const isLoaded = loadedMinSeq === null || turn.seq >= loadedMinSeq

            return (
              <button
                key={entry.key}
                data-rail-key={entry.key}
                type="button"
                onMouseEnter={(e) => handleHoverEntry(entry, e.currentTarget)}
                onClick={() => handleJump(turn.seq)}
                aria-label={L(`Сообщение #${turn.index}`, `Message #${turn.index}`)}
                className="w-6 h-[11px] shrink-0 flex items-center justify-center cursor-pointer focus:outline-none"
              >
                <span
                  className={`block rounded-full transition-all duration-120 ${
                    isHovered
                      ? "w-[6px] h-[6px] bg-white shadow-[0_0_8px_rgba(255,255,255,0.65)]"
                      : isActive
                        ? "w-[6px] h-[6px] bg-zinc-100"
                        : isLoaded
                          ? "w-[5px] h-[5px] bg-zinc-500/80"
                          : "w-[5px] h-[5px] bg-zinc-700/70"
                  }`}
                />
              </button>
            )
          })}
        </div>

        {(canScrollUp || canScrollDown) && (
          <button
            type="button"
            onClick={() => scrollTrackBy(140)}
            disabled={!canScrollDown}
            aria-label={L("Прокрутить список вниз", "Scroll list down")}
            className={`w-6 h-5 flex items-center justify-center rounded-full transition ${
              canScrollDown
                ? "text-zinc-400 hover:text-zinc-100 cursor-pointer"
                : "text-zinc-700/40 cursor-default"
            }`}
          >
            <ChevronDown className="w-3.5 h-3.5" />
          </button>
        )}
      </div>
    </div>
  )
}
