import { useEffect, useMemo, useState } from "react"
import {
  Activity,
  AlertTriangle,
  ArrowDownToLine,
  ArrowUpFromLine,
  ChevronDown,
  ChevronUp,
  Clock,
  Coins,
  Database,
  Gauge,
  Layers,
  Loader2,
  Pause,
  Play,
  RefreshCw,
  Timer,
  TrendingUp,
  X,
  Zap,
} from "lucide-react"
import { formatAmountInDisplayCurrency, formatUsd, useDisplayCurrency } from "../../api"
import { tr, useI18n } from "../../i18n"
import type { AccountBillingState, FxRatesSnapshot } from "../../types"
import type { ModelBreakdownItem, ProviderBreakdownItem } from "../quota/QuotaCharts"
import { formatCurrencyBalance, HealthBadge, isApiKeyAccount, ProviderBadge, QuotaRing } from "../Logo"
import { BootSplash } from "../BootSplash"

export interface AccountQuotaWindow {
  group: string
  id: string
  label: string
  remainingPct: number
  resetAt: string | null
  unlimited: boolean
  used?: number
  limit?: number
  unit?: string
}

export interface AccountStatsEntry {
  id: string
  label: string
  email: string
  provider: string
  authType: string
  tier: string
  enabled: boolean
  priority: number
  healthStatus: string
  cooldownUntil: string | null
  lastUsedAt: string | null
  lastError: string
  subscriptionName: string | null
  billing?: AccountBillingState | null
  quota: {
    overallRemainingPct: number
    fiveHourRemainingPct: number | null
    weeklyRemainingPct: number | null
    resetAt: string | null
    lastCheckedAt: string | null
    source: string | null
    credits: {
      unit: string
      limit: number
      remaining: number
      used: number
      unlimited: boolean
      resetAt?: string | null
    } | null
    windows: AccountQuotaWindow[]
    models: Array<{
      model: string
      remainingPct: number
      resetAt: string | null
      usedRequests?: number
      limitRequests?: number
    }>
  }
  stats: {
    requests24h: number
    errors24h: number
    errorRate24h: number
    inputTokens24h: number
    outputTokens24h: number
    cachedTokens24h: number
    tokens24h: number
    costUsd24h: number
    costNative24h?: number
    costCurrency?: string
    avgLatencyMs: number
    maxLatencyMs: number
    lastRequestAt: string | null
    requests7d: number
    tokens7d: number
    costUsd7d: number
    costNative7d?: number
    errors7d: number
    requestsAll?: number
    inputTokensAll?: number
    outputTokensAll?: number
    cachedTokensAll?: number
    tokensAll?: number
    costUsdAll?: number
    costNativeAll?: number
    errorsAll?: number
    avgLatencyMsAll?: number
    maxLatencyMsAll?: number
    firstRequestAt?: string | null
    totalRequests: number
    totalTokens: number
    series: Array<{ day: string; requests: number; tokens: number; costUsd: number; errors: number }>
  }
}

export interface AccountsStatsResponse {
  generatedAt: string
  fxRates?: FxRatesSnapshot
  sweep?: {
    enabled: boolean
    intervalMs: number
    running: boolean
    lastSweepAt: string | null
    nextSweepAt: string | null
  }
  settings: { quotaPollIntervalSec: number; autoQuotaRefreshEnabled: boolean }
  freshness: { lastQuotaCheckAt: string | null }
  totals: {
    accounts: number
    subscriptionAccounts?: number
    apiAccounts?: number
    enabled: number
    healthy: number
    rateLimited: number
    forbidden: number
    requests24h: number
    inputTokens24h?: number
    outputTokens24h?: number
    tokens24h: number
    cachedTokens24h: number
    costUsd24h: number
    errors24h: number
    requests7d: number
    tokens7d: number
    costUsd7d: number
    requestsAll?: number
    inputTokensAll?: number
    outputTokensAll?: number
    cachedTokensAll?: number
    tokensAll?: number
    costUsdAll?: number
    errorsAll?: number
    avgLatencyMsAll?: number
    errorRateAll?: number
    firstLogAt?: string | null
    quotaSum: number
    critical: number
    low: number
    avgRemainingPct: number
    avgLatencyMs24h?: number
    errorRate24h: number
  }
  hourly24h?: Array<{
    hour: string
    label: string
    requests: number
    inputTokens: number
    outputTokens: number
    cachedTokens: number
    tokens: number
    costUsd: number
    errors: number
    avgLatencyMs: number
  }>
  daily14d?: Array<{
    day: string
    label: string
    requests: number
    inputTokens: number
    outputTokens: number
    cachedTokens: number
    tokens: number
    costUsd: number
    errors: number
    avgLatencyMs: number
  }>
  allTimeSeries?: Array<{
    day: string
    label: string
    requests: number
    inputTokens: number
    outputTokens: number
    cachedTokens: number
    tokens: number
    costUsd: number
    errors: number
    avgLatencyMs: number
  }>
  byModel?: ModelBreakdownItem[]
  byModelAll?: ModelBreakdownItem[]
  byProvider?: ProviderBreakdownItem[]
  costSourceBreakdown24h?: Record<string, number>
  costSourceBreakdownAll?: Record<string, number>
  accounts: AccountStatsEntry[]
}

