import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react"
import {
  Activity,
  AlertTriangle,
  ArrowUpCircle,
  Bell,
  BookMarked,
  Bot,
  Download,
  FolderPlus,
  GitBranch,
  Globe,
  Keyboard,
  KeyRound,
  Laptop,
  LayoutDashboard,
  LogOut,
  Menu,
  PanelLeftClose,
  PanelLeftOpen,
  PanelRightOpen,
  Plus,
  Puzzle,
  RefreshCw,
  Route,
  Search,
  Server,
  Settings,
  Shield,
  X,
} from "lucide-react"
import { EngineApiClient, saveDisplayCurrency, updateGlobalFxRates, type DisplayCurrency } from "./api"
import { useIsMobile } from "./hooks/useIsMobile"
import { BootSplash } from "./components/BootSplash"
import { applyAppLanguage, useI18n, type AppLanguageSetting } from "./i18n"
import { saveLocalUiPreferences, readLocalUiPreferences } from "./theme"
import {
  subscribeNotificationHistory,
  toast,
  type NotificationHistoryItem,
} from "./toast"
import {
  AccountQuotaTracker,
  emitAppNotification,
  formatHealthLabel,
  formatResetCountdown,
  loadLocalNotificationPrefs,
  normalizeNotificationPrefs,
  ProxyHealthTracker,
  saveLocalNotificationPrefs,
} from "./notifications/event-engine"
import { CommandPalette, ShortcutsModal, type CommandPaletteItem } from "./components/CommandPalette"
import { ConnectScreen } from "./components/ConnectScreen"
import { ErrorBoundary } from "./components/ErrorBoundary"
import { LessgravityLogo } from "./components/Logo"
import { NotificationCenter } from "./components/NotificationCenter"
import { ResizeHandle, useResizableWidth } from "./components/ResizeHandle"
import type { SettingsSectionId } from "./components/SettingsModal"
import { WorkspaceView } from "./components/WorkspaceView"

// Lazy-load secondary views & Settings modal so initial startup bundle stays lean and fast
const AccountsView = lazy(() =>
  import("./components/AccountsView").then((m) => ({ default: m.AccountsView }))
)
const AdminView = lazy(() =>
  import("./components/AdminView").then((m) => ({ default: m.AdminView }))
)
const DashboardView = lazy(() =>
  import("./components/DashboardView").then((m) => ({ default: m.DashboardView }))
)
const GatewayView = lazy(() =>
  import("./components/GatewayView").then((m) => ({ default: m.GatewayView }))
)
const MonitorView = lazy(() =>
  import("./components/MonitorView").then((m) => ({ default: m.MonitorView }))
)
const PluginsView = lazy(() =>
  import("./components/PluginsView").then((m) => ({ default: m.PluginsView }))
)
const ProxiesView = lazy(() =>
  import("./components/ProxiesView").then((m) => ({ default: m.ProxiesView }))
)
const SettingsModal = lazy(() =>
  import("./components/SettingsModal").then((m) => ({ default: m.SettingsModal }))
)
import type {
  AuthMeResponse,
  OnlinePcBridgeClient,
  ChatWidthMode,
  ClientUpdateProgress,
  DockerUpdateProgress,
  EffortLevel,
  NavTab,
  NotificationNavTarget,
  NotificationPreferences,
  PcBridgeState,
  PcPermissionMode,
  ServerProfile,
  ServerSelfUpdateProgress,
  UpdateStatusResponse,
  UserAgentPreferences,
} from "./types"
import {
  areVersionsCompatible,
  CLIENT_VERSION,
  formatTwoDigitVersion,
  parseTwoDigitVersion,
} from "./version"

const PROFILES_STORAGE_KEY = "lessgravity:profiles:v1"
const LAST_PROFILE_ID_KEY = "lg:lastProfileId"
const MANUAL_DISCONNECT_KEY = "lg:manualDisconnect"

