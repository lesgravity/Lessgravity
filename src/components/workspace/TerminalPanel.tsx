import { useEffect, useMemo, useRef, useState, type ReactNode } from "react"
import {
  ArrowDown,
  Bot,
  Check,
  CheckCircle2,
  Copy,
  CornerDownLeft,
  Laptop,
  Loader2,
  Plus,
  RefreshCw,
  Server,
  ShieldAlert,
  ShieldCheck,
  Square,
  Terminal,
  Trash2,
  User,
  WrapText,
  XCircle,
} from "lucide-react"
import type { EngineApiClient } from "../../api"
import { toast } from "../../toast"
import type { SessionTerminalInfo, TerminalCommandEntry } from "../../types"
import { getLocale, useI18n } from "../../i18n"

const SANDBOX_ANSI_BASE: Record<number, string> = {
  30: "#52525b",
  31: "#fb7185",
  32: "#34d399",
  33: "#fbbf24",
  34: "#60a5fa",
  35: "#c084fc",
  36: "#22d3ee",
  37: "#e4e4e7",
  90: "#71717a",
  91: "#fda4af",
  92: "#6ee7b7",
  93: "#fde047",
  94: "#93c5fd",
  95: "#d8b4fe",
  96: "#67e8f9",
  97: "#ffffff",
}

const SANDBOX_ANSI_BG: Record<number, string> = {
  40: "rgba(39,39,42,0.8)",
  41: "rgba(190,18,60,0.35)",
  42: "rgba(4,120,87,0.35)",
  43: "rgba(180,83,9,0.35)",
  44: "rgba(29,78,216,0.35)",
  45: "rgba(126,34,206,0.35)",
  46: "rgba(14,116,144,0.35)",
  47: "rgba(228,228,231,0.2)",
}

function ansi256ToHex(n: number): string {
  if (n < 0 || n > 255) return "#e4e4e7"
  if (n < 16) {
    const map = [
      "#3f3f46", "#f43f5e", "#10b981", "#f59e0b", "#3b82f6", "#a855f7", "#06b6d4", "#d4d4d8",
      "#71717a", "#fb7185", "#34d399", "#fbbf24", "#60a5fa", "#c084fc", "#22d3ee", "#ffffff",
    ]
    return map[n]
  }
  if (n >= 232) {
    const v = 8 + (n - 232) * 10
    return `rgb(${v},${v},${v})`
  }
  const idx = n - 16
  const r = Math.floor(idx / 36)
  const g = Math.floor((idx % 36) / 6)
  const b = idx % 6
  const step = (c: number) => (c === 0 ? 0 : 55 + c * 40)
  return `rgb(${step(r)},${step(g)},${step(b)})`
}

/**
 * Lightweight zero-dependency ANSI SGR renderer so terminal output preserves real colors,
 * bold/dim/underline styles, and `\r` progress bar updates.
 */
