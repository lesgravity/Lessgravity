import { useEffect, useMemo, useRef, useState } from "react"
import {
  AlertTriangle,
  Bot,
  Brain,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  Cpu,
  Loader2,
  MessageSquareText,
  MessagesSquare,
  Square,
  Wrench,
  XCircle,
} from "lucide-react"
import type {
  SubagentPeerMessage,
  SubagentRunDetail,
  SubagentRunSummary,
  SubagentTranscriptEntry,
} from "../../types"
import { MarkdownContent } from "../MarkdownContent"
import { BootSplash } from "../BootSplash"
import { tr, useI18n } from "../../i18n"

export interface SubagentLiveBuffer {
  text: string
  thinking: string
}

interface SubagentsPanelProps {
  runs: SubagentRunSummary[]
  peerMessages: SubagentPeerMessage[]
  selectedSubagentId: string | null
  selectedDetail: SubagentRunDetail | null
  loadingDetail?: boolean
  liveBuffers: Record<string, SubagentLiveBuffer>
  onSelectSubagent: (subagentId: string) => void
  onStopSubagent?: (subagentId: string) => void
}

function formatDurationCompact(startedAt: string, finishedAt?: string): string {
  const start = Date.parse(startedAt)
  if (!Number.isFinite(start)) return ""
  const end = finishedAt ? Date.parse(finishedAt) : Date.now()
  const sec = Math.max(0, Math.round((end - start) / 1000))
  if (sec < 60) return `${sec}${tr("с", "s")}`
  const min = Math.floor(sec / 60)
  const rem = sec % 60
  return rem > 0 ? `${min}${tr("м", "m")} ${rem}${tr("с", "s")}` : `${min}${tr("м", "m")}`
}

function StatusIcon({ status }: { status: SubagentRunSummary["status"] }) {
  if (status === "running") {
    return <Loader2 className="w-3.5 h-3.5 text-zinc-200 animate-spin shrink-0" />
  }
  if (status === "error") {
    return <XCircle className="w-3.5 h-3.5 text-rose-400 shrink-0" />
  }
  return <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
}

