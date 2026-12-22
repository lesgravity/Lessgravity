import { useEffect, useState } from "react"
import {
  AlertTriangle,
  ArrowUpCircle,
  BarChart3,
  Bot,
  Check,
  CheckCircle2,
  ChevronRight,
  Container,
  Copy,
  Database,
  Globe,
  Infinity as InfinityIcon,
  KeyRound,
  Laptop,
  Loader2,
  Play,
  Plus,
  Puzzle,
  RefreshCw,
  RotateCcw,
  Save,
  Server,
  Shield,
  Square,
  Terminal,
  Trash2,
  Unlink,
  Users,
} from "lucide-react"
import type { EngineApiClient } from "../api"
import { toast } from "../toast"
import type {
  AuthMeResponse,
  AutoUpdatePolicy,
  BoundPcBridgeInfo,
  DockerStatus,
  DockerUpdateProgress,
  ServerSelfUpdateProgress,
  ServerSettings,
  UpdateStatusResponse,
  UserQuotas,
} from "../types"
import { areVersionsCompatible, CLIENT_VERSION, formatTwoDigitVersion } from "../version"
import { BootSplash } from "./BootSplash"
import { DashboardView } from "./DashboardView"

interface UserRecord {
  id: string
  username: string
  displayName: string
  role: "admin" | "user"
  enabled: boolean
  quotas: UserQuotas
  notes: string
  boundPcBridge?: BoundPcBridgeInfo | null
  apiKeys: Array<{
    id: string
    name: string
    keyPrefix: string
    revoked: boolean
    lastUsedAt: string | null
    createdAt: string
  }>
}

interface AuditLogRow {
  id: string
  timestamp: string
  actor_user_id: string
  action: string
  target_type: string
  target_id: string
  ip_address: string
}

type AdminSubTab = "gateway" | "agents" | "users" | "server" | "audit"

function AdminToggleRow({
  label,
  desc,
  checked,
  disabled,
  onChange,
}: {
  label: string
  desc?: string
  checked: boolean
  disabled?: boolean
  onChange: (next: boolean) => void
}) {
  return (
    <div className="flex items-center justify-between gap-4 py-2.5 border-b border-white/[0.05] last:border-b-0">
      <div className="min-w-0">
        <div className="text-xs font-medium text-zinc-100">{label}</div>
        {desc && <div className="text-[11px] text-zinc-500 mt-0.5 leading-snug">{desc}</div>}
      </div>
      <button
        type="button"
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={`lg-toggle-track w-10 h-5.5 rounded-full p-0.5 shrink-0 ${
          disabled ? "opacity-45 cursor-not-allowed" : "cursor-pointer"
        } ${checked ? "is-checked bg-violet-600" : "bg-zinc-700"}`}
      >
        <div
          className={`lg-toggle-knob w-4.5 h-4.5 rounded-full bg-white ${
            checked ? "translate-x-4.5" : "translate-x-0"
          }`}
        />
      </button>
    </div>
  )
}

