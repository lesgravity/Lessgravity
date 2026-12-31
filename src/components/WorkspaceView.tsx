import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react"
import {
  Activity,
  ArrowDown,
  BookMarked,
  Bot,
  Check,
  Copy,
  Download,
  File,
  FileJson,
  FileText,
  Folder,
  FolderOpen,
  GitFork,
  Loader2,
  PanelLeftOpen,
  PanelRightOpen,
  Paperclip,
  Pencil,
  Play,
  Send,
  Settings2,
  ShieldAlert,
  Trash2,
  Undo2,
  Upload,
  X,
} from "lucide-react"
import { formatTokens, formatUsd, splitModelEffort, useDisplayCurrency, type EngineApiClient } from "../api"
import { useIsMobile } from "../hooks/useIsMobile"
import { readLocalUiPreferences, type UiPreferences } from "../theme"
import { toast } from "../toast"
import { downloadBlob, downloadTextFile } from "../utils/format"
import {
  getLocalProjectFolder,
  resolveLocalWorkingFolder,
  setLocalProjectFolder,
  setLocalSessionFolder,
} from "../utils/local-folders"
import {
  copyImageFromSrc,
  copyText,
  downloadFromSrc,
  guessFileName,
  openContextMenu,
} from "./ContextMenu"
import {
  AgentTurnCard,
  applyLiveOverlayToEntries,
  formatHarnessBadgeLabel,
  formatMessageTimestamp,
  groupSessionMessages,
  type LiveStageEvent,
  type LiveToolEvent,
  type LiveTurnMetrics,
} from "./AgentTimeline"
import { ResizeHandle, useResizableWidth } from "./ResizeHandle"
import { AgentQuestionCard } from "./workspace/AgentQuestionCard"
import { MessageQueueBar } from "./workspace/MessageQueueBar"
import { MessageScrubRail, type SessionTurnNavItem } from "./workspace/MessageScrubRail"
import { PlanTrackerWidget } from "./workspace/PlanTrackerWidget"
import { PromptComposer } from "./workspace/PromptComposer"
import {
  classifySandboxPreviewKind,
  SANDBOX_DRAG_MIME,
  SandboxInspector,
  type SandboxInspectorTab,
  type SandboxPreviewState,
} from "./workspace/SandboxInspector"
import { SessionsSidebar } from "./workspace/SessionsSidebar"
import { BootSplash } from "./BootSplash"
import type { SubagentLiveBuffer } from "./workspace/SubagentsPanel"
import {
  findElementForSeq,
  getEffortMeta,
  exportSessionToMarkdown,
  formatAttachmentSize,
  MAX_CHAT_ATTACHMENTS,
  normalizeClientHarnessId,
  readFilesAsAttachments,
  resolveEffectiveEffort,
  getSamplePrompts,
  getSlashCommands,
  formatTokenCount,
  takeSmoothChunk,
  type ComposerPicker,
  type SandboxFileItem,
  type SessionContextStatus,
} from "./workspace/workspace-utils"

const ProjectModal = lazy(() =>
  import("./WorkspaceModals").then((m) => ({ default: m.ProjectModal }))
)
const SessionSettingsModal = lazy(() =>
  import("./WorkspaceModals").then((m) => ({ default: m.SessionSettingsModal }))
)
const GlobalSearchModal = lazy(() =>
  import("./workspace/GlobalSearchModal").then((m) => ({ default: m.GlobalSearchModal }))
)
const PromptTemplatesModal = lazy(() =>
  import("./workspace/PromptTemplatesModal").then((m) => ({ default: m.PromptTemplatesModal }))
)
const SessionImportModal = lazy(() =>
  import("./workspace/SessionImportModal").then((m) => ({ default: m.SessionImportModal }))
)
const SessionResourcesModal = lazy(() =>
  import("./workspace/SessionResourcesModal").then((m) => ({ default: m.SessionResourcesModal }))
)
import { tr, useI18n } from "../i18n"
import type {
  AgentProject,
  AgentQuestionPrompt,
  AgentSession,
  ChatAttachment,
  EffortLevel,
  GlobalSearchHit,
  HarnessExecutionTarget,
  HarnessId,
  HarnessRecord,
  OnlinePcBridgeClient,
  PcApproval,
  PcBridgeState,
  PcPermissionMode,
  PromptTemplateRecord,
  QueueMessageTrigger,
  QueuedSessionMessage,
  RequestClientContext,
  SanitizedAccount,
  ServerSettings,
  SessionContentSearchMatch,
  SessionGitRepoSummary,
  SessionLiveRunSnapshot,
  SessionMessage,
  SessionPlan,
  SessionSortMode,
  SessionSubagentsSnapshot,
  SessionTerminalInfo,
  SubagentPeerMessage,
  SubagentRunDetail,
  SubagentRunSummary,
  SubagentTranscriptEntry,
  UnifiedModel,
  UserAgentPreferences,
  UserQuotas,
} from "../types"

interface WorkspaceViewProps {
  client: EngineApiClient
  isAdmin?: boolean
  quotas?: UserQuotas
  pcBridgeState: PcBridgeState | null
  serverPcOnline: boolean
  onlinePcs?: OnlinePcBridgeClient[]
  onTogglePcBridge: (enabled: boolean) => void
  onGoToAccounts?: () => void
  onGoToPlugins?: () => void
  onOpenGitSettings?: () => void
  onInitialReady?: () => void
}

const LAST_SESSION_ID_KEY = "lg:lastSessionId"
const LAST_SESSION_TS_KEY = "lg:lastSessionIdTs"
const COLLAPSED_PROJECTS_KEY = "lg:collapsedProjects"
const SANDBOX_EXPANDED_KEY = "lg:panel:sandboxExpanded"
const MIN_CHAT_PANE_WIDTH = 340

function normalizeServerScope(baseUrl: string): string {
  return String(baseUrl || "")
    .trim()
    .replace(/\/+$/, "")
    .toLowerCase()
}

function getScopedLastSessionKey(baseUrl: string): string {
  const scope = normalizeServerScope(baseUrl)
  return scope ? `${LAST_SESSION_ID_KEY}:${scope}` : LAST_SESSION_ID_KEY
}

function readLocalLastSession(baseUrl: string): { id: string | null; updatedAt: number } {
  try {
    const scopedRaw = localStorage.getItem(getScopedLastSessionKey(baseUrl))
    if (scopedRaw) {
      if (scopedRaw.startsWith("{")) {
        const parsed = JSON.parse(scopedRaw) as { id?: unknown; updatedAt?: unknown }
        const id = typeof parsed.id === "string" && parsed.id.trim() ? parsed.id.trim() : null
        const updatedAt = typeof parsed.updatedAt === "number" && Number.isFinite(parsed.updatedAt) ? parsed.updatedAt : 0
        if (id) return { id, updatedAt }
      } else if (scopedRaw.trim()) {
        return { id: scopedRaw.trim(), updatedAt: 0 }
      }
    }
    const legacyId = localStorage.getItem(LAST_SESSION_ID_KEY)?.trim() || null
    const legacyTs = Number(localStorage.getItem(LAST_SESSION_TS_KEY) || "0") || 0
    return { id: legacyId, updatedAt: legacyTs }
  } catch {
    return { id: null, updatedAt: 0 }
  }
}

function writeLocalLastSession(baseUrl: string, sessionId: string | null, updatedAt = Date.now()): void {
  try {
    const scopedKey = getScopedLastSessionKey(baseUrl)
    if (sessionId) {
      localStorage.setItem(scopedKey, JSON.stringify({ id: sessionId, updatedAt }))
      localStorage.setItem(LAST_SESSION_ID_KEY, sessionId)
      localStorage.setItem(LAST_SESSION_TS_KEY, String(updatedAt))
    } else {
      localStorage.removeItem(scopedKey)
      localStorage.removeItem(LAST_SESSION_ID_KEY)
      localStorage.removeItem(LAST_SESSION_TS_KEY)
    }
  } catch {
    // ignore storage errors
  }
}

