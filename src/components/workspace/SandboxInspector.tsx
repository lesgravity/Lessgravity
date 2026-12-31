import { lazy, Suspense, useEffect, useMemo, useRef, useState, type RefObject } from "react"
import {
  Bot,
  Braces,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  Code2,
  Download,
  Eye,
  File,
  FileArchive,
  FileAudio,
  FileCode2,
  FileImage,
  FileSpreadsheet,
  FileText,
  FileVideo,
  Filter,
  Folder,
  FolderOpen,
  GitBranch,
  GripVertical,
  Link2,
  Loader2,
  Maximize2,
  Minimize2,
  PanelLeftOpen,
  PanelRightClose,
  Paperclip,
  RefreshCw,
  Save,
  Search,
  Settings,
  Terminal,
  Trash2,
  X,
} from "lucide-react"
import type { EngineApiClient } from "../../api"
import type {
  SessionTerminalInfo,
  SubagentPeerMessage,
  SubagentRunDetail,
  SubagentRunSummary,
} from "../../types"
import { formatAttachmentSize, type SandboxFileItem } from "./workspace-utils"
import { CodeLines } from "./CodeView"
import type { SubagentLiveBuffer } from "./SubagentsPanel"
import { MarkdownContent } from "../MarkdownContent"

const GitPanel = lazy(() => import("./GitPanel").then((m) => ({ default: m.GitPanel })))
const SubagentsPanel = lazy(() =>
  import("./SubagentsPanel").then((m) => ({ default: m.SubagentsPanel }))
)
const SubagentMiniChatView = lazy(() =>
  import("./SubagentsPanel").then((m) => ({ default: m.SubagentMiniChatView }))
)
const TerminalPanel = lazy(() =>
  import("./TerminalPanel").then((m) => ({ default: m.TerminalPanel }))
)
import { copyText, openContextMenu } from "../ContextMenu"
import { toast } from "../../toast"
import { BootSplash } from "../BootSplash"
import { useI18n } from "../../i18n"

export type SandboxPreviewKind =
  | "text"
  | "markdown"
  | "image"
  | "pdf"
  | "audio"
  | "video"
  | "binary"

export interface SandboxPreviewState {
  path: string
  pcPath?: string
  kind: SandboxPreviewKind
  content?: string
  blobUrl?: string
  mimeType?: string
  size?: number
  loading?: boolean
  error?: string
}

export function classifySandboxPreviewKind(filePath: string): SandboxPreviewKind {
  const lower = filePath.toLowerCase()
  if (/\.(png|jpe?g|gif|webp|svg|ico|bmp|avif)$/i.test(lower)) return "image"
  if (/\.pdf$/i.test(lower)) return "pdf"
  if (/\.(mp3|wav|ogg|m4a|flac|aac)$/i.test(lower)) return "audio"
  if (/\.(mp4|webm|mov|m4v)$/i.test(lower)) return "video"
  if (/\.(md|markdown|mdx)$/i.test(lower)) return "markdown"
  if (
    /\.(docx?|xlsx?|pptx?|odt|ods|odp|zip|tar|gz|tgz|bz2|xz|7z|rar|dmg|pkg|exe|dll|so|dylib|bin|wasm|sqlite|sqlite3|db|ttf|otf|woff2?|eot|psd|ai|fig|sketch|apk|ipa|deb|rpm|iso|parquet|arrow)$/i.test(
      lower
    )
  ) {
    return "binary"
  }
  return "text"
}

export const SANDBOX_DRAG_MIME = "application/x-lessgravity-sandbox-file"

interface TreeNode {
  name: string
  path: string
  type: "dir" | "file"
  size: number
  tracked?: boolean
  pcPath?: string
  children: TreeNode[]
}

function buildFileTree(files: SandboxFileItem[]): TreeNode[] {
  const roots: TreeNode[] = []
  const dirByPath = new Map<string, TreeNode>()

  function ensureDir(parts: string[]): TreeNode {
    let parent: TreeNode | null = null
    let currentPath = ""
    for (const part of parts) {
      currentPath = currentPath ? `${currentPath}/${part}` : part
      let dir = dirByPath.get(currentPath)
      if (!dir) {
        dir = { name: part, path: currentPath, type: "dir", size: 0, children: [] }
        dirByPath.set(currentPath, dir)
        if (parent) parent.children.push(dir)
        else roots.push(dir)
      }
      parent = dir
    }
    return parent!
  }

  // Always ensure `temp` exists as a regular folder in the explorer
  ensureDir(["temp"])

  for (const item of files) {
    const clean = item.path.replace(/^\/+|\/+$/g, "")
    if (!clean) continue
    const parts = clean.split("/").filter(Boolean)
    if (parts.length === 0) continue

    if (item.type === "dir") {
      ensureDir(parts)
      continue
    }

    const fileName = parts[parts.length - 1]
    const parentParts = parts.slice(0, -1)
    const fileNode: TreeNode = {
      name: fileName,
      path: clean,
      type: "file",
      size: item.size || 0,
      tracked: item.tracked,
      pcPath: item.pcPath,
      children: [],
    }

    const targetList = parentParts.length === 0 ? roots : ensureDir(parentParts).children
    const idx = targetList.findIndex((c) => c.type === "file" && c.name === fileName)
    if (idx >= 0) targetList[idx] = fileNode
    else targetList.push(fileNode)
  }

  function sortNodes(nodes: TreeNode[]): TreeNode[] {
    return nodes
      .map((n) => ({
        ...n,
        children: n.type === "dir" ? sortNodes(n.children) : [],
      }))
      .sort((a, b) => {
        if (a.type !== b.type) return a.type === "dir" ? -1 : 1
        return a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" })
      })
  }

  return sortNodes(roots)
}

function collectAllDirPaths(nodes: TreeNode[], out: string[] = []): string[] {
  for (const n of nodes) {
    if (n.type === "dir") {
      out.push(n.path)
      collectAllDirPaths(n.children, out)
    }
  }
  return out
}

function filterTree(nodes: TreeNode[], query: string): TreeNode[] {
  const q = query.trim().toLowerCase()
  if (!q) return nodes
  const result: TreeNode[] = []
  for (const n of nodes) {
    if (n.type === "dir") {
      const filteredChildren = filterTree(n.children, q)
      if (n.name.toLowerCase().includes(q) || filteredChildren.length > 0) {
        result.push({ ...n, children: filteredChildren })
      }
    } else if (n.name.toLowerCase().includes(q) || n.path.toLowerCase().includes(q)) {
      result.push(n)
    }
  }
  return result
}

function FileIcon({ name }: { name: string }) {
  const lower = name.toLowerCase()
  if (lower === ".followg") return <Link2 className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
  if (lower === ".ignoreg") return <Filter className="w-3.5 h-3.5 text-amber-400 shrink-0" />
  if (/\.(png|jpe?g|gif|webp|svg|ico|bmp|avif)$/i.test(lower)) {
    return <FileImage className="w-3.5 h-3.5 text-pink-400 shrink-0" />
  }
  if (/\.pdf$/i.test(lower)) {
    return <FileText className="w-3.5 h-3.5 text-rose-400 shrink-0" />
  }
  if (/\.(mp3|wav|ogg|m4a|flac|aac)$/i.test(lower)) {
    return <FileAudio className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
  }
  if (/\.(mp4|webm|mov|m4v)$/i.test(lower)) {
    return <FileVideo className="w-3.5 h-3.5 text-purple-400 shrink-0" />
  }
  if (/\.(zip|tar|gz|tgz|7z|rar)$/i.test(lower)) {
    return <FileArchive className="w-3.5 h-3.5 text-amber-400 shrink-0" />
  }
  if (/\.(csv|xlsx?|ods)$/i.test(lower)) {
    return <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-300 shrink-0" />
  }
  if (/\.(json|jsonc|ya?ml|toml|lock)$/i.test(lower)) {
    return <Braces className="w-3.5 h-3.5 text-amber-300 shrink-0" />
  }
  if (/\.(ts|tsx|js|jsx|mjs|cjs|py|go|rs|java|kt|swift|c|cpp|h|cs|rb|php|sh|zsh|bash|sql|css|scss|html?)$/i.test(lower)) {
    return <FileCode2 className="w-3.5 h-3.5 text-sky-400 shrink-0" />
  }
  if (/\.(md|markdown|txt|log)$/i.test(lower)) {
    return <FileText className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
  }
  if (/^(dockerfile|makefile|\..*rc|\..*ignore|\.env)/i.test(lower)) {
    return <Settings className="w-3.5 h-3.5 text-violet-300 shrink-0" />
  }
  return <File className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
}