export function App() {
  const { t, lang, L } = useI18n()
  const isMobile = useIsMobile()
  const [mobileNavOpen, setMobileNavOpen] = useState(false)
  const [profiles, setProfiles] = useState<ServerProfile[]>([])
  const profilesRef = useRef<ServerProfile[]>([])
  profilesRef.current = profiles
  const [activeProfile, setActiveProfile] = useState<ServerProfile | null>(null)
  const [auth, setAuth] = useState<AuthMeResponse | null>(null)
  const [autoConnectingName, setAutoConnectingName] = useState<string | null>(null)
  const [booting, setBooting] = useState(true)
  const [workspaceReady, setWorkspaceReady] = useState(false)
  const [bootOverlayMounted, setBootOverlayMounted] = useState(true)
  const [tab, setTab] = useState<NavTab>("workspace")
  // Keep every visited page mounted so switching tabs NEVER resets scroll, prompts, filters or open state!
  const [mountedTabs, setMountedTabs] = useState<Record<NavTab, boolean>>({
    workspace: true,
    dashboard: false,
    accounts: false,
    proxies: false,
    gateway: false,
    monitor: false,
    plugins: false,
    admin: false,
  })
  const switchTab = (next: NavTab) => {
    const roleAdmin = auth?.user.role === "admin"
    const canProxies = roleAdmin || Boolean(auth?.user.quotas.canManageOwnProxies)
    const safeNext: NavTab =
      (next === "admin" && !roleAdmin) || (next === "proxies" && !canProxies) ? "workspace" : next
    setTab(safeNext)
    setMountedTabs((prev) => (prev[safeNext] ? prev : { ...prev, [safeNext]: true }))
    setMobileNavOpen(false)
  }
  const [pcBridgeState, setPcBridgeState] = useState<PcBridgeState | null>(null)
  const [paletteOpen, setPaletteOpen] = useState(false)
  const [shortcutsOpen, setShortcutsOpen] = useState(false)
  const [notificationsOpen, setNotificationsOpen] = useState(false)
  const [settingsState, setSettingsState] = useState<{
    open: boolean
    section: SettingsSectionId
  }>({ open: false, section: "app" })
  const [updateStatus, setUpdateStatus] = useState<UpdateStatusResponse | null>(null)
  const [updateBannerDismissed, setUpdateBannerDismissed] = useState(false)
  const [syncingMismatch, setSyncingMismatch] = useState(false)
  const [runtimeClientVersion, setRuntimeClientVersion] = useState<string>(() =>
    formatTwoDigitVersion(CLIENT_VERSION)
  )
  const [clientUpdateProgress, setClientUpdateProgress] = useState<ClientUpdateProgress | null>(null)
  const [dockerUpdateProgress, setDockerUpdateProgress] = useState<DockerUpdateProgress | null>(null)
  const [serverSelfUpdateProgress, setServerSelfUpdateProgress] =
    useState<ServerSelfUpdateProgress | null>(null)
  const serverSelfPollActiveRef = useRef(false)
  const autoUpdateTriggeredRef = useRef<string | null>(null)
  const alwaysClientUpdateRef = useRef<string | null>(null)
  const alwaysServerUpdateRef = useRef<string | null>(null)
  const relaunchToastShownRef = useRef<string | null>(null)
  const [notificationHistory, setNotificationHistory] = useState<NotificationHistoryItem[]>([])
  const [notifPrefs, setNotifPrefs] = useState<NotificationPreferences>(() =>
    loadLocalNotificationPrefs()
  )
  const notifPrefsRef = useRef<NotificationPreferences>(notifPrefs)
  notifPrefsRef.current = notifPrefs
  const soundEnabledRef = useRef<boolean>(readLocalUiPreferences().soundEffects)
  const accountTrackerRef = useRef(new AccountQuotaTracker())
  const proxyTrackerRef = useRef(new ProxyHealthTracker())
  const prevPcOnlineRef = useRef<boolean | null>(null)
  const notifiedCompletedPlansRef = useRef(new Set<string>())
  const notifiedUpdateKeysRef = useRef(new Set<string>())

  useEffect(() => {
    return subscribeNotificationHistory(setNotificationHistory)
  }, [])

  useEffect(() => {
    const syncUi = () => {
      soundEnabledRef.current = readLocalUiPreferences().soundEffects
    }
    syncUi()
    window.addEventListener("lg:ui-prefs-updated", syncUi)
    window.addEventListener("storage", syncUi)
    return () => {
      window.removeEventListener("lg:ui-prefs-updated", syncUi)
      window.removeEventListener("storage", syncUi)
    }
  }, [])

  const navigateFromNotification = (target: NotificationNavTarget) => {
    if (target.settingsSection) {
      setSettingsState({ open: true, section: target.settingsSection as SettingsSectionId })
      return
    }
    switchTab(target.tab)
    if (target.tab === "workspace" && target.sessionId) {
      setTimeout(() => {
        window.dispatchEvent(
          new CustomEvent("lg:action", { detail: { type: "open_session", sessionId: target.sessionId } })
        )
      }, 40)
    }
  }
  const navigateFromNotificationRef = useRef(navigateFromNotification)
  navigateFromNotificationRef.current = navigateFromNotification

  useEffect(() => {
    if (!window.lessgravityDesktop?.onNotificationClicked) return
    return window.lessgravityDesktop.onNotificationClicked((payload) => {
      if (payload?.navTarget) {
        navigateFromNotificationRef.current(payload.navTarget)
      }
    })
  }, [])
  useEffect(() => {
    if (!isMobile && mobileNavOpen) setMobileNavOpen(false)
  }, [isMobile, mobileNavOpen])
  const [navCollapsed, setNavCollapsed] = useState<boolean>(() => {
    const saved = localStorage.getItem("lg:panel:navCollapsed")
    if (saved === "true") return true
    if (saved === "false") return false
    return typeof window !== "undefined" ? window.innerWidth < 920 : false
  })
  const [autoCollapsedByWidth, setAutoCollapsedByWidth] = useState(false)
  const mainSidebar = useResizableWidth("lg:panel:mainNavWidth", 224, 156, 340)
  const mainNavAsideRef = useRef<HTMLElement>(null)

  // Automatically collapse sidebar to icon rail on narrow windows, and expand back when widened
  useEffect(() => {
    const onResize = () => {
      if (window.innerWidth < 920) {
        setNavCollapsed((prev) => {
          if (!prev) setAutoCollapsedByWidth(true)
          return true
        })
      } else if (autoCollapsedByWidth && window.innerWidth >= 960) {
        setAutoCollapsedByWidth(false)
        setNavCollapsed(false)
      }
    }
    window.addEventListener("resize", onResize)
    return () => window.removeEventListener("resize", onResize)
  }, [autoCollapsedByWidth])

  function toggleNavCollapsed(next: boolean) {
    setAutoCollapsedByWidth(false)
    setNavCollapsed(next)
    localStorage.setItem("lg:panel:navCollapsed", String(next))
  }

  useEffect(() => {
    let cancelled = false
    const tryProfile = async (profile: ServerProfile): Promise<boolean> => {
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), 5000)
      try {
        const api = new EngineApiClient(profile.url, profile.apiKey)
        const me = await api.request<AuthMeResponse>("/api/auth/me", {
          method: "GET",
          signal: controller.signal,
        })
        if (cancelled) return false
        await handleConnected(profile, me)
        return true
      } catch {
        return false
      } finally {
        clearTimeout(timer)
      }
    }

    const boot = async () => {
      let saved: ServerProfile[] = []
      if (window.lessgravityDesktop) {
        saved = await window.lessgravityDesktop.listProfiles()
      } else {
        try {
          saved = JSON.parse(localStorage.getItem(PROFILES_STORAGE_KEY) || "[]")
        } catch {
          saved = []
        }
      }
      if (!cancelled) {
        profilesRef.current = saved
        setProfiles(saved)
      }

      const manuallyDisconnected = localStorage.getItem(MANUAL_DISCONNECT_KEY) === "1"
      if (!manuallyDisconnected) {
        // 1) Reopen the LAST opened server automatically!
        const lastId = localStorage.getItem(LAST_PROFILE_ID_KEY)
        const preferred =
          (lastId ? saved.find((p) => p.id === lastId) : undefined) || saved[0] || null
        if (preferred) {
          if (!cancelled) setAutoConnectingName(preferred.name || preferred.url)
          if (await tryProfile(preferred)) return
        }

        // 2) Fallback: auto-connect to local Docker engine credentials if running
        if (window.lessgravityDesktop) {
          const st = await window.lessgravityDesktop.dockerStatus()
          const localCreds = await window.lessgravityDesktop.dockerLocalCredentials()
          if (st.containerRunning && localCreds) {
            if (!cancelled) setAutoConnectingName("Local Docker Engine")
            if (
              await tryProfile({
                id: "local_docker",
                name: "Local Docker Engine",
                url: localCreds.url,
                apiKey: localCreds.adminApiKey,
                isLocalDocker: true,
              })
            ) {
              return
            }
          }
        }
      }
    }

    boot()
      .catch(() => {})
      .finally(() => {
        if (!cancelled) {
          setAutoConnectingName(null)
          setBooting(false)
        }
      })

    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    if (!window.lessgravityDesktop) return
    window.lessgravityDesktop
      .getInfo()
      .then((info) => {
        if (info?.appVersion) {
          const parsed = parseTwoDigitVersion(info.appVersion)
          if (parsed.major > 0) setRuntimeClientVersion(parsed.display)
        }
      })
      .catch(() => {})
    window.lessgravityDesktop.pcBridgeGetState().then(setPcBridgeState).catch(() => {})
    const unsubBridge = window.lessgravityDesktop.onPcBridgeState((st) => setPcBridgeState(st))

    window.lessgravityDesktop.updaterGetProgress?.().then(setClientUpdateProgress).catch(() => {})
    const unsubUpd = window.lessgravityDesktop.onUpdaterProgress?.((p) => {
      setClientUpdateProgress(p)
    })

    window.lessgravityDesktop
      .dockerGetUpdateProgress?.()
      .then(setDockerUpdateProgress)
      .catch(() => {})
    const unsubDockerUpd = window.lessgravityDesktop.onDockerUpdateProgress?.((p) => {
      setDockerUpdateProgress(p)
    })

    return () => {
      unsubBridge()
      unsubUpd?.()
      unsubDockerUpd?.()
    }
  }, [])

  // Global unhandled async error net — ensures NO user action ever fails silently
  useEffect(() => {
    const onUnhandled = (ev: PromiseRejectionEvent) => {
      const reason = ev.reason
      if (!reason) return
      const msg = reason instanceof Error ? reason.message : String(reason)
      if (!msg || /AbortError|aborted/i.test(msg)) return
      ev.preventDefault()
      toast.error(reason)
    }
    window.addEventListener("unhandledrejection", onUnhandled)
    return () => window.removeEventListener("unhandledrejection", onUnhandled)
  }, [])

  const client = useMemo(
    () => (activeProfile ? new EngineApiClient(activeProfile.url, activeProfile.apiKey) : null),
    [activeProfile?.url, activeProfile?.apiKey]
  )

  async function refreshUpdateStatus(force = false) {
    if (!client) return
    let latestAuth = auth
    if (force) {
      try {
        const refreshedMe = await client.get<AuthMeResponse>("/api/auth/me")
        if (refreshedMe?.server) {
          setAuth(refreshedMe)
          latestAuth = refreshedMe
        }
      } catch {
        // server might still be restarting; ignore
      }
    }
    try {
      const res = await client.get<UpdateStatusResponse>(
        `/api/updates/status?clientVersion=${encodeURIComponent(runtimeClientVersion)}${force ? "&force=1" : ""}`
      )
      setUpdateStatus(res)
      if (res.serverUpdateProgress && res.serverUpdateProgress.status !== "idle") {
        setServerSelfUpdateProgress(res.serverUpdateProgress)
        if (
          ["pulling", "preparing", "restarting"].includes(res.serverUpdateProgress.status) &&
          !serverSelfPollActiveRef.current
        ) {
          // Auto-resume live polling if an update is already running on the server (e.g. after reload or modal close)
          void pollServerSelfUpdate({
            cleanTarget: res.serverUpdateProgress.targetTag || "latest",
            initialImage: res.serverUpdateProgress.image || "",
            initialBootId: res.bootId || null,
            beforeVersion: formatTwoDigitVersion(res.serverVersion || latestAuth?.server.version || "0.0"),
          })
        }
      } else if (res.serverUpdateProgress?.status === "idle" && !serverSelfPollActiveRef.current) {
        setServerSelfUpdateProgress((prev) => (prev && prev.status !== "done" ? null : prev))
      }
    } catch {
      // Engine owns the authoritative GitHub release matrix (`/api/updates/status`);
      // when temporarily unreachable, only report local major compatibility without querying GitHub from the UI.
      if (latestAuth) {
        const sv = formatTwoDigitVersion(latestAuth.server.version)
        const parsedServer = parseTwoDigitVersion(sv)
        const compatible = areVersionsCompatible(runtimeClientVersion, sv)
        setUpdateStatus({
          serverVersion: sv,
          serverMajor: parsedServer.major,
          serverMinor: parsedServer.minor,
          clientVersion: runtimeClientVersion,
          compatible,
          requiresSyncUpdate: !compatible,
          reason: compatible
            ? L("Версии клиента и сервера совместимы.", "Client and server versions are compatible.")
            : L(
                `Клиент v${runtimeClientVersion} и сервер v${sv} несовместимы. Обновите клиент или сервер.`,
                `Client v${runtimeClientVersion} and server v${sv} are incompatible. Update client or server.`
              ),
          recommendedCommonVersion: compatible ? sv : "",
          recommendedClientVersion: "",
          recommendedServerVersion: "",
          latestDesktop: null,
          latestEngine: null,
          clientUpdateAvailable: false,
          serverUpdateAvailable: false,
          availableDesktopVersions: [],
          availableEngineVersions: [],
          serverAutoUpdateEnabled: true,
          pinnedServerVersion: "",
          dockerImage: "ghcr.io/lesgravity/lessgravity-engine",
          isLocalDeploy: Boolean(latestAuth.server.isLocalDeploy),
          checkedAt: new Date().toISOString(),
          fetchError: L("Не удалось получить статус обновлений от сервера", "Failed to fetch update status from server"),
        })
      }
    }
  }

  const lastBridgeRejectToastRef = useRef<string | null>(null)

  function applySyncedUserPreferences(p: Partial<UserAgentPreferences> | null | undefined) {
    if (!p || typeof p !== "object") return
    if (p.appLanguage === "auto" || p.appLanguage === "ru" || p.appLanguage === "en") {
      applyAppLanguage(p.appLanguage)
    }
    if (
      p.displayCurrency === "USD" ||
      p.displayCurrency === "RUB" ||
      p.displayCurrency === "CNY" ||
      p.displayCurrency === "EUR"
    ) {
      saveDisplayCurrency(p.displayCurrency as DisplayCurrency)
    }
    if (typeof p.desktopNotifications === "boolean") {
      localStorage.setItem("lg:desktopNotifications", p.desktopNotifications ? "1" : "0")
    }
    if (p.notificationPrefs || typeof p.desktopNotifications === "boolean") {
      const merged = saveLocalNotificationPrefs(
        normalizeNotificationPrefs(p.notificationPrefs, p.desktopNotifications)
      )
      notifPrefsRef.current = merged
      setNotifPrefs(merged)
    }
    if (
      p.clientAutoUpdatePolicy === "always" ||
      p.clientAutoUpdatePolicy === "incompatible_only" ||
      p.clientAutoUpdatePolicy === "manual"
    ) {
      localStorage.setItem("lg:clientAutoUpdatePolicy", p.clientAutoUpdatePolicy)
      localStorage.setItem("lg:clientAutoUpdate", p.clientAutoUpdatePolicy !== "manual" ? "1" : "0")
    }
    if (typeof p.defaultReasoningEffort === "string") {
      if (p.defaultReasoningEffort) localStorage.setItem("lg:reasoningEffort", p.defaultReasoningEffort)
      else localStorage.removeItem("lg:reasoningEffort")
    }
    if (typeof p.defaultPermissionMode === "string") {
      if (p.defaultPermissionMode) localStorage.setItem("lg:permissionMode", p.defaultPermissionMode)
      else localStorage.removeItem("lg:permissionMode")
    }
    const uiPatch: Record<string, unknown> = {}
    if (typeof p.cursorSpotlight === "boolean") uiPatch.cursorSpotlight = p.cursorSpotlight
    if (typeof p.reduceMotion === "boolean") uiPatch.reduceMotion = p.reduceMotion
    if (typeof p.compactUi === "boolean") uiPatch.compactUi = p.compactUi
    if (p.chatWidth && ["compact", "standard", "wide", "full"].includes(p.chatWidth)) {
      uiPatch.chatWidth = p.chatWidth as ChatWidthMode
    }
    if (typeof p.autoScroll === "boolean") uiPatch.autoScroll = p.autoScroll
    if (typeof p.autoExpandThinking === "boolean") uiPatch.autoExpandThinking = p.autoExpandThinking
    if (typeof p.showMessageFooters === "boolean") uiPatch.showMessageFooters = p.showMessageFooters
    if (typeof p.sendOnEnter === "boolean") uiPatch.sendOnEnter = p.sendOnEnter
    if (typeof p.soundEffects === "boolean") {
      uiPatch.soundEffects = p.soundEffects
      soundEnabledRef.current = p.soundEffects
    }
    if (typeof p.subagentLiveStream === "boolean") uiPatch.subagentLiveStream = p.subagentLiveStream
    if (p.defaultReasoningEffort !== undefined) {
      uiPatch.defaultReasoningEffort = p.defaultReasoningEffort as EffortLevel | ""
    }
    if (p.defaultPermissionMode !== undefined) {
      uiPatch.defaultPermissionMode = p.defaultPermissionMode as PcPermissionMode | ""
    }
    if (Object.keys(uiPatch).length > 0) {
      saveLocalUiPreferences(uiPatch)
    }
  }

  // Hydrate global live FX rates & ALL server-synced personal user preferences on server connect
  useEffect(() => {
    if (!client) return
    client
      .get<{ rates?: Record<string, number> }>("/api/pricing/fx")
      .then((res) => {
        if (res?.rates) updateGlobalFxRates(res.rates)
      })
      .catch(() => {})
    client
      .get<{ preferences?: Partial<UserAgentPreferences> }>("/api/user/preferences")
      .then((res) => {
        applySyncedUserPreferences(res?.preferences)
      })
      .catch(() => {})
  }, [client])

  // Keep the list of online PC Bridge computers in sync with live engine events (multi-PC)
  useEffect(() => {
    if (!pcBridgeState) return
    if (pcBridgeState.rejectedCode === "PC_BRIDGE_UNBOUND") {
      toast.info(L("PC Bridge на этом компьютере отключён", "PC Bridge disconnected on this computer"), {
        id: "lg:pc-bridge-disconnected",
      })
    }
  }, [pcBridgeState?.rejectedCode])

  // The PC registers after /api/auth/me was loaded (and possibly before the event stream is up),
  // so pull the authoritative list of online PCs whenever this PC (dis)connects and periodically.
  const authedForPcList = Boolean(auth)
  useEffect(() => {
    if (!client || !authedForPcList) return
    let cancelled = false
    const refresh = async () => {
      try {
        const res = await client.get<{ online?: boolean; clients?: OnlinePcBridgeClient[] }>("/api/pc-bridge/status")
        if (cancelled || !Array.isArray(res?.clients)) return
        setAuth((prev) =>
          prev
            ? {
                ...prev,
                user: { ...prev.user, onlinePcs: res.clients },
                server: { ...prev.server, pcOnline: Boolean(res.online) },
              }
            : prev
        )
      } catch {
        // transient network error — next tick retries
      }
    }
    void refresh()
    const timer = window.setInterval(() => void refresh(), 30_000)
    return () => {
      cancelled = true
      window.clearInterval(timer)
    }
  }, [client, authedForPcList, pcBridgeState?.connected, pcBridgeState?.clientId])

  useEffect(() => {
    if (!client || !auth) {
      setUpdateStatus(null)
      setUpdateBannerDismissed(false)
      autoUpdateTriggeredRef.current = null
      return
    }
    setUpdateBannerDismissed(false)
    refreshUpdateStatus(false).catch(() => {})
  }, [client, auth?.server.version, runtimeClientVersion])

  async function pollServerSelfUpdate(opts: {
    cleanTarget: string
    initialImage: string
    initialBootId: string | null
    beforeVersion: string
    toastId?: string
  }): Promise<{ ok: boolean; restarted?: boolean; error?: string }> {
    if (!client) return { ok: false, error: L("Нет подключения к серверу", "Not connected to server") }
    if (serverSelfPollActiveRef.current) return { ok: true }
    const { cleanTarget, initialImage, initialBootId, beforeVersion } = opts
    const tid =
      opts.toastId ??
      toast.loading(
        cleanTarget === "latest"
          ? L("Сервер обновляется до последней версии...", "Updating server to the latest version...")
          : L(`Сервер обновляется до v${cleanTarget}...`, `Updating server to v${cleanTarget}...`),
        { id: "lg:docker-update" }
      )

    serverSelfPollActiveRef.current = true
    try {
      // Separate timeouts: slow GHCR pulls can legitimately take >3 min, while the actual
      // container swap/restart should come back within 3 minutes once `restarting` starts.
      const MAX_PULL_MS = 15 * 60_000
      const STALL_MS = 3.5 * 60_000
      const RESTART_TIMEOUT_MS = 180_000

      const pullDeadline = Date.now() + MAX_PULL_MS
      let lastActivityAt = Date.now()
      let lastFingerprint = ""
      let restartDeadline: number | null = null
      let sawActivePhase = false
      let sawRestarting = false
      let sawDisconnect = false
      let consecutiveIdlePolls = 0

      const completeUpdate = async (reportedVersion?: string) => {
        const freshMe = await client.get<AuthMeResponse>("/api/auth/me").catch(() => null)
        if (freshMe?.server) setAuth(freshMe)
        await refreshUpdateStatus(true)
        const resolvedVer = formatTwoDigitVersion(
          freshMe?.server.version || reportedVersion || (cleanTarget !== "latest" ? cleanTarget : beforeVersion)
        )
        const doneMsg = L(
          `Сервер успешно обновлён до v${resolvedVer}`,
          `Server updated to v${resolvedVer}`
        )
        setServerSelfUpdateProgress({
          status: "done",
          phase: "done",
          targetTag: resolvedVer,
          image: initialImage,
          percent: 100,
          message: doneMsg,
        })
        toast.success(doneMsg, { id: tid })
        return { ok: true, restarted: true }
      }

      while (true) {
        const now = Date.now()
        if (restartDeadline !== null) {
          if (now >= restartDeadline) {
            const timeoutErr = L(
              "Сервер не ответил после перезапуска за 3 минуты.",
              "Server did not respond within 3 minutes after restart."
            )
            setServerSelfUpdateProgress({
              status: "error",
              phase: "error",
              targetTag: cleanTarget,
              image: initialImage,
              percent: 0,
              message: timeoutErr,
              error: timeoutErr,
            })
            toast.error(timeoutErr, { id: tid })
            return { ok: false, error: timeoutErr }
          }
        } else if (now >= pullDeadline || now - lastActivityAt >= STALL_MS) {
          const pullErr = L(
            "Загрузка образа идёт слишком медленно — сервер продолжает обновление в фоне. Проверьте статус позже.",
            "Image download is taking too long — the server continues updating in the background. Check status later."
          )
          setServerSelfUpdateProgress({
            status: "error",
            phase: "error",
            targetTag: cleanTarget,
            image: initialImage,
            percent: 0,
            message: pullErr,
            error: pullErr,
          })
          toast.error(pullErr, { id: tid })
          return { ok: false, error: pullErr }
        }

        await new Promise((r) => setTimeout(r, 1500))
        try {
          const poll = await client.get<{
            supported: boolean
            bootId?: string
            serverVersion?: string
            progress: ServerSelfUpdateProgress
          }>("/api/updates/server-progress")
          const prog = poll.progress
          const pollVer = poll.serverVersion ? formatTwoDigitVersion(poll.serverVersion) : null

          // 100% reliable restart detection via bootId, disconnect, version change (even for "latest"!) or post-restarting idle
          const bootChanged = Boolean(initialBootId && poll.bootId && poll.bootId !== initialBootId)
          const versionChanged = Boolean(pollVer && beforeVersion !== "0.0" && pollVer !== beforeVersion)
          if (bootChanged || sawDisconnect || (sawRestarting && prog.status === "idle") || (prog.status === "idle" && versionChanged)) {
            return await completeUpdate(pollVer || undefined)
          }

          const fp = [
            prog.status,
            prog.percent,
            prog.downloadedBytes ?? 0,
            prog.totalBytes ?? 0,
            prog.layersDone ?? 0,
            prog.message,
            prog.updatedAt || "",
          ].join("|")
          if (fp !== lastFingerprint) {
            lastFingerprint = fp
            lastActivityAt = Date.now()
          }

          setServerSelfUpdateProgress(prog)
          if (prog.status === "pulling" || prog.status === "preparing") {
            sawActivePhase = true
            consecutiveIdlePolls = 0
          } else if (prog.status === "restarting") {
            sawActivePhase = true
            sawRestarting = true
            consecutiveIdlePolls = 0
            if (restartDeadline === null) restartDeadline = Date.now() + RESTART_TIMEOUT_MS
          } else if (prog.status === "error") {
            toast.error(prog.error || prog.message || L("Ошибка обновления сервера", "Server update error"), { id: tid })
            return { ok: false, error: prog.error || prog.message }
          } else if (prog.status === "done") {
            return await completeUpdate(pollVer || undefined)
          } else if (prog.status === "idle") {
            consecutiveIdlePolls++
            // Fallback for older servers without bootId if container restarted cleanly between two polls
            const freshMe = await client.get<AuthMeResponse>("/api/auth/me").catch(() => null)
            const freshVer = freshMe?.server ? formatTwoDigitVersion(freshMe.server.version) : null
            if (freshVer && beforeVersion !== "0.0" && freshVer !== beforeVersion) {
              return await completeUpdate(freshVer)
            }
            if (sawActivePhase || consecutiveIdlePolls >= 6) {
              return await completeUpdate(freshVer || pollVer || undefined)
            }
          }
        } catch {
          // Server is momentarily unreachable while swapping containers
          sawDisconnect = true
          sawRestarting = true
          if (restartDeadline === null) restartDeadline = Date.now() + RESTART_TIMEOUT_MS
          setServerSelfUpdateProgress((prev) => ({
            status: "restarting",
            phase: "restarting",
            targetTag: cleanTarget,
            image: prev?.image || initialImage,
            percent: 100,
            message: L("Перезапуск сервера, ожидание запуска...", "Restarting server, waiting for startup..."),
          }))
        }
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      setServerSelfUpdateProgress({
        status: "error",
        phase: "error",
        targetTag: cleanTarget,
        image: initialImage,
        percent: 0,
        message: msg,
        error: msg,
      })
      toast.error(msg, { id: tid })
      return { ok: false, error: msg }
    } finally {
      serverSelfPollActiveRef.current = false
    }
  }

  async function triggerServerSelfUpdate(
    targetTagRaw: string
  ): Promise<{ ok: boolean; restarted?: boolean; error?: string }> {
    if (!client) return { ok: false, error: L("Нет подключения к серверу", "Not connected to server") }
    if (serverSelfPollActiveRef.current) {
      return { ok: true }
    }
    const cleanTarget =
      targetTagRaw === "latest" || !targetTagRaw ? "latest" : formatTwoDigitVersion(targetTagRaw)
    const tid = toast.loading(
      cleanTarget === "latest"
        ? L("Сервер обновляется до последней версии...", "Updating server to the latest version...")
        : L(`Сервер обновляется до v${cleanTarget}...`, `Updating server to v${cleanTarget}...`),
      { id: "lg:docker-update" }
    )
    try {
      const startRes = await client.post<{
        ok: boolean
        image?: string
        bootId?: string
        serverVersion?: string
        progress?: ServerSelfUpdateProgress
        error?: string
      }>("/api/updates/apply-server", { targetVersion: cleanTarget })
      if (!startRes.ok) {
        const err = startRes.error || L("Сервер не смог начать самообновление", "Server failed to start self-update")
        setServerSelfUpdateProgress({
          status: "error",
          phase: "error",
          targetTag: cleanTarget,
          image: startRes.image || "",
          percent: 0,
          message: err,
          error: err,
        })
        toast.error(err, { id: tid })
        return { ok: false, error: err }
      }
      if (startRes.progress) setServerSelfUpdateProgress(startRes.progress)
      const beforeVersion = formatTwoDigitVersion(
        startRes.serverVersion || updateStatus?.serverVersion || auth?.server.version || "0.0"
      )
      return await pollServerSelfUpdate({
        cleanTarget,
        initialImage: startRes.image || startRes.progress?.image || "",
        initialBootId: startRes.bootId || updateStatus?.bootId || null,
        beforeVersion,
        toastId: tid,
      })
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      setServerSelfUpdateProgress({
        status: "error",
        phase: "error",
        targetTag: cleanTarget,
        image: "",
        percent: 0,
        message: msg,
        error: msg,
      })
      toast.error(msg, { id: tid })
      return { ok: false, error: msg }
    }
  }

  // Notify the user unmistakably whenever an auto-update (or manual update) finishes installing in-place
  useEffect(() => {
    if (!clientUpdateProgress || clientUpdateProgress.status !== "ready_to_relaunch") return
    const ver = formatTwoDigitVersion(clientUpdateProgress.version || runtimeClientVersion)
    if (relaunchToastShownRef.current === ver) return
    relaunchToastShownRef.current = ver
    toast.success(
      lang === "en"
        ? `Lessgravity v${ver} is installed — restart required`
        : `Установлена новая версия v${ver} — перезапустите приложение`,
      {
        id: "lg:client-ready-relaunch",
        description:
          lang === "en"
            ? "Click «Restart now» in the top bar to switch to the new version."
            : "Нажмите «Перезапустить сейчас» в верхней панели, чтобы применить обновление.",
        durationMs: 30_000,
      }
    )
  }, [clientUpdateProgress, runtimeClientVersion, lang])

  // "Always auto-update" policy: automatically install ANY newer client (and server if admin enabled) even when compatible!
  useEffect(() => {
    if (!updateStatus || !activeProfile || !auth) return
    let cancelled = false
    const runAlwaysAutoUpdate = async () => {
      const cfg = window.lessgravityDesktop
        ? await window.lessgravityDesktop.updaterGetConfig().catch(() => null)
        : null
      const storedPolicy = localStorage.getItem("lg:clientAutoUpdatePolicy")
      const clientPolicy =
        cfg?.clientAutoUpdatePolicy ||
        (storedPolicy === "always" || storedPolicy === "incompatible_only" || storedPolicy === "manual"
          ? storedPolicy
          : "incompatible_only")

      if (
        !cancelled &&
        window.lessgravityDesktop &&
        !cfg?.isLocalDevBuild &&
        clientPolicy === "always" &&
        updateStatus.clientUpdateAvailable &&
        updateStatus.latestDesktop?.version
      ) {
        const targetVer = formatTwoDigitVersion(updateStatus.latestDesktop.version)
        const key = `client:${runtimeClientVersion}->${targetVer}`
        const curProg = await window.lessgravityDesktop.updaterGetProgress?.().catch(() => null)
        const busyOrDone = Boolean(
          curProg &&
            ["checking", "downloading", "installing", "ready_to_relaunch", "opened_installer"].includes(
              curProg.status
            )
        )
        if (alwaysClientUpdateRef.current !== key && !busyOrDone) {
          alwaysClientUpdateRef.current = key
          await window.lessgravityDesktop.updaterDownloadClient(targetVer).catch(() => null)
        }
      }

      if (
        !cancelled &&
        auth.user.role === "admin" &&
        updateStatus.serverAutoUpdatePolicy === "always" &&
        updateStatus.serverUpdateAvailable &&
        updateStatus.latestEngine?.version &&
        !serverSelfPollActiveRef.current
      ) {
        const targetSrv = formatTwoDigitVersion(updateStatus.latestEngine.version)
        const key = `server:${updateStatus.serverVersion}->${targetSrv}`
        if (alwaysServerUpdateRef.current !== key) {
          alwaysServerUpdateRef.current = key
          if (updateStatus.selfUpdateSupported) {
            await triggerServerSelfUpdate(targetSrv)
          }
        }
      }
    }
    runAlwaysAutoUpdate().catch(() => {})
    return () => {
      cancelled = true
    }
  }, [updateStatus, activeProfile, auth, runtimeClientVersion])

  // Check compatibility automatically and sync to latest common version when auto-update is enabled
  useEffect(() => {
    if (!updateStatus || updateStatus.compatible || !activeProfile || !auth) return
    const key = `${runtimeClientVersion}->${updateStatus.serverVersion}->${updateStatus.recommendedCommonVersion || "none"}`
    if (autoUpdateTriggeredRef.current === key) return
    autoUpdateTriggeredRef.current = key

    toast.warning(
      L(
        `Несовместимые версии: клиент v${runtimeClientVersion} ↔ сервер v${updateStatus.serverVersion}`,
        `Incompatible versions: client v${runtimeClientVersion} ↔ server v${updateStatus.serverVersion}`
      ),
      {
        id: "lg:version-mismatch",
        description: updateStatus.recommendedCommonVersion
          ? L(
              `Рекомендуется обновиться до общей версии v${updateStatus.recommendedCommonVersion}`,
              `Recommended to update to common version v${updateStatus.recommendedCommonVersion}`
            )
          : L(
              "Обновите клиент и/или сервер до совместимой версии.",
              "Update client and/or server to a compatible version."
            ),
        durationMs: 9000,
      }
    )

    let cancelled = false
    const runAutoSync = async () => {
      const cfg = window.lessgravityDesktop
        ? await window.lessgravityDesktop.updaterGetConfig().catch(() => null)
        : null
      const clientAutoOn = cfg
        ? cfg.clientAutoUpdateEnabled
        : localStorage.getItem("lg:clientAutoUpdate") !== "0"

      // Only force-update the side whose MAJOR version actually differs from the recommended common release!
      const clientNeedsSync = Boolean(
        updateStatus.requiresSyncUpdate &&
          updateStatus.recommendedClientVersion &&
          !areVersionsCompatible(runtimeClientVersion, updateStatus.recommendedClientVersion)
      )
      const serverNeedsSync = Boolean(
        updateStatus.requiresSyncUpdate &&
          updateStatus.recommendedServerVersion &&
          !areVersionsCompatible(updateStatus.serverVersion, updateStatus.recommendedServerVersion)
      )

      const curClientProg = window.lessgravityDesktop
        ? await window.lessgravityDesktop.updaterGetProgress?.().catch(() => null)
        : null
      const clientAlreadyWorking = Boolean(
        curClientProg &&
          ["checking", "downloading", "installing", "ready_to_relaunch", "opened_installer"].includes(
            curClientProg.status
          )
      )

      if (
        !cancelled &&
        window.lessgravityDesktop &&
        !cfg?.isLocalDevBuild &&
        clientAutoOn &&
        clientNeedsSync &&
        !clientAlreadyWorking &&
        updateStatus.recommendedClientVersion
      ) {
        const targetVer = formatTwoDigitVersion(updateStatus.recommendedClientVersion)
        const tid = toast.loading(
          L(
            `Автообновление клиента до совместимой v${targetVer}...`,
            `Auto-updating client to compatible v${targetVer}...`
          ),
          { id: "lg:client-update" }
        )
        const dl = await window.lessgravityDesktop
          .updaterDownloadClient(targetVer)
          .catch(() => ({
            ok: false,
            error: L("Ошибка загрузки", "Download failed"),
            version: targetVer,
            readyToRelaunch: false,
          }))
        if (dl.ok) {
          toast.success(
            dl.readyToRelaunch
              ? L(
                  `Клиент v${dl.version} установлен — нажмите «Перезапустить»`,
                  `Client v${dl.version} installed — click Restart`
                )
              : L(`Установщик v${dl.version} подготовлен`, `Installer v${dl.version} ready`),
            { id: tid }
          )
        } else {
          toast.error(dl.error || L("Не удалось автоматически скачать клиент", "Failed to auto-download client"), {
            id: tid,
          })
        }
      }

      const isLocalUrl = /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?(\/|$)/i.test(activeProfile.url || "")
      const isLocalTarget = Boolean(
        activeProfile.isLocalDocker || auth.server.isLocalDeploy || isLocalUrl
      )
      const canAdminServer = auth.user.role === "admin"
      const curDockerProg = await window.lessgravityDesktop
        ?.dockerGetUpdateProgress?.()
        .catch(() => null)
      const dockerAlreadyWorking = Boolean(
        serverSelfPollActiveRef.current ||
          (curDockerProg &&
            ["pulling", "building", "recreating", "waiting_health"].includes(curDockerProg.status))
      )

      if (
        !cancelled &&
        canAdminServer &&
        updateStatus.serverAutoUpdateEnabled &&
        serverNeedsSync &&
        !dockerAlreadyWorking &&
        updateStatus.recommendedServerVersion
      ) {
        const targetSrv = formatTwoDigitVersion(updateStatus.recommendedServerVersion)
        if (updateStatus.selfUpdateSupported) {
          await triggerServerSelfUpdate(targetSrv)
        } else if (isLocalTarget && window.lessgravityDesktop?.dockerUpdateVersion) {
          const tid = toast.loading(
            L(
              `Автообновление локального Docker-сервера до v${targetSrv}...`,
              `Auto-updating local Docker server to v${targetSrv}...`
            ),
            { id: "lg:docker-update" }
          )
          const res = await window.lessgravityDesktop
            .dockerUpdateVersion(targetSrv)
            .catch(() => ({
              ok: false,
              error: L("Ошибка обновления Docker", "Docker update failed"),
              image: targetSrv,
              logs: "",
            }))
          if (res.ok) {
            toast.success(
              L(`Docker-сервер обновлён до v${targetSrv}`, `Docker server updated to v${targetSrv}`),
              { id: tid }
            )
            refreshUpdateStatus(true).catch(() => {})
          } else {
            toast.error(
              res.error || L("Не удалось обновить локальный Docker-сервер", "Failed to update local Docker server"),
              { id: tid }
            )
          }
        }
      }
    }

    runAutoSync().catch(() => {})
    return () => {
      cancelled = true
    }
  }, [updateStatus, activeProfile, auth, runtimeClientVersion])

  async function handleSyncMismatchNow() {
    if (!updateStatus) return
    setSyncingMismatch(true)
    const clientNeedsSync = Boolean(
      updateStatus.recommendedClientVersion &&
        !areVersionsCompatible(runtimeClientVersion, updateStatus.recommendedClientVersion)
    )
    const serverNeedsSync = Boolean(
      updateStatus.recommendedServerVersion &&
        !areVersionsCompatible(updateStatus.serverVersion, updateStatus.recommendedServerVersion)
    )
    try {
      if (clientNeedsSync && updateStatus.recommendedClientVersion) {
        const targetVer = formatTwoDigitVersion(updateStatus.recommendedClientVersion)
        if (window.lessgravityDesktop?.updaterDownloadClient) {
          const tid = toast.loading(
            L(`Загрузка клиента v${targetVer}...`, `Downloading client v${targetVer}...`),
            { id: "lg:client-update" }
          )
          const res = await window.lessgravityDesktop.updaterDownloadClient(targetVer)
          if (res.ok) {
            toast.success(
              res.readyToRelaunch
                ? L(
                    `Клиент v${res.version} установлен — нажмите «Перезапустить»`,
                    `Client v${res.version} installed — click Restart`
                  )
                : L(`Установщик клиента v${res.version} готов`, `Client installer v${res.version} ready`),
              { id: tid }
            )
          } else {
            toast.error(res.error || L("Не удалось скачать клиент", "Failed to download client"), { id: tid })
          }
        } else {
          window.open(
            `https://github.com/lesgravity/Lessgravity/releases/tag/v${targetVer}`,
            "_blank",
            "noopener"
          )
        }
      }
      if (serverNeedsSync && updateStatus.recommendedServerVersion && auth?.user.role === "admin") {
        const targetSrv = formatTwoDigitVersion(updateStatus.recommendedServerVersion)
        const isLocalUrl = /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?(\/|$)/i.test(activeProfile?.url || "")
        if (updateStatus.selfUpdateSupported) {
          await triggerServerSelfUpdate(targetSrv)
        } else if (
          (activeProfile?.isLocalDocker || auth?.server.isLocalDeploy || isLocalUrl) &&
          window.lessgravityDesktop?.dockerUpdateVersion
        ) {
          const tid = toast.loading(
            L(
              `Обновление локального Docker до v${targetSrv}...`,
              `Updating local Docker to v${targetSrv}...`
            ),
            { id: "lg:docker-update" }
          )
          const res = await window.lessgravityDesktop.dockerUpdateVersion(targetSrv)
          if (res.ok) {
            toast.success(L(`Сервер обновлён до v${targetSrv}`, `Server updated to v${targetSrv}`), {
              id: tid,
            })
            await refreshUpdateStatus(true)
          } else {
            toast.error(res.error || L("Ошибка обновления Docker", "Docker update failed"), { id: tid })
          }
        } else {
          setSettingsState({ open: true, section: "updates" })
        }
      }
      if (!clientNeedsSync && !serverNeedsSync) {
        await refreshUpdateStatus(true)
      }
    } finally {
      setSyncingMismatch(false)
    }
  }

  // Seed AccountQuotaTracker & ProxyHealthTracker baselines on connect (prevents false alerts on initial boot)
  const authedUserId = auth?.user?.id || null
  useEffect(() => {
    if (!client || !authedUserId) {
      accountTrackerRef.current.reset()
      proxyTrackerRef.current.reset()
      prevPcOnlineRef.current = null
      return
    }
    let cancelled = false
    accountTrackerRef.current.reset()
    proxyTrackerRef.current.reset()
    client
      .get<{ accounts?: unknown[] }>("/api/accounts")
      .then((res) => {
        if (!cancelled && Array.isArray(res?.accounts)) {
          accountTrackerRef.current.seed(res.accounts)
        }
      })
      .catch(() => {})
    client
      .get<{ proxies?: unknown[] }>("/api/proxies")
      .then((res) => {
        if (!cancelled && Array.isArray(res?.proxies)) {
          proxyTrackerRef.current.seed(res.proxies)
        }
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [client, authedUserId])

  // Notify once per newly detected app or server update release
  useEffect(() => {
    if (!updateStatus) return
    const np = notifPrefsRef.current
    if (updateStatus.clientUpdateAvailable && updateStatus.latestDesktop?.version) {
      const targetVer = formatTwoDigitVersion(updateStatus.latestDesktop.version)
      const key = `client_avail:${targetVer}`
      if (!notifiedUpdateKeysRef.current.has(key)) {
        notifiedUpdateKeysRef.current.add(key)
        emitAppNotification({
          eventKey: "appAndServerUpdates",
          category: "system",
          kind: "info",
          id: `lg:upd:${key}`,
          title: L(
            `Доступно обновление Lessgravity v${targetVer}`,
            `Lessgravity v${targetVer} update available`
          ),
          description: L(
            `Текущая версия клиента: v${runtimeClientVersion}`,
            `Current client version: v${runtimeClientVersion}`
          ),
          navTarget: { tab: "workspace", settingsSection: "app" },
          prefs: np,
          soundEnabled: soundEnabledRef.current,
          onNavigate: (t) => navigateFromNotificationRef.current(t),
        })
      }
    }
    if (updateStatus.serverUpdateAvailable && updateStatus.latestEngine?.version) {
      const targetSrv = formatTwoDigitVersion(updateStatus.latestEngine.version)
      const key = `server_avail:${targetSrv}`
      if (!notifiedUpdateKeysRef.current.has(key)) {
        notifiedUpdateKeysRef.current.add(key)
        emitAppNotification({
          eventKey: "appAndServerUpdates",
          category: "system",
          kind: "info",
          id: `lg:upd:${key}`,
          title: L(
            `Доступно обновление сервера v${targetSrv}`,
            `Server update v${targetSrv} available`
          ),
          description: L(
            `Текущая версия сервера: v${formatTwoDigitVersion(updateStatus.serverVersion)}`,
            `Current server version: v${formatTwoDigitVersion(updateStatus.serverVersion)}`
          ),
          navTarget: { tab: "workspace", settingsSection: "app" },
          prefs: np,
          soundEnabled: soundEnabledRef.current,
          onNavigate: (t) => navigateFromNotificationRef.current(t),
        })
      }
    }
  }, [updateStatus, runtimeClientVersion, lang])

  // Global server-event notifications (accounts & quotas, sessions, subagents, PC bridge, Git, proxies, gateway, plugins, harnesses)
  useEffect(() => {
    if (!client) return
    return client.subscribeEvents((event) => {
      const p = event.payload || {}
      const np = notifPrefsRef.current
      const soundOn = soundEnabledRef.current
      const onNav = (target: NotificationNavTarget) => navigateFromNotificationRef.current(target)

      if (event.type === "account.updated") {
        const action = String(p.action || "updated")
        if (action === "deleted" && p.accountId) {
          const delDiff = accountTrackerRef.current.observeDeleted(String(p.accountId))
          if (delDiff && delDiff.type === "account_deleted") {
            emitAppNotification({
              eventKey: "accountAddedOrRemoved",
              category: "accounts",
              kind: "info",
              title: L("Аккаунт удалён", "Account removed"),
              description: `${delDiff.label} (${delDiff.provider.toUpperCase()})`,
              navTarget: { tab: "accounts" },
              prefs: np,
              soundEnabled: soundOn,
              onNavigate: onNav,
            })
          }
          return
        }

        if (!p.account) return
        const diffs = accountTrackerRef.current.observe(p.account, action, {
          quotaLowThresholdPct: np.quotaLowThresholdPct,
          quotaDeltaPct: np.quotaDeltaPct,
          balanceLowThresholdUsd: np.balanceLowThresholdUsd,
          modelId: typeof p.modelId === "string" ? p.modelId : undefined,
        })

        for (const diff of diffs) {
          if (diff.type === "account_created") {
            emitAppNotification({
              eventKey: "accountAddedOrRemoved",
              category: "accounts",
              kind: "success",
              title: L("Добавлен новый аккаунт", "New account added"),
              description: `${diff.account.label} (${diff.account.provider.toUpperCase()})`,
              navTarget: { tab: "accounts" },
              prefs: np,
              soundEnabled: soundOn,
              onNavigate: onNav,
            })
          } else if (diff.type === "quota_restored") {
            const resetTxt = formatResetCountdown(diff.resetAt)
            emitAppNotification({
              eventKey: "accountQuotaRestored",
              category: "accounts",
              kind: "success",
              id: `quota_restored:${diff.account.id}:${diff.windowKey}`,
              title: L(
                `Лимиты восстановились · ${diff.account.label}`,
                `Quota restored · ${diff.account.label}`
              ),
              description: [
                `${diff.account.provider.toUpperCase()} · ${diff.windowLabel}: ${diff.beforePct}% → ${diff.afterPct}%`,
                resetTxt,
              ]
                .filter(Boolean)
                .join(" · "),
              durationMs: 7500,
              navTarget: { tab: "dashboard" },
              prefs: np,
              soundEnabled: soundOn,
              onNavigate: onNav,
            })
          } else if (diff.type === "quota_depleted") {
            const resetTxt = formatResetCountdown(diff.resetAt)
            emitAppNotification({
              eventKey: "accountQuotaDepleted",
              category: "accounts",
              kind: "warning",
              id: `quota_depleted:${diff.account.id}:${diff.windowKey}`,
              throttleMs: 30_000,
              title: L(
                `Квота исчерпана · ${diff.account.label}`,
                `Quota exhausted · ${diff.account.label}`
              ),
              description: [
                `${diff.account.provider.toUpperCase()} · ${diff.windowLabel}: ${diff.beforePct}% → 0%`,
                resetTxt,
              ]
                .filter(Boolean)
                .join(" · "),
              durationMs: 7500,
              navTarget: { tab: "dashboard" },
              prefs: np,
              soundEnabled: soundOn,
              onNavigate: onNav,
            })
          } else if (diff.type === "quota_low") {
            const resetTxt = formatResetCountdown(diff.resetAt)
            emitAppNotification({
              eventKey: "accountQuotaLow",
              category: "accounts",
              kind: "warning",
              id: `quota_low:${diff.account.id}:${diff.windowKey}`,
              title: L(
                `Низкая квота (${diff.pct}%) · ${diff.account.label}`,
                `Low quota (${diff.pct}%) · ${diff.account.label}`
              ),
              description: [
                `${diff.account.provider.toUpperCase()} · ${diff.windowLabel} (≤${np.quotaLowThresholdPct}%)`,
                resetTxt,
              ]
                .filter(Boolean)
                .join(" · "),
              durationMs: 7000,
              navTarget: { tab: "dashboard" },
              prefs: np,
              soundEnabled: soundOn,
              onNavigate: onNav,
            })
          } else if (diff.type === "quota_changed") {
            const sign = diff.deltaPct > 0 ? `+${diff.deltaPct}%` : `${diff.deltaPct}%`
            emitAppNotification({
              eventKey: "accountQuotaChanged",
              category: "accounts",
              kind: diff.deltaPct > 0 ? "success" : "info",
              id: `quota_chg:${diff.account.id}:${diff.windowKey}`,
              throttleMs: 30_000,
              title: L(
                `Квота изменилась (${sign}) · ${diff.account.label}`,
                `Quota changed (${sign}) · ${diff.account.label}`
              ),
              description: `${diff.account.provider.toUpperCase()} · ${diff.windowLabel}: ${diff.beforePct}% → ${diff.afterPct}%`,
              navTarget: { tab: "dashboard" },
              prefs: np,
              soundEnabled: soundOn,
              onNavigate: onNav,
            })
          } else if (diff.type === "health_changed") {
            const okNow = diff.toStatus === "healthy"
            const errSuffix = !okNow && diff.account.lastError ? ` · ${diff.account.lastError.slice(0, 120)}` : ""
            emitAppNotification({
              eventKey: "accountHealthChanged",
              category: "accounts",
              kind: okNow ? "success" : diff.toStatus === "rate_limited" ? "warning" : "error",
              id: `acc_health:${diff.account.id}:${diff.toStatus}`,
              throttleMs: 15_000,
              title: L(
                `Статус аккаунта · ${diff.account.label}`,
                `Account health · ${diff.account.label}`
              ),
              description: `${diff.account.provider.toUpperCase()}: ${formatHealthLabel(diff.fromStatus)} → ${formatHealthLabel(diff.toStatus)}${errSuffix}`,
              durationMs: 7500,
              navTarget: { tab: "accounts" },
              prefs: np,
              soundEnabled: soundOn,
              onNavigate: onNav,
            })
          } else if (diff.type === "balance_changed") {
            const lowTitle = diff.crossedLowThreshold
              ? L(
                  `Низкий баланс (${diff.afterBalance} ${diff.currency}) · ${diff.account.label}`,
                  `Low balance (${diff.afterBalance} ${diff.currency}) · ${diff.account.label}`
                )
              : L(
                  `Баланс обновлён · ${diff.account.label}`,
                  `Balance updated · ${diff.account.label}`
                )
            emitAppNotification({
              eventKey: "accountBalanceChanged",
              category: "accounts",
              kind: diff.crossedLowThreshold ? "warning" : diff.delta > 0 ? "success" : "info",
              id: `acc_bal:${diff.account.id}`,
              throttleMs: diff.crossedLowThreshold ? 0 : 45_000,
              title: lowTitle,
              description: `${diff.account.provider.toUpperCase()}: ${diff.beforeBalance} → ${diff.afterBalance} ${diff.currency}`,
              navTarget: { tab: "accounts" },
              prefs: np,
              soundEnabled: soundOn,
              onNavigate: onNav,
            })
          } else if (diff.type === "model_unavailable") {
            emitAppNotification({
              eventKey: "accountHealthChanged",
              category: "accounts",
              kind: "warning",
              id: `acc_model_unavail:${diff.account.id}:${diff.modelId}`,
              throttleMs: 60_000,
              title: L(
                `Модель недоступна · ${diff.account.label}`,
                `Model unavailable · ${diff.account.label}`
              ),
              description: `${diff.account.provider.toUpperCase()} · ${diff.modelId}`,
              navTarget: { tab: "accounts" },
              prefs: np,
              soundEnabled: soundOn,
              onNavigate: onNav,
            })
          }
        }
      } else if (event.type === "session.status") {
        const st = String(p.status || "")
        const reason = String(p.reason || "")
        const title =
          typeof p.sessionTitle === "string" && p.sessionTitle.trim() ? p.sessionTitle.trim() : ""
        if (st === "idle" && reason === "completed") {
          const durMs = typeof p.durationMs === "number" ? p.durationMs : 0
          const durText = durMs >= 1000 ? `${(durMs / 1000).toFixed(1)}${lang === "en" ? "s" : "с"}` : ""
          const desc = [title, durText].filter(Boolean).join(" · ")
          emitAppNotification({
            eventKey: "sessionCompleted",
            category: "sessions",
            kind: "success",
            id: event.sessionId ? `agent_done:${event.sessionId}` : undefined,
            title: L("Агент завершил работу", "Agent finished"),
            description: desc || undefined,
            navTarget: event.sessionId
              ? { tab: "workspace", sessionId: event.sessionId }
              : { tab: "workspace" },
            prefs: np,
            soundEnabled: soundOn,
            onNavigate: onNav,
          })
        } else if (st === "error") {
          const errMsg =
            typeof p.error === "string" ? p.error : L("Агент завершился с ошибкой", "Agent failed with an error")
          emitAppNotification({
            eventKey: "sessionError",
            category: "sessions",
            kind: "error",
            title: title ? L(`Ошибка агента · ${title}`, `Agent error · ${title}`) : L("Ошибка агента", "Agent error"),
            description: errMsg,
            navTarget: event.sessionId
              ? { tab: "workspace", sessionId: event.sessionId }
              : { tab: "workspace" },
            prefs: np,
            soundEnabled: soundOn,
            onNavigate: onNav,
          })
        }
      } else if (event.type === "session.question") {
        const q = (p.question || {}) as {
          id?: string
          title?: string
          questions?: Array<{ question?: string }>
        }
        const promptText = q.questions?.[0]?.question || q.title || ""
        emitAppNotification({
          eventKey: "sessionQuestion",
          category: "sessions",
          kind: "warning",
          id: q.id ? `question:${q.id}` : undefined,
          title: L("Агент ждёт вашего ответа", "Agent is waiting for your answer"),
          description: promptText ? promptText.slice(0, 180) : undefined,
          durationMs: 8000,
          navTarget: event.sessionId
            ? { tab: "workspace", sessionId: event.sessionId }
            : { tab: "workspace" },
          prefs: np,
          soundEnabled: soundOn,
          onNavigate: onNav,
        })
      } else if (event.type === "session.plan") {
        const plan = (p.plan || {}) as {
          title?: string
          steps?: Array<{ status?: string }>
        }
        const steps = Array.isArray(plan.steps) ? plan.steps : []
        if (steps.length > 0 && steps.every((s) => s.status === "done")) {
          const fp = `${event.sessionId || ""}:${plan.title || ""}:${steps.length}`
          if (!notifiedCompletedPlansRef.current.has(fp)) {
            notifiedCompletedPlansRef.current.add(fp)
            if (notifiedCompletedPlansRef.current.size > 200) {
              notifiedCompletedPlansRef.current.clear()
            }
            emitAppNotification({
              eventKey: "sessionPlanCompleted",
              category: "sessions",
              kind: "success",
              id: `plan_done:${event.sessionId || "global"}`,
              title: L("План выполнения завершён", "Execution plan completed"),
              description: plan.title
                ? `${plan.title} (${steps.length}/${steps.length})`
                : `${steps.length}/${steps.length}`,
              navTarget: event.sessionId
                ? { tab: "workspace", sessionId: event.sessionId }
                : { tab: "workspace" },
              prefs: np,
              soundEnabled: soundOn,
              onNavigate: onNav,
            })
          }
        }
      } else if (event.type === "session.updated" && p.action === "context_compacted") {
        const ctx = (p.context || {}) as { fillPct?: number; coveredMessages?: number }
        const sess = (p.session || {}) as { title?: string }
        const fillStr = typeof ctx.fillPct === "number" ? `${Math.round(ctx.fillPct * 100)}%` : ""
        emitAppNotification({
          eventKey: "sessionContextCompacted",
          category: "sessions",
          kind: "info",
          id: `compact:${event.sessionId || "global"}`,
          title: L("Контекст диалога сжат", "Conversation context compacted"),
          description:
            [sess.title, fillStr ? `${L("Заполнение", "Fill")}: ${fillStr}` : ""]
              .filter(Boolean)
              .join(" · ") || undefined,
          navTarget: event.sessionId
            ? { tab: "workspace", sessionId: event.sessionId }
            : { tab: "workspace" },
          prefs: np,
          soundEnabled: soundOn,
          onNavigate: onNav,
        })
      } else if (event.type === "session.subagent") {
        const status = String(p.status || "")
        if (status === "completed" || status === "error") {
          const name = String(p.role || p.agent || "Subagent")
          const durMs = typeof p.durationMs === "number" ? p.durationMs : 0
          const durStr = durMs >= 1000 ? `${(durMs / 1000).toFixed(1)}${lang === "en" ? "s" : "с"}` : ""
          emitAppNotification({
            eventKey: "sessionSubagent",
            category: "sessions",
            kind: status === "error" ? "error" : "success",
            id: p.subagentId ? `sub:${String(p.subagentId)}` : undefined,
            title:
              status === "error"
                ? L(`Ошибка сабагента · ${name}`, `Subagent failed · ${name}`)
                : L(`Сабагент завершил работу · ${name}`, `Subagent finished · ${name}`),
            description:
              status === "error"
                ? typeof p.error === "string"
                  ? p.error.slice(0, 160)
                  : undefined
                : [typeof p.model === "string" ? p.model : "", durStr].filter(Boolean).join(" · ") ||
                  undefined,
            navTarget: event.sessionId
              ? { tab: "workspace", sessionId: event.sessionId }
              : { tab: "workspace" },
            prefs: np,
            soundEnabled: soundOn,
            onNavigate: onNav,
          })
        }
      } else if (event.type === "session.terminal") {
        const term = (p.terminal || {}) as {
          id?: string
          name?: string
          status?: string
          exitCode?: number | null
          target?: string
        }
        const action = String(p.action || term.status || "")
        if (
          (action === "exited" || action === "closed") &&
          typeof term.exitCode === "number" &&
          term.exitCode !== 0
        ) {
          emitAppNotification({
            eventKey: "sessionTerminalExited",
            category: "sessions",
            kind: "warning",
            id: term.id ? `term_err:${term.id}` : undefined,
            title: L(
              `Терминал завершился с ошибкой (${term.exitCode})`,
              `Terminal exited with error (${term.exitCode})`
            ),
            description: [term.name || term.id, term.target === "pc" ? "PC" : "Sandbox"]
              .filter(Boolean)
              .join(" · "),
            navTarget: event.sessionId
              ? { tab: "workspace", sessionId: event.sessionId }
              : { tab: "workspace" },
            prefs: np,
            soundEnabled: soundOn,
            onNavigate: onNav,
          })
        }
      } else if (event.type === "followg.synced") {
        const manual = Boolean(p.manual)
        if (manual) return
        const pcOnline = Boolean(p.pcOnline)
        if (!pcOnline) return
        const toPc = Array.isArray(p.syncedToPc) ? (p.syncedToPc as string[]) : []
        const toSb = Array.isArray(p.syncedToSandbox) ? (p.syncedToSandbox as string[]) : []
        const deleted = Array.isArray(p.deletedEverywhere) ? (p.deletedEverywhere as string[]) : []
        const totalChanged = toPc.length + toSb.length + deleted.length
        if (totalChanged > 0) {
          const id = `followg:${event.sessionId || "global"}`
          const parts: string[] = []
          if (toPc.length > 0)
            parts.push(`${L("на ПК", "to PC")}: ${toPc.length === 1 ? toPc[0] : toPc.length}`)
          if (toSb.length > 0)
            parts.push(`${L("с ПК", "from PC")}: ${toSb.length === 1 ? toSb[0] : toSb.length}`)
          if (deleted.length > 0)
            parts.push(`${L("удалено", "deleted")}: ${deleted.length === 1 ? deleted[0] : deleted.length}`)
          emitAppNotification({
            eventKey: "followgSynced",
            category: "pc",
            kind: "success",
            id,
            title: L("Файлы синхронизированы", "Files synced"),
            description: parts.join(" · "),
            navTarget: event.sessionId
              ? { tab: "workspace", sessionId: event.sessionId }
              : { tab: "workspace" },
            prefs: np,
            soundEnabled: soundOn,
            onNavigate: onNav,
          })
        }
      } else if (event.type === "session.git") {
        const action = String(p.action || "")
        const mount = typeof p.mountPath === "string" && p.mountPath !== "." ? p.mountPath : ""
        const hash = typeof p.hash === "string" ? p.hash : ""
        const labelMap: Record<string, [string, string]> = {
          commit: ["Git-коммит создан", "Git commit created"],
          push: ["Git push выполнен", "Git push completed"],
          pull: ["Git pull выполнен", "Git pull completed"],
          sync: ["Git-репозиторий синхронизирован", "Git repository synced"],
          attached: ["Git-репозиторий подключён", "Git repository attached"],
          detached: ["Git-репозиторий отключён", "Git repository detached"],
        }
        const pair = labelMap[action]
        if (pair) {
          emitAppNotification({
            eventKey: "gitEvents",
            category: "pc",
            kind: "success",
            title: L(pair[0], pair[1]),
            description: [mount, hash ? `#${hash}` : ""].filter(Boolean).join(" · ") || undefined,
            navTarget: event.sessionId
              ? { tab: "workspace", sessionId: event.sessionId }
              : { tab: "workspace" },
            prefs: np,
            soundEnabled: soundOn,
            onNavigate: onNav,
          })
        }
      } else if (event.type === "pc_bridge.status") {
        const nextOnline = Boolean(p.online)
        const nextClients = Array.isArray(p.clients) ? (p.clients as OnlinePcBridgeClient[]) : null
        setAuth((prev) => {
          if (!prev) return prev
          return {
            ...prev,
            user: nextClients ? { ...prev.user, onlinePcs: nextClients } : prev.user,
            server: { ...prev.server, pcOnline: nextOnline },
          }
        })
        const prevOnline = prevPcOnlineRef.current
        prevPcOnlineRef.current = nextOnline
        if (prevOnline !== null && prevOnline !== nextOnline) {
          const hostLabel =
            nextClients && nextClients[0]?.hostname
              ? nextClients[0].hostname
              : typeof p.hostname === "string"
                ? p.hostname
                : ""
          emitAppNotification({
            eventKey: "pcBridgeStatus",
            category: "pc",
            kind: nextOnline ? "success" : "warning",
            id: "lg:pc-bridge-online-state",
            throttleMs: 5000,
            title: nextOnline
              ? L("PC Bridge подключён", "PC Bridge online")
              : L("PC Bridge отключён", "PC Bridge offline"),
            description: hostLabel || undefined,
            navTarget: { tab: "workspace", settingsSection: "app" },
            prefs: np,
            soundEnabled: soundOn,
            onNavigate: onNav,
          })
        }
      } else if (event.type === "user.preferences.updated") {
        const updatedPrefs = p.preferences as Partial<UserAgentPreferences> | undefined
        if (updatedPrefs) {
          applySyncedUserPreferences(updatedPrefs)
        }
      } else if (event.type === "pc_approval.requested") {
        const toolName = typeof p.toolName === "string" ? p.toolName : L("действие на ПК", "PC action")
        const reason = typeof p.reason === "string" ? p.reason : toolName
        emitAppNotification({
          eventKey: "pcApprovalRequested",
          category: "pc",
          kind: "warning",
          title: L("Требуется подтверждение на ПК", "PC approval required"),
          description: reason,
          durationMs: 8000,
          bypassQuiet: true,
          navTarget: event.sessionId
            ? { tab: "workspace", sessionId: event.sessionId }
            : { tab: "workspace" },
          prefs: np,
          soundEnabled: soundOn,
          onNavigate: onNav,
        })
      } else if (event.type === "automation.triggered") {
        const trig = (p.trigger || {}) as { kind?: string; label?: string; cronExpr?: string }
        const preview = typeof p.contentPreview === "string" ? p.contentPreview : ""
        const kindTitle =
          trig.label ||
          (trig.kind === "quota_reset"
            ? L("Квота обновилась", "Quota recovered")
            : trig.kind === "cron"
              ? `Cron (${trig.cronExpr || ""})`
              : trig.kind === "pc_online"
                ? L("ПК в сети", "PC online")
                : trig.kind === "session_idle"
                  ? L("Сессия завершена", "Session idle")
                  : L("Таймер", "Timer"))
        emitAppNotification({
          eventKey: "automationTriggered",
          category: "sessions",
          kind: "info",
          title: L(`Сработала отложенная задача · ${kindTitle}`, `Scheduled task triggered · ${kindTitle}`),
          description: preview || undefined,
          durationMs: 6500,
          navTarget: event.sessionId
            ? { tab: "workspace", sessionId: event.sessionId }
            : { tab: "workspace" },
          prefs: np,
          soundEnabled: soundOn,
          onNavigate: onNav,
        })
      } else if (event.type === "proxy.updated" && p.proxy) {
        const transition = proxyTrackerRef.current.observe(
          p.proxy,
          typeof p.previousStatus === "string" ? p.previousStatus : undefined
        )
        if (transition) {
          const recovered = transition.toStatus === "healthy"
          const blocked = transition.toStatus === "blocked"
          emitAppNotification({
            eventKey: "proxyHealthChanged",
            category: "network",
            kind: recovered ? "success" : blocked ? "error" : "warning",
            id: `proxy_health:${transition.proxy.id}:${transition.toStatus}`,
            throttleMs: 20_000,
            title: recovered
              ? L(`Прокси восстановлен · ${transition.proxy.name}`, `Proxy recovered · ${transition.proxy.name}`)
              : L(`Проблема с прокси · ${transition.proxy.name}`, `Proxy alert · ${transition.proxy.name}`),
            description: `${formatHealthLabel(transition.fromStatus)} → ${formatHealthLabel(transition.toStatus)}${
              transition.proxy.lastError ? ` · ${transition.proxy.lastError.slice(0, 120)}` : ""
            }`,
            navTarget: { tab: "proxies" },
            prefs: np,
            soundEnabled: soundOn,
            onNavigate: onNav,
          })
        }
      } else if (event.type === "request.logged") {
        const statusCode = Number(p.statusCode || 0)
        if (statusCode >= 400 && (!event.userId || event.userId === auth?.user?.id)) {
          const model = String(p.resolvedModel || p.requestedModel || "")
          const acc = String(p.accountLabel || p.provider || "")
          emitAppNotification({
            eventKey: "gatewayErrors",
            category: "network",
            kind: statusCode === 429 ? "warning" : "error",
            id: `gw_err:${statusCode}:${model}`,
            throttleMs: 20_000,
            title: L(`Ошибка API-шлюза HTTP ${statusCode}`, `API Gateway error HTTP ${statusCode}`),
            description: [model, acc].filter(Boolean).join(" · ") || undefined,
            navTarget: { tab: "monitor" },
            prefs: np,
            soundEnabled: soundOn,
            onNavigate: onNav,
          })
        }
      } else if (event.type === "routes.updated") {
        const action = String(p.action || "")
        if (action === "upsert" || action === "delete") {
          emitAppNotification({
            eventKey: "routesUpdated",
            category: "network",
            kind: "info",
            title:
              action === "delete"
                ? L("Правило маршрутизации удалено", "Model routing rule deleted")
                : L("Правило маршрутизации обновлено", "Model routing rule saved"),
            navTarget: { tab: "gateway" },
            prefs: np,
            soundEnabled: soundOn,
            onNavigate: onNav,
          })
        }
      } else if (event.type === "plugins.updated") {
        const action = String(p.action || "")
        const name = typeof p.name === "string" ? p.name : typeof p.pluginId === "string" ? p.pluginId : "Plugin"
        const prev = typeof p.previousVersion === "string" ? p.previousVersion : ""
        const next = typeof p.newVersion === "string" ? p.newVersion : ""
        if (action === "auto_updated" || action === "plugin_updated") {
          emitAppNotification({
            eventKey: "pluginUpdates",
            category: "system",
            kind: "success",
            title:
              action === "auto_updated"
                ? L(`Плагин «${name}» автоматически обновлён`, `Plugin «${name}» auto-updated`)
                : L(`Плагин «${name}» обновлён`, `Plugin «${name}» updated`),
            description: prev && next ? `v${prev} → v${next}` : undefined,
            durationMs: 7000,
            navTarget: { tab: "plugins" },
            prefs: np,
            soundEnabled: soundOn,
            onNavigate: onNav,
          })
        } else if (action === "update_checked" && p.updateAvailable === true) {
          const latest = typeof p.latestVersion === "string" ? p.latestVersion : ""
          emitAppNotification({
            eventKey: "pluginUpdates",
            category: "system",
            kind: "info",
            id: `plg_upd:${String(p.pluginId || name)}:${latest}`,
            throttleMs: 60_000,
            title: L(`Доступно обновление плагина «${name}»`, `Plugin update available: «${name}»`),
            description: latest ? `v${latest}` : undefined,
            navTarget: { tab: "plugins" },
            prefs: np,
            soundEnabled: soundOn,
            onNavigate: onNav,
          })
        }
      } else if (event.type === "harnesses.updated") {
        const action = String(p.action || "")
        const hid = typeof p.harnessId === "string" ? p.harnessId : ""
        if (action === "installed" || action === "updated") {
          const ver = typeof p.version === "string" ? ` v${p.version}` : ""
          emitAppNotification({
            eventKey: "harnessUpdates",
            category: "system",
            kind: "success",
            title:
              action === "updated"
                ? L(`CLI-оболочка ${hid} обновлена`, `Harness ${hid} updated`)
                : L(`CLI-оболочка ${hid} установлена`, `Harness ${hid} installed`),
            description: ver ? ver.trim() : undefined,
            navTarget: { tab: "plugins" },
            prefs: np,
            soundEnabled: soundOn,
            onNavigate: onNav,
          })
        } else if (action === "error" && hid) {
          emitAppNotification({
            eventKey: "harnessUpdates",
            category: "system",
            kind: "error",
            title: L(`Ошибка установки оболочки ${hid}`, `Harness ${hid} error`),
            description: typeof p.error === "string" ? p.error.slice(0, 160) : undefined,
            navTarget: { tab: "plugins" },
            prefs: np,
            soundEnabled: soundOn,
            onNavigate: onNav,
          })
        } else if (action === "updates_checked" && Array.isArray(p.updatesAvailable)) {
          for (const uRaw of p.updatesAvailable as Array<{
            id?: string
            name?: string
            currentVersion?: string
            latestVersion?: string
          }>) {
            if (!uRaw?.id || !uRaw?.latestVersion) continue
            emitAppNotification({
              eventKey: "harnessUpdates",
              category: "system",
              kind: "info",
              id: `h_upd:${uRaw.id}:${uRaw.latestVersion}`,
              title: L(
                `Обновление оболочки ${uRaw.name || uRaw.id}`,
                `Harness update available: ${uRaw.name || uRaw.id}`
              ),
              description: uRaw.currentVersion
                ? `v${uRaw.currentVersion} → v${uRaw.latestVersion}`
                : `v${uRaw.latestVersion}`,
              navTarget: { tab: "plugins" },
              prefs: np,
              soundEnabled: soundOn,
              onNavigate: onNav,
            })
          }
        }
      }
    })
  }, [client, lang, auth?.user?.id])

  const dispatchWorkspaceAction = (type: string) => {
    window.dispatchEvent(new CustomEvent("lg:action", { detail: { type } }))
  }

  // Global IDE-grade keyboard shortcuts (⌘K, ⌘N, ⌘B, ⌘\, ⌘1..7, ⌘/)
  useEffect(() => {
    if (!activeProfile || !auth || !client) return
    const isAdminUser = auth.user.role === "admin"
    const canManageOwnProxies = isAdminUser || Boolean(auth.user.quotas.canManageOwnProxies)
    const orderedTabs: NavTab[] = [
      "workspace",
      "dashboard",
      "accounts",
      ...(canManageOwnProxies ? (["proxies"] as NavTab[]) : []),
      "gateway",
      "monitor",
      ...(isAdminUser ? (["admin"] as NavTab[]) : []),
    ]
    const onKeyDown = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey
      if (!mod) return
      const key = e.key.toLowerCase()
      if (key === "k") {
        e.preventDefault()
        setPaletteOpen((v) => !v)
        return
      }
      if (key === "f" && e.shiftKey) {
        e.preventDefault()
        switchTab("workspace")
        setTimeout(() => dispatchWorkspaceAction("global_search"), 0)
        return
      }
      if (key === "/") {
        e.preventDefault()
        setShortcutsOpen((v) => !v)
        return
      }
      if (key === ",") {
        e.preventDefault()
        setSettingsState((prev) => ({ open: !prev.open, section: prev.section || "app" }))
        return
      }
      if (key === "n" && !e.shiftKey) {
        e.preventDefault()
        switchTab("workspace")
        setTimeout(() => dispatchWorkspaceAction("new_session"), 0)
        return
      }
      if (key === "b" && !e.shiftKey) {
        e.preventDefault()
        if (tab === "workspace") dispatchWorkspaceAction("toggle_sessions")
        else toggleNavCollapsed(!navCollapsed)
        return
      }
      if (key === "\\") {
        e.preventDefault()
        switchTab("workspace")
        setTimeout(() => dispatchWorkspaceAction("toggle_sandbox"), 0)
        return
      }
      if (/^[1-7]$/.test(key) && !e.shiftKey && !e.altKey) {
        const idx = Number(key) - 1
        if (orderedTabs[idx]) {
          e.preventDefault()
          switchTab(orderedTabs[idx])
        }
      }
    }
    window.addEventListener("keydown", onKeyDown)
    return () => window.removeEventListener("keydown", onKeyDown)
  }, [activeProfile, auth, client, tab, navCollapsed])

  async function persistProfiles(next: ServerProfile[]) {
    profilesRef.current = next
    setProfiles(next)
    if (window.lessgravityDesktop) {
      await window.lessgravityDesktop.saveProfiles(next)
    } else {
      localStorage.setItem(PROFILES_STORAGE_KEY, JSON.stringify(next))
    }
  }

  async function handleConnected(profile: ServerProfile, authInfo: AuthMeResponse) {
    const existing = profilesRef.current.find(
      (p) => p.id === profile.id || (p.url === profile.url && p.apiKey === profile.apiKey)
    )
    const enriched: ServerProfile = {
      ...profile,
      id: existing?.id || profile.id,
      name: existing?.name || profile.name,
      username: authInfo.user.username,
      role: authInfo.user.role,
      isMasterAdmin: authInfo.user.isMasterAdmin,
    }
    localStorage.setItem(LAST_PROFILE_ID_KEY, enriched.id)
    localStorage.removeItem(MANUAL_DISCONNECT_KEY)
    setWorkspaceReady(false)
    setBootOverlayMounted(true)
    setActiveProfile(enriched)
    setAuth(authInfo)

    const deduped = [
      enriched,
      ...profilesRef.current.filter(
        (p) => p.id !== enriched.id && !(p.url === enriched.url && p.apiKey === enriched.apiKey)
      ),
    ].slice(0, 10)
    await persistProfiles(deduped)

    if (window.lessgravityDesktop) {
      const wantsBridge =
        enriched.connectPcBridge !== false &&
        Boolean(authInfo.user.quotas.canUsePcBridge) &&
        authInfo.server.allowPcBridge !== false
      const state = await window.lessgravityDesktop.pcBridgeConfigure({
        serverUrl: enriched.url,
        apiKey: enriched.apiKey,
        enabled: wantsBridge,
      })
      setPcBridgeState(state)
    }
  }

  async function handleDisconnectPcBridge(clientId?: string) {
    if (!client) return
    try {
      await client.del(
        `/api/pc-bridge/binding${clientId ? `?clientId=${encodeURIComponent(clientId)}` : ""}`
      )
      setAuth((prev) =>
        prev
          ? {
              ...prev,
              user: {
                ...prev.user,
                onlinePcs: clientId
                  ? (prev.user.onlinePcs || []).filter((c) => c.clientId !== clientId)
                  : [],
              },
            }
          : prev
      )
      if (window.lessgravityDesktop && (!clientId || clientId === pcBridgeState?.clientId)) {
        const st = await window.lessgravityDesktop.pcBridgeSetEnabled(false)
        setPcBridgeState(st)
      }
      toast.success(L("PC Bridge отключён", "PC Bridge disconnected"))
    } catch (err) {
      toast.error(err, L("Не удалось отключить ПК", "Failed to disconnect PC"))
    }
  }

  async function handleUpdateProfile(updated: ServerProfile) {
    const next = profilesRef.current.map((p) => (p.id === updated.id ? updated : p))
    await persistProfiles(next)
  }

  async function handleDisconnect() {
    localStorage.setItem(MANUAL_DISCONNECT_KEY, "1")
    client?.closeEvents()
    if (window.lessgravityDesktop) {
      await window.lessgravityDesktop.pcBridgeConfigure({ serverUrl: null, apiKey: null })
    }
    setActiveProfile(null)
    setAuth(null)
    setWorkspaceReady(false)
    setBootOverlayMounted(true)
    setTab("workspace")
    setMountedTabs({
      workspace: true,
      dashboard: false,
      accounts: false,
      proxies: false,
      gateway: false,
      monitor: false,
      plugins: false,
      admin: false,
    })
    setUpdateStatus(null)
    setSettingsState({ open: false, section: "app" })
  }

  async function handleDeleteProfile(id: string) {
    await persistProfiles(profilesRef.current.filter((p) => p.id !== id))
    toast.info(L("Сохранённый сервер удалён", "Saved server deleted"))
  }

  async function handleTogglePcBridge(enabled: boolean) {
    if (!window.lessgravityDesktop) return
    try {
      const next = await window.lessgravityDesktop.pcBridgeSetEnabled(enabled)
      setPcBridgeState(next)
      if (activeProfile) {
        const updatedProfile: ServerProfile = { ...activeProfile, connectPcBridge: enabled }
        setActiveProfile(updatedProfile)
        await handleUpdateProfile(updatedProfile)
      }
    } catch (err) {
      toast.error(err, L("Ошибка переключения PC Bridge", "Failed to toggle PC Bridge"))
    }
  }

  useEffect(() => {
    if (!activeProfile || !auth || !client) return
    if (workspaceReady) {
      const unmountTimer = setTimeout(() => setBootOverlayMounted(false), 220)
      return () => clearTimeout(unmountTimer)
    }
    const failSafeTimer = setTimeout(() => setWorkspaceReady(true), 4000)
    return () => clearTimeout(failSafeTimer)
  }, [activeProfile?.id, Boolean(auth), Boolean(client), workspaceReady])

  if (!activeProfile || !auth || !client) {
    if (booting) {
      return (
        <BootSplash
          title={
            autoConnectingName
              ? L(`Подключение к ${autoConnectingName}...`, `Connecting to ${autoConnectingName}...`)
              : "Lessgravity"
          }
          subtitle={
            autoConnectingName
              ? L("Восстанавливаем подключение к серверу...", "Restoring server connection...")
              : L("Инициализация рабочего пространства...", "Initializing workspace...")
          }
          onCancelAutoConnect={
            autoConnectingName
              ? () => {
                  localStorage.setItem(MANUAL_DISCONNECT_KEY, "1")
                  setAutoConnectingName(null)
                  setBooting(false)
                }
              : undefined
          }
        />
      )
    }
    return (
      <ConnectScreen
        profiles={profiles}
        onConnected={handleConnected}
        onUpdateProfile={handleUpdateProfile}
        onDeleteProfile={handleDeleteProfile}
      />
    )
  }

  const isElectron = Boolean(window.lessgravityDesktop)
  const isLocalEngineUrl = /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?(\/|$)/i.test(activeProfile.url)
  const isLocalDockerServer = Boolean(
    activeProfile.isLocalDocker || auth.server.isLocalDeploy || (isElectron && isLocalEngineUrl)
  )
  const isAdmin = auth.user.role === "admin"
  const canManageProxies = isAdmin || Boolean(auth.user.quotas.canManageOwnProxies)
  const canAddAccounts = isAdmin || Boolean(auth.user.quotas.canAddOwnAccounts)
  const canUsePcBridge = isAdmin || Boolean(auth.user.quotas.canUsePcBridge)
  const canManageUpdates = isElectron || isAdmin
  const effectivePcOnline = pcBridgeState ? pcBridgeState.connected : auth.server.pcOnline
  const serverVersionDisplay = formatTwoDigitVersion(updateStatus?.serverVersion || auth.server.version)
  const clientVersionDisplay = runtimeClientVersion
  const isClientUpdateBusy = Boolean(
    clientUpdateProgress &&
      ["checking", "downloading", "installing"].includes(clientUpdateProgress.status)
  )
  const isClientReadyToRelaunch = clientUpdateProgress?.status === "ready_to_relaunch"
  const isDockerUpdateBusy = Boolean(
    (dockerUpdateProgress &&
      ["pulling", "building", "recreating", "waiting_health"].includes(dockerUpdateProgress.status)) ||
      (serverSelfUpdateProgress &&
        ["pulling", "preparing", "restarting"].includes(serverSelfUpdateProgress.status))
  )
  const versionsCompatible = updateStatus
    ? updateStatus.compatible
    : areVersionsCompatible(clientVersionDisplay, serverVersionDisplay)
  const hasMinorUpdate = Boolean(
    versionsCompatible &&
      (updateStatus?.clientUpdateAvailable || updateStatus?.serverUpdateAvailable)
  )

  const navItems: Array<{ id: NavTab; label: string; icon: typeof Bot; visible?: boolean }> = [
    { id: "workspace", label: t("nav.workspace"), icon: Bot },
    { id: "dashboard", label: t("nav.dashboard"), icon: LayoutDashboard },
    { id: "accounts", label: t("nav.accounts"), icon: KeyRound },
    { id: "proxies", label: t("nav.proxies"), icon: Globe, visible: canManageProxies },
    { id: "gateway", label: t("nav.gateway"), icon: Route },
    { id: "monitor", label: t("nav.monitor"), icon: Activity },
    { id: "admin", label: t("nav.admin"), icon: Shield, visible: isAdmin },
  ]

  const isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/i.test(navigator.platform)
  const modSymbol = isMac ? "⌘" : "Ctrl+"

  const quickActionsGroup = L("Быстрые действия", "Quick Actions")
  const paletteItems: CommandPaletteItem[] = [
    {
      id: "act_global_search",
      group: quickActionsGroup,
      label: L("Глобальный поиск по всем сессиям", "Global search across all sessions"),
      shortcut: `${modSymbol}⇧F`,
      icon: <Search className="w-3.5 h-3.5" />,
      keywords: "search find grep fulltext sessions messages поиск найти сообщения чаты",
      onRun: () => {
        switchTab("workspace")
        setTimeout(() => dispatchWorkspaceAction("global_search"), 0)
      },
    },
    {
      id: "act_prompt_templates",
      group: quickActionsGroup,
      label: L("Библиотека шаблонов и slash-команд", "Prompt & slash templates library"),
      icon: <BookMarked className="w-3.5 h-3.5" />,
      keywords: "templates slash prompts library macros шаблоны промпты команды",
      onRun: () => {
        switchTab("workspace")
        setTimeout(() => dispatchWorkspaceAction("open_templates"), 0)
      },
    },
    {
      id: "act_open_git",
      group: quickActionsGroup,
      label: L("Открыть Git-инспектор сессии", "Open session Git inspector"),
      icon: <GitBranch className="w-3.5 h-3.5" />,
      keywords: "git diff commit push pull branch repo репозитории ветки коммит",
      onRun: () => {
        switchTab("workspace")
        setTimeout(() => dispatchWorkspaceAction("open_git"), 0)
      },
    },
    {
      id: "act_new_session",
      group: quickActionsGroup,
      label: L("Новая сессия агента", "New agent session"),
      shortcut: `${modSymbol}N`,
      icon: <Plus className="w-3.5 h-3.5" />,
      keywords: "new chat session create новая сессия чат",
      onRun: () => {
        switchTab("workspace")
        setTimeout(() => dispatchWorkspaceAction("new_session"), 0)
      },
    },
    {
      id: "act_new_project",
      group: quickActionsGroup,
      label: L("Новый проект с рабочей папкой", "New project with workspace folder"),
      icon: <FolderPlus className="w-3.5 h-3.5" />,
      keywords: "new project folder новый проект папка",
      onRun: () => {
        switchTab("workspace")
        setTimeout(() => dispatchWorkspaceAction("new_project"), 0)
      },
    },
    ...(isAdmin || canAddAccounts
      ? [
          {
            id: "act_refresh_all",
            group: quickActionsGroup,
            label: L("Обновить квоты и балансы всех аккаунтов", "Refresh all account quotas & balances"),
            icon: <RefreshCw className="w-3.5 h-3.5" />,
            keywords: "refresh quota balance sync обновить квоты баланс",
            onRun: () => {
              const tid = toast.loading(L("Обновление квот и балансов...", "Refreshing quotas and balances..."))
              client
                .post("/api/accounts/refresh-all")
                .then(() =>
                  toast.success(L("Квоты и балансы обновлены", "Quotas and balances updated"), { id: tid })
                )
                .catch((err) => toast.error(err, { id: tid }))
            },
          },
        ]
      : []),
    {
      id: "act_toggle_sessions",
      group: quickActionsGroup,
      label: L("Скрыть / показать панель сессий", "Toggle sessions sidebar"),
      shortcut: `${modSymbol}B`,
      icon: <PanelLeftOpen className="w-3.5 h-3.5" />,
      keywords: "sidebar sessions panel панель сессий",
      onRun: () => {
        switchTab("workspace")
        setTimeout(() => dispatchWorkspaceAction("toggle_sessions"), 0)
      },
    },
    {
      id: "act_toggle_sandbox",
      group: quickActionsGroup,
      label: L("Скрыть / показать песочницу", "Toggle sandbox inspector"),
      shortcut: `${modSymbol}\\`,
      icon: <PanelRightOpen className="w-3.5 h-3.5" />,
      keywords: "sandbox diff files песочница",
      onRun: () => {
        switchTab("workspace")
        setTimeout(() => dispatchWorkspaceAction("toggle_sandbox"), 0)
      },
    },
    {
      id: "act_export_md",
      group: quickActionsGroup,
      label: L("Экспортировать текущий диалог в Markdown (.md)", "Export current chat to Markdown (.md)"),
      icon: <Download className="w-3.5 h-3.5" />,
      keywords: "export markdown md save download экспорт чат",
      onRun: () => {
        switchTab("workspace")
        setTimeout(() => dispatchWorkspaceAction("export_markdown"), 0)
      },
    },
    {
      id: "act_export_json",
      group: quickActionsGroup,
      label: L("Экспортировать полную сессию (.lg-session.json)", "Export full session bundle (.lg-session.json)"),
      icon: <Download className="w-3.5 h-3.5" />,
      keywords: "export json bundle backup session экспорт сессия",
      onRun: () => {
        switchTab("workspace")
        setTimeout(() => dispatchWorkspaceAction("export_session_json"), 0)
      },
    },
    {
      id: "act_import_sessions",
      group: quickActionsGroup,
      label: L("Импорт сессий и проектов", "Import sessions & projects"),
      icon: <Download className="w-3.5 h-3.5" />,
      keywords: "import claude codex antigravity gemini copilot zcode opencode импорт сессии проекты",
      onRun: () => {
        switchTab("workspace")
        setTimeout(() => dispatchWorkspaceAction("open_session_import"), 50)
      },
    },
    {
      id: "act_plugins",
      group: quickActionsGroup,
      label: L("Открыть плагины и скиллы", "Open plugins & skills"),
      icon: <Puzzle className="w-3.5 h-3.5" />,
      keywords: "plugins skills claude github плагины скиллы",
      onRun: () => switchTab("plugins"),
    },
    {
      id: "act_settings",
      group: quickActionsGroup,
      label: L("Открыть настройки приложения и плагинов", "Open app & plugin settings"),
      shortcut: `${modSymbol},`,
      icon: <Settings className="w-3.5 h-3.5" />,
      keywords: "settings preferences настройки плагины",
      onRun: () => setSettingsState({ open: true, section: "app" }),
    },
    ...(canManageUpdates
      ? [
          {
            id: "act_check_updates",
            group: quickActionsGroup,
            label: L("Проверить обновления и совместимость версий", "Check updates & version compatibility"),
            icon: <ArrowUpCircle className="w-3.5 h-3.5" />,
            keywords: "update version docker client sync обновления версии",
            onRun: () => {
              if (!isElectron && isAdmin) {
                switchTab("admin")
              } else {
                setSettingsState({ open: true, section: "app" })
              }
              refreshUpdateStatus(true).catch(() => {})
            },
          },
        ]
      : []),
    {
      id: "act_notifications",
      group: quickActionsGroup,
      label: L("Открыть центр уведомлений", "Open notification center"),
      icon: <Bell className="w-3.5 h-3.5" />,
      keywords: "notifications alerts history уведомления история",
      onRun: () => setNotificationsOpen(true),
    },
    {
      id: "act_shortcuts",
      group: quickActionsGroup,
      label: L("Горячие клавиши и slash-команды", "Keyboard shortcuts & slash commands"),
      shortcut: `${modSymbol}/`,
      icon: <Keyboard className="w-3.5 h-3.5" />,
      keywords: "hotkeys shortcuts help клавиши справка",
      onRun: () => setShortcutsOpen(true),
    },
    ...navItems
      .filter((item) => item.visible !== false)
      .map((item, idx) => {
        const Icon = item.icon
        return {
          id: `nav_${item.id}`,
          group: L("Разделы", "Sections"),
          label: item.label,
          shortcut: `${modSymbol}${idx + 1}`,
          icon: <Icon className="w-3.5 h-3.5" />,
          onRun: () => switchTab(item.id),
        }
      }),
    {
      id: "act_switch_server",
      group: L("Сервер", "Server"),
      label: L("Сменить сервер", "Switch server"),
      subtitle: activeProfile.url,
      icon: <LogOut className="w-3.5 h-3.5" />,
      keywords: "disconnect server logout сервер",
      onRun: () => handleDisconnect(),
    },
  ]

  const unreadNotifCount = notificationHistory.filter((n) => !n.read).length
  const activeNavTitle =
    tab === "plugins"
      ? t("nav.plugins")
      : navItems.find((item) => item.id === tab)?.label || "Lessgravity"

  return (
    <div className="lg-h-screen w-full flex flex-col md:flex-row bg-[#09090d] text-zinc-100 overflow-hidden relative">
      {/* Mobile Top Header Bar (< 768px) — slim navigation drawer trigger + quick actions */}
      <header className="md:hidden shrink-0 lg-safe-top border-b border-white/[0.08] bg-[#0b0c12]/95 backdrop-blur-xl z-40">
        <div className="h-11 px-2.5 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              aria-label={L("Открыть меню навигации", "Open navigation menu")}
              className="w-8 h-8 rounded-xl border border-white/[0.09] bg-[#12131d] active:scale-95 flex items-center justify-center text-zinc-200 cursor-pointer shrink-0 transition"
            >
              <Menu className="w-4 h-4" />
            </button>
            <LessgravityLogo size={20} />
            <div className="min-w-0 leading-tight">
              <div className="text-[13px] font-semibold text-white truncate">{activeNavTitle}</div>
              <div className="text-[9.5px] text-zinc-500 truncate">
                {activeProfile.name} · v{serverVersionDisplay}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={() => setPaletteOpen(true)}
              aria-label={L("Команды", "Commands")}
              className="w-8 h-8 rounded-xl border border-white/[0.08] bg-[#12131d] flex items-center justify-center text-zinc-300 cursor-pointer transition"
            >
              <Search className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setNotificationsOpen((v) => !v)}
              aria-label={t("nav.notifications")}
              className="relative w-8 h-8 rounded-xl border border-white/[0.08] bg-[#12131d] flex items-center justify-center text-zinc-300 cursor-pointer transition"
            >
              <Bell className="w-3.5 h-3.5" />
              {unreadNotifCount > 0 && (
                <span className="absolute -top-1 -right-1 min-w-[15px] h-3.5 px-1 rounded-full bg-violet-500 text-[9px] font-mono font-bold text-white flex items-center justify-center shadow">
                  {Math.min(99, unreadNotifCount)}
                </span>
              )}
            </button>
            <button
              type="button"
              onClick={() => setSettingsState({ open: true, section: "app" })}
              aria-label={t("nav.settings")}
              className="relative w-8 h-8 rounded-xl border border-white/[0.08] bg-[#12131d] flex items-center justify-center text-zinc-300 cursor-pointer transition"
            >
              <Settings className="w-3.5 h-3.5" />
              {(!versionsCompatible || isClientReadyToRelaunch) && (
                <span
                  className={`absolute -top-0.5 -right-0.5 w-2 h-2 rounded-full ${
                    isClientReadyToRelaunch ? "bg-emerald-400 animate-pulse" : "bg-amber-400"
                  }`}
                />
              )}
            </button>
          </div>
        </div>
      </header>

      {/* Mobile Slide-Over Navigation Drawer (< 768px) — 100% full desktop navigation & server controls */}
      {isMobile && mobileNavOpen && (
        <div
          className="md:hidden fixed inset-0 z-[130] bg-black/75 backdrop-blur-sm flex lg-fade-in"
          onClick={() => setMobileNavOpen(false)}
        >
          <aside
            onClick={(e) => e.stopPropagation()}
            className="w-[min(84vw,304px)] h-full border-r border-white/[0.1] bg-[#0b0c12] shadow-2xl flex flex-col min-w-0 lg-sheet-left lg-safe-top lg-safe-bottom"
          >
            <div className="h-14 px-3.5 border-b border-white/[0.07] flex items-center justify-between gap-2 shrink-0">
              <div className="flex items-center gap-2.5 min-w-0">
                <LessgravityLogo size={26} />
                <div className="min-w-0">
                  <div className="text-sm font-bold tracking-tight text-white leading-none truncate">
                    Lessgravity
                  </div>
                  <div className="text-[10px] text-zinc-500 mt-0.5 truncate">{auth.server.name}</div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setMobileNavOpen(false)}
                aria-label={L("Закрыть меню", "Close menu")}
                className="p-2 rounded-xl text-zinc-400 hover:text-white hover:bg-white/[0.07] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <nav className="flex-1 overflow-y-auto p-2.5 space-y-1">
              <button
                type="button"
                onClick={() => {
                  setMobileNavOpen(false)
                  setPaletteOpen(true)
                }}
                className="w-full mb-2 flex items-center justify-between gap-2 px-3 py-2.5 rounded-xl border border-white/[0.08] bg-white/[0.03] text-xs text-zinc-300 cursor-pointer"
              >
                <span className="flex items-center gap-2 min-w-0">
                  <Search className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
                  <span className="truncate">{t("nav.commands")}</span>
                </span>
              </button>

              {navItems
                .filter((item) => item.visible !== false)
                .map((item) => {
                  const Icon = item.icon
                  const active = tab === item.id
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => switchTab(item.id)}
                      className={`w-full flex items-center gap-2.5 px-3 py-2.5 rounded-xl text-[13px] font-medium transition cursor-pointer ${
                        active
                          ? "bg-gradient-to-r from-violet-600/25 to-indigo-600/15 border border-violet-500/35 text-white shadow-sm"
                          : "text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.04] border border-transparent"
                      }`}
                    >
                      <Icon className={`w-4 h-4 shrink-0 ${active ? "text-violet-300" : "text-zinc-500"}`} />
                      <span className="truncate">{item.label}</span>
                      {item.id === "admin" && activeProfile.isLocalDocker && (
                        <span className="ml-auto text-[9px] px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-300">
                          AUTO
                        </span>
                      )}
                    </button>
                  )
                })}
            </nav>

            <div className="p-2.5 border-t border-white/[0.06] space-y-1.5 bg-[#090a10] shrink-0">
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  onClick={() => switchTab("plugins")}
                  className={`rounded-xl border px-2.5 py-2.5 text-xs font-medium flex items-center gap-1.5 transition cursor-pointer ${
                    tab === "plugins"
                      ? "border-violet-500/45 bg-violet-600/25 text-white"
                      : "border-white/[0.07] bg-[#11121b] text-zinc-300"
                  }`}
                >
                  <Puzzle className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">{t("nav.plugins")}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMobileNavOpen(false)
                    setSettingsState({ open: true, section: "app" })
                  }}
                  className="rounded-xl border border-white/[0.07] bg-[#11121b] px-2.5 py-2.5 text-xs font-medium text-zinc-300 flex items-center gap-1.5 cursor-pointer"
                >
                  <Settings className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">{t("nav.settings")}</span>
                </button>
              </div>

              <button
                type="button"
                onClick={() => {
                  setMobileNavOpen(false)
                  handleDisconnect()
                }}
                className="w-full text-left rounded-xl border border-white/[0.08] bg-[#11121b] p-2.5 space-y-1 cursor-pointer"
              >
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="flex items-center gap-1.5 text-zinc-200 font-medium truncate">
                    <Server className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                    <span className="truncate">{activeProfile.name}</span>
                  </span>
                  <span className="flex items-center gap-1 shrink-0">
                    <span className="px-1.5 py-0.5 rounded font-mono text-[9.5px] bg-emerald-500/15 text-emerald-300 border border-emerald-500/25">
                      v{serverVersionDisplay}
                    </span>
                    <LogOut className="w-3.5 h-3.5 text-zinc-400" />
                  </span>
                </div>
                <div className="flex items-center justify-between text-[10px] text-zinc-500">
                  <span className="truncate">{activeProfile.url}</span>
                  <span className="shrink-0 ml-2">@{auth.user.username}</span>
                </div>
              </button>
            </div>
          </aside>
        </div>
      )}

      {/* Desktop Left Navigation Sidebar — Collapses into a sleek 62px Icon Rail instead of disappearing! */}
      <aside
        ref={mainNavAsideRef}
        style={{ width: navCollapsed ? 62 : mainSidebar.width }}
        className="hidden md:flex shrink-0 border-r border-white/[0.07] bg-[#0b0c12] flex-col min-w-0 transition-[width] duration-200 ease-out"
      >
        <div
          className={`flex items-center border-b border-white/[0.06] electron-drag ${
            navCollapsed
              ? isElectron
                ? "pt-10 pb-2.5 flex-col gap-2 px-1.5"
                : "py-3 flex-col gap-2 px-1.5"
              : isElectron
                ? "pt-10 pb-3 px-3.5 justify-between gap-2"
                : "h-14 px-3.5 justify-between gap-2"
          }`}
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              type="button"
              onClick={() => navCollapsed && toggleNavCollapsed(false)}
              className={`shrink-0 ${navCollapsed ? "cursor-pointer electron-no-drag" : "pointer-events-none"}`}
              title={navCollapsed ? L("Развернуть меню Lessgravity", "Expand Lessgravity sidebar") : undefined}
            >
              <LessgravityLogo size={26} />
            </button>
            {!navCollapsed && (
              <div className="min-w-0">
                <div className="text-sm font-bold tracking-tight text-white leading-none truncate">
                  Lessgravity
                </div>
                <div className="text-[10px] text-zinc-500 mt-0.5 truncate">{auth.server.name}</div>
              </div>
            )}
          </div>
          <button
            type="button"
            onClick={() => toggleNavCollapsed(!navCollapsed)}
            className="p-1.5 rounded-lg text-zinc-500 hover:text-zinc-200 hover:bg-white/[0.06] transition cursor-pointer electron-no-drag shrink-0"
            title={navCollapsed ? t("sidebar.expand") : t("sidebar.collapse")}
          >
            {navCollapsed ? (
              <PanelLeftOpen className="w-3.5 h-3.5 text-violet-400" />
            ) : (
              <PanelLeftClose className="w-3.5 h-3.5" />
            )}
          </button>
        </div>

        <nav className={`flex-1 space-y-1 overflow-y-auto ${navCollapsed ? "p-1.5" : "p-2.5"}`}>
          <button
            type="button"
            onClick={() => setPaletteOpen(true)}
            title={L(`Командная палитра (${modSymbol}K)`, `Command Palette (${modSymbol}K)`)}
            className={`w-full mb-2 flex items-center rounded-xl border border-white/[0.08] bg-white/[0.03] hover:bg-white/[0.07] text-xs text-zinc-400 hover:text-zinc-100 transition cursor-pointer ${
              navCollapsed ? "justify-center px-0 py-2" : "justify-between gap-2 px-3 py-2"
            }`}
          >
            <span className="flex items-center gap-2 min-w-0">
              <Search className="w-3.5 h-3.5 text-zinc-500 shrink-0" />
              {!navCollapsed && <span className="truncate">{t("nav.commands")}</span>}
            </span>
            {!navCollapsed && (
              <kbd className="px-1.5 py-0.5 rounded bg-white/[0.05] border border-white/[0.08] text-[10px] font-mono text-zinc-500 shrink-0">
                {modSymbol}K
              </kbd>
            )}
          </button>

          {navItems
            .filter((item) => item.visible !== false)
            .map((item) => {
              const Icon = item.icon
              const active = tab === item.id
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => switchTab(item.id)}
                  title={item.label}
                  className={`w-full flex items-center rounded-xl text-xs font-medium transition cursor-pointer ${
                    navCollapsed ? "justify-center px-0 py-2.5" : "gap-2.5 px-3 py-2.5"
                  } ${
                    active
                      ? "bg-gradient-to-r from-violet-600/25 to-indigo-600/15 border border-violet-500/35 text-white shadow-sm"
                      : "text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.04] border border-transparent"
                  }`}
                >
                  <Icon className={`w-4 h-4 shrink-0 ${active ? "text-violet-300" : "text-zinc-500"}`} />
                  {!navCollapsed && (
                    <>
                      <span className="truncate">{item.label}</span>
                      {item.id === "admin" && activeProfile.isLocalDocker && (
                        <span className="ml-auto text-[9px] px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-300">
                          AUTO
                        </span>
                      )}
                    </>
                  )}
                </button>
              )
            })}
        </nav>

        {/* Bottom-left section: Plugins, Settings, Notifications, PC Bridge, Server Plate & Client Plate */}
        {navCollapsed ? (
          <div className="p-2 border-t border-white/[0.06] flex flex-col items-center gap-1.5 bg-[#090a10]">
            <button
              type="button"
              onClick={() => switchTab("plugins")}
              title={t("plugins.title")}
              className={`w-9 h-9 rounded-xl border flex items-center justify-center transition cursor-pointer ${
                tab === "plugins"
                  ? "border-violet-500/45 bg-violet-500/20 text-violet-200"
                  : "border-white/[0.08] bg-[#11121b] text-zinc-400 hover:text-zinc-100 hover:border-white/[0.16]"
              }`}
            >
              <Puzzle className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => setSettingsState({ open: true, section: "app" })}
              title={`${t("nav.settings")} (${modSymbol},)`}
              className={`relative w-9 h-9 rounded-xl border flex items-center justify-center transition cursor-pointer ${
                settingsState.open
                  ? "border-violet-500/45 bg-violet-500/20 text-violet-200"
                  : "border-white/[0.08] bg-[#11121b] text-zinc-400 hover:text-zinc-100 hover:border-white/[0.16]"
              }`}
            >
              <Settings className="w-4 h-4" />
              {!versionsCompatible && (
                <span className="absolute -top-1 -right-1 w-2.5 h-2.5 rounded-full bg-amber-400 shadow-[0_0_8px_#fbbf24]" />
              )}
            </button>
            <button
              type="button"
              onClick={() => setNotificationsOpen((v) => !v)}
              title={`${t("nav.notifications")} (${notificationHistory.length})`}
              className={`relative w-9 h-9 rounded-xl border flex items-center justify-center transition cursor-pointer ${
                notificationsOpen
                  ? "border-violet-500/45 bg-violet-500/20 text-violet-200"
                  : "border-white/[0.08] bg-[#11121b] text-zinc-400 hover:text-zinc-100 hover:border-white/[0.16]"
              }`}
            >
              <Bell className="w-4 h-4" />
              {notificationHistory.some((n) => !n.read) && (
                <span className="absolute -top-1 -right-1 min-w-[16px] h-4 px-1 rounded-full bg-violet-500 text-[9px] font-mono font-bold text-white flex items-center justify-center shadow">
                  {Math.min(99, notificationHistory.filter((n) => !n.read).length)}
                </span>
              )}
            </button>
            <button
              type="button"
              onClick={handleDisconnect}
              title={L(
                `Сервер ${activeProfile.name} · v${serverVersionDisplay} (${activeProfile.url}) — нажмите, чтобы сменить сервер`,
                `Server ${activeProfile.name} · v${serverVersionDisplay} (${activeProfile.url}) — click to switch server`
              )}
              className={`w-9 h-9 rounded-xl border bg-[#11121b] hover:border-violet-500/45 hover:bg-violet-500/15 flex flex-col items-center justify-center transition cursor-pointer ${
                versionsCompatible
                  ? "border-white/[0.08] text-emerald-400"
                  : "border-amber-500/40 text-amber-300"
              }`}
            >
              <Server className="w-3.5 h-3.5" />
              <span className="text-[8px] font-mono leading-none mt-0.5 text-zinc-400">
                v{serverVersionDisplay}
              </span>
            </button>
            <button
              type="button"
              onClick={() => setSettingsState({ open: true, section: "app" })}
              onContextMenu={(e) => {
                if (!isElectron || !canUsePcBridge) return
                e.preventDefault()
                handleTogglePcBridge(!pcBridgeState?.enabled)
              }}
              title={
                isElectron && canUsePcBridge
                  ? `${t("sidebar.desktop")} v${clientVersionDisplay} · PC Bridge ${
                      effectivePcOnline ? `Online (${pcBridgeState?.hostname || "PC"})` : "off"
                    }`
                  : isElectron
                    ? `${t("sidebar.desktop")} v${clientVersionDisplay}`
                    : `${t("sidebar.web")} v${clientVersionDisplay}`
              }
              className={`relative w-9 h-9 rounded-xl border bg-[#11121b] hover:border-violet-500/45 hover:bg-violet-500/15 flex flex-col items-center justify-center transition cursor-pointer ${
                !versionsCompatible
                  ? "border-amber-500/40 text-amber-300"
                  : effectivePcOnline && canUsePcBridge
                    ? "border-cyan-500/35 text-cyan-300"
                    : "border-white/[0.08] text-violet-300"
              }`}
            >
              <Laptop className="w-3.5 h-3.5" />
              <span className="text-[8px] font-mono leading-none mt-0.5 text-zinc-400">
                v{clientVersionDisplay}
              </span>
              {isElectron && canUsePcBridge && (
                <span
                  className={`absolute -top-1 -right-1 w-2.5 h-2.5 rounded-full border border-[#090a10] ${
                    effectivePcOnline ? "bg-emerald-400 shadow-[0_0_6px_#34d399]" : "bg-zinc-600"
                  }`}
                />
              )}
            </button>
          </div>
        ) : (
          <div className="p-2.5 border-t border-white/[0.06] space-y-1.5 bg-[#090a10]">
            {/* Plugins & Settings compact bottom-left row */}
            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                onClick={() => switchTab("plugins")}
                className={`rounded-xl border px-2.5 py-2 text-xs font-medium flex items-center gap-1.5 transition cursor-pointer ${
                  tab === "plugins"
                    ? "border-violet-500/45 bg-violet-600/25 text-white"
                    : "border-white/[0.07] bg-[#11121b] hover:border-white/[0.15] text-zinc-300 hover:text-white"
                }`}
              >
                <Puzzle
                  className={`w-3.5 h-3.5 shrink-0 ${
                    tab === "plugins" ? "text-violet-300" : "text-zinc-400"
                  }`}
                />
                <span className="truncate">{t("nav.plugins")}</span>
              </button>
              <button
                type="button"
                onClick={() => setSettingsState({ open: true, section: "app" })}
                className={`relative rounded-xl border px-2.5 py-2 text-xs font-medium flex items-center gap-1.5 transition cursor-pointer ${
                  settingsState.open
                    ? "border-violet-500/45 bg-violet-600/25 text-white"
                    : "border-white/[0.07] bg-[#11121b] hover:border-white/[0.15] text-zinc-300 hover:text-white"
                }`}
              >
                <Settings
                  className={`w-3.5 h-3.5 shrink-0 ${
                    settingsState.open ? "text-violet-300" : "text-zinc-400"
                  }`}
                />
                <span className="truncate">{t("nav.settings")}</span>
                {(!versionsCompatible || isClientReadyToRelaunch) && (
                  <span
                    className={`ml-auto w-2 h-2 rounded-full shrink-0 ${
                      isClientReadyToRelaunch ? "bg-emerald-400 animate-pulse" : "bg-amber-400"
                    }`}
                  />
                )}
              </button>
            </div>

            <button
              type="button"
              onClick={() => setNotificationsOpen((v) => !v)}
              className={`w-full rounded-xl border px-2.5 py-1.5 text-xs font-medium flex items-center justify-between gap-2 transition cursor-pointer ${
                notificationsOpen
                  ? "border-violet-500/45 bg-violet-500/18 text-white"
                  : "border-white/[0.07] bg-[#11121b] hover:border-white/[0.15] text-zinc-300 hover:text-white"
              }`}
            >
              <span className="flex items-center gap-2 min-w-0">
                <Bell className={`w-3.5 h-3.5 shrink-0 ${notificationsOpen ? "text-violet-300" : "text-zinc-400"}`} />
                <span className="truncate">{t("nav.notifications")}</span>
              </span>
              {notificationHistory.some((n) => !n.read) ? (
                <span className="px-1.5 py-0.5 rounded-full bg-violet-500 text-[10px] font-mono font-semibold text-white shrink-0">
                  {Math.min(99, notificationHistory.filter((n) => !n.read).length)}
                </span>
              ) : notificationHistory.length > 0 ? (
                <span className="px-1.5 py-0.5 rounded-md bg-white/[0.06] text-[10px] font-mono text-zinc-400 shrink-0">
                  {notificationHistory.length}
                </span>
              ) : null}
            </button>

            {/* Server Plate with 2-digit Server Version */}
            <button
              type="button"
              onClick={handleDisconnect}
              title={t("sidebar.switchServer")}
              className={`group w-full text-left rounded-xl border bg-[#11121b] hover:border-violet-500/40 hover:bg-[#151726] p-2 space-y-1 transition cursor-pointer ${
                versionsCompatible ? "border-white/[0.07]" : "border-amber-500/35"
              }`}
            >
              <div className="flex items-center justify-between gap-1.5 text-[11px]">
                <span className="flex items-center gap-1.5 text-zinc-200 font-medium truncate">
                  <Server
                    className={`w-3.5 h-3.5 shrink-0 ${
                      versionsCompatible ? "text-emerald-400" : "text-amber-400"
                    }`}
                  />
                  <span className="truncate">{activeProfile.name}</span>
                </span>
                <span className="flex items-center gap-1 shrink-0">
                  <span
                    className={`inline-flex items-center shrink-0 whitespace-nowrap leading-none px-1.5 py-0.5 rounded font-mono text-[9px] font-semibold ${
                      versionsCompatible
                        ? "bg-emerald-500/15 text-emerald-300 border border-emerald-500/25"
                        : "bg-amber-500/20 text-amber-300 border border-amber-500/35"
                    }`}
                  >
                    v{serverVersionDisplay}
                  </span>
                  <LogOut className="w-3 h-3 text-zinc-500 group-hover:text-violet-300 shrink-0 transition" />
                </span>
              </div>
              <div className="text-[10px] font-mono text-zinc-500 truncate">{activeProfile.url}</div>
              <div className="flex items-center justify-between text-[10px] pt-0.5">
                {isAdmin ? (
                  <span className="text-violet-300 font-semibold">
                    {auth.user.isMasterAdmin ? "Master Admin (.env)" : "ADMIN"}
                  </span>
                ) : (
                  <span className="text-cyan-300 font-medium truncate">@{auth.user.username}</span>
                )}
                {isAdmin && (
                  <span className="text-zinc-500 group-hover:text-zinc-300 truncate transition">
                    @{auth.user.username}
                  </span>
                )}
              </div>
            </button>

            {/* Unified Client + PC Bridge Plate — version badge locked to never truncate */}
            <div
              role="button"
              tabIndex={0}
              onClick={() => setSettingsState({ open: true, section: "app" })}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault()
                  setSettingsState({ open: true, section: "app" })
                }
              }}
              title={
                isElectron
                  ? `${t("sidebar.desktop")} v${clientVersionDisplay} · PC Bridge`
                  : `${t("sidebar.web")} v${clientVersionDisplay}`
              }
              className={`w-full text-left rounded-xl border p-2 space-y-1 transition cursor-pointer ${
                isClientReadyToRelaunch
                  ? "border-emerald-500/45 bg-emerald-500/[0.08] hover:border-emerald-400/65"
                  : !versionsCompatible
                    ? "border-amber-500/40 bg-[#11121b] hover:border-amber-400/60 hover:bg-[#151726]"
                    : effectivePcOnline
                      ? "border-cyan-500/30 bg-cyan-500/[0.08] hover:border-cyan-400/50 hover:bg-cyan-500/[0.12]"
                      : "border-white/[0.07] bg-[#11121b] hover:border-violet-500/40 hover:bg-[#151726]"
              }`}
            >
              <div className="flex items-center justify-between gap-1.5 text-[11px] min-w-0">
                <span className="flex items-center gap-1.5 min-w-0 flex-1 overflow-hidden">
                  <Laptop
                    className={`w-3.5 h-3.5 shrink-0 ${
                      isClientReadyToRelaunch
                        ? "text-emerald-400"
                        : !versionsCompatible
                          ? "text-amber-400"
                          : effectivePcOnline
                            ? "text-cyan-400"
                            : "text-violet-400"
                    }`}
                  />
                  <span className="font-medium text-zinc-100 truncate">
                    {isElectron ? t("sidebar.desktop") : t("sidebar.web")}
                  </span>
                </span>
                <span className="flex items-center gap-1 shrink-0 whitespace-nowrap">
                  <span
                    className={`inline-flex items-center shrink-0 whitespace-nowrap leading-none px-1.5 py-0.5 rounded font-mono text-[9.5px] font-semibold ${
                      isClientReadyToRelaunch
                        ? "bg-emerald-500/20 text-emerald-200 border border-emerald-500/40"
                        : !versionsCompatible
                          ? "bg-amber-500/20 text-amber-300 border border-amber-500/35"
                          : hasMinorUpdate
                            ? "bg-sky-500/15 text-sky-300 border border-sky-500/25"
                            : "bg-violet-500/15 text-violet-300 border border-violet-500/25"
                    }`}
                  >
                    v{clientVersionDisplay}
                  </span>
                  {!versionsCompatible && (
                    <AlertTriangle className="w-3 h-3 text-amber-400 shrink-0" />
                  )}
                  {isElectron && canUsePcBridge && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation()
                        handleTogglePcBridge(!pcBridgeState?.enabled)
                      }}
                      title={
                        pcBridgeState?.enabled
                          ? L("Выключить PC Bridge", "Disable PC Bridge")
                          : L("Включить PC Bridge", "Enable PC Bridge")
                      }
                      className={`shrink-0 whitespace-nowrap px-1.5 py-0.5 rounded text-[9px] font-semibold cursor-pointer transition ${
                        pcBridgeState?.enabled
                          ? "bg-cyan-500/25 hover:bg-cyan-500/35 text-cyan-200 border border-cyan-500/30"
                          : "bg-zinc-700/60 hover:bg-zinc-600/70 text-zinc-300"
                      }`}
                    >
                      {pcBridgeState?.enabled ? "ON" : "OFF"}
                    </button>
                  )}
                </span>
              </div>
              <div className="flex items-center gap-1.5 text-[10px] text-zinc-400 min-w-0">
                <span
                  className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                    effectivePcOnline && canUsePcBridge
                      ? "bg-emerald-400 shadow-[0_0_6px_#34d399]"
                      : "bg-zinc-600"
                  }`}
                />
                <span className="truncate">
                  {isElectron && canUsePcBridge
                    ? effectivePcOnline
                      ? `PC Bridge · ${pcBridgeState?.hostname || "Online"}`
                      : pcBridgeState?.lastError || t("sidebar.bridgeOff")
                    : isElectron
                      ? t("sidebar.desktop")
                      : t("sidebar.webMode")}
                </span>
              </div>
            </div>
          </div>
        )}
      </aside>

      <div className="hidden md:flex">
        <ResizeHandle
          side="right"
          panelRef={mainNavAsideRef}
          min={156}
          max={340}
          onDragRawWidth={(rawWidth, clampedWidth) => {
            if (navCollapsed) {
              if (rawWidth >= 118) {
                toggleNavCollapsed(false)
                if (mainNavAsideRef.current) {
                  mainNavAsideRef.current.style.width = `${clampedWidth}px`
                }
                return false
              }
              return true
            }
            if (rawWidth < 118) {
              toggleNavCollapsed(true)
              if (mainNavAsideRef.current) {
                mainNavAsideRef.current.style.width = "62px"
              }
              return true
            }
            return false
          }}
          onCommit={(finalWidth) => {
            if (!navCollapsed) {
              mainSidebar.setWidth(finalWidth)
            }
          }}
          onReset={() => {
            toggleNavCollapsed(false)
            mainSidebar.reset()
          }}
        />
      </div>

      {/* Main Persistent Views (stay mounted after first visit so tab switches never reset state!) */}
      <main className="flex-1 min-w-0 min-h-0 h-full overflow-hidden relative flex flex-col">
        {isClientReadyToRelaunch && clientUpdateProgress && (
          <div className="shrink-0 px-3 sm:px-4 py-2 sm:py-2.5 bg-emerald-500/15 border-b border-emerald-500/35 flex flex-wrap items-center justify-between gap-2 text-xs text-emerald-100">
            <div className="flex items-center gap-2 min-w-0">
              <ArrowUpCircle className="w-4 h-4 text-emerald-400 shrink-0 animate-bounce" />
              <span className="truncate">
                {t("app.updates.relaunchReady", {
                  version: formatTwoDigitVersion(clientUpdateProgress.version),
                })}
              </span>
            </div>
            <button
              type="button"
              onClick={() => window.lessgravityDesktop?.updaterRelaunch?.()}
              className="px-3.5 py-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-zinc-950 font-semibold text-[11px] transition cursor-pointer shrink-0 whitespace-nowrap"
            >
              {t("app.updates.relaunchBtn")} (v{formatTwoDigitVersion(clientUpdateProgress.version)})
            </button>
          </div>
        )}
        {!versionsCompatible && !updateBannerDismissed && (
          <div className="shrink-0 px-3 sm:px-4 py-2 bg-amber-500/15 border-b border-amber-500/30 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-200">
            <div className="flex items-center gap-2 min-w-0">
              <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
              <span className="truncate">
                <strong>{L("Несовместимые версии:", "Incompatible versions:")}</strong>{" "}
                {L(
                  `клиент v${clientVersionDisplay} ↔ сервер v${serverVersionDisplay}.`,
                  `client v${clientVersionDisplay} ↔ server v${serverVersionDisplay}.`
                )}
                {updateStatus?.recommendedCommonVersion
                  ? L(
                      ` Доступна общая версия v${formatTwoDigitVersion(updateStatus.recommendedCommonVersion)}.`,
                      ` Common version v${formatTwoDigitVersion(updateStatus.recommendedCommonVersion)} is available.`
                    )
                  : ""}
              </span>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              {canManageUpdates && updateStatus?.recommendedCommonVersion && (
                <button
                  type="button"
                  disabled={syncingMismatch || isClientUpdateBusy || isDockerUpdateBusy}
                  onClick={() => {
                    handleSyncMismatchNow().catch(() => {})
                  }}
                  className="px-2.5 py-1 rounded-lg bg-amber-500 hover:bg-amber-400 text-black font-semibold text-[11px] disabled:opacity-60 transition cursor-pointer"
                >
                  {isClientUpdateBusy
                    ? clientUpdateProgress?.status === "downloading" && clientUpdateProgress.percent > 0
                      ? L(
                          `Загрузка v${formatTwoDigitVersion(clientUpdateProgress.version)} (${clientUpdateProgress.percent}%)`,
                          `Downloading v${formatTwoDigitVersion(clientUpdateProgress.version)} (${clientUpdateProgress.percent}%)`
                        )
                      : clientUpdateProgress?.message || L("Установка клиента...", "Installing client...")
                    : isDockerUpdateBusy
                      ? dockerUpdateProgress?.message || L("Обновление Docker...", "Updating Docker...")
                      : syncingMismatch
                        ? L("Обновление...", "Updating...")
                        : L(
                            `Обновить до v${formatTwoDigitVersion(updateStatus.recommendedCommonVersion)}`,
                            `Update to v${formatTwoDigitVersion(updateStatus.recommendedCommonVersion)}`
                          )}
                </button>
              )}
              {canManageUpdates && (
                <button
                  type="button"
                  onClick={() => {
                    if (!isElectron && isAdmin) switchTab("admin")
                    else setSettingsState({ open: true, section: "app" })
                  }}
                  className="px-2.5 py-1 rounded-lg bg-white/[0.08] hover:bg-white/[0.14] text-amber-100 text-[11px] transition cursor-pointer"
                >
                  {L("Настройки версий", "Version settings")}
                </button>
              )}
              <button
                type="button"
                onClick={() => setUpdateBannerDismissed(true)}
                className="p-1 rounded-lg text-amber-300/70 hover:text-amber-100 cursor-pointer"
                title={L("Скрыть уведомление", "Dismiss banner")}
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}
        <div className="flex-1 min-h-0 relative overflow-hidden">
        {mountedTabs.workspace && (
          <div className={tab === "workspace" ? "h-full w-full lg-view-enter" : "hidden"}>
            <ErrorBoundary sectionName={t("nav.workspace")}>
              <WorkspaceView
                key={`${activeProfile?.id || ""}:${client.baseUrl}`}
                client={client}
                isAdmin={isAdmin}
                quotas={auth.user.quotas}
                pcBridgeState={pcBridgeState}
                serverPcOnline={effectivePcOnline}
                onlinePcs={auth.user.onlinePcs || []}
                onTogglePcBridge={handleTogglePcBridge}
                onGoToAccounts={() => switchTab("accounts")}
                onGoToPlugins={() => switchTab("plugins")}
                onOpenGitSettings={() => setSettingsState({ open: true, section: "git" })}
                onInitialReady={() => setWorkspaceReady(true)}
              />
            </ErrorBoundary>
          </div>
        )}
        <Suspense
          fallback={
            <BootSplash
              variant="panel"
              title="Lessgravity"
              subtitle={L("Загрузка раздела...", "Loading section...")}
            />
          }
        >
        {mountedTabs.dashboard && (
          <div className={tab === "dashboard" ? "h-full w-full lg-view-enter" : "hidden"}>
            <ErrorBoundary sectionName={t("nav.dashboard")}>
              <DashboardView client={client} isAdmin={isAdmin} onNavigate={(next) => switchTab(next)} />
            </ErrorBoundary>
          </div>
        )}
        {mountedTabs.accounts && (
          <div className={tab === "accounts" ? "h-full w-full lg-view-enter" : "hidden"}>
            <ErrorBoundary sectionName={t("nav.accounts")}>
              <AccountsView
                client={client}
                isAdmin={isAdmin}
                currentUserId={auth.user.id}
                quotas={auth.user.quotas}
              />
            </ErrorBoundary>
          </div>
        )}
        {mountedTabs.proxies && canManageProxies && (
          <div className={tab === "proxies" ? "h-full w-full lg-view-enter" : "hidden"}>
            <ErrorBoundary sectionName={t("nav.proxies")}>
              <ProxiesView
                client={client}
                isAdmin={isAdmin}
                canManageOwnProxies={canManageProxies}
              />
            </ErrorBoundary>
          </div>
        )}
        {mountedTabs.gateway && (
          <div className={tab === "gateway" ? "h-full w-full lg-view-enter" : "hidden"}>
            <ErrorBoundary sectionName={t("nav.gateway")}>
              <GatewayView
                client={client}
                isAdmin={isAdmin}
                currentUserId={auth.user.id}
                onGoToAccounts={() => switchTab("accounts")}
              />
            </ErrorBoundary>
          </div>
        )}
        {mountedTabs.monitor && (
          <div className={tab === "monitor" ? "h-full w-full lg-view-enter" : "hidden"}>
            <ErrorBoundary sectionName={t("nav.monitor")}>
              <MonitorView client={client} isAdmin={isAdmin} />
            </ErrorBoundary>
          </div>
        )}
        {mountedTabs.plugins && (
          <div className={tab === "plugins" ? "h-full w-full lg-view-enter" : "hidden"}>
            <ErrorBoundary sectionName={t("nav.plugins")}>
              <PluginsView
                client={client}
                isAdmin={isAdmin}
                currentUserId={auth.user.id}
                quotas={auth.user.quotas}
                onOpenPluginSettings={(pluginId) =>
                  setSettingsState({ open: true, section: `plugin:${pluginId}` })
                }
                onOpenAgentSettings={() =>
                  setSettingsState({ open: true, section: "agent" })
                }
              />
            </ErrorBoundary>
          </div>
        )}
        {mountedTabs.admin && isAdmin && (
          <div className={tab === "admin" ? "h-full w-full lg-view-enter" : "hidden"}>
            <ErrorBoundary sectionName={t("nav.admin")}>
              <AdminView
                client={client}
                auth={auth}
                isLocalDeploy={Boolean(activeProfile.isLocalDocker || auth.server.isLocalDeploy)}
                updateStatus={updateStatus}
                dockerUpdateProgress={dockerUpdateProgress}
                serverSelfUpdateProgress={serverSelfUpdateProgress}
                onTriggerServerSelfUpdate={triggerServerSelfUpdate}
                onRefreshUpdateStatus={refreshUpdateStatus}
                onNavigate={(next) => switchTab(next)}
              />
            </ErrorBoundary>
          </div>
        )}
        </Suspense>
        </div>
      </main>

      <CommandPalette
        open={paletteOpen}
        items={paletteItems}
        onClose={() => setPaletteOpen(false)}
      />
      <ShortcutsModal open={shortcutsOpen} onClose={() => setShortcutsOpen(false)} />
      <NotificationCenter
        open={notificationsOpen}
        items={notificationHistory}
        anchorLeftPx={isMobile ? 0 : navCollapsed ? 62 : mainSidebar.width}
        quietMode={notifPrefs.quietMode}
        onToggleQuietMode={() => {
          const next = saveLocalNotificationPrefs({
            ...notifPrefsRef.current,
            quietMode: !notifPrefsRef.current.quietMode,
          })
          notifPrefsRef.current = next
          setNotifPrefs(next)
          client.patch("/api/user/preferences", { notificationPrefs: next }).catch(() => {})
        }}
        onOpenSettings={() => setSettingsState({ open: true, section: "notifications" })}
        onNavigate={(target) => navigateFromNotification(target)}
        onClose={() => setNotificationsOpen(false)}
      />
      <ErrorBoundary
        sectionName={t("nav.settings")}
        overlay
        onReset={() => setSettingsState((prev) => ({ ...prev, open: false }))}
        onClose={() => setSettingsState((prev) => ({ ...prev, open: false }))}
      >
        {settingsState.open && (
          <Suspense
            fallback={
              <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center">
                <BootSplash
                  variant="panel"
                  title={t("nav.settings")}
                  subtitle={L("Загрузка параметров...", "Loading settings...")}
                />
              </div>
            }
          >
            <SettingsModal
              open={settingsState.open}
              initialSection={settingsState.section}
              client={client}
              auth={auth}
              isAdmin={isAdmin}
              isLocalDocker={isLocalDockerServer}
              pcBridgeState={pcBridgeState}
              updateStatus={updateStatus}
              runtimeClientVersion={runtimeClientVersion}
              clientUpdateProgress={clientUpdateProgress}
              dockerUpdateProgress={dockerUpdateProgress}
              serverSelfUpdateProgress={serverSelfUpdateProgress}
              onTriggerServerSelfUpdate={triggerServerSelfUpdate}
              onTogglePcBridge={handleTogglePcBridge}
              onUnbindPcBridge={handleDisconnectPcBridge}
              onOpenSessionImport={() => {
                setSettingsState({ open: true, section: "import" })
              }}
              onSessionsImported={() => {
                dispatchWorkspaceAction("refresh_sessions")
              }}
              onRefreshUpdateStatus={refreshUpdateStatus}
              onClose={() => setSettingsState((prev) => ({ ...prev, open: false }))}
            />
          </Suspense>
        )}
      </ErrorBoundary>
      {bootOverlayMounted && (
        <BootSplash
          overlay
          fading={workspaceReady}
          title={activeProfile.name || "Lessgravity"}
          subtitle={L("Загрузка проектов, сессий и истории...", "Loading projects, sessions & history...")}
        />
      )}
    </div>
  )
}