function renderAnsiOutput(raw: string): ReactNode {
  if (!raw) return null
  // Strip OSC & non-SGR escapes, resolve \r progress overwrites per line
  const cleaned = raw
    // eslint-disable-next-line no-control-regex
    .replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, "")
    .replace(/\r\n/g, "\n")
    .split("\n")
    .map((line) => {
      if (!line.includes("\r")) return line
      const parts = line.split("\r").filter((p) => p.length > 0)
      return parts.length > 0 ? parts[parts.length - 1] : ""
    })
    .join("\n")

  // eslint-disable-next-line no-control-regex
  const re = /\x1b\[([0-9;]*)m/g
  const nodes: ReactNode[] = []
  let lastIndex = 0
  let fg: string | undefined
  let bg: string | undefined
  let bold = false
  let dim = false
  let italic = false
  let underline = false
  let keyIdx = 0

  const pushChunk = (text: string) => {
    if (!text) return
    if (!fg && !bg && !bold && !dim && !italic && !underline) {
      nodes.push(text)
      return
    }
    nodes.push(
      <span
        key={keyIdx++}
        style={{
          ...(fg ? { color: fg } : {}),
          ...(bg ? { backgroundColor: bg } : {}),
          ...(bold ? { fontWeight: 600 } : {}),
          ...(dim ? { opacity: 0.65 } : {}),
          ...(italic ? { fontStyle: "italic" } : {}),
          ...(underline ? { textDecoration: "underline" } : {}),
        }}
      >
        {text}
      </span>
    )
  }

  let match: RegExpExecArray | null
  while ((match = re.exec(cleaned)) !== null) {
    if (match.index > lastIndex) {
      pushChunk(cleaned.slice(lastIndex, match.index))
    }
    const codes = (match[1] || "0")
      .split(";")
      .map((s) => (s === "" ? 0 : Number(s)))
    for (let i = 0; i < codes.length; i++) {
      const c = codes[i]
      if (c === 0) {
        fg = undefined
        bg = undefined
        bold = false
        dim = false
        italic = false
        underline = false
      } else if (c === 1) bold = true
      else if (c === 2) dim = true
      else if (c === 3) italic = true
      else if (c === 4) underline = true
      else if (c === 22) {
        bold = false
        dim = false
      } else if (c === 23) italic = false
      else if (c === 24) underline = false
      else if (c === 39) fg = undefined
      else if (c === 49) bg = undefined
      else if (c in SANDBOX_ANSI_BASE) fg = SANDBOX_ANSI_BASE[c]
      else if (c in SANDBOX_ANSI_BG) bg = SANDBOX_ANSI_BG[c]
      else if (c === 38 && codes[i + 1] === 5 && codes[i + 2] !== undefined) {
        fg = ansi256ToHex(codes[i + 2])
        i += 2
      } else if (c === 38 && codes[i + 1] === 2 && codes[i + 4] !== undefined) {
        fg = `rgb(${codes[i + 2]},${codes[i + 3]},${codes[i + 4]})`
        i += 4
      } else if (c === 48 && codes[i + 1] === 5 && codes[i + 2] !== undefined) {
        bg = ansi256ToHex(codes[i + 2])
        i += 2
      }
    }
    lastIndex = re.lastIndex
  }
  if (lastIndex < cleaned.length) {
    pushChunk(cleaned.slice(lastIndex))
  }
  return nodes
}

function shortCwdLabel(cwd: string): string {
  if (!cwd) return "~"
  const norm = cwd.replace(/\\/g, "/")
  if (norm === "/workspace") return "/workspace"
  if (norm.startsWith("/workspace/")) return norm
  const parts = norm.split("/").filter(Boolean)
  if (parts.length <= 2) return norm
  return `…/${parts.slice(-2).join("/")}`
}

function formatDurationMs(ms: number | null): string {
  if (ms === null || !Number.isFinite(ms)) return ""
  if (ms < 1000) return `${Math.round(ms)}ms`
  return `${(ms / 1000).toFixed(1)}s`
}

function formatShortTime(iso: string): string {
  try {
    return new Date(iso).toLocaleTimeString(getLocale(), { hour: "2-digit", minute: "2-digit", second: "2-digit" })
  } catch {
    return ""
  }
}

interface TerminalPanelProps {
  client: EngineApiClient
  sessionId: string | null
  terminals: SessionTerminalInfo[]
  pcOnline: boolean
  onTerminalsChange: (list: SessionTerminalInfo[]) => void
}

