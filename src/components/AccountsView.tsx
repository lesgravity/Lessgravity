import { useEffect, useMemo, useState } from "react"
import {
  ArrowDown,
  ArrowUp,
  Cpu,
  Download,
  ExternalLink,
  Globe,
  KeyRound,
  LayoutGrid,
  List,
  Plus,
  RefreshCw,
  Search,
  Settings2,
  Shield,
  Sparkles,
  Trash2,
  Upload,
  X,
} from "lucide-react"
import {
  formatAmountInDisplayCurrency,
  formatTokens,
  formatUsd,
  useDisplayCurrency,
  type EngineApiClient,
} from "../api"
import { toast } from "../toast"
import { BootSplash } from "./BootSplash"
import { downloadBlob } from "../utils/format"
import type { ProxySubscriptionSummary, SanitizedAccount, SanitizedProxy, UserQuotas } from "../types"
import {
  AccountApiBillingView,
  AccountLocalServerView,
  AccountQuotaGroupsView,
  formatCurrencyBalance,
  formatLocalEndpointUrl,
  HealthBadge,
  isApiKeyAccount,
  isLocalApiAccount,
  PanelCard,
  ProviderBadge,
  QuotaRing,
  SubscriptionBadge,
} from "./Logo"
import { AddAccountModal } from "./accounts/AddAccountModal"
import { EditAccountModal } from "./accounts/EditAccountModal"
import {
  accountToProxyRouteValue,
  getLockedPoolLabel,
  parseProxyRouteValue,
  ProxyRouteSelect,
} from "./accounts/ProxyRouteSelect"
import {
  countUniqueBaseModels,
  countUsableModels,
  PROVIDER_CARDS,
  type ProviderCardDef,
} from "./accounts/provider-cards"
import {
  AccountsStatsStrip,
  QuotaStatsModal,
  formatRelativeTime,
  type AccountsStatsResponse,
} from "./accounts/QuotaStats"

