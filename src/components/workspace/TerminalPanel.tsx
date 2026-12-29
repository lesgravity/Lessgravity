import { useEffect, useMemo, useRef, useState, type ReactNode } from "react"
import {
  ArrowDown,
  Bot,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Copy,
  CornerDownLeft,
  FolderOpen,
  Globe,
  KeyRound,
  Laptop,
  Loader2,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Server,
  ShieldAlert,
  ShieldCheck,
  Square,
  Terminal,
  Trash2,
  User,
  WrapText,
  X,
  XCircle,
} from "lucide-react"
import type { EngineApiClient } from "../../api"
import { toast } from "../../toast"
import type { SessionTerminalInfo, TerminalCommandEntry } from "../../types"
import { getLocale, useI18n } from "../../i18n"
import { formatDurationMs as formatDurationMsShared } from "../../utils/format"

const ANSI_FG: Record<number, string> = {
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

const ANSI_BG: Record<number, string> = {
  40: "rgba(39,39,42,0.85)",
  41: "rgba(190,18,60,0.4)",
  42: "rgba(4,120,87,0.4)",
  43: "rgba(180,83,9,0.4)",
  44: "rgba(29,78,216,0.4)",
  45: "rgba(126,34,206,0.4)",
  46: "rgba(14,116,144,0.4)",
  47: "rgba(228,228,231,0.22)",
  100: "rgba(82,82,91,0.5)",
  101: "rgba(244,63,94,0.38)",
  102: "rgba(16,185,129,0.38)",
  103: "rgba(245,158,11,0.38)",
  104: "rgba(59,130,246,0.38)",
  105: "rgba(168,85,247,0.38)",
  106: "rgba(6,182,212,0.38)",
  107: "rgba(255,255,255,0.28)",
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

function stripAnsiForPlain(raw: string): string {
  return raw
    // eslint-disable-next-line no-control-regex
    .replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, "")
    // eslint-disable-next-line no-control-regex
    .replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, "")
}

/**
 * Lightweight syntax highlighter for shell command lines so executables, flags,
 * quoted strings, operators (`&&`, `|`, `>`), and `$VARS` stand out immediately.
 */
function renderHighlightedCommand(command: string): ReactNode {
  if (!command) return null
  const tokenRe =
    /("(?:\\.|[^"\\])*"|'(?:[^']*)'|\|\||&&|;;|[|&;<>()]+|\$\{[^}]+\}|\$[A-Za-z_][A-Za-z0-9_]*|--?[A-Za-z0-9][A-Za-z0-9_=-]*|\s+|[^\s"'|&;<>()]+)/g
  const nodes: ReactNode[] = []
  let expectCommand = true
  let idx = 0
  let m: RegExpExecArray | null

  while ((m = tokenRe.exec(command)) !== null) {
    const tok = m[0]
    if (/^\s+$/.test(tok)) {
      nodes.push(tok)
      continue
    }
    if (/^(?:\|\||&&|;;|[|&;<>()]+)$/.test(tok)) {
      nodes.push(
        <span key={idx++} style={{ color: "#fbbf24" }}>
          {tok}
        </span>
      )
      if (/^(?:\|\||&&|\||;|;;|\()$|^&$/.test(tok)) {
        expectCommand = true
      }
      continue
    }
    if (tok.startsWith('"') || tok.startsWith("'")) {
      nodes.push(
        <span key={idx++} style={{ color: "#86efac" }}>
          {tok}
        </span>
      )
      expectCommand = false
      continue
    }
    if (tok.startsWith("$")) {
      nodes.push(
        <span key={idx++} style={{ color: "#c084fc" }}>
          {tok}
        </span>
      )
      expectCommand = false
      continue
    }
    if (tok.startsWith("-")) {
      nodes.push(
        <span key={idx++} style={{ color: "#93c5fd" }}>
          {tok}
        </span>
      )
      expectCommand = false
      continue
    }
    if (expectCommand) {
      // Handle leading VAR=val env assignments before the actual command name
      if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(tok)) {
        const eq = tok.indexOf("=")
        nodes.push(
          <span key={idx++}>
            <span style={{ color: "#c084fc" }}>{tok.slice(0, eq)}</span>
            <span style={{ color: "#71717a" }}>=</span>
            <span style={{ color: "#86efac" }}>{tok.slice(eq + 1)}</span>
          </span>
        )
        continue
      }
      nodes.push(
        <span key={idx++} style={{ color: "#67e8f9", fontWeight: 600 }}>
          {tok}
        </span>
      )
      expectCommand = false
      continue
    }
    nodes.push(
      <span key={idx++} style={{ color: "#e4e4e7" }}>
        {tok}
      </span>
    )
  }
  return nodes
}

/**
 * Fallback semantic colorization ONLY when a tool emitted zero ANSI escape codes,
 * so plain logs/diffs/test output still have clear visual hierarchy like a real terminal.
 */
