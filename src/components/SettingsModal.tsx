import { useEffect, useMemo, useState } from "react"
import {
  AlertTriangle,
  ArrowUpCircle,
  Bell,
  Bot,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Cpu,
  Download,
  Eye,
  EyeOff,
  FolderOpen,
  GitBranch,
  KeyRound,
  Languages,
  Laptop,
  Loader2,
  Pencil,
  Play,
  Plus,
  Puzzle,
  RefreshCw,
  RotateCw,
  Save,
  Search,
  Server,
  Settings,
  Sliders,
  Sparkles,
  Square,
  Terminal,
  Trash2,
  Unlink,
  User,
  Volume2,
  X,
} from "lucide-react"
import {
  ALL_NOTIFICATION_EVENT_KEYS,
  DEFAULT_NOTIFICATION_PREFS,
  emitAppNotification,
  loadLocalNotificationPrefs,
  NOTIFICATION_CATEGORY_META,
  NOTIFICATION_EVENT_CATALOG,
  normalizeNotificationPrefs,
  saveLocalNotificationPrefs,
} from "../notifications/event-engine"
import {
  useDisplayCurrency,
  type DisplayCurrency,
  type EngineApiClient,
} from "../api"
import { detectSystemLanguage, tr, useI18n, type AppLanguageSetting } from "../i18n"
import { readLocalUiPreferences, saveLocalUiPreferences, type UiPreferences } from "../theme"
import { toast } from "../toast"
import type {
  AuthMeResponse,
  AutoUpdatePolicy,
  ChatWidthMode,
  ClientUpdateProgress,
  ClientUpdaterConfig,
  DesktopPluginAssetsStatus,
  DetectedLocalGitCredential,
  DetectedLocalGitResult,
  DockerUpdateProgress,
  EffortLevel,
  GitCredentialRecord,
  GitProviderKind,
  InstalledPlugin,
  NotificationEventKey,
  NotificationPreferences,
  PcBridgeState,
  PcPermissionMode,
  PluginRuntimeLogEntry,
  PluginRuntimeStatus,
  PluginRuntimeTarget,
  PluginSettingField,
  ServerSelfUpdateProgress,
  ServerSettings,
  UpdateStatusResponse,
  UserAgentPreferences,
} from "../types"
import { CLIENT_VERSION, formatTwoDigitVersion } from "../version"
import { SessionImportPanel } from "./workspace/SessionImportModal"
import { BootSplash } from "./BootSplash"
import { IsolatedBoundary } from "./ErrorBoundary"
import { confirmRequiredPluginRisk } from "../utils/plugin-risk"

function getRuntimeBadgeMeta(): Record<PluginRuntimeTarget, { label: string; cls: string }> {
  return {
    sandbox: { label: tr("Песочница 24/7", "Sandbox 24/7"), cls: "bg-zinc-500/15 text-zinc-300 border-zinc-500/25" },
    server: { label: tr("Сервер 24/7", "Server 24/7"), cls: "bg-emerald-500/15 text-emerald-200 border-emerald-500/30" },
    desktop: { label: "Desktop", cls: "bg-cyan-500/15 text-cyan-200 border-cyan-500/30" },
    "cross-platform": {
      label: tr("Сервер + Desktop", "Server + Desktop"),
      cls: "bg-violet-500/15 text-violet-200 border-violet-500/30",
    },
  }
}

export type SettingsSectionId =
  | "app"
  | "notifications"
  | "interface"
  | "general"
  | "agent"
  | "git"
  | "import"
  | "updates"
  | `plugin:${string}`

interface SettingsModalProps {
  open: boolean
  initialSection?: SettingsSectionId
  client: EngineApiClient
  auth: AuthMeResponse
  isAdmin: boolean
  isLocalDocker: boolean
  pcBridgeState: PcBridgeState | null
  updateStatus: UpdateStatusResponse | null
  runtimeClientVersion?: string
  clientUpdateProgress?: ClientUpdateProgress | null
  dockerUpdateProgress?: DockerUpdateProgress | null
  serverSelfUpdateProgress?: ServerSelfUpdateProgress | null
  onTriggerServerSelfUpdate?: (targetVersion: string) => Promise<{ ok: boolean; error?: string }>
  onTogglePcBridge: (enabled: boolean) => void
  onUnbindPcBridge?: (clientId?: string) => Promise<void> | void
  onOpenSessionImport: () => void
  onSessionsImported?: () => void
  onRefreshUpdateStatus: (force?: boolean) => Promise<void>
  onClose: () => void
}

function getCoreSections(): Array<{
  id: Exclude<SettingsSectionId, `plugin:${string}` | "general" | "updates">
  labelKey:
    | "settings.section.app"
    | "settings.section.notifications"
    | "settings.section.interface"
    | "settings.section.agent"
    | "settings.section.git"
    | "settings.section.import"
  keywords: string
  icon: typeof Settings
}> {
  return [
    {
      id: "app",
      labelKey: "settings.section.app",
      keywords: tr(
        "приложение app язык language валюта обновления плагины автообновление bridge пк api ключи токены",
        "app language currency updates plugins auto-update bridge pc notifications effort api keys tokens"
      ),
      icon: Sliders,
    },
    {
      id: "notifications",
      labelKey: "settings.section.notifications",
      keywords: tr(
        "уведомления события квоты лимиты прокси баланс звук ос тосты не беспокоить агент сабагенты гит",
        "notifications alerts events quotas limits proxy balance sound os toasts quiet mode agent subagent git"
      ),
      icon: Bell,
    },
    {
      id: "interface",
      labelKey: "settings.section.interface",
      keywords: tr(
        "интерфейс чат свечение курсор spotlight компактность анимации ширина enter скролл размышления",
        "interface chat glow cursor spotlight compact animations width enter scroll thinking subagents sound"
      ),
      icon: Sparkles,
    },
    {
      id: "agent",
      labelKey: "settings.section.agent",
      keywords: tr(
        "контекст сжатие ротация модели системный промпт effort разрешения",
        "context compaction rotation models system prompt effort permissions"
      ),
      icon: Bot,
    },
    {
      id: "git",
      labelKey: "settings.section.git",
      keywords: tr(
        "git github gitlab bitbucket gitea репозитории токен pat push pull clone синхронизация",
        "git github gitlab bitbucket gitea repositories token pat push pull clone sync"
      ),
      icon: GitBranch,
    },
    {
      id: "import",
      labelKey: "settings.section.import",
      keywords: tr(
        "импорт claude codex antigravity gemini copilot zcode сессии проекты",
        "import claude codex antigravity gemini copilot zcode sessions projects"
      ),
      icon: Download,
    },
  ]
}

interface PersonalApiKeyRecord {
  id: string
  name: string
  keyPrefix: string
  revoked: boolean
  expiresAt: string | null
  lastUsedAt: string | null
  createdAt: string
}

