import { useEffect, useMemo, useState } from "react"
import {
  Activity,
  AlertTriangle,
  ArrowDownToLine,
  ArrowLeft,
  ArrowUpFromLine,
  Award,
  BarChart3,
  Clock,
  Coins,
  Cpu,
  Database,
  Gauge,
  Layers,
  MonitorCheck,
  Pause,
  PieChart,
  Play,
  RefreshCw,
  Shield,
  Sparkles,
  Users,
  Wallet,
  Zap,
} from "lucide-react"
import { formatLatencyMs as formatLatency } from "../utils/format"
import { BootSplash } from "./BootSplash"
import {
  formatAmountInDisplayCurrency,
  formatConvertedUsd,
  formatMoney,
  formatTokens,
  updateGlobalFxRates,
  useDisplayCurrency,
  type DisplayCurrency,
  type EngineApiClient,
} from "../api"
import { useI18n } from "../i18n"
import { toast } from "../toast"
import type { FxRatesSnapshot, SanitizedAccount } from "../types"
import {
  formatRelativeTime,
  formatTokenCount,
  type AccountsStatsResponse,
  type AccountStatsEntry,
} from "./accounts/QuotaStats"
import {
  AccountApiBillingView,
  AccountLocalServerView,
  AccountQuotaGroupsView,
  formatCurrencyBalance,
  HealthBadge,
  isApiKeyAccount,
  isLocalApiAccount,
  ProviderBadge,
  QuotaBar,
  QuotaRing,
  SubscriptionBadge,
} from "./Logo"
import {
  ProviderDonutChart,
  QuotaRadialGauge,
  RankedModelBars,
  UsageTimelineChart,
  type ChartMetric,
  type TimeSeriesBucket,
} from "./quota/QuotaCharts"

interface OverviewData {
  summary: {
    totalAccounts: number
    healthyAccounts: number
    rateLimitedAccounts: number
    forbiddenAccounts: number
    totalModels: number
    totalProxies: number
    healthyProxies: number
    pcOnline: boolean
    pendingPcApprovals: number
  }
  bestRecommendedAccount: SanitizedAccount | null
  providerStats: Record<
    string,
    {
      total: number
      healthy: number
      rateLimited: number
      forbidden: number
      avgQuotaPct: number | null
      totalTokens: number
      isApiOnly?: boolean
      balanceAmount?: number | null
      balanceCurrency?: string | null
      spentUsd?: number
      spent24hUsd?: number
      spentNative?: number
      spent24hNative?: number
      apiObservedSpentNative?: number
    }
  >
  stats24h: {
    requests: number
    successes: number
    inputTokens: number
    outputTokens: number
    cachedTokens?: number
    costUsd: number
    costUsdExact?: number
    avgLatencyMs: number
  }
  fxRates?: FxRatesSnapshot
  singbox?: { available: boolean; running: boolean; version: string | null; activeNodes: unknown[] }
  agentCore?: {
    engine: string
    activeRuns: number
    pendingQuestions: number
    queuedMessages: number
    autoCompactEnabled: boolean
    autoCompactAtPct: number
  }
}

const CURRENCIES: Array<{ code: DisplayCurrency; label: string }> = [
  { code: "USD", label: "$ USD" },
  { code: "RUB", label: "₽ RUB" },
  { code: "CNY", label: "¥ CNY" },
  { code: "EUR", label: "€ EUR" },
]

function StatCard({
  icon,
  label,
  value,
  hint,
  tone = "neutral",
}: {
  icon: React.ReactNode
  label: string
  value: string
  hint?: string
  tone?: "neutral" | "violet" | "emerald" | "cyan" | "amber" | "rose"
}) {
  const toneClass =
    tone === "rose"
      ? "text-rose-300"
      : "text-zinc-100"
  return (
    <div className="rounded-xl border border-white/[0.07] bg-white/[0.03] hover:bg-white/[0.045] px-3.5 py-3 space-y-1 transition-colors">
      <div className="flex items-center gap-1.5 text-[10px] uppercase tracking-wider text-zinc-500 font-medium">
        <span className="opacity-85">{icon}</span>
        <span className="truncate">{label}</span>
      </div>
      <div className={`text-lg font-semibold tabular-nums leading-tight ${toneClass}`}>{value}</div>
      {hint && <div className="text-[10.5px] text-zinc-500 truncate">{hint}</div>}
    </div>
  )
}

function MiniSparkline({ series }: { series: AccountStatsEntry["stats"]["series"] }) {
  const { L } = useI18n()
  if (!series || series.length === 0) {
    return <div className="h-7 flex items-center text-[10px] text-zinc-600">{L("нет активности за 7д", "no 7d activity")}</div>
  }
  const max = Math.max(1, ...series.map((p) => p.tokens))
  return (
    <div className="flex items-end gap-1 h-7">
      {series.map((p) => {
        const ratio = p.tokens / max
        return (
          <div
            key={p.day}
            title={`${p.day}: ${formatTokenCount(p.tokens)} tok · ${p.requests} ${L("запр.", "req")}${
              p.errors ? ` · ${p.errors} ${L("ошибок", "errors")}` : ""
            }`}
            className="flex-1 rounded-t-sm bg-gradient-to-t from-violet-600/75 to-cyan-400/85 min-h-[2px] transition-all duration-300"
            style={{ height: `${Math.max(8, Math.round(ratio * 100))}%` }}
          />
        )
      })}
    </div>
  )
}