function renderPlainSemanticOutput(text: string): ReactNode {
  const lines = text.split("\n")
  return lines.map((line, i) => {
    const suffix = i < lines.length - 1 ? "\n" : ""
    let color: string | undefined
    let fontWeight: number | undefined

    if (/^(?:@@\s.*@@)/.test(line)) {
      color = "#67e8f9"
    } else if (/^\+(?!\+\+)/.test(line) || /^\s*(?:✔|✓|PASS\b|ok\s+\d+)/.test(line)) {
      color = "#34d399"
    } else if (
      /^-(?!--)/.test(line) ||
      /^\s*(?:✖|✗|✘|FAIL\b|not ok\b|ERR!|ERROR\b|Error:|TypeError:|SyntaxError:|AssertionError|fatal:)/i.test(line)
    ) {
      color = "#fb7185"
    } else if (/^\s*(?:WARN\b|WARNING\b|npm warn|⚠|! )/i.test(line)) {
      color = "#fbbf24"
    } else if (/^\s*(?:▶|❯|▸|===|---|#\s|ℹ\s|diff --git\b)/.test(line)) {
      color = "#93c5fd"
      fontWeight = 500
    } else if (/^\s*(?:at\s+.*:\d+:\d+|\/\/)/.test(line)) {
      color = "#71717a"
    }

    if (!color) return `${line}${suffix}`
    return (
      <span key={i} style={{ color, ...(fontWeight ? { fontWeight } : {}) }}>
        {line}
        {suffix}
      </span>
    )
  })
}

/**
 * Full ANSI SGR renderer supporting 16-color, 256-color, 24-bit TrueColor,
 * bold/dim/italic/underline/inverse/strikethrough, OSC stripping, non-SGR CSI cleanup,
 * `\r` progress bar overwrites, and semantic fallback for plain output.
 */
function renderAnsiOutput(raw: string): ReactNode {
  if (!raw) return null
  // Strip OSC sequences and non-SGR CSI cursor/erase controls, resolve `\r` overwrites per line
  const cleaned = raw
    // eslint-disable-next-line no-control-regex
    .replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, "")
    // eslint-disable-next-line no-control-regex
    .replace(/\x1b\[[0-9;?]*[ -/]*[@-ln-~]/g, "")
    // eslint-disable-next-line no-control-regex
    .replace(/\x1b[()][0-2AB]/g, "")
    .replace(/\r\n/g, "\n")
    .split("\n")
    .map((line) => {
      if (!line.includes("\r")) return line
      const parts = line.split("\r").filter((p) => p.length > 0)
      return parts.length > 0 ? parts[parts.length - 1] : ""
    })
    .join("\n")

  // eslint-disable-next-line no-control-regex
  if (!/\x1b\[[0-9;]*m/.test(cleaned)) {
    return renderPlainSemanticOutput(cleaned)
  }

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
  let inverse = false
  let strike = false
  let keyIdx = 0

  const pushChunk = (text: string) => {
    if (!text) return
    if (!fg && !bg && !bold && !dim && !italic && !underline && !inverse && !strike) {
      nodes.push(text)
      return
    }
    const effectiveFg = inverse ? bg || "#090a10" : fg
    const effectiveBg = inverse ? fg || "#e4e4e7" : bg
    const textDecoration =
      underline && strike
        ? "underline line-through"
        : underline
          ? "underline"
          : strike
            ? "line-through"
            : undefined
    nodes.push(
      <span
        key={keyIdx++}
        style={{
          ...(effectiveFg ? { color: effectiveFg } : {}),
          ...(effectiveBg ? { backgroundColor: effectiveBg } : {}),
          ...(bold ? { fontWeight: 600 } : {}),
          ...(dim ? { opacity: 0.65 } : {}),
          ...(italic ? { fontStyle: "italic" } : {}),
          ...(textDecoration ? { textDecoration } : {}),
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
        inverse = false
        strike = false
      } else if (c === 1) bold = true
      else if (c === 2) dim = true
      else if (c === 3) italic = true
      else if (c === 4) underline = true
      else if (c === 7) inverse = true
      else if (c === 9) strike = true
      else if (c === 22) {
        bold = false
        dim = false
      } else if (c === 23) italic = false
      else if (c === 24) underline = false
      else if (c === 27) inverse = false
      else if (c === 29) strike = false
      else if (c === 39) fg = undefined
      else if (c === 49) bg = undefined
      else if (c in ANSI_FG) fg = ANSI_FG[c]
      else if (c in ANSI_BG) bg = ANSI_BG[c]
      else if (c === 38 && codes[i + 1] === 5 && codes[i + 2] !== undefined) {
        fg = ansi256ToHex(codes[i + 2])
        i += 2
      } else if (c === 38 && codes[i + 1] === 2 && codes[i + 4] !== undefined) {
        fg = `rgb(${codes[i + 2]},${codes[i + 3]},${codes[i + 4]})`
        i += 4
      } else if (c === 48 && codes[i + 1] === 5 && codes[i + 2] !== undefined) {
        bg = ansi256ToHex(codes[i + 2])
        i += 2
      } else if (c === 48 && codes[i + 1] === 2 && codes[i + 4] !== undefined) {
        bg = `rgb(${codes[i + 2]},${codes[i + 3]},${codes[i + 4]})`
        i += 4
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
  if (ms === null || !Number.isFinite(ms) || ms <= 0) return ""
  return formatDurationMsShared(ms)
}

function formatShortTime(iso: string): string {
  try {
    return new Date(iso).toLocaleTimeString(getLocale(), {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    })
  } catch {
    return ""
  }
}

function countOutputLines(raw: string): number {
  if (!raw) return 0
  return raw.replace(/\r\n/g, "\n").replace(/\n$/, "").split("\n").length
}

interface SavedSshProfile {
  id: string
  label: string
  host: string
  user?: string
  port?: number
  via: "auto" | "pc" | "server"
  identityFile?: string
  jumpHost?: string
}

const SSH_PROFILES_STORAGE_KEY = "lg:terminal:sshProfiles"

function loadSavedSshProfiles(): SavedSshProfile[] {
  try {
    const raw = localStorage.getItem(SSH_PROFILES_STORAGE_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed
      .filter((p): p is SavedSshProfile => Boolean(p && typeof p === "object" && typeof p.host === "string" && p.host.trim()))
      .slice(0, 12)
  } catch {
    return []
  }
}

function saveSshProfiles(list: SavedSshProfile[]) {
  try {
    localStorage.setItem(SSH_PROFILES_STORAGE_KEY, JSON.stringify(list.slice(0, 12)))
  } catch {
    // ignore
  }
}

interface TerminalPanelProps {
  client: EngineApiClient
  sessionId: string | null
  terminals: SessionTerminalInfo[]
  pcOnline: boolean
  preferredTerminalId?: string | null
  onTerminalsChange: (list: SessionTerminalInfo[]) => void
}

export function TerminalPanel({
  client,
  sessionId,
  terminals,
  pcOnline,
  preferredTerminalId = null,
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
  const [collapsedCmds, setCollapsedCmds] = useState<Record<number, boolean>>({})
  const [searchOpen, setSearchOpen] = useState(false)
  const [searchQuery, setSearchQuery] = useState("")
  const [showSshForm, setShowSshForm] = useState(false)
  const [sshProfiles, setSshProfiles] = useState<SavedSshProfile[]>(() => loadSavedSshProfiles())
  const [sshHost, setSshHost] = useState("")
  const [sshUser, setSshUser] = useState("")
  const [sshPort, setSshPort] = useState("")
  const [sshVia, setSshVia] = useState<"auto" | "pc" | "server">("auto")
  const [sshIdentityFile, setSshIdentityFile] = useState("")
  const [sshPrivateKey, setSshPrivateKey] = useState("")
  const [sshPassword, setSshPassword] = useState("")
  const [sshJumpHost, setSshJumpHost] = useState("")
  const [sshTabName, setSshTabName] = useState("")
  const [sshAdvancedOpen, setSshAdvancedOpen] = useState(false)
  const [sshConnecting, setSshConnecting] = useState(false)
  const scrollRef = useRef<HTMLDivElement | null>(null)
  const inputRef = useRef<HTMLInputElement | null>(null)
  const searchInputRef = useRef<HTMLInputElement | null>(null)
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

  const filteredCommands = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    if (!q) return commands
    return commands.filter((c) => {
      if (c.command.toLowerCase().includes(q)) return true
      const plainOut = stripAnsiForPlain(c.rawOutput ?? c.output ?? "").toLowerCase()
      return plainOut.includes(q)
    })
  }, [commands, searchQuery])

  useEffect(() => {
    if (!preferredTerminalId) return
    if (activeList.some((item) => item.id === preferredTerminalId)) {
      setSelectedId(preferredTerminalId)
    }
  }, [preferredTerminalId, activeList])

  useEffect(() => {
    if (selected && selected.id !== selectedId) {
      setSelectedId(selected.id)
      setHistoryCursor(-1)
      setCollapsedCmds({})
      isPinnedToBottomRef.current = true
      setShowScrollDown(false)
      lastSignatureRef.current = ""
    } else if (!selected && selectedId) {
      setSelectedId(null)
      setRawBuffer("")
      setCommands([])
      setCollapsedCmds({})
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
      const sig = `${tid}:${nextOut.length}:${nextCmds.length}:${lastCmd?.index ?? 0}:${lastCmd?.status ?? ""}:${lastCmd?.exitCode ?? ""}:${(lastCmd?.rawOutput ?? lastCmd?.output ?? "").length}`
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
    }, 1000)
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

  async function handleOpenSsh(overrideProfile?: SavedSshProfile) {
    if (!sessionId || sshConnecting) return
    const hostVal = (overrideProfile ? overrideProfile.host : sshHost).trim()
    if (!hostVal) {
      toast.error(L("Укажите SSH-хост (например user@host или алиас из ~/.ssh/config)", "Enter an SSH host (e.g. user@host or ~/.ssh/config alias)"))
      return
    }
    const userVal = (overrideProfile ? overrideProfile.user || "" : sshUser).trim()
    const rawPort = overrideProfile ? (overrideProfile.port ? String(overrideProfile.port) : "") : sshPort.trim()
    const parsedPort = rawPort ? Number.parseInt(rawPort, 10) : undefined
    if (rawPort && (!parsedPort || parsedPort < 1 || parsedPort > 65535)) {
      toast.error(L("Некорректный порт SSH (1–65535)", "Invalid SSH port (1–65535)"))
      return
    }
    const viaVal = overrideProfile ? overrideProfile.via : sshVia
    const identityVal = (overrideProfile ? overrideProfile.identityFile || "" : sshIdentityFile).trim()
    const privateKeyVal = overrideProfile ? "" : sshPrivateKey.trim()
    const jumpVal = (overrideProfile ? overrideProfile.jumpHost || "" : sshJumpHost).trim()
    const passVal = overrideProfile ? "" : sshPassword
    const tabNameVal = (overrideProfile ? overrideProfile.label : sshTabName).trim()

    setSshConnecting(true)
    try {
      const res = await client.post<{ terminal: SessionTerminalInfo }>(
        `/api/sessions/${sessionId}/terminals`,
        {
          target: "ssh",
          ...(tabNameVal ? { name: tabNameVal } : {}),
          ssh: {
            host: hostVal,
            ...(userVal ? { user: userVal } : {}),
            ...(parsedPort ? { port: parsedPort } : {}),
            via: viaVal,
            ...(identityVal ? { identityFile: identityVal } : {}),
            ...(privateKeyVal ? { privateKey: privateKeyVal } : {}),
            ...(passVal ? { password: passVal } : {}),
            ...(jumpVal ? { jumpHost: jumpVal } : {}),
          },
        }
      )
      // Save non-secret profile for 1-click reconnect next time (password is NEVER persisted!)
      const profileKey = `${userVal ? `${userVal}@` : ""}${hostVal}${parsedPort && parsedPort !== 22 ? `:${parsedPort}` : ""}`
      const nextProfile: SavedSshProfile = {
        id: profileKey,
        label: tabNameVal || res.terminal.name || profileKey,
        host: hostVal,
        ...(userVal ? { user: userVal } : {}),
        ...(parsedPort ? { port: parsedPort } : {}),
        via: viaVal,
        ...(identityVal ? { identityFile: identityVal } : {}),
        ...(jumpVal ? { jumpHost: jumpVal } : {}),
      }
      setSshProfiles((prev) => {
        const merged = [nextProfile, ...prev.filter((p) => p.id !== profileKey)].slice(0, 12)
        saveSshProfiles(merged)
        return merged
      })

      onTerminalsChange([...activeList, res.terminal])
      setSelectedId(res.terminal.id)
      setRawBuffer("")
      setCommands([])
      setSshPassword("")
      setSshPrivateKey("")
      setShowSshForm(false)
      toast.success(
        L(
          `SSH подключён: ${res.terminal.sshTarget || hostVal}`,
          `SSH connected: ${res.terminal.sshTarget || hostVal}`
        )
      )
      setTimeout(() => inputRef.current?.focus(), 40)
    } catch (err) {
      toast.error(err, L("Не удалось подключиться по SSH", "SSH connection failed"))
    } finally {
      setSshConnecting(false)
    }
  }

  function handleDeleteSshProfile(id: string) {
    setSshProfiles((prev) => {
      const next = prev.filter((p) => p.id !== id)
      saveSshProfiles(next)
      return next
    })
  }

  async function handleRun(overrideCmd?: string) {
    if (!sessionId || !selected || busy) return
    const cmd = (overrideCmd !== undefined ? overrideCmd : cmdInput).trim()
    if (!cmd) return

    // If a foreground process is currently running, send input to its stdin instead of failing!
    if (selected.status === "running" && overrideCmd === undefined) {
      setCmdInput("")
      try {
        await client.post(`/api/sessions/${sessionId}/terminals/${selected.id}/write`, {
          input: `${cmd}\n`,
        })
        await refreshOutput(selected.id, true)
      } catch (err) {
        toast.error(err, L("Не удалось отправить ввод в терминал", "Failed to send stdin to terminal"))
      } finally {
        setTimeout(() => inputRef.current?.focus(), 20)
      }
      return
    }

    if (overrideCmd === undefined) {
      setCmdInput("")
      setHistoryCursor(-1)
    }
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
    const plainOut = stripAnsiForPlain(entry.rawOutput ?? entry.output ?? "")
    const text = plainOut ? `$ ${entry.command}\n${plainOut}` : entry.command
    navigator.clipboard.writeText(text).catch(() => {})
    setCopiedCmdIdx(entry.index)
    setTimeout(() => setCopiedCmdIdx((prev) => (prev === entry.index ? null : prev)), 1400)
  }

  function toggleCollapseCmd(index: number) {
    setCollapsedCmds((prev) => ({ ...prev, [index]: !prev[index] }))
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
            cls: "bg-emerald-500/15 text-emerald-300 border-emerald-500/30",
            title: L(
              "Изоляция с пониженными правами UID/GID внутри /workspace",
              "Low-privilege UID/GID isolation inside /workspace"
            ),
            icon: <ShieldCheck className="w-2.5 h-2.5 shrink-0" />,
          }
        : selected.isolationMode === "pc_bridge"
          ? {
              label: selected.pcHostname ? `PC · ${selected.pcHostname}` : "PC Bridge",
              cls: "bg-amber-500/15 text-amber-300 border-amber-500/30",
              title: L(
                "Локальный терминал на вашем ПК через PC Bridge",
                "Local terminal on your PC via PC Bridge"
              ),
              icon: <Laptop className="w-2.5 h-2.5 shrink-0" />,
            }
          : selected.isolationMode === "ssh_pc" || selected.isolationMode === "ssh_server" || selected.target === "ssh"
            ? {
                label: `SSH · ${selected.sshTarget || selected.name} · ${
                  selected.sshVia === "pc" ? L("ПК", "PC") : L("Сервер", "Server")
                }`,
                cls: "bg-sky-500/15 text-sky-300 border-sky-500/30",
                title: L(
                  `Постоянное SSH-подключение (${selected.sshTarget || selected.name}) ${
                    selected.sshVia === "pc"
                      ? "через PC Bridge (ваш ПК)"
                      : "напрямую с сервера Engine (без PC Bridge)"
                  }`,
                  `Persistent SSH connection (${selected.sshTarget || selected.name}) ${
                    selected.sshVia === "pc"
                      ? "via PC Bridge (your PC)"
                      : "direct from Engine server (no PC Bridge)"
                  }`
                ),
                icon: <Globe className="w-2.5 h-2.5 shrink-0" />,
              }
            : {
              label: "sandbox",
              cls: "bg-white/[0.06] text-zinc-300 border-white/[0.12]",
              title: L("Изолированная оболочка песочницы", "Isolated sandbox shell"),
              icon: <Server className="w-2.5 h-2.5 shrink-0" />,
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
          className="flex-1 inline-flex items-center justify-center gap-1 px-2 py-1 rounded-md bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.1] text-[11px] font-medium text-zinc-200 transition cursor-pointer disabled:opacity-50 whitespace-nowrap"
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
            className="flex-1 inline-flex items-center justify-center gap-1 px-2 py-1 rounded-md bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.1] text-[11px] font-medium text-zinc-200 transition cursor-pointer disabled:opacity-40 whitespace-nowrap"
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
        <button
          type="button"
          disabled={opening || sshConnecting}
          onClick={() => setShowSshForm((v) => !v)}
          className={`flex-1 inline-flex items-center justify-center gap-1 px-2 py-1 rounded-md border text-[11px] font-medium transition cursor-pointer disabled:opacity-40 whitespace-nowrap ${
            showSshForm
              ? "bg-white/[0.14] border-white/[0.25] text-white"
              : "bg-white/[0.05] hover:bg-white/[0.1] border-white/[0.1] text-zinc-200"
          }`}
          title={L(
            "Подключиться к удалённому серверу по SSH (постоянная сессия)",
            "Connect to a remote server via persistent SSH terminal"
          )}
        >
          <Plus className="w-3 h-3 shrink-0" />
          <Globe className="w-3 h-3 shrink-0" />
          <span>SSH</span>
        </button>
      </div>

      {/* Inline Persistent SSH Connection Form */}
      {showSshForm && (
        <form
          onSubmit={(e) => {
            e.preventDefault()
            handleOpenSsh()
          }}
          className="px-2.5 py-2.5 border-b border-white/[0.08] bg-[#0b0c12] space-y-2 text-[11px]"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="inline-flex items-center gap-1.5 text-zinc-200 font-medium text-[11.5px]">
              <Globe className="w-3.5 h-3.5 text-zinc-300" />
              <span>{L("Постоянное SSH-подключение", "Persistent SSH Connection")}</span>
            </div>
            <button
              type="button"
              onClick={() => setShowSshForm(false)}
              className="p-0.5 rounded text-zinc-500 hover:text-zinc-200 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>

          {sshProfiles.length > 0 && (
            <div className="flex flex-wrap items-center gap-1">
              {sshProfiles.slice(0, 6).map((prof) => (
                <div
                  key={prof.id}
                  className="group/prof inline-flex items-center rounded-md border border-white/[0.09] bg-white/[0.04] hover:bg-white/[0.09] text-[10px] font-mono text-zinc-300 overflow-hidden"
                >
                  <button
                    type="button"
                    disabled={sshConnecting}
                    onClick={() => {
                      setSshHost(prof.host)
                      setSshUser(prof.user || "")
                      setSshPort(prof.port ? String(prof.port) : "")
                      setSshVia(prof.via)
                      setSshIdentityFile(prof.identityFile || "")
                      setSshJumpHost(prof.jumpHost || "")
                      setSshTabName(prof.label)
                      handleOpenSsh(prof)
                    }}
                    className="px-1.5 py-0.5 cursor-pointer hover:text-white truncate max-w-[150px]"
                    title={L(`Подключиться к ${prof.id}`, `Connect to ${prof.id}`)}
                  >
                    {prof.label}
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDeleteSshProfile(prof.id)}
                    className="px-1 py-0.5 text-zinc-500 hover:text-rose-300 cursor-pointer"
                    title={L("Удалить из сохранённых", "Remove saved host")}
                  >
                    <X className="w-2.5 h-2.5" />
                  </button>
                </div>
              ))}
            </div>
          )}

          <div className="flex items-center gap-1.5">
            <input
              value={sshHost}
              onChange={(e) => setSshHost(e.target.value)}
              placeholder={L("user@host или алиас из ~/.ssh/config", "user@host or ~/.ssh/config alias")}
              spellCheck={false}
              autoFocus
              className="flex-1 min-w-0 rounded-md bg-[#07080d] border border-white/[0.1] px-2 py-1 text-[11px] font-mono text-zinc-100 placeholder:text-zinc-600 focus:outline-none focus:border-white/[0.25]"
            />
            <input
              value={sshPort}
              onChange={(e) => setSshPort(e.target.value.replace(/[^0-9]/g, ""))}
              placeholder="22"
              spellCheck={false}
              className="w-14 shrink-0 rounded-md bg-[#07080d] border border-white/[0.1] px-2 py-1 text-[11px] font-mono text-zinc-100 placeholder:text-zinc-600 focus:outline-none focus:border-white/[0.25]"
              title={L("Порт SSH (по умолчанию 22 или из ~/.ssh/config)", "SSH port (default 22 or ~/.ssh/config)")}
            />
          </div>

          <div className="flex items-center gap-1.5">
            <div
              className="flex-1 min-w-0 grid grid-cols-3 rounded-md bg-[#07080d] border border-white/[0.1] p-0.5 gap-0.5"
              role="group"
              aria-label={L("Маршрут SSH-подключения", "SSH connection route")}
            >
              {(
                [
                  {
                    id: "auto" as const,
                    label: L("Авто", "Auto"),
                    title: pcOnline
                      ? L("Авто: сначала через ПК (~/.ssh, VPN), при ошибке — напрямую с сервера", "Auto: PC first (~/.ssh, VPN), fallback to direct Engine server")
                      : L("Авто: напрямую с сервера Engine (без PC Bridge)", "Auto: direct from Engine server (without PC Bridge)"),
                    disabled: false,
                  },
                  {
                    id: "server" as const,
                    label: L("Сервер", "Server"),
                    title: L("Напрямую с сервера Engine — работает полностью независимо без PC Bridge", "Direct from Engine server — works independently without PC Bridge"),
                    disabled: false,
                  },
                  {
                    id: "pc" as const,
                    label: L("ПК", "PC"),
                    title: pcOnline
                      ? L("Через ваш ПК (PC Bridge — локальный ~/.ssh/config, ключи, LAN/VPN)", "Via your PC (PC Bridge — local ~/.ssh/config, keys, LAN/VPN)")
                      : L("PC Bridge офлайн — используйте «Сервер» для прямого подключения", "PC Bridge offline — use 'Server' for direct connection"),
                    disabled: !pcOnline,
                  },
                ]
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  disabled={opt.disabled}
                  onClick={() => setSshVia(opt.id)}
                  title={opt.title}
                  className={`px-1.5 py-0.5 rounded text-[10.5px] font-medium transition cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed truncate ${
                    sshVia === opt.id
                      ? "bg-white/[0.14] text-white"
                      : "text-zinc-400 hover:text-zinc-200 hover:bg-white/[0.04]"
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={() => setSshAdvancedOpen((v) => !v)}
              className={`inline-flex items-center gap-1 px-2 py-1 rounded-md border text-[10.5px] cursor-pointer shrink-0 transition ${
                sshAdvancedOpen
                  ? "bg-white/[0.12] border-white/[0.2] text-white"
                  : "bg-white/[0.04] hover:bg-white/[0.09] border-white/[0.08] text-zinc-400 hover:text-zinc-200"
              }`}
            >
              <KeyRound className="w-3 h-3" />
              <span>{L("Ключ/Пароль", "Auth")}</span>
            </button>
          </div>

          {sshAdvancedOpen && (
            <div className="grid grid-cols-2 gap-1.5 pt-0.5">
              <input
                value={sshUser}
                onChange={(e) => setSshUser(e.target.value)}
                placeholder={L("Логин (опц.)", "Username (opt.)")}
                spellCheck={false}
                className="rounded-md bg-[#07080d] border border-white/[0.1] px-2 py-1 text-[11px] font-mono text-zinc-100 placeholder:text-zinc-600 focus:outline-none focus:border-white/[0.25]"
              />
              <input
                type="password"
                value={sshPassword}
                onChange={(e) => setSshPassword(e.target.value)}
                placeholder={L("Пароль (не сохраняется)", "Password (not saved)")}
                autoComplete="off"
                className="rounded-md bg-[#07080d] border border-white/[0.1] px-2 py-1 text-[11px] font-mono text-zinc-100 placeholder:text-zinc-600 focus:outline-none focus:border-white/[0.25]"
              />
              <input
                value={sshIdentityFile}
                onChange={(e) => setSshIdentityFile(e.target.value)}
                placeholder={L("Путь к ключу (~/.ssh/id_ed25519)", "Key path (~/.ssh/id_ed25519)")}
                spellCheck={false}
                className="rounded-md bg-[#07080d] border border-white/[0.1] px-2 py-1 text-[11px] font-mono text-zinc-100 placeholder:text-zinc-600 focus:outline-none focus:border-white/[0.25]"
              />
              <input
                value={sshJumpHost}
                onChange={(e) => setSshJumpHost(e.target.value)}
                placeholder={L("Jump host (-J, опц.)", "Jump host (-J, opt.)")}
                spellCheck={false}
                className="rounded-md bg-[#07080d] border border-white/[0.1] px-2 py-1 text-[11px] font-mono text-zinc-100 placeholder:text-zinc-600 focus:outline-none focus:border-white/[0.25]"
              />
              <textarea
                value={sshPrivateKey}
                onChange={(e) => setSshPrivateKey(e.target.value)}
                placeholder={L(
                  "Приватный SSH-ключ PEM (опц., не сохраняется — удобно для прямого подключения с сервера без PC Bridge)",
                  "Inline PEM private key (opt., never saved — ideal for direct server SSH without PC Bridge)"
                )}
                rows={2}
                spellCheck={false}
                className="col-span-2 rounded-md bg-[#07080d] border border-white/[0.1] px-2 py-1 text-[10.5px] font-mono text-zinc-100 placeholder:text-zinc-600 focus:outline-none focus:border-white/[0.25] resize-y"
              />
              <input
                value={sshTabName}
                onChange={(e) => setSshTabName(e.target.value)}
                placeholder={L("Название вкладки (опц.)", "Tab label (opt.)")}
                spellCheck={false}
                className="col-span-2 rounded-md bg-[#07080d] border border-white/[0.1] px-2 py-1 text-[11px] font-mono text-zinc-100 placeholder:text-zinc-600 focus:outline-none focus:border-white/[0.25]"
              />
            </div>
          )}

          <div className="flex items-center justify-end gap-1.5 pt-0.5">
            <button
              type="button"
              onClick={() => setShowSshForm(false)}
              className="px-2.5 py-1 rounded-md bg-white/[0.05] hover:bg-white/[0.1] text-[11px] text-zinc-300 cursor-pointer"
            >
              {L("Отмена", "Cancel")}
            </button>
            <button
              type="submit"
              disabled={sshConnecting || !sshHost.trim()}
              className="inline-flex items-center gap-1.5 px-3 py-1 rounded-md bg-[#25252d] hover:bg-[#32323c] border border-white/[0.18] text-[11px] font-semibold text-white disabled:opacity-40 cursor-pointer transition"
            >
              {sshConnecting ? (
                <Loader2 className="w-3 h-3 animate-spin" />
              ) : (
                <Globe className="w-3 h-3" />
              )}
              <span>{sshConnecting ? L("Подключение...", "Connecting...") : L("Подключиться", "Connect")}</span>
            </button>
          </div>
        </form>
      )}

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
                      ? "bg-white/[0.1] border-white/[0.22] text-white shadow-sm"
                      : "bg-white/[0.02] border-white/[0.06] text-zinc-400 hover:text-zinc-200"
                  }`}
                >
                  <span
                    className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                      t.status === "running"
                        ? "bg-amber-400 animate-pulse"
                        : t.target === "ssh"
                          ? "bg-violet-400"
                          : t.target === "pc"
                            ? "bg-sky-400"
                            : "bg-emerald-400"
                    }`}
                  />
                  <span className="font-mono max-w-[110px] truncate">{t.name}</span>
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
              {/* CWD, Isolation & Controls Bar */}
              <div className="px-2.5 py-1.5 bg-[#090a11] border-b border-white/[0.06] flex items-center justify-between gap-2 text-[10px]">
                <div className="flex items-center gap-1.5 min-w-0">
                  <span style={{ color: "#34d399" }} className="font-mono shrink-0 font-bold">
                    ❯
                  </span>
                  <span className="font-mono text-zinc-300 truncate" title={selected.cwd}>
                    {shortCwdLabel(selected.cwd)}
                  </span>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  {isolationBadge && (
                    <span
                      className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded border font-mono text-[9px] max-w-[140px] truncate ${isolationBadge.cls}`}
                      title={isolationBadge.title}
                    >
                      {isolationBadge.icon}
                      <span className="truncate">{isolationBadge.label}</span>
                    </span>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setSearchOpen((v) => {
                        const next = !v
                        if (!next) setSearchQuery("")
                        else setTimeout(() => searchInputRef.current?.focus(), 30)
                        return next
                      })
                    }}
                    className={`p-1 rounded transition cursor-pointer ${
                      searchOpen || searchQuery
                        ? "bg-white/[0.12] text-white"
                        : "hover:bg-white/[0.08] text-zinc-500 hover:text-zinc-200"
                    }`}
                    title={L("Поиск по командам и выводу", "Search commands & output")}
                  >
                    <Search className="w-3 h-3" />
                  </button>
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

              {/* Optional inline command/output filter bar */}
              {searchOpen && (
                <div className="px-2.5 py-1.5 bg-[#0a0b10] border-b border-white/[0.06] flex items-center gap-1.5">
                  <Search className="w-3 h-3 text-zinc-500 shrink-0" />
                  <input
                    ref={searchInputRef}
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder={L("Фильтр по командам или выводу...", "Filter commands or output...")}
                    spellCheck={false}
                    className="flex-1 min-w-0 bg-transparent text-[11px] font-mono text-zinc-200 placeholder:text-zinc-600 focus:outline-none"
                  />
                  {searchQuery && (
                    <span className="text-[10px] font-mono text-zinc-500 tabular-nums shrink-0">
                      {filteredCommands.length}/{commands.length}
                    </span>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setSearchQuery("")
                      setSearchOpen(false)
                    }}
                    className="p-0.5 rounded text-zinc-500 hover:text-zinc-200 cursor-pointer"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </div>
              )}

              {/* Terminal Blocks Stream (real ANSI colors + prominent shell prompts & command blocks) */}
              <div className="relative flex-1 min-h-0 flex flex-col">
                <div
                  ref={scrollRef}
                  onScroll={handleTerminalScroll}
                  onClick={() => {
                    const sel = window.getSelection()?.toString()
                    if (!sel) inputRef.current?.focus()
                  }}
                  className="flex-1 overflow-y-auto overflow-x-auto px-2.5 py-2.5 space-y-2.5 font-mono text-[11.5px] leading-[1.52] bg-[#07080d]"
                >
                  {commands.length === 0 && !rawBuffer ? (
                    <div className="py-10 px-3 text-center select-none space-y-1.5">
                      <div className="text-zinc-400 text-xs font-sans">
                        {L("Терминал", "Terminal")}{" "}
                        <span className="font-mono text-zinc-200">
                          {L(`«${selected.name}»`, `"${selected.name}"`)}
                        </span>{" "}
                        {L("готов к работе", "is ready")}
                      </div>
                      <div className="text-[10.5px] font-mono text-zinc-600 truncate">
                        {selected.cwd}
                      </div>
                    </div>
                  ) : filteredCommands.length > 0 ? (
                    filteredCommands.map((entry) => {
                      const isError =
                        entry.status === "error" ||
                        entry.status === "blocked" ||
                        (entry.exitCode !== null && entry.exitCode !== 0)
                      const isRunning = entry.status === "running"
                      const isInterrupted = entry.status === "interrupted"
                      const displayRaw = entry.rawOutput ?? entry.output ?? ""
                      const hasOutput = displayRaw.trim().length > 0
                      const lineCount = hasOutput ? countOutputLines(displayRaw) : 0
                      const isCollapsed = Boolean(collapsedCmds[entry.index])
                      const accentColor =
                        entry.status === "blocked" || isError
                          ? "#fb7185"
                          : isRunning
                            ? "#fbbf24"
                            : isInterrupted
                              ? "#f59e0b"
                              : "#34d399"

                      return (
                        <div
                          key={entry.index}
                          className={`group rounded-lg border overflow-hidden transition-colors ${
                            entry.status === "blocked"
                              ? "border-rose-500/40 bg-[#120b0e]"
                              : isError
                                ? "border-rose-500/30 bg-[#0d0c11]"
                                : isRunning
                                  ? "border-amber-400/35 bg-[#0e0e13]"
                                  : "border-white/[0.08] bg-[#0b0c11] hover:border-white/[0.15]"
                          }`}
                        >
                          {/* Command Block Header: Prompt CWD + Source + Status + Actions */}
                          <div
                            onClick={(e) => {
                              e.stopPropagation()
                              toggleCollapseCmd(entry.index)
                            }}
                            className="px-2.5 py-1.5 bg-white/[0.025] border-b border-white/[0.06] flex items-center justify-between gap-2 text-[10px] select-none cursor-pointer"
                          >
                            <div className="flex items-center gap-1.5 min-w-0">
                              {isCollapsed ? (
                                <ChevronRight className="w-3 h-3 text-zinc-500 shrink-0" />
                              ) : (
                                <ChevronDown className="w-3 h-3 text-zinc-500 shrink-0" />
                              )}
                              <span className="tabular-nums text-zinc-500 shrink-0">#{entry.index}</span>
                              <span
                                className={`inline-flex items-center gap-0.5 px-1.5 py-0.25 rounded text-[9px] font-sans font-medium shrink-0 ${
                                  entry.source === "agent"
                                    ? "bg-white/[0.07] text-zinc-200"
                                    : "bg-white/[0.11] text-white"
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
                              {entry.cwdBefore && (
                                <span
                                  className="inline-flex items-center gap-1 text-[10px] font-mono truncate min-w-0"
                                  style={{ color: "#93c5fd" }}
                                  title={entry.cwdBefore}
                                >
                                  <FolderOpen className="w-2.5 h-2.5 shrink-0 opacity-75" />
                                  <span className="truncate">{shortCwdLabel(entry.cwdBefore)}</span>
                                </span>
                              )}
                            </div>

                            <div className="flex items-center gap-1.5 shrink-0">
                              <span className="text-zinc-600 hidden sm:inline tabular-nums">
                                {formatShortTime(entry.startedAt)}
                              </span>
                              {entry.durationMs !== null && (
                                <span className="text-[10px] text-zinc-400 tabular-nums">
                                  {formatDurationMs(entry.durationMs)}
                                </span>
                              )}
                              {isRunning ? (
                                <span
                                  className="inline-flex items-center gap-1 px-1.5 py-0.25 rounded text-[9px]"
                                  style={{ backgroundColor: "rgba(251,191,36,0.16)", color: "#fbbf24" }}
                                >
                                  <Loader2 className="w-2.5 h-2.5 animate-spin" />
                                  <span>{L("идёт", "run")}</span>
                                </span>
                              ) : entry.status === "blocked" ? (
                                <span
                                  className="inline-flex items-center gap-0.5 px-1.5 py-0.25 rounded text-[9px]"
                                  style={{ backgroundColor: "rgba(244,63,94,0.18)", color: "#fb7185" }}
                                >
                                  <ShieldAlert className="w-2.5 h-2.5" />
                                  <span>126</span>
                                </span>
                              ) : isError ? (
                                <span
                                  className="inline-flex items-center gap-0.5 px-1.5 py-0.25 rounded text-[9px] tabular-nums"
                                  style={{ backgroundColor: "rgba(244,63,94,0.16)", color: "#fb7185" }}
                                >
                                  <XCircle className="w-2.5 h-2.5" />
                                  <span>exit {entry.exitCode ?? "err"}</span>
                                </span>
                              ) : (
                                <span
                                  className="inline-flex items-center gap-0.5 px-1.5 py-0.25 rounded text-[9px] tabular-nums"
                                  style={{ backgroundColor: "rgba(52,211,153,0.14)", color: "#34d399" }}
                                >
                                  <CheckCircle2 className="w-2.5 h-2.5" />
                                  <span>0</span>
                                </span>
                              )}
                              {!isRunning && selected.status !== "running" && (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation()
                                    handleRun(entry.command)
                                  }}
                                  className="opacity-55 group-hover:opacity-100 p-0.5 rounded hover:bg-white/[0.08] text-zinc-400 hover:text-zinc-100 transition cursor-pointer"
                                  title={L("Повторить команду", "Re-run command")}
                                >
                                  <RotateCcw className="w-2.5 h-2.5" />
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation()
                                  handleCopyCommand(entry)
                                }}
                                className="opacity-55 group-hover:opacity-100 p-0.5 rounded hover:bg-white/[0.08] text-zinc-400 hover:text-zinc-100 transition cursor-pointer"
                                title={L("Копировать команду и вывод", "Copy command and output")}
                              >
                                {copiedCmdIdx === entry.index ? (
                                  <Check className="w-2.5 h-2.5" style={{ color: "#34d399" }} />
                                ) : (
                                  <Copy className="w-2.5 h-2.5" />
                                )}
                              </button>
                            </div>
                          </div>

                          {/* Highlighted Shell Command Line */}
                          <div
                            className={`px-2.5 py-1.5 bg-[#0f1118] border-b border-white/[0.05] select-text flex items-start gap-1.5 ${
                              wrapLines
                                ? "whitespace-pre-wrap break-words [overflow-wrap:anywhere]"
                                : "whitespace-pre overflow-x-auto"
                            }`}
                          >
                            <span
                              style={{ color: accentColor }}
                              className="font-bold select-none shrink-0"
                            >
                              ❯
                            </span>
                            <span className="flex-1 min-w-0">{renderHighlightedCommand(entry.command)}</span>
                          </div>

                          {/* Terminal Output with full ANSI color fidelity */}
                          {isCollapsed ? (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation()
                                toggleCollapseCmd(entry.index)
                              }}
                              className="w-full px-2.5 py-1 text-left text-[10px] font-sans text-zinc-500 hover:text-zinc-300 hover:bg-white/[0.03] cursor-pointer transition"
                            >
                              {hasOutput
                                ? L(
                                    `Вывод свёрнут (${lineCount} стр.) — нажмите, чтобы развернуть`,
                                    `Output collapsed (${lineCount} lines) — click to expand`
                                  )
                                : L("(нет вывода)", "(no output)")}
                            </button>
                          ) : hasOutput ? (
                            <pre
                              style={{ background: "transparent", boxShadow: "none" }}
                              className={`px-2.5 py-2 m-0 border-0 text-[11.5px] leading-[1.52] font-mono text-zinc-200 select-text ${
                                wrapLines
                                  ? "whitespace-pre-wrap break-words [overflow-wrap:anywhere]"
                                  : "whitespace-pre overflow-x-auto"
                              }`}
                            >
                              {renderAnsiOutput(displayRaw)}
                            </pre>
                          ) : !isRunning ? (
                            <div className="px-2.5 py-1 text-[10px] text-zinc-600 italic select-none">
                              {L("(нет вывода)", "(no output)")}
                            </div>
                          ) : (
                            <div className="px-2.5 py-1.5 text-[10.5px] font-sans text-zinc-500 flex items-center gap-1.5 select-none">
                              <Loader2 className="w-3 h-3 animate-spin" style={{ color: "#fbbf24" }} />
                              <span>{L("Ожидание вывода...", "Waiting for output...")}</span>
                            </div>
                          )}
                        </div>
                      )
                    })
                  ) : searchQuery.trim() ? (
                    <div className="py-8 px-3 text-center text-xs font-sans text-zinc-500">
                      {L("Ничего не найдено по фильтру", "No commands match the filter")}{" "}
                      <span className="font-mono text-zinc-300">«{searchQuery.trim()}»</span>
                    </div>
                  ) : (
                    <pre
                      style={{ background: "transparent", boxShadow: "none" }}
                      className={`p-1 m-0 border-0 text-[11.5px] leading-[1.52] font-mono text-zinc-200 select-text ${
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
                    className="absolute bottom-2.5 right-3 z-10 inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-[#16171d]/95 hover:bg-[#20212a] border border-white/[0.16] text-[10px] font-sans font-medium text-zinc-200 shadow-lg shadow-black/70 cursor-pointer transition"
                    title={L("Прокрутить в конец терминала", "Scroll to bottom of terminal")}
                  >
                    <ArrowDown className="w-3 h-3" />
                    <span>{L("Вниз", "Bottom")}</span>
                  </button>
                )}
              </div>

              {/* Interactive Shell Input (Prompt + Up/Down history + live stdin while running + Ctrl+C) */}
              <form
                onSubmit={(e) => {
                  e.preventDefault()
                  handleRun()
                }}
                className="px-2.5 py-2 border-t border-white/[0.08] bg-[#090a11] flex items-center gap-1.5"
              >
                <span
                  style={{ color: selected.status === "running" ? "#fbbf24" : "#34d399" }}
                  className="font-mono text-xs font-bold select-none shrink-0"
                >
                  {selected.status === "running" ? "stdin›" : "❯"}
                </span>
                <input
                  ref={inputRef}
                  value={cmdInput}
                  onChange={(e) => {
                    setCmdInput(e.target.value)
                    setHistoryCursor(-1)
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "ArrowUp" && userHistory.length > 0 && selected.status !== "running") {
                      e.preventDefault()
                      const next =
                        historyCursor < 0
                          ? userHistory.length - 1
                          : Math.max(0, historyCursor - 1)
                      setHistoryCursor(next)
                      setCmdInput(userHistory[next] || "")
                    } else if (e.key === "ArrowDown" && historyCursor >= 0 && selected.status !== "running") {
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
                  placeholder={
                    selected.status === "running"
                      ? L("Отправить ввод (stdin) или Ctrl+C...", "Send stdin input or Ctrl+C...")
                      : L("Введите команду (↑↓ история)...", "Enter a command (↑↓ history)...")
                  }
                  className="flex-1 min-w-0 bg-transparent text-xs font-mono text-zinc-100 placeholder:text-zinc-600 focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={busy || !cmdInput.trim()}
                  className="p-1.5 rounded-md bg-white/[0.08] hover:bg-white/[0.15] text-zinc-200 disabled:opacity-40 cursor-pointer shrink-0 transition"
                  title={
                    selected.status === "running"
                      ? L("Отправить в stdin (Enter)", "Send to stdin (Enter)")
                      : L("Выполнить команду (Enter)", "Run command (Enter)")
                  }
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
          <div className="text-xs font-medium text-zinc-400">
            {L("Нет активных терминалов", "No active terminals")}
          </div>
        </div>
      )}
    </div>
  )
}
