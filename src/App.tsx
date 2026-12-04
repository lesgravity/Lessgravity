import { useEffect, useMemo, useRef, useState } from "react"
import {
  Activity,
  Bell,
  Bot,
  Download,
  FolderPlus,
  Globe,
  Keyboard,
  KeyRound,
  LayoutDashboard,
  LogOut,
  PanelLeftClose,
  PanelLeftOpen,
  PanelRightOpen,
  Plus,
  RefreshCw,
  Route,
  Search,
  Server,
  Shield,
} from "lucide-react"
import { EngineApiClient } from "./api"
import {
  subscribeNotificationHistory,
  toast,
  type NotificationHistoryItem,
} from "./toast"
import { AccountsView } from "./components/AccountsView"
import { AdminView } from "./components/AdminView"
import { CommandPalette, ShortcutsModal, type CommandPaletteItem } from "./components/CommandPalette"
import { ConnectScreen } from "./components/ConnectScreen"
import { DashboardView } from "./components/DashboardView"
import { GatewayView } from "./components/GatewayView"
import { LessgravityLogo } from "./components/Logo"
import { MonitorView } from "./components/MonitorView"
import { NotificationCenter } from "./components/NotificationCenter"
import { ProxiesView } from "./components/ProxiesView"
import { ResizeHandle, useResizableWidth } from "./components/ResizeHandle"
import { WorkspaceView } from "./components/WorkspaceView"
import type { AuthMeResponse, NavTab, PcBridgeState, ServerProfile } from "./types"

const PROFILES_STORAGE_KEY = "lessgravity:profiles:v1"
const LAST_PROFILE_ID_KEY = "lg:lastProfileId"
const MANUAL_DISCONNECT_KEY = "lg:manualDisconnect"