export function DashboardView({
  client,
  isAdmin = false,
  targetUser,
  onBack,
  onNavigate,
}: {
  client: EngineApiClient
  isAdmin?: boolean
  targetUser?: { id: string; username: string; displayName?: string; role?: "admin" | "user" } | null
  onBack?: () => void
  onNavigate: (tab: "accounts" | "proxies" | "workspace" | "gateway") => void
}) {
  const { L } = useI18n()
  const [overview, setOverview] = useState<OverviewData | null>(null)
  const [stats, setStats] = useState<AccountsStatsResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [refreshingAll, setRefreshingAll] = useState(false)

  const { currency, setCurrency } = useDisplayCurrency()
  const [period, setPeriod] = useState<"24h" | "7d" | "14d" | "all">("24h")
  const [chartMetric, setChartMetric] = useState<ChartMetric>("tokens")
  const [donutMetric, setDonutMetric] = useState<"tokens" | "cost" | "requests">("tokens")
  const [accountFilter, setAccountFilter] = useState<"all" | "subscriptions" | "api">("all")
  const [accountSort, setAccountSort] = useState<"quota" | "tokens" | "cost" | "name">("quota")

  function handleChangeCurrency(next: DisplayCurrency) {
    setCurrency(next)
    client.patch("/api/user/preferences", { displayCurrency: next }).catch(() => {})
  }

  async function load() {
    setLoading(true)
    try {
      const qs = targetUser?.id ? `?userId=${encodeURIComponent(targetUser.id)}` : ""
      const [ov, st] = await Promise.all([
        client.get<OverviewData>(`/api/dashboard/overview${qs}`),
        client.get<AccountsStatsResponse>(`/api/accounts/stats${qs}`),
      ])
      setLoadError(null)
      setOverview(ov)
      setStats(st)
      if (st?.fxRates?.rates) updateGlobalFxRates(st.fxRates.rates)
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : String(err))
      throw err
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    load().catch(() => {})
    const timer = setInterval(() => {
      load().catch(() => {})
    }, 15_000)
    const unsubscribe = client.subscribeEvents((event) => {
      if (event.type === "account.updated" || event.type === "request.logged") {
        load().catch(() => {})
      }
    })
    return () => {
      clearInterval(timer)
      unsubscribe()
    }
  }, [client, targetUser?.id])

  async function handleRefreshAllQuotas() {
    setRefreshingAll(true)
    const tid = toast.loading(L("Обновление квот и балансов...", "Refreshing quotas and balances..."))
    try {
      await client.post("/api/accounts/refresh-all")
      await load()
      toast.success(L("Квоты и балансы обновлены", "Quotas and balances updated"), { id: tid })
    } catch (err) {
      toast.error(err, { id: tid })
    } finally {
      setRefreshingAll(false)
    }
  }

  async function handleToggleAutoRefresh(enabled: boolean) {
    try {
      await client.patch("/api/admin/settings", { autoQuotaRefreshEnabled: enabled })
      await load()
      toast.info(
        enabled
          ? L("Автообновление квот включено", "Quota auto-refresh enabled")
          : L("Автообновление квот выключено", "Quota auto-refresh disabled")
      )
    } catch (err) {
      toast.error(err, L("Не удалось обновить настройку", "Failed to update setting"))
    }
  }

  async function handleChangeInterval(seconds: number) {
    try {
      await client.patch("/api/admin/settings", { quotaPollIntervalSec: seconds })
      await load()
    } catch (err) {
      toast.error(err, L("Не удалось изменить интервал", "Failed to change interval"))
    }
  }

  const fxRates = stats?.fxRates?.rates || overview?.fxRates?.rates || null

  const timelineBuckets = useMemo<TimeSeriesBucket[]>(() => {
    if (period === "24h") {
      return (stats?.hourly24h || []).map((b) => ({ ...b, key: b.hour }))
    }
    if (period === "all") {
      return (stats?.allTimeSeries || []).map((b) => ({ ...b, key: b.day }))
    }
    const daily = (stats?.daily14d || []).map((b) => ({ ...b, key: b.day }))
    return period === "7d" ? daily.slice(-7) : daily
  }, [stats, period])

  const periodTotals = useMemo(() => {
    if (period === "24h") {
      const inTok = stats?.totals.inputTokens24h ?? overview?.stats24h.inputTokens ?? 0
      const outTok = stats?.totals.outputTokens24h ?? overview?.stats24h.outputTokens ?? 0
      const cached = stats?.totals.cachedTokens24h ?? overview?.stats24h.cachedTokens ?? 0
      const tokens = stats?.totals.tokens24h ?? inTok + outTok
      const requests = stats?.totals.requests24h ?? overview?.stats24h.requests ?? 0
      const errors = stats?.totals.errors24h ?? 0
      const costUsd = stats?.totals.costUsd24h ?? overview?.stats24h.costUsdExact ?? overview?.stats24h.costUsd ?? 0
      const avgLatencyMs = stats?.totals.avgLatencyMs24h ?? overview?.stats24h.avgLatencyMs ?? 0
      return { inTok, outTok, cached, tokens, requests, errors, costUsd, avgLatencyMs }
    }
    if (period === "all" && typeof stats?.totals.requestsAll === "number") {
      const inTok = stats.totals.inputTokensAll ?? 0
      const outTok = stats.totals.outputTokensAll ?? 0
      const cached = stats.totals.cachedTokensAll ?? 0
      const tokens = stats.totals.tokensAll ?? inTok + outTok
      const requests = stats.totals.requestsAll ?? 0
      const errors = stats.totals.errorsAll ?? 0
      const costUsd = stats.totals.costUsdAll ?? 0
      const avgLatencyMs = stats.totals.avgLatencyMsAll ?? 0
      return { inTok, outTok, cached, tokens, requests, errors, costUsd, avgLatencyMs }
    }
    let inTok = 0
    let outTok = 0
    let cached = 0
    let requests = 0
    let errors = 0
    let costUsd = 0
    let latWeighted = 0
    let latReqs = 0
    for (const b of timelineBuckets) {
      inTok += b.inputTokens
      outTok += b.outputTokens
      cached += b.cachedTokens
      requests += b.requests
      errors += b.errors
      costUsd += b.costUsd
      if (b.requests > 0 && b.avgLatencyMs > 0) {
        latWeighted += b.avgLatencyMs * b.requests
        latReqs += b.requests
      }
    }
    return {
      inTok,
      outTok,
      cached,
      tokens: inTok + outTok,
      requests,
      errors,
      costUsd,
      avgLatencyMs: latReqs > 0 ? Math.round(latWeighted / latReqs) : 0,
    }
  }, [period, stats, overview, timelineBuckets])

  // Aggregate live API balances grouped by native currency (e.g. CNY, USD, EUR)
  const liveBalancesByCurrency = useMemo(() => {
    const map = new Map<string, number>()
    for (const acc of stats?.accounts || []) {
      if (!isApiKeyAccount(acc) || isLocalApiAccount(acc)) continue
      if (typeof acc.billing?.balanceAmount === "number" && Number.isFinite(acc.billing.balanceAmount)) {
        const cur = (acc.billing.balanceCurrency || "USD").toUpperCase() === "RMB"
          ? "CNY"
          : (acc.billing.balanceCurrency || "USD").toUpperCase()
        map.set(cur, (map.get(cur) || 0) + acc.billing.balanceAmount)
      }
    }
    return Array.from(map.entries()).map(([cur, amount]) => ({ cur, amount }))
  }, [stats])

  const filteredAccounts = useMemo(() => {
    const list = (stats?.accounts || []).filter((acc) => {
      const api = isApiKeyAccount(acc)
      if (accountFilter === "api") return api
      if (accountFilter === "subscriptions") return !api
      return true
    })
    return [...list].sort((a, b) => {
      if (accountSort === "name") return a.label.localeCompare(b.label)
      if (accountSort === "tokens") {
        const aTok = period === "all" ? (a.stats.tokensAll ?? a.stats.totalTokens) : a.stats.tokens24h
        const bTok = period === "all" ? (b.stats.tokensAll ?? b.stats.totalTokens) : b.stats.tokens24h
        return bTok - aTok
      }
      if (accountSort === "cost") {
        const aCost = period === "all" ? (a.stats.costUsdAll ?? a.stats.costUsd7d) : a.stats.costUsd7d
        const bCost = period === "all" ? (b.stats.costUsdAll ?? b.stats.costUsd7d) : b.stats.costUsd7d
        return bCost - aCost
      }
      return a.quota.overallRemainingPct - b.quota.overallRemainingPct
    })
  }, [stats, accountFilter, accountSort, period])

  if (loading && !overview) {
    return (
      <BootSplash
        variant="panel"
        title={L("Квоты и аналитика", "Quotas & Analytics")}
        subtitle={L("Загрузка телеметрии квот...", "Loading quota telemetry...")}
        className={targetUser ? "min-h-[320px]" : "h-full"}
      />
    )
  }

  if (!overview) {
    return (
      <div className={targetUser ? "py-10 flex items-center justify-center p-6" : "h-full flex items-center justify-center p-6"}>
        <div className="max-w-md w-full rounded-2xl border border-white/[0.08] bg-[#101016] p-5 space-y-3 text-center">
          <div className="inline-flex items-center justify-center w-9 h-9 rounded-xl bg-white/[0.05] border border-white/[0.08] mx-auto">
            <AlertTriangle className="w-4 h-4 text-zinc-300" />
          </div>
          <div className="text-sm font-semibold text-white">
            {L("Не удалось загрузить телеметрию квот", "Failed to load quota telemetry")}
          </div>
          {loadError && (
            <div className="text-xs font-mono text-zinc-400 break-words">{loadError}</div>
          )}
          <button
            type="button"
            onClick={() => {
              load().catch(() => {})
            }}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-white/[0.08] hover:bg-white/[0.14] border border-white/[0.1] text-xs font-medium text-white transition cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            {L("Повторить", "Retry")}
          </button>
        </div>
      </div>
    )
  }

  const autoEnabled = stats?.settings.autoQuotaRefreshEnabled ?? true
  const intervalSec = stats?.settings.quotaPollIntervalSec ?? 300
  const cacheShare =
    periodTotals.inTok > 0 ? Math.round((periodTotals.cached / periodTotals.inTok) * 100) : 0
  const successRate =
    periodTotals.requests > 0
      ? Math.max(0, Math.round(((periodTotals.requests - periodTotals.errors) / periodTotals.requests) * 100))
      : 100
  const avgQuota = Math.round(stats?.totals.avgRemainingPct ?? 100)
  const costSources =
    period === "all"
      ? stats?.costSourceBreakdownAll || stats?.costSourceBreakdown24h || {}
      : stats?.costSourceBreakdown24h || {}
  const apiPricedReqs = (costSources.api_response || 0) + (costSources.api_catalog || 0)
  const subReqs = costSources.subscription || 0
  const estReqs = costSources.estimated || 0
  const periodShortLabel =
    period === "24h"
      ? L("24ч", "24h")
      : period === "7d"
        ? L("7д", "7d")
        : period === "14d"
          ? L("14д", "14d")
          : L("всё время", "all time")
  const firstLogLabel = stats?.totals.firstLogAt
    ? new Date(stats.totals.firstLogAt).toLocaleDateString()
    : null
  const fxLabel =
    currency === "USD"
      ? L("Базовая валюта USD", "Base currency USD")
      : `${L("Курс", "Rate")}: 1 USD ≈ ${Number(fxRates?.[currency] || 1).toFixed(2)} ${currency}${
          stats?.fxRates?.source === "live_api" ? L(" (живой курс)", " (live rate)") : ""
        }`

  return (
    <div className={targetUser ? "space-y-5 lg-fade-in" : "h-full overflow-y-auto p-3.5 sm:p-6 space-y-4 sm:space-y-5 lg-fade-in"}>
      {/* Header Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          {onBack && (
            <button
              type="button"
              onClick={onBack}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.09] text-xs font-medium text-zinc-200 cursor-pointer shrink-0 transition"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>{L("К пользователям", "Back to users")}</span>
            </button>
          )}
          <span className="inline-flex items-center justify-center w-10 h-10 rounded-2xl bg-gradient-to-br from-violet-500/20 to-cyan-500/15 border border-violet-500/30 shrink-0">
            <Gauge className="w-5 h-5 text-violet-300" />
          </span>
          <div className="min-w-0">
            <h1 className="text-lg font-bold text-white tracking-tight truncate">
              {targetUser
                ? `${L("Обзор квот", "Quotas Overview")} · ${
                    targetUser.displayName && targetUser.displayName !== targetUser.username
                      ? `${targetUser.displayName} (@${targetUser.username})`
                      : `@${targetUser.username}`
                  }`
                : L("Квоты, балансы и телеметрия", "Quotas, Balances & Telemetry")}
            </h1>
            <p className="text-[11px] text-zinc-500 mt-0.5 truncate">
              {L("Обновлено", "Updated")} {formatRelativeTime(stats?.freshness.lastQuotaCheckAt || stats?.generatedAt)}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {/* Display Currency Switcher */}
          <div
            className="inline-flex items-center rounded-xl border border-white/[0.09] bg-[#0d0e17] p-0.5"
            title={fxLabel}
          >
            {CURRENCIES.map((c) => (
              <button
                key={c.code}
                type="button"
                onClick={() => handleChangeCurrency(c.code)}
                className={`px-2 py-1 rounded-lg text-[11px] font-mono font-medium cursor-pointer transition ${
                  currency === c.code
                    ? "bg-violet-600/35 text-white border border-violet-500/40"
                    : "text-zinc-400 hover:text-zinc-200 border border-transparent"
                }`}
              >
                {c.label}
              </button>
            ))}
          </div>

          {isAdmin && !targetUser && (
            <>
              <button
                type="button"
                onClick={() => handleToggleAutoRefresh(!autoEnabled)}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border text-[11px] cursor-pointer transition ${
                  autoEnabled
                    ? "bg-emerald-500/15 border-emerald-500/30 text-emerald-200 hover:bg-emerald-500/25"
                    : "bg-white/[0.04] border-white/[0.08] text-zinc-400 hover:bg-white/[0.08]"
                }`}
                title={L("Фоновое автообновление квот", "Background quota auto-refresh")}
              >
                {autoEnabled ? <Pause className="w-3 h-3" /> : <Play className="w-3 h-3" />}
                {L("Авто", "Auto")}
              </button>

              <select
                value={intervalSec}
                onChange={(e) => handleChangeInterval(Number(e.target.value))}
                className="px-2 py-1.5 rounded-xl bg-[#0d0e17] border border-white/[0.09] text-[11px] text-zinc-300 cursor-pointer"
                title={L("Интервал обновления квот", "Quota refresh interval")}
              >
                <option value={60}>{L("1 мин", "1m")}</option>
                <option value={120}>{L("2 мин", "2m")}</option>
                <option value={300}>{L("5 мин", "5m")}</option>
                <option value={600}>{L("10 мин", "10m")}</option>
                <option value={1800}>{L("30 мин", "30m")}</option>
              </select>
            </>
          )}

          <button
            type="button"
            disabled={refreshingAll}
            onClick={handleRefreshAllQuotas}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-violet-600/25 hover:bg-violet-600/35 disabled:opacity-45 border border-violet-500/35 text-xs font-medium text-violet-100 transition cursor-pointer lg-btn-press"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshingAll ? "animate-spin" : ""}`} />
            {L("Обновить", "Refresh")}
          </button>

          <button
            type="button"
            onClick={() => onNavigate("workspace")}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white/[0.06] hover:bg-white/[0.1] border border-white/[0.09] text-xs font-medium text-zinc-100 transition cursor-pointer lg-btn-press"
          >
            <Zap className="w-3.5 h-3.5 text-cyan-400" />
            {L("В чат", "Open chat")}
          </button>
        </div>
      </div>

      {/* Hero Analytics Card (SessionResourcesModal signature style) */}
      <div className="rounded-2xl border border-white/[0.09] bg-gradient-to-br from-white/[0.06] via-[#141418]/90 to-white/[0.02] p-4 sm:p-5 shadow-xl shadow-black/30 lg-fade-up">
        <div className="flex flex-col lg:flex-row lg:items-center gap-5">
          {/* Left: Radial Quota Pool Gauge */}
          <div className="flex items-center gap-4 lg:pr-5 lg:border-r border-white/[0.08]">
            <QuotaRadialGauge
              pct={avgQuota}
              label={L("Пул квот", "Quota pool")}
              sublabel={
                (stats?.totals.subscriptionAccounts ?? 0) > 0
                  ? `${stats?.totals.subscriptionAccounts} ${L("подписок", "subs")}`
                  : `${overview.summary.totalAccounts} ${L("акк.", "accts")}`
              }
            />
            <div className="space-y-1.5 text-xs">
              <div className="text-[10px] uppercase tracking-wider text-zinc-400">{L("Состояние пула", "Pool status")}</div>
              <div className="flex items-center gap-2">
                <span className="w-2 h-2 rounded-full bg-emerald-400" />
                <span className="text-zinc-200 tabular-nums">
                  <strong className="text-white">{overview.summary.healthyAccounts}</strong> /{" "}
                  {overview.summary.totalAccounts} {L("активны", "healthy")}
                </span>
              </div>
              <div className="flex items-center gap-2 text-[11px]">
                <span className="text-amber-300 tabular-nums">
                  {overview.summary.rateLimitedAccounts} {L("в 429", "in 429")}
                </span>
                <span className="text-zinc-600">·</span>
                <span className="text-rose-300 tabular-nums">
                  {overview.summary.forbiddenAccounts} {L("в 403", "in 403")}
                </span>
              </div>
              {(stats?.totals.critical ?? 0) > 0 && (
                <div className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-rose-500/15 border border-rose-500/30 text-[10px] text-rose-200">
                  <AlertTriangle className="w-3 h-3" /> {stats?.totals.critical} {L("критичных (≤10%)", "critical (≤10%)")}
                </div>
              )}
            </div>
          </div>

          {/* Center: Token Consumption Hero + 3 sub-tiles (matches SessionResourcesModal!) */}
          <div className="flex-1 min-w-0 space-y-3">
            <div className="flex items-end justify-between gap-4 flex-wrap">
              <div>
                <div className="text-[10px] uppercase tracking-wider text-zinc-400 flex items-center gap-1.5">
                  <Sparkles className="w-3 h-3 text-violet-300" />
                  {L("Токены", "Tokens")} (
                  {period === "24h"
                    ? L("за 24 часа", "last 24h")
                    : period === "7d"
                      ? L("за 7 дней", "last 7d")
                      : period === "14d"
                        ? L("за 14 дней", "last 14d")
                        : firstLogLabel
                          ? `${L("за всё время · с", "all time · since")} ${firstLogLabel}`
                          : L("за всё время", "all time")}
                  )
                </div>
                <div className="mt-1 text-3xl font-bold text-white tabular-nums leading-none">
                  {formatTokenCount(periodTotals.tokens)}
                </div>
                <div className="mt-1 text-[11px] text-zinc-400 tabular-nums">
                  {periodTotals.requests} {L("запросов", "requests")} · {successRate}% {L("успешных", "ok")}
                  {periodTotals.cached > 0 ? ` · ${L("кэш", "cache")} ${cacheShare}%` : ""}
                </div>
              </div>

              {/* Right Cost Summary */}
              <div className="text-left sm:text-right">
                <div className="text-[10px] uppercase tracking-wider text-zinc-400 flex items-center gap-1.5 sm:justify-end">
                  <Coins className="w-3 h-3 text-emerald-300" />
                  {L("Расход API", "API Spend")} ({currency})
                </div>
                <div className="mt-1 text-3xl font-bold text-white tabular-nums leading-none">
                  {formatConvertedUsd(periodTotals.costUsd, currency, fxRates)}
                </div>
                <div className="mt-1 text-[10.5px] text-zinc-400 flex flex-wrap items-center sm:justify-end gap-1.5">
                  {period === "24h" && (stats?.totals.costUsd7d ?? 0) > 0 && (
                    <span className="tabular-nums">
                      {L("7д", "7d")}: {formatConvertedUsd(stats?.totals.costUsd7d, currency, fxRates)}
                    </span>
                  )}
                  {period !== "all" && (stats?.totals.costUsdAll ?? 0) > 0 && (
                    <span className="tabular-nums">
                      {L("всего", "all time")}: {formatConvertedUsd(stats?.totals.costUsdAll, currency, fxRates)}
                    </span>
                  )}
                </div>
              </div>
            </div>

            {/* In / Out / Cache / Live API Balances */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              <div className="rounded-xl bg-black/25 border border-white/[0.06] px-3 py-2">
                <div className="text-[9.5px] uppercase tracking-wider text-zinc-500 flex items-center gap-1">
                  <ArrowDownToLine className="w-2.5 h-2.5 text-violet-300" /> {L("Вход", "Input")}
                </div>
                <div className="text-sm font-semibold text-zinc-100 tabular-nums mt-0.5">
                  {formatTokenCount(periodTotals.inTok)}
                </div>
              </div>
              <div className="rounded-xl bg-black/25 border border-white/[0.06] px-3 py-2">
                <div className="text-[9.5px] uppercase tracking-wider text-zinc-500 flex items-center gap-1">
                  <ArrowUpFromLine className="w-2.5 h-2.5 text-indigo-300" /> {L("Выход", "Output")}
                </div>
                <div className="text-sm font-semibold text-zinc-100 tabular-nums mt-0.5">
                  {formatTokenCount(periodTotals.outTok)}
                </div>
              </div>
              <div className="rounded-xl bg-black/25 border border-white/[0.06] px-3 py-2">
                <div className="text-[9.5px] uppercase tracking-wider text-zinc-500 flex items-center gap-1">
                  <Database className="w-2.5 h-2.5 text-cyan-300" /> {L("Из кэша", "Cached")}
                </div>
                <div className="text-sm font-semibold text-cyan-200 tabular-nums mt-0.5">
                  {formatTokenCount(periodTotals.cached)}
                  {cacheShare > 0 && (
                    <span className="text-[10px] text-cyan-400/80 ml-1">({cacheShare}%)</span>
                  )}
                </div>
              </div>
              <div className="rounded-xl bg-black/25 border border-white/[0.06] px-3 py-2">
                <div className="text-[9.5px] uppercase tracking-wider text-zinc-500 flex items-center gap-1">
                  <Wallet className="w-2.5 h-2.5 text-emerald-300" /> {L("Балансы API", "API Balances")}
                </div>
                <div
                  className="text-xs font-mono font-semibold text-zinc-100 tabular-nums mt-1 truncate"
                  title={
                    liveBalancesByCurrency.length > 0
                      ? liveBalancesByCurrency.map((b) => formatCurrencyBalance(b.amount, b.cur)).join(" · ")
                      : undefined
                  }
                >
                  {liveBalancesByCurrency.length > 0
                    ? liveBalancesByCurrency
                        .map((b) => formatAmountInDisplayCurrency(b.amount, b.cur))
                        .join(" · ")
                    : "—"}
                </div>
              </div>
            </div>

            {/* Pricing Accuracy Transparency Bar */}
            {(apiPricedReqs > 0 || subReqs > 0 || estReqs > 0) && (
              <div className="flex flex-wrap items-center gap-2 text-[10px] text-zinc-400 pt-0.5">
                <span className="text-zinc-500">
                  {period === "all"
                    ? L("Источник тарифов (всё время):", "Pricing source (all time):")
                    : L("Источник тарифов (24ч):", "Pricing source (24h):")}
                </span>
                {apiPricedReqs > 0 && (
                  <span className="px-2 py-0.5 rounded-full bg-emerald-500/12 border border-emerald-500/25 text-emerald-300 tabular-nums">
                    {L("API-данные", "API-reported")}: {apiPricedReqs}
                  </span>
                )}
                {subReqs > 0 && (
                  <span className="px-2 py-0.5 rounded-full bg-violet-500/12 border border-violet-500/25 text-violet-300 tabular-nums">
                    {L("Подписка (расчёт по тарифу)", "Subscription (list rate)")}: {subReqs}
                  </span>
                )}
                {estReqs > 0 && (
                  <span className="px-2 py-0.5 rounded-full bg-white/[0.05] border border-white/[0.08] text-zinc-300 tabular-nums">
                    {L("Справочник", "Estimated")}: {estReqs}
                  </span>
                )}
                <span className="ml-auto text-zinc-500 font-mono">{fxLabel}</span>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* 6-Card KPI Grid */}
      <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-6 gap-2.5">
        <StatCard
          icon={<Users className="w-3.5 h-3.5" />}
          label={L("Аккаунты", "Accounts")}
          value={`${overview.summary.healthyAccounts}/${overview.summary.totalAccounts}`}
          hint={`${stats?.totals.subscriptionAccounts ?? 0} ${L("подп.", "subs")} · ${stats?.totals.apiAccounts ?? 0} API`}
          tone="violet"
        />
        <StatCard
          icon={<Zap className="w-3.5 h-3.5" />}
          label={`${L("Запросы", "Requests")} (${periodShortLabel})`}
          value={formatTokenCount(periodTotals.requests)}
          hint={`${successRate}% OK · ${periodTotals.errors} ${L("ош.", "err")}`}
          tone="cyan"
        />
        <StatCard
          icon={<Clock className="w-3.5 h-3.5" />}
          label={L("Ср. задержка", "Avg latency")}
          value={formatLatency(periodTotals.avgLatencyMs)}
          hint={
            period === "all"
              ? `${L("всего", "all time")}: ${formatTokenCount(stats?.totals.requestsAll ?? periodTotals.requests)} ${L("запр.", "req")}`
              : `${L("7д", "7d")}: ${formatTokenCount(stats?.totals.requests7d ?? 0)} ${L("запр.", "req")}`
          }
          tone="amber"
        />
        <StatCard
          icon={<Layers className="w-3.5 h-3.5" />}
          label={L("Модели шлюза", "Gateway models")}
          value={String(overview.summary.totalModels)}
          hint="OpenAI · Anthropic · Gemini"
        />
        <StatCard
          icon={<AlertTriangle className="w-3.5 h-3.5" />}
          label={L("Риск квот", "Quota risk")}
          value={String(stats?.totals.critical ?? 0)}
          hint={`${L("низких (≤30%)", "low (≤30%)")}: ${stats?.totals.low ?? 0}`}
          tone={(stats?.totals.critical ?? 0) > 0 ? "rose" : (stats?.totals.low ?? 0) > 0 ? "amber" : "emerald"}
        />
        <StatCard
          icon={<Shield className="w-3.5 h-3.5" />}
          label={isAdmin ? L("Прокси и ПК", "Proxies & PC") : L("Рабочая среда", "Workspace")}
          value={
            isAdmin
              ? `${overview.summary.healthyProxies}/${overview.summary.totalProxies}`
              : overview.summary.pcOnline
                ? "PC Online"
                : "Sandbox"
          }
          hint={
            isAdmin
              ? `${L("ПК Bridge", "PC Bridge")}: ${overview.summary.pcOnline ? "Online" : "Offline"}`
              : L("Готово к работе", "Ready")
          }
          tone={overview.summary.pcOnline ? "emerald" : "neutral"}
        />
      </div>

      {/* Charts Row: Timeline Chart (2 cols) + Provider Donut (1 col) */}
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-4">
        {/* Interactive Timeline Chart */}
        <div className="xl:col-span-2 rounded-2xl border border-white/[0.08] bg-[#11121c]/92 p-4 sm:p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <BarChart3 className="w-4 h-4 text-violet-400" />
              <div>
                <h2 className="text-sm font-semibold text-white">{L("Динамика потребления", "Usage timeline")}</h2>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {/* Period Tabs */}
              <div className="inline-flex rounded-lg border border-white/[0.08] bg-[#0a0b13] p-0.5 text-[11px]">
                {(
                  [
                    ["24h", L("24ч", "24h")],
                    ["7d", L("7д", "7d")],
                    ["14d", L("14д", "14d")],
                    ["all", L("Всё время", "All time")],
                  ] as const
                ).map(([p, label]) => (
                  <button
                    key={p}
                    type="button"
                    onClick={() => setPeriod(p)}
                    className={`px-2 py-0.5 rounded-md cursor-pointer transition ${
                      period === p ? "bg-violet-600/35 text-white font-medium" : "text-zinc-400 hover:text-zinc-200"
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>

              {/* Metric Tabs */}
              <div className="inline-flex rounded-lg border border-white/[0.08] bg-[#0a0b13] p-0.5 text-[11px]">
                {(
                  [
                    ["tokens", L("Токены", "Tokens")],
                    ["requests", L("Запросы", "Requests")],
                    ["cost", L("Расход", "Spend")],
                    ["latency", L("Задержка", "Latency")],
                  ] as const
                ).map(([m, label]) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setChartMetric(m)}
                    className={`px-2 py-0.5 rounded-md cursor-pointer transition ${
                      chartMetric === m
                        ? "bg-white/[0.12] text-white font-medium"
                        : "text-zinc-400 hover:text-zinc-200"
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <UsageTimelineChart
            buckets={timelineBuckets}
            metric={chartMetric}
            currency={currency}
            fxRates={fxRates}
          />
        </div>

        {/* Provider Share Donut */}
        <div className="rounded-2xl border border-white/[0.08] bg-[#11121c]/92 p-4 sm:p-5 flex flex-col justify-between gap-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <PieChart className="w-4 h-4 text-cyan-400" />
              <div>
                <h2 className="text-sm font-semibold text-white">
                  {period === "all"
                    ? L("Доли провайдеров (всё время)", "Provider share (all time)")
                    : period === "24h"
                      ? L("Доли провайдеров (24ч)", "Provider share (24h)")
                      : L("Доли провайдеров (7д)", "Provider share (7d)")}
                </h2>
              </div>
            </div>
            <div className="inline-flex rounded-lg border border-white/[0.08] bg-[#0a0b13] p-0.5 text-[10.5px]">
              {(
                [
                  ["tokens", L("Токены", "Tokens")],
                  ["cost", L("Расход", "Spend")],
                  ["requests", L("Запр.", "Reqs")],
                ] as const
              ).map(([m, label]) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setDonutMetric(m)}
                  className={`px-2 py-0.5 rounded-md cursor-pointer transition ${
                    donutMetric === m
                      ? "bg-white/[0.12] text-white font-medium"
                      : "text-zinc-400 hover:text-zinc-200"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <ProviderDonutChart
            providers={stats?.byProvider || []}
            metric={donutMetric}
            period={period}
            currency={currency}
            fxRates={fxRates}
          />

          {/* Compact Recommended Best Account Strip */}
          {overview.bestRecommendedAccount && (
            <div className="rounded-xl border border-white/[0.08] bg-white/[0.03] px-3 py-2.5 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <Award className="w-4 h-4 text-zinc-300 shrink-0" />
                <div className="min-w-0">
                  <div className="text-[10px] uppercase tracking-wider text-zinc-400">
                    {L("Лучший аккаунт сейчас", "Best account right now")}
                  </div>
                  <div className="text-xs font-semibold text-white truncate">
                    {overview.bestRecommendedAccount.label}
                  </div>
                </div>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <ProviderBadge provider={overview.bestRecommendedAccount.provider} />
                {!isApiKeyAccount(overview.bestRecommendedAccount) && (
                  <QuotaRing pct={overview.bestRecommendedAccount.quota.overallRemainingPct} size={22} />
                )}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Top Models & Providers Matrix */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="rounded-2xl border border-white/[0.08] bg-[#11121c]/92 p-4 sm:p-5 space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Activity className="w-4 h-4 text-violet-400" />
              <div>
                <h2 className="text-sm font-semibold text-white">
                  {period === "all"
                    ? L("Топ моделей (всё время)", "Top models (all time)")
                    : L("Топ моделей (14 дней)", "Top models (14d)")}
                </h2>
              </div>
            </div>
            <button
              type="button"
              onClick={() => onNavigate("gateway")}
              className="text-[11px] text-violet-300 hover:text-violet-200 cursor-pointer"
            >
              {L("Оркестраторы →", "Orchestrators →")}
            </button>
          </div>
          <RankedModelBars
            models={period === "all" ? stats?.byModelAll || [] : stats?.byModel || []}
            currency={currency}
            fxRates={fxRates}
            emptyLabel={
              period === "all"
                ? L("Нет вызовов моделей за всё время", "No model calls recorded yet")
                : undefined
            }
          />
        </div>

        <div className="rounded-2xl border border-white/[0.08] bg-[#11121c]/92 p-4 sm:p-5 space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Layers className="w-4 h-4 text-zinc-300" />
              <div>
                <h2 className="text-sm font-semibold text-white">{L("Матрица провайдеров", "Provider matrix")}</h2>
              </div>
            </div>
            <button
              type="button"
              onClick={() => onNavigate("accounts")}
              className="text-[11px] text-violet-300 hover:text-violet-200 cursor-pointer"
            >
              {L("Управлять аккаунтами →", "Manage accounts →")}
            </button>
          </div>

          {Object.keys(overview.providerStats).length === 0 ? (
            <div className="py-10 text-center space-y-2.5">
              <div className="text-xs text-zinc-500">
                {L("Нет подключённых аккаунтов или API-ключей.", "No connected accounts or API keys yet.")}
              </div>
              <button
                type="button"
                onClick={() => onNavigate("accounts")}
                className="px-3.5 py-2 rounded-xl bg-violet-600 hover:bg-violet-500 text-xs font-semibold text-white cursor-pointer"
              >
                {L("Подключить аккаунт", "Connect account")}
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 max-h-[300px] overflow-y-auto pr-1">
              {Object.entries(overview.providerStats).map(([provider, st]) => {
                const providerAccs = (stats?.accounts || []).filter((a) => a.provider === provider)
                const isProviderAllLocal = providerAccs.length > 0 && providerAccs.every((a) => isLocalApiAccount(a))
                const cur = (st.balanceCurrency || "USD").toUpperCase() === "RMB"
                  ? "CNY"
                  : (st.balanceCurrency || "USD").toUpperCase()
                const nativeSpent =
                  (st.apiObservedSpentNative ?? 0) > 0
                    ? st.apiObservedSpentNative!
                    : st.spentNative ?? st.spentUsd ?? 0
                return (
                  <div
                    key={provider}
                    className="rounded-xl border border-white/[0.07] bg-black/25 p-3 space-y-2"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <ProviderBadge provider={provider} />
                      <span className="text-[11px] text-zinc-400 tabular-nums">
                        <strong className="text-zinc-100">{st.healthy}</strong>/{st.total} OK
                      </span>
                    </div>
                    {isProviderAllLocal ? (
                      <div className="flex items-center justify-between rounded-lg bg-white/[0.03] border border-white/[0.06] px-2.5 py-1.5 text-[11px]">
                        <span className="text-zinc-400">{L("Локальный API", "Local API")}</span>
                        <span className="font-mono font-semibold text-zinc-200">{L("Бесплатно · ∞", "Free · ∞")}</span>
                      </div>
                    ) : st.isApiOnly ? (
                      <div className="flex items-center justify-between rounded-lg bg-white/[0.03] border border-white/[0.05] px-2.5 py-1.5 text-[11px]">
                        <span className="text-zinc-400">
                          {typeof st.balanceAmount === "number" ? L("Баланс", "Balance") : "API PAYG"}
                        </span>
                        <span
                          className="font-mono font-semibold text-zinc-100"
                          title={
                            typeof st.balanceAmount === "number"
                              ? `${L("Оригинал", "Native")}: ${formatCurrencyBalance(st.balanceAmount, cur)}`
                              : undefined
                          }
                        >
                          {typeof st.balanceAmount === "number"
                            ? formatAmountInDisplayCurrency(st.balanceAmount, cur)
                            : formatAmountInDisplayCurrency(nativeSpent, cur)}
                        </span>
                      </div>
                    ) : (
                      <QuotaBar label={L("Средняя квота", "Avg quota")} pct={st.avgQuotaPct ?? 100} />
                    )}
                    <div className="flex items-center justify-between text-[10.5px] text-zinc-500 tabular-nums">
                      <span className="truncate">
                        {st.isApiOnly && !isProviderAllLocal
                          ? `${L("Расход", "Spend")}: ${formatAmountInDisplayCurrency(nativeSpent, cur)} · ${formatTokens(st.totalTokens)}`
                          : `${L("Токенов", "Tokens")}: ${formatTokens(st.totalTokens)}`}
                      </span>
                      <span className="shrink-0">
                        {st.rateLimited > 0 && <span className="text-amber-300 mr-1">{st.rateLimited}×429</span>}
                        {st.forbidden > 0 && <span className="text-rose-300">{st.forbidden}×403</span>}
                      </span>
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </div>
      </div>

      {/* Per-Account Detailed Quota & Billing Grid */}
      <div className="rounded-2xl border border-white/[0.08] bg-[#11121c]/92 p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-white">{L("Детализация по аккаунтам", "Per-account breakdown")}</h2>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <div className="inline-flex rounded-lg border border-white/[0.08] bg-[#0a0b13] p-0.5 text-[11px]">
              {(
                [
                  ["all", L("Все", "All")],
                  ["subscriptions", L("Подписки", "Subscriptions")],
                  ["api", L("API-ключи", "API keys")],
                ] as const
              ).map(([f, label]) => (
                <button
                  key={f}
                  type="button"
                  onClick={() => setAccountFilter(f)}
                  className={`px-2 py-0.5 rounded-md cursor-pointer transition ${
                    accountFilter === f
                      ? "bg-violet-600/35 text-white font-medium"
                      : "text-zinc-400 hover:text-zinc-200"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
            <select
              value={accountSort}
              onChange={(e) => setAccountSort(e.target.value as typeof accountSort)}
              className="px-2.5 py-1 rounded-lg bg-[#0a0b13] border border-white/[0.08] text-[11px] text-zinc-300 cursor-pointer"
            >
              <option value="quota">{L("Сначала с низкой квотой", "Lowest quota first")}</option>
              <option value="tokens">
                {period === "all" ? L("По токенам (всё время)", "By tokens (all time)") : L("По токенам (24ч)", "By tokens (24h)")}
              </option>
              <option value="cost">
                {period === "all" ? L("По расходу (всё время)", "By spend (all time)") : L("По расходу (7д)", "By spend (7d)")}
              </option>
              <option value="name">{L("По имени", "By name")}</option>
            </select>
          </div>
        </div>

        {filteredAccounts.length === 0 ? (
          <div className="py-8 text-center text-xs text-zinc-500">
            {L("Нет аккаунтов в выбранной категории.", "No accounts in this category.")}
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
            {filteredAccounts.map((acc) => {
              const isLocal = isLocalApiAccount(acc)
              const api = isApiKeyAccount(acc)
              const pct = Math.round(acc.quota.overallRemainingPct)
              const localBadgeName =
                isLocal && (!acc.subscriptionName || acc.subscriptionName === "API Key (PAYG)")
                  ? "Local API"
                  : acc.subscriptionName || undefined
              const groups = acc.quota.windows.length
                ? [
                    {
                      id: "grp",
                      displayName: acc.subscriptionName || acc.tier || L("Лимиты", "Limits"),
                      windows: acc.quota.windows.slice(0, 4).map((w) => ({
                        id: w.id,
                        label: w.label,
                        remainingPct: w.remainingPct,
                        resetAt: w.resetAt,
                        unlimited: w.unlimited,
                        used: w.used,
                        limit: w.limit,
                        remaining:
                          typeof w.limit === "number" && typeof w.used === "number"
                            ? Math.max(0, w.limit - w.used)
                            : undefined,
                        unit: w.unit,
                      })),
                    },
                  ]
                : undefined

              return (
                <div
                  key={acc.id}
                  className="rounded-xl border border-white/[0.08] bg-black/25 hover:border-white/[0.15] p-3.5 space-y-3 transition"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <ProviderBadge provider={acc.provider} />
                        <span className="text-xs font-semibold text-white truncate">{acc.label}</span>
                      </div>
                      <div className="flex items-center gap-1.5 mt-1 flex-wrap">
                        <HealthBadge status={acc.healthStatus} />
                        <SubscriptionBadge name={localBadgeName} tier={acc.tier} />
                      </div>
                    </div>
                    {!api && !isLocal && (
                      <QuotaRing
                        pct={pct}
                        size={46}
                        showValue
                        title={`${L("Общая квота аккаунта", "Overall account quota")}: ${pct}%`}
                      />
                    )}
                  </div>

                  {isLocal ? (
                    <AccountLocalServerView account={acc} />
                  ) : api ? (
                    <AccountApiBillingView billing={acc.billing} />
                  ) : (
                    <AccountQuotaGroupsView
                      groups={groups}
                      fallbackOverall={acc.quota.overallRemainingPct}
                      fallbackFiveHour={acc.quota.fiveHourRemainingPct ?? undefined}
                      fallbackWeekly={acc.quota.weeklyRemainingPct ?? undefined}
                    />
                  )}

                  <div className="grid grid-cols-3 gap-1.5 text-[10px] font-mono tabular-nums pt-1 border-t border-white/[0.05]">
                    <div>
                      <div className="text-zinc-500">
                        {period === "all" ? L("Всего токенов", "All tokens") : L("24ч токены", "24h tokens")}
                      </div>
                      <div className="text-zinc-200">
                        {formatTokenCount(
                          period === "all" ? (acc.stats.tokensAll ?? acc.stats.totalTokens) : acc.stats.tokens24h
                        )}
                      </div>
                    </div>
                    <div>
                      <div className="text-zinc-500">{L("Запросов", "Requests")}</div>
                      <div className="text-zinc-200">
                        {period === "all" ? (acc.stats.requestsAll ?? acc.stats.totalRequests) : acc.stats.requests24h}
                        {(period === "all" ? (acc.stats.errorsAll ?? 0) : acc.stats.errors24h) > 0 && (
                          <span className="text-rose-400 ml-1">
                            ({period === "all" ? acc.stats.errorsAll : acc.stats.errors24h}!)
                          </span>
                        )}
                      </div>
                    </div>
                    <div className="text-right">
                      <div className="text-zinc-500">{L("Задержка", "Latency")}</div>
                      <div className="text-zinc-200">
                        {formatLatency(
                          period === "all"
                            ? (acc.stats.avgLatencyMsAll ?? acc.stats.avgLatencyMs)
                            : acc.stats.avgLatencyMs
                        )}
                      </div>
                    </div>
                  </div>

                  <MiniSparkline series={acc.stats.series} />
                </div>
              )
            })}
          </div>
        )}
      </div>

      {/* System Core Footer Strip */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="rounded-2xl border border-white/[0.08] bg-[#11121c]/92 p-4 space-y-2.5">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Cpu className="w-4 h-4 text-violet-400" />
              <span className="text-xs font-semibold text-white">Lessgravity Agent Core</span>
            </div>
            <span className="px-2 py-0.5 rounded-full text-[10.5px] font-medium bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
              Native Engine Active
            </span>
          </div>
          <div className="grid grid-cols-3 gap-2 text-[11px]">
            <div className="rounded-lg bg-black/25 border border-white/[0.06] px-2.5 py-1.5">
              <div className="text-[10px] text-zinc-500">{L("Активных задач", "Active runs")}</div>
              <div className="font-mono font-semibold text-zinc-100 tabular-nums">
                {overview.agentCore?.activeRuns ?? 0}
              </div>
            </div>
            <div className="rounded-lg bg-black/25 border border-white/[0.06] px-2.5 py-1.5">
              <div className="text-[10px] text-zinc-500">{L("В очереди", "Queued")}</div>
              <div className="font-mono font-semibold text-violet-200 tabular-nums">
                {overview.agentCore?.queuedMessages ?? 0}
              </div>
            </div>
            <div className="rounded-lg bg-black/25 border border-white/[0.06] px-2.5 py-1.5">
              <div className="text-[10px] text-zinc-500">{L("Авто-сжатие", "Auto-compact")}</div>
              <div className="font-mono font-semibold text-cyan-200 tabular-nums">
                {overview.agentCore?.autoCompactEnabled
                  ? `${L("при", "at")} ${Math.round((overview.agentCore.autoCompactAtPct ?? 0.85) * 100)}%`
                  : L("выкл", "off")}
              </div>
            </div>
          </div>
        </div>

        <div className="rounded-2xl border border-white/[0.08] bg-[#11121c]/92 p-4 space-y-2.5">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <MonitorCheck className="w-4 h-4 text-cyan-400" />
              <span className="text-xs font-semibold text-white">{L("Сеть, sing-box & Local PC Bridge", "Network, sing-box & Local PC Bridge")}</span>
            </div>
            <span
              className={`px-2 py-0.5 rounded-full text-[10.5px] font-medium border ${
                overview.summary.pcOnline
                  ? "bg-cyan-500/15 text-cyan-300 border-cyan-500/30"
                  : "bg-zinc-700/35 text-zinc-400 border-white/[0.08]"
              }`}
            >
              {overview.summary.pcOnline ? "PC Online" : "PC Offline"}
            </span>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-zinc-400">
            {isAdmin && overview.singbox && (
              <span>
                sing-box:{" "}
                <strong className={overview.singbox.running ? "text-zinc-100" : "text-zinc-400"}>
                  {overview.singbox.running
                    ? `${overview.singbox.activeNodes?.length ?? 0} ${L("активных нод", "active nodes")}`
                    : L("ожидание", "standby")}
                </strong>
              </span>
            )}
            {isAdmin && (
              <span>
                {L("Прокси", "Proxies")}: <strong className="text-zinc-100">{overview.summary.healthyProxies}</strong> /{" "}
                {overview.summary.totalProxies}
              </span>
            )}
            {overview.summary.pendingPcApprovals > 0 && (
              <span className="text-amber-300">
                {L("Ожидают подтверждения", "Pending approvals")}: <strong>{overview.summary.pendingPcApprovals}</strong>
              </span>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