function UnlimitedNumberRow({
  label,
  desc,
  value,
  defaultNonZero,
  onChange,
}: {
  label: string
  desc?: string
  value: number
  defaultNonZero: number
  onChange: (next: number) => void
}) {
  const isUnlimited = value === 0
  return (
    <div className="flex flex-wrap sm:flex-nowrap items-center justify-between gap-2.5 sm:gap-4 py-2.5 border-b border-white/[0.05] last:border-b-0">
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2 flex-wrap">
          <span className="text-xs font-medium text-zinc-100">{label}</span>
          {isUnlimited && (
            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-emerald-500/15 border border-emerald-500/30 text-[10px] font-medium text-emerald-300">
              <InfinityIcon className="w-3 h-3" />
              Без лимита
            </span>
          )}
        </div>
        {desc && <div className="text-[11px] text-zinc-500 mt-0.5 leading-snug">{desc}</div>}
      </div>
      <div className="flex items-center gap-1.5 shrink-0">
        <button
          type="button"
          onClick={() => onChange(isUnlimited ? defaultNonZero : 0)}
          title={isUnlimited ? `Поставить числовой лимит (${defaultNonZero})` : "Поставить 0 (бесконечный лимит)"}
          className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl border text-[11px] font-medium cursor-pointer transition ${
            isUnlimited
              ? "bg-violet-600/30 border-white/25 text-white"
              : "bg-white/[0.04] hover:bg-white/[0.09] border-white/[0.09] text-zinc-400 hover:text-zinc-100"
          }`}
        >
          <InfinityIcon className="w-3.5 h-3.5" />
          <span>0</span>
        </button>
        <input
          type="number"
          min={0}
          step={1}
          value={value}
          onChange={(e) => {
            const raw = e.target.value.trim()
            if (raw === "") {
              onChange(0)
              return
            }
            const parsed = Math.floor(Number(raw))
            if (Number.isFinite(parsed)) {
              onChange(Math.max(0, parsed))
            }
          }}
          className="w-24 rounded-xl bg-[#090a10] border border-white/[0.09] px-3 py-1.5 text-xs text-zinc-100 text-right font-mono focus:outline-none focus:border-violet-500/50"
        />
      </div>
    </div>
  )
}

function AdminCard({
  icon,
  title,
  subtitle,
  badge,
  children,
}: {
  icon?: React.ReactNode
  title: string
  subtitle?: string
  badge?: React.ReactNode
  children: React.ReactNode
}) {
  return (
    <section className="rounded-2xl border border-white/[0.08] bg-[#11121c]/92 p-4 sm:p-5 space-y-3 shadow-lg shadow-black/25">
      <div className="flex flex-wrap items-center justify-between gap-2 pb-1">
        <div className="flex items-center gap-2 min-w-0">
          {icon}
          <div className="min-w-0">
            <h2 className="text-xs sm:text-[13px] font-semibold text-white truncate">{title}</h2>
            {subtitle && <div className="text-[11px] text-zinc-500 truncate">{subtitle}</div>}
          </div>
        </div>
        {badge}
      </div>
      {children}
    </section>
  )
}

export function AdminView({
  client,
  auth,
  isLocalDeploy,
  updateStatus,
  dockerUpdateProgress,
  serverSelfUpdateProgress,
  onTriggerServerSelfUpdate,
  onRefreshUpdateStatus,
  onNavigate,
}: {
  client: EngineApiClient
  auth?: AuthMeResponse | null
  isLocalDeploy: boolean
  updateStatus?: UpdateStatusResponse | null
  dockerUpdateProgress?: DockerUpdateProgress | null
  serverSelfUpdateProgress?: ServerSelfUpdateProgress | null
  onTriggerServerSelfUpdate?: (targetVersion: string) => Promise<{ ok: boolean; error?: string }>
  onRefreshUpdateStatus?: (force?: boolean) => Promise<void>
  onNavigate?: (tab: "accounts" | "proxies" | "workspace" | "gateway") => void
}) {
  const [subTab, setSubTab] = useState<AdminSubTab>("gateway")
  const [loading, setLoading] = useState(true)
  const [settings, setSettings] = useState<ServerSettings | null>(null)
  const [dbInfo, setDbInfo] = useState<{
    backend?: "postgres" | "pglite"
    engine?: string
    mode?: string
    version: string
    target?: string
    location?: string
  } | null>(auth?.server.database || null)
  const [dohText, setDohText] = useState("")
  const [users, setUsers] = useState<UserRecord[]>([])
  const [inspectedUser, setInspectedUser] = useState<UserRecord | null>(null)
  const [updatingPermUserId, setUpdatingPermUserId] = useState<string | null>(null)
  const [unbindingUserId, setUnbindingUserId] = useState<string | null>(null)
  const [auditLogs, setAuditLogs] = useState<AuditLogRow[]>([])
  const [saving, setSaving] = useState(false)
  const [freshKey, setFreshKey] = useState<string | null>(null)
  const [copiedKey, setCopiedKey] = useState(false)

  // New user form
  const [newUsername, setNewUsername] = useState("")
  const [newCanUseShared, setNewCanUseShared] = useState(true)
  const [newCanAddOwn, setNewCanAddOwn] = useState(true)
  const [newCanUseSandbox, setNewCanUseSandbox] = useState(true)
  const [newCanUsePcBridge, setNewCanUsePcBridge] = useState(true)

  // Local Docker & Server Update controls
  const [dockerStatus, setDockerStatus] = useState<DockerStatus | null>(null)
  const [dockerLogs, setDockerLogs] = useState("")
  const [togglingDockerLan, setTogglingDockerLan] = useState(false)
  const [selectedServerVer, setSelectedServerVer] = useState("latest")
  const [updatingServer, setUpdatingServer] = useState(false)
  const [serverUpdateCommands, setServerUpdateCommands] = useState<string[] | null>(null)

  const isElectron = Boolean(window.lessgravityDesktop)

  async function loadAll() {
    try {
      const [setRes, usrRes, audRes] = await Promise.all([
        client.get<{
          settings: ServerSettings
          database?: {
            backend?: "postgres" | "pglite"
            engine?: string
            mode?: string
            version: string
            target?: string
            location?: string
          }
        }>("/api/settings"),
        client.get<{ users: UserRecord[] }>("/api/users"),
        client.get<{ logs: AuditLogRow[] }>("/api/logs/audit"),
      ])
      setSettings(setRes.settings)
      if (setRes.database) setDbInfo(setRes.database)
      setDohText((setRes.settings.dohServers || []).join("\n"))
      setUsers(usrRes.users || [])
      setAuditLogs(audRes.logs || [])

      if (window.lessgravityDesktop) {
        window.lessgravityDesktop.dockerStatus().then(setDockerStatus).catch(() => {})
      }
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    loadAll().catch(() => {})
  }, [client])

  function patchField<K extends keyof ServerSettings>(key: K, value: ServerSettings[K]) {
    setSettings((prev) => (prev ? { ...prev, [key]: value } : prev))
  }

  async function handleSaveSettings() {
    if (!settings) return
    setSaving(true)
    try {
      const dohServers = dohText
        .split(/\r?\n/)
        .map((s) => s.trim())
        .filter(Boolean)
      const res = await client.patch<{ settings: ServerSettings }>("/api/settings", {
        ...settings,
        dohServers,
      })
      setSettings(res.settings)
      toast.success("Настройки сервера применены")
    } catch (err) {
      toast.error(err, "Не удалось сохранить настройки сервера")
    } finally {
      setSaving(false)
    }
  }

  async function handleClearCooldowns() {
    try {
      await client.post("/api/admin/clear-cooldowns")
      toast.success("Все cooldown-блокировки и кэш DoH сброшены")
    } catch (err) {
      toast.error(err, "Ошибка сброса cooldown")
    }
  }

  async function handleServerAutoUpdatePolicy(nextPolicy: AutoUpdatePolicy) {
    const enabled = nextPolicy !== "manual"
    try {
      await client.patch("/api/updates/config", {
        serverAutoUpdateEnabled: enabled,
        serverAutoUpdatePolicy: nextPolicy,
      })
      patchField("serverAutoUpdateEnabled", enabled)
      patchField("serverAutoUpdatePolicy", nextPolicy)
      await onRefreshUpdateStatus?.(false)
      toast.success(
        nextPolicy === "always"
          ? "Автообновление сервера: Всегда"
          : nextPolicy === "incompatible_only"
            ? "Автообновление сервера: При несовместимости"
            : "Автообновление сервера отключено"
      )
    } catch (err) {
      toast.error(err, "Не удалось обновить политику автообновления сервера")
    }
  }

  const serverVersionDisplay = formatTwoDigitVersion(
    updateStatus?.serverVersion || auth?.server.version || "2.0"
  )
  const clientVersionDisplay = formatTwoDigitVersion(CLIENT_VERSION)
  const versionsCompatible = updateStatus
    ? updateStatus.compatible
    : areVersionsCompatible(clientVersionDisplay, serverVersionDisplay)

  const uniqueEngineVersions = Array.from(
    new Map(
      (updateStatus?.availableEngineVersions || []).map((r) => {
        const ver = formatTwoDigitVersion(r.version)
        return [ver, { ...r, version: ver }]
      })
    ).values()
  )
  const latestEngineVer = formatTwoDigitVersion(
    updateStatus?.latestEngine?.version || serverVersionDisplay
  )
  const effectiveServerTargetVer =
    selectedServerVer && selectedServerVer !== "latest"
      ? formatTwoDigitVersion(selectedServerVer)
      : latestEngineVer
  const isServerUpToDate = effectiveServerTargetVer === serverVersionDisplay
  const serverBusy =
    updatingServer ||
    Boolean(
      (dockerUpdateProgress &&
        ["pulling", "building", "recreating", "waiting_health"].includes(
          dockerUpdateProgress.status
        )) ||
        (serverSelfUpdateProgress &&
          ["pulling", "preparing", "restarting"].includes(serverSelfUpdateProgress.status))
    )
  const canApplyServerDirectly = Boolean(
    updateStatus?.selfUpdateSupported ||
      (isLocalDeploy && Boolean(window.lessgravityDesktop?.dockerUpdateVersion))
  )

  async function handleUpdateServerVersion(ver?: string) {
    if (serverBusy) {
      toast.info("Обновление сервера уже выполняется", { id: "lg:docker-update" })
      return
    }
    const raw = (ver || selectedServerVer || updateStatus?.recommendedServerVersion || "latest").trim()
    const target = raw === "latest" || !raw ? "latest" : formatTwoDigitVersion(raw)
    setUpdatingServer(true)
    try {
      if (updateStatus?.selfUpdateSupported && onTriggerServerSelfUpdate) {
        await onTriggerServerSelfUpdate(target)
        return
      }
      if (isLocalDeploy && window.lessgravityDesktop?.dockerUpdateVersion) {
        const tid = toast.loading(
          `Обновление сервера до ${target === "latest" ? "последней версии" : `v${target}`}...`,
          { id: "lg:docker-update" }
        )
        const res = await window.lessgravityDesktop.dockerUpdateVersion(target)
        if (res.ok) {
          toast.success(`Сервер обновлён (${res.image})`, { id: tid })
          await onRefreshUpdateStatus?.(true)
        } else {
          toast.error(res.error || "Ошибка обновления сервера", { id: tid })
        }
      } else {
        const tid = toast.loading("Подготовка команд обновления...", { id: "lg:docker-update" })
        const plan = await client.post<{ dockerCommands: string[]; image: string }>(
          "/api/updates/plan-server",
          { targetVersion: target }
        )
        setServerUpdateCommands(plan.dockerCommands || [])
        toast.success(`Команда обновления до ${plan.image} готова ниже`, { id: tid })
      }
    } catch (err) {
      toast.error(err, { id: "lg:docker-update" })
    } finally {
      setUpdatingServer(false)
    }
  }

  async function handleCreateUser() {
    const username = newUsername.trim()
    if (!username) return
    try {
      const res = await client.post<{ initialApiKey: { key: string } | null }>("/api/users", {
        username,
        displayName: username,
        role: "user",
        createInitialKey: true,
        quotas: {
          maxRequestsPerMinute: 0,
          maxDailyTokens: 0,
          maxMonthlyTokens: 0,
          allowedProviders: ["*"],
          allowedModels: ["*"],
          canUseSharedAccounts: newCanUseShared,
          canAddOwnAccounts: newCanAddOwn,
          canUseSandbox: newCanUseSandbox,
          canUsePcBridge: newCanUsePcBridge,
          canManageOwnProxies: true,
        },
      })
      if (res.initialApiKey?.key) setFreshKey(res.initialApiKey.key)
      setNewUsername("")
      toast.success(`Пользователь @${username} создан и ключ выдан`)
      await loadAll()
    } catch (err) {
      toast.error(err, "Не удалось создать пользователя")
    }
  }

  async function handleToggleUserPermission(
    u: UserRecord,
    key: "canUseSharedAccounts" | "canAddOwnAccounts" | "canUseSandbox" | "canUsePcBridge",
    nextValue: boolean
  ) {
    setUpdatingPermUserId(u.id)
    try {
      const nextQuotas: UserQuotas = {
        ...u.quotas,
        maxRequestsPerMinute: 0,
        maxDailyTokens: 0,
        maxMonthlyTokens: 0,
        allowedModels: ["*"],
        [key]: nextValue,
      }
      await client.patch(`/api/users/${u.id}`, { quotas: nextQuotas })
      setUsers((prev) => prev.map((x) => (x.id === u.id ? { ...x, quotas: nextQuotas } : x)))
    } catch (err) {
      toast.error(err, "Не удалось обновить права доступа")
    } finally {
      setUpdatingPermUserId(null)
    }
  }

  async function handleUnbindUserPc(u: UserRecord) {
    setUnbindingUserId(u.id)
    try {
      await client.del(`/api/users/${u.id}/pc-bridge/binding`)
      setUsers((prev) => prev.map((x) => (x.id === u.id ? { ...x, boundPcBridge: null } : x)))
      toast.success(`ПК отвязан от пользователя @${u.username}`)
    } catch (err) {
      toast.error(err, "Не удалось отвязать ПК")
    } finally {
      setUnbindingUserId(null)
    }
  }

  async function handleIssueKey(userId: string) {
    try {
      const res = await client.post<{ key: string }>(`/api/users/${userId}/api-keys`, {
        name: `Key ${new Date().toLocaleDateString()}`,
      })
      setFreshKey(res.key)
      toast.success("Новый API-ключ выдан")
      await loadAll()
    } catch (err) {
      toast.error(err, "Не удалось выдать ключ")
    }
  }

  async function handleDockerAction(action: "start" | "stop" | "restart") {
    if (!window.lessgravityDesktop) return
    const tid = toast.loading(`Docker: выполняется ${action}...`)
    try {
      const res = await window.lessgravityDesktop.dockerControl(action)
      const st = await window.lessgravityDesktop.dockerStatus()
      setDockerStatus(st)
      if (res.ok) {
        toast.success(`Docker контейнер: ${action} выполнено`, { id: tid })
      } else {
        toast.error(res.output || `Команда ${action} завершилась с ошибкой`, { id: tid })
      }
    } catch (err) {
      toast.error(err, { id: tid })
    }
  }

  async function handleToggleDockerLan(nextExpose?: boolean) {
    if (!window.lessgravityDesktop?.dockerSetNetworkExposure || !dockerStatus || togglingDockerLan) return
    const targetExpose = typeof nextExpose === "boolean" ? nextExpose : !dockerStatus.lanExposed
    setTogglingDockerLan(true)
    const tid = toast.loading(
      targetExpose ? "Открытие порта API в локальную сеть..." : "Закрытие внешнего порта (127.0.0.1)..."
    )
    try {
      const res = await window.lessgravityDesktop.dockerSetNetworkExposure({ exposeLan: targetExpose })
      if (res.status) setDockerStatus(res.status)
      if (res.ok) {
        toast.success(
          targetExpose
            ? `Порт открыт в LAN (${res.status.lanUrls?.[0] || `0.0.0.0:${res.status.port || 8787}`})`
            : "Порт закрыт для сети (только 127.0.0.1)",
          { id: tid }
        )
      } else {
        toast.error(res.error || "Не удалось изменить проброс порта", { id: tid })
      }
    } catch (err) {
      toast.error(err, { id: tid })
    } finally {
      setTogglingDockerLan(false)
    }
  }

  async function handleLoadDockerLogs() {
    if (!window.lessgravityDesktop) return
    try {
      setDockerLogs(await window.lessgravityDesktop.dockerLogs(120))
    } catch (err) {
      toast.error(err, "Не удалось загрузить логи контейнера")
    }
  }

  if (loading && !settings) {
    return (
      <BootSplash
        variant="panel"
        title="Админка сервера"
        subtitle="Загрузка конфигурации и пользователей..."
        className="h-full"
      />
    )
  }

  const showSaveAction = (subTab === "gateway" || subTab === "agents") && Boolean(settings)

  return (
    <div className="h-full overflow-y-auto p-3.5 sm:p-6 space-y-4 sm:space-y-5 lg-fade-in">
      {/* Unified Obsidian Admin Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <span className="inline-flex items-center justify-center w-9 h-9 sm:w-10 sm:h-10 rounded-2xl bg-gradient-to-br from-white/[0.09] to-white/[0.03] border border-white/[0.12] shrink-0">
            <Shield className="w-4 h-4 sm:w-5 sm:h-5 text-zinc-200" />
          </span>
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h1 className="text-base sm:text-xl font-bold text-white tracking-tight">Админка сервера</h1>
              <span className="text-[10.5px] font-mono px-2 py-0.5 rounded-md bg-white/[0.06] border border-white/[0.1] text-zinc-300">
                v{serverVersionDisplay}
              </span>
              {isLocalDeploy && (
                <span className="text-[10.5px] px-2 py-0.5 rounded-md bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                  Local Docker
                </span>
              )}
            </div>
            <div className="text-[11px] text-zinc-500 truncate mt-0.5">
              Глобальная конфигурация движка, лимиты, пользователи, ПК и обновления сервера
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {showSaveAction && (
            <button
              type="button"
              disabled={saving}
              onClick={handleSaveSettings}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-gradient-to-r from-violet-600 to-indigo-600 hover:from-violet-500 hover:to-indigo-500 disabled:opacity-50 text-xs font-semibold text-white cursor-pointer transition"
            >
              {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
              <span>Сохранить</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              loadAll().catch(() => {})
              onRefreshUpdateStatus?.(true).catch(() => {})
            }}
            className="p-2 rounded-xl bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.09] text-zinc-300 cursor-pointer transition"
            title="Обновить данные"
          >
            <RefreshCw className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Sub-navigation Tabs */}
      <div className="flex rounded-2xl border border-white/[0.08] bg-[#0c0d14] p-1 gap-1 max-w-full overflow-x-auto no-scrollbar">
        {(
          [
            ["gateway", "Шлюз и сеть", Globe],
            ["agents", "Агенты и песочница", Bot],
            ["users", "Пользователи и ПК", Users],
            ["server", "Сервер и Docker", Server],
            ["audit", "Аудит", Shield],
          ] as const
        ).map(([id, label, Icon]) => {
          const active = subTab === id
          return (
            <button
              key={id}
              type="button"
              onClick={() => {
                setSubTab(id)
                if (id !== "users") setInspectedUser(null)
              }}
              className={`shrink-0 whitespace-nowrap inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-medium border transition cursor-pointer ${
                active
                  ? "bg-white/[0.1] border-white/[0.16] text-white shadow-sm"
                  : "border-transparent text-zinc-400 hover:text-zinc-200 hover:bg-white/[0.03]"
              }`}
            >
              <Icon className={`w-3.5 h-3.5 ${active ? "text-white" : "text-zinc-500"}`} />
              <span>{label}</span>
              {id === "server" && !versionsCompatible && (
                <span className="w-1.5 h-1.5 rounded-full bg-amber-400" />
              )}
            </button>
          )
        })}
      </div>

      {/* Freshly issued API key alert */}
      {freshKey && (
        <div className="rounded-2xl border border-amber-500/40 bg-amber-500/10 p-4 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <div className="text-xs font-semibold text-amber-200">
              Новый пользовательский API-ключ (сохраните сейчас — повторно он не показывается):
            </div>
            <button
              type="button"
              onClick={() => setFreshKey(null)}
              className="text-[11px] text-amber-300/70 hover:text-amber-100 cursor-pointer"
            >
              Скрыть
            </button>
          </div>
          <div className="flex flex-wrap sm:flex-nowrap items-center gap-2">
            <code className="flex-1 min-w-0 rounded-xl bg-black/50 px-3 py-2 text-xs font-mono text-white break-all">
              {freshKey}
            </code>
            <button
              type="button"
              onClick={() => {
                navigator.clipboard.writeText(freshKey)
                setCopiedKey(true)
                setTimeout(() => setCopiedKey(false), 1500)
              }}
              className="px-3 py-2 rounded-xl bg-amber-600 hover:bg-amber-500 text-xs font-semibold text-white inline-flex items-center gap-1.5 cursor-pointer shrink-0"
            >
              {copiedKey ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
              Копировать
            </button>
          </div>
        </div>
      )}

      {/* ================================================================
          TAB 1: GATEWAY, ROUTING, PROXIES, NETWORK & POSTGRESQL
         ================================================================ */}
      {subTab === "gateway" && settings && (
        <div className="space-y-4">
          {/* PostgreSQL Status Strip */}
          <div className="rounded-2xl border border-cyan-500/25 bg-cyan-500/[0.05] px-4 py-3 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <Database className="w-5 h-5 text-cyan-400 shrink-0" />
              <div className="min-w-0">
                <div className="text-xs font-semibold text-white flex items-center gap-2 flex-wrap">
                  <span>База данных: PostgreSQL</span>
                  <span className="px-1.5 py-0.5 rounded bg-cyan-500/20 text-cyan-200 font-mono text-[10px]">
                    {dbInfo?.backend === "postgres" || dbInfo?.mode === "external"
                      ? "PostgreSQL Server"
                      : "Embedded PGlite"}
                  </span>
                </div>
                <div className="text-[11px] text-zinc-400 truncate mt-0.5 font-mono">
                  {dbInfo
                    ? [dbInfo.version, dbInfo.target || dbInfo.location]
                        .filter((s) => Boolean(s && String(s).trim()))
                        .join(" · ") || "PostgreSQL active"
                    : "PostgreSQL active"}
                </div>
              </div>
            </div>
            <button
              type="button"
              onClick={handleClearCooldowns}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white/[0.06] hover:bg-white/[0.11] border border-white/[0.1] text-xs text-zinc-200 cursor-pointer shrink-0"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Сбросить cooldown и DNS-кэш</span>
            </button>
          </div>

          <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
            {/* Routing & Self-Healing */}
            <AdminCard
              icon={<Server className="w-4 h-4 text-zinc-300 shrink-0" />}
              title="Шлюз, ротация и самоисцеление"
              subtitle="Глобальные параметры маршрутизации запросов к моделям"
            >
              <div className="space-y-3 text-xs">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] text-zinc-400 mb-1">Имя сервера</label>
                    <input
                      value={settings.serverName}
                      onChange={(e) => patchField("serverName", e.target.value)}
                      className="w-full rounded-xl bg-[#090a10] border border-white/[0.1] px-3 py-2 text-zinc-100"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-zinc-400 mb-1">Стратегия ротации по умолчанию</label>
                    <select
                      value={settings.rotationStrategy}
                      onChange={(e) =>
                        patchField(
                          "rotationStrategy",
                          e.target.value as ServerSettings["rotationStrategy"]
                        )
                      }
                      className="w-full rounded-xl bg-[#090a10] border border-white/[0.1] px-3 py-2 text-zinc-100"
                    >
                      <option value="highest_quota">Максимальный остаток квоты</option>
                      <option value="tiered_priority">Приоритет тарифов (Ultra/Max/Pro)</option>
                      <option value="round_robin">Round Robin</option>
                      <option value="lowest_latency">Минимальная задержка</option>
                    </select>
                  </div>
                </div>

                <div>
                  <AdminToggleRow
                    label="Авто-ротация аккаунтов при 429 (Rate Limit)"
                    checked={settings.autoRotateOn429}
                    onChange={(v) => patchField("autoRotateOn429", v)}
                  />
                  <AdminToggleRow
                    label="Автообновление OAuth токенов при 401"
                    checked={settings.autoRefreshOn401}
                    onChange={(v) => patchField("autoRefreshOn401", v)}
                  />
                  <AdminToggleRow
                    label="Пропускать аккаунт при 403 Forbidden"
                    checked={settings.autoSkipOn403}
                    onChange={(v) => patchField("autoSkipOn403", v)}
                  />
                  <AdminToggleRow
                    label="Даунгрейд фоновых задач на лёгкую модель"
                    checked={settings.backgroundDowngradeEnabled}
                    onChange={(v) => patchField("backgroundDowngradeEnabled", v)}
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-1">
                  <div>
                    <label className="block text-[11px] text-zinc-400 mb-1">429 Cooldown (с)</label>
                    <input
                      type="number"
                      min={0}
                      value={settings.rateLimitCooldownSec}
                      onChange={(e) => patchField("rateLimitCooldownSec", Math.max(0, Number(e.target.value) || 0))}
                      className="w-full rounded-xl bg-[#090a10] border border-white/[0.1] px-2.5 py-1.5 font-mono text-zinc-100"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-zinc-400 mb-1">403 Cooldown (с)</label>
                    <input
                      type="number"
                      min={0}
                      value={settings.forbiddenCooldownSec}
                      onChange={(e) => patchField("forbiddenCooldownSec", Math.max(0, Number(e.target.value) || 0))}
                      className="w-full rounded-xl bg-[#090a10] border border-white/[0.1] px-2.5 py-1.5 font-mono text-zinc-100"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-zinc-400 mb-1">Модель даунгрейда</label>
                    <input
                      value={settings.backgroundDowngradeModel}
                      onChange={(e) => patchField("backgroundDowngradeModel", e.target.value)}
                      placeholder="пусто = выкл"
                      className="w-full rounded-xl bg-[#090a10] border border-white/[0.1] px-2.5 py-1.5 font-mono text-zinc-100 placeholder:text-zinc-600"
                    />
                  </div>
                </div>
              </div>
            </AdminCard>

            {/* Network, Proxy, DoH & LAN */}
            <AdminCard
              icon={<Globe className="w-4 h-4 text-cyan-400 shrink-0" />}
              title="Сеть, прокси, обход и логи"
              subtitle="VPN-роутеры, Smart-DNS, DoH, фоновые проверки и LAN-доступ"
            >
              <div className="space-y-3 text-xs">
                <div>
                  {isElectron && isLocalDeploy && dockerStatus && (
                    <div className="pb-2.5 mb-1 border-b border-white/[0.05] space-y-2">
                      <AdminToggleRow
                        label="Проброс порта API в локальную сеть (0.0.0.0)"
                        desc={
                          dockerStatus.lanExposed
                            ? `Порт ${dockerStatus.port || 8787} открыт для телефонов и устройств в LAN`
                            : `Порт ${dockerStatus.port || 8787} слушает только 127.0.0.1`
                        }
                        checked={Boolean(dockerStatus.lanExposed)}
                        disabled={togglingDockerLan || !dockerStatus.daemonRunning}
                        onChange={(nextExpose) => handleToggleDockerLan(nextExpose)}
                      />
                      {dockerStatus.lanExposed && dockerStatus.lanUrls && dockerStatus.lanUrls.length > 0 && (
                        <div className="flex flex-wrap items-center gap-1.5">
                          {dockerStatus.lanUrls.map((u) => (
                            <button
                              key={u}
                              type="button"
                              onClick={() => {
                                navigator.clipboard.writeText(u).catch(() => {})
                                toast.success(`Скопировано: ${u}`)
                              }}
                              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#090a10] border border-white/[0.08] hover:border-white/[0.18] text-[11px] font-mono text-zinc-200 cursor-pointer"
                            >
                              <span>{u}</span>
                              <Copy className="w-3 h-3 text-zinc-400" />
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  )}

                  <AdminToggleRow
                    label="Автопрокси (Canary)"
                    checked={settings.autoProxyEnabled}
                    onChange={(v) => patchField("autoProxyEnabled", v)}
                  />
                  <AdminToggleRow
                    label="Избегать авто-роутеров VPN без указанной страны"
                    desc="Пропускает ноды с автовыбором/балансировкой (Auto/Best/Balance) ради стабильного IP"
                    checked={settings.avoidAutoRouterProxies !== false}
                    onChange={(v) => patchField("avoidAutoRouterProxies", v)}
                  />
                  <AdminToggleRow
                    label="Smart-DNS обход для гео-заблокированных хостов"
                    checked={settings.smartDnsBypassEnabled !== false}
                    onChange={(v) => patchField("smartDnsBypassEnabled", v)}
                  />
                  <AdminToggleRow
                    label="DNS over HTTPS (DoH)"
                    checked={settings.dohEnabled}
                    onChange={(v) => patchField("dohEnabled", v)}
                  />
                  <AdminToggleRow
                    label="Принудительно IPv4"
                    checked={settings.forceIpv4}
                    onChange={(v) => patchField("forceIpv4", v)}
                  />
                  <AdminToggleRow
                    label="Автообновление квот аккаунтов в фоне"
                    checked={settings.autoQuotaRefreshEnabled !== false}
                    onChange={(v) => patchField("autoQuotaRefreshEnabled", v)}
                  />
                </div>

                <div>
                  <label className="block text-[11px] text-zinc-400 mb-1">DoH серверы (по одному в строке)</label>
                  <textarea
                    rows={2}
                    value={dohText}
                    onChange={(e) => setDohText(e.target.value)}
                    className="w-full rounded-xl bg-[#090a10] border border-white/[0.1] p-2.5 font-mono text-[11px] text-zinc-100"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  <div>
                    <label className="block text-[11px] text-zinc-400 mb-1">Canary интервал (с)</label>
                    <input
                      type="number"
                      min={30}
                      value={settings.canaryProbeIntervalSec}
                      onChange={(e) => patchField("canaryProbeIntervalSec", Math.max(30, Number(e.target.value) || 300))}
                      className="w-full rounded-xl bg-[#090a10] border border-white/[0.1] px-2.5 py-1.5 font-mono text-zinc-100"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-zinc-400 mb-1">Интервал квот (с)</label>
                    <input
                      type="number"
                      min={60}
                      value={settings.quotaPollIntervalSec}
                      onChange={(e) => patchField("quotaPollIntervalSec", Math.max(60, Number(e.target.value) || 300))}
                      className="w-full rounded-xl bg-[#090a10] border border-white/[0.1] px-2.5 py-1.5 font-mono text-zinc-100"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-zinc-400 mb-1">Хранение логов (дн.)</label>
                    <input
                      type="number"
                      min={1}
                      max={365}
                      value={settings.logRetentionDays}
                      onChange={(e) => patchField("logRetentionDays", Math.max(1, Number(e.target.value) || 30))}
                      className="w-full rounded-xl bg-[#090a10] border border-white/[0.1] px-2.5 py-1.5 font-mono text-zinc-100"
                    />
                  </div>
                </div>
              </div>
            </AdminCard>
          </div>
        </div>
      )}

      {/* ================================================================
          TAB 2: AGENTS, SUBAGENTS, TERMINALS (UNLIMITED / 0 = ∞), SANDBOX & POLICIES
         ================================================================ */}
      {subTab === "agents" && settings && (
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
          {/* Subagents & Unlimited Concurrency Limits */}
          <AdminCard
            icon={<Bot className="w-4 h-4 text-violet-300 shrink-0" />}
            title="Агенты, сабагенты и лимиты"
            subtitle="Любые числа без верхнего потолка · 0 = бесконечный лимит"
          >
            <div>
              <AdminToggleRow
                label="Разрешить запуск сабагентов"
                desc="Позволяет агенту делегировать подзадачи параллельным субагентам"
                checked={settings.subagentsEnabled !== false}
                onChange={(v) => patchField("subagentsEnabled", v)}
              />
              <UnlimitedNumberRow
                label="Макс. параллельных сабагентов за ход"
                desc="Любое число или 0 для снятия ограничения"
                value={settings.maxSubagentsPerTurn ?? 5}
                defaultNonZero={5}
                onChange={(v) => patchField("maxSubagentsPerTurn", v)}
              />
              <UnlimitedNumberRow
                label="Макс. шагов на сабагента"
                desc="Количество итераций LLM/инструментов (0 = без лимита)"
                value={settings.maxSubagentSteps ?? 0}
                defaultNonZero={25}
                onChange={(v) => patchField("maxSubagentSteps", v)}
              />
              <UnlimitedNumberRow
                label="Макс. активных терминалов в сессии"
                desc="Одновременно открытые терминалы песочницы/ПК (0 = без лимита)"
                value={settings.maxTerminalsPerSession ?? 8}
                defaultNonZero={8}
                onChange={(v) => patchField("maxTerminalsPerSession", v)}
              />
              <UnlimitedNumberRow
                label="Макс. одновременных запусков на пользователя"
                desc="Параллельные активные чаты одного аккаунта (0 = без лимита)"
                value={settings.maxConcurrentRunsPerUser ?? 5}
                defaultNonZero={5}
                onChange={(v) => patchField("maxConcurrentRunsPerUser", v)}
              />
            </div>

            <div className="pt-2 border-t border-white/[0.06] space-y-2">
              <AdminToggleRow
                label="Автосжатие контекста по умолчанию"
                checked={settings.autoCompactEnabled !== false}
                onChange={(v) => patchField("autoCompactEnabled", v)}
              />
              <div className="flex items-center justify-between gap-4 py-1.5">
                <span className="text-xs font-medium text-zinc-100">Порог автосжатия по умолчанию (50–95%)</span>
                <input
                  type="number"
                  min={50}
                  max={95}
                  value={Math.round((settings.autoCompactAtPct ?? 0.75) * 100)}
                  onChange={(e) =>
                    patchField(
                      "autoCompactAtPct",
                      Math.max(0.5, Math.min(0.95, Number(e.target.value) / 100))
                    )
                  }
                  className="w-24 rounded-xl bg-[#090a10] border border-white/[0.09] px-3 py-1.5 text-xs text-zinc-100 text-right font-mono"
                />
              </div>
              <div className="space-y-1.5 pt-1">
                <label className="block text-xs font-medium text-zinc-200">
                  Глобальный системный префикс (для всех сессий сервера)
                </label>
                <textarea
                  rows={3}
                  value={settings.customSystemPromptPrefix || ""}
                  onChange={(e) => patchField("customSystemPromptPrefix", e.target.value)}
                  placeholder="Опциональные инструкции, добавляемые ко всем сессиям всех пользователей..."
                  className="w-full rounded-xl bg-[#090a10] border border-white/[0.09] px-3 py-2 text-xs text-zinc-100 placeholder:text-zinc-600"
                />
              </div>
            </div>
          </AdminCard>

          {/* Sandbox, Security & Server Plugins */}
          <AdminCard
            icon={<Terminal className="w-4 h-4 text-cyan-400 shrink-0" />}
            title="Песочница, доступ и серверные плагины"
            subtitle="Изоляция, PC Bridge, внешние харнессы и общие плагины"
          >
            <div>
              <AdminToggleRow
                label="Строгая изоляция песочницы (Sandbox Jail)"
                checked={settings.sandboxStrictIsolation !== false}
                onChange={(v) => patchField("sandboxStrictIsolation", v)}
              />
              <AdminToggleRow
                label="Компактный вывод терминалов"
                desc="Убирает ANSI-мусор и дубли прогресса для экономии токенов"
                checked={settings.terminalCompactOutput !== false}
                onChange={(v) => patchField("terminalCompactOutput", v)}
              />
              <AdminToggleRow
                label="Разрешить PC Bridge на сервере"
                desc="Глобальный рубильник подключения ПК (макс. 1 привязанный ПК на аккаунт)"
                checked={settings.allowPcBridge}
                onChange={(v) => patchField("allowPcBridge", v)}
              />
              <AdminToggleRow
                label="Требовать ручное подтверждение вызовов на ПК"
                checked={settings.requireManualPcApproval}
                onChange={(v) => patchField("requireManualPcApproval", v)}
              />
              <AdminToggleRow
                label="Разрешить пользователям внешние харнессы"
                desc="Claude Code, Codex, OpenCode, Gemini CLI для не-админов"
                checked={settings.allowUserHarnesses === true}
                onChange={(v) => patchField("allowUserHarnesses", v)}
              />
              <AdminToggleRow
                label="Разрешить пользователям серверные плагины"
                desc="Если выключено, обычные пользователи могут ставить только безопасные UI/песочница плагины"
                checked={settings.allowUserServerPlugins === true}
                onChange={(v) => patchField("allowUserServerPlugins", v)}
              />
              <AdminToggleRow
                label="Разрешить Git-авторизацию по токенам в песочнице"
                desc="Передаёт одноразовый локальный тикет GIT_ASKPASS без раскрытия PAT"
                checked={settings.allowSandboxGitAuth !== false}
                onChange={(v) => patchField("allowSandboxGitAuth", v)}
              />
              <AdminToggleRow
                label="Автообновление общих серверных плагинов"
                checked={settings.serverPluginAutoUpdate !== false}
                onChange={(v) => patchField("serverPluginAutoUpdate", v)}
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-2 border-t border-white/[0.06] text-xs">
              <div>
                <label className="block text-[11px] text-zinc-400 mb-1">Таймаут команды песочницы (с)</label>
                <input
                  type="number"
                  min={10}
                  value={settings.sandboxCommandTimeoutSec}
                  onChange={(e) => patchField("sandboxCommandTimeoutSec", Math.max(10, Number(e.target.value) || 120))}
                  className="w-full rounded-xl bg-[#090a10] border border-white/[0.09] px-2.5 py-1.5 font-mono text-zinc-100"
                />
              </div>
              <div>
                <label className="block text-[11px] text-zinc-400 mb-1">Лимит вывода команды (КБ)</label>
                <input
                  type="number"
                  min={32}
                  value={settings.sandboxMaxOutputKb}
                  onChange={(e) => patchField("sandboxMaxOutputKb", Math.max(32, Number(e.target.value) || 256))}
                  className="w-full rounded-xl bg-[#090a10] border border-white/[0.09] px-2.5 py-1.5 font-mono text-zinc-100"
                />
              </div>
              <div>
                <label className="block text-[11px] text-zinc-400 mb-1">Таймаут подтверждения ПК (с)</label>
                <input
                  type="number"
                  min={30}
                  value={settings.pcApprovalTimeoutSec}
                  onChange={(e) => patchField("pcApprovalTimeoutSec", Math.max(30, Number(e.target.value) || 600))}
                  className="w-full rounded-xl bg-[#090a10] border border-white/[0.09] px-2.5 py-1.5 font-mono text-zinc-100"
                />
              </div>
              <div>
                <label className="block text-[11px] text-zinc-400 mb-1 flex items-center gap-1">
                  <Puzzle className="w-3 h-3 text-zinc-500" />
                  Проверка плагинов (мин)
                </label>
                <input
                  type="number"
                  min={15}
                  max={1440}
                  value={settings.pluginUpdateCheckIntervalMin ?? 60}
                  onChange={(e) =>
                    patchField(
                      "pluginUpdateCheckIntervalMin",
                      Math.max(15, Math.min(1440, Number(e.target.value) || 60))
                    )
                  }
                  className="w-full rounded-xl bg-[#090a10] border border-white/[0.09] px-2.5 py-1.5 font-mono text-zinc-100"
                />
              </div>
            </div>
          </AdminCard>
        </div>
      )}

      {/* ================================================================
          TAB 3: USERS, RBAC, API KEYS & SINGLE-PC BRIDGE BINDINGS
         ================================================================ */}
      {subTab === "users" && inspectedUser && (
        <DashboardView
          client={client}
          isAdmin={true}
          targetUser={inspectedUser}
          onBack={() => setInspectedUser(null)}
          onNavigate={onNavigate || (() => {})}
        />
      )}

      {subTab === "users" && !inspectedUser && (
        <div className="space-y-4">
          <AdminCard
            icon={<Plus className="w-4 h-4 text-violet-300 shrink-0" />}
            title="Создать пользователя"
            subtitle="Права доступа и автоматическая выдача стартового API-ключа"
          >
            <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end text-xs">
              <div className="md:col-span-4">
                <label className="block text-[11px] text-zinc-400 mb-1">Логин (username)</label>
                <input
                  value={newUsername}
                  onChange={(e) => setNewUsername(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && newUsername.trim()) handleCreateUser()
                  }}
                  placeholder="username"
                  className="w-full rounded-xl bg-[#090a10] border border-white/[0.1] px-3 py-2 text-zinc-100 placeholder:text-zinc-600"
                />
              </div>
              <div className="md:col-span-8">
                <div className="block text-[11px] text-zinc-400 mb-1">Разрешения</div>
                <div className="flex flex-wrap items-center gap-1.5">
                  {(
                    [
                      [newCanUseShared, setNewCanUseShared, "Общие аккаунты"],
                      [newCanAddOwn, setNewCanAddOwn, "Свои аккаунты"],
                      [newCanUseSandbox, setNewCanUseSandbox, "Песочница"],
                      [newCanUsePcBridge, setNewCanUsePcBridge, "PC Bridge (1 ПК)"],
                    ] as const
                  ).map(([val, setter, label]) => (
                    <button
                      key={label}
                      type="button"
                      onClick={() => setter(!val)}
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border text-xs cursor-pointer transition ${
                        val
                          ? "bg-white/[0.09] border-white/[0.18] text-white"
                          : "bg-[#090a10] border-white/[0.07] text-zinc-500 hover:text-zinc-300"
                      }`}
                    >
                      <span
                        className={`w-1.5 h-1.5 rounded-full ${val ? "bg-emerald-400" : "bg-zinc-600"}`}
                      />
                      <span>{label}</span>
                    </button>
                  ))}
                </div>
              </div>
            </div>
            <div>
              <button
                type="button"
                disabled={!newUsername.trim()}
                onClick={handleCreateUser}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-violet-600 hover:bg-violet-500 disabled:opacity-40 text-xs font-semibold text-white cursor-pointer transition"
              >
                <Plus className="w-3.5 h-3.5" /> Создать пользователя + ключ
              </button>
            </div>
          </AdminCard>

          <div className="space-y-3">
            {users.map((u) => {
              const titleText =
                u.displayName && u.displayName !== u.username
                  ? `${u.displayName} (@${u.username})`
                  : `@${u.username}`
              const permBusy = updatingPermUserId === u.id
              const unbindBusy = unbindingUserId === u.id
              return (
                <div
                  key={u.id}
                  className="lg-spotlight-card rounded-2xl border border-white/[0.08] bg-[#11121c]/92 overflow-hidden shadow-lg shadow-black/20"
                >
                  <div className="px-4 py-3.5 border-b border-white/[0.06] flex flex-wrap items-center justify-between gap-3">
                    <button
                      type="button"
                      onClick={() => setInspectedUser(u)}
                      className="lg-plain-hit flex-1 min-w-0 text-left group cursor-pointer"
                      title={`Открыть обзор квот пользователя @${u.username}`}
                    >
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-sm font-semibold text-white group-hover:text-violet-200 transition truncate">
                          {titleText}
                        </span>
                        <span
                          className={`text-[10px] px-1.5 py-0.5 rounded font-medium border ${
                            u.role === "admin"
                              ? "bg-violet-500/15 text-violet-200 border-violet-500/30"
                              : "bg-cyan-500/15 text-cyan-200 border-cyan-500/30"
                          }`}
                        >
                          {u.role === "admin" ? "Admin" : "User"}
                        </span>
                        <span className="inline-flex items-center gap-1 text-[11px] text-zinc-400 group-hover:text-zinc-200 transition">
                          <BarChart3 className="w-3 h-3" />
                          <span>Обзор квот</span>
                          <ChevronRight className="w-3 h-3" />
                        </span>
                      </div>
                    </button>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => setInspectedUser(u)}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-white/[0.06] hover:bg-white/[0.11] border border-white/[0.1] text-zinc-200 text-xs font-medium cursor-pointer transition"
                      >
                        <BarChart3 className="w-3.5 h-3.5 text-cyan-400" /> Квоты
                      </button>
                      {u.id !== "admin" && (
                        <>
                          <button
                            type="button"
                            onClick={() => handleIssueKey(u.id)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-violet-600/20 hover:bg-violet-600/35 border border-violet-500/30 text-violet-200 text-xs cursor-pointer"
                          >
                            <KeyRound className="w-3.5 h-3.5" /> Ключ
                          </button>
                          <button
                            type="button"
                            onClick={async () => {
                              try {
                                await client.del(`/api/users/${u.id}`)
                                toast.success(`Пользователь @${u.username} удалён`)
                                await loadAll()
                              } catch (err) {
                                toast.error(err, "Не удалось удалить пользователя")
                              }
                            }}
                            className="p-1.5 rounded-xl text-zinc-500 hover:text-rose-400 hover:bg-rose-500/10 cursor-pointer"
                            title="Удалить пользователя"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </>
                      )}
                    </div>
                  </div>

                  <div className="p-4 space-y-3">
                    {/* Bound PC Bridge status for this user (Single-PC lock) */}
                    <div className="rounded-xl bg-[#090a10] border border-white/[0.06] px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
                      <div className="flex items-center gap-2 min-w-0">
                        <Laptop className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
                        {u.boundPcBridge ? (
                          <div className="flex items-center gap-2 flex-wrap min-w-0">
                            <span
                              className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                                u.boundPcBridge.online ? "bg-emerald-400 shadow-[0_0_6px_#34d399]" : "bg-zinc-600"
                              }`}
                            />
                            <span className="font-medium text-zinc-100 truncate">
                              {u.boundPcBridge.hostname}
                            </span>
                            <span className="text-[10px] font-mono text-zinc-500">
                              {u.boundPcBridge.platform}/{u.boundPcBridge.arch}
                            </span>
                            <span className="text-[10px] text-zinc-500">
                              {u.boundPcBridge.online ? "Онлайн" : "Офлайн"}
                            </span>
                          </div>
                        ) : (
                          <span className="text-zinc-500">PC Bridge: ПК не привязан</span>
                        )}
                      </div>
                      {u.boundPcBridge && (
                        <button
                          type="button"
                          disabled={unbindBusy}
                          onClick={() => handleUnbindUserPc(u)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-rose-500/12 hover:bg-rose-500/22 border border-rose-500/30 text-[11px] font-medium text-rose-200 cursor-pointer disabled:opacity-50"
                        >
                          {unbindBusy ? (
                            <Loader2 className="w-3 h-3 animate-spin" />
                          ) : (
                            <Unlink className="w-3 h-3" />
                          )}
                          <span>Отвязать ПК</span>
                        </button>
                      )}
                    </div>

                    {u.id !== "admin" && (
                      <div className="flex flex-wrap items-center gap-1.5 text-xs">
                        {(
                          [
                            ["canUseSharedAccounts", "Общие аккаунты"],
                            ["canAddOwnAccounts", "Свои аккаунты"],
                            ["canUseSandbox", "Песочница"],
                            ["canUsePcBridge", "PC Bridge"],
                          ] as const
                        ).map(([permKey, label]) => {
                          const on = Boolean(u.quotas[permKey])
                          return (
                            <button
                              key={permKey}
                              type="button"
                              disabled={permBusy}
                              onClick={() => handleToggleUserPermission(u, permKey, !on)}
                              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-[11px] cursor-pointer transition disabled:opacity-50 ${
                                on
                                  ? "bg-white/[0.08] border-white/[0.16] text-zinc-100"
                                  : "bg-[#090a10] border-white/[0.06] text-zinc-500 hover:text-zinc-300"
                              }`}
                            >
                              <span className={`w-1.5 h-1.5 rounded-full ${on ? "bg-emerald-400" : "bg-zinc-600"}`} />
                              <span>{label}</span>
                            </button>
                          )
                        })}
                      </div>
                    )}

                    {u.id === "admin" ? (
                      <p className="text-xs text-zinc-500">
                        Мастер-ключ задаётся через <code>LESSGRAVITY_ADMIN_KEY</code> в <code>.env</code>.
                      </p>
                    ) : u.apiKeys.length === 0 ? (
                      <p className="text-xs text-zinc-500">Нет активных ключей</p>
                    ) : (
                      <div className="space-y-1.5">
                        {u.apiKeys.map((k) => (
                          <div
                            key={k.id}
                            className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[#090a10] border border-white/[0.05] px-3 py-2 text-xs font-mono"
                          >
                            <div className="flex items-center gap-2 min-w-0">
                              <span className="text-zinc-200">{k.keyPrefix}...</span>
                              <span className="text-zinc-500 truncate">{k.name}</span>
                              {k.revoked && (
                                <span className="text-[10px] px-1.5 py-0.5 rounded bg-rose-500/20 text-rose-300">
                                  REVOKED
                                </span>
                              )}
                            </div>
                            {!k.revoked && (
                              <button
                                type="button"
                                onClick={async () => {
                                  try {
                                    await client.del(`/api/api-keys/${k.id}`)
                                    toast.info("API-ключ отозван")
                                    await loadAll()
                                  } catch (err) {
                                    toast.error(err, "Не удалось отозвать ключ")
                                  }
                                }}
                                className="text-rose-400 hover:underline text-[11px] cursor-pointer"
                              >
                                Отозвать
                              </button>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              )
            })}
          </div>
        </div>
      )}

      {/* ================================================================
          TAB 4: SERVER ENGINE UPDATES & LOCAL DOCKER MANAGEMENT
         ================================================================ */}
      {subTab === "server" && settings && (
        <div className="space-y-4">
          {/* Compatibility Banner */}
          <div
            className={`rounded-2xl border p-4 flex flex-wrap items-center justify-between gap-3 ${
              versionsCompatible
                ? "border-emerald-500/30 bg-emerald-500/[0.07]"
                : "border-amber-500/40 bg-amber-500/[0.1]"
            }`}
          >
            <div className="flex items-start gap-3 min-w-0">
              {versionsCompatible ? (
                <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0 mt-0.5" />
              ) : (
                <AlertTriangle className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
              )}
              <div className="min-w-0">
                <div className="text-xs font-semibold text-white">
                  {versionsCompatible
                    ? `Сервер v${serverVersionDisplay} и клиент v${clientVersionDisplay} совместимы`
                    : `Несовместимые версии: сервер v${serverVersionDisplay} ↔ клиент v${clientVersionDisplay}`}
                </div>
                {!versionsCompatible && updateStatus?.reason && (
                  <p className="text-[11px] text-zinc-300 mt-0.5">{updateStatus.reason}</p>
                )}
              </div>
            </div>
            <button
              type="button"
              onClick={() => onRefreshUpdateStatus?.(true)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white/[0.07] hover:bg-white/[0.12] text-xs text-zinc-100 cursor-pointer shrink-0"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>Проверить релизы</span>
            </button>
          </div>

          <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
            {/* Server Docker Engine Updates */}
            <AdminCard
              icon={<ArrowUpCircle className="w-4 h-4 text-emerald-400 shrink-0" />}
              title="Обновление сервера (Docker Engine)"
              subtitle="Управление версией и автообновлением lessgravity-engine"
              badge={
                <span className="px-2 py-0.5 rounded-lg bg-emerald-500/15 border border-emerald-500/30 font-mono text-xs font-bold text-emerald-200">
                  v{serverVersionDisplay}
                </span>
              }
            >
              <div className="space-y-3 text-xs">
                <div className="space-y-1.5">
                  <label className="text-[11px] text-zinc-400">Режим автообновления сервера</label>
                  <select
                    value={
                      settings.serverAutoUpdatePolicy ||
                      updateStatus?.serverAutoUpdatePolicy ||
                      (settings.serverAutoUpdateEnabled === false ? "manual" : "incompatible_only")
                    }
                    onChange={(e) => handleServerAutoUpdatePolicy(e.target.value as AutoUpdatePolicy)}
                    className="w-full rounded-xl bg-[#090a10] border border-white/[0.09] px-3 py-2 text-xs text-zinc-100"
                  >
                    <option value="always">Всегда (каждый новый релиз)</option>
                    <option value="incompatible_only">При несовместимости (MAJOR)</option>
                    <option value="manual">Только вручную</option>
                  </select>
                </div>

                <div className="space-y-1.5">
                  <label className="text-[11px] text-zinc-400">Выбрать / сменить версию сервера</label>
                  <div className="flex gap-2">
                    <select
                      disabled={serverBusy}
                      value={selectedServerVer}
                      onChange={(e) => setSelectedServerVer(e.target.value)}
                      className="flex-1 min-w-0 rounded-xl bg-[#090a10] border border-white/[0.09] px-2.5 py-2 text-xs text-zinc-100 font-mono disabled:opacity-50"
                    >
                      <option value="latest">Последняя (v{latestEngineVer})</option>
                      {uniqueEngineVersions.map((r) => (
                        <option key={r.version} value={r.version}>
                          v{r.version}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      disabled={serverBusy || isServerUpToDate}
                      onClick={() => handleUpdateServerVersion()}
                      className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold shrink-0 transition ${
                        isServerUpToDate && !serverBusy
                          ? "bg-white/[0.06] border border-white/[0.08] text-zinc-400 cursor-not-allowed"
                          : "bg-emerald-600 hover:bg-emerald-500 text-white cursor-pointer disabled:opacity-50"
                      }`}
                    >
                      {serverBusy ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : isServerUpToDate ? (
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
                      ) : (
                        <ArrowUpCircle className="w-3.5 h-3.5" />
                      )}
                      <span>
                        {serverBusy
                          ? serverSelfUpdateProgress?.status === "restarting"
                            ? "Перезапуск..."
                            : serverSelfUpdateProgress?.percent
                              ? `${serverSelfUpdateProgress.percent}%`
                              : "Обновление..."
                          : isServerUpToDate
                            ? "Актуальна"
                            : canApplyServerDirectly
                              ? "Обновить"
                              : "План"}
                      </span>
                    </button>
                  </div>
                </div>

                {(() => {
                  const activeProg =
                    serverSelfUpdateProgress && serverSelfUpdateProgress.status !== "idle"
                      ? {
                          status: serverSelfUpdateProgress.status,
                          message: serverSelfUpdateProgress.error || serverSelfUpdateProgress.message,
                          image: serverSelfUpdateProgress.image,
                          percent: serverSelfUpdateProgress.percent,
                          isRunning: ["pulling", "preparing", "restarting"].includes(
                            serverSelfUpdateProgress.status
                          ),
                        }
                      : dockerUpdateProgress && dockerUpdateProgress.status !== "idle"
                        ? {
                            status: dockerUpdateProgress.status,
                            message: dockerUpdateProgress.error || dockerUpdateProgress.message,
                            image: dockerUpdateProgress.image,
                            percent: 0,
                            isRunning: ["pulling", "building", "recreating", "waiting_health"].includes(
                              dockerUpdateProgress.status
                            ),
                          }
                        : null
                  if (!activeProg) return null
                  return (
                    <div
                      className={`rounded-xl border p-3 space-y-1.5 text-[11px] ${
                        activeProg.status === "done"
                          ? "border-emerald-500/35 bg-emerald-500/10 text-emerald-200"
                          : activeProg.status === "error"
                            ? "border-rose-500/35 bg-rose-500/10 text-rose-200"
                            : "border-emerald-500/25 bg-emerald-500/[0.07] text-emerald-100"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          {activeProg.isRunning && <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />}
                          <span className="leading-snug">{activeProg.message}</span>
                        </div>
                        {activeProg.isRunning && activeProg.percent > 0 && (
                          <span className="font-mono text-[10px] font-semibold text-emerald-300 shrink-0">
                            {activeProg.percent}%
                          </span>
                        )}
                      </div>
                      {activeProg.isRunning && (
                        <div className="h-1.5 w-full rounded-full bg-black/40 overflow-hidden">
                          <div
                            className="h-full bg-emerald-400 transition-[width] duration-300"
                            style={{ width: `${Math.max(8, Math.min(100, activeProg.percent || 14))}%` }}
                          />
                        </div>
                      )}
                    </div>
                  )
                })()}

                {serverUpdateCommands && serverUpdateCommands.length > 0 && (
                  <div className="rounded-xl border border-white/[0.08] bg-[#090a10] p-3 space-y-2">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="font-medium text-zinc-300">Команды обновления Docker-хоста</span>
                      <button
                        type="button"
                        onClick={() => {
                          navigator.clipboard.writeText(serverUpdateCommands.join(" && "))
                          toast.success("Команда скопирована")
                        }}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-white/[0.06] hover:bg-white/[0.1] text-zinc-300 cursor-pointer"
                      >
                        <Copy className="w-3 h-3" /> Копировать
                      </button>
                    </div>
                    <pre className="text-[11px] font-mono text-emerald-300 bg-black/40 rounded-lg p-2.5 overflow-x-auto">
                      {serverUpdateCommands.join("\n")}
                    </pre>
                  </div>
                )}
              </div>
            </AdminCard>

            {/* Local Docker Container Controls (Desktop + Local Docker) */}
            {isElectron ? (
              <AdminCard
                icon={<Container className="w-4 h-4 text-cyan-400 shrink-0" />}
                title="Локальный Docker контейнер"
                subtitle={`${dockerStatus?.containerName || "lessgravity-engine-local"} · ${dockerStatus?.containerStatus || "unknown"}`}
                badge={
                  <span
                    className={`px-2 py-0.5 rounded-md font-mono text-[10.5px] border ${
                      dockerStatus?.containerRunning
                        ? "bg-emerald-500/15 border-emerald-500/30 text-emerald-300"
                        : "bg-white/[0.05] border-white/[0.1] text-zinc-400"
                    }`}
                  >
                    {dockerStatus?.bindHost || "0.0.0.0"}:{dockerStatus?.port || 8787}
                  </span>
                }
              >
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => handleDockerAction("start")}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-600/20 hover:bg-emerald-600/30 border border-emerald-500/35 text-xs text-emerald-200 cursor-pointer"
                  >
                    <Play className="w-3.5 h-3.5" /> Start
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDockerAction("restart")}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-amber-600/20 hover:bg-amber-600/30 border border-amber-500/35 text-xs text-amber-200 cursor-pointer"
                  >
                    <RefreshCw className="w-3.5 h-3.5" /> Restart
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDockerAction("stop")}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-rose-600/20 hover:bg-rose-600/30 border border-rose-500/35 text-xs text-rose-200 cursor-pointer"
                  >
                    <Square className="w-3.5 h-3.5" /> Stop
                  </button>
                  <button
                    type="button"
                    disabled={togglingDockerLan || !dockerStatus?.daemonRunning}
                    onClick={() => handleToggleDockerLan()}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-xs cursor-pointer disabled:opacity-40 ${
                      dockerStatus?.lanExposed
                        ? "bg-emerald-500/15 border-emerald-500/35 text-emerald-200"
                        : "bg-white/[0.06] border-white/[0.12] text-zinc-200"
                    }`}
                  >
                    {dockerStatus?.lanExposed ? "LAN: 0.0.0.0 (Вкл)" : "LAN: Выкл (127.0.0.1)"}
                  </button>
                  <button
                    type="button"
                    onClick={handleLoadDockerLogs}
                    className="px-3 py-1.5 rounded-xl bg-white/[0.06] hover:bg-white/[0.1] border border-white/[0.09] text-xs text-zinc-200 cursor-pointer"
                  >
                    Логи контейнера
                  </button>
                </div>

                {dockerLogs && (
                  <pre className="mt-2 max-h-56 overflow-auto rounded-xl bg-[#090a10] border border-white/[0.08] p-3 text-[11px] font-mono text-zinc-300 whitespace-pre-wrap">
                    {dockerLogs}
                  </pre>
                )}
              </AdminCard>
            ) : (
              <AdminCard
                icon={<Database className="w-4 h-4 text-cyan-400 shrink-0" />}
                title="Среда выполнения сервера"
                subtitle="Информация о подключённом Lessgravity Engine"
              >
                <div className="space-y-2 text-xs">
                  <div className="flex items-center justify-between py-1.5 border-b border-white/[0.05]">
                    <span className="text-zinc-400">Имя сервера</span>
                    <span className="font-medium text-zinc-100">{settings.serverName}</span>
                  </div>
                  <div className="flex items-center justify-between py-1.5 border-b border-white/[0.05]">
                    <span className="text-zinc-400">База данных</span>
                    <span className="font-mono text-cyan-300">
                      {dbInfo?.backend === "postgres" ? "PostgreSQL" : "PGlite"}
                    </span>
                  </div>
                  <div className="flex items-center justify-between py-1.5">
                    <span className="text-zinc-400">Режим развёртывания</span>
                    <span className="font-mono text-zinc-200">
                      {isLocalDeploy ? "Local Docker" : "Remote Server / VPS"}
                    </span>
                  </div>
                </div>
              </AdminCard>
            )}
          </div>
        </div>
      )}

      {/* ================================================================
          TAB 5: SECURITY AUDIT LOG
         ================================================================ */}
      {subTab === "audit" && (
        <AdminCard
          icon={<Shield className="w-4 h-4 text-zinc-300 shrink-0" />}
          title={`Журнал аудита безопасности (${auditLogs.length})`}
          subtitle="История административных действий, выдачи ключей и привязки ПК"
        >
          <div className="overflow-auto max-h-[520px] pr-1">
            <table className="w-full text-left text-xs font-mono">
              <thead className="sticky top-0 bg-[#131422] z-10 shadow-[0_4px_12px_rgba(0,0,0,0.55)]">
                <tr className="border-b border-white/[0.15] text-zinc-300">
                  <th className="py-2 pr-3 whitespace-nowrap">Время</th>
                  <th className="py-2 pr-3 whitespace-nowrap">Актор</th>
                  <th className="py-2 pr-3 whitespace-nowrap">Действие</th>
                  <th className="py-2 pr-3 whitespace-nowrap">Объект</th>
                  <th className="py-2 whitespace-nowrap">IP</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.05] text-[11px]">
                {auditLogs.map((a) => (
                  <tr key={a.id}>
                    <td className="py-2 pr-3 text-zinc-500 whitespace-nowrap">
                      {new Date(a.timestamp).toLocaleString()}
                    </td>
                    <td className="py-2 pr-3 text-violet-300 whitespace-nowrap">{a.actor_user_id}</td>
                    <td className="py-2 pr-3 text-zinc-200 whitespace-nowrap">{a.action}</td>
                    <td className="py-2 pr-3 text-zinc-400 whitespace-nowrap">
                      {a.target_type} {a.target_id}
                    </td>
                    <td className="py-2 text-zinc-500 whitespace-nowrap">{a.ip_address}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </AdminCard>
      )}
    </div>
  )
}