export type SandboxInspectorTab =
  | "files"
  | "git"
  | "terminals"
  | "subagents"
  | `subagent:${string}`

interface SandboxInspectorProps {
  width: number
  fullWidth?: boolean
  expandedFullChat?: boolean
  panelRef?: RefObject<HTMLDivElement | null>
  showSessionsOpenButton?: boolean
  onOpenSessionsPane?: () => void
  sessionsCount?: number
  client: EngineApiClient
  activeSessionId: string | null
  sandboxFiles: SandboxFileItem[]
  terminals: SessionTerminalInfo[]
  pcOnline: boolean
  previewFile: SandboxPreviewState | null
  editableDraft: string | null
  savingDraft: boolean
  syncingFollowg: boolean
  onClose: () => void
  onTerminalsChange: (list: SessionTerminalInfo[]) => void
  onOpenFile: (path: string, size?: number) => void
  onDeleteFile: (path: string) => void
  onDownloadFile: (path: string) => void
  onAttachFileToChat: (path: string, name: string) => void
  onOpenLightbox?: (img: { src: string; name: string }) => void
  onOpenOrCreateFollowg: () => void
  onOpenOrCreateIgnoreg: () => void
  onSyncFollowg: () => void
  onEditableDraftChange: (val: string) => void
  onSaveEditableDraft: () => void
  onClosePreview: () => void
  activeTab?: SandboxInspectorTab
  onActiveTabChange?: (tab: SandboxInspectorTab) => void
  gitDirtyCount?: number
  gitRefreshTick?: number
  onGitChanged?: () => void
  onOpenGitSettings?: () => void
  canUseSandbox?: boolean
  subagents?: SubagentRunSummary[]
  subagentPeerMessages?: SubagentPeerMessage[]
  openSubagentTabIds?: string[]
  selectedSubagentId?: string | null
  selectedSubagentDetail?: SubagentRunDetail | null
  loadingSubagentDetail?: boolean
  subagentLiveBuffers?: Record<string, SubagentLiveBuffer>
  onSelectSubagent?: (subagentId: string) => void
  onOpenSubagentTab?: (subagentId: string) => void
  onCloseSubagentTab?: (subagentId: string) => void
  onStopSubagent?: (subagentId: string) => void
  selectedTerminalId?: string | null
  onInspectTerminal?: (terminalId: string) => void
  onOpenChatFile?: (path: string, isPc?: boolean) => void
  tempDirPath?: string
  projectRootPath?: string
  sandboxPath?: string
  isWideExpanded?: boolean
  onToggleExpandWidth?: () => void
}