export function TerminalPanel({
  client,
  sessionId,
  terminals,
  pcOnline,
  onTerminalsChange,
}: TerminalPanelProps) {
  const { L } = useI18n()
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [rawBuffer, setRawBuffer] = useState("")
  const [commands, setCommands] = useState<TerminalCommandEntry[]>([])
  const [cmdInput, setCmdInput] = useState("")
  const [historyCursor, setHistoryCursor] = useState(-1)
  const [busy, setBusy] = useState(false)
  const [opening, setOpening] = useState(false)
  const [copiedCmdIdx, setCopiedCmdIdx] = useState<number | null>(null)
  const [wrapLines, setWrapLines] = useState(true)
  const [showScrollDown, setShowScrollDown] = useState(false)
  const scrollRef = useRef<HTMLDivElement | null>(null)
  const inputRef = useRef<HTMLInputElement | null>(null)
  const isPinnedToBottomRef = useRef(true)
  const lastSignatureRef = useRef("")

  const activeList = useMemo(
    () => terminals.filter((t) => t.status !== "closed"),
    [terminals]
  )
  const selected = activeList.find((t) => t.id === selectedId) || activeList[0] || null

  const userHistory = useMemo(
    () => commands.map((c) => c.command).filter(Boolean),
    [commands]
  )

  useEffect(() => {
    if (selected && selected.id !== selectedId) {
      setSelectedId(selected.id)
      setHistoryCursor(-1)
      isPinnedToBottomRef.current = true
      setShowScrollDown(false)
      lastSignatureRef.current = ""
    } else if (!selected && selectedId) {
      setSelectedId(null)
      setRawBuffer("")
      setCommands([])
      lastSignatureRef.current = ""
    }
  }, [selected, selectedId])

  function scrollToBottom(force = false) {
    if (!force && !isPinnedToBottomRef.current) return
    requestAnimationFrame(() => {
      const el = scrollRef.current
      if (!el) return
      el.scrollTop = el.scrollHeight
      isPinnedToBottomRef.current = true
      setShowScrollDown(false)
    })
  }

  function handleTerminalScroll() {
    const el = scrollRef.current
    if (!el) return
    const distFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight
    const nearBottom = distFromBottom < 48
    isPinnedToBottomRef.current = nearBottom
    setShowScrollDown(!nearBottom && el.scrollHeight > el.clientHeight + 80)
  }

  async function refreshOutput(tid: string, forceScroll = false) {
    if (!sessionId) return
    try {
      const res = await client.get<{
        output: string
        commands?: TerminalCommandEntry[]
      }>(`/api/sessions/${sessionId}/terminals/${tid}/output?fromOffset=0&includeRaw=1`)
      const nextOut = res.output || ""
      const nextCmds = Array.isArray(res.commands) ? res.commands : []
      const lastCmd = nextCmds[nextCmds.length - 1]
      const sig = `${tid}:${nextOut.length}:${nextCmds.length}:${lastCmd?.index ?? 0}:${lastCmd?.status ?? ""}:${(lastCmd?.rawOutput ?? lastCmd?.output ?? "").length}`
      if (sig === lastSignatureRef.current) {
        if (forceScroll) scrollToBottom(true)
        return
      }
      lastSignatureRef.current = sig
      setRawBuffer(nextOut)
      if (Array.isArray(res.commands)) {
        setCommands(nextCmds)
      }
      scrollToBottom(forceScroll)
    } catch {
      // ignore transient poll error
    }
  }

  useEffect(() => {
    if (!sessionId || !selected) return
    refreshOutput(selected.id, false)
    const timer = setInterval(() => {
      if (selected.status === "running") {
        refreshOutput(selected.id, false)
      }
    }, 1500)
    return () => clearInterval(timer)
  }, [sessionId, selected?.id, selected?.status, selected?.bufferLength, selected?.commandCount])

  async function handleOpen(target: "sandbox" | "pc") {
    if (!sessionId) return
    setOpening(true)
    try {
      const res = await client.post<{ terminal: SessionTerminalInfo }>(
        `/api/sessions/${sessionId}/terminals`,
        { target, name: target === "pc" ? `pc-${activeList.length + 1}` : `sbx-${activeList.length + 1}` }
      )
      onTerminalsChange([...activeList, res.terminal])
      setSelectedId(res.terminal.id)
      setRawBuffer("")
      setCommands([])
      setTimeout(() => inputRef.current?.focus(), 40)
    } catch (err) {
      toast.error(err, L("Не удалось открыть терминал", "Failed to open terminal"))
    } finally {
      setOpening(false)
    }
  }

  async function handleRun() {
    if (!sessionId || !selected || !cmdInput.trim() || busy) return
    const cmd = cmdInput.trim()
    setCmdInput("")
    setHistoryCursor(-1)
    setBusy(true)

    // Optimistically append the command immediately so sent commands are always visible right away
    const optimisticIdx = (commands[commands.length - 1]?.index || 0) + 1
    const optimisticEntry: TerminalCommandEntry = {
      index: optimisticIdx,
      command: cmd,
      source: "user",
      cwdBefore: selected.cwd,
      cwdAfter: selected.cwd,
      startedAt: new Date().toISOString(),
      finishedAt: null,
      durationMs: null,
      exitCode: null,
      status: "running",
      output: "",
      rawOutput: "",
    }
    setCommands((prev) => [...prev, optimisticEntry])
    scrollToBottom(true)

    try {
      await client.post(`/api/sessions/${sessionId}/terminals/${selected.id}/exec`, {
        command: cmd,
        waitMs: 12_000,
      })
      await refreshOutput(selected.id, true)
      const listRes = await client.get<{ terminals: SessionTerminalInfo[] }>(
        `/api/sessions/${sessionId}/terminals`
      )
      onTerminalsChange(listRes.terminals || [])
    } catch (err) {
      toast.error(err, L("Ошибка выполнения команды", "Command execution error"))
      await refreshOutput(selected.id)
    } finally {
      setBusy(false)
      setTimeout(() => inputRef.current?.focus(), 20)
    }
  }

  async function handleInterrupt() {
    if (!sessionId || !selected) return
    try {
      await client.post(`/api/sessions/${sessionId}/terminals/${selected.id}/write`, {
        interrupt: true,
      })
      await refreshOutput(selected.id)
    } catch (err) {
      toast.error(err, L("Не удалось отправить Ctrl+C", "Failed to send Ctrl+C"))
    }
  }

  async function handleClose(tid: string) {
    if (!sessionId) return
    try {
      await client.del(`/api/sessions/${sessionId}/terminals/${tid}`)
      onTerminalsChange(activeList.filter((t) => t.id !== tid))
    } catch (err) {
      toast.error(err, L("Не удалось закрыть терминал", "Failed to close terminal"))
    }
  }

  function handleCopyCommand(entry: TerminalCommandEntry) {
    const text = entry.output ? `$ ${entry.command}\n${entry.output}` : entry.command
    navigator.clipboard.writeText(text).catch(() => {})
    setCopiedCmdIdx(entry.index)
    setTimeout(() => setCopiedCmdIdx((prev) => (prev === entry.index ? null : prev)), 1400)
  }

  if (!sessionId) {
    return (
      <div className="flex-1 flex items-center justify-center p-4 text-center text-xs text-zinc-500">
        {L("Выберите сессию для работы с терминалами.", "Select a session to use terminals.")}
      </div>
    )
  }

  const isElectron = Boolean(window.lessgravityDesktop)
  const showPcTerminalBtn = isElectron || pcOnline

  const isolationBadge = selected
    ? selected.isolationMode === "bwrap"
      ? {
          label: "jail:bwrap",
          cls: "bg-emerald-500/15 text-emerald-300 border-emerald-500/30",
          title: L(
            "Изоляция ядра Linux (bubblewrap: mount + user + PID namespace)",
            "Linux kernel isolation (bubblewrap: mount + user + PID namespace)"
          ),
          icon: <ShieldCheck className="w-2.5 h-2.5 shrink-0" />,
        }
      : selected.isolationMode === "uid_jail"
        ? {
            label: "jail:uid",
            cls: "bg-cyan-500/15 text-cyan-300 border-cyan-500/30",
            title: L(
              "Изоляция ядра Linux (уникальный non-root UID + права 0700/0711)",
              "Linux kernel isolation (unique non-root UID + 0700/0711 permissions)"
            ),
            icon: <ShieldCheck className="w-2.5 h-2.5 shrink-0" />,
          }
        : selected.isolationMode === "pc_bridge"
          ? {
              label: "PC",
              cls: "bg-cyan-500/15 text-cyan-200 border-cyan-500/30",
              title: L(
                "Локальный терминал на вашем ПК через PC Bridge",
                "Local terminal on your PC via PC Bridge"
              ),
              icon: <Laptop className="w-2.5 h-2.5 shrink-0" />,
            }
          : {
              label: "restricted",
              cls: "bg-amber-500/15 text-amber-300 border-amber-500/30",
              title: L(
                "Ограниченный shell (без Linux namespace; активна проверка команд и cd-jail)",
                "Restricted shell (no Linux namespace; command checks and cd-jail active)"
              ),
              icon: <ShieldAlert className="w-2.5 h-2.5 shrink-0" />,
            }
    : null

  return (
    <div className="flex-1 flex flex-col min-h-0 overflow-hidden bg-[#06070c]">
      {/* Toolbar: Open Sandbox or PC Terminal */}
      <div className="px-2 py-1.5 border-b border-white/[0.06] bg-[#0b0c14] flex items-center gap-1.5">
        <button
          type="button"
          disabled={opening}
          onClick={() => handleOpen("sandbox")}
          className="flex-1 inline-flex items-center justify-center gap-1 px-2 py-1 rounded-md bg-violet-500/15 hover:bg-violet-500/25 border border-violet-500/30 text-[11px] font-medium text-violet-200 transition cursor-pointer disabled:opacity-50 whitespace-nowrap"
          title={L(
            "Открыть изолированный терминал в песочнице сервера",
            "Open an isolated terminal in the server sandbox"
          )}
        >
          <Plus className="w-3 h-3 shrink-0" />
          <Server className="w-3 h-3 shrink-0" />
          <span>{L("Песочница", "Sandbox")}</span>
        </button>
        {showPcTerminalBtn && (
          <button
            type="button"
            disabled={opening || !pcOnline}
            onClick={() => handleOpen("pc")}
            className="flex-1 inline-flex items-center justify-center gap-1 px-2 py-1 rounded-md bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-500/30 text-[11px] font-medium text-cyan-200 transition cursor-pointer disabled:opacity-40 whitespace-nowrap"
            title={
              pcOnline
                ? L("Открыть терминал на вашем ПК (через PC Bridge)", "Open a terminal on your PC (via PC Bridge)")
                : L("Подключите PC Bridge для локальных терминалов на ПК", "Connect PC Bridge for local PC terminals")
            }
          >
            <Plus className="w-3 h-3 shrink-0" />
            <Laptop className="w-3 h-3 shrink-0" />
            <span>{L("ПК", "PC")}</span>
          </button>
        )}
      </div>

      {/* Terminal Tabs */}
      {activeList.length > 0 ? (
        <>
          <div className="px-2 py-1 border-b border-white/[0.05] bg-[#0a0b12] flex items-center gap-1 overflow-x-auto">
            {activeList.map((t) => {
              const isActive = selected?.id === t.id
              return (
                <div
                  key={t.id}
                  onClick={() => setSelectedId(t.id)}
                  className={`group shrink-0 inline-flex items-center gap-1.5 pl-2 pr-1 py-1 rounded-md text-[11px] cursor-pointer border transition ${
                    isActive
                      ? "bg-white/[0.09] border-violet-500/45 text-white shadow-sm"
                      : "bg-white/[0.02] border-white/[0.06] text-zinc-400 hover:text-zinc-200"
                  }`}
                >
                  <span
                    className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                      t.status === "running"
                        ? "bg-amber-400 animate-pulse"
                        : t.target === "pc"
                          ? "bg-cyan-400"
                          : "bg-emerald-400"
                    }`}
                  />
                  <span className="font-mono max-w-[96px] truncate">{t.name}</span>
                  {(t.commandCount || 0) > 0 && (
                    <span className="text-[9px] font-mono text-zinc-500 tabular-nums">
                      #{t.commandCount}
                    </span>
                  )}
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation()
                      handleClose(t.id)
                    }}
                    className="p-0.5 rounded hover:bg-white/[0.1] text-zinc-500 hover:text-rose-300 cursor-pointer"
                    title={L("Закрыть терминал", "Close terminal")}
                  >
                    <Trash2 className="w-2.5 h-2.5" />
                  </button>
                </div>
              )
            })}
          </div>

          {selected && (
            <div className="flex-1 flex flex-col min-h-0">
              {/* CWD & Isolation Bar */}
              <div className="px-2.5 py-1.5 bg-[#090a11] border-b border-white/[0.06] flex items-center justify-between gap-2 text-[10px]">
                <div className="flex items-center gap-1.5 min-w-0">
                  <span className="text-emerald-400 font-mono shrink-0">❯</span>
                  <span className="font-mono text-zinc-300 truncate" title={selected.cwd}>
                    {shortCwdLabel(selected.cwd)}
                  </span>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  {isolationBadge && (
                    <span
                      className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded border font-mono text-[9px] ${isolationBadge.cls}`}
                      title={isolationBadge.title}
                    >
                      {isolationBadge.icon}
                      {isolationBadge.label}
                    </span>
                  )}
                  <button
                    type="button"
                    onClick={() => setWrapLines((v) => !v)}
                    className={`p-1 rounded transition cursor-pointer ${
                      wrapLines
                        ? "bg-white/[0.1] text-zinc-100"
                        : "hover:bg-white/[0.08] text-zinc-500 hover:text-zinc-200"
                    }`}
                    title={
                      wrapLines
                        ? L(
                            "Перенос строк включён (нажмите для горизонтальной прокрутки)",
                            "Line wrap enabled (click for horizontal scroll)"
                          )
                        : L(
                            "Горизонтальная прокрутка (нажмите для переноса строк)",
                            "Horizontal scroll (click to wrap lines)"
                          )
                    }
                  >
                    <WrapText className="w-3 h-3" />
                  </button>
                  <button
                    type="button"
                    onClick={() => refreshOutput(selected.id, false)}
                    className="p-1 rounded hover:bg-white/[0.08] text-zinc-400 hover:text-white cursor-pointer"
                    title={L("Обновить вывод", "Refresh output")}
                  >
                    <RefreshCw className="w-3 h-3" />
                  </button>
                  {selected.status === "running" && (
                    <button
                      type="button"
                      onClick={handleInterrupt}
                      className="px-1.5 py-0.5 rounded bg-rose-500/20 text-rose-300 hover:bg-rose-500/30 inline-flex items-center gap-1 cursor-pointer font-mono"
                      title={L("Отправить Ctrl+C (SIGINT)", "Send Ctrl+C (SIGINT)")}
                    >
                      <Square className="w-2.5 h-2.5" />
                      <span>^C</span>
                    </button>
                  )}
                </div>
              </div>

              {/* Native-style Spacious Terminal Stream (never steals scroll position when reading history) */}
              <div className="relative flex-1 min-h-0 flex flex-col">
                <div
                  ref={scrollRef}
                  onScroll={handleTerminalScroll}
                  onClick={() => {
                    const sel = window.getSelection()?.toString()
                    if (!sel) inputRef.current?.focus()
                  }}
                  className="flex-1 overflow-y-auto overflow-x-auto px-3 py-2.5 space-y-3 font-mono text-[11.5px] leading-[1.5] bg-[#07080d]"
                >
                  {commands.length === 0 && !rawBuffer ? (
                    <div className="py-8 px-2 text-center select-none">
                      <div className="text-zinc-500 text-xs font-sans">
                        {L("Терминал", "Terminal")}{" "}
                        <span className="font-mono text-zinc-300">
                          {L(`«${selected.name}»`, `"${selected.name}"`)}
                        </span>{" "}
                        {L("готов", "ready")}
                      </div>
                    </div>
                  ) : commands.length > 0 ? (
                    commands.map((entry) => {
                      const isError =
                        entry.status === "error" ||
                        entry.status === "blocked" ||
                        (entry.exitCode !== null && entry.exitCode !== 0)
                      const isRunning = entry.status === "running"
                      const displayRaw = entry.rawOutput ?? entry.output ?? ""
                      return (
                        <div
                          key={entry.index}
                          className={`group rounded-lg border-l-2 pl-2.5 py-0.5 transition ${
                            entry.status === "blocked"
                              ? "border-rose-500/70 bg-rose-950/10"
                              : isError
                                ? "border-rose-500/55"
                                : isRunning
                                  ? "border-amber-400/70"
                                  : "border-white/[0.12] hover:border-white/[0.24]"
                          }`}
                        >
                          {/* Compact top meta strip so the actual command gets 100% full width underneath */}
                          <div className="flex items-center justify-between gap-2 text-[10px] text-zinc-500 select-none mb-1">
                            <div className="flex items-center gap-1.5 min-w-0">
                              <span className="tabular-nums text-zinc-500">#{entry.index}</span>
                              <span
                                className={`inline-flex items-center gap-0.5 px-1 py-0.2 rounded text-[9px] font-sans font-medium ${
                                  entry.source === "agent"
                                    ? "bg-white/[0.06] text-zinc-300"
                                    : "bg-cyan-500/15 text-cyan-300"
                                }`}
                                title={
                                  entry.source === "agent"
                                    ? L("Запущено агентом", "Run by agent")
                                    : L("Запущено пользователем", "Run by user")
                                }
                              >
                                {entry.source === "agent" ? (
                                  <Bot className="w-2.5 h-2.5" />
                                ) : (
                                  <User className="w-2.5 h-2.5" />
                                )}
                                <span>{entry.source === "agent" ? L("Агент", "Agent") : L("Вы", "You")}</span>
                              </span>
                              <span className="text-zinc-600">{formatShortTime(entry.startedAt)}</span>
                            </div>
                            <div className="flex items-center gap-1.5 shrink-0">
                              {entry.durationMs !== null && (
                                <span className="text-[10px] text-zinc-500 tabular-nums">
                                  {formatDurationMs(entry.durationMs)}
                                </span>
                              )}
                              {isRunning ? (
                                <span className="inline-flex items-center gap-0.5 px-1.5 py-0.2 rounded bg-amber-500/15 text-amber-300 text-[9px]">
                                  <Loader2 className="w-2.5 h-2.5 animate-spin" />
                                </span>
                              ) : entry.status === "blocked" ? (
                                <span className="inline-flex items-center gap-0.5 px-1.5 py-0.2 rounded bg-rose-500/20 text-rose-300 text-[9px]">
                                  <ShieldAlert className="w-2.5 h-2.5" />
                                  <span>126</span>
                                </span>
                              ) : isError ? (
                                <span className="inline-flex items-center gap-0.5 px-1.5 py-0.2 rounded bg-rose-500/15 text-rose-300 text-[9px] tabular-nums">
                                  <XCircle className="w-2.5 h-2.5" />
                                  <span>{entry.exitCode ?? "err"}</span>
                                </span>
                              ) : (
                                <span className="inline-flex items-center gap-0.5 px-1.5 py-0.2 rounded bg-emerald-500/15 text-emerald-300 text-[9px] tabular-nums">
                                  <CheckCircle2 className="w-2.5 h-2.5" />
                                  <span>0</span>
                                </span>
                              )}
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation()
                                  handleCopyCommand(entry)
                                }}
                                className="opacity-50 group-hover:opacity-100 p-0.5 rounded hover:bg-white/[0.08] text-zinc-400 hover:text-zinc-100 transition cursor-pointer"
                                title={L("Копировать команду и вывод", "Copy command and output")}
                              >
                                {copiedCmdIdx === entry.index ? (
                                  <Check className="w-2.5 h-2.5 text-emerald-400" />
                                ) : (
                                  <Copy className="w-2.5 h-2.5" />
                                )}
                              </button>
                            </div>
                          </div>

                          {/* Full-width native shell command line (no side-badge squeeze!) */}
                          <div
                            className={`rounded-md bg-white/[0.035] px-2.5 py-1.5 text-zinc-100 font-semibold select-text ${
                              wrapLines ? "whitespace-pre-wrap break-words [overflow-wrap:anywhere]" : "whitespace-pre overflow-x-auto"
                            }`}
                          >
                            <span className="text-emerald-400 select-none mr-1.5">$</span>
                            {entry.command}
                          </div>

                          {/* Full-width native terminal output without cramped nested scrollbox or global pre gradient */}
                          {displayRaw.trim() ? (
                            <pre
                              className={`mt-1.5 px-1 py-0.5 !bg-transparent !bg-none !shadow-none !border-0 text-[11.5px] leading-[1.5] font-mono text-zinc-300 select-text ${
                                wrapLines
                                  ? "whitespace-pre-wrap break-words [overflow-wrap:anywhere]"
                                  : "whitespace-pre overflow-x-auto"
                              }`}
                            >
                              {renderAnsiOutput(displayRaw)}
                            </pre>
                          ) : !isRunning ? (
                            <div className="mt-1 px-1 text-[10px] text-zinc-600 italic select-none">
                              {L("(нет вывода)", "(no output)")}
                            </div>
                          ) : null}
                        </div>
                      )
                    })
                  ) : (
                    <pre
                      className={`p-1 !bg-transparent !bg-none !shadow-none !border-0 text-[11.5px] leading-[1.5] font-mono text-zinc-200 select-text ${
                        wrapLines
                          ? "whitespace-pre-wrap break-words [overflow-wrap:anywhere]"
                          : "whitespace-pre overflow-x-auto"
                      }`}
                    >
                      {renderAnsiOutput(rawBuffer)}
                    </pre>
                  )}
                </div>

                {showScrollDown && (
                  <button
                    type="button"
                    onClick={() => scrollToBottom(true)}
                    className="absolute bottom-2.5 right-3 z-10 inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-[#151722]/95 hover:bg-[#1d2030] border border-white/[0.16] text-[10px] font-sans font-medium text-zinc-200 shadow-lg shadow-black/70 cursor-pointer transition"
                    title={L("Прокрутить в конец терминала", "Scroll to bottom of terminal")}
                  >
                    <ArrowDown className="w-3 h-3" />
                    <span>{L("Вниз", "Bottom")}</span>
                  </button>
                )}
              </div>

              {/* Interactive Shell Input (spellCheck disabled + Up/Down history + Ctrl+C) */}
              <form
                onSubmit={(e) => {
                  e.preventDefault()
                  handleRun()
                }}
                className="px-2.5 py-2 border-t border-white/[0.08] bg-[#090a11] flex items-center gap-1.5"
              >
                <span className="text-emerald-400 font-mono text-xs font-bold select-none shrink-0">
                  $
                </span>
                <input
                  ref={inputRef}
                  value={cmdInput}
                  onChange={(e) => {
                    setCmdInput(e.target.value)
                    setHistoryCursor(-1)
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "ArrowUp" && userHistory.length > 0) {
                      e.preventDefault()
                      const next =
                        historyCursor < 0
                          ? userHistory.length - 1
                          : Math.max(0, historyCursor - 1)
                      setHistoryCursor(next)
                      setCmdInput(userHistory[next] || "")
                    } else if (e.key === "ArrowDown" && historyCursor >= 0) {
                      e.preventDefault()
                      if (historyCursor >= userHistory.length - 1) {
                        setHistoryCursor(-1)
                        setCmdInput("")
                      } else {
                        const next = historyCursor + 1
                        setHistoryCursor(next)
                        setCmdInput(userHistory[next] || "")
                      }
                    } else if (e.key === "c" && e.ctrlKey && !cmdInput && selected.status === "running") {
                      e.preventDefault()
                      handleInterrupt()
                    }
                  }}
                  disabled={busy}
                  spellCheck={false}
                  autoComplete="off"
                  autoCorrect="off"
                  autoCapitalize="off"
                  placeholder={L("Введите команду (↑↓ история)...", "Enter a command (↑↓ history)...")}
                  className="flex-1 min-w-0 bg-transparent text-xs font-mono text-zinc-100 placeholder:text-zinc-600 focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={busy || !cmdInput.trim()}
                  className="p-1.5 rounded-md bg-violet-600/30 hover:bg-violet-600/50 text-violet-200 disabled:opacity-40 cursor-pointer shrink-0"
                  title={L("Выполнить команду (Enter)", "Run command (Enter)")}
                >
                  <CornerDownLeft className="w-3 h-3" />
                </button>
              </form>
            </div>
          )}
        </>
      ) : (
        <div className="flex-1 flex flex-col items-center justify-center p-5 text-center gap-2 text-zinc-500">
          <Terminal className="w-7 h-7 text-zinc-600" />
          <div className="text-xs font-medium text-zinc-400">{L("Нет активных терминалов", "No active terminals")}</div>
        </div>
      )}
    </div>
  )
}
