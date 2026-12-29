import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import {
  AlertTriangle,
  Bot,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Cpu,
  ExternalLink,
  Loader2,
  MessageSquareText,
  MessagesSquare,
  Square,
  X,
  XCircle,
} from "lucide-react"
import type {
  SessionMessage,
  SessionTerminalInfo,
  SubagentPeerMessage,
  SubagentRunDetail,
  SubagentRunSummary,
  SubagentTranscriptEntry,
} from "../../types"
import {
  AgentTurnCard,
  formatMessageTimestamp,
  groupSessionMessages,
} from "../AgentTimeline"
import { copyText } from "../ContextMenu"
import { BootSplash } from "../BootSplash"
import { tr, useI18n } from "../../i18n"

export interface SubagentLiveBuffer {
  text: string
  thinking: string
}

interface SubagentsPanelProps {
  runs: SubagentRunSummary[]
  peerMessages: SubagentPeerMessage[]
  openTabIds?: string[]
  selectedSubagentId: string | null
  onOpenSubagentTab: (subagentId: string) => void
  onStopSubagent?: (subagentId: string) => void
}

interface SubagentMiniChatViewProps {
  run: SubagentRunSummary
  detail: SubagentRunDetail | null
  loadingDetail?: boolean
  liveBuffer?: SubagentLiveBuffer
  peerMessages: SubagentPeerMessage[]
  terminals?: SessionTerminalInfo[]
  onStopSubagent?: (subagentId: string) => void
  onCloseTab?: (subagentId: string) => void
  onOpenFile?: (path: string, isPc?: boolean) => void
  onOpenLightbox?: (img: { src: string; name: string }) => void
  onInspectTerminal?: (terminalId: string) => void
}

interface ConvertedTranscript {
  messages: SessionMessage[]
  peerSenders: Map<string, { fromName: string; fromRole?: string }>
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
    return <Loader2 className="w-3.5 h-3.5 text-violet-300 animate-spin shrink-0" />
  }
  if (status === "error") {
    return <XCircle className="w-3.5 h-3.5 text-rose-400 shrink-0" />
  }
  return <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
}

const PLACEHOLDER_TASK_RE = /^antigravity\s+session$/i

function isPlaceholderSubagentTask(text: string): boolean {
  return PLACEHOLDER_TASK_RE.test(text.trim())
}

