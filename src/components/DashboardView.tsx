import { useEffect, useState } from "react"
import {
  Activity,
  Award,
  Cpu,
  Layers,
  MonitorCheck,
  RefreshCw,
  Shield,
  Users,
  Zap,
} from "lucide-react"
import { formatTokens, formatUsd, type EngineApiClient } from "../api"
import { toast } from "../toast"
import type { SanitizedAccount } from "../types"
import {
  AccountApiBillingView,
  AccountQuotaGroupsView,
  formatCurrencyBalance,
  HealthBadge,
  isApiKeyAccount,
  PanelCard,
  ProviderBadge,
  QuotaBar,
  SubscriptionBadge,
} from "./Logo"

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
    }
  >
  stats24h: {
    requests: number
    successes: number
    inputTokens: number
    outputTokens: number
    costUsd: number
    costUsdExact?: number
    avgLatencyMs: number
  }
  singbox: { available: boolean; running: boolean; version: string | null; activeNodes: unknown[] }
  opencode: { enabled: boolean; available: boolean; url: string }
}

export function DashboardView({
  client,
  onNavigate,
}: {
  client: EngineApiClient
  onNavigate: (tab: "accounts" | "proxies" | "workspace" | "gateway") => void
}) {
  const [data, setData] = useState<OverviewData | null>(null)
  const [loading, setLoading] = useState(true)
  const [refreshingAll, setRefreshingAll] = useState(false)

  async function load() {
    setLoading(true)
    try {
      const res = await client.get<OverviewData>("/api/dashboard/overview")
      setData(res)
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
      if (event.type === "account.updated") {
        load().catch(() => {})
      }
    })
    return () => {
      clearInterval(timer)
      unsubscribe()
    }
  }, [client])

  async function handleRefreshAllQuotas() {
    setRefreshingAll(true)
    const tid = toast.loading("Обновление квот и балансов...")
    try {
      await client.post("/api/accounts/refresh-all")
      await load()
      toast.success("Квоты и балансы обновлены", { id: tid })
    } catch (err) {
      toast.error(err, { id: tid })
    } finally {
      setRefreshingAll(false)
    }
  }

  if (loading && !data) {
    return (
      <div className="h-full flex items-center justify-center text-sm text-zinc-400">
        Загрузка телеметрии квот и аккаунтов...
      </div>
    )
  }

  if (!data) return null

  const successRate =
    data.stats24h.requests > 0
      ? Math.round((data.stats24h.successes / data.stats24h.requests) * 100)
      : 100

  return (
    <div className="h-full overflow-y-auto p-6 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-white tracking-tight">Обзор пула и квот</h1>
          <p className="text-xs text-zinc-400 mt-0.5">
            Подписки, API-ключи, прокси и рантайм
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={refreshingAll}
            onClick={handleRefreshAllQuotas}
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-violet-600/20 hover:bg-violet-600/30 border border-violet-500/30 text-xs font-medium text-violet-200 transition cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshingAll ? "animate-spin" : ""}`} />
            Обновить квоты всех аккаунтов
          </button>
          <button
            type="button"
            onClick={() => onNavigate("workspace")}
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-white/[0.06] hover:bg-white/[0.1] border border-white/[0.08] text-xs font-medium text-zinc-100 transition cursor-pointer"
          >
            <Zap className="w-3.5 h-3.5 text-cyan-400" />
            Открыть агентский чат
          </button>
        </div>
      </div>

      {/* KPI Hero Row */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="rounded-2xl border border-white/[0.08] bg-gradient-to-br from-[#141524] to-[#0f101a] p-4">
          <div className="flex items-center justify-between text-xs text-zinc-400">
            <span>Активные аккаунты</span>
            <Users className="w-4 h-4 text-violet-400" />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-2xl font-bold text-white">{data.summary.healthyAccounts}</span>
            <span className="text-xs text-zinc-500">/ {data.summary.totalAccounts} всего</span>
          </div>
          <div className="mt-2 flex items-center gap-2 text-[11px]">
            <span className="text-amber-300">{data.summary.rateLimitedAccounts} в 429</span>
            <span className="text-zinc-600">·</span>
            <span className="text-rose-300">{data.summary.forbiddenAccounts} в 403</span>
          </div>
        </div>

        <div className="rounded-2xl border border-white/[0.08] bg-gradient-to-br from-[#141524] to-[#0f101a] p-4">
          <div className="flex items-center justify-between text-xs text-zinc-400">
            <span>Смежный каталог моделей</span>
            <Layers className="w-4 h-4 text-cyan-400" />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-2xl font-bold text-white">{data.summary.totalModels}</span>
            <span className="text-xs text-zinc-500">доступных моделей</span>
          </div>
          <div className="mt-2 text-[11px] text-cyan-300">
            OpenAI · Anthropic · Gemini API шлюз
          </div>
        </div>

        <div className="rounded-2xl border border-white/[0.08] bg-gradient-to-br from-[#141524] to-[#0f101a] p-4">
          <div className="flex items-center justify-between text-xs text-zinc-400">
            <span>Трафик за 24ч</span>
            <Activity className="w-4 h-4 text-emerald-400" />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-2xl font-bold text-white">{data.stats24h.requests}</span>
            <span className="text-xs text-zinc-500">запросов</span>
            <span className="text-xs text-emerald-300">{successRate}% OK</span>
          </div>
          <div className="mt-2 text-[11px] text-zinc-400 font-mono">
            {formatTokens(data.stats24h.inputTokens + data.stats24h.outputTokens)} tok ·{" "}
            <span className="text-emerald-300">{formatUsd(data.stats24h.costUsd, data.stats24h.costUsdExact)}</span> ·{" "}
            {data.stats24h.avgLatencyMs}ms
          </div>
        </div>

        <div className="rounded-2xl border border-white/[0.08] bg-gradient-to-br from-[#141524] to-[#0f101a] p-4">
          <div className="flex items-center justify-between text-xs text-zinc-400">
            <span>Сеть, sing-box & ПК Bridge</span>
            <Shield className="w-4 h-4 text-indigo-400" />
          </div>
          <div className="mt-2 flex items-center gap-2">
            <span className="text-2xl font-bold text-white">{data.summary.healthyProxies}</span>
            <span className="text-xs text-zinc-500">/ {data.summary.totalProxies} прокси</span>
          </div>
          <div className="mt-2 flex items-center gap-2 text-[11px]">
            <span className={data.singbox.running ? "text-emerald-300" : "text-zinc-400"}>
              sing-box: {data.singbox.running ? `${data.singbox.activeNodes.length} нод` : "idle"}
            </span>
            <span className="text-zinc-600">·</span>
            <span className={data.summary.pcOnline ? "text-cyan-300" : "text-zinc-500"}>
              ПК: {data.summary.pcOnline ? "Online" : "Offline"}
            </span>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Smart Best Account Recommendation (Antigravity-Manager Signature Card!) */}
        <PanelCard
          title="Рекомендуемый лучший аккаунт"
          subtitle="Автоподбор по запасу квоты, тарифу и стабильности"
          action={<Award className="w-4 h-4 text-amber-400" />}
          className="lg:col-span-1"
        >
          {data.bestRecommendedAccount ? (
            <div className="space-y-4">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="text-base font-semibold text-white">
                    {data.bestRecommendedAccount.label}
                  </div>
                  <div className="text-xs text-zinc-400 mt-0.5">
                    {data.bestRecommendedAccount.email || data.bestRecommendedAccount.credentialSummary.secretHint}
                  </div>
                </div>
                <ProviderBadge provider={data.bestRecommendedAccount.provider} />
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <HealthBadge status={data.bestRecommendedAccount.healthStatus} />
                <SubscriptionBadge
                  name={data.bestRecommendedAccount.subscriptionName}
                  tier={data.bestRecommendedAccount.tier}
                />
              </div>

              {isApiKeyAccount(data.bestRecommendedAccount) ? (
                <AccountApiBillingView
                  billing={data.bestRecommendedAccount.billing || data.bestRecommendedAccount.quota.billing}
                />
              ) : (
                <AccountQuotaGroupsView
                  groups={data.bestRecommendedAccount.quota.groups}
                  fallbackOverall={data.bestRecommendedAccount.quota.overallRemainingPct}
                  fallbackFiveHour={data.bestRecommendedAccount.quota.fiveHourRemainingPct}
                  fallbackWeekly={data.bestRecommendedAccount.quota.weeklyRemainingPct}
                />
              )}

              <div className="text-[11px] text-zinc-400 flex items-center justify-between pt-2 border-t border-white/[0.06]">
                <span>Запросов: {data.bestRecommendedAccount.totalRequests}</span>
                <span>Токенов: {formatTokens(data.bestRecommendedAccount.totalTokens)}</span>
              </div>
            </div>
          ) : (
            <div className="py-6 text-center space-y-3">
              <p className="text-xs text-zinc-400">Пока нет подключённых аккаунтов или API-ключей.</p>
              <button
                type="button"
                onClick={() => onNavigate("accounts")}
                className="px-3.5 py-2 rounded-xl bg-violet-600 hover:bg-violet-500 text-xs font-semibold text-white cursor-pointer"
              >
                Добавить первый аккаунт
              </button>
            </div>
          )}
        </PanelCard>

        {/* Provider Quota & API Balance Matrix */}
        <PanelCard
          title="Провайдеры"
          subtitle="Квоты подписок, балансы API и статус"
          className="lg:col-span-2"
        >
          {Object.keys(data.providerStats).length === 0 ? (
            <div className="py-10 text-center text-xs text-zinc-500">
              Добавьте подписки или API-ключи во вкладке «Аккаунты».
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 max-h-[380px] overflow-y-auto pr-1">
              {Object.entries(data.providerStats).map(([provider, st]) => (
                <div
                  key={provider}
                  className="rounded-xl border border-white/[0.07] bg-[#0b0c12] p-3.5 space-y-2.5"
                >
                  <div className="flex items-center justify-between">
                    <ProviderBadge provider={provider} />
                    <span className="text-xs text-zinc-400">
                      <strong className="text-zinc-100">{st.healthy}</strong> / {st.total} OK
                    </span>
                  </div>
                  {st.isApiOnly ? (
                    <div className="flex items-center justify-between rounded-lg bg-white/[0.03] border border-white/[0.05] px-2.5 py-1.5 text-[11px]">
                      <span className="text-zinc-400">
                        {typeof st.balanceAmount === "number" ? "Баланс API" : "API (PAYG)"}
                      </span>
                      <span className="font-mono font-medium text-emerald-300">
                        {typeof st.balanceAmount === "number"
                          ? formatCurrencyBalance(st.balanceAmount, st.balanceCurrency || "USD")
                          : formatUsd(st.spentUsd ?? 0)}
                      </span>
                    </div>
                  ) : (
                    <QuotaBar label="Средняя квота" pct={st.avgQuotaPct ?? 100} />
                  )}
                  <div className="flex items-center justify-between text-[11px] text-zinc-500">
                    <span>
                      {st.isApiOnly
                        ? `Расход: ${formatUsd(st.spentUsd ?? 0)} · ${formatTokens(st.totalTokens)} tok`
                        : `Токенов: ${formatTokens(st.totalTokens)}`}
                    </span>
                    {st.rateLimited > 0 && <span className="text-amber-300">{st.rateLimited} × 429</span>}
                    {st.forbidden > 0 && <span className="text-rose-300">{st.forbidden} × 403</span>}
                  </div>
                </div>
              ))}
            </div>
          )}
        </PanelCard>
      </div>

      {/* Runtime Engines Strip */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <PanelCard
          title="Server Agent Runtime"
          action={<Cpu className="w-4 h-4 text-violet-400" />}
        >
          <div className="flex items-center justify-between text-xs">
            <span className="text-zinc-400">OpenCode Daemon ({data.opencode.url})</span>
            <span
              className={`px-2 py-0.5 rounded-full text-[11px] font-medium ${
                data.opencode.available
                  ? "bg-emerald-500/15 text-emerald-300"
                  : "bg-zinc-700/40 text-zinc-300"
              }`}
            >
              {data.opencode.available ? "OpenCode Online" : "Native Engine Active"}
            </span>
          </div>
        </PanelCard>

        <PanelCard
          title="Local PC Bridge"
          action={<MonitorCheck className="w-4 h-4 text-cyan-400" />}
        >
          <div className="flex items-center justify-between text-xs">
            <span className="text-zinc-400">Состояние туннеля ПК</span>
            <span
              className={`px-2 py-0.5 rounded-full text-[11px] font-medium ${
                data.summary.pcOnline
                  ? "bg-cyan-500/15 text-cyan-300"
                  : "bg-zinc-700/40 text-zinc-400"
              }`}
            >
              {data.summary.pcOnline ? "PC Online" : "PC Offline"}
            </span>
          </div>
          {data.summary.pendingPcApprovals > 0 && (
            <p className="text-[11px] text-amber-300 mt-2">
              Ожидающих подтверждений: <strong>{data.summary.pendingPcApprovals}</strong>
            </p>
          )}
        </PanelCard>
      </div>
    </div>
  )
}