export function AccountsView({
  client,
  isAdmin,
  currentUserId,
  quotas,
}: {
  client: EngineApiClient
  isAdmin: boolean
  currentUserId?: string
  quotas?: UserQuotas
}) {
  const canAddAccounts = isAdmin || !quotas || quotas.canAddOwnAccounts
  const canManageProxies = isAdmin || !quotas || quotas.canManageOwnProxies
  const canModifyAccount = (acc: SanitizedAccount) =>
    isAdmin || (Boolean(currentUserId) && acc.ownerUserId === currentUserId)
  useDisplayCurrency()
  const [accounts, setAccounts] = useState<SanitizedAccount[]>([])
  const [recommendedId, setRecommendedId] = useState<string | null>(null)
  const [proxies, setProxies] = useState<SanitizedProxy[]>([])
  const [subscriptions, setSubscriptions] = useState<ProxySubscriptionSummary[]>([])
  const [viewMode, setViewMode] = useState<"grid" | "list">(() =>
    localStorage.getItem("lg:accounts:viewMode") === "list" ? "list" : "grid"
  )
  const [filterProvider, setFilterProvider] = useState("all")
  const [searchQuery, setSearchQuery] = useState("")
  const [sortBy, setSortBy] = useState<"default" | "priority" | "quota" | "requests" | "tokens" | "name">("default")
  const [sortDir, setSortDir] = useState<"asc" | "desc">("desc")
  const [refreshingId, setRefreshingId] = useState<string | null>(null)
  const [refreshingAll, setRefreshingAll] = useState(false)
  const [refreshingQuotas, setRefreshingQuotas] = useState(false)
  const [stats, setStats] = useState<AccountsStatsResponse | null>(null)
  const [accountsLoading, setAccountsLoading] = useState(true)
  const [statsLoading, setStatsLoading] = useState(true)
  const [statsOpen, setStatsOpen] = useState(false)
  const [editingAccount, setEditingAccount] = useState<SanitizedAccount | null>(null)
  const [addModal, setAddModal] = useState<{
    tab: "quick" | "local" | "import"
    provider?: ProviderCardDef | null
    autoStart?: boolean
  } | null>(null)
  const [masonryCols, setMasonryCols] = useState<number>(() => {
    if (typeof window === "undefined") return 3
    if (window.innerWidth >= 1280) return 3
    if (window.innerWidth >= 768) return 2
    return 1
  })

  useEffect(() => {
    const updateCols = () => {
      const w = window.innerWidth
      setMasonryCols(w >= 1280 ? 3 : w >= 768 ? 2 : 1)
    }
    window.addEventListener("resize", updateCols)
    return () => window.removeEventListener("resize", updateCols)
  }, [])

  function changeViewMode(next: "grid" | "list") {
    setViewMode(next)
    localStorage.setItem("lg:accounts:viewMode", next)
  }

  function toggleAccountSort(col: typeof sortBy) {
    if (sortBy === col) {
      setSortDir((d) => (d === "desc" ? "asc" : "desc"))
    } else {
      setSortBy(col)
      setSortDir(col === "name" ? "asc" : "desc")
    }
  }

  async function load() {
    try {
      const [accRes, prxRes] = await Promise.all([
        client.get<{ accounts: SanitizedAccount[]; recommendedId: string | null }>("/api/accounts"),
        client.get<{ proxies: SanitizedProxy[]; subscriptions?: ProxySubscriptionSummary[] }>("/api/proxies"),
      ])
      setAccounts(accRes.accounts || [])
      setRecommendedId(accRes.recommendedId)
      setProxies(prxRes.proxies || [])
      setSubscriptions(prxRes.subscriptions || [])
    } finally {
      setAccountsLoading(false)
    }
  }

  async function loadStats() {
    try {
      const res = await client.get<AccountsStatsResponse>("/api/accounts/stats")
      setStats(res)
    } catch {
      // Stats are an enrichment: never block the accounts page if the endpoint is unavailable.
    } finally {
      setStatsLoading(false)
    }
  }

  useEffect(() => {
    load().catch(() => {})
    loadStats().catch(() => {})
    const statsTimer = setInterval(() => {
      loadStats().catch(() => {})
    }, 30_000)
    let loadDebounce: ReturnType<typeof setTimeout> | null = null
    let statsDebounce: ReturnType<typeof setTimeout> | null = null
    const unsubscribe = client.subscribeEvents((event) => {
      if (event.type === "account.updated") {
        if (loadDebounce) clearTimeout(loadDebounce)
        loadDebounce = setTimeout(() => {
          loadDebounce = null
          load().catch(() => {})
        }, 600)
        if (statsDebounce) clearTimeout(statsDebounce)
        statsDebounce = setTimeout(() => {
          statsDebounce = null
          loadStats().catch(() => {})
        }, 2_500)
      }
    })
    return () => {
      clearInterval(statsTimer)
      if (loadDebounce) clearTimeout(loadDebounce)
      if (statsDebounce) clearTimeout(statsDebounce)
      unsubscribe()
    }
  }, [client])


  async function handleExport() {
    try {
      const res = await client.get<unknown>("/api/accounts/export")
      const blob = new Blob([JSON.stringify(res, null, 2)], { type: "application/json" })
      downloadBlob(blob, `lessgravity-accounts-${Date.now()}.json`)
      toast.success("Экспорт аккаунтов сохранён")
    } catch (err) {
      toast.error(err, "Ошибка экспорта аккаунтов")
    }
  }

  async function handleRefresh(id: string) {
    setRefreshingId(id)
    try {
      const res = await client.post<{
        ok: boolean
        error?: string
        statusCode: number
        account?: SanitizedAccount | null
        discoveredModels?: string[]
      }>(`/api/accounts/${id}/refresh`)
      const refreshedBilling = res.account?.billing || res.account?.quota?.billing
      const balanceHint =
        res.account && isApiKeyAccount(res.account) && typeof refreshedBilling?.balanceAmount === "number"
          ? ` · баланс ${formatAmountInDisplayCurrency(refreshedBilling.balanceAmount, refreshedBilling.balanceCurrency || "USD")}`
          : ""
      if (res.ok) {
        toast.success(
          `Обновлено${res.account?.subscriptionName && !isApiKeyAccount(res.account) ? ` (${res.account.subscriptionName})` : ""}${balanceHint}. Доступно моделей: ${res.account ? countUsableModels(res.account) : countUniqueBaseModels(res.discoveredModels || [])} из ${countUniqueBaseModels(res.discoveredModels || [])}`
        )
      } else {
        toast.error(res.error || `HTTP ${res.statusCode}`, "Ошибка обновления аккаунта")
      }
      await load()
    } catch (err) {
      toast.error(err, "Ошибка обновления аккаунта")
    } finally {
      setRefreshingId(null)
    }
  }

  async function handleToggleEnabled(acc: SanitizedAccount) {
    try {
      await client.patch(`/api/accounts/${acc.id}`, { enabled: !acc.enabled })
      await load()
      toast.info(acc.enabled ? `Аккаунт «${acc.label}» выключен` : `Аккаунт «${acc.label}» включён`)
    } catch (err) {
      toast.error(err, "Не удалось изменить статус аккаунта")
    }
  }

  async function handleToggleShared(acc: SanitizedAccount) {
    try {
      await client.patch(`/api/accounts/${acc.id}`, { isShared: !acc.isShared })
      await load()
      toast.info(
        acc.isShared
          ? `Аккаунт «${acc.label}» переведён в личный доступ`
          : `Аккаунт «${acc.label}» открыт для публичного доступа`
      )
    } catch (err) {
      toast.error(err, "Не удалось изменить публичный доступ")
    }
  }

  async function handleBindProxy(acc: SanitizedAccount, val: string) {
    try {
      const { proxyMode, proxyId, proxyCountry } = parseProxyRouteValue(val)
      const clearingCountryLock = Boolean(acc.stickyCountryLocked && proxyCountry === undefined)
      const shouldResetSticky = clearingCountryLock || proxyMode === "pool" || proxyMode === "direct"
      await client.patch(`/api/accounts/${acc.id}`, {
        proxyMode,
        proxyId,
        ...(shouldResetSticky ? { resetStickyProxy: true } : {}),
        quota: {
          ...acc.quota,
          ...(proxyCountry !== undefined
            ? {
                stickyCountry: proxyCountry,
                stickyCountryLocked: Boolean(proxyCountry),
                ...(acc.stickyCountry && acc.stickyCountry !== proxyCountry
                  ? { stickyProxyId: null, stickyProxyName: null, stickyExitIp: null }
                  : {}),
              }
            : shouldResetSticky
              ? {
                  stickyProxyId: null,
                  stickyProxyName: null,
                  stickyExitIp: null,
                  stickyCountry: null,
                  stickyCountryLocked: false,
                }
              : {
                  stickyCountryLocked: false,
                }),
        },
      })
      await load()
      toast.success(`Маршрут прокси для «${acc.label}» обновлён`)
    } catch (err) {
      toast.error(err, "Не удалось изменить прокси аккаунта")
    }
  }

  async function handleResetSticky(acc: SanitizedAccount) {
    try {
      await client.patch(`/api/accounts/${acc.id}`, {
        resetStickyProxy: true,
        quota: {
          ...acc.quota,
          stickyProxyId: null,
          stickyProxyName: null,
          stickyExitIp: null,
          stickyCountry: null,
          stickyCountryLocked: false,
        },
      })
      await load()
      toast.success(`Прикрепление прокси и страны для «${acc.label}» сброшено`)
    } catch (err) {
      toast.error(err, "Не удалось сбросить прикрепление прокси")
    }
  }

  async function handleRefreshAll() {
    if (refreshingAll) return
    setRefreshingAll(true)
    const tid = toast.loading("Обновление всех аккаунтов...")
    try {
      const res = await client.post<{
        results?: Array<{ id: string; ok: boolean; error?: string }>
      }>("/api/accounts/refresh-all")
      const list = res?.results || []
      const okCount = list.filter((r) => r.ok).length
      toast.success(
        list.length > 0 ? `Обновлено аккаунтов: ${okCount}/${list.length}` : "Аккаунты обновлены",
        { id: tid }
      )
      await load()
      await loadStats()
    } catch (err) {
      toast.error(err, { id: tid })
    } finally {
      setRefreshingAll(false)
    }
  }

  async function handleRefreshQuotas() {
    if (refreshingQuotas) return
    setRefreshingQuotas(true)
    const tid = toast.loading("Перечитываю квоты аккаунтов...")
    try {
      const res = await client.post<{ refreshedIds?: string[]; failedIds?: string[] }>(
        "/api/accounts/refresh-quotas"
      )
      const ok = res?.refreshedIds?.length ?? 0
      const failed = res?.failedIds?.length ?? 0
      toast.success(
        failed > 0 ? `Квоты обновлены: ${ok}, ошибок: ${failed}` : `Квоты обновлены (${ok})`,
        { id: tid }
      )
      await load()
      await loadStats()
    } catch (err) {
      toast.error(err, { id: tid })
    } finally {
      setRefreshingQuotas(false)
    }
  }

  async function handleToggleAutoQuotaRefresh(enabled: boolean) {
    try {
      await client.patch("/api/settings", { autoQuotaRefreshEnabled: enabled })
      setStats((prev) =>
        prev
          ? { ...prev, settings: { ...prev.settings, autoQuotaRefreshEnabled: enabled } }
          : prev
      )
      toast.success(enabled ? "Автообновление квот включено" : "Автообновление квот выключено")
    } catch (err) {
      toast.error(err, "Не удалось изменить автообновление")
    }
  }

  async function handleChangeQuotaInterval(seconds: number) {
    try {
      await client.patch("/api/settings", { quotaPollIntervalSec: seconds })
      setStats((prev) =>
        prev ? { ...prev, settings: { ...prev.settings, quotaPollIntervalSec: seconds } } : prev
      )
      toast.success(`Квоты будут обновляться каждые ${Math.round(seconds / 60)} мин`)
    } catch (err) {
      toast.error(err, "Не удалось изменить интервал")
    }
  }

  async function handleDelete(id: string) {
    try {
      await client.del(`/api/accounts/${id}`)
      if (editingAccount?.id === id) setEditingAccount(null)
      toast.success("Аккаунт удалён")
      await load()
    } catch (err) {
      toast.error(err, "Не удалось удалить аккаунт")
    }
  }

  const visibleAccounts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    const filtered = accounts.filter((a) => {
      if (filterProvider !== "all" && a.provider !== filterProvider) return false
      if (!q) return true
      return (
        a.label.toLowerCase().includes(q) ||
        (a.email || "").toLowerCase().includes(q) ||
        a.provider.toLowerCase().includes(q) ||
        (a.subscriptionName || "").toLowerCase().includes(q) ||
        (a.stickyProxyName || "").toLowerCase().includes(q) ||
        a.models.some((m) => m.toLowerCase().includes(q))
      )
    })

    const dir = sortDir === "asc" ? 1 : -1
    const quotaSortValue = (a: SanitizedAccount) => {
      if (isLocalApiAccount(a)) return 100
      if (isApiKeyAccount(a)) {
        const b = a.billing || a.quota.billing
        return typeof b?.balanceAmount === "number" ? b.balanceAmount : -1
      }
      return a.quota.overallRemainingPct ?? 0
    }

    return [...filtered].sort((a, b) => {
      if (sortBy === "default") {
        const aBest = a.id === recommendedId ? 1 : 0
        const bBest = b.id === recommendedId ? 1 : 0
        if (aBest !== bBest) return bBest - aBest
        if (a.enabled !== b.enabled) return a.enabled ? -1 : 1
        return b.priority - a.priority || a.label.localeCompare(b.label)
      }
      if (sortBy === "priority") return (a.priority - b.priority) * dir
      if (sortBy === "quota") return (quotaSortValue(a) - quotaSortValue(b)) * dir
      if (sortBy === "requests") return (a.totalRequests - b.totalRequests) * dir
      if (sortBy === "tokens") return (a.totalTokens - b.totalTokens) * dir
      return a.label.localeCompare(b.label) * dir
    })
  }, [accounts, filterProvider, searchQuery, sortBy, sortDir, recommendedId])

  if (accountsLoading && accounts.length === 0) {
    return (
      <BootSplash
        variant="panel"
        title="Аккаунты"
        subtitle="Загрузка подключённых аккаунтов..."
        className="h-full"
      />
    )
  }

  return (
    <div className="h-full overflow-y-auto p-3.5 sm:p-6 space-y-4 sm:space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-white tracking-tight">Аккаунты и подписки</h1>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex rounded-xl border border-white/[0.08] bg-[#11121b] p-0.5">
            <button
              type="button"
              onClick={() => changeViewMode("grid")}
              title="Сетка карточек"
              className={`p-1.5 rounded-lg cursor-pointer ${viewMode === "grid" ? "bg-violet-600/30 text-violet-200" : "text-zinc-400"}`}
            >
              <LayoutGrid className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => changeViewMode("list")}
              title="Компактный список"
              className={`p-1.5 rounded-lg cursor-pointer ${viewMode === "list" ? "bg-violet-600/30 text-violet-200" : "text-zinc-400"}`}
            >
              <List className="w-4 h-4" />
            </button>
          </div>
          {(isAdmin || accounts.some((a) => currentUserId && a.ownerUserId === currentUserId)) && (
            <>
              <button
                type="button"
                disabled={refreshingAll || accounts.length === 0}
                onClick={handleRefreshAll}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-violet-600/20 hover:bg-violet-600/30 disabled:opacity-45 border border-violet-500/35 text-xs font-medium text-violet-200 cursor-pointer transition"
                title="Обновить все аккаунты"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${refreshingAll ? "animate-spin" : ""}`} />
                {refreshingAll ? "Обновление..." : "Обновить все"}
              </button>
              <button
                type="button"
                onClick={handleExport}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white/[0.05] hover:bg-white/[0.09] border border-white/[0.08] text-xs text-zinc-200 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" /> Экспорт
              </button>
            </>
          )}
          {canAddAccounts && (
            <>
              <button
                type="button"
                onClick={() => setAddModal({ tab: "import" })}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white/[0.05] hover:bg-white/[0.09] border border-white/[0.08] text-xs text-zinc-200 cursor-pointer"
              >
                <Upload className="w-3.5 h-3.5" /> Импорт JSON
              </button>
              <button
                type="button"
                onClick={() => setAddModal({ tab: "local" })}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/35 text-xs font-medium text-emerald-200 cursor-pointer transition"
                title="Автоматически найти запущенные локальные API (Ollama, LM Studio, llama.cpp, vLLM, MLX-LM и др.) и подключить в 1 клик"
              >
                <Cpu className="w-3.5 h-3.5" /> Локальные API
              </button>
              <button
                type="button"
                onClick={() => setAddModal({ tab: "quick" })}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-gradient-to-r from-violet-600 to-indigo-600 hover:from-violet-500 hover:to-indigo-500 text-xs font-semibold text-white cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" /> Войти в аккаунт
              </button>
            </>
          )}
        </div>
      </div>

      <AccountsStatsStrip
        stats={stats}
        loading={statsLoading}
        refreshing={refreshingQuotas}
        isAdmin={isAdmin}
        onRefreshNow={handleRefreshQuotas}
        onOpenDetails={() => setStatsOpen(true)}
        onToggleAutoRefresh={handleToggleAutoQuotaRefresh}
        onChangeInterval={handleChangeQuotaInterval}
      />

      {/* Provider filter pills + Search + Sort toolbar */}
      {accounts.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setFilterProvider("all")}
              className={`px-3 py-1 rounded-full text-xs font-medium transition cursor-pointer ${
                filterProvider === "all"
                  ? "bg-violet-600/30 text-violet-200 border border-violet-500/40"
                  : "bg-white/[0.04] text-zinc-400 border border-white/[0.07] hover:text-zinc-200"
              }`}
            >
              Все ({accounts.length})
            </button>
            {PROVIDER_CARDS.map((p) => {
              const count = accounts.filter((a) => a.provider === p.id).length
              if (count === 0) return null
              return (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => setFilterProvider(p.id)}
                  className={`px-3 py-1 rounded-full text-xs font-medium transition cursor-pointer ${
                    filterProvider === p.id
                      ? "bg-violet-600/30 text-violet-200 border border-violet-500/40"
                      : "bg-white/[0.04] text-zinc-400 border border-white/[0.07] hover:text-zinc-200"
                  }`}
                >
                  {p.name} ({count})
                </button>
              )
            })}
          </div>

          <div className="flex items-center gap-2">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Поиск аккаунта, модели..."
                className="w-48 rounded-xl bg-[#11121b] border border-white/[0.08] pl-8 pr-2.5 py-1.5 text-xs text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-violet-500/50"
              />
            </div>
            <div className="flex items-center gap-1 rounded-xl border border-white/[0.08] bg-[#11121b] px-2 py-1">
              <select
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as typeof sortBy)}
                className="bg-transparent text-xs text-zinc-300 focus:outline-none cursor-pointer"
                title="Сортировка"
              >
                <option value="default">По умолчанию</option>
                <option value="priority">Приоритет</option>
                <option value="quota">Квота / Баланс</option>
                <option value="requests">Запросы</option>
                <option value="tokens">Токены</option>
                <option value="name">Название</option>
              </select>
              {sortBy !== "default" && (
                <button
                  type="button"
                  onClick={() => setSortDir((d) => (d === "desc" ? "asc" : "desc"))}
                  className="p-0.5 text-zinc-400 hover:text-white cursor-pointer"
                  title={sortDir === "desc" ? "По убыванию" : "По возрастанию"}
                >
                  {sortDir === "desc" ? <ArrowDown className="w-3.5 h-3.5" /> : <ArrowUp className="w-3.5 h-3.5" />}
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Accounts Grid/List or Empty State */}
      {accountsLoading && accounts.length === 0 ? (
        <BootSplash
          variant="panel"
          title="Аккаунты"
          subtitle="Загрузка подключённых аккаунтов..."
        />
      ) : accounts.length === 0 ? (
        <PanelCard title="Подписки">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 mb-5">
            {PROVIDER_CARDS.filter((c) => c.category === "subscription").map((card) => (
              <button
                key={card.id}
                type="button"
                onClick={() => setAddModal({ tab: "quick", provider: card, autoStart: true })}
                className={`text-left rounded-2xl border bg-gradient-to-br p-4 transition cursor-pointer group ${card.accent}`}
              >
                <div className="flex items-center justify-between">
                  <span className="text-sm font-semibold text-white">{card.name}</span>
                  <ExternalLink className="w-4 h-4 text-zinc-400 group-hover:text-white transition" />
                </div>
                <p className="text-[11px] text-zinc-400 mt-1">{card.subtitle}</p>
                <div className="mt-3 inline-flex items-center gap-1.5 text-xs font-semibold text-violet-200">
                  <Globe className="w-3.5 h-3.5" /> Войти через браузер →
                </div>
              </button>
            ))}
          </div>

          <div className="pt-4 border-t border-white/[0.07]">
            <div className="text-xs font-medium text-zinc-400 mb-2.5">API-ключи и релеи</div>
            <div className="flex flex-wrap gap-2">
              {PROVIDER_CARDS.filter((c) => c.category !== "subscription").map((card) => (
                <button
                  key={card.id}
                  type="button"
                  onClick={() => setAddModal({ tab: "quick", provider: card })}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-white/[0.1] bg-[#0b0c12] hover:border-violet-500/50 text-xs text-zinc-200 cursor-pointer"
                >
                  <KeyRound className="w-3 h-3 text-violet-400" />
                  {card.name}
                </button>
              ))}
            </div>
          </div>
        </PanelCard>
      ) : visibleAccounts.length === 0 ? (
        <div className="rounded-2xl border border-white/[0.08] bg-[#11121b] py-10 text-center space-y-2">
          <div className="text-xs text-zinc-400">По фильтру ничего не найдено</div>
          <button
            type="button"
            onClick={() => {
              setFilterProvider("all")
              setSearchQuery("")
            }}
            className="px-3 py-1.5 rounded-xl bg-white/[0.06] hover:bg-white/[0.1] text-xs text-zinc-200 cursor-pointer"
          >
            Сбросить фильтры
          </button>
        </div>
      ) : viewMode === "list" ? (
        <div className="rounded-2xl border border-white/[0.08] bg-[#11121b] overflow-hidden shadow-lg shadow-black/20">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-white/[0.08] bg-white/[0.02] text-[11px] text-zinc-400">
                  <th className="py-2.5 pl-4 pr-3 font-medium">
                    <button
                      type="button"
                      onClick={() => toggleAccountSort("name")}
                      className="inline-flex items-center gap-1 hover:text-white cursor-pointer"
                    >
                      Аккаунт
                      {sortBy === "name" && (sortDir === "asc" ? <ArrowUp className="w-3 h-3" /> : <ArrowDown className="w-3 h-3" />)}
                    </button>
                  </th>
                  <th className="py-2.5 px-3 font-medium">Провайдер / Тип</th>
                  <th className="py-2.5 px-3 font-medium">Статус</th>
                  <th className="py-2.5 px-3 font-medium">
                    <button
                      type="button"
                      onClick={() => toggleAccountSort("quota")}
                      className="inline-flex items-center gap-1 hover:text-white cursor-pointer"
                    >
                      Квота / Баланс
                      {sortBy === "quota" && (sortDir === "asc" ? <ArrowUp className="w-3 h-3" /> : <ArrowDown className="w-3 h-3" />)}
                    </button>
                  </th>
                  <th className="py-2.5 px-3 font-medium">
                    <button
                      type="button"
                      onClick={() => toggleAccountSort("priority")}
                      className="inline-flex items-center gap-1 hover:text-white cursor-pointer"
                    >
                      Приор.
                      {sortBy === "priority" && (sortDir === "asc" ? <ArrowUp className="w-3 h-3" /> : <ArrowDown className="w-3 h-3" />)}
                    </button>
                  </th>
                  <th className="py-2.5 px-3 font-medium">Прокси</th>
                  <th className="py-2.5 px-3 font-medium">
                    <button
                      type="button"
                      onClick={() => toggleAccountSort("tokens")}
                      className="inline-flex items-center gap-1 hover:text-white cursor-pointer"
                    >
                      Трафик
                      {sortBy === "tokens" && (sortDir === "asc" ? <ArrowUp className="w-3 h-3" /> : <ArrowDown className="w-3 h-3" />)}
                    </button>
                  </th>
                  <th className="py-2.5 pl-3 pr-4 font-medium text-right">Действия</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.06]">
                {visibleAccounts.map((acc) => {
                  const isBest = acc.id === recommendedId
                  const isLocal = isLocalApiAccount(acc)
                  const isApi = isApiKeyAccount(acc)
                  const billing = acc.billing || acc.quota.billing
                  const hasBalance = typeof billing?.balanceAmount === "number" && Number.isFinite(billing.balanceAmount)
                  const subPct = Math.round(acc.quota.overallRemainingPct ?? 100)
                  const localBadgeName =
                    isLocal && (!acc.subscriptionName || acc.subscriptionName === "API Key (PAYG)")
                      ? "Local API"
                      : acc.subscriptionName
                  const subtitleText =
                    acc.email ||
                    (isLocal && acc.credentialSummary.baseUrl
                      ? formatLocalEndpointUrl(acc.credentialSummary.baseUrl)
                      : acc.credentialSummary.secretHint)
                  return (
                    <tr
                      key={acc.id}
                      onClick={() => {
                        if (canModifyAccount(acc)) setEditingAccount(acc)
                      }}
                      className={`hover:bg-white/[0.03] transition ${
                        canModifyAccount(acc) ? "cursor-pointer" : "cursor-default"
                      } ${!acc.enabled ? "opacity-50" : ""}`}
                    >
                      <td className="py-2.5 pl-4 pr-3 max-w-[220px]">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span className="font-semibold text-white truncate">{acc.label}</span>
                          {isBest && (
                            <span className="inline-flex items-center gap-0.5 text-[9px] px-1.5 py-0.5 rounded bg-violet-500/20 text-violet-200 border border-violet-500/35 shrink-0">
                              <Sparkles className="w-2.5 h-2.5" /> Best
                            </span>
                          )}
                        </div>
                        <div className="flex items-center gap-2 text-[10px] text-zinc-500 font-mono truncate mt-0.5">
                          <span className="truncate">{subtitleText}</span>
                          <span
                            className={`shrink-0 ${countUsableModels(acc) === 0 && acc.models.length > 0 ? "text-rose-400/80" : "text-emerald-400/80"}`}
                            title={`Реально доступно ${countUsableModels(acc)} из ${countUniqueBaseModels(acc.models)} моделей (учитываются отказы провайдера и остаток кредитов)`}
                          >
                            {countUsableModels(acc)}
                            {countUsableModels(acc) !== countUniqueBaseModels(acc.models)
                              ? ` / ${countUniqueBaseModels(acc.models)}`
                              : ""}{" "}
                            мод.
                          </span>
                        </div>
                      </td>

                      <td className="py-2.5 px-3 whitespace-nowrap">
                        <div className="flex items-center gap-1.5">
                          <ProviderBadge provider={acc.provider} />
                          <SubscriptionBadge name={localBadgeName} tier={acc.tier} />
                        </div>
                      </td>

                      <td className="py-2.5 px-3 whitespace-nowrap">
                        <HealthBadge status={acc.healthStatus} />
                      </td>

                      <td className="py-2.5 px-3 whitespace-nowrap">
                        {isLocal ? (
                          <div className="font-mono">
                            <div className="text-xs font-semibold text-emerald-300">Локальный · ∞</div>
                            <div className="text-[10px] text-zinc-500">Бесплатно</div>
                          </div>
                        ) : isApi ? (
                          <div className="font-mono">
                            <div
                              className={`text-xs font-semibold ${
                                billing?.balanceAvailable === false || (hasBalance && (billing!.balanceAmount as number) <= 0)
                                  ? "text-rose-300"
                                  : hasBalance
                                    ? "text-emerald-300"
                                    : "text-zinc-300"
                              }`}
                              title={
                                hasBalance
                                  ? `Исходный баланс: ${formatCurrencyBalance(billing!.balanceAmount as number, billing?.balanceCurrency)}`
                                  : undefined
                              }
                            >
                              {hasBalance
                                ? formatAmountInDisplayCurrency(billing!.balanceAmount as number, billing?.balanceCurrency || "USD")
                                : "PAYG"}
                            </div>
                            <div className="text-[10px] text-zinc-500">{formatUsd(billing?.spentUsd ?? 0)} всего</div>
                          </div>
                        ) : (
                          <div className="flex items-center gap-2">
                            <QuotaRing pct={subPct} size={18} />
                            <div className="font-mono">
                              <div className="text-xs font-medium text-zinc-200">{subPct}%</div>
                              {acc.quota.groups && acc.quota.groups.length > 0 && (
                                <div className="text-[10px] text-zinc-500">
                                  {acc.quota.groups
                                    .slice(0, 2)
                                    .map((g) => {
                                      const minW = g.windows.reduce((m, w) => Math.min(m, w.remainingPct), 100)
                                      return `${g.displayName.split(" ")[0]} ${Math.round(minW)}%`
                                    })
                                    .join(" · ")}
                                </div>
                              )}
                            </div>
                          </div>
                        )}
                      </td>

                      <td className="py-2.5 px-3 whitespace-nowrap font-mono">
                        <span
                          className={`px-1.5 py-0.5 rounded text-[10px] ${
                            acc.priority >= 50 ? "bg-violet-500/15 text-violet-300" : "bg-white/[0.05] text-zinc-400"
                          }`}
                        >
                          P{acc.priority}
                        </span>
                      </td>

                      <td className="py-2.5 px-3 max-w-[190px]" onClick={(e) => e.stopPropagation()}>
                        {canModifyAccount(acc) && canManageProxies ? (
                          <>
                            <ProxyRouteSelect
                              compact
                              value={accountToProxyRouteValue(acc)}
                              proxies={proxies}
                              subscriptions={subscriptions}
                              onChange={(val) => handleBindProxy(acc, val)}
                              className="w-full max-w-[175px] rounded-lg bg-[#0b0c12] border border-white/[0.08] px-2 py-1 text-[11px] text-zinc-200 focus:outline-none"
                            />
                            {acc.proxyMode !== "direct" && (acc.stickyProxyName || acc.stickyCountry) && (
                              <div className="flex items-center gap-1 text-[10px] text-cyan-300/80 mt-0.5 min-w-0">
                                <span className="truncate">
                                  {acc.stickyProxyName || `Страна: ${acc.stickyCountry}`}
                                  {acc.stickyProxyName && acc.stickyCountry ? ` (${acc.stickyCountry})` : ""}
                                </span>
                                <button
                                  type="button"
                                  onClick={() => handleResetSticky(acc)}
                                  className="p-0.5 rounded hover:bg-white/10 text-zinc-400 hover:text-white shrink-0 cursor-pointer"
                                  title="Сбросить прикрепление прокси и страны"
                                >
                                  <X className="w-2.5 h-2.5" />
                                </button>
                              </div>
                            )}
                          </>
                        ) : (
                          <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-white/[0.04] border border-white/[0.07] text-[10px] text-zinc-400">
                            {acc.proxyMode === "direct" ? "Прямо" : acc.stickyCountry || "Общий пул"}
                          </span>
                        )}
                      </td>

                      <td className="py-2.5 px-3 whitespace-nowrap font-mono text-[11px] text-zinc-400">
                        <div>{acc.totalRequests} req</div>
                        <div className="text-[10px] text-zinc-500">{formatTokens(acc.totalTokens)} tok</div>
                      </td>

                      <td className="py-2.5 pl-3 pr-4 whitespace-nowrap text-right" onClick={(e) => e.stopPropagation()}>
                        {canModifyAccount(acc) ? (
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => setEditingAccount(acc)}
                              className="p-1.5 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] text-zinc-300 cursor-pointer"
                              title="Настройки"
                            >
                              <Settings2 className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              disabled={refreshingId === acc.id}
                              onClick={() => handleRefresh(acc.id)}
                              className="p-1.5 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] text-zinc-300 cursor-pointer"
                              title={
                                isLocal
                                  ? "Проверить сервер и модели"
                                  : isApi
                                    ? "Обновить баланс и модели"
                                    : "Обновить квоты и модели"
                              }
                            >
                              <RefreshCw className={`w-3.5 h-3.5 ${refreshingId === acc.id ? "animate-spin" : ""}`} />
                            </button>
                            {isAdmin && (
                              <button
                                type="button"
                                onClick={() => handleToggleShared(acc)}
                                aria-pressed={Boolean(acc.isShared)}
                                title={
                                  acc.isShared
                                    ? "Публичный доступ ВКЛ (общий для всех пользователей) — нажмите, чтобы сделать личным"
                                    : "Публичный доступ ВЫКЛ (только личный) — нажмите, чтобы открыть для всех"
                                }
                                className={`inline-flex items-center gap-1.5 px-2 py-1 rounded-lg text-[10px] font-semibold cursor-pointer transition active:scale-95 ${
                                  acc.isShared
                                    ? "bg-sky-500/25 text-sky-200 border border-sky-400/55 shadow-[0_0_10px_rgba(56,189,248,0.18)]"
                                    : "bg-white/[0.03] text-zinc-500 border border-white/[0.08] hover:text-zinc-300 hover:border-white/[0.15]"
                                }`}
                              >
                                <span
                                  className={`w-1.5 h-1.5 rounded-full transition ${
                                    acc.isShared
                                      ? "bg-sky-400 shadow-[0_0_6px_rgba(56,189,248,0.9)]"
                                      : "bg-zinc-600"
                                  }`}
                                />
                                Pub
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => handleToggleEnabled(acc)}
                              aria-pressed={Boolean(acc.enabled)}
                              title={
                                acc.enabled
                                  ? "Аккаунт ВКЛЮЧЁН — нажмите, чтобы отключить"
                                  : "Аккаунт ВЫКЛЮЧЕН — нажмите, чтобы включить"
                              }
                              className={`inline-flex items-center gap-1.5 px-2 py-1 rounded-lg text-[10px] font-semibold cursor-pointer transition active:scale-95 ${
                                acc.enabled
                                  ? "bg-emerald-500/22 text-emerald-200 border border-emerald-400/50 shadow-[0_0_10px_rgba(52,211,153,0.18)]"
                                  : "bg-rose-500/12 text-rose-300/90 border border-rose-500/35 hover:bg-rose-500/20"
                              }`}
                            >
                              <span
                                className={`w-1.5 h-1.5 rounded-full transition ${
                                  acc.enabled
                                    ? "bg-emerald-400 shadow-[0_0_6px_rgba(52,211,153,0.9)]"
                                    : "bg-rose-400/80"
                                }`}
                              />
                              {acc.enabled ? "ON" : "OFF"}
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDelete(acc.id)}
                              className="p-1.5 rounded-lg text-zinc-500 hover:text-rose-400 hover:bg-rose-500/10 cursor-pointer"
                              title="Удалить"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        ) : (
                          <span className="px-2 py-0.5 rounded-md bg-white/[0.04] border border-white/[0.06] text-[10px] text-zinc-500">
                            Общий · {acc.enabled ? "ON" : "OFF"}
                          </span>
                        )}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        (() => {
          // True tight masonry columns (packs cards flush with zero vertical empty gaps even when heights differ)
          const colCount = Math.max(1, Math.min(masonryCols, visibleAccounts.length))
          const columns: SanitizedAccount[][] = Array.from({ length: colCount }, () => [])
          const colHeights = new Array<number>(colCount).fill(0)
          const estimateHeight = (acc: SanitizedAccount) => {
            let h = 210
            if (isLocalApiAccount(acc)) {
              h += 120
            } else if (isApiKeyAccount(acc)) {
              h += 95
            } else {
              const groups = acc.quota.groups || []
              if (groups.length > 0) {
                for (const g of groups) h += 38 + (g.windows?.length || 1) * 34
              } else {
                h += 75
              }
            }
            if (acc.lastError) h += 34
            if (acc.proxyMode === "pool" && acc.proxyId) h += 30
            if (acc.proxyMode !== "direct" && acc.stickyProxyName) h += 30
            return h
          }
          for (const acc of visibleAccounts) {
            let bestCol = 0
            for (let c = 1; c < colCount; c++) {
              if (colHeights[c] < colHeights[bestCol]) bestCol = c
            }
            columns[bestCol].push(acc)
            colHeights[bestCol] += estimateHeight(acc)
          }

          return (
            <div className="flex gap-3.5 items-start">
              {columns.map((colItems, colIdx) => (
                <div key={colIdx} className="flex-1 min-w-0 flex flex-col gap-3.5">
                  {colItems.map((acc) => {
                    const isBest = acc.id === recommendedId
                    const isLocal = isLocalApiAccount(acc)
                    const isApi = isApiKeyAccount(acc)
                    const localBadgeName =
                      isLocal && (!acc.subscriptionName || acc.subscriptionName === "API Key (PAYG)")
                        ? "Local API"
                        : acc.subscriptionName
                    const subtitleText =
                      acc.email ||
                      (isLocal && acc.credentialSummary.baseUrl
                        ? formatLocalEndpointUrl(acc.credentialSummary.baseUrl)
                        : acc.credentialSummary.secretHint)
                    return (
                      <div
                        key={acc.id}
                        onClick={() => {
                          if (canModifyAccount(acc)) setEditingAccount(acc)
                        }}
                        className={`rounded-2xl border p-4 bg-[#11121b] transition ${
                          canModifyAccount(acc) ? "cursor-pointer" : "cursor-default"
                        } ${
                          isBest
                            ? "border-violet-500/45 shadow-lg shadow-violet-950/30 hover:border-violet-400/70"
                            : "border-white/[0.08] hover:border-violet-500/35"
                        } ${!acc.enabled ? "opacity-55" : ""}`}
                      >
                        <div className="flex items-start justify-between gap-2.5">
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-2">
                              <span className="text-sm font-semibold text-white truncate">{acc.label}</span>
                              {isBest && (
                                <span className="inline-flex items-center gap-1 text-[10px] px-1.5 py-0.5 rounded bg-violet-500/20 text-violet-200 border border-violet-500/35 shrink-0">
                                  <Sparkles className="w-2.5 h-2.5" /> Best
                                </span>
                              )}
                            </div>
                            <div className="text-[11px] font-mono text-zinc-400 truncate mt-0.5">
                              {subtitleText}
                            </div>
                            {!isLocal && !isApi && (
                              <div className="flex flex-wrap items-center gap-1.5 mt-2">
                                <ProviderBadge provider={acc.provider} />
                                <HealthBadge status={acc.healthStatus} />
                                <SubscriptionBadge name={localBadgeName} tier={acc.tier} />
                              </div>
                            )}
                          </div>
                          {!isLocal && !isApi ? (
                            <QuotaRing
                              pct={acc.quota.overallRemainingPct ?? 100}
                              size={52}
                              showValue
                              title={`Общая квота аккаунта: ${Math.round(acc.quota.overallRemainingPct ?? 100)}%`}
                            />
                          ) : (
                            <ProviderBadge provider={acc.provider} />
                          )}
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5 mt-2.5">
                          {(isLocal || isApi) && (
                            <>
                              <HealthBadge status={acc.healthStatus} />
                              <SubscriptionBadge name={localBadgeName} tier={acc.tier} />
                            </>
                          )}
                          <span className="text-[10px] px-2 py-0.5 rounded bg-white/[0.04] text-zinc-400">
                            {acc.isShared ? "Общий пул" : "Личный"}
                          </span>
                          <span
                            className="text-[10px] px-2 py-0.5 rounded bg-white/[0.04] text-zinc-400"
                            title={
                              acc.quota.lastCheckedAt
                                ? `${isLocal ? "Сервер проверен" : "Квота проверена"}: ${new Date(acc.quota.lastCheckedAt).toLocaleString("ru-RU")}`
                                : isLocal
                                  ? "Сервер ещё не проверялся"
                                  : "Квота ещё не проверялась"
                            }
                          >
                            {isLocal ? "проверка" : "квота"}: {formatRelativeTime(acc.quota.lastCheckedAt)}
                          </span>
                          <span
                            className="text-[10px] px-2 py-0.5 rounded bg-white/[0.04] text-zinc-400"
                            title={
                              acc.lastUsedAt
                                ? `Последний запрос: ${new Date(acc.lastUsedAt).toLocaleString("ru-RU")}`
                                : "Аккаунт ещё не использовался"
                            }
                          >
                            запрос: {formatRelativeTime(acc.lastUsedAt)}
                          </span>
                          <span
                            className={`text-[10px] font-mono ${
                              countUsableModels(acc) === 0 && acc.models.length > 0 ? "text-rose-300" : "text-emerald-300"
                            }`}
                            title={`Реально доступно ${countUsableModels(acc)} из ${countUniqueBaseModels(acc.models)} моделей`}
                          >
                            {countUsableModels(acc)}
                            {countUsableModels(acc) !== countUniqueBaseModels(acc.models)
                              ? ` / ${countUniqueBaseModels(acc.models)}`
                              : ""}{" "}
                            мод.
                          </span>
                        </div>

                        <div className="mt-3.5">
                          {isLocal ? (
                            <AccountLocalServerView account={acc} />
                          ) : isApi ? (
                            <AccountApiBillingView billing={acc.billing || acc.quota.billing} />
                          ) : (
                            <AccountQuotaGroupsView
                              groups={acc.quota.groups}
                              fallbackOverall={acc.quota.overallRemainingPct}
                              fallbackFiveHour={acc.quota.fiveHourRemainingPct}
                              fallbackWeekly={acc.quota.weeklyRemainingPct}
                            />
                          )}
                        </div>

                        {acc.lastError && (() => {
                          const appeal = /https:\/\/forms\.gle\/[A-Za-z0-9_-]+/.exec(acc.lastError)?.[0] || null
                          const isBan = /TOS_VIOLATION|нарушение условий/i.test(acc.lastError)
                          const text = appeal ? acc.lastError.replace(appeal, "").replace(/\|\s*$/, "").trim() : acc.lastError
                          return (
                            <div
                              className={`mt-2.5 rounded-lg border px-2.5 py-1.5 text-[11px] ${
                                isBan
                                  ? "bg-rose-500/10 border-rose-500/30 text-rose-100"
                                  : "bg-rose-500/10 border-rose-500/25 text-rose-200"
                              }`}
                            >
                              <div className={isBan ? "" : "truncate"} title={acc.lastError}>
                                {text}
                              </div>
                              {appeal && (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation()
                                    const open = window.lessgravityDesktop?.openExternal
                                    if (open) open(appeal).catch(() => {})
                                    else window.open(appeal, "_blank")
                                  }}
                                  className="mt-1 inline-flex items-center gap-1 text-[11px] font-semibold text-white underline decoration-rose-300/60 hover:text-rose-100 cursor-pointer"
                                >
                                  Подать апелляцию в Google →
                                </button>
                              )}
                            </div>
                          )
                        })()}

                        {acc.proxyMode === "pool" && acc.proxyId && (
                          <div className="mt-2.5 flex items-center gap-1.5 rounded-lg border border-violet-500/25 bg-violet-500/[0.08] px-2.5 py-1 text-[10px] text-violet-200">
                            <Shield className="w-3 h-3 text-violet-400 shrink-0" />
                            <span className="truncate">
                              Лок пула:{" "}
                              <strong className="text-white font-medium">
                                {getLockedPoolLabel(acc.proxyId, subscriptions)}
                              </strong>{" "}
                              <span className="text-violet-300/75">· fallback по стране</span>
                            </span>
                          </div>
                        )}

                        {canModifyAccount(acc) && canManageProxies && acc.proxyMode !== "direct" && (acc.stickyProxyName || acc.stickyCountry) && (
                          <div className="mt-2 flex items-center justify-between gap-1.5 rounded-lg border border-cyan-500/20 bg-cyan-500/[0.06] px-2.5 py-1 text-[10px] text-cyan-200/90">
                            <div className="flex items-center gap-1.5 min-w-0">
                              <Globe className="w-3 h-3 text-cyan-400 shrink-0" />
                              <span
                                className="truncate"
                                title={`Закреплённый маршрут (sticky IP): ${acc.stickyProxyName || acc.stickyCountry}`}
                              >
                                Закреплён:{" "}
                                <strong className="text-white font-medium">
                                  {acc.stickyProxyName || `Страна ${acc.stickyCountry}`}
                                </strong>
                                {acc.stickyProxyName && acc.stickyCountry ? ` (${acc.stickyCountry})` : ""}
                              </span>
                            </div>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation()
                                handleResetSticky(acc)
                              }}
                              className="p-0.5 rounded hover:bg-white/10 text-cyan-300/80 hover:text-white shrink-0 cursor-pointer"
                              title="Сбросить прикрепление прокси и страны"
                            >
                              <X className="w-3 h-3" />
                            </button>
                          </div>
                        )}

                        <div
                          className="mt-3 pt-3 border-t border-white/[0.06] flex items-center justify-between gap-2"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <div className="flex items-center gap-1.5 min-w-0 flex-1">
                            <Shield className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
                            {canModifyAccount(acc) && canManageProxies ? (
                              <ProxyRouteSelect
                                compact
                                value={accountToProxyRouteValue(acc)}
                                proxies={proxies}
                                subscriptions={subscriptions}
                                onChange={(val) => handleBindProxy(acc, val)}
                                className="w-full rounded-lg bg-[#0b0c12] border border-white/[0.08] px-2 py-1 text-[11px] text-zinc-200 focus:outline-none"
                              />
                            ) : (
                              <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-white/[0.04] border border-white/[0.07] text-[10px] text-zinc-400 truncate">
                                {acc.proxyMode === "direct" ? "Прямой маршрут" : acc.stickyCountry || "Общий пул прокси"}
                              </span>
                            )}
                          </div>

                          {canModifyAccount(acc) ? (
                            <div className="flex items-center gap-1 shrink-0">
                              <button
                                type="button"
                                onClick={() => setEditingAccount(acc)}
                                className="p-1.5 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] text-zinc-300 cursor-pointer"
                                title="Настройки аккаунта / API"
                              >
                                <Settings2 className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                disabled={refreshingId === acc.id}
                                onClick={() => handleRefresh(acc.id)}
                                className="p-1.5 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] text-zinc-300 cursor-pointer"
                                title={
                                isLocal
                                  ? "Проверить сервер и модели"
                                  : isApi
                                    ? "Обновить баланс и модели"
                                    : "Обновить квоты и модели"
                              }
                              >
                                <RefreshCw className={`w-3.5 h-3.5 ${refreshingId === acc.id ? "animate-spin" : ""}`} />
                              </button>
                              {isAdmin && (
                                <button
                                  type="button"
                                  onClick={() => handleToggleShared(acc)}
                                  aria-pressed={Boolean(acc.isShared)}
                                  title={
                                    acc.isShared
                                      ? "Публичный доступ ВКЛ (общий для всех пользователей) — нажмите, чтобы сделать личным"
                                      : "Публичный доступ ВЫКЛ (только личный) — нажмите, чтобы открыть для всех"
                                  }
                                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-semibold cursor-pointer transition active:scale-95 ${
                                    acc.isShared
                                      ? "bg-sky-500/25 text-sky-200 border border-sky-400/55 shadow-[0_0_10px_rgba(56,189,248,0.18)]"
                                      : "bg-white/[0.03] text-zinc-500 border border-white/[0.08] hover:text-zinc-300 hover:border-white/[0.15]"
                                  }`}
                                >
                                  <span
                                    className={`w-1.5 h-1.5 rounded-full transition ${
                                      acc.isShared
                                        ? "bg-sky-400 shadow-[0_0_6px_rgba(56,189,248,0.9)]"
                                        : "bg-zinc-600"
                                    }`}
                                  />
                                  Pub
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => handleToggleEnabled(acc)}
                                aria-pressed={Boolean(acc.enabled)}
                                title={
                                  acc.enabled
                                    ? "Аккаунт ВКЛЮЧЁН — нажмите, чтобы отключить"
                                    : "Аккаунт ВЫКЛЮЧЕН — нажмите, чтобы включить"
                                }
                                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-semibold cursor-pointer transition active:scale-95 ${
                                  acc.enabled
                                    ? "bg-emerald-500/22 text-emerald-200 border border-emerald-400/50 shadow-[0_0_10px_rgba(52,211,153,0.18)]"
                                    : "bg-rose-500/12 text-rose-300/90 border border-rose-500/35 hover:bg-rose-500/20"
                                }`}
                              >
                                <span
                                  className={`w-1.5 h-1.5 rounded-full transition ${
                                    acc.enabled
                                      ? "bg-emerald-400 shadow-[0_0_6px_rgba(52,211,153,0.9)]"
                                      : "bg-rose-400/80"
                                  }`}
                                />
                                {acc.enabled ? "ON" : "OFF"}
                              </button>
                              <button
                                type="button"
                                onClick={() => handleDelete(acc.id)}
                                className="p-1.5 rounded-lg text-zinc-500 hover:text-rose-400 hover:bg-rose-500/10 cursor-pointer"
                                title="Удалить аккаунт"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          ) : (
                            <span className="px-2 py-0.5 rounded-md bg-white/[0.04] border border-white/[0.06] text-[10px] text-zinc-500 shrink-0">
                              Общий · {acc.enabled ? "ON" : "OFF"}
                            </span>
                          )}
                        </div>

                        <div className="mt-2 flex items-center justify-between text-[10px] font-mono text-zinc-500">
                          <span>
                            {acc.totalRequests} req · P{acc.priority}
                          </span>
                          <span>{formatTokens(acc.totalTokens)} tok</span>
                        </div>
                      </div>
                    )
                  })}
                </div>
              ))}
            </div>
          )
        })()
      )}

      {addModal && (
        <AddAccountModal
          client={client}
          isAdmin={isAdmin}
          proxies={canManageProxies ? proxies : []}
          initialTab={addModal.tab}
          initialProvider={addModal.provider}
          autoStartOAuth={addModal.autoStart}
          onClose={() => setAddModal(null)}
          onAdded={load}
        />
      )}

      {editingAccount && (
        <EditAccountModal
          account={editingAccount}
          client={client}
          isAdmin={isAdmin}
          canManageOwnProxies={canManageProxies}
          proxies={canManageProxies ? proxies : []}
          subscriptions={subscriptions}
          refreshing={refreshingId === editingAccount.id}
          onClose={() => setEditingAccount(null)}
          onSaved={load}
          onRefresh={handleRefresh}
          onDelete={handleDelete}
        />
      )}

      {statsOpen && (
        <QuotaStatsModal
          stats={stats}
          loading={statsLoading}
          isAdmin={isAdmin}
          refreshing={refreshingQuotas}
          onRefreshNow={handleRefreshQuotas}
          onClose={() => setStatsOpen(false)}
        />
      )}
    </div>
  )
}
