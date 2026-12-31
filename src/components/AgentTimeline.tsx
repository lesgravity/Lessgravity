import { memo, useEffect, useRef, useState } from "react"
import { DiffLines } from "./workspace/CodeView"
import {
  AlertTriangle,
  Bot,
  Brain,
  Check,
  CheckCircle2,
  ChevronRight,
  Clock,
  Copy,
  Cpu,
  ExternalLink,
  FilePenLine,
  FilePlus2,
  FileText,
  FolderOpen,
  GitFork,
  Globe,
  Layers,
  ListTodo,
  Loader2,
  MessageSquareText,
  RefreshCw,
  Search,
  ShieldAlert,
  Sparkles,
  Terminal,
  Trash2,
  Undo2,
  XCircle,
} from "lucide-react"
import { formatTokens, formatUsd, splitModelEffort, useDisplayCurrency } from "../api"
import { readLocalUiPreferences, type UiPreferences } from "../theme"
import type { SessionMessage, SessionTerminalInfo, SubagentRunSummary } from "../types"
import { copyText, downloadFromSrc, openContextMenu } from "./ContextMenu"
import { MarkdownContent } from "./MarkdownContent"
import { useI18n } from "../i18n"

import {
  applyLiveOverlayToEntries,
  extractStepDiff,
  extractStepMediaPreview,
  extractStructuredStepView,
  formatDurationMs,
  formatHarnessBadgeLabel,
  formatLiveElapsedMs,
  formatMessageTimestamp,
  groupSessionMessages,
  pluralErrors,
  pluralFiles,
  pluralSteps,
  prettyJson,
  safeParseJson,
  sanitizeJsonForDisplay,
  truncateText,
} from "./timeline/timeline-engine"
import type {
  AgentTurnEntry,
  ChatTimelineEntry,
  LiveOverlayState,
  LiveStageEvent,
  LiveToolEvent,
  LiveTurnMetrics,
  TimelineStep,
  ToolIconKind,
  TurnExecutionMetrics,
  TurnFileChange,
  TurnWorkSummary,
} from "./timeline/timeline-types"
import { ToolMediaPreviewCard } from "./timeline/ToolMediaPreviewCard"

export {
  applyLiveOverlayToEntries,
  formatHarnessBadgeLabel,
  formatMessageTimestamp,
  groupSessionMessages,
  type AgentTurnEntry,
  type ChatTimelineEntry,
  type LiveOverlayState,
  type LiveStageEvent,
  type LiveToolEvent,
  type LiveTurnMetrics,
  type TimelineStep,
  type ToolIconKind,
  type TurnExecutionMetrics,
  type TurnFileChange,
  type TurnWorkSummary,
}

const LiveStageElapsed = memo(function LiveStageElapsed({ anchor }: { anchor?: number | null }) {
  const [elapsedMs, setElapsedMs] = useState(() => (anchor ? Math.max(0, Date.now() - anchor) : 0))
  useEffect(() => {
    if (!anchor) {
      setElapsedMs(0)
      return
    }
    const tick = () => setElapsedMs(Math.max(0, Date.now() - anchor))
    tick()
    const id = setInterval(tick, 500)
    return () => clearInterval(id)
  }, [anchor])
  const label = elapsedMs >= 300 ? formatDurationMs(elapsedMs) : ""
  if (!label) return null
  return <span className="font-mono text-[10px] text-zinc-400">{label}</span>
})

const LiveTurnElapsed = memo(function LiveTurnElapsed({
  anchor,
  title,
}: {
  anchor: number
  title: string
}) {
  const [elapsedMs, setElapsedMs] = useState(() => Math.max(0, Date.now() - anchor))
  useEffect(() => {
    const tick = () => setElapsedMs(Math.max(0, Date.now() - anchor))
    tick()
    const id = setInterval(tick, 500)
    return () => clearInterval(id)
  }, [anchor])
  return (
    <span className="inline-flex items-center gap-0.5 text-zinc-300" title={title}>
      <Clock className="w-2.5 h-2.5 text-violet-400" />
      {formatLiveElapsedMs(elapsedMs)}
    </span>
  )
})

const LiveThinkingPulse = memo(function LiveThinkingPulse({
  textLength,
}: {
  textLength: number
}) {
  const { L } = useI18n()
  const lastChangeRef = useRef<number>(Date.now())
  const [idleSec, setIdleSec] = useState(0)

  useEffect(() => {
    lastChangeRef.current = Date.now()
    setIdleSec(0)
  }, [textLength])

  useEffect(() => {
    const id = setInterval(() => {
      const s = Math.floor((Date.now() - lastChangeRef.current) / 1000)
      setIdleSec(s)
    }, 1000)
    return () => clearInterval(id)
  }, [])

  if (idleSec < 8) return null
  return (
    <div className="mt-2 pt-1.5 border-t border-violet-500/15 flex items-center gap-2 text-[10px] font-sans text-violet-300/80">
      <Loader2 className="w-3 h-3 text-violet-400 animate-spin shrink-0" />
      <span>
        {L(
          "Модель продолжает генерацию следующего шага / кода...",
          "Model is still generating the next step / code..."
        )}
      </span>
      <span className="ml-auto font-mono text-violet-300/60">{idleSec}s</span>
    </div>
  )
})


function ToolActionIcon({ kind }: { kind: ToolIconKind }) {
  const cls = "w-3.5 h-3.5 shrink-0 text-zinc-400"
  switch (kind) {
    case "folder":
      return <FolderOpen className={cls} />
    case "read":
      return <FileText className={cls} />
    case "write":
      return <FilePlus2 className={cls} />
    case "edit":
      return <FilePenLine className={cls} />
    case "delete":
      return <Trash2 className={cls} />
    case "terminal":
      return <Terminal className={cls} />
    case "search":
      return <Search className={cls} />
    case "web":
      return <Globe className={cls} />
    case "plan":
      return <ListTodo className="w-3.5 h-3.5 shrink-0 text-violet-400" />
    default:
      return <Cpu className={cls} />
  }
}

interface AgentTurnCardProps {
  turn: Extract<ChatTimelineEntry, { kind: "agent_turn" }>
  copiedId: string | null
  busyId: string | null
  onCopy: (id: string, text: string) => void
  onRegenerate?: (msg: SessionMessage) => void
  onRevert?: (msg: SessionMessage) => void
  onDelete?: (msg: SessionMessage) => void
  onFork?: (msg: SessionMessage) => void
  onOpenFile?: (path: string, isPc?: boolean) => void
  onOpenLightbox?: (img: { src: string; name: string }) => void
  onInspectSubagent?: (subagentId: string) => void
  onInspectTerminal?: (terminalId: string) => void
  subagentRuns?: SubagentRunSummary[]
  terminals?: SessionTerminalInfo[]
  fullWidth?: boolean
}

function StageIcon({ phase }: { phase?: string }) {
  switch (phase) {
    case "awaiting_approval":
      return <ShieldAlert className="w-3.5 h-3.5 text-amber-400 animate-pulse shrink-0" />
    case "thinking":
      return <Brain className="w-3.5 h-3.5 text-violet-400 animate-pulse shrink-0" />
    case "writing":
      return <Sparkles className="w-3.5 h-3.5 text-cyan-400 animate-pulse shrink-0" />
    case "waiting_api":
      return <Globe className="w-3.5 h-3.5 text-indigo-400 animate-pulse shrink-0" />
    case "retrying":
    case "api_retry":
      return <RefreshCw className="w-3.5 h-3.5 text-amber-300 shrink-0" />
    case "compacting":
      return <Layers className="w-3.5 h-3.5 text-cyan-300 animate-pulse shrink-0" />
    case "tool":
    case "tool_running":
      return <Terminal className="w-3.5 h-3.5 text-cyan-400 animate-pulse shrink-0" />
    case "init":
      return <Cpu className="w-3.5 h-3.5 text-violet-300 shrink-0" />
    default:
      return null
  }
}