export function SubagentsPanel({
  runs,
  peerMessages,
  selectedSubagentId,
  selectedDetail,
  loadingDetail,
  liveBuffers,
  onSelectSubagent,
  onStopSubagent,
}: SubagentsPanelProps) {
  const { L } = useI18n()
  const [expandedThinking, setExpandedThinking] = useState<Record<string, boolean>>({})
  const [expandedTools, setExpandedTools] = useState<Record<string, boolean>>({})
  const [showPeerFeed, setShowPeerFeed] = useState(false)
  const chatBottomRef = useRef<HTMLDivElement>(null)

  const sortedRuns = useMemo(() => {
    return [...runs].sort((a, b) => {
      if (a.status === "running" && b.status !== "running") return -1
      if (b.status === "running" && a.status !== "running") return 1
      return Date.parse(b.startedAt || "0") - Date.parse(a.startedAt || "0")
    })
  }, [runs])

  const selectedSummary = useMemo(
    () => sortedRuns.find((r) => r.subagentId === selectedSubagentId) || sortedRuns[0] || null,
    [sortedRuns, selectedSubagentId]
  )

  const activeDetail =
    selectedDetail && selectedSummary && selectedDetail.subagentId === selectedSummary.subagentId
      ? selectedDetail
      : null

  const activeLive = selectedSummary ? liveBuffers[selectedSummary.subagentId] : undefined

  const transcript = useMemo<SubagentTranscriptEntry[]>(() => {
    return activeDetail?.transcript || []
  }, [activeDetail])

  const runPeerMessages = useMemo(() => {
    if (!selectedSummary) return peerMessages
    const nameKey = selectedSummary.name.toLowerCase()
    return peerMessages.filter(
      (m) =>
        m.fromId === selectedSummary.subagentId ||
        m.to.toLowerCase() === selectedSummary.subagentId.toLowerCase() ||
        m.to.toLowerCase() === nameKey ||
        m.fromName.toLowerCase() === nameKey ||
        m.to.toLowerCase() === "all" ||
        m.to === "*"
    )
  }, [peerMessages, selectedSummary])

  useEffect(() => {
    if (selectedSummary?.status === "running") {
      chatBottomRef.current?.scrollIntoView({ behavior: "smooth", block: "end" })
    }
  }, [
    selectedSummary?.subagentId,
    selectedSummary?.status,
    transcript.length,
    activeLive?.text.length,
  ])

  if (sortedRuns.length === 0) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center p-6 text-center space-y-2.5">
        <div className="w-10 h-10 rounded-xl border border-white/[0.08] bg-white/[0.03] flex items-center justify-center">
          <Bot className="w-5 h-5 text-zinc-400" />
        </div>
        <div className="text-xs font-medium text-zinc-200">{L("Нет сабагентов в сессии", "No subagents in this session")}</div>
        <p className="text-[11px] text-zinc-500 max-w-[230px] leading-relaxed">
          {L(
            "Когда основной агент делегирует подзадачу, здесь появятся живые временные чаты сабагентов.",
            "When the main agent delegates a subtask, live temporary subagent chats will appear here."
          )}
        </p>
      </div>
    )
  }

  return (
    <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
      {/* Subagent Runs Selector List */}
      <div className="max-h-[38%] min-h-[96px] overflow-y-auto border-b border-white/[0.06] p-2 space-y-1.5 bg-[#090a10]/60">
        {sortedRuns.map((run) => {
          const isSelected = selectedSummary?.subagentId === run.subagentId
          return (
            <div
              key={run.subagentId}
              role="button"
              tabIndex={0}
              onClick={() => onSelectSubagent(run.subagentId)}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault()
                  onSelectSubagent(run.subagentId)
                }
              }}
              className={`rounded-xl border px-2.5 py-2 transition cursor-pointer select-none ${
                isSelected
                  ? "border-white/[0.18] bg-[#171821]"
                  : "border-white/[0.06] bg-[#101118] hover:border-white/[0.12] hover:bg-[#14151e]"
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 min-w-0">
                  <StatusIcon status={run.status} />
                  <span className="text-xs font-semibold text-zinc-100 truncate">
                    {run.role || run.name}
                  </span>
                  <span className="font-mono text-[10px] px-1.5 py-0.2 rounded bg-white/[0.05] text-zinc-400 truncate max-w-[90px]">
                    @{run.name}
                  </span>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <span className="font-mono text-[10px] text-zinc-500">
                    {run.maxSteps > 0 ? `${run.step}/${run.maxSteps}` : `${L("шаг", "step")} ${run.step}`}
                  </span>
                  {run.status === "running" && onStopSubagent && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation()
                        onStopSubagent(run.subagentId)
                      }}
                      className="p-1 rounded-md border border-rose-500/30 bg-rose-500/15 hover:bg-rose-500/30 text-rose-200 cursor-pointer"
                      title={L("Остановить сабагента", "Stop subagent")}
                    >
                      <Square className="w-2.5 h-2.5 fill-current" />
                    </button>
                  )}
                </div>
              </div>
              <div className="mt-1 flex items-center gap-2 text-[10px] text-zinc-500 font-mono">
                <span className="inline-flex items-center gap-1 truncate max-w-[145px]">
                  <Cpu className="w-2.5 h-2.5 shrink-0" />
                  {run.model}
                </span>
                <span className="px-1 rounded bg-white/[0.04] text-zinc-400">{run.toolPreset}</span>
                <span className="ml-auto inline-flex items-center gap-0.5 shrink-0">
                  <Clock className="w-2.5 h-2.5" />
                  {formatDurationCompact(run.startedAt, run.finishedAt)}
                </span>
              </div>
              {run.taskPreview && (
                <div className="mt-1 text-[11px] text-zinc-400 truncate">{run.taskPreview}</div>
              )}
            </div>
          )
        })}
      </div>

      {/* Selected Subagent Temporary Chat Transcript */}
      {selectedSummary && (
        <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
          <div className="px-3 py-2 border-b border-white/[0.06] bg-[#0b0c12] flex items-center justify-between gap-2 shrink-0">
            <div className="flex items-center gap-2 min-w-0">
              <StatusIcon status={selectedSummary.status} />
              <div className="min-w-0">
                <div className="text-xs font-semibold text-white truncate">
                  {selectedSummary.role || selectedSummary.name}
                </div>
                <div className="text-[10px] font-mono text-zinc-500 truncate">
                  @{selectedSummary.name} · {selectedSummary.model} ·{" "}
                  {selectedSummary.maxSteps > 0
                    ? `${L("шаг", "step")} ${selectedSummary.step}/${selectedSummary.maxSteps}`
                    : `${L("шаг", "step")} ${selectedSummary.step}`}
                </div>
              </div>
            </div>
            {selectedSummary.status === "running" && onStopSubagent && (
              <button
                type="button"
                onClick={() => onStopSubagent(selectedSummary.subagentId)}
                className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-rose-500/35 bg-rose-500/15 hover:bg-rose-500/25 text-[10px] font-medium text-rose-200 cursor-pointer shrink-0"
              >
                <Square className="w-2.5 h-2.5 fill-current" />
                {L("Стоп", "Stop")}
              </button>
            )}
          </div>

          <div className="flex-1 min-h-0 overflow-y-auto px-3 py-2.5 space-y-2.5">
            {loadingDetail && !activeDetail ? (
              <BootSplash
                variant="compact"
                title={L("Сабагент", "Subagent")}
                subtitle={L("Загрузка чата сабагента...", "Loading subagent chat...")}
              />
            ) : (
              <>
                {/* Assigned Subtask */}
                <div className="rounded-xl rounded-br-sm border border-white/[0.1] bg-[#191a22] px-3 py-2 text-xs text-zinc-100">
                  <div className="text-[10px] font-mono uppercase tracking-wider text-zinc-500 mb-1">
                    {L("Поставленная задача", "Assigned task")}
                  </div>
                  <div className="whitespace-pre-wrap break-words leading-relaxed">
                    {activeDetail?.task || selectedSummary.taskPreview}
                  </div>
                </div>

                {/* Transcript Messages */}
                {transcript.map((entry, idx) => {
                  const key = `${selectedSummary.subagentId}-${entry.index}-${idx}`
                  if (entry.role === "user" && idx === 0 && entry.content === activeDetail?.task) {
                    return null
                  }
                  if (entry.role === "tool") {
                    const isOpen = Boolean(expandedTools[key])
                    return (
                      <div
                        key={key}
                        className="rounded-lg border border-white/[0.06] bg-[#0a0b10] overflow-hidden"
                      >
                        <button
                          type="button"
                          onClick={() => setExpandedTools((p) => ({ ...p, [key]: !p[key] }))}
                          className="w-full px-2.5 py-1.5 flex items-center justify-between gap-2 text-[11px] text-left hover:bg-white/[0.03] cursor-pointer"
                        >
                          <div className="flex items-center gap-1.5 min-w-0">
                            <Wrench className="w-3 h-3 text-zinc-400 shrink-0" />
                            <span className="font-mono text-zinc-200 truncate">
                              {entry.toolName || "tool"}
                            </span>
                          </div>
                          <ChevronRight
                            className={`w-3 h-3 text-zinc-500 transition-transform ${
                              isOpen ? "rotate-90" : ""
                            }`}
                          />
                        </button>
                        {isOpen && (
                          <pre className="px-2.5 py-2 border-t border-white/[0.05] text-[10px] font-mono text-zinc-300 whitespace-pre-wrap break-words max-h-48 overflow-y-auto">
                            {entry.content}
                          </pre>
                        )}
                      </div>
                    )
                  }
                  if (entry.role === "peer_message") {
                    return (
                      <div
                        key={key}
                        className="rounded-xl border border-white/[0.08] bg-[#12131c] px-2.5 py-1.5 text-[11px]"
                      >
                        <div className="flex items-center gap-1.5 text-[10px] font-mono text-zinc-400 mb-0.5">
                          <MessageSquareText className="w-3 h-3 text-zinc-300 shrink-0" />
                          <span className="text-zinc-200">{entry.fromName || L("Агент", "Agent")}</span>
                          {entry.fromRole && <span>({entry.fromRole})</span>}
                        </div>
                        <div className="text-zinc-300 whitespace-pre-wrap break-words">
                          {entry.content}
                        </div>
                      </div>
                    )
                  }
                  if (entry.role === "user") {
                    return (
                      <div
                        key={key}
                        className="rounded-xl border border-white/[0.08] bg-[#15161f] px-3 py-2 text-xs text-zinc-200 whitespace-pre-wrap break-words"
                      >
                        {entry.content}
                      </div>
                    )
                  }
                  // assistant message (+ optional collapsible thinking)
                  const showThinking = Boolean(expandedThinking[key])
                  return (
                    <div key={key} className="space-y-1.5">
                      {entry.thinking && (
                        <div className="rounded-lg border border-white/[0.06] bg-[#0c0d13]">
                          <button
                            type="button"
                            onClick={() =>
                              setExpandedThinking((p) => ({ ...p, [key]: !p[key] }))
                            }
                            className="w-full px-2.5 py-1 flex items-center justify-between text-[10px] font-mono text-zinc-400 hover:text-zinc-200 cursor-pointer"
                          >
                            <span className="inline-flex items-center gap-1.5">
                              <Brain className="w-3 h-3" />
                              {L("Размышления", "Reasoning")} ({entry.thinking.length} {L("симв.", "chars")})
                            </span>
                            <ChevronDown
                              className={`w-3 h-3 transition-transform ${
                                showThinking ? "rotate-180" : ""
                              }`}
                            />
                          </button>
                          {showThinking && (
                            <div className="px-2.5 py-2 border-t border-white/[0.05] text-[11px] text-zinc-400 whitespace-pre-wrap break-words max-h-44 overflow-y-auto">
                              {entry.thinking}
                            </div>
                          )}
                        </div>
                      )}
                      {entry.content && (
                        <div className="rounded-xl rounded-bl-sm border border-white/[0.08] bg-[#121319] px-3 py-2 text-xs text-zinc-100 leading-relaxed min-w-0 break-words">
                          <MarkdownContent content={entry.content} compact />
                        </div>
                      )}
                    </div>
                  )
                })}

                {/* Live Streaming Output while subagent is running */}
                {selectedSummary.status === "running" &&
                  activeLive &&
                  (activeLive.thinking || activeLive.text) && (
                    <div className="space-y-1.5">
                      {activeLive.thinking && (
                        <div className="rounded-lg border border-white/[0.07] bg-[#0c0d14] px-2.5 py-1.5 text-[11px] text-zinc-400 whitespace-pre-wrap break-words max-h-36 overflow-y-auto">
                          <div className="text-[10px] font-mono text-zinc-500 mb-0.5 flex items-center gap-1">
                            <Brain className="w-3 h-3 animate-pulse" />
                            {L("Размышляет...", "Thinking...")}
                          </div>
                          {activeLive.thinking}
                        </div>
                      )}
                      {activeLive.text && (
                        <div className="rounded-xl rounded-bl-sm border border-white/[0.12] bg-[#14151e] px-3 py-2 text-xs text-zinc-100 leading-relaxed min-w-0 break-words">
                          <MarkdownContent content={activeLive.text} compact />
                          <span className="inline-block w-1.5 h-3.5 mt-0.5 bg-zinc-300 animate-pulse align-middle" />
                        </div>
                      )}
                    </div>
                  )}

                {/* Error Banner */}
                {selectedSummary.status === "error" &&
                  (activeDetail?.error || selectedSummary.error) && (
                    <div className="rounded-xl border border-rose-500/35 bg-rose-950/25 px-3 py-2 text-xs text-rose-200 flex items-start gap-2">
                      <AlertTriangle className="w-3.5 h-3.5 text-rose-400 shrink-0 mt-0.5" />
                      <span className="break-words">
                        {activeDetail?.error || selectedSummary.error}
                      </span>
                    </div>
                  )}

                <div ref={chatBottomRef} />
              </>
            )}
          </div>

          {/* Collapsible Inter-Agent Peer Messages Drawer */}
          {runPeerMessages.length > 0 && (
            <div className="border-t border-white/[0.06] bg-[#0a0b10] shrink-0">
              <button
                type="button"
                onClick={() => setShowPeerFeed((v) => !v)}
                className="w-full px-3 py-1.5 flex items-center justify-between text-[11px] text-zinc-400 hover:text-zinc-200 hover:bg-white/[0.03] cursor-pointer"
              >
                <span className="inline-flex items-center gap-1.5">
                  <MessagesSquare className="w-3.5 h-3.5" />
                  {L("Переписка между агентами", "Inter-agent messages")} ({runPeerMessages.length})
                </span>
                <ChevronDown
                  className={`w-3.5 h-3.5 transition-transform ${showPeerFeed ? "rotate-180" : ""}`}
                />
              </button>
              {showPeerFeed && (
                <div className="max-h-36 overflow-y-auto px-3 pb-2 space-y-1.5 border-t border-white/[0.05] pt-1.5">
                  {runPeerMessages.map((pm) => (
                    <div
                      key={pm.id}
                      className="rounded-lg border border-white/[0.06] bg-[#101119] px-2 py-1 text-[10px]"
                    >
                      <div className="font-mono text-zinc-400">
                        {pm.fromName} → {pm.to}
                      </div>
                      <div className="text-zinc-200 whitespace-pre-wrap break-words mt-0.5">
                        {pm.message}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  )
}
