import { useEffect, useMemo, useState } from "react"
import {
  Activity,
  ArrowDown,
  ArrowUp,
  Check,
  Copy,
  Fingerprint,
  Globe,
  Link2,
  Plus,
  Radio,
  RefreshCw,
  Save,
  Search,
  ShieldCheck,
  Shuffle,
  Trash2,
} from "lucide-react"
import type { EngineApiClient } from "../api"
import { tr, useI18n } from "../i18n"
import { toast } from "../toast"
import type { BypassRule, SanitizedProxy } from "../types"
import { HealthBadge, PanelCard } from "./Logo"
import { BootSplash } from "./BootSplash"

interface SingboxInfo {
  available: boolean
  binary: string
  version: string | null
  running: boolean
  pid: number | null
  activeNodes: Array<{ proxyId: string; name: string; localPort: number }>
  lastError: string | null
  recentLogs: string[]
}

interface SubscriptionInfo {
  id: string
  name: string
  autoUpdateMinutes?: number
  enabled?: boolean
  lastSyncedAt: string | null
  nodeCount: number
  lastError: string
}

function getSubAutoUpdateOptions() {
  return [
    { value: 15, label: tr("Авто: 15 мин", "Auto: 15m") },
    { value: 30, label: tr("Авто: 30 мин", "Auto: 30m") },
    { value: 60, label: tr("Авто: 1 ч", "Auto: 1h") },
    { value: 360, label: tr("Авто: 6 ч", "Auto: 6h") },
    { value: 0, label: tr("Автообн.: выкл", "Auto-update: off") },
  ] as const
}

function formatRelativeSync(iso: string | null): string {
  if (!iso) return tr("не синхронизировалась", "never synced")
  const diffMin = Math.max(0, Math.floor((Date.now() - Date.parse(iso)) / 60_000))
  if (diffMin < 1) return tr("обн. только что", "synced just now")
  if (diffMin < 60) return tr(`обн. ${diffMin} мин назад`, `synced ${diffMin}m ago`)
  const diffH = Math.floor(diffMin / 60)
  if (diffH < 24) return tr(`обн. ${diffH} ч назад`, `synced ${diffH}h ago`)
  const diffD = Math.floor(diffH / 24)
  return tr(`обн. ${diffD} д назад`, `synced ${diffD}d ago`)
}