export function SandboxInspector({
  width,
  fullWidth = false,
  expandedFullChat = false,
  panelRef,
  showSessionsOpenButton = false,
  onOpenSessionsPane,
  sessionsCount = 0,
  client,
  activeSessionId,
  sandboxFiles,
  terminals,
  pcOnline,
  previewFile,
  editableDraft,
  savingDraft,
  syncingFollowg,
  onClose,
  onTerminalsChange,
  onOpenFile,
  onDeleteFile,
  onDownloadFile,
  onAttachFileToChat,
  onOpenLightbox,
  onOpenOrCreateFollowg,
  onOpenOrCreateIgnoreg,
  onSyncFollowg,
  onEditableDraftChange,
  onSaveEditableDraft,
  onClosePreview,
  activeTab: controlledTab,
  onActiveTabChange,
  gitDirtyCount,
  gitRefreshTick,
  onGitChanged,
  onOpenGitSettings,
  canUseSandbox = true,
  subagents = [],
  subagentPeerMessages = [],
  openSubagentTabIds = [],
  selectedSubagentId = null,
  selectedSubagentDetail = null,
  loadingSubagentDetail = false,
  subagentLiveBuffers = {},
  onSelectSubagent,
  onOpenSubagentTab,
  onCloseSubagentTab,
  onStopSubagent,
  selectedTerminalId = null,
  onInspectTerminal,
  onOpenChatFile,
  tempDirPath,
  projectRootPath,
  sandboxPath,
  isWideExpanded = false,
  onToggleExpandWidth,
}: SandboxInspectorProps) {
  const { L } = useI18n()
  const [internalTab, setInternalTab] = useState<SandboxInspectorTab>(
    canUseSandbox ? "files" : "subagents"
  )
  const rawActiveTab = controlledTab ?? internalTab
  const activeTab: SandboxInspectorTab =
    !canUseSandbox && !rawActiveTab.startsWith("subagent:") ? "subagents" : rawActiveTab
  const activeSubagentTabId = activeTab.startsWith("subagent:")
    ? activeTab.slice("subagent:".length)
    : null
  const isSubagentsSection = activeTab === "subagents" || Boolean(activeSubagentTabId)
  const lastSubagentTabRef = useRef<SandboxInspectorTab | null>(null)
  const activeSubagentRun = useMemo(
    () => (activeSubagentTabId ? subagents.find((item) => item.subagentId === activeSubagentTabId) || null : null),
    [activeSubagentTabId, subagents]
  )
  const openSubagentTabs = useMemo(
    () =>
      openSubagentTabIds
        .map((tabId) => subagents.find((item) => item.subagentId === tabId))
        .filter((item): item is SubagentRunSummary => Boolean(item)),
    [openSubagentTabIds, subagents]
  )
  useEffect(() => {
    if (activeSubagentTabId && openSubagentTabIds.includes(activeSubagentTabId)) {
      lastSubagentTabRef.current = `subagent:${activeSubagentTabId}`
    } else if (
      lastSubagentTabRef.current &&
      !openSubagentTabIds.includes(lastSubagentTabRef.current.slice("subagent:".length))
    ) {
      lastSubagentTabRef.current = null
    }
  }, [activeSubagentTabId, openSubagentTabIds])
  const setActiveTab = (next: SandboxInspectorTab) => {
    setInternalTab(next)
    onActiveTabChange?.(next)
  }
  const handleSubagentsHeaderClick = () => {
    if (activeSubagentTabId) {
      setActiveTab("subagents")
      return
    }
    if (activeTab === "subagents") {
      return
    }
    const remembered = lastSubagentTabRef.current
    if (remembered && openSubagentTabs.some((sub) => `subagent:${sub.subagentId}` === remembered)) {
      setActiveTab(remembered)
      return
    }
    setActiveTab("subagents")
  }
  const [search, setSearch] = useState("")
  const [expandedDirs, setExpandedDirs] = useState<Set<string>>(() => new Set())
  const [mdMode, setMdMode] = useState<"rendered" | "code">("rendered")
  const [imgDims, setImgDims] = useState<{ w: number; h: number } | null>(null)
  const filesTabContainerRef = useRef<HTMLDivElement>(null)
  const previewPaneRef = useRef<HTMLDivElement>(null)
  const previewDragRef = useRef<{
    pointerId: number
    startY: number
    startHeightPx: number
    containerHeight: number
    latestPct: number
  } | null>(null)
  const [previewHeightPct, setPreviewHeightPct] = useState<number>(() => {
    try {
      const saved = Number(localStorage.getItem("lg:panel:previewHeightPct"))
      if (Number.isFinite(saved) && saved >= 15 && saved <= 100) return saved
    } catch {
      // ignore
    }
    return 54
  })
  const [resizingPreview, setResizingPreview] = useState(false)
  const preMaximizePctRef = useRef<number>(54)

  useEffect(() => {
    try {
      localStorage.setItem("lg:panel:previewHeightPct", String(Math.round(previewHeightPct)))
    } catch {
      // ignore
    }
  }, [previewHeightPct])

  useEffect(() => {
    return () => {
      if (previewDragRef.current) {
        previewDragRef.current = null
        document.body.classList.remove("lg-resizing")
        document.body.style.cursor = ""
      }
    }
  }, [])

  function handlePreviewResizePointerDown(e: React.PointerEvent<HTMLDivElement>) {
    if (e.button !== 0) return
    e.preventDefault()
    e.stopPropagation()
    const container = filesTabContainerRef.current
    const previewEl = previewPaneRef.current
    if (!container || !previewEl) return
    const containerHeight = container.getBoundingClientRect().height
    if (containerHeight <= 0) return
    const startHeightPx = previewEl.getBoundingClientRect().height
    previewDragRef.current = {
      pointerId: e.pointerId,
      startY: e.clientY,
      startHeightPx,
      containerHeight,
      latestPct: (startHeightPx / containerHeight) * 100,
    }
    try {
      e.currentTarget.setPointerCapture(e.pointerId)
    } catch {
      // ignore
    }
    document.body.classList.add("lg-resizing")
    document.body.style.cursor = "row-resize"
    setResizingPreview(true)
  }

  function handlePreviewResizePointerMove(e: React.PointerEvent<HTMLDivElement>) {
    const sess = previewDragRef.current
    const previewEl = previewPaneRef.current
    if (!sess || sess.pointerId !== e.pointerId || !previewEl) return
    const deltaY = sess.startY - e.clientY
    const minPx = Math.min(120, sess.containerHeight * 0.25)
    const nextPx = Math.max(minPx, Math.min(sess.containerHeight, sess.startHeightPx + deltaY))
    const nextPct = (nextPx / sess.containerHeight) * 100
    sess.latestPct = nextPct
    // Direct 1:1 DOM height update — zero React re-render during drag, locked strictly to cursor
    previewEl.style.height = `${nextPct}%`
  }

  function endPreviewResize(e?: React.PointerEvent<HTMLDivElement>) {
    const sess = previewDragRef.current
    if (!sess) return
    if (e) {
      try {
        e.currentTarget.releasePointerCapture(e.pointerId)
      } catch {
        // ignore
      }
    }
    previewDragRef.current = null
    document.body.classList.remove("lg-resizing")
    document.body.style.cursor = ""
    setResizingPreview(false)
    setPreviewHeightPct(Math.max(15, Math.min(100, Number(sess.latestPct.toFixed(2)))))
  }

  function toggleMaximizePreviewHeight() {
    if (previewHeightPct >= 98) {
      setPreviewHeightPct(Math.max(25, Math.min(82, preMaximizePctRef.current || 54)))
    } else {
      preMaximizePctRef.current = previewHeightPct
      setPreviewHeightPct(100)
    }
  }

  const activeTerminalCount = useMemo(
    () => terminals.filter((t) => t.status !== "closed").length,
    [terminals]
  )
  const runningSubagentCount = useMemo(
    () => subagents.filter((s) => s.status === "running").length,
    [subagents]
  )

  const fullTree = useMemo(() => buildFileTree(sandboxFiles), [sandboxFiles])
  const visibleTree = useMemo(() => filterTree(fullTree, search), [fullTree, search])
  const allDirPaths = useMemo(() => collectAllDirPaths(fullTree), [fullTree])

  const fileCount = useMemo(
    () => sandboxFiles.filter((f) => f.type === "file").length,
    [sandboxFiles]
  )
  const trackedCount = useMemo(
    () => sandboxFiles.filter((f) => f.type === "file" && f.tracked).length,
    [sandboxFiles]
  )
  const hasFollowg = useMemo(
    () => sandboxFiles.some((f) => f.path === "temp/.followg"),
    [sandboxFiles]
  )
  const hasIgnoreg = useMemo(
    () => sandboxFiles.some((f) => f.path === "temp/.ignoreg"),
    [sandboxFiles]
  )

  // Reset expanded folders cleanly when switching sessions
  useEffect(() => {
    setExpandedDirs(new Set())
    setSearch("")
  }, [activeSessionId])

  useEffect(() => {
    setImgDims(null)
    setMdMode("rendered")
  }, [previewFile?.path])

  const isSearching = search.trim().length > 0
  const allExpanded = allDirPaths.length > 0 && allDirPaths.every((p) => expandedDirs.has(p))

  function toggleDir(dirPath: string) {
    setExpandedDirs((prev) => {
      const next = new Set(prev)
      if (next.has(dirPath)) next.delete(dirPath)
      else next.add(dirPath)
      return next
    })
  }

  function toggleExpandAll() {
    if (allExpanded) {
      setExpandedDirs(new Set())
    } else {
      setExpandedDirs(new Set(allDirPaths))
    }
  }

  function prepareNativeDrag(node: TreeNode) {
    if (!activeSessionId || !window.lessgravityDesktop?.sandboxPrepareDrag) return
    const cacheKey = `${activeSessionId}:${node.path}`
    const url = client.buildUrl(
      `/api/sessions/${activeSessionId}/files/raw?path=${encodeURIComponent(node.path)}`
    )
    window.lessgravityDesktop
      .sandboxPrepareDrag({
        cacheKey,
        url,
        authToken: client.apiKey,
        fileName: node.name,
      })
      .catch(() => {})
  }

  function handleFileDragStart(e: React.DragEvent, node: TreeNode) {
    if (!activeSessionId) return
    const cacheKey = `${activeSessionId}:${node.path}`

    // Always attach HTML5 sandbox payload so dropping into Chat works everywhere (Web + Electron)
    e.dataTransfer.setData(
      SANDBOX_DRAG_MIME,
      JSON.stringify({
        sessionId: activeSessionId,
        path: node.path,
        name: node.name,
        size: node.size,
      })
    )
    e.dataTransfer.setData("text/plain", node.path)
    e.dataTransfer.effectAllowed = "copy"

    // In Electron Desktop, launch a real native OS file drag (works into Finder, Explorer,
    // Telegram, Slack, VS Code, Desktop, AND back into Lessgravity Chat!) when cached locally.
    if (window.lessgravityDesktop?.sandboxStartNativeDrag) {
      const started = window.lessgravityDesktop.sandboxStartNativeDrag({ cacheKey })
      if (started) {
        e.preventDefault()
      }
    }
  }

  const desktopPlatform =
    window.lessgravityDesktop?.platform ||
    (typeof navigator !== "undefined" && /mac/i.test(navigator.userAgent)
      ? "darwin"
      : typeof navigator !== "undefined" && /win/i.test(navigator.userAgent)
        ? "win32"
        : "linux")
  const revealLabel =
    desktopPlatform === "darwin"
      ? L("Показать в Finder", "Reveal in Finder")
      : desktopPlatform === "win32"
        ? L("Показать в Проводнике", "Show in File Explorer")
        : L("Показать в файловом менеджере", "Reveal in File Manager")

  async function handleRevealInFolder(node: TreeNode) {
    if (!activeSessionId || !window.lessgravityDesktop?.revealSandboxFile) return
    const rawUrl =
      node.type === "file"
        ? client.buildUrl(
            `/api/sessions/${activeSessionId}/files/raw?path=${encodeURIComponent(node.path)}`
          )
        : undefined
    const res = await window.lessgravityDesktop.revealSandboxFile({
      sessionId: activeSessionId,
      relPath: node.path,
      isDir: node.type === "dir",
      pcPath: node.pcPath,
      tempDirPath,
      projectRootPath,
      sandboxPath,
      rawUrl,
      authToken: client.apiKey,
    })
    if (!res?.ok) {
      toast.error(res?.error || L("Не удалось открыть расположение файла", "Failed to reveal file location"))
    }
  }

  function renderNodes(nodes: TreeNode[], depth: number) {
    return nodes.map((node) => {
      const indentPx = 8 + depth * 14
      if (node.type === "dir") {
        const isOpen = isSearching || expandedDirs.has(node.path)
        const isTemp = node.path === "temp"
        return (
          <div key={node.path}>
            <div
              style={{ paddingLeft: indentPx }}
              onContextMenu={(event) =>
                openContextMenu(
                  event,
                  [
                    {
                      label: isOpen ? L("Свернуть папку", "Collapse folder") : L("Развернуть папку", "Expand folder"),
                      onSelect: () => toggleDir(node.path),
                    },
                    ...(window.lessgravityDesktop?.revealSandboxFile
                      ? [
                          {
                            label: revealLabel,
                            icon: <FolderOpen className="w-3.5 h-3.5" />,
                            onSelect: () => {
                              handleRevealInFolder(node).catch(() => {})
                            },
                          },
                        ]
                      : []),
                    {
                      label: L("Копировать путь", "Copy path"),
                      icon: <Link2 className="w-3.5 h-3.5" />,
                      onSelect: () => copyText(node.path, L("Путь скопирован", "Path copied")),
                    },
                    {
                      label: L("Удалить папку со всем содержимым", "Delete folder and all contents"),
                      separatorBefore: true,
                      danger: true,
                      disabled: isTemp,
                      onSelect: () => {
                        if (
                          window.confirm(
                            L(
                              `Удалить папку «${node.path}» со всем содержимым?`,
                              `Delete folder "${node.path}" and all its contents?`
                            )
                          )
                        ) {
                          onDeleteFile(node.path)
                        }
                      },
                    },
                  ],
                  { title: node.name, subtitle: node.path }
                )
              }
              className="w-full group flex items-center gap-1.5 pr-2 py-1 rounded-md hover:bg-white/[0.06] transition"
              title={node.path}
            >
              <button
                type="button"
                onClick={() => toggleDir(node.path)}
                className="lg-plain-hit flex items-center gap-1.5 min-w-0 flex-1 text-left cursor-pointer"
              >
                <ChevronRight
                  className={`w-3.5 h-3.5 text-zinc-500 shrink-0 transition-transform duration-300 ease-[cubic-bezier(0.16,1,0.3,1)] ${
                    isOpen ? "rotate-90 text-zinc-300" : ""
                  }`}
                />
                {isOpen ? (
                  <FolderOpen
                    className={`w-3.5 h-3.5 shrink-0 ${isTemp ? "text-violet-400" : "text-amber-400/85"}`}
                  />
                ) : (
                  <Folder
                    className={`w-3.5 h-3.5 shrink-0 ${isTemp ? "text-violet-400" : "text-amber-400/85"}`}
                  />
                )}
                <span className="text-[12px] text-zinc-200 truncate flex-1 font-medium">
                  {node.name}
                </span>
              </button>
              {node.children.length > 0 && (
                <span className="text-[10px] text-zinc-600 group-hover:text-zinc-400 tabular-nums shrink-0">
                  {node.children.length}
                </span>
              )}
              {!isTemp && (
                <button
                  type="button"
                  onClick={() => {
                    const ok = window.confirm(
                      `${L(
                        `Удалить папку «${node.path}» со всем содержимым?`,
                        `Delete folder "${node.path}" and all its contents?`
                      )}${
                        node.children.some((c) => c.type === "file" && c.tracked)
                          ? L(
                              "\nОтслеживаемые файлы будут удалены и с ПК.",
                              "\nTracked files will also be deleted from your PC."
                            )
                          : ""
                      }`
                    )
                    if (ok) onDeleteFile(node.path)
                  }}
                  className="hidden group-hover:inline-flex p-0.5 rounded text-zinc-500 hover:text-rose-400 hover:bg-white/[0.06] transition cursor-pointer shrink-0"
                  title={L("Удалить папку со всем содержимым", "Delete folder and all contents")}
                >
                  <Trash2 className="w-3 h-3" />
                </button>
              )}
            </div>
            {isOpen && (
              <div className="relative lg-accordion-reveal">
                {/* Subtle vertical tree indent guide */}
                <div
                  style={{ left: indentPx + 6 }}
                  className="pointer-events-none absolute top-0 bottom-0 w-px bg-white/[0.06]"
                />
                {node.children.length === 0 ? (
                  <div
                    style={{ paddingLeft: indentPx + 22 }}
                    className="py-1 text-[11px] italic text-zinc-600"
                  >
                    {L("Пусто", "Empty")}
                  </div>
                ) : (
                  renderNodes(node.children, depth + 1)
                )}
              </div>
            )}
          </div>
        )
      }

      const isSelected = previewFile?.path === node.path
      const isFollowg = node.path === "temp/.followg"
      const isIgnoreg = node.path === "temp/.ignoreg"
      return (
        <div
          key={node.path}
          draggable
          onMouseEnter={() => prepareNativeDrag(node)}
          onMouseDown={() => prepareNativeDrag(node)}
          onDragStart={(e) => handleFileDragStart(e, node)}
          style={{ paddingLeft: indentPx + 10 }}
          onContextMenu={(event) =>
            openContextMenu(
              event,
              [
                {
                  label: L("Открыть предпросмотр", "Open preview"),
                  icon: <Eye className="w-3.5 h-3.5" />,
                  onSelect: () => onOpenFile(node.path, node.size),
                },
                {
                  label: L("Прикрепить в чат", "Attach to chat"),
                  icon: <Paperclip className="w-3.5 h-3.5" />,
                  onSelect: () => onAttachFileToChat(node.path, node.name),
                },
                {
                  label: L("Скачать файл", "Download file"),
                  icon: <Download className="w-3.5 h-3.5" />,
                  onSelect: () => onDownloadFile(node.path),
                },
                ...(window.lessgravityDesktop?.revealSandboxFile
                  ? [
                      {
                        label: revealLabel,
                        icon: <FolderOpen className="w-3.5 h-3.5" />,
                        onSelect: () => {
                          handleRevealInFolder(node).catch(() => {})
                        },
                      },
                    ]
                  : []),
                {
                  label: L("Копировать путь", "Copy path"),
                  separatorBefore: true,
                  icon: <Link2 className="w-3.5 h-3.5" />,
                  onSelect: () => copyText(node.path, L("Путь скопирован", "Path copied")),
                },
                {
                  label: L("Копировать имя", "Copy name"),
                  onSelect: () => copyText(node.name, L("Имя скопировано", "Name copied")),
                },
                ...(node.pcPath
                  ? [
                      {
                        label: L("Копировать путь на ПК", "Copy PC path"),
                        onSelect: () => copyText(node.pcPath!, L("Путь на ПК скопирован", "PC path copied")),
                      },
                    ]
                  : []),
                {
                  label: node.tracked
                    ? L("Удалить отовсюду (и с ПК)", "Delete everywhere (including PC)")
                    : L("Удалить файл", "Delete file"),
                  separatorBefore: true,
                  danger: true,
                  onSelect: () => onDeleteFile(node.path),
                },
              ],
              { title: node.name, subtitle: `${node.path}${node.tracked ? ` · ↔ ${L("ПК", "PC")}` : ""}` }
            )
          }
          className={`group flex items-center gap-1 pr-2 py-1 rounded-md transition cursor-grab active:cursor-grabbing ${
            isSelected
              ? "bg-violet-500/20 text-white"
              : "hover:bg-white/[0.05] text-zinc-300"
          }`}
        >
          <GripVertical className="w-2.5 h-2.5 text-zinc-700 group-hover:text-zinc-400 shrink-0" />
          <button
            type="button"
            onClick={() => onOpenFile(node.path, node.size)}
            className="lg-plain-hit flex items-center gap-1.5 min-w-0 flex-1 text-left cursor-pointer"
            title={`${node.pcPath ? `${node.path} ↔ ${node.pcPath}` : node.path}\n${L(
              "Перетащите файл в чат или в Finder/Explorer",
              "Drag file into chat or Finder/Explorer"
            )}`}
          >
            <FileIcon name={node.name} />
            <span
              className={`text-[12px] truncate ${
                isFollowg
                  ? "text-cyan-300 font-medium"
                  : isIgnoreg
                    ? "text-amber-300 font-medium"
                    : isSelected
                      ? "text-white font-medium"
                      : "text-zinc-300"
              }`}
            >
              {node.name}
            </span>
          </button>

          {node.tracked && (
            <span
              className="text-cyan-400/90 shrink-0"
              title={`${L("Синхронизируется с ПК:", "Synced with PC:")} ${node.pcPath || node.path}`}
            >
              <Link2 className="w-3 h-3" />
            </span>
          )}

          <span className="text-[10px] font-mono text-zinc-500 tabular-nums shrink-0 group-hover:hidden">
            {formatAttachmentSize(node.size)}
          </span>

          <div className="hidden group-hover:inline-flex items-center gap-0.5 shrink-0">
            <button
              type="button"
              onClick={() => onDownloadFile(node.path)}
              className="p-0.5 rounded text-zinc-500 hover:text-cyan-300 hover:bg-white/[0.06] transition cursor-pointer"
              title={L("Скачать файл", "Download file")}
            >
              <Download className="w-3 h-3" />
            </button>
            <button
              type="button"
              onClick={() => onDeleteFile(node.path)}
              className="p-0.5 rounded text-zinc-500 hover:text-rose-400 hover:bg-white/[0.06] transition cursor-pointer"
              title={
                node.tracked
                  ? L("Удалить отовсюду (из песочницы и с ПК)", "Delete everywhere (from sandbox and PC)")
                  : L("Удалить файл", "Delete file")
              }
            >
              <Trash2 className="w-3 h-3" />
            </button>
          </div>
        </div>
      )
    })
  }

  return (
    <div
      ref={panelRef}
      style={fullWidth || expandedFullChat ? undefined : { width }}
      className={`${
        fullWidth ? "w-full h-full" : expandedFullChat ? "flex-1 min-w-0 h-full" : "shrink-0"
      } relative z-[35] border-l border-white/[0.07] bg-[#0c0d14] flex flex-col min-w-0 overflow-hidden lg-panel-right`}
    >
      {/* Header with Files / Git / Terminals / Subagents switcher (balanced compact pills so labels never clip) */}
      <div className="px-2 py-2 border-b border-white/[0.06] flex items-center justify-between gap-1 min-w-0 shrink-0">
        {showSessionsOpenButton && onOpenSessionsPane && (
          <button
            type="button"
            onClick={onOpenSessionsPane}
            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-white/[0.1] bg-[#131522] hover:bg-[#1a1d30] text-xs font-medium text-zinc-200 hover:text-white transition cursor-pointer shrink-0 mr-0.5"
            title={L("Открыть панель сессий", "Open sessions sidebar")}
          >
            <PanelLeftOpen className="w-3.5 h-3.5 text-violet-400" />
            {sessionsCount > 0 && (
              <span className="px-1 rounded bg-violet-500/20 text-violet-300 font-mono text-[10px]">
                {sessionsCount}
              </span>
            )}
          </button>
        )}
        <div className="flex-1 min-w-0 flex items-center gap-0.5 p-0.5 rounded-lg bg-[#090a10] border border-white/[0.06]">
          {canUseSandbox && (
            <>
              <button
                type="button"
                onClick={() => setActiveTab("files")}
                title={`${L("Файлы", "Files")} (${fileCount})`}
                className={`flex-1 min-w-0 inline-flex items-center justify-center gap-1 px-1.5 py-1 rounded-md text-[11px] font-medium transition cursor-pointer whitespace-nowrap ${
                  activeTab === "files"
                    ? "bg-violet-600/25 text-white border border-violet-500/35"
                    : "text-zinc-400 hover:text-zinc-200 border border-transparent"
                }`}
              >
                <FileCode2 className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
                <span className="truncate">{L("Файлы", "Files")}</span>
                {fileCount > 0 && (
                  <span className="px-1 rounded bg-cyan-500/15 text-cyan-300 text-[9px] font-mono tabular-nums shrink-0">
                    {fileCount}
                  </span>
                )}
              </button>
              <button
                type="button"
                onClick={() => setActiveTab("git")}
                title={
                  (gitDirtyCount ?? 0) > 0
                    ? L(`Git (${gitDirtyCount} изм.)`, `Git (${gitDirtyCount} changed)`)
                    : "Git"
                }
                className={`flex-1 min-w-0 inline-flex items-center justify-center gap-1 px-1.5 py-1 rounded-md text-[11px] font-medium transition cursor-pointer whitespace-nowrap ${
                  activeTab === "git"
                    ? "bg-violet-600/25 text-white border border-violet-500/35"
                    : "text-zinc-400 hover:text-zinc-200 border border-transparent"
                }`}
              >
                <GitBranch className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                <span className="truncate">Git</span>
                {(gitDirtyCount ?? 0) > 0 && (
                  <span className="px-1 rounded bg-amber-500/20 text-amber-300 text-[9px] font-mono tabular-nums shrink-0">
                    {gitDirtyCount}
                  </span>
                )}
              </button>
              <button
                type="button"
                onClick={() => setActiveTab("terminals")}
                title={
                  activeTerminalCount > 0
                    ? `${L("Терминалы", "Terminals")} (${activeTerminalCount})`
                    : L("Терминалы", "Terminals")
                }
                className={`flex-1 min-w-0 inline-flex items-center justify-center gap-1 px-1.5 py-1 rounded-md text-[11px] font-medium transition cursor-pointer whitespace-nowrap ${
                  activeTab === "terminals"
                    ? "bg-violet-600/25 text-white border border-violet-500/35"
                    : "text-zinc-400 hover:text-zinc-200 border border-transparent"
                }`}
              >
                <Terminal className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                <span className="truncate">{L("Терминалы", "Terminals")}</span>
                {activeTerminalCount > 0 && (
                  <span className="px-1 rounded bg-emerald-500/20 text-emerald-300 text-[9px] font-mono tabular-nums shrink-0">
                    {activeTerminalCount}
                  </span>
                )}
              </button>
            </>
          )}
          <button
            type="button"
            onClick={handleSubagentsHeaderClick}
            title={
              activeSubagentTabId
                ? L("Нажмите ещё раз, чтобы вернуться к списку сабагентов", "Click again to return to subagents list")
                : runningSubagentCount > 0
                  ? L(
                      `Сабагенты (${runningSubagentCount} активн. / всего ${subagents.length})`,
                      `Subagents (${runningSubagentCount} active / ${subagents.length} total)`
                    )
                  : `${L("Сабагенты", "Subagents")} (${subagents.length})`
            }
            className={`flex-1 min-w-0 inline-flex items-center justify-center gap-1 px-1.5 py-1 rounded-md text-[11px] font-medium transition cursor-pointer whitespace-nowrap ${
              isSubagentsSection
                ? "bg-violet-600/25 text-white border border-violet-500/35"
                : "text-zinc-400 hover:text-zinc-200 border border-transparent"
            }`}
          >
            <Bot
              className={`w-3.5 h-3.5 shrink-0 ${
                runningSubagentCount > 0
                  ? "text-violet-300 animate-pulse"
                  : isSubagentsSection
                    ? "text-violet-300"
                    : "text-zinc-400"
              }`}
            />
            <span className="truncate">{L("Сабагенты", "Subagents")}</span>
            {(runningSubagentCount > 0 || subagents.length > 0) && (
              <span
                className={`px-1 rounded text-[9px] font-mono tabular-nums shrink-0 ${
                  isSubagentsSection
                    ? "bg-violet-500/25 text-violet-100"
                    : "bg-white/[0.08] text-zinc-200"
                }`}
              >
                {runningSubagentCount > 0 ? runningSubagentCount : subagents.length}
              </span>
            )}
          </button>
        </div>
        {onToggleExpandWidth && !fullWidth && (
          <button
            type="button"
            onClick={onToggleExpandWidth}
            className={`inline-flex items-center gap-1 rounded-lg transition cursor-pointer shrink-0 ${
              isWideExpanded
                ? "px-2 py-1 bg-violet-600/20 hover:bg-violet-600/30 border border-violet-500/35 text-violet-100 text-[11px] font-medium"
                : "p-1.5 text-zinc-500 hover:text-zinc-200 hover:bg-white/[0.06]"
            }`}
            title={
              isWideExpanded
                ? L("Вернуть раздельный вид с чатом", "Restore split view with chat")
                : L("Развернуть панель на весь чат", "Expand panel to cover entire chat")
            }
          >
            {isWideExpanded ? (
              <>
                <Minimize2 className="w-3.5 h-3.5" />
                <span>{L("Чат", "Chat")}</span>
              </>
            ) : (
              <Maximize2 className="w-3.5 h-3.5" />
            )}
          </button>
        )}
        <button
          type="button"
          onClick={onClose}
          className="p-1.5 rounded-lg text-zinc-500 hover:text-zinc-200 hover:bg-white/[0.06] transition cursor-pointer shrink-0"
          title={L("Скрыть правую панель", "Hide right sidebar")}
        >
          <PanelRightClose className="w-3.5 h-3.5" />
        </button>
      </div>

      {isSubagentsSection && openSubagentTabs.length > 0 && (
        <div className="px-2 py-1 border-b border-white/[0.06] bg-[#0a0b11] flex items-center gap-1 overflow-x-auto no-scrollbar shrink-0">
          <button
            type="button"
            onClick={() => setActiveTab("subagents")}
            className={`inline-flex items-center gap-1 px-2 py-1 rounded-md border text-[11px] shrink-0 transition cursor-pointer ${
              activeTab === "subagents"
                ? "bg-violet-600/20 border-violet-500/40 text-white font-medium"
                : "bg-white/[0.03] border-white/[0.06] text-zinc-400 hover:text-zinc-200 hover:bg-white/[0.06]"
            }`}
            title={L("Список всех сабагентов", "All subagents list")}
          >
            <Bot className="w-3 h-3 shrink-0" />
            <span>{L("Все", "All")}</span>
          </button>
          {openSubagentTabs.map((sub) => {
            const tabKey: SandboxInspectorTab = `subagent:${sub.subagentId}`
            const isTabActive = activeTab === tabKey
            return (
              <div
                key={sub.subagentId}
                role="button"
                tabIndex={0}
                onClick={() => {
                  onSelectSubagent?.(sub.subagentId)
                  setActiveTab(tabKey)
                }}
                onKeyDown={(event) => {
                  if (event.key === "Enter" || event.key === " ") {
                    event.preventDefault()
                    onSelectSubagent?.(sub.subagentId)
                    setActiveTab(tabKey)
                  }
                }}
                title={`${sub.role || sub.name} (${sub.model})`}
                className={`group/subtab inline-flex items-center gap-1.5 pl-2 pr-1 py-1 rounded-md border text-[11px] max-w-[180px] shrink-0 transition cursor-pointer ${
                  isTabActive
                    ? "bg-violet-600/20 border-violet-500/40 text-white"
                    : "bg-white/[0.03] border-white/[0.06] text-zinc-400 hover:text-zinc-200 hover:bg-white/[0.06]"
                }`}
              >
                <span
                  className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                    sub.status === "running"
                      ? "bg-violet-400 animate-pulse"
                      : sub.status === "error"
                        ? "bg-rose-400"
                        : "bg-emerald-400"
                  }`}
                />
                <span className="truncate font-medium">{sub.role || sub.name}</span>
                <button
                  type="button"
                  onClick={(event) => {
                    event.stopPropagation()
                    onCloseSubagentTab?.(sub.subagentId)
                  }}
                  className="p-0.5 rounded hover:bg-white/[0.12] text-zinc-500 hover:text-zinc-100 cursor-pointer shrink-0 transition"
                  title={L("Закрыть вкладку", "Close tab")}
                  aria-label={L("Закрыть вкладку сабагента", "Close subagent tab")}
                >
                  <X className="w-3 h-3" />
                </button>
              </div>
            )
          })}
        </div>
      )}

      {activeSubagentRun ? (
        <div className="flex-1 min-h-0 flex flex-col overflow-hidden lg-tab-reveal">
          <Suspense
            fallback={
              <div className="flex-1 flex items-center justify-center text-zinc-500 text-xs">
                <Loader2 className="w-4 h-4 animate-spin" />
              </div>
            }
          >
            <SubagentMiniChatView
              run={activeSubagentRun}
              detail={
                selectedSubagentDetail && selectedSubagentDetail.subagentId === activeSubagentRun.subagentId
                  ? selectedSubagentDetail
                  : null
              }
              loadingDetail={loadingSubagentDetail}
              liveBuffer={subagentLiveBuffers[activeSubagentRun.subagentId]}
              peerMessages={subagentPeerMessages}
              terminals={terminals}
              onStopSubagent={onStopSubagent}
              onCloseTab={onCloseSubagentTab}
              onOpenFile={onOpenChatFile}
              onOpenLightbox={onOpenLightbox}
              onInspectTerminal={onInspectTerminal}
            />
          </Suspense>
        </div>
      ) : activeTab === "git" && canUseSandbox ? (
        <div className="flex-1 min-h-0 flex flex-col overflow-hidden lg-tab-reveal">
          <Suspense
            fallback={
              <div className="flex-1 flex items-center justify-center text-zinc-500 text-xs">
                <Loader2 className="w-4 h-4 animate-spin" />
              </div>
            }
          >
            <GitPanel
              client={client}
              sessionId={activeSessionId}
              refreshTick={gitRefreshTick}
              onChanged={onGitChanged}
              onOpenGitSettings={onOpenGitSettings}
            />
          </Suspense>
        </div>
      ) : activeTab === "terminals" && canUseSandbox ? (
        <div className="flex-1 min-h-0 flex flex-col overflow-hidden lg-tab-reveal">
          <Suspense
            fallback={
              <div className="flex-1 flex items-center justify-center text-zinc-500 text-xs">
                <Loader2 className="w-4 h-4 animate-spin" />
              </div>
            }
          >
            <TerminalPanel
              client={client}
              sessionId={activeSessionId}
              terminals={terminals}
              pcOnline={pcOnline}
              preferredTerminalId={selectedTerminalId}
              onTerminalsChange={onTerminalsChange}
            />
          </Suspense>
        </div>
      ) : activeTab === "subagents" || !canUseSandbox ? (
        <div className="flex-1 min-h-0 flex flex-col overflow-hidden lg-tab-reveal">
          <Suspense
            fallback={
              <div className="flex-1 flex items-center justify-center text-zinc-500 text-xs">
                <Loader2 className="w-4 h-4 animate-spin" />
              </div>
            }
          >
            <SubagentsPanel
              client={client}
              sessionId={activeSessionId}
              runs={subagents}
              peerMessages={subagentPeerMessages}
              openTabIds={openSubagentTabIds}
              selectedSubagentId={selectedSubagentId}
              onOpenSubagentTab={(id) => {
                if (onOpenSubagentTab) {
                  onOpenSubagentTab(id)
                } else {
                  onSelectSubagent?.(id)
                  setActiveTab(`subagent:${id}`)
                }
              }}
              onStopSubagent={onStopSubagent}
            />
          </Suspense>
        </div>
      ) : (
        <div className="flex-1 flex flex-col overflow-hidden lg-tab-reveal">
          {/* Compact Explorer Toolbar: Filter + Expand/Collapse + .followg + Sync */}
          <div className="px-2 py-1.5 border-b border-white/[0.05] flex items-center gap-1">
            <div className="relative flex-1 min-w-0">
              <Search className="w-3 h-3 text-zinc-500 absolute left-2 top-1/2 -translate-y-1/2" />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                spellCheck={false}
                placeholder={L("Поиск файлов...", "Search files...")}
                className="w-full rounded-md bg-[#090a10] border border-white/[0.07] pl-6 pr-5 py-1 text-[11px] text-zinc-200 placeholder:text-zinc-500 focus:outline-none focus:border-violet-500/50"
              />
              {search && (
                <button
                  type="button"
                  onClick={() => setSearch("")}
                  className="absolute right-1.5 top-1/2 -translate-y-1/2 text-zinc-500 hover:text-zinc-200 cursor-pointer"
                >
                  <X className="w-3 h-3" />
                </button>
              )}
            </div>
            <button
              type="button"
              onClick={toggleExpandAll}
              className="p-1.5 rounded-md text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.06] transition cursor-pointer shrink-0"
              title={allExpanded ? L("Свернуть все папки", "Collapse all folders") : L("Развернуть все папки", "Expand all folders")}
            >
              {allExpanded ? (
                <ChevronsDownUp className="w-3.5 h-3.5" />
              ) : (
                <ChevronsUpDown className="w-3.5 h-3.5" />
              )}
            </button>
            {(Boolean(window.lessgravityDesktop) || pcOnline || hasFollowg) && (
              <button
                type="button"
                onClick={onOpenOrCreateFollowg}
                className="p-1.5 rounded-md text-zinc-400 hover:text-cyan-300 hover:bg-white/[0.06] transition cursor-pointer shrink-0"
                title={
                  hasFollowg
                    ? L("Открыть temp/.followg (файлы синхронизации)", "Open temp/.followg (sync files)")
                    : L("Создать temp/.followg", "Create temp/.followg")
                }
              >
                <Link2 className="w-3.5 h-3.5" />
              </button>
            )}
            <button
              type="button"
              onClick={onOpenOrCreateIgnoreg}
              className="p-1.5 rounded-md text-zinc-400 hover:text-amber-300 hover:bg-white/[0.06] transition cursor-pointer shrink-0"
              title={
                hasIgnoreg
                  ? L("Открыть temp/.ignoreg (правила исключений)", "Open temp/.ignoreg (ignore rules)")
                  : L("Создать temp/.ignoreg", "Create temp/.ignoreg")
              }
            >
              <Filter className="w-3.5 h-3.5" />
            </button>
            {(Boolean(window.lessgravityDesktop) || pcOnline || hasFollowg) && (
              <button
                type="button"
                disabled={syncingFollowg || !activeSessionId}
                onClick={onSyncFollowg}
                className="p-1.5 rounded-md text-cyan-300 hover:bg-white/[0.06] disabled:opacity-40 transition cursor-pointer shrink-0"
                title={
                  trackedCount > 0
                    ? L(
                        `Синхронизировать с ПК (${trackedCount} файл.)`,
                        `Sync with PC (${trackedCount} ${trackedCount === 1 ? "file" : "files"})`
                      )
                    : L("Синхронизировать файлы из temp/.followg с ПК", "Sync files from temp/.followg with PC")
                }
              >
                <RefreshCw className={`w-3.5 h-3.5 ${syncingFollowg ? "animate-spin" : ""}`} />
              </button>
            )}
          </div>

          {/* Split container: File Tree + Resizable Preview (1:1 cursor-locked drag up to 100% height) */}
          <div ref={filesTabContainerRef} className="flex-1 min-h-0 flex flex-col overflow-hidden">
            {/* Nested File Tree (always mounted with flex-1 min-h-0 so height shrinks smoothly to 0 without jumps) */}
            <div className="flex-1 min-h-0 overflow-y-auto px-1.5 py-1.5 select-none">
              {visibleTree.length === 0 ? (
                <div className="p-5 text-center text-xs text-zinc-500">
                  {isSearching
                    ? L("Файлы не найдены", "No files found")
                    : L("Файлы песочницы появятся здесь.", "Sandbox files will appear here.")}
                </div>
              ) : (
                renderNodes(visibleTree, 0)
              )}
            </div>

            {/* Native Multi-Format File Preview / .followg & .ignoreg Inline Editor */}
            {previewFile && (
              <div
                ref={previewPaneRef}
                style={{ height: `${previewHeightPct}%` }}
                className="shrink-0 min-h-[120px] max-h-full bg-[#08090e] flex flex-col overflow-hidden"
              >
                {/* Vertical Drag Resize Bar */}
                <div
                  role="separator"
                  aria-orientation="horizontal"
                  onPointerDown={handlePreviewResizePointerDown}
                  onPointerMove={handlePreviewResizePointerMove}
                  onPointerUp={endPreviewResize}
                  onPointerCancel={endPreviewResize}
                  onDoubleClick={toggleMaximizePreviewHeight}
                  title={L(
                    "Потяните для изменения высоты просмотра (двойной клик — на максимум/вернуть)",
                    "Drag to resize preview height (double-click to maximize/restore)"
                  )}
                  className={`h-2.5 shrink-0 cursor-row-resize touch-none flex items-center justify-center border-t transition-colors group ${
                    resizingPreview
                      ? "border-white/35 bg-white/[0.08]"
                      : "border-white/[0.08] hover:border-white/[0.22] hover:bg-white/[0.04]"
                  }`}
                >
                  <span
                    className={`w-9 h-[3px] rounded-full transition-colors ${
                      resizingPreview ? "bg-white/60" : "bg-white/[0.15] group-hover:bg-white/40"
                    }`}
                  />
                </div>
              <div className="px-2.5 py-1.5 border-b border-white/[0.06] flex items-center justify-between gap-2 text-[11px] font-mono text-violet-300">
                <span className="truncate" title={previewFile.path}>
                  {previewFile.path}
                </span>
                <div className="flex items-center gap-1 shrink-0">
                  {previewFile.kind === "markdown" && (
                    <button
                      type="button"
                      onClick={() => setMdMode((m) => (m === "rendered" ? "code" : "rendered"))}
                      className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-white/[0.06] hover:bg-white/[0.12] text-[10px] font-sans text-zinc-200 cursor-pointer"
                      title={
                        mdMode === "rendered"
                          ? L("Показать исходный Markdown", "Show raw Markdown")
                          : L("Показать предпросмотр Markdown", "Show rendered Markdown")
                      }
                    >
                      {mdMode === "rendered" ? (
                        <>
                          <Code2 className="w-3 h-3" /> {L("Код", "Code")}
                        </>
                      ) : (
                        <>
                          <Eye className="w-3 h-3" /> {L("Вид", "Preview")}
                        </>
                      )}
                    </button>
                  )}
                  {previewFile.kind === "image" && previewFile.blobUrl && onOpenLightbox && (
                    <button
                      type="button"
                      onClick={() =>
                        onOpenLightbox({
                          src: previewFile.blobUrl!,
                          name: previewFile.path.split("/").pop() || previewFile.path,
                        })
                      }
                      className="p-1 rounded hover:bg-white/[0.08] text-zinc-400 hover:text-white cursor-pointer"
                      title={L("Открыть на весь экран", "Open full screen")}
                    >
                      <Maximize2 className="w-3 h-3" />
                    </button>
                  )}
                  {previewFile.pcPath && window.lessgravityDesktop?.showItemInFolder && (
                    <button
                      type="button"
                      onClick={() => {
                        window.lessgravityDesktop
                          ?.showItemInFolder?.(previewFile.pcPath!)
                          .then((res) => {
                            if (res && !res.ok) {
                              toast.error(
                                res.error || L("Не удалось открыть расположение файла", "Failed to reveal file location")
                              )
                            }
                          })
                          .catch(() => {})
                      }}
                      className="p-1 rounded hover:bg-white/[0.08] text-zinc-400 hover:text-amber-300 cursor-pointer"
                      title={revealLabel}
                    >
                      <FolderOpen className="w-3 h-3" />
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      if (previewFile.pcPath && (previewFile.content !== undefined || previewFile.blobUrl)) {
                        const fileName = previewFile.path.split("/").pop() || "file"
                        const a = document.createElement("a")
                        if (previewFile.blobUrl) {
                          a.href = previewFile.blobUrl
                        } else {
                          const blob = new Blob([previewFile.content || ""], { type: "text/plain;charset=utf-8" })
                          a.href = URL.createObjectURL(blob)
                          setTimeout(() => URL.revokeObjectURL(a.href), 5_000)
                        }
                        a.download = fileName
                        a.click()
                        return
                      }
                      onDownloadFile(previewFile.path)
                    }}
                    className="p-1 rounded hover:bg-white/[0.08] text-zinc-400 hover:text-cyan-300 cursor-pointer"
                    title={L("Скачать файл", "Download file")}
                  >
                    <Download className="w-3 h-3" />
                  </button>
                  {(previewFile.path === "temp/.followg" || previewFile.path === "temp/.ignoreg") &&
                    editableDraft !== null && (
                      <button
                        type="button"
                        disabled={savingDraft}
                        onClick={onSaveEditableDraft}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-violet-600 hover:bg-violet-500 disabled:opacity-45 text-[10px] font-sans font-semibold text-white cursor-pointer"
                      >
                        <Save className="w-3 h-3" />
                        {savingDraft
                          ? L("Сохранение...", "Saving...")
                          : previewFile.path === "temp/.followg"
                            ? L("Сохранить и синхр.", "Save & sync")
                            : L("Сохранить", "Save")}
                      </button>
                    )}
                  <button
                    type="button"
                    onClick={toggleMaximizePreviewHeight}
                    className="p-1 rounded hover:bg-white/[0.08] text-zinc-400 hover:text-white cursor-pointer"
                    title={
                      previewHeightPct >= 98
                        ? L("Свернуть высоту просмотра", "Restore preview height")
                        : L("Развернуть просмотр на всю высоту", "Maximize preview height")
                    }
                  >
                    {previewHeightPct >= 98 ? (
                      <Minimize2 className="w-3 h-3" />
                    ) : (
                      <Maximize2 className="w-3 h-3" />
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={onClosePreview}
                    className="p-0.5 text-zinc-500 hover:text-white cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              {previewFile.loading ? (
                <BootSplash
                  variant="compact"
                  title={L("Предпросмотр", "Preview")}
                  subtitle={L("Загрузка файла...", "Loading file...")}
                />
              ) : previewFile.error ? (
                <div className="flex-1 flex flex-col items-center justify-center p-4 text-center gap-2">
                  <div className="text-xs text-rose-300">{previewFile.error}</div>
                  <button
                    type="button"
                    onClick={() => onDownloadFile(previewFile.path)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/[0.07] hover:bg-white/[0.12] text-xs text-zinc-100 cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" /> {L("Скачать файл", "Download file")}
                  </button>
                </div>
              ) : (previewFile.path === "temp/.followg" || previewFile.path === "temp/.ignoreg") &&
                editableDraft !== null ? (
                <textarea
                  value={editableDraft}
                  onChange={(e) => onEditableDraftChange(e.target.value)}
                  spellCheck={false}
                  className={`flex-1 w-full resize-none bg-transparent p-3 text-[11px] font-mono focus:outline-none ${
                    previewFile.path === "temp/.ignoreg" ? "text-amber-200" : "text-cyan-200"
                  }`}
                  placeholder={
                    previewFile.path === "temp/.ignoreg"
                      ? L(
                          "Шаблоны игнорируемых папок и файлов (node_modules/, *.log, dist/)...",
                          "Ignored folder & file patterns (node_modules/, *.log, dist/)..."
                        )
                      : L("Один путь к файлу на строку...", "One file path per line...")
                  }
                />
              ) : previewFile.kind === "image" && previewFile.blobUrl ? (
                <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
                  <div
                    className="flex-1 min-h-0 overflow-auto flex items-center justify-center p-3"
                    style={{
                      backgroundImage:
                        "linear-gradient(45deg, rgba(255,255,255,0.03) 25%, transparent 25%), linear-gradient(-45deg, rgba(255,255,255,0.03) 25%, transparent 25%), linear-gradient(45deg, transparent 75%, rgba(255,255,255,0.03) 75%), linear-gradient(-45deg, transparent 75%, rgba(255,255,255,0.03) 75%)",
                      backgroundSize: "16px 16px",
                      backgroundPosition: "0 0, 0 8px, 8px -8px, -8px 0px",
                    }}
                  >
                    <img
                      src={previewFile.blobUrl}
                      alt={previewFile.path}
                      onLoad={(e) => {
                        const el = e.currentTarget
                        if (el.naturalWidth && el.naturalHeight) {
                          setImgDims({ w: el.naturalWidth, h: el.naturalHeight })
                        }
                      }}
                      onClick={() =>
                        onOpenLightbox?.({
                          src: previewFile.blobUrl!,
                          name: previewFile.path.split("/").pop() || previewFile.path,
                        })
                      }
                      className="max-w-full max-h-full object-contain rounded-lg border border-white/[0.08] shadow-lg cursor-zoom-in"
                    />
                  </div>
                  <div className="px-3 py-1 border-t border-white/[0.05] bg-[#0a0b12] flex items-center justify-between text-[10px] font-mono text-zinc-400">
                    <span>{imgDims ? `${imgDims.w} × ${imgDims.h} px` : L("Изображение", "Image")}</span>
                    <span>
                      {previewFile.size !== undefined ? formatAttachmentSize(previewFile.size) : ""}
                    </span>
                  </div>
                </div>
              ) : previewFile.kind === "pdf" && previewFile.blobUrl ? (
                <div className="flex-1 min-h-0 bg-zinc-900">
                  <iframe
                    src={previewFile.blobUrl}
                    title={previewFile.path}
                    className="w-full h-full border-0"
                  />
                </div>
              ) : previewFile.kind === "audio" && previewFile.blobUrl ? (
                <div className="flex-1 flex flex-col items-center justify-center p-4 gap-3">
                  <FileAudio className="w-8 h-8 text-emerald-400/80" />
                  <audio controls src={previewFile.blobUrl} className="w-full max-w-[280px]" />
                  {previewFile.size !== undefined && (
                    <span className="text-[10px] font-mono text-zinc-500">
                      {formatAttachmentSize(previewFile.size)}
                    </span>
                  )}
                </div>
              ) : previewFile.kind === "video" && previewFile.blobUrl ? (
                <div className="flex-1 min-h-0 flex items-center justify-center p-2 bg-black/50">
                  <video
                    controls
                    src={previewFile.blobUrl}
                    className="max-w-full max-h-full rounded-lg"
                  />
                </div>
              ) : previewFile.kind === "markdown" && mdMode === "rendered" ? (
                <div className="flex-1 min-h-0 overflow-y-auto p-3">
                  <MarkdownContent content={previewFile.content || ""} compact />
                </div>
              ) : previewFile.kind === "binary" ? (
                <div className="flex-1 flex flex-col items-center justify-center p-4 text-center gap-2.5">
                  <FileIcon name={previewFile.path.split("/").pop() || previewFile.path} />
                  <div className="text-xs font-medium text-zinc-200 truncate max-w-full">
                    {previewFile.path.split("/").pop()}
                  </div>
                  <div className="text-[11px] text-zinc-500 leading-relaxed max-w-[240px]">
                    {L(
                      "Встроенный предпросмотр для этого формата не поддерживается.",
                      "Inline preview is not supported for this file format."
                    )}
                    {previewFile.size !== undefined ? ` (${formatAttachmentSize(previewFile.size)})` : ""}
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => onDownloadFile(previewFile.path)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-violet-600/25 hover:bg-violet-600/40 border border-violet-500/35 text-xs text-violet-100 cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5" /> {L("Скачать", "Download")}
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        onAttachFileToChat(
                          previewFile.path,
                          previewFile.path.split("/").pop() || previewFile.path
                        )
                      }
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.1] text-xs text-zinc-200 cursor-pointer"
                    >
                      <Paperclip className="w-3.5 h-3.5" /> {L("В чат", "To chat")}
                    </button>
                  </div>
                </div>
              ) : (
                <div className="flex-1 min-h-0 overflow-hidden">
                  <CodeLines
                    code={previewFile.content || ""}
                    path={previewFile.path}
                    fill
                    emptyLabel={L("Файл пуст", "File is empty")}
                  />
                </div>
              )}
            </div>
          )}
          </div>
        </div>
      )}
    </div>
  )
}