function toLocalDatetimeInput(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0")
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`
}

function UserApiKeysCard({ client, auth }: { client: EngineApiClient; auth: AuthMeResponse }) {
  const { L, locale } = useI18n()
  const [keys, setKeys] = useState<PersonalApiKeyRecord[]>([])
  const [loading, setLoading] = useState(true)
  const [creating, setCreating] = useState(false)
  const [showCreate, setShowCreate] = useState(false)
  const [newName, setNewName] = useState("")
  const [newExpiry, setNewExpiry] = useState("")
  const [freshToken, setFreshToken] = useState<{
    key: string
    name: string
    expiresAt: string | null
  } | null>(null)
  const [copiedFresh, setCopiedFresh] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editingName, setEditingName] = useState("")
  const [savingRename, setSavingRename] = useState(false)

  async function loadKeys() {
    setLoading(true)
    try {
      const res = await client.get<{ apiKeys?: PersonalApiKeyRecord[] }>("/api/user/api-keys")
      setKeys(Array.isArray(res?.apiKeys) ? res.apiKeys : [])
    } catch {
      // ignore on older engine versions
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    loadKeys().catch(() => {})
  }, [client])

  async function handleCreate() {
    setCreating(true)
    try {
      const trimmedExpiry = newExpiry.trim()
      const expMs = trimmedExpiry ? Date.parse(trimmedExpiry) : NaN
      const expiresAt = Number.isFinite(expMs) ? new Date(expMs).toISOString() : null
      const res = await client.post<{
        id: string
        name: string
        key: string
        expiresAt?: string | null
      }>("/api/user/api-keys", {
        name: newName.trim() || undefined,
        expiresAt,
      })
      setFreshToken({
        key: res.key,
        name: res.name,
        expiresAt: res.expiresAt ?? expiresAt,
      })
      setNewName("")
      setNewExpiry("")
      setShowCreate(false)
      toast.success(L("API-токен создан", "API token created"))
      await loadKeys()
    } catch (err) {
      toast.error(err, L("Не удалось создать API-токен", "Failed to create API token"))
    } finally {
      setCreating(false)
    }
  }

  async function handleRename(keyId: string) {
    const trimmed = editingName.trim()
    if (!trimmed) return
    setSavingRename(true)
    try {
      const res = await client.patch<{ name?: string }>(`/api/user/api-keys/${keyId}`, {
        name: trimmed,
      })
      const finalName = res?.name || trimmed
      setKeys((prev) => prev.map((k) => (k.id === keyId ? { ...k, name: finalName } : k)))
      setEditingId(null)
      setEditingName("")
      toast.success(L("Название токена обновлено", "Token renamed"))
    } catch (err) {
      toast.error(err, L("Не удалось переименовать токен", "Failed to rename token"))
    } finally {
      setSavingRename(false)
    }
  }

  async function handleRevoke(keyId: string) {
    try {
      await client.del(`/api/user/api-keys/${keyId}`)
      toast.info(L("API-токен отозван", "API token revoked"))
      await loadKeys()
    } catch (err) {
      toast.error(err, L("Не удалось отозвать токен", "Failed to revoke token"))
    }
  }

  const formatExpiry = (iso: string) => {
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

  const setQuickDays = (days: number) => {
    const d = new Date(Date.now() + days * 24 * 60 * 60 * 1000)
    setNewExpiry(toLocalDatetimeInput(d))
  }

  const activeCount = keys.filter((k) => !k.revoked).length

  return (
    <div className="rounded-2xl border border-white/[0.08] bg-[#11121c] p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="text-xs font-semibold text-zinc-100 flex items-center gap-1.5">
            <KeyRound className="w-3.5 h-3.5 text-violet-400" />
            <span>{L("API-токены аккаунта", "Account API tokens")}</span>
            <span className="px-1.5 py-0.5 rounded bg-white/[0.06] text-[10px] font-mono text-zinc-400">
              {activeCount}
            </span>
          </div>
          <p className="text-[11px] text-zinc-500 mt-0.5">
            {L(
              `Создавайте несколько именованных токенов для @${auth.user.username} (по умолчанию — 8-значный UUID).`,
              `Create multiple named API tokens for @${auth.user.username} (defaults to an 8-char UUID).`
            )}
          </p>
        </div>
        <button
          type="button"
          onClick={() => setShowCreate((v) => !v)}
          className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border text-xs font-medium cursor-pointer transition ${
            showCreate
              ? "bg-violet-600/35 border-violet-400/50 text-white"
              : "bg-violet-600/20 hover:bg-violet-600/30 border-violet-500/30 text-violet-200"
          }`}
        >
          <Plus className="w-3.5 h-3.5" />
          <span>{L("Новый токен", "New token")}</span>
        </button>
      </div>

      {freshToken && (
        <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 space-y-2 text-xs">
          <div className="flex items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5 font-semibold text-amber-200">
              <span>{L("Сохраните токен сейчас (повторно не показывается):", "Save token now (shown once):")}</span>
              <span className="px-1.5 py-0.5 rounded bg-amber-500/20 border border-amber-400/30 font-mono text-[10px] text-amber-100">
                {freshToken.name}
              </span>
            </div>
            <button
              type="button"
              onClick={() => setFreshToken(null)}
              className="text-[11px] text-amber-300/75 hover:text-amber-100 cursor-pointer"
            >
              {L("Скрыть", "Hide")}
            </button>
          </div>
          <div className="flex items-center gap-2">
            <code className="flex-1 min-w-0 rounded-lg bg-black/50 px-2.5 py-1.5 text-[11px] font-mono text-white break-all">
              {freshToken.key}
            </code>
            <button
              type="button"
              onClick={() => {
                navigator.clipboard.writeText(freshToken.key)
                setCopiedFresh(true)
                setTimeout(() => setCopiedFresh(false), 1500)
              }}
              className="px-2.5 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-500 text-white text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer shrink-0"
            >
              {copiedFresh ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
              <span>{L("Копировать", "Copy")}</span>
            </button>
          </div>
          {freshToken.expiresAt && (
            <div className="text-[10px] text-amber-200/80 flex items-center gap-1">
              <Clock className="w-3 h-3" />
              <span>
                {L("Действует до", "Expires")}: {formatExpiry(freshToken.expiresAt)}
              </span>
            </div>
          )}
        </div>
      )}

      {showCreate && (
        <div className="rounded-xl border border-violet-500/30 bg-violet-500/[0.06] p-3 space-y-2.5 text-xs">
          <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end">
            <div className="sm:col-span-5">
              <label className="block text-[11px] text-zinc-400 mb-1">
                {L("Название (опционально)", "Name (optional)")}
              </label>
              <input
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !creating) handleCreate()
                }}
                placeholder={L("Пусто = 8-значный UUID", "Empty = 8-char UUID")}
                className="w-full rounded-xl bg-[#090a10] border border-white/[0.1] px-2.5 py-1.5 text-xs text-zinc-100 placeholder:text-zinc-600"
              />
            </div>
            <div className="sm:col-span-7 space-y-1">
              <label className="block text-[11px] text-zinc-400">
                {L("Срок истечения (опционально)", "Expiration (optional)")}
              </label>
              <div className="flex flex-wrap items-center gap-1.5">
                <input
                  type="datetime-local"
                  value={newExpiry}
                  onChange={(e) => setNewExpiry(e.target.value)}
                  className="flex-1 min-w-[165px] rounded-xl bg-[#090a10] border border-white/[0.1] px-2.5 py-1.5 text-xs text-zinc-100"
                />
                {[7, 30, 90].map((d) => (
                  <button
                    key={d}
                    type="button"
                    onClick={() => setQuickDays(d)}
                    className="px-2 py-1 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.08] text-[10px] text-zinc-300 cursor-pointer"
                  >
                    +{d}{L("д", "d")}
                  </button>
                ))}
                {newExpiry && (
                  <button
                    type="button"
                    onClick={() => setNewExpiry("")}
                    className="px-2 py-1 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.08] text-[10px] text-zinc-400 cursor-pointer"
                  >
                    ∞
                  </button>
                )}
              </div>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={creating}
              onClick={handleCreate}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-violet-600 hover:bg-violet-500 disabled:opacity-50 text-xs font-semibold text-white cursor-pointer"
            >
              {creating ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <KeyRound className="w-3.5 h-3.5" />}
              <span>{L("Создать токен", "Create token")}</span>
            </button>
            <button
              type="button"
              disabled={creating}
              onClick={() => setShowCreate(false)}
              className="px-3 py-1.5 rounded-xl bg-white/[0.05] hover:bg-white/[0.1] text-xs text-zinc-300 cursor-pointer"
            >
              {L("Отмена", "Cancel")}
            </button>
          </div>
        </div>
      )}

      {loading ? (
        <div className="flex items-center gap-2 text-xs text-zinc-500 py-1">
          <Loader2 className="w-3.5 h-3.5 animate-spin" />
          <span>{L("Загрузка токенов...", "Loading tokens...")}</span>
        </div>
      ) : keys.length === 0 ? (
        <div className="text-[11px] text-zinc-500">
          {L(
            "Дополнительных токенов пока нет. Нажмите «Новый токен», чтобы выпустить отдельный ключ для устройства или скрипта.",
            "No personal tokens yet. Click \"New token\" to create one for a device or script."
          )}
        </div>
      ) : (
        <div className="space-y-1.5">
          {keys.map((k) => {
            const expMs = k.expiresAt ? Date.parse(k.expiresAt) : NaN
            const isExpired = Number.isFinite(expMs) && expMs <= Date.now()
            const isEditing = editingId === k.id
            return (
              <div
                key={k.id}
                className={`flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[#090a10] border border-white/[0.06] px-3 py-2 text-xs ${
                  k.revoked || isExpired ? "opacity-60" : ""
                }`}
              >
                <div className="flex flex-wrap items-center gap-2 min-w-0 flex-1">
                  <span className="font-mono text-zinc-200 shrink-0">{k.keyPrefix}...</span>
                  {isEditing ? (
                    <div className="inline-flex items-center gap-1 min-w-0">
                      <input
                        value={editingName}
                        onChange={(e) => setEditingName(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") handleRename(k.id)
                          if (e.key === "Escape") {
                            setEditingId(null)
                            setEditingName("")
                          }
                        }}
                        autoFocus
                        disabled={savingRename}
                        className="rounded-lg bg-black/50 border border-violet-500/45 px-2 py-0.5 text-xs text-white focus:outline-none w-36"
                      />
                      <button
                        type="button"
                        disabled={savingRename || !editingName.trim()}
                        onClick={() => handleRename(k.id)}
                        className="p-1 rounded-md bg-violet-600/30 hover:bg-violet-600/50 text-violet-200 cursor-pointer disabled:opacity-40"
                      >
                        <Check className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        disabled={savingRename}
                        onClick={() => {
                          setEditingId(null)
                          setEditingName("")
                        }}
                        className="p-1 rounded-md bg-white/[0.05] hover:bg-white/[0.1] text-zinc-400 cursor-pointer"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </div>
                  ) : (
                    <span className="text-zinc-300 truncate">{k.name}</span>
                  )}
                  {k.revoked && (
                    <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-rose-500/20 text-rose-300">
                      REVOKED
                    </span>
                  )}
                  {!k.revoked && k.expiresAt && isExpired && (
                    <span className="inline-flex items-center gap-1 text-[10px] px-1.5 py-0.5 rounded bg-rose-500/20 text-rose-300">
                      <Clock className="w-2.5 h-2.5" />
                      {L("Истёк", "Expired")} {formatExpiry(k.expiresAt)}
                    </span>
                  )}
                  {!k.revoked && k.expiresAt && !isExpired && (
                    <span className="inline-flex items-center gap-1 text-[10px] px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-200 border border-amber-500/25">
                      <Clock className="w-2.5 h-2.5" />
                      {L("До", "Until")} {formatExpiry(k.expiresAt)}
                    </span>
                  )}
                  {!k.revoked && !k.expiresAt && (
                    <span className="text-[10px] px-1.5 py-0.5 rounded bg-white/[0.04] text-zinc-500">
                      {L("Бессрочно", "No expiry")}
                    </span>
                  )}
                </div>
                {!k.revoked && (
                  <div className="flex items-center gap-2 shrink-0">
                    {!isEditing && (
                      <button
                        type="button"
                        onClick={() => {
                          setEditingId(k.id)
                          setEditingName(k.name)
                        }}
                        className="p-1 rounded-md text-zinc-500 hover:text-zinc-200 hover:bg-white/[0.06] cursor-pointer transition"
                        title={L("Переименовать токен", "Rename token")}
                      >
                        <Pencil className="w-3 h-3" />
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => handleRevoke(k.id)}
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
  )
}

export function SettingsModal({
  open,
  initialSection = "app",
  client,
  auth,
  isAdmin,
  isLocalDocker: _isLocalDocker,
  pcBridgeState,
  updateStatus,
  runtimeClientVersion,
  clientUpdateProgress,
  dockerUpdateProgress: _dockerUpdateProgress,
  serverSelfUpdateProgress: _serverSelfUpdateProgress,
  onTriggerServerSelfUpdate: _onTriggerServerSelfUpdate,
  onTogglePcBridge,
  onUnbindPcBridge,
  onOpenSessionImport: _onOpenSessionImport,
  onSessionsImported,
  onRefreshUpdateStatus,
  onClose,
}: SettingsModalProps) {
  const { L, locale, t, lang, langSetting, setLangSetting } = useI18n()
  const [section, setSection] = useState<SettingsSectionId>(
    initialSection === "general" || initialSection === "updates" ? "app" : initialSection
  )
  const [search, setSearch] = useState("")
  const [loading, setLoading] = useState(false)
  const [savingUserPrefs, setSavingUserPrefs] = useState(false)
  const [unbindingPc, setUnbindingPc] = useState(false)
  const [userAgentPrefs, setUserAgentPrefs] = useState<{
    autoCompactEnabled: boolean
    autoCompactAtPct: number
    customSystemPromptPrefix: string
    rotationStrategy: ServerSettings["rotationStrategy"]
    autoRotateOn429: boolean
    autoRefreshOn401: boolean
    autoSkipOn403: boolean
    pluginAutoUpdate: boolean
    desktopNotifications: boolean
  } | null>(null)

  // Personal UI preferences (mirrored to server /api/user/preferences + local cache)
  const [uiPrefs, setUiPrefs] = useState<UiPreferences>(() => readLocalUiPreferences())
  const { currency, setCurrency } = useDisplayCurrency()
  const [defaultEffort, setDefaultEffort] = useState<string>(
    () => localStorage.getItem("lg:reasoningEffort") || "medium"
  )
  const [desktopNotif, setDesktopNotif] = useState<boolean>(
    () => localStorage.getItem("lg:desktopNotifications") !== "0"
  )
  const [notifPrefs, setNotifPrefs] = useState<NotificationPreferences>(() =>
    loadLocalNotificationPrefs()
  )
  const updateNotifPrefs = (updater: (prev: NotificationPreferences) => NotificationPreferences) => {
    setNotifPrefs((prev) => {
      const next = saveLocalNotificationPrefs(updater(prev))
      setDesktopNotif(next.osNotifications)
      client
        .patch("/api/user/preferences", {
          desktopNotifications: next.osNotifications,
          notificationPrefs: next,
        })
        .catch(() => {})
      return next
    })
  }
  const [clientUpdaterCfg, setClientUpdaterCfg] = useState<ClientUpdaterConfig>(() => {
    const savedPolicy = localStorage.getItem("lg:clientAutoUpdatePolicy")
    const policy: AutoUpdatePolicy =
      savedPolicy === "always" || savedPolicy === "incompatible_only" || savedPolicy === "manual"
        ? savedPolicy
        : localStorage.getItem("lg:clientAutoUpdate") === "0"
          ? "manual"
          : "incompatible_only"
    return {
      clientAutoUpdateEnabled: policy !== "manual",
      clientAutoUpdatePolicy: policy,
      pinnedClientVersion: "",
      lastCheckedAt: null,
    }
  })

  // Plugin update busy states
  const [checkingPlugins, setCheckingPlugins] = useState(false)
  const [updatingPluginId, setUpdatingPluginId] = useState<string | null>(null)

  // Client desktop version switching state
  const [selectedClientVer, setSelectedClientVer] = useState("")
  const [updatingClient, setUpdatingClient] = useState(false)

  // Dynamic plugin settings & runtime controls
  const [plugins, setPlugins] = useState<InstalledPlugin[]>([])
  const [pluginDrafts, setPluginDrafts] = useState<Record<string, Record<string, unknown>>>({})
  const [revealedSecrets, setRevealedSecrets] = useState<Record<string, boolean>>({})
  const [savingPluginId, setSavingPluginId] = useState<string | null>(null)
  const [runtimeBusyId, setRuntimeBusyId] = useState<string | null>(null)
  const [pluginLogsMap, setPluginLogsMap] = useState<Record<string, PluginRuntimeLogEntry[]>>({})
  const [showLogsPluginId, setShowLogsPluginId] = useState<string | null>(null)
  const [actionBusyKey, setActionBusyKey] = useState<string | null>(null)
  const [desktopAssetsMap, setDesktopAssetsMap] = useState<Record<string, DesktopPluginAssetsStatus>>({})
  const [installingAssetsId, setInstallingAssetsId] = useState<string | null>(null)

  // Git encrypted token credentials
  const [gitCreds, setGitCreds] = useState<GitCredentialRecord[]>([])
  const [gitAuthAllowed, setGitAuthAllowed] = useState(true)
  const [gitLoading, setGitLoading] = useState(false)
  const [gitSaving, setGitSaving] = useState(false)
  const [gitTestingId, setGitTestingId] = useState<string | null>(null)
  const [gitProvider, setGitProvider] = useState<GitProviderKind>("github")
  const [gitHost, setGitHost] = useState("github.com")
  const [gitLabel, setGitLabel] = useState("")
  const [gitUsername, setGitUsername] = useState("x-access-token")
  const [gitToken, setGitToken] = useState("")
  const [gitShowToken, setGitShowToken] = useState(false)
  const [gitAuthorName, setGitAuthorName] = useState("")
  const [gitAuthorEmail, setGitAuthorEmail] = useState("")
  const [gitIsShared, setGitIsShared] = useState(false)
  const [gitDetecting, setGitDetecting] = useState(false)
  const [gitImporting, setGitImporting] = useState(false)
  const [gitDetected, setGitDetected] = useState<DetectedLocalGitResult | null>(null)
  const [gitSelectedImportKeys, setGitSelectedImportKeys] = useState<Record<string, boolean>>({})

  const isElectron = Boolean(window.lessgravityDesktop)
  const visibleCoreSections = useMemo(() => getCoreSections(), [lang])

  async function refreshGitCredentials() {
    setGitLoading(true)
    try {
      const res = await client.get<{
        credentials: GitCredentialRecord[]
        allowSandboxGitAuth: boolean
      }>("/api/git/credentials")
      setGitCreds(res.credentials || [])
      setGitAuthAllowed(res.allowSandboxGitAuth !== false)
    } catch {
      // ignore on older servers without /api/git/credentials
    } finally {
      setGitLoading(false)
    }
  }

  useEffect(() => {
    if (!open || section !== "git") return
    refreshGitCredentials()
  }, [open, section])

  async function handleAddGitCredential() {
    if (!gitToken.trim()) {
      toast.info(L("Введите токен доступа (PAT)", "Enter an access token (PAT)"))
      return
    }
    if (!gitHost.trim()) {
      toast.info(L("Укажите хост Git (например github.com)", "Specify a Git host (e.g., github.com)"))
      return
    }
    setGitSaving(true)
    try {
      const res = await client.post<{ ok: boolean; credential: GitCredentialRecord }>("/api/git/credentials", {
        provider: gitProvider,
        host: gitHost.trim(),
        label: gitLabel.trim() || `${gitProvider} (${gitHost.trim()})`,
        username: gitUsername.trim() || undefined,
        token: gitToken.trim(),
        authorName: gitAuthorName.trim() || undefined,
        authorEmail: gitAuthorEmail.trim() || undefined,
        isShared: isAdmin ? gitIsShared : false,
      })
      if (res.credential) {
        setGitCreds((prev) => [res.credential, ...prev])
      }
      setGitToken("")
      setGitLabel("")
      toast.success(L("Git-токен зашифрован и сохранён", "Git token encrypted and saved"))
    } catch (err) {
      toast.error(err, L("Не удалось сохранить Git-токен", "Failed to save Git token"))
    } finally {
      setGitSaving(false)
    }
  }

  async function handleToggleGitCredential(cred: GitCredentialRecord) {
    try {
      const res = await client.patch<{ ok: boolean; credential: GitCredentialRecord }>(
        `/api/git/credentials/${encodeURIComponent(cred.id)}`,
        { enabled: !cred.enabled }
      )
      if (res.credential) {
        setGitCreds((prev) => prev.map((c) => (c.id === cred.id ? res.credential : c)))
      }
    } catch (err) {
      toast.error(err, L("Не удалось обновить статус токена", "Failed to update token status"))
    }
  }

  async function handleDeleteGitCredential(cred: GitCredentialRecord) {
    try {
      await client.del(`/api/git/credentials/${encodeURIComponent(cred.id)}`)
      setGitCreds((prev) => prev.filter((c) => c.id !== cred.id))
      toast.success(L("Git-токен удалён", "Git token deleted"))
    } catch (err) {
      toast.error(err, L("Не удалось удалить Git-токен", "Failed to delete Git token"))
    }
  }

  async function handleTestGitCredential(cred: GitCredentialRecord) {
    setGitTestingId(cred.id)
    try {
      const res = await client.post<{ ok: boolean; host: string; login?: string; latencyMs: number; error?: string }>(
        `/api/git/credentials/${encodeURIComponent(cred.id)}/test`,
        {}
      )
      if (res.ok) {
        toast.success(
          L(
            `Токен активен: ${res.login || cred.username} @ ${res.host} (${res.latencyMs} мс)`,
            `Token active: ${res.login || cred.username} @ ${res.host} (${res.latencyMs} ms)`
          )
        )
      } else {
        toast.error(res.error || L("Проверка токена не прошла", "Token verification failed"))
      }
    } catch (err) {
      toast.error(err, L("Ошибка проверки Git-токена", "Git token verification error"))
    } finally {
      setGitTestingId(null)
    }
  }

  function detectedGitKey(item: DetectedLocalGitCredential, index: number): string {
    return `${item.host.toLowerCase()}::${item.username.toLowerCase()}::${item.source}::${index}`
  }

  function isDetectedGitAlreadySaved(item: DetectedLocalGitCredential): boolean {
    const targetHost = item.host.toLowerCase()
    const targetUser = item.username.toLowerCase()
    return gitCreds.some(
      (existing) =>
        existing.host.toLowerCase() === targetHost &&
        existing.username.toLowerCase() === targetUser
    )
  }

  async function handleDetectGitFromPc() {
    setGitDetecting(true)
    try {
      let result: DetectedLocalGitResult | null = null
      if (window.lessgravityDesktop?.detectLocalGitCredentials) {
        result = await window.lessgravityDesktop.detectLocalGitCredentials()
      } else {
        const res = await client.post<DetectedLocalGitResult & { ok?: boolean }>(
          "/api/git/credentials/detect-pc",
          {}
        )
        result = res
      }
      if (!result) {
        toast.info(L("Не удалось получить настройки Git с ПК", "Could not read Git settings from PC"))
        return
      }
      setGitDetected(result)
      if (!gitAuthorName.trim() && result.authorName) {
        setGitAuthorName(result.authorName)
      }
      if (!gitAuthorEmail.trim() && result.authorEmail) {
        setGitAuthorEmail(result.authorEmail)
      }
      const initialSelection: Record<string, boolean> = {}
      const list = Array.isArray(result.credentials) ? result.credentials : []
      list.forEach((item, index) => {
        const key = detectedGitKey(item, index)
        initialSelection[key] = !isDetectedGitAlreadySaved(item)
      })
      setGitSelectedImportKeys(initialSelection)
      if (list.length > 0) {
        toast.success(
          L(
            `Найдено Git-учётных данных на ПК: ${list.length}`,
            `Found ${list.length} Git credential(s) on PC`
          )
        )
      } else if (result.authorName || result.authorEmail) {
        toast.info(
          L(
            "На ПК найден только автор Git (токены в gh/glab/Keychain не обнаружены)",
            "Only Git author was found on PC (no tokens in gh/glab/Keychain)"
          )
        )
      } else {
        toast.info(
          L(
            "Локальные Git-токены на ПК не найдены",
            "No local Git tokens were found on this PC"
          )
        )
      }
    } catch (err) {
      toast.error(err, L("Не удалось прочитать настройки Git с ПК", "Failed to read Git settings from PC"))
    } finally {
      setGitDetecting(false)
    }
  }

  function handleFillGitFormFromDetected(item: DetectedLocalGitCredential) {
    setGitProvider(item.provider)
    setGitHost(item.host)
    setGitLabel(item.label || `${item.provider} (${item.host})`)
    setGitUsername(item.username || "x-access-token")
    setGitToken(item.token)
    if (item.authorName || gitDetected?.authorName) {
      setGitAuthorName(item.authorName || gitDetected?.authorName || "")
    }
    if (item.authorEmail || gitDetected?.authorEmail) {
      setGitAuthorEmail(item.authorEmail || gitDetected?.authorEmail || "")
    }
    toast.success(
      L(
        `Подставлено в форму: ${item.host} (${item.username})`,
        `Filled form: ${item.host} (${item.username})`
      )
    )
  }

  async function handleImportSelectedGitFromPc() {
    if (!gitDetected) return
    const items = (gitDetected.credentials || []).filter((item, index) =>
      Boolean(gitSelectedImportKeys[detectedGitKey(item, index)])
    )
    if (items.length === 0) {
      toast.info(L("Выберите хотя бы один токен для импорта", "Select at least one token to import"))
      return
    }
    setGitImporting(true)
    let importedCount = 0
    const createdRecords: GitCredentialRecord[] = []
    try {
      for (const item of items) {
        try {
          const res = await client.post<{ ok: boolean; credential: GitCredentialRecord }>(
            "/api/git/credentials",
            {
              provider: item.provider,
              host: item.host,
              label: item.label || `${item.provider} (${item.host})`,
              username: item.username || undefined,
              token: item.token,
              authorName: item.authorName || gitDetected.authorName || gitAuthorName.trim() || undefined,
              authorEmail: item.authorEmail || gitDetected.authorEmail || gitAuthorEmail.trim() || undefined,
              isShared: isAdmin ? gitIsShared : false,
            }
          )
          if (res.credential) {
            createdRecords.push(res.credential)
            importedCount += 1
          }
        } catch (err) {
          toast.error(err, L(`Ошибка импорта ${item.host}`, `Failed to import ${item.host}`))
        }
      }
      if (createdRecords.length > 0) {
        setGitCreds((prev) => [...createdRecords.reverse(), ...prev])
      }
      if (importedCount > 0) {
        toast.success(
          L(
            `Импортировано Git-токенов: ${importedCount}`,
            `Imported ${importedCount} Git token(s)`
          )
        )
        setGitSelectedImportKeys({})
      }
    } finally {
      setGitImporting(false)
    }
  }

  useEffect(() => {
    if (!open) return
    if (initialSection.startsWith("plugin:")) {
      setSection(initialSection)
      return
    }
    const mapped = initialSection === "general" || initialSection === "updates" ? "app" : initialSection
    const allowed = visibleCoreSections.some((s) => s.id === mapped)
    setSection(allowed ? mapped : "app")
  }, [open, initialSection])

  useEffect(() => {
    if (!open || section !== "app" || !isElectron) return
    onRefreshUpdateStatus(false).catch(() => {})
  }, [open, section, isElectron])

  useEffect(() => {
    if (!open) return
    let cancelled = false
    setLoading(true)
    const loadAll = async () => {
      const [prefRes, plgRes, updCfg] = await Promise.all([
        client
          .get<{
            preferences?: Partial<UserAgentPreferences>
            effective?: {
              autoCompactEnabled: boolean
              autoCompactAtPct: number
              customSystemPromptPrefix: string
              rotationStrategy: ServerSettings["rotationStrategy"]
              autoRotateOn429: boolean
              autoRefreshOn401: boolean
              autoSkipOn403: boolean
              pluginAutoUpdate?: boolean
              desktopNotifications?: boolean
              notificationPrefs?: Partial<NotificationPreferences>
              displayCurrency?: DisplayCurrency
              appLanguage?: AppLanguageSetting
              defaultReasoningEffort?: EffortLevel | ""
              clientAutoUpdatePolicy?: AutoUpdatePolicy
            }
          }>("/api/user/preferences")
          .catch(() => null),
        client.get<{ plugins: InstalledPlugin[] }>("/api/plugins").catch(() => null),
        window.lessgravityDesktop?.updaterGetConfig?.().catch(() => null) ?? Promise.resolve(null),
      ])
      if (cancelled) return
      if (prefRes?.preferences) {
        const p = prefRes.preferences
        const synced = saveLocalUiPreferences({
          ...(typeof p.cursorSpotlight === "boolean" ? { cursorSpotlight: p.cursorSpotlight } : {}),
          ...(typeof p.reduceMotion === "boolean" ? { reduceMotion: p.reduceMotion } : {}),
          ...(typeof p.compactUi === "boolean" ? { compactUi: p.compactUi } : {}),
          ...(p.chatWidth ? { chatWidth: p.chatWidth } : {}),
          ...(typeof p.autoScroll === "boolean" ? { autoScroll: p.autoScroll } : {}),
          ...(typeof p.autoExpandThinking === "boolean"
            ? { autoExpandThinking: p.autoExpandThinking }
            : {}),
          ...(typeof p.showMessageFooters === "boolean"
            ? { showMessageFooters: p.showMessageFooters }
            : {}),
          ...(typeof p.sendOnEnter === "boolean" ? { sendOnEnter: p.sendOnEnter } : {}),
          ...(typeof p.soundEffects === "boolean" ? { soundEffects: p.soundEffects } : {}),
          ...(typeof p.subagentLiveStream === "boolean"
            ? { subagentLiveStream: p.subagentLiveStream }
            : {}),
          ...(p.defaultReasoningEffort !== undefined
            ? { defaultReasoningEffort: p.defaultReasoningEffort }
            : {}),
          ...(p.defaultPermissionMode !== undefined
            ? { defaultPermissionMode: p.defaultPermissionMode }
            : {}),
        })
        setUiPrefs(synced)
        if (typeof p.desktopNotifications === "boolean") {
          setDesktopNotif(p.desktopNotifications)
          localStorage.setItem("lg:desktopNotifications", p.desktopNotifications ? "1" : "0")
        }
        if (p.notificationPrefs || typeof p.desktopNotifications === "boolean") {
          setNotifPrefs(
            saveLocalNotificationPrefs(
              normalizeNotificationPrefs(p.notificationPrefs, p.desktopNotifications)
            )
          )
        }
        if (typeof p.defaultReasoningEffort === "string" && p.defaultReasoningEffort) {
          setDefaultEffort(p.defaultReasoningEffort)
          localStorage.setItem("lg:reasoningEffort", p.defaultReasoningEffort)
        }
        if (p.displayCurrency && ["USD", "RUB", "CNY", "EUR"].includes(p.displayCurrency)) {
          setCurrency(p.displayCurrency as DisplayCurrency)
        }
        if (p.appLanguage && ["auto", "ru", "en"].includes(p.appLanguage)) {
          setLangSetting(p.appLanguage)
        }
      }
      if (prefRes?.effective) {
        setUserAgentPrefs({
          ...prefRes.effective,
          pluginAutoUpdate: prefRes.effective.pluginAutoUpdate !== false,
          desktopNotifications: prefRes.effective.desktopNotifications !== false,
        })
      } else {
        setUserAgentPrefs({
          autoCompactEnabled: true,
          autoCompactAtPct: 0.75,
          customSystemPromptPrefix: "",
          rotationStrategy: "highest_quota",
          autoRotateOn429: true,
          autoRefreshOn401: true,
          autoSkipOn403: true,
          pluginAutoUpdate: true,
          desktopNotifications: true,
        })
      }
      const srvPlugins = plgRes?.plugins || []
      setPlugins(srvPlugins)
      const drafts: Record<string, Record<string, unknown>> = {}
      for (const p of srvPlugins) {
        const isEditableByUser = p.canEdit !== false
        drafts[p.id] = isEditableByUser
          ? { ...(p.settingsValues || {}) }
          : { ...(p.settingsValues || {}), ...(p.userSettingsValues || {}) }
      }
      setPluginDrafts(drafts)
      if (updCfg) setClientUpdaterCfg(updCfg)
    }
    loadAll()
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [open, client])

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose()
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [open, onClose])

  const filteredCore = useMemo(() => {
    const q = search.trim().toLowerCase()
    if (!q) return visibleCoreSections
    return visibleCoreSections.filter(
      (s) => t(s.labelKey).toLowerCase().includes(q) || s.keywords.toLowerCase().includes(q)
    )
  }, [search, visibleCoreSections, lang])

  const filteredPlugins = useMemo(() => {
    const editablePlugins = (Array.isArray(plugins) ? plugins : []).filter(
      (p) => p && (isAdmin || p.ownerUserId === auth.user.id || p.canEdit === true)
    )
    const q = search.trim().toLowerCase()
    if (!q) return editablePlugins
    return editablePlugins.filter((p) => {
      const schema = Array.isArray(p.settingsSchema) ? p.settingsSchema : []
      return (
        String(p.name || "").toLowerCase().includes(q) ||
        String(p.slug || "").toLowerCase().includes(q) ||
        schema.some(
          (f) =>
            String(f?.label || "").toLowerCase().includes(q) ||
            String(f?.key || "").toLowerCase().includes(q)
        )
      )
    })
  }, [plugins, search, isAdmin, auth.user.id])

  function updateUiPref<K extends keyof UiPreferences>(key: K, value: UiPreferences[K]) {
    const next = saveLocalUiPreferences({ [key]: value })
    setUiPrefs(next)
    client.patch("/api/user/preferences", { [key]: value }).catch(() => {})
  }

  function patchUserAgentPref<K extends keyof NonNullable<typeof userAgentPrefs>>(
    key: K,
    value: NonNullable<typeof userAgentPrefs>[K]
  ) {
    setUserAgentPrefs((prev) => (prev ? { ...prev, [key]: value } : prev))
  }

  async function savePersonalAgentSettings() {
    if (!userAgentPrefs) return
    setSavingUserPrefs(true)
    try {
      const res = await client.patch<{ effective: NonNullable<typeof userAgentPrefs> }>(
        "/api/user/preferences",
        userAgentPrefs
      )
      if (res.effective) setUserAgentPrefs(res.effective)
      toast.success(L("Ваши настройки сохранены на сервере", "Your settings were saved on the server"))
    } catch (err) {
      toast.error(err, L("Не удалось сохранить настройки", "Failed to save settings"))
    } finally {
      setSavingUserPrefs(false)
    }
  }

  async function handleClientAutoUpdatePolicy(nextPolicy: AutoUpdatePolicy) {
    const enabled = nextPolicy !== "manual"
    localStorage.setItem("lg:clientAutoUpdatePolicy", nextPolicy)
    localStorage.setItem("lg:clientAutoUpdate", enabled ? "1" : "0")
    setClientUpdaterCfg((prev) => ({
      ...prev,
      clientAutoUpdateEnabled: enabled,
      clientAutoUpdatePolicy: nextPolicy,
    }))
    if (window.lessgravityDesktop?.updaterSetConfig) {
      try {
        const saved = await window.lessgravityDesktop.updaterSetConfig({
          clientAutoUpdateEnabled: enabled,
          clientAutoUpdatePolicy: nextPolicy,
        })
        setClientUpdaterCfg(saved)
      } catch {
        // ignore
      }
    }
    client.patch("/api/user/preferences", { clientAutoUpdatePolicy: nextPolicy }).catch(() => {})
    toast.success(
      nextPolicy === "always"
        ? L("Автообновление приложения: Всегда (все новые версии)", "App auto-update: Always (every new release)")
        : nextPolicy === "incompatible_only"
          ? L(
              "Автообновление приложения: Только при несовместимости",
              "App auto-update: Only on incompatibility"
            )
          : L("Автообновление приложения: Только вручную", "App auto-update: Manual only")
    )
  }

  async function handleToggleUserPluginAutoUpdate(next: boolean) {
    setUserAgentPrefs((prev) => (prev ? { ...prev, pluginAutoUpdate: next } : prev))
    try {
      await client.patch("/api/user/preferences", { pluginAutoUpdate: next })
      const refreshed = await client.get<{ plugins: InstalledPlugin[] }>("/api/plugins").catch(() => null)
      if (refreshed?.plugins) {
        setPlugins(refreshed.plugins)
      }
      toast.success(
        next
          ? L("Автообновление ваших плагинов включено", "Auto-update for your plugins enabled")
          : L("Автообновление ваших плагинов отключено", "Auto-update for your plugins disabled")
      )
    } catch (err) {
      toast.error(err, L("Не удалось сохранить настройку автообновления плагинов", "Failed to save plugin auto-update setting"))
    }
  }

  async function handleCheckAllPluginUpdates() {
    setCheckingPlugins(true)
    const tid = toast.loading(L("Проверка обновлений плагинов...", "Checking for plugin updates..."))
    try {
      const res = await client.post<{ checked: number; updatesAvailable: number }>("/api/plugins/check-updates")
      const refreshed = await client.get<{ plugins: InstalledPlugin[] }>("/api/plugins").catch(() => null)
      if (refreshed?.plugins) {
        setPlugins(refreshed.plugins)
      }
      toast.success(
        res.updatesAvailable > 0
          ? L(
              `Найдено обновлений плагинов: ${res.updatesAvailable} (проверено: ${res.checked})`,
              `Plugin updates available: ${res.updatesAvailable} (checked: ${res.checked})`
            )
          : L(
              `Все плагины актуальны (проверено: ${res.checked})`,
              `All plugins are up to date (checked: ${res.checked})`
            ),
        { id: tid }
      )
    } catch (err) {
      toast.error(err, { id: tid })
    } finally {
      setCheckingPlugins(false)
    }
  }

  async function handleToggleSinglePluginAutoUpdate(plugin: InstalledPlugin, next: boolean) {
    if (plugin.canEdit === false) return
    try {
      const res = await client.patch<{ plugin: InstalledPlugin }>(`/api/plugins/${plugin.id}`, {
        autoUpdate: next,
      })
      setPlugins((prev) =>
        prev.map((p) =>
          p.id === plugin.id
            ? {
                ...p,
                ...res.plugin,
                autoUpdate: next,
                effectiveAutoUpdate:
                  next &&
                  (p.scope === "global" ? true : userAgentPrefs?.pluginAutoUpdate !== false),
                canEdit: plugin.canEdit,
                canDelete: plugin.canDelete,
              }
            : p
        )
      )
      toast.success(
        next
          ? L(`Автообновление для «${plugin.name}» включено`, `Auto-update for "${plugin.name}" enabled`)
          : L(`Автообновление для «${plugin.name}» выключено`, `Auto-update for "${plugin.name}" disabled`)
      )
    } catch (err) {
      toast.error(err, L("Не удалось изменить автообновление плагина", "Failed to update plugin auto-update setting"))
    }
  }

  async function handleCheckSinglePluginUpdate(plugin: InstalledPlugin) {
    setUpdatingPluginId(plugin.id)
    try {
      const res = await client.post<{
        supported: boolean
        updateAvailable: boolean
        latestVersion: string | null
        meta: InstalledPlugin["updateMeta"]
      }>(`/api/plugins/${plugin.id}/check-update`)
      setPlugins((prev) =>
        prev.map((p) => (p.id === plugin.id ? { ...p, updateMeta: res.meta } : p))
      )
      if (!res.supported) {
        toast.info(
          L("Этот плагин установлен локально (без привязки к GitHub)", "This plugin was installed locally (not linked to GitHub)")
        )
      } else if (res.updateAvailable) {
        toast.success(
          L(
            `Доступно обновление для «${plugin.name}»: v${res.latestVersion || "new"}`,
            `Update available for "${plugin.name}": v${res.latestVersion || "new"}`
          )
        )
      } else {
        toast.success(
          L(
            `Плагин «${plugin.name}» актуален (v${plugin.version})`,
            `Plugin "${plugin.name}" is up to date (v${plugin.version})`
          )
        )
      }
    } catch (err) {
      toast.error(err, L("Ошибка проверки обновления плагина", "Failed to check plugin update"))
    } finally {
      setUpdatingPluginId(null)
    }
  }

  async function handleManualUpdatePlugin(plugin: InstalledPlugin) {
    setUpdatingPluginId(plugin.id)
    const tid = toast.loading(L(`Обновление плагина «${plugin.name}»...`, `Updating plugin "${plugin.name}"...`))
    try {
      const res = await client.post<{
        ok: boolean
        plugin: InstalledPlugin
        previousVersion: string
        newVersion: string
      }>(`/api/plugins/${plugin.id}/update`)
      setPlugins((prev) =>
        prev.map((p) =>
          p.id === plugin.id
            ? {
                ...res.plugin,
                canEdit: plugin.canEdit,
                canDelete: plugin.canDelete,
              }
            : p
        )
      )
      toast.success(
        L(
          `Плагин «${plugin.name}» обновлён: v${res.previousVersion} → v${res.newVersion}`,
          `Plugin "${plugin.name}" updated: v${res.previousVersion} → v${res.newVersion}`
        ),
        { id: tid }
      )
    } catch (err) {
      toast.error(err, { id: tid })
    } finally {
      setUpdatingPluginId(null)
    }
  }

  const clientBusy =
    updatingClient ||
    Boolean(
      clientUpdateProgress &&
        ["checking", "downloading", "installing"].includes(clientUpdateProgress.status)
    )
  const clientReadyToRelaunch = clientUpdateProgress?.status === "ready_to_relaunch"

  async function handleDownloadClientVersion(ver?: string) {
    if (clientBusy) {
      toast.info(L("Загрузка обновления клиента уже выполняется", "Client update download is already in progress"), {
        id: "lg:client-update",
      })
      return
    }
    const rawTarget = ver || selectedClientVer || updateStatus?.latestDesktop?.version || ""
    const target = rawTarget ? formatTwoDigitVersion(rawTarget) : ""
    setUpdatingClient(true)
    const tid = toast.loading(
      target
        ? L(`Загрузка клиента v${target}...`, `Downloading client v${target}...`)
        : L("Загрузка новой версии клиента...", "Downloading new client version..."),
      { id: "lg:client-update" }
    )
    try {
      if (window.lessgravityDesktop?.updaterDownloadClient) {
        const res = await window.lessgravityDesktop.updaterDownloadClient(target || undefined)
        if (res.ok) {
          const cleanVer = formatTwoDigitVersion(res.version)
          toast.success(
            res.readyToRelaunch
              ? L(
                  `Клиент v${cleanVer} установлен! Нажмите «Перезапустить».`,
                  `Client v${cleanVer} installed! Click "Restart".`
                )
              : res.downloadedPath
                ? L(`Установщик v${cleanVer} скачан и открыт`, `Installer v${cleanVer} downloaded and opened`)
                : L(`Открыта страница релиза v${cleanVer}`, `Opened release page v${cleanVer}`),
            { id: tid }
          )
        } else {
          toast.error(res.error || L("Не удалось скачать релиз", "Failed to download release"), { id: tid })
        }
      } else {
        window.open("https://github.com/lesgravity/Lessgravity/releases", "_blank")
        toast.info(L("Открыты релизы Lessgravity на GitHub", "Opened Lessgravity releases on GitHub"), { id: tid })
      }
    } catch (err) {
      toast.error(err, { id: tid })
    } finally {
      setUpdatingClient(false)
    }
  }

  async function savePluginSettings(plugin: InstalledPlugin) {
    setSavingPluginId(plugin.id)
    try {
      if (plugin.canEdit !== false) {
        const res = await client.patch<{ plugin: InstalledPlugin }>(`/api/plugins/${plugin.id}`, {
          settingsValues: pluginDrafts[plugin.id] || {},
        })
        setPlugins((prev) =>
          prev.map((p) =>
            p.id === plugin.id
              ? {
                  ...res.plugin,
                  canEdit: plugin.canEdit,
                  canDelete: plugin.canDelete,
                }
              : p
          )
        )
      } else {
        // Regular user saving personal `scope: "user"` fields on a global shared plugin
        const userOnlyDraft: Record<string, unknown> = {}
        const curDraft = pluginDrafts[plugin.id] || {}
        for (const f of plugin.settingsSchema) {
          if (f.scope === "user" && curDraft[f.key] !== undefined) {
            userOnlyDraft[f.key] = curDraft[f.key]
          }
        }
        const saved = await client.patch<{
          enabledOverride: boolean | null
          settingsValues: Record<string, unknown>
        }>(`/api/plugins/${plugin.id}/user-settings`, {
          settingsValues: userOnlyDraft,
        })
        setPlugins((prev) =>
          prev.map((p) =>
            p.id === plugin.id
              ? {
                  ...p,
                  userSettingsValues: saved.settingsValues,
                  userEnabledOverride: saved.enabledOverride,
                }
              : p
          )
        )
      }
      toast.success(L(`Настройки плагина «${plugin.name}» сохранены`, `Settings for "${plugin.name}" saved`))
    } catch (err) {
      toast.error(err, L("Не удалось сохранить настройки плагина", "Failed to save plugin settings"))
    } finally {
      setSavingPluginId(null)
    }
  }

  async function togglePluginFromSettings(plugin: InstalledPlugin) {
    const wasActive = plugin.enabled && plugin.userEnabledOverride !== false
    if (wasActive && !confirmRequiredPluginRisk(plugin, "disable")) return
    try {
      if (plugin.canEdit !== false) {
        const res = await client.patch<{ plugin: InstalledPlugin }>(`/api/plugins/${plugin.id}`, {
          enabled: !plugin.enabled,
          ...(wasActive ? { confirmRisk: true } : {}),
        })
        setPlugins((prev) =>
          prev.map((p) =>
            p.id === plugin.id
              ? {
                  ...res.plugin,
                  canEdit: plugin.canEdit,
                  canDelete: plugin.canDelete,
                }
              : p
          )
        )
      } else {
        const curActive = plugin.enabled && plugin.userEnabledOverride !== false
        const saved = await client.patch<{
          enabledOverride: boolean | null
          settingsValues: Record<string, unknown>
        }>(`/api/plugins/${plugin.id}/user-settings`, {
          enabledOverride: !curActive,
          ...(curActive ? { confirmRisk: true } : {}),
        })
        setPlugins((prev) =>
          prev.map((p) =>
            p.id === plugin.id ? { ...p, userEnabledOverride: saved.enabledOverride } : p
          )
        )
        toast.success(
          !curActive
            ? L(`Плагин «${plugin.name}» включён для вас`, `Plugin "${plugin.name}" enabled for you`)
            : L(`Плагин «${plugin.name}» отключён для вас`, `Plugin "${plugin.name}" disabled for you`)
        )
      }
    } catch (err) {
      toast.error(err, L("Ошибка переключения плагина", "Failed to toggle plugin"))
    }
  }

  async function handlePluginRuntimeAction(plugin: InstalledPlugin, action: "start" | "restart" | "stop") {
    setRuntimeBusyId(plugin.id)
    try {
      const res = await client.post<{ ok: boolean; status: PluginRuntimeStatus }>(
        `/api/plugins/${plugin.id}/runtime/${action}`
      )
      setPlugins((prev) =>
        prev.map((p) => (p.id === plugin.id ? { ...p, runtimeStatus: res.status } : p))
      )
      if (res.status.logsTail) {
        setPluginLogsMap((prev) => ({ ...prev, [plugin.id]: res.status.logsTail || [] }))
      }
      toast.success(
        action === "stop"
          ? L(`Сервис «${plugin.name}» остановлен`, `Service "${plugin.name}" stopped`)
          : L(
              `Сервис «${plugin.name}» ${res.status.state === "running" ? "запущен" : res.status.state}`,
              `Service "${plugin.name}" ${res.status.state === "running" ? "started" : res.status.state}`
            )
      )
    } catch (err) {
      toast.error(err, L("Ошибка управления сервисом плагина", "Failed to control plugin service"))
    } finally {
      setRuntimeBusyId(null)
    }
  }

  async function handleRefreshPluginLogs(pluginId: string) {
    try {
      const res = await client.get<{ status: PluginRuntimeStatus; logs: PluginRuntimeLogEntry[] }>(
        `/api/plugins/${pluginId}/runtime`
      )
      setPlugins((prev) =>
        prev.map((p) => (p.id === pluginId ? { ...p, runtimeStatus: res.status } : p))
      )
      setPluginLogsMap((prev) => ({ ...prev, [pluginId]: res.logs || [] }))
    } catch {
      // ignore
    }
  }

  async function handleInvokePluginUiAction(plugin: InstalledPlugin, actionId: string, target?: "server" | "desktop") {
    const key = `${plugin.id}:${actionId}`
    setActionBusyKey(key)
    try {
      if (target === "desktop") {
        const assets = plugin.manifest?.desktop?.assets || []
        if (assets.length > 0) {
          await handleInstallDesktopAssets(plugin)
        } else {
          toast.info(L("Действие выполнено в Desktop-приложении", "Action executed in the Desktop app"))
        }
        return
      }
      const res = await client.post<{ ok: boolean; result?: Record<string, unknown> }>(
        `/api/plugins/${plugin.id}/action`,
        { actionId }
      )
      const rObj = res.result && typeof res.result === "object" ? res.result : null
      let msg = L("Действие выполнено", "Action completed")
      if (rObj && typeof rObj.message === "string" && rObj.message.trim()) {
        msg = rObj.message.trim()
      } else if (rObj && typeof rObj.error === "string" && rObj.error.trim()) {
        msg = rObj.error.trim()
      } else if (rObj && typeof rObj.botState === "string") {
        msg = L(
          `Статус бота: ${rObj.botState}${typeof rObj.linkedChats === "number" ? ` · чатов: ${rObj.linkedChats}` : ""}`,
          `Bot status: ${rObj.botState}${typeof rObj.linkedChats === "number" ? ` · chats: ${rObj.linkedChats}` : ""}`
        )
      }
      if (rObj && rObj.ok === false) {
        toast.warning(msg)
      } else {
        toast.success(msg)
      }
      await handleRefreshPluginLogs(plugin.id)
    } catch (err) {
      toast.error(err, L("Ошибка выполнения действия плагина", "Failed to execute plugin action"))
    } finally {
      setActionBusyKey(null)
    }
  }

  async function handleInstallDesktopAssets(plugin: InstalledPlugin) {
    const assets = plugin.manifest?.desktop?.assets || []
    if (!window.lessgravityDesktop?.pluginsDesktopInstallAssets || assets.length === 0) return
    setInstallingAssetsId(plugin.id)
    const tid = toast.loading(
      L(`Загрузка Desktop-ассетов для «${plugin.name}»...`, `Downloading Desktop assets for "${plugin.name}"...`)
    )
    try {
      const res = await window.lessgravityDesktop.pluginsDesktopInstallAssets(plugin.id, assets)
      setDesktopAssetsMap((prev) => ({ ...prev, [plugin.id]: res.status }))
      if (res.ok) {
        toast.success(
          L(`Установлено ассетов: ${res.status.installed.length}`, `Assets installed: ${res.status.installed.length}`),
          { id: tid }
        )
      } else {
        toast.error(res.error || L("Ошибка установки ассетов", "Failed to install assets"), { id: tid })
      }
    } catch (err) {
      toast.error(err, { id: tid })
    } finally {
      setInstallingAssetsId(null)
    }
  }

  useEffect(() => {
    if (!open || !section.startsWith("plugin:")) return
    const pid = section.slice("plugin:".length)
    const found = plugins.find((p) => p.id === pid)
    if (!found) return
    if (found.runtime === "server" || found.runtime === "cross-platform") {
      handleRefreshPluginLogs(found.id).catch(() => {})
    }
    if (
      isElectron &&
      found.manifest?.desktop?.assets?.length &&
      window.lessgravityDesktop?.pluginsDesktopAssetsStatus
    ) {
      window.lessgravityDesktop
        .pluginsDesktopAssetsStatus(found.id)
        .then((st) => setDesktopAssetsMap((prev) => ({ ...prev, [found.id]: st })))
        .catch(() => {})
    }
  }, [open, section, isElectron])

  function renderPluginField(pluginId: string, field: PluginSettingField, idx = 0) {
    try {
      if (!field || typeof field !== "object" || !field.key) {
        return null
      }
      const fieldKey = String(field.key)
      const fieldLabel = String(field.label || fieldKey)
      const fieldDesc = typeof field.description === "string" ? field.description : ""
      const fieldPlaceholder = typeof field.placeholder === "string" ? field.placeholder : undefined
      const values = pluginDrafts[pluginId] || {}
      const val = values[fieldKey] ?? field.default ?? ""
      const updateVal = (next: unknown) => {
        setPluginDrafts((prev) => ({
          ...prev,
          [pluginId]: { ...(prev[pluginId] || {}), [fieldKey]: next },
        }))
      }

      if (field.type === "boolean") {
        const checked = Boolean(val)
        return (
          <div
            key={`${fieldKey}:${idx}`}
            className="flex items-center justify-between gap-4 py-2.5 border-b border-white/[0.05] last:border-b-0"
          >
            <div className="min-w-0">
              <div className="text-xs font-medium text-zinc-100">{fieldLabel}</div>
              {fieldDesc && <div className="text-[11px] text-zinc-500 mt-0.5">{fieldDesc}</div>}
            </div>
            <button
              type="button"
              onClick={() => updateVal(!checked)}
              className={`w-10 h-5.5 rounded-full p-0.5 transition cursor-pointer shrink-0 ${
                checked ? "bg-violet-600" : "bg-zinc-700"
              }`}
            >
              <div
                className={`w-4.5 h-4.5 rounded-full bg-white transition-transform ${
                  checked ? "translate-x-4.5" : "translate-x-0"
                }`}
              />
            </button>
          </div>
        )
      }

      if (field.type === "select") {
        const opts = Array.isArray(field.options) ? field.options : []
        return (
          <div key={`${fieldKey}:${idx}`} className="space-y-1 py-2 border-b border-white/[0.05] last:border-b-0">
            <label className="text-xs font-medium text-zinc-200">{fieldLabel}</label>
            {fieldDesc && <div className="text-[11px] text-zinc-500">{fieldDesc}</div>}
            <select
              value={String(val ?? "")}
              onChange={(e) => updateVal(e.target.value)}
              className="w-full rounded-xl bg-[#090a10] border border-white/[0.09] px-3 py-2 text-xs text-zinc-100 focus:outline-none focus:border-violet-500/50"
            >
              {opts.map((o, oi) => {
                if (!o || typeof o !== "object") return null
                const ov = String((o as { value?: unknown }).value ?? "")
                const ol = String((o as { label?: unknown }).label ?? ov)
                return (
                  <option key={`${ov}:${oi}`} value={ov}>
                    {ol}
                  </option>
                )
              })}
            </select>
          </div>
        )
      }

      if (field.type === "textarea") {
        return (
          <div key={`${fieldKey}:${idx}`} className="space-y-1 py-2 border-b border-white/[0.05] last:border-b-0">
            <label className="text-xs font-medium text-zinc-200">{fieldLabel}</label>
            {fieldDesc && <div className="text-[11px] text-zinc-500">{fieldDesc}</div>}
            <textarea
              rows={3}
              value={String(val ?? "")}
              placeholder={fieldPlaceholder}
              onChange={(e) => updateVal(e.target.value)}
              className="w-full rounded-xl bg-[#090a10] border border-white/[0.09] px-3 py-2 text-xs text-zinc-100 placeholder:text-zinc-600 focus:outline-none focus:border-violet-500/50"
            />
          </div>
        )
      }

      if (field.type === "string_array") {
        const arrText = Array.isArray(val) ? val.map((item) => String(item ?? "")).join("\n") : String(val ?? "")
        return (
          <div key={`${fieldKey}:${idx}`} className="space-y-1 py-2 border-b border-white/[0.05] last:border-b-0">
            <label className="text-xs font-medium text-zinc-200">{fieldLabel}</label>
            {fieldDesc && <div className="text-[11px] text-zinc-500">{fieldDesc}</div>}
            <textarea
              rows={3}
              value={arrText}
              placeholder={fieldPlaceholder || L("Одно значение на строку", "One value per line")}
              onChange={(e) =>
                updateVal(
                  e.target.value
                    .split(/\r?\n/)
                    .map((s) => s.trim())
                    .filter(Boolean)
                )
              }
              className="w-full rounded-xl bg-[#090a10] border border-white/[0.09] px-3 py-2 text-xs font-mono text-zinc-100 placeholder:text-zinc-600 focus:outline-none focus:border-violet-500/50"
            />
          </div>
        )
      }

      if (field.type === "secret") {
        const secretKey = `${pluginId}:${fieldKey}`
        const shown = Boolean(revealedSecrets[secretKey])
        return (
          <div key={`${fieldKey}:${idx}`} className="space-y-1 py-2 border-b border-white/[0.05] last:border-b-0">
            <label className="text-xs font-medium text-zinc-200">{fieldLabel}</label>
            {fieldDesc && <div className="text-[11px] text-zinc-500">{fieldDesc}</div>}
            <div className="relative">
              <input
                type={shown ? "text" : "password"}
                value={String(val ?? "")}
                placeholder={fieldPlaceholder || "••••••••"}
                onChange={(e) => updateVal(e.target.value)}
                className="w-full rounded-xl bg-[#090a10] border border-white/[0.09] pl-3 pr-9 py-2 text-xs font-mono text-zinc-100 placeholder:text-zinc-600 focus:outline-none focus:border-violet-500/50"
              />
              <button
                type="button"
                onClick={() => setRevealedSecrets((prev) => ({ ...prev, [secretKey]: !shown }))}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-zinc-500 hover:text-zinc-200 cursor-pointer"
              >
                {shown ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
              </button>
            </div>
          </div>
        )
      }

      return (
        <div key={`${fieldKey}:${idx}`} className="space-y-1 py-2 border-b border-white/[0.05] last:border-b-0">
          <label className="text-xs font-medium text-zinc-200">{fieldLabel}</label>
          {fieldDesc && <div className="text-[11px] text-zinc-500">{fieldDesc}</div>}
          <input
            type={field.type === "number" ? "number" : "text"}
            min={field.min}
            max={field.max}
            step={field.step}
            value={String(val ?? "")}
            placeholder={fieldPlaceholder}
            onChange={(e) =>
              updateVal(field.type === "number" ? Number(e.target.value) : e.target.value)
            }
            className="w-full rounded-xl bg-[#090a10] border border-white/[0.09] px-3 py-2 text-xs text-zinc-100 placeholder:text-zinc-600 focus:outline-none focus:border-violet-500/50"
          />
        </div>
      )
    } catch (err) {
      return (
        <div
          key={`err-field:${idx}`}
          className="my-1.5 rounded-xl border border-rose-500/25 bg-rose-500/10 px-3 py-2 text-[11px] text-rose-200 font-mono"
        >
          {L(
            `Повреждённое поле схемы (${String((field as { key?: unknown })?.key || `#${idx}`)}):`,
            `Malformed schema field (${String((field as { key?: unknown })?.key || `#${idx}`)}):`
          )}{" "}
          {err instanceof Error ? err.message : String(err)}
        </div>
      )
    }
  }

  if (!open) return null

  const activePlugin = section.startsWith("plugin:")
    ? plugins.find((p) => p.id === section.slice("plugin:".length)) || null
    : null
  const serverVersionDisplay = formatTwoDigitVersion(
    updateStatus?.serverVersion || auth.server.version
  )
  const clientVersionDisplay = formatTwoDigitVersion(runtimeClientVersion || CLIENT_VERSION)

  const uniqueDesktopVersions = Array.from(
    new Map(
      (updateStatus?.availableDesktopVersions || []).map((r) => {
        const ver = formatTwoDigitVersion(r.version)
        return [ver, { ...r, version: ver }]
      })
    ).values()
  )
  const latestDesktopVer = formatTwoDigitVersion(
    updateStatus?.latestDesktop?.version || clientVersionDisplay
  )
  const effectiveClientTargetVer = selectedClientVer
    ? formatTwoDigitVersion(selectedClientVer)
    : latestDesktopVer
  const isClientUpToDate = effectiveClientTargetVer === clientVersionDisplay
  const onlinePcs = (auth.user.onlinePcs || []).filter((c) => c.userId === undefined || c.userId === auth.user.id)
  const thisPcId = isElectron ? pcBridgeState?.clientId : undefined

  const ToggleRow = ({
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
  }) => (
    <div className="flex items-center justify-between gap-4 py-2.5 border-b border-white/[0.05] last:border-b-0">
      <div className="min-w-0">
        <div className="text-xs font-medium text-zinc-100">{label}</div>
        {desc && <div className="text-[11px] text-zinc-500 mt-0.5">{desc}</div>}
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

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-0 sm:p-4 lg-fade-in"
      onClick={onClose}
    >
      <div
        data-lg-no-spotlight="1"
        className="w-full max-w-5xl h-[100dvh] sm:h-[84dvh] rounded-none sm:rounded-2xl border-0 sm:border border-white/[0.1] bg-[#0d0f17] shadow-2xl flex flex-col md:flex-row overflow-hidden lg-modal-panel lg-safe-top lg-safe-bottom"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Left Harness Settings Navigation Sidebar (Desktop) */}
        <aside className="hidden md:flex w-64 shrink-0 border-r border-white/[0.07] bg-[#0a0b11] flex-col">
          <div className="p-3.5 border-b border-white/[0.06] space-y-2.5">
            <div className="flex items-center gap-2 text-sm font-bold text-white">
              <Settings className="w-4 h-4 text-violet-400" />
              <span>{t("settings.title")}</span>
            </div>
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={t("settings.search")}
                className="w-full rounded-xl bg-[#11131d] border border-white/[0.08] pl-8 pr-2.5 py-1.5 text-xs text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-violet-500/50"
              />
            </div>
          </div>

          <div className="flex-1 overflow-y-auto p-2.5 space-y-4">
            {/* Core Application & Engine Categories */}
            <div className="space-y-0.5">
              <div className="px-2.5 pb-1 text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
                {t("settings.group.core")}
              </div>
              {filteredCore.map((item) => {
                const Icon = item.icon
                const active = section === item.id || (section === "general" && item.id === "app")
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setSection(item.id)}
                    className={`w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl text-xs font-medium transition cursor-pointer ${
                      active
                        ? "bg-violet-600/25 border border-violet-500/40 text-white"
                        : "text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.04] border border-transparent"
                    }`}
                  >
                    <span className="flex items-center gap-2 min-w-0">
                      <Icon className={`w-3.5 h-3.5 shrink-0 ${active ? "text-violet-300" : "text-zinc-500"}`} />
                      <span className="truncate">{t(item.labelKey)}</span>
                    </span>
                    {item.id === "app" && clientReadyToRelaunch && (
                      <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse shrink-0" />
                    )}
                  </button>
                )
              })}
            </div>

            {/* Dedicated Plugins Section — Dynamic per-plugin settings tabs */}
            <div className="space-y-0.5">
              <div className="px-2.5 pb-1 flex items-center justify-between text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
                <span className="flex items-center gap-1.5">
                  <Puzzle className="w-3 h-3 text-violet-400" />
                  <span>{t("settings.group.plugins")}</span>
                </span>
                <span className="font-mono">{plugins.length}</span>
              </div>
              {filteredPlugins.length === 0 ? (
                <div className="px-2.5 py-2 text-[11px] text-zinc-600">{t("settings.noPlugins")}</div>
              ) : (
                filteredPlugins.map((p) => {
                  const sid: SettingsSectionId = `plugin:${p.id}`
                  const active = section === sid
                  return (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => setSection(sid)}
                      className={`w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl text-xs transition cursor-pointer ${
                        active
                          ? "bg-violet-600/25 border border-violet-500/40 text-white font-medium"
                          : "text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.04] border border-transparent"
                      }`}
                    >
                      <span className="flex items-center gap-2 min-w-0">
                        <span
                          className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                            p.updateMeta?.updateAvailable
                              ? "bg-sky-400 animate-pulse"
                              : p.enabled
                                ? "bg-emerald-400"
                                : "bg-zinc-600"
                          }`}
                        />
                        <span className="truncate">{p.name}</span>
                      </span>
                      <span className="flex items-center gap-1 shrink-0">
                        <span
                          className={`px-1 py-0.5 rounded text-[8.5px] font-medium ${
                            p.scope === "user" || !p.isShared
                              ? "bg-violet-500/15 text-violet-300"
                              : "bg-emerald-500/15 text-emerald-300"
                          }`}
                        >
                          {p.scope === "user" || !p.isShared ? L("Личный", "Personal") : L("Общий", "Shared")}
                        </span>
                        {Array.isArray(p.settingsSchema) && p.settingsSchema.length > 0 && (
                          <span className="px-1.5 py-0.5 rounded bg-white/[0.06] text-[9px] font-mono text-zinc-400">
                            {p.settingsSchema.length}
                          </span>
                        )}
                      </span>
                    </button>
                  )
                })
              )}
            </div>
          </div>

          {/* Synced account & version footer inside Settings sidebar */}
          <div className="p-3 border-t border-white/[0.06] space-y-1 text-[10px] text-zinc-500">
            <div className="flex items-center justify-between gap-2">
              <span className="truncate font-medium text-zinc-400">@{auth.user.username}</span>
              <span className="text-[9.5px] text-emerald-400/80 whitespace-nowrap">
                {L("Синхр. с сервером", "Synced with server")}
              </span>
            </div>
            <div className="flex items-center justify-between gap-2 font-mono">
              <span className="whitespace-nowrap">{t("settings.footer.client")} v{clientVersionDisplay}</span>
              <span className="whitespace-nowrap">{t("settings.footer.server")} v{serverVersionDisplay}</span>
            </div>
          </div>
        </aside>

        {/* Right Content Pane */}
        <div className="flex-1 flex flex-col min-w-0 min-h-0">
          {/* Header */}
          <div className="px-3.5 sm:px-6 py-3 sm:py-3.5 border-b border-white/[0.07] flex items-center justify-between gap-2.5 shrink-0">
            <div className="min-w-0 flex items-center gap-2">
              <Settings className="w-4 h-4 text-violet-400 md:hidden shrink-0" />
              <h2 className="text-sm font-semibold text-white truncate">
                {activePlugin
                  ? L(`Плагин: ${activePlugin.name}`, `Plugin: ${activePlugin.name}`)
                  : (() => {
                      const found = visibleCoreSections.find(
                        (c) => c.id === (section === "general" || section === "updates" ? "app" : section)
                      )
                      return found ? t(found.labelKey) : t("settings.title")
                    })()}
              </h2>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              {userAgentPrefs && section === "agent" && (
                <button
                  type="button"
                  disabled={savingUserPrefs}
                  onClick={savePersonalAgentSettings}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-violet-600 hover:bg-violet-500 text-xs font-semibold text-white cursor-pointer disabled:opacity-50"
                >
                  {savingUserPrefs ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
                  <span>{L("Сохранить", "Save")}</span>
                </button>
              )}
              <button
                type="button"
                onClick={onClose}
                className="p-1.5 rounded-lg text-zinc-400 hover:text-white hover:bg-white/[0.08] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Mobile Section Tabs Strip */}
          <div className="md:hidden border-b border-white/[0.07] bg-[#0a0b11]/95 px-3 py-2 shrink-0">
            <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
              {visibleCoreSections.map((item) => {
                const Icon = item.icon
                const active =
                  section === item.id || ((section === "general" || section === "updates") && item.id === "app")
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setSection(item.id)}
                    className={`shrink-0 inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-xs font-medium border transition cursor-pointer whitespace-nowrap ${
                      active
                        ? "bg-violet-600/25 border-violet-500/45 text-white"
                        : "bg-white/[0.03] border-white/[0.06] text-zinc-400 hover:text-zinc-100"
                    }`}
                  >
                    <Icon className={`w-3.5 h-3.5 shrink-0 ${active ? "text-violet-300" : "text-zinc-500"}`} />
                    <span>{t(item.labelKey)}</span>
                    {item.id === "app" && clientReadyToRelaunch && (
                      <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                    )}
                  </button>
                )
              })}
              {plugins.length > 0 && (
                <>
                  <span className="h-4 w-px bg-white/[0.1] shrink-0 mx-0.5" />
                  {plugins.map((p) => {
                    const sid: SettingsSectionId = `plugin:${p.id}`
                    const active = section === sid
                    return (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => setSection(sid)}
                        className={`shrink-0 inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-xs border transition cursor-pointer whitespace-nowrap ${
                          active
                            ? "bg-violet-600/25 border-violet-500/45 text-white font-medium"
                            : "bg-white/[0.03] border-white/[0.06] text-zinc-400 hover:text-zinc-100"
                        }`}
                      >
                        <span
                          className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                            p.updateMeta?.updateAvailable
                              ? "bg-sky-400 animate-pulse"
                              : p.enabled
                                ? "bg-emerald-400"
                                : "bg-zinc-600"
                          }`}
                        />
                        <span>{p.name}</span>
                      </button>
                    )
                  })}
                </>
              )}
            </div>
          </div>

          {section === "import" ? (
            <div className="flex-1 flex flex-col min-h-0 overflow-hidden">
              <SessionImportPanel
                client={client}
                embedded
                onImported={() => {
                  onSessionsImported?.()
                }}
              />
            </div>
          ) : (
          <div className="flex-1 overflow-y-auto p-3.5 sm:p-6 space-y-4 sm:space-y-5">
            {loading && !userAgentPrefs ? (
              <BootSplash
                variant="panel"
                title={L("Настройки", "Settings")}
                subtitle={L("Загрузка ваших настроек с сервера...", "Loading your settings from server...")}
              />
            ) : (
              <>
                {/* 1. DEDICATED PERSONAL APP PAGE ("Приложение") — Synced to server per user! */}
                {(section === "app" || section === "general" || section === "updates") && (
                  <div className="space-y-4">
                    {/* 1A. Language, Currency, Reasoning Effort & Notifications */}
                    <div className="rounded-2xl border border-white/[0.08] bg-[#11131d] p-4 space-y-2">
                      <div className="flex items-center justify-between gap-2 mb-1">
                        <div className="flex items-center gap-2 text-xs font-semibold text-white">
                          <Languages className="w-4 h-4 text-cyan-400" />
                          <span>{L("Персональные предпочтения", "Personal Preferences")}</span>
                        </div>
                        <span className="text-[10px] text-zinc-500">
                          {L("Сохраняются в аккаунте", "Synced to your account")}
                        </span>
                      </div>

                      <div className="flex items-center justify-between gap-4 py-2 border-b border-white/[0.05]">
                        <div>
                          <div className="text-xs font-medium text-zinc-100">
                            {t("app.language.title")}
                            {langSetting === "auto"
                              ? ` (${detectSystemLanguage() === "ru" ? "Русский" : "English"})`
                              : ""}
                          </div>
                        </div>
                        <select
                          value={langSetting}
                          onChange={(e) => {
                            const next = e.target.value as AppLanguageSetting
                            setLangSetting(next)
                            client.patch("/api/user/preferences", { appLanguage: next }).catch(() => {})
                            toast.success(
                              next === "auto"
                                ? detectSystemLanguage() === "ru"
                                  ? "Язык приложения: Авто (RU)"
                                  : "Application language: Auto (EN)"
                                : next === "ru"
                                  ? "Язык приложения: Русский"
                                  : "Application language: English"
                            )
                          }}
                          className="rounded-xl bg-[#090a10] border border-white/[0.09] px-3 py-1.5 text-xs text-zinc-100 focus:outline-none"
                        >
                          <option value="auto">{t("app.language.auto")}</option>
                          <option value="ru">{t("app.language.ru")}</option>
                          <option value="en">{t("app.language.en")}</option>
                        </select>
                      </div>

                      <div className="flex items-center justify-between gap-4 py-2 border-b border-white/[0.05]">
                        <div className="text-xs font-medium text-zinc-100">{t("app.currency.title")}</div>
                        <select
                          value={currency}
                          onChange={(e) => {
                            const next = e.target.value as DisplayCurrency
                            setCurrency(next)
                            client.patch("/api/user/preferences", { displayCurrency: next }).catch(() => {})
                            toast.success(L(`Валюта отображения: ${next}`, `Display currency: ${next}`))
                          }}
                          className="rounded-xl bg-[#090a10] border border-white/[0.09] px-3 py-1.5 text-xs text-zinc-100 focus:outline-none"
                        >
                          <option value="USD">USD ($)</option>
                          <option value="RUB">RUB (₽)</option>
                          <option value="CNY">CNY (¥)</option>
                          <option value="EUR">EUR (€)</option>
                        </select>
                      </div>

                      <div className="flex items-center justify-between gap-4 py-2 border-b border-white/[0.05]">
                        <div className="text-xs font-medium text-zinc-100">{t("app.effort.title")}</div>
                        <select
                          value={defaultEffort}
                          onChange={(e) => {
                            const val = e.target.value as EffortLevel
                            setDefaultEffort(val)
                            localStorage.setItem("lg:reasoningEffort", val)
                            updateUiPref("defaultReasoningEffort", val)
                            toast.success(`Effort: ${val}`)
                          }}
                          className="rounded-xl bg-[#090a10] border border-white/[0.09] px-3 py-1.5 text-xs text-zinc-100 focus:outline-none"
                        >
                          <option value="minimal">Minimal</option>
                          <option value="low">Low</option>
                          <option value="medium">Medium</option>
                          <option value="high">High</option>
                          <option value="xhigh">XHigh</option>
                          <option value="max">Max</option>
                        </select>
                      </div>

                      <ToggleRow
                        label={t("app.notifications.title")}
                        checked={desktopNotif}
                        onChange={(next) => {
                          updateNotifPrefs((prev) => ({ ...prev, osNotifications: next }))
                        }}
                      />

                      <div className="flex items-center justify-between gap-4 pt-2">
                        <div>
                          <div className="text-xs font-medium text-zinc-100">
                            {L("События и правила уведомлений", "Notification events & rules")}
                          </div>
                          <div className="text-[11px] text-zinc-500 mt-0.5">
                            {L(
                              `Активно ${ALL_NOTIFICATION_EVENT_KEYS.filter((k) => notifPrefs.events[k]).length} из ${ALL_NOTIFICATION_EVENT_KEYS.length} событий (квоты, прокси, агент, PC Bridge, Git…)`,
                              `${ALL_NOTIFICATION_EVENT_KEYS.filter((k) => notifPrefs.events[k]).length} of ${ALL_NOTIFICATION_EVENT_KEYS.length} events active (quotas, proxies, agent, PC Bridge, Git…)`
                            )}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => setSection("notifications")}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-violet-500/15 hover:bg-violet-500/25 border border-violet-500/30 text-xs font-medium text-violet-200 transition cursor-pointer shrink-0"
                        >
                          <Bell className="w-3.5 h-3.5" />
                          <span>{L("Настроить", "Configure")}</span>
                        </button>
                      </div>
                    </div>

                    {/* 1B. Multi-PC Bridge: all online computers of this account (any number allowed) */}
                    {(isAdmin || auth.user.quotas.canUsePcBridge) && (
                      <div className="rounded-2xl border border-white/[0.08] bg-[#11131d] p-4 space-y-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2 text-xs font-semibold text-white">
                            <Laptop className="w-4 h-4 text-cyan-400" />
                            <span>{t("app.bridge.title")}</span>
                          </div>
                          <span className="text-[10px] px-2 py-0.5 rounded-full border border-white/[0.1] bg-white/[0.04] text-zinc-400">
                            {onlinePcs.length > 0
                              ? L(`Онлайн: ${onlinePcs.length}`, `Online: ${onlinePcs.length}`)
                              : L("Нет подключённых ПК", "No connected PCs")}
                          </span>
                        </div>

                        {onlinePcs.length > 0 ? (
                          <div className="space-y-2">
                            {onlinePcs.map((pc) => (
                              <div
                                key={pc.clientId}
                                className="rounded-xl border border-white/[0.08] bg-[#090a10] px-3 py-2.5 flex flex-wrap items-center justify-between gap-2.5"
                              >
                                <div className="min-w-0 flex items-center gap-2 flex-wrap">
                                  <span className="w-2 h-2 rounded-full shrink-0 bg-emerald-400 shadow-[0_0_6px_#34d399]" />
                                  <span className="text-xs font-semibold text-white truncate">{pc.hostname}</span>
                                  <span className="text-[10px] font-mono text-zinc-500">
                                    {pc.platform}/{pc.arch}
                                  </span>
                                  {pc.clientId === thisPcId && (
                                    <span className="text-[10px] px-1.5 py-0.5 rounded bg-emerald-500/15 border border-emerald-500/30 text-emerald-300">
                                      {L("Этот ПК", "This PC")}
                                    </span>
                                  )}
                                </div>
                                {onUnbindPcBridge && (
                                  <button
                                    type="button"
                                    disabled={unbindingPc}
                                    onClick={async () => {
                                      setUnbindingPc(true)
                                      try {
                                        await onUnbindPcBridge(pc.clientId)
                                      } finally {
                                        setUnbindingPc(false)
                                      }
                                    }}
                                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-rose-500/12 hover:bg-rose-500/22 border border-rose-500/30 text-[11px] font-medium text-rose-200 cursor-pointer disabled:opacity-50"
                                  >
                                    {unbindingPc ? (
                                      <Loader2 className="w-3 h-3 animate-spin" />
                                    ) : (
                                      <Unlink className="w-3 h-3" />
                                    )}
                                    <span>{L("Отключить", "Disconnect")}</span>
                                  </button>
                                )}
                              </div>
                            ))}
                          </div>
                        ) : (
                          <div className="rounded-xl border border-dashed border-white/[0.09] bg-[#090a10]/60 px-3 py-2.5 text-[11px] text-zinc-400">
                            {L(
                              "Ни один ПК сейчас не подключён. Включите PC Bridge в Desktop-приложении — можно подключить несколько компьютеров, агент увидит их все и выберет нужный.",
                              "No PC is currently connected. Enable PC Bridge in the Desktop app — you can connect multiple machines, and the agent will see all of them and pick the right one."
                            )}
                          </div>
                        )}

                        {isElectron && (
                          <ToggleRow
                            label={t("app.bridge.toggle")}
                            desc={
                              pcBridgeState?.connected
                                ? `${pcBridgeState.hostname} (${pcBridgeState.platform}/${pcBridgeState.arch})`
                                : pcBridgeState?.lastError || L("Не подключён", "Disconnected")
                            }
                            checked={Boolean(pcBridgeState?.enabled)}
                            onChange={(next) => onTogglePcBridge(next)}
                          />
                        )}
                      </div>
                    )}

                    {/* 1C. Personal Plugin Auto-Update Toggle */}
                    <div className="rounded-2xl border border-white/[0.08] bg-[#11131d] p-4 space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2 mb-1">
                        <div className="flex items-center gap-2 text-xs font-semibold text-white">
                          <Puzzle className="w-4 h-4 text-violet-400" />
                          <span>{t("app.pluginsAuto.title")}</span>
                        </div>
                        <button
                          type="button"
                          disabled={checkingPlugins}
                          onClick={handleCheckAllPluginUpdates}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] text-[11px] text-zinc-200 cursor-pointer disabled:opacity-50"
                        >
                          <RefreshCw className={`w-3 h-3 ${checkingPlugins ? "animate-spin" : ""}`} />
                          <span>{t("app.pluginsAuto.checkAllBtn")}</span>
                        </button>
                      </div>

                      <ToggleRow
                        label={t("app.pluginsAuto.userLabel")}
                        checked={userAgentPrefs?.pluginAutoUpdate !== false}
                        onChange={handleToggleUserPluginAutoUpdate}
                      />
                    </div>

                    {/* 1D. Desktop App Updates (Desktop Electron client ONLY) */}
                    {isElectron && (
                    <div className="rounded-2xl border border-white/[0.08] bg-[#11131d] p-4 space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2 text-xs font-semibold text-white">
                          <ArrowUpCircle className="w-4 h-4 text-emerald-400" />
                          <span>{t("app.updates.title")}</span>
                          <span className="px-2 py-0.5 rounded-lg bg-cyan-500/15 border border-cyan-500/30 font-mono text-[11px] font-bold text-cyan-200 whitespace-nowrap">
                            v{clientVersionDisplay}
                          </span>
                          {updateStatus?.clientUpdateAvailable && updateStatus.latestDesktop && (
                            <span className="px-2 py-0.5 rounded-lg bg-sky-500/15 border border-sky-500/30 font-mono text-[10.5px] text-sky-200 whitespace-nowrap">
                              → v{formatTwoDigitVersion(updateStatus.latestDesktop.version)}
                            </span>
                          )}
                        </div>
                        <button
                          type="button"
                          onClick={() => onRefreshUpdateStatus(true)}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] text-xs text-zinc-200 cursor-pointer"
                        >
                          <RefreshCw className="w-3.5 h-3.5" />
                          <span>{t("app.updates.checkNow")}</span>
                        </button>
                      </div>

                      <div className="space-y-1.5">
                        <label className="text-xs font-medium text-zinc-100">{t("app.updates.policy")}</label>
                        <select
                          value={clientUpdaterCfg.clientAutoUpdatePolicy || "incompatible_only"}
                          onChange={(e) => handleClientAutoUpdatePolicy(e.target.value as AutoUpdatePolicy)}
                          className="w-full rounded-xl bg-[#090a10] border border-white/[0.09] px-3 py-2 text-xs text-zinc-100 focus:outline-none focus:border-violet-500/50"
                        >
                          <option value="always">{t("app.updates.policyAlways")}</option>
                          <option value="incompatible_only">{t("app.updates.policyIncompatible")}</option>
                          <option value="manual">{t("app.updates.policyManual")}</option>
                        </select>
                      </div>

                      <div className="flex gap-2 pt-1">
                        <select
                          disabled={clientBusy}
                          value={selectedClientVer}
                          onChange={(e) => setSelectedClientVer(e.target.value)}
                          className="flex-1 rounded-xl bg-[#090a10] border border-white/[0.09] px-2.5 py-1.5 text-xs text-zinc-100 font-mono disabled:opacity-50"
                        >
                          <option value="">
                            {L(`Последняя (v${latestDesktopVer})`, `Latest (v${latestDesktopVer})`)}
                          </option>
                          {uniqueDesktopVersions.map((r) => (
                            <option key={r.version} value={r.version}>
                              v{r.version}
                            </option>
                          ))}
                        </select>
                        <button
                          type="button"
                          disabled={clientBusy || isClientUpToDate}
                          onClick={() => handleDownloadClientVersion()}
                          className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold shrink-0 transition ${
                            isClientUpToDate && !clientBusy
                              ? "bg-white/[0.06] border border-white/[0.08] text-zinc-400 cursor-not-allowed"
                              : "bg-violet-600 hover:bg-violet-500 text-white cursor-pointer disabled:opacity-50"
                          }`}
                        >
                          {clientBusy ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : isClientUpToDate ? (
                            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
                          ) : (
                            <Download className="w-3.5 h-3.5" />
                          )}
                          <span>
                            {clientBusy
                              ? clientUpdateProgress?.percent
                                ? `${clientUpdateProgress.percent}%`
                                : "..."
                              : isClientUpToDate
                                ? t("app.updates.upToDate")
                                : t("app.updates.install")}
                          </span>
                        </button>
                      </div>

                      {clientUpdateProgress && clientUpdateProgress.status !== "idle" && (
                        <div
                          className={`rounded-xl border p-3 space-y-2 text-xs ${
                            clientReadyToRelaunch
                              ? "border-emerald-500/40 bg-emerald-500/12 text-emerald-100"
                              : clientUpdateProgress.status === "error"
                                ? "border-rose-500/35 bg-rose-500/10 text-rose-200"
                                : "border-violet-500/30 bg-violet-500/10 text-violet-100"
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span>
                              {clientReadyToRelaunch
                                ? t("app.updates.relaunchReady", {
                                    version: formatTwoDigitVersion(clientUpdateProgress.version),
                                  })
                                : clientUpdateProgress.message}
                            </span>
                          </div>
                          {["checking", "downloading", "installing"].includes(clientUpdateProgress.status) && (
                            <div className="h-1.5 w-full rounded-full bg-black/40 overflow-hidden">
                              <div
                                className="h-full bg-violet-400 transition-[width] duration-200"
                                style={{
                                  width: `${Math.max(
                                    clientUpdateProgress.status === "installing" ? 96 : 6,
                                    Math.min(100, clientUpdateProgress.percent || 0)
                                  )}%`,
                                }}
                              />
                            </div>
                          )}
                          {clientReadyToRelaunch && (
                            <button
                              type="button"
                              onClick={() => window.lessgravityDesktop?.updaterRelaunch?.()}
                              className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-zinc-950 font-semibold text-xs cursor-pointer transition"
                            >
                              <RefreshCw className="w-3.5 h-3.5" />
                              <span>
                                {t("app.updates.relaunchBtn")} (v{formatTwoDigitVersion(clientUpdateProgress.version)})
                              </span>
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                    )}

                    {/* Personal Account API Tokens */}
                    <UserApiKeysCard client={client} auth={auth} />
                  </div>
                )}

                {/* 1A2. NOTIFICATIONS & EVENTS */}
                {section === "notifications" && (
                  <div className="space-y-4">
                    {/* Delivery channels & Quiet mode */}
                    <div className="rounded-2xl border border-white/[0.08] bg-[#11131d] p-4 space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2 mb-1">
                        <div className="flex items-center gap-2 text-xs font-semibold text-white">
                          <Bell className="w-4 h-4 text-violet-400" />
                          <span>{L("Способы доставки и режим тишины", "Delivery Channels & Quiet Mode")}</span>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            emitAppNotification({
                              eventKey: "accountQuotaRestored",
                              category: "accounts",
                              kind: "success",
                              title: L("Тестовое уведомление Lessgravity", "Test Lessgravity Notification"),
                              description: L(
                                "Так выглядят уведомления о восстановлении лимитов, событиях агента и состоянии прокси.",
                                "This is how quota recovery, agent, and proxy alerts look."
                              ),
                              bypassQuiet: true,
                              prefs: {
                                ...notifPrefs,
                                inAppToasts: true,
                                events: { ...notifPrefs.events, accountQuotaRestored: true },
                              },
                              soundEnabled: uiPrefs.soundEffects,
                            })
                          }}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-violet-500/15 hover:bg-violet-500/25 border border-violet-500/30 text-[11px] font-medium text-violet-200 transition cursor-pointer"
                        >
                          <Volume2 className="w-3 h-3" />
                          {L("Проверить уведомление", "Test notification")}
                        </button>
                      </div>

                      <ToggleRow
                        label={L("Всплывающие уведомления в приложении", "In-app toast popups")}
                        desc={L(
                          "Если выключено — события всё равно сохраняются в журнале колокольчика",
                          "When off, events are still recorded in the notification bell history"
                        )}
                        checked={notifPrefs.inAppToasts}
                        onChange={(v) => updateNotifPrefs((prev) => ({ ...prev, inAppToasts: v }))}
                      />

                      <ToggleRow
                        label={L("Системные уведомления ОС", "Native OS notifications")}
                        desc={L(
                          "Уведомления macOS / Windows / Linux с переходом к нужной вкладке или чату по клику",
                          "macOS / Windows / Linux desktop notifications with click-to-navigate"
                        )}
                        checked={notifPrefs.osNotifications}
                        onChange={(v) => {
                          if (
                            v &&
                            !window.lessgravityDesktop?.showNotification &&
                            typeof Notification !== "undefined" &&
                            Notification.permission === "default"
                          ) {
                            Notification.requestPermission().catch(() => {})
                          }
                          updateNotifPrefs((prev) => ({ ...prev, osNotifications: v }))
                        }}
                      />

                      {notifPrefs.osNotifications && (
                        <ToggleRow
                          label={L(
                            "Уведомления ОС только когда окно не в фокусе",
                            "OS notifications only when window is unfocused"
                          )}
                          desc={L(
                            "Не дублировать системным баннером, если вы уже смотрите в окно Lessgravity (кроме срочных запросов)",
                            "Avoid duplicate OS banners while Lessgravity is already focused (except urgent prompts)"
                          )}
                          checked={notifPrefs.osOnlyWhenUnfocused}
                          onChange={(v) =>
                            updateNotifPrefs((prev) => ({ ...prev, osOnlyWhenUnfocused: v }))
                          }
                        />
                      )}

                      <ToggleRow
                        label={L("Звуковой сигнал уведомлений", "Notification sound chime")}
                        desc={L(
                          "Короткий мягкий сигнал при появлении уведомления",
                          "Subtle harmonic chime when a notification arrives"
                        )}
                        checked={uiPrefs.soundEffects}
                        onChange={(v) => updateUiPref("soundEffects", v)}
                      />

                      <ToggleRow
                        label={L("Режим «Не беспокоить»", "Quiet mode (Do Not Disturb)")}
                        desc={L(
                          "Скрывает всплывающие окна и звук, оставляя всё в журнале; критичные запросы ПК всё равно показываются",
                          "Silences popups and sound while keeping history; urgent PC approvals still show"
                        )}
                        checked={notifPrefs.quietMode}
                        onChange={(v) => updateNotifPrefs((prev) => ({ ...prev, quietMode: v }))}
                      />
                    </div>

                    {/* Quota & Balance thresholds */}
                    <div className="rounded-2xl border border-white/[0.08] bg-[#11131d] p-4 space-y-3">
                      <div className="text-xs font-semibold text-white">
                        {L("Пороги срабатывания по квотам и балансу", "Quota & Balance Alert Thresholds")}
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                        <label className="block space-y-1">
                          <span className="text-[11px] text-zinc-400">
                            {L("Низкая квота (≤ %)", "Low quota (≤ %)")}
                          </span>
                          <input
                            type="number"
                            min={1}
                            max={90}
                            value={notifPrefs.quotaLowThresholdPct}
                            onChange={(e) => {
                              const val = Math.max(1, Math.min(90, Math.round(Number(e.target.value) || 20)))
                              updateNotifPrefs((prev) => ({ ...prev, quotaLowThresholdPct: val }))
                            }}
                            className="w-full rounded-xl bg-[#090a10] border border-white/[0.09] px-3 py-1.5 text-xs font-mono text-zinc-100 focus:outline-none focus:border-violet-500/40"
                          />
                        </label>
                        <label className="block space-y-1">
                          <span className="text-[11px] text-zinc-400">
                            {L("Шаг дельты квоты (≥ %)", "Quota delta step (≥ %)")}
                          </span>
                          <input
                            type="number"
                            min={1}
                            max={50}
                            value={notifPrefs.quotaDeltaPct}
                            onChange={(e) => {
                              const val = Math.max(1, Math.min(50, Math.round(Number(e.target.value) || 10)))
                              updateNotifPrefs((prev) => ({ ...prev, quotaDeltaPct: val }))
                            }}
                            className="w-full rounded-xl bg-[#090a10] border border-white/[0.09] px-3 py-1.5 text-xs font-mono text-zinc-100 focus:outline-none focus:border-violet-500/40"
                          />
                        </label>
                        <label className="block space-y-1">
                          <span className="text-[11px] text-zinc-400">
                            {L("Низкий баланс PAYG (≤ $)", "Low PAYG balance (≤ $)")}
                          </span>
                          <input
                            type="number"
                            min={0}
                            max={10000}
                            step={0.5}
                            value={notifPrefs.balanceLowThresholdUsd}
                            onChange={(e) => {
                              const val = Math.max(0, Math.min(10000, Number(e.target.value) || 0))
                              updateNotifPrefs((prev) => ({ ...prev, balanceLowThresholdUsd: val }))
                            }}
                            className="w-full rounded-xl bg-[#090a10] border border-white/[0.09] px-3 py-1.5 text-xs font-mono text-zinc-100 focus:outline-none focus:border-violet-500/40"
                          />
                        </label>
                      </div>
                    </div>

                    {/* Global quick actions */}
                    <div className="flex flex-wrap items-center justify-between gap-2 px-1">
                      <span className="text-[11px] text-zinc-400">
                        {L(
                          `События уведомлений (${ALL_NOTIFICATION_EVENT_KEYS.filter((k) => notifPrefs.events[k]).length}/${ALL_NOTIFICATION_EVENT_KEYS.length} включено)`,
                          `Notification events (${ALL_NOTIFICATION_EVENT_KEYS.filter((k) => notifPrefs.events[k]).length}/${ALL_NOTIFICATION_EVENT_KEYS.length} enabled)`
                        )}
                      </span>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() =>
                            updateNotifPrefs((prev) => {
                              const events = { ...prev.events }
                              for (const k of ALL_NOTIFICATION_EVENT_KEYS) events[k] = true
                              return { ...prev, events }
                            })
                          }
                          className="px-2.5 py-1 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.08] text-[11px] text-zinc-200 cursor-pointer"
                        >
                          {L("Включить все", "Enable all")}
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            updateNotifPrefs((prev) => ({
                              ...prev,
                              events: { ...DEFAULT_NOTIFICATION_PREFS.events },
                            }))
                          }
                          className="px-2.5 py-1 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.08] text-[11px] text-zinc-400 hover:text-zinc-200 cursor-pointer"
                        >
                          {L("По умолчанию", "Reset defaults")}
                        </button>
                      </div>
                    </div>

                    {/* Categorized event toggles */}
                    {NOTIFICATION_CATEGORY_META.map((cat) => {
                      const catEvents = NOTIFICATION_EVENT_CATALOG.filter((e) => e.category === cat.id)
                      const enabledCount = catEvents.filter((e) => notifPrefs.events[e.key]).length
                      const allOn = enabledCount === catEvents.length
                      return (
                        <div
                          key={cat.id}
                          className="rounded-2xl border border-white/[0.08] bg-[#11131d] p-4 space-y-1.5"
                        >
                          <div className="flex items-center justify-between gap-2 pb-1.5 border-b border-white/[0.05]">
                            <div className="flex items-center gap-2">
                              <span className="text-xs font-semibold text-white">
                                {L(cat.titleRu, cat.titleEn)}
                              </span>
                              <span className="text-[10px] font-mono text-zinc-500">
                                {enabledCount}/{catEvents.length}
                              </span>
                            </div>
                            <button
                              type="button"
                              onClick={() => {
                                const targetState = !allOn
                                updateNotifPrefs((prev) => {
                                  const nextEvents = { ...prev.events }
                                  for (const ev of catEvents) {
                                    nextEvents[ev.key as NotificationEventKey] = targetState
                                  }
                                  return { ...prev, events: nextEvents }
                                })
                              }}
                              className="text-[10px] text-violet-300 hover:text-violet-200 cursor-pointer"
                            >
                              {allOn ? L("Выключить все", "Disable all") : L("Включить все", "Enable all")}
                            </button>
                          </div>

                          {catEvents.map((ev) => (
                            <ToggleRow
                              key={ev.key}
                              label={
                                ev.urgent
                                  ? `${L(ev.titleRu, ev.titleEn)} · ${L("Важно", "Urgent")}`
                                  : L(ev.titleRu, ev.titleEn)
                              }
                              desc={L(ev.descRu, ev.descEn)}
                              checked={Boolean(notifPrefs.events[ev.key])}
                              onChange={(v) =>
                                updateNotifPrefs((prev) => ({
                                  ...prev,
                                  events: { ...prev.events, [ev.key]: v },
                                }))
                              }
                            />
                          ))}
                        </div>
                      )
                    })}
                  </div>
                )}

                {/* 1B. INTERFACE & CHAT PREFERENCES (ALL users) */}
                {section === "interface" && (
                  <div className="space-y-4">
                    <div className="rounded-2xl border border-white/[0.08] bg-[#11131d] p-4 space-y-2">
                      <div className="flex items-center gap-2 text-xs font-semibold text-white mb-1">
                        <Sparkles className="w-4 h-4 text-zinc-300" />
                        <span>{L("Визуальные эффекты и плотность", "Visual Effects & Density")}</span>
                      </div>
                      <ToggleRow
                        label={L("Подсветка элементов за курсором", "Cursor spotlight glow")}
                        desc={L(
                          "Мягкий монохромный блик на кнопках, карточках, пузырях чата и сайдбаре",
                          "Subtle monochrome highlight following the cursor on buttons, cards, chat bubbles, and sidebar"
                        )}
                        checked={uiPrefs.cursorSpotlight}
                        onChange={(v) => updateUiPref("cursorSpotlight", v)}
                      />
                      <ToggleRow
                        label={L("Компактный режим чата", "Compact chat mode")}
                        desc={L(
                          "Уменьшенные отступы между сообщениями и карточками",
                          "Tighter spacing between messages and cards"
                        )}
                        checked={uiPrefs.compactUi}
                        onChange={(v) => updateUiPref("compactUi", v)}
                      />
                      <ToggleRow
                        label={L("Уменьшить анимации интерфейса", "Reduce UI motion")}
                        desc={L(
                          "Отключает плавные переходы и импульс кликов для мгновенного отклика",
                          "Disables smooth transitions and click ripples for instant response"
                        )}
                        checked={uiPrefs.reduceMotion}
                        onChange={(v) => updateUiPref("reduceMotion", v)}
                      />
                      <ToggleRow
                        label={L("Звуковые эффекты", "Sound effects")}
                        desc={L(
                          "Тихий звуковой сигнал при завершении длинных задач",
                          "Subtle chime when long tasks finish"
                        )}
                        checked={uiPrefs.soundEffects}
                        onChange={(v) => updateUiPref("soundEffects", v)}
                      />
                    </div>

                    <div className="rounded-2xl border border-white/[0.08] bg-[#11131d] p-4 space-y-2">
                      <div className="flex items-center gap-2 text-xs font-semibold text-white mb-1">
                        <Bot className="w-4 h-4 text-zinc-300" />
                        <span>{L("Лента чата и сабагенты", "Chat Feed & Subagents")}</span>
                      </div>
                      <div className="flex items-center justify-between gap-4 py-2 border-b border-white/[0.05]">
                        <div>
                          <div className="text-xs font-medium text-zinc-100">
                            {L("Ширина ленты чата", "Chat feed width")}
                          </div>
                          <div className="text-[11px] text-zinc-500 mt-0.5">
                            {L(
                              "Максимальная ширина сообщений в рабочей области",
                              "Maximum width of messages in the workspace"
                            )}
                          </div>
                        </div>
                        <select
                          value={uiPrefs.chatWidth}
                          onChange={(e) => updateUiPref("chatWidth", e.target.value as ChatWidthMode)}
                          className="rounded-xl bg-[#090a10] border border-white/[0.09] px-3 py-1.5 text-xs text-zinc-100"
                        >
                          <option value="compact">{L("Узкая", "Narrow")}</option>
                          <option value="standard">{L("Стандартная", "Standard")}</option>
                          <option value="wide">{L("Широкая", "Wide")}</option>
                          <option value="full">{L("На весь экран", "Full width")}</option>
                        </select>
                      </div>
                      <ToggleRow
                        label={L("Отправка сообщений по Enter", "Send messages with Enter")}
                        desc={L(
                          "Когда выключено, Enter переносит строку, а отправка — по ⌘/Ctrl + Enter",
                          "When off, Enter inserts a newline and ⌘/Ctrl + Enter sends"
                        )}
                        checked={uiPrefs.sendOnEnter}
                        onChange={(v) => updateUiPref("sendOnEnter", v)}
                      />
                      <ToggleRow
                        label={L("Автопрокрутка во время ответа", "Auto-scroll during responses")}
                        checked={uiPrefs.autoScroll}
                        onChange={(v) => updateUiPref("autoScroll", v)}
                      />
                      <ToggleRow
                        label={L("Автоматически раскрывать размышления", "Auto-expand thinking blocks")}
                        checked={uiPrefs.autoExpandThinking}
                        onChange={(v) => updateUiPref("autoExpandThinking", v)}
                      />
                      <ToggleRow
                        label={L("Показывать метрики и действия под сообщениями", "Show message footers & actions")}
                        desc={L(
                          "Время, токены, стоимость, модель и кнопки копирования/отката",
                          "Timestamp, tokens, cost, model, and copy/revert buttons"
                        )}
                        checked={uiPrefs.showMessageFooters}
                        onChange={(v) => updateUiPref("showMessageFooters", v)}
                      />
                      <ToggleRow
                        label={L("Стримить чат сабагентов в реальном времени", "Stream subagent chat live")}
                        desc={L(
                          "Показывать живой поток текста и мыслей во вкладке «Сабагенты»",
                          'Show live text and reasoning stream in the "Subagents" tab'
                        )}
                        checked={uiPrefs.subagentLiveStream}
                        onChange={(v) => updateUiPref("subagentLiveStream", v)}
                      />
                    </div>
                  </div>
                )}

                {/* 2. PERSONAL AGENT & CONTEXT (100% user-scoped & synced to server across Desktop/Web/Phone) */}
                {section === "agent" && userAgentPrefs && (
                  <div className="space-y-4">
                    <div className="rounded-2xl border border-white/[0.08] bg-[#11131d] p-4 space-y-2">
                      <div className="flex items-center justify-between gap-2 mb-1">
                        <div className="text-xs font-semibold text-white">
                          {L("Контекстное окно и системный промпт", "Context Window & System Prompt")}
                        </div>
                        <span className="text-[10px] text-zinc-500">
                          {L("Личные настройки", "Personal settings")}
                        </span>
                      </div>
                      <ToggleRow
                        label={L("Автоматическое сжатие контекста", "Automatic context compaction")}
                        checked={userAgentPrefs.autoCompactEnabled !== false}
                        onChange={(v) => patchUserAgentPref("autoCompactEnabled", v)}
                      />
                      <div className="flex items-center justify-between gap-4 py-2 border-b border-white/[0.05]">
                        <div className="text-xs font-medium text-zinc-100">
                          {L("Порог автосжатия (50–95%)", "Auto-compact threshold (50–95%)")}
                        </div>
                        <input
                          type="number"
                          min={50}
                          max={95}
                          value={Math.round((userAgentPrefs.autoCompactAtPct ?? 0.75) * 100)}
                          onChange={(e) =>
                            patchUserAgentPref(
                              "autoCompactAtPct",
                              Math.max(0.5, Math.min(0.95, Number(e.target.value) / 100))
                            )
                          }
                          className="w-24 rounded-xl bg-[#090a10] border border-white/[0.09] px-3 py-1.5 text-xs text-zinc-100 text-right font-mono"
                        />
                      </div>
                      <div className="space-y-1.5 pt-2">
                        <label className="text-xs font-medium text-zinc-200">
                          {L("Личный системный префикс (для ваших сессий)", "Personal system prompt prefix (for your sessions)")}
                        </label>
                        <textarea
                          rows={3}
                          value={userAgentPrefs.customSystemPromptPrefix || ""}
                          onChange={(e) => patchUserAgentPref("customSystemPromptPrefix", e.target.value)}
                          placeholder={L(
                            "Дополнительные инструкции, которые будут добавляться ко всем вашим сессиям...",
                            "Additional instructions prepended to all of your sessions..."
                          )}
                          className="w-full rounded-xl bg-[#090a10] border border-white/[0.09] px-3 py-2 text-xs text-zinc-100 placeholder:text-zinc-600"
                        />
                      </div>
                    </div>

                    <div className="rounded-2xl border border-white/[0.08] bg-[#11131d] p-4 space-y-2">
                      <div className="text-xs font-semibold text-white mb-1">
                        {L("Параметры новых сессий по умолчанию", "New Session Defaults")}
                      </div>
                      <div className="flex items-center justify-between gap-4 py-2 border-b border-white/[0.05]">
                        <div className="text-xs font-medium text-zinc-100">
                          {L("Глубина размышлений по умолчанию", "Default reasoning effort")}
                        </div>
                        <select
                          value={uiPrefs.defaultReasoningEffort || defaultEffort}
                          onChange={(e) => {
                            const val = e.target.value as EffortLevel | ""
                            if (val) {
                              setDefaultEffort(val)
                              localStorage.setItem("lg:reasoningEffort", val)
                            }
                            updateUiPref("defaultReasoningEffort", val)
                          }}
                          className="rounded-xl bg-[#090a10] border border-white/[0.09] px-3 py-1.5 text-xs text-zinc-100"
                        >
                          <option value="">{L("По настройке модели", "Model default")}</option>
                          <option value="minimal">Minimal</option>
                          <option value="low">Low</option>
                          <option value="medium">Medium</option>
                          <option value="high">High</option>
                          <option value="xhigh">XHigh</option>
                          <option value="max">Max</option>
                        </select>
                      </div>
                      <div className="flex items-center justify-between gap-4 py-2">
                        <div className="text-xs font-medium text-zinc-100">
                          {L("Режим разрешений по умолчанию", "Default permission mode")}
                        </div>
                        <select
                          value={uiPrefs.defaultPermissionMode}
                          onChange={(e) => {
                            const val = e.target.value as PcPermissionMode | ""
                            if (val) localStorage.setItem("lg:permissionMode", val)
                            else localStorage.removeItem("lg:permissionMode")
                            updateUiPref("defaultPermissionMode", val)
                          }}
                          className="rounded-xl bg-[#090a10] border border-white/[0.09] px-3 py-1.5 text-xs text-zinc-100"
                        >
                          <option value="">{L("Стандартный (спрашивать)", "Standard (ask)")}</option>
                          <option value="ask_always">{L("Спрашивать всегда", "Always ask")}</option>
                          <option value="ask_smart">{L("Умный контроль", "Smart control")}</option>
                          <option value="full_access">{L("Полный доступ", "Full access")}</option>
                        </select>
                      </div>
                    </div>

                    <div className="rounded-2xl border border-white/[0.08] bg-[#11131d] p-4 space-y-2">
                      <div className="text-xs font-semibold text-white mb-1">
                        {L("Личные предпочтения ротации API", "Personal API Rotation Preferences")}
                      </div>
                      <div className="flex items-center justify-between gap-4 py-2 border-b border-white/[0.05]">
                        <div className="text-xs font-medium text-zinc-100">
                          {L("Стратегия ротации аккаунтов", "Account rotation strategy")}
                        </div>
                        <select
                          value={userAgentPrefs.rotationStrategy}
                          onChange={(e) =>
                            patchUserAgentPref(
                              "rotationStrategy",
                              e.target.value as ServerSettings["rotationStrategy"]
                            )
                          }
                          className="rounded-xl bg-[#090a10] border border-white/[0.09] px-3 py-1.5 text-xs text-zinc-100"
                        >
                          <option value="highest_quota">{L("Максимальная квота", "Highest quota")}</option>
                          <option value="tiered_priority">{L("Приоритет тарифа", "Tier priority")}</option>
                          <option value="round_robin">Round Robin</option>
                          <option value="lowest_latency">{L("Минимальная задержка", "Lowest latency")}</option>
                        </select>
                      </div>
                      <ToggleRow
                        label={L("Авторотация при 429 (Rate Limit)", "Auto-rotate on 429 (Rate Limit)")}
                        checked={userAgentPrefs.autoRotateOn429}
                        onChange={(v) => patchUserAgentPref("autoRotateOn429", v)}
                      />
                      <ToggleRow
                        label={L("Автообновление OAuth токена при 401", "Auto-refresh OAuth token on 401")}
                        checked={userAgentPrefs.autoRefreshOn401}
                        onChange={(v) => patchUserAgentPref("autoRefreshOn401", v)}
                      />
                      <ToggleRow
                        label={L("Пропускать аккаунт при 403 Forbidden", "Skip account on 403 Forbidden")}
                        checked={userAgentPrefs.autoSkipOn403}
                        onChange={(v) => patchUserAgentPref("autoSkipOn403", v)}
                      />
                    </div>
                  </div>
                )}

                {/* 3. GIT CREDENTIALS & REPOSITORY SYNC */}
                {section === "git" && (
                  <div className="space-y-4">
                    {!gitAuthAllowed && (
                      <div className="rounded-2xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-xs text-amber-200 flex items-center gap-2.5">
                        <AlertTriangle className="w-4 h-4 shrink-0" />
                        <span>
                          {L(
                            "Администратор отключил Git-авторизацию в песочнице на уровне сервера.",
                            "The administrator disabled sandbox Git authentication at the server level."
                          )}
                        </span>
                      </div>
                    )}

                    <div className="rounded-2xl border border-white/[0.08] bg-[#11131d] p-4 space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <GitBranch className="w-4 h-4 text-zinc-200" />
                          <span className="text-xs font-semibold text-white">
                            {L("Добавить Git-токен (PAT)", "Add Git Token (PAT)")}
                          </span>
                        </div>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            disabled={gitDetecting || (!isElectron && !auth?.server?.pcOnline && !pcBridgeState?.connected)}
                            onClick={() => {
                              handleDetectGitFromPc().catch(() => {})
                            }}
                            title={
                              !isElectron && !auth?.server?.pcOnline && !pcBridgeState?.connected
                                ? L(
                                    "Подключите ПК через PC Bridge или откройте десктоп-приложение",
                                    "Connect your PC via PC Bridge or open the desktop app"
                                  )
                                : L(
                                    "Автоматически найти автора Git и токены (gh, glab, ~/.git-credentials, Keychain / Credential Manager)",
                                    "Auto-detect Git author & tokens (gh, glab, ~/.git-credentials, Keychain / Credential Manager)"
                                  )
                            }
                            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-violet-500/15 hover:bg-violet-500/25 border border-violet-400/30 text-[11px] font-medium text-violet-200 transition cursor-pointer disabled:opacity-40"
                          >
                            {gitDetecting ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <Laptop className="w-3.5 h-3.5" />
                            )}
                            <span>{L("Импортировать с ПК", "Import from PC")}</span>
                          </button>
                          <span className="text-[10.5px] text-zinc-500 hidden sm:inline">
                            {L("AES-256-GCM · доступ без ПК", "AES-256-GCM · works without PC")}
                          </span>
                        </div>
                      </div>

                      {gitDetected && (
                        <div className="rounded-xl border border-violet-500/25 bg-[#0b0c14] p-3 space-y-2.5">
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-2 min-w-0">
                              <Download className="w-3.5 h-3.5 text-violet-300 shrink-0" />
                              <span className="text-[11px] font-semibold text-zinc-100 truncate">
                                {L(
                                  `Найдено на ПК (${gitDetected.hostname || "localhost"})`,
                                  `Detected on PC (${gitDetected.hostname || "localhost"})`
                                )}
                              </span>
                            </div>
                            <button
                              type="button"
                              onClick={() => setGitDetected(null)}
                              className="p-1 rounded-md text-zinc-500 hover:text-zinc-200 hover:bg-white/[0.06] cursor-pointer"
                              title={L("Скрыть", "Close")}
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          </div>

                          {(gitDetected.authorName || gitDetected.authorEmail) && (
                            <div className="flex flex-wrap items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-white/[0.03] border border-white/[0.06] text-[11px]">
                              <div className="text-zinc-300 font-mono truncate">
                                {L("Автор Git:", "Git Author:")}{" "}
                                <span className="text-zinc-100">
                                  {gitDetected.authorName || "—"}
                                  {gitDetected.authorEmail ? ` <${gitDetected.authorEmail}>` : ""}
                                </span>
                              </div>
                              <button
                                type="button"
                                onClick={() => {
                                  if (gitDetected.authorName) setGitAuthorName(gitDetected.authorName)
                                  if (gitDetected.authorEmail) setGitAuthorEmail(gitDetected.authorEmail)
                                  toast.success(L("Данные автора подставлены в форму", "Author fields filled"))
                                }}
                                className="px-2 py-0.5 rounded-md bg-white/[0.06] hover:bg-white/[0.12] text-[10px] text-zinc-200 cursor-pointer shrink-0"
                              >
                                {L("Подставить автора", "Fill author")}
                              </button>
                            </div>
                          )}

                          {gitDetected.credentials.length === 0 ? (
                            <div className="text-[11px] text-zinc-400 px-1">
                              {L(
                                "Токены доступа в gh CLI, glab CLI, ~/.git-credentials и системном хранилище не найдены. Вы можете ввести PAT вручную ниже.",
                                "No access tokens were found in gh CLI, glab CLI, ~/.git-credentials, or system credential manager. You can enter a PAT manually below."
                              )}
                            </div>
                          ) : (
                            <>
                              <div className="space-y-1.5 max-h-52 overflow-y-auto pr-0.5">
                                {gitDetected.credentials.map((item, index) => {
                                  const itemKey = detectedGitKey(item, index)
                                  const checked = Boolean(gitSelectedImportKeys[itemKey])
                                  const alreadySaved = isDetectedGitAlreadySaved(item)
                                  return (
                                    <div
                                      key={itemKey}
                                      className="flex flex-wrap items-center justify-between gap-2 px-2.5 py-2 rounded-lg bg-[#11131d] border border-white/[0.06]"
                                    >
                                      <label className="flex items-start gap-2 min-w-0 flex-1 cursor-pointer select-none">
                                        <input
                                          type="checkbox"
                                          checked={checked}
                                          onChange={(e) =>
                                            setGitSelectedImportKeys((prev) => ({
                                              ...prev,
                                              [itemKey]: e.target.checked,
                                            }))
                                          }
                                          className="mt-0.5 rounded border-white/20 bg-[#090a10]"
                                        />
                                        <div className="min-w-0">
                                          <div className="flex items-center gap-1.5 flex-wrap">
                                            <span className="text-xs font-medium text-zinc-100">
                                              {item.host}
                                            </span>
                                            <span className="px-1.5 py-0.5 rounded bg-white/[0.06] text-[10px] font-mono text-zinc-300">
                                              {item.source}
                                            </span>
                                            {alreadySaved && (
                                              <span className="px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300 text-[10px]">
                                                {L("Уже добавлен", "Already saved")}
                                              </span>
                                            )}
                                          </div>
                                          <div className="text-[10.5px] font-mono text-zinc-400 truncate mt-0.5">
                                            {item.username} · {item.tokenPreview}
                                          </div>
                                        </div>
                                      </label>
                                      <button
                                        type="button"
                                        onClick={() => handleFillGitFormFromDetected(item)}
                                        className="px-2 py-1 rounded-md bg-white/[0.05] hover:bg-white/[0.12] text-[10.5px] text-zinc-200 cursor-pointer shrink-0"
                                      >
                                        {L("В форму", "Fill form")}
                                      </button>
                                    </div>
                                  )
                                })}
                              </div>
                              <div className="flex items-center justify-between gap-2 pt-1">
                                <span className="text-[10.5px] text-zinc-500">
                                  {L(
                                    "Токены шифруются через AES-256-GCM для доступа из песочницы",
                                    "Tokens are AES-256-GCM encrypted for sandbox access"
                                  )}
                                </span>
                                <button
                                  type="button"
                                  disabled={
                                    gitImporting ||
                                    !gitDetected.credentials.some((item, index) =>
                                      Boolean(gitSelectedImportKeys[detectedGitKey(item, index)])
                                    )
                                  }
                                  onClick={() => {
                                    handleImportSelectedGitFromPc().catch(() => {})
                                  }}
                                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-violet-600/80 hover:bg-violet-500 text-xs font-semibold text-white cursor-pointer disabled:opacity-40 shrink-0"
                                >
                                  {gitImporting ? (
                                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                  ) : (
                                    <Check className="w-3.5 h-3.5" />
                                  )}
                                  <span>
                                    {L(
                                      `Импортировать выбранные (${
                                        gitDetected.credentials.filter((item, index) =>
                                          Boolean(gitSelectedImportKeys[detectedGitKey(item, index)])
                                        ).length
                                      })`,
                                      `Import selected (${
                                        gitDetected.credentials.filter((item, index) =>
                                          Boolean(gitSelectedImportKeys[detectedGitKey(item, index)])
                                        ).length
                                      })`
                                    )}
                                  </span>
                                </button>
                              </div>
                            </>
                          )}
                        </div>
                      )}

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        <div>
                          <label className="block text-[10.5px] text-zinc-400 mb-1">
                            {L("Провайдер", "Provider")}
                          </label>
                          <select
                            value={gitProvider}
                            onChange={(e) => {
                              const next = e.target.value as GitProviderKind
                              setGitProvider(next)
                              if (next === "github") {
                                setGitHost("github.com")
                                setGitUsername("x-access-token")
                              } else if (next === "gitlab") {
                                setGitHost("gitlab.com")
                                setGitUsername("oauth2")
                              } else if (next === "bitbucket") {
                                setGitHost("bitbucket.org")
                                setGitUsername("x-token-auth")
                              } else {
                                setGitUsername("git")
                              }
                            }}
                            className="w-full rounded-xl bg-[#090a10] border border-white/[0.09] px-3 py-1.5 text-xs text-zinc-100"
                          >
                            <option value="github">GitHub</option>
                            <option value="gitlab">GitLab</option>
                            <option value="bitbucket">Bitbucket</option>
                            <option value="gitea">Gitea / Forgejo</option>
                            <option value="custom">{L("Другой HTTPS Git", "Other HTTPS Git")}</option>
                          </select>
                        </div>
                        <div>
                          <label className="block text-[10.5px] text-zinc-400 mb-1">
                            {L("Хост", "Host")}
                          </label>
                          <input
                            value={gitHost}
                            onChange={(e) => setGitHost(e.target.value)}
                            placeholder="github.com"
                            className="w-full rounded-xl bg-[#090a10] border border-white/[0.09] px-3 py-1.5 text-xs text-zinc-100 font-mono"
                          />
                        </div>
                        <div>
                          <label className="block text-[10.5px] text-zinc-400 mb-1">
                            {L("Название", "Label")}
                          </label>
                          <input
                            value={gitLabel}
                            onChange={(e) => setGitLabel(e.target.value)}
                            placeholder={L("Мой GitHub", "My GitHub")}
                            className="w-full rounded-xl bg-[#090a10] border border-white/[0.09] px-3 py-1.5 text-xs text-zinc-100"
                          />
                        </div>
                        <div>
                          <label className="block text-[10.5px] text-zinc-400 mb-1">Username</label>
                          <input
                            value={gitUsername}
                            onChange={(e) => setGitUsername(e.target.value)}
                            placeholder="x-access-token"
                            className="w-full rounded-xl bg-[#090a10] border border-white/[0.09] px-3 py-1.5 text-xs text-zinc-100 font-mono"
                          />
                        </div>
                      </div>

                      <div>
                        <label className="block text-[10.5px] text-zinc-400 mb-1">Personal Access Token</label>
                        <div className="relative">
                          <input
                            type={gitShowToken ? "text" : "password"}
                            value={gitToken}
                            onChange={(e) => setGitToken(e.target.value)}
                            placeholder="ghp_... / github_pat_... / glpat-..."
                            className="w-full rounded-xl bg-[#090a10] border border-white/[0.09] pl-3 pr-9 py-1.5 text-xs text-zinc-100 font-mono"
                          />
                          <button
                            type="button"
                            onClick={() => setGitShowToken((v) => !v)}
                            className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-zinc-400 hover:text-zinc-200 cursor-pointer"
                          >
                            {gitShowToken ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                          </button>
                        </div>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        <div>
                          <label className="block text-[10.5px] text-zinc-400 mb-1">
                            {L("Git Author Name (опц.)", "Git Author Name (opt.)")}
                          </label>
                          <input
                            value={gitAuthorName}
                            onChange={(e) => setGitAuthorName(e.target.value)}
                            placeholder="Artem"
                            className="w-full rounded-xl bg-[#090a10] border border-white/[0.09] px-3 py-1.5 text-xs text-zinc-100"
                          />
                        </div>
                        <div>
                          <label className="block text-[10.5px] text-zinc-400 mb-1">
                            {L("Git Author Email (опц.)", "Git Author Email (opt.)")}
                          </label>
                          <input
                            value={gitAuthorEmail}
                            onChange={(e) => setGitAuthorEmail(e.target.value)}
                            placeholder="you@example.com"
                            className="w-full rounded-xl bg-[#090a10] border border-white/[0.09] px-3 py-1.5 text-xs text-zinc-100 font-mono"
                          />
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                        {isAdmin ? (
                          <label className="inline-flex items-center gap-2 text-xs text-zinc-300 cursor-pointer select-none">
                            <input
                              type="checkbox"
                              checked={gitIsShared}
                              onChange={(e) => setGitIsShared(e.target.checked)}
                              className="rounded border-white/20 bg-[#090a10]"
                            />
                            <span>{L("Общий для всех пользователей сервера", "Shared across all server users")}</span>
                          </label>
                        ) : (
                          <span className="text-[11px] text-zinc-500">
                            {L("Токен доступен только в ваших сессиях", "Token is available only in your sessions")}
                          </span>
                        )}
                        <button
                          type="button"
                          disabled={gitSaving || !gitToken.trim()}
                          onClick={handleAddGitCredential}
                          className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-white/[0.1] hover:bg-white/[0.16] border border-white/[0.14] text-xs font-semibold text-white cursor-pointer disabled:opacity-40"
                        >
                          {gitSaving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Plus className="w-3.5 h-3.5" />}
                          <span>{L("Сохранить токен", "Save Token")}</span>
                        </button>
                      </div>
                    </div>

                    <div className="rounded-2xl border border-white/[0.08] bg-[#11131d] p-4 space-y-2.5">
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-2 text-xs font-semibold text-white">
                          <KeyRound className="w-3.5 h-3.5 text-zinc-300" />
                          <span>{L(`Сохранённые токены (${gitCreds.length})`, `Saved Tokens (${gitCreds.length})`)}</span>
                        </div>
                        <button
                          type="button"
                          onClick={refreshGitCredentials}
                          disabled={gitLoading}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] text-[11px] text-zinc-300 cursor-pointer"
                        >
                          <RefreshCw className={`w-3 h-3 ${gitLoading ? "animate-spin" : ""}`} />
                          <span>{L("Обновить", "Refresh")}</span>
                        </button>
                      </div>

                      {gitCreds.length === 0 ? (
                        <div className="rounded-xl border border-dashed border-white/[0.08] py-6 text-center text-xs text-zinc-500">
                          {L("Нет подключённых Git-токенов", "No connected Git tokens")}
                        </div>
                      ) : (
                        <div className="space-y-2">
                          {gitCreds.map((c) => (
                            <div
                              key={c.id}
                              className="px-3 py-2.5 rounded-xl bg-[#090a10] border border-white/[0.06] flex flex-wrap items-center justify-between gap-2"
                            >
                              <div className="min-w-0">
                                <div className="flex items-center gap-1.5 flex-wrap">
                                  <span className="text-xs font-semibold text-zinc-100">{c.label}</span>
                                  <span className="px-1.5 py-0.5 rounded bg-white/[0.06] font-mono text-[10px] text-zinc-300">
                                    {c.host}
                                  </span>
                                  <span
                                    className={`px-1.5 py-0.5 rounded text-[10px] border ${
                                      c.isShared
                                        ? "bg-emerald-500/10 text-emerald-300 border-emerald-500/25"
                                        : "bg-white/[0.05] text-zinc-300 border-white/[0.1]"
                                    }`}
                                  >
                                    {c.isShared ? L("Общий", "Shared") : L("Личный", "Personal")}
                                  </span>
                                </div>
                                <div className="text-[10.5px] font-mono text-zinc-500 mt-0.5">
                                  {c.username} · {c.tokenPrefix}
                                  {c.authorName || c.authorEmail ? ` · ${c.authorName} <${c.authorEmail}>` : ""}
                                </div>
                              </div>
                              <div className="flex items-center gap-1.5 shrink-0">
                                <button
                                  type="button"
                                  disabled={gitTestingId === c.id}
                                  onClick={() => handleTestGitCredential(c)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-[11px] text-zinc-200 cursor-pointer disabled:opacity-40"
                                >
                                  {gitTestingId === c.id ? (
                                    <Loader2 className="w-3 h-3 animate-spin" />
                                  ) : (
                                    <CheckCircle2 className="w-3 h-3 text-emerald-400" />
                                  )}
                                  <span>{L("Проверить", "Verify")}</span>
                                </button>
                                {c.canEdit && (
                                  <>
                                    <button
                                      type="button"
                                      onClick={() => handleToggleGitCredential(c)}
                                      className={`px-2 py-1 rounded-lg text-[10.5px] font-semibold border cursor-pointer ${
                                        c.enabled
                                          ? "bg-emerald-500/15 border-emerald-500/35 text-emerald-200"
                                          : "bg-zinc-800 border-white/[0.08] text-zinc-400"
                                      }`}
                                    >
                                      {c.enabled ? "ON" : "OFF"}
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => handleDeleteGitCredential(c)}
                                      className="p-1.5 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 text-rose-300 cursor-pointer"
                                      title={L("Удалить", "Delete")}
                                    >
                                      <Trash2 className="w-3.5 h-3.5" />
                                    </button>
                                  </>
                                )}
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                )}

                {/* 4. DYNAMIC PER-PLUGIN SETTINGS & RUNTIME PANEL (strictly isolated per plugin!) */}
                {activePlugin && (
                  <IsolatedBoundary
                    key={activePlugin.id}
                    sectionName={L(
                      `Плагин «${String(activePlugin.name || activePlugin.id)}»`,
                      `Plugin "${String(activePlugin.name || activePlugin.id)}"`
                    )}
                    description={L(
                      "Этот плагин вызвал ошибку при отображении настроек. Остальной интерфейс и другие плагины продолжают работать.",
                      "This plugin threw an error while rendering its settings. The rest of the UI and other plugins continue working."
                    )}
                    compact
                    extraAction={
                      activePlugin.enabled
                        ? {
                            label: L("Отключить плагин", "Disable plugin"),
                            danger: true,
                            onClick: () => {
                              void togglePluginFromSettings(activePlugin)
                            },
                          }
                        : undefined
                    }
                    render={() => {
                      const runtimeKey: PluginRuntimeTarget = activePlugin.runtime || "sandbox"
                      const runtimeBadgeMeta = getRuntimeBadgeMeta()
                      const rtBadge = runtimeBadgeMeta[runtimeKey] || runtimeBadgeMeta.sandbox
                      const isPersonal = activePlugin.scope === "user" || !activePlugin.isShared
                      const canEditPlugin = activePlugin.canEdit !== false
                      const effectiveActive = activePlugin.enabled && activePlugin.userEnabledOverride !== false
                      const rawSchema = Array.isArray(activePlugin.settingsSchema) ? activePlugin.settingsSchema : []
                      const editableFields = canEditPlugin
                        ? rawSchema
                        : rawSchema.filter((f) => f && f.scope === "user")
                      const hasServerWorker =
                        (runtimeKey === "server" || runtimeKey === "cross-platform") &&
                        Boolean(activePlugin.manifest?.engine?.entry)
                      const rtStatus = activePlugin.runtimeStatus
                      const rawLogs = pluginLogsMap[activePlugin.id] || rtStatus?.logsTail
                      const logs = Array.isArray(rawLogs) ? rawLogs : []
                      const desktopAssets = Array.isArray(activePlugin.manifest?.desktop?.assets)
                        ? activePlugin.manifest.desktop.assets
                        : []
                      const desktopAssetStatus = desktopAssetsMap[activePlugin.id]
                      const rawUiActions = Array.isArray(activePlugin.manifest?.ui?.actions)
                        ? activePlugin.manifest.ui.actions
                        : []
                      const uiActions = rawUiActions.filter(
                        (a) => a && typeof a === "object" && (a.target !== "desktop" || isElectron)
                      )
                      const pluginIconUrl = activePlugin.iconUrl || activePlugin.manifest?.icon || null
                      const pluginSkills = Array.isArray(activePlugin.skills) ? activePlugin.skills : []
                      const pluginRules = Array.isArray(activePlugin.rules) ? activePlugin.rules : []
                      const pluginPermissions = Array.isArray(activePlugin.permissions) ? activePlugin.permissions : []
                      const engineRoutes = Array.isArray(activePlugin.manifest?.engine?.routes)
                        ? activePlugin.manifest.engine.routes
                        : []
                      const middlewareProviders = Array.isArray(
                        activePlugin.manifest?.engine?.providerMiddleware?.providers
                      )
                        ? activePlugin.manifest.engine.providerMiddleware.providers
                        : []

                      return (
                  <div key={activePlugin.id} className="space-y-4">
                    <div className="rounded-2xl border border-white/[0.08] bg-[#11131d] p-4 flex flex-wrap items-center justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          {pluginIconUrl ? (
                            <img
                              src={pluginIconUrl}
                              alt=""
                              className="w-6 h-6 rounded-lg object-cover border border-white/[0.1] bg-white/[0.04]"
                              onError={(e) => {
                                ;(e.currentTarget as HTMLImageElement).style.display = "none"
                              }}
                            />
                          ) : (
                            <Puzzle className="w-4 h-4 text-violet-400" />
                          )}
                          <span className="text-sm font-semibold text-white">{activePlugin.name}</span>
                          <span className="px-1.5 py-0.5 rounded bg-white/[0.07] font-mono text-[10px] text-zinc-300">
                            v{activePlugin.version}
                          </span>
                          <span className="px-1.5 py-0.5 rounded bg-violet-500/15 text-violet-200 text-[10px]">
                            Lessgravity
                          </span>
                          <span
                            className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded border text-[10px] font-medium ${
                              isPersonal
                                ? "bg-violet-500/15 text-violet-200 border-violet-500/30"
                                : "bg-emerald-500/15 text-emerald-200 border-emerald-500/30"
                            }`}
                          >
                            {isPersonal ? <User className="w-2.5 h-2.5" /> : <Server className="w-2.5 h-2.5" />}
                            <span>{isPersonal ? L("Для себя", "Personal") : L("Общий", "Shared")}</span>
                          </span>
                          <span className={`px-1.5 py-0.5 rounded border text-[10px] font-medium ${rtBadge.cls}`}>
                            {rtBadge.label}
                          </span>
                        </div>
                        <p className="text-xs text-zinc-400 mt-1">
                          {activePlugin.description?.trim() || L("Без описания", "No description")}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => togglePluginFromSettings(activePlugin)}
                        className={`px-3 py-1.5 rounded-xl text-xs font-semibold cursor-pointer border ${
                          effectiveActive
                            ? "bg-emerald-500/20 border-emerald-500/35 text-emerald-200"
                            : "bg-zinc-800 border-white/[0.08] text-zinc-400"
                        }`}
                      >
                        {canEditPlugin
                          ? activePlugin.enabled
                            ? L("Плагин включён", "Plugin enabled")
                            : L("Плагин выключен", "Plugin disabled")
                          : effectiveActive
                            ? L("Активен для меня", "Enabled for me")
                            : L("Отключён для меня", "Disabled for me")}
                      </button>
                    </div>

                    {!isElectron && runtimeKey === "desktop" && (
                      <div className="rounded-2xl border border-cyan-500/25 bg-cyan-500/[0.06] px-4 py-3 text-xs text-cyan-200 flex items-center gap-2.5">
                        <Laptop className="w-4 h-4 text-cyan-400 shrink-0" />
                        <span>
                          {L(
                            "Этот плагин выполняется в Desktop-приложении и автоматически активируется при запуске на компьютере.",
                            "This plugin runs inside the Desktop app and activates automatically when launched on your computer."
                          )}
                        </span>
                      </div>
                    )}

                    {/* Plugin Updates & Per-Plugin Auto-Update Toggle (for GitHub/remote plugins) */}
                    {activePlugin.source !== "builtin" && (
                      <div className="rounded-2xl border border-white/[0.08] bg-[#11131d] p-4 space-y-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <ArrowUpCircle className="w-4 h-4 text-sky-400" />
                            <span className="text-xs font-semibold text-white">
                              {L("Обновления плагина", "Plugin Updates")}
                            </span>
                            {activePlugin.updateMeta?.updateAvailable && (
                              <span className="px-2 py-0.5 rounded-lg bg-sky-500/20 border border-sky-500/35 font-mono text-[10.5px] text-sky-200">
                                {t("plugins.updateAvailable", {
                                  version: activePlugin.updateMeta.latestVersion || "new",
                                })}
                              </span>
                            )}
                          </div>
                          {canEditPlugin && (
                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                disabled={updatingPluginId === activePlugin.id}
                                onClick={() => handleCheckSinglePluginUpdate(activePlugin)}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-[11px] text-zinc-200 cursor-pointer disabled:opacity-40"
                              >
                                <RefreshCw
                                  className={`w-3 h-3 ${updatingPluginId === activePlugin.id ? "animate-spin" : ""}`}
                                />
                                <span>{L("Проверить", "Check")}</span>
                              </button>
                              {(activePlugin.source === "github" ||
                                activePlugin.sourceUrl?.includes("github.com")) && (
                                <button
                                  type="button"
                                  disabled={updatingPluginId === activePlugin.id}
                                  onClick={() => handleManualUpdatePlugin(activePlugin)}
                                  className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-semibold cursor-pointer disabled:opacity-40 ${
                                    activePlugin.updateMeta?.updateAvailable
                                      ? "bg-sky-600 hover:bg-sky-500 text-white"
                                      : "bg-white/[0.06] hover:bg-white/[0.12] text-zinc-200"
                                  }`}
                                >
                                  <Download className="w-3 h-3" />
                                  <span>
                                    {activePlugin.updateMeta?.updateAvailable
                                      ? `${t("plugins.updateBtn")} (v${activePlugin.updateMeta.latestVersion || "latest"})`
                                      : L("Переустановить с GitHub", "Reinstall from GitHub")}
                                  </span>
                                </button>
                              )}
                            </div>
                          )}
                        </div>

                        {canEditPlugin &&
                          (activePlugin.source === "github" ||
                            activePlugin.sourceUrl?.includes("github.com")) && (() => {
                            const scopeGlobalEnabled = isPersonal
                              ? userAgentPrefs?.pluginAutoUpdate !== false
                              : activePlugin.effectiveAutoUpdate !== false || activePlugin.autoUpdate === false
                            return (
                              <ToggleRow
                                label={t("plugins.autoUpdate")}
                                desc={
                                  scopeGlobalEnabled
                                    ? t("plugins.autoUpdateDesc")
                                    : `${t("plugins.autoUpdateDisabledGlobal")} (${isPersonal ? L("Для себя", "Personal") : L("Сервер", "Server")})`
                                }
                                checked={activePlugin.autoUpdate !== false}
                                onChange={(next) => handleToggleSinglePluginAutoUpdate(activePlugin, next)}
                              />
                            )
                          })()}

                        {activePlugin.updateMeta?.lastCheckedAt && (
                          <div className="text-[10.5px] text-zinc-500 font-mono">
                            {t("plugins.lastChecked")}:{" "}
                            {new Date(activePlugin.updateMeta.lastCheckedAt).toLocaleString(locale)}
                            {activePlugin.updateMeta.lastUpdateError
                              ? ` · ${activePlugin.updateMeta.lastUpdateError}`
                              : ""}
                          </div>
                        )}
                      </div>
                    )}

                    {/* Server Worker Runtime Lifecycle & Logs */}
                    {hasServerWorker && (
                      <div className="rounded-2xl border border-white/[0.08] bg-[#11131d] p-4 space-y-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <Cpu className="w-4 h-4 text-emerald-400" />
                            <span className="text-xs font-semibold text-white">
                              {L("Серверный рантайм 24/7", "24/7 Server Runtime")}
                            </span>
                            <span
                              className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[10px] font-semibold border ${
                                rtStatus?.state === "running"
                                  ? "bg-emerald-500/15 text-emerald-300 border-emerald-500/30"
                                  : rtStatus?.state === "error"
                                    ? "bg-rose-500/15 text-rose-300 border-rose-500/30"
                                    : "bg-zinc-700/40 text-zinc-300 border-white/[0.08]"
                              }`}
                            >
                              <span
                                className={`w-1.5 h-1.5 rounded-full ${
                                  rtStatus?.state === "running"
                                    ? "bg-emerald-400 animate-pulse"
                                    : rtStatus?.state === "error"
                                      ? "bg-rose-400"
                                      : "bg-zinc-500"
                                }`}
                              />
                              {rtStatus?.state === "running"
                                ? L(
                                    `Работает${rtStatus.pid ? ` · PID ${rtStatus.pid}` : ""}`,
                                    `Running${rtStatus.pid ? ` · PID ${rtStatus.pid}` : ""}`
                                  )
                                : rtStatus?.state === "error"
                                  ? L("Ошибка", "Error")
                                  : rtStatus?.state === "starting"
                                    ? L("Запуск...", "Starting...")
                                    : L("Остановлен", "Stopped")}
                            </span>
                          </div>
                          {canEditPlugin && (
                            <div className="flex items-center gap-1.5">
                              {rtStatus?.state === "running" ? (
                                <>
                                  <button
                                    type="button"
                                    disabled={runtimeBusyId === activePlugin.id}
                                    onClick={() => handlePluginRuntimeAction(activePlugin, "restart")}
                                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-[11px] text-zinc-200 cursor-pointer disabled:opacity-40"
                                  >
                                    <RotateCw className="w-3 h-3" /> {L("Перезапустить", "Restart")}
                                  </button>
                                  <button
                                    type="button"
                                    disabled={runtimeBusyId === activePlugin.id}
                                    onClick={() => handlePluginRuntimeAction(activePlugin, "stop")}
                                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/30 text-[11px] text-rose-200 cursor-pointer disabled:opacity-40"
                                  >
                                    <Square className="w-3 h-3" /> {L("Стоп", "Stop")}
                                  </button>
                                </>
                              ) : (
                                <button
                                  type="button"
                                  disabled={runtimeBusyId === activePlugin.id || !activePlugin.enabled}
                                  onClick={() => handlePluginRuntimeAction(activePlugin, "start")}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-[11px] font-semibold text-white cursor-pointer disabled:opacity-40"
                                >
                                  <Play className="w-3 h-3" /> {L("Запустить", "Start")}
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => {
                                  const next = showLogsPluginId === activePlugin.id ? null : activePlugin.id
                                  setShowLogsPluginId(next)
                                  if (next) handleRefreshPluginLogs(activePlugin.id).catch(() => {})
                                }}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] text-[11px] text-zinc-300 cursor-pointer"
                              >
                                <Terminal className="w-3 h-3" /> {L(`Логи (${logs.length})`, `Logs (${logs.length})`)}
                              </button>
                            </div>
                          )}
                        </div>
                        {rtStatus?.lastError && (
                          <div className="rounded-xl bg-rose-500/10 border border-rose-500/25 px-3 py-2 text-[11px] text-rose-200 font-mono">
                            {rtStatus.lastError}
                          </div>
                        )}
                        {showLogsPluginId === activePlugin.id && (
                          <div className="rounded-xl bg-[#07080d] border border-white/[0.07] p-3 max-h-44 overflow-y-auto font-mono text-[10.5px] space-y-1">
                            {logs.length === 0 ? (
                              <div className="text-zinc-500">{L("Логи пусты", "No logs yet")}</div>
                            ) : (
                              logs.map((entry, idx) => (
                                <div
                                  key={`${entry.ts}-${idx}`}
                                  className={
                                    entry.level === "error"
                                      ? "text-rose-300"
                                      : entry.level === "warn"
                                        ? "text-amber-300"
                                        : "text-zinc-300"
                                  }
                                >
                                  <span className="text-zinc-600 mr-2">
                                    {new Date(entry.ts).toLocaleTimeString(locale)}
                                  </span>
                                  {entry.message}
                                </div>
                              ))
                            )}
                          </div>
                        )}
                      </div>
                    )}

                    {/* Declarative UI Actions */}
                    {uiActions.length > 0 && (
                      <div className="rounded-2xl border border-white/[0.08] bg-[#11131d] p-4 space-y-2.5">
                        <div className="text-xs font-semibold text-white">
                          {L("Действия плагина", "Plugin Actions")}
                        </div>
                        <div className="flex flex-wrap gap-2">
                          {uiActions.map((act) => {
                            const busy = actionBusyKey === `${activePlugin.id}:${act.id}`
                            return (
                              <button
                                key={act.id}
                                type="button"
                                disabled={busy}
                                onClick={() => handleInvokePluginUiAction(activePlugin, act.id, act.target)}
                                title={act.description}
                                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium cursor-pointer transition disabled:opacity-50 ${
                                  act.variant === "primary"
                                    ? "bg-violet-600 hover:bg-violet-500 text-white"
                                    : act.variant === "danger"
                                      ? "bg-rose-500/20 hover:bg-rose-500/30 border border-rose-500/35 text-rose-200"
                                      : "bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.1] text-zinc-100"
                                }`}
                              >
                                {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
                                <span>{act.label}</span>
                              </button>
                            )
                          })}
                        </div>
                      </div>
                    )}

                    {/* Desktop VSIX / Binary Assets Manager (Desktop App ONLY) */}
                    {isElectron && desktopAssets.length > 0 && (
                      <div className="rounded-2xl border border-cyan-500/25 bg-[#11131d] p-4 space-y-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <Laptop className="w-4 h-4 text-cyan-400" />
                            <span className="text-xs font-semibold text-white">
                              {L(
                                `Desktop-компоненты (${desktopAssetStatus?.installed.length || 0}/${desktopAssets.length})`,
                                `Desktop Assets (${desktopAssetStatus?.installed.length || 0}/${desktopAssets.length})`
                              )}
                            </span>
                          </div>
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              disabled={installingAssetsId === activePlugin.id}
                              onClick={() => handleInstallDesktopAssets(activePlugin)}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-cyan-600 hover:bg-cyan-500 text-xs font-semibold text-white cursor-pointer disabled:opacity-50"
                            >
                              {installingAssetsId === activePlugin.id ? (
                                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              ) : (
                                <Download className="w-3.5 h-3.5" />
                              )}
                              <span>{L("Скачать / обновить", "Download / Update")}</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => window.lessgravityDesktop?.pluginsDesktopOpenAssetsDir?.(activePlugin.id)}
                              className="p-1.5 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] text-zinc-300 cursor-pointer"
                              title={L("Открыть папку ассетов", "Open assets folder")}
                            >
                              <FolderOpen className="w-3.5 h-3.5" />
                            </button>
                            {desktopAssetStatus && desktopAssetStatus.installed.length > 0 && (
                              <button
                                type="button"
                                onClick={async () => {
                                  await window.lessgravityDesktop?.pluginsDesktopRemoveAssets?.(activePlugin.id)
                                  setDesktopAssetsMap((prev) => {
                                    const next = { ...prev }
                                    delete next[activePlugin.id]
                                    return next
                                  })
                                  toast.success(
                                    L("Локальные Desktop-ассеты удалены", "Local Desktop assets removed")
                                  )
                                }}
                                className="p-1.5 rounded-xl bg-rose-500/10 hover:bg-rose-500/20 text-rose-300 cursor-pointer"
                                title={L("Удалить скачанные ассеты", "Delete downloaded assets")}
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        </div>
                        <div className="space-y-1.5">
                          {desktopAssets.map((a) => {
                            const inst = desktopAssetStatus?.installed.find((x) => x.id === a.id)
                            return (
                              <div
                                key={a.id}
                                className="px-3 py-2 rounded-xl bg-[#090a10] border border-white/[0.05] flex items-center justify-between gap-2 text-xs"
                              >
                                <div className="min-w-0">
                                  <div className="font-medium text-zinc-100 truncate">
                                    {a.label || a.id} <span className="font-mono text-[10px] text-cyan-300 uppercase">{a.kind}</span>
                                  </div>
                                  <div className="text-[10.5px] font-mono text-zinc-500 truncate">{a.url}</div>
                                </div>
                                <span
                                  className={`px-2 py-0.5 rounded text-[10px] shrink-0 ${
                                    inst
                                      ? "bg-emerald-500/15 text-emerald-300"
                                      : "bg-zinc-800 text-zinc-400"
                                  }`}
                                >
                                  {inst
                                    ? L(`${(inst.sizeBytes / 1024).toFixed(0)} КБ`, `${(inst.sizeBytes / 1024).toFixed(0)} KB`)
                                    : L("Не скачан", "Not downloaded")}
                                </span>
                              </div>
                            )
                          })}
                        </div>
                      </div>
                    )}

                    {editableFields.length > 0 ? (
                      <div className="rounded-2xl border border-white/[0.08] bg-[#11131d] p-4 space-y-3">
                        <div className="flex items-center justify-between">
                          <div className="text-xs font-semibold text-white">
                            {canEditPlugin
                              ? L("Параметры плагина", "Plugin Settings")
                              : L("Ваши личные параметры плагина", "Your Personal Plugin Settings")}
                          </div>
                          <button
                            type="button"
                            disabled={savingPluginId === activePlugin.id}
                            onClick={() => savePluginSettings(activePlugin)}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-violet-600 hover:bg-violet-500 text-xs font-semibold text-white cursor-pointer disabled:opacity-50"
                          >
                            {savingPluginId === activePlugin.id ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <Check className="w-3.5 h-3.5" />
                            )}
                            <span>{L("Сохранить настройки", "Save Settings")}</span>
                          </button>
                        </div>

                        {(() => {
                          const groups = new Map<string, PluginSettingField[]>()
                          for (const field of editableFields) {
                            const g = field.section || L("Основные параметры", "General Settings")
                            const list = groups.get(g) || []
                            list.push(field)
                            groups.set(g, list)
                          }
                          return Array.from(groups.entries()).map(([groupName, fields]) => (
                            <div key={groupName} className="space-y-1 pt-2 first:pt-0">
                              <div className="text-[10px] font-semibold uppercase tracking-wider text-violet-300/80">
                                {groupName}
                              </div>
                              <div>{fields.map((f, fi) => renderPluginField(activePlugin.id, f, fi))}</div>
                            </div>
                          ))
                        })()}
                      </div>
                    ) : (
                      <div className="rounded-2xl border border-dashed border-white/[0.09] bg-white/[0.01] p-6 text-center text-xs text-zinc-500">
                        {canEditPlugin ? (
                          <>
                            {L("У этого плагина нет дополнительных пользовательских полей (", "This plugin has no additional user settings (")}
                            <code>settingsSchema</code>
                            {L(").", ").")}
                          </>
                        ) : (
                          L(
                            "Параметры этого общего плагина уже настроены и применяются автоматически.",
                            "This shared plugin's settings are already configured and applied automatically."
                          )
                        )}
                      </div>
                    )}

                    {/* Permissions & Provider / Route Capabilities */}
                    {(pluginPermissions.length > 0 ||
                      middlewareProviders.length > 0 ||
                      engineRoutes.length > 0) && (
                      <div className="rounded-2xl border border-white/[0.08] bg-[#11131d] p-4 space-y-2.5">
                        <div className="text-xs font-semibold text-white">
                          {L("Интеграция и права доступа", "Integration & Permissions")}
                        </div>
                        {middlewareProviders.length > 0 && (
                          <div className="text-[11px] text-zinc-300">
                            <span className="text-zinc-500">{L("Провайдеры: ", "Providers: ")}</span>
                            <span className="font-mono text-amber-300">
                              {middlewareProviders.join(", ")}
                            </span>
                          </div>
                        )}
                        {engineRoutes.length > 0 && (
                          <div className="text-[11px] text-zinc-300 space-y-0.5">
                            <div className="text-zinc-500">{L("API-эндпоинты:", "API endpoints:")}</div>
                            {engineRoutes.map((r, idx) => (
                              <div key={idx} className="font-mono text-[10.5px] text-cyan-300">
                                {String(r?.method || "GET")} /api/plugins/ext/{activePlugin.id}
                                {String(r?.path || "")} <span className="text-zinc-500">({String(r?.auth || "user")})</span>
                              </div>
                            ))}
                          </div>
                        )}
                        {pluginPermissions.length > 0 && (
                          <div className="flex flex-wrap gap-1.5 pt-1">
                            {pluginPermissions.map((perm) => (
                              <span
                                key={String(perm)}
                                className="px-2 py-0.5 rounded-md bg-white/[0.04] border border-white/[0.07] font-mono text-[10px] text-zinc-300"
                              >
                                {String(perm)}
                              </span>
                            ))}
                          </div>
                        )}
                      </div>
                    )}

                    {/* Plugin Skills & Rules Overview */}
                    {(pluginSkills.length > 0 || pluginRules.length > 0) && (
                      <div className="rounded-2xl border border-white/[0.08] bg-[#11131d] p-4 space-y-3">
                        <div className="text-xs font-semibold text-white">
                          {L(
                            `Компоненты плагина (${pluginSkills.length} скиллов · ${pluginRules.length} правил)`,
                            `Plugin Components (${pluginSkills.length} skills · ${pluginRules.length} rules)`
                          )}
                        </div>

                        {pluginSkills.length > 0 && (
                          <div className="space-y-1.5">
                            <div className="text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
                              {L(`Скиллы (${pluginSkills.length})`, `Skills (${pluginSkills.length})`)}
                            </div>
                            {pluginSkills.map((s, idx) => (
                              <div
                                key={`${activePlugin.id}:skill:${s?.id || idx}:${idx}`}
                                className="px-3 py-2 rounded-xl bg-[#090a10] border border-white/[0.05] flex items-center justify-between gap-2 text-xs"
                              >
                                <div className="min-w-0">
                                  <span className="font-medium text-zinc-100">{String(s?.name || "")}</span>
                                  {s?.command && (
                                    <span className="ml-2 font-mono text-[10px] text-cyan-300">{String(s.command)}</span>
                                  )}
                                  <div className="text-[11px] text-zinc-500 truncate">{String(s?.description || "")}</div>
                                </div>
                                <span
                                  className={`text-[10px] px-1.5 py-0.5 rounded shrink-0 ${
                                    s?.enabled ? "bg-emerald-500/15 text-emerald-300" : "bg-zinc-800 text-zinc-500"
                                  }`}
                                >
                                  {s?.enabled ? L("Активен", "Active") : L("Выкл", "Off")}
                                </span>
                              </div>
                            ))}
                          </div>
                        )}

                        {pluginRules.length > 0 && (
                          <div className="space-y-1.5">
                            <div className="text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
                              {L(`Правила (${pluginRules.length})`, `Rules (${pluginRules.length})`)}
                            </div>
                            {pluginRules.map((r, idx) => (
                              <div
                                key={`${activePlugin.id}:rule:${r?.id || idx}:${idx}`}
                                className="px-3 py-2 rounded-xl bg-[#090a10] border border-white/[0.05] space-y-1 text-xs"
                              >
                                <div className="flex items-center justify-between gap-2">
                                  <span className="font-medium text-zinc-100 truncate">{String(r?.title || "")}</span>
                                  <span
                                    className={`text-[10px] px-1.5 py-0.5 rounded shrink-0 ${
                                      r?.alwaysApply !== false
                                        ? "bg-violet-500/15 text-violet-300"
                                        : "bg-zinc-800 text-zinc-400"
                                    }`}
                                  >
                                    {r?.alwaysApply !== false
                                      ? L("Всегда активно", "Always active")
                                      : L("По условию", "Conditional")}
                                  </span>
                                </div>
                                <div className="text-[11px] text-zinc-400 line-clamp-3 whitespace-pre-wrap">
                                  {String(r?.content || "")}
                                </div>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                      )
                    }}
                  />
                )}
              </>
            )}
          </div>
          )}
        </div>
      </div>
    </div>
  )
}
