import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import {
  AlertTriangle,
  AlignJustify,
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  Check,
  ChevronDown,
  ChevronRight,
  CloudDownload,
  Columns2,
  Copy,
  FileCode2,
  FolderGit2,
  GitBranch,
  GitCommitHorizontal,
  History,
  KeyRound,
  Loader2,
  Minus,
  Plus,
  RefreshCw,
  Send,
  Sparkles,
  Undo2,
  Unlink,
  X,
} from "lucide-react"
import type { EngineApiClient } from "../../api"
import { useI18n } from "../../i18n"
import { formatErrorMessage, toast } from "../../toast"
import type {
  GitCredentialRecord,
  SessionGitCommitEntry,
  SessionGitDiffResponse,
  SessionGitFileChange,
  SessionGitRepoSummary,
  SessionGitStatusDetail,
} from "../../types"
import { detectLang, tokenizeLine, type CodeLang } from "./CodeView"

export interface GitPanelProps {
  client: EngineApiClient
  sessionId: string | null
  refreshTick?: number
  onChanged?: () => void
  onOpenGitSettings?: () => void
}

type DiffViewMode = "unified" | "split"

type ParsedDiffLine =
  | { kind: "hunk"; header: string }
  | { kind: "context"; oldNo: number; newNo: number; text: string }
  | { kind: "del"; oldNo: number; text: string }
  | { kind: "add"; newNo: number; text: string }
  | { kind: "meta"; text: string }

type SplitDiffRow =
  | { kind: "hunk"; header: string }
  | { kind: "meta"; text: string }
  | {
      kind: "pair"
      left: { no: number; text: string; type: "context" | "del" } | null
      right: { no: number; text: string; type: "context" | "add" } | null
    }

const STATUS_BADGE_STYLES: Record<SessionGitFileChange["statusLabel"], string> = {
  M: "bg-amber-500/15 text-amber-300 border-amber-500/30",
  A: "bg-emerald-500/15 text-emerald-300 border-emerald-500/30",
  D: "bg-rose-500/15 text-rose-300 border-rose-500/30",
  R: "bg-cyan-500/15 text-cyan-300 border-cyan-500/30",
  "?": "bg-zinc-500/20 text-zinc-300 border-zinc-500/30",
  U: "bg-orange-500/15 text-orange-300 border-orange-500/30",
}

function formatMountLabel(mountPath: string): string {
  const clean = (mountPath || ".").trim()
  if (clean.startsWith("pc:")) {
    return clean.slice(3)
  }
  if (!clean || clean === "." || clean === "./" || clean === "/") return "/workspace"
  return `./${clean.replace(/^\.\/+/, "")}`
}

function splitFilePath(filePath: string): { dir: string; name: string } {
  const idx = filePath.lastIndexOf("/")
  if (idx < 0) return { dir: "", name: filePath }
  return { dir: filePath.slice(0, idx), name: filePath.slice(idx + 1) }
}

function resolveSectionBadge(
  file: SessionGitFileChange,
  section: "staged" | "unstaged"
): SessionGitFileChange["statusLabel"] {
  if (section === "staged") {
    const x = file.indexStatus
    if (x === "A") return "A"
    if (x === "D") return "D"
    if (x === "R") return "R"
    if (x === "U" || file.conflicted) return "U"
    if (x === "M") return "M"
    return file.statusLabel
  }
  if (file.untracked) return "?"
  if (file.conflicted) return "U"
  const y = file.worktreeStatus
  if (y === "D") return "D"
  if (y === "A") return "A"
  if (y === "R") return "R"
  if (y === "M") return "M"
  return file.statusLabel
}

function formatRelativeTime(iso: string, L: (ru: string, en: string) => string): string {
  const ts = Date.parse(iso)
  if (!Number.isFinite(ts)) return ""
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000))
  if (diffSec < 60) return L("только что", "just now")
  const mins = Math.floor(diffSec / 60)
  if (mins < 60) return L(`${mins} мин назад`, `${mins}m ago`)
  const hours = Math.floor(mins / 60)
  if (hours < 24) return L(`${hours} ч назад`, `${hours}h ago`)
  const days = Math.floor(hours / 24)
  if (days < 30) return L(`${days} дн назад`, `${days}d ago`)
  const d = new Date(ts)
  return d.toLocaleDateString(undefined, { month: "short", day: "numeric" })
}

function parseUnifiedDiff(raw: string): ParsedDiffLine[] {
  if (!raw) return []
  const lines = raw.replace(/\r\n/g, "\n").split("\n")
  // Drop a single trailing empty line produced by splitting text ending in \n
  if (lines.length > 0 && lines[lines.length - 1] === "") {
    lines.pop()
  }

  const out: ParsedDiffLine[] = []
  let inHunk = false
  let oldNo = 0
  let newNo = 0

  for (const line of lines) {
    if (line.startsWith("@@")) {
      const m = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line)
      if (m) {
        oldNo = Number(m[1]) || 0
        newNo = Number(m[2]) || 0
      }
      inHunk = true
      out.push({ kind: "hunk", header: line })
      continue
    }

    if (!inHunk) {
      if (
        line.startsWith("diff --git ") ||
        line.startsWith("index ") ||
        line.startsWith("--- ") ||
        line.startsWith("+++ ") ||
        line.startsWith("new file mode") ||
        line.startsWith("deleted file mode")
      ) {
        continue
      }
      if (line.trim()) {
        out.push({ kind: "meta", text: line })
      }
      continue
    }

    if (line.startsWith("\\ No newline")) {
      out.push({ kind: "meta", text: line })
    } else if (line.startsWith("+")) {
      out.push({ kind: "add", newNo: newNo++, text: line.slice(1) })
    } else if (line.startsWith("-")) {
      out.push({ kind: "del", oldNo: oldNo++, text: line.slice(1) })
    } else if (line.startsWith(" ")) {
      out.push({ kind: "context", oldNo: oldNo++, newNo: newNo++, text: line.slice(1) })
    } else if (line.startsWith("... (diff truncated)")) {
      out.push({ kind: "meta", text: line })
    } else {
      out.push({ kind: "context", oldNo: oldNo++, newNo: newNo++, text: line })
    }
  }

  return out
}

function buildSplitDiffRows(parsed: ParsedDiffLine[]): SplitDiffRow[] {
  const rows: SplitDiffRow[] = []
  let i = 0
  while (i < parsed.length) {
    const item = parsed[i]
    if (item.kind === "hunk") {
      rows.push({ kind: "hunk", header: item.header })
      i++
      continue
    }
    if (item.kind === "meta") {
      rows.push({ kind: "meta", text: item.text })
      i++
      continue
    }
    if (item.kind === "context") {
      rows.push({
        kind: "pair",
        left: { no: item.oldNo, text: item.text, type: "context" },
        right: { no: item.newNo, text: item.text, type: "context" },
      })
      i++
      continue
    }

    // Group contiguous deletions and additions for side-by-side alignment
    const dels: Array<{ no: number; text: string; type: "del" }> = []
    const adds: Array<{ no: number; text: string; type: "add" }> = []
    while (i < parsed.length && parsed[i].kind === "del") {
      const d = parsed[i] as Extract<ParsedDiffLine, { kind: "del" }>
      dels.push({ no: d.oldNo, text: d.text, type: "del" })
      i++
    }
    while (i < parsed.length && parsed[i].kind === "add") {
      const a = parsed[i] as Extract<ParsedDiffLine, { kind: "add" }>
      adds.push({ no: a.newNo, text: a.text, type: "add" })
      i++
    }
    const maxLen = Math.max(dels.length, adds.length)
    for (let k = 0; k < maxLen; k++) {
      rows.push({
        kind: "pair",
        left: dels[k] ?? null,
        right: adds[k] ?? null,
      })
    }
  }
  return rows
}

function SyntaxText({ text, lang }: { text: string; lang: CodeLang }) {
  const tokens = useMemo(() => tokenizeLine(text, lang), [text, lang])
  if (!text) return <span>&nbsp;</span>
  return (
    <>
      {tokens.map((tok, idx) => (
        <span key={idx} className={tok.c}>
          {tok.t}
        </span>
      ))}
    </>
  )
}

function StatusBadge({ label }: { label: SessionGitFileChange["statusLabel"] }) {
  return (
    <span
      className={`inline-flex items-center justify-center w-4 h-4 rounded border text-[9px] font-mono font-semibold shrink-0 ${STATUS_BADGE_STYLES[label]}`}
    >
      {label}
    </span>
  )
}

function DiffStatBadge({
  additions,
  deletions,
  isBinary,
  compact = false,
}: {
  additions?: number
  deletions?: number
  isBinary?: boolean
  compact?: boolean
}) {
  if (isBinary) {
    return (
      <span className="inline-flex items-center px-1 rounded bg-white/[0.05] text-[9px] font-mono text-zinc-400 shrink-0">
        BIN
      </span>
    )
  }
  const add = typeof additions === "number" ? additions : 0
  const del = typeof deletions === "number" ? deletions : 0
  if (add === 0 && del === 0) return null
  return (
    <span
      className={`inline-flex items-center gap-1 font-mono tabular-nums shrink-0 ${
        compact ? "text-[9.5px]" : "text-[10px]"
      }`}
    >
      {add > 0 && <span className="text-emerald-400">+{add}</span>}
      {del > 0 && <span className="text-rose-400">-{del}</span>}
    </span>
  )
}

