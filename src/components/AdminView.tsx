import { useEffect, useState } from "react"
import {
  AlertTriangle,
  ArrowUpCircle,
  BarChart3,
  Bot,
  CalendarClock,
  Check,
  CheckCircle2,
  ChevronRight,
  Clock,
  Container,
  Copy,
  Database,
  Globe,
  Infinity as InfinityIcon,
  KeyRound,
  Laptop,
  Loader2,
  Minus,
  Pencil,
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
  X,
} from "lucide-react"
import type { EngineApiClient } from "../api"
import { useI18n } from "../i18n"
import { toast } from "../toast"
import type {
  AuthMeResponse,
  AutoUpdatePolicy,
  OnlinePcBridgeClient,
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
  monthlyTokensUsed?: number
  notes: string
  onlinePcs?: OnlinePcBridgeClient[]
  apiKeys: Array<{
    id: string
    name: string
    keyPrefix: string
    revoked: boolean
    expiresAt: string | null
    lastUsedAt: string | null
    createdAt: string
  }>
}

const TOKEN_LIMIT_STEP = 10_000_000

function formatCompactTokens(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return "0"
  if (value >= 1_000_000_000) {
    const b = value / 1_000_000_000
    return `${Number.isInteger(b) ? b : b.toFixed(2).replace(/\.?0+$/, "")}B`
  }
  if (value >= 1_000_000) {
    const m = value / 1_000_000
    return `${Number.isInteger(m) ? m : m.toFixed(1).replace(/\.0$/, "")}M`
  }
  if (value >= 1_000) {
    const k = value / 1_000
    return `${Number.isInteger(k) ? k : k.toFixed(1).replace(/\.0$/, "")}K`
  }
  return String(Math.floor(value))
}