function transcriptToSessionMessages(
  run: SubagentRunSummary,
  detail: SubagentRunDetail | null
): ConvertedTranscript {
  const sessionId = detail?.sessionId || run.subagentId
  const transcript: SubagentTranscriptEntry[] = detail?.transcript || []
  const messages: SessionMessage[] = []
  const peerSenders = new Map<string, { fromName: string; fromRole?: string }>()
  const pendingCalls: Array<{ id: string; name: string }> = []
  let seq = 1

  const initialTask = (detail?.task || run.taskPreview || "").trim()
  const hasUserEntry = transcript.some(
    (entry) => entry.role === "user" && !isPlaceholderSubagentTask(entry.content || "")
  )
  if (!hasUserEntry && initialTask && !isPlaceholderSubagentTask(initialTask)) {
    messages.push({
      id: `${run.subagentId}_task_0`,
      sessionId,
      seq: seq++,
      role: "user",
      content: initialTask,
      thinking: "",
      toolCalls: null,
      toolCallId: null,
      toolName: null,
      model: "",
      accountId: "",
      createdAt: run.startedAt,
    })
  }

  for (const entry of transcript) {
    const msgId = `${run.subagentId}_msg_${entry.index}_${seq}`
    if (entry.role === "user") {
      if (isPlaceholderSubagentTask(entry.content || "") && entry.index === 0) {
        continue
      }
      messages.push({
        id: msgId,
        sessionId,
        seq: seq++,
        role: "user",
        content: entry.content || "",
        thinking: "",
        toolCalls: null,
        toolCallId: null,
        toolName: null,
        model: "",
        accountId: "",
        createdAt: entry.timestamp || run.startedAt,
      })
      continue
    }

    if (entry.role === "peer_message") {
      peerSenders.set(msgId, {
        fromName: entry.fromName || tr("Агент", "Agent"),
        fromRole: entry.fromRole,
      })
      messages.push({
        id: msgId,
        sessionId,
        seq: seq++,
        role: "user",
        content: entry.content || "",
        thinking: "",
        toolCalls: null,
        toolCallId: null,
        toolName: null,
        model: "",
        accountId: "",
        createdAt: entry.timestamp || run.startedAt,
      })
      continue
    }

    if (entry.role === "assistant") {
      const normalizedToolCalls = Array.isArray(entry.toolCalls)
        ? entry.toolCalls.map((toolCall, callIdx) => {
            const callId = toolCall.id || `${run.subagentId}_tc_${entry.index}_${callIdx}`
            pendingCalls.push({ id: callId, name: toolCall.name })
            return {
              id: callId,
              name: toolCall.name,
              arguments: toolCall.arguments || toolCall.argumentsPreview || "{}",
            }
          })
        : []
      messages.push({
        id: msgId,
        sessionId,
        seq: seq++,
        role: "assistant",
        content: entry.content || "",
        thinking: entry.thinking || "",
        toolCalls: normalizedToolCalls.length > 0 ? normalizedToolCalls : null,
        toolCallId: null,
        toolName: null,
        model: run.model,
        accountId: "",
        createdAt: entry.timestamp || run.startedAt,
      })
      continue
    }

    if (entry.role === "tool") {
      let matchedId = entry.toolCallId
      if (!matchedId && pendingCalls.length > 0) {
        const matchIdx = entry.toolName
          ? pendingCalls.findIndex((item) => item.name === entry.toolName)
          : 0
        const takeIdx = matchIdx >= 0 ? matchIdx : 0
        matchedId = pendingCalls[takeIdx]?.id
        pendingCalls.splice(takeIdx, 1)
      }
      messages.push({
        id: msgId,
        sessionId,
        seq: seq++,
        role: "tool",
        content: entry.content || "",
        thinking: "",
        toolCalls: null,
        toolName: entry.toolName || "tool",
        toolCallId: matchedId || `${run.subagentId}_tr_${entry.index}`,
        model: run.model,
        accountId: "",
        createdAt: entry.timestamp || run.startedAt,
      })
    }
  }

  if (run.status === "error") {
    const errText = detail?.error || run.error
    if (errText) {
      messages.push({
        id: `${run.subagentId}_err`,
        sessionId,
        seq: seq++,
        role: "assistant",
        content: `Error during agent execution: ${errText}`,
        thinking: "",
        toolCalls: null,
        toolCallId: null,
        toolName: null,
        model: run.model,
        accountId: "",
        createdAt: run.finishedAt || new Date().toISOString(),
      })
    }
  }

  return { messages, peerSenders }
}