export function ProxiesView({
  client,
  isAdmin,
  canManageOwnProxies = true,
}: {
  client: EngineApiClient
  isAdmin: boolean
  canManageOwnProxies?: boolean
}) {
  const { L } = useI18n()
  const subAutoUpdateOptions = getSubAutoUpdateOptions()
  const [proxies, setProxies] = useState<SanitizedProxy[]>([])
  const [loading, setLoading] = useState(true)
  const [subscriptions, setSubscriptions] = useState<SubscriptionInfo[]>([])
  const [rules, setRules] = useState<BypassRule[]>([])
  const [singbox, setSingbox] = useState<SingboxInfo | null>(null)
  const [bulkUris, setBulkUris] = useState("")
  const [subName, setSubName] = useState("")
  const [subUrl, setSubUrl] = useState("")
  const [subInterval, setSubInterval] = useState<number>(30)
  const [syncingSubId, setSyncingSubId] = useState<string | null>(null)
  const [probingId, setProbingId] = useState<string | null>(null)
  const [sweeping, setSweeping] = useState(false)
  const [dohHost, setDohHost] = useState("cloudcode-pa.googleapis.com")
  const [dohResult, setDohResult] = useState<string | null>(null)
  const [newRuleDomain, setNewRuleDomain] = useState("")
  const [newRuleService, setNewRuleService] = useState("custom")
  const [proxySearch, setProxySearch] = useState("")
  const [proxyHealthFilter, setProxyHealthFilter] = useState<"all" | "healthy" | "issues" | "unchecked">("all")
  const [proxySort, setProxySort] = useState<"latency" | "status" | "name" | "protocol" | "country" | "fails">("latency")
  const [proxySortDir, setProxySortDir] = useState<"asc" | "desc">("asc")
  const [subscriptionHwid, setSubscriptionHwid] = useState("")
  const [hwidDraft, setHwidDraft] = useState("")
  const [savingHwid, setSavingHwid] = useState(false)
  const [copiedHwid, setCopiedHwid] = useState(false)

  const visibleProxies = useMemo(() => {
    const q = proxySearch.trim().toLowerCase()
    const filtered = proxies.filter((p) => {
      if (proxyHealthFilter === "healthy" && p.healthStatus !== "healthy") return false
      if (proxyHealthFilter === "issues" && !(p.healthStatus === "degraded" || p.healthStatus === "blocked")) return false
      if (proxyHealthFilter === "unchecked" && p.healthStatus !== "unchecked") return false
      if (!q) return true
      return (
        p.name.toLowerCase().includes(q) ||
        p.protocol.toLowerCase().includes(q) ||
        p.host.toLowerCase().includes(q) ||
        (p.country || "").toLowerCase().includes(q)
      )
    })
    const statusOrder: Record<string, number> = { healthy: 0, unchecked: 1, degraded: 2, blocked: 3 }
    const dir = proxySortDir === "asc" ? 1 : -1
    return [...filtered].sort((a, b) => {
      if (proxySort === "latency") {
        const la = a.latencyMs ?? 999_999
        const lb = b.latencyMs ?? 999_999
        return (la - lb) * dir
      }
      if (proxySort === "status") {
        return ((statusOrder[a.healthStatus] ?? 9) - (statusOrder[b.healthStatus] ?? 9)) * dir
      }
      if (proxySort === "protocol") return a.protocol.localeCompare(b.protocol) * dir
      if (proxySort === "country") return (a.country || "ZZ").localeCompare(b.country || "ZZ") * dir
      if (proxySort === "fails") return (a.failCount - b.failCount) * dir
      return a.name.localeCompare(b.name) * dir
    })
  }, [proxies, proxySearch, proxyHealthFilter, proxySort, proxySortDir])

  async function load() {
    try {
      const res = await client.get<{
        proxies: SanitizedProxy[]
        subscriptions: SubscriptionInfo[]
        bypassRules: BypassRule[]
        singbox: SingboxInfo
        subscriptionHwid?: string
      }>("/api/proxies")
      setProxies(res.proxies || [])
      setSubscriptions(res.subscriptions || [])
      setRules(res.bypassRules || [])
      setSingbox(res.singbox || null)
      const nextHwid = typeof res.subscriptionHwid === "string" ? res.subscriptionHwid : ""
      setSubscriptionHwid(nextHwid)
      setHwidDraft(nextHwid)
    } finally {
      setLoading(false)
    }
  }

  async function handleSaveHwid() {
    setSavingHwid(true)
    try {
      const res = await client.patch<{ subscriptionHwid?: string; hwid?: string }>("/api/proxies/hwid", {
        hwid: hwidDraft.trim(),
      })
      const saved =
        typeof res?.subscriptionHwid === "string"
          ? res.subscriptionHwid
          : typeof res?.hwid === "string"
            ? res.hwid
            : hwidDraft.trim()
      setSubscriptionHwid(saved)
      setHwidDraft(saved)
      toast.success(L("HWID подписок сохранён", "Subscription HWID saved"))
    } catch (err) {
      toast.error(err, L("Не удалось сохранить HWID подписок", "Failed to save subscription HWID"))
    } finally {
      setSavingHwid(false)
    }
  }

  async function handleRegenerateHwid() {
    setSavingHwid(true)
    try {
      const res = await client.patch<{ subscriptionHwid?: string; hwid?: string }>("/api/proxies/hwid", {
        regenerate: true,
      })
      const next =
        typeof res?.subscriptionHwid === "string"
          ? res.subscriptionHwid
          : typeof res?.hwid === "string"
            ? res.hwid
            : ""
      if (next) {
        setSubscriptionHwid(next)
        setHwidDraft(next)
      } else {
        await load()
      }
      toast.success(L("Новый HWID подписок сгенерирован", "Generated new subscription HWID"))
    } catch (err) {
      toast.error(err, L("Не удалось сгенерировать HWID", "Failed to generate HWID"))
    } finally {
      setSavingHwid(false)
    }
  }

  useEffect(() => {
    load().catch(() => {})
  }, [client])

  async function handleAddProxies() {
    const uris = bulkUris
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean)
    if (uris.length === 0) return
    try {
      await client.post("/api/proxies", { uris })
      setBulkUris("")
      toast.success(L(`Добавлено прокси-нод: ${uris.length}`, `Added proxy nodes: ${uris.length}`))
      await load()
    } catch (err) {
      toast.error(err, L("Не удалось добавить прокси", "Failed to add proxies"))
    }
  }

  async function handleAddSubscription() {
    if (!subUrl.trim()) return
    const tid = toast.loading(L("Синхронизация подписки...", "Syncing subscription..."))
    try {
      const res = await client.post<{ importedCount: number; error?: string }>("/api/proxy-subscriptions", {
        name: subName.trim() || "VLESS/SS Subscription",
        url: subUrl.trim(),
        autoUpdateMinutes: subInterval,
      })
      setSubName("")
      setSubUrl("")
      if (res.error) {
        toast.error(res.error, { id: tid })
      } else {
        toast.success(
          L(`Подписка подключена: ${res.importedCount} нод`, `Subscription connected: ${res.importedCount} nodes`),
          { id: tid }
        )
      }
      await load()
    } catch (err) {
      toast.error(err, { id: tid })
    }
  }

  async function handleProbe(id: string) {
    setProbingId(id)
    try {
      await client.post(`/api/proxies/${id}/probe`, {})
      await load()
      toast.success(L("Проверка прокси завершена", "Proxy check completed"))
    } catch (err) {
      toast.error(err, L("Ошибка проверки прокси", "Proxy check failed"))
    } finally {
      setProbingId(null)
    }
  }

  async function handleCanarySweep() {
    setSweeping(true)
    const tid = toast.loading(L("Запущена Canary-проверка прокси...", "Running Canary proxy sweep..."))
    try {
      const res = await client.post<{ probed: number }>("/api/proxies/canary-sweep")
      toast.success(
        L(`Canary-проверка завершена (${res.probed} пар)`, `Canary sweep completed (${res.probed} pairs)`),
        { id: tid }
      )
      await load()
    } catch (err) {
      toast.error(err, { id: tid })
    } finally {
      setSweeping(false)
    }
  }

  async function handleReloadSingbox() {
    try {
      await client.post("/api/singbox/reload")
      await load()
      toast.success(L("sing-box перезагружен", "sing-box reloaded"))
    } catch (err) {
      toast.error(err, L("Ошибка перезагрузки sing-box", "Failed to reload sing-box"))
    }
  }

  async function handleDohTest() {
    try {
      const res = await client.post<{ addresses: string[]; resolver: string; latencyMs: number }>(
        "/api/doh/test",
        { hostname: dohHost }
      )
      setDohResult(`${dohHost} → [${res.addresses.join(", ")}] via ${res.resolver} (${res.latencyMs}ms)`)
    } catch (err) {
      toast.error(err, L("Ошибка DoH-проверки", "DoH lookup failed"))
    }
  }

  async function handleAddRule() {
    if (!newRuleDomain.trim()) return
    try {
      await client.post("/api/bypass-rules", {
        domainPattern: newRuleDomain.trim(),
        service: newRuleService.trim() || "custom",
        strategy: "auto_canary",
        forceIpv4: true,
        dohEnabled: true,
      })
      setNewRuleDomain("")
      toast.success(L("Правило маршрутизации добавлено", "Routing rule added"))
      await load()
    } catch (err) {
      toast.error(err, L("Не удалось добавить правило", "Failed to add rule"))
    }
  }

  if (!isAdmin && !canManageOwnProxies) {
    return (
      <div className="h-full overflow-y-auto p-3.5 sm:p-6">
        <PanelCard title={L("Управление прокси недоступно", "Proxy management unavailable")}>
          <div className="py-6 text-xs text-zinc-400">
            {L(
              "Управление личными прокси отключено администратором для вашей учётной записи.",
              "Personal proxy management has been disabled by an administrator for your account."
            )}
          </div>
        </PanelCard>
      </div>
    )
  }

  if (loading && proxies.length === 0) {
    return (
      <BootSplash
        variant="panel"
        title={L("Прокси и VPN", "Proxies & VPN")}
        subtitle={L("Загрузка прокси и подписок...", "Loading proxies and subscriptions...")}
        className="h-full"
      />
    )
  }

  return (
    <div className="h-full overflow-y-auto p-3.5 sm:p-6 space-y-5 sm:space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg sm:text-xl font-bold text-white tracking-tight">
            {L("Прокси, sing-box и обход блокировок", "Proxies, sing-box & Bypass")}
          </h1>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {isAdmin && (
            <>
              <button
                type="button"
                disabled={sweeping}
                onClick={handleCanarySweep}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-cyan-600/20 hover:bg-cyan-600/30 border border-cyan-500/35 text-xs font-medium text-cyan-200 cursor-pointer"
              >
                <Activity className={`w-3.5 h-3.5 ${sweeping ? "animate-spin" : ""}`} />
                {L("Canary Sweep по всем API", "Canary Sweep across APIs")}
              </button>
              <button
                type="button"
                onClick={handleReloadSingbox}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white/[0.06] hover:bg-white/[0.1] border border-white/[0.08] text-xs text-zinc-200 cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" /> {L("Перезагрузить sing-box", "Reload sing-box")}
              </button>
            </>
          )}
        </div>
      </div>

      <div className={`grid grid-cols-1 ${isAdmin ? "lg:grid-cols-2" : ""} gap-5`}>
        {/* Bulk add HTTP/SOCKS5/VLESS/SS/Trojan */}
        <PanelCard
          title={L("Добавить прокси / туннели", "Add proxies / tunnels")}
          subtitle="http · socks5 · vless · vmess · ss · trojan · hy2"
        >
          <textarea
            rows={4}
            value={bulkUris}
            onChange={(e) => setBulkUris(e.target.value)}
            placeholder={`socks5://user:pass@1.2.3.4:1080#NL-Proxy\nvless://uuid@example.com:443?security=reality&pbk=...&sni=google.com#DE-Reality`}
            className="w-full rounded-xl bg-[#090a10] border border-white/[0.1] p-3 text-xs font-mono text-zinc-100 focus:outline-none focus:border-violet-500/60"
          />
          <button
            type="button"
            disabled={!bulkUris.trim()}
            onClick={handleAddProxies}
            className="mt-3 inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-violet-600 hover:bg-violet-500 disabled:opacity-40 text-xs font-semibold text-white cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" /> {L("Добавить в пул", "Add to pool")}
          </button>
        </PanelCard>

        {/* sing-box Sidecar + Subscriptions (Admin only) */}
        {isAdmin && (
        <PanelCard
          title={L("sing-box Sidecar и подписки", "sing-box Sidecar & Subscriptions")}
          action={
            <span
              className={`px-2 py-0.5 rounded-full text-[11px] font-medium ${
                singbox?.running
                  ? "bg-emerald-500/15 text-emerald-300"
                  : singbox?.available
                    ? "bg-zinc-700/40 text-zinc-300"
                    : "bg-amber-500/15 text-amber-300"
              }`}
            >
              {singbox?.running ? `Running (${singbox.activeNodes?.length ?? 0} nodes)` : singbox?.available ? "Standby" : "Docker Ready"}
            </span>
          }
        >
          {singbox?.lastError && (
            <div className="mb-3 rounded-lg bg-amber-500/10 border border-amber-500/25 p-2.5 text-[11px] text-amber-200">
              {singbox.lastError}
            </div>
          )}

          {isAdmin && (
            <div className="space-y-2.5">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <input
                  value={subName}
                  onChange={(e) => setSubName(e.target.value)}
                  placeholder={L("Имя подписки", "Subscription name")}
                  className="rounded-xl bg-[#090a10] border border-white/[0.1] px-3 py-2 text-xs text-zinc-100"
                />
                <input
                  value={subUrl}
                  onChange={(e) => setSubUrl(e.target.value)}
                  placeholder="https://sub.example.com/..."
                  className="sm:col-span-2 rounded-xl bg-[#090a10] border border-white/[0.1] px-3 py-2 text-xs font-mono text-zinc-100"
                />
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={!subUrl.trim()}
                  onClick={handleAddSubscription}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-cyan-600/25 hover:bg-cyan-600/40 border border-cyan-500/35 text-xs font-medium text-cyan-200 cursor-pointer"
                >
                  <Link2 className="w-3.5 h-3.5" /> {L("Подключить подписку", "Connect subscription")}
                </button>
                <select
                  value={subInterval}
                  onChange={(e) => setSubInterval(Number(e.target.value))}
                  aria-label={L("Интервал автообновления подписки", "Subscription auto-update interval")}
                  className="rounded-xl bg-[#090a10] border border-white/[0.1] px-2.5 py-2 text-xs text-zinc-300"
                >
                  {subAutoUpdateOptions.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>

              {subscriptions.length > 0 && (
                <div className="space-y-1.5 pt-2 border-t border-white/[0.06] max-h-52 overflow-y-auto pr-1">
                  {subscriptions.map((s) => {
                    const currentInterval = typeof s.autoUpdateMinutes === "number" ? s.autoUpdateMinutes : 30
                    const hasCustomOption = !subAutoUpdateOptions.some((o) => o.value === currentInterval)
                    const isSyncing = syncingSubId === s.id
                    return (
                      <div
                        key={s.id}
                        className="flex flex-wrap items-center justify-between gap-2 text-xs bg-[#0b0c12] rounded-lg px-3 py-2"
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="font-medium text-zinc-200 truncate">{s.name}</span>
                            <span className="text-zinc-500 shrink-0">{s.nodeCount} {L("нод", "nodes")}</span>
                            <span className="text-[11px] text-zinc-500 shrink-0">· {formatRelativeSync(s.lastSyncedAt)}</span>
                          </div>
                          {s.lastError && (
                            <div className="text-[11px] text-rose-400/90 truncate mt-0.5" title={s.lastError}>
                              {L("Ошибка", "Error")}: {s.lastError}
                            </div>
                          )}
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <select
                            value={currentInterval}
                            onChange={async (e) => {
                              const nextMinutes = Number(e.target.value)
                              try {
                                await client.patch(`/api/proxy-subscriptions/${s.id}`, {
                                  autoUpdateMinutes: nextMinutes,
                                })
                                toast.success(
                                  nextMinutes > 0
                                    ? L(
                                        `Автообновление «${s.name}»: каждые ${nextMinutes} мин`,
                                        `Auto-update "${s.name}": every ${nextMinutes}m`
                                      )
                                    : L(
                                        `Автообновление «${s.name}» выключено`,
                                        `Auto-update disabled for "${s.name}"`
                                      )
                                )
                                await load()
                              } catch (err) {
                                toast.error(err, L("Не удалось обновить интервал", "Failed to update interval"))
                              }
                            }}
                            title={L("Интервал автообновления подписки", "Subscription auto-update interval")}
                            className="rounded-md bg-[#12141e] border border-white/[0.08] px-2 py-1 text-[11px] text-zinc-300"
                          >
                            {hasCustomOption && (
                              <option value={currentInterval}>
                                {L(`Авто: ${currentInterval} мин`, `Auto: ${currentInterval}m`)}
                              </option>
                            )}
                            {subAutoUpdateOptions.map((opt) => (
                              <option key={opt.value} value={opt.value}>
                                {opt.label}
                              </option>
                            ))}
                          </select>
                          <button
                            type="button"
                            disabled={isSyncing}
                            title={L("Обновить подписку сейчас", "Sync subscription now")}
                            onClick={async () => {
                              setSyncingSubId(s.id)
                              try {
                                const res = await client.post<{ importedCount?: number; error?: string }>(
                                  `/api/proxy-subscriptions/${s.id}/sync`
                                )
                                if (res?.error) {
                                  toast.error(res.error)
                                } else {
                                  toast.success(
                                    L(
                                      `Подписка «${s.name}» обновлена (${res?.importedCount ?? s.nodeCount} нод)`,
                                      `Subscription "${s.name}" synced (${res?.importedCount ?? s.nodeCount} nodes)`
                                    )
                                  )
                                }
                                await load()
                              } catch (err) {
                                toast.error(err, L("Ошибка синхронизации подписки", "Subscription sync failed"))
                              } finally {
                                setSyncingSubId(null)
                              }
                            }}
                            className="p-1 text-zinc-400 hover:text-cyan-300 disabled:opacity-50 cursor-pointer"
                          >
                            <RefreshCw className={`w-3.5 h-3.5 ${isSyncing ? "animate-spin text-cyan-300" : ""}`} />
                          </button>
                          <button
                            type="button"
                            title={L("Удалить подписку", "Delete subscription")}
                            onClick={async () => {
                              try {
                                await client.del(`/api/proxy-subscriptions/${s.id}`)
                                toast.success(L("Подписка удалена", "Subscription deleted"))
                                await load()
                              } catch (err) {
                                toast.error(err, L("Не удалось удалить подписку", "Failed to delete subscription"))
                              }
                            }}
                            className="p-1 text-zinc-400 hover:text-rose-400 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    )
                  })}
                </div>
              )}

              {/* Compact Subscription HWID Row (for device-bound VPN subscriptions) */}
              <div className="pt-2.5 border-t border-white/[0.06] space-y-1.5">
                <div className="flex items-center justify-between gap-2 text-[11px] text-zinc-400">
                  <span
                    className="inline-flex items-center gap-1.5 font-medium text-zinc-300"
                    title={L("Заголовок x-hwid для подписок", "x-hwid header sent to subscriptions")}
                  >
                    <Fingerprint className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
                    {L("HWID подписок", "Subscription HWID")}
                  </span>
                </div>
                <div className="flex items-center gap-1.5">
                  <input
                    value={hwidDraft}
                    onChange={(e) => setHwidDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && hwidDraft.trim() !== subscriptionHwid && !savingHwid) {
                        handleSaveHwid().catch(() => {})
                      }
                    }}
                    placeholder={L("Автоматический HWID...", "Automatic HWID...")}
                    className="flex-1 min-w-0 rounded-lg bg-[#090a10] border border-white/[0.1] px-2.5 py-1.5 text-[11px] font-mono text-zinc-200 placeholder:text-zinc-600 focus:outline-none focus:border-cyan-500/50"
                  />
                  <button
                    type="button"
                    disabled={savingHwid || hwidDraft.trim() === subscriptionHwid}
                    onClick={() => handleSaveHwid()}
                    title={L("Сохранить HWID", "Save HWID")}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-cyan-600/25 hover:bg-cyan-600/40 disabled:opacity-40 border border-cyan-500/35 text-[11px] font-medium text-cyan-200 cursor-pointer shrink-0"
                  >
                    <Save className="w-3 h-3" />
                    <span>{L("Сохранить", "Save")}</span>
                  </button>
                  <button
                    type="button"
                    disabled={!hwidDraft.trim()}
                    onClick={() => {
                      navigator.clipboard.writeText(hwidDraft.trim()).catch(() => {})
                      setCopiedHwid(true)
                      setTimeout(() => setCopiedHwid(false), 1500)
                      toast.success(L("HWID скопирован", "HWID copied"))
                    }}
                    title={L("Копировать HWID", "Copy HWID")}
                    className="p-1.5 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] disabled:opacity-40 border border-white/[0.08] text-zinc-300 cursor-pointer shrink-0"
                  >
                    {copiedHwid ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                  </button>
                  <button
                    type="button"
                    disabled={savingHwid}
                    onClick={() => handleRegenerateHwid()}
                    title={L("Сгенерировать новый HWID", "Generate new HWID")}
                    className="p-1.5 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] disabled:opacity-40 border border-white/[0.08] text-zinc-300 hover:text-cyan-200 cursor-pointer shrink-0"
                  >
                    <Shuffle className={`w-3.5 h-3.5 ${savingHwid ? "animate-spin" : ""}`} />
                  </button>
                </div>
              </div>
            </div>
          )}
        </PanelCard>
        )}
      </div>

      {/* Proxy Pool & Canary Matrix */}
      <PanelCard
        title={`${L("Пул прокси", "Proxy pool")} (${visibleProxies.length}${visibleProxies.length !== proxies.length ? ` ${L("из", "of")} ${proxies.length}` : ""})`}
        action={
          proxies.length > 0 ? (
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  value={proxySearch}
                  onChange={(e) => setProxySearch(e.target.value)}
                  placeholder={L("Поиск ноды, страны...", "Search node, country...")}
                  className="w-44 rounded-xl bg-[#0b0c12] border border-white/[0.08] pl-8 pr-2.5 py-1.5 text-xs text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-violet-500/50"
                />
              </div>
              <div className="flex rounded-xl border border-white/[0.08] bg-[#0b0c12] p-0.5 text-[11px]">
                {(
                  [
                    ["all", L("Все", "All")],
                    ["healthy", "OK"],
                    ["issues", L("Проблемы", "Issues")],
                    ["unchecked", L("Новые", "Unchecked")],
                  ] as const
                ).map(([id, lbl]) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setProxyHealthFilter(id)}
                    className={`px-2 py-1 rounded-lg cursor-pointer transition ${
                      proxyHealthFilter === id
                        ? "bg-violet-600/30 text-violet-200"
                        : "text-zinc-400 hover:text-zinc-200"
                    }`}
                  >
                    {lbl}
                  </button>
                ))}
              </div>
              <div className="flex items-center gap-1 rounded-xl border border-white/[0.08] bg-[#0b0c12] px-2 py-1 text-xs">
                <select
                  value={proxySort}
                  onChange={(e) => setProxySort(e.target.value as typeof proxySort)}
                  className="bg-transparent text-zinc-300 focus:outline-none cursor-pointer"
                >
                  <option value="latency">{L("По пингу", "By latency")}</option>
                  <option value="status">{L("По статусу", "By status")}</option>
                  <option value="name">{L("По имени", "By name")}</option>
                  <option value="country">{L("По стране", "By country")}</option>
                  <option value="protocol">{L("По протоколу", "By protocol")}</option>
                  <option value="fails">{L("По ошибкам", "By errors")}</option>
                </select>
                <button
                  type="button"
                  onClick={() => setProxySortDir((d) => (d === "asc" ? "desc" : "asc"))}
                  className="p-0.5 text-zinc-400 hover:text-white cursor-pointer"
                >
                  {proxySortDir === "asc" ? <ArrowUp className="w-3.5 h-3.5" /> : <ArrowDown className="w-3.5 h-3.5" />}
                </button>
              </div>
            </div>
          ) : undefined
        }
      >
        {loading && proxies.length === 0 ? (
          <BootSplash
            variant="panel"
            title={L("Прокси и VPN", "Proxies & VPN")}
            subtitle={L("Загрузка прокси и подписок...", "Loading proxies and subscriptions...")}
          />
        ) : proxies.length === 0 ? (
          <div className="py-8 text-center text-xs text-zinc-500">
            {L("Прокси не добавлены (работа напрямую)", "No proxies configured (direct connection)")}
          </div>
        ) : visibleProxies.length === 0 ? (
          <div className="py-6 text-center text-xs text-zinc-500">
            {L("Нет прокси по выбранному фильтру.", "No proxies match the selected filter.")}
          </div>
        ) : (
          <div className="space-y-2.5 max-h-[440px] overflow-y-auto pr-1">
            {visibleProxies.map((p) => (
              <div
                key={p.id}
                className="rounded-xl border border-white/[0.07] bg-[#0b0c12] p-3.5 flex flex-wrap items-center justify-between gap-3"
              >
                <div className="space-y-1.5 min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-semibold text-white">{p.name}</span>
                    <span className="text-[10px] uppercase font-mono px-2 py-0.5 rounded bg-indigo-500/20 text-indigo-300">
                      {p.protocol}
                    </span>
                    {p.isAutoRouter && (
                      <span
                        className="text-[10px] font-medium px-2 py-0.5 rounded border border-amber-500/30 bg-amber-500/10 text-amber-200"
                        title={L(
                          "Авто-роутер или узел без определённой страны: избегается по умолчанию при выборе маршрута",
                          "Auto-router or node without a detected country: avoided by default when selecting routes"
                        )}
                      >
                        {L("Авто-роутер", "Auto-router")}
                      </span>
                    )}
                    <HealthBadge status={p.healthStatus} />
                    {p.localPort && (
                      <span className="text-[10px] font-mono text-cyan-300">
                        127.0.0.1:{p.localPort}
                      </span>
                    )}
                    {p.latencyMs != null && (
                      <span className="text-[11px] font-mono text-zinc-400">{p.latencyMs}ms</span>
                    )}
                  </div>
                  <div className="text-[11px] font-mono text-zinc-500 truncate">{p.maskedUri}</div>
                  {Object.keys(p.verifiedDomains ?? {}).length > 0 && (
                    <div className="flex flex-wrap gap-1.5 pt-1">
                      {Object.entries(p.verifiedDomains ?? {}).map(([dom, v]) => (
                        <span
                          key={dom}
                          className={`text-[10px] font-mono px-2 py-0.5 rounded border ${
                            v.ok
                              ? "bg-emerald-500/10 text-emerald-300 border-emerald-500/25"
                              : "bg-rose-500/10 text-rose-300 border-rose-500/25"
                          }`}
                          title={v.blockedReason || `HTTP ${v.statusCode}`}
                        >
                          {dom}: {v.ok ? `OK (${v.statusCode})` : v.blockedReason || "ERR"}
                        </span>
                      ))}
                    </div>
                  )}
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    disabled={probingId === p.id}
                    onClick={() => handleProbe(p.id)}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-cyan-500/15 hover:bg-cyan-500/25 text-cyan-200 text-xs cursor-pointer"
                  >
                    <Radio className={`w-3.5 h-3.5 ${probingId === p.id ? "animate-spin" : ""}`} />
                    Canary
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      try {
                        await client.del(`/api/proxies/${p.id}`)
                        toast.success(L(`Прокси «${p.name}» удалён`, `Proxy "${p.name}" deleted`))
                        await load()
                      } catch (err) {
                        toast.error(err, L("Не удалось удалить прокси", "Failed to delete proxy"))
                      }
                    }}
                    className="p-1.5 rounded-lg text-zinc-500 hover:text-rose-400 hover:bg-rose-500/10 cursor-pointer"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </PanelCard>

      {/* Domain Split-Routing Rules & DoH Tester (Admin only) */}
      {isAdmin && (
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        <PanelCard
          title={L("Правила маршрутизации доменов", "Domain routing rules")}
          className="lg:col-span-2"
        >
          <div className="space-y-1.5 max-h-64 overflow-y-auto">
            {rules.map((r) => (
              <div
                key={r.id}
                className="flex items-center justify-between gap-2 rounded-lg bg-[#0b0c12] px-3 py-2 text-xs"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <ShieldCheck className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                  <span className="font-mono text-zinc-200 truncate">{r.domainPattern}</span>
                  <span className="text-[10px] px-1.5 py-0.5 rounded bg-white/[0.06] text-zinc-400">
                    {r.service}
                  </span>
                </div>
                <div className="flex items-center gap-2 shrink-0 text-[11px] font-mono text-zinc-400">
                  <span>{r.strategy}</span>
                  {r.dohEnabled && <span className="text-cyan-300">DoH</span>}
                  {r.forceIpv4 && <span className="text-violet-300">IPv4</span>}
                  {isAdmin && (
                    <button
                      type="button"
                      onClick={async () => {
                        try {
                          await client.del(`/api/bypass-rules/${r.id}`)
                          toast.success(L("Правило удалено", "Rule deleted"))
                          await load()
                        } catch (err) {
                          toast.error(err, L("Не удалось удалить правило", "Failed to delete rule"))
                        }
                      }}
                      className="text-zinc-500 hover:text-rose-400 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>

          {isAdmin && (
            <div className="mt-3 pt-3 border-t border-white/[0.06] flex gap-2">
              <input
                value={newRuleDomain}
                onChange={(e) => setNewRuleDomain(e.target.value)}
                placeholder="domain.googleapis.com"
                className="flex-1 rounded-xl bg-[#090a10] border border-white/[0.1] px-3 py-1.5 text-xs font-mono text-zinc-100"
              />
              <input
                value={newRuleService}
                onChange={(e) => setNewRuleService(e.target.value)}
                placeholder="service"
                className="w-28 rounded-xl bg-[#090a10] border border-white/[0.1] px-3 py-1.5 text-xs text-zinc-100"
              />
              <button
                type="button"
                onClick={handleAddRule}
                className="px-3 py-1.5 rounded-xl bg-violet-600 hover:bg-violet-500 text-xs font-semibold text-white cursor-pointer"
              >
                {L("Добавить", "Add")}
              </button>
            </div>
          )}
        </PanelCard>

        <PanelCard title={L("Проверка DoH / IPv4", "DoH / IPv4 Lookup")}>
          <div className="space-y-3">
            <input
              value={dohHost}
              onChange={(e) => setDohHost(e.target.value)}
              className="w-full rounded-xl bg-[#090a10] border border-white/[0.1] px-3 py-2 text-xs font-mono text-zinc-100"
            />
            <button
              type="button"
              onClick={handleDohTest}
              className="w-full inline-flex items-center justify-center gap-1.5 py-2 rounded-xl bg-white/[0.07] hover:bg-white/[0.12] text-xs font-medium text-zinc-100 cursor-pointer"
            >
              <Globe className="w-3.5 h-3.5 text-cyan-400" /> {L("Резолвить через DoH", "Resolve via DoH")}
            </button>
            {dohResult && (
              <pre className="rounded-xl bg-[#090a10] border border-cyan-500/25 p-3 text-[11px] font-mono text-cyan-200 whitespace-pre-wrap">
                {dohResult}
              </pre>
            )}
          </div>
        </PanelCard>
      </div>
      )}
    </div>
  )
}