const AgentTurnCardInner = function AgentTurnCard({
  turn,
  copiedId,
  busyId,
  onCopy,
  onRegenerate,
  onRevert,
  onDelete,
  onFork,
  onOpenFile,
  onOpenLightbox,
  onInspectSubagent,
  onInspectTerminal,
  subagentRuns,
  terminals,
  fullWidth = false,
}: AgentTurnCardProps) {
  const { L, locale } = useI18n()
  useDisplayCurrency()
  const [uiPrefs, setUiPrefs] = useState<UiPreferences>(() => readLocalUiPreferences())
  useEffect(() => {
    const sync = () => setUiPrefs(readLocalUiPreferences())
    window.addEventListener("lg:ui-prefs-changed", sync)
    return () => window.removeEventListener("lg:ui-prefs-changed", sync)
  }, [])
  const hasToolSteps = turn.steps.some((s) => s.kind === "tool" || s.kind === "note")
  const hasThinkingOnly = turn.steps.length > 0 && !hasToolSteps
  const [timelineOpen, setTimelineOpen] = useState<boolean>(
    () => turn.isLive || (uiPrefs.autoExpandThinking && hasThinkingOnly)
  )
  const [expandedSteps, setExpandedSteps] = useState<Record<string, boolean>>({})
  const [showAllFiles, setShowAllFiles] = useState(false)
  const liveTurnMountAnchorRef = useRef<number>(Date.now())
  const timelineCardRef = useRef<HTMLDivElement>(null)
  const stickySentinelRef = useRef<HTMLDivElement>(null)
  const liveThinkingScrollRef = useRef<HTMLDivElement>(null)
  const [isHeaderStuck, setIsHeaderStuck] = useState(false)

  const prevIsLiveRef = useRef(turn.isLive)
  useEffect(() => {
    if (prevIsLiveRef.current && !turn.isLive) {
      setTimelineOpen(false)
      setExpandedSteps({})
    } else if (!prevIsLiveRef.current && turn.isLive) {
      liveTurnMountAnchorRef.current = Date.now()
      setTimelineOpen(true)
    }
    prevIsLiveRef.current = turn.isLive
  }, [turn.isLive])

  // Keep live thinking viewport scrolled cleanly to latest reasoning line while streaming
  useEffect(() => {
    if (!turn.isLive || !turn.liveThinkingLength) return
    const el = liveThinkingScrollRef.current
    if (!el) return
    const distFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight
    if (distFromBottom < 72) {
      el.scrollTop = el.scrollHeight
    }
  }, [turn.isLive, turn.liveThinkingLength])

  const liveElapsedAnchor =
    turn.liveStartedAt || turn.liveStage?.startedAt || liveTurnMountAnchorRef.current

  const toolCount = turn.steps.filter((s) => s.kind === "tool").length
  const thoughtCount = turn.steps.filter((s) => s.kind === "thinking").length
  const anyStepError = turn.steps.some((s) => s.kind === "tool" && s.status === "error")

  const showTimeline = turn.steps.length > 0 || turn.isLive
  const canToggleBody = turn.steps.length > 0
  const isExpanded = timelineOpen && turn.steps.length > 0

  useEffect(() => {
    if (!isExpanded) {
      setIsHeaderStuck(false)
      return
    }
    const sentinel = stickySentinelRef.current
    if (!sentinel || typeof IntersectionObserver === "undefined") return
    const rootEl = sentinel.closest<HTMLElement>('[data-lg-chat-scroll="1"]') || null
    const obs = new IntersectionObserver(
      (entries) => {
        const entry = entries[0]
        if (!entry) return
        const stuck =
          !entry.isIntersecting &&
          entry.boundingClientRect.top <= (entry.rootBounds?.top ?? 0) + 2
        setIsHeaderStuck(stuck)
      },
      { root: rootEl, threshold: [0, 1] }
    )
    obs.observe(sentinel)
    return () => obs.disconnect()
  }, [isExpanded])

  const summaryHeaderText = (() => {
    if (turn.isLive) {
      const base = turn.liveStage?.label || turn.liveStatusLabel
      return toolCount > 0 ? `${base} · ${pluralSteps(toolCount)}` : base
    }
    if (hasThinkingOnly) {
      const totalChars = turn.steps.reduce(
        (acc, s) => (s.kind === "thinking" ? acc + s.text.length : acc),
        0
      )
      return `${L("Размышления", "Reasoning")} (${totalChars} ${L("симв.", "chars")})`
    }
    const parts: string[] = []
    if (toolCount > 0) parts.push(pluralSteps(toolCount))
    if (thoughtCount > 0) {
      parts.push(
        thoughtCount === 1 ? L("размышления", "reasoning") : `${thoughtCount} ${L("размышл.", "thoughts")}`
      )
    }
    return `${L("Ход действий", "Activity")} · ${parts.join(" · ") || pluralSteps(turn.steps.length)}`
  })()

  const actionAnchor = turn.finalMessage || turn.firstMessage
  const revertAnchor = turn.firstMessage || turn.finalMessage
  const displayModel = turn.model ? splitModelEffort(turn.model) : null
  const resolvedEffort = displayModel?.effort || turn.effort || ""
  const harnessLabel = formatHarnessBadgeLabel(turn.harness)
  const timestampInfo = formatMessageTimestamp(turn.createdAt)
  const isBusy =
    (actionAnchor && busyId === actionAnchor.id) || (revertAnchor && busyId === revertAnchor.id)

  const displayAnswer = turn.liveText || turn.finalText
  const totalTok = turn.metrics.inputTokens + turn.metrics.outputTokens
  const liveStreamEstTok = turn.isLive
    ? Math.ceil((turn.liveText.length + (turn.liveThinkingLength || 0)) / 3.5)
    : 0
  const cacheDenom = Math.max(turn.metrics.inputTokens, turn.metrics.cachedTokens)
  const cachedPct =
    turn.metrics.cachedTokens > 0 && cacheDenom > 0
      ? Math.min(100, Math.round((turn.metrics.cachedTokens / cacheDenom) * 100))
      : 0
  const durationLabel = formatDurationMs(turn.metrics.durationMs)

  const modelBadgeNode =
    displayModel || harnessLabel ? (
      <span className="inline-flex items-center gap-1 text-zinc-400">
        {displayModel && <span>{displayModel.baseId}</span>}
        {resolvedEffort && (
          <span className="px-1 py-0.2 rounded bg-violet-500/15 text-violet-300">
            {resolvedEffort}
          </span>
        )}
        {harnessLabel && (
          <span className="px-1 py-0.2 rounded bg-emerald-500/15 text-emerald-300">
            {harnessLabel}
          </span>
        )}
      </span>
    ) : null

  const liveMetadataItems: Array<{ key: string; node: React.ReactNode }> = []
  if (turn.isLive) {
    if (modelBadgeNode) {
      liveMetadataItems.push({ key: "model", node: modelBadgeNode })
    }
    liveMetadataItems.push({
      key: "live_elapsed",
      node: (
        <LiveTurnElapsed
          anchor={liveElapsedAnchor}
          title={L("Время выполнения", "Elapsed time")}
        />
      ),
    })
    if (totalTok > 0 && liveStreamEstTok > 0) {
      liveMetadataItems.push({
        key: "live_tokens",
        node: (
          <span
            className="text-zinc-400"
            title={L(
              `Завершённые шаги: ${turn.metrics.inputTokens}↓ / ${turn.metrics.outputTokens}↑${
                turn.metrics.cachedTokens > 0 ? ` · Кэш: ${turn.metrics.cachedTokens}` : ""
              } · Поток: ~${liveStreamEstTok} tok`,
              `Completed steps: ${turn.metrics.inputTokens}↓ / ${turn.metrics.outputTokens}↑${
                turn.metrics.cachedTokens > 0 ? ` · Cache: ${turn.metrics.cachedTokens}` : ""
              } · Stream: ~${liveStreamEstTok} tok`
            )}
          >
            ~{formatTokens(totalTok + liveStreamEstTok)} tok
            <span className="text-zinc-600 ml-1">
              ({formatTokens(turn.metrics.inputTokens)}↓/~{formatTokens(turn.metrics.outputTokens + liveStreamEstTok)}↑)
            </span>
            {cachedPct > 0 && (
              <span
                className="ml-1.5 px-1 py-0.2 rounded bg-amber-500/10 text-amber-300/90"
                title={`${L("Прочитано из кэша промпта:", "Read from prompt cache:")} ${formatTokens(turn.metrics.cachedTokens)} tok`}
              >
                ⚡{cachedPct}% {L("кэш", "cache")}
              </span>
            )}
          </span>
        ),
      })
    } else if (totalTok > 0) {
      liveMetadataItems.push({
        key: "live_tokens",
        node: (
          <span
            className="text-zinc-400"
            title={`${L("Вход:", "Input:")} ${turn.metrics.inputTokens} · ${L("Выход:", "Output:")} ${turn.metrics.outputTokens}${
              turn.metrics.cachedTokens > 0 ? ` · ${L("Кэш:", "Cache:")} ${turn.metrics.cachedTokens}` : ""
            }`}
          >
            {formatTokens(totalTok)} tok
            <span className="text-zinc-600 ml-1">
              ({formatTokens(turn.metrics.inputTokens)}↓/{formatTokens(turn.metrics.outputTokens)}↑)
            </span>
            {cachedPct > 0 && (
              <span
                className="ml-1.5 px-1 py-0.2 rounded bg-amber-500/10 text-amber-300/90"
                title={`${L("Прочитано из кэша промпта:", "Read from prompt cache:")} ${formatTokens(turn.metrics.cachedTokens)} tok`}
              >
                ⚡{cachedPct}% {L("кэш", "cache")}
              </span>
            )}
          </span>
        ),
      })
    } else if (liveStreamEstTok > 0) {
      liveMetadataItems.push({
        key: "live_tokens",
        node: (
          <span
            className="text-zinc-400"
            title={L("Оценка сгенерированных токенов в реальном времени", "Estimated tokens generated in real time")}
          >
            ~{formatTokens(liveStreamEstTok)} tok
          </span>
        ),
      })
    }
    if (toolCount > 0) {
      liveMetadataItems.push({
        key: "live_tools",
        node: <span className="text-zinc-400">{pluralSteps(toolCount)}</span>,
      })
    }
    if (turn.metrics.llmSteps > 0) {
      liveMetadataItems.push({
        key: "live_calls",
        node: (
          <span className="text-zinc-500">
            {turn.metrics.llmSteps} {L("вызов.", turn.metrics.llmSteps === 1 ? "call" : "calls")}
          </span>
        ),
      })
    }
    if (turn.metrics.costUsd > 0) {
      liveMetadataItems.push({
        key: "live_cost",
        node: <span className="text-emerald-400/90">{formatUsd(turn.metrics.costUsd)}</span>,
      })
    }
    if (turn.metrics.accountLabel) {
      liveMetadataItems.push({
        key: "live_account",
        node: (
          <span
            className="text-zinc-500 truncate max-w-[160px]"
            title={`${L("Аккаунт:", "Account:")} ${turn.metrics.accountLabel}`}
          >
            {turn.metrics.accountLabel}
          </span>
        ),
      })
    }
  }

  const metadataItems: Array<{ key: string; node: React.ReactNode }> = []
  if (timestampInfo) {
    metadataItems.push({
      key: "timestamp",
      node: (
        <span className="text-zinc-500" title={timestampInfo.full}>
          {timestampInfo.short}
        </span>
      ),
    })
  }
  if (modelBadgeNode) {
    metadataItems.push({ key: "model", node: modelBadgeNode })
  }
  if (turn.metrics.orchestratorRoles.length > 0) {
    metadataItems.push({
      key: "orch_roles",
      node: (
        <span
          className="text-violet-300/85"
          title={`${L("Задействованные роли оркестратора:", "Orchestrator roles used:")} ${turn.metrics.orchestratorRoles.join(" → ")}`}
        >
          {turn.metrics.orchestratorRoles.join(" → ")}
        </span>
      ),
    })
  }
  if (durationLabel) {
    metadataItems.push({
      key: "duration",
      node: (
        <span className="inline-flex items-center gap-0.5 text-zinc-400" title={L("Время выполнения ответа", "Response duration")}>
          <Clock className="w-2.5 h-2.5 text-zinc-500" />
          {durationLabel}
        </span>
      ),
    })
  }
  if (totalTok > 0) {
    metadataItems.push({
      key: "tokens",
      node: (
        <span
          className="inline-flex items-center text-zinc-400"
          title={`${L("Вход:", "Input:")} ${turn.metrics.inputTokens} · ${L("Выход:", "Output:")} ${turn.metrics.outputTokens}${
            turn.metrics.cachedTokens > 0 ? ` · ${L("Кэш:", "Cache:")} ${turn.metrics.cachedTokens}` : ""
          }`}
        >
          {formatTokens(totalTok)} tok
          <span className="text-zinc-600 ml-1">
            ({formatTokens(turn.metrics.inputTokens)}↓/{formatTokens(turn.metrics.outputTokens)}↑)
          </span>
          {cachedPct > 0 && (
            <span
              className="ml-1.5 px-1 py-0.2 rounded bg-amber-500/10 text-amber-300/90"
              title={`${L("Прочитано из кэша промпта:", "Read from prompt cache:")} ${formatTokens(turn.metrics.cachedTokens)} tok`}
            >
              ⚡{cachedPct}% {L("кэш", "cache")}
            </span>
          )}
        </span>
      ),
    })
  } else {
    const fallbackChars = (turn.finalText || "").length
    metadataItems.push({
      key: "chars_fallback",
      node: (
        <span className="text-zinc-500" title={L("Размер ответа (без телеметрии токенов)", "Response size (no token telemetry)")}>
          {fallbackChars.toLocaleString(locale)} {L("симв.", "chars")}
        </span>
      ),
    })
  }
  if (turn.metrics.costUsd > 0) {
    metadataItems.push({
      key: "cost",
      node: (
        <span className="text-emerald-400/90" title={L("Оценочная стоимость запроса", "Estimated request cost")}>
          {formatUsd(turn.metrics.costUsd)}
        </span>
      ),
    })
  }
  if (toolCount > 0) {
    metadataItems.push({
      key: "tool_steps",
      node: (
        <span className="text-zinc-500" title={L("Количество выполненных шагов инструментов", "Tool steps executed")}>
          {pluralSteps(toolCount)}
        </span>
      ),
    })
  }
  if (turn.metrics.llmSteps > 1 || (toolCount > 0 && turn.metrics.llmSteps > 0)) {
    metadataItems.push({
      key: "steps",
      node: (
        <span className="text-zinc-500" title={L("Количество обращений к модели в этом ходе", "Model calls in this turn")}>
          {turn.metrics.llmSteps} {L("вызов.", turn.metrics.llmSteps === 1 ? "call" : "calls")}
        </span>
      ),
    })
  }
  if (turn.metrics.accountLabel) {
    metadataItems.push({
      key: "account",
      node: (
        <span
          className="text-zinc-500 truncate max-w-[180px]"
          title={`${L("Аккаунт:", "Account:")} ${turn.metrics.accountLabel}`}
        >
          {turn.metrics.accountLabel}
        </span>
      ),
    })
  }

  return (
    <div className={fullWidth ? "w-full min-w-0 space-y-2.5" : "max-w-full sm:max-w-[90%] w-full min-w-0 space-y-2.5"}>
      {/* Unified Collapsible Agent Activity Timeline + Sticky Status/Collapse Bar (active & past messages) */}
      {showTimeline && (
        <div
          ref={timelineCardRef}
          className={`rounded-xl border transition ${
            turn.isLive
              ? turn.liveStage?.phase === "awaiting_approval"
                ? "border-amber-500/35 bg-amber-500/[0.06]"
                : "border-violet-500/30 bg-[#111221]/95"
              : "border-white/[0.08] bg-[#10111c]/90"
          }`}
        >
          <div ref={stickySentinelRef} className="h-px w-full pointer-events-none" />
          <button
            type="button"
            disabled={!canToggleBody}
            onClick={() => {
              if (!canToggleBody) return
              setTimelineOpen((v) => {
                const next = !v
                if (!next && timelineCardRef.current) {
                  requestAnimationFrame(() => {
                    timelineCardRef.current?.scrollIntoView({
                      block: "nearest",
                      behavior: "smooth",
                    })
                  })
                }
                return next
              })
            }}
            className={`lg-sticky-timeline-bar sticky -top-px z-30 -mt-px w-full px-3 py-2 flex items-center justify-between gap-2 text-xs transition-[background-color,border-color,box-shadow] ${
              isExpanded
                ? isHeaderStuck
                  ? turn.isLive
                    ? "rounded-none border-b border-white/[0.22] shadow-[0_10px_24px_-4px_rgba(0,0,0,0.96)]"
                    : "rounded-none border-b border-white/[0.2] shadow-[0_10px_24px_-4px_rgba(0,0,0,0.94)]"
                  : turn.isLive
                    ? turn.liveStage?.phase === "awaiting_approval"
                      ? "rounded-t-xl border-b border-amber-400/45 shadow-[0_6px_18px_rgba(0,0,0,0.75)]"
                      : "rounded-t-xl border-b border-violet-400/40 shadow-[0_6px_18px_rgba(0,0,0,0.75)]"
                    : "rounded-t-xl border-b border-white/[0.18] shadow-[0_6px_18px_rgba(0,0,0,0.7)]"
                : "rounded-xl"
            } ${
              turn.isLive
                ? turn.liveStage?.phase === "awaiting_approval"
                  ? "bg-[#241b11]"
                  : "bg-[#16182c]"
                : "bg-[#141524]"
            } ${canToggleBody ? "hover:bg-[#1c1f35] cursor-pointer" : "cursor-default"}`}
          >
            <div className="flex items-center gap-2 min-w-0">
              {turn.isLive ? (
                <div className="flex items-center gap-1.5 shrink-0">
                  <Loader2 className="w-3.5 h-3.5 text-violet-400 animate-spin shrink-0" />
                  {turn.liveStage?.phase && turn.liveStage.phase !== "preparing" && turn.liveStage.phase !== "sending" && (
                    <StageIcon phase={turn.liveStage.phase} />
                  )}
                </div>
              ) : anyStepError ? (
                <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0" />
              ) : hasThinkingOnly ? (
                <Brain className="w-3.5 h-3.5 text-violet-400 shrink-0" />
              ) : (
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
              )}
              <span
                className={`truncate font-medium ${
                  turn.isLive
                    ? turn.liveStage?.phase === "awaiting_approval"
                      ? "text-amber-200"
                      : "text-violet-200"
                    : "text-zinc-300"
                }`}
              >
                {summaryHeaderText}
              </span>
              {turn.isLive && turn.liveStage?.detail && (
                <span className="font-mono text-[10px] text-zinc-400 truncate max-w-[240px] px-1.5 py-0.5 rounded bg-white/[0.04] border border-white/[0.06]">
                  {turn.liveStage.detail}
                </span>
              )}
            </div>
            <div className="flex items-center gap-2 shrink-0 text-zinc-500">
              {turn.isLive && <LiveStageElapsed anchor={turn.liveStage?.startedAt} />}
              {!turn.isLive && canToggleBody && (
                <span className="text-[10px] text-zinc-500">
                  {isExpanded ? L("Скрыть", "Hide") : L("Показать", "Show")}
                </span>
              )}
              {canToggleBody && (
                <ChevronRight
                  className={`w-3.5 h-3.5 transition-transform duration-300 ease-[cubic-bezier(0.16,1,0.3,1)] ${
                    isExpanded ? "rotate-90 text-zinc-300" : ""
                  }`}
                />
              )}
            </div>
          </button>

          {isExpanded && (
            <div className="px-2.5 py-2 space-y-1 rounded-b-xl lg-accordion-reveal">
              {hasThinkingOnly && turn.steps.length === 1 && turn.steps[0].kind === "thinking" ? (
                // Single thinking block: expanding the header immediately reveals the full thought text (no second click needed!)
                <div
                  ref={turn.steps[0].isLive ? liveThinkingScrollRef : undefined}
                  className="px-2 py-1 text-[11px] font-mono text-violet-100/80 whitespace-pre-wrap max-h-72 overflow-y-auto leading-relaxed"
                >
                  {turn.steps[0].text}
                  {turn.steps[0].isLive && <LiveThinkingPulse textLength={turn.steps[0].text.length} />}
                </div>
              ) : (
                turn.steps.map((step) => {
                  const stepOpen = Boolean(expandedSteps[step.id])
                  const stepDiff = stepOpen && step.kind === "tool" ? extractStepDiff(step.argsRaw, step.toolName) : null
                  const structuredView = stepOpen && step.kind === "tool" ? extractStructuredStepView(step) : null
                  const collapsedMedia =
                    !stepOpen && step.kind === "tool" ? extractStepMediaPreview(step) : null

                  if (step.kind === "thinking") {
                    return (
                      <div
                        key={step.id}
                        className="rounded-lg bg-violet-500/[0.04] border border-violet-500/15 overflow-hidden"
                      >
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedSteps((prev) => ({ ...prev, [step.id]: !prev[step.id] }))
                          }
                          className="w-full px-2.5 py-1.5 flex items-center gap-2 text-[11px] text-violet-300/90 hover:bg-violet-500/[0.06] cursor-pointer text-left"
                        >
                          {step.isLive ? (
                            <Loader2 className="w-3 h-3 text-violet-400 animate-spin shrink-0" />
                          ) : (
                            <Brain className="w-3 h-3 text-violet-400 shrink-0" />
                          )}
                          <span className="font-medium shrink-0">{L("Размышление", "Reasoning")}</span>
                          {!stepOpen && !step.isLive && (
                            <span className="text-violet-200/50 truncate flex-1">
                              {truncateText(step.text, 90)}
                            </span>
                          )}
                          <span className="ml-auto text-violet-400/70 shrink-0">
                            <ChevronRight
                              className={`w-3 h-3 transition-transform duration-300 ease-[cubic-bezier(0.16,1,0.3,1)] ${
                                stepOpen || step.isLive ? "rotate-90 text-zinc-300" : ""
                              }`}
                            />
                          </span>
                        </button>
                        {(stepOpen || step.isLive) && (
                          <div
                            ref={step.isLive ? liveThinkingScrollRef : undefined}
                            className="px-3 pb-2.5 pt-1.5 text-[11px] font-mono text-violet-100/80 whitespace-pre-wrap border-t border-violet-500/10 max-h-60 overflow-y-auto leading-relaxed lg-accordion-reveal"
                          >
                            {step.text}
                            {step.isLive && <LiveThinkingPulse textLength={step.text.length} />}
                          </div>
                        )}
                      </div>
                    )
                  }

                  if (step.kind === "note") {
                    return (
                      <div
                        key={step.id}
                        className="flex items-start gap-2 rounded-lg border border-white/[0.06] bg-white/[0.025] px-2.5 py-2 text-xs text-zinc-200 leading-relaxed"
                      >
                        <Sparkles className="w-3.5 h-3.5 text-zinc-400 shrink-0 mt-0.5" />
                        <div className="min-w-0 flex-1">
                          <MarkdownContent content={step.text} compact streaming={Boolean(step.isLive)} />
                          {step.isLive && (
                            <span className="inline-block w-1.5 h-3.5 ml-0.5 bg-cyan-400 animate-pulse align-middle" />
                          )}
                        </div>
                      </div>
                    )
                  }

                  const liveStreamSnippet =
                    step.status === "preparing" ? step.streamingPreview || step.rawPreview || "" : ""

                  // Tool action step (paired call + result in ONE clean row + visible reasoning & live preview!)
                  return (
                    <div
                      key={step.id}
                      className={`rounded-lg border overflow-hidden ${
                        step.status === "preparing"
                          ? "border-violet-500/25 bg-[#0e1020]/90"
                          : step.status === "running"
                            ? "border-cyan-500/20 bg-[#0b0d17]/85"
                            : "border-white/[0.05] bg-[#0b0c14]/75"
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() =>
                          setExpandedSteps((prev) => ({ ...prev, [step.id]: !prev[step.id] }))
                        }
                        className="w-full px-2.5 py-1.5 flex items-center gap-2 text-xs hover:bg-white/[0.04] transition cursor-pointer text-left"
                      >
                        {step.status === "running" ? (
                          <Loader2 className="w-3.5 h-3.5 text-violet-400 animate-spin shrink-0" />
                        ) : step.status === "preparing" ? (
                          <Loader2 className="w-3.5 h-3.5 text-cyan-400 animate-spin shrink-0" />
                        ) : step.status === "pending" ? (
                          <Clock className="w-3.5 h-3.5 text-zinc-500 shrink-0" />
                        ) : step.status === "error" ? (
                          <XCircle className="w-3.5 h-3.5 text-rose-400 shrink-0" />
                        ) : step.status === "interrupted" ? (
                          <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                        ) : (
                          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                        )}

                        <ToolActionIcon kind={step.icon} />

                        <span className="font-medium text-zinc-200 shrink-0">{step.title}</span>

                        {step.target && (
                          <span className="font-mono text-[11px] text-cyan-300/90 truncate min-w-0">
                            {step.target}
                          </span>
                        )}

                        {step.isSsh && (
                          <span className="text-[10px] px-1.5 py-0.5 rounded bg-sky-500/15 text-sky-300 shrink-0">
                            SSH
                          </span>
                        )}

                        {step.isPc && (
                          <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-300 shrink-0">
                            PC Bridge
                          </span>
                        )}

                        <div className="ml-auto flex items-center gap-2 shrink-0">
                          {((step.addedLines ?? 0) > 0 || (step.removedLines ?? 0) > 0) ? (
                            <span className="inline-flex items-center gap-1 font-mono text-[10px]">
                              {(step.addedLines ?? 0) > 0 && (
                                <span className="text-emerald-400">+{step.addedLines}</span>
                              )}
                              {(step.removedLines ?? 0) > 0 && (
                                <span className="text-rose-400">-{step.removedLines}</span>
                              )}
                            </span>
                          ) : (
                            step.summary && (
                              <span
                                className={`font-mono text-[10px] ${
                                  step.status === "error"
                                    ? "text-rose-300"
                                    : step.status === "preparing"
                                      ? "text-cyan-300/80"
                                      : "text-zinc-500"
                                }`}
                              >
                                {step.summary}
                              </span>
                            )
                          )}
                          <ChevronRight
                            className={`w-3 h-3 text-zinc-500 transition-transform duration-300 ease-[cubic-bezier(0.16,1,0.3,1)] ${
                              stepOpen ? "rotate-90 text-zinc-300" : ""
                            }`}
                          />
                        </div>
                      </button>

                      {/* Model's explicit step reasoning / intent (always visible right under the step header!) */}
                      {step.reason && !stepOpen && (
                        <div
                          onClick={() =>
                            setExpandedSteps((prev) => ({ ...prev, [step.id]: !prev[step.id] }))
                          }
                          className="px-2.5 py-1 border-t border-white/[0.04] bg-violet-500/[0.03] flex items-start gap-1.5 text-[11px] text-violet-200/80 leading-snug cursor-pointer hover:bg-violet-500/[0.05] transition"
                        >
                          <Brain className="w-3 h-3 text-violet-400/80 shrink-0 mt-0.5" />
                          <span className="line-clamp-2 break-words">{step.reason}</span>
                        </div>
                      )}

                      {/* Compact visual preview right under collapsed media-read steps so you see what the AI sees immediately */}
                      {collapsedMedia && !stepOpen && (
                        <ToolMediaPreviewCard
                          media={collapsedMedia}
                          compact
                          onOpenLightbox={onOpenLightbox}
                          onOpenFile={onOpenFile}
                        />
                      )}

                      {/* Live streaming preview while the model is still typing code / command / unrecognized raw args */}
                      {liveStreamSnippet && !stepOpen && (
                        <div className="border-t border-violet-500/15 bg-[#07080f] px-2.5 py-2 space-y-1">
                          <div className="flex items-center justify-between gap-2 text-[10px] text-cyan-300/80 font-mono">
                            <span>
                              {step.streamingPreview
                                ? L("Генерируемое содержимое", "Streaming content")
                                : L("Сырой вывод модели", "Raw model stream")}
                            </span>
                            {((step.streamingLines ?? 0) > 0 || (step.streamingChars ?? 0) > 0) && (
                              <span className="text-zinc-500">
                                {(step.streamingLines ?? 0) >= 2 ? `${step.streamingLines} ${L("стр", "ln")} · ` : ""}
                                {(step.streamingChars ?? 0) >= 1024
                                  ? `${((step.streamingChars ?? 0) / 1024).toFixed(1)} ${L("КБ", "KB")}`
                                  : `${step.streamingChars ?? 0} ${L("Б", "B")}`}
                              </span>
                            )}
                          </div>
                          <pre className="text-[11px] font-mono text-zinc-300/90 whitespace-pre-wrap break-words max-h-40 overflow-y-auto leading-relaxed">
                            {liveStreamSnippet}
                            <span className="inline-block w-1.5 h-3.5 ml-0.5 bg-cyan-400 animate-pulse align-middle" />
                          </pre>
                        </div>
                      )}

                      {stepOpen && (
                        <div className="border-t border-white/[0.06] bg-[#080910] px-3 py-2 space-y-2.5 text-[11px] font-mono lg-accordion-reveal">
                          {/* Full step reasoning / intent */}
                          {step.reason && (
                            <div className="font-sans rounded-lg border border-violet-500/20 bg-violet-500/[0.05] px-2.5 py-2 flex items-start gap-2 text-xs text-violet-100/90 leading-relaxed">
                              <Brain className="w-3.5 h-3.5 text-violet-400 shrink-0 mt-0.5" />
                              <div className="min-w-0 flex-1 space-y-0.5">
                                <div className="text-[10px] uppercase tracking-wider text-violet-300/75 font-medium">
                                  {L("Намерение шага (Reasoning)", "Step intent (Reasoning)")}
                                </div>
                                <div className="whitespace-pre-wrap break-words">{step.reason}</div>
                              </div>
                            </div>
                          )}

                          {/* Live streaming body when expanded during preparing */}
                          {liveStreamSnippet && (
                            <div className="rounded-lg border border-cyan-500/20 bg-[#05060c] p-2 space-y-1">
                              <div className="text-[10px] uppercase tracking-wider text-cyan-300/80">
                                {step.streamingPreview
                                  ? L("Живой вывод", "Live stream")
                                  : L("Сырой вывод модели", "Raw model stream")}
                              </div>
                              <pre className="text-zinc-200 overflow-x-auto max-h-60 whitespace-pre-wrap break-words leading-relaxed">
                                {liveStreamSnippet}
                                <span className="inline-block w-1.5 h-3.5 ml-0.5 bg-cyan-400 animate-pulse align-middle" />
                              </pre>
                            </div>
                          )}

                          {/* Error banner */}
                          {structuredView?.errorText && (
                            <div className="font-sans rounded-lg border border-rose-500/30 bg-rose-500/[0.08] px-2.5 py-1.5 text-xs text-rose-200 flex items-start gap-2">
                              <AlertTriangle className="w-3.5 h-3.5 text-rose-400 shrink-0 mt-0.5" />
                              <span className="whitespace-pre-wrap break-words">{structuredView.errorText}</span>
                            </div>
                          )}
                          {/* Rich Subagent Cards for subagent_create / agent_delegate / agent_delegate_parallel */}
                          {(step.toolName === "agent_delegate" ||
                            step.toolName === "agent_delegate_parallel" ||
                            step.toolName === "subagent_create") &&
                            step.resultRaw !== null &&
                            (() => {
                              const parsed = safeParseJson(step.resultRaw)
                              if (!parsed) return null
                              if (step.toolName === "subagent_create" && parsed.subagent && typeof parsed.subagent === "object") {
                                const sa = parsed.subagent as {
                                  name?: string
                                  role?: string
                                  model?: string
                                  toolPreset?: string
                                  systemPrompt?: string
                                }
                                return (
                                  <div className="font-sans rounded-xl border border-violet-500/25 bg-violet-500/[0.06] p-2.5 space-y-1.5">
                                    <div className="flex flex-wrap items-center gap-1.5 text-xs">
                                      <span className="font-semibold text-white">{sa.role || sa.name}</span>
                                      {sa.name && (
                                        <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-white/[0.07] text-violet-200">
                                          {sa.name}
                                        </span>
                                      )}
                                      {sa.toolPreset && (
                                        <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-cyan-500/15 text-cyan-200">
                                          {sa.toolPreset}
                                        </span>
                                      )}
                                      {sa.model && (
                                        <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-200">
                                          {sa.model}
                                        </span>
                                      )}
                                    </div>
                                    {sa.systemPrompt && (
                                      <div className="text-[11px] text-zinc-300 whitespace-pre-wrap leading-relaxed max-h-40 overflow-y-auto">
                                        {sa.systemPrompt}
                                      </div>
                                    )}
                                  </div>
                                )
                              }
                              if (step.toolName === "agent_delegate" && typeof parsed.report === "string") {
                                return (
                                  <div className="font-sans rounded-xl border border-cyan-500/25 bg-cyan-500/[0.05] p-2.5 space-y-2">
                                    <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                                      <span className="font-semibold text-white">
                                        {String(parsed.role || parsed.agent || L("Субагент", "Subagent"))}
                                      </span>
                                      {typeof parsed.model === "string" && parsed.model && (
                                        <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-violet-500/20 text-violet-200">
                                          {parsed.model}
                                        </span>
                                      )}
                                      {typeof parsed.toolPreset === "string" && (
                                        <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-white/[0.06] text-zinc-300">
                                          {parsed.toolPreset}
                                        </span>
                                      )}
                                      {typeof parsed.subagentId === "string" &&
                                        parsed.subagentId &&
                                        onInspectSubagent && (
                                          <button
                                            type="button"
                                            onClick={() =>
                                              onInspectSubagent(String(parsed.subagentId))
                                            }
                                            className="ml-auto inline-flex items-center gap-1 px-2 py-0.5 rounded-md border border-white/[0.12] bg-white/[0.05] hover:bg-white/[0.12] text-[10px] text-zinc-100 cursor-pointer"
                                          >
                                            <MessageSquareText className="w-3 h-3" />
                                            {L("Чат сабагента →", "Subagent chat →")}
                                          </button>
                                        )}
                                    </div>
                                    <div className="text-xs text-zinc-200 max-h-64 overflow-y-auto">
                                      <MarkdownContent content={parsed.report} compact />
                                    </div>
                                  </div>
                                )
                              }
                              if (step.toolName === "agent_delegate_parallel" && Array.isArray(parsed.results)) {
                                const list = parsed.results as Array<Record<string, unknown>>
                                return (
                                  <div className="font-sans grid grid-cols-1 md:grid-cols-2 gap-2">
                                    {list.map((r, idx) => (
                                      <div
                                        key={String(r.subagentId || idx)}
                                        className={`rounded-xl border p-2.5 space-y-1.5 ${
                                          r.ok
                                            ? "border-cyan-500/25 bg-cyan-500/[0.05]"
                                            : "border-rose-500/30 bg-rose-500/[0.06]"
                                        }`}
                                      >
                                        <div className="flex flex-wrap items-center justify-between gap-1 text-[11px]">
                                          <span className="font-semibold text-white">
                                            {String(r.role || r.agent || `${L("Субагент", "Subagent")} #${idx + 1}`)}
                                          </span>
                                          <span className="font-mono text-[10px] text-zinc-400">
                                            {typeof r.model === "string" ? r.model : ""}
                                            {typeof r.steps === "number"
                                              ? ` · ${r.steps} ${L("ш.", r.steps === 1 ? "step" : "steps")}`
                                              : ""}
                                          </span>
                                        </div>
                                        {typeof r.subagentId === "string" &&
                                          r.subagentId &&
                                          onInspectSubagent && (
                                            <button
                                              type="button"
                                              onClick={() =>
                                                onInspectSubagent(String(r.subagentId))
                                              }
                                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border border-white/[0.12] bg-white/[0.05] hover:bg-white/[0.12] text-[10px] text-zinc-100 cursor-pointer"
                                            >
                                              <MessageSquareText className="w-3 h-3" />
                                              {L("Открыть чат →", "Open chat →")}
                                            </button>
                                          )}
                                        <div className="text-xs text-zinc-200 max-h-48 overflow-y-auto">
                                          <MarkdownContent
                                            content={String(r.report || r.error || L("(пусто)", "(empty)"))}
                                            compact
                                          />
                                        </div>
                                      </div>
                                    ))}
                                  </div>
                                )
                              }
                              return null
                            })()}
                          {stepDiff && (
                            <div className="font-sans">
                              {stepDiff.path && (
                                <div className="text-[10px] uppercase tracking-wider text-zinc-500 mb-1 font-mono">
                                  {L("Изменения", "Changes")} · {stepDiff.path}
                                </div>
                              )}
                              <DiffLines
                                oldText={stepDiff.old}
                                newText={stepDiff.new}
                                path={stepDiff.path}
                                maxHeight={380}
                              />
                            </div>
                          )}

                          {/* Structured Command + Terminal Output */}
                          {structuredView?.command && (
                            <div className="rounded-lg border border-white/[0.07] bg-[#05060b] overflow-hidden">
                              <div className="px-2.5 py-1.5 border-b border-white/[0.06] bg-white/[0.02] flex flex-wrap items-center justify-between gap-2 text-[10px] text-zinc-400">
                                <span className="truncate font-mono">
                                  {structuredView.command.cwd || L("Терминал", "Terminal")}
                                </span>
                                <div className="flex items-center gap-2 shrink-0">
                                  {typeof structuredView.command.durationMs === "number" && (
                                    <span>{formatDurationMs(structuredView.command.durationMs)}</span>
                                  )}
                                  {structuredView.command.exitCode !== null &&
                                    structuredView.command.exitCode !== undefined && (
                                      <span
                                        className={`px-1.5 py-0.5 rounded ${
                                          structuredView.command.exitCode === 0
                                            ? "bg-emerald-500/15 text-emerald-300"
                                            : "bg-rose-500/15 text-rose-300"
                                        }`}
                                      >
                                        exit {structuredView.command.exitCode}
                                      </span>
                                    )}
                                </div>
                              </div>
                              {structuredView.command.cmd && (
                                <pre className="px-2.5 py-1.5 text-cyan-200/95 whitespace-pre-wrap break-all border-b border-white/[0.05] max-h-36 overflow-y-auto">
                                  $ {structuredView.command.cmd}
                                </pre>
                              )}
                              {structuredView.command.output && (
                                <pre className="px-2.5 py-2 text-zinc-300 whitespace-pre-wrap break-words max-h-60 overflow-y-auto leading-relaxed">
                                  {structuredView.command.output}
                                </pre>
                              )}
                            </div>
                          )}

                          {/* Multimodal visual/audio/video/PDF preview (what the AI actually sees!) */}
                          {structuredView?.media && (
                            <ToolMediaPreviewCard
                              media={structuredView.media}
                              onOpenLightbox={onOpenLightbox}
                              onOpenFile={onOpenFile}
                            />
                          )}

                          {/* Structured File Content (when not already shown by DiffLines) */}
                          {!stepDiff && !structuredView?.media && structuredView?.fileBody && (
                            <div className="rounded-lg border border-white/[0.07] bg-[#05060b] overflow-hidden">
                              <div className="px-2.5 py-1 border-b border-white/[0.06] bg-white/[0.02] text-[10px] text-zinc-400 flex items-center justify-between gap-2">
                                <span>{structuredView.fileBody.label}</span>
                                {structuredView.fileBody.path && (
                                  <span className="text-cyan-300/80 truncate">{structuredView.fileBody.path}</span>
                                )}
                              </div>
                              <pre className="px-2.5 py-2 text-zinc-300 whitespace-pre-wrap break-words max-h-60 overflow-y-auto leading-relaxed">
                                {structuredView.fileBody.text}
                              </pre>
                            </div>
                          )}

                          {/* Structured Search Matches / File List */}
                          {structuredView?.listItems && structuredView.listItems.items.length > 0 && (
                            <div className="rounded-lg border border-white/[0.07] bg-[#05060b] overflow-hidden">
                              <div className="px-2.5 py-1 border-b border-white/[0.06] bg-white/[0.02] text-[10px] text-zinc-400 flex items-center justify-between gap-2">
                                <span>{structuredView.listItems.label}</span>
                                <span className="text-zinc-500">
                                  {structuredView.listItems.total ?? structuredView.listItems.items.length}
                                </span>
                              </div>
                              <pre className="px-2.5 py-2 text-zinc-300 whitespace-pre-wrap break-words max-h-56 overflow-y-auto leading-relaxed">
                                {structuredView.listItems.items.join("\n")}
                              </pre>
                            </div>
                          )}

                          {/* Raw JSON parameters & result (collapsed when rich view is already displayed) */}
                          <details
                            open={
                              !stepDiff &&
                              !structuredView?.command &&
                              !structuredView?.media &&
                              !structuredView?.fileBody &&
                              !structuredView?.listItems &&
                              !liveStreamSnippet
                            }
                            className="group"
                          >
                            <summary className="cursor-pointer select-none text-[10px] uppercase tracking-wider text-zinc-500 hover:text-zinc-300 py-0.5 list-none inline-flex items-center gap-1">
                              <ChevronRight className="w-3 h-3 transition-transform group-open:rotate-90" />
                              <span>
                                {L("Сырой JSON (параметры и результат)", "Raw JSON (arguments & result)")} ·{" "}
                                {step.toolName}
                              </span>
                            </summary>
                            <div className="mt-1.5 space-y-2">
                              <div>
                                <div className="text-[10px] uppercase tracking-wider text-zinc-500 mb-1">
                                  {L("Параметры", "Arguments")} ({step.toolName})
                                </div>
                                <pre
                                  onContextMenu={(event) =>
                                    openContextMenu(
                                      event,
                                      [
                                        {
                                          label: L("Копировать параметры", "Copy arguments"),
                                          hint: "⌘C",
                                          icon: <Copy className="w-3.5 h-3.5" />,
                                          onSelect: () =>
                                            copyText(
                                              prettyJson(step.argsRaw || "{}"),
                                              L("Параметры скопированы", "Arguments copied")
                                            ),
                                        },
                                      ],
                                      { title: step.toolName }
                                    )
                                  }
                                  className="text-zinc-300 overflow-x-auto max-h-40 whitespace-pre-wrap"
                                >
                                  {prettyJson(step.argsRaw || "{}")}
                                </pre>
                              </div>
                              {step.resultRaw !== null && (
                                <div className="border-t border-white/[0.05] pt-2">
                                  <div className="text-[10px] uppercase tracking-wider text-zinc-500 mb-1">
                                    {L("Результат", "Result")}
                                  </div>
                                  <pre
                                    onContextMenu={(event) =>
                                      openContextMenu(
                                        event,
                                        [
                                          {
                                            label: L("Копировать результат", "Copy result"),
                                            hint: "⌘C",
                                            icon: <Copy className="w-3.5 h-3.5" />,
                                            onSelect: () =>
                                              copyText(
                                                prettyJson(sanitizeJsonForDisplay(step.resultRaw ?? "")),
                                                L("Результат скопирован", "Result copied")
                                              ),
                                          },
                                        ],
                                        { title: step.toolName }
                                      )
                                    }
                                    className="text-zinc-300 overflow-x-auto max-h-52 whitespace-pre-wrap"
                                  >
                                    {prettyJson(sanitizeJsonForDisplay(step.resultRaw))}
                                  </pre>
                                </div>
                              )}
                            </div>
                          </details>
                        </div>
                      )}
                    </div>
                  )
                })
              )}
            </div>
          )}
        </div>
      )}

      {(() => {
        interface TurnSubagentLaunchItem {
          subagentId: string
          label: string
          model?: string
          status: "running" | "completed" | "error"
          stepCount?: number
          taskPreview?: string
        }
        interface TurnBackgroundTerminalItem {
          terminalId: string
          label: string
          commandPreview?: string
          isRunning: boolean
          exitCode?: number | null
        }

        const subagentItems: TurnSubagentLaunchItem[] = []
        const seenSubagentIds = new Set<string>()
        const runsById = new Map<string, SubagentRunSummary>()
        const runsByParentToolId = new Map<string, SubagentRunSummary[]>()
        for (const run of subagentRuns || []) {
          runsById.set(run.subagentId, run)
          if (run.parentToolCallId) {
            const list = runsByParentToolId.get(run.parentToolCallId) || []
            list.push(run)
            runsByParentToolId.set(run.parentToolCallId, list)
          }
        }

        const terminalItems: TurnBackgroundTerminalItem[] = []
        const terminalItemById = new Map<string, TurnBackgroundTerminalItem>()
        const terminalById = new Map<string, SessionTerminalInfo>()
        for (const term of terminals || []) {
          terminalById.set(term.id, term)
        }

        const upsertTerminalItem = (
          termId: string,
          patch: {
            label?: string
            commandPreview?: string
            isRunning: boolean
            exitCode?: number | null
          }
        ) => {
          const existing = terminalItemById.get(termId)
          if (existing) {
            if (patch.label && (existing.label === termId || !existing.label)) {
              existing.label = patch.label
            }
            if (patch.commandPreview && !existing.commandPreview) {
              existing.commandPreview = patch.commandPreview
            }
            existing.isRunning = patch.isRunning
            if (patch.exitCode !== undefined && patch.exitCode !== null) {
              existing.exitCode = patch.exitCode
            }
            return
          }
          const created: TurnBackgroundTerminalItem = {
            terminalId: termId,
            label: patch.label || termId,
            commandPreview: patch.commandPreview,
            isRunning: patch.isRunning,
            exitCode: patch.exitCode ?? null,
          }
          terminalItemById.set(termId, created)
          terminalItems.push(created)
        }

        for (const step of turn.steps) {
          if (step.kind !== "tool") continue
          const cleanTool = step.toolName.replace(/^mcp__[^_]+__/i, "")
          const isSubagentTool =
            cleanTool === "agent_delegate" ||
            cleanTool === "agent_delegate_parallel" ||
            cleanTool === "invoke_subagent" ||
            cleanTool === "Task" ||
            cleanTool === "Agent" ||
            cleanTool === "spawn_agent"

          if (isSubagentTool) {
            const linkedRuns = runsByParentToolId.get(step.id) || []
            for (const run of linkedRuns) {
              if (seenSubagentIds.has(run.subagentId)) continue
              seenSubagentIds.add(run.subagentId)
              subagentItems.push({
                subagentId: run.subagentId,
                label: run.role || run.name || L("Сабагент", "Subagent"),
                model: run.model,
                status: run.status,
                stepCount: run.step,
                taskPreview: run.taskPreview,
              })
            }

            if (step.resultRaw) {
              const parsed = safeParseJson(step.resultRaw)
              if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
                const record = parsed as Record<string, unknown>
                if (typeof record.subagentId === "string" && record.subagentId && !seenSubagentIds.has(record.subagentId)) {
                  seenSubagentIds.add(record.subagentId)
                  const liveRun = runsById.get(record.subagentId)
                  subagentItems.push({
                    subagentId: record.subagentId,
                    label:
                      liveRun?.role ||
                      liveRun?.name ||
                      String(record.role || record.agent || L("Сабагент", "Subagent")),
                    model: liveRun?.model || (typeof record.model === "string" ? record.model : undefined),
                    status: liveRun?.status || (record.ok === false ? "error" : "completed"),
                    stepCount:
                      liveRun?.step ?? (typeof record.steps === "number" ? record.steps : undefined),
                    taskPreview: liveRun?.taskPreview,
                  })
                }
                if (Array.isArray(record.results)) {
                  for (const entry of record.results) {
                    if (!entry || typeof entry !== "object") continue
                    const item = entry as Record<string, unknown>
                    const subId = typeof item.subagentId === "string" ? item.subagentId : ""
                    if (!subId || seenSubagentIds.has(subId)) continue
                    seenSubagentIds.add(subId)
                    const liveRun = runsById.get(subId)
                    subagentItems.push({
                      subagentId: subId,
                      label:
                        liveRun?.role ||
                        liveRun?.name ||
                        String(item.role || item.agent || L("Сабагент", "Subagent")),
                      model: liveRun?.model || (typeof item.model === "string" ? item.model : undefined),
                      status: liveRun?.status || (item.ok === false ? "error" : "completed"),
                      stepCount:
                        liveRun?.step ?? (typeof item.steps === "number" ? item.steps : undefined),
                      taskPreview: liveRun?.taskPreview,
                    })
                  }
                }
              }
            }
          }

          if (
            cleanTool === "terminal_exec" ||
            cleanTool === "terminal_wait" ||
            cleanTool === "terminal_read" ||
            cleanTool === "terminal_close"
          ) {
            const parsedArgs = safeParseJson(step.argsRaw)
            const argsObj =
              parsedArgs && typeof parsedArgs === "object" && !Array.isArray(parsedArgs)
                ? (parsedArgs as Record<string, unknown>)
                : {}
            const parsedRes = step.resultRaw ? safeParseJson(step.resultRaw) : null
            const resObj =
              parsedRes && typeof parsedRes === "object" && !Array.isArray(parsedRes)
                ? (parsedRes as Record<string, unknown>)
                : {}

            const isBackgroundExec =
              cleanTool === "terminal_exec" &&
              (argsObj.background === true || resObj.background === true || resObj.status === "running")

            if (isBackgroundExec) {
              const termId =
                (typeof resObj.terminalId === "string" && resObj.terminalId) ||
                (typeof argsObj.terminal_id === "string" && argsObj.terminal_id) ||
                ""
              if (termId) {
                const liveTerm = terminalById.get(termId)
                const isRunning = liveTerm
                  ? liveTerm.status === "running"
                  : step.status === "running" || (Boolean(turn.isLive) && resObj.status === "running")
                const exitCode = liveTerm
                  ? liveTerm.lastExitCode
                  : typeof resObj.exitCode === "number"
                    ? resObj.exitCode
                    : typeof resObj.lastExitCode === "number"
                      ? resObj.lastExitCode
                      : null
                upsertTerminalItem(termId, {
                  label:
                    liveTerm?.name ||
                    (typeof resObj.terminalName === "string" && resObj.terminalName) ||
                    (typeof argsObj.name === "string" && argsObj.name) ||
                    termId,
                  commandPreview:
                    typeof argsObj.command === "string" ? truncateText(argsObj.command, 56) : undefined,
                  isRunning,
                  exitCode,
                })
              }
            } else if (cleanTool === "terminal_exec") {
              const termId =
                (typeof resObj.terminalId === "string" && resObj.terminalId) ||
                (typeof argsObj.terminal_id === "string" && argsObj.terminal_id) ||
                ""
              if (termId && terminalItemById.has(termId)) {
                const liveTerm = terminalById.get(termId)
                const exitCode = liveTerm
                  ? liveTerm.lastExitCode
                  : typeof resObj.exitCode === "number"
                    ? resObj.exitCode
                    : typeof resObj.lastExitCode === "number"
                      ? resObj.lastExitCode
                      : undefined
                upsertTerminalItem(termId, {
                  isRunning: liveTerm ? liveTerm.status === "running" : step.status === "running",
                  exitCode,
                })
              }
            } else if (cleanTool === "terminal_wait") {
              const waitResults = Array.isArray(resObj.results)
                ? (resObj.results as Array<Record<string, unknown>>)
                : []
              for (const entry of waitResults) {
                const termId = typeof entry.terminalId === "string" ? entry.terminalId : ""
                if (!termId) continue
                const liveTerm = terminalById.get(termId)
                const entryRunning = entry.status === "running"
                const entryExitCode =
                  typeof entry.exitCode === "number"
                    ? entry.exitCode
                    : typeof entry.lastExitCode === "number"
                      ? entry.lastExitCode
                      : null
                upsertTerminalItem(termId, {
                  label: liveTerm?.name || (typeof entry.name === "string" && entry.name) || termId,
                  commandPreview:
                    typeof entry.command === "string" ? truncateText(entry.command, 56) : undefined,
                  isRunning: liveTerm
                    ? liveTerm.status === "running"
                    : step.status === "running" || (Boolean(turn.isLive) && entryRunning),
                  exitCode: liveTerm ? liveTerm.lastExitCode : entryExitCode,
                })
              }
              if (waitResults.length === 0) {
                const argIds: string[] = []
                if (typeof argsObj.terminal_id === "string" && argsObj.terminal_id) {
                  argIds.push(argsObj.terminal_id)
                }
                if (Array.isArray(argsObj.terminal_ids)) {
                  for (const item of argsObj.terminal_ids) {
                    if (typeof item === "string" && item) argIds.push(item)
                  }
                }
                for (const termId of argIds) {
                  const liveTerm = terminalById.get(termId)
                  upsertTerminalItem(termId, {
                    label: liveTerm?.name || termId,
                    isRunning: liveTerm ? liveTerm.status === "running" : step.status === "running",
                    exitCode: liveTerm?.lastExitCode ?? null,
                  })
                }
              }
            } else if (cleanTool === "terminal_read") {
              const termId =
                (typeof resObj.terminalId === "string" && resObj.terminalId) ||
                (typeof argsObj.terminal_id === "string" && argsObj.terminal_id) ||
                ""
              if (termId && terminalItemById.has(termId)) {
                const liveTerm = terminalById.get(termId)
                const resRunning = resObj.status === "running"
                const exitCode = liveTerm
                  ? liveTerm.lastExitCode
                  : typeof resObj.lastExitCode === "number"
                    ? resObj.lastExitCode
                    : typeof resObj.exitCode === "number"
                      ? resObj.exitCode
                      : undefined
                upsertTerminalItem(termId, {
                  isRunning: liveTerm
                    ? liveTerm.status === "running"
                    : step.status === "running" || (Boolean(turn.isLive) && resRunning),
                  exitCode,
                })
              }
            } else if (cleanTool === "terminal_close") {
              const termId =
                (typeof resObj.terminalId === "string" && resObj.terminalId) ||
                (typeof argsObj.terminal_id === "string" && argsObj.terminal_id) ||
                ""
              if (termId && terminalItemById.has(termId)) {
                const liveTerm = terminalById.get(termId)
                upsertTerminalItem(termId, {
                  isRunning: liveTerm ? liveTerm.status === "running" : false,
                  exitCode:
                    liveTerm?.lastExitCode ??
                    (typeof resObj.exitCode === "number" ? resObj.exitCode : undefined),
                })
              }
            }
          }
        }

        if (subagentItems.length === 0 && terminalItems.length === 0) return null

        return (
          <div className="space-y-1.5">
            {subagentItems.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {subagentItems.map((item) => (
                  <button
                    key={item.subagentId}
                    type="button"
                    onClick={() => onInspectSubagent?.(item.subagentId)}
                    disabled={!onInspectSubagent}
                    className={`group/sub inline-flex items-center gap-2 max-w-full overflow-hidden rounded-xl border px-2.5 py-1.5 text-left transition ${
                      onInspectSubagent ? "cursor-pointer" : "cursor-default"
                    } ${
                      item.status === "running"
                        ? "border-violet-500/35 bg-violet-500/[0.08] hover:bg-violet-500/[0.14]"
                        : item.status === "error"
                          ? "border-rose-500/30 bg-rose-500/[0.06] hover:bg-rose-500/[0.11]"
                          : "border-white/[0.09] bg-[#11121c] hover:bg-[#171928]"
                    }`}
                    title={item.taskPreview || item.label}
                  >
                    {item.status === "running" ? (
                      <Loader2 className="w-3.5 h-3.5 text-violet-400 animate-spin shrink-0" />
                    ) : item.status === "error" ? (
                      <XCircle className="w-3.5 h-3.5 text-rose-400 shrink-0" />
                    ) : (
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                    )}
                    <Bot className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
                    <div className="flex-1 min-w-0 overflow-hidden flex items-center gap-1.5">
                      <span className="text-xs font-medium text-zinc-100 truncate min-w-0 max-w-[180px]">
                        {item.label}
                      </span>
                      {typeof item.stepCount === "number" && item.stepCount > 0 && (
                        <span className="font-mono text-[10px] text-zinc-400 shrink-0">
                          {item.stepCount} {L("ш.", item.stepCount === 1 ? "step" : "steps")}
                        </span>
                      )}
                      {item.model && (
                        <span className="hidden sm:inline font-mono text-[10px] px-1.5 py-0.5 rounded bg-white/[0.05] text-zinc-400 truncate min-w-0 max-w-[130px]">
                          {item.model}
                        </span>
                      )}
                    </div>
                    {onInspectSubagent && (
                      <span className="ml-1 inline-flex items-center gap-1 text-[10.5px] font-medium text-violet-300 group-hover/sub:text-violet-200 shrink-0">
                        {L("Открыть", "Open")}
                        <ExternalLink className="w-3 h-3" />
                      </span>
                    )}
                  </button>
                ))}
              </div>
            )}

            {terminalItems.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {terminalItems.map((item) => (
                  <button
                    key={item.terminalId}
                    type="button"
                    onClick={() => onInspectTerminal?.(item.terminalId)}
                    disabled={!onInspectTerminal}
                    className={`group/term inline-flex items-center gap-2 max-w-full overflow-hidden rounded-xl border px-2.5 py-1.5 text-left transition ${
                      onInspectTerminal ? "cursor-pointer" : "cursor-default"
                    } ${
                      item.isRunning
                        ? "border-emerald-500/35 bg-emerald-500/[0.08] hover:bg-emerald-500/[0.14]"
                        : typeof item.exitCode === "number" && item.exitCode !== 0
                          ? "border-rose-500/30 bg-rose-500/[0.06] hover:bg-rose-500/[0.11]"
                          : "border-white/[0.09] bg-[#11121c] hover:bg-[#171928]"
                    }`}
                    title={item.commandPreview || item.label}
                  >
                    {item.isRunning ? (
                      <Loader2 className="w-3.5 h-3.5 text-emerald-400 animate-spin shrink-0" />
                    ) : typeof item.exitCode === "number" && item.exitCode !== 0 ? (
                      <XCircle className="w-3.5 h-3.5 text-rose-400 shrink-0" />
                    ) : (
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                    )}
                    <Terminal className="w-3.5 h-3.5 text-emerald-300/80 shrink-0" />
                    <div className="flex-1 min-w-0 overflow-hidden flex items-center gap-1.5">
                      <span className="text-xs font-medium text-zinc-100 truncate min-w-0 max-w-[160px]">
                        {item.label}
                      </span>
                      {item.commandPreview && (
                        <span className="hidden sm:inline font-mono text-[10px] text-zinc-400 truncate min-w-0 max-w-[170px]">
                          {item.commandPreview}
                        </span>
                      )}
                      {item.isRunning ? (
                        <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300 shrink-0">
                          {L("в фоне", "running")}
                        </span>
                      ) : typeof item.exitCode === "number" ? (
                        <span
                          className={`font-mono text-[10px] px-1.5 py-0.5 rounded shrink-0 ${
                            item.exitCode === 0
                              ? "bg-white/[0.05] text-zinc-400"
                              : "bg-rose-500/15 text-rose-300"
                          }`}
                        >
                          exit {item.exitCode}
                        </span>
                      ) : null}
                    </div>
                    {onInspectTerminal && (
                      <span className="ml-1 inline-flex items-center gap-1 text-[10.5px] font-medium text-emerald-300 group-hover/term:text-emerald-200 shrink-0">
                        {L("Терминал", "Terminal")}
                        <ExternalLink className="w-3 h-3" />
                      </span>
                    )}
                  </button>
                ))}
              </div>
            )}
          </div>
        )
      })()}

      {/* Single Final Answer (or Error Card) */}
      {displayAnswer &&
        (turn.isErrorFinal && !turn.liveText ? (
          <div className="rounded-2xl rounded-bl-sm border border-rose-500/35 bg-rose-950/25 px-4 py-3 text-sm text-rose-100 whitespace-pre-wrap leading-relaxed flex items-start gap-2.5 min-w-0">
            <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
            <div className="min-w-0 break-words [overflow-wrap:anywhere]">
              {displayAnswer.replace(/^Error during agent execution:\s*/i, "")}
            </div>
          </div>
        ) : (
          <div
            onContextMenu={(event) =>
              openContextMenu(
                event,
                [
                  {
                    label: L("Копировать ответ", "Copy response"),
                    hint: "⌘C",
                    icon: <Copy className="w-3.5 h-3.5" />,
                    onSelect: () => copyText(displayAnswer, L("Ответ скопирован", "Response copied")),
                  },
                  {
                    label: L("Копировать без Markdown", "Copy plain text"),
                    onSelect: () =>
                      copyText(
                        displayAnswer
                          .replace(/```[\s\S]*?```/g, (block) =>
                            block.replace(/^```[^\n]*\n?/, "").replace(/```$/, "")
                          )
                          .replace(/[*_`>#]/g, "")
                          .trim(),
                        L("Текст скопирован", "Text copied")
                      ),
                  },
                  {
                    label: L("Сохранить как Markdown…", "Save as Markdown…"),
                    separatorBefore: true,
                    onSelect: () =>
                      downloadFromSrc(
                        `data:text/markdown;charset=utf-8,${encodeURIComponent(displayAnswer)}`,
                        `answer-${turn.finalMessage?.id || turn.firstMessage?.id || "session"}.md`
                      ),
                  },
                ],
                {
                  title: L("Ответ модели", "Model response"),
                  subtitle: `${displayAnswer.length} ${L("симв.", "chars")}`,
                }
              )
            }
            className="lg-chat-bubble rounded-2xl rounded-bl-sm border border-white/[0.08] bg-[#12131e] px-4 py-3 text-sm text-zinc-100 leading-relaxed min-w-0 break-words"
          >
            <MarkdownContent content={displayAnswer} streaming={Boolean(turn.isLive && turn.liveText)} />
            {turn.isLive && turn.liveText && (
              <span className="inline-block w-1.5 h-4 mt-1 bg-cyan-400 animate-pulse align-middle" />
            )}
          </div>
        ))}

      {/* Work Summary Badge (files created/edited/deleted with +added/-removed lines & clickable file links) */}
      {!turn.isLive && turn.workSummary && (() => {
        const ws = turn.workSummary
        const COLLAPSE_AT = 12
        const hasMoreFiles = ws.files.length > COLLAPSE_AT
        const visibleFiles = hasMoreFiles && !showAllFiles ? ws.files.slice(0, COLLAPSE_AT) : ws.files
        return (
          <div className="rounded-xl border border-white/[0.08] bg-[#0e101a]/95 px-3 py-2.5 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
              <div className="flex flex-wrap items-center gap-2 text-zinc-300 font-medium">
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                <span>{L("Выполнено", "Completed")}</span>
                {ws.totalFilesCount > 0 && (
                  <span className="text-zinc-400 font-mono text-[10px] px-1.5 py-0.5 rounded bg-white/[0.05] border border-white/[0.06]">
                    {pluralFiles(ws.totalFilesCount)}
                  </span>
                )}
                {(ws.totalAdded > 0 || ws.totalRemoved > 0) && (
                  <span className="inline-flex items-center gap-1.5 font-mono text-[11px]">
                    {ws.totalAdded > 0 && (
                      <span className="text-emerald-400">+{ws.totalAdded}</span>
                    )}
                    {ws.totalRemoved > 0 && (
                      <span className="text-rose-400">-{ws.totalRemoved}</span>
                    )}
                  </span>
                )}
              </div>
              {ws.stepsCount > 0 && (
                <div className="flex flex-wrap items-center gap-1 text-[10px] font-mono text-zinc-400">
                  <span>{pluralSteps(ws.stepsCount)}</span>
                  {ws.errorsCount > 0 && (
                    <span className="text-rose-400">({pluralErrors(ws.errorsCount)})</span>
                  )}
                </div>
              )}
            </div>

            {ws.files.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {visibleFiles.map((fc) => {
                  const fileName = fc.path.split("/").pop() || fc.path
                  const clickable = fc.action !== "deleted" && Boolean(onOpenFile)
                  const ActionIcon =
                    fc.action === "created"
                      ? FilePlus2
                      : fc.action === "deleted"
                        ? Trash2
                        : FilePenLine
                  const iconColor =
                    fc.action === "created"
                      ? "text-emerald-400"
                      : fc.action === "deleted"
                        ? "text-rose-400"
                        : "text-cyan-400"
                  return (
                    <button
                      key={`${fc.isPc ? "pc:" : ""}${fc.path}`}
                      type="button"
                      disabled={!clickable}
                      onClick={() => {
                        if (clickable) onOpenFile!(fc.openPath, fc.isPc)
                      }}
                      title={`${
                        fc.action === "created"
                          ? L("Создан", "Created")
                          : fc.action === "deleted"
                            ? L("Удалён", "Deleted")
                            : L("Изменён", "Modified")
                      }: ${fc.path}${clickable ? L(" (нажмите, чтобы открыть)", " (click to open)") : ""}`}
                      className={`inline-flex items-center gap-1.5 max-w-full rounded-lg border px-2 py-1 text-[11px] font-mono transition ${
                        clickable
                          ? "border-white/[0.09] bg-[#141624] hover:border-violet-400/50 hover:bg-[#1a1d30] text-zinc-200 cursor-pointer"
                          : "border-white/[0.06] bg-[#11131e] text-zinc-400 cursor-default"
                      }`}
                    >
                      <ActionIcon className={`w-3 h-3 shrink-0 ${iconColor}`} />
                      <span className="truncate max-w-[210px]" dir="ltr">
                        {fileName}
                      </span>
                      {fc.path !== fileName && (
                        <span className="text-[9px] text-zinc-500 truncate max-w-[120px] hidden sm:inline">
                          {fc.path.slice(0, Math.max(0, fc.path.length - fileName.length - 1))}
                        </span>
                      )}
                      {(fc.addedLines > 0 || fc.removedLines > 0) ? (
                        <span className="inline-flex items-center gap-1 text-[10px] shrink-0">
                          {fc.addedLines > 0 && <span className="text-emerald-400">+{fc.addedLines}</span>}
                          {fc.removedLines > 0 && <span className="text-rose-400">-{fc.removedLines}</span>}
                        </span>
                      ) : fc.isBinary ? (
                        <span className="text-[9px] text-zinc-500 shrink-0">bin</span>
                      ) : null}
                    </button>
                  )
                })}
                {hasMoreFiles && (
                  <button
                    type="button"
                    onClick={() => setShowAllFiles((v) => !v)}
                    className="inline-flex items-center gap-1 rounded-lg border border-white/[0.09] bg-white/[0.04] hover:bg-white/[0.08] px-2.5 py-1 text-[11px] text-violet-300 transition cursor-pointer"
                  >
                    {showAllFiles
                      ? L("Свернуть", "Show less")
                      : `${L("Показать все", "Show all")} ${pluralFiles(ws.totalFilesCount)}`}
                  </button>
                )}
              </div>
            )}
          </div>
        )
      })()}

      {/* ALWAYS-ON Footer: Real-Time Live Telemetry while running, Completed Telemetry + Action Icons when finished */}
      {turn.isLive ? (
        <div className="flex flex-wrap items-center justify-between gap-2 pl-1 pr-0.5 text-[10px] text-zinc-500">
          <div className="flex flex-wrap items-center gap-x-1.5 gap-y-1 font-mono min-w-0">
            <span
              className={`w-1.5 h-1.5 rounded-full shrink-0 animate-pulse ${
                turn.liveStage?.phase === "writing" || turn.liveText
                  ? "bg-emerald-400"
                  : "bg-violet-400"
              }`}
            />
            {liveMetadataItems.map((item, idx) => (
              <span key={item.key} className="inline-flex items-center gap-1.5 min-w-0">
                {idx > 0 && <span className="text-zinc-600 select-none">·</span>}
                {item.node}
              </span>
            ))}
          </div>
        </div>
      ) : uiPrefs.showMessageFooters ? (
        <div className="flex flex-wrap items-center justify-between gap-2 pl-1 pr-0.5 text-[10px] text-zinc-500">
          {/* Execution metadata for EVERY completed response */}
          <div className="flex flex-wrap items-center gap-x-1.5 gap-y-1 font-mono min-w-0">
            {metadataItems.map((item, idx) => (
              <span key={item.key} className="inline-flex items-center gap-1.5 min-w-0">
                {idx > 0 && <span className="text-zinc-600 select-none">·</span>}
                {item.node}
              </span>
            ))}
          </div>

          {/* Icon-only action buttons (no text labels!) */}
          <div className="flex items-center gap-0.5 opacity-65 group-hover:opacity-100 transition text-zinc-400 shrink-0">
            {turn.finalText && (
              <button
                type="button"
                onClick={() => onCopy(turn.id, turn.finalText)}
                className="p-1.5 rounded-lg hover:bg-white/[0.07] hover:text-zinc-100 cursor-pointer"
                title={copiedId === turn.id ? L("Скопировано", "Copied") : L("Копировать ответ", "Copy response")}
              >
                {copiedId === turn.id ? (
                  <Check className="w-3.5 h-3.5 text-emerald-400" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
              </button>
            )}
            {actionAnchor && onRegenerate && (
              <button
                type="button"
                disabled={Boolean(isBusy)}
                onClick={() => onRegenerate(actionAnchor)}
                className="p-1.5 rounded-lg hover:bg-white/[0.07] hover:text-zinc-100 cursor-pointer"
                title={L(
                  "Повторить ответ текущей моделью (с откатом изменений этого шага)",
                  "Regenerate with current model (reverts changes from this step)"
                )}
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isBusy ? "animate-spin" : ""}`} />
              </button>
            )}
            {actionAnchor && onFork && (
              <button
                type="button"
                disabled={Boolean(isBusy)}
                onClick={() => onFork(actionAnchor)}
                className="p-1.5 rounded-lg hover:bg-violet-500/15 hover:text-violet-200 cursor-pointer"
                title={L(
                  "Ответвить новую сессию от этого ответа (с состоянием файлов песочницы)",
                  "Fork a new session from this reply (with sandbox files snapshot)"
                )}
              >
                <GitFork className="w-3.5 h-3.5" />
              </button>
            )}
            {revertAnchor && onRevert && (
              <button
                type="button"
                disabled={Boolean(isBusy)}
                onClick={() => onRevert(revertAnchor)}
                className="p-1.5 rounded-lg hover:bg-white/[0.07] hover:text-zinc-100 cursor-pointer"
                title={L(
                  "Откатить диалог до этого шага и вернуть изменения файлов в песочнице",
                  "Revert conversation to this step and roll back sandbox file changes"
                )}
              >
                <Undo2 className="w-3.5 h-3.5" />
              </button>
            )}
            {actionAnchor && onDelete && (
              <button
                type="button"
                disabled={Boolean(isBusy)}
                onClick={() => onDelete(actionAnchor)}
                className="p-1.5 rounded-lg hover:bg-rose-500/15 hover:text-rose-300 cursor-pointer"
                title={L(
                  "Удалить только этот ответ (не удаляя ваш запрос, последующие сообщения и файлы)",
                  "Delete only this reply (keeps your prompt, later messages, and files)"
                )}
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>
      ) : null}
    </div>
  )
}

export const AgentTurnCard = memo(AgentTurnCardInner, (prev, next) => {
  if (prev.turn !== next.turn) return false
  const prevCopied = prev.copiedId === prev.turn.id
  const nextCopied = next.copiedId === next.turn.id
  if (prevCopied !== nextCopied) return false
  const prevActionId = prev.turn.finalMessage?.id || prev.turn.firstMessage?.id
  const prevRevertId = prev.turn.firstMessage?.id || prev.turn.finalMessage?.id
  const nextActionId = next.turn.finalMessage?.id || next.turn.firstMessage?.id
  const nextRevertId = next.turn.firstMessage?.id || next.turn.finalMessage?.id
  const prevBusy = Boolean((prevActionId && prev.busyId === prevActionId) || (prevRevertId && prev.busyId === prevRevertId))
  const nextBusy = Boolean((nextActionId && next.busyId === nextActionId) || (nextRevertId && next.busyId === nextRevertId))
  if (prevBusy !== nextBusy) return false
  if (
    prev.onCopy !== next.onCopy ||
    prev.onRegenerate !== next.onRegenerate ||
    prev.onRevert !== next.onRevert ||
    prev.onDelete !== next.onDelete ||
    prev.onFork !== next.onFork ||
    prev.onOpenFile !== next.onOpenFile ||
    prev.onOpenLightbox !== next.onOpenLightbox ||
    prev.onInspectSubagent !== next.onInspectSubagent ||
    prev.onInspectTerminal !== next.onInspectTerminal ||
    prev.subagentRuns !== next.subagentRuns ||
    prev.terminals !== next.terminals ||
    prev.fullWidth !== next.fullWidth
  ) {
    return false
  }
  return true
})
