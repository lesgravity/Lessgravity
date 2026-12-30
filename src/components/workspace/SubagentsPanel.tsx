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
  Search,
  Square,
  X,
  XCircle,
} from "lucide-react"
import type { EngineApiClient } from "../../api"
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
  client?: EngineApiClient
  sessionId?: string | null
  runs: SubagentRunSummary[]
  peerMessages: SubagentPeerMessage[]
  openTabIds?: string[]
  selectedSubagentId: string | null
  onOpenSubagentTab: (subagentId: string) => void
  onStopSubagent?: (subagentId: string) => void
}

type SubagentSortMode =
  | "active_recent"
  | "newest"
  | "oldest"
  | "messages"
  | "steps"
  | "duration"
  | "name"

type SubagentStatusFilter = "all" | "running" | "completed" | "error"

interface SubagentSearchMatch {
  subagentId: string
  matchCount: number
  snippet: string
}

function getRunDurationMs(run: SubagentRunSummary): number {
  const start = Date.parse(run.startedAt || "")
  if (!Number.isFinite(start)) return 0
  const end = run.finishedAt ? Date.parse(run.finishedAt) : Date.now()
  return Math.max(0, (Number.isFinite(end) ? end : Date.now()) - start)
}

function HighlightedSubagentSnippet({ snippet, query }: { snippet: string; query: string }) {
  const cleanQuery = query.trim()
  if (!snippet) return null
  if (!cleanQuery) return <>{snippet}</>
  const idx = snippet.toLowerCase().indexOf(cleanQuery.toLowerCase())
  if (idx < 0) return <>{snippet}</>
  return (
    <>
      {snippet.slice(0, idx)}
      <mark className="bg-violet-500/35 text-violet-100 rounded px-0.5">
        {snippet.slice(idx, idx + cleanQuery.length)}
      </mark>
      {snippet.slice(idx + cleanQuery.length)}
    </>
  )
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
  client,
  sessionId,
  runs,
  peerMessages,
  openTabIds = [],
  selectedSubagentId,
  onOpenSubagentTab,
  onStopSubagent,
}: SubagentsPanelProps) {
  const { L } = useI18n()
  const [searchQuery, setSearchQuery] = useState("")
  const [sortMode, setSortMode] = useState<SubagentSortMode>("active_recent")
  const [statusFilter, setStatusFilter] = useState<SubagentStatusFilter>("all")
  const [remoteMatches, setRemoteMatches] = useState<Record<string, SubagentSearchMatch>>({})
  const [remoteLoading, setRemoteLoading] = useState(false)
  const searchReqIdRef = useRef(0)

  useEffect(() => {
    setSearchQuery("")
    setStatusFilter("all")
    setRemoteMatches({})
    setRemoteLoading(false)
  }, [sessionId])

  useEffect(() => {
    const trimmed = searchQuery.trim()
    const reqId = ++searchReqIdRef.current
    if (!trimmed || !client || !sessionId) {
      setRemoteMatches({})
      setRemoteLoading(false)
      return
    }
    setRemoteLoading(true)
    const timer = setTimeout(() => {
      client
        .request<{
          query: string
          totalMatched: number
          matches: SubagentSearchMatch[]
        }>(
          `/api/sessions/${encodeURIComponent(sessionId)}/subagents/search?q=${encodeURIComponent(trimmed)}`
        )
        .then((res) => {
          if (searchReqIdRef.current !== reqId) return
          const map: Record<string, SubagentSearchMatch> = {}
          for (const item of res?.matches || []) {
            if (item && typeof item.subagentId === "string") {
              map[item.subagentId] = item
            }
          }
          setRemoteMatches(map)
        })
        .catch(() => {
          if (searchReqIdRef.current !== reqId) return
          setRemoteMatches({})
        })
        .finally(() => {
          if (searchReqIdRef.current === reqId) {
            setRemoteLoading(false)
          }
        })
    }, 220)

    return () => clearTimeout(timer)
  }, [client, sessionId, searchQuery])

  const statusCounts = useMemo(() => {
    let running = 0
    let completed = 0
    let error = 0
    for (const run of runs) {
      if (run.status === "running") running++
      else if (run.status === "error") error++
      else completed++
    }
    return { running, completed, error }
  }, [runs])

  const peerByRunId = useMemo(() => {
    const map = new Map<string, SubagentPeerMessage[]>()
    for (const run of runs) {
      const idLower = run.subagentId.toLowerCase()
      const nameLower = run.name.toLowerCase()
      const linked = peerMessages.filter(
        (msg) =>
          msg.fromId === run.subagentId ||
          msg.to.toLowerCase() === idLower ||
          msg.to.toLowerCase() === nameLower
      )
      if (linked.length > 0) {
        map.set(run.subagentId, linked)
      }
    }
    return map
  }, [runs, peerMessages])

  const trimmedQuery = searchQuery.trim()
  const lowerQuery = trimmedQuery.toLowerCase()

  const filteredSortedRuns = useMemo(() => {
    const filtered = runs.filter((run) => {
      if (statusFilter !== "all" && run.status !== statusFilter) {
        return false
      }
      if (!lowerQuery) return true
      if (remoteMatches[run.subagentId]) return true

      const localHaystack = [
        run.role,
        run.name,
        run.model,
        run.requestedModel,
        run.toolPreset,
        run.taskPreview,
        run.summaryPreview,
        run.error,
      ]
        .filter(Boolean)
        .join("\n")
        .toLowerCase()
      if (localHaystack.includes(lowerQuery)) return true

      const linkedPeers = peerByRunId.get(run.subagentId)
      if (
        linkedPeers &&
        linkedPeers.some(
          (msg) =>
            (msg.message || "").toLowerCase().includes(lowerQuery) ||
            (msg.fromName || "").toLowerCase().includes(lowerQuery) ||
            (msg.to || "").toLowerCase().includes(lowerQuery)
        )
      ) {
        return true
      }
      return false
    })

    return [...filtered].sort((a, b) => {
      if (sortMode === "active_recent") {
        if (a.status === "running" && b.status !== "running") return -1
        if (b.status === "running" && a.status !== "running") return 1
        return Date.parse(b.startedAt || "0") - Date.parse(a.startedAt || "0")
      }
      if (sortMode === "newest") {
        return Date.parse(b.startedAt || "0") - Date.parse(a.startedAt || "0")
      }
      if (sortMode === "oldest") {
        return Date.parse(a.startedAt || "0") - Date.parse(b.startedAt || "0")
      }
      if (sortMode === "messages") {
        const diff = (b.messageCount || 0) - (a.messageCount || 0)
        if (diff !== 0) return diff
        return Date.parse(b.startedAt || "0") - Date.parse(a.startedAt || "0")
      }
      if (sortMode === "steps") {
        const diff = (b.step || 0) - (a.step || 0)
        if (diff !== 0) return diff
        return Date.parse(b.startedAt || "0") - Date.parse(a.startedAt || "0")
      }
      if (sortMode === "duration") {
        const diff = getRunDurationMs(b) - getRunDurationMs(a)
        if (diff !== 0) return diff
        return Date.parse(b.startedAt || "0") - Date.parse(a.startedAt || "0")
      }
      const labelA = (a.role || a.name || "").toLowerCase()
      const labelB = (b.role || b.name || "").toLowerCase()
      const cmp = labelA.localeCompare(labelB, undefined, { numeric: true, sensitivity: "base" })
      if (cmp !== 0) return cmp
      return Date.parse(b.startedAt || "0") - Date.parse(a.startedAt || "0")
    })
  }, [runs, statusFilter, lowerQuery, remoteMatches, peerByRunId, sortMode])

  if (runs.length === 0) {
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
  const distinctStatuses =
    (statusCounts.running > 0 ? 1 : 0) +
    (statusCounts.completed > 0 ? 1 : 0) +
    (statusCounts.error > 0 ? 1 : 0)
  const hasFilters = Boolean(trimmedQuery) || statusFilter !== "all"

  return (
    <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
      <div className="px-2.5 py-2 border-b border-white/[0.05] space-y-1.5 shrink-0 bg-[#0b0c12]">
        <div className="flex items-center gap-1.5">
          <div className="relative flex-1 min-w-0">
            {remoteLoading ? (
              <Loader2 className="w-3 h-3 text-violet-400 animate-spin absolute left-2 top-1/2 -translate-y-1/2" />
            ) : (
              <Search className="w-3 h-3 text-zinc-500 absolute left-2 top-1/2 -translate-y-1/2" />
            )}
            <input
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              spellCheck={false}
              placeholder={L("Поиск по сабагентам...", "Search subagents...")}
              className="w-full rounded-lg bg-[#06070b] border border-white/[0.08] pl-6 pr-6 py-1 text-[11px] text-zinc-200 placeholder:text-zinc-500 focus:outline-none focus:border-violet-500/50"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery("")}
                className="p-0.5 rounded text-zinc-500 hover:text-zinc-200 absolute right-1.5 top-1/2 -translate-y-1/2 cursor-pointer"
                title={L("Очистить поиск", "Clear search")}
              >
                <X className="w-3 h-3" />
              </button>
            )}
          </div>
          <select
            value={sortMode}
            onChange={(e) => setSortMode(e.target.value as SubagentSortMode)}
            className="rounded-lg bg-[#06070b] border border-white/[0.08] px-1.5 py-1 text-[10px] text-zinc-400 focus:outline-none focus:border-violet-500/40 cursor-pointer shrink-0"
            title={L("Сортировка сабагентов", "Sort subagents")}
          >
            <option value="active_recent">{L("Активные", "Active")}</option>
            <option value="newest">{L("Новые", "Newest")}</option>
            <option value="oldest">{L("Старые", "Oldest")}</option>
            <option value="messages">{L("Сообщения", "Messages")}</option>
            <option value="steps">{L("Шаги", "Steps")}</option>
            <option value="duration">{L("Время", "Duration")}</option>
            <option value="name">{L("А–Я", "A–Z")}</option>
          </select>
        </div>

        {(distinctStatuses > 1 || hasFilters) && (
          <div className="flex items-center justify-between gap-1.5 flex-wrap">
            {distinctStatuses > 1 ? (
              <div className="flex items-center gap-1 flex-wrap">
                {(
                  [
                    { id: "all" as const, label: L("Все", "All"), count: runs.length },
                    ...(statusCounts.running > 0
                      ? [{ id: "running" as const, label: L("В работе", "Running"), count: statusCounts.running }]
                      : []),
                    ...(statusCounts.completed > 0
                      ? [{ id: "completed" as const, label: L("Готово", "Done"), count: statusCounts.completed }]
                      : []),
                    ...(statusCounts.error > 0
                      ? [{ id: "error" as const, label: L("Ошибки", "Error"), count: statusCounts.error }]
                      : []),
                  ]
                ).map((pill) => {
                  const active = statusFilter === pill.id
                  return (
                    <button
                      key={pill.id}
                      type="button"
                      onClick={() => setStatusFilter(pill.id)}
                      className={`px-1.5 py-0.5 rounded-md text-[10px] transition cursor-pointer ${
                        active
                          ? "bg-violet-500/20 text-violet-200 border border-violet-500/40"
                          : "bg-white/[0.03] text-zinc-400 border border-white/[0.06] hover:text-zinc-200 hover:bg-white/[0.06]"
                      }`}
                    >
                      {pill.label}{" "}
                      <span className="font-mono text-[9.5px] opacity-75">{pill.count}</span>
                    </button>
                  )
                })}
              </div>
            ) : (
              <span />
            )}
            {hasFilters && (
              <span className="text-[10px] font-mono text-zinc-500 ml-auto">
                {filteredSortedRuns.length}/{runs.length}
              </span>
            )}
          </div>
        )}
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto p-2.5 space-y-2">
        {filteredSortedRuns.length === 0 ? (
          <div className="py-10 px-4 text-center space-y-2.5">
            <div className="text-xs font-medium text-zinc-300">
              {L("Ничего не найдено", "No matching subagents")}
            </div>
            <p className="text-[11px] text-zinc-500">
              {L(
                "Попробуйте изменить поисковый запрос или фильтр статуса.",
                "Try adjusting your search query or status filter."
              )}
            </p>
            <button
              type="button"
              onClick={() => {
                setSearchQuery("")
                setStatusFilter("all")
              }}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white/[0.06] hover:bg-white/[0.11] text-[11px] text-zinc-200 border border-white/[0.09] transition cursor-pointer"
            >
              <X className="w-3 h-3" />
              {L("Сбросить фильтры", "Reset filters")}
            </button>
          </div>
        ) : (
          filteredSortedRuns.map((run) => {
            const isOpenTab = openSet.has(run.subagentId)
            const isSelected = selectedSubagentId === run.subagentId
            const peerCount = peerByRunId.get(run.subagentId)?.length || 0
            const searchMatch = trimmedQuery ? remoteMatches[run.subagentId] : undefined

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

                {searchMatch?.snippet && (
                  <div className="rounded-lg border border-violet-500/20 bg-violet-500/[0.06] px-2 py-1 text-[10.5px] text-zinc-300 leading-snug break-words line-clamp-2">
                    <HighlightedSubagentSnippet
                      snippet={searchMatch.snippet}
                      query={trimmedQuery}
                    />
                  </div>
                )}

                <div className="flex items-center gap-2 text-[10px] font-mono text-zinc-500 flex-wrap">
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
                  {searchMatch && searchMatch.matchCount > 0 && (
                    <span className="ml-auto px-1.5 py-0.5 rounded bg-violet-500/15 text-violet-300">
                      {searchMatch.matchCount} {L("совп.", searchMatch.matchCount === 1 ? "hit" : "hits")}
                    </span>
                  )}
                </div>
              </div>
            )
          })
        )}
      </div>
    </div>
  )
}