export function App() {
  const [profiles, setProfiles] = useState<ServerProfile[]>([])
  const profilesRef = useRef<ServerProfile[]>([])
  profilesRef.current = profiles
  const [activeProfile, setActiveProfile] = useState<ServerProfile | null>(null)
  const [auth, setAuth] = useState<AuthMeResponse | null>(null)
  const [autoConnectingName, setAutoConnectingName] = useState<string | null>(null)
  const [booting, setBooting] = useState(true)
  const [tab, setTab] = useState<NavTab>("workspace")
  // Keep every visited page mounted so switching tabs NEVER resets scroll, prompts, filters or open state!
  const [mountedTabs, setMountedTabs] = useState<Record<NavTab, boolean>>({
    workspace: true,
    dashboard: false,
    accounts: false,
    proxies: false,
    gateway: false,
    monitor: false,
    admin: false,
  })
  const switchTab = (next: NavTab) => {
    setTab(next)
    setMountedTabs((prev) => (prev[next] ? prev : { ...prev, [next]: true }))
  }
  const [pcBridgeState, setPcBridgeState] = useState<PcBridgeState | null>(null)
  const [paletteOpen, setPaletteOpen] = useState(false)
  const [shortcutsOpen, setShortcutsOpen] = useState(false)
  const [notificationsOpen, setNotificationsOpen] = useState(false)
  const [notificationHistory, setNotificationHistory] = useState<NotificationHistoryItem[]>([])

  useEffect(() => {
    return subscribeNotificationHistory(setNotificationHistory)
  }, [])
  const [navCollapsed, setNavCollapsed] = useState<boolean>(() => {
    const saved = localStorage.getItem("lg:panel:navCollapsed")
    if (saved === "true") return true
    if (saved === "false") return false
    return typeof window !== "undefined" ? window.innerWidth < 920 : false
  })
  const [autoCollapsedByWidth, setAutoCollapsedByWidth] = useState(false)
  const mainSidebar = useResizableWidth("lg:panel:mainNavWidth", 224, 156, 340)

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
    window.lessgravityDesktop.pcBridgeGetState().then(setPcBridgeState).catch(() => {})
    return window.lessgravityDesktop.onPcBridgeState((st) => setPcBridgeState(st))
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
    [activeProfile]
  )

  // Global server-event notifications (agent finished/errored, .followg file sync, PC approval)
  useEffect(() => {
    if (!client) return
    return client.subscribeEvents((event) => {
      const p = event.payload || {}

      if (event.type === "session.status") {
        const st = String(p.status || "")
        const reason = String(p.reason || "")
        const title =
          typeof p.sessionTitle === "string" && p.sessionTitle.trim() ? p.sessionTitle.trim() : ""
        if (st === "idle" && reason === "completed") {
          const durMs = typeof p.durationMs === "number" ? p.durationMs : 0
          const durText = durMs >= 1000 ? `${(durMs / 1000).toFixed(1)}с` : ""
          const desc = [title, durText].filter(Boolean).join(" · ")
          toast.success("Агент завершил работу", {
            id: event.sessionId ? `agent_done:${event.sessionId}` : undefined,
            description: desc || undefined,
          })
        } else if (st === "error") {
          const errMsg = typeof p.error === "string" ? p.error : "Агент завершился с ошибкой"
          toast.error(errMsg, title ? `Ошибка агента · ${title}` : "Ошибка агента")
        }
      } else if (event.type === "followg.synced") {
        // Manual syncs already manage their own toast in WorkspaceView; background auto-syncs only notify when files actually changed!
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
          if (toPc.length > 0) parts.push(`на ПК: ${toPc.length === 1 ? toPc[0] : toPc.length}`)
          if (toSb.length > 0) parts.push(`с ПК: ${toSb.length === 1 ? toSb[0] : toSb.length}`)
          if (deleted.length > 0)
            parts.push(`удалено: ${deleted.length === 1 ? deleted[0] : deleted.length}`)
          toast.success("Файлы синхронизированы", {
            id,
            description: parts.join(" · "),
          })
        }
      } else if (event.type === "pc_approval.requested") {
        const toolName = typeof p.toolName === "string" ? p.toolName : "действие на ПК"
        const reason = typeof p.reason === "string" ? p.reason : toolName
        toast.warning("Требуется подтверждение на ПК", {
          description: reason,
          durationMs: 7000,
        })
      }
    })
  }, [client])

  const dispatchWorkspaceAction = (type: string) => {
    window.dispatchEvent(new CustomEvent("lg:action", { detail: { type } }))
  }

  // Global IDE-grade keyboard shortcuts (⌘K, ⌘N, ⌘B, ⌘\, ⌘1..7, ⌘/)
  useEffect(() => {
    if (!activeProfile || !auth || !client) return
    const isAdminUser =
      auth.user.role === "admin" || activeProfile.isLocalDocker || auth.server.isLocalDeploy
    const orderedTabs: NavTab[] = [
      "workspace",
      "dashboard",
      "accounts",
      "proxies",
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
      if (key === "/") {
        e.preventDefault()
        setShortcutsOpen((v) => !v)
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
      const state = await window.lessgravityDesktop.pcBridgeConfigure({
        serverUrl: enriched.url,
        apiKey: enriched.apiKey,
      })
      setPcBridgeState(state)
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
    setTab("workspace")
    setMountedTabs({
      workspace: true,
      dashboard: false,
      accounts: false,
      proxies: false,
      gateway: false,
      monitor: false,
      admin: false,
    })
  }

  async function handleDeleteProfile(id: string) {
    await persistProfiles(profilesRef.current.filter((p) => p.id !== id))
    toast.info("Сохранённый сервер удалён")
  }

  async function handleTogglePcBridge(enabled: boolean) {
    if (!window.lessgravityDesktop) return
    try {
      const next = await window.lessgravityDesktop.pcBridgeSetEnabled(enabled)
      setPcBridgeState(next)
    } catch (err) {
      toast.error(err, "Ошибка переключения PC Bridge")
    }
  }

  if (!activeProfile || !auth || !client) {
    if (booting && autoConnectingName) {
      return (
        <div className="h-screen w-screen bg-[#09090d] text-zinc-100 flex flex-col items-center justify-center gap-4">
          <LessgravityLogo size={42} />
          <div className="text-center space-y-1">
            <div className="text-sm font-semibold text-white">
              Подключение к {autoConnectingName}...
            </div>
            <div className="text-xs text-zinc-500">Восстанавливаем последний сервер</div>
          </div>
          <button
            type="button"
            onClick={() => {
              localStorage.setItem(MANUAL_DISCONNECT_KEY, "1")
              setAutoConnectingName(null)
              setBooting(false)
            }}
            className="mt-1 px-3 py-1.5 rounded-xl bg-white/[0.06] hover:bg-white/[0.1] border border-white/[0.08] text-xs text-zinc-300 cursor-pointer"
          >
            Выбрать другой сервер
          </button>
        </div>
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
  const isAdmin = auth.user.role === "admin" || activeProfile.isLocalDocker || auth.server.isLocalDeploy
  const effectivePcOnline = pcBridgeState ? pcBridgeState.connected : auth.server.pcOnline

  const navItems: Array<{ id: NavTab; label: string; icon: typeof Bot; adminOnly?: boolean }> = [
    { id: "workspace", label: "Агент", icon: Bot },
    { id: "dashboard", label: "Обзор квот", icon: LayoutDashboard },
    { id: "accounts", label: "Аккаунты", icon: KeyRound },
    { id: "proxies", label: "Прокси / Обход", icon: Globe },
    { id: "gateway", label: "API Шлюз", icon: Route },
    { id: "monitor", label: "Мониторинг", icon: Activity },
    { id: "admin", label: "Админка", icon: Shield, adminOnly: true },
  ]

  const isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/i.test(navigator.platform)
  const modSymbol = isMac ? "⌘" : "Ctrl+"

  const paletteItems: CommandPaletteItem[] = [
    {
      id: "act_new_session",
      group: "Быстрые действия",
      label: "Новая сессия агента",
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
      group: "Быстрые действия",
      label: "Новый проект с рабочей папкой",
      icon: <FolderPlus className="w-3.5 h-3.5" />,
      keywords: "new project folder новый проект папка",
      onRun: () => {
        switchTab("workspace")
        setTimeout(() => dispatchWorkspaceAction("new_project"), 0)
      },
    },
    {
      id: "act_refresh_all",
      group: "Быстрые действия",
      label: "Обновить квоты и балансы всех аккаунтов",
      icon: <RefreshCw className="w-3.5 h-3.5" />,
      keywords: "refresh quota balance sync обновить квоты баланс",
      onRun: () => {
        const tid = toast.loading("Обновление квот и балансов...")
        client
          .post("/api/accounts/refresh-all")
          .then(() => toast.success("Квоты и балансы обновлены", { id: tid }))
          .catch((err) => toast.error(err, { id: tid }))
      },
    },
    {
      id: "act_toggle_sessions",
      group: "Быстрые действия",
      label: "Скрыть / показать панель сессий",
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
      group: "Быстрые действия",
      label: "Скрыть / показать песочницу",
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
      group: "Быстрые действия",
      label: "Экспортировать текущий диалог в Markdown (.md)",
      icon: <Download className="w-3.5 h-3.5" />,
      keywords: "export markdown md save download экспорт чат",
      onRun: () => {
        switchTab("workspace")
        setTimeout(() => dispatchWorkspaceAction("export_markdown"), 0)
      },
    },
    {
      id: "act_notifications",
      group: "Быстрые действия",
      label: "Открыть центр уведомлений",
      icon: <Bell className="w-3.5 h-3.5" />,
      keywords: "notifications alerts history уведомления история",
      onRun: () => setNotificationsOpen(true),
    },
    {
      id: "act_shortcuts",
      group: "Быстрые действия",
      label: "Горячие клавиши и slash-команды",
      shortcut: `${modSymbol}/`,
      icon: <Keyboard className="w-3.5 h-3.5" />,
      keywords: "hotkeys shortcuts help клавиши справка",
      onRun: () => setShortcutsOpen(true),
    },
    ...navItems
      .filter((item) => !item.adminOnly || isAdmin)
      .map((item, idx) => {
        const Icon = item.icon
        return {
          id: `nav_${item.id}`,
          group: "Разделы",
          label: item.label,
          shortcut: `${modSymbol}${idx + 1}`,
          icon: <Icon className="w-3.5 h-3.5" />,
          onRun: () => switchTab(item.id),
        }
      }),
    {
      id: "act_switch_server",
      group: "Сервер",
      label: "Сменить сервер",
      subtitle: activeProfile.url,
      icon: <LogOut className="w-3.5 h-3.5" />,
      keywords: "disconnect server logout сервер",
      onRun: () => handleDisconnect(),
    },
  ]

  return (
    <div className="h-screen w-screen flex bg-[#09090d] text-zinc-100 overflow-hidden relative">
      {/* Left Navigation Sidebar — Collapses into a sleek 60px Icon Rail instead of disappearing! */}
      <aside
        style={{ width: navCollapsed ? 62 : mainSidebar.width }}
        className="shrink-0 border-r border-white/[0.07] bg-[#0b0c12] flex flex-col min-w-0 transition-[width] duration-150"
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
              title={navCollapsed ? "Развернуть меню Lessgravity" : undefined}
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
            title={navCollapsed ? "Развернуть панель разделов" : "Свернуть в иконки"}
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
            title={`Командная палитра (${modSymbol}K)`}
            className={`w-full mb-2 flex items-center rounded-xl border border-white/[0.08] bg-white/[0.03] hover:bg-white/[0.07] text-xs text-zinc-400 hover:text-zinc-100 transition cursor-pointer ${
              navCollapsed ? "justify-center px-0 py-2" : "justify-between gap-2 px-3 py-2"
            }`}
          >
            <span className="flex items-center gap-2 min-w-0">
              <Search className="w-3.5 h-3.5 text-zinc-500 shrink-0" />
              {!navCollapsed && <span className="truncate">Команды…</span>}
            </span>
            {!navCollapsed && (
              <kbd className="px-1.5 py-0.5 rounded bg-white/[0.05] border border-white/[0.08] text-[10px] font-mono text-zinc-500 shrink-0">
                {modSymbol}K
              </kbd>
            )}
          </button>

          {navItems
            .filter((item) => !item.adminOnly || isAdmin)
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

        {/* Connected Server, Notifications & PC Bridge Footer (adapts seamlessly to Icon Rail!) */}
        {navCollapsed ? (
          <div className="p-2 border-t border-white/[0.06] flex flex-col items-center gap-2 bg-[#090a10]">
            <button
              type="button"
              onClick={() => setNotificationsOpen((v) => !v)}
              title={`Уведомления (${notificationHistory.length})`}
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
            {isElectron && (
              <button
                type="button"
                onClick={() => handleTogglePcBridge(!pcBridgeState?.enabled)}
                title={
                  effectivePcOnline
                    ? `ПК Bridge Online (${pcBridgeState?.hostname || "ПК"}) — нажмите чтобы выключить`
                    : "ПК Bridge выключен — нажмите чтобы включить"
                }
                className={`w-9 h-9 rounded-xl border flex items-center justify-center transition cursor-pointer ${
                  effectivePcOnline
                    ? "border-cyan-500/35 bg-cyan-500/15 text-cyan-300"
                    : "border-white/[0.08] bg-[#11121b] text-zinc-500 hover:text-zinc-300"
                }`}
              >
                <span
                  className={`w-2.5 h-2.5 rounded-full ${
                    effectivePcOnline ? "bg-emerald-400 shadow-[0_0_8px_#34d399]" : "bg-zinc-600"
                  }`}
                />
              </button>
            )}
            <button
              type="button"
              onClick={handleDisconnect}
              title={`${activeProfile.name} (${activeProfile.url}) — нажмите, чтобы сменить сервер`}
              className="w-9 h-9 rounded-xl border border-white/[0.08] bg-[#11121b] hover:border-violet-500/45 hover:bg-violet-500/15 flex items-center justify-center text-emerald-400 hover:text-violet-200 transition cursor-pointer"
            >
              <Server className="w-4 h-4" />
            </button>
          </div>
        ) : (
          <div className="p-3 border-t border-white/[0.06] space-y-2 bg-[#090a10]">
            <button
              type="button"
              onClick={() => setNotificationsOpen((v) => !v)}
              className={`w-full rounded-xl border px-2.5 py-2 text-xs font-medium flex items-center justify-between gap-2 transition cursor-pointer ${
                notificationsOpen
                  ? "border-violet-500/45 bg-violet-500/18 text-white"
                  : "border-white/[0.07] bg-[#11121b] hover:border-white/[0.15] text-zinc-300 hover:text-white"
              }`}
            >
              <span className="flex items-center gap-2 min-w-0">
                <Bell className={`w-3.5 h-3.5 shrink-0 ${notificationsOpen ? "text-violet-300" : "text-zinc-400"}`} />
                <span className="truncate">Уведомления</span>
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

            <div
              className={`rounded-xl border px-2.5 py-2 text-[11px] flex items-center justify-between gap-2 ${
                effectivePcOnline
                  ? "border-cyan-500/30 bg-cyan-500/10 text-cyan-200"
                  : "border-white/[0.07] bg-[#11121b] text-zinc-400"
              }`}
            >
              <div className="min-w-0">
                <div className="font-medium truncate">
                  {effectivePcOnline
                    ? "ПК Online (Bridge)"
                    : isElectron
                      ? "ПК Bridge выкл."
                      : "Веб-режим (браузер)"}
                </div>
                <div className="text-[10px] text-zinc-500 truncate">
                  {effectivePcOnline
                    ? pcBridgeState?.hostname || "Manual Approval"
                    : isElectron
                      ? pcBridgeState?.lastError || "Нажмите чтобы включить"
                      : "Откройте Desktop App для ПК"}
                </div>
              </div>
              {isElectron && (
                <button
                  type="button"
                  onClick={() => handleTogglePcBridge(!pcBridgeState?.enabled)}
                  className={`px-2 py-0.5 rounded-md text-[10px] font-semibold cursor-pointer ${
                    pcBridgeState?.enabled
                      ? "bg-cyan-500/25 text-cyan-200"
                      : "bg-zinc-700/50 text-zinc-300"
                  }`}
                >
                  {pcBridgeState?.enabled ? "ON" : "OFF"}
                </button>
              )}
            </div>

            <button
              type="button"
              onClick={handleDisconnect}
              title="Нажмите, чтобы сменить сервер или выйти"
              className="group w-full text-left rounded-xl border border-white/[0.07] bg-[#11121b] hover:border-violet-500/40 hover:bg-[#151726] p-2.5 space-y-1 transition cursor-pointer"
            >
              <div className="flex items-center justify-between gap-1.5 text-[11px]">
                <span className="flex items-center gap-1.5 text-zinc-200 font-medium truncate">
                  <Server className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                  <span className="truncate">{activeProfile.name}</span>
                </span>
                <LogOut className="w-3 h-3 text-zinc-500 group-hover:text-violet-300 shrink-0 transition" />
              </div>
              <div className="text-[10px] font-mono text-zinc-500 truncate">{activeProfile.url}</div>
              <div className="flex items-center justify-between text-[10px] pt-1">
                <span
                  className={
                    isAdmin ? "text-violet-300 font-semibold" : "text-cyan-300 font-medium"
                  }
                >
                  {auth.user.isMasterAdmin ? "Master Admin (.env)" : auth.user.role.toUpperCase()}
                </span>
                <span className="text-zinc-500 group-hover:text-zinc-300 truncate transition">
                  @{auth.user.username}
                </span>
              </div>
            </button>
          </div>
        )}
      </aside>

      <ResizeHandle
        side="right"
        onDelta={(dx) => {
          if (navCollapsed) {
            if (dx > 18) {
              toggleNavCollapsed(false)
              mainSidebar.setWidth(185)
            }
            return
          }
          mainSidebar.setWidth((w) => {
            const next = w + dx
            if (next < 142) {
              toggleNavCollapsed(true)
              return 210
            }
            return Math.max(156, Math.min(340, next))
          })
        }}
        onReset={() => {
          toggleNavCollapsed(false)
          mainSidebar.reset()
        }}
      />

      {/* Main Persistent Views (stay mounted after first visit so tab switches never reset state!) */}
      <main className="flex-1 min-w-0 h-full overflow-hidden relative">
        {mountedTabs.workspace && (
          <div className={tab === "workspace" ? "h-full w-full lg-fade-in" : "hidden"}>
            <WorkspaceView
              client={client}
              pcBridgeState={pcBridgeState}
              serverPcOnline={effectivePcOnline}
              onTogglePcBridge={handleTogglePcBridge}
              onGoToAccounts={() => switchTab("accounts")}
            />
          </div>
        )}
        {mountedTabs.dashboard && (
          <div className={tab === "dashboard" ? "h-full w-full lg-fade-in" : "hidden"}>
            <DashboardView client={client} onNavigate={(next) => switchTab(next)} />
          </div>
        )}
        {mountedTabs.accounts && (
          <div className={tab === "accounts" ? "h-full w-full lg-fade-in" : "hidden"}>
            <AccountsView client={client} isAdmin={isAdmin} />
          </div>
        )}
        {mountedTabs.proxies && (
          <div className={tab === "proxies" ? "h-full w-full lg-fade-in" : "hidden"}>
            <ProxiesView client={client} isAdmin={isAdmin} />
          </div>
        )}
        {mountedTabs.gateway && (
          <div className={tab === "gateway" ? "h-full w-full lg-fade-in" : "hidden"}>
            <GatewayView
              client={client}
              isAdmin={isAdmin}
              currentUserId={auth.user.id}
              onGoToAccounts={() => switchTab("accounts")}
            />
          </div>
        )}
        {mountedTabs.monitor && (
          <div className={tab === "monitor" ? "h-full w-full lg-fade-in" : "hidden"}>
            <MonitorView client={client} />
          </div>
        )}
        {mountedTabs.admin && isAdmin && (
          <div className={tab === "admin" ? "h-full w-full lg-fade-in" : "hidden"}>
            <AdminView
              client={client}
              isLocalDeploy={activeProfile.isLocalDocker || auth.server.isLocalDeploy}
            />
          </div>
        )}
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
        anchorLeftPx={navCollapsed ? 62 : mainSidebar.width}
        onClose={() => setNotificationsOpen(false)}
      />
    </div>
  )
}