export function WorkspaceView({
  client,
  isAdmin = true,
  quotas,
  pcBridgeState,
  serverPcOnline,
  onlinePcs = [],
  onTogglePcBridge,
  onGoToAccounts,
  onGoToPlugins,
  onOpenGitSettings,
  onInitialReady,
}: WorkspaceViewProps) {
  const { L, lang, locale } = useI18n()
  useDisplayCurrency()
  const samplePrompts = useMemo(() => getSamplePrompts(), [lang])
  const canUsePcBridge = isAdmin || (quotas ? quotas.canUsePcBridge : true)
  const canUseSandbox = isAdmin || (quotas ? quotas.canUseSandbox : true)
  const [allowUserHarnesses, setAllowUserHarnesses] = useState(false)
  const allowExternalHarnesses = isAdmin || allowUserHarnesses
  const [uiPrefs, setUiPrefs] = useState<UiPreferences>(() => readLocalUiPreferences())
  useEffect(() => {
    const sync = () => setUiPrefs(readLocalUiPreferences())
    window.addEventListener("lg:ui-prefs-changed", sync)
    return () => window.removeEventListener("lg:ui-prefs-changed", sync)
  }, [])
  const [projects, setProjects] = useState<AgentProject[]>([])
  const [sessions, setSessions] = useState<AgentSession[]>([])
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null)
  const [initialLoading, setInitialLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [sessionLoading, setSessionLoading] = useState(false)
  const activeSessionIdRef = useRef<string | null>(null)
  activeSessionIdRef.current = activeSessionId
  const skipNextSessionEffectIdRef = useRef<string | null>(null)
  const initialReadyFiredRef = useRef(false)
  const onInitialReadyRef = useRef(onInitialReady)
  onInitialReadyRef.current = onInitialReady
  const [collapsedProjects, setCollapsedProjects] = useState<Record<string, boolean>>(() => {
    try {
      const raw = localStorage.getItem(COLLAPSED_PROJECTS_KEY)
      if (raw) {
        const parsed = JSON.parse(raw)
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
          return parsed as Record<string, boolean>
        }
      }
    } catch {
      // ignore
    }
    return {}
  })
  useEffect(() => {
    try {
      localStorage.setItem(COLLAPSED_PROJECTS_KEY, JSON.stringify(collapsedProjects))
    } catch {
      // ignore
    }
  }, [collapsedProjects])
  const [projectModalState, setProjectModalState] = useState<{
    open: boolean
    project: AgentProject | null
  }>({ open: false, project: null })
  const [settingsSession, setSettingsSession] = useState<AgentSession | null>(null)
  const [resourcesOpen, setResourcesOpen] = useState(false)
  const [importModalOpen, setImportModalOpen] = useState(false)
  const [globalSearchOpen, setGlobalSearchOpen] = useState(false)
  const [templatesModalOpen, setTemplatesModalOpen] = useState(false)
  const [templatesInitialDraft, setTemplatesInitialDraft] = useState<{
    title?: string
    content?: string
    slug?: string
  } | null>(null)
  const [promptTemplates, setPromptTemplates] = useState<PromptTemplateRecord[]>([])
  const [selectedTemplateTrigger, setSelectedTemplateTrigger] = useState<{
    template: PromptTemplateRecord
    nonce: number
    alreadyCounted?: boolean
  } | null>(null)
  const [userAccounts, setUserAccounts] = useState<SanitizedAccount[]>([])
  const [gitDirtyCount, setGitDirtyCount] = useState(0)
  const [gitRefreshTick, setGitRefreshTick] = useState(0)
  const [forkingSession, setForkingSession] = useState(false)
  const crossSessionJumpRef = useRef<{ sessionId: string; seq: number } | null>(null)
  const [terminals, setTerminals] = useState<SessionTerminalInfo[]>([])
  const [activeTempDir, setActiveTempDir] = useState<{
    path: string
    location: "pc_appdata" | "server_appdata"
  } | null>(null)
  const [messages, setMessages] = useState<SessionMessage[]>([])
  const [hasMoreMessages, setHasMoreMessages] = useState(false)
  const [hasNewerMessages, setHasNewerMessages] = useState(false)
  const [totalMessages, setTotalMessages] = useState(0)
  const [oldestSeq, setOldestSeq] = useState<number | null>(null)
  const [newestSeq, setNewestSeq] = useState<number | null>(null)
  const oldestSeqRef = useRef<number | null>(null)
  oldestSeqRef.current = oldestSeq
  const newestSeqRef = useRef<number | null>(null)
  newestSeqRef.current = newestSeq
  const hasMoreMessagesRef = useRef(false)
  hasMoreMessagesRef.current = hasMoreMessages
  const hasNewerMessagesRef = useRef(false)
  hasNewerMessagesRef.current = hasNewerMessages
  const [highlightedSeq, setHighlightedSeq] = useState<number | null>(null)
  const highlightTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const [loadingOlderMessages, setLoadingOlderMessages] = useState(false)
  const [loadingNewerMessages, setLoadingNewerMessages] = useState(false)
  const [turnIndex, setTurnIndex] = useState<SessionTurnNavItem[]>([])
  const [serverUsageSummary, setServerUsageSummary] = useState<{ tokens: number; costUsd: number } | null>(null)
  const pendingInstantScrollRef = useRef(false)
  const pendingJumpToSeqRef = useRef<number | null>(null)
  const suppressAutoScrollOnceRef = useRef(false)
  const loadingOlderRef = useRef(false)
  const loadingNewerRef = useRef(false)
  const prependScrollRestoreRef = useRef<{ prevScrollHeight: number; prevScrollTop: number } | null>(null)
  const loadedSessionForScrollRef = useRef<string | null>(null)
  const [streamingText, setStreamingText] = useState("")
  const [streamingThinking, setStreamingThinking] = useState("")
  const [activeTools, setActiveTools] = useState<Record<string, LiveToolEvent>>({})
  const [liveStage, setLiveStage] = useState<LiveStageEvent | null>(null)
  const [liveMetrics, setLiveMetrics] = useState<LiveTurnMetrics | null>(null)
  const [runStartedAt, setRunStartedAt] = useState<number | null>(null)
  const textDeltaBufRef = useRef("")
  const thinkingDeltaBufRef = useRef("")
  const streamTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const streamRafRef = useRef<number | null>(null)
  const pendingToolsPatchRef = useRef<Array<{ kind: "call" | "result" | "remove"; tcId: string; payload?: Record<string, unknown> }>>([])
  const pendingMessagesRef = useRef<SessionMessage[]>([])
  const wsBatchRafRef = useRef<number | null>(null)
  const sessionsRefreshTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const modelsRefreshTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const harnessesRefreshTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const sandboxRefreshTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const stopWatchdogRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const sessionLoadSeqRef = useRef(0)
  const [models, setModels] = useState<UnifiedModel[]>([])
  const [selectedModel, setSelectedModel] = useState("auto")
  const [harnesses, setHarnesses] = useState<HarnessRecord[]>([])
  const [selectedHarness, setSelectedHarness] = useState<HarnessId>("vanilla")
  const [selectedHarnessTarget, setSelectedHarnessTarget] = useState<HarnessExecutionTarget>("sandbox")
  const [selectedEffort, setSelectedEffort] = useState<EffortLevel>(() => {
    const saved = (localStorage.getItem("lg:reasoningEffort") || readLocalUiPreferences().defaultReasoningEffort) as EffortLevel | ""
    return saved && saved in getEffortMeta() ? (saved as EffortLevel) : "medium"
  })
  const [queuedMessages, setQueuedMessages] = useState<QueuedSessionMessage[]>([])
  const [pendingQuestion, setPendingQuestion] = useState<AgentQuestionPrompt | null>(null)
  const [permissionMode, setPermissionMode] = useState<PcPermissionMode>(() => {
    const saved = localStorage.getItem("lg:permissionMode") || readLocalUiPreferences().defaultPermissionMode
    return saved === "ask_always" || saved === "ask_smart" || saved === "full_access"
      ? saved
      : "ask_always"
  })
  const [openPicker, setOpenPicker] = useState<ComposerPicker>(null)
  const [prompt, setPrompt] = useState("")
  const [sending, setSending] = useState(false)
  const [enhancing, setEnhancing] = useState(false)
  const [undoEnhancePrompt, setUndoEnhancePrompt] = useState<string | null>(null)
  const [activePlan, setActivePlan] = useState<SessionPlan | null>(null)
  const [approvals, setApprovals] = useState<PcApproval[]>([])

  const [sessionSearch, setSessionSearch] = useState("")
  const [contentSearchMatches, setContentSearchMatches] = useState<Record<string, SessionContentSearchMatch>>({})
  const [contentSearchLoading, setContentSearchLoading] = useState(false)
  const contentSearchSeqRef = useRef(0)
  const [sessionSort, setSessionSort] = useState<SessionSortMode>(() => {
    try {
      const saved = localStorage.getItem("lg:sessions:sort") as SessionSortMode | null
      if (
        saved &&
        ["updated", "oldest", "created", "active", "name", "name_desc", "model"].includes(saved)
      ) {
        return saved
      }
    } catch {
      // ignore
    }
    return "updated"
  })
  const handleSessionSortChange = useCallback((next: SessionSortMode) => {
    setSessionSort(next)
    try {
      localStorage.setItem("lg:sessions:sort", next)
    } catch {
      // ignore
    }
  }, [])
  const [historyCursor, setHistoryCursor] = useState<number>(-1)
  const [showScrollBottom, setShowScrollBottom] = useState(false)
  const draftsRef = useRef<Record<string, string>>({})
  const attachmentDraftsRef = useRef<Record<string, ChatAttachment[]>>({})
  const prevSessionIdRef = useRef<string | null>(null)
  const isNearBottomRef = useRef(true)
  const scrollRef = useRef<HTMLDivElement>(null)
  const feedInnerRef = useRef<HTMLDivElement>(null)
  const lastScrollTopRef = useRef(0)
  const programmaticScrollUntilRef = useRef(0)
  const touchStartYRef = useRef<number | null>(null)

  const scrollToBottomSticky = useCallback((smooth = false) => {
    const el = scrollRef.current
    isNearBottomRef.current = true
    suppressAutoScrollOnceRef.current = false
    setShowScrollBottom(false)
    if (!el) return
    programmaticScrollUntilRef.current = Date.now() + (smooth ? 480 : 140)
    if (smooth) {
      el.scrollTo({ top: el.scrollHeight, behavior: "smooth" })
    } else {
      el.scrollTop = el.scrollHeight
    }
    lastScrollTopRef.current = el.scrollTop
  }, [])

  const isMobile = useIsMobile()
  const [showSessionsPane, setShowSessionsPane] = useState<boolean>(() =>
    typeof window !== "undefined" ? window.innerWidth >= 768 : true
  )
  const [showSandboxPane, setShowSandboxPane] = useState<boolean>(
    () =>
      typeof window !== "undefined" &&
      window.innerWidth >= 768 &&
      localStorage.getItem("lg:panel:showSandbox") === "true"
  )
  const prevIsMobileRef = useRef(isMobile)
  useEffect(() => {
    if (prevIsMobileRef.current !== isMobile) {
      prevIsMobileRef.current = isMobile
      if (isMobile) {
        setShowSessionsPane(false)
        setShowSandboxPane(false)
      }
    }
  }, [isMobile])
  const sessionsPanel = useResizableWidth("lg:panel:sessionsWidth", 256, 190, 440)
  const sandboxPanel = useResizableWidth("lg:panel:sandboxWidth", 380, 280, 1400)
  const [sandboxExpanded, setSandboxExpanded] = useState<boolean>(
    () =>
      typeof window !== "undefined" &&
      window.innerWidth >= 768 &&
      localStorage.getItem("lg:panel:showSandbox") === "true" &&
      localStorage.getItem(SANDBOX_EXPANDED_KEY) === "true"
  )
  const sandboxExpandedRef = useRef(sandboxExpanded)
  sandboxExpandedRef.current = sandboxExpanded
  const workspaceContainerRef = useRef<HTMLDivElement>(null)
  const sandboxPanelElRef = useRef<HTMLDivElement>(null)
  const preExpandSandboxWidthRef = useRef<number>(Math.min(460, Math.max(320, sandboxPanel.width || 380)))
  const lastSessionServerSyncRef = useRef<string | null>(null)
  const lastSessionSyncTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const lastEscAtRef = useRef<number>(0)
  const editMsgTextareaRef = useRef<HTMLTextAreaElement | null>(null)
  const [rightPanelTab, setRightPanelTab] = useState<SandboxInspectorTab>(
    canUseSandbox ? "files" : "subagents"
  )
  const [subagentRuns, setSubagentRuns] = useState<SubagentRunSummary[]>([])
  const [subagentPeerMessages, setSubagentPeerMessages] = useState<SubagentPeerMessage[]>([])
  const [openSubagentTabIds, setOpenSubagentTabIds] = useState<string[]>([])
  const [selectedSubagentId, setSelectedSubagentId] = useState<string | null>(null)
  const [selectedSubagentDetail, setSelectedSubagentDetail] = useState<SubagentRunDetail | null>(null)
  const [loadingSubagentDetail, setLoadingSubagentDetail] = useState(false)
  const [subagentLiveBuffers, setSubagentLiveBuffers] = useState<Record<string, SubagentLiveBuffer>>({})
  const [selectedTerminalId, setSelectedTerminalId] = useState<string | null>(null)

  const [editingMsgId, setEditingMsgId] = useState<string | null>(null)
  const [editingText, setEditingText] = useState("")
  const [editingAttachments, setEditingAttachments] = useState<ChatAttachment[]>([])
  const editFileInputRef = useRef<HTMLInputElement | null>(null)
  const [copiedMsgId, setCopiedMsgId] = useState<string | null>(null)
  const [actionBusyId, setActionBusyId] = useState<string | null>(null)

  const [sandboxFiles, setSandboxFiles] = useState<SandboxFileItem[]>([])
  const [contextStatus, setContextStatus] = useState<SessionContextStatus | null>(null)
  const [compacting, setCompacting] = useState(false)
  const [syncingFollowg, setSyncingFollowg] = useState(false)
  const [editableDraft, setEditableDraft] = useState<string | null>(null)
  const [savingDraft, setSavingDraft] = useState(false)
  const [previewFile, setPreviewFile] = useState<SandboxPreviewState | null>(null)
  const previewBlobUrlRef = useRef<string | null>(null)

  function replacePreviewFile(next: SandboxPreviewState | null) {
    if (previewBlobUrlRef.current && previewBlobUrlRef.current !== next?.blobUrl) {
      URL.revokeObjectURL(previewBlobUrlRef.current)
      previewBlobUrlRef.current = null
    }
    if (next?.blobUrl) {
      previewBlobUrlRef.current = next.blobUrl
    }
    setPreviewFile(next)
  }

  useEffect(() => {
    return () => {
      if (previewBlobUrlRef.current) {
        URL.revokeObjectURL(previewBlobUrlRef.current)
        previewBlobUrlRef.current = null
      }
    }
  }, [])

  const [pendingAttachments, setPendingAttachments] = useState<ChatAttachment[]>([])
  const [dragActive, setDragActive] = useState(false)
  const [lightboxImage, setLightboxImage] = useState<{ src: string; name: string } | null>(null)
  const dragDepthRef = useRef(0)

  const setSandboxExpandedWithPersist = useCallback((next: boolean) => {
    sandboxExpandedRef.current = next
    setSandboxExpanded(next)
    try {
      localStorage.setItem(SANDBOX_EXPANDED_KEY, String(next))
    } catch {
      // ignore
    }
  }, [])

  const getChatAndSandboxAvailableWidth = useCallback((): number => {
    const containerWidth = workspaceContainerRef.current?.clientWidth
    if (typeof containerWidth === "number" && containerWidth > 0) {
      const sessionsOccupied = !isMobile && showSessionsPane ? sessionsPanel.width : 0
      return Math.max(320, containerWidth - sessionsOccupied)
    }
    const vw = typeof window !== "undefined" ? window.innerWidth : 1280
    const sessionsOccupied = !isMobile && showSessionsPane ? sessionsPanel.width : 0
    return Math.max(320, vw - 220 - sessionsOccupied)
  }, [isMobile, showSessionsPane, sessionsPanel.width])

  const getMaxSplitSandboxWidth = useCallback((): number => {
    const avail = getChatAndSandboxAvailableWidth()
    return Math.max(280, avail - MIN_CHAT_PANE_WIDTH)
  }, [getChatAndSandboxAvailableWidth])

  useEffect(() => {
    if (isMobile || !showSandboxPane || sandboxExpanded) return
    const clampIfNeeded = () => {
      const maxSplit = getMaxSplitSandboxWidth()
      if (sandboxPanel.width > maxSplit) {
        sandboxPanel.setWidth(maxSplit)
      }
    }
    clampIfNeeded()
    const el = workspaceContainerRef.current
    if (typeof ResizeObserver !== "undefined" && el) {
      const ro = new ResizeObserver(clampIfNeeded)
      ro.observe(el)
      return () => ro.disconnect()
    }
    window.addEventListener("resize", clampIfNeeded)
    return () => window.removeEventListener("resize", clampIfNeeded)
  }, [isMobile, showSandboxPane, sandboxExpanded, sandboxPanel.width, sandboxPanel.setWidth, getMaxSplitSandboxWidth])

  function toggleSandboxPane(next: boolean) {
    setShowSandboxPane(next)
    if (!next) {
      setSandboxExpandedWithPersist(false)
    }
    try {
      localStorage.setItem("lg:panel:showSandbox", String(next))
    } catch {
      // ignore
    }
  }

  const activeSession = useMemo(
    () => sessions.find((s) => s.id === activeSessionId) || null,
    [sessions, activeSessionId]
  )
  /** Describes where this request comes from (device, PC Bridge identity, local folder on this PC). */
  function buildClientContext(sessionId: string): RequestClientContext {
    const sess = sessions.find((s) => s.id === sessionId) || null
    const desktop = !!window.lessgravityDesktop
    const local = desktop ? resolveLocalWorkingFolder(client.baseUrl, sessionId, sess?.projectId) : undefined
    const hasPc = desktop && !!pcBridgeState?.clientId
    return {
      clientType: desktop ? "desktop" : isMobile ? "mobile_web" : "web",
      ...(hasPc
        ? {
            pcId: pcBridgeState?.clientId,
            pcHostname: pcBridgeState?.hostname,
            pcPlatform: pcBridgeState?.platform,
            pcArch: pcBridgeState?.arch,
          }
        : {}),
      ...(hasPc && local !== undefined ? { localWorkingDir: local } : {}),
    }
  }

  const activeProject = useMemo(
    () =>
      activeSession?.projectId
        ? projects.find((p) => p.id === activeSession.projectId) || null
        : null,
    [projects, activeSession?.projectId]
  )

  const sessionTotals = useMemo(() => {
    if (serverUsageSummary && (hasMoreMessages || hasNewerMessages)) {
      return serverUsageSummary
    }
    let tokens = 0
    let costUsd = 0
    for (const m of messages) {
      if (m.role !== "assistant" || !m.usage) continue
      const u = m.usage as Record<string, unknown>
      const inTok = Math.max(Number(u.inputTokens || 0), Number(u.cachedTokens || 0))
      tokens += inTok + Number(u.outputTokens || 0)
      costUsd += Number(u.costUsd || 0)
    }
    if (serverUsageSummary && serverUsageSummary.tokens > tokens) {
      return serverUsageSummary
    }
    return { tokens, costUsd }
  }, [messages, serverUsageSummary, hasMoreMessages, hasNewerMessages])

  useEffect(() => {
    const q = sessionSearch.trim()
    const reqSeq = ++contentSearchSeqRef.current
    if (!q) {
      setContentSearchMatches({})
      setContentSearchLoading(false)
      return
    }
    setContentSearchLoading(true)
    const timer = window.setTimeout(() => {
      client
        .get<{ sessionMatches?: SessionContentSearchMatch[] }>(
          `/api/sessions/search?q=${encodeURIComponent(q)}&limit=60`
        )
        .then((res) => {
          if (contentSearchSeqRef.current !== reqSeq) return
          const map: Record<string, SessionContentSearchMatch> = {}
          for (const item of res?.sessionMatches || []) {
            if (item?.sessionId) map[item.sessionId] = item
          }
          setContentSearchMatches(map)
        })
        .catch(() => {
          if (contentSearchSeqRef.current !== reqSeq) return
          setContentSearchMatches({})
        })
        .finally(() => {
          if (contentSearchSeqRef.current === reqSeq) {
            setContentSearchLoading(false)
          }
        })
    }, 220)
    return () => {
      window.clearTimeout(timer)
    }
  }, [sessionSearch, client])

  const filteredSortedSessions = useMemo(() => {
    const q = sessionSearch.trim().toLowerCase()
    const filtered = q
      ? sessions.filter((s) => {
          const proj = s.projectId ? projects.find((p) => p.id === s.projectId) : null
          return (
            s.title.toLowerCase().includes(q) ||
            s.model.toLowerCase().includes(q) ||
            (proj?.name || "").toLowerCase().includes(q) ||
            Boolean(contentSearchMatches[s.id])
          )
        })
      : sessions
    return [...filtered].sort((a, b) => {
      const aUpd = Date.parse(a.updatedAt || a.createdAt) || 0
      const bUpd = Date.parse(b.updatedAt || b.createdAt) || 0
      if (sessionSort === "name") return a.title.localeCompare(b.title)
      if (sessionSort === "name_desc") return b.title.localeCompare(a.title)
      if (sessionSort === "oldest") return aUpd - bUpd
      if (sessionSort === "created") {
        return (Date.parse(b.createdAt) || 0) - (Date.parse(a.createdAt) || 0)
      }
      if (sessionSort === "model") {
        const diff = (a.model || "").localeCompare(b.model || "")
        if (diff !== 0) return diff
        return bUpd - aUpd
      }
      if (sessionSort === "active") {
        const rank = (st: string) =>
          st === "running" ? 0 : st === "awaiting_pc_approval" ? 1 : st === "error" ? 2 : 3
        const diff = rank(a.status) - rank(b.status)
        if (diff !== 0) return diff
      }
      return bUpd - aUpd
    })
  }, [sessions, projects, sessionSearch, sessionSort, contentSearchMatches])

  const userPromptHistory = useMemo(
    () => messages.filter((m) => m.role === "user" && m.content.trim()).map((m) => m.content),
    [messages]
  )

  // Preserve per-session text & media drafts when switching sessions
  useEffect(() => {
    const prevKey = prevSessionIdRef.current || "__new__"
    const nextKey = activeSessionId || "__new__"
    if (prevKey !== nextKey) {
      draftsRef.current[prevKey] = prompt
      attachmentDraftsRef.current[prevKey] = pendingAttachments
      setPrompt(draftsRef.current[nextKey] || "")
      setPendingAttachments(attachmentDraftsRef.current[nextKey] || [])
      setUndoEnhancePrompt(null)
      setHistoryCursor(-1)
      setRunStartedAt(null)
    }
    prevSessionIdRef.current = activeSessionId
  }, [activeSessionId])

  const activeEffectiveEffort = useMemo(
    () =>
      resolveEffectiveEffort(models, activeSession?.model || selectedModel, selectedEffort) ||
      activeSession?.metadata?.reasoningEffort,
    [models, activeSession?.model, activeSession?.metadata?.reasoningEffort, selectedModel, selectedEffort]
  )

  // Split timeline computation:
  // 1) Heavy historical grouping runs ONLY when committed `messages` change (never on streaming frames!).
  //    Reuse identical entry object references across prepends/appends so React.memo on AgentTurnCard
  //    never re-renders unchanged turns in large chats.
  // 2) Live streaming/tool/stage overlay applies in O(1) to the last entry ONLY.
  const committedEntriesCacheRef = useRef<{
    lang: string
    byId: Map<string, ReturnType<typeof groupSessionMessages>[number]>
  }>({ lang: "", byId: new Map() })

  const committedTimelineEntries = useMemo(() => {
    const rawEntries = groupSessionMessages(messages, {
      sessionStatus: "idle",
      streamingThinking: "",
      streamingText: "",
      activeTool: null,
      activeTools: undefined,
      liveStage: null,
      sending: false,
      activeModel: activeSession?.model || selectedModel,
      activeEffort: activeEffectiveEffort,
      activeHarness: normalizeClientHarnessId(activeSession?.runtime || selectedHarness),
      runStartedAt: null,
    })
    const prevCache = committedEntriesCacheRef.current
    const canReuse = prevCache.lang === lang
    const nextById = new Map<string, ReturnType<typeof groupSessionMessages>[number]>()
    const stabilized = rawEntries.map((entry) => {
      if (canReuse) {
        const prev = prevCache.byId.get(entry.id)
        if (prev && prev.kind === entry.kind) {
          if (entry.kind === "user" && prev.kind === "user" && prev.message === entry.message) {
            nextById.set(entry.id, prev)
            return prev
          }
          if (
            entry.kind === "agent_turn" &&
            prev.kind === "agent_turn" &&
            prev.firstMessage === entry.firstMessage &&
            prev.finalMessage === entry.finalMessage &&
            prev.model === entry.model &&
            prev.effort === entry.effort &&
            prev.harness === entry.harness &&
            prev.steps.length === entry.steps.length &&
            prev.metrics.llmSteps === entry.metrics.llmSteps &&
            prev.metrics.inputTokens === entry.metrics.inputTokens &&
            prev.metrics.outputTokens === entry.metrics.outputTokens &&
            prev.steps.every((ps, idx) => {
              const ns = entry.steps[idx]
              if (ps.id !== ns.id || ps.kind !== ns.kind) return false
              if (ps.kind === "tool" && ns.kind === "tool") {
                return ps.status === ns.status && ps.resultRaw === ns.resultRaw && ps.argsRaw === ns.argsRaw
              }
              if (ps.kind === "thinking" && ns.kind === "thinking") return ps.text === ns.text
              if (ps.kind === "note" && ns.kind === "note") return ps.text === ns.text
              return true
            })
          ) {
            nextById.set(entry.id, prev)
            return prev
          }
        }
      }
      nextById.set(entry.id, entry)
      return entry
    })
    committedEntriesCacheRef.current = { lang, byId: nextById }
    return stabilized
  }, [
    messages,
    activeSession?.model,
    activeSession?.runtime,
    selectedModel,
    selectedHarness,
    activeEffectiveEffort,
    lang,
  ])

  const timelineEntries = useMemo(
    () =>
      applyLiveOverlayToEntries(committedTimelineEntries, {
        sessionStatus: activeSession?.status,
        streamingThinking,
        streamingText,
        activeTool: Object.values(activeTools)[0] || null,
        activeTools,
        liveStage,
        liveMetrics,
        sending,
        activeModel: activeSession?.model || selectedModel,
        activeEffort: activeEffectiveEffort,
        activeHarness: normalizeClientHarnessId(activeSession?.runtime || selectedHarness),
        runStartedAt,
      }),
    [
      committedTimelineEntries,
      activeSession?.status,
      activeSession?.model,
      activeSession?.runtime,
      streamingThinking,
      streamingText,
      activeTools,
      liveStage,
      liveMetrics,
      sending,
      selectedModel,
      selectedHarness,
      activeEffectiveEffort,
      runStartedAt,
      lang,
    ]
  )

  function resolveHarnessTargetFor(
    harnessId: HarnessId,
    explicitTarget?: HarnessExecutionTarget | null,
    availableHarnesses: HarnessRecord[] = harnesses
  ): HarnessExecutionTarget {
    if (harnessId === "vanilla") return "sandbox"
    const h = availableHarnesses.find((x) => x.id === harnessId)
    if (explicitTarget === "pc" || explicitTarget === "sandbox") {
      if (h) {
        if (explicitTarget === "sandbox" && !h.installed && h.pcAvailable) return "pc"
        if (explicitTarget === "pc" && !h.pcAvailable && h.installed) return "sandbox"
      }
      return explicitTarget
    }
    if (!h) return "sandbox"
    const pref = h.settings?.defaultTarget
    if (pref === "pc" && h.pcAvailable) return "pc"
    if (pref === "engine" && h.installed) return "sandbox"
    if (h.installed) return "sandbox"
    if (h.pcAvailable) return "pc"
    return "sandbox"
  }

  async function loadSessionsAndModels(opts?: { isInitialBoot?: boolean }) {
    if (opts?.isInitialBoot) {
      setInitialLoading(true)
      setLoadError(null)
    }
    try {
      const modelsPromise = client.get<{ data: UnifiedModel[] }>("/v1/models").catch(() => ({ data: [] }))
      const approvalsPromise = client
        .get<{ approvals: PcApproval[] }>("/api/pc-approvals?status=pending")
        .catch(() => ({ approvals: [] }))
      // Only probe /api/harnesses on initial boot (or explicit harnesses.updated / pc_bridge.status events),
      // never on routine session/account updates — avoids spawning CLI version probes during active runs!
      const harnessesPromise = opts?.isInitialBoot
        ? client
            .get<{ harnesses: HarnessRecord[] }>("/api/harnesses")
            .catch(() => ({ harnesses: [] }))
        : Promise.resolve({ harnesses: [] as HarnessRecord[] })
      const userPrefsPromise =
        opts?.isInitialBoot && !activeSessionIdRef.current
          ? client
              .get<{ preferences?: Partial<UserAgentPreferences> }>("/api/user/preferences")
              .catch(() => ({ preferences: undefined }))
          : Promise.resolve({ preferences: undefined as Partial<UserAgentPreferences> | undefined })

      const [sessRes, userPrefsRes] = await Promise.all([
        client.get<{ sessions: AgentSession[]; projects?: AgentProject[] }>("/api/sessions"),
        userPrefsPromise,
      ])
      let loadedSessions = Array.isArray(sessRes.sessions) ? sessRes.sessions : []
      if (Array.isArray(sessRes.projects)) setProjects(sessRes.projects)
      setLoadError(null)

      let bootDetailsPromise: Promise<void> | null = null
      if (!activeSessionIdRef.current && loadedSessions.length > 0) {
        const localSaved = readLocalLastSession(client.baseUrl)
        const serverSavedId =
          typeof userPrefsRes.preferences?.lastSessionId === "string" &&
          userPrefsRes.preferences.lastSessionId.trim()
            ? userPrefsRes.preferences.lastSessionId.trim()
            : null
        const serverSavedTs =
          typeof userPrefsRes.preferences?.lastSessionUpdatedAt === "number" &&
          Number.isFinite(userPrefsRes.preferences.lastSessionUpdatedAt)
            ? userPrefsRes.preferences.lastSessionUpdatedAt
            : 0

        const candidateIds: string[] = []
        if (localSaved.id && serverSavedId && localSaved.id !== serverSavedId) {
          if (serverSavedTs > localSaved.updatedAt) {
            candidateIds.push(serverSavedId, localSaved.id)
          } else {
            candidateIds.push(localSaved.id, serverSavedId)
          }
        } else {
          if (localSaved.id) candidateIds.push(localSaved.id)
          if (serverSavedId && !candidateIds.includes(serverSavedId)) candidateIds.push(serverSavedId)
        }

        let preferredSession: AgentSession | undefined
        for (const candId of candidateIds) {
          const found = loadedSessions.find((s) => s.id === candId)
          if (found) {
            preferredSession = found
            break
          }
        }

        if (!preferredSession && candidateIds.length > 0) {
          for (const candId of candidateIds) {
            try {
              const single = await client.get<{ session?: AgentSession }>(
                `/api/sessions/${encodeURIComponent(candId)}?messagesLimit=1`
              )
              if (single?.session?.id) {
                preferredSession = single.session
                if (!loadedSessions.some((s) => s.id === single.session!.id)) {
                  loadedSessions = [single.session, ...loadedSessions]
                }
                break
              }
            } catch {
              // Saved session may have been deleted — try next candidate or fallback
            }
          }
        }

        if (!preferredSession) {
          preferredSession = loadedSessions[0]
        }

        setSessions(loadedSessions)
        skipNextSessionEffectIdRef.current = preferredSession.id
        activeSessionIdRef.current = preferredSession.id
        pendingInstantScrollRef.current = true
        setSessionLoading(true)
        setActiveSessionId(preferredSession.id)
        const restoredTs =
          preferredSession.id === localSaved.id && localSaved.updatedAt > 0
            ? localSaved.updatedAt
            : preferredSession.id === serverSavedId && serverSavedTs > 0
              ? serverSavedTs
              : Date.now()
        writeLocalLastSession(client.baseUrl, preferredSession.id, restoredTs)
        if (preferredSession.id === serverSavedId) {
          lastSessionServerSyncRef.current = preferredSession.id
        }
        setSelectedModel(preferredSession.model || "auto")
        const prefRuntime = normalizeClientHarnessId(preferredSession.runtime)
        setSelectedHarness(prefRuntime)
        setSelectedHarnessTarget(
          resolveHarnessTargetFor(prefRuntime, preferredSession.metadata?.harnessTarget)
        )
        bootDetailsPromise = loadSessionDetails(preferredSession.id, { jumpToBottom: true }).catch(() => {})
      } else {
        setSessions(loadedSessions)
      }

      const [modelsRes, appRes, harnessesRes] = await Promise.all([
        modelsPromise,
        approvalsPromise,
        harnessesPromise,
        bootDetailsPromise ?? Promise.resolve(),
      ])
      if (Array.isArray(modelsRes.data) && modelsRes.data.length > 0) {
        setModels(modelsRes.data)
      }
      setApprovals(appRes.approvals || [])
      if (Array.isArray(harnessesRes.harnesses) && harnessesRes.harnesses.length > 0) {
        setHarnesses(harnessesRes.harnesses)
        // Reconcile default target once harness capabilities arrive on initial boot
        const activeSess = loadedSessions.find((s) => s.id === activeSessionIdRef.current)
        if (activeSess) {
          const rt = normalizeClientHarnessId(activeSess.runtime)
          setSelectedHarnessTarget(
            resolveHarnessTargetFor(rt, activeSess.metadata?.harnessTarget, harnessesRes.harnesses)
          )
        }
      }
    } catch (err) {
      if (opts?.isInitialBoot) {
        setLoadError(
          err instanceof Error ? err.message : tr("Не удалось загрузить сессии", "Failed to load sessions")
        )
      }
      throw err
    } finally {
      if (opts?.isInitialBoot) {
        setInitialLoading(false)
        setSessionLoading(false)
        if (!initialReadyFiredRef.current) {
          initialReadyFiredRef.current = true
          onInitialReadyRef.current?.()
        }
      }
    }
  }

  async function loadSessionDetails(
    sessionId: string,
    opts?: { jumpToBottom?: boolean; authoritativeReplace?: boolean }
  ) {
    const loadSeq = ++sessionLoadSeqRef.current
    const isSwitchingSession =
      Boolean(opts?.jumpToBottom) || loadedSessionForScrollRef.current !== sessionId
    const authoritativeReplace = Boolean(opts?.authoritativeReplace)
    // Fetch sandbox file list independently so slow .followg / PC file scans never delay session open
    // or hold a stale empty message snapshot over a newly sent first message!
    client
      .get<{ files: SandboxFileItem[] }>(`/api/sessions/${sessionId}/files`)
      .then((filesRes) => {
        if (activeSessionIdRef.current === sessionId) {
          setSandboxFiles(filesRes.files || [])
        }
      })
      .catch(() => {
        if (activeSessionIdRef.current === sessionId) {
          setSandboxFiles([])
        }
      })
    try {
      const detail = await client.get<{
        session: AgentSession
        messages: SessionMessage[]
        totalMessages?: number
        hasMoreMessages?: boolean
        hasNewerMessages?: boolean
        oldestSeq?: number | null
        newestSeq?: number | null
        turnIndex?: SessionTurnNavItem[]
        usageSummary?: { tokens: number; costUsd: number }
        pendingApprovals: PcApproval[]
        pendingQuestion?: AgentQuestionPrompt | null
        liveRun?: SessionLiveRunSnapshot | null
        queue?: QueuedSessionMessage[]
        terminals?: SessionTerminalInfo[]
        tempDir?: { path: string; location: "pc_appdata" | "server_appdata" }
        context?: SessionContextStatus
        subagents?: SessionSubagentsSnapshot
      }>(`/api/sessions/${sessionId}?turns=6`)
      // Guard against stale responses when the user switches sessions rapidly or sends a new message
      if (sessionLoadSeqRef.current !== loadSeq || activeSessionIdRef.current !== sessionId) return
      if (isSwitchingSession) {
        pendingInstantScrollRef.current = true
        loadedSessionForScrollRef.current = sessionId
      }
      const nextMsgs = detail.messages || []
      let preservedNewerLocal = false
      let preservedOlderLocal = false
      // Preserve unchanged message object references so background detail refreshes never force
      // full Markdown/KaTeX/Highlight re-parses across already-rendered historical turns, AND
      // never wipe newer locally-dispatched messages or already-scrolled older history on non-authoritative loads!
      setMessages((prev) => {
        const prevMatchesSession = prev.length > 0 && prev.every((m) => m.sessionId === sessionId)
        if (!prevMatchesSession || prev.length === 0) return nextMsgs
        const prevById = new Map(prev.map((m) => [m.id, m]))
        const reusePrev = (m: SessionMessage): SessionMessage => {
          const old = prevById.get(m.id)
          if (
            old &&
            old.seq === m.seq &&
            old.content === m.content &&
            old.thinking === m.thinking &&
            (old.toolCalls?.length ?? 0) === (m.toolCalls?.length ?? 0) &&
            old.createdAt === m.createdAt
          ) {
            return old
          }
          return m
        }
        if (authoritativeReplace) {
          let allSame = prev.length === nextMsgs.length
          const merged = nextMsgs.map((m, idx) => {
            const picked = reusePrev(m)
            if (allSame && prev[idx] !== picked) allSame = false
            return picked
          })
          return allSame ? prev : merged
        }

        const nextById = new Map(nextMsgs.map((m) => [m.id, m]))
        const minNextSeq = nextMsgs.length > 0 ? nextMsgs[0].seq : Infinity
        const maxNextSeq = nextMsgs.length > 0 ? nextMsgs[nextMsgs.length - 1].seq : -1
        const olderKept = prev.filter((m) => m.seq < minNextSeq && !nextById.has(m.id))
        const newerKept = prev.filter((m) => m.seq > maxNextSeq && !nextById.has(m.id))
        if (olderKept.length > 0) preservedOlderLocal = true
        if (newerKept.length > 0) preservedNewerLocal = true
        const combined = [...olderKept, ...nextMsgs.map(reusePrev), ...newerKept]
        if (combined.length === prev.length && combined.every((m, idx) => prev[idx] === m)) {
          return prev
        }
        return combined
      })
      if (!preservedOlderLocal) {
        setHasMoreMessages(Boolean(detail.hasMoreMessages))
        hasMoreMessagesRef.current = Boolean(detail.hasMoreMessages)
        const nextOldest =
          typeof detail.oldestSeq === "number"
            ? detail.oldestSeq
            : nextMsgs.length > 0
              ? nextMsgs[0].seq
              : null
        setOldestSeq(nextOldest)
        oldestSeqRef.current = nextOldest
      }
      const nextHasNewer = Boolean(detail.hasNewerMessages)
      setHasNewerMessages(nextHasNewer)
      hasNewerMessagesRef.current = nextHasNewer
      const nextNewest =
        typeof detail.newestSeq === "number"
          ? detail.newestSeq
          : nextMsgs.length > 0
            ? nextMsgs[nextMsgs.length - 1].seq
            : null
      if (!preservedNewerLocal) {
        setNewestSeq(nextNewest)
        newestSeqRef.current = nextNewest
      }
      setTotalMessages((prevTotal) => {
        const srv = typeof detail.totalMessages === "number" ? detail.totalMessages : nextMsgs.length
        return preservedNewerLocal ? Math.max(prevTotal, srv) : srv
      })
      setTurnIndex(Array.isArray(detail.turnIndex) ? detail.turnIndex : [])
      setServerUsageSummary(detail.usageSummary || null)
      setTerminals(Array.isArray(detail.terminals) ? detail.terminals : [])
      setContextStatus(detail.context || null)
      setActiveTempDir(detail.tempDir || null)
      setPendingQuestion(detail.pendingQuestion || null)
      const loadedSubagents = Array.isArray(detail.subagents?.runs) ? detail.subagents!.runs : []
      setSubagentRuns(loadedSubagents)
      setSubagentPeerMessages(
        Array.isArray(detail.subagents?.peerMessages) ? detail.subagents!.peerMessages : []
      )
      setSelectedSubagentId((prev) =>
        prev && loadedSubagents.some((r) => r.subagentId === prev)
          ? prev
          : loadedSubagents[loadedSubagents.length - 1]?.subagentId || null
      )
      setQueuedMessages(
        Array.isArray(detail.queue)
          ? detail.queue
          : Array.isArray(detail.session.metadata?.queuedMessages)
            ? detail.session.metadata!.queuedMessages!
            : []
      )
      const loadedPlan = detail.session.metadata?.plan
      setActivePlan(
        loadedPlan && Array.isArray(loadedPlan.steps) && loadedPlan.steps.length > 0
          ? loadedPlan
          : null
      )
      setSessions((prev) => prev.map((s) => (s.id === detail.session.id ? detail.session : s)))
      if (detail.session.status === "idle" || detail.session.status === "error") {
        if (!preservedNewerLocal) {
          resetStreamingBuffers()
          setActiveTools({})
          setLiveStage(null)
          setLiveMetrics(null)
          setRunStartedAt(null)
        }
      } else if (
        detail.session.status === "running" ||
        detail.session.status === "awaiting_pc_approval" ||
        detail.session.status === "awaiting_user_input"
      ) {
        const lr = detail.liveRun
        if (lr) {
          setRunStartedAt(lr.startedAt || Date.now())
          if (lr.stage) {
            setLiveStage({
              phase: lr.stage.phase,
              label: lr.stage.label,
              detail: lr.stage.detail,
              resolvedModel: lr.stage.resolvedModel,
              startedAt: lr.stage.startedAt || lr.startedAt || Date.now(),
            })
          }
          if (lr.liveMetrics) {
            setLiveMetrics({
              inputTokens: Number(lr.liveMetrics.inputTokens || 0),
              outputTokens: Number(lr.liveMetrics.outputTokens || 0),
              cachedTokens: Number(lr.liveMetrics.cachedTokens || 0),
              costUsd: Number(lr.liveMetrics.costUsd || 0),
              llmSteps: Number(lr.liveMetrics.llmSteps || 0),
              accountLabel: lr.liveMetrics.accountLabel,
            })
          }
          if (lr.streamingThinking) {
            setStreamingThinking((prev) =>
              isSwitchingSession || lr.streamingThinking.length >= prev.length ? lr.streamingThinking : prev
            )
          }
          if (lr.streamingText) {
            setStreamingText((prev) =>
              isSwitchingSession || lr.streamingText.length >= prev.length ? lr.streamingText : prev
            )
          }
          if (Array.isArray(lr.liveTools) && lr.liveTools.length > 0) {
            setActiveTools((prev) => {
              const next: Record<string, LiveToolEvent> = isSwitchingSession ? {} : { ...prev }
              for (const t of lr.liveTools) {
                const cur = next[t.toolCallId]
                // Never overwrite a more advanced local live tool with an older snapshot
                if (
                  cur &&
                  !isSwitchingSession &&
                  (cur.status === "done" || cur.status === "error") &&
                  t.status !== "done" &&
                  t.status !== "error"
                ) {
                  continue
                }
                next[t.toolCallId] = {
                  toolCallId: t.toolCallId,
                  name: t.name,
                  args: t.args || {},
                  status: t.status,
                  ...(t.resultRaw !== undefined ? { resultRaw: t.resultRaw } : {}),
                  ...(t.streamingChars !== undefined ? { streamingChars: t.streamingChars } : {}),
                  ...(t.streamingLines !== undefined ? { streamingLines: t.streamingLines } : {}),
                  ...(t.targetPreview ? { targetPreview: t.targetPreview } : {}),
                  ...(t.reasonPreview ? { reasonPreview: t.reasonPreview } : {}),
                  ...(t.contentPreview ? { contentPreview: t.contentPreview } : {}),
                  ...(t.rawPreview ? { rawPreview: t.rawPreview } : {}),
                }
              }
              return next
            })
          }
        } else {
          const lastUser = [...nextMsgs].reverse().find((m) => m.role === "user")
          const fallbackTs = lastUser?.createdAt ? Date.parse(lastUser.createdAt) : Date.now()
          setRunStartedAt((prev) => prev ?? (Number.isFinite(fallbackTs) ? fallbackTs : Date.now()))
        }
      }
      setSelectedModel(detail.session.model || "auto")
      const sessRuntime = normalizeClientHarnessId(detail.session.runtime)
      setSelectedHarness(sessRuntime)
      setSelectedHarnessTarget(
        resolveHarnessTargetFor(sessRuntime, detail.session.metadata?.harnessTarget)
      )
      if (detail.session.metadata?.permissionMode) {
        setPermissionMode(detail.session.metadata.permissionMode)
      }
      if (detail.session.metadata?.reasoningEffort) {
        setSelectedEffort(detail.session.metadata.reasoningEffort)
      }
      if (canUseSandbox) {
        client
          .get<{ repos?: SessionGitRepoSummary[] }>(`/api/sessions/${sessionId}/git/repos`)
          .then((r) => {
            if (activeSessionIdRef.current !== sessionId) return
            const dirty = (r.repos || []).reduce((acc, repo) => acc + (repo.dirtyCount || 0), 0)
            setGitDirtyCount(dirty)
          })
          .catch(() => {
            if (activeSessionIdRef.current === sessionId) setGitDirtyCount(0)
          })
      }
      // Honor cross-session jump requested from Global Search (⌘⇧F)
      const crossJump = crossSessionJumpRef.current
      if (crossJump && crossJump.sessionId === sessionId) {
        crossSessionJumpRef.current = null
        pendingInstantScrollRef.current = false
        pendingJumpToSeqRef.current = crossJump.seq
        const loadedOldest =
          typeof detail.oldestSeq === "number"
            ? detail.oldestSeq
            : nextMsgs.length > 0
              ? nextMsgs[0].seq
              : null
        if (detail.hasMoreMessages && loadedOldest !== null && crossJump.seq < loadedOldest) {
          setTimeout(() => {
            if (loadedOldest - crossJump.seq > 600) {
              handleJumpWindowToSeq(crossJump.seq).catch(() => {})
            } else {
              handleLoadOlderMessages({ downToSeq: crossJump.seq }).catch(() => {})
            }
          }, 0)
        }
      }
    } catch (err) {
      if (sessionLoadSeqRef.current === loadSeq) {
        toast.error(err, tr("Не удалось загрузить сессию", "Failed to load session"))
      }
    } finally {
      if (sessionLoadSeqRef.current === loadSeq) {
        setSessionLoading(false)
      }
    }
  }

  function flashHighlightedSeq(seq: number) {
    setHighlightedSeq(seq)
    if (highlightTimerRef.current) clearTimeout(highlightTimerRef.current)
    highlightTimerRef.current = setTimeout(() => {
      highlightTimerRef.current = null
      setHighlightedSeq((prev) => (prev === seq ? null : prev))
    }, 1_150)
  }

  async function handleLoadOlderMessages(opts?: { downToSeq?: number }) {
    const targetSessionId = activeSessionIdRef.current
    let curOldest: number | null = oldestSeqRef.current
    let curHasMore: boolean = hasMoreMessagesRef.current
    if (!targetSessionId || !curHasMore || loadingOlderRef.current || curOldest === null) return
    loadingOlderRef.current = true
    setLoadingOlderMessages(true)
    const targetDownTo =
      typeof opts?.downToSeq === "number" && opts.downToSeq > 0 ? Math.floor(opts.downToSeq) : null
    const maxChunks = targetDownTo !== null ? 8 : 1
    try {
      for (let chunk = 0; chunk < maxChunks; chunk++) {
        if (!curHasMore || curOldest === null) break
        if (targetDownTo !== null && curOldest <= targetDownTo) break
        const qs: string =
          targetDownTo !== null
            ? `beforeSeq=${curOldest}&downToSeq=${targetDownTo}`
            : `beforeSeq=${curOldest}&turns=6`
        const res: {
          messages: SessionMessage[]
          totalMessages: number
          hasMoreMessages: boolean
          oldestSeq: number | null
        } = await client.get<{
          messages: SessionMessage[]
          totalMessages: number
          hasMoreMessages: boolean
          oldestSeq: number | null
        }>(`/api/sessions/${targetSessionId}/messages?${qs}`)
        if (activeSessionIdRef.current !== targetSessionId) return
        const older: SessionMessage[] = res.messages || []
        if (older.length > 0) {
          const el = scrollRef.current
          if (el && !pendingJumpToSeqRef.current) {
            prependScrollRestoreRef.current = {
              prevScrollHeight: el.scrollHeight,
              prevScrollTop: el.scrollTop,
            }
          }
          setMessages((prev) => {
            const existingIds = new Set(prev.map((m) => m.id))
            const uniqueOlder = older.filter((m) => !existingIds.has(m.id))
            return uniqueOlder.length > 0 ? [...uniqueOlder, ...prev] : prev
          })
        }
        curHasMore = Boolean(res.hasMoreMessages)
        setHasMoreMessages(curHasMore)
        hasMoreMessagesRef.current = curHasMore
        if (typeof res.totalMessages === "number") setTotalMessages(res.totalMessages)
        const nextOldest: number | null =
          typeof res.oldestSeq === "number" && res.oldestSeq > 0 ? res.oldestSeq : null
        if (nextOldest === null || nextOldest >= curOldest) {
          setOldestSeq(nextOldest)
          oldestSeqRef.current = nextOldest
          break
        }
        curOldest = nextOldest
        setOldestSeq(curOldest)
        oldestSeqRef.current = curOldest
        if (targetDownTo === null) break
      }
    } catch (err) {
      toast.error(err, tr("Не удалось загрузить предыдущие сообщения", "Failed to load earlier messages"))
    } finally {
      loadingOlderRef.current = false
      setLoadingOlderMessages(false)
      // If user clicked an even older message while this batch was in flight, continue seamlessly!
      const pendingSeq = pendingJumpToSeqRef.current
      if (
        pendingSeq !== null &&
        activeSessionIdRef.current === targetSessionId &&
        hasMoreMessagesRef.current &&
        oldestSeqRef.current !== null &&
        pendingSeq < oldestSeqRef.current
      ) {
        if (oldestSeqRef.current - pendingSeq > 600) {
          handleJumpWindowToSeq(pendingSeq).catch(() => {})
        } else {
          handleLoadOlderMessages({ downToSeq: pendingSeq }).catch(() => {})
        }
      }
    }
  }

  async function handleJumpWindowToSeq(targetSeq: number) {
    const targetSessionId = activeSessionIdRef.current
    if (!targetSessionId || loadingOlderRef.current) return
    const cleanTarget = Math.max(1, Math.floor(targetSeq))
    loadingOlderRef.current = true
    setLoadingOlderMessages(true)
    pendingJumpToSeqRef.current = cleanTarget
    pendingInstantScrollRef.current = false
    prependScrollRestoreRef.current = null
    isNearBottomRef.current = false
    suppressAutoScrollOnceRef.current = true
    try {
      const res = await client.get<{
        messages: SessionMessage[]
        totalMessages: number
        hasMoreMessages: boolean
        hasNewerMessages?: boolean
        oldestSeq: number | null
        newestSeq?: number | null
      }>(
        `/api/sessions/${targetSessionId}/messages?aroundSeq=${cleanTarget}&turnsBefore=2&turnsAfter=4`
      )
      if (activeSessionIdRef.current !== targetSessionId) return
      const nextMsgs = res.messages || []
      setMessages(nextMsgs)
      const nextHasMore = Boolean(res.hasMoreMessages)
      const nextHasNewer = Boolean(res.hasNewerMessages)
      const nextOldest =
        typeof res.oldestSeq === "number" && res.oldestSeq > 0
          ? res.oldestSeq
          : nextMsgs.length > 0
            ? nextMsgs[0].seq
            : null
      const nextNewest =
        typeof res.newestSeq === "number" && res.newestSeq > 0
          ? res.newestSeq
          : nextMsgs.length > 0
            ? nextMsgs[nextMsgs.length - 1].seq
            : null
      setHasMoreMessages(nextHasMore)
      hasMoreMessagesRef.current = nextHasMore
      setHasNewerMessages(nextHasNewer)
      hasNewerMessagesRef.current = nextHasNewer
      setOldestSeq(nextOldest)
      oldestSeqRef.current = nextOldest
      setNewestSeq(nextNewest)
      newestSeqRef.current = nextNewest
      if (typeof res.totalMessages === "number") setTotalMessages(res.totalMessages)
      if (nextHasNewer) setShowScrollBottom(true)
    } catch (err) {
      toast.error(err, tr("Не удалось перейти к сообщению", "Failed to jump to message"))
    } finally {
      loadingOlderRef.current = false
      setLoadingOlderMessages(false)
      const pendingSeq = pendingJumpToSeqRef.current
      const curOldest = oldestSeqRef.current
      const curNewest = newestSeqRef.current
      if (
        pendingSeq !== null &&
        pendingSeq !== cleanTarget &&
        activeSessionIdRef.current === targetSessionId &&
        ((curOldest !== null && pendingSeq < curOldest) ||
          (curNewest !== null && pendingSeq > curNewest))
      ) {
        handleJumpWindowToSeq(pendingSeq).catch(() => {})
      }
    }
  }

  async function handleLoadNewerMessages() {
    const targetSessionId = activeSessionIdRef.current
    const curNewest = newestSeqRef.current
    if (!targetSessionId || !hasNewerMessagesRef.current || loadingNewerRef.current || curNewest === null) {
      return
    }
    loadingNewerRef.current = true
    setLoadingNewerMessages(true)
    try {
      const res = await client.get<{
        messages: SessionMessage[]
        totalMessages: number
        hasMoreMessages?: boolean
        hasNewerMessages?: boolean
        oldestSeq?: number | null
        newestSeq?: number | null
      }>(`/api/sessions/${targetSessionId}/messages?afterSeq=${curNewest}&turns=6`)
      if (activeSessionIdRef.current !== targetSessionId) return
      const newer = res.messages || []
      if (newer.length > 0) {
        suppressAutoScrollOnceRef.current = true
        setMessages((prev) => {
          const existingIds = new Set(prev.map((m) => m.id))
          const uniqueNewer = newer.filter((m) => !existingIds.has(m.id))
          return uniqueNewer.length > 0 ? [...prev, ...uniqueNewer] : prev
        })
      }
      const nextHasNewer = Boolean(res.hasNewerMessages)
      setHasNewerMessages(nextHasNewer)
      hasNewerMessagesRef.current = nextHasNewer
      if (typeof res.totalMessages === "number") setTotalMessages(res.totalMessages)
      const nextNewest =
        typeof res.newestSeq === "number" && res.newestSeq > 0
          ? res.newestSeq
          : newer.length > 0
            ? newer[newer.length - 1].seq
            : curNewest
      setNewestSeq(nextNewest)
      newestSeqRef.current = nextNewest
    } catch (err) {
      toast.error(err, tr("Не удалось загрузить следующие сообщения", "Failed to load newer messages"))
    } finally {
      loadingNewerRef.current = false
      setLoadingNewerMessages(false)
    }
  }

  function handleJumpToTurnSeq(targetSeq: number) {
    const el = scrollRef.current
    if (el) {
      const existing = findElementForSeq(el, targetSeq)
      if (existing) {
        pendingJumpToSeqRef.current = null
        suppressAutoScrollOnceRef.current = true
        const cRect = el.getBoundingClientRect()
        const tRect = existing.getBoundingClientRect()
        const delta = Math.abs(tRect.top - cRect.top)
        const nextTop = Math.max(0, el.scrollTop + (tRect.top - cRect.top) - 20)
        const nearAfter = !hasNewerMessagesRef.current && el.scrollHeight - nextTop - el.clientHeight < 80
        isNearBottomRef.current = nearAfter
        setShowScrollBottom(hasNewerMessagesRef.current || (!nearAfter && messages.length > 2))
        el.scrollTo({
          top: nextTop,
          behavior: delta < 2400 ? "smooth" : "auto",
        })
        flashHighlightedSeq(targetSeq)
        return
      }
    }
    pendingJumpToSeqRef.current = targetSeq
    isNearBottomRef.current = false
    suppressAutoScrollOnceRef.current = true
    const curOldest = oldestSeqRef.current
    const isCloseAbove =
      hasMoreMessagesRef.current &&
      curOldest !== null &&
      targetSeq < curOldest &&
      curOldest - targetSeq <= 600
    if (isCloseAbove) {
      handleLoadOlderMessages({ downToSeq: targetSeq }).catch(() => {})
    } else {
      handleJumpWindowToSeq(targetSeq).catch(() => {})
    }
  }

  function handleSelectGlobalSearchHit(hit: GlobalSearchHit) {
    if (!hit.sessionId) return
    const targetSeq = typeof hit.seq === "number" && hit.seq > 0 ? hit.seq : null
    if (hit.sessionId === activeSessionId) {
      if (targetSeq !== null) handleJumpToTurnSeq(targetSeq)
      return
    }
    if (targetSeq !== null) {
      crossSessionJumpRef.current = { sessionId: hit.sessionId, seq: targetSeq }
    } else {
      crossSessionJumpRef.current = null
    }
    setActiveSessionId(hit.sessionId)
    if (isMobile) setShowSessionsPane(false)
  }

  async function refreshGitDirtyCount(sessionId: string) {
    if (!canUseSandbox) return
    try {
      const r = await client.get<{ repos?: SessionGitRepoSummary[] }>(`/api/sessions/${sessionId}/git/repos`)
      if (activeSessionIdRef.current !== sessionId) return
      const dirty = (r.repos || []).reduce((acc, repo) => acc + (repo.dirtyCount || 0), 0)
      setGitDirtyCount(dirty)
    } catch {
      // ignore
    }
  }

  async function refreshPromptTemplates() {
    try {
      const res = await client.get<{ templates?: PromptTemplateRecord[] }>("/api/templates")
      if (Array.isArray(res?.templates)) setPromptTemplates(res.templates)
    } catch {
      // ignore
    }
  }

  async function refreshUserAccountsForTriggers() {
    try {
      const res = await client.get<{ accounts?: SanitizedAccount[] }>("/api/accounts")
      if (Array.isArray(res?.accounts)) setUserAccounts(res.accounts)
    } catch {
      // ignore
    }
  }

  useEffect(() => {
    refreshPromptTemplates().catch(() => {})
    refreshUserAccountsForTriggers().catch(() => {})
  }, [client])

  useEffect(() => {
    if (openPicker === "schedule") {
      refreshUserAccountsForTriggers().catch(() => {})
    }
  }, [openPicker])

  async function refreshSandboxFiles(sessionId: string) {
    const r = await client.get<{ files: SandboxFileItem[] }>(`/api/sessions/${sessionId}/files`)
    setSandboxFiles(r.files || [])
  }

  function resetStreamingBuffers() {
    textDeltaBufRef.current = ""
    thinkingDeltaBufRef.current = ""
    if (streamTimerRef.current !== null) {
      clearTimeout(streamTimerRef.current)
      streamTimerRef.current = null
    }
    if (streamRafRef.current !== null) {
      cancelAnimationFrame(streamRafRef.current)
      streamRafRef.current = null
    }
    setStreamingText("")
    setStreamingThinking("")
  }

  function scheduleStreamFlush() {
    if (streamTimerRef.current !== null || streamRafRef.current !== null) return
    // Adaptive 33ms (~30fps) pacer:
    // - Small token deltas appear immediately on the next tick.
    // - Paragraph-sized bursts (e.g. Gemini thought summary blocks) reveal smoothly over ~180–280ms
    //   instead of jarring whole-paragraph teleports, while always catching up rapidly on large backlogs.
    streamTimerRef.current = setTimeout(() => {
      streamTimerRef.current = null
      streamRafRef.current = requestAnimationFrame(() => {
        streamRafRef.current = null
        const rawText = textDeltaBufRef.current
        const rawThink = thinkingDeltaBufRef.current

        if (rawText) {
          const sliceSize = rawText.length <= 40 ? rawText.length : Math.max(24, Math.ceil(rawText.length / 5))
          const { chunk, rest } = takeSmoothChunk(rawText, sliceSize)
          textDeltaBufRef.current = rest
          if (chunk) setStreamingText((prev) => prev + chunk)
        }
        if (rawThink) {
          const sliceSize = rawThink.length <= 36 ? rawThink.length : Math.max(22, Math.ceil(rawThink.length / 6))
          const { chunk, rest } = takeSmoothChunk(rawThink, sliceSize)
          thinkingDeltaBufRef.current = rest
          if (chunk) setStreamingThinking((prev) => prev + chunk)
        }
        if (textDeltaBufRef.current.length > 0 || thinkingDeltaBufRef.current.length > 0) {
          scheduleStreamFlush()
        }
      })
    }, 33)
  }

  function flushWsBatchNow() {
    if (wsBatchRafRef.current !== null) {
      cancelAnimationFrame(wsBatchRafRef.current)
      wsBatchRafRef.current = null
    }
    const toolPatches = pendingToolsPatchRef.current
    if (toolPatches.length > 0) {
      pendingToolsPatchRef.current = []
      setActiveTools((prev) => {
        let next = prev
        let changed = false
        for (const patch of toolPatches) {
          if (patch.kind === "remove") {
            if (patch.tcId in next) {
              if (!changed) {
                next = { ...next }
                changed = true
              }
              delete next[patch.tcId]
            }
          } else if (patch.kind === "call") {
            const p = patch.payload || {}
            const existing = next[patch.tcId]
            const incomingArgs = (p.args as Record<string, unknown>) || {}
            const isPreparing = p.phase === "preparing"
            const mergedArgs =
              Object.keys(incomingArgs).length > 0
                ? isPreparing && existing?.args
                  ? { ...existing.args, ...incomingArgs }
                  : incomingArgs
                : existing?.args || {}
            const nextStatus: LiveToolEvent["status"] =
              existing?.status === "done" || existing?.status === "error"
                ? existing.status
                : isPreparing && existing?.status !== "running"
                  ? "preparing"
                  : "running"
            const streamingChars =
              typeof p.streamingChars === "number" ? p.streamingChars : existing?.streamingChars
            const streamingLines =
              typeof p.streamingLines === "number" ? p.streamingLines : existing?.streamingLines
            const targetPreview =
              typeof p.targetPreview === "string" && p.targetPreview.trim()
                ? p.targetPreview.trim()
                : existing?.targetPreview
            const reasonPreview =
              typeof p.reasonPreview === "string" && p.reasonPreview.trim()
                ? p.reasonPreview.trim()
                : existing?.reasonPreview
            const contentPreview =
              typeof p.contentPreview === "string" && p.contentPreview.trim()
                ? p.contentPreview
                : existing?.contentPreview
            const rawPreview =
              typeof p.rawPreview === "string" && p.rawPreview.trim()
                ? p.rawPreview
                : existing?.rawPreview
            if (!changed) {
              next = { ...next }
              changed = true
            }
            next[patch.tcId] = {
              toolCallId: patch.tcId,
              name: String(p.name || existing?.name || "tool"),
              args: mergedArgs,
              status: nextStatus,
              ...(nextStatus === "preparing"
                ? {
                    ...(streamingChars !== undefined ? { streamingChars } : {}),
                    ...(streamingLines !== undefined ? { streamingLines } : {}),
                    ...(targetPreview ? { targetPreview } : {}),
                    ...(reasonPreview ? { reasonPreview } : {}),
                    ...(contentPreview ? { contentPreview } : {}),
                    ...(rawPreview ? { rawPreview } : {}),
                  }
                : {
                    ...(reasonPreview ? { reasonPreview } : {}),
                  }),
              ...(existing?.resultRaw !== undefined ? { resultRaw: existing.resultRaw } : {}),
            }
          } else if (patch.kind === "result") {
            const p = patch.payload || {}
            const existing = next[patch.tcId]
            const rawRes = p.result
            const resultRaw =
              typeof rawRes === "string"
                ? rawRes
                : rawRes !== undefined
                  ? JSON.stringify(rawRes)
                  : null
            const isErr = Boolean(p.isError)
            if (!changed) {
              next = { ...next }
              changed = true
            }
            next[patch.tcId] = {
              toolCallId: patch.tcId,
              name: String(p.name || existing?.name || "tool"),
              args: existing?.args || {},
              status: isErr ? "error" : "done",
              resultRaw,
              ...(existing?.targetPreview ? { targetPreview: existing.targetPreview } : {}),
              ...(existing?.reasonPreview ? { reasonPreview: existing.reasonPreview } : {}),
            }
          }
        }
        return changed ? next : prev
      })
    }
    const msgs = pendingMessagesRef.current
    if (msgs.length > 0) {
      pendingMessagesRef.current = []
      if (hasNewerMessagesRef.current) {
        setTotalMessages((prev) => prev + msgs.length)
      } else {
        let addedCount = 0
        let minAddedSeq: number | null = null
        let maxAddedSeq: number | null = null
        setMessages((prev) => {
          const existingIds = new Set(prev.map((m) => m.id))
          const unique = msgs.filter((m) => !existingIds.has(m.id))
          if (unique.length === 0) return prev
          addedCount = unique.length
          for (const u of unique) {
            if (typeof u.seq === "number") {
              if (minAddedSeq === null || u.seq < minAddedSeq) minAddedSeq = u.seq
              if (maxAddedSeq === null || u.seq > maxAddedSeq) maxAddedSeq = u.seq
            }
          }
          return [...prev, ...unique]
        })
        if (addedCount > 0) {
          setTotalMessages((prev) => prev + addedCount)
        }
        if (minAddedSeq !== null && oldestSeqRef.current === null) {
          setOldestSeq(minAddedSeq)
          oldestSeqRef.current = minAddedSeq
        }
        if (maxAddedSeq !== null && (newestSeqRef.current === null || maxAddedSeq > newestSeqRef.current)) {
          setNewestSeq(maxAddedSeq)
          newestSeqRef.current = maxAddedSeq
        }
      }
    }
  }

  function scheduleWsBatchFlush() {
    if (wsBatchRafRef.current !== null) return
    wsBatchRafRef.current = requestAnimationFrame(() => {
      wsBatchRafRef.current = null
      flushWsBatchNow()
    })
  }

  function scheduleSessionsRefresh(delayMs = 350) {
    if (sessionsRefreshTimerRef.current) clearTimeout(sessionsRefreshTimerRef.current)
    sessionsRefreshTimerRef.current = setTimeout(() => {
      sessionsRefreshTimerRef.current = null
      loadSessionsAndModels().catch(() => {})
    }, delayMs)
  }

  function scheduleModelsRefresh(delayMs = 1_000) {
    if (modelsRefreshTimerRef.current) clearTimeout(modelsRefreshTimerRef.current)
    modelsRefreshTimerRef.current = setTimeout(() => {
      modelsRefreshTimerRef.current = null
      client
        .get<{ data: UnifiedModel[] }>("/v1/models")
        .then((res) => {
          if (Array.isArray(res.data) && res.data.length > 0) setModels(res.data)
        })
        .catch(() => {})
    }, delayMs)
  }

  function scheduleHarnessesRefresh(delayMs = 400) {
    if (harnessesRefreshTimerRef.current) clearTimeout(harnessesRefreshTimerRef.current)
    harnessesRefreshTimerRef.current = setTimeout(() => {
      harnessesRefreshTimerRef.current = null
      client
        .get<{ harnesses: HarnessRecord[] }>("/api/harnesses")
        .then((r) => {
          if (Array.isArray(r.harnesses)) setHarnesses(r.harnesses)
        })
        .catch(() => {})
    }, delayMs)
  }

  function scheduleSandboxRefresh(sessionId: string, delayMs = 350) {
    if (sandboxRefreshTimerRef.current) clearTimeout(sandboxRefreshTimerRef.current)
    sandboxRefreshTimerRef.current = setTimeout(() => {
      sandboxRefreshTimerRef.current = null
      refreshSandboxFiles(sessionId).catch(() => {})
    }, delayMs)
  }

  useEffect(() => {
    initialReadyFiredRef.current = false
    loadSessionsAndModels({ isInitialBoot: true }).catch(() => {})
    client
      .get<{ settings: Partial<ServerSettings> }>("/api/settings")
      .then((r) => {
        if (typeof r?.settings?.allowUserHarnesses === "boolean") {
          setAllowUserHarnesses(r.settings.allowUserHarnesses)
        }
      })
      .catch(() => {})
    return () => {
      if (streamTimerRef.current !== null) clearTimeout(streamTimerRef.current)
      if (streamRafRef.current !== null) cancelAnimationFrame(streamRafRef.current)
      if (wsBatchRafRef.current !== null) cancelAnimationFrame(wsBatchRafRef.current)
      if (sessionsRefreshTimerRef.current) clearTimeout(sessionsRefreshTimerRef.current)
      if (modelsRefreshTimerRef.current) clearTimeout(modelsRefreshTimerRef.current)
      if (harnessesRefreshTimerRef.current) clearTimeout(harnessesRefreshTimerRef.current)
      if (sandboxRefreshTimerRef.current) clearTimeout(sandboxRefreshTimerRef.current)
      if (lastSessionSyncTimerRef.current) clearTimeout(lastSessionSyncTimerRef.current)
    }
  }, [client])

  useEffect(() => {
    if (!activeSessionId || !selectedSubagentId) {
      setSelectedSubagentDetail(null)
      return
    }
    let cancelled = false
    setLoadingSubagentDetail(true)
    client
      .get<{ run: SubagentRunDetail; peerMessages?: SubagentPeerMessage[] }>(
        `/api/sessions/${activeSessionId}/subagents/${selectedSubagentId}`
      )
      .then((res) => {
        if (cancelled) return
        if (res.run) setSelectedSubagentDetail(res.run)
        if (Array.isArray(res.peerMessages) && res.peerMessages.length > 0) {
          setSubagentPeerMessages((prev) => {
            const byId = new Map(prev.map((m) => [m.id, m]))
            for (const pm of res.peerMessages!) byId.set(pm.id, pm)
            return Array.from(byId.values())
          })
        }
      })
      .catch(() => {
        if (!cancelled) setSelectedSubagentDetail(null)
      })
      .finally(() => {
        if (!cancelled) setLoadingSubagentDetail(false)
      })
    return () => {
      cancelled = true
    }
  }, [client, activeSessionId, selectedSubagentId])

  // Keep parent folders expanded whenever the active session or any running session is inside them
  useEffect(() => {
    const validProjIds = new Set(projects.map((p) => p.id))
    const openProjIds = new Set<string>()
    let openGeneral = false
    for (const s of sessions) {
      if (s.id === activeSessionId || s.status === "running") {
        if (s.projectId && validProjIds.has(s.projectId)) {
          openProjIds.add(s.projectId)
        } else {
          openGeneral = true
        }
      }
    }
    if (openProjIds.size === 0 && !openGeneral) return
    setCollapsedProjects((prev) => {
      let changed = false
      const next = { ...prev }
      for (const pid of openProjIds) {
        if (next[pid] !== false) {
          next[pid] = false
          changed = true
        }
      }
      if (openGeneral && next["__general__"]) {
        next["__general__"] = false
        changed = true
      }
      return changed ? next : prev
    })
  }, [activeSessionId, sessions, projects])

  useEffect(() => {
    if (activeSessionId) {
      const now = Date.now()
      writeLocalLastSession(client.baseUrl, activeSessionId, now)
      if (lastSessionServerSyncRef.current !== activeSessionId) {
        if (lastSessionSyncTimerRef.current) clearTimeout(lastSessionSyncTimerRef.current)
        const targetSid = activeSessionId
        lastSessionSyncTimerRef.current = setTimeout(() => {
          lastSessionSyncTimerRef.current = null
          lastSessionServerSyncRef.current = targetSid
          client
            .patch("/api/user/preferences", {
              lastSessionId: targetSid,
              lastSessionUpdatedAt: now,
            })
            .catch(() => {})
        }, 350)
      }
      if (skipNextSessionEffectIdRef.current === activeSessionId) {
        skipNextSessionEffectIdRef.current = null
        return
      }
      resetStreamingBuffers()
      pendingToolsPatchRef.current = []
      pendingMessagesRef.current = []
      if (wsBatchRafRef.current !== null) {
        cancelAnimationFrame(wsBatchRafRef.current)
        wsBatchRafRef.current = null
      }
      pendingInstantScrollRef.current = true
      pendingJumpToSeqRef.current = null
      loadingOlderRef.current = false
      loadingNewerRef.current = false
      setLoadingOlderMessages(false)
      setLoadingNewerMessages(false)
      prependScrollRestoreRef.current = null
      setMessages([])
      setHasMoreMessages(false)
      hasMoreMessagesRef.current = false
      setHasNewerMessages(false)
      hasNewerMessagesRef.current = false
      setTotalMessages(0)
      setOldestSeq(null)
      oldestSeqRef.current = null
      setNewestSeq(null)
      newestSeqRef.current = null
      setTurnIndex([])
      setServerUsageSummary(null)
      setSessionLoading(true)
      setActiveTools({})
      setLiveStage(null)
      setLiveMetrics(null)
      setActivePlan(null)
      setQueuedMessages([])
      setPendingQuestion(null)
      replacePreviewFile(null)
      setContextStatus(null)
      setTerminals([])
      setSubagentRuns([])
      setSubagentPeerMessages([])
      setOpenSubagentTabIds([])
      setSelectedSubagentId(null)
      setSelectedSubagentDetail(null)
      setSubagentLiveBuffers({})
      setSelectedTerminalId(null)
      setRightPanelTab((prev) => (prev.startsWith("subagent:") ? (canUseSandbox ? "files" : "subagents") : prev))
      setGitDirtyCount(0)
      loadSessionDetails(activeSessionId, { jumpToBottom: true }).catch(() => {})
    } else {
      setSessionLoading(false)
      setHasMoreMessages(false)
      hasMoreMessagesRef.current = false
      setHasNewerMessages(false)
      hasNewerMessagesRef.current = false
      setOldestSeq(null)
      oldestSeqRef.current = null
      setNewestSeq(null)
      newestSeqRef.current = null
      setActivePlan(null)
      setQueuedMessages([])
      setPendingQuestion(null)
      setContextStatus(null)
      setTerminals([])
      setSubagentRuns([])
      setSubagentPeerMessages([])
      setOpenSubagentTabIds([])
      setSelectedSubagentId(null)
      setSelectedSubagentDetail(null)
      setSubagentLiveBuffers({})
      setSelectedTerminalId(null)
      setRightPanelTab((prev) => (prev.startsWith("subagent:") ? (canUseSandbox ? "files" : "subagents") : prev))
    }
  }, [activeSessionId])

  // Subscribe to the shared multiplexed Engine WebSocket hub
  useEffect(() => {
    return client.subscribeEvents((event) => {
      if (event.type === "__reconnected__") {
        scheduleSessionsRefresh(50)
        if (activeSessionId) loadSessionDetails(activeSessionId).catch(() => {})
        return
      }
      const eventProjectId =
        typeof event.payload?.projectId === "string" ? event.payload.projectId : null
      const matchesActiveScope =
        event.sessionId === activeSessionId ||
        Boolean(activeSession?.projectId && eventProjectId && eventProjectId === activeSession.projectId)

      if (event.type === "session.stage" && event.sessionId === activeSessionId) {
        const rawMetrics = event.payload?.liveMetrics as Partial<LiveTurnMetrics> | undefined
        if (rawMetrics && typeof rawMetrics === "object") {
          setLiveMetrics({
            inputTokens: Number(rawMetrics.inputTokens || 0),
            outputTokens: Number(rawMetrics.outputTokens || 0),
            cachedTokens: Number(rawMetrics.cachedTokens || 0),
            costUsd: Number(rawMetrics.costUsd || 0),
            llmSteps: Number(rawMetrics.llmSteps || 0),
            accountLabel: typeof rawMetrics.accountLabel === "string" ? rawMetrics.accountLabel : undefined,
          })
        }
        if (event.payload?.metricsOnly === true) {
          return
        }
        const phase = String(event.payload?.phase || "working")
        if (phase === "retrying") {
          resetStreamingBuffers()
        }
        const label = String(event.payload?.label || tr("Выполняется...", "Running..."))
        const detail =
          typeof event.payload?.detail === "string" && event.payload.detail.trim()
            ? event.payload.detail.trim()
            : undefined
        const resolvedModel =
          typeof event.payload?.resolvedModel === "string" && event.payload.resolvedModel.trim()
            ? event.payload.resolvedModel.trim()
            : undefined
        setLiveStage((prev) => {
          const nextModel = resolvedModel || prev?.resolvedModel
          if (
            prev &&
            prev.phase === phase &&
            prev.label === label &&
            prev.detail === detail &&
            prev.resolvedModel === nextModel
          ) {
            return prev
          }
          // Preserve elapsed timer when only live progress detail/count updates within the same phase
          const keepStartedAt = prev && prev.phase === phase ? prev.startedAt : Date.now()
          return { phase, label, detail, resolvedModel: nextModel, startedAt: keepStartedAt }
        })
      } else if (event.type === "session.delta_reset" && event.sessionId === activeSessionId) {
        resetStreamingBuffers()
      } else if (event.type === "session.delta" && event.sessionId === activeSessionId) {
        const delta = String(event.payload?.delta || "")
        if (delta) {
          textDeltaBufRef.current += delta
          scheduleStreamFlush()
        }
      } else if (event.type === "session.thinking" && event.sessionId === activeSessionId) {
        const delta = String(event.payload?.delta || "")
        if (delta) {
          thinkingDeltaBufRef.current += delta
          scheduleStreamFlush()
        }
      } else if (event.type === "session.tool_call" && event.sessionId === activeSessionId) {
        const tcId = String(event.payload?.toolCallId || `live_${Date.now()}`)
        pendingToolsPatchRef.current.push({
          kind: "call",
          tcId,
          payload: (event.payload || {}) as Record<string, unknown>,
        })
        scheduleWsBatchFlush()
      } else if (event.type === "session.tool_result" && event.sessionId === activeSessionId) {
        const tcId = String(event.payload?.toolCallId || "")
        if (!tcId) return
        pendingToolsPatchRef.current.push({
          kind: "result",
          tcId,
          payload: (event.payload || {}) as Record<string, unknown>,
        })
        scheduleWsBatchFlush()
      } else if (event.type === "session.context" && event.sessionId === activeSessionId) {
        const nextContext = event.payload?.context as SessionContextStatus | undefined
        if (nextContext) setContextStatus(nextContext)
      } else if (event.type === "session.plan" && event.sessionId === activeSessionId) {
        const nextPlan = event.payload?.plan as SessionPlan | null | undefined
        if (nextPlan && Array.isArray(nextPlan.steps) && nextPlan.steps.length > 0) {
          setActivePlan(nextPlan)
        } else {
          setActivePlan(null)
        }
      } else if (event.type === "session.queue" && event.sessionId === activeSessionId) {
        const nextQueue = event.payload?.queue
        if (Array.isArray(nextQueue)) {
          setQueuedMessages(nextQueue as QueuedSessionMessage[])
        }
      } else if (event.type === "session.git" && matchesActiveScope && activeSessionId) {
        setGitRefreshTick((n) => n + 1)
        refreshGitDirtyCount(activeSessionId).catch(() => {})
        scheduleSandboxRefresh(activeSessionId, 250)
      } else if (event.type === "session.question" && event.sessionId === activeSessionId) {
        const q = event.payload?.question as AgentQuestionPrompt | undefined
        if (q) setPendingQuestion(q)
      } else if (event.type === "session.question_resolved" && event.sessionId === activeSessionId) {
        const qId = String(event.payload?.questionId || "")
        setPendingQuestion((prev) => (!qId || prev?.id === qId ? null : prev))
      } else if (event.type === "session.terminal" && matchesActiveScope) {
        const list = event.payload?.terminals
        if (Array.isArray(list)) {
          setTerminals(list as SessionTerminalInfo[])
        }
      } else if (event.type === "followg.synced" && matchesActiveScope && activeSessionId) {
        scheduleSandboxRefresh(activeSessionId, 200)
      } else if (event.type === "session.message" && event.sessionId === activeSessionId) {
        const msg = event.payload?.message as SessionMessage | undefined
        if (msg) {
          if (msg.role === "assistant") {
            resetStreamingBuffers()
          }
          if (msg.role === "tool" && msg.toolCallId) {
            pendingToolsPatchRef.current.push({ kind: "remove", tcId: msg.toolCallId })
          }
          pendingMessagesRef.current.push(msg)
          scheduleWsBatchFlush()
        }
      } else if (event.type === "session.status" || event.type === "session.updated") {
        const st = String(event.payload?.status || "")
        const reason = String(event.payload?.reason || "")
        const nextTitle = typeof event.payload?.sessionTitle === "string" ? event.payload.sessionTitle : ""
        if (event.sessionId && (st || nextTitle)) {
          const shouldClearInterrupted =
            st === "running" || (st === "idle" && reason === "completed")
          setSessions((prev) =>
            prev.map((s) =>
              s.id === event.sessionId
                ? {
                    ...s,
                    ...(st ? { status: st as AgentSession["status"] } : {}),
                    ...(nextTitle ? { title: nextTitle } : {}),
                    ...(shouldClearInterrupted && s.metadata?.interrupted
                      ? { metadata: { ...s.metadata, interrupted: null } }
                      : {}),
                  }
                : s
            )
          )
        }
        if (event.sessionId === activeSessionId) {
          if (st === "running") {
            setRunStartedAt((prev) => prev ?? Date.now())
          } else if (st === "idle" || st === "error") {
            flushWsBatchNow()
            resetStreamingBuffers()
            setActiveTools({})
            setLiveStage(null)
            setLiveMetrics(null)
            setRunStartedAt(null)
          }
        }
        const action = String(event.payload?.action || "")
        if (activeSessionId && event.sessionId === activeSessionId) {
          if (action === "deleted") {
            const removed = Array.isArray(event.payload?.removedIds)
              ? new Set((event.payload!.removedIds as unknown[]).map((x) => String(x)))
              : null
            if (removed && removed.size > 0) {
              setMessages((prev) => prev.filter((m) => !removed.has(m.id)))
              setTurnIndex((prev) => prev.filter((t) => !removed.has(t.id)))
              setTotalMessages((prev) => Math.max(0, prev - removed.size))
            }
          } else if (action === "edited" || action === "reverted") {
            loadSessionDetails(activeSessionId, { authoritativeReplace: true }).catch(() => {})
          } else if (st === "idle" || st === "error" || event.type === "session.updated") {
            scheduleSandboxRefresh(activeSessionId, 300)
          }
        } else if (activeSessionId && matchesActiveScope && event.type === "session.updated") {
          scheduleSandboxRefresh(activeSessionId, 300)
        }
        // Only reload session/model lists when a run finishes or session metadata/list changed (not on every running tick!)
        if (st === "idle" || st === "error" || event.type === "session.updated") {
          scheduleSessionsRefresh(400)
        }
      } else if (event.type === "account.updated" || event.type === "routes.updated") {
        // Account usage updates fire after every tool step — only refresh /v1/models (debounced 1s),
        // never reload /api/sessions + /api/harnesses + /api/pc-approvals!
        scheduleModelsRefresh(1_000)
      } else if (event.type === "session.subagent" && event.sessionId === activeSessionId) {
        const p = (event.payload || {}) as Record<string, unknown>
        const subId = String(p.subagentId || "")
        if (!subId) return
        const st = String(p.status || "")
        if (st === "delta") {
          if (readLocalUiPreferences().subagentLiveStream === false) return
          const textDelta = typeof p.textDelta === "string" ? p.textDelta : ""
          const thinkingDelta = typeof p.thinkingDelta === "string" ? p.thinkingDelta : ""
          if (textDelta || thinkingDelta) {
            setSubagentLiveBuffers((prev) => {
              const cur = prev[subId] || { text: "", thinking: "" }
              return {
                ...prev,
                [subId]: {
                  text: cur.text + textDelta,
                  thinking: cur.thinking + thinkingDelta,
                },
              }
            })
          }
          return
        }
        if (st === "entry" && p.entry && typeof p.entry === "object") {
          const entry = p.entry as SubagentTranscriptEntry
          setSubagentLiveBuffers((prev) => {
            if (!(subId in prev)) return prev
            const next = { ...prev }
            delete next[subId]
            return next
          })
          setSelectedSubagentDetail((prev) => {
            if (!prev || prev.subagentId !== subId) return prev
            if (prev.transcript.some((e) => e.index === entry.index)) return prev
            return { ...prev, transcript: [...prev.transcript, entry] }
          })
          setSubagentRuns((prev) =>
            prev.map((r) =>
              r.subagentId === subId ? { ...r, messageCount: r.messageCount + 1 } : r
            )
          )
          return
        }
        if (st === "message" && p.peerMessage && typeof p.peerMessage === "object") {
          const pm = p.peerMessage as SubagentPeerMessage
          setSubagentPeerMessages((prev) => (prev.some((x) => x.id === pm.id) ? prev : [...prev, pm]))
          return
        }
        const normalizedStatus: SubagentRunSummary["status"] =
          st === "completed" ? "completed" : st === "error" ? "error" : "running"
        setSubagentRuns((prev) => {
          const idx = prev.findIndex((r) => r.subagentId === subId)
          const nowIso = new Date().toISOString()
          const base: SubagentRunSummary =
            idx >= 0
              ? { ...prev[idx] }
              : {
                  subagentId: subId,
                  ...(typeof p.parentToolCallId === "string" && p.parentToolCallId
                    ? { parentToolCallId: p.parentToolCallId }
                    : {}),
                  name: String(p.agent || "subagent"),
                  role: String(p.role || "Subagent"),
                  model: String(p.model || selectedModel),
                  toolPreset: String(p.toolPreset || "research"),
                  status: normalizedStatus,
                  step: Number(p.step || 0),
                  maxSteps: Number(p.maxSteps || 15),
                  taskPreview: String(p.taskPreview || ""),
                  messageCount: 0,
                  startedAt: nowIso,
                }
          if (typeof p.parentToolCallId === "string" && p.parentToolCallId) {
            base.parentToolCallId = p.parentToolCallId
          }
          if (typeof p.agent === "string" && p.agent) base.name = p.agent
          if (typeof p.role === "string" && p.role) base.role = p.role
          if (typeof p.model === "string" && p.model) base.model = p.model
          if (typeof p.toolPreset === "string" && p.toolPreset) base.toolPreset = p.toolPreset
          if (typeof p.step === "number") base.step = p.step
          if (typeof p.maxSteps === "number") base.maxSteps = p.maxSteps
          if (typeof p.taskPreview === "string" && p.taskPreview) base.taskPreview = p.taskPreview
          if (typeof p.reportPreview === "string") base.summaryPreview = p.reportPreview
          if (typeof p.error === "string") base.error = p.error
          if (typeof p.finishedAt === "string") base.finishedAt = p.finishedAt
          base.status = normalizedStatus
          if (idx >= 0) {
            const copy = [...prev]
            copy[idx] = base
            return copy
          }
          return [...prev, base]
        })
        if (st === "started") {
          setSelectedSubagentId((prev) => prev || subId)
        }
        if (st === "completed" || st === "error") {
          setSubagentLiveBuffers((prev) => {
            if (!(subId in prev)) return prev
            const next = { ...prev }
            delete next[subId]
            return next
          })
          client
            .get<{ run: SubagentRunDetail }>(`/api/sessions/${activeSessionId}/subagents/${subId}`)
            .then((res) => {
              if (res.run) {
                setSelectedSubagentDetail((cur) =>
                  cur && cur.subagentId === subId ? res.run : cur
                )
              }
            })
            .catch(() => {})
        }
      } else if (event.type === "settings.updated") {
        const s = event.payload?.settings as Partial<ServerSettings> | undefined
        if (s && typeof s.allowUserHarnesses === "boolean") {
          setAllowUserHarnesses(s.allowUserHarnesses)
        }
      } else if (event.type === "harnesses.updated" || event.type === "pc_bridge.status") {
        scheduleHarnessesRefresh(400)
      } else if (event.type === "pc_approval.requested" || event.type === "pc_approval.resolved") {
        client
          .get<{ approvals: PcApproval[] }>("/api/pc-approvals?status=pending")
          .then((r) => setApprovals(r.approvals || []))
          .catch(() => {})
      }
    })
  }, [client, activeSessionId])

  // Instant bottom-jump on session open, direct navigator jumps, AND scroll-anchor preservation when prepending older history!
  // Runs synchronously in useLayoutEffect BEFORE paint so large chats NEVER visibly jump or scroll top→bottom.
  useLayoutEffect(() => {
    const el = scrollRef.current
    if (!el) return
    if (pendingJumpToSeqRef.current !== null) {
      const targetSeq = pendingJumpToSeqRef.current
      const target = findElementForSeq(el, targetSeq)
      if (target) {
        pendingJumpToSeqRef.current = null
        prependScrollRestoreRef.current = null
        suppressAutoScrollOnceRef.current = true
        const cRect = el.getBoundingClientRect()
        const tRect = target.getBoundingClientRect()
        const nextTop = Math.max(0, el.scrollTop + (tRect.top - cRect.top) - 20)
        el.scrollTop = nextTop
        const nearAfter = !hasNewerMessagesRef.current && el.scrollHeight - nextTop - el.clientHeight < 80
        isNearBottomRef.current = nearAfter
        setShowScrollBottom(hasNewerMessagesRef.current || (!nearAfter && messages.length > 2))
        flashHighlightedSeq(targetSeq)
        return
      }
    }
    if (prependScrollRestoreRef.current) {
      const { prevScrollHeight, prevScrollTop } = prependScrollRestoreRef.current
      prependScrollRestoreRef.current = null
      suppressAutoScrollOnceRef.current = true
      const nextTop = Math.max(0, el.scrollHeight - prevScrollHeight + prevScrollTop)
      el.scrollTop = nextTop
      isNearBottomRef.current = el.scrollHeight - nextTop - el.clientHeight < 80
      return
    }
    if (pendingInstantScrollRef.current && !sessionLoading && messages.length > 0) {
      programmaticScrollUntilRef.current = Date.now() + 180
      el.scrollTop = el.scrollHeight
      lastScrollTopRef.current = el.scrollTop
      pendingInstantScrollRef.current = false
      isNearBottomRef.current = true
      setShowScrollBottom(false)
    }
  }, [messages, sessionLoading, activeSessionId])

  // Merge server full turnIndex with any newly appended live user prompts
  const effectiveTurnIndex = useMemo<SessionTurnNavItem[]>(() => {
    const bySeq = new Map<number, SessionTurnNavItem>()
    for (const item of turnIndex) {
      bySeq.set(item.seq, item)
    }
    for (const m of messages) {
      if (m.role !== "user") continue
      if (!bySeq.has(m.seq)) {
        bySeq.set(m.seq, {
          id: m.id,
          seq: m.seq,
          index: 0,
          preview: String(m.content || "")
            .replace(/\s+/g, " ")
            .trim()
            .slice(0, 120),
          createdAt: m.createdAt,
        })
      }
    }
    return Array.from(bySeq.values())
      .sort((a, b) => a.seq - b.seq)
      .map((item, idx) => ({ ...item, index: idx + 1 }))
  }, [turnIndex, messages])

  // Sticky bottom auto-scroll: once pinned at bottom (by scrolling to end, opening session, or sending a message),
  // automatically tracks ALL new tokens, tool cards, and async layout growth (Mermaid, images, code blocks)
  // until the user explicitly scrolls upward.
  const isActivelyStreaming = Boolean(streamingText || streamingThinking)
  useEffect(() => {
    const el = scrollRef.current
    if (suppressAutoScrollOnceRef.current) {
      suppressAutoScrollOnceRef.current = false
      return
    }
    if (
      !uiPrefs.autoScroll ||
      !isNearBottomRef.current ||
      hasNewerMessagesRef.current ||
      !el ||
      pendingInstantScrollRef.current ||
      pendingJumpToSeqRef.current !== null ||
      prependScrollRestoreRef.current
    ) {
      return
    }
    programmaticScrollUntilRef.current = Date.now() + 140
    el.scrollTop = el.scrollHeight
    lastScrollTopRef.current = el.scrollTop
  }, [
    messages,
    streamingText,
    streamingThinking,
    activeTools,
    liveStage,
    approvals,
    pendingQuestion,
    queuedMessages,
    isActivelyStreaming,
    uiPrefs.autoScroll,
  ])

  // Observe feed content height changes (e.g., expanding tool blocks, Mermaid/image loads, streaming lines)
  // so sticky bottom lock stays glued to the very bottom even when height grows asynchronously.
  useEffect(() => {
    const feedEl = feedInnerRef.current
    if (!feedEl || typeof ResizeObserver === "undefined") return
    const ro = new ResizeObserver(() => {
      const el = scrollRef.current
      if (
        !el ||
        !uiPrefs.autoScroll ||
        !isNearBottomRef.current ||
        hasNewerMessagesRef.current ||
        pendingInstantScrollRef.current ||
        pendingJumpToSeqRef.current !== null ||
        prependScrollRestoreRef.current
      ) {
        return
      }
      if (el.scrollHeight - el.scrollTop - el.clientHeight > 2) {
        programmaticScrollUntilRef.current = Date.now() + 140
        el.scrollTop = el.scrollHeight
        lastScrollTopRef.current = el.scrollTop
      }
    })
    ro.observe(feedEl)
    return () => ro.disconnect()
  }, [uiPrefs.autoScroll, activeSessionId])

  async function handleStopSubagent(subagentId: string) {
    if (!activeSessionId) return
    try {
      await client.post(`/api/sessions/${activeSessionId}/subagents/${subagentId}/stop`)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : tr("Не удалось остановить сабагента", "Failed to stop subagent"))
    }
  }

  function handleOpenSubagentTab(subId: string) {
    if (!subId) return
    toggleSandboxPane(true)
    setOpenSubagentTabIds((prev) => (prev.includes(subId) ? prev : [...prev, subId]))
    setSelectedSubagentId(subId)
    setRightPanelTab(`subagent:${subId}`)
  }

  function handleCloseSubagentTab(subId: string) {
    setOpenSubagentTabIds((prev) => {
      const idx = prev.indexOf(subId)
      const next = prev.filter((item) => item !== subId)
      setRightPanelTab((currentTab) => {
        if (currentTab !== `subagent:${subId}`) return currentTab
        if (next.length > 0) {
          const fallbackId = next[Math.max(0, idx - 1)] || next[0]
          setSelectedSubagentId(fallbackId)
          return `subagent:${fallbackId}`
        }
        return "subagents"
      })
      return next
    })
  }

  function handleInspectTerminal(terminalId: string) {
    if (!terminalId) return
    toggleSandboxPane(true)
    setSelectedTerminalId(terminalId)
    setRightPanelTab("terminals")
  }

  // Stable callback ref so React.memo on AgentTurnCard never invalidates historical turns on streaming frames
  const turnCardHandlersRef = useRef({
    onCopy: (_id: string, _text: string) => {},
    onRegenerate: (_msg: SessionMessage) => {},
    onRevert: (_msg: SessionMessage) => {},
    onDelete: (_msg: SessionMessage) => {},
    onFork: (_msg: SessionMessage) => {},
    onOpenFile: (_p: string, _isPc?: boolean) => {},
    onInspectSubagent: (_subId: string) => {},
    onInspectTerminal: (_terminalId: string) => {},
  })
  turnCardHandlersRef.current = {
    onCopy: handleCopyText,
    onRegenerate: handleRegenerateMessage,
    onRevert: (msg) => handleRevertMessage(msg, true),
    onDelete: (msg) => {
      handleDeleteSingleMessage(msg, "turn").catch(() => {})
    },
    onFork: (msg) => {
      handleForkSession(msg.seq).catch(() => {})
    },
    onOpenFile: (p, isPc) => {
      handleOpenFileFromTimeline(p, isPc).catch(() => {})
    },
    onInspectSubagent: handleOpenSubagentTab,
    onInspectTerminal: handleInspectTerminal,
  }
  const stableTurnOnCopy = useCallback((id: string, text: string) => turnCardHandlersRef.current.onCopy(id, text), [])
  const stableTurnOnRegenerate = useCallback((msg: SessionMessage) => turnCardHandlersRef.current.onRegenerate(msg), [])
  const stableTurnOnRevert = useCallback((msg: SessionMessage) => turnCardHandlersRef.current.onRevert(msg), [])
  const stableTurnOnDelete = useCallback((msg: SessionMessage) => turnCardHandlersRef.current.onDelete(msg), [])
  const stableTurnOnFork = useCallback((msg: SessionMessage) => turnCardHandlersRef.current.onFork(msg), [])
  const stableTurnOnOpenFile = useCallback((p: string, isPc?: boolean) => turnCardHandlersRef.current.onOpenFile(p, isPc), [])
  const stableTurnOnInspectSubagent = useCallback((subId: string) => turnCardHandlersRef.current.onInspectSubagent(subId), [])
  const stableTurnOnInspectTerminal = useCallback((terminalId: string) => turnCardHandlersRef.current.onInspectTerminal(terminalId), [])

  // Global actions from Command Palette & keyboard shortcuts (⌘N, ⌘B, ⌘\, Esc)
  useEffect(() => {
    const onAction = (ev: Event) => {
      const detail = (ev as CustomEvent<{ type?: string }>).detail
      if (!detail?.type) return
      if (detail.type === "new_session") {
        handleCreateSession(null).catch(() => {})
      } else if (detail.type === "new_project") {
        setProjectModalState({ open: true, project: null })
      } else if (detail.type === "toggle_sessions") {
        setShowSessionsPane((v) => !v)
      } else if (detail.type === "toggle_sandbox") {
        toggleSandboxPane(!showSandboxPane)
      } else if (detail.type === "export_markdown" && activeSession) {
        exportSessionToMarkdown(activeSession, activeProject, messages)
      } else if (detail.type === "export_session_json" && activeSession) {
        handleExportSessionJson(activeSession.id).catch(() => {})
      } else if (detail.type === "open_session_import") {
        setImportModalOpen(true)
      } else if (detail.type === "global_search") {
        setGlobalSearchOpen(true)
      } else if (detail.type === "open_templates") {
        setTemplatesInitialDraft(null)
        setTemplatesModalOpen(true)
      } else if (detail.type === "open_git") {
        if (canUseSandbox) {
          toggleSandboxPane(true)
          setRightPanelTab("git")
        }
      } else if (detail.type === "refresh_sessions") {
        loadSessionsAndModels().catch(() => {})
      } else if (detail.type === "open_session") {
        const sid = (detail as { sessionId?: string }).sessionId
        if (sid) setActiveSessionId(sid)
      }
    }
    const onEsc = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return
      if (e.defaultPrevented) return
      const targetEl = e.target as HTMLElement | null
      const tag = targetEl?.tagName?.toUpperCase()
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || targetEl?.isContentEditable) {
        return
      }
      if (openPicker) {
        setOpenPicker(null)
        return
      }
      if (
        projectModalState.open ||
        settingsSession ||
        lightboxImage ||
        globalSearchOpen ||
        templatesModalOpen ||
        importModalOpen ||
        editingMsgId !== null ||
        Boolean(document.querySelector('[role="dialog"], [aria-modal="true"]'))
      ) {
        return
      }
      if (activeSession?.status === "running") {
        // Require double-Esc within 700ms so an accidental single Esc (e.g. closing a menu/tooltip)
        // NEVER aborts a running agent mid-work!
        const now = Date.now()
        if (now - lastEscAtRef.current < 700) {
          lastEscAtRef.current = 0
          handleStop().catch(() => {})
        } else {
          lastEscAtRef.current = now
          toast.info(
            tr("Нажмите Esc ещё раз, чтобы остановить агента", "Press Esc again to stop the agent")
          )
        }
      }
    }
    window.addEventListener("lg:action", onAction)
    window.addEventListener("keydown", onEsc)
    return () => {
      window.removeEventListener("lg:action", onAction)
      window.removeEventListener("keydown", onEsc)
    }
  }, [
    activeSession,
    activeProject,
    showSandboxPane,
    openPicker,
    projectModalState.open,
    settingsSession,
    lightboxImage,
    globalSearchOpen,
    templatesModalOpen,
    importModalOpen,
    editingMsgId,
    canUseSandbox,
    messages,
  ])

  async function handleCreateSession(projectId?: string | null) {
    try {
      const proj = projectId ? projects.find((p) => p.id === projectId) : null
      const desktop = !!window.lessgravityDesktop
      const localProjFolder = desktop && projectId ? getLocalProjectFolder(client.baseUrl, projectId) : ""
      const effectiveWorkingDir = localProjFolder || proj?.rootPath || undefined
      const hasPc = desktop && !!pcBridgeState?.clientId
      const createClientCtx: RequestClientContext | undefined = hasPc
        ? {
            clientType: "desktop",
            pcId: pcBridgeState?.clientId,
            pcHostname: pcBridgeState?.hostname,
            pcPlatform: pcBridgeState?.platform,
            pcArch: pcBridgeState?.arch,
            ...(effectiveWorkingDir ? { localWorkingDir: effectiveWorkingDir } : {}),
          }
        : undefined
      const res = await client.post<{ session: AgentSession }>("/api/sessions", {
        projectId: projectId ?? null,
        model: proj?.defaultModel || selectedModel,
        permissionMode: proj?.defaultPermissionMode || permissionMode,
        workingDir: effectiveWorkingDir,
        ...(createClientCtx ? { clientContext: createClientCtx } : {}),
      })
      const newSid = res.session.id
      sessionLoadSeqRef.current += 1
      skipNextSessionEffectIdRef.current = newSid
      activeSessionIdRef.current = newSid
      loadedSessionForScrollRef.current = newSid
      resetStreamingBuffers()
      pendingToolsPatchRef.current = []
      pendingMessagesRef.current = []
      if (wsBatchRafRef.current !== null) {
        cancelAnimationFrame(wsBatchRafRef.current)
        wsBatchRafRef.current = null
      }
      pendingInstantScrollRef.current = false
      pendingJumpToSeqRef.current = null
      loadingOlderRef.current = false
      loadingNewerRef.current = false
      prependScrollRestoreRef.current = null
      setLoadingOlderMessages(false)
      setLoadingNewerMessages(false)
      setSessionLoading(false)
      setMessages([])
      setHasMoreMessages(false)
      hasMoreMessagesRef.current = false
      setHasNewerMessages(false)
      hasNewerMessagesRef.current = false
      setTotalMessages(0)
      setOldestSeq(null)
      oldestSeqRef.current = null
      setNewestSeq(null)
      newestSeqRef.current = null
      setTurnIndex([])
      setServerUsageSummary(null)
      setActiveTools({})
      setLiveStage(null)
      setLiveMetrics(null)
      setActivePlan(null)
      setQueuedMessages([])
      setPendingQuestion(null)
      replacePreviewFile(null)
      setContextStatus(null)
      setTerminals([])
      setSubagentRuns([])
      setSubagentPeerMessages([])
      setOpenSubagentTabIds([])
      setSelectedSubagentId(null)
      setSelectedSubagentDetail(null)
      setSubagentLiveBuffers({})
      setSelectedTerminalId(null)
      setGitDirtyCount(0)
      setSessions((prev) => [res.session, ...prev])
      if (projectId) {
        setCollapsedProjects((prev) => ({ ...prev, [projectId]: false }))
      }
      setActiveSessionId(newSid)
      // Populate sandbox files / tempDir / context in background without blocking or wiping first message
      loadSessionDetails(newSid).catch(() => {})
    } catch (err) {
      toast.error(err, tr("Не удалось создать сессию", "Failed to create session"))
    }
  }

  async function handleSaveProject(payload: {
    id?: string
    name: string
    rootPath: string
    description: string
    defaultModel: string
    defaultSystemPrompt: string
    defaultPermissionMode: PcPermissionMode | ""
    localFolder: string | null
  }) {
    const { localFolder, ...serverFields } = payload
    const pcSync =
      localFolder !== null && pcBridgeState?.clientId
        ? { pcId: pcBridgeState.clientId, localFolder }
        : {}
    if (payload.id) {
      if (localFolder !== null) setLocalProjectFolder(client.baseUrl, payload.id, localFolder)
      await client.patch(`/api/projects/${payload.id}`, { ...serverFields, ...pcSync })
      toast.success(tr(`Проект «${payload.name}» обновлён`, `Project "${payload.name}" updated`))
      await loadSessionsAndModels()
      return
    }

    const created = await client.post<{ project: AgentProject }>("/api/projects", {
      ...serverFields,
      ...pcSync,
    })
    if (localFolder !== null) setLocalProjectFolder(client.baseUrl, created.project.id, localFolder)
    toast.success(tr(`Проект «${payload.name}» создан`, `Project "${payload.name}" created`))
    await loadSessionsAndModels()

    // Auto-create the first session so a freshly created project opens straight into a ready chat.
    try {
      const effectiveDir = (localFolder ?? payload.rootPath ?? "").trim() || undefined
      const hasPc = !!window.lessgravityDesktop && !!pcBridgeState?.clientId
      const res = await client.post<{ session: AgentSession }>("/api/sessions", {
        projectId: created.project.id,
        model: payload.defaultModel || selectedModel,
        permissionMode: payload.defaultPermissionMode || permissionMode,
        ...(effectiveDir ? { workingDir: effectiveDir } : {}),
        ...(hasPc
          ? {
              clientContext: {
                clientType: "desktop",
                pcId: pcBridgeState?.clientId,
                pcHostname: pcBridgeState?.hostname,
                pcPlatform: pcBridgeState?.platform,
                pcArch: pcBridgeState?.arch,
                ...(effectiveDir ? { localWorkingDir: effectiveDir } : {}),
              },
            }
          : {}),
      })
      const newSid = res.session.id
      sessionLoadSeqRef.current += 1
      skipNextSessionEffectIdRef.current = newSid
      activeSessionIdRef.current = newSid
      loadedSessionForScrollRef.current = newSid
      resetStreamingBuffers()
      pendingToolsPatchRef.current = []
      pendingMessagesRef.current = []
      setSessionLoading(false)
      setMessages([])
      setHasMoreMessages(false)
      hasMoreMessagesRef.current = false
      setHasNewerMessages(false)
      hasNewerMessagesRef.current = false
      setTotalMessages(0)
      setOldestSeq(null)
      oldestSeqRef.current = null
      setNewestSeq(null)
      newestSeqRef.current = null
      setTurnIndex([])
      setServerUsageSummary(null)
      setActiveTools({})
      setLiveStage(null)
      setLiveMetrics(null)
      setActivePlan(null)
      setQueuedMessages([])
      setPendingQuestion(null)
      setSessions((prev) => [res.session, ...prev.filter((s) => s.id !== newSid)])
      setCollapsedProjects((prev) => ({ ...prev, [created.project.id]: false }))
      setActiveSessionId(newSid)
      loadSessionDetails(newSid).catch(() => {})
    } catch (err) {
      toast.error(
        err,
        tr("Проект создан, но первую сессию создать не удалось", "Project created, but failed to create the first session")
      )
    }
  }

  async function handleDeleteProject(id: string) {
    try {
      await client.del(`/api/projects/${id}`)
      toast.success(tr("Проект удалён", "Project deleted"))
      await loadSessionsAndModels()
    } catch (err) {
      toast.error(err, tr("Не удалось удалить проект", "Failed to delete project"))
    }
  }

  async function handleSaveSessionSettings(
    sessionId: string,
    payload: {
      title: string
      projectId: string | null
      workingDir: string
      localFolder: string | null
      model: string
      permissionMode: PcPermissionMode
      reasoningEffort: EffortLevel | ""
      systemPrompt: string
    }
  ) {
    const { localFolder, ...serverFields } = payload
    if (localFolder !== null) setLocalSessionFolder(client.baseUrl, sessionId, localFolder)
    const hasPc = !!window.lessgravityDesktop && !!pcBridgeState?.clientId
    const patchClientCtx: RequestClientContext | undefined =
      localFolder !== null && hasPc
        ? {
            clientType: "desktop",
            pcId: pcBridgeState?.clientId,
            pcHostname: pcBridgeState?.hostname,
            pcPlatform: pcBridgeState?.platform,
            pcArch: pcBridgeState?.arch,
            localWorkingDir: localFolder,
          }
        : undefined
    await client.patch(`/api/sessions/${sessionId}`, {
      ...serverFields,
      ...(patchClientCtx ? { clientContext: patchClientCtx } : {}),
    })
    toast.success(tr("Настройки сессии сохранены", "Session settings saved"))
    await loadSessionsAndModels()
    if (sessionId === activeSessionId) {
      await loadSessionDetails(sessionId)
    }
  }

  async function handleDeleteSession(id: string) {
    try {
      await client.del(`/api/sessions/${id}`)
      delete draftsRef.current[id]
      delete attachmentDraftsRef.current[id]
      const remaining = sessions.filter((s) => s.id !== id)
      setSessions(remaining)
      if (activeSessionId === id) {
        sessionLoadSeqRef.current += 1
        const nextId = remaining[0]?.id ?? null
        if (!nextId) {
          writeLocalLastSession(client.baseUrl, null)
          client.patch("/api/user/preferences", { lastSessionId: "", lastSessionUpdatedAt: Date.now() }).catch(() => {})
        }
        setActiveSessionId(nextId)
        setMessages([])
        setActiveTempDir(null)
        setContextStatus(null)
        setActivePlan(null)
        setTerminals([])
        setPendingQuestion(null)
        setQueuedMessages([])
        setSandboxFiles([])
      }
      toast.success(tr("Сессия удалена", "Session deleted"))
    } catch (err) {
      toast.error(err, tr("Не удалось удалить сессию", "Failed to delete session"))
    }
  }

  async function handleBatchDeleteSessions(sessionIds: string[]) {
    const cleanIds = Array.from(new Set(sessionIds.filter(Boolean)))
    if (cleanIds.length === 0) return
    try {
      const res = await client.post<{ deletedCount: number; deletedIds: string[] }>(
        "/api/sessions/batch-delete",
        { sessionIds: cleanIds }
      )
      const deletedSet = new Set(res.deletedIds?.length ? res.deletedIds : cleanIds)
      for (const delId of deletedSet) {
        delete draftsRef.current[delId]
        delete attachmentDraftsRef.current[delId]
      }
      const remaining = sessions.filter((s) => !deletedSet.has(s.id))
      setSessions(remaining)
      if (activeSessionId && deletedSet.has(activeSessionId)) {
        sessionLoadSeqRef.current += 1
        const nextId = remaining[0]?.id ?? null
        if (!nextId) {
          writeLocalLastSession(client.baseUrl, null)
          client.patch("/api/user/preferences", { lastSessionId: "", lastSessionUpdatedAt: Date.now() }).catch(() => {})
        }
        setActiveSessionId(nextId)
        setMessages([])
        setActiveTempDir(null)
        setContextStatus(null)
        setActivePlan(null)
        setTerminals([])
        setPendingQuestion(null)
        setQueuedMessages([])
        setSandboxFiles([])
      }
      scheduleSessionsRefresh(150)
      toast.success(
        tr(
          `Удалено сессий: ${res.deletedCount ?? deletedSet.size}`,
          `Deleted sessions: ${res.deletedCount ?? deletedSet.size}`
        )
      )
    } catch (err) {
      toast.error(err, tr("Не удалось удалить выбранные сессии", "Failed to delete selected sessions"))
    }
  }

  async function handleBatchMoveSessions(sessionIds: string[], projectId: string | null) {
    const cleanIds = Array.from(new Set(sessionIds.filter(Boolean)))
    if (cleanIds.length === 0) return
    try {
      const res = await client.post<{
        movedCount: number
        movedIds: string[]
        projectId: string | null
      }>("/api/sessions/batch-move", { sessionIds: cleanIds, projectId })
      const movedSet = new Set(res.movedIds?.length ? res.movedIds : cleanIds)
      const targetProj = projectId ? projects.find((p) => p.id === projectId) : null
      setSessions((prev) =>
        prev.map((s) =>
          movedSet.has(s.id)
            ? {
                ...s,
                projectId: projectId ?? null,
                ...(targetProj ? { workingDir: targetProj.rootPath } : {}),
              }
            : s
        )
      )
      scheduleSessionsRefresh(120)
      if (activeSessionId && movedSet.has(activeSessionId)) {
        loadSessionDetails(activeSessionId).catch(() => {})
      }
      toast.success(
        targetProj
          ? tr(
              `Перемещено в проект «${targetProj.name}»: ${res.movedCount ?? movedSet.size}`,
              `Moved to "${targetProj.name}": ${res.movedCount ?? movedSet.size}`
            )
          : tr(
              `Перемещено в общие сессии: ${res.movedCount ?? movedSet.size}`,
              `Moved to General sessions: ${res.movedCount ?? movedSet.size}`
            )
      )
    } catch (err) {
      toast.error(err, tr("Не удалось переместить выбранные сессии", "Failed to move selected sessions"))
    }
  }

  async function handleExportSessionJson(targetId?: string) {
    const sid = targetId || activeSessionId
    if (!sid) return
    try {
      const bundle = await client.get<{
        format: string
        exportedAt: string
        item: { title?: string }
      }>(`/api/sessions/${encodeURIComponent(sid)}/export`)
      const rawTitle = (bundle.item?.title || activeSession?.title || "session")
        .replace(/[<>:"/\\|?*\x00-\x1f]+/g, "_")
        .trim()
        .slice(0, 64)
      const filename = `${rawTitle || "session"}.lg-session.json`
      downloadTextFile(JSON.stringify(bundle, null, 2), filename, "application/json;charset=utf-8")
      toast.success(tr(`Экспортировано: ${filename}`, `Exported: ${filename}`))
    } catch (err) {
      toast.error(err, tr("Не удалось экспортировать сессию", "Failed to export session"))
    }
  }

  async function handleAddFiles(files: FileList | File[]) {
    const created = await readFilesAsAttachments(files, pendingAttachments.length)
    if (created.length > 0) {
      setPendingAttachments((prev) => [...prev, ...created].slice(0, MAX_CHAT_ATTACHMENTS))
    }
  }

  async function runSlashCommand(cmd: string) {
    setPrompt("")
    if (cmd === "/new") {
      await handleCreateSession(null)
    } else if (cmd === "/clear") {
      await handleCreateSession(activeSession?.projectId ?? null)
    } else if (cmd === "/model") {
      setOpenPicker("model")
    } else if (cmd === "/settings") {
      if (activeSession) setSettingsSession(activeSession)
    } else if (cmd === "/export") {
      if (activeSession) exportSessionToMarkdown(activeSession, activeProject, messages)
    } else if (cmd === "/stop") {
      await handleStop()
    } else if (cmd === "/compact") {
      await handleCompactContext()
    }
  }

  async function sendPromptText(rawText: string, overrideAttachments?: ChatAttachment[]) {
    const text = rawText.trim()
    const attachmentsToSend = overrideAttachments ?? pendingAttachments
    if (!text && attachmentsToSend.length === 0) return
    const isCurrentlyBusy =
      activeSession?.status === "running" ||
      activeSession?.status === "awaiting_pc_approval" ||
      activeSession?.status === "awaiting_user_input"
    setSending(true)
    if (!isCurrentlyBusy) {
      const now = Date.now()
      setRunStartedAt(now)
      setLiveStage({
        phase: "sending",
        label: tr("Отправка запроса на сервер...", "Sending request to server..."),
        startedAt: now,
      })
    }
    let sid = activeSessionId
    try {
      const hadSessionBefore = Boolean(sid)
      if (!sid) {
        const created = await client.post<{ session: AgentSession }>("/api/sessions", {
          model: selectedModel,
          runtime: selectedHarness,
          ...(selectedHarness !== "vanilla" ? { harnessTarget: selectedHarnessTarget } : {}),
        })
        sid = created.session.id
        delete draftsRef.current["__new__"]
        if (!overrideAttachments) delete attachmentDraftsRef.current["__new__"]
        // Prevent the activeSessionId useEffect from wiping messages or racing an empty loadSessionDetails
        // while the very first POST /messages is in flight!
        skipNextSessionEffectIdRef.current = sid
        activeSessionIdRef.current = sid
        loadedSessionForScrollRef.current = sid
        sessionLoadSeqRef.current += 1
        setSessionLoading(false)
        setHasMoreMessages(false)
        hasMoreMessagesRef.current = false
        setHasNewerMessages(false)
        hasNewerMessagesRef.current = false
        setOldestSeq(null)
        oldestSeqRef.current = null
        setNewestSeq(null)
        newestSeqRef.current = null
        setTotalMessages(0)
        setTurnIndex([])
        setMessages([])
        setSessions((prev) => [created.session, ...prev])
        setActiveSessionId(sid)
      } else {
        // Cancel any in-flight empty loadSessionDetails (e.g. right after clicking "+ New session")
        // so a stale response can never overwrite the newly dispatched message!
        sessionLoadSeqRef.current += 1
        loadedSessionForScrollRef.current = sid
        setSessionLoading(false)
      }
      setPrompt("")
      setUndoEnhancePrompt(null)
      if (!overrideAttachments) {
        setPendingAttachments([])
        if (sid) delete attachmentDraftsRef.current[sid]
        if (!hadSessionBefore) delete attachmentDraftsRef.current["__new__"]
      }
      if (sid) delete draftsRef.current[sid]
      setHistoryCursor(-1)
      scrollToBottomSticky(false)
      const effectiveEffort = resolveEffectiveEffort(models, selectedModel, selectedEffort)
      const res = await client.post<{
        queued?: boolean
        queue?: QueuedSessionMessage[]
        userMessage?: SessionMessage
      }>(`/api/sessions/${sid}/messages`, {
        content: text,
        ...(attachmentsToSend.length > 0 ? { attachments: attachmentsToSend } : {}),
        model: selectedModel,
        runtime: selectedHarness,
        ...(selectedHarness !== "vanilla" ? { harnessTarget: selectedHarnessTarget } : {}),
        permissionMode,
        ...(effectiveEffort ? { reasoningEffort: effectiveEffort } : {}),
        clientContext: buildClientContext(sid),
      })
      if (res?.queued) {
        if (Array.isArray(res.queue)) setQueuedMessages(res.queue)
        toast.info(
          tr(
            `Добавлено в очередь (#${res.queue?.length || queuedMessages.length + 1})`,
            `Added to queue (#${res.queue?.length || queuedMessages.length + 1})`
          )
        )
      } else if (hasNewerMessagesRef.current) {
        if (Array.isArray(res?.queue)) setQueuedMessages(res.queue)
        await loadSessionDetails(sid, { jumpToBottom: true, authoritativeReplace: true })
      } else if (res?.userMessage) {
        if (Array.isArray(res.queue)) setQueuedMessages(res.queue)
        const dispatched = res.userMessage
        let wasInserted = false
        setMessages((prev) => {
          if (prev.some((m) => m.id === dispatched.id)) return prev
          wasInserted = true
          return [...prev, dispatched]
        })
        if (wasInserted) {
          setTotalMessages((prev) => prev + 1)
        }
        if (typeof dispatched.seq === "number") {
          if (oldestSeqRef.current === null) {
            setOldestSeq(dispatched.seq)
            oldestSeqRef.current = dispatched.seq
          }
          if (newestSeqRef.current === null || dispatched.seq > newestSeqRef.current) {
            setNewestSeq(dispatched.seq)
            newestSeqRef.current = dispatched.seq
          }
        }
        requestAnimationFrame(() => scrollToBottomSticky(false))
      } else {
        await loadSessionDetails(sid, { jumpToBottom: true })
      }
    } catch (err) {
      if (!isCurrentlyBusy) {
        setLiveStage(null)
        setRunStartedAt(null)
      }
      if (!overrideAttachments && attachmentsToSend.length > 0) {
        const targetKey = sid || "__new__"
        if ((activeSessionIdRef.current || "__new__") === targetKey) {
          setPendingAttachments(attachmentsToSend)
        } else {
          attachmentDraftsRef.current[targetKey] = attachmentsToSend
        }
      }
      toast.error(err, tr("Не удалось отправить сообщение", "Failed to send message"))
    } finally {
      setSending(false)
    }
  }

  async function handleEditQueuedMessage(itemId: string, content: string) {
    if (!activeSessionId) return
    try {
      const res = await client.patch<{ queue: QueuedSessionMessage[] }>(
        `/api/sessions/${activeSessionId}/queue/${itemId}`,
        { content, paused: false }
      )
      if (Array.isArray(res?.queue)) setQueuedMessages(res.queue)
    } catch (err) {
      toast.error(err, tr("Не удалось обновить сообщение в очереди", "Failed to update queued message"))
    }
  }

  async function handleSetQueuedItemPaused(itemId: string, paused: boolean) {
    if (!activeSessionId) return
    setQueuedMessages((prev) =>
      prev.map((q) => (q.id === itemId ? { ...q, paused: paused || undefined } : q))
    )
    try {
      const res = await client.patch<{ queue: QueuedSessionMessage[] }>(
        `/api/sessions/${activeSessionId}/queue/${itemId}`,
        { paused }
      )
      if (Array.isArray(res?.queue)) setQueuedMessages(res.queue)
    } catch (err) {
      toast.error(err, tr("Не удалось изменить состояние сообщения в очереди", "Failed to update queued item"))
    }
  }

  async function handleDeleteQueuedMessage(itemId: string) {
    if (!activeSessionId) return
    const prevQueue = queuedMessages
    setQueuedMessages((prev) => prev.filter((q) => q.id !== itemId))
    try {
      const res = await client.del<{ queue: QueuedSessionMessage[] }>(
        `/api/sessions/${activeSessionId}/queue/${itemId}`
      )
      if (Array.isArray(res?.queue)) setQueuedMessages(res.queue)
    } catch (err) {
      setQueuedMessages(prevQueue)
      toast.error(err, tr("Не удалось удалить сообщение из очереди", "Failed to remove queued message"))
    }
  }

  async function handleReorderQueuedMessages(orderedIds: string[]) {
    if (!activeSessionId) return
    const prevQueue = queuedMessages
    const byId = new Map(prevQueue.map((q) => [q.id, q]))
    const optimistic = orderedIds.map((id) => byId.get(id)).filter((x): x is QueuedSessionMessage => Boolean(x))
    if (optimistic.length === prevQueue.length) {
      setQueuedMessages(optimistic)
    }
    try {
      const res = await client.post<{ queue: QueuedSessionMessage[] }>(
        `/api/sessions/${activeSessionId}/queue/reorder`,
        { ids: orderedIds }
      )
      if (Array.isArray(res?.queue)) setQueuedMessages(res.queue)
    } catch (err) {
      setQueuedMessages(prevQueue)
      toast.error(err, tr("Не удалось изменить порядок очереди", "Failed to reorder queue"))
    }
  }

  async function handleRunNextQueued(itemId?: string) {
    if (!activeSessionId || sending) return
    setSending(true)
    resetStreamingBuffers()
    setActiveTools({})
    setLiveMetrics(null)
    scrollToBottomSticky(false)
    const now = Date.now()
    setRunStartedAt(now)
    setLiveStage({
      phase: "sending",
      label: tr("Запуск следующего сообщения из очереди...", "Starting next queued message..."),
      startedAt: now,
    })
    try {
      const res = await client.post<{ queue: QueuedSessionMessage[]; userMessage?: SessionMessage }>(
        `/api/sessions/${activeSessionId}/queue/run-next`,
        itemId ? { itemId } : {}
      )
      if (Array.isArray(res?.queue)) setQueuedMessages(res.queue)
      if (hasNewerMessagesRef.current) {
        await loadSessionDetails(activeSessionId, { jumpToBottom: true, authoritativeReplace: true })
      } else if (res?.userMessage) {
        const dispatched = res.userMessage
        setMessages((prev) => (prev.some((m) => m.id === dispatched.id) ? prev : [...prev, dispatched]))
      } else {
        await loadSessionDetails(activeSessionId)
      }
    } catch (err) {
      setLiveStage(null)
      setRunStartedAt(null)
      toast.error(err, tr("Не удалось запустить сообщение из очереди", "Failed to start queued message"))
    } finally {
      setSending(false)
    }
  }

  async function handleAnswerQuestion(payload: {
    answers: Record<string, string[]>
    customText?: Record<string, string>
    cancelled?: boolean
  }) {
    if (!activeSessionId || !pendingQuestion) return
    try {
      await client.post(
        `/api/sessions/${activeSessionId}/questions/${pendingQuestion.id}/answer`,
        payload
      )
      setPendingQuestion(null)
    } catch (err) {
      toast.error(err, tr("Не удалось отправить ответ агенту", "Failed to submit answer to agent"))
    }
  }

  async function handleForkSession(upToSeq?: number) {
    if (!activeSessionId || forkingSession) return
    setForkingSession(true)
    try {
      const res = await client.post<{ session: AgentSession; copiedMessages: number }>(
        `/api/sessions/${activeSessionId}/fork`,
        typeof upToSeq === "number" ? { upToSeq } : {}
      )
      if (res?.session) {
        setSessions((prev) => [res.session, ...prev.filter((s) => s.id !== res.session.id)])
        if (res.session.projectId) {
          setCollapsedProjects((prev) => ({ ...prev, [res.session.projectId!]: false }))
        }
        setActiveSessionId(res.session.id)
        toast.success(
          tr(
            `Создано ответвление «${res.session.title}» (${res.copiedMessages ?? 0} сообщ.)`,
            `Forked session "${res.session.title}" (${res.copiedMessages ?? 0} msgs)`
          )
        )
      }
    } catch (err) {
      toast.error(err, tr("Не удалось создать ответвление сессии", "Failed to fork session"))
    } finally {
      setForkingSession(false)
    }
  }

  async function handleQueueWithTrigger(trigger: QueueMessageTrigger) {
    const text = prompt.trim()
    const attachmentsToSend = pendingAttachments
    if (!text && attachmentsToSend.length === 0) return
    setSending(true)
    let sid = activeSessionId
    try {
      const hadSessionBefore = Boolean(sid)
      if (!sid) {
        const created = await client.post<{ session: AgentSession }>("/api/sessions", {
          model: selectedModel,
          runtime: selectedHarness,
          ...(selectedHarness !== "vanilla" ? { harnessTarget: selectedHarnessTarget } : {}),
        })
        sid = created.session.id
        delete draftsRef.current["__new__"]
        delete attachmentDraftsRef.current["__new__"]
        skipNextSessionEffectIdRef.current = sid
        activeSessionIdRef.current = sid
        loadedSessionForScrollRef.current = sid
        sessionLoadSeqRef.current += 1
        setSessionLoading(false)
        setMessages([])
        setSessions((prev) => [created.session, ...prev])
        setActiveSessionId(sid)
      }
      setPrompt("")
      setUndoEnhancePrompt(null)
      setPendingAttachments([])
      if (sid) {
        delete draftsRef.current[sid]
        delete attachmentDraftsRef.current[sid]
      }
      if (!hadSessionBefore) {
        delete draftsRef.current["__new__"]
        delete attachmentDraftsRef.current["__new__"]
      }
      setHistoryCursor(-1)
      const effectiveEffort = resolveEffectiveEffort(models, selectedModel, selectedEffort)
      const res = await client.post<{
        queued?: boolean
        queue?: QueuedSessionMessage[]
      }>(`/api/sessions/${sid}/messages`, {
        content: text,
        ...(attachmentsToSend.length > 0 ? { attachments: attachmentsToSend } : {}),
        model: selectedModel,
        runtime: selectedHarness,
        ...(selectedHarness !== "vanilla" ? { harnessTarget: selectedHarnessTarget } : {}),
        permissionMode,
        ...(effectiveEffort ? { reasoningEffort: effectiveEffort } : {}),
        clientContext: buildClientContext(sid),
        trigger,
      })
      if (Array.isArray(res?.queue)) setQueuedMessages(res.queue)
      toast.success(
        tr("Задача добавлена в очередь с триггером события", "Added to queue with event trigger")
      )
    } catch (err) {
      if (attachmentsToSend.length > 0) {
        const targetKey = sid || "__new__"
        if ((activeSessionIdRef.current || "__new__") === targetKey) {
          setPendingAttachments(attachmentsToSend)
        } else {
          attachmentDraftsRef.current[targetKey] = attachmentsToSend
        }
      }
      toast.error(err, tr("Не удалось запланировать сообщение", "Failed to schedule queued message"))
    } finally {
      setSending(false)
    }
  }

  async function handleToggleTriggerPause(itemId: string, paused: boolean) {
    if (!activeSessionId) return
    const item = queuedMessages.find((q) => q.id === itemId)
    if (!item?.trigger) return
    try {
      const res = await client.patch<{ queue: QueuedSessionMessage[] }>(
        `/api/sessions/${activeSessionId}/queue/${itemId}`,
        { trigger: { ...item.trigger, paused } }
      )
      if (Array.isArray(res?.queue)) setQueuedMessages(res.queue)
    } catch (err) {
      toast.error(err, tr("Не удалось изменить состояние триггера", "Failed to update trigger status"))
    }
  }

  async function handleUpdateQueuedTrigger(itemId: string, trigger: QueueMessageTrigger | null) {
    if (!activeSessionId) return
    try {
      const res = await client.patch<{ queue: QueuedSessionMessage[] }>(
        `/api/sessions/${activeSessionId}/queue/${itemId}`,
        { trigger }
      )
      if (Array.isArray(res?.queue)) setQueuedMessages(res.queue)
      toast.success(
        trigger
          ? tr("Отложка установлена для сообщения в очереди", "Schedule saved for queued message")
          : tr("Отложка снята — сообщение вернётся в обычную очередь", "Schedule cleared — returned to regular queue")
      )
    } catch (err) {
      toast.error(err, tr("Не удалось обновить отложку сообщения", "Failed to update message schedule"))
    }
  }

  async function handleSend() {
    const trimmed = prompt.trim()
    if (!trimmed && pendingAttachments.length === 0) return
    if (trimmed && pendingAttachments.length === 0) {
      const exactSlash = getSlashCommands().find((c) => c.cmd === trimmed.toLowerCase())
      if (exactSlash) {
        await runSlashCommand(exactSlash.cmd)
        return
      }
      if (trimmed.startsWith("/") && !trimmed.includes(" ") && !trimmed.includes("\n")) {
        const slug = trimmed.slice(1).toLowerCase()
        const exactTpl = promptTemplates.find((t) => t.slug.toLowerCase() === slug)
        if (exactTpl) {
          setSelectedTemplateTrigger({ template: exactTpl, nonce: Date.now() })
          return
        }
      }
    }
    await sendPromptText(trimmed)
  }

  async function handleEnhancePrompt() {
    const raw = prompt.trim()
    if (!raw || enhancing || sending) return
    setEnhancing(true)
    try {
      // Always use the lowest available effort for prompt enhancement so it completes fast
      const activeModelObj = models.find((m) => m.id === selectedModel)
      const lowestEffort: EffortLevel = activeModelObj?.availableEfforts?.[0] || "minimal"
      const res = await client.post<{ enhancedPrompt: string; model?: string }>(
        "/api/prompt/enhance",
        {
          prompt: raw,
          model: selectedModel,
          reasoningEffort: lowestEffort,
          ...(activeSessionId ? { sessionId: activeSessionId } : {}),
        }
      )
      if (res?.enhancedPrompt && res.enhancedPrompt.trim()) {
        setUndoEnhancePrompt(prompt)
        setPrompt(res.enhancedPrompt.trim())
        toast.success(tr("Промпт улучшен", "Prompt enhanced"), {
          description: res.model ? `${tr("Модель:", "Model:")} ${res.model}` : undefined,
        })
      }
    } catch (err) {
      toast.error(err, tr("Не удалось улучшить промпт", "Failed to enhance prompt"))
    } finally {
      setEnhancing(false)
    }
  }

  function handleUndoEnhance() {
    if (undoEnhancePrompt === null) return
    setPrompt(undoEnhancePrompt)
    setUndoEnhancePrompt(null)
  }

  async function handleStop() {
    if (!activeSessionId) return
    const sid = activeSessionId
    // Optimistic UI: the run must feel stopped immediately — clear streaming buffers/stage and
    // drop the "running" status locally instead of waiting for the engine round-trip.
    resetStreamingBuffers()
    setStreamingThinking("")
    setActiveTools({})
    setLiveStage(null)
    setRunStartedAt(null)
    setSending(false)
    setSessions((prev) =>
      prev.map((s) =>
        s.id === sid && (s.status === "running" || s.status === "awaiting_pc_approval")
          ? { ...s, status: "idle" as AgentSession["status"] }
          : s
      )
    )
    try {
      const res = await client.post<{ stopped: boolean }>(`/api/sessions/${sid}/stop`)
      toast.info(
        res?.stopped
          ? tr("Выполнение агента остановлено", "Agent execution stopped")
          : tr("Сессия освобождена", "Session released")
      )
      await loadSessionsAndModels()
      // NOTE: Server `stopRun()` already has its own runId-scoped force-finalize timer.
      // Never send a blind delayed second `/stop` from the client — it could kill a new run started right after!
      if (stopWatchdogRef.current) {
        clearTimeout(stopWatchdogRef.current)
        stopWatchdogRef.current = null
      }
    } catch (err) {
      toast.error(err, tr("Не удалось остановить агента", "Failed to stop agent"))
      loadSessionsAndModels().catch(() => {})
    }
  }

  async function handleCompactContext() {
    if (!activeSessionId || compacting) return
    setCompacting(true)
    try {
      const res = await client.post<{
        ok: boolean
        context: SessionContextStatus
        compaction?: { tokensBefore: number; tokensAfter: number; coveredMessages: number }
      }>(`/api/sessions/${activeSessionId}/context/compact`, { mode: "manual" })
      if (res?.context) setContextStatus(res.context)
      const c = res?.compaction
      toast.success(
        c
          ? tr(
              `Контекст сжат: ${c.coveredMessages} сообщений → сводка (${formatTokenCount(c.tokensBefore)} → ${formatTokenCount(
                c.tokensAfter
              )} токенов)`,
              `Context compacted: ${c.coveredMessages} messages → summary (${formatTokenCount(c.tokensBefore)} → ${formatTokenCount(
                c.tokensAfter
              )} tokens)`
            )
          : tr("Контекст сжат", "Context compacted")
      )
    } catch (err) {
      toast.error(err, tr("Не удалось сжать контекст", "Failed to compact context"))
    } finally {
      setCompacting(false)
    }
  }

  async function handleContinue() {
    if (!activeSessionId || sending) return
    setSending(true)
    resetStreamingBuffers()
    setActiveTools({})
    const now = Date.now()
    setRunStartedAt(now)
    setLiveStage({
      phase: "sending",
      label: tr("Возобновление задачи...", "Resuming task..."),
      startedAt: now,
    })
    try {
      scrollToBottomSticky(false)
      const effectiveEffort = resolveEffectiveEffort(models, selectedModel, selectedEffort)
      await client.post(`/api/sessions/${activeSessionId}/continue`, {
        model: selectedModel,
        runtime: selectedHarness,
        ...(selectedHarness !== "vanilla" ? { harnessTarget: selectedHarnessTarget } : {}),
        permissionMode,
        ...(effectiveEffort ? { reasoningEffort: effectiveEffort } : {}),
        clientContext: buildClientContext(activeSessionId),
      })
      await loadSessionDetails(activeSessionId)
    } catch (err) {
      setLiveStage(null)
      setRunStartedAt(null)
      toast.error(err, tr("Не удалось продолжить выполнение", "Failed to continue execution"))
    } finally {
      setSending(false)
    }
  }

  function handleCopyText(id: string, text: string) {
    navigator.clipboard.writeText(text || "").catch(() => {})
    setCopiedMsgId(id)
    setTimeout(() => setCopiedMsgId((prev) => (prev === id ? null : prev)), 1500)
  }

  function startEditingMessage(m: SessionMessage) {
    setEditingMsgId(m.id)
    setEditingText(m.content || "")
    setEditingAttachments(Array.isArray(m.attachments) ? m.attachments.map((a) => ({ ...a })) : [])
  }

  function cancelEditingMessage() {
    setEditingMsgId(null)
    setEditingText("")
    setEditingAttachments([])
  }

  async function handleEditAddFiles(files: FileList | File[]) {
    const created = await readFilesAsAttachments(files, editingAttachments.length)
    if (created.length > 0) {
      setEditingAttachments((prev) => [...prev, ...created].slice(0, MAX_CHAT_ATTACHMENTS))
    }
  }

  async function handleSaveEditedMessage(msgId: string) {
    if (!activeSessionId || (!editingText.trim() && editingAttachments.length === 0)) return
    setActionBusyId(msgId)
    try {
      const effectiveEffort = resolveEffectiveEffort(models, selectedModel, selectedEffort)
      setStreamingText("")
      setStreamingThinking("")
      const now = Date.now()
      setRunStartedAt(now)
      setLiveStage({ phase: "sending", label: tr("Перезапуск запроса...", "Restarting request..."), startedAt: now })
      await client.post(`/api/sessions/${activeSessionId}/messages/${msgId}/edit`, {
        content: editingText.trim(),
        attachments: editingAttachments,
        model: selectedModel,
        permissionMode,
        ...(effectiveEffort ? { reasoningEffort: effectiveEffort } : {}),
        revertFiles: true,
        clientContext: buildClientContext(activeSessionId),
      })
      cancelEditingMessage()
      await loadSessionDetails(activeSessionId, { authoritativeReplace: true })
    } catch (err) {
      setLiveStage(null)
      setRunStartedAt(null)
      toast.error(err, tr("Не удалось перезапустить запрос", "Failed to restart request"))
    } finally {
      setActionBusyId(null)
    }
  }

  async function handleDeleteSingleMessage(msg: SessionMessage, scope: "single" | "turn") {
    if (!activeSessionId) return
    setActionBusyId(msg.id)
    try {
      const res = await client.del<{ ok: boolean; removedMessages: number; removedIds: string[] }>(
        `/api/sessions/${activeSessionId}/messages/${msg.id}?scope=${scope}`
      )
      const removedSet = new Set(res?.removedIds?.length ? res.removedIds : [msg.id])
      setMessages((prev) => prev.filter((m) => !removedSet.has(m.id)))
      setTurnIndex((prev) => prev.filter((t) => !removedSet.has(t.id)))
      setTotalMessages((prev) => Math.max(0, prev - removedSet.size))
      if (editingMsgId && removedSet.has(editingMsgId)) {
        setEditingMsgId(null)
      }
      client
        .get<{ context?: SessionContextStatus }>(`/api/sessions/${activeSessionId}/context`)
        .then((r) => {
          if (r?.context) setContextStatus(r.context)
        })
        .catch(() => {})
      toast.info(tr("Сообщение удалено", "Message deleted"))
    } catch (err) {
      toast.error(err, tr("Не удалось удалить сообщение", "Failed to delete message"))
    } finally {
      setActionBusyId(null)
    }
  }

  async function handleRevertMessage(msg: SessionMessage, removeTarget: boolean) {
    if (!activeSessionId) return
    setActionBusyId(msg.id)
    try {
      setStreamingText("")
      setStreamingThinking("")
      const res = await client.post<{ ok: boolean; restoredPrompt?: string | null }>(
        `/api/sessions/${activeSessionId}/messages/${msg.id}/revert`,
        { removeTarget, revertFiles: true }
      )
      if (res.restoredPrompt) setPrompt(res.restoredPrompt)
      setEditingMsgId(null)
      toast.info(tr("Откат выполнен", "Reverted"))
      await loadSessionDetails(activeSessionId, { authoritativeReplace: true })
    } catch (err) {
      toast.error(err, tr("Не удалось выполнить откат", "Failed to revert"))
    } finally {
      setActionBusyId(null)
    }
  }

  async function handleRegenerateMessage(msg: SessionMessage) {
    if (!activeSessionId) return
    setActionBusyId(msg.id)
    try {
      const effectiveEffort = resolveEffectiveEffort(models, selectedModel, selectedEffort)
      setStreamingText("")
      setStreamingThinking("")
      const now = Date.now()
      setRunStartedAt(now)
      setLiveStage({
        phase: "sending",
        label: tr("Повторная генерация ответа...", "Regenerating response..."),
        startedAt: now,
      })
      await client.post(`/api/sessions/${activeSessionId}/messages/${msg.id}/regenerate`, {
        model: selectedModel,
        permissionMode,
        ...(effectiveEffort ? { reasoningEffort: effectiveEffort } : {}),
        revertFiles: true,
      })
      await loadSessionDetails(activeSessionId, { authoritativeReplace: true })
    } catch (err) {
      setLiveStage(null)
      setRunStartedAt(null)
      toast.error(err, tr("Не удалось перегенерировать ответ", "Failed to regenerate response"))
    } finally {
      setActionBusyId(null)
    }
  }

  async function handlePcDecision(approvalId: string, approved: boolean) {
    try {
      await client.post(`/api/pc-approvals/${approvalId}/decision`, { approved })
      setApprovals((prev) => prev.filter((a) => a.id !== approvalId))
    } catch (err) {
      toast.error(err, tr("Ошибка отправки решения", "Failed to submit decision"))
    }
  }

  async function tryOpenLocalPcFile(
    rawPath: string,
    displayPath?: string
  ): Promise<"file" | "dir" | false> {
    if (!window.lessgravityDesktop?.readLocalFile) return false
    const sess = activeSession
    const localWorkingDir = activeSessionId
      ? resolveLocalWorkingFolder(client.baseUrl, activeSessionId, sess?.projectId)
      : undefined
    try {
      const res = await window.lessgravityDesktop.readLocalFile({
        rawPath,
        sessionId: activeSessionId || undefined,
        projectRootPath: activeProject?.rootPath || undefined,
        localWorkingDir: localWorkingDir || undefined,
        tempDirPath: activeTempDir?.location === "pc_appdata" ? activeTempDir.path : undefined,
        sandboxPath: sess?.sandboxPath || undefined,
      })
      if (!res?.ok || !res.resolvedPath) return false
      if (res.isDirectory) {
        if (/\.app$/i.test(res.resolvedPath) && window.lessgravityDesktop.showItemInFolder) {
          await window.lessgravityDesktop.showItemInFolder(res.resolvedPath)
        } else {
          await window.lessgravityDesktop.openPath?.(res.resolvedPath)
        }
        toast.info(tr(`Открыто: ${res.resolvedPath}`, `Opened: ${res.resolvedPath}`))
        return "dir"
      }
      const kind = res.kind || classifySandboxPreviewKind(res.resolvedPath)
      let blobUrl: string | undefined
      if (res.base64) {
        const binStr = atob(res.base64)
        const bytes = new Uint8Array(binStr.length)
        for (let i = 0; i < binStr.length; i++) bytes[i] = binStr.charCodeAt(i)
        const blob = new Blob([bytes], { type: res.mimeType || "application/octet-stream" })
        blobUrl = URL.createObjectURL(blob)
      }
      setRightPanelTab("files")
      setEditableDraft(null)
      replacePreviewFile({
        path: displayPath || res.resolvedPath,
        pcPath: res.resolvedPath,
        kind,
        content: res.content,
        blobUrl,
        mimeType: res.mimeType,
        size: res.size,
      })
      return "file"
    } catch {
      return false
    }
  }

  async function openSandboxFile(
    path: string,
    knownSize?: number,
    opts?: { silent?: boolean }
  ): Promise<boolean> {
    if (!activeSessionId) return false
    const kind = classifySandboxPreviewKind(path)
    const size =
      knownSize ?? sandboxFiles.find((f) => f.type === "file" && f.path === path)?.size

    if (kind === "binary") {
      setEditableDraft(null)
      replacePreviewFile({ path, kind: "binary", size })
      return true
    }

    if (kind === "image" || kind === "pdf" || kind === "audio" || kind === "video") {
      setEditableDraft(null)
      replacePreviewFile({ path, kind, size, loading: true })
      try {
        const { blob, contentType } = await client.getBlob(
          `/api/sessions/${activeSessionId}/files/raw?path=${encodeURIComponent(path)}`
        )
        const blobUrl = URL.createObjectURL(blob)
        replacePreviewFile({
          path,
          kind,
          blobUrl,
          mimeType: contentType,
          size: blob.size || size,
        })
        return true
      } catch (err) {
        if (await tryOpenLocalPcFile(path, path)) return true
        if (!opts?.silent) {
          replacePreviewFile({
            path,
            kind,
            size,
            error: err instanceof Error ? err.message : tr("Не удалось загрузить файл", "Failed to load file"),
          })
        } else {
          replacePreviewFile(null)
        }
        return false
      }
    }

    try {
      const res = await client.get<{ path: string; content: string; size?: number; pcPath?: string }>(
        `/api/sessions/${activeSessionId}/files?path=${encodeURIComponent(path)}`
      )
      replacePreviewFile({
        path: res.path,
        ...(res.pcPath ? { pcPath: res.pcPath } : {}),
        kind,
        content: res.content,
        size: res.size ?? size,
      })
      const isEditable = res.path === "temp/.followg" || res.path === "temp/.ignoreg"
      setEditableDraft(isEditable ? res.content : null)
      return true
    } catch (err) {
      if (await tryOpenLocalPcFile(path, path)) return true
      if (!opts?.silent) {
        toast.error(err, tr(`Не удалось открыть файл ${path}`, `Failed to open file ${path}`))
      }
      return false
    }
  }

  async function handleDownloadSandboxFile(path: string) {
    if (!activeSessionId) return
    try {
      const { blob } = await client.getBlob(
        `/api/sessions/${activeSessionId}/files/raw?path=${encodeURIComponent(path)}&download=1`
      )
      downloadBlob(blob, path.split("/").pop() || "file")
    } catch (err) {
      toast.error(err, tr(`Не удалось скачать ${path}`, `Failed to download ${path}`))
    }
  }

  async function handleAttachSandboxFileToChat(path: string, name?: string) {
    if (!activeSessionId) return
    try {
      const { blob, contentType } = await client.getBlob(
        `/api/sessions/${activeSessionId}/files/raw?path=${encodeURIComponent(path)}`
      )
      const fileName = name || path.split("/").pop() || "file"
      const file = new window.File([blob], fileName, {
        type: contentType || blob.type || "application/octet-stream",
      })
      await handleAddFiles([file])
      toast.success(tr(`Прикреплено в чат: ${fileName}`, `Attached to chat: ${fileName}`))
    } catch (err) {
      toast.error(err, tr(`Не удалось прикрепить ${path}`, `Failed to attach ${path}`))
    }
  }

  async function handleOpenFileFromTimeline(
    rawPath: string,
    isPc?: boolean,
    opts?: { target?: "pc" | "sandbox" | "auto"; openNative?: boolean; revealInFolder?: boolean }
  ) {
    if (!activeSessionId) return
    const trimmed = String(rawPath || "")
      .trim()
      .replace(/^(?:file|sandbox|pc):\/\//i, "")
      .replace(/#L\d+(?:-L?\d+)?$/i, "")
      .replace(/:(\d+)(?::\d+)?$/, "")
    if (!trimmed) return
    const slashNorm = trimmed.replace(/\\/g, "/")
    // Restore leading slash on Unix host paths whose `/` was stripped (e.g. "Users/artem/...")
    const restoredRaw =
      !slashNorm.startsWith("/") &&
      /^(?:Users|home|Applications|Volumes|private|opt|var|tmp)\//.test(slashNorm)
        ? `/${slashNorm}`
        : trimmed
    const preferSandbox = opts?.target === "sandbox" || restoredRaw === "/workspace" || restoredRaw.startsWith("/workspace/")
    const looksLikeHostPath =
      !preferSandbox &&
      (opts?.target === "pc" ||
        Boolean(isPc) ||
        (restoredRaw.startsWith("/") && !restoredRaw.startsWith("/workspace/")) ||
        /^[a-zA-Z]:[/\\]/.test(restoredRaw) ||
        restoredRaw.startsWith("~/"))

    let relPath = restoredRaw.replace(/\\/g, "/").replace(/^\/workspace\/?/, "").replace(/^\/+/, "").replace(/\/+$/, "")
    const localWorkingDir = resolveLocalWorkingFolder(
      client.baseUrl,
      activeSessionId,
      activeSession?.projectId
    )
    const rootCandidates = [localWorkingDir, activeProject?.rootPath].filter(
      (r): r is string => Boolean(r && r.trim())
    )
    for (const root of rootCandidates) {
      const rootNorm = root.replace(/\\/g, "/").replace(/\/+$/, "")
      const rawNorm = restoredRaw.replace(/\\/g, "/")
      if (rawNorm.startsWith(`${rootNorm}/`)) {
        relPath = rawNorm.slice(rootNorm.length + 1).replace(/\/+$/, "")
        break
      }
    }

    // Native open (Cmd/Ctrl+click) OR Reveal in Finder/Explorer from link context menu
    if (
      (opts?.openNative || opts?.revealInFolder) &&
      window.lessgravityDesktop?.readLocalFile
    ) {
      try {
        const probe = await window.lessgravityDesktop.readLocalFile({
          rawPath: restoredRaw,
          sessionId: activeSessionId || undefined,
          projectRootPath: activeProject?.rootPath || undefined,
          localWorkingDir: localWorkingDir || undefined,
          tempDirPath: activeTempDir?.location === "pc_appdata" ? activeTempDir.path : undefined,
          sandboxPath: activeSession?.sandboxPath || undefined,
        })
        if (probe?.ok && probe.resolvedPath) {
          if (opts.revealInFolder && window.lessgravityDesktop.showItemInFolder) {
            await window.lessgravityDesktop.showItemInFolder(probe.resolvedPath)
          } else if (window.lessgravityDesktop.openPath) {
            await window.lessgravityDesktop.openPath(probe.resolvedPath)
          }
          return
        }
      } catch {
        // fall through to normal preview
      }
    }

    // 1. If this is an explicit PC/host path on Desktop, read directly from the user's PC first
    if (looksLikeHostPath) {
      const localRes = await tryOpenLocalPcFile(restoredRaw, relPath)
      if (localRes === "dir") {
        return
      }
      if (localRes === "file") {
        toggleSandboxPane(true)
        setRightPanelTab("files")
        return
      }
    }

    toggleSandboxPane(true)
    setRightPanelTab("files")

    // 1b. Sandbox root or directory link (e.g. `/workspace`, `sandbox:///src/components`, `temp/`)
    if (
      preferSandbox &&
      (!relPath ||
        sandboxFiles.some((f) => f.type === "dir" && f.path === relPath) ||
        sandboxFiles.some((f) => f.path.startsWith(`${relPath}/`)))
    ) {
      return
    }

    // 2. Exact match in sandbox file list
    const exactMatch = sandboxFiles.find((f) => f.type === "file" && f.path === relPath)
    if (exactMatch && (await openSandboxFile(exactMatch.path, exactMatch.size, { silent: true }))) {
      return
    }

    // 3. Direct Engine fetch (covers sandbox, temp/, AND Engine PC Bridge fallback for Web/Mobile!)
    if (await openSandboxFile(looksLikeHostPath ? restoredRaw : relPath, undefined, { silent: true })) {
      return
    }

    // 4. Unique basename suffix match inside sandbox files
    const baseName = relPath.split("/").pop() || ""
    if (baseName) {
      const suffixMatches = sandboxFiles.filter(
        (f) => f.type === "file" && (f.path === baseName || f.path.endsWith(`/${baseName}`))
      )
      if (
        suffixMatches.length === 1 &&
        (await openSandboxFile(suffixMatches[0].path, suffixMatches[0].size, { silent: true }))
      ) {
        return
      }
    }

    // 5. Final local Desktop disk fallback (resolves relative paths against localWorkingDir / projectRoot / parent / Docker mount)
    if (await tryOpenLocalPcFile(restoredRaw, relPath)) {
      return
    }

    toast.error(tr(`Файл не найден: ${restoredRaw}`, `File not found: ${restoredRaw}`))
  }

  // Open clickable `[name](file:///...)`, `[name](sandbox:///...)`, and relative path Markdown links
  const openFileFromLinkRef = useRef(handleOpenFileFromTimeline)
  openFileFromLinkRef.current = handleOpenFileFromTimeline
  useEffect(() => {
    const onOpenFileLink = (e: Event) => {
      const detail = (
        e as CustomEvent<{
          path?: string
          target?: "pc" | "sandbox" | "auto"
          openNative?: boolean
          revealInFolder?: boolean
        }>
      ).detail
      if (detail?.path) {
        openFileFromLinkRef
          .current(detail.path, detail.target === "pc", {
            target: detail.target || "auto",
            openNative: detail.openNative,
            revealInFolder: detail.revealInFolder,
          })
          .catch(() => {})
      }
    }
    window.addEventListener("lg:open-file-link", onOpenFileLink)
    return () => window.removeEventListener("lg:open-file-link", onOpenFileLink)
  }, [])

  // Auto-size inline chat message edit textarea dynamically to its content & available viewport height
  useEffect(() => {
    const ta = editMsgTextareaRef.current
    if (!ta || !editingMsgId) return
    ta.style.height = "auto"
    const maxH =
      typeof window !== "undefined" ? Math.max(140, Math.round(window.innerHeight * 0.45)) : 360
    ta.style.height = `${Math.max(48, Math.min(ta.scrollHeight, maxH))}px`
  }, [editingText, editingMsgId])

  async function handleOpenOrCreateFollowg() {
    if (!activeSessionId) return
    const starter = tr(
      "# Пути к файлам для синхронизации с ПК (по одному на строку, папки игнорируются)\n",
      "# File paths to sync with PC (one per line, folders are ignored)\n"
    )
    if (sandboxFiles.some((f) => f.path === "temp/.followg")) {
      try {
        await openSandboxFile("temp/.followg")
        return
      } catch {
        // Fall back to starter template if stale list referenced a vanished file
      }
    }
    replacePreviewFile({ path: "temp/.followg", kind: "text", content: starter })
    setEditableDraft(starter)
  }

  async function handleOpenOrCreateIgnoreg() {
    if (!activeSessionId) return
    const starter =
      tr(
        "# Шаблоны игнорируемых папок и файлов (как .gitignore)\n",
        "# Ignored folder and file patterns (like .gitignore)\n"
      ) + "node_modules/\n.git/\ndist/\nbuild/\nrelease/\n*.log\n"
    if (sandboxFiles.some((f) => f.path === "temp/.ignoreg")) {
      try {
        await openSandboxFile("temp/.ignoreg")
        return
      } catch {
        // Fall back to starter template if stale list referenced a vanished file
      }
    }
    replacePreviewFile({ path: "temp/.ignoreg", kind: "text", content: starter })
    setEditableDraft(starter)
  }

  async function handleSaveEditableDraft() {
    if (!activeSessionId || !previewFile || editableDraft === null) return
    const targetPath = previewFile.path
    if (targetPath !== "temp/.followg" && targetPath !== "temp/.ignoreg") return
    setSavingDraft(true)
    try {
      await client.put(`/api/sessions/${activeSessionId}/files`, {
        path: targetPath,
        content: editableDraft,
      })
      toast.success(tr(`${targetPath} сохранён`, `${targetPath} saved`))
      await refreshSandboxFiles(activeSessionId)
      try {
        await openSandboxFile(targetPath)
      } catch {
        replacePreviewFile({ path: targetPath, kind: "text", content: editableDraft })
      }
    } catch (err) {
      toast.error(err, tr(`Не удалось сохранить ${targetPath}`, `Failed to save ${targetPath}`))
    } finally {
      setSavingDraft(false)
    }
  }

  async function handleSyncFollowg() {
    if (!activeSessionId || syncingFollowg) return
    setSyncingFollowg(true)
    const tid = `followg:${activeSessionId}`
    toast.loading(tr("Синхронизация файлов...", "Syncing files..."), { id: tid })
    try {
      const summary = await client.post<{
        ok?: boolean
        pcOnline?: boolean
        syncedToPc?: string[]
        syncedToSandbox?: string[]
        deletedEverywhere?: string[]
        pendingDeletes?: string[]
      }>(`/api/sessions/${activeSessionId}/followg/sync`, {
        clientContext: buildClientContext(activeSessionId),
      })
      await refreshSandboxFiles(activeSessionId)
      const toPc = summary?.syncedToPc || []
      const toSb = summary?.syncedToSandbox || []
      const del = summary?.deletedEverywhere || []
      const pending = summary?.pendingDeletes || []
      const changed = toPc.length + toSb.length + del.length
      if (summary && summary.pcOnline === false) {
        toast.warning(tr("ПК не подключён", "PC not connected"), {
          id: tid,
          description:
            pending.length > 0
              ? tr(`Ожидают удаления на ПК: ${pending.length}`, `Pending deletion on PC: ${pending.length}`)
              : tr("Синхронизация выполнится после подключения ПК", "Sync will run once your PC connects"),
        })
      } else if (changed > 0) {
        const parts: string[] = []
        if (toPc.length > 0) parts.push(`${tr("на ПК:", "to PC:")} ${toPc.length === 1 ? toPc[0] : toPc.length}`)
        if (toSb.length > 0) parts.push(`${tr("с ПК:", "from PC:")} ${toSb.length === 1 ? toSb[0] : toSb.length}`)
        if (del.length > 0) parts.push(`${tr("удалено:", "deleted:")} ${del.length === 1 ? del[0] : del.length}`)
        toast.success(tr("Файлы синхронизированы", "Files synced"), { id: tid, description: parts.join(" · ") })
      } else {
        toast.info(tr("Файлы уже синхронизированы", "Files already synced"), {
          id: tid,
          description: tr("Изменений не обнаружено", "No changes detected"),
        })
      }
    } catch (err) {
      toast.error(err, { id: tid })
    } finally {
      setSyncingFollowg(false)
    }
  }

  async function handleDeleteSandboxFile(path: string) {
    if (!activeSessionId) return
    try {
      await client.del(`/api/sessions/${activeSessionId}/files?path=${encodeURIComponent(path)}`)
      if (previewFile?.path === path || previewFile?.path?.startsWith(`${path}/`)) {
        replacePreviewFile(null)
        setEditableDraft(null)
      }
      toast.success(tr(`Удалено: ${path}`, `Deleted: ${path}`))
      await refreshSandboxFiles(activeSessionId)
    } catch (err) {
      toast.error(err, tr(`Не удалось удалить ${path}`, `Failed to delete ${path}`))
    }
  }

  function handleSelectModel(m: UnifiedModel) {
    setSelectedModel(m.id)
    let nextEff: EffortLevel | undefined
    if (m.availableEfforts && m.availableEfforts.length > 0) {
      nextEff = m.availableEfforts.includes(selectedEffort)
        ? selectedEffort
        : m.defaultEffort || m.availableEfforts[0]
      setSelectedEffort(nextEff)
      localStorage.setItem("lg:reasoningEffort", nextEff)
    }
    // Immediately update the context window meter for the newly chosen model (no lag waiting for next turn!)
    if (m.contextWindow && m.contextWindow > 0) {
      setContextStatus((prev) => {
        if (!prev) return prev
        const nextLimit = m.contextWindow
        const nextPct = Math.min(100, Math.round((prev.usedTokens / Math.max(1, nextLimit)) * 1000) / 10)
        return {
          ...prev,
          model: m.id,
          limitTokens: nextLimit,
          percent: nextPct,
        }
      })
    }
    if (activeSessionId) {
      const targetSid = activeSessionId
      client
        .patch<{ session?: AgentSession; context?: SessionContextStatus }>(
          `/api/sessions/${targetSid}`,
          {
            model: m.id,
            ...(nextEff ? { reasoningEffort: nextEff } : {}),
          }
        )
        .then((res) => {
          if (res?.context) {
            setContextStatus((prev) => (!prev || prev.sessionId === targetSid ? res.context! : prev))
          }
        })
        .catch(() => {})
    }
  }

  function handleSelectEffort(eff: EffortLevel) {
    setSelectedEffort(eff)
    localStorage.setItem("lg:reasoningEffort", eff)
    if (activeSessionId) {
      client.patch(`/api/sessions/${activeSessionId}`, { reasoningEffort: eff }).catch(() => {})
    }
  }

  function handleSelectHarness(harnessId: HarnessId, targetOverride?: HarnessExecutionTarget) {
    setSelectedHarness(harnessId)
    if (targetOverride) {
      setSelectedHarnessTarget(targetOverride)
    }
    if (activeSessionId) {
      client
        .patch(`/api/sessions/${activeSessionId}`, {
          runtime: harnessId,
          ...(targetOverride ? { harnessTarget: targetOverride } : {}),
        })
        .catch(() => {})
    }
  }

  function handleSelectPermissionMode(mode: PcPermissionMode) {
    setPermissionMode(mode)
    localStorage.setItem("lg:permissionMode", mode)
    if (activeSessionId) {
      client.patch(`/api/sessions/${activeSessionId}`, { permissionMode: mode }).catch(() => {})
    }
  }

  const effectivePcOnline = pcBridgeState ? pcBridgeState.connected : serverPcOnline
  const sandboxFileCount = sandboxFiles.filter((f) => f.type === "file").length

  const activeToolCount = Object.keys(activeTools).length

  const continueInfo = useMemo(() => {
    if (!activeSession || messages.length === 0) return null
    if (
      sending ||
      liveStage !== null ||
      streamingText.length > 0 ||
      activeToolCount > 0 ||
      pendingQuestion !== null ||
      activeSession.status === "running" ||
      activeSession.status === "awaiting_pc_approval" ||
      activeSession.status === "awaiting_user_input"
    ) {
      return null
    }
    const metaInt = activeSession.metadata?.interrupted
    const lastMsg = messages[messages.length - 1]
    const lastUsage = (lastMsg.usage || {}) as Record<string, unknown>
    const lastIsError =
      lastMsg.role === "assistant" &&
      (lastUsage.isError === true ||
        lastUsage.error === true ||
        lastMsg.content.startsWith("Error during agent execution:") ||
        lastMsg.content.startsWith("Ошибка выполнения:") ||
        lastMsg.content.startsWith("API Error:") ||
        lastMsg.content.startsWith("Google Antigravity отклонил") ||
        /^(?:Claude Code|Codex|OpenCode|Gemini CLI)\s+завершил/i.test(lastMsg.content.trim()))
    const lastMsgAgeMs = lastMsg.createdAt ? Date.now() - Date.parse(lastMsg.createdAt) : Infinity
    const staleUnansweredUser =
      lastMsg.role === "user" && (!Number.isFinite(lastMsgAgeMs) || lastMsgAgeMs > 8_000)
    const lastIsIncomplete =
      lastMsg.role === "tool" ||
      staleUnansweredUser ||
      (lastMsg.role === "assistant" && Boolean(lastMsg.toolCalls && lastMsg.toolCalls.length > 0))

    if (activeSession.status === "error" || metaInt?.reason === "error" || lastIsError) {
      return {
        reason: "error" as const,
        label: L("Выполнение прервалось из-за ошибки", "Execution interrupted by an error"),
        detail: metaInt?.error || (lastIsError ? lastMsg.content.replace(/^Error during agent execution:\s*/i, "") : ""),
      }
    }
    if (metaInt?.reason === "stopped") {
      return {
        reason: "stopped" as const,
        label: L("Задача остановлена", "Task stopped"),
        detail: "",
      }
    }
    if (lastIsIncomplete) {
      return {
        reason: "stopped" as const,
        label: L("Задача не завершена", "Task incomplete"),
        detail: "",
      }
    }
    return null
  }, [activeSession, messages, sending, liveStage, streamingText, activeToolCount, pendingQuestion, lang])

  const effectiveContextStatus = useMemo<SessionContextStatus | null>(() => {
    if (!contextStatus) return null
    const chosen = models.find((m) => m.id === selectedModel)
    if (!chosen?.contextWindow || chosen.contextWindow <= 0) return contextStatus
    // For "auto" / orchestrator profiles, trust the server's unwrapped worker context limit when already synced
    if ((chosen.id === "auto" || chosen.isOrchestrator || chosen.isProfile) && contextStatus.model === chosen.id) {
      return contextStatus
    }
    if (contextStatus.model === chosen.id && contextStatus.limitTokens === chosen.contextWindow) {
      return contextStatus
    }
    const nextLimit = chosen.contextWindow
    const nextPct = Math.min(100, Math.round((contextStatus.usedTokens / Math.max(1, nextLimit)) * 1000) / 10)
    return {
      ...contextStatus,
      model: chosen.id,
      limitTokens: nextLimit,
      percent: nextPct,
    }
  }, [contextStatus, models, selectedModel])

  const sessionsSidebarNode = (
    <SessionsSidebar
      width={sessionsPanel.width}
      fullWidth={isMobile}
      loading={initialLoading}
      error={loadError}
      projects={projects}
      sessions={sessions}
      filteredSessions={filteredSortedSessions}
      activeSessionId={activeSessionId}
      collapsedProjects={collapsedProjects}
      sessionSearch={sessionSearch}
      sessionSort={sessionSort}
      contentSearchMatches={contentSearchMatches}
      contentSearchLoading={contentSearchLoading}
      onSessionSearchChange={setSessionSearch}
      onSessionSortChange={handleSessionSortChange}
      onSelectSearchMatch={(sessionId, seq) => {
        handleSelectGlobalSearchHit({
          sessionId,
          sessionTitle: "",
          projectId: null,
          projectName: null,
          messageId: null,
          seq,
          role: "assistant",
          toolName: null,
          snippet: "",
          matchStart: 0,
          matchLength: 0,
          createdAt: "",
        })
      }}
      onToggleProjectCollapse={(id) =>
        setCollapsedProjects((prev) => ({
          ...prev,
          // "__general__" defaults to expanded (undefined/false = open, true = collapsed);
          // project folders default to collapsed (undefined/true = collapsed, false = open).
          [id]: id === "__general__" ? !Boolean(prev[id]) : prev[id] === false,
        }))
      }
      onOpenProjectModal={(project) => setProjectModalState({ open: true, project })}
      onCreateSession={(projectId) => {
        if (isMobile) setShowSessionsPane(false)
        handleCreateSession(projectId).catch(() => {})
      }}
      onSelectSession={(sid) => {
        setActiveSessionId(sid)
        if (isMobile) setShowSessionsPane(false)
      }}
      onOpenSessionSettings={setSettingsSession}
      onDeleteSession={(id) => {
        handleDeleteSession(id).catch(() => {})
      }}
      onBatchDeleteSessions={handleBatchDeleteSessions}
      onBatchMoveSessions={handleBatchMoveSessions}
      onExportSessionBundle={(id) => {
        handleExportSessionJson(id).catch(() => {})
      }}
      onOpenImport={() => {
        if (isMobile) setShowSessionsPane(false)
        setImportModalOpen(true)
      }}
      onOpenGlobalSearch={() => {
        if (isMobile) setShowSessionsPane(false)
        setGlobalSearchOpen(true)
      }}
      onRetry={() => {
        loadSessionsAndModels({ isInitialBoot: true }).catch(() => {})
      }}
      onClose={() => setShowSessionsPane(false)}
    />
  )

  const isSandboxFullChat = !isMobile && showSandboxPane && sandboxExpanded

  return (
    <div ref={workspaceContainerRef} className="h-full flex overflow-hidden relative">
      {showSessionsPane &&
        (isMobile ? (
          <div
            className="fixed inset-0 z-[110] bg-black/70 backdrop-blur-sm flex lg-fade-in"
            onClick={() => setShowSessionsPane(false)}
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="w-[min(88vw,340px)] h-full shadow-2xl lg-sheet-left lg-safe-top lg-safe-bottom"
            >
              {sessionsSidebarNode}
            </div>
          </div>
        ) : (
          <>
            {sessionsSidebarNode}
            <ResizeHandle
              side="right"
              min={190}
              max={440}
              onCommit={sessionsPanel.setWidth}
              onReset={sessionsPanel.reset}
            />
          </>
        ))}

      {/* Main Agent Chat Center (with Drag & Drop support for images and files) */}
      <div
        className={`${
          isSandboxFullChat ? "hidden" : "flex-1 flex flex-col"
        } min-w-0 bg-[#09090d] relative isolate z-0 overflow-x-clip`}
        onDragEnter={(e) => {
          const types = e.dataTransfer?.types
          if (types?.includes("Files") || types?.includes(SANDBOX_DRAG_MIME)) {
            e.preventDefault()
            dragDepthRef.current += 1
            setDragActive(true)
          }
        }}
        onDragOver={(e) => {
          const types = e.dataTransfer?.types
          if (types?.includes("Files") || types?.includes(SANDBOX_DRAG_MIME)) {
            e.preventDefault()
            e.dataTransfer.dropEffect = "copy"
          }
        }}
        onDragLeave={(e) => {
          const types = e.dataTransfer?.types
          if (types?.includes("Files") || types?.includes(SANDBOX_DRAG_MIME)) {
            e.preventDefault()
            dragDepthRef.current = Math.max(0, dragDepthRef.current - 1)
            if (dragDepthRef.current === 0) setDragActive(false)
          }
        }}
        onDrop={(e) => {
          const sandboxRaw = e.dataTransfer?.getData(SANDBOX_DRAG_MIME)
          if (sandboxRaw) {
            e.preventDefault()
            dragDepthRef.current = 0
            setDragActive(false)
            try {
              const parsed = JSON.parse(sandboxRaw) as { path?: string; name?: string }
              if (parsed.path) {
                handleAttachSandboxFileToChat(parsed.path, parsed.name).catch(() => {})
              }
            } catch {
              // ignore malformed payload
            }
            return
          }
          if (e.dataTransfer?.files && e.dataTransfer.files.length > 0) {
            e.preventDefault()
            dragDepthRef.current = 0
            setDragActive(false)
            handleAddFiles(e.dataTransfer.files).catch(() => {})
          }
        }}
      >
        {dragActive && (
          <div className="pointer-events-none absolute inset-3 z-50 rounded-2xl border-2 border-dashed border-violet-400/75 bg-[#0e0f1c]/90 backdrop-blur-md flex flex-col items-center justify-center gap-3 text-center shadow-2xl">
            <div className="w-12 h-12 rounded-2xl bg-violet-500/20 border border-violet-400/40 flex items-center justify-center">
              <Upload className="w-6 h-6 text-violet-300" />
            </div>
            <div>
              <div className="text-sm font-semibold text-white">
                {L("Перетащите файлы или изображения сюда", "Drop files or images here")}
              </div>
              <div className="text-xs text-zinc-400 mt-1">
                {L("Файлы и изображения до 15 МБ", "Files and images up to 15 MB")}
              </div>
            </div>
          </div>
        )}

        {/* Compact Top Session Bar */}
        <div className="h-9 sm:h-11 px-2 sm:px-3.5 border-b border-white/[0.14] bg-[#0c0d16] shadow-[0_4px_16px_rgba(0,0,0,0.55)] relative z-30 flex items-center justify-between gap-1.5 sm:gap-2 shrink-0 min-w-0 overflow-hidden">
          <div className="flex items-center gap-1.5 sm:gap-2 min-w-0 flex-1 overflow-hidden">
            {(!showSessionsPane || isMobile) && (
              <button
                type="button"
                onClick={() => setShowSessionsPane(true)}
                className="inline-flex items-center gap-1 sm:gap-1.5 px-2 py-1 rounded-lg border border-white/[0.1] bg-[#131522] hover:bg-[#1a1d30] text-xs font-medium text-zinc-200 hover:text-white transition cursor-pointer shrink-0"
                title={L("Открыть панель сессий", "Open sessions sidebar")}
              >
                <PanelLeftOpen className="w-3.5 h-3.5 text-violet-400" />
                <span className="hidden sm:inline">{L("Сессии", "Sessions")}</span>
                {sessions.length > 0 && (
                  <span className="px-1 rounded bg-violet-500/20 text-violet-300 font-mono text-[10px]">
                    {sessions.length}
                  </span>
                )}
              </button>
            )}
            {activeSession ? (
              <div className="flex items-center gap-1.5 sm:gap-2 min-w-0">
                <span className="text-xs font-semibold text-zinc-100 truncate">
                  {activeSession.title}
                </span>
                {activeProject && (
                  <span className="hidden sm:inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-cyan-500/12 border border-cyan-500/25 text-[10px] text-cyan-300 shrink-0 max-w-[140px] truncate">
                    <Folder className="w-2.5 h-2.5 shrink-0" />
                    <span className="truncate">{activeProject.name}</span>
                  </span>
                )}
                {activeSession.metadata?.forkedFrom && (
                  <button
                    type="button"
                    onClick={() => {
                      const parentId = activeSession.metadata?.forkedFrom?.sessionId
                      if (parentId && sessions.some((s) => s.id === parentId)) {
                        setActiveSessionId(parentId)
                      }
                    }}
                    className="hidden md:inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-violet-500/12 hover:bg-violet-500/22 border border-violet-500/25 text-[10px] text-violet-300 shrink-0 max-w-[180px] truncate cursor-pointer transition"
                    title={L(
                      `Ответвление от «${activeSession.metadata.forkedFrom.sessionTitle}» (шаг #${activeSession.metadata.forkedFrom.upToSeq}) — нажмите, чтобы открыть родительский чат`,
                      `Forked from "${activeSession.metadata.forkedFrom.sessionTitle}" (msg #${activeSession.metadata.forkedFrom.upToSeq}) — click to open parent chat`
                    )}
                  >
                    <GitFork className="w-2.5 h-2.5 shrink-0" />
                    <span className="truncate">{activeSession.metadata.forkedFrom.sessionTitle}</span>
                  </button>
                )}
              </div>
            ) : initialLoading ? (
              <span className="text-xs text-zinc-500">{L("Загрузка...", "Loading...")}</span>
            ) : (
              <span className="text-xs text-zinc-500">{L("Новая сессия", "New session")}</span>
            )}
          </div>

          <div className="flex items-center gap-1 sm:gap-1.5 shrink-0">
            {activeSession && (
              <button
                type="button"
                onClick={() => setResourcesOpen(true)}
                className="inline-flex items-center gap-1 sm:gap-1.5 px-1.5 sm:px-2 py-1 rounded-lg bg-white/[0.04] hover:bg-white/[0.09] border border-white/[0.09] hover:border-violet-500/40 font-mono text-[10px] text-zinc-300 transition cursor-pointer"
                title={L(
                  "Потраченные ресурсы сессии: токены, стоимость, модели, инструменты",
                  "Session resource usage: tokens, cost, models, tools"
                )}
              >
                <Activity className="w-3 h-3 text-violet-300" />
                <span className="hidden sm:inline">{formatTokens(sessionTotals.tokens)} tok</span>
                {sessionTotals.costUsd > 0 && (
                  <span className="hidden md:inline text-emerald-300">{formatUsd(sessionTotals.costUsd)}</span>
                )}
              </button>
            )}
            {activeSession && messages.length > 0 && (
              <>
                <button
                  type="button"
                  onClick={() => exportSessionToMarkdown(activeSession, activeProject, messages)}
                  className="hidden sm:inline-flex p-1.5 rounded-lg text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.06] transition cursor-pointer"
                  title={L("Экспорт диалога в Markdown (.md)", "Export conversation to Markdown (.md)")}
                >
                  <Download className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    handleExportSessionJson(activeSession.id).catch(() => {})
                  }}
                  className="hidden sm:inline-flex p-1.5 rounded-lg text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.06] transition cursor-pointer"
                  title={L("Экспорт полной сессии (.lg-session.json)", "Export full session (.lg-session.json)")}
                >
                  <FileJson className="w-3.5 h-3.5" />
                </button>
              </>
            )}
            {activeSession && (
              <button
                type="button"
                onClick={() => setSettingsSession(activeSession)}
                className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.06] transition cursor-pointer"
                title={L("Настройки сессии", "Session settings")}
              >
                <Settings2 className="w-3.5 h-3.5" />
              </button>
            )}
            {(!showSandboxPane || isMobile) && (
              <button
                type="button"
                onClick={() => toggleSandboxPane(true)}
                className="inline-flex items-center gap-1 sm:gap-1.5 px-2 py-1 rounded-lg border border-white/[0.1] bg-[#131522] hover:bg-[#1a1d30] text-xs font-medium text-zinc-200 hover:text-white transition cursor-pointer"
                title={
                  canUseSandbox
                    ? L("Открыть песочницу и сабагентов", "Open sandbox & subagents")
                    : L("Открыть панель сабагентов", "Open subagents panel")
                }
              >
                {canUseSandbox ? (
                  <FolderOpen className="w-3.5 h-3.5 text-cyan-400" />
                ) : (
                  <Bot className="w-3.5 h-3.5 text-zinc-300" />
                )}
                <span className="hidden sm:inline">
                  {canUseSandbox ? L("Песочница", "Sandbox") : L("Сабагенты", "Subagents")}
                </span>
                {canUseSandbox && sandboxFileCount > 0 && (
                  <span className="px-1 rounded bg-cyan-500/20 text-cyan-300 font-mono text-[10px]">
                    {sandboxFileCount}
                  </span>
                )}
                {subagentRuns.filter((r) => r.status === "running").length > 0 && (
                  <span className="px-1 rounded bg-white/[0.1] text-zinc-100 font-mono text-[10px] animate-pulse">
                    {subagentRuns.filter((r) => r.status === "running").length}
                  </span>
                )}
                <PanelRightOpen className="hidden sm:inline w-3.5 h-3.5 text-zinc-400" />
              </button>
            )}
          </div>
        </div>

        {/* Manual PC Approval Banner(s) */}
        {approvals.length > 0 && (
          <div className="px-4 py-3 bg-amber-500/10 border-b border-amber-500/30 space-y-2.5">
            {approvals.map((ap) => (
              <div
                key={ap.id}
                className="rounded-xl border border-amber-400/40 bg-[#171310] p-3.5 flex flex-wrap items-start justify-between gap-3"
              >
                <div className="space-y-1 min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <ShieldAlert className="w-4 h-4 text-amber-400 shrink-0" />
                    <span className="text-xs font-semibold text-amber-200">
                      {L("Запрос доступа к вашему ПК:", "PC access request:")}{" "}
                      <code className="text-white">{ap.toolName}</code>
                    </span>
                    <span
                      className={`text-[10px] uppercase px-1.5 py-0.5 rounded font-semibold ${
                        ap.riskLevel === "high"
                          ? "bg-rose-500/20 text-rose-300"
                          : ap.riskLevel === "medium"
                            ? "bg-amber-500/20 text-amber-300"
                            : "bg-emerald-500/20 text-emerald-300"
                      }`}
                    >
                      risk: {ap.riskLevel}
                    </span>
                  </div>
                  <p className="text-xs text-zinc-300">{ap.reason}</p>
                  <pre className="text-[11px] font-mono bg-black/50 rounded-lg p-2 text-amber-100 overflow-x-auto">
                    {JSON.stringify(ap.args, null, 2)}
                  </pre>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => handlePcDecision(ap.id, true)}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-xs font-semibold text-white cursor-pointer"
                  >
                    <Check className="w-3.5 h-3.5" /> {L("Разрешить 1 раз", "Allow once")}
                  </button>
                  <button
                    type="button"
                    onClick={() => handlePcDecision(ap.id, false)}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-rose-600/25 hover:bg-rose-600/40 border border-rose-500/40 text-xs font-semibold text-rose-200 cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" /> {L("Отклонить", "Deny")}
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}

        {/* Messages Feed (+ Unified Top-Right Plan Card + Right-Side Hover-Scrub Message Rail) */}
        <div className="flex-1 min-h-0 relative z-0 isolate flex flex-col">
          <div
            ref={scrollRef}
            data-lg-chat-scroll="1"
            onWheel={(e) => {
              // Explicit upward wheel/trackpad scroll immediately releases sticky bottom follow
              if (e.deltaY < -1 && isNearBottomRef.current) {
                programmaticScrollUntilRef.current = 0
                isNearBottomRef.current = false
                const el = scrollRef.current
                if (el && el.scrollHeight > el.clientHeight + 40) {
                  setShowScrollBottom(messages.length > 0)
                }
              }
            }}
            onTouchStart={(e) => {
              touchStartYRef.current = e.touches[0]?.clientY ?? null
            }}
            onTouchMove={(e) => {
              const startY = touchStartYRef.current
              const curY = e.touches[0]?.clientY
              // Finger dragging downward = scrolling content upward
              if (startY !== null && curY !== undefined && curY - startY > 6 && isNearBottomRef.current) {
                programmaticScrollUntilRef.current = 0
                isNearBottomRef.current = false
                setShowScrollBottom(messages.length > 0)
              }
            }}
            onTouchEnd={() => {
              touchStartYRef.current = null
            }}
            onScroll={() => {
              const el = scrollRef.current
              if (!el) return
              const distFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight
              const prevTop = lastScrollTopRef.current
              lastScrollTopRef.current = el.scrollTop

              if (distFromBottom <= 44) {
                // User reached bottom -> engage sticky follow automatically (only if viewing live tail)
                if (!hasNewerMessagesRef.current) {
                  if (!isNearBottomRef.current) {
                    isNearBottomRef.current = true
                  }
                  setShowScrollBottom(false)
                } else {
                  setShowScrollBottom(true)
                }
              } else {
                const inProgrammatic = Date.now() < programmaticScrollUntilRef.current
                const scrolledUpward = el.scrollTop < prevTop - 2
                // Release sticky lock ONLY when user actually scrolled up (or scrollbar dragged up),
                // NEVER when content simply grew taller while sticky follow was active.
                if (scrolledUpward) {
                  programmaticScrollUntilRef.current = 0
                  isNearBottomRef.current = false
                  setShowScrollBottom(messages.length > 0)
                } else if (!inProgrammatic && !isNearBottomRef.current) {
                  setShowScrollBottom(messages.length > 0)
                }
              }
              if (
                el.scrollTop < 280 &&
                hasMoreMessages &&
                !loadingOlderRef.current &&
                !pendingInstantScrollRef.current &&
                !pendingJumpToSeqRef.current &&
                !prependScrollRestoreRef.current
              ) {
                handleLoadOlderMessages()
              }
              if (
                distFromBottom < 280 &&
                hasNewerMessages &&
                !loadingNewerRef.current &&
                !pendingInstantScrollRef.current &&
                !pendingJumpToSeqRef.current &&
                !prependScrollRestoreRef.current
              ) {
                handleLoadNewerMessages()
              }
            }}
            className="flex-1 overflow-y-auto px-3 sm:px-6 sm:pr-8 relative z-0 min-w-0"
          >
          <div
            ref={feedInnerRef}
            data-lg-chat-feed="1"
            className={`w-full mx-auto ${
              !initialLoading && !sessionLoading && timelineEntries.length === 0
                ? "h-full"
                : `space-y-3 sm:space-y-4 ${activePlan?.steps?.length ? "pt-10 sm:pt-3" : "pt-2.5 sm:pt-3"} pb-3 sm:pb-5`
            } ${
              uiPrefs.chatWidth === "compact"
                ? "max-w-3xl"
                : uiPrefs.chatWidth === "wide"
                  ? "max-w-7xl"
                  : uiPrefs.chatWidth === "full"
                    ? "max-w-none"
                    : "max-w-5xl"
            }`}
          >
          {initialLoading || (sessionLoading && messages.length === 0) ? (
            <BootSplash
              variant="panel"
              title="Lessgravity"
              subtitle={L("Загрузка диалога...", "Loading conversation...")}
              className="h-full"
            />
          ) : timelineEntries.length === 0 ? (
            <div className="h-full flex flex-col items-center justify-center text-center max-w-lg mx-auto space-y-4 px-1 lg-fade-up">
              <div className="w-14 h-14 rounded-2xl bg-gradient-to-br from-violet-600/25 to-cyan-500/20 border border-violet-500/30 flex items-center justify-center shadow-lg shadow-violet-950/30">
                <Bot className="w-7 h-7 text-violet-300" />
              </div>
              <h2 className="text-lg font-semibold text-white">{L("Агент готов к работе", "Agent is ready")}</h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 w-full text-left pt-2">
                {samplePrompts.map((sample) => (
                  <button
                    key={sample}
                    type="button"
                    onClick={() => setPrompt(sample)}
                    className="p-3 rounded-xl border border-white/[0.07] bg-[#11121b] hover:border-violet-500/40 hover:bg-[#151726] text-[11px] text-zinc-300 transition cursor-pointer lg-btn-press"
                  >
                    {sample}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <>
              {hasMoreMessages && (
                <div className="flex justify-center pt-1 pb-2">
                  <button
                    type="button"
                    disabled={loadingOlderMessages}
                    onClick={() => handleLoadOlderMessages()}
                    className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-white/[0.04] hover:bg-white/[0.09] border border-white/[0.09] text-[11px] text-zinc-400 hover:text-zinc-200 transition cursor-pointer disabled:opacity-70"
                  >
                    {loadingOlderMessages ? (
                      <>
                        <Loader2 className="w-3 h-3 animate-spin text-zinc-300" />
                        <span>{L("Загрузка предыдущих запросов...", "Loading earlier messages...")}</span>
                      </>
                    ) : (
                      <span>
                        {L(
                          `Загрузить выше (${messages.length} из ${totalMessages})`,
                          `Load earlier (${messages.length} of ${totalMessages})`
                        )}
                      </span>
                    )}
                  </button>
                </div>
              )}
              {timelineEntries.map((entry, entryIdx) => {
              if (entry.kind === "user") {
                const m = entry.message
                const nextEntry = timelineEntries[entryIdx + 1]
                const pairedTurn = nextEntry && nextEntry.kind === "agent_turn" ? nextEntry : null
                const isLastMessage = entryIdx === timelineEntries.length - 1
                const userTs = formatMessageTimestamp(m.createdAt)
                const charCount = (m.content || "").length
                const estTokens = charCount > 0 ? Math.max(1, Math.ceil(charCount / 3.5)) : 0
                const imgCount = (m.attachments || []).filter((a) => a.kind === "image").length
                const fileCount = (m.attachments || []).filter((a) => a.kind !== "image").length
                const pluralFilesCount = (n: number) => {
                  if (lang === "en") return `${n} ${n === 1 ? "file" : "files"}`
                  const mod100 = n % 100
                  const mod10 = n % 10
                  if (mod100 >= 11 && mod100 <= 14) return `${n} файлов`
                  if (mod10 === 1) return `${n} файл`
                  if (mod10 >= 2 && mod10 <= 4) return `${n} файла`
                  return `${n} файлов`
                }
                const pairedModelRaw =
                  pairedTurn?.model ||
                  m.model ||
                  (pairedTurn?.isLive || isLastMessage ? activeSession?.model || selectedModel : "")
                const pairedModelParsed = pairedModelRaw ? splitModelEffort(pairedModelRaw) : null
                const pairedEffort =
                  pairedModelParsed?.effort || pairedTurn?.effort || ""
                const pairedHarnessLabel = formatHarnessBadgeLabel(
                  pairedTurn?.harness ||
                    (isLastMessage ? normalizeClientHarnessId(activeSession?.runtime || selectedHarness) : "")
                )

                const userMetaItems: Array<{ key: string; node: React.ReactNode }> = []
                if (userTs) {
                  userMetaItems.push({
                    key: "ts",
                    node: (
                      <span className="text-zinc-500" title={userTs.full}>
                        {userTs.short}
                      </span>
                    ),
                  })
                }
                if (charCount > 0) {
                  userMetaItems.push({
                    key: "chars",
                    node: (
                      <span className="text-zinc-500">
                        {charCount.toLocaleString(locale)} {L("симв.", "chars")}
                      </span>
                    ),
                  })
                  userMetaItems.push({
                    key: "est_tok",
                    node: (
                      <span className="text-zinc-500" title={L("Примерный объём запроса в токенах", "Estimated prompt token count")}>
                        ~{formatTokens(estTokens)} tok
                      </span>
                    ),
                  })
                }
                if (imgCount > 0) {
                  userMetaItems.push({
                    key: "imgs",
                    node: (
                      <span className="text-cyan-400/80">
                        {imgCount} {L("фото", imgCount === 1 ? "image" : "images")}
                      </span>
                    ),
                  })
                }
                if (fileCount > 0) {
                  userMetaItems.push({
                    key: "files",
                    node: <span className="text-violet-300/80">{pluralFilesCount(fileCount)}</span>,
                  })
                }
                if (pairedModelParsed || pairedHarnessLabel) {
                  userMetaItems.push({
                    key: "target",
                    node: (
                      <span className="inline-flex items-center gap-1 text-zinc-400">
                        {pairedModelParsed && (
                          <span
                            className="truncate max-w-[160px]"
                            title={`${L("Модель ответа:", "Response model:")} ${pairedModelRaw}`}
                          >
                            → {pairedModelParsed.baseId}
                          </span>
                        )}
                        {pairedEffort && (
                          <span className="px-1 py-0.2 rounded bg-violet-500/15 text-violet-300">
                            {pairedEffort}
                          </span>
                        )}
                        {pairedHarnessLabel && (
                          <span className="px-1 py-0.2 rounded bg-emerald-500/15 text-emerald-300">
                            {pairedHarnessLabel}
                          </span>
                        )}
                      </span>
                    ),
                  })
                }

                const isEditingMsg = editingMsgId === m.id
                const displayAttachments = isEditingMsg ? editingAttachments : m.attachments || []

                return (
                  <div
                    key={entry.id}
                    data-lg-user-seq={m.seq}
                    className="group flex flex-col items-end w-full min-w-0"
                  >
                    <div
                      className={`${isEditingMsg ? "w-full " : ""}max-w-[92%] sm:max-w-[82%] min-w-0 flex flex-col items-end gap-1`}
                    >
                      <div
                        onContextMenu={
                          isEditingMsg
                            ? undefined
                            : (event) =>
                                openContextMenu(
                                  event,
                                  [
                                    {
                                      label: L("Копировать сообщение", "Copy message"),
                                      hint: "⌘C",
                                      icon: <Copy className="w-3.5 h-3.5" />,
                                      onSelect: () => copyText(m.content, L("Сообщение скопировано", "Message copied")),
                                    },
                                    {
                                      label: L("Копировать как цитату", "Copy as quote"),
                                      onSelect: () =>
                                        copyText(
                                          m.content
                                            .split("\n")
                                            .map((line) => `> ${line}`)
                                            .join("\n"),
                                          L("Цитата скопирована", "Quote copied")
                                        ),
                                    },
                                    {
                                      label: L("Редактировать и перезапустить", "Edit & re-run"),
                                      separatorBefore: true,
                                      icon: <Pencil className="w-3.5 h-3.5" />,
                                      onSelect: () => startEditingMessage(m),
                                    },
                                    {
                                      label: L("Ответвить сессию отсюда", "Fork session from here"),
                                      icon: <GitFork className="w-3.5 h-3.5" />,
                                      onSelect: () => {
                                        handleForkSession(m.seq).catch(() => {})
                                      },
                                    },
                                    {
                                      label: L("Сохранить как шаблон промпта", "Save as prompt template"),
                                      icon: <BookMarked className="w-3.5 h-3.5" />,
                                      disabled: !m.content.trim(),
                                      onSelect: () => {
                                        const firstLine = m.content.trim().split("\n")[0].slice(0, 60)
                                        setTemplatesInitialDraft({
                                          title: firstLine,
                                          content: m.content,
                                        })
                                        setTemplatesModalOpen(true)
                                      },
                                    },
                                    {
                                      label: L("Удалить только это сообщение", "Delete only this message"),
                                      separatorBefore: true,
                                      danger: true,
                                      icon: <Trash2 className="w-3.5 h-3.5" />,
                                      onSelect: () => {
                                        handleDeleteSingleMessage(m, "single").catch(() => {})
                                      },
                                    },
                                  ],
                                  {
                                    title: L("Сообщение", "Message"),
                                    subtitle: `${m.content.length} ${L("симв.", "chars")}`,
                                  }
                                )
                        }
                        className={`lg-chat-bubble max-w-full min-w-0 overflow-hidden rounded-2xl rounded-br-sm bg-gradient-to-br from-violet-600/30 to-indigo-600/25 border px-3 py-2.5 sm:px-4 sm:py-3 text-sm text-zinc-100 space-y-2 transition ${
                          isEditingMsg
                            ? "border-white/30 ring-1 ring-white/15 w-full"
                            : highlightedSeq === m.seq
                              ? "border-violet-300/80 ring-2 ring-violet-400/50 shadow-[0_0_24px_rgba(139,92,246,0.28)]"
                              : "border-violet-500/35"
                        }`}
                      >
                        {(displayAttachments.length > 0 || isEditingMsg) && (
                          <div className="flex flex-wrap items-center gap-2">
                            {displayAttachments.map((att) =>
                              att.kind === "image" && att.dataUrl ? (
                                <div key={att.id} className="relative group/img">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setLightboxImage({ src: att.dataUrl!, name: att.name })
                                    }
                                    onContextMenu={(event) =>
                                      openContextMenu(
                                        event,
                                        [
                                          {
                                            label: L("Копировать изображение", "Copy image"),
                                            hint: "⌘C",
                                            icon: <Copy className="w-3.5 h-3.5" />,
                                            onSelect: () => copyImageFromSrc(att.dataUrl!),
                                          },
                                          {
                                            label: L("Сохранить изображение…", "Save image…"),
                                            icon: <Download className="w-3.5 h-3.5" />,
                                            onSelect: () =>
                                              downloadFromSrc(
                                                att.dataUrl!,
                                                att.name || guessFileName(att.dataUrl!, "image")
                                              ),
                                          },
                                          {
                                            label: L("Открыть крупно", "View full size"),
                                            separatorBefore: true,
                                            onSelect: () =>
                                              setLightboxImage({
                                                src: att.dataUrl!,
                                                name: att.name,
                                              }),
                                          },
                                        ],
                                        { title: att.name, subtitle: formatAttachmentSize(att.size) }
                                      )
                                    }
                                    className="relative overflow-hidden rounded-xl border border-white/[0.15] bg-black/30 cursor-zoom-in block"
                                    title={`${att.name} (${formatAttachmentSize(att.size)})`}
                                  >
                                    <img
                                      src={att.dataUrl}
                                      alt={att.name}
                                      className="max-w-[220px] max-h-[160px] object-cover block group-hover/img:scale-[1.02] transition"
                                    />
                                  </button>
                                  {isEditingMsg && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setEditingAttachments((prev) =>
                                          prev.filter((item) => item.id !== att.id)
                                        )
                                      }
                                      className="absolute -top-1.5 -right-1.5 w-5 h-5 rounded-full bg-[#10121a] border border-white/25 hover:bg-rose-500/80 text-zinc-200 hover:text-white flex items-center justify-center shadow cursor-pointer transition"
                                      title={L("Убрать вложение", "Remove attachment")}
                                    >
                                      <X className="w-3 h-3" />
                                    </button>
                                  )}
                                </div>
                              ) : (
                                <div
                                  key={att.id}
                                  className="inline-flex items-center gap-1.5 rounded-xl bg-black/30 border border-white/[0.12] px-2.5 py-1.5 text-xs text-zinc-200 max-w-[260px]"
                                  title={att.savedPath || att.name}
                                >
                                  {att.kind === "text" ? (
                                    <FileText className="w-3.5 h-3.5 text-cyan-300 shrink-0" />
                                  ) : (
                                    <File className="w-3.5 h-3.5 text-violet-300 shrink-0" />
                                  )}
                                  <span className="truncate font-mono text-[11px]">{att.name}</span>
                                  <span className="text-[10px] text-zinc-400 shrink-0">
                                    {formatAttachmentSize(att.size)}
                                  </span>
                                  {isEditingMsg && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setEditingAttachments((prev) =>
                                          prev.filter((item) => item.id !== att.id)
                                        )
                                      }
                                      className="ml-0.5 p-0.5 rounded hover:bg-white/[0.14] text-zinc-400 hover:text-rose-300 cursor-pointer transition shrink-0"
                                      title={L("Убрать вложение", "Remove attachment")}
                                    >
                                      <X className="w-3 h-3" />
                                    </button>
                                  )}
                                </div>
                              )
                            )}
                            {isEditingMsg && editingAttachments.length < MAX_CHAT_ATTACHMENTS && (
                              <>
                                <input
                                  ref={editFileInputRef}
                                  type="file"
                                  multiple
                                  className="hidden"
                                  onChange={(e) => {
                                    if (e.target.files?.length) {
                                      handleEditAddFiles(e.target.files).catch(() => {})
                                    }
                                    e.target.value = ""
                                  }}
                                />
                                <button
                                  type="button"
                                  onClick={() => editFileInputRef.current?.click()}
                                  className="inline-flex items-center gap-1 rounded-xl border border-dashed border-white/[0.2] hover:border-white/[0.38] bg-black/20 hover:bg-white/[0.06] px-2.5 py-1.5 text-[11px] text-zinc-300 hover:text-white cursor-pointer transition"
                                  title={L("Добавить файл или изображение", "Add file or image")}
                                >
                                  <Paperclip className="w-3 h-3" />
                                  <span>{L("Вложение", "Attach")}</span>
                                </button>
                              </>
                            )}
                          </div>
                        )}
                        {isEditingMsg ? (
                          <textarea
                            ref={editMsgTextareaRef}
                            autoFocus
                            rows={2}
                            value={editingText}
                            onChange={(e) => setEditingText(e.target.value)}
                            onPaste={(e) => {
                              const items = e.clipboardData?.files
                              if (items && items.length > 0) {
                                e.preventDefault()
                                handleEditAddFiles(items).catch(() => {})
                              }
                            }}
                            onKeyDown={(e) => {
                              if (
                                e.key === "Enter" &&
                                !e.shiftKey &&
                                !e.metaKey &&
                                !e.ctrlKey &&
                                !e.altKey &&
                                !e.nativeEvent.isComposing
                              ) {
                                e.preventDefault()
                                handleSaveEditedMessage(m.id)
                              } else if (e.key === "Escape") {
                                e.preventDefault()
                                e.stopPropagation()
                                cancelEditingMessage()
                              }
                            }}
                            placeholder={L("Текст сообщения...", "Message text...")}
                            className="w-full resize-y bg-transparent border-0 p-0 text-sm leading-relaxed text-zinc-100 placeholder:text-zinc-500 focus:outline-none whitespace-pre-wrap break-words overflow-y-auto"
                          />
                        ) : (
                          m.content && (
                            <div className="whitespace-pre-wrap break-words [overflow-wrap:anywhere] min-w-0">
                              {m.content}
                            </div>
                          )
                        )}
                      </div>
                      {isEditingMsg ? (
                        <div className="flex items-center justify-end gap-1.5 pt-0.5 pr-0.5">
                          <button
                            type="button"
                            onClick={cancelEditingMessage}
                            className="px-3 py-1 rounded-xl bg-white/[0.06] hover:bg-white/[0.11] border border-white/[0.08] text-xs text-zinc-300 cursor-pointer whitespace-nowrap transition"
                          >
                            {L("Отмена", "Cancel")}
                          </button>
                          <button
                            type="button"
                            disabled={
                              actionBusyId === m.id ||
                              (!editingText.trim() && editingAttachments.length === 0)
                            }
                            onClick={() => handleSaveEditedMessage(m.id)}
                            className="inline-flex items-center gap-1.5 px-3.5 py-1 rounded-xl bg-white hover:bg-zinc-200 disabled:opacity-40 text-xs font-semibold text-black cursor-pointer whitespace-nowrap shadow-sm transition"
                          >
                            <Send className="w-3 h-3" />
                            <span>{L("Отправить", "Send")}</span>
                          </button>
                        </div>
                      ) : (
                        uiPrefs.showMessageFooters && (
                          <div className="flex flex-wrap items-center justify-end gap-x-2.5 gap-y-1 pr-1 w-full">
                            {userMetaItems.length > 0 && (
                              <div className="flex flex-wrap items-center justify-end gap-x-1.5 gap-y-0.5 text-[10px] font-mono text-zinc-500 min-w-0">
                                {userMetaItems.map((item, idx) => (
                                  <span key={item.key} className="inline-flex items-center gap-1.5 min-w-0">
                                    {idx > 0 && <span className="text-zinc-600 select-none">·</span>}
                                    {item.node}
                                  </span>
                                ))}
                              </div>
                            )}
                            <div className="flex items-center gap-0.5 opacity-60 group-hover:opacity-100 transition text-zinc-400 shrink-0">
                              <button
                                type="button"
                                onClick={() => handleCopyText(m.id, m.content)}
                                className="p-1.5 rounded-lg hover:bg-white/[0.07] hover:text-zinc-100 cursor-pointer"
                                title={copiedMsgId === m.id ? L("Скопировано", "Copied") : L("Копировать сообщение", "Copy message")}
                              >
                                {copiedMsgId === m.id ? (
                                  <Check className="w-3.5 h-3.5 text-emerald-400" />
                                ) : (
                                  <Copy className="w-3.5 h-3.5" />
                                )}
                              </button>
                              <button
                                type="button"
                                disabled={actionBusyId === m.id}
                                onClick={() => startEditingMessage(m)}
                                className="p-1.5 rounded-lg hover:bg-white/[0.07] hover:text-zinc-100 cursor-pointer"
                                title={L("Изменить запрос и перезапустить отсюда", "Edit prompt and re-run from here")}
                              >
                                <Pencil className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                disabled={actionBusyId === m.id || forkingSession}
                                onClick={() => {
                                  handleForkSession(m.seq).catch(() => {})
                                }}
                                className="p-1.5 rounded-lg hover:bg-violet-500/15 hover:text-violet-200 cursor-pointer"
                                title={L(
                                  "Ответвить новую сессию от этого сообщения",
                                  "Fork a new session from this message"
                                )}
                              >
                                <GitFork className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                disabled={actionBusyId === m.id}
                                onClick={() => handleRevertMessage(m, true)}
                                className="p-1.5 rounded-lg hover:bg-white/[0.07] hover:text-zinc-100 cursor-pointer"
                                title={L(
                                  "Откатить диалог до этого шага и вернуть изменения файлов в песочнице",
                                  "Revert conversation to this step and roll back sandbox file changes"
                                )}
                              >
                                <Undo2 className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                disabled={actionBusyId === m.id}
                                onClick={() => {
                                  handleDeleteSingleMessage(m, "single").catch(() => {})
                                }}
                                className="p-1.5 rounded-lg hover:bg-rose-500/15 hover:text-rose-300 cursor-pointer"
                                title={L(
                                  "Удалить только это сообщение (не удаляя ответ, последующие сообщения и файлы)",
                                  "Delete only this message (keeps replies, later messages, and files)"
                                )}
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>
                        )
                      )}
                    </div>
                  </div>
                )
              }

              const turnSeqs = [
                entry.firstMessage?.seq,
                entry.finalMessage?.seq,
              ].filter((n): n is number => typeof n === "number")
              const turnMinSeq = turnSeqs.length > 0 ? Math.min(...turnSeqs) : undefined
              const turnMaxSeq = turnSeqs.length > 0 ? Math.max(...turnSeqs) : undefined
              const isTurnHighlighted =
                highlightedSeq !== null &&
                turnMinSeq !== undefined &&
                turnMaxSeq !== undefined &&
                highlightedSeq >= turnMinSeq &&
                highlightedSeq <= turnMaxSeq
              return (
                <div
                  key={entry.id}
                  data-lg-turn-min-seq={turnMinSeq}
                  data-lg-turn-max-seq={turnMaxSeq}
                  className={`group flex flex-col items-start w-full min-w-0 lg-msg-in rounded-2xl transition ${
                    entry.isLive ? "" : "lg-turn-row-settled"
                  } ${
                    isTurnHighlighted ? "ring-2 ring-violet-400/50 bg-violet-500/[0.04]" : ""
                  }`}
                >
                  <AgentTurnCard
                    turn={entry}
                    copiedId={copiedMsgId}
                    busyId={actionBusyId}
                    onCopy={stableTurnOnCopy}
                    onRegenerate={stableTurnOnRegenerate}
                    onRevert={stableTurnOnRevert}
                    onDelete={stableTurnOnDelete}
                    onFork={stableTurnOnFork}
                    onOpenFile={stableTurnOnOpenFile}
                    onOpenLightbox={setLightboxImage}
                    onInspectSubagent={stableTurnOnInspectSubagent}
                    onInspectTerminal={stableTurnOnInspectTerminal}
                    subagentRuns={subagentRuns}
                    terminals={terminals}
                  />
                </div>
              )
            })}
              {hasNewerMessages && (
                <div className="flex flex-wrap items-center justify-center gap-2 pt-2 pb-1">
                  <button
                    type="button"
                    disabled={loadingNewerMessages}
                    onClick={() => handleLoadNewerMessages()}
                    className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-white/[0.04] hover:bg-white/[0.09] border border-white/[0.09] text-[11px] text-zinc-400 hover:text-zinc-200 transition cursor-pointer disabled:opacity-70"
                  >
                    {loadingNewerMessages ? (
                      <>
                        <Loader2 className="w-3 h-3 animate-spin text-zinc-300" />
                        <span>{L("Загрузка следующих сообщений...", "Loading newer messages...")}</span>
                      </>
                    ) : (
                      <span>{L("Загрузить ниже", "Load newer")}</span>
                    )}
                  </button>
                  <button
                    type="button"
                    disabled={loadingNewerMessages || !activeSessionId}
                    onClick={() => {
                      if (activeSessionId) {
                        loadSessionDetails(activeSessionId, {
                          jumpToBottom: true,
                          authoritativeReplace: true,
                        }).catch(() => {})
                      }
                    }}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-violet-500/15 hover:bg-violet-500/25 border border-violet-400/25 text-[11px] font-medium text-violet-200 transition cursor-pointer disabled:opacity-60"
                  >
                    <ArrowDown className="w-3 h-3" />
                    <span>{L("К последним", "Jump to latest")}</span>
                  </button>
                </div>
              )}
            </>
          )}
          </div>
          </div>

          {activePlan && (
            <PlanTrackerWidget
              plan={activePlan}
              isRunning={activeSession?.status === "running"}
              hasScrubRail={!initialLoading && effectiveTurnIndex.length >= 2}
            />
          )}
          {!initialLoading && effectiveTurnIndex.length >= 2 && (
            <MessageScrubRail
              sessionId={activeSessionId}
              turns={effectiveTurnIndex}
              loadedMinSeq={oldestSeq}
              loadedMaxSeq={hasNewerMessages ? newestSeq : null}
              scrollContainerRef={scrollRef}
              onJumpToSeq={handleJumpToTurnSeq}
              loadingOlder={loadingOlderMessages || loadingNewerMessages}
            />
          )}

          {/* Scroll-to-bottom button — clean bottom-right inside the messages feed */}
          {(showScrollBottom || hasNewerMessages) && (
            <button
              type="button"
              onClick={() => {
                if (hasNewerMessagesRef.current && activeSessionIdRef.current) {
                  loadSessionDetails(activeSessionIdRef.current, {
                    jumpToBottom: true,
                    authoritativeReplace: true,
                  }).catch(() => {})
                } else {
                  scrollToBottomSticky(true)
                }
              }}
              className={`absolute bottom-4 ${
                !initialLoading && effectiveTurnIndex.length >= 2 ? "right-4 sm:right-10" : "right-5"
              } z-30 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full border border-white/[0.14] bg-[#16161a]/98 hover:bg-[#1f1f25] shadow-lg shadow-black/60 text-xs font-medium text-zinc-200 cursor-pointer transition lg-scale-in`}
              title={L("Прокрутить вниз к последнему сообщению", "Scroll down to latest message")}
            >
              <ArrowDown className="w-3.5 h-3.5 text-zinc-300" />
              {hasNewerMessages ? L("К последним", "Latest") : L("Вниз", "Bottom")}
            </button>
          )}
        </div>

        {continueInfo && (
          <div className="mx-4 mb-2 px-3.5 py-2.5 rounded-xl border border-white/[0.09] bg-[#10121e]/98 shadow-lg flex flex-wrap items-center justify-between gap-2.5 lg-fade-up">
            <div className="min-w-0 flex-1">
              <div
                className={`text-xs font-medium ${
                  continueInfo.reason === "error" ? "text-rose-200" : "text-amber-200"
                }`}
              >
                {continueInfo.label}
              </div>
              {continueInfo.detail && (
                <div className="text-[11px] text-zinc-400 truncate mt-0.5">{continueInfo.detail}</div>
              )}
            </div>
            <button
              type="button"
              disabled={sending}
              onClick={() => {
                handleContinue().catch(() => {})
              }}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-white hover:bg-zinc-200 disabled:opacity-40 text-xs font-semibold text-black cursor-pointer shadow-md shadow-black/40 shrink-0 transition"
            >
              <Play className="w-3.5 h-3.5 fill-current" /> {L("Продолжить работу", "Continue")}
            </button>
          </div>
        )}

        {pendingQuestion && (
          <AgentQuestionCard prompt={pendingQuestion} onSubmit={handleAnswerQuestion} />
        )}

        {queuedMessages.length > 0 && (
          <MessageQueueBar
            queue={queuedMessages}
            isRunning={
              activeSession?.status === "running" ||
              activeSession?.status === "awaiting_pc_approval" ||
              activeSession?.status === "awaiting_user_input"
            }
            busy={sending}
            sessions={sessions}
            activeSessionId={activeSessionId}
            accounts={userAccounts}
            onlinePcs={onlinePcs}
            onEdit={handleEditQueuedMessage}
            onSetItemPaused={handleSetQueuedItemPaused}
            onToggleTriggerPause={handleToggleTriggerPause}
            onUpdateTrigger={handleUpdateQueuedTrigger}
            onDelete={handleDeleteQueuedMessage}
            onReorder={handleReorderQueuedMessages}
            onRunNext={handleRunNextQueued}
          />
        )}

        <PromptComposer
          prompt={prompt}
          sending={sending}
          enhancing={enhancing}
          canUndoEnhance={undoEnhancePrompt !== null}
          activeSessionStatus={activeSession?.status}
          canStop={
            activeSession?.status === "running" ||
            activeSession?.status === "awaiting_pc_approval" ||
            activeSession?.status === "awaiting_user_input" ||
            sending ||
            liveStage !== null ||
            streamingText.length > 0
          }
          willQueue={
            activeSession?.status === "running" ||
            activeSession?.status === "awaiting_pc_approval" ||
            activeSession?.status === "awaiting_user_input"
          }
          queuedCount={queuedMessages.length}
          scheduledCount={queuedMessages.filter((q) => Boolean(q.trigger)).length}
          pendingAttachments={pendingAttachments}
          userPromptHistory={userPromptHistory}
          historyCursor={historyCursor}
          models={models}
          selectedModel={selectedModel}
          selectedEffort={selectedEffort}
          harnesses={harnesses}
          selectedHarness={selectedHarness}
          selectedHarnessTarget={selectedHarnessTarget}
          permissionMode={permissionMode}
          effectivePcOnline={effectivePcOnline}
          pcBridgeState={pcBridgeState}
          openPicker={openPicker}
          onOpenPickerChange={setOpenPicker}
          onPromptChange={(v) => {
            setPrompt(v)
            if (undoEnhancePrompt !== null) setUndoEnhancePrompt(null)
          }}
          onHistoryCursorChange={setHistoryCursor}
          onAddFiles={(files) => {
            handleAddFiles(files).catch(() => {})
          }}
          onRemoveAttachment={(id) =>
            setPendingAttachments((prev) => prev.filter((x) => x.id !== id))
          }
          onOpenLightbox={setLightboxImage}
          onRunSlashCommand={(cmd) => {
            runSlashCommand(cmd).catch(() => {})
          }}
          onSelectModel={handleSelectModel}
          onSelectEffort={handleSelectEffort}
          onSelectHarness={handleSelectHarness}
          onOpenPluginsTab={onGoToPlugins}
          onSelectPermissionMode={handleSelectPermissionMode}
          onTogglePcBridge={onTogglePcBridge}
          onEnhancePrompt={() => {
            handleEnhancePrompt().catch(() => {})
          }}
          onUndoEnhance={handleUndoEnhance}
          onGoToAccounts={onGoToAccounts}
          canContinue={Boolean(continueInfo)}
          onContinue={() => {
            handleContinue().catch(() => {})
          }}
          onStop={() => {
            handleStop().catch(() => {})
          }}
          onSend={() => {
            handleSend().catch(() => {})
          }}
          onQueueWithTrigger={(trigger) => {
            handleQueueWithTrigger(trigger).catch(() => {})
          }}
          promptTemplates={promptTemplates}
          selectedTemplateTrigger={selectedTemplateTrigger}
          onOpenTemplatesModal={() => {
            setTemplatesInitialDraft(null)
            setTemplatesModalOpen(true)
          }}
          onTemplateUsed={(tpl) => {
            if (!tpl.isBuiltin) {
              client.post(`/api/templates/${encodeURIComponent(tpl.id)}/use`).catch(() => {})
              setPromptTemplates((prev) =>
                prev.map((item) =>
                  item.id === tpl.id ? { ...item, usageCount: (item.usageCount || 0) + 1 } : item
                )
              )
            }
          }}
          accounts={userAccounts}
          sessions={sessions}
          onlinePcs={onlinePcs}
          activeSessionId={activeSessionId}
          context={effectiveContextStatus}
          compacting={compacting}
          onCompactContext={() => {
            handleCompactContext().catch(() => {})
          }}
          allowExternalHarnesses={allowExternalHarnesses}
          canUsePcBridge={canUsePcBridge}
        />
      </div>

      {showSandboxPane && (() => {
        const inspectorNode = (
          <SandboxInspector
            width={sandboxPanel.width}
            fullWidth={isMobile}
            expandedFullChat={isSandboxFullChat}
            panelRef={sandboxPanelElRef}
            showSessionsOpenButton={isSandboxFullChat && !showSessionsPane}
            onOpenSessionsPane={() => setShowSessionsPane(true)}
            sessionsCount={sessions.length}
            client={client}
            activeSessionId={activeSessionId}
            sandboxFiles={sandboxFiles}
            terminals={terminals}
            pcOnline={serverPcOnline}
            canUseSandbox={canUseSandbox}
            activeTab={rightPanelTab}
            onActiveTabChange={setRightPanelTab}
            gitDirtyCount={gitDirtyCount}
            gitRefreshTick={gitRefreshTick}
            onGitChanged={() => {
              if (activeSessionId) {
                refreshGitDirtyCount(activeSessionId).catch(() => {})
                refreshSandboxFiles(activeSessionId).catch(() => {})
              }
            }}
            onOpenGitSettings={onOpenGitSettings}
            subagents={subagentRuns}
            subagentPeerMessages={subagentPeerMessages}
            openSubagentTabIds={openSubagentTabIds}
            selectedSubagentId={selectedSubagentId}
            selectedSubagentDetail={selectedSubagentDetail}
            loadingSubagentDetail={loadingSubagentDetail}
            subagentLiveBuffers={subagentLiveBuffers}
            onSelectSubagent={setSelectedSubagentId}
            onOpenSubagentTab={handleOpenSubagentTab}
            onCloseSubagentTab={handleCloseSubagentTab}
            onStopSubagent={(subId) => {
              handleStopSubagent(subId).catch(() => {})
            }}
            selectedTerminalId={selectedTerminalId}
            onInspectTerminal={handleInspectTerminal}
            onOpenChatFile={stableTurnOnOpenFile}
            previewFile={previewFile}
            editableDraft={editableDraft}
            savingDraft={savingDraft}
            syncingFollowg={syncingFollowg}
            onClose={() => toggleSandboxPane(false)}
            onTerminalsChange={setTerminals}
            onOpenFile={(path, size) => {
              openSandboxFile(path, size).catch(() => {})
            }}
            onDeleteFile={(path) => {
              handleDeleteSandboxFile(path).catch(() => {})
            }}
            onDownloadFile={(path) => {
              handleDownloadSandboxFile(path).catch(() => {})
            }}
            onAttachFileToChat={(path, name) => {
              handleAttachSandboxFileToChat(path, name).catch(() => {})
              if (isMobile) toggleSandboxPane(false)
            }}
            onOpenLightbox={setLightboxImage}
            onOpenOrCreateFollowg={() => {
              handleOpenOrCreateFollowg().catch(() => {})
            }}
            onOpenOrCreateIgnoreg={() => {
              handleOpenOrCreateIgnoreg().catch(() => {})
            }}
            onSyncFollowg={() => {
              handleSyncFollowg().catch(() => {})
            }}
            onEditableDraftChange={setEditableDraft}
            onSaveEditableDraft={() => {
              handleSaveEditableDraft().catch(() => {})
            }}
            onClosePreview={() => {
              replacePreviewFile(null)
              setEditableDraft(null)
            }}
            tempDirPath={activeTempDir?.location === "pc_appdata" ? activeTempDir.path : undefined}
            projectRootPath={
              (window.lessgravityDesktop
                ? resolveLocalWorkingFolder(client.baseUrl, activeSessionId, activeSession?.projectId)
                : undefined) ||
              activeProject?.rootPath ||
              undefined
            }
            sandboxPath={activeSession?.sandboxPath || undefined}
            isWideExpanded={isSandboxFullChat}
            onToggleExpandWidth={() => {
              if (sandboxExpandedRef.current) {
                setSandboxExpandedWithPersist(false)
                const maxSplit = getMaxSplitSandboxWidth()
                const restored = Math.max(
                  280,
                  Math.min(maxSplit, preExpandSandboxWidthRef.current || 380)
                )
                sandboxPanel.setWidth(restored)
                if (sandboxPanelElRef.current) {
                  sandboxPanelElRef.current.style.width = `${restored}px`
                }
              } else {
                const maxSplit = getMaxSplitSandboxWidth()
                preExpandSandboxWidthRef.current = Math.max(
                  280,
                  Math.min(maxSplit, sandboxPanel.width || 380)
                )
                setSandboxExpandedWithPersist(true)
                if (sandboxPanelElRef.current) {
                  sandboxPanelElRef.current.style.width = ""
                }
              }
            }}
          />
        )

        if (isMobile) {
          return (
            <div
              className="fixed inset-0 z-[110] bg-black/70 backdrop-blur-sm flex justify-end lg-fade-in"
              onClick={() => toggleSandboxPane(false)}
            >
              <div
                onClick={(e) => e.stopPropagation()}
                className="w-[min(94vw,430px)] h-full shadow-2xl lg-sheet-right lg-safe-top lg-safe-bottom"
              >
                {inspectorNode}
              </div>
            </div>
          )
        }

        return (
          <>
            <ResizeHandle
              side="left"
              panelRef={sandboxPanelElRef}
              min={280}
              max={() => getMaxSplitSandboxWidth()}
              onDragRawWidth={(rawWidth, clampedWidth, { startWidth }) => {
                const avail = getChatAndSandboxAvailableWidth()
                const maxSplit = Math.max(280, avail - MIN_CHAT_PANE_WIDTH)
                const startedExpanded = startWidth >= avail - 40
                const expandTriggerWidth = startedExpanded
                  ? Math.max(280, startWidth - 32)
                  : Math.min(avail - 120, maxSplit + 72)
                const unexpandThreshold = startedExpanded
                  ? Math.max(280, startWidth - 80)
                  : Math.max(280, expandTriggerWidth - 24)
                if (sandboxExpandedRef.current) {
                  if (rawWidth <= unexpandThreshold) {
                    setSandboxExpandedWithPersist(false)
                    const nextW = Math.max(280, Math.min(maxSplit, Math.round(rawWidth)))
                    if (sandboxPanelElRef.current) {
                      sandboxPanelElRef.current.style.width = `${nextW}px`
                    }
                    return false
                  }
                  if (sandboxPanelElRef.current) {
                    sandboxPanelElRef.current.style.width = ""
                  }
                  return true
                }
                if (rawWidth >= expandTriggerWidth) {
                  preExpandSandboxWidthRef.current = Math.max(
                    280,
                    Math.min(maxSplit, sandboxPanel.width || 380)
                  )
                  setSandboxExpandedWithPersist(true)
                  if (sandboxPanelElRef.current) {
                    sandboxPanelElRef.current.style.width = ""
                  }
                  return true
                }
                if (sandboxPanelElRef.current) {
                  sandboxPanelElRef.current.style.width = `${clampedWidth}px`
                }
                return true
              }}
              onCommit={(finalWidth) => {
                if (sandboxExpandedRef.current) {
                  if (sandboxPanelElRef.current) {
                    sandboxPanelElRef.current.style.width = ""
                  }
                  return
                }
                const clamped = Math.max(280, Math.min(getMaxSplitSandboxWidth(), finalWidth))
                sandboxPanel.setWidth(clamped)
              }}
              onReset={() => {
                setSandboxExpandedWithPersist(false)
                sandboxPanel.reset()
              }}
            />
            {inspectorNode}
          </>
        )
      })()}

      <Suspense fallback={null}>
        {projectModalState.open && (
          <ProjectModal
            project={projectModalState.project}
            models={models}
            onClose={() => setProjectModalState({ open: false, project: null })}
            onSave={handleSaveProject}
            onDelete={handleDeleteProject}
            serverUrl={client.baseUrl}
          />
        )}

        {resourcesOpen && activeSession && (
          <SessionResourcesModal
            client={client}
            sessionId={activeSession.id}
            sessionTitle={activeSession.title}
            fallbackTokens={sessionTotals.tokens}
            fallbackCostUsd={sessionTotals.costUsd}
            context={effectiveContextStatus}
            onClose={() => setResourcesOpen(false)}
          />
        )}

        {settingsSession && (
          <SessionSettingsModal
            session={settingsSession}
            projects={projects}
            models={models}
            tempDirInfo={settingsSession.id === activeSessionId ? activeTempDir : null}
            onClose={() => setSettingsSession(null)}
            onSave={handleSaveSessionSettings}
            onDelete={handleDeleteSession}
            serverUrl={client.baseUrl}
          />
        )}

        {importModalOpen && (
          <SessionImportModal
            open={importModalOpen}
            client={client}
            onClose={() => setImportModalOpen(false)}
            onImported={() => {
              loadSessionsAndModels().catch(() => {})
            }}
          />
        )}

        {globalSearchOpen && (
          <GlobalSearchModal
            open={globalSearchOpen}
            client={client}
            projects={projects}
            activeProjectId={activeSession?.projectId ?? null}
            onClose={() => setGlobalSearchOpen(false)}
            onSelectHit={handleSelectGlobalSearchHit}
          />
        )}

        {templatesModalOpen && (
          <PromptTemplatesModal
            open={templatesModalOpen}
            client={client}
            isAdmin={isAdmin}
            templates={promptTemplates}
            initialDraft={templatesInitialDraft}
            onTemplatesChange={setPromptTemplates}
            onUseTemplate={(tpl) => {
              setTemplatesModalOpen(false)
              setTemplatesInitialDraft(null)
              setSelectedTemplateTrigger({ template: tpl, nonce: Date.now(), alreadyCounted: true })
            }}
            onClose={() => {
              setTemplatesModalOpen(false)
              setTemplatesInitialDraft(null)
            }}
          />
        )}
      </Suspense>

      {lightboxImage && (
        <div
          className="fixed inset-0 z-[180] bg-black/85 backdrop-blur-sm flex items-center justify-center p-6 lg-modal-backdrop"
          onClick={() => setLightboxImage(null)}
        >
          <button
            type="button"
            onClick={() => setLightboxImage(null)}
            className="fixed top-5 right-5 p-2 rounded-xl bg-white/10 hover:bg-white/20 text-white cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
          <div
            className="flex flex-col items-center gap-2 max-w-[92vw] max-h-[90vh]"
            onClick={(e) => e.stopPropagation()}
          >
            <img
              src={lightboxImage.src}
              alt={lightboxImage.name}
              onContextMenu={(event) =>
                openContextMenu(
                  event,
                  [
                    {
                      label: L("Копировать изображение", "Copy image"),
                      hint: "⌘C",
                      icon: <Copy className="w-3.5 h-3.5" />,
                      onSelect: () => copyImageFromSrc(lightboxImage.src),
                    },
                    {
                      label: L("Сохранить изображение…", "Save image…"),
                      icon: <Download className="w-3.5 h-3.5" />,
                      onSelect: () =>
                        downloadFromSrc(
                          lightboxImage.src,
                          lightboxImage.name || guessFileName(lightboxImage.src, "image")
                        ),
                    },
                  ],
                  { title: lightboxImage.name }
                )
              }
              className="max-w-[92vw] max-h-[82vh] rounded-2xl border border-white/15 shadow-2xl object-contain"
            />
            <div className="text-xs font-mono text-zinc-300 bg-black/60 px-3 py-1 rounded-full border border-white/10">
              {lightboxImage.name}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