export function formatTokenCount(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return "0"
  if (value >= 1_000_000_000) return `${(value / 1_000_000_000).toFixed(2)}B`
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(value >= 10_000_000 ? 0 : 1)}M`
  if (value >= 1_000) return `${(value / 1_000).toFixed(value >= 10_000 ? 0 : 1)}k`
  return String(Math.round(value))
}

export function formatRelativeTime(iso: string | null | undefined): string {
  if (!iso) return "—"
  const time = new Date(iso).getTime()
  if (!Number.isFinite(time)) return "—"
  const diff = Date.now() - time
  if (diff < 0) {
    const ahead = Math.abs(diff)
    if (ahead < 60_000) {
      const s = Math.max(1, Math.round(ahead / 1000))
      return tr(`через ${s} с`, `in ${s}s`)
    }
    if (ahead < 3_600_000) {
      const m = Math.round(ahead / 60_000)
      return tr(`через ${m} мин`, `in ${m}m`)
    }
    if (ahead < 86_400_000) {
      const h = Math.round(ahead / 3_600_000)
      return tr(`через ${h} ч`, `in ${h}h`)
    }
    const d = Math.round(ahead / 86_400_000)
    return tr(`через ${d} дн`, `in ${d}d`)
  }
  if (diff < 5_000) return tr("только что", "just now")
  if (diff < 60_000) {
    const s = Math.round(diff / 1000)
    return tr(`${s} с назад`, `${s}s ago`)
  }
  if (diff < 3_600_000) {
    const m = Math.round(diff / 60_000)
    return tr(`${m} мин назад`, `${m}m ago`)
  }
  if (diff < 86_400_000) {
    const h = Math.round(diff / 3_600_000)
    return tr(`${h} ч назад`, `${h}h ago`)
  }
  const d = Math.round(diff / 86_400_000)
  return tr(`${d} дн назад`, `${d}d ago`)
}

function formatLatency(ms: number): string {
  if (!ms) return "—"
  return ms >= 1000
    ? tr(`${(ms / 1000).toFixed(1)} с`, `${(ms / 1000).toFixed(1)}s`)
    : tr(`${Math.round(ms)} мс`, `${Math.round(ms)} ms`)
}

function quotaTone(pct: number): string {
  if (pct <= 10) return "rose"
  if (pct <= 30) return "amber"
  if (pct <= 60) return "cyan"
  return "emerald"
}

function barClass(pct: number): string {
  const tone = quotaTone(pct)
  if (tone === "rose") return "bg-rose-500"
  if (tone === "amber") return "bg-amber-400"
  if (tone === "cyan") return "bg-cyan-400"
  return "bg-emerald-400"
}

function QuotaBar({ pct, height = 6 }: { pct: number; height?: number }) {
  const clamped = Math.max(0, Math.min(100, pct))
  return (
    <div
      className="w-full rounded-full bg-white/[0.07] overflow-hidden"
      style={{ height }}
    >
      <div
        className={`h-full rounded-full transition-all ${barClass(clamped)}`}
        style={{ width: `${clamped}%` }}
      />
    </div>
  )
}

function Sparkline({ series }: { series: AccountStatsEntry["stats"]["series"] }) {
  const { L } = useI18n()
  const max = Math.max(1, ...series.map((point) => point.tokens))
  if (series.length === 0) {
    return <div className="text-[10px] text-zinc-600">{L("нет данных за 7 дней", "no 7-day data")}</div>
  }
  return (
    <div className="flex items-end gap-1 h-8">
      {series.map((point) => {
        const ratio = point.tokens / max
        return (
          <div
            key={point.day}
            title={`${point.day}: ${formatTokenCount(point.tokens)} ${L("токенов", "tokens")} · ${point.requests} ${L("запр.", "req")}${
              point.errors ? ` · ${point.errors} ${L("ошибок", "errors")}` : ""
            }`}
            className="flex-1 rounded-t-sm bg-gradient-to-t from-violet-600/70 to-cyan-400/80 min-h-[2px]"
            style={{ height: `${Math.max(6, ratio * 100)}%` }}
          />
        )
      })}
    </div>
  )
}

function StatTile({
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
    tone === "violet"
      ? "text-violet-300"
      : tone === "emerald"
        ? "text-emerald-300"
        : tone === "cyan"
          ? "text-cyan-300"
          : tone === "amber"
            ? "text-amber-300"
            : tone === "rose"
              ? "text-rose-300"
              : "text-zinc-100"
  return (
    <div className="rounded-xl border border-white/[0.07] bg-[#0c0d14] px-3 py-2.5 min-w-0">
      <div className="flex items-center gap-1.5 text-[10px] uppercase tracking-wider text-zinc-500 font-medium">
        <span className="opacity-80">{icon}</span>
        <span className="truncate">{label}</span>
      </div>
      <div className={`text-[15px] font-semibold mt-0.5 tabular-nums ${toneClass}`}>{value}</div>
      {hint && <div className="text-[10px] text-zinc-500 truncate mt-0.5">{hint}</div>}
    </div>
  )
}

/** Compact KPI strip + auto-refresh controls shown on top of the accounts page. */
export function AccountsStatsStrip({
  stats,
  loading,
  refreshing,
  isAdmin = true,
  detailsOpen = false,
  onRefreshNow,
  onOpenDetails,
  onToggleAutoRefresh,
  onChangeInterval,
}: {
  stats: AccountsStatsResponse | null
  loading: boolean
  refreshing: boolean
  isAdmin?: boolean
  detailsOpen?: boolean
  onRefreshNow: () => void
  onOpenDetails: () => void
  onToggleAutoRefresh: (enabled: boolean) => void
  onChangeInterval: (seconds: number) => void
}) {
  useDisplayCurrency()
  const { L, locale } = useI18n()
  const [now, setNow] = useState(Date.now())
  const autoEnabled = stats?.settings.autoQuotaRefreshEnabled ?? true
  const intervalSec = stats?.settings.quotaPollIntervalSec ?? 300
  const totals = stats?.totals
  const lastCheck = stats?.freshness.lastQuotaCheckAt || null

  useEffect(() => {
    if (!detailsOpen) return
    const timer = setInterval(() => setNow(Date.now()), 15_000)
    return () => clearInterval(timer)
  }, [detailsOpen])

  const asOfTime = new Date(stats?.generatedAt || now).toLocaleTimeString(locale, {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  })

  return (
    <div className="rounded-2xl border border-white/[0.08] bg-[#11121b] p-3.5 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <div className="p-1.5 rounded-lg bg-violet-600/20 border border-violet-500/30">
            <Gauge className="w-4 h-4 text-violet-300" />
          </div>
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-xs font-semibold text-white">{L("Квоты и расход", "Quotas & spend")}</span>
              {detailsOpen && totals && (
                <span className="text-[10px] px-1.5 py-0.5 rounded-md bg-violet-500/15 border border-violet-500/30 text-violet-200 tabular-nums">
                  {L("Аккаунты", "Accounts")}: {totals.enabled}/{totals.accounts} · {totals.healthy} healthy
                </span>
              )}
            </div>
            <div className="text-[10.5px] text-zinc-500">
              {detailsOpen ? (
                <>
                  {L("Данные на", "As of")} {asOfTime} · {L("последняя проверка квот", "last quota check")}{" "}
                  {formatRelativeTime(lastCheck)}
                </>
              ) : (
                <>
                  {L("Живые квоты всех аккаунтов · последняя проверка", "Live quotas across all accounts · last check")}{" "}
                  {formatRelativeTime(lastCheck)}
                </>
              )}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {isAdmin && (
            <>
              <button
                type="button"
                onClick={() => onToggleAutoRefresh(!autoEnabled)}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border text-[11px] cursor-pointer transition ${
                  autoEnabled
                    ? "bg-emerald-600/15 border-emerald-500/35 text-emerald-200 hover:bg-emerald-600/25"
                    : "bg-white/[0.04] border-white/[0.08] text-zinc-400 hover:bg-white/[0.08]"
                }`}
                title={L("Автоматически перечитывать квоты всех аккаунтов в фоне", "Automatically refresh quotas for all accounts in the background")}
              >
                {autoEnabled ? <Pause className="w-3 h-3" /> : <Play className="w-3 h-3" />}
                {autoEnabled ? L("Автообновление вкл", "Auto-refresh on") : L("Автообновление выкл", "Auto-refresh off")}
              </button>
              <select
                value={intervalSec}
                onChange={(event) => onChangeInterval(Number(event.target.value))}
                className="px-2 py-1.5 rounded-xl bg-[#0c0d14] border border-white/[0.08] text-[11px] text-zinc-300 cursor-pointer"
                title={L("Интервал автообновления квот", "Quota auto-refresh interval")}
              >
                <option value={60}>{L("каждую минуту", "every minute")}</option>
                <option value={120}>{L("каждые 2 минуты", "every 2 minutes")}</option>
                <option value={300}>{L("каждые 5 минут", "every 5 minutes")}</option>
                <option value={600}>{L("каждые 10 минут", "every 10 minutes")}</option>
                <option value={1800}>{L("каждые 30 минут", "every 30 minutes")}</option>
              </select>
              <button
                type="button"
                onClick={onRefreshNow}
                disabled={refreshing}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-violet-600/20 hover:bg-violet-600/30 disabled:opacity-45 border border-violet-500/35 text-[11px] text-violet-200 cursor-pointer transition"
                title={L("Перечитать квоты всех аккаунтов прямо сейчас", "Refresh quotas for all accounts right now")}
              >
                <RefreshCw className={`w-3 h-3 ${refreshing ? "animate-spin" : ""}`} />
                {refreshing ? L("Читаю квоты…", "Reading quotas…") : L("Обновить квоты", "Refresh quotas")}
              </button>
            </>
          )}
          <button
            type="button"
            onClick={onOpenDetails}
            aria-pressed={detailsOpen}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border text-[11px] cursor-pointer transition ${
              detailsOpen
                ? "bg-violet-600/25 border-violet-500/45 text-violet-100 hover:bg-violet-600/35"
                : "bg-white/[0.05] hover:bg-white/[0.09] border-white/[0.08] text-zinc-200"
            }`}
          >
            <Activity className="w-3 h-3" />
            {L("Подробная статистика", "Detailed stats")}
            {detailsOpen ? <ChevronUp className="w-3 h-3 opacity-80" /> : <ChevronDown className="w-3 h-3 opacity-60" />}
          </button>
        </div>
      </div>

      {loading && !stats ? (
        <BootSplash
          variant="compact"
          title={L("Статистика квот", "Quota stats")}
          subtitle={L("Загрузка статистики квот...", "Loading quota stats...")}
          className="min-h-[120px] py-4"
        />
      ) : (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
          <StatTile
            icon={<Layers className="w-3.5 h-3.5" />}
            label={L("Средняя квота", "Avg quota")}
            value={`${Math.round(totals?.avgRemainingPct ?? 0)}%`}
            hint={
              detailsOpen
                ? `${totals?.critical ?? 0} ${L("критичных", "critical")} · ${totals?.low ?? 0} ${L("низких", "low")}`
                : `${totals?.healthy ?? 0} healthy · ${totals?.critical ?? 0} ${L("критичных", "critical")}`
            }
            tone={
              (totals?.avgRemainingPct ?? 100) <= 30
                ? "rose"
                : (totals?.avgRemainingPct ?? 100) <= 60
                  ? "amber"
                  : "emerald"
            }
          />
          <StatTile
            icon={<Zap className="w-3.5 h-3.5" />}
            label={L("Запросы 24ч", "Requests 24h")}
            value={formatTokenCount(totals?.requests24h ?? 0)}
            hint={`${L("7 дней", "7 days")}: ${formatTokenCount(totals?.requests7d ?? 0)}`}
            tone="cyan"
          />
          <StatTile
            icon={<Database className="w-3.5 h-3.5" />}
            label={L("Токены 24ч", "Tokens 24h")}
            value={formatTokenCount(totals?.tokens24h ?? 0)}
            hint={`${L("из кэша", "cached")}: ${formatTokenCount(totals?.cachedTokens24h ?? 0)}`}
            tone="violet"
          />
          <StatTile
            icon={<Coins className="w-3.5 h-3.5" />}
            label={L("Стоимость 24ч", "Spend 24h")}
            value={formatUsd(totals?.costUsd24h ?? 0)}
            hint={`${L("7 дней", "7 days")}: ${formatUsd(totals?.costUsd7d ?? 0)}`}
            tone="emerald"
          />
          <StatTile
            icon={<AlertTriangle className="w-3.5 h-3.5" />}
            label={L("Ошибки 24ч", "Errors 24h")}
            value={formatTokenCount(totals?.errors24h ?? 0)}
            hint={`${Math.round((totals?.errorRate24h ?? 0) * 1000) / 10}% ${L("запросов", "of requests")}`}
            tone={(totals?.errors24h ?? 0) > 0 ? "amber" : "neutral"}
          />
          <StatTile
            icon={<Timer className="w-3.5 h-3.5" />}
            label={L("Автообновление", "Auto-refresh")}
            value={
              autoEnabled
                ? L(`каждые ${Math.round(intervalSec / 60)} мин`, `every ${Math.round(intervalSec / 60)}m`)
                : L("выключено", "off")
            }
            hint={
              stats?.sweep?.running
                ? L("идёт проверка…", "checking…")
                : stats?.sweep
                  ? `${L("старт", "next")} ${formatRelativeTime(stats.sweep.nextSweepAt ?? null)}`
                  : `${L("посл. проверка", "last check")} ${formatRelativeTime(lastCheck)}`
            }
            tone={autoEnabled ? "cyan" : "amber"}
          />
        </div>
      )}
    </div>
  )
}

export function AccountDetailedStatsSection({
  account,
  wide = false,
  inline = false,
  showError = false,
}: {
  account: AccountStatsEntry
  wide?: boolean
  inline?: boolean
  showError?: boolean
}) {
  useDisplayCurrency()
  const { L } = useI18n()
  const [period, setPeriod] = useState<"24h" | "7d" | "all">("24h")
  const windows = account.quota.windows.slice(0, 6)
  const isApi = isApiKeyAccount(account)
  const nativeCur = (account.stats.costCurrency || account.billing?.balanceCurrency || "USD").toUpperCase()
  const useNative = isApi && nativeCur !== "USD" && nativeCur !== ""

  const cooldownActive = useMemo(() => {
    if (!account.cooldownUntil) return false
    const ms = Date.parse(account.cooldownUntil)
    return Number.isFinite(ms) && ms > Date.now()
  }, [account.cooldownUntil])

  const periodStats = useMemo(() => {
    if (period === "7d") {
      const reqs = account.stats.requests7d || 0
      const errs = account.stats.errors7d || 0
      const tokens = account.stats.tokens7d || 0
      const errRate = reqs > 0 ? Math.round((errs / reqs) * 1000) / 10 : 0
      return {
        requests: reqs,
        errors: errs,
        errorRatePct: errRate,
        tokens,
        inputTokens: null as number | null,
        outputTokens: null as number | null,
        cachedTokens: null as number | null,
        costUsd: account.stats.costUsd7d || 0,
        costNative: account.stats.costNative7d ?? 0,
        avgLatencyMs: account.stats.avgLatencyMs || 0,
        maxLatencyMs: account.stats.maxLatencyMs || 0,
      }
    }
    if (period === "all") {
      const reqs = account.stats.requestsAll ?? account.stats.totalRequests ?? 0
      const errs = account.stats.errorsAll ?? 0
      const tokens = account.stats.tokensAll ?? account.stats.totalTokens ?? 0
      const errRate = reqs > 0 ? Math.round((errs / reqs) * 1000) / 10 : 0
      return {
        requests: reqs,
        errors: errs,
        errorRatePct: errRate,
        tokens,
        inputTokens: account.stats.inputTokensAll ?? null,
        outputTokens: account.stats.outputTokensAll ?? null,
        cachedTokens: account.stats.cachedTokensAll ?? null,
        costUsd: account.stats.costUsdAll ?? 0,
        costNative: account.stats.costNativeAll ?? 0,
        avgLatencyMs: account.stats.avgLatencyMsAll ?? account.stats.avgLatencyMs ?? 0,
        maxLatencyMs: account.stats.maxLatencyMsAll ?? account.stats.maxLatencyMs ?? 0,
      }
    }
    return {
      requests: account.stats.requests24h || 0,
      errors: account.stats.errors24h || 0,
      errorRatePct: Math.round((account.stats.errorRate24h || 0) * 1000) / 10,
      tokens: account.stats.tokens24h || 0,
      inputTokens: account.stats.inputTokens24h ?? 0,
      outputTokens: account.stats.outputTokens24h ?? 0,
      cachedTokens: account.stats.cachedTokens24h ?? 0,
      costUsd: account.stats.costUsd24h || 0,
      costNative: account.stats.costNative24h ?? 0,
      avgLatencyMs: account.stats.avgLatencyMs || 0,
      maxLatencyMs: account.stats.maxLatencyMs || 0,
    }
  }, [account.stats, period])

  const cacheHitPct =
    periodStats.inputTokens !== null &&
    periodStats.cachedTokens !== null &&
    periodStats.inputTokens > 0
      ? Math.min(100, Math.round((periodStats.cachedTokens / periodStats.inputTokens) * 100))
      : null

  const notableModels = useMemo(() => {
    const list = account.quota.models || []
    if (list.length === 0) return []
    return [...list]
      .filter((m) => m.remainingPct < 99.5 || (m.usedRequests ?? 0) > 0)
      .sort((a, b) => a.remainingPct - b.remainingPct)
      .slice(0, wide ? 6 : 4)
  }, [account.quota.models, wide])

  if (inline) {
    const tokensPerReq =
      periodStats.requests > 0 ? Math.round(periodStats.tokens / periodStats.requests) : 0
    return (
      <div className="space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-1.5">
          <div className="inline-flex items-center rounded-lg bg-[#090a10] border border-white/[0.07] p-0.5 text-[10px]">
            {(
              [
                ["24h", L("24ч", "24h")],
                ["7d", L("7д", "7d")],
                ["all", L("Всё время", "All")],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setPeriod(id)}
                className={`px-2 py-0.5 rounded-md font-medium transition cursor-pointer ${
                  period === id
                    ? "bg-violet-600/30 text-violet-100"
                    : "text-zinc-500 hover:text-zinc-200"
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-1 text-[10px] font-mono text-zinc-500">
            <span
              className="px-1.5 py-0.5 rounded bg-white/[0.04] text-zinc-400"
              title={L("Приоритет маршрутизации", "Routing priority")}
            >
              P{account.priority}
            </span>
            {account.quota.source && (
              <span className="px-1.5 py-0.5 rounded bg-white/[0.04] text-zinc-400 truncate max-w-[110px]">
                {account.quota.source}
              </span>
            )}
            {cooldownActive && (
              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-amber-500/15 border border-amber-500/30 text-amber-200">
                <Clock className="w-2.5 h-2.5" />
                {formatRelativeTime(account.cooldownUntil)}
              </span>
            )}
          </div>
        </div>

        <div className={wide ? "grid grid-cols-2 sm:grid-cols-4 gap-1.5" : "grid grid-cols-2 gap-1.5"}>
          <div className="rounded-xl border border-white/[0.07] bg-[#0c0d14] px-2.5 py-2 min-w-0">
            <div className="flex items-center justify-between gap-1 text-[10px] text-zinc-500">
              <span className="inline-flex items-center gap-1 truncate">
                <Zap className="w-3 h-3 text-cyan-400/80 shrink-0" />
                {L("Запросы", "Requests")}
              </span>
              {periodStats.errors > 0 ? (
                <span className="font-mono text-amber-300 tabular-nums shrink-0">
                  {periodStats.errors} {L("ош.", "err")}
                </span>
              ) : (
                <span className="font-mono text-emerald-400/80 shrink-0">OK</span>
              )}
            </div>
            <div className="text-[14px] font-semibold text-zinc-100 tabular-nums mt-0.5">
              {formatTokenCount(periodStats.requests)}
            </div>
            <div className="text-[10px] text-zinc-500 truncate mt-0.5 tabular-nums">
              {periodStats.errors > 0
                ? `${periodStats.errorRatePct}% ${L("ошибок", "error rate")}`
                : period === "all" && account.stats.firstRequestAt
                  ? `${L("с", "since")} ${new Date(account.stats.firstRequestAt).toLocaleDateString()}`
                  : `${L("всего", "total")} ${formatTokenCount(account.stats.requestsAll ?? account.stats.totalRequests)}`}
            </div>
          </div>

          <div className="rounded-xl border border-white/[0.07] bg-[#0c0d14] px-2.5 py-2 min-w-0">
            <div className="flex items-center gap-1 text-[10px] text-zinc-500 truncate">
              <Database className="w-3 h-3 text-violet-400/80 shrink-0" />
              <span>{L("Токены", "Tokens")}</span>
            </div>
            <div className="text-[14px] font-semibold text-violet-200 tabular-nums mt-0.5">
              {formatTokenCount(periodStats.tokens)}
            </div>
            <div className="text-[10px] text-zinc-500 truncate mt-0.5 font-mono tabular-nums">
              {periodStats.inputTokens !== null && periodStats.outputTokens !== null
                ? `↑${formatTokenCount(periodStats.inputTokens)} · ↓${formatTokenCount(periodStats.outputTokens)}`
                : tokensPerReq > 0
                  ? `~${formatTokenCount(tokensPerReq)} / ${L("запр.", "req")}`
                  : "—"}
            </div>
          </div>

          <div className="rounded-xl border border-white/[0.07] bg-[#0c0d14] px-2.5 py-2 min-w-0">
            <div className="flex items-center justify-between gap-1 text-[10px] text-zinc-500">
              <span className="inline-flex items-center gap-1 truncate">
                <Layers className="w-3 h-3 text-sky-400/80 shrink-0" />
                {periodStats.cachedTokens !== null ? L("Кэш", "Cache") : L("Ток / запр.", "Tok / req")}
              </span>
              {cacheHitPct !== null && (
                <span className="font-mono text-sky-300 tabular-nums shrink-0">{cacheHitPct}%</span>
              )}
            </div>
            <div className="text-[14px] font-semibold text-zinc-100 tabular-nums mt-0.5">
              {periodStats.cachedTokens !== null
                ? formatTokenCount(periodStats.cachedTokens)
                : formatTokenCount(tokensPerReq)}
            </div>
            <div className="text-[10px] text-zinc-500 truncate mt-0.5 tabular-nums">
              {periodStats.cachedTokens !== null
                ? tokensPerReq > 0
                  ? `~${formatTokenCount(tokensPerReq)} / ${L("запр.", "req")}`
                  : L("кэшированных токенов", "cached tokens")
                : `${L("ср. на запрос", "avg per request")}`}
            </div>
          </div>

          <div className="rounded-xl border border-white/[0.07] bg-[#0c0d14] px-2.5 py-2 min-w-0">
            <div className="flex items-center justify-between gap-1 text-[10px] text-zinc-500">
              <span className="inline-flex items-center gap-1 truncate">
                <Coins className="w-3 h-3 text-emerald-400/80 shrink-0" />
                {L("Расход", "Spend")}
              </span>
              {periodStats.avgLatencyMs > 0 && (
                <span className="font-mono text-zinc-400 tabular-nums shrink-0">
                  {formatLatency(periodStats.avgLatencyMs)}
                </span>
              )}
            </div>
            <div className="text-[14px] font-semibold text-emerald-300 tabular-nums mt-0.5">
              {useNative
                ? formatAmountInDisplayCurrency(periodStats.costNative, nativeCur)
                : formatUsd(periodStats.costUsd)}
            </div>
            <div className="text-[10px] text-zinc-500 truncate mt-0.5 tabular-nums">
              {periodStats.maxLatencyMs > 0
                ? `${L("пик", "max")} ${formatLatency(periodStats.maxLatencyMs)}`
                : L("задержка —", "latency —")}
            </div>
          </div>
        </div>

        {account.quota.credits && !account.quota.credits.unlimited && (
          <div className="rounded-lg border border-white/[0.06] bg-[#0c0d14] px-2.5 py-1.5">
            <div className="flex items-center justify-between text-[10px] text-zinc-400">
              <span className="inline-flex items-center gap-1">
                <Coins className="w-3 h-3 text-emerald-300" /> {L("Кредиты", "Credits")}
              </span>
              <span className="tabular-nums text-zinc-200 font-mono">
                {formatTokenCount(account.quota.credits.remaining)} /{" "}
                {formatTokenCount(account.quota.credits.limit)} {account.quota.credits.unit}
              </span>
            </div>
            <div className="mt-1">
              <QuotaBar
                pct={
                  (account.quota.credits.remaining /
                    Math.max(1, account.quota.credits.limit)) *
                  100
                }
                height={4}
              />
            </div>
          </div>
        )}

        {notableModels.length > 0 && (
          <div className="rounded-xl border border-white/[0.06] bg-[#0c0d14] px-2.5 py-2 space-y-1">
            <div className="text-[10px] text-zinc-500 font-medium">
              {L("Активные лимиты моделей", "Model quota breakdown")}
            </div>
            <div className={wide ? "grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-x-4 gap-y-1" : "space-y-1"}>
              {notableModels.map((m) => (
                <div key={m.model} className="flex items-center gap-2 text-[10.5px]">
                  <span className="font-mono text-zinc-300 truncate flex-1" title={m.model}>
                    {m.model}
                  </span>
                  <span
                    className={`font-mono tabular-nums shrink-0 ${
                      m.remainingPct <= 15
                        ? "text-rose-300"
                        : m.remainingPct <= 40
                          ? "text-amber-300"
                          : "text-zinc-300"
                    }`}
                  >
                    {Math.round(m.remainingPct)}%
                  </span>
                  {m.resetAt && (
                    <span className="text-[9.5px] text-zinc-500 shrink-0 tabular-nums">
                      {formatRelativeTime(m.resetAt)}
                    </span>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}

        <div>
          <div className="flex items-center justify-between text-[10px] text-zinc-500 mb-1 gap-2">
            <span>{L("Активность за 7 дней", "7-day activity")}</span>
            <span className="tabular-nums font-mono truncate">
              {formatTokenCount(account.stats.tokens7d)} {L("ток.", "tok")} · {account.stats.requests7d}{" "}
              {L("запр.", "req")}
              {account.stats.errors7d > 0 ? ` · ${account.stats.errors7d} ${L("ош.", "err")}` : ""}
            </span>
          </div>
          <Sparkline series={account.stats.series} />
        </div>
      </div>
    )
  }

  return (
    <div className="space-y-3">
      <div className="space-y-1.5">
        <QuotaBar pct={account.quota.overallRemainingPct} height={7} />
        <div className="flex items-center justify-between gap-2 text-[10px] text-zinc-500 flex-wrap">
          <span>
            {L("Квота обновлена", "Quota updated")} {formatRelativeTime(account.quota.lastCheckedAt)}
            {account.quota.source ? ` · ${account.quota.source}` : ""}
          </span>
          <span>
            {L("сброс", "reset")} {account.quota.resetAt ? formatRelativeTime(account.quota.resetAt) : "—"}
          </span>
        </div>
      </div>

      {(account.quota.fiveHourRemainingPct !== null ||
        account.quota.weeklyRemainingPct !== null) && (
        <div className="grid grid-cols-2 gap-2">
          {account.quota.fiveHourRemainingPct !== null && (
            <div className="rounded-lg border border-white/[0.06] bg-[#0c0d14] px-2 py-1.5">
              <div className="flex items-center justify-between text-[10px] text-zinc-500">
                <span>{L("5 часов", "5 hours")}</span>
                <span className="tabular-nums text-zinc-300">
                  {Math.round(account.quota.fiveHourRemainingPct)}%
                </span>
              </div>
              <div className="mt-1">
                <QuotaBar pct={account.quota.fiveHourRemainingPct} height={4} />
              </div>
            </div>
          )}
          {account.quota.weeklyRemainingPct !== null && (
            <div className="rounded-lg border border-white/[0.06] bg-[#0c0d14] px-2 py-1.5">
              <div className="flex items-center justify-between text-[10px] text-zinc-500">
                <span>{L("Неделя", "Weekly")}</span>
                <span className="tabular-nums text-zinc-300">
                  {Math.round(account.quota.weeklyRemainingPct)}%
                </span>
              </div>
              <div className="mt-1">
                <QuotaBar pct={account.quota.weeklyRemainingPct} height={4} />
              </div>
            </div>
          )}
        </div>
      )}

      {account.quota.credits && !account.quota.credits.unlimited && (
        <div className="rounded-lg border border-white/[0.06] bg-[#0c0d14] px-2.5 py-2">
          <div className="flex items-center justify-between text-[10.5px] text-zinc-400">
            <span className="inline-flex items-center gap-1">
              <Coins className="w-3 h-3 text-emerald-300" /> {L("Кредиты", "Credits")}
            </span>
            <span className="tabular-nums text-zinc-200">
              {formatTokenCount(account.quota.credits.remaining)} /{" "}
              {formatTokenCount(account.quota.credits.limit)} {account.quota.credits.unit}
            </span>
          </div>
          <div className="mt-1">
            <QuotaBar
              pct={
                (account.quota.credits.remaining /
                  Math.max(1, account.quota.credits.limit)) *
                100
              }
              height={4}
            />
          </div>
        </div>
      )}

      {windows.length > 0 && (
        <div className={wide ? "grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-x-4 gap-y-1" : "space-y-1"}>
          {windows.map((windowItem) => (
            <div
              key={`${windowItem.group}-${windowItem.id}`}
              className="flex items-center gap-2 text-[10.5px]"
            >
              <span className="text-zinc-400 truncate flex-1" title={windowItem.group}>
                {windowItem.label || windowItem.id}
              </span>
              {windowItem.unlimited ? (
                <span className="text-emerald-300 shrink-0">∞</span>
              ) : (
                <>
                  <span className="tabular-nums text-zinc-300 shrink-0 w-9 text-right">
                    {Math.round(windowItem.remainingPct)}%
                  </span>
                  <span className="text-zinc-600 shrink-0 w-16 text-right">
                    {windowItem.resetAt ? formatRelativeTime(windowItem.resetAt) : "—"}
                  </span>
                </>
              )}
            </div>
          ))}
        </div>
      )}

      <div className={wide ? "grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-1.5" : "grid grid-cols-2 gap-1.5"}>
        <StatTile
          icon={<Zap className="w-3 h-3" />}
          label={L("Запросы 24ч", "Requests 24h")}
          value={formatTokenCount(account.stats.requests24h)}
          hint={`${L("всего", "total")} ${account.stats.totalRequests}`}
        />
        <StatTile
          icon={<Database className="w-3 h-3" />}
          label={L("Токены 24ч", "Tokens 24h")}
          value={formatTokenCount(account.stats.tokens24h)}
          hint={`${L("кэш", "cache")} ${formatTokenCount(account.stats.cachedTokens24h)}`}
        />
        <StatTile
          icon={<ArrowUpFromLine className="w-3 h-3" />}
          label={L("Стоимость 24ч", "Spend 24h")}
          value={
            useNative
              ? formatAmountInDisplayCurrency(account.stats.costNative24h ?? 0, nativeCur)
              : formatUsd(account.stats.costUsd24h)
          }
          hint={
            useNative
              ? `${formatAmountInDisplayCurrency(account.stats.costNative7d ?? 0, nativeCur)} / ${L("7д", "7d")}`
              : `${formatUsd(account.stats.costUsd7d)} / ${L("7д", "7d")}`
          }
          tone="emerald"
        />
        <StatTile
          icon={<TrendingUp className="w-3 h-3" />}
          label={L("Задержка", "Latency")}
          value={formatLatency(account.stats.avgLatencyMs)}
          hint={`${L("макс", "max")} ${formatLatency(account.stats.maxLatencyMs)}`}
        />
        <StatTile
          icon={<AlertTriangle className="w-3 h-3" />}
          label={L("Ошибки 24ч", "Errors 24h")}
          value={formatTokenCount(account.stats.errors24h)}
          hint={`${Math.round(account.stats.errorRate24h * 1000) / 10}%`}
          tone={account.stats.errors24h > 0 ? "amber" : "neutral"}
        />
        <StatTile
          icon={<Clock className="w-3 h-3" />}
          label={L("Последний запрос", "Last request")}
          value={formatRelativeTime(account.stats.lastRequestAt || account.lastUsedAt)}
          hint={`${L("кулдаун", "cooldown")} ${formatRelativeTime(account.cooldownUntil)}`}
          tone={account.cooldownUntil ? "amber" : "neutral"}
        />
      </div>

      <div>
        <div className="flex items-center justify-between text-[10px] text-zinc-500 mb-1">
          <span>{L("Токены за 7 дней", "Tokens (7d)")}</span>
          <span className="tabular-nums">{formatTokenCount(account.stats.tokens7d)}</span>
        </div>
        <Sparkline series={account.stats.series} />
      </div>

      {showError && account.lastError && (
        <div className="text-[10.5px] text-rose-300/90 bg-rose-500/[0.08] border border-rose-500/20 rounded-lg px-2 py-1.5 break-words">
          {account.lastError}
        </div>
      )}
    </div>
  )
}

/** Full per-account quota/usage breakdown — the accounts counterpart of the session resources modal. */
export function QuotaStatsModal({
  stats,
  loading,
  isAdmin = true,
  onClose,
  onRefreshNow,
  refreshing,
}: {
  stats: AccountsStatsResponse | null
  loading: boolean
  isAdmin?: boolean
  onClose: () => void
  onRefreshNow: () => void
  refreshing: boolean
}) {
  useDisplayCurrency()
  const { L, locale } = useI18n()
  const [sortBy, setSortBy] = useState<"quota" | "usage" | "name">("quota")
  const [now, setNow] = useState(Date.now())

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 15_000)
    return () => clearInterval(timer)
  }, [])

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose()
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [onClose])

  const accounts = useMemo(() => {
    const list = [...(stats?.accounts ?? [])]
    if (sortBy === "name") return list.sort((a, b) => a.label.localeCompare(b.label))
    if (sortBy === "usage") return list.sort((a, b) => b.stats.tokens24h - a.stats.tokens24h)
    return list.sort((a, b) => a.quota.overallRemainingPct - b.quota.overallRemainingPct)
  }, [stats, sortBy])

  return (
    <div
      className="fixed inset-0 z-[190] bg-black/80 backdrop-blur-sm flex items-start justify-center p-4 sm:p-6 overflow-y-auto lg-modal-backdrop"
      onClick={onClose}
    >
      <div
        className="w-full max-w-5xl my-4 rounded-2xl border border-white/[0.1] bg-[#0d0e16] shadow-2xl lg-modal-panel"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-3 px-5 py-3.5 border-b border-white/[0.08]">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="p-2 rounded-xl bg-violet-600/20 border border-violet-500/30">
              <Gauge className="w-4 h-4 text-violet-300" />
            </div>
            <div className="min-w-0">
              <div className="text-sm font-semibold text-white">{L("Статистика квот", "Quota statistics")}</div>
              <div className="text-[11px] text-zinc-500 truncate">
                {L("Данные на", "As of")}{" "}
                {new Date(stats?.generatedAt || now).toLocaleTimeString(locale, {
                  hour: "2-digit",
                  minute: "2-digit",
                  second: "2-digit",
                })}{" "}
                · {L("последняя проверка квот", "last quota check")} {formatRelativeTime(stats?.freshness.lastQuotaCheckAt)}
              </div>
            </div>
          </div>
          <div className="flex items-center gap-1.5">
            <select
              value={sortBy}
              onChange={(event) => setSortBy(event.target.value as typeof sortBy)}
              className="px-2 py-1.5 rounded-lg bg-[#11121b] border border-white/[0.08] text-[11px] text-zinc-300 cursor-pointer"
            >
              <option value="quota">{L("по остатку квоты", "by remaining quota")}</option>
              <option value="usage">{L("по расходу", "by usage")}</option>
              <option value="name">{L("по названию", "by name")}</option>
            </select>
            {isAdmin && (
              <button
                type="button"
                onClick={onRefreshNow}
                disabled={refreshing}
                className="p-2 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] disabled:opacity-40 text-zinc-300 cursor-pointer transition"
                title={L("Перечитать квоты", "Refresh quotas")}
              >
                <RefreshCw className={`w-4 h-4 ${refreshing ? "animate-spin" : ""}`} />
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="p-2 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] text-zinc-300 cursor-pointer transition"
              title={L("Закрыть", "Close")}
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="p-4 sm:p-5 space-y-4">
          {loading && !stats && (
            <BootSplash
              variant="compact"
              title={L("Статистика квот", "Quota statistics")}
              subtitle={L("Загрузка подробной телеметрии...", "Loading detailed telemetry...")}
            />
          )}

          {stats && (
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
              <StatTile
                icon={<Layers className="w-3.5 h-3.5" />}
                label={L("Аккаунты", "Accounts")}
                value={`${stats.totals.enabled}/${stats.totals.accounts}`}
                hint={`${stats.totals.healthy} healthy`}
              />
              <StatTile
                icon={<Zap className="w-3.5 h-3.5" />}
                label={L("Запросы 24ч", "Requests 24h")}
                value={formatTokenCount(stats.totals.requests24h)}
                hint={`${stats.totals.requests7d} ${L("за неделю", "this week")}`}
                tone="cyan"
              />
              <StatTile
                icon={<ArrowDownToLine className="w-3.5 h-3.5" />}
                label={L("Токены 24ч", "Tokens 24h")}
                value={formatTokenCount(stats.totals.tokens24h)}
                hint={`${L("кэш", "cache")} ${formatTokenCount(stats.totals.cachedTokens24h)}`}
                tone="violet"
              />
              <StatTile
                icon={<Coins className="w-3.5 h-3.5" />}
                label={L("Стоимость 24ч", "Spend 24h")}
                value={formatUsd(stats.totals.costUsd24h)}
                hint={`${formatUsd(stats.totals.costUsd7d)} ${L("за неделю", "this week")}`}
                tone="emerald"
              />
              <StatTile
                icon={<AlertTriangle className="w-3.5 h-3.5" />}
                label={L("Ошибки 24ч", "Errors 24h")}
                value={formatTokenCount(stats.totals.errors24h)}
                hint={`${Math.round(stats.totals.errorRate24h * 1000) / 10}%`}
                tone={stats.totals.errors24h > 0 ? "amber" : "neutral"}
              />
              <StatTile
                icon={<Gauge className="w-3.5 h-3.5" />}
                label={L("Средняя квота", "Avg quota")}
                value={`${Math.round(stats.totals.avgRemainingPct)}%`}
                hint={`${stats.totals.critical} ${L("критичных", "critical")} · ${stats.totals.low} ${L("низких", "low")}`}
                tone={
                  stats.totals.avgRemainingPct <= 30
                    ? "rose"
                    : stats.totals.avgRemainingPct <= 60
                      ? "amber"
                      : "emerald"
                }
              />
            </div>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
            {accounts.map((account) => {
              const pct = Math.round(account.quota.overallRemainingPct)
              const isApi = isApiKeyAccount(account)
              const nativeCur = (account.stats.costCurrency || account.billing?.balanceCurrency || "USD").toUpperCase()
              return (
                <div
                  key={account.id}
                  className="rounded-2xl border border-white/[0.08] bg-[#11121b] p-3.5 space-y-3"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <ProviderBadge provider={account.provider} />
                        <span className="text-[13px] font-semibold text-white truncate">
                          {account.label}
                        </span>
                        <HealthBadge status={account.healthStatus} />
                        {!account.enabled && (
                          <span className="text-[10px] px-1.5 py-0.5 rounded bg-white/[0.06] text-zinc-400">
                            {L("выключен", "disabled")}
                          </span>
                        )}
                      </div>
                      <div className="text-[10.5px] text-zinc-500 mt-0.5 truncate">
                        {account.subscriptionName || account.tier}
                        {account.email ? ` · ${account.email}` : ""}
                      </div>
                    </div>
                    {isApi && typeof account.billing?.balanceAmount === "number" ? (
                      <div className="text-right shrink-0">
                        <div
                          className="text-[15px] font-mono font-semibold text-emerald-300 tabular-nums leading-none"
                          title={`${L("Оригинал API", "Native API balance")}: ${formatCurrencyBalance(account.billing.balanceAmount, nativeCur)}`}
                        >
                          {formatAmountInDisplayCurrency(account.billing.balanceAmount, nativeCur)}
                        </div>
                        <div className="text-[9.5px] text-zinc-500 mt-0.5">{L("баланс API", "API balance")}</div>
                      </div>
                    ) : (
                      <QuotaRing
                        pct={pct}
                        size={46}
                        showValue
                        title={`${L("Общая квота аккаунта", "Overall account quota")}: ${pct}% · ${L("обновлена", "updated")} ${formatRelativeTime(account.quota.lastCheckedAt)}`}
                      />
                    )}
                  </div>

                  <AccountDetailedStatsSection account={account} showError />
                </div>
              )
            })}
          </div>
        </div>
      </div>
    </div>
  )
}