function toDatetimeLocalValue(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0")
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`
}

function localDatetimeToIso(localVal: string): string | null {
  const trimmed = localVal.trim()
  if (!trimmed) return null
  const ms = Date.parse(trimmed)
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null
}

function formatKeyExpiryDate(iso: string, locale: string): string {
  const d = new Date(iso)
  if (!Number.isFinite(d.getTime())) return iso
  return d.toLocaleString(locale, {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  })
}

function TokenLimitStepper({
  value,
  onChange,
  disabled,
  compact,
}: {
  value: number
  onChange: (next: number) => void
  disabled?: boolean
  compact?: boolean
}) {
  const { L } = useI18n()
  const safeVal = Number.isFinite(value) && value > 0 ? Math.floor(value) : 0
  const isUnlimited = safeVal === 0

  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <button
        type="button"
        disabled={disabled}
        onClick={() => onChange(isUnlimited ? TOKEN_LIMIT_STEP : 0)}
        title={
          isUnlimited
            ? L("Задать лимит (10M токенов)", "Set limit (10M tokens)")
            : L("Поставить 0 (без лимита / бесконечно)", "Set 0 (unlimited)")
        }
        className={`inline-flex items-center gap-1 px-2 ${compact ? "py-1" : "py-1.5"} rounded-xl border text-[11px] font-medium cursor-pointer transition disabled:opacity-45 ${
          isUnlimited
            ? "bg-emerald-500/15 border-emerald-500/35 text-emerald-200"
            : "bg-white/[0.04] hover:bg-white/[0.09] border-white/[0.09] text-zinc-400 hover:text-zinc-100"
        }`}
      >
        <InfinityIcon className="w-3.5 h-3.5" />
        <span>0</span>
      </button>

      <div className="inline-flex items-center rounded-xl bg-[#090a10] border border-white/[0.1] overflow-hidden">
        <button
          type="button"
          disabled={disabled || safeVal <= 0}
          onClick={() => onChange(Math.max(0, safeVal - TOKEN_LIMIT_STEP))}
          title={L("Уменьшить на 10 000 000 токенов (-10M)", "Decrease by 10,000,000 tokens (-10M)")}
          className={`px-2 ${compact ? "py-1" : "py-1.5"} text-zinc-300 hover:bg-white/[0.08] hover:text-white disabled:opacity-35 disabled:hover:bg-transparent cursor-pointer transition border-r border-white/[0.08]`}
        >
          <Minus className="w-3.5 h-3.5" />
        </button>
        <input
          type="number"
          min={0}
          step={TOKEN_LIMIT_STEP}
          disabled={disabled}
          value={safeVal}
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
          className={`${compact ? "w-28 py-1" : "w-32 py-1.5"} bg-transparent px-2 text-xs text-zinc-100 text-right font-mono focus:outline-none`}
        />
        <button
          type="button"
          disabled={disabled}
          onClick={() => onChange(safeVal + TOKEN_LIMIT_STEP)}
          title={L("Увеличить на 10 000 000 токенов (+10M)", "Increase by 10,000,000 tokens (+10M)")}
          className={`px-2 ${compact ? "py-1" : "py-1.5"} text-zinc-300 hover:bg-white/[0.08] hover:text-white disabled:opacity-35 cursor-pointer transition border-l border-white/[0.08]`}
        >
          <Plus className="w-3.5 h-3.5" />
        </button>
      </div>

      <span className="text-[11px] font-mono text-zinc-400">
        {isUnlimited
          ? L("∞ без лимита", "∞ unlimited")
          : `${formatCompactTokens(safeVal)} ${L("ток.", "tok")}`}
      </span>
    </div>
  )
}

function KeyExpiryPicker({
  value,
  onChange,
  disabled,
}: {
  value: string
  onChange: (nextLocalDatetime: string) => void
  disabled?: boolean
}) {
  const { L } = useI18n()
  const presets = [
    { days: 0, label: L("Бессрочно", "Never") },
    { days: 7, label: L("7 дн.", "7d") },
    { days: 30, label: L("30 дн.", "30d") },
    { days: 90, label: L("90 дн.", "90d") },
    { days: 365, label: L("1 год", "1y") },
  ]
  const applyPreset = (days: number) => {
    if (days <= 0) {
      onChange("")
      return
    }
    const target = new Date(Date.now() + days * 24 * 60 * 60 * 1000)
    onChange(toDatetimeLocalValue(target))
  }

  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <div className="flex flex-wrap items-center gap-1">
        {presets.map((p) => {
          const isNeverActive = p.days === 0 && !value
          return (
            <button
              key={p.days}
              type="button"
              disabled={disabled}
              onClick={() => applyPreset(p.days)}
              className={`px-2 py-1 rounded-lg border text-[11px] cursor-pointer transition disabled:opacity-45 ${
                isNeverActive
                  ? "bg-emerald-500/15 border-emerald-500/35 text-emerald-200"
                  : "bg-[#090a10] border-white/[0.08] text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.06]"
              }`}
            >
              {p.label}
            </button>
          )
        })}
      </div>
      <div className="inline-flex items-center gap-1 rounded-xl bg-[#090a10] border border-white/[0.1] px-2 py-1">
        <CalendarClock className="w-3.5 h-3.5 text-zinc-500 shrink-0" />
        <input
          type="datetime-local"
          disabled={disabled}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          className="bg-transparent text-[11px] font-mono text-zinc-100 focus:outline-none [color-scheme:dark]"
        />
        {value && (
          <button
            type="button"
            disabled={disabled}
            onClick={() => onChange("")}
            title={L("Убрать срок действия (бессрочный ключ)", "Clear expiration (never expires)")}
            className="text-zinc-500 hover:text-zinc-200 cursor-pointer"
          >
            <X className="w-3 h-3" />
          </button>
        )}
      </div>
    </div>
  )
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
  const { L } = useI18n()
  const isUnlimited = value === 0
  return (
    <div className="flex flex-wrap sm:flex-nowrap items-center justify-between gap-2.5 sm:gap-4 py-2.5 border-b border-white/[0.05] last:border-b-0">
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2 flex-wrap">
          <span className="text-xs font-medium text-zinc-100">{label}</span>
          {isUnlimited && (
            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-emerald-500/15 border border-emerald-500/30 text-[10px] font-medium text-emerald-300">
              <InfinityIcon className="w-3 h-3" />
              {L("Без лимита", "Unlimited")}
            </span>
          )}
        </div>
        {desc && <div className="text-[11px] text-zinc-500 mt-0.5 leading-snug">{desc}</div>}
      </div>
      <div className="flex items-center gap-1.5 shrink-0">
        <button
          type="button"
          onClick={() => onChange(isUnlimited ? defaultNonZero : 0)}
          title={
            isUnlimited
              ? L(`Поставить числовой лимит (${defaultNonZero})`, `Set numeric limit (${defaultNonZero})`)
              : L("Поставить 0 (бесконечный лимит)", "Set 0 (unlimited)")
          }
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
  const { L, locale } = useI18n()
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
  const [freshKey, setFreshKey] = useState<{ key: string; name?: string; expiresAt?: string | null } | null>(null)
  const [copiedKey, setCopiedKey] = useState(false)

  // New user form
  const [newUsername, setNewUsername] = useState("")
  const [newMaxMonthlyTokens, setNewMaxMonthlyTokens] = useState(0)
  const [newInitialKeyName, setNewInitialKeyName] = useState("")
  const [newInitialKeyExpiry, setNewInitialKeyExpiry] = useState("")
  const [newCanUseShared, setNewCanUseShared] = useState(true)
  const [newCanAddOwn, setNewCanAddOwn] = useState(true)
  const [newCanUseSandbox, setNewCanUseSandbox] = useState(true)
  const [newCanUsePcBridge, setNewCanUsePcBridge] = useState(true)

  // Per-user inline token limit & key issuance drafts
  const [tokenLimitDrafts, setTokenLimitDrafts] = useState<Record<string, number>>({})
  const [savingTokenLimitUserId, setSavingTokenLimitUserId] = useState<string | null>(null)
  const [issuingKeyForUserId, setIssuingKeyForUserId] = useState<string | null>(null)
  const [newKeyName, setNewKeyName] = useState("")
  const [newKeyExpiry, setNewKeyExpiry] = useState("")
  const [issuingKeyBusy, setIssuingKeyBusy] = useState(false)
  const [editingKeyId, setEditingKeyId] = useState<string | null>(null)
  const [editingKeyName, setEditingKeyName] = useState("")
  const [renamingKeyBusy, setRenamingKeyBusy] = useState(false)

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
      toast.success(L("Настройки сервера применены", "Server settings saved"))
    } catch (err) {
      toast.error(err, L("Не удалось сохранить настройки сервера", "Failed to save server settings"))
    } finally {
      setSaving(false)
    }
  }

  async function handleClearCooldowns() {
    try {
      await client.post("/api/admin/clear-cooldowns")
      toast.success(L("Все cooldown-блокировки и кэш DoH сброшены", "All cooldowns and DoH cache cleared"))
    } catch (err) {
      toast.error(err, L("Ошибка сброса cooldown", "Failed to clear cooldowns"))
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
          ? L("Автообновление сервера: Всегда", "Server auto-update: Always")
          : nextPolicy === "incompatible_only"
            ? L("Автообновление сервера: При несовместимости", "Server auto-update: On incompatibility")
            : L("Автообновление сервера отключено", "Server auto-update disabled")
      )
    } catch (err) {
      toast.error(err, L("Не удалось обновить политику автообновления сервера", "Failed to update server auto-update policy"))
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
      toast.info(L("Обновление сервера уже выполняется", "Server update is already in progress"), { id: "lg:docker-update" })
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
          target === "latest"
            ? L("Обновление сервера до последней версии...", "Updating server to latest version...")
            : L(`Обновление сервера до v${target}...`, `Updating server to v${target}...`),
          { id: "lg:docker-update" }
        )
        const res = await window.lessgravityDesktop.dockerUpdateVersion(target)
        if (res.ok) {
          toast.success(L(`Сервер обновлён (${res.image})`, `Server updated (${res.image})`), { id: tid })
          await onRefreshUpdateStatus?.(true)
        } else {
          toast.error(res.error || L("Ошибка обновления сервера", "Server update failed"), { id: tid })
        }
      } else {
        const tid = toast.loading(L("Подготовка команд обновления...", "Preparing update commands..."), { id: "lg:docker-update" })
        const plan = await client.post<{ dockerCommands: string[]; image: string }>(
          "/api/updates/plan-server",
          { targetVersion: target }
        )
        setServerUpdateCommands(plan.dockerCommands || [])
        toast.success(
          L(`Команда обновления до ${plan.image} готова ниже`, `Update command for ${plan.image} is ready below`),
          { id: tid }
        )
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
      const initialKeyExpiresAt = localDatetimeToIso(newInitialKeyExpiry)
      const res = await client.post<{
        initialApiKey: { key: string; name?: string; expiresAt?: string | null } | null
      }>("/api/users", {
        username,
        displayName: username,
        role: "user",
        createInitialKey: true,
        initialKeyName: newInitialKeyName.trim() || undefined,
        initialKeyExpiresAt,
        quotas: {
          maxDailyTokens: 0,
          maxMonthlyTokens: Math.max(0, Math.floor(newMaxMonthlyTokens || 0)),
          allowedProviders: ["*"],
          allowedModels: ["*"],
          canUseSharedAccounts: newCanUseShared,
          canAddOwnAccounts: newCanAddOwn,
          canUseSandbox: newCanUseSandbox,
          canUsePcBridge: newCanUsePcBridge,
          canManageOwnProxies: true,
        },
      })
      if (res.initialApiKey?.key) {
        setFreshKey({
          key: res.initialApiKey.key,
          name: res.initialApiKey.name,
          expiresAt: res.initialApiKey.expiresAt ?? initialKeyExpiresAt,
        })
      }
      setNewUsername("")
      setNewMaxMonthlyTokens(0)
      setNewInitialKeyName("")
      setNewInitialKeyExpiry("")
      toast.success(L(`Пользователь @${username} создан и ключ выдан`, `User @${username} created and API key issued`))
      await loadAll()
    } catch (err) {
      toast.error(err, L("Не удалось создать пользователя", "Failed to create user"))
    }
  }

  async function handleSaveUserTokenLimit(u: UserRecord, nextLimit: number) {
    const sanitized = Math.max(0, Math.floor(Number(nextLimit) || 0))
    setSavingTokenLimitUserId(u.id)
    try {
      const nextQuotas: UserQuotas = {
        ...u.quotas,
        maxMonthlyTokens: sanitized,
      }
      await client.patch(`/api/users/${u.id}`, { quotas: nextQuotas })
      setUsers((prev) => prev.map((x) => (x.id === u.id ? { ...x, quotas: nextQuotas } : x)))
      setTokenLimitDrafts((prev) => {
        const next = { ...prev }
        delete next[u.id]
        return next
      })
      toast.success(
        sanitized === 0
          ? L(`Лимит токенов @${u.username}: без лимита (∞)`, `Token limit for @${u.username}: unlimited (∞)`)
          : L(
              `Лимит токенов @${u.username}: ${formatCompactTokens(sanitized)} / мес`,
              `Token limit for @${u.username}: ${formatCompactTokens(sanitized)} / mo`
            )
      )
    } catch (err) {
      toast.error(err, L("Не удалось обновить лимит токенов", "Failed to update token limit"))
    } finally {
      setSavingTokenLimitUserId(null)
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
        allowedModels: u.quotas.allowedModels?.length ? u.quotas.allowedModels : ["*"],
        [key]: nextValue,
      }
      await client.patch(`/api/users/${u.id}`, { quotas: nextQuotas })
      setUsers((prev) => prev.map((x) => (x.id === u.id ? { ...x, quotas: nextQuotas } : x)))
    } catch (err) {
      toast.error(err, L("Не удалось обновить права доступа", "Failed to update permissions"))
    } finally {
      setUpdatingPermUserId(null)
    }
  }

  async function handleUnbindUserPc(u: UserRecord, clientId?: string) {
    setUnbindingUserId(u.id)
    try {
      await client.del(
        `/api/users/${u.id}/pc-bridge/binding${clientId ? `?clientId=${encodeURIComponent(clientId)}` : ""}`
      )
      setUsers((prev) =>
        prev.map((x) =>
          x.id === u.id
            ? {
                ...x,
                onlinePcs: clientId ? (x.onlinePcs || []).filter((c) => c.clientId !== clientId) : [],
              }
            : x
        )
      )
      toast.success(L(`PC Bridge отключён у @${u.username}`, `Disconnected PC Bridge for @${u.username}`))
    } catch (err) {
      toast.error(err, L("Не удалось отключить ПК", "Failed to disconnect PC"))
    } finally {
      setUnbindingUserId(null)
    }
  }

  async function handleIssueKey(userId: string, customName?: string, localExpiry?: string) {
    setIssuingKeyBusy(true)
    try {
      const expiresAt = localExpiry ? localDatetimeToIso(localExpiry) : null
      const res = await client.post<{ key: string; name?: string; expiresAt?: string | null }>(
        `/api/users/${userId}/api-keys`,
        {
          name: customName?.trim() || undefined,
          expiresAt,
        }
      )
      setFreshKey({ key: res.key, name: res.name, expiresAt: res.expiresAt ?? expiresAt })
      setIssuingKeyForUserId(null)
      setNewKeyName("")
      setNewKeyExpiry("")
      toast.success(L("Новый API-ключ выдан", "New API key issued"))
      await loadAll()
    } catch (err) {
      toast.error(err, L("Не удалось выдать ключ", "Failed to issue API key"))
    } finally {
      setIssuingKeyBusy(false)
    }
  }

  async function handleRenameKey(keyId: string) {
    const trimmed = editingKeyName.trim()
    if (!trimmed) return
    setRenamingKeyBusy(true)
    try {
      const res = await client.patch<{ name: string }>(`/api/api-keys/${keyId}`, { name: trimmed })
      const finalName = res?.name || trimmed
      setUsers((prev) =>
        prev.map((u) => ({
          ...u,
          apiKeys: u.apiKeys.map((k) => (k.id === keyId ? { ...k, name: finalName } : k)),
        }))
      )
      setEditingKeyId(null)
      setEditingKeyName("")
      toast.success(L("Название ключа обновлено", "API key renamed"))
    } catch (err) {
      toast.error(err, L("Не удалось переименовать ключ", "Failed to rename API key"))
    } finally {
      setRenamingKeyBusy(false)
    }
  }

  async function handleDockerAction(action: "start" | "stop" | "restart") {
    if (!window.lessgravityDesktop) return
    const tid = toast.loading(L(`Docker: выполняется ${action}...`, `Docker: running ${action}...`))
    try {
      const res = await window.lessgravityDesktop.dockerControl(action)
      const st = await window.lessgravityDesktop.dockerStatus()
      setDockerStatus(st)
      if (res.ok) {
        toast.success(L(`Docker контейнер: ${action} выполнено`, `Docker container: ${action} completed`), { id: tid })
      } else {
        toast.error(
          res.output || L(`Команда ${action} завершилась с ошибкой`, `Command ${action} failed`),
          { id: tid }
        )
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
      targetExpose
        ? L("Открытие порта API в локальную сеть...", "Exposing API port to LAN...")
        : L("Закрытие внешнего порта (127.0.0.1)...", "Restricting API port to localhost (127.0.0.1)...")
    )
    try {
      const res = await window.lessgravityDesktop.dockerSetNetworkExposure({ exposeLan: targetExpose })
      if (res.status) setDockerStatus(res.status)
      if (res.ok) {
        toast.success(
          targetExpose
            ? L(
                `Порт открыт в LAN (${res.status.lanUrls?.[0] || `0.0.0.0:${res.status.port || 8787}`})`,
                `Port exposed on LAN (${res.status.lanUrls?.[0] || `0.0.0.0:${res.status.port || 8787}`})`
              )
            : L("Порт закрыт для сети (только 127.0.0.1)", "Port restricted to localhost (127.0.0.1 only)"),
          { id: tid }
        )
      } else {
        toast.error(res.error || L("Не удалось изменить проброс порта", "Failed to change port binding"), { id: tid })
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
      toast.error(err, L("Не удалось загрузить логи контейнера", "Failed to load container logs"))
    }
  }

  if (loading && !settings) {
    return (
      <BootSplash
        variant="panel"
        title={L("Админка сервера", "Server Admin")}
        subtitle={L("Загрузка конфигурации и пользователей...", "Loading configuration and users...")}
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
              <h1 className="text-base sm:text-xl font-bold text-white tracking-tight">
                {L("Админка сервера", "Server Admin")}
              </h1>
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
              {L(
                "Глобальная конфигурация движка, лимиты, пользователи, ПК и обновления сервера",
                "Global engine configuration, limits, users, connected PCs, and server updates"
              )}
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
              <span>{L("Сохранить", "Save")}</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              loadAll().catch(() => {})
              onRefreshUpdateStatus?.(true).catch(() => {})
            }}
            className="p-2 rounded-xl bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.09] text-zinc-300 cursor-pointer transition"
            title={L("Обновить данные", "Refresh data")}
          >
            <RefreshCw className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Sub-navigation Tabs */}
      <div className="flex rounded-2xl border border-white/[0.08] bg-[#0c0d14] p-1 gap-1 max-w-full overflow-x-auto no-scrollbar">
        {(
          [
            ["gateway", L("Шлюз и сеть", "Gateway & Network"), Globe],
            ["agents", L("Агенты и песочница", "Agents & Sandbox"), Bot],
            ["users", L("Пользователи и ПК", "Users & PCs"), Users],
            ["server", L("Сервер и Docker", "Server & Docker"), Server],
            ["audit", L("Аудит", "Audit"), Shield],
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
            <div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-amber-200">
              <span>
                {L(
                  "Новый пользовательский API-ключ (сохраните сейчас — повторно он не показывается):",
                  "New user API key (save it now — it will not be shown again):"
                )}
              </span>
              {freshKey.name && (
                <span className="px-2 py-0.5 rounded-md bg-amber-500/20 border border-amber-400/35 font-mono text-[11px] text-amber-100">
                  {freshKey.name}
                </span>
              )}
            </div>
            <button
              type="button"
              onClick={() => setFreshKey(null)}
              className="text-[11px] text-amber-300/70 hover:text-amber-100 cursor-pointer"
            >
              {L("Скрыть", "Hide")}
            </button>
          </div>
          <div className="flex flex-wrap sm:flex-nowrap items-center gap-2">
            <code className="flex-1 min-w-0 rounded-xl bg-black/50 px-3 py-2 text-xs font-mono text-white break-all">
              {freshKey.key}
            </code>
            <button
              type="button"
              onClick={() => {
                navigator.clipboard.writeText(freshKey.key)
                setCopiedKey(true)
                setTimeout(() => setCopiedKey(false), 1500)
              }}
              className="px-3 py-2 rounded-xl bg-amber-600 hover:bg-amber-500 text-xs font-semibold text-white inline-flex items-center gap-1.5 cursor-pointer shrink-0"
            >
              {copiedKey ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
              {L("Копировать", "Copy")}
            </button>
          </div>
          {freshKey.expiresAt && (
            <div className="text-[11px] text-amber-200/80 flex items-center gap-1.5">
              <Clock className="w-3.5 h-3.5 shrink-0" />
              <span>
                {L("Действует до", "Expires")}: {formatKeyExpiryDate(freshKey.expiresAt, locale)}
              </span>
            </div>
          )}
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
                  <span>{L("База данных: PostgreSQL", "Database: PostgreSQL")}</span>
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
              <span>{L("Сбросить cooldown и DNS-кэш", "Clear cooldowns & DNS cache")}</span>
            </button>
          </div>

          <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
            {/* Routing & Self-Healing */}
            <AdminCard
              icon={<Server className="w-4 h-4 text-zinc-300 shrink-0" />}
              title={L("Шлюз, ротация и самоисцеление", "Gateway, Rotation & Self-Healing")}
              subtitle={L("Глобальные параметры маршрутизации запросов к моделям", "Global routing settings for model requests")}
            >
              <div className="space-y-3 text-xs">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] text-zinc-400 mb-1">{L("Имя сервера", "Server name")}</label>
                    <input
                      value={settings.serverName}
                      onChange={(e) => patchField("serverName", e.target.value)}
                      className="w-full rounded-xl bg-[#090a10] border border-white/[0.1] px-3 py-2 text-zinc-100"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-zinc-400 mb-1">
                      {L("Стратегия ротации по умолчанию", "Default rotation strategy")}
                    </label>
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
                      <option value="highest_quota">{L("Максимальный остаток квоты", "Highest remaining quota")}</option>
                      <option value="tiered_priority">{L("Приоритет тарифов (Ultra/Max/Pro)", "Tier priority (Ultra/Max/Pro)")}</option>
                      <option value="round_robin">Round Robin</option>
                      <option value="lowest_latency">{L("Минимальная задержка", "Lowest latency")}</option>
                    </select>
                  </div>
                </div>

                <div>
                  <AdminToggleRow
                    label={L("Авто-ротация аккаунтов при 429 (Rate Limit)", "Auto-rotate accounts on 429 (Rate Limit)")}
                    checked={settings.autoRotateOn429}
                    onChange={(v) => patchField("autoRotateOn429", v)}
                  />
                  <AdminToggleRow
                    label={L("Автообновление OAuth токенов при 401", "Auto-refresh OAuth tokens on 401")}
                    checked={settings.autoRefreshOn401}
                    onChange={(v) => patchField("autoRefreshOn401", v)}
                  />
                  <AdminToggleRow
                    label={L("Пропускать аккаунт при 403 Forbidden", "Skip account on 403 Forbidden")}
                    checked={settings.autoSkipOn403}
                    onChange={(v) => patchField("autoSkipOn403", v)}
                  />
                  <AdminToggleRow
                    label={L("Даунгрейд фоновых задач на лёгкую модель", "Downgrade background tasks to a lightweight model")}
                    checked={settings.backgroundDowngradeEnabled}
                    onChange={(v) => patchField("backgroundDowngradeEnabled", v)}
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-1">
                  <div>
                    <label className="block text-[11px] text-zinc-400 mb-1">{L("429 Cooldown (с)", "429 Cooldown (s)")}</label>
                    <input
                      type="number"
                      min={0}
                      value={settings.rateLimitCooldownSec}
                      onChange={(e) => patchField("rateLimitCooldownSec", Math.max(0, Number(e.target.value) || 0))}
                      className="w-full rounded-xl bg-[#090a10] border border-white/[0.1] px-2.5 py-1.5 font-mono text-zinc-100"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-zinc-400 mb-1">{L("403 Cooldown (с)", "403 Cooldown (s)")}</label>
                    <input
                      type="number"
                      min={0}
                      value={settings.forbiddenCooldownSec}
                      onChange={(e) => patchField("forbiddenCooldownSec", Math.max(0, Number(e.target.value) || 0))}
                      className="w-full rounded-xl bg-[#090a10] border border-white/[0.1] px-2.5 py-1.5 font-mono text-zinc-100"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-zinc-400 mb-1">{L("Модель даунгрейда", "Downgrade model")}</label>
                    <input
                      value={settings.backgroundDowngradeModel}
                      onChange={(e) => patchField("backgroundDowngradeModel", e.target.value)}
                      placeholder={L("пусто = выкл", "empty = off")}
                      className="w-full rounded-xl bg-[#090a10] border border-white/[0.1] px-2.5 py-1.5 font-mono text-zinc-100 placeholder:text-zinc-600"
                    />
                  </div>
                </div>
              </div>
            </AdminCard>

            {/* Network, Proxy, DoH & LAN */}
            <AdminCard
              icon={<Globe className="w-4 h-4 text-cyan-400 shrink-0" />}
              title={L("Сеть, прокси, обход и логи", "Network, Proxies, Bypass & Logs")}
              subtitle={L("VPN-роутеры, Smart-DNS, DoH, фоновые проверки и LAN-доступ", "VPN routers, Smart-DNS, DoH, background checks & LAN access")}
            >
              <div className="space-y-3 text-xs">
                <div>
                  {isElectron && isLocalDeploy && dockerStatus && (
                    <div className="pb-2.5 mb-1 border-b border-white/[0.05] space-y-2">
                      <AdminToggleRow
                        label={L("Проброс порта API в локальную сеть (0.0.0.0)", "Expose API port on LAN (0.0.0.0)")}
                        desc={
                          dockerStatus.lanExposed
                            ? L(
                                `Порт ${dockerStatus.port || 8787} открыт для телефонов и устройств в LAN`,
                                `Port ${dockerStatus.port || 8787} is reachable from phones & LAN devices`
                              )
                            : L(
                                `Порт ${dockerStatus.port || 8787} слушает только 127.0.0.1`,
                                `Port ${dockerStatus.port || 8787} listens on 127.0.0.1 only`
                              )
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
                                toast.success(`${L("Скопировано", "Copied")}: ${u}`)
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
                    label={L("Автопрокси (Canary)", "Auto-proxy (Canary)")}
                    checked={settings.autoProxyEnabled}
                    onChange={(v) => patchField("autoProxyEnabled", v)}
                  />
                  <AdminToggleRow
                    label={L("Избегать авто-роутеров VPN без указанной страны", "Avoid countryless VPN auto-routers")}
                    desc={L(
                      "Пропускает ноды с автовыбором/балансировкой (Auto/Best/Balance) ради стабильного IP",
                      "Skips Auto/Best/Balance router nodes to preserve a consistent exit IP"
                    )}
                    checked={settings.avoidAutoRouterProxies !== false}
                    onChange={(v) => patchField("avoidAutoRouterProxies", v)}
                  />
                  <AdminToggleRow
                    label={L("Smart-DNS обход для гео-заблокированных хостов", "Smart-DNS bypass for geo-blocked hosts")}
                    checked={settings.smartDnsBypassEnabled !== false}
                    onChange={(v) => patchField("smartDnsBypassEnabled", v)}
                  />
                  <AdminToggleRow
                    label="DNS over HTTPS (DoH)"
                    checked={settings.dohEnabled}
                    onChange={(v) => patchField("dohEnabled", v)}
                  />
                  <AdminToggleRow
                    label={L("Принудительно IPv4", "Force IPv4")}
                    checked={settings.forceIpv4}
                    onChange={(v) => patchField("forceIpv4", v)}
                  />
                  <AdminToggleRow
                    label={L("Автообновление квот аккаунтов в фоне", "Background account quota auto-refresh")}
                    checked={settings.autoQuotaRefreshEnabled !== false}
                    onChange={(v) => patchField("autoQuotaRefreshEnabled", v)}
                  />
                </div>

                <div>
                  <label className="block text-[11px] text-zinc-400 mb-1">
                    {L("DoH серверы (по одному в строке)", "DoH servers (one per line)")}
                  </label>
                  <textarea
                    rows={2}
                    value={dohText}
                    onChange={(e) => setDohText(e.target.value)}
                    className="w-full rounded-xl bg-[#090a10] border border-white/[0.1] p-2.5 font-mono text-[11px] text-zinc-100"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  <div>
                    <label className="block text-[11px] text-zinc-400 mb-1">{L("Canary интервал (с)", "Canary interval (s)")}</label>
                    <input
                      type="number"
                      min={30}
                      value={settings.canaryProbeIntervalSec}
                      onChange={(e) => patchField("canaryProbeIntervalSec", Math.max(30, Number(e.target.value) || 300))}
                      className="w-full rounded-xl bg-[#090a10] border border-white/[0.1] px-2.5 py-1.5 font-mono text-zinc-100"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-zinc-400 mb-1">{L("Интервал квот (с)", "Quota poll interval (s)")}</label>
                    <input
                      type="number"
                      min={60}
                      value={settings.quotaPollIntervalSec}
                      onChange={(e) => patchField("quotaPollIntervalSec", Math.max(60, Number(e.target.value) || 300))}
                      className="w-full rounded-xl bg-[#090a10] border border-white/[0.1] px-2.5 py-1.5 font-mono text-zinc-100"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-zinc-400 mb-1">{L("Хранение логов (дн.)", "Log retention (days)")}</label>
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
            title={L("Агенты, сабагенты и лимиты", "Agents, Subagents & Limits")}
            subtitle={L("Любые числа без верхнего потолка · 0 = бесконечный лимит", "Unbounded numbers · 0 = unlimited")}
          >
            <div>
              <AdminToggleRow
                label={L("Разрешить запуск сабагентов", "Allow subagents")}
                desc={L(
                  "Позволяет агенту делегировать подзадачи параллельным субагентам",
                  "Allows the agent to delegate subtasks to parallel subagents"
                )}
                checked={settings.subagentsEnabled !== false}
                onChange={(v) => patchField("subagentsEnabled", v)}
              />
              <UnlimitedNumberRow
                label={L("Макс. параллельных сабагентов за ход", "Max parallel subagents per turn")}
                desc={L("Любое число или 0 для снятия ограничения", "Any number or 0 to remove limit")}
                value={settings.maxSubagentsPerTurn ?? 5}
                defaultNonZero={5}
                onChange={(v) => patchField("maxSubagentsPerTurn", v)}
              />
              <UnlimitedNumberRow
                label={L("Макс. шагов на сабагента", "Max steps per subagent")}
                desc={L("Количество итераций LLM/инструментов (0 = без лимита)", "Number of LLM/tool iterations (0 = unlimited)")}
                value={settings.maxSubagentSteps ?? 0}
                defaultNonZero={25}
                onChange={(v) => patchField("maxSubagentSteps", v)}
              />
              <UnlimitedNumberRow
                label={L("Макс. активных терминалов в сессии", "Max active terminals per session")}
                desc={L("Одновременно открытые терминалы песочницы/ПК (0 = без лимита)", "Simultaneously open sandbox/PC terminals (0 = unlimited)")}
                value={settings.maxTerminalsPerSession ?? 8}
                defaultNonZero={8}
                onChange={(v) => patchField("maxTerminalsPerSession", v)}
              />
              <UnlimitedNumberRow
                label={L("Макс. одновременных запусков на пользователя", "Max concurrent runs per user")}
                desc={L("Параллельные активные чаты одного аккаунта (0 = без лимита)", "Parallel active runs per user account (0 = unlimited)")}
                value={settings.maxConcurrentRunsPerUser ?? 5}
                defaultNonZero={5}
                onChange={(v) => patchField("maxConcurrentRunsPerUser", v)}
              />
            </div>

            <div className="pt-2 border-t border-white/[0.06] space-y-2">
              <AdminToggleRow
                label={L("Автосжатие контекста по умолчанию", "Default context auto-compaction")}
                checked={settings.autoCompactEnabled !== false}
                onChange={(v) => patchField("autoCompactEnabled", v)}
              />
              <div className="flex items-center justify-between gap-4 py-1.5">
                <span className="text-xs font-medium text-zinc-100">
                  {L("Порог автосжатия по умолчанию (50–95%)", "Default auto-compaction threshold (50–95%)")}
                </span>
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
                  {L("Глобальный системный префикс (для всех сессий сервера)", "Global system prompt prefix (all server sessions)")}
                </label>
                <textarea
                  rows={3}
                  value={settings.customSystemPromptPrefix || ""}
                  onChange={(e) => patchField("customSystemPromptPrefix", e.target.value)}
                  placeholder={L(
                    "Опциональные инструкции, добавляемые ко всем сессиям всех пользователей...",
                    "Optional instructions prepended to all user sessions..."
                  )}
                  className="w-full rounded-xl bg-[#090a10] border border-white/[0.09] px-3 py-2 text-xs text-zinc-100 placeholder:text-zinc-600"
                />
              </div>
            </div>
          </AdminCard>

          {/* Sandbox, Security & Server Plugins */}
          <AdminCard
            icon={<Terminal className="w-4 h-4 text-cyan-400 shrink-0" />}
            title={L("Песочница, доступ и серверные плагины", "Sandbox, Access & Server Plugins")}
            subtitle={L("Изоляция, PC Bridge, внешние харнессы и общие плагины", "Isolation, PC Bridge, external harnesses & shared plugins")}
          >
            <div>
              <AdminToggleRow
                label={L("Строгая изоляция песочницы (Sandbox Jail)", "Strict sandbox isolation (Sandbox Jail)")}
                checked={settings.sandboxStrictIsolation !== false}
                onChange={(v) => patchField("sandboxStrictIsolation", v)}
              />
              <AdminToggleRow
                label={L("Компактный вывод терминалов", "Compact terminal output")}
                desc={L(
                  "Убирает ANSI-мусор и дубли прогресса для экономии токенов",
                  "Strips ANSI noise and progress duplicates to save tokens"
                )}
                checked={settings.terminalCompactOutput !== false}
                onChange={(v) => patchField("terminalCompactOutput", v)}
              />
              <AdminToggleRow
                label={L("Разрешить PC Bridge на сервере", "Allow PC Bridge on server")}
                desc={L(
                  "Глобальный рубильник подключения ПК (на одном аккаунте можно подключить несколько ПК)",
                  "Global switch for PC Bridge connections (multiple PCs supported per user)"
                )}
                checked={settings.allowPcBridge}
                onChange={(v) => patchField("allowPcBridge", v)}
              />
              <AdminToggleRow
                label={L("Требовать ручное подтверждение вызовов на ПК", "Require manual approval for PC calls")}
                checked={settings.requireManualPcApproval}
                onChange={(v) => patchField("requireManualPcApproval", v)}
              />
              <AdminToggleRow
                label={L("Разрешить пользователям внешние харнессы", "Allow external harnesses for users")}
                desc={L("Claude Code, Codex, OpenCode, Gemini CLI для не-админов", "Claude Code, Codex, OpenCode, Gemini CLI for non-admins")}
                checked={settings.allowUserHarnesses === true}
                onChange={(v) => patchField("allowUserHarnesses", v)}
              />
              <AdminToggleRow
                label={L("Разрешить пользователям серверные плагины", "Allow server plugins for users")}
                desc={L(
                  "Если выключено, обычные пользователи могут ставить только безопасные UI/песочница плагины",
                  "When disabled, non-admins can only install sandboxed/UI plugins"
                )}
                checked={settings.allowUserServerPlugins === true}
                onChange={(v) => patchField("allowUserServerPlugins", v)}
              />
              <AdminToggleRow
                label={L("Разрешить Git-авторизацию по токенам в песочнице", "Allow token-based Git auth in sandbox")}
                desc={L(
                  "Передаёт одноразовый локальный тикет GIT_ASKPASS без раскрытия PAT",
                  "Passes a one-time local GIT_ASKPASS ticket without exposing raw PATs"
                )}
                checked={settings.allowSandboxGitAuth !== false}
                onChange={(v) => patchField("allowSandboxGitAuth", v)}
              />
              <AdminToggleRow
                label={L("Автообновление общих серверных плагинов", "Auto-update shared server plugins")}
                checked={settings.serverPluginAutoUpdate !== false}
                onChange={(v) => patchField("serverPluginAutoUpdate", v)}
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-2 border-t border-white/[0.06] text-xs">
              <div>
                <label className="block text-[11px] text-zinc-400 mb-1">
                  {L("Таймаут команды песочницы (с)", "Sandbox command timeout (s)")}
                </label>
                <input
                  type="number"
                  min={10}
                  value={settings.sandboxCommandTimeoutSec}
                  onChange={(e) => patchField("sandboxCommandTimeoutSec", Math.max(10, Number(e.target.value) || 120))}
                  className="w-full rounded-xl bg-[#090a10] border border-white/[0.09] px-2.5 py-1.5 font-mono text-zinc-100"
                />
              </div>
              <div>
                <label className="block text-[11px] text-zinc-400 mb-1">
                  {L("Лимит вывода команды (КБ)", "Command output limit (KB)")}
                </label>
                <input
                  type="number"
                  min={32}
                  value={settings.sandboxMaxOutputKb}
                  onChange={(e) => patchField("sandboxMaxOutputKb", Math.max(32, Number(e.target.value) || 256))}
                  className="w-full rounded-xl bg-[#090a10] border border-white/[0.09] px-2.5 py-1.5 font-mono text-zinc-100"
                />
              </div>
              <div>
                <label className="block text-[11px] text-zinc-400 mb-1">
                  {L("Таймаут подтверждения ПК (с)", "PC approval timeout (s)")}
                </label>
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
                  {L("Проверка плагинов (мин)", "Plugin check interval (min)")}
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
            title={L("Создать пользователя", "Create user")}
            subtitle={L("Права доступа и автоматическая выдача стартового API-ключа", "Permissions and automatic initial API key")}
          >
            <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end text-xs">
              <div className="md:col-span-4">
                <label className="block text-[11px] text-zinc-400 mb-1">{L("Логин (username)", "Username")}</label>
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
                <div className="block text-[11px] text-zinc-400 mb-1">{L("Разрешения", "Permissions")}</div>
                <div className="flex flex-wrap items-center gap-1.5">
                  {(
                    [
                      [newCanUseShared, setNewCanUseShared, L("Общие аккаунты", "Shared accounts")],
                      [newCanAddOwn, setNewCanAddOwn, L("Свои аккаунты", "Own accounts")],
                      [newCanUseSandbox, setNewCanUseSandbox, L("Песочница", "Sandbox")],
                      [newCanUsePcBridge, setNewCanUsePcBridge, "PC Bridge"],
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

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 pt-1 text-xs">
              <div className="rounded-xl bg-[#090a10]/80 border border-white/[0.06] px-3 py-2.5 space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-medium text-zinc-300">
                    {L("Лимит токенов (в месяц, опционально)", "Monthly token limit (optional)")}
                  </span>
                  <span className="text-[10px] text-zinc-500">
                    {L("0 = ∞ · шаг ±10M", "0 = ∞ · step ±10M")}
                  </span>
                </div>
                <TokenLimitStepper value={newMaxMonthlyTokens} onChange={setNewMaxMonthlyTokens} />
              </div>

              <div className="rounded-xl bg-[#090a10]/80 border border-white/[0.06] px-3 py-2.5 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-medium text-zinc-300">
                    {L("Стартовый API-ключ (опционально)", "Initial API key (optional)")}
                  </span>
                  <span className="text-[10px] text-zinc-500">
                    {L("пусто = 8-значный UUID", "empty = 8-char UUID")}
                  </span>
                </div>
                <input
                  value={newInitialKeyName}
                  onChange={(e) => setNewInitialKeyName(e.target.value)}
                  placeholder={L("Название ключа (пусто = 8-значный UUID)", "Key name (empty = 8-char UUID)")}
                  className="w-full rounded-xl bg-[#090a10] border border-white/[0.1] px-2.5 py-1.5 text-xs text-zinc-100 placeholder:text-zinc-600"
                />
                <KeyExpiryPicker value={newInitialKeyExpiry} onChange={setNewInitialKeyExpiry} />
              </div>
            </div>

            <div>
              <button
                type="button"
                disabled={!newUsername.trim()}
                onClick={handleCreateUser}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-violet-600 hover:bg-violet-500 disabled:opacity-40 text-xs font-semibold text-white cursor-pointer transition"
              >
                <Plus className="w-3.5 h-3.5" /> {L("Создать пользователя + ключ", "Create user + key")}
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
                      title={L(`Открыть обзор квот пользователя @${u.username}`, `Open quota overview for @${u.username}`)}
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
                          <span>{L("Обзор квот", "Quotas")}</span>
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
                        <BarChart3 className="w-3.5 h-3.5 text-cyan-400" /> {L("Квоты", "Quotas")}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          if (issuingKeyForUserId === u.id) {
                            setIssuingKeyForUserId(null)
                          } else {
                            setIssuingKeyForUserId(u.id)
                            setNewKeyName("")
                            setNewKeyExpiry("")
                          }
                        }}
                        className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl border text-xs cursor-pointer transition ${
                          issuingKeyForUserId === u.id
                            ? "bg-violet-600/40 border-violet-400/50 text-white"
                            : "bg-violet-600/20 hover:bg-violet-600/35 border-violet-500/30 text-violet-200"
                        }`}
                      >
                        <KeyRound className="w-3.5 h-3.5" /> {L("Ключ", "Key")}
                      </button>
                      {u.id !== "admin" && (
                        <button
                          type="button"
                          onClick={async () => {
                            try {
                              await client.del(`/api/users/${u.id}`)
                              toast.success(L(`Пользователь @${u.username} удалён`, `User @${u.username} deleted`))
                              await loadAll()
                            } catch (err) {
                              toast.error(err, L("Не удалось удалить пользователя", "Failed to delete user"))
                            }
                          }}
                          className="p-1.5 rounded-xl text-zinc-500 hover:text-rose-400 hover:bg-rose-500/10 cursor-pointer"
                          title={L("Удалить пользователя", "Delete user")}
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="p-4 space-y-3">
                    {/* Online PC Bridge computers for this user (multi-PC) */}
                    <div className="rounded-xl bg-[#090a10] border border-white/[0.06] px-3 py-2 space-y-1.5 text-xs">
                      <div className="flex items-center gap-2 text-zinc-400">
                        <Laptop className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
                        <span>
                          {(u.onlinePcs || []).length > 0
                            ? L(`PC Bridge · онлайн: ${(u.onlinePcs || []).length}`, `PC Bridge · online: ${(u.onlinePcs || []).length}`)
                            : L("PC Bridge: нет подключённых ПК", "PC Bridge: no PCs connected")}
                        </span>
                      </div>
                      {(u.onlinePcs || []).map((pc) => (
                        <div key={pc.clientId} className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2 min-w-0">
                            <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 shadow-[0_0_6px_#34d399] shrink-0" />
                            <span className="font-medium text-zinc-100 truncate">{pc.hostname}</span>
                            <span className="text-[10px] font-mono text-zinc-500">
                              {pc.platform}/{pc.arch}
                            </span>
                          </div>
                          <button
                            type="button"
                            disabled={unbindBusy}
                            onClick={() => handleUnbindUserPc(u, pc.clientId)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-rose-500/12 hover:bg-rose-500/22 border border-rose-500/30 text-[11px] font-medium text-rose-200 cursor-pointer disabled:opacity-50"
                          >
                            {unbindBusy ? <Loader2 className="w-3 h-3 animate-spin" /> : <Unlink className="w-3 h-3" />}
                            <span>{L("Отключить", "Disconnect")}</span>
                          </button>
                        </div>
                      ))}
                    </div>

                    {u.id !== "admin" && (
                      <div className="space-y-2.5">
                        <div className="flex flex-wrap items-center gap-1.5 text-xs">
                          {(
                            [
                              ["canUseSharedAccounts", L("Общие аккаунты", "Shared accounts")],
                              ["canAddOwnAccounts", L("Свои аккаунты", "Own accounts")],
                              ["canUseSandbox", L("Песочница", "Sandbox")],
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

                        {/* Monthly token limit control */}
                        {(() => {
                          const savedLimit = Number(u.quotas.maxMonthlyTokens || 0)
                          const draftLimit =
                            tokenLimitDrafts[u.id] !== undefined ? tokenLimitDrafts[u.id] : savedLimit
                          const dirty = draftLimit !== savedLimit
                          const used = Number(u.monthlyTokensUsed || 0)
                          const pct =
                            savedLimit > 0 ? Math.min(100, Math.round((used / savedLimit) * 100)) : 0
                          const busy = savingTokenLimitUserId === u.id
                          return (
                            <div className="rounded-xl bg-[#090a10] border border-white/[0.06] px-3 py-2 space-y-1.5 text-xs">
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <div className="flex items-center gap-2 text-[11px]">
                                  <span className="text-zinc-400">
                                    {L("Лимит токенов (мес):", "Monthly token limit:")}
                                  </span>
                                  <span className="font-mono text-zinc-200">
                                    {formatCompactTokens(used)} /{" "}
                                    {savedLimit > 0 ? formatCompactTokens(savedLimit) : "∞"}
                                  </span>
                                  {savedLimit > 0 && used >= savedLimit && (
                                    <span className="px-1.5 py-0.5 rounded bg-rose-500/20 text-rose-300 text-[10px] font-medium">
                                      {L("Исчерпан", "Reached")}
                                    </span>
                                  )}
                                </div>
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <TokenLimitStepper
                                    compact
                                    disabled={busy}
                                    value={draftLimit}
                                    onChange={(next) =>
                                      setTokenLimitDrafts((prev) => ({ ...prev, [u.id]: next }))
                                    }
                                  />
                                  {dirty && (
                                    <button
                                      type="button"
                                      disabled={busy}
                                      onClick={() => handleSaveUserTokenLimit(u, draftLimit)}
                                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-violet-600 hover:bg-violet-500 text-white text-[11px] font-semibold cursor-pointer disabled:opacity-50"
                                    >
                                      {busy ? (
                                        <Loader2 className="w-3 h-3 animate-spin" />
                                      ) : (
                                        <Save className="w-3 h-3" />
                                      )}
                                      <span>{L("Сохранить", "Save")}</span>
                                    </button>
                                  )}
                                </div>
                              </div>
                              {savedLimit > 0 && (
                                <div className="h-1.5 rounded-full bg-white/[0.06] overflow-hidden">
                                  <div
                                    className={`h-full rounded-full transition-all ${
                                      pct >= 95
                                        ? "bg-rose-500"
                                        : pct >= 75
                                          ? "bg-amber-400"
                                          : "bg-violet-500"
                                    }`}
                                    style={{ width: `${pct}%` }}
                                  />
                                </div>
                              )}
                            </div>
                          )
                        })()}
                      </div>
                    )}

                    {/* Inline new API key form with optional name & expiration (available for all accounts including admin) */}
                    {issuingKeyForUserId === u.id && (
                      <div className="rounded-xl bg-violet-500/[0.07] border border-violet-500/30 p-3 space-y-2.5 text-xs">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold text-violet-200 flex items-center gap-1.5">
                            <KeyRound className="w-3.5 h-3.5" />
                            {L("Выдать новый API-ключ", "Issue new API key")}
                          </span>
                          <button
                            type="button"
                            onClick={() => setIssuingKeyForUserId(null)}
                            className="text-zinc-400 hover:text-white cursor-pointer"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </div>
                        <div className="grid grid-cols-1 md:grid-cols-12 gap-2.5 items-end">
                          <div className="md:col-span-4">
                            <label className="block text-[11px] text-zinc-400 mb-1">
                              {L("Название (опционально)", "Name (optional)")}
                            </label>
                            <input
                              value={newKeyName}
                              onChange={(e) => setNewKeyName(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === "Enter" && !issuingKeyBusy) {
                                  handleIssueKey(u.id, newKeyName, newKeyExpiry)
                                }
                              }}
                              placeholder={L("Пусто = 8-значный UUID", "Empty = 8-char UUID")}
                              className="w-full rounded-xl bg-[#090a10] border border-white/[0.1] px-2.5 py-1.5 text-xs text-zinc-100 placeholder:text-zinc-600"
                            />
                          </div>
                          <div className="md:col-span-8">
                            <label className="block text-[11px] text-zinc-400 mb-1">
                              {L("Срок истечения (опционально)", "Expiration (optional)")}
                            </label>
                            <KeyExpiryPicker
                              value={newKeyExpiry}
                              onChange={setNewKeyExpiry}
                              disabled={issuingKeyBusy}
                            />
                          </div>
                        </div>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            disabled={issuingKeyBusy}
                            onClick={() => handleIssueKey(u.id, newKeyName, newKeyExpiry)}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-violet-600 hover:bg-violet-500 disabled:opacity-50 text-xs font-semibold text-white cursor-pointer"
                          >
                            {issuingKeyBusy ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <KeyRound className="w-3.5 h-3.5" />
                            )}
                            <span>{L("Выдать ключ", "Issue key")}</span>
                          </button>
                          <button
                            type="button"
                            disabled={issuingKeyBusy}
                            onClick={() => setIssuingKeyForUserId(null)}
                            className="px-3 py-1.5 rounded-xl bg-white/[0.05] hover:bg-white/[0.1] text-xs text-zinc-300 cursor-pointer"
                          >
                            {L("Отмена", "Cancel")}
                          </button>
                        </div>
                      </div>
                    )}

                    {u.id === "admin" && (
                      <p className="text-xs text-zinc-500">
                        {L(
                          "Мастер-ключ задаётся через",
                          "Master key is configured via"
                        )}{" "}
                        <code>LESSGRAVITY_ADMIN_KEY</code> {L("в", "in")} <code>.env</code>{" "}
                        {L(
                          "(ниже можно выпустить дополнительные именованные API-токены).",
                          "(you can also issue additional named API tokens below)."
                        )}
                      </p>
                    )}

                    {u.apiKeys.length === 0 ? (
                      u.id !== "admin" ? (
                        <p className="text-xs text-zinc-500">{L("Нет активных ключей", "No active API keys")}</p>
                      ) : null
                    ) : (
                      <div className="space-y-1.5">
                        {u.apiKeys.map((k) => {
                          const expMs = k.expiresAt ? Date.parse(k.expiresAt) : NaN
                          const isExpired = Number.isFinite(expMs) && expMs <= Date.now()
                          const isEditing = editingKeyId === k.id
                          return (
                            <div
                              key={k.id}
                              className={`flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[#090a10] border border-white/[0.05] px-3 py-2 text-xs font-mono ${
                                k.revoked || isExpired ? "opacity-65" : ""
                              }`}
                            >
                              <div className="flex flex-wrap items-center gap-2 min-w-0 flex-1">
                                <span className="text-zinc-200 shrink-0">{k.keyPrefix}...</span>
                                {isEditing ? (
                                  <div className="inline-flex items-center gap-1 min-w-0 font-sans">
                                    <input
                                      value={editingKeyName}
                                      onChange={(e) => setEditingKeyName(e.target.value)}
                                      onKeyDown={(e) => {
                                        if (e.key === "Enter") handleRenameKey(k.id)
                                        if (e.key === "Escape") {
                                          setEditingKeyId(null)
                                          setEditingKeyName("")
                                        }
                                      }}
                                      autoFocus
                                      disabled={renamingKeyBusy}
                                      className="rounded-lg bg-black/50 border border-violet-500/45 px-2 py-0.5 text-xs text-white focus:outline-none w-36 sm:w-44"
                                    />
                                    <button
                                      type="button"
                                      disabled={renamingKeyBusy || !editingKeyName.trim()}
                                      onClick={() => handleRenameKey(k.id)}
                                      className="p-1 rounded-md bg-violet-600/30 hover:bg-violet-600/50 text-violet-200 cursor-pointer disabled:opacity-40"
                                      title={L("Сохранить название", "Save name")}
                                    >
                                      <Check className="w-3 h-3" />
                                    </button>
                                    <button
                                      type="button"
                                      disabled={renamingKeyBusy}
                                      onClick={() => {
                                        setEditingKeyId(null)
                                        setEditingKeyName("")
                                      }}
                                      className="p-1 rounded-md bg-white/[0.05] hover:bg-white/[0.1] text-zinc-400 cursor-pointer"
                                      title={L("Отмена", "Cancel")}
                                    >
                                      <X className="w-3 h-3" />
                                    </button>
                                  </div>
                                ) : (
                                  <span className="text-zinc-400 truncate font-sans">{k.name}</span>
                                )}
                                {k.revoked && (
                                  <span className="text-[10px] px-1.5 py-0.5 rounded bg-rose-500/20 text-rose-300">
                                    REVOKED
                                  </span>
                                )}
                                {!k.revoked && k.expiresAt && isExpired && (
                                  <span className="inline-flex items-center gap-1 text-[10px] px-1.5 py-0.5 rounded bg-rose-500/20 text-rose-300 font-sans">
                                    <Clock className="w-2.5 h-2.5" />
                                    {L("Истёк", "Expired")} {formatKeyExpiryDate(k.expiresAt, locale)}
                                  </span>
                                )}
                                {!k.revoked && k.expiresAt && !isExpired && (
                                  <span className="inline-flex items-center gap-1 text-[10px] px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-200 border border-amber-500/25 font-sans">
                                    <Clock className="w-2.5 h-2.5" />
                                    {L("До", "Until")} {formatKeyExpiryDate(k.expiresAt, locale)}
                                  </span>
                                )}
                                {!k.revoked && !k.expiresAt && (
                                  <span className="text-[10px] px-1.5 py-0.5 rounded bg-white/[0.04] text-zinc-500 font-sans">
                                    {L("Бессрочно", "No expiry")}
                                  </span>
                                )}
                              </div>
                              {!k.revoked && (
                                <div className="flex items-center gap-2 shrink-0 font-sans">
                                  {!isEditing && (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setEditingKeyId(k.id)
                                        setEditingKeyName(k.name)
                                      }}
                                      className="p-1 rounded-md text-zinc-500 hover:text-zinc-200 hover:bg-white/[0.06] cursor-pointer transition"
                                      title={L("Переименовать ключ", "Rename key")}
                                    >
                                      <Pencil className="w-3 h-3" />
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    onClick={async () => {
                                      try {
                                        await client.del(`/api/api-keys/${k.id}`)
                                        toast.info(L("API-ключ отозван", "API key revoked"))
                                        await loadAll()
                                      } catch (err) {
                                        toast.error(err, L("Не удалось отозвать ключ", "Failed to revoke key"))
                                      }
                                    }}
                                    className="text-rose-400 hover:underline text-[11px] cursor-pointer"
                                  >
                                    {L("Отозвать", "Revoke")}
                                  </button>
                                </div>
                              )}
                            </div>
                          )
                        })}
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
                    ? L(
                        `Сервер v${serverVersionDisplay} и клиент v${clientVersionDisplay} совместимы`,
                        `Server v${serverVersionDisplay} and client v${clientVersionDisplay} are compatible`
                      )
                    : L(
                        `Несовместимые версии: сервер v${serverVersionDisplay} ↔ клиент v${clientVersionDisplay}`,
                        `Incompatible versions: server v${serverVersionDisplay} ↔ client v${clientVersionDisplay}`
                      )}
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
              <span>{L("Проверить релизы", "Check releases")}</span>
            </button>
          </div>

          <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
            {/* Server Docker Engine Updates */}
            <AdminCard
              icon={<ArrowUpCircle className="w-4 h-4 text-emerald-400 shrink-0" />}
              title={L("Обновление сервера (Docker Engine)", "Server Updates (Docker Engine)")}
              subtitle={L("Управление версией и автообновлением lessgravity-engine", "Version and auto-update controls for lessgravity-engine")}
              badge={
                <span className="px-2 py-0.5 rounded-lg bg-emerald-500/15 border border-emerald-500/30 font-mono text-xs font-bold text-emerald-200">
                  v{serverVersionDisplay}
                </span>
              }
            >
              <div className="space-y-3 text-xs">
                <div className="space-y-1.5">
                  <label className="text-[11px] text-zinc-400">
                    {L("Режим автообновления сервера", "Server auto-update mode")}
                  </label>
                  <select
                    value={
                      settings.serverAutoUpdatePolicy ||
                      updateStatus?.serverAutoUpdatePolicy ||
                      (settings.serverAutoUpdateEnabled === false ? "manual" : "incompatible_only")
                    }
                    onChange={(e) => handleServerAutoUpdatePolicy(e.target.value as AutoUpdatePolicy)}
                    className="w-full rounded-xl bg-[#090a10] border border-white/[0.09] px-3 py-2 text-xs text-zinc-100"
                  >
                    <option value="always">{L("Всегда (каждый новый релиз)", "Always (every new release)")}</option>
                    <option value="incompatible_only">{L("При несовместимости (MAJOR)", "On incompatibility (MAJOR)")}</option>
                    <option value="manual">{L("Только вручную", "Manual only")}</option>
                  </select>
                </div>

                <div className="space-y-1.5">
                  <label className="text-[11px] text-zinc-400">
                    {L("Выбрать / сменить версию сервера", "Select / switch server version")}
                  </label>
                  <div className="flex gap-2">
                    <select
                      disabled={serverBusy}
                      value={selectedServerVer}
                      onChange={(e) => setSelectedServerVer(e.target.value)}
                      className="flex-1 min-w-0 rounded-xl bg-[#090a10] border border-white/[0.09] px-2.5 py-2 text-xs text-zinc-100 font-mono disabled:opacity-50"
                    >
                      <option value="latest">{L(`Последняя (v${latestEngineVer})`, `Latest (v${latestEngineVer})`)}</option>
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
                            ? L("Перезапуск...", "Restarting...")
                            : serverSelfUpdateProgress?.percent
                              ? `${serverSelfUpdateProgress.percent}%`
                              : L("Обновление...", "Updating...")
                          : isServerUpToDate
                            ? L("Актуальна", "Up to date")
                            : canApplyServerDirectly
                              ? L("Обновить", "Update")
                              : L("План", "Plan")}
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
                      <span className="font-medium text-zinc-300">
                        {L("Команды обновления Docker-хоста", "Docker host update commands")}
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          navigator.clipboard.writeText(serverUpdateCommands.join(" && "))
                          toast.success(L("Команда скопирована", "Command copied"))
                        }}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-white/[0.06] hover:bg-white/[0.1] text-zinc-300 cursor-pointer"
                      >
                        <Copy className="w-3 h-3" /> {L("Копировать", "Copy")}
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
                title={L("Локальный Docker контейнер", "Local Docker Container")}
                subtitle={`${dockerStatus?.containerName || "lessgravity-engine"} · ${dockerStatus?.containerStatus || "unknown"}`}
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
                    {dockerStatus?.lanExposed
                      ? L("LAN: 0.0.0.0 (Вкл)", "LAN: 0.0.0.0 (On)")
                      : L("LAN: Выкл (127.0.0.1)", "LAN: Off (127.0.0.1)")}
                  </button>
                  <button
                    type="button"
                    onClick={handleLoadDockerLogs}
                    className="px-3 py-1.5 rounded-xl bg-white/[0.06] hover:bg-white/[0.1] border border-white/[0.09] text-xs text-zinc-200 cursor-pointer"
                  >
                    {L("Логи контейнера", "Container logs")}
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
                title={L("Среда выполнения сервера", "Server Runtime")}
                subtitle={L("Информация о подключённом Lessgravity Engine", "Connected Lessgravity Engine details")}
              >
                <div className="space-y-2 text-xs">
                  <div className="flex items-center justify-between py-1.5 border-b border-white/[0.05]">
                    <span className="text-zinc-400">{L("Имя сервера", "Server name")}</span>
                    <span className="font-medium text-zinc-100">{settings.serverName}</span>
                  </div>
                  <div className="flex items-center justify-between py-1.5 border-b border-white/[0.05]">
                    <span className="text-zinc-400">{L("База данных", "Database")}</span>
                    <span className="font-mono text-cyan-300">
                      {dbInfo?.backend === "postgres" ? "PostgreSQL" : "PGlite"}
                    </span>
                  </div>
                  <div className="flex items-center justify-between py-1.5">
                    <span className="text-zinc-400">{L("Режим развёртывания", "Deployment mode")}</span>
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
          title={`${L("Журнал аудита безопасности", "Security Audit Log")} (${auditLogs.length})`}
          subtitle={L("История административных действий, выдачи ключей и привязки ПК", "History of admin actions, key issuance, and PC bindings")}
        >
          <div className="overflow-auto max-h-[520px] pr-1">
            <table className="w-full text-left text-xs font-mono">
              <thead className="sticky top-0 bg-[#131422] z-10 shadow-[0_4px_12px_rgba(0,0,0,0.55)]">
                <tr className="border-b border-white/[0.15] text-zinc-300">
                  <th className="py-2 pr-3 whitespace-nowrap">{L("Время", "Time")}</th>
                  <th className="py-2 pr-3 whitespace-nowrap">{L("Актор", "Actor")}</th>
                  <th className="py-2 pr-3 whitespace-nowrap">{L("Действие", "Action")}</th>
                  <th className="py-2 pr-3 whitespace-nowrap">{L("Объект", "Target")}</th>
                  <th className="py-2 whitespace-nowrap">IP</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.05] text-[11px]">
                {auditLogs.map((a) => (
                  <tr key={a.id}>
                    <td className="py-2 pr-3 text-zinc-500 whitespace-nowrap">
                      {new Date(a.timestamp).toLocaleString(locale)}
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