export function SubagentMiniChatView({
  run,
  detail,
  loadingDetail,
  liveBuffer,
  peerMessages,
  terminals,
  onStopSubagent,
  onCloseTab,
  onOpenFile,
  onOpenLightbox,
  onInspectTerminal,
}: SubagentMiniChatViewProps) {
  const { L } = useI18n()
  const [showPeerFeed, setShowPeerFeed] = useState(false)
  const [copiedId, setCopiedId] = useState<string | null>(null)
  const feedRef = useRef<HTMLDivElement>(null)
  const pinnedToBottomRef = useRef(true)

  const handleCopy = useCallback(
    (id: string, text: string) => {
      copyText(text, L("Скопировано", "Copied"))
      setCopiedId(id)
      window.setTimeout(() => {
        setCopiedId((cur) => (cur === id ? null : cur))
      }, 1600)
    },
    [L]
  )

  const runPeerMessages = useMemo(() => {
    const nameKey = run.name.toLowerCase()
    return peerMessages.filter(
      (msg) =>
        msg.fromId === run.subagentId ||
        msg.to.toLowerCase() === run.subagentId.toLowerCase() ||
        msg.to.toLowerCase() === nameKey ||
        msg.fromName.toLowerCase() === nameKey ||
        msg.to.toLowerCase() === "all" ||
        msg.to === "*"
    )
  }, [peerMessages, run.name, run.subagentId])

  const { timelineEntries, peerSenders } = useMemo(() => {
    const converted = transcriptToSessionMessages(run, detail)
    const isRunning = run.status === "running"
    const startedMs = Date.parse(run.startedAt)
    const entries = groupSessionMessages(converted.messages, {
      sessionStatus: isRunning ? "running" : "idle",
      streamingThinking: isRunning ? liveBuffer?.thinking || "" : "",
      streamingText: isRunning ? liveBuffer?.text || "" : "",
      activeTool: null,
      liveStage: isRunning
        ? {
            phase: liveBuffer?.text ? "writing" : liveBuffer?.thinking ? "thinking" : "waiting_api",
            label: liveBuffer?.text
              ? L("Пишет ответ...", "Writing response...")
              : liveBuffer?.thinking
                ? L("Размышляет...", "Thinking...")
                : L(
                    `Шаг ${Math.max(1, run.step)}/${run.maxSteps}...`,
                    `Step ${Math.max(1, run.step)}/${run.maxSteps}...`
                  ),
            resolvedModel: run.model,
            startedAt: Number.isFinite(startedMs) ? startedMs : Date.now(),
          }
        : null,
      activeModel: run.model,
      runStartedAt: isRunning && Number.isFinite(startedMs) ? startedMs : null,
    })
    return { timelineEntries: entries, peerSenders: converted.peerSenders }
  }, [run, detail, liveBuffer, L])

  useEffect(() => {
    pinnedToBottomRef.current = true
  }, [run.subagentId])

  useEffect(() => {
    const container = feedRef.current
    if (!container || !pinnedToBottomRef.current) return
    container.scrollTo({
      top: container.scrollHeight,
      behavior: run.status === "running" ? "smooth" : "auto",
    })
  }, [
    run.subagentId,
    run.status,
    timelineEntries.length,
    liveBuffer?.text.length,
    liveBuffer?.thinking.length,
  ])

  function handleFeedScroll() {
    const container = feedRef.current
    if (!container) return
    const distance = container.scrollHeight - container.scrollTop - container.clientHeight
    pinnedToBottomRef.current = distance < 64
  }

  return (
    <div className="flex-1 min-h-0 flex flex-col overflow-hidden bg-[#0b0c12]">
      <div className="px-3 py-2 border-b border-white/[0.06] bg-[#0e1018] flex items-center justify-between gap-2 shrink-0">
        <div className="min-w-0 flex items-center gap-2">
          <StatusIcon status={run.status} />
          <div className="min-w-0">
            <div className="text-xs font-semibold text-zinc-100 truncate">
              {run.role || run.name}
            </div>
            <div className="flex items-center gap-1.5 text-[10px] font-mono text-zinc-500 truncate">
              <span className="inline-flex items-center gap-0.5 text-zinc-400 truncate">
                <Cpu className="w-2.5 h-2.5 shrink-0" />
                {run.model}
              </span>
              <span>·</span>
              <span>{run.toolPreset}</span>
              <span>·</span>
              <span>
                {run.step}/{run.maxSteps}
              </span>
              {run.startedAt && (
                <>
                  <span>·</span>
                  <span>{formatDurationCompact(run.startedAt, run.finishedAt)}</span>
                </>
              )}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {runPeerMessages.length > 0 && (
            <button
              type="button"
              onClick={() => setShowPeerFeed((prev) => !prev)}
              className={`inline-flex items-center gap-1 px-2 py-1 rounded-md border text-[10px] transition cursor-pointer ${
                showPeerFeed
                  ? "border-violet-500/35 bg-violet-500/15 text-violet-200"
                  : "border-white/[0.08] bg-white/[0.04] text-zinc-400 hover:text-zinc-200"
              }`}
              title={L("Сообщения между сабагентами", "Peer messages between subagents")}
            >
              <MessagesSquare className="w-3 h-3" />
              <span>{runPeerMessages.length}</span>
            </button>
          )}
          {run.status === "running" && onStopSubagent && (
            <button
              type="button"
              onClick={() => onStopSubagent(run.subagentId)}
              className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-rose-500/30 bg-rose-500/10 hover:bg-rose-500/20 text-[10px] text-rose-200 cursor-pointer transition"
              title={L("Остановить сабагента", "Stop subagent")}
            >
              <Square className="w-2.5 h-2.5 fill-current" />
              <span>{L("Стоп", "Stop")}</span>
            </button>
          )}
          {onCloseTab && (
            <button
              type="button"
              onClick={() => onCloseTab(run.subagentId)}
              className="p-1 rounded-md text-zinc-500 hover:text-zinc-100 hover:bg-white/[0.07] transition cursor-pointer"
              title={L("Закрыть вкладку (сабагент продолжит работу)", "Close tab (subagent keeps running)")}
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {showPeerFeed && runPeerMessages.length > 0 && (
        <div className="border-b border-white/[0.06] bg-[#0d0e16] px-3 py-2 max-h-36 overflow-y-auto space-y-1.5 shrink-0">
          {runPeerMessages.map((msg) => {
            const formattedTs = formatMessageTimestamp(msg.timestamp)
            return (
              <div
                key={msg.id}
                className="rounded-lg border border-white/[0.07] bg-[#131420] px-2.5 py-1.5 text-[11px]"
              >
                <div className="flex items-center justify-between gap-2 text-[10px] font-mono text-zinc-400">
                  <span className="truncate">
                    <span className="text-zinc-200">{msg.fromName}</span> →{" "}
                    <span className="text-violet-300">{msg.to}</span>
                  </span>
                  {formattedTs && (
                    <span className="shrink-0 text-zinc-500" title={formattedTs.full}>
                      {formattedTs.short}
                    </span>
                  )}
                </div>
                <div className="text-zinc-300 whitespace-pre-wrap break-words mt-0.5">{msg.message}</div>
              </div>
            )
          })}
        </div>
      )}

      <div
        ref={feedRef}
        onScroll={handleFeedScroll}
        className="flex-1 min-h-0 overflow-y-auto px-3 sm:px-4 py-3 space-y-3 sm:space-y-4"
      >
        {loadingDetail && !detail && timelineEntries.length === 0 ? (
          <BootSplash
            variant="compact"
            subtitle={L("Загрузка чата сабагента...", "Loading subagent chat...")}
          />
        ) : (
          timelineEntries.map((entry) => {
            if (entry.kind === "user") {
              const msg = entry.message
              const peerSender = peerSenders.get(msg.id)
              const formattedTs = formatMessageTimestamp(msg.createdAt)

              return (
                <div
                  key={entry.id}
                  className="group flex flex-col items-stretch w-full min-w-0 lg-msg-in"
                >
                  <div className="flex flex-col items-stretch w-full min-w-0 space-y-1">
                    <div className="lg-chat-bubble w-full min-w-0 overflow-hidden rounded-2xl rounded-br-sm bg-gradient-to-br from-violet-600/30 to-indigo-600/25 border border-violet-500/35 px-3 py-2.5 sm:px-4 sm:py-3 text-sm text-zinc-100 space-y-1.5">
                      {peerSender && (
                        <div className="flex items-center gap-1.5 text-[10px] font-mono text-violet-200/80">
                          <MessageSquareText className="w-3 h-3 shrink-0" />
                          <span>{peerSender.fromName}</span>
                          {peerSender.fromRole && (
                            <span className="text-violet-300/60">({peerSender.fromRole})</span>
                          )}
                        </div>
                      )}
                      {msg.content && (
                        <div className="whitespace-pre-wrap break-words [overflow-wrap:anywhere] min-w-0">
                          {msg.content}
                        </div>
                      )}
                    </div>
                    <div className="flex items-center justify-end gap-2 pr-1 text-[10px] font-mono text-zinc-500">
                      {formattedTs && <span title={formattedTs.full}>{formattedTs.short}</span>}
                      <button
                        type="button"
                        onClick={() => handleCopy(msg.id, msg.content)}
                        className="p-1 rounded-md opacity-60 group-hover:opacity-100 hover:bg-white/[0.07] hover:text-zinc-100 cursor-pointer transition"
                        title={copiedId === msg.id ? L("Скопировано", "Copied") : L("Копировать", "Copy")}
                      >
                        {copiedId === msg.id ? (
                          <Check className="w-3 h-3 text-emerald-400" />
                        ) : (
                          <Copy className="w-3 h-3" />
                        )}
                      </button>
                    </div>
                  </div>
                </div>
              )
            }

            return (
              <div key={entry.id} className="group flex flex-col items-start w-full min-w-0 lg-msg-in">
                <AgentTurnCard
                  turn={entry}
                  copiedId={copiedId}
                  busyId={null}
                  onCopy={handleCopy}
                  onOpenFile={onOpenFile}
                  onOpenLightbox={onOpenLightbox}
                  onInspectTerminal={onInspectTerminal}
                  terminals={terminals}
                  fullWidth
                />
              </div>
            )
          })
        )}

        {run.status === "error" && !(detail?.error || run.error) && (
          <div className="rounded-xl border border-rose-500/35 bg-rose-950/25 px-3 py-2 text-xs text-rose-200 flex items-start gap-2">
            <AlertTriangle className="w-3.5 h-3.5 text-rose-400 shrink-0 mt-0.5" />
            <span>{L("Сабагент завершился с ошибкой", "Subagent finished with an error")}</span>
          </div>
        )}
      </div>
    </div>
  )
}

export function SubagentsPanel({
  runs,
  peerMessages,
  openTabIds = [],
  selectedSubagentId,
  onOpenSubagentTab,
  onStopSubagent,
}: SubagentsPanelProps) {
  const { L } = useI18n()

  const sortedRuns = useMemo(() => {
    return [...runs].sort((a, b) => {
      if (a.status === "running" && b.status !== "running") return -1
      if (b.status === "running" && a.status !== "running") return 1
      return Date.parse(b.startedAt || "0") - Date.parse(a.startedAt || "0")
    })
  }, [runs])

  if (sortedRuns.length === 0) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center p-6 text-center space-y-2.5">
        <div className="w-10 h-10 rounded-xl border border-white/[0.08] bg-white/[0.03] flex items-center justify-center">
          <Bot className="w-5 h-5 text-zinc-400" />
        </div>
        <div className="text-xs font-medium text-zinc-200">
          {L("Нет сабагентов в сессии", "No subagents in this session")}
        </div>
        <p className="text-[11px] text-zinc-500 max-w-[240px] leading-relaxed">
          {L(
            "Когда основной агент делегирует подзадачу, здесь появятся сабагенты — нажмите на любого, чтобы открыть его мини-чат во вкладке.",
            "When the main agent delegates a subtask, subagents will appear here — click any to open its mini-chat in a tab."
          )}
        </p>
      </div>
    )
  }

  const openSet = new Set(openTabIds)

  return (
    <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
      <div className="flex-1 min-h-0 overflow-y-auto p-2.5 space-y-2">
        {sortedRuns.map((run) => {
          const isOpenTab = openSet.has(run.subagentId)
          const isSelected = selectedSubagentId === run.subagentId
          const peerCount = peerMessages.filter(
            (msg) =>
              msg.fromId === run.subagentId ||
              msg.to.toLowerCase() === run.subagentId.toLowerCase() ||
              msg.to.toLowerCase() === run.name.toLowerCase()
          ).length

          return (
            <div
              key={run.subagentId}
              role="button"
              tabIndex={0}
              onClick={() => onOpenSubagentTab(run.subagentId)}
              onKeyDown={(event) => {
                if (event.key === "Enter" || event.key === " ") {
                  event.preventDefault()
                  onOpenSubagentTab(run.subagentId)
                }
              }}
              className={`rounded-xl border p-2.5 transition cursor-pointer space-y-1.5 ${
                isSelected || isOpenTab
                  ? "border-violet-500/35 bg-violet-500/[0.08] hover:bg-violet-500/[0.12]"
                  : "border-white/[0.07] bg-[#11121b] hover:border-white/[0.14] hover:bg-[#161826]"
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <StatusIcon status={run.status} />
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-zinc-100 truncate">
                      {run.role || run.name}
                    </div>
                    <div className="flex items-center gap-1.5 text-[10px] font-mono text-zinc-500 truncate mt-0.5">
                      <span className="truncate">{run.model}</span>
                      <span>·</span>
                      <span>
                        {run.step}/{run.maxSteps}
                      </span>
                      {run.startedAt && (
                        <>
                          <span>·</span>
                          <span className="inline-flex items-center gap-0.5">
                            <Clock className="w-2.5 h-2.5" />
                            {formatDurationCompact(run.startedAt, run.finishedAt)}
                          </span>
                        </>
                      )}
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-1 shrink-0">
                  {run.status === "running" && onStopSubagent && (
                    <button
                      type="button"
                      onClick={(event) => {
                        event.stopPropagation()
                        onStopSubagent(run.subagentId)
                      }}
                      className="p-1 rounded-md border border-rose-500/30 bg-rose-500/10 hover:bg-rose-500/20 text-rose-300 cursor-pointer transition"
                      title={L("Остановить сабагента", "Stop subagent")}
                    >
                      <Square className="w-3 h-3 fill-current" />
                    </button>
                  )}
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-white/[0.06] text-[10px] text-zinc-200">
                    {isOpenTab ? L("Открыт", "Open") : L("Чат", "Chat")}
                    <ExternalLink className="w-2.5 h-2.5" />
                  </span>
                </div>
              </div>

              {run.taskPreview && !isPlaceholderSubagentTask(run.taskPreview) && (
                <div className="text-[11px] text-zinc-400 line-clamp-2 leading-snug break-words">
                  {run.taskPreview}
                </div>
              )}

              <div className="flex items-center gap-2 text-[10px] font-mono text-zinc-500">
                <span className="px-1.5 py-0.5 rounded bg-white/[0.05] text-zinc-400">
                  {run.toolPreset}
                </span>
                {run.messageCount > 0 && (
                  <span>
                    {run.messageCount} {L("сообщ.", "msgs")}
                  </span>
                )}
                {peerCount > 0 && (
                  <span className="inline-flex items-center gap-0.5 text-violet-300/80">
                    <MessagesSquare className="w-2.5 h-2.5" />
                    {peerCount}
                  </span>
                )}
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}
