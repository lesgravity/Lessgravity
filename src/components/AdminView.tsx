import { useEffect, useState } from "react"
import {
  BarChart3,
  Check,
  ChevronRight,
  Container,
  Copy,
  KeyRound,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Shield,
  Sliders,
  Square,
  Trash2,
  Users,
} from "lucide-react"
import type { EngineApiClient } from "../api"
import { toast } from "../toast"
import type { DockerStatus, ServerSettings, UserQuotas } from "../types"
import { DashboardView } from "./DashboardView"
import { PanelCard } from "./Logo"
import { BootSplash } from "./BootSplash"

interface UserRecord {
  id: string
  username: string
  displayName: string
  role: "admin" | "user"
  enabled: boolean
  quotas: UserQuotas
  notes: string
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

export function AdminView({
  client,
  isLocalDeploy,
  onNavigate,
}: {
  client: EngineApiClient
  isLocalDeploy: boolean
  onNavigate?: (tab: "accounts" | "proxies" | "workspace" | "gateway") => void
}) {
  const [subTab, setSubTab] = useState<"settings" | "users" | "security">("settings")
  const [loading, setLoading] = useState(true)
  const [settings, setSettings] = useState<ServerSettings | null>(null)
  const [dohText, setDohText] = useState("")
  const [users, setUsers] = useState<UserRecord[]>([])
  const [inspectedUser, setInspectedUser] = useState<UserRecord | null>(null)
  const [updatingPermUserId, setUpdatingPermUserId] = useState<string | null>(null)
  const [auditLogs, setAuditLogs] = useState<AuditLogRow[]>([])
  const [saving, setSaving] = useState(false)
  const [freshKey, setFreshKey] = useState<string | null>(null)
  const [copiedKey, setCopiedKey] = useState(false)

  // New user form (access permissions only — no artificial RPM/token limits!)
  const [newUsername, setNewUsername] = useState("")
  const [newCanUseShared, setNewCanUseShared] = useState(true)
  const [newCanAddOwn, setNewCanAddOwn] = useState(true)
  const [newCanUseSandbox, setNewCanUseSandbox] = useState(true)
  const [newCanUsePcBridge, setNewCanUsePcBridge] = useState(true)

  // Local Docker controls
  const [dockerStatus, setDockerStatus] = useState<DockerStatus | null>(null)
  const [dockerLogs, setDockerLogs] = useState("")
  const [togglingDockerLan, setTogglingDockerLan] = useState(false)

  async function loadAll() {
    try {
      const [setRes, usrRes, audRes] = await Promise.all([
        client.get<{ settings: ServerSettings }>("/api/settings"),
        client.get<{ users: UserRecord[] }>("/api/users"),
        client.get<{ logs: AuditLogRow[] }>("/api/logs/audit"),
      ])
      setSettings(setRes.settings)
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

  function notify(msg: string) {
    toast.success(msg)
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
      notify("Настройки сервера применены")
    } catch (err) {
      toast.error(err, "Не удалось сохранить настройки")
    } finally {
      setSaving(false)
    }
  }

  async function handleClearCooldowns() {
    try {
      await client.post("/api/admin/clear-cooldowns")
      notify("Все cooldown-блокировки и кэш DoH сброшены")
    } catch (err) {
      toast.error(err, "Ошибка сброса cooldown")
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
      notify(`Пользователь @${username} создан и ключ выдан`)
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

  async function handleIssueKey(userId: string) {
    try {
      const res = await client.post<{ key: string }>(`/api/users/${userId}/api-keys`, {
        name: `Key ${new Date().toLocaleDateString()}`,
      })
      setFreshKey(res.key)
      notify("Новый API-ключ выдан")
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

  async function handleToggleDockerLan() {
    if (!window.lessgravityDesktop?.dockerSetNetworkExposure || !dockerStatus || togglingDockerLan) return
    const nextExpose = !dockerStatus.lanExposed
    setTogglingDockerLan(true)
    const tid = toast.loading(
      nextExpose ? "Открытие порта API в локальную сеть..." : "Закрытие внешнего порта (127.0.0.1)..."
    )
    try {
      const res = await window.lessgravityDesktop.dockerSetNetworkExposure({ exposeLan: nextExpose })
      if (res.status) setDockerStatus(res.status)
      if (res.ok) {
        toast.success(
          nextExpose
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

  return (
    <div className="h-full overflow-y-auto p-3.5 sm:p-6 space-y-5 sm:space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-lg sm:text-xl font-bold text-white tracking-tight">Админка сервера</h1>
            {isLocalDeploy && (
              <span className="text-[11px] px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                Local Docker
              </span>
            )}
          </div>
        </div>

        <div className="flex rounded-xl border border-white/[0.08] bg-[#11121b] p-1 gap-1 max-w-full overflow-x-auto no-scrollbar">
          {(
            [
              ["settings", "Настройки сервера", Sliders],
              ["users", "Пользователи и API ключи", Users],
              ["security", "Аудит и Docker", Shield],
            ] as const
          ).map(([id, label, Icon]) => (
            <button
              key={id}
              type="button"
              onClick={() => setSubTab(id)}
              className={`shrink-0 whitespace-nowrap inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer ${
                subTab === id ? "bg-violet-600/30 text-violet-200" : "text-zinc-400 hover:text-zinc-200"
              }`}
            >
              <Icon className="w-3.5 h-3.5" /> {label}
            </button>
          ))}
        </div>
      </div>

      {freshKey && (
        <div className="rounded-2xl border border-amber-500/40 bg-amber-500/10 p-4 space-y-2">
          <div className="text-xs font-semibold text-amber-200">
            Новый пользовательский API-ключ (сохраните сейчас — повторно он не показывается!):
          </div>
          <div className="flex items-center gap-2">
            <code className="flex-1 rounded-xl bg-black/50 px-3 py-2 text-xs font-mono text-white break-all">
              {freshKey}
            </code>
            <button
              type="button"
              onClick={() => {
                navigator.clipboard.writeText(freshKey)
                setCopiedKey(true)
                setTimeout(() => setCopiedKey(false), 1500)
              }}
              className="px-3 py-2 rounded-xl bg-amber-600 hover:bg-amber-500 text-xs font-semibold text-white inline-flex items-center gap-1.5 cursor-pointer"
            >
              {copiedKey ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
              Копировать
            </button>
          </div>
        </div>
      )}

      {/* SUBTAB 1: Full Server Settings */}
      {loading && !settings && (
        <BootSplash
          variant="panel"
          title="Админка сервера"
          subtitle="Загрузка конфигурации и пользователей..."
        />
      )}
      {subTab === "settings" && settings && (
        <div className="space-y-5">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <PanelCard title="Шлюз, ротация и самоисцеление">
              <div className="space-y-3 text-xs">
                <div>
                  <label className="block text-zinc-400 mb-1">Имя сервера</label>
                  <input
                    value={settings.serverName}
                    onChange={(e) => setSettings({ ...settings, serverName: e.target.value })}
                    className="w-full rounded-xl bg-[#090a10] border border-white/[0.1] px-3 py-2 text-zinc-100"
                  />
                </div>
                <div>
                  <label className="block text-zinc-400 mb-1">Стратегия ротации аккаунтов</label>
                  <select
                    value={settings.rotationStrategy}
                    onChange={(e) =>
                      setSettings({
                        ...settings,
                        rotationStrategy: e.target.value as ServerSettings["rotationStrategy"],
                      })
                    }
                    className="w-full rounded-xl bg-[#090a10] border border-white/[0.1] px-3 py-2 text-zinc-100"
                  >
                    <option value="highest_quota">Максимальный остаток квоты</option>
                    <option value="tiered_priority">Приоритет тарифов (Ultra/Max/Pro)</option>
                    <option value="round_robin">Round Robin</option>
                    <option value="lowest_latency">Минимальная задержка</option>
                  </select>
                </div>

                <div className="space-y-2 pt-1">
                  {(
                    [
                      ["autoRotateOn429", "Авто-ротация при 429"],
                      ["autoRefreshOn401", "Обновлять OAuth при 401"],
                      ["autoSkipOn403", "Пропускать аккаунт при 403"],
                      ["backgroundDowngradeEnabled", "Даунгрейд фоновых задач"],
                    ] as const
                  ).map(([key, label]) => (
                    <label key={key} className="flex items-center gap-2 text-zinc-300 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={Boolean(settings[key])}
                        onChange={(e) => setSettings({ ...settings, [key]: e.target.checked })}
                        className="accent-violet-500"
                      />
                      {label}
                    </label>
                  ))}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-1">
                  <div>
                    <label className="block text-[11px] text-zinc-400 mb-1">429 Cooldown (с)</label>
                    <input
                      type="number"
                      value={settings.rateLimitCooldownSec}
                      onChange={(e) =>
                        setSettings({ ...settings, rateLimitCooldownSec: Number(e.target.value) || 60 })
                      }
                      className="w-full rounded-xl bg-[#090a10] border border-white/[0.1] px-2.5 py-1.5 font-mono text-zinc-100"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-zinc-400 mb-1">403 Cooldown (с)</label>
                    <input
                      type="number"
                      value={settings.forbiddenCooldownSec}
                      onChange={(e) =>
                        setSettings({ ...settings, forbiddenCooldownSec: Number(e.target.value) || 600 })
                      }
                      className="w-full rounded-xl bg-[#090a10] border border-white/[0.1] px-2.5 py-1.5 font-mono text-zinc-100"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-zinc-400 mb-1">Модель даунгрейда</label>
                    <input
                      value={settings.backgroundDowngradeModel}
                      onChange={(e) =>
                        setSettings({ ...settings, backgroundDowngradeModel: e.target.value })
                      }
                      placeholder="пусто = выключено"
                      className="w-full rounded-xl bg-[#090a10] border border-white/[0.1] px-2.5 py-1.5 font-mono text-zinc-100 placeholder:text-zinc-600"
                    />
                  </div>
                </div>
              </div>
            </PanelCard>

            <PanelCard title="Сеть, DoH, Песочница и Local PC Bridge">
              <div className="space-y-3 text-xs">
                <div className="space-y-2">
                  {(
                    [
                      ["autoProxyEnabled", "Автопрокси (Canary)"],
                      ["dohEnabled", "DNS-over-HTTPS (DoH)"],
                      ["forceIpv4", "Приоритет IPv4"],
                      ["allowPcBridge", "Разрешить PC Bridge"],
                      ["requireManualPcApproval", "Подтверждение вызовов на ПК"],
                      ["sandboxStrictIsolation", "Изоляция песочницы (jail)"],
                      ["terminalCompactOutput", "Сжатие вывода терминалов"],
                      ["serverAutoUpdateEnabled", "Автообновление сервера (MAJOR)"],
                    ] as const
                  ).map(([key, label]) => (
                    <label key={key} className="flex items-center gap-2 text-zinc-300 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={Boolean(settings[key])}
                        onChange={(e) => setSettings({ ...settings, [key]: e.target.checked })}
                        className="accent-cyan-500"
                      />
                      {label}
                    </label>
                  ))}
                </div>

                <div>
                  <label className="block text-zinc-400 mb-1">DoH серверы (по одному в строке)</label>
                  <textarea
                    rows={3}
                    value={dohText}
                    onChange={(e) => setDohText(e.target.value)}
                    className="w-full rounded-xl bg-[#090a10] border border-white/[0.1] p-2.5 font-mono text-[11px] text-zinc-100"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <div>
                    <label className="block text-[11px] text-zinc-400 mb-1">Sandbox timeout (с)</label>
                    <input
                      type="number"
                      value={settings.sandboxCommandTimeoutSec}
                      onChange={(e) =>
                        setSettings({ ...settings, sandboxCommandTimeoutSec: Number(e.target.value) || 120 })
                      }
                      className="w-full rounded-xl bg-[#090a10] border border-white/[0.1] px-2.5 py-1.5 font-mono text-zinc-100"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-zinc-400 mb-1">Таймаут апрува ПК (с)</label>
                    <input
                      type="number"
                      value={settings.pcApprovalTimeoutSec}
                      onChange={(e) =>
                        setSettings({ ...settings, pcApprovalTimeoutSec: Number(e.target.value) || 600 })
                      }
                      className="w-full rounded-xl bg-[#090a10] border border-white/[0.1] px-2.5 py-1.5 font-mono text-zinc-100"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-zinc-400 mb-1">Интервал Canary (с)</label>
                    <input
                      type="number"
                      value={settings.canaryProbeIntervalSec}
                      onChange={(e) =>
                        setSettings({ ...settings, canaryProbeIntervalSec: Number(e.target.value) || 300 })
                      }
                      className="w-full rounded-xl bg-[#090a10] border border-white/[0.1] px-2.5 py-1.5 font-mono text-zinc-100"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-[11px] text-zinc-400 mb-1">
                      Макс. терминалов на сессию
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={20}
                      value={settings.maxTerminalsPerSession ?? 8}
                      onChange={(e) =>
                        setSettings({
                          ...settings,
                          maxTerminalsPerSession: Math.max(1, Math.min(20, Number(e.target.value) || 8)),
                        })
                      }
                      className="w-full rounded-xl bg-[#090a10] border border-white/[0.1] px-2.5 py-1.5 font-mono text-zinc-100"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-zinc-400 mb-1">
                      Закреплённая версия сервера
                    </label>
                    <input
                      value={settings.pinnedServerVersion ?? ""}
                      onChange={(e) =>
                        setSettings({ ...settings, pinnedServerVersion: e.target.value })
                      }
                      placeholder="Авто (последняя)"
                      className="w-full rounded-xl bg-[#090a10] border border-white/[0.1] px-2.5 py-1.5 font-mono text-zinc-100 placeholder:text-zinc-600"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-zinc-400 mb-1">Глобальный префикс системного промпта</label>
                  <input
                    value={settings.customSystemPromptPrefix}
                    onChange={(e) =>
                      setSettings({ ...settings, customSystemPromptPrefix: e.target.value })
                    }
                    placeholder="Опциональные глобальные инструкции для всех агентов"
                    className="w-full rounded-xl bg-[#090a10] border border-white/[0.1] px-3 py-2 text-zinc-100"
                  />
                </div>
              </div>
            </PanelCard>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              disabled={saving}
              onClick={handleSaveSettings}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-gradient-to-r from-violet-600 to-indigo-600 hover:from-violet-500 hover:to-indigo-500 text-xs font-semibold text-white cursor-pointer"
            >
              <Save className="w-4 h-4" /> Сохранить настройки сервера
            </button>
            <button
              type="button"
              onClick={handleClearCooldowns}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-white/[0.06] hover:bg-white/[0.1] border border-white/[0.08] text-xs text-zinc-200 cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" /> Сбросить все cooldown и DNS-кэш
            </button>
          </div>
        </div>
      )}

      {/* SUBTAB 2: Users, Permissions & Per-User Quota Overview */}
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
        <div className="space-y-5">
          <PanelCard title="Новый пользователь">
            <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end text-xs">
              <div className="md:col-span-4">
                <label className="block text-[11px] text-zinc-400 mb-1">Логин (username)</label>
                <input
                  value={newUsername}
                  onChange={(e) => setNewUsername(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && newUsername.trim()) handleCreateUser()
                  }}
                  placeholder="Имя пользователя"
                  className="w-full rounded-xl bg-[#090a10] border border-white/[0.1] px-3 py-2 text-zinc-100 placeholder:text-zinc-600"
                />
              </div>
              <div className="md:col-span-8">
                <div className="block text-[11px] text-zinc-400 mb-1">Права доступа</div>
                <div className="min-h-[36px] flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl bg-[#090a10]/60 border border-white/[0.06] px-3 py-1.5">
                  <label
                    className="flex items-center gap-1.5 text-zinc-300 cursor-pointer"
                    title="Разрешить тратить квоты общих (админских) подписок и API-ключей сервера"
                  >
                    <input
                      type="checkbox"
                      checked={newCanUseShared}
                      onChange={(e) => setNewCanUseShared(e.target.checked)}
                      className="accent-violet-500"
                    />
                    Общие аккаунты
                  </label>
                  <label
                    className="flex items-center gap-1.5 text-zinc-300 cursor-pointer"
                    title="Разрешить пользователю добавлять свои личные подписки и API-ключи на сервер"
                  >
                    <input
                      type="checkbox"
                      checked={newCanAddOwn}
                      onChange={(e) => setNewCanAddOwn(e.target.checked)}
                      className="accent-violet-500"
                    />
                    Свои аккаунты
                  </label>
                  <label
                    className="flex items-center gap-1.5 text-zinc-300 cursor-pointer"
                    title="Разрешить запуск shell-команд и хранение файлов в серверной Docker-песочнице"
                  >
                    <input
                      type="checkbox"
                      checked={newCanUseSandbox}
                      onChange={(e) => setNewCanUseSandbox(e.target.checked)}
                      className="accent-violet-500"
                    />
                    Песочница
                  </label>
                  <label
                    className="flex items-center gap-1.5 text-zinc-300 cursor-pointer"
                    title="Разрешить подключение своего ПК через Local PC Bridge к серверному агенту"
                  >
                    <input
                      type="checkbox"
                      checked={newCanUsePcBridge}
                      onChange={(e) => setNewCanUsePcBridge(e.target.checked)}
                      className="accent-violet-500"
                    />
                    PC Bridge
                  </label>
                </div>
              </div>
            </div>
            <button
              type="button"
              disabled={!newUsername.trim()}
              onClick={handleCreateUser}
              className="mt-3 inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-violet-600 hover:bg-violet-500 disabled:opacity-40 text-xs font-semibold text-white cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" /> Создать пользователя + ключ
            </button>
          </PanelCard>

          <div className="space-y-3">
            {users.map((u) => {
              const titleText =
                u.displayName && u.displayName !== u.username
                  ? `${u.displayName} (@${u.username})`
                  : `@${u.username}`
              const permBusy = updatingPermUserId === u.id
              return (
                <div
                  key={u.id}
                  className="lg-spotlight-card rounded-2xl border border-white/[0.08] bg-[#11131d] overflow-hidden"
                >
                  {/* Clickable User Header -> Opens full DashboardView for this specific user */}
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
                        <span className="inline-flex items-center gap-1 text-[11px] text-violet-300/80 group-hover:text-violet-200 transition">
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
                        className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-500/30 text-cyan-200 text-xs font-medium cursor-pointer transition"
                      >
                        <BarChart3 className="w-3.5 h-3.5" /> Квоты
                      </button>
                      {u.id !== "admin" && (
                        <>
                          <button
                            type="button"
                            onClick={() => handleIssueKey(u.id)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-violet-600/20 hover:bg-violet-600/35 text-violet-200 text-xs cursor-pointer"
                          >
                            <KeyRound className="w-3.5 h-3.5" /> Новый ключ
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
                            className="p-1.5 rounded-lg text-zinc-500 hover:text-rose-400 cursor-pointer"
                            title="Удалить пользователя"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </>
                      )}
                    </div>
                  </div>

                  {/* Body: Permissions & API Keys */}
                  <div className="p-4 space-y-3">
                    {u.id !== "admin" && (
                      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs rounded-xl bg-[#090a10]/60 border border-white/[0.06] px-3 py-2">
                        <span className="text-[11px] text-zinc-500 mr-1">Права доступа:</span>
                        {(
                          [
                            ["canUseSharedAccounts", "Общие аккаунты"],
                            ["canAddOwnAccounts", "Свои аккаунты"],
                            ["canUseSandbox", "Песочница"],
                            ["canUsePcBridge", "PC Bridge"],
                          ] as const
                        ).map(([permKey, label]) => (
                          <label
                            key={permKey}
                            className={`flex items-center gap-1.5 text-zinc-300 ${
                              permBusy ? "opacity-50" : "cursor-pointer"
                            }`}
                          >
                            <input
                              type="checkbox"
                              disabled={permBusy}
                              checked={Boolean(u.quotas[permKey])}
                              onChange={(e) => handleToggleUserPermission(u, permKey, e.target.checked)}
                              className="accent-violet-500"
                            />
                            <span>{label}</span>
                          </label>
                        ))}
                      </div>
                    )}

                    {u.id === "admin" ? (
                      <p className="text-xs text-zinc-400">
                        Мастер-ключ задаётся через <code>LESSGRAVITY_ADMIN_KEY</code> в <code>.env</code>.
                      </p>
                    ) : u.apiKeys.length === 0 ? (
                      <p className="text-xs text-zinc-500">Нет активных ключей</p>
                    ) : (
                      <div className="space-y-1.5">
                        {u.apiKeys.map((k) => (
                          <div
                            key={k.id}
                            className="flex items-center justify-between rounded-lg bg-[#0b0c12] px-3 py-2 text-xs font-mono"
                          >
                            <div className="flex items-center gap-2">
                              <span className="text-zinc-200">{k.keyPrefix}...</span>
                              <span className="text-zinc-500">{k.name}</span>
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

      {/* SUBTAB 3: Audit Logs & Local Docker Controls */}
      {subTab === "security" && (
        <div className="space-y-5">
          {window.lessgravityDesktop && (
            <PanelCard
              title="Управление локальным Docker контейнером"
              subtitle={`Контейнер: ${dockerStatus?.containerName || "lessgravity-engine-local"} · Статус: ${dockerStatus?.containerStatus || "unknown"} · Порт: ${dockerStatus?.bindHost || "0.0.0.0"}:${dockerStatus?.port || 8787}`}
              action={<Container className="w-4 h-4 text-cyan-400" />}
            >
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => handleDockerAction("start")}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-600/20 border border-emerald-500/35 text-xs text-emerald-200 cursor-pointer"
                >
                  <Play className="w-3.5 h-3.5" /> Start
                </button>
                <button
                  type="button"
                  onClick={() => handleDockerAction("restart")}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-amber-600/20 border border-amber-500/35 text-xs text-amber-200 cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5" /> Restart
                </button>
                <button
                  type="button"
                  onClick={() => handleDockerAction("stop")}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-rose-600/20 border border-rose-500/35 text-xs text-rose-200 cursor-pointer"
                >
                  <Square className="w-3.5 h-3.5" /> Stop
                </button>
                <button
                  type="button"
                  disabled={togglingDockerLan || !dockerStatus?.daemonRunning}
                  onClick={handleToggleDockerLan}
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
                  className="px-3 py-1.5 rounded-xl bg-white/[0.06] text-xs text-zinc-200 cursor-pointer"
                >
                  Показать логи контейнера
                </button>
              </div>
              {dockerStatus?.lanExposed && dockerStatus.lanUrls && dockerStatus.lanUrls.length > 0 && (
                <div className="mt-3 flex flex-wrap items-center gap-1.5 text-[11px] font-mono text-zinc-300">
                  <span className="text-zinc-500 font-sans">LAN:</span>
                  {dockerStatus.lanUrls.map((u) => (
                    <button
                      key={u}
                      type="button"
                      onClick={() => {
                        navigator.clipboard.writeText(u).catch(() => {})
                        toast.success(`Скопировано: ${u}`)
                      }}
                      className="px-2 py-0.5 rounded-lg bg-[#090a10] border border-white/[0.08] hover:border-white/[0.2] text-zinc-200 cursor-pointer"
                    >
                      {u}
                    </button>
                  ))}
                </div>
              )}
              {dockerLogs && (
                <pre className="mt-3 max-h-56 overflow-auto rounded-xl bg-[#090a10] border border-white/[0.08] p-3 text-[11px] font-mono text-zinc-300 whitespace-pre-wrap">
                  {dockerLogs}
                </pre>
              )}
            </PanelCard>
          )}

          <PanelCard title={`Журнал аудита безопасности (${auditLogs.length})`}>
            <div className="overflow-auto max-h-[460px] pr-1">
              <table className="w-full text-left text-xs font-mono">
                <thead className="sticky top-0 bg-[#131422] z-10 shadow-[0_4px_12px_rgba(0,0,0,0.55)]">
                  <tr className="border-b border-white/[0.15] text-zinc-300">
                    <th className="py-2 pr-3">Время</th>
                    <th className="py-2 pr-3">Актор</th>
                    <th className="py-2 pr-3">Действие</th>
                    <th className="py-2 pr-3">Объект</th>
                    <th className="py-2">IP</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.05] text-[11px]">
                  {auditLogs.map((a) => (
                    <tr key={a.id}>
                      <td className="py-2 pr-3 text-zinc-500">{new Date(a.timestamp).toLocaleString()}</td>
                      <td className="py-2 pr-3 text-violet-300">{a.actor_user_id}</td>
                      <td className="py-2 pr-3 text-zinc-200">{a.action}</td>
                      <td className="py-2 pr-3 text-zinc-400">
                        {a.target_type} {a.target_id}
                      </td>
                      <td className="py-2 text-zinc-500">{a.ip_address}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </PanelCard>
        </div>
      )}
    </div>
  )
}