export function GitPanel({
  client,
  sessionId,
  refreshTick,
  onChanged,
  onOpenGitSettings,
}: GitPanelProps) {
  const { L } = useI18n()

  const [repos, setRepos] = useState<SessionGitRepoSummary[]>([])
  const [selectedMount, setSelectedMount] = useState<string | null>(null)
  const [status, setStatus] = useState<SessionGitStatusDetail | null>(null)
  const [loadingRepos, setLoadingRepos] = useState(false)
  const [loadingStatus, setLoadingStatus] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // Credentials for Attach Repo form
  const [credentials, setCredentials] = useState<GitCredentialRecord[]>([])
  const [loadingCreds, setLoadingCreds] = useState(false)

  // Attach Repository inline form
  const [showAttachForm, setShowAttachForm] = useState(false)
  const [attachMode, setAttachMode] = useState<"https" | "local">("https")
  const [attachUrl, setAttachUrl] = useState("")
  const [attachLocalPath, setAttachLocalPath] = useState("")
  const [attachMountPath, setAttachMountPath] = useState("")
  const [attachBranch, setAttachBranch] = useState("")
  const [attachCredentialId, setAttachCredentialId] = useState("")
  const [attaching, setAttaching] = useState(false)

  // Detach confirmation state
  const [detachTarget, setDetachTarget] = useState<SessionGitRepoSummary | null>(null)
  const [detachDeleteFiles, setDetachDeleteFiles] = useState(false)
  const [detaching, setDetaching] = useState(false)

  // Branch switcher state
  const [branchMenuOpen, setBranchMenuOpen] = useState(false)
  const [branchFilter, setBranchFilter] = useState("")
  const [newBranchName, setNewBranchName] = useState("")
  const [switchingBranch, setSwitchingBranch] = useState(false)
  const branchMenuRef = useRef<HTMLDivElement>(null)

  // Sync & file operations state
  const [syncingAction, setSyncingAction] = useState<"fetch" | "pull" | "push" | "sync" | null>(null)
  const [busyFileKey, setBusyFileKey] = useState<string | null>(null)
  const [discardConfirmPath, setDiscardConfirmPath] = useState<string | null>(null)

  // Built-in Diff Viewer state
  const [selectedDiff, setSelectedDiff] = useState<{
    path: string
    staged: boolean
  } | null>(null)
  const [diffData, setDiffData] = useState<SessionGitDiffResponse | null>(null)
  const [loadingDiff, setLoadingDiff] = useState(false)
  const [diffError, setDiffError] = useState<string | null>(null)
  const [diffViewMode, setDiffViewMode] = useState<DiffViewMode>("unified")

  // Commit composer state
  const [commitMessage, setCommitMessage] = useState("")
  const [autoStageAll, setAutoStageAll] = useState(true)
  const [amendCommit, setAmendCommit] = useState(false)
  const [generatingMsg, setGeneratingMsg] = useState(false)
  const [committingMode, setCommittingMode] = useState<"commit" | "commit_push" | null>(null)

  // Recent commits collapsible
  const [commitsOpen, setCommitsOpen] = useState(false)
  const [copiedHash, setCopiedHash] = useState<string | null>(null)

  // Stale request guards
  const reposReqSeq = useRef(0)
  const statusReqSeq = useRef(0)
  const diffReqSeq = useRef(0)
  const ignoreEventsUntilRef = useRef(0)
  const selectedMountRef = useRef<string | null>(null)
  selectedMountRef.current = selectedMount

  const activeRepo = useMemo(
    () => repos.find((r) => r.mountPath === selectedMount) || repos[0] || null,
    [repos, selectedMount]
  )

  const effectiveRepo = status?.repo && activeRepo && status.repo.mountPath === activeRepo.mountPath
    ? status.repo
    : activeRepo

  const stagedFiles = useMemo(
    () => (status?.files || []).filter((f) => f.staged),
    [status?.files]
  )

  const unstagedFiles = useMemo(
    () =>
      (status?.files || []).filter(
        (f) => f.unstaged || f.untracked || (f.conflicted && !f.staged)
      ),
    [status?.files]
  )

  const totalChangedFiles = status?.files?.length ?? 0

  const diffTotals = useMemo(() => {
    if (status?.totals) return status.totals
    let stagedAdditions = 0
    let stagedDeletions = 0
    let unstagedAdditions = 0
    let unstagedDeletions = 0
    for (const f of status?.files || []) {
      if (f.staged) {
        stagedAdditions += f.stagedAdditions || 0
        stagedDeletions += f.stagedDeletions || 0
      }
      if (f.unstaged || f.untracked) {
        unstagedAdditions += f.unstagedAdditions || 0
        unstagedDeletions += f.unstagedDeletions || 0
      }
    }
    return {
      stagedAdditions,
      stagedDeletions,
      unstagedAdditions,
      unstagedDeletions,
      additions: stagedAdditions + unstagedAdditions,
      deletions: stagedDeletions + unstagedDeletions,
    }
  }, [status?.totals, status?.files])

  const loadCredentials = useCallback(async () => {
    setLoadingCreds(true)
    try {
      const res = await client.get<{ credentials?: GitCredentialRecord[] }>("/api/git/credentials")
      setCredentials((res.credentials || []).filter((c) => c.enabled !== false))
    } catch {
      // Optional on older servers
    } finally {
      setLoadingCreds(false)
    }
  }, [client])

  const loadStatus = useCallback(
    async (mountPath: string, opts?: { silent?: boolean }) => {
      if (!sessionId) return
      const seq = ++statusReqSeq.current
      if (!opts?.silent) setLoadingStatus(true)
      try {
        const detail = await client.get<SessionGitStatusDetail>(
          `/api/sessions/${sessionId}/git/status?repo=${encodeURIComponent(mountPath)}`
        )
        if (seq !== statusReqSeq.current) return
        setStatus(detail)
        setError(null)
        setRepos((prev) =>
          prev.map((r) => (r.mountPath === detail.repo.mountPath ? detail.repo : r))
        )
      } catch (err) {
        if (seq !== statusReqSeq.current) return
        setError(formatErrorMessage(err, L("Не удалось получить статус Git", "Failed to load Git status")))
      } finally {
        if (seq === statusReqSeq.current) setLoadingStatus(false)
      }
    },
    [client, sessionId, L]
  )

  const loadRepos = useCallback(
    async (opts?: { preferredMount?: string | null; silent?: boolean }) => {
      if (!sessionId) {
        setRepos([])
        selectedMountRef.current = null
        setSelectedMount(null)
        setStatus(null)
        return
      }
      const seq = ++reposReqSeq.current
      if (!opts?.silent) setLoadingRepos(true)
      try {
        const res = await client.get<{ repos: SessionGitRepoSummary[] }>(
          `/api/sessions/${sessionId}/git/repos`
        )
        if (seq !== reposReqSeq.current) return
        const list = Array.isArray(res.repos) ? res.repos : []
        setRepos(list)
        setError(null)

        const prevMount = selectedMountRef.current
        const candidate = opts?.preferredMount ?? prevMount
        const nextMount =
          candidate && list.some((r) => r.mountPath === candidate)
            ? candidate
            : (list[0]?.mountPath ?? null)

        if (nextMount !== prevMount) {
          selectedMountRef.current = nextMount
          setSelectedMount(nextMount)
          if (!nextMount) {
            setStatus(null)
          }
          // When nextMount changes to a non-null value, the selectedMount effect loads its status once.
        } else if (nextMount) {
          await loadStatus(nextMount, { silent: opts?.silent })
        } else {
          setStatus(null)
        }
      } catch (err) {
        if (seq !== reposReqSeq.current) return
        setError(formatErrorMessage(err, L("Не удалось загрузить репозитории", "Failed to load repositories")))
      } finally {
        if (seq === reposReqSeq.current) setLoadingRepos(false)
      }
    },
    [client, sessionId, loadStatus, L]
  )

  const loadDiff = useCallback(
    async (mountPath: string, filePath: string, staged: boolean) => {
      if (!sessionId) return
      const seq = ++diffReqSeq.current
      setLoadingDiff(true)
      setDiffError(null)
      try {
        const res = await client.get<SessionGitDiffResponse>(
          `/api/sessions/${sessionId}/git/diff?repo=${encodeURIComponent(mountPath)}&path=${encodeURIComponent(filePath)}&staged=${staged ? "1" : "0"}`
        )
        if (seq !== diffReqSeq.current) return
        setDiffData(res)
      } catch (err) {
        if (seq !== diffReqSeq.current) return
        setDiffData(null)
        setDiffError(formatErrorMessage(err, L("Не удалось загрузить diff", "Failed to load diff")))
      } finally {
        if (seq === diffReqSeq.current) setLoadingDiff(false)
      }
    },
    [client, sessionId, L]
  )

  // Reset state cleanly on session switch
  useEffect(() => {
    selectedMountRef.current = null
    setRepos([])
    setSelectedMount(null)
    setStatus(null)
    setError(null)
    setSelectedDiff(null)
    setDiffData(null)
    setDiffError(null)
    setShowAttachForm(false)
    setDetachTarget(null)
    setDiscardConfirmPath(null)
    setBranchMenuOpen(false)
    setCommitMessage("")
    setAmendCommit(false)
    if (sessionId) {
      loadRepos().catch(() => {})
      loadCredentials().catch(() => {})
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionId])

  // Refresh when external refreshTick increments
  useEffect(() => {
    if (!sessionId || refreshTick === undefined || refreshTick === 0) return
    loadRepos({ silent: true }).catch(() => {})
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refreshTick])

  // Refresh when switching selected repo
  useEffect(() => {
    if (!sessionId || !selectedMount) return
    setSelectedDiff(null)
    setDiffData(null)
    setDiffError(null)
    setDiscardConfirmPath(null)
    setBranchMenuOpen(false)
    setDetachTarget(null)
    loadStatus(selectedMount).catch(() => {})
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedMount])

  // Refresh credentials whenever Attach form opens
  useEffect(() => {
    if (showAttachForm) {
      loadCredentials().catch(() => {})
    }
  }, [showAttachForm, loadCredentials])

  // Live updates via Engine WS bus (`session.git`)
  useEffect(() => {
    if (!sessionId) return
    return client.subscribeEvents((ev) => {
      if (ev.type === "session.git" && ev.sessionId === sessionId) {
        if (Date.now() < ignoreEventsUntilRef.current) return
        loadRepos({ silent: true }).catch(() => {})
      }
    })
  }, [client, sessionId, loadRepos])

  // Close branch dropdown on outside click
  useEffect(() => {
    if (!branchMenuOpen) return
    const onDown = (e: MouseEvent) => {
      if (branchMenuRef.current && !branchMenuRef.current.contains(e.target as Node)) {
        setBranchMenuOpen(false)
      }
    }
    document.addEventListener("mousedown", onDown)
    return () => document.removeEventListener("mousedown", onDown)
  }, [branchMenuOpen])

  function applyStatusUpdate(nextStatus: SessionGitStatusDetail) {
    setStatus(nextStatus)
    setRepos((prev) =>
      prev.map((r) => (r.mountPath === nextStatus.repo.mountPath ? nextStatus.repo : r))
    )
    // Keep open diff in sync if file was modified/staged/unstaged/discarded
    if (selectedDiff) {
      const stillMatches = nextStatus.files.find((f) => f.path === selectedDiff.path)
      if (!stillMatches) {
        setSelectedDiff(null)
        setDiffData(null)
      } else if (selectedDiff.staged && !stillMatches.staged) {
        if (stillMatches.unstaged || stillMatches.untracked) {
          setSelectedDiff({ path: stillMatches.path, staged: false })
          loadDiff(nextStatus.repo.mountPath, stillMatches.path, false).catch(() => {})
        } else {
          setSelectedDiff(null)
          setDiffData(null)
        }
      } else if (!selectedDiff.staged && !stillMatches.unstaged && !stillMatches.untracked && stillMatches.staged) {
        setSelectedDiff({ path: stillMatches.path, staged: true })
        loadDiff(nextStatus.repo.mountPath, stillMatches.path, true).catch(() => {})
      } else {
        loadDiff(nextStatus.repo.mountPath, selectedDiff.path, selectedDiff.staged).catch(() => {})
      }
    }
    onChanged?.()
  }

  async function handleRefreshAll() {
    if (!sessionId) return
    await loadRepos()
    if (selectedDiff && activeRepo) {
      await loadDiff(activeRepo.mountPath, selectedDiff.path, selectedDiff.staged)
    }
  }

  async function handleAttachRepo(e: React.FormEvent) {
    e.preventDefault()
    if (!sessionId) return
    if (attachMode === "local") {
      const cleanLocal = attachLocalPath.trim()
      if (!cleanLocal) {
        toast.warning(L("Укажите путь к папке на ПК", "Enter local folder path"))
        return
      }
      setAttaching(true)
      ignoreEventsUntilRef.current = Date.now() + 2500
      try {
        const res = await client.post<{
          repo: SessionGitRepoSummary
          attachedRepos?: SessionGitRepoSummary[]
          repos: SessionGitRepoSummary[]
        }>(`/api/sessions/${sessionId}/git/repos`, {
          localPath: cleanLocal,
        })
        const nextRepos = Array.isArray(res.repos) ? res.repos : []
        const addedCount = Array.isArray(res.attachedRepos) ? res.attachedRepos.length : 1
        setRepos(nextRepos)
        const prevMount = selectedMountRef.current
        selectedMountRef.current = res.repo.mountPath
        setSelectedMount(res.repo.mountPath)
        setShowAttachForm(false)
        setAttachLocalPath("")
        toast.success(
          addedCount > 1
            ? L(`Подключено репозиториев: ${addedCount}`, `Attached ${addedCount} repositories`)
            : L(`Репозиторий «${res.repo.name}» подключён`, `Repository "${res.repo.name}" attached`)
        )
        if (prevMount === res.repo.mountPath) {
          await loadStatus(res.repo.mountPath)
        }
        onChanged?.()
      } catch (err) {
        toast.error(err, L("Не удалось подключить папку", "Failed to attach local folder"))
      } finally {
        setAttaching(false)
      }
      return
    }

    const urlList = attachUrl
      .split(/[\r\n,]+/)
      .map((u) => u.trim())
      .filter(Boolean)
    if (urlList.length === 0) {
      toast.warning(L("Введите HTTPS URL репозитория", "Enter repository HTTPS URL"))
      return
    }
    setAttaching(true)
    ignoreEventsUntilRef.current = Date.now() + 2500
    try {
      const res = await client.post<{
        repo: SessionGitRepoSummary
        attachedRepos?: SessionGitRepoSummary[]
        repos: SessionGitRepoSummary[]
      }>(`/api/sessions/${sessionId}/git/repos`, {
        ...(urlList.length > 1 ? { urls: urlList } : { url: urlList[0] }),
        mountPath: urlList.length === 1 ? attachMountPath.trim() || undefined : undefined,
        branch: attachBranch.trim() || undefined,
        credentialId: attachCredentialId || undefined,
      })
      const nextRepos = Array.isArray(res.repos) ? res.repos : []
      const addedCount = Array.isArray(res.attachedRepos) ? res.attachedRepos.length : 1
      setRepos(nextRepos)
      const prevMount = selectedMountRef.current
      selectedMountRef.current = res.repo.mountPath
      setSelectedMount(res.repo.mountPath)
      setShowAttachForm(false)
      setAttachUrl("")
      setAttachMountPath("")
      setAttachBranch("")
      setAttachCredentialId("")
      toast.success(
        addedCount > 1
          ? L(`Подключено репозиториев: ${addedCount}`, `Attached ${addedCount} repositories`)
          : L(`Репозиторий «${res.repo.name}» подключён`, `Repository "${res.repo.name}" attached`),
        { description: addedCount === 1 ? formatMountLabel(res.repo.mountPath) : undefined }
      )
      if (prevMount === res.repo.mountPath) {
        await loadStatus(res.repo.mountPath)
      }
      onChanged?.()
    } catch (err) {
      toast.error(err, L("Не удалось подключить репозиторий", "Failed to attach repository"))
    } finally {
      setAttaching(false)
    }
  }

  async function handleConfirmDetach() {
    if (!sessionId || !detachTarget) return
    setDetaching(true)
    ignoreEventsUntilRef.current = Date.now() + 2500
    try {
      const repoKey = detachTarget.attached ? detachTarget.id : detachTarget.mountPath
      const deleteFlag = detachTarget.mountPath !== "." && detachDeleteFiles ? "1" : "0"
      const res = await client.del<{ repos: SessionGitRepoSummary[] }>(
        `/api/sessions/${sessionId}/git/repos/${encodeURIComponent(repoKey)}?deleteFiles=${deleteFlag}`
      )
      const nextRepos = Array.isArray(res.repos) ? res.repos : []
      const removedName = detachTarget.name
      setRepos(nextRepos)
      setDetachTarget(null)
      setDetachDeleteFiles(false)
      setSelectedDiff(null)
      setDiffData(null)
      const nextMount = nextRepos[0]?.mountPath ?? null
      const prevMount = selectedMountRef.current
      selectedMountRef.current = nextMount
      setSelectedMount(nextMount)
      if (!nextMount) {
        setStatus(null)
      } else if (prevMount === nextMount) {
        await loadStatus(nextMount)
      }
      toast.success(
        L(`Репозиторий «${removedName}» отключён`, `Repository "${removedName}" detached`)
      )
      onChanged?.()
    } catch (err) {
      toast.error(err, L("Не удалось отключить репозиторий", "Failed to detach repository"))
    } finally {
      setDetaching(false)
    }
  }

  async function handleCheckout(branch: string, create = false) {
    if (!sessionId || !activeRepo) return
    const clean = branch.trim()
    if (!clean) return
    setSwitchingBranch(true)
    try {
      const nextStatus = await client.post<SessionGitStatusDetail>(
        `/api/sessions/${sessionId}/git/checkout`,
        { repo: activeRepo.mountPath, branch: clean, create }
      )
      applyStatusUpdate(nextStatus)
      setBranchMenuOpen(false)
      setNewBranchName("")
      setBranchFilter("")
      toast.success(
        create
          ? L(`Создана и открыта ветка ${clean}`, `Created and switched to ${clean}`)
          : L(`Переключено на ветку ${clean}`, `Switched to branch ${clean}`)
      )
    } catch (err) {
      toast.error(err, L("Ошибка переключения ветки", "Failed to switch branch"))
    } finally {
      setSwitchingBranch(false)
    }
  }

  async function handleSync(action: "fetch" | "pull" | "push" | "sync") {
    if (!sessionId || !activeRepo) return
    setSyncingAction(action)
    ignoreEventsUntilRef.current = Date.now() + 2500
    try {
      const res = await client.post<{ output: string; status: SessionGitStatusDetail }>(
        `/api/sessions/${sessionId}/git/sync`,
        { repo: activeRepo.mountPath, action }
      )
      applyStatusUpdate(res.status)
      const labels: Record<typeof action, string> = {
        fetch: L("Fetch выполнен", "Fetched from remote"),
        pull: L("Pull выполнен", "Pulled latest changes"),
        push: L("Push выполнен", "Pushed to remote"),
        sync: L("Синхронизация выполнена", "Synced with remote"),
      }
      const shortOut = (res.output || "").split("\n")[0]?.trim()
      toast.success(labels[action], shortOut ? { description: shortOut.slice(0, 140) } : undefined)
    } catch (err) {
      toast.error(err, L(`Ошибка Git ${action}`, `Git ${action} failed`))
    } finally {
      setSyncingAction(null)
    }
  }

  async function handleStage(opts: { paths?: string[]; all?: boolean }) {
    if (!sessionId || !activeRepo) return
    const key = opts.all ? "stage:all" : `stage:${opts.paths?.[0] || ""}`
    setBusyFileKey(key)
    try {
      const nextStatus = await client.post<SessionGitStatusDetail>(
        `/api/sessions/${sessionId}/git/stage`,
        { repo: activeRepo.mountPath, ...opts }
      )
      applyStatusUpdate(nextStatus)
    } catch (err) {
      toast.error(err, L("Не удалось добавить в индекс", "Failed to stage changes"))
    } finally {
      setBusyFileKey(null)
    }
  }

  async function handleUnstage(opts: { paths?: string[]; all?: boolean }) {
    if (!sessionId || !activeRepo) return
    const key = opts.all ? "unstage:all" : `unstage:${opts.paths?.[0] || ""}`
    setBusyFileKey(key)
    try {
      const nextStatus = await client.post<SessionGitStatusDetail>(
        `/api/sessions/${sessionId}/git/unstage`,
        { repo: activeRepo.mountPath, ...opts }
      )
      applyStatusUpdate(nextStatus)
    } catch (err) {
      toast.error(err, L("Не удалось снять с индекса", "Failed to unstage changes"))
    } finally {
      setBusyFileKey(null)
    }
  }

  async function handleDiscard(filePath: string) {
    if (!sessionId || !activeRepo) return
    setBusyFileKey(`discard:${filePath}`)
    try {
      const nextStatus = await client.post<SessionGitStatusDetail>(
        `/api/sessions/${sessionId}/git/discard`,
        { repo: activeRepo.mountPath, paths: [filePath] }
      )
      setDiscardConfirmPath(null)
      applyStatusUpdate(nextStatus)
      toast.info(L(`Изменения отменены: ${filePath}`, `Discarded changes: ${filePath}`))
    } catch (err) {
      toast.error(err, L("Не удалось отменить изменения", "Failed to discard changes"))
    } finally {
      setBusyFileKey(null)
    }
  }

  async function handleGenerateCommitMessage() {
    if (!sessionId || !activeRepo) return
    setGeneratingMsg(true)
    try {
      const res = await client.post<{ message: string; source?: string }>(
        `/api/sessions/${sessionId}/git/generate-commit-message`,
        { repo: activeRepo.mountPath }
      )
      if (res.message) {
        setCommitMessage(res.message)
        toast.success(
          res.source === "llm"
            ? L("Сообщение коммита сгенерировано ИИ", "AI commit message generated")
            : L("Сообщение коммита сформировано", "Commit message drafted")
        )
      }
    } catch (err) {
      toast.error(err, L("Не удалось сгенерировать сообщение", "Failed to generate commit message"))
    } finally {
      setGeneratingMsg(false)
    }
  }

  async function handleCommit(andPush: boolean) {
    if (!sessionId || !activeRepo) return
    const msg = commitMessage.trim()
    if (!msg) {
      toast.warning(L("Введите сообщение коммита", "Enter a commit message"))
      return
    }
    const shouldStageAll = stagedFiles.length === 0 && autoStageAll
    if (!amendCommit && stagedFiles.length === 0 && !shouldStageAll) {
      toast.warning(
        L(
          "Нет файлов в индексе (Staged). Добавьте файлы или включите авто-индексацию.",
          "No staged files. Stage files or enable auto-stage all."
        )
      )
      return
    }
    setCommittingMode(andPush ? "commit_push" : "commit")
    ignoreEventsUntilRef.current = Date.now() + 3000
    try {
      const commitRes = await client.post<{ hash: string; status: SessionGitStatusDetail }>(
        `/api/sessions/${sessionId}/git/commit`,
        {
          repo: activeRepo.mountPath,
          message: msg,
          stageAll: shouldStageAll,
          amend: amendCommit,
        }
      )
      setCommitMessage("")
      setAmendCommit(false)
      applyStatusUpdate(commitRes.status)

      if (andPush) {
        try {
          const pushRes = await client.post<{ output: string; status: SessionGitStatusDetail }>(
            `/api/sessions/${sessionId}/git/sync`,
            { repo: activeRepo.mountPath, action: "push" }
          )
          applyStatusUpdate(pushRes.status)
          toast.success(
            L(
              `Коммит ${commitRes.hash} создан и отправлен (Push)`,
              `Committed ${commitRes.hash} & pushed`
            )
          )
        } catch (pushErr) {
          toast.warning(
            L(
              `Коммит ${commitRes.hash} создан, но Push не удался`,
              `Committed ${commitRes.hash}, but push failed`
            ),
            { description: formatErrorMessage(pushErr) }
          )
        }
      } else {
        toast.success(L(`Коммит ${commitRes.hash} создан`, `Committed ${commitRes.hash}`))
      }
    } catch (err) {
      toast.error(err, L("Не удалось создать коммит", "Commit failed"))
    } finally {
      setCommittingMode(null)
    }
  }

  function openFileDiff(filePath: string, staged: boolean) {
    if (!activeRepo) return
    setSelectedDiff({ path: filePath, staged })
    loadDiff(activeRepo.mountPath, filePath, staged).catch(() => {})
  }

  function handleCopyHash(commit: SessionGitCommitEntry) {
    navigator.clipboard?.writeText(commit.hash).catch(() => {})
    setCopiedHash(commit.hash)
    toast.info(L(`Хэш ${commit.shortHash} скопирован`, `Copied hash ${commit.shortHash}`))
    setTimeout(() => {
      setCopiedHash((cur) => (cur === commit.hash ? null : cur))
    }, 1500)
  }

  // Diff derived data
  const diffLang = useMemo(() => detectLang(selectedDiff?.path), [selectedDiff?.path])
  const parsedDiffLines = useMemo(
    () => (diffData && !diffData.isBinary ? parseUnifiedDiff(diffData.diff) : []),
    [diffData]
  )
  const splitDiffRows = useMemo(
    () => (diffViewMode === "split" ? buildSplitDiffRows(parsedDiffLines) : []),
    [diffViewMode, parsedDiffLines]
  )

  const selectedDiffFileRecord = useMemo(() => {
    if (!selectedDiff || !status) return null
    return status.files.find((f) => f.path === selectedDiff.path) || null
  }, [selectedDiff, status])

  const filteredBranches = useMemo(() => {
    const all = status?.branches || []
    const q = branchFilter.trim().toLowerCase()
    if (!q) return all
    return all.filter((b) => b.toLowerCase().includes(q))
  }, [status?.branches, branchFilter])

  const commitButtonDisabled =
    Boolean(committingMode) ||
    !commitMessage.trim() ||
    (!amendCommit && stagedFiles.length === 0 && (!autoStageAll || totalChangedFiles === 0))

  // Reusable Attach Repository form (supports 1 or multiple HTTPS URLs OR local PC folder)
  function renderAttachForm(opts?: { embeddedInEmpty?: boolean }) {
    const parsedUrlCount = attachUrl
      .split(/[\r\n,]+/)
      .map((u) => u.trim())
      .filter(Boolean).length

    return (
      <form
        onSubmit={handleAttachRepo}
        className={`flex flex-col gap-2.5 ${
          opts?.embeddedInEmpty
            ? "text-left"
            : "p-2.5 border-b border-white/[0.08] bg-[#111115] lg-accordion-reveal"
        }`}
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 min-w-0">
            <FolderGit2 className="w-3.5 h-3.5 text-zinc-300 shrink-0" />
            <span className="text-xs font-semibold text-zinc-100 truncate">
              {L("Git-репозитории", "Git Repositories")}
            </span>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            {onOpenGitSettings && attachMode === "https" && (
              <button
                type="button"
                onClick={onOpenGitSettings}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.09] text-[10px] text-zinc-300 hover:text-white cursor-pointer transition"
                title={L("Токены Git Auth", "Git Auth tokens")}
              >
                <KeyRound className="w-2.5 h-2.5" />
                <span>{L("Токены", "Tokens")}</span>
              </button>
            )}
            {!opts?.embeddedInEmpty && (
              <button
                type="button"
                onClick={() => setShowAttachForm(false)}
                className="p-0.5 rounded text-zinc-500 hover:text-zinc-200 hover:bg-white/[0.06] cursor-pointer"
                title={L("Закрыть", "Close")}
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>

        {/* Source mode switcher: HTTPS URLs vs Local PC folder */}
        <div className="grid grid-cols-2 gap-1 p-0.5 rounded-lg bg-[#070709] border border-white/[0.08]">
          <button
            type="button"
            onClick={() => setAttachMode("https")}
            className={`px-2 py-1 rounded-md text-[10.5px] font-medium transition cursor-pointer ${
              attachMode === "https"
                ? "bg-[#222228] text-white border border-white/[0.14]"
                : "text-zinc-400 hover:text-zinc-200 border border-transparent"
            }`}
          >
            HTTPS
          </button>
          <button
            type="button"
            onClick={() => setAttachMode("local")}
            className={`px-2 py-1 rounded-md text-[10.5px] font-medium transition cursor-pointer ${
              attachMode === "local"
                ? "bg-[#222228] text-white border border-white/[0.14]"
                : "text-zinc-400 hover:text-zinc-200 border border-transparent"
            }`}
          >
            {L("Папка на ПК", "Local PC folder")}
          </button>
        </div>

        {attachMode === "local" ? (
          <div className="flex flex-col gap-1">
            <label className="text-[10px] font-medium text-zinc-400">
              {L("Путь к репозиторию или общей папке с проектами", "Repository or parent folder path")}
            </label>
            <input
              type="text"
              required
              value={attachLocalPath}
              onChange={(e) => setAttachLocalPath(e.target.value)}
              spellCheck={false}
              placeholder="/Users/user/Projects/my-app"
              className="w-full rounded-lg bg-[#070709] border border-white/[0.1] px-2.5 py-1.5 text-[11px] font-mono text-zinc-100 placeholder:text-zinc-600 focus:outline-none focus:border-white/[0.25]"
            />
          </div>
        ) : (
          <>
            {/* Repository URL(s) — supports 1 or multiple URLs (one per line) */}
            <div className="flex flex-col gap-1">
              <div className="flex items-center justify-between gap-2">
                <label className="text-[10px] font-medium text-zinc-400">
                  {L("HTTPS URL (1 или несколько построчно)", "HTTPS URL(s), one per line")}
                </label>
                {parsedUrlCount > 1 && (
                  <span className="text-[10px] font-mono text-zinc-400">{parsedUrlCount}</span>
                )}
              </div>
              <textarea
                rows={parsedUrlCount > 1 ? Math.min(4, parsedUrlCount + 1) : 2}
                required
                value={attachUrl}
                onChange={(e) => setAttachUrl(e.target.value)}
                spellCheck={false}
                placeholder={"https://github.com/owner/repo.git"}
                className="w-full resize-none rounded-lg bg-[#070709] border border-white/[0.1] px-2.5 py-1.5 text-[11px] font-mono text-zinc-100 placeholder:text-zinc-600 focus:outline-none focus:border-white/[0.25]"
              />
            </div>

            {/* Mount path & Branch row */}
            <div className="grid grid-cols-2 gap-1.5">
              <div className="flex flex-col gap-1 min-w-0">
                <label className="text-[10px] font-medium text-zinc-400 truncate">
                  {L("Папка", "Folder")}
                </label>
                <input
                  type="text"
                  disabled={parsedUrlCount > 1}
                  value={attachMountPath}
                  onChange={(e) => setAttachMountPath(e.target.value)}
                  spellCheck={false}
                  placeholder={L("Авто", "Auto")}
                  className="w-full rounded-lg bg-[#070709] border border-white/[0.1] px-2 py-1 text-[11px] font-mono text-zinc-100 placeholder:text-zinc-600 focus:outline-none focus:border-white/[0.25] disabled:opacity-40"
                />
              </div>
              <div className="flex flex-col gap-1 min-w-0">
                <label className="text-[10px] font-medium text-zinc-400 truncate">
                  {L("Ветка", "Branch")}
                </label>
                <input
                  type="text"
                  value={attachBranch}
                  onChange={(e) => setAttachBranch(e.target.value)}
                  spellCheck={false}
                  placeholder={L("По умолчанию", "Default")}
                  className="w-full rounded-lg bg-[#070709] border border-white/[0.1] px-2 py-1 text-[11px] font-mono text-zinc-100 placeholder:text-zinc-600 focus:outline-none focus:border-white/[0.25]"
                />
              </div>
            </div>

            {/* Credential selector */}
            <div className="flex flex-col gap-1">
              <div className="flex items-center justify-between">
                <label className="text-[10px] font-medium text-zinc-400">
                  {L("Учётная запись Git", "Git Credential")}
                </label>
                {loadingCreds && <Loader2 className="w-3 h-3 text-zinc-500 animate-spin" />}
              </div>
              <select
                value={attachCredentialId}
                onChange={(e) => setAttachCredentialId(e.target.value)}
                className="w-full rounded-lg bg-[#070709] border border-white/[0.1] px-2 py-1.5 text-[11px] text-zinc-200 focus:outline-none focus:border-white/[0.25] cursor-pointer"
              >
                <option value="">{L("Авто по хосту", "Auto by host")}</option>
                {credentials.map((cred) => (
                  <option key={cred.id} value={cred.id}>
                    {cred.label || cred.host} ({cred.host}
                    {cred.username ? ` · ${cred.username}` : ""})
                  </option>
                ))}
              </select>
            </div>
          </>
        )}

        {/* Submit */}
        <div className="flex items-center gap-1.5 pt-0.5">
          <button
            type="submit"
            disabled={
              attaching ||
              (attachMode === "local" ? !attachLocalPath.trim() : parsedUrlCount === 0)
            }
            className="flex-1 inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[#24242b] hover:bg-[#303039] border border-white/[0.18] disabled:opacity-45 text-[11px] font-semibold text-white transition cursor-pointer"
          >
            {attaching ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                <span>
                  {attachMode === "local"
                    ? L("Сканирование...", "Scanning...")
                    : L("Клонирование...", "Cloning...")}
                </span>
              </>
            ) : (
              <>
                <Plus className="w-3.5 h-3.5" />
                <span>
                  {attachMode === "local"
                    ? L("Подключить", "Attach")
                    : parsedUrlCount > 1
                      ? L(`Клонировать (${parsedUrlCount})`, `Clone (${parsedUrlCount})`)
                      : L("Подключить", "Clone & Attach")}
                </span>
              </>
            )}
          </button>
          {!opts?.embeddedInEmpty && (
            <button
              type="button"
              disabled={attaching}
              onClick={() => setShowAttachForm(false)}
              className="px-2.5 py-1.5 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] text-[11px] text-zinc-300 transition cursor-pointer"
            >
              {L("Отмена", "Cancel")}
            </button>
          )}
        </div>
      </form>
    )
  }

  // No active session
  if (!sessionId) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center p-6 text-center bg-[#0b0b0e] text-zinc-500 gap-2">
        <GitBranch className="w-7 h-7 text-zinc-600" />
        <div className="text-xs">
          {L("Выберите сессию", "Select a session")}
        </div>
      </div>
    )
  }

  // Initial loading
  if (loadingRepos && repos.length === 0) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center p-6 bg-[#0b0b0e] text-zinc-400 gap-2">
        <Loader2 className="w-5 h-5 text-zinc-300 animate-spin" />
        <div className="text-[11px]">{L("Поиск репозиториев...", "Scanning repositories...")}</div>
      </div>
    )
  }

  // Empty state (no repositories attached or discovered yet)
  if (repos.length === 0) {
    return (
      <div className="flex-1 overflow-y-auto p-3 bg-[#0b0b0e] flex flex-col justify-start">
        <div className="rounded-xl border border-white/[0.09] bg-[#141418] p-3.5 shadow-lg">
          {error && (
            <div className="mb-2.5 px-2.5 py-1.5 rounded-md bg-rose-500/10 border border-rose-500/25 text-[11px] text-rose-300 flex items-center gap-1.5">
              <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
              <span className="break-words">{error}</span>
            </div>
          )}

          {renderAttachForm({ embeddedInEmpty: true })}
        </div>
      </div>
    )
  }

  return (
    <div className="flex-1 min-h-0 flex flex-col bg-[#0b0b0e] overflow-hidden">
      {/* 1. Multi-Repo Header Bar */}
      <div className="px-2 py-1.5 border-b border-white/[0.08] bg-[#111115] flex flex-col gap-1.5 shrink-0">
        <div className="flex items-center gap-1 min-w-0">
          {/* Repo Pills / Selector */}
          <div className="flex-1 min-w-0 flex items-center gap-1 overflow-x-auto no-scrollbar">
            {repos.map((r) => {
              const isSelected = activeRepo?.mountPath === r.mountPath
              return (
                <button
                  key={`${r.id}:${r.mountPath}`}
                  type="button"
                  onClick={() => setSelectedMount(r.mountPath)}
                  title={`${r.name} · ${r.branch || "HEAD"} · ${formatMountLabel(r.mountPath)}`}
                  className={`inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-medium transition cursor-pointer shrink-0 max-w-[200px] border ${
                    isSelected
                      ? "bg-[#24242b] text-white border-white/[0.2]"
                      : "bg-white/[0.03] text-zinc-400 hover:text-zinc-200 hover:bg-white/[0.06] border-white/[0.07]"
                  }`}
                >
                  <FolderGit2
                    className={`w-3 h-3 shrink-0 ${isSelected ? "text-zinc-100" : "text-zinc-500"}`}
                  />
                  <span className="truncate">{r.name}</span>
                  {r.target === "pc" && (
                    <span className="px-1 rounded bg-white/[0.07] text-[8.5px] font-mono text-zinc-300 shrink-0">
                      PC
                    </span>
                  )}
                  {r.branch && (
                    <span
                      className={`text-[9.5px] font-mono truncate max-w-[68px] ${
                        isSelected ? "text-zinc-300" : "text-zinc-500"
                      }`}
                    >
                      :{r.branch}
                    </span>
                  )}
                  {r.dirtyCount > 0 && (
                    <span className="px-1 rounded bg-amber-500/20 text-amber-300 text-[9px] font-mono tabular-nums shrink-0">
                      {r.dirtyCount}
                    </span>
                  )}
                </button>
              )
            })}
          </div>

          {/* Attach + Repo button */}
          <button
            type="button"
            onClick={() => {
              setShowAttachForm((v) => !v)
              setDetachTarget(null)
            }}
            className={`p-1.5 rounded-md border transition cursor-pointer shrink-0 ${
              showAttachForm
                ? "bg-[#24242b] border-white/[0.2] text-white"
                : "bg-white/[0.03] border-white/[0.07] text-zinc-300 hover:text-white hover:bg-white/[0.08]"
            }`}
            title={L("Подключить ещё репозиторий", "Attach another repository")}
          >
            <Plus className="w-3.5 h-3.5" />
          </button>

          {/* Detach active repo button */}
          {effectiveRepo && (
            <button
              type="button"
              onClick={() => {
                setDetachTarget((cur) =>
                  cur?.mountPath === effectiveRepo.mountPath ? null : effectiveRepo
                )
                setDetachDeleteFiles(false)
                setShowAttachForm(false)
              }}
              className={`p-1.5 rounded-md border transition cursor-pointer shrink-0 ${
                detachTarget
                  ? "bg-rose-500/20 border-rose-500/40 text-rose-300"
                  : "bg-white/[0.03] border-white/[0.07] text-zinc-500 hover:text-rose-300 hover:bg-white/[0.06]"
              }`}
              title={L("Отключить этот репозиторий", "Detach this repository")}
            >
              <Unlink className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        {/* Active repo mount path + remote subtitle */}
        {effectiveRepo && (
          <div className="flex items-center justify-between gap-2 px-0.5 text-[10px] text-zinc-500 font-mono">
            <span className="truncate" title={effectiveRepo.url || formatMountLabel(effectiveRepo.mountPath)}>
              {formatMountLabel(effectiveRepo.mountPath)}
              {effectiveRepo.url ? ` · ${effectiveRepo.url.replace(/^https?:\/\//i, "")}` : ""}
            </span>
            {onOpenGitSettings && (
              <button
                type="button"
                onClick={onOpenGitSettings}
                className="inline-flex items-center gap-1 text-[10px] font-sans text-zinc-500 hover:text-violet-300 shrink-0 cursor-pointer transition"
                title={L("Настройки серверного Git Auth", "Server-side Git Auth settings")}
              >
                <KeyRound className="w-2.5 h-2.5" />
                <span>Auth</span>
              </button>
            )}
          </div>
        )}
      </div>

      {/* Expandable Inline Attach Repository Form */}
      {showAttachForm && renderAttachForm()}

      {/* Inline Detach Confirmation Bar */}
      {detachTarget && (
        <div className="p-2.5 border-b border-rose-500/25 bg-rose-500/[0.07] flex flex-col gap-2 shrink-0 lg-accordion-reveal">
          <div className="text-[11px] text-rose-200 leading-snug">
            {L(
              `Отключить репозиторий «${detachTarget.name}» (${formatMountLabel(detachTarget.mountPath)}) от сессии?`,
              `Detach repository "${detachTarget.name}" (${formatMountLabel(detachTarget.mountPath)}) from this session?`
            )}
          </div>
          {detachTarget.mountPath !== "." && detachTarget.target !== "pc" && (
            <label className="inline-flex items-center gap-1.5 text-[10.5px] text-zinc-300 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={detachDeleteFiles}
                onChange={(e) => setDetachDeleteFiles(e.target.checked)}
                className="accent-rose-500 rounded cursor-pointer"
              />
              <span>
                {L(
                  "Также удалить файлы папки из песочницы",
                  "Also delete repository files from sandbox"
                )}
              </span>
            </label>
          )}
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={detaching}
              onClick={handleConfirmDetach}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-rose-600 hover:bg-rose-500 disabled:opacity-50 text-[11px] font-semibold text-white cursor-pointer transition"
            >
              {detaching && <Loader2 className="w-3 h-3 animate-spin" />}
              <span>{L("Отключить", "Detach")}</span>
            </button>
            <button
              type="button"
              disabled={detaching}
              onClick={() => {
                setDetachTarget(null)
                setDetachDeleteFiles(false)
              }}
              className="px-2 py-1 rounded-md bg-white/[0.06] hover:bg-white/[0.12] text-[11px] text-zinc-300 cursor-pointer transition"
            >
              {L("Отмена", "Cancel")}
            </button>
          </div>
        </div>
      )}

      {/* 2. Branch & Sync Toolbar */}
      {effectiveRepo && (
        <div className="px-2 py-1.5 border-b border-white/[0.07] bg-[#0e101a] flex flex-wrap items-center justify-between gap-1.5 shrink-0">
          {/* Branch Switcher + Ahead/Behind */}
          <div className="relative flex items-center gap-1.5 min-w-0 flex-1" ref={branchMenuRef}>
            <button
              type="button"
              disabled={!effectiveRepo.existsOnDisk || switchingBranch}
              onClick={() => setBranchMenuOpen((o) => !o)}
              className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-[#090a10] border border-white/[0.08] hover:border-violet-500/40 text-[11px] text-zinc-200 max-w-full min-w-0 transition cursor-pointer disabled:opacity-45"
              title={
                effectiveRepo.detached
                  ? L("Отсоединённый HEAD (переключить ветку)", "Detached HEAD (switch branch)")
                  : L("Переключить или создать ветку", "Switch or create branch")
              }
            >
              {switchingBranch ? (
                <Loader2 className="w-3 h-3 text-violet-400 animate-spin shrink-0" />
              ) : (
                <GitBranch className="w-3 h-3 text-violet-400 shrink-0" />
              )}
              <span className="font-mono truncate">
                {effectiveRepo.detached
                  ? `${effectiveRepo.lastCommitHash || "HEAD"} (detached)`
                  : effectiveRepo.branch || "main"}
              </span>
              <ChevronDown className="w-3 h-3 text-zinc-500 shrink-0" />
            </button>

            {/* Ahead / Behind indicators */}
            {(effectiveRepo.ahead > 0 || effectiveRepo.behind > 0) && (
              <div className="inline-flex items-center gap-1 text-[10px] font-mono tabular-nums shrink-0">
                {effectiveRepo.ahead > 0 && (
                  <span
                    className="px-1 py-0.5 rounded bg-emerald-500/15 text-emerald-300 border border-emerald-500/25"
                    title={L(
                      `Локальных коммитов к отправке: ${effectiveRepo.ahead}`,
                      `${effectiveRepo.ahead} commit(s) ahead of remote`
                    )}
                  >
                    ↑{effectiveRepo.ahead}
                  </span>
                )}
                {effectiveRepo.behind > 0 && (
                  <span
                    className="px-1 py-0.5 rounded bg-amber-500/15 text-amber-300 border border-amber-500/25"
                    title={L(
                      `Коммитов для получения: ${effectiveRepo.behind}`,
                      `${effectiveRepo.behind} commit(s) behind remote`
                    )}
                  >
                    ↓{effectiveRepo.behind}
                  </span>
                )}
              </div>
            )}

            {(diffTotals.additions > 0 || diffTotals.deletions > 0) && (
              <span
                className="px-1.5 py-0.5 rounded bg-white/[0.04] border border-white/[0.07] inline-flex items-center shrink-0"
                title={L(
                  `Всего изменений: +${diffTotals.additions} / -${diffTotals.deletions}`,
                  `Total diff: +${diffTotals.additions} / -${diffTotals.deletions}`
                )}
              >
                <DiffStatBadge
                  additions={diffTotals.additions}
                  deletions={diffTotals.deletions}
                  compact
                />
              </span>
            )}

            {/* Branch Dropdown Popover */}
            {branchMenuOpen && (
              <div className="absolute left-0 top-full mt-1 z-30 w-60 rounded-lg border border-white/[0.12] bg-[#141418] shadow-2xl overflow-hidden">
                {(status?.branches.length ?? 0) > 5 && (
                  <div className="p-1.5 border-b border-white/[0.06]">
                    <input
                      type="text"
                      value={branchFilter}
                      onChange={(e) => setBranchFilter(e.target.value)}
                      placeholder={L("Фильтр веток...", "Filter branches...")}
                      spellCheck={false}
                      className="w-full rounded bg-[#090a10] border border-white/[0.08] px-2 py-1 text-[11px] font-mono text-zinc-200 placeholder:text-zinc-600 focus:outline-none focus:border-violet-500/50"
                    />
                  </div>
                )}

                <div className="max-h-40 overflow-y-auto py-1">
                  {filteredBranches.length === 0 ? (
                    <div className="px-2.5 py-2 text-[11px] text-zinc-500">
                      {L("Ветки не найдены", "No branches found")}
                    </div>
                  ) : (
                    filteredBranches.map((br) => {
                      const isCurrent = !effectiveRepo.detached && effectiveRepo.branch === br
                      return (
                        <button
                          key={br}
                          type="button"
                          disabled={switchingBranch}
                          onClick={() => {
                            if (isCurrent) {
                              setBranchMenuOpen(false)
                              return
                            }
                            handleCheckout(br, false).catch(() => {})
                          }}
                          className={`w-full flex items-center gap-1.5 px-2.5 py-1.5 text-left text-[11px] font-mono transition cursor-pointer ${
                            isCurrent
                              ? "bg-violet-500/15 text-violet-200"
                              : "text-zinc-300 hover:bg-white/[0.06]"
                          }`}
                        >
                          <Check
                            className={`w-3 h-3 shrink-0 ${
                              isCurrent ? "text-violet-400 opacity-100" : "opacity-0"
                            }`}
                          />
                          <span className="truncate">{br}</span>
                        </button>
                      )
                    })
                  )}
                </div>

                {/* Inline New Branch Creator */}
                <form
                  onSubmit={(e) => {
                    e.preventDefault()
                    handleCheckout(newBranchName, true).catch(() => {})
                  }}
                  className="p-1.5 border-t border-white/[0.08] bg-[#0b0c14] flex items-center gap-1"
                >
                  <input
                    type="text"
                    value={newBranchName}
                    onChange={(e) => setNewBranchName(e.target.value)}
                    spellCheck={false}
                    placeholder={L("Новая ветка...", "New branch...")}
                    className="flex-1 min-w-0 rounded bg-[#090a10] border border-white/[0.08] px-2 py-1 text-[11px] font-mono text-zinc-200 placeholder:text-zinc-600 focus:outline-none focus:border-violet-500/50"
                  />
                  <button
                    type="submit"
                    disabled={switchingBranch || !newBranchName.trim()}
                    className="inline-flex items-center gap-0.5 px-2 py-1 rounded bg-violet-600 hover:bg-violet-500 disabled:opacity-40 text-[10px] font-semibold text-white cursor-pointer shrink-0 transition"
                    title={L("Создать ветку", "Create branch")}
                  >
                    <Plus className="w-3 h-3" />
                  </button>
                </form>
              </div>
            )}
          </div>

          {/* Crisp Action Buttons: Fetch, Pull, Push, Refresh */}
          <div className="flex items-center gap-0.5 shrink-0">
            <button
              type="button"
              disabled={!status?.hasRemote || Boolean(syncingAction) || !effectiveRepo.existsOnDisk}
              onClick={() => handleSync("fetch")}
              className="inline-flex items-center gap-1 px-1.5 py-1 rounded-md text-[10.5px] text-zinc-300 hover:text-white hover:bg-white/[0.07] disabled:opacity-35 transition cursor-pointer"
              title={
                status?.hasRemote
                  ? L("Fetch (получить ссылки с сервера)", "Fetch from remote")
                  : L("Удалённый репозиторий (origin) не настроен", "No remote (origin) configured")
              }
            >
              {syncingAction === "fetch" ? (
                <Loader2 className="w-3 h-3 animate-spin text-violet-300" />
              ) : (
                <CloudDownload className="w-3 h-3 text-sky-400" />
              )}
              <span className="hidden sm:inline">Fetch</span>
            </button>

            <button
              type="button"
              disabled={!status?.hasRemote || Boolean(syncingAction) || !effectiveRepo.existsOnDisk}
              onClick={() => handleSync("pull")}
              className="inline-flex items-center gap-1 px-1.5 py-1 rounded-md text-[10.5px] text-zinc-300 hover:text-white hover:bg-white/[0.07] disabled:opacity-35 transition cursor-pointer"
              title={
                status?.hasRemote
                  ? L("Pull (получить и перебазировать изменения)", "Pull latest changes")
                  : L("Удалённый репозиторий (origin) не настроен", "No remote (origin) configured")
              }
            >
              {syncingAction === "pull" ? (
                <Loader2 className="w-3 h-3 animate-spin text-amber-300" />
              ) : (
                <ArrowDown className="w-3 h-3 text-amber-400" />
              )}
              <span className="hidden sm:inline">Pull</span>
            </button>

            <button
              type="button"
              disabled={!status?.hasRemote || Boolean(syncingAction) || !effectiveRepo.existsOnDisk}
              onClick={() => handleSync("push")}
              className="inline-flex items-center gap-1 px-1.5 py-1 rounded-md text-[10.5px] text-zinc-300 hover:text-white hover:bg-white/[0.07] disabled:opacity-35 transition cursor-pointer"
              title={
                status?.hasRemote
                  ? L("Push (отправить коммиты на сервер)", "Push commits to remote")
                  : L("Удалённый репозиторий (origin) не настроен", "No remote (origin) configured")
              }
            >
              {syncingAction === "push" ? (
                <Loader2 className="w-3 h-3 animate-spin text-emerald-300" />
              ) : (
                <ArrowUp className="w-3 h-3 text-emerald-400" />
              )}
              <span className="hidden sm:inline">Push</span>
            </button>

            <button
              type="button"
              disabled={loadingStatus || loadingRepos}
              onClick={() => handleRefreshAll()}
              className="p-1.5 rounded-md text-zinc-400 hover:text-white hover:bg-white/[0.07] disabled:opacity-40 transition cursor-pointer"
              title={L("Обновить статус Git", "Refresh Git status")}
            >
              <RefreshCw
                className={`w-3 h-3 ${loadingStatus || loadingRepos ? "animate-spin text-violet-300" : ""}`}
              />
            </button>
          </div>
        </div>
      )}

      {/* Error Banner */}
      {error && (
        <div className="px-2.5 py-1.5 border-b border-rose-500/25 bg-rose-500/10 text-[11px] text-rose-300 flex items-center justify-between gap-2 shrink-0">
          <span className="inline-flex items-center gap-1.5 min-w-0">
            <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
            <span className="truncate" title={error}>
              {error}
            </span>
          </span>
          <button
            type="button"
            onClick={() => setError(null)}
            className="text-rose-300/70 hover:text-rose-100 cursor-pointer shrink-0"
          >
            <X className="w-3 h-3" />
          </button>
        </div>
      )}

      {/* Repo missing on disk warning */}
      {effectiveRepo && !effectiveRepo.existsOnDisk && (
        <div className="p-3 m-2 rounded-lg border border-amber-500/25 bg-amber-500/[0.08] text-[11px] text-amber-200 flex flex-col gap-2">
          <div className="flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
            <span>
              {L(
                `Каталог репозитория (${formatMountLabel(effectiveRepo.mountPath)}) отсутствует на диске песочницы.`,
                `Repository folder (${formatMountLabel(effectiveRepo.mountPath)}) is missing on sandbox disk.`
              )}
            </span>
          </div>
        </div>
      )}

      {/* 3. Main Body: Either Inline Diff Viewer OR Changed Files + Recent Commits + Commit Composer */}
      {selectedDiff ? (
        /* === INLINE DIFF VIEWER === */
        <div className="flex-1 min-h-0 flex flex-col overflow-hidden bg-[#090a11]">
          {/* Diff Top Bar */}
          <div className="px-2 py-1.5 border-b border-white/[0.08] bg-[#0e101a] flex items-center justify-between gap-1.5 shrink-0">
            <div className="flex items-center gap-1.5 min-w-0 flex-1">
              <button
                type="button"
                onClick={() => {
                  setSelectedDiff(null)
                  setDiffData(null)
                  setDiffError(null)
                }}
                className="inline-flex items-center gap-1 px-1.5 py-1 rounded-md bg-white/[0.05] hover:bg-white/[0.11] text-[11px] text-zinc-200 shrink-0 cursor-pointer transition"
                title={L("Назад к списку файлов", "Back to changed files")}
              >
                <ArrowLeft className="w-3 h-3" />
                <span>{L("Назад", "Back")}</span>
              </button>

              <div className="min-w-0 flex-1">
                <div className="text-[11px] font-mono text-zinc-100 truncate" title={selectedDiff.path}>
                  {splitFilePath(selectedDiff.path).name}
                </div>
                {splitFilePath(selectedDiff.path).dir && (
                  <div className="text-[9.5px] font-mono text-zinc-500 truncate">
                    {splitFilePath(selectedDiff.path).dir}
                  </div>
                )}
              </div>
            </div>

            {/* Unified / Split Toggle */}
            <div className="flex items-center gap-0.5 p-0.5 rounded-md bg-[#090a10] border border-white/[0.08] shrink-0">
              <button
                type="button"
                onClick={() => setDiffViewMode("unified")}
                className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-medium transition cursor-pointer ${
                  diffViewMode === "unified"
                    ? "bg-violet-600/30 text-violet-100"
                    : "text-zinc-400 hover:text-zinc-200"
                }`}
                title={L("Единый diff (Unified)", "Unified diff")}
              >
                <AlignJustify className="w-3 h-3" />
                <span>Unified</span>
              </button>
              <button
                type="button"
                onClick={() => setDiffViewMode("split")}
                className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-medium transition cursor-pointer ${
                  diffViewMode === "split"
                    ? "bg-violet-600/30 text-violet-100"
                    : "text-zinc-400 hover:text-zinc-200"
                }`}
                title={L("Рядом (Split Side-by-Side)", "Split (Side-by-Side)")}
              >
                <Columns2 className="w-3 h-3" />
                <span>Split</span>
              </button>
            </div>
          </div>

          {/* Diff Sub-bar: Staged/Working toggle + Additions/Deletions + Quick Stage/Unstage */}
          <div className="px-2.5 py-1 border-b border-white/[0.06] bg-[#0c0d16] flex items-center justify-between gap-2 text-[10.5px] shrink-0">
            <div className="flex items-center gap-1.5 min-w-0">
              {selectedDiffFileRecord?.staged &&
              (selectedDiffFileRecord.unstaged || selectedDiffFileRecord.untracked) ? (
                <div className="inline-flex items-center rounded bg-white/[0.05] p-0.5 border border-white/[0.07]">
                  <button
                    type="button"
                    onClick={() => openFileDiff(selectedDiff.path, true)}
                    className={`px-1.5 py-0.5 rounded text-[10px] cursor-pointer transition ${
                      selectedDiff.staged
                        ? "bg-emerald-500/20 text-emerald-300 font-medium"
                        : "text-zinc-400 hover:text-zinc-200"
                    }`}
                  >
                    {L("В индексе", "Staged")}
                  </button>
                  <button
                    type="button"
                    onClick={() => openFileDiff(selectedDiff.path, false)}
                    className={`px-1.5 py-0.5 rounded text-[10px] cursor-pointer transition ${
                      !selectedDiff.staged
                        ? "bg-amber-500/20 text-amber-300 font-medium"
                        : "text-zinc-400 hover:text-zinc-200"
                    }`}
                  >
                    {L("Рабочие", "Working")}
                  </button>
                </div>
              ) : (
                <span
                  className={`px-1.5 py-0.5 rounded text-[10px] font-medium border ${
                    selectedDiff.staged
                      ? "bg-emerald-500/15 text-emerald-300 border-emerald-500/25"
                      : "bg-amber-500/15 text-amber-300 border-amber-500/25"
                  }`}
                >
                  {selectedDiff.staged ? L("В индексе (Staged)", "Staged") : L("Изменения", "Changes")}
                </span>
              )}

              {diffData && !diffData.isBinary && (
                <span className="inline-flex items-center gap-1.5 font-mono tabular-nums text-[10px]">
                  <span className="text-emerald-400">+{diffData.additions}</span>
                  <span className="text-rose-400">-{diffData.deletions}</span>
                </span>
              )}
            </div>

            <div className="flex items-center gap-1 shrink-0">
              {selectedDiff.staged ? (
                <button
                  type="button"
                  disabled={Boolean(busyFileKey)}
                  onClick={() => handleUnstage({ paths: [selectedDiff.path] })}
                  className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-white/[0.06] hover:bg-white/[0.12] text-[10px] text-zinc-200 cursor-pointer transition disabled:opacity-45"
                  title={L("Снять с индекса", "Unstage file")}
                >
                  <Minus className="w-2.5 h-2.5 text-amber-300" />
                  <span>{L("Снять", "Unstage")}</span>
                </button>
              ) : (
                <button
                  type="button"
                  disabled={Boolean(busyFileKey)}
                  onClick={() => handleStage({ paths: [selectedDiff.path] })}
                  className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-emerald-600/20 hover:bg-emerald-600/35 border border-emerald-500/30 text-[10px] text-emerald-200 cursor-pointer transition disabled:opacity-45"
                  title={L("Добавить в индекс", "Stage file")}
                >
                  <Plus className="w-2.5 h-2.5" />
                  <span>{L("В индекс", "Stage")}</span>
                </button>
              )}
            </div>
          </div>

          {/* Truncation warning */}
          {diffData?.truncated && (
            <div className="px-2.5 py-1 bg-amber-500/10 border-b border-amber-500/25 text-[10.5px] text-amber-300 flex items-center gap-1.5 shrink-0">
              <AlertTriangle className="w-3 h-3 shrink-0" />
              <span>
                {L(
                  "Diff обрезан из-за большого размера файла.",
                  "Diff was truncated due to large file size."
                )}
              </span>
            </div>
          )}

          {/* Diff Content Area */}
          <div className="flex-1 min-h-0 overflow-auto font-mono text-[11px] leading-[1.55]">
            {loadingDiff ? (
              <div className="flex items-center justify-center p-8 text-zinc-400 gap-2">
                <Loader2 className="w-4 h-4 text-violet-400 animate-spin" />
                <span className="font-sans text-xs">{L("Загрузка diff...", "Loading diff...")}</span>
              </div>
            ) : diffError ? (
              <div className="p-4 text-center text-xs font-sans text-rose-300">{diffError}</div>
            ) : diffData?.isBinary ? (
              <div className="flex flex-col items-center justify-center p-8 text-center gap-2 font-sans">
                <FileCode2 className="w-7 h-7 text-zinc-600" />
                <div className="text-xs font-medium text-zinc-300">
                  {L("Бинарный файл", "Binary file")}
                </div>
                <div className="text-[11px] text-zinc-500 max-w-[240px]">
                  {L(
                    "Текстовый просмотр изменений недоступен для бинарных файлов.",
                    "Textual diff preview is not available for binary files."
                  )}
                </div>
              </div>
            ) : parsedDiffLines.length === 0 ? (
              <div className="p-6 text-center font-sans text-xs text-zinc-500">
                {L("Нет текстовых изменений в diff.", "No textual changes in diff.")}
              </div>
            ) : diffViewMode === "unified" ? (
              <table className="w-full border-collapse min-w-max">
                <tbody>
                  {parsedDiffLines.map((line, idx) => {
                    if (line.kind === "hunk") {
                      return (
                        <tr key={idx} className="bg-violet-500/[0.12] border-y border-violet-500/20">
                          <td
                            colSpan={3}
                            className="px-2.5 py-1 text-[10px] text-violet-300 select-none whitespace-pre"
                          >
                            {line.header}
                          </td>
                        </tr>
                      )
                    }
                    if (line.kind === "meta") {
                      return (
                        <tr key={idx} className="bg-white/[0.02]">
                          <td colSpan={3} className="px-2.5 py-0.5 text-[10px] text-zinc-500 italic">
                            {line.text}
                          </td>
                        </tr>
                      )
                    }
                    const rowBg =
                      line.kind === "add"
                        ? "bg-emerald-500/[0.11]"
                        : line.kind === "del"
                          ? "bg-rose-500/[0.11]"
                          : "hover:bg-white/[0.025]"
                    const sign = line.kind === "add" ? "+" : line.kind === "del" ? "-" : " "
                    const signCls =
                      line.kind === "add"
                        ? "text-emerald-400"
                        : line.kind === "del"
                          ? "text-rose-400"
                          : "text-zinc-600"
                    return (
                      <tr key={idx} className={rowBg}>
                        <td className="select-none text-right px-1.5 text-[10px] text-zinc-600 tabular-nums w-[1%] whitespace-nowrap border-r border-white/[0.04]">
                          {line.kind === "add" ? "" : line.oldNo}
                        </td>
                        <td className="select-none text-right px-1.5 text-[10px] text-zinc-600 tabular-nums w-[1%] whitespace-nowrap border-r border-white/[0.06]">
                          {line.kind === "del" ? "" : line.newNo}
                        </td>
                        <td className="pl-1.5 pr-3 whitespace-pre">
                          <span className={`select-none inline-block w-3.5 ${signCls}`}>{sign}</span>
                          <SyntaxText text={line.text} lang={diffLang} />
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            ) : (
              /* SPLIT (SIDE-BY-SIDE) DIFF */
              <table className="w-full border-collapse table-fixed min-w-[520px]">
                <colgroup>
                  <col className="w-9" />
                  <col className="w-[calc(50%-36px)]" />
                  <col className="w-9" />
                  <col className="w-[calc(50%-36px)]" />
                </colgroup>
                <tbody>
                  {splitDiffRows.map((row, idx) => {
                    if (row.kind === "hunk") {
                      return (
                        <tr key={idx} className="bg-violet-500/[0.12] border-y border-violet-500/20">
                          <td
                            colSpan={4}
                            className="px-2.5 py-1 text-[10px] text-violet-300 select-none whitespace-pre overflow-hidden text-ellipsis"
                          >
                            {row.header}
                          </td>
                        </tr>
                      )
                    }
                    if (row.kind === "meta") {
                      return (
                        <tr key={idx} className="bg-white/[0.02]">
                          <td colSpan={4} className="px-2.5 py-0.5 text-[10px] text-zinc-500 italic">
                            {row.text}
                          </td>
                        </tr>
                      )
                    }
                    const leftBg =
                      row.left?.type === "del"
                        ? "bg-rose-500/[0.11]"
                        : row.left === null
                          ? "bg-white/[0.015]"
                          : ""
                    const rightBg =
                      row.right?.type === "add"
                        ? "bg-emerald-500/[0.11]"
                        : row.right === null
                          ? "bg-white/[0.015]"
                          : ""
                    return (
                      <tr key={idx}>
                        {/* Left line no */}
                        <td
                          className={`select-none text-right pr-1.5 pl-1 text-[10px] text-zinc-600 tabular-nums border-r border-white/[0.05] align-top ${leftBg}`}
                        >
                          {row.left?.no ?? ""}
                        </td>
                        {/* Left code */}
                        <td
                          className={`pl-1.5 pr-2 border-r border-white/[0.09] whitespace-pre-wrap break-all align-top ${leftBg}`}
                        >
                          {row.left ? (
                            <>
                              <span
                                className={`select-none inline-block w-3 ${
                                  row.left.type === "del" ? "text-rose-400" : "text-zinc-600"
                                }`}
                              >
                                {row.left.type === "del" ? "-" : " "}
                              </span>
                              <SyntaxText text={row.left.text} lang={diffLang} />
                            </>
                          ) : (
                            <span>&nbsp;</span>
                          )}
                        </td>
                        {/* Right line no */}
                        <td
                          className={`select-none text-right pr-1.5 pl-1 text-[10px] text-zinc-600 tabular-nums border-r border-white/[0.05] align-top ${rightBg}`}
                        >
                          {row.right?.no ?? ""}
                        </td>
                        {/* Right code */}
                        <td className={`pl-1.5 pr-2 whitespace-pre-wrap break-all align-top ${rightBg}`}>
                          {row.right ? (
                            <>
                              <span
                                className={`select-none inline-block w-3 ${
                                  row.right.type === "add" ? "text-emerald-400" : "text-zinc-600"
                                }`}
                              >
                                {row.right.type === "add" ? "+" : " "}
                              </span>
                              <SyntaxText text={row.right.text} lang={diffLang} />
                            </>
                          ) : (
                            <span>&nbsp;</span>
                          )}
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            )}
          </div>
        </div>
      ) : (
        /* === CHANGED FILES + RECENT COMMITS + COMMIT COMPOSER === */
        <>
          <div className="flex-1 min-h-0 overflow-y-auto px-2 py-2 flex flex-col gap-2.5">
            {loadingStatus && !status ? (
              <div className="flex items-center justify-center p-6 text-zinc-400 gap-2">
                <Loader2 className="w-4 h-4 text-violet-400 animate-spin" />
                <span className="text-[11px]">{L("Чтение статуса...", "Loading status...")}</span>
              </div>
            ) : (
              <>
                {/* STAGED CHANGES SECTION */}
                {stagedFiles.length > 0 && (
                  <div className="flex flex-col gap-0.5">
                    <div className="px-1 py-0.5 flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span className="text-[10px] font-semibold uppercase tracking-wider text-emerald-300">
                          {L("Индексировано (Staged)", "Staged Changes")}
                        </span>
                        <span className="px-1.5 py-0.2 rounded-full bg-emerald-500/15 text-emerald-300 text-[9.5px] font-mono tabular-nums">
                          {stagedFiles.length}
                        </span>
                        <DiffStatBadge
                          additions={diffTotals.stagedAdditions}
                          deletions={diffTotals.stagedDeletions}
                          compact
                        />
                      </div>
                      <button
                        type="button"
                        disabled={Boolean(busyFileKey)}
                        onClick={() => handleUnstage({ all: true })}
                        className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.06] disabled:opacity-40 transition cursor-pointer"
                        title={L("Снять все файлы с индекса", "Unstage all files")}
                      >
                        {busyFileKey === "unstage:all" ? (
                          <Loader2 className="w-2.5 h-2.5 animate-spin" />
                        ) : (
                          <Minus className="w-2.5 h-2.5" />
                        )}
                        <span>{L("Снять все", "Unstage all")}</span>
                      </button>
                    </div>

                    {stagedFiles.map((file) => {
                      const badge = resolveSectionBadge(file, "staged")
                      const { dir, name } = splitFilePath(file.path)
                      const busy = busyFileKey === `unstage:${file.path}`
                      return (
                        <div
                          key={`staged:${file.path}`}
                          className="group flex items-center gap-1.5 px-1.5 py-1 rounded-md hover:bg-white/[0.05] transition"
                        >
                          <button
                            type="button"
                            onClick={() => openFileDiff(file.path, true)}
                            className="flex-1 min-w-0 flex items-center gap-1.5 text-left cursor-pointer"
                            title={`${file.origPath ? `${file.origPath} → ` : ""}${file.path}`}
                          >
                            <StatusBadge label={badge} />
                            <span className="text-[11.5px] text-zinc-200 truncate font-medium">
                              {name}
                            </span>
                            {dir && (
                              <span className="text-[10px] text-zinc-500 truncate font-mono">
                                {dir}
                              </span>
                            )}
                          </button>

                          <DiffStatBadge
                            additions={file.stagedAdditions}
                            deletions={file.stagedDeletions}
                            isBinary={file.stagedBinary}
                            compact
                          />

                          <button
                            type="button"
                            disabled={Boolean(busyFileKey)}
                            onClick={() => handleUnstage({ paths: [file.path] })}
                            className="p-1 rounded text-zinc-500 hover:text-amber-300 hover:bg-white/[0.07] opacity-80 group-hover:opacity-100 disabled:opacity-40 transition cursor-pointer shrink-0"
                            title={L("Снять с индекса", "Unstage")}
                          >
                            {busy ? (
                              <Loader2 className="w-3 h-3 animate-spin" />
                            ) : (
                              <Minus className="w-3 h-3" />
                            )}
                          </button>
                        </div>
                      )
                    })}
                  </div>
                )}

                {/* UNSTAGED / UNTRACKED CHANGES SECTION */}
                <div className="flex flex-col gap-0.5">
                  <div className="px-1 py-0.5 flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className="text-[10px] font-semibold uppercase tracking-wider text-zinc-400">
                        {L("Изменения", "Changes")}
                      </span>
                      {unstagedFiles.length > 0 && (
                        <span className="px-1.5 py-0.2 rounded-full bg-amber-500/15 text-amber-300 text-[9.5px] font-mono tabular-nums">
                          {unstagedFiles.length}
                        </span>
                      )}
                      <DiffStatBadge
                        additions={diffTotals.unstagedAdditions}
                        deletions={diffTotals.unstagedDeletions}
                        compact
                      />
                    </div>
                    {unstagedFiles.length > 0 && (
                      <button
                        type="button"
                        disabled={Boolean(busyFileKey)}
                        onClick={() => handleStage({ all: true })}
                        className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] text-zinc-400 hover:text-emerald-300 hover:bg-white/[0.06] disabled:opacity-40 transition cursor-pointer"
                        title={L("Добавить все изменения в индекс", "Stage all changes")}
                      >
                        {busyFileKey === "stage:all" ? (
                          <Loader2 className="w-2.5 h-2.5 animate-spin" />
                        ) : (
                          <Plus className="w-2.5 h-2.5" />
                        )}
                        <span>{L("Индексировать все", "Stage all")}</span>
                      </button>
                    )}
                  </div>

                  {unstagedFiles.length === 0 && stagedFiles.length === 0 ? (
                    <div className="px-2.5 py-4 rounded-lg border border-white/[0.05] bg-white/[0.015] text-center flex flex-col items-center gap-1">
                      <Check className="w-4 h-4 text-emerald-400/80" />
                      <div className="text-[11px] text-zinc-300 font-medium">
                        {L("Рабочее дерево чистое", "Working tree clean")}
                      </div>
                      <div className="text-[10px] text-zinc-500">
                        {L("Нет незафиксированных изменений.", "No uncommitted changes.")}
                      </div>
                    </div>
                  ) : unstagedFiles.length === 0 ? (
                    <div className="px-2 py-1.5 text-[10.5px] text-zinc-500 italic">
                      {L("Все изменения уже в индексе.", "All changes are staged.")}
                    </div>
                  ) : (
                    unstagedFiles.map((file) => {
                      const badge = resolveSectionBadge(file, "unstaged")
                      const { dir, name } = splitFilePath(file.path)
                      const isConfirmingDiscard = discardConfirmPath === file.path
                      const busyStage = busyFileKey === `stage:${file.path}`
                      const busyDiscard = busyFileKey === `discard:${file.path}`
                      return (
                        <div
                          key={`unstaged:${file.path}`}
                          className="group flex items-center gap-1 px-1.5 py-1 rounded-md hover:bg-white/[0.05] transition"
                        >
                          <button
                            type="button"
                            onClick={() => openFileDiff(file.path, false)}
                            className="flex-1 min-w-0 flex items-center gap-1.5 text-left cursor-pointer"
                            title={`${file.origPath ? `${file.origPath} → ` : ""}${file.path}`}
                          >
                            <StatusBadge label={badge} />
                            <span className="text-[11.5px] text-zinc-200 truncate font-medium">
                              {name}
                            </span>
                            {dir && (
                              <span className="text-[10px] text-zinc-500 truncate font-mono">
                                {dir}
                              </span>
                            )}
                          </button>

                          {!isConfirmingDiscard && (
                            <DiffStatBadge
                              additions={file.unstagedAdditions}
                              deletions={file.unstagedDeletions}
                              isBinary={file.unstagedBinary}
                              compact
                            />
                          )}

                          {isConfirmingDiscard ? (
                            <div className="inline-flex items-center gap-1 shrink-0">
                              <button
                                type="button"
                                disabled={Boolean(busyFileKey)}
                                onClick={() => handleDiscard(file.path)}
                                className="px-1.5 py-0.5 rounded bg-rose-600 hover:bg-rose-500 text-[9.5px] font-semibold text-white cursor-pointer transition"
                              >
                                {busyDiscard ? "..." : L("Сбросить", "Discard")}
                              </button>
                              <button
                                type="button"
                                onClick={() => setDiscardConfirmPath(null)}
                                className="p-0.5 rounded text-zinc-400 hover:text-zinc-200 cursor-pointer"
                                title={L("Отмена", "Cancel")}
                              >
                                <X className="w-3 h-3" />
                              </button>
                            </div>
                          ) : (
                            <div className="inline-flex items-center gap-0.5 shrink-0 opacity-80 group-hover:opacity-100">
                              <button
                                type="button"
                                disabled={Boolean(busyFileKey)}
                                onClick={() => setDiscardConfirmPath(file.path)}
                                className="p-1 rounded text-zinc-500 hover:text-rose-400 hover:bg-white/[0.07] disabled:opacity-40 transition cursor-pointer"
                                title={
                                  file.untracked
                                    ? L("Удалить неотслеживаемый файл", "Delete untracked file")
                                    : L("Отменить изменения файла", "Discard changes")
                                }
                              >
                                <Undo2 className="w-3 h-3" />
                              </button>
                              <button
                                type="button"
                                disabled={Boolean(busyFileKey)}
                                onClick={() => handleStage({ paths: [file.path] })}
                                className="p-1 rounded text-zinc-500 hover:text-emerald-400 hover:bg-white/[0.07] disabled:opacity-40 transition cursor-pointer"
                                title={L("Добавить в индекс", "Stage")}
                              >
                                {busyStage ? (
                                  <Loader2 className="w-3 h-3 animate-spin" />
                                ) : (
                                  <Plus className="w-3 h-3" />
                                )}
                              </button>
                            </div>
                          )}
                        </div>
                      )
                    })
                  )}
                </div>

                {/* COLLAPSIBLE RECENT COMMITS */}
                <div className="border-t border-white/[0.07] pt-2">
                  <button
                    type="button"
                    onClick={() => setCommitsOpen((o) => !o)}
                    className="w-full px-1 py-1 rounded-md hover:bg-white/[0.04] flex items-center justify-between gap-2 text-left transition cursor-pointer"
                  >
                    <span className="inline-flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-zinc-400">
                      {commitsOpen ? (
                        <ChevronDown className="w-3 h-3 text-zinc-500" />
                      ) : (
                        <ChevronRight className="w-3 h-3 text-zinc-500" />
                      )}
                      <History className="w-3 h-3 text-violet-400/80" />
                      <span>{L("Последние коммиты", "Recent Commits")}</span>
                    </span>
                    <span className="px-1.5 py-0.2 rounded-full bg-white/[0.06] text-zinc-400 text-[9.5px] font-mono tabular-nums">
                      {status?.commits.length ?? 0}
                    </span>
                  </button>

                  {commitsOpen && (
                    <div className="mt-1 flex flex-col gap-1 lg-accordion-reveal">
                      {(status?.commits.length ?? 0) === 0 ? (
                        <div className="px-2 py-2 text-[11px] text-zinc-500 italic">
                          {L("Коммитов пока нет.", "No commits yet.")}
                        </div>
                      ) : (
                        status!.commits.map((c) => (
                          <div
                            key={c.hash}
                            className="group px-2 py-1.5 rounded-md bg-white/[0.02] hover:bg-white/[0.05] border border-white/[0.04] flex flex-col gap-0.5 transition"
                          >
                            <div className="flex items-center gap-1.5 min-w-0">
                              <button
                                type="button"
                                onClick={() => handleCopyHash(c)}
                                className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-violet-500/15 hover:bg-violet-500/25 text-[9.5px] font-mono text-violet-300 shrink-0 cursor-pointer transition"
                                title={L("Копировать хэш коммита", "Copy commit hash")}
                              >
                                {copiedHash === c.hash ? (
                                  <Check className="w-2.5 h-2.5 text-emerald-400" />
                                ) : (
                                  <Copy className="w-2.5 h-2.5 opacity-70" />
                                )}
                                <span>{c.shortHash}</span>
                              </button>
                              <span
                                className="text-[11px] text-zinc-200 truncate flex-1"
                                title={c.subject}
                              >
                                {c.subject || L("(без сообщения)", "(no message)")}
                              </span>
                            </div>
                            <div className="flex items-center justify-between gap-2 text-[9.5px] text-zinc-500 pl-0.5">
                              <span className="truncate">{c.author}</span>
                              <span className="shrink-0 tabular-nums">
                                {formatRelativeTime(c.date, L)}
                              </span>
                            </div>
                          </div>
                        ))
                      )}
                    </div>
                  )}
                </div>
              </>
            )}
          </div>

          {/* 4. Commit Composer (Pinned Bottom) */}
          {effectiveRepo?.existsOnDisk && (
            <div className="p-2 border-t border-white/[0.08] bg-[#0b0c14] flex flex-col gap-1.5 shrink-0">
              <div className="flex items-center justify-between gap-1.5">
                <div className="flex items-center gap-1.5 text-[10px] text-zinc-400">
                  <GitCommitHorizontal className="w-3.5 h-3.5 text-violet-400 shrink-0" />
                  <span className="font-semibold uppercase tracking-wider">
                    {L("Коммит", "Commit")}
                  </span>
                </div>
                <button
                  type="button"
                  disabled={generatingMsg || totalChangedFiles === 0}
                  onClick={handleGenerateCommitMessage}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-violet-500/15 hover:bg-violet-500/25 border border-violet-500/30 disabled:opacity-35 text-[10px] font-medium text-violet-200 transition cursor-pointer"
                  title={L(
                    "Сгенерировать сообщение коммита с помощью ИИ",
                    "Generate commit message with AI"
                  )}
                >
                  {generatingMsg ? (
                    <Loader2 className="w-3 h-3 animate-spin" />
                  ) : (
                    <Sparkles className="w-3 h-3 text-violet-300" />
                  )}
                  <span>{L("ИИ-сообщение", "AI Generate")}</span>
                </button>
              </div>

              <textarea
                value={commitMessage}
                onChange={(e) => setCommitMessage(e.target.value)}
                onKeyDown={(e) => {
                  if ((e.metaKey || e.ctrlKey) && e.key === "Enter" && !commitButtonDisabled) {
                    e.preventDefault()
                    handleCommit(false).catch(() => {})
                  }
                }}
                rows={2}
                placeholder={L(
                  "Сообщение коммита... (⌘Enter / Ctrl+Enter)",
                  "Commit message... (⌘Enter / Ctrl+Enter)"
                )}
                className="w-full resize-none rounded-md bg-[#090a10] border border-white/[0.09] px-2.5 py-1.5 text-[11.5px] text-zinc-100 placeholder:text-zinc-600 focus:outline-none focus:border-violet-500/60"
              />

              {/* Auto-stage & Amend options */}
              <div className="flex items-center justify-between gap-2 text-[10px] text-zinc-400">
                {stagedFiles.length === 0 && totalChangedFiles > 0 ? (
                  <label className="inline-flex items-center gap-1.5 cursor-pointer select-none hover:text-zinc-200">
                    <input
                      type="checkbox"
                      checked={autoStageAll}
                      onChange={(e) => setAutoStageAll(e.target.checked)}
                      className="accent-violet-500 cursor-pointer"
                    />
                    <span>
                      {L(
                        `Авто-индексировать все (${totalChangedFiles})`,
                        `Auto-stage all (${totalChangedFiles})`
                      )}
                    </span>
                  </label>
                ) : (
                  <span className="text-zinc-500">
                    {stagedFiles.length > 0
                      ? L(
                          `К коммиту: ${stagedFiles.length} файл.`,
                          `Ready to commit: ${stagedFiles.length} file${stagedFiles.length === 1 ? "" : "s"}`
                        )
                      : L("Нет изменений для коммита", "Nothing to commit")}
                  </span>
                )}

                {(status?.commits.length ?? 0) > 0 && (
                  <label
                    className="inline-flex items-center gap-1 cursor-pointer select-none hover:text-zinc-200 shrink-0"
                    title={L("Изменить последний коммит (--amend)", "Amend previous commit (--amend)")}
                  >
                    <input
                      type="checkbox"
                      checked={amendCommit}
                      onChange={(e) => setAmendCommit(e.target.checked)}
                      className="accent-violet-500 cursor-pointer"
                    />
                    <span>Amend</span>
                  </label>
                )}
              </div>

              {/* Commit & Commit+Push Buttons */}
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={commitButtonDisabled}
                  onClick={() => handleCommit(false)}
                  className="flex-1 inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-md bg-violet-600 hover:bg-violet-500 disabled:opacity-40 text-[11px] font-semibold text-white transition cursor-pointer"
                >
                  {committingMode === "commit" ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Check className="w-3.5 h-3.5" />
                  )}
                  <span>{amendCommit ? L("Обновить коммит", "Amend Commit") : L("Коммит", "Commit")}</span>
                </button>

                <button
                  type="button"
                  disabled={commitButtonDisabled || !status?.hasRemote}
                  onClick={() => handleCommit(true)}
                  className="inline-flex items-center justify-center gap-1 px-2.5 py-1.5 rounded-md bg-emerald-600/20 hover:bg-emerald-600/35 border border-emerald-500/35 disabled:opacity-35 text-[11px] font-semibold text-emerald-200 transition cursor-pointer shrink-0"
                  title={
                    status?.hasRemote
                      ? L("Создать коммит и сразу отправить (Push)", "Commit and immediately push to remote")
                      : L("Удалённый репозиторий (origin) не настроен", "No remote (origin) configured")
                  }
                >
                  {committingMode === "commit_push" ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Send className="w-3 h-3" />
                  )}
                  <span>{L("Коммит + Push", "Commit & Push")}</span>
                </button>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  )
}
