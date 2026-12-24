import type { ReactNode } from "react"
import { Server } from "lucide-react"
import {
  formatAmountInDisplayCurrency,
  formatTokens,
  formatUsd,
  PROVIDER_COLORS,
  useDisplayCurrency,
} from "../api"
import { getLang, tr, useI18n } from "../i18n"
import type { AccountBillingState, QuotaGroup } from "../types"

function localizeQuotaLabel(label: string): string {
  if (getLang() !== "en") return label
  const exact: Record<string, string> = {
    "Лимит 5ч": "5h Limit",
    "5-часовой лимит": "5h Limit",
    "Недельный лимит": "Weekly Limit",
    "Месячный лимит": "Monthly Limit",
    "Месячная квота": "Monthly Quota",
    "Дневной лимит": "Daily Limit",
    "Общая квота": "Overall Quota",
    "Сессионный лимит": "Session Limit",
    "Кредиты AI": "AI Credits",
    "Запросы": "Requests",
  }
  return exact[label] || label
}

export function LessgravityLogo({ size = 28 }: { size?: number }) {
  return (
    <img
      src="./icon.png"
      alt="Lessgravity"
      width={size}
      height={size}
      draggable={false}
      className="shrink-0 lg-brand-logo object-contain select-none"
    />
  )
}

export function ProviderBadge({ provider }: { provider: string }) {
  const c = PROVIDER_COLORS[provider] || {
    bg: "bg-zinc-700/30",
    text: "text-zinc-300",
    border: "border-zinc-600/30",
    label: provider,
  }
  return (
    <span
      className={`inline-flex items-center px-2 py-0.5 text-[11px] font-medium rounded-md border ${c.bg} ${c.text} ${c.border}`}
    >
      {c.label}
    </span>
  )
}

export function HealthBadge({ status }: { status: string }) {
  const styles: Record<string, string> = {
    healthy: "bg-emerald-500/15 text-emerald-300 border-emerald-500/30",
    rate_limited: "bg-amber-500/15 text-amber-300 border-amber-500/30",
    forbidden_403: "bg-rose-500/15 text-rose-300 border-rose-500/30",
    expired_401: "bg-orange-500/15 text-orange-300 border-orange-500/30",
    degraded: "bg-amber-500/15 text-amber-300 border-amber-500/30",
    blocked: "bg-rose-500/15 text-rose-300 border-rose-500/30",
    error: "bg-rose-500/15 text-rose-300 border-rose-500/30",
    disabled: "bg-zinc-500/15 text-zinc-400 border-zinc-500/30",
    unchecked: "bg-zinc-500/15 text-zinc-300 border-zinc-500/30",
  }
  const labels: Record<string, string> = {
    healthy: "Healthy",
    rate_limited: "429 Cooldown",
    forbidden_403: "403 Forbidden",
    expired_401: "401 Expired",
    degraded: "Degraded",
    blocked: "Geo-Blocked",
    error: "Error",
    disabled: "Disabled",
    unchecked: "Unchecked",
  }
  return (
    <span
      className={`inline-flex items-center gap-1.5 px-2 py-0.5 text-[11px] font-medium rounded-full border ${styles[status] || styles.unchecked}`}
    >
      <span
        className={`w-1.5 h-1.5 rounded-full ${
          status === "healthy"
            ? "bg-emerald-400"
            : status === "rate_limited" || status === "degraded"
              ? "bg-amber-400"
              : status === "unchecked" || status === "disabled"
                ? "bg-zinc-400"
                : "bg-rose-400"
        }`}
      />
      {labels[status] || status}
    </span>
  )
}

export function QuotaBar({ pct, label, compact }: { pct: number; label?: string; compact?: boolean }) {
  const clamped = Math.max(0, Math.min(100, Math.round(pct)))
  const barColor =
    clamped >= 60
      ? "from-emerald-500 to-cyan-400"
      : clamped >= 25
        ? "from-amber-500 to-yellow-400"
        : "from-rose-600 to-orange-500"

  return (
    <div className="w-full">
      {!compact && (
        <div className="flex items-center justify-between text-[11px] mb-1">
          <span className="text-zinc-400">{label || "Quota"}</span>
          <span className="font-mono font-medium text-zinc-200">{clamped}%</span>
        </div>
      )}
      <div className="w-full h-1.5 rounded-full bg-white/[0.07] overflow-hidden">
        <div
          className={`h-full rounded-full bg-gradient-to-r ${barColor} transition-all duration-500`}
          style={{ width: `${clamped}%` }}
        />
      </div>
    </div>
  )
}

export function SubscriptionBadge({ name, tier }: { name?: string; tier?: string }) {
  const raw = (name || tier || "").trim()
  if (!raw) return null
  const label = raw === "API Key (PAYG)" || raw.toLowerCase() === "payg" ? "API Key" : raw
  const lower = `${label} ${tier || ""}`.toLowerCase()
  const style =
    lower.includes("local") || lower.includes("локаль")
      ? "bg-emerald-500/18 text-emerald-200 border-emerald-400/40"
      : lower.includes("ultra")
        ? "bg-amber-500/18 text-amber-200 border-amber-400/40"
        : lower.includes("max")
          ? "bg-orange-500/18 text-orange-200 border-orange-400/40"
          : lower.includes("pro")
            ? "bg-sky-500/18 text-sky-200 border-sky-400/40"
            : lower.includes("plus")
              ? "bg-emerald-500/18 text-emerald-200 border-emerald-400/40"
              : lower.includes("team") || lower.includes("enterprise") || lower.includes("business")
                ? "bg-indigo-500/18 text-indigo-200 border-indigo-400/40"
                : lower.includes("api") || lower.includes("payg")
                  ? "bg-cyan-500/15 text-cyan-200 border-cyan-500/35"
                  : lower.includes("free")
                    ? "bg-zinc-600/20 text-zinc-300 border-zinc-500/35"
                    : "bg-violet-500/15 text-violet-200 border-violet-500/35"

  return (
    <span
      className={`inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-semibold rounded-md border ${style}`}
    >
      <span className="text-[10px] opacity-80">✦</span>
      {label}
    </span>
  )
}

export function formatResetCountdown(resetAt?: string | null): string | null {
  if (!resetAt) return null
  const target = Date.parse(resetAt)
  if (!Number.isFinite(target)) return null
  const en = getLang() === "en"
  const diffMs = target - Date.now()
  if (diffMs <= 60_000) return en ? "Resets soon" : "Сброс скоро"
  const totalMin = Math.floor(diffMs / 60_000)
  const days = Math.floor(totalMin / (60 * 24))
  const hours = Math.floor((totalMin % (60 * 24)) / 60)
  const mins = totalMin % 60
  if (days > 0) return en ? `Resets in ${days}d ${hours}h` : `Сброс через ${days}д ${hours}ч`
  if (hours > 0) return en ? `Resets in ${hours}h ${mins}m` : `Сброс через ${hours}ч ${mins}м`
  return en ? `Resets in ${mins}m` : `Сброс через ${mins}м`
}

export function QuotaRing({
  pct,
  size = 20,
  showValue = false,
  strokeWidth,
  title,
}: {
  pct: number
  size?: number
  showValue?: boolean
  strokeWidth?: number
  title?: string
}) {
  const clamped = Math.max(0, Math.min(100, Math.round(pct)))
  const stroke = strokeWidth ?? (showValue ? Math.max(3.2, Number((size * 0.085).toFixed(2))) : 2.6)
  const radius = (size - stroke) / 2
  const circ = 2 * Math.PI * radius
  const dashOffset = circ * (1 - clamped / 100)
  const color = clamped >= 50 ? "#e6e6ee" : clamped >= 20 ? "#c89b4b" : "#df5964"

  if (!showValue) {
    return (
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="-rotate-90 shrink-0">
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke="rgba(255,255,255,0.12)"
          strokeWidth={stroke}
        />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke={color}
          strokeWidth={stroke}
          strokeDasharray={circ}
          strokeDashoffset={dashOffset}
          strokeLinecap="round"
        />
      </svg>
    )
  }

  const fontSize = Math.max(9.5, Math.round(size * (clamped >= 100 ? 0.235 : 0.275)))
  const valueTone =
    clamped <= 0 ? "text-rose-300" : clamped < 20 ? "text-rose-200" : clamped < 50 ? "text-amber-200" : "text-white"

  return (
    <div
      title={title ?? tr(`Общая квота аккаунта: ${clamped}%`, `Overall account quota: ${clamped}%`)}
      style={{ width: size, height: size }}
      className="relative inline-flex items-center justify-center shrink-0 select-none"
    >
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="-rotate-90 block">
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="rgba(255,255,255,0.025)"
          stroke="rgba(255,255,255,0.10)"
          strokeWidth={stroke}
        />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke={color}
          strokeWidth={stroke}
          strokeDasharray={circ}
          strokeDashoffset={dashOffset}
          strokeLinecap="round"
        />
      </svg>
      <span
        style={{ fontSize }}
        className={`absolute inset-0 flex items-center justify-center font-mono font-bold tabular-nums leading-none tracking-tight ${valueTone}`}
      >
        {clamped}%
      </span>
    </div>
  )
}

export function AccountQuotaGroupsView({
  groups,
  fallbackOverall,
  fallbackFiveHour,
  fallbackWeekly,
}: {
  groups?: QuotaGroup[]
  fallbackOverall?: number
  fallbackFiveHour?: number
  fallbackWeekly?: number
}) {
  const { L } = useI18n()
  if (!groups || groups.length === 0) {
    return (
      <div className="space-y-2">
        <QuotaBar label={L("Общая квота", "Overall Quota")} pct={fallbackOverall ?? 100} />
        {typeof fallbackFiveHour === "number" && (
          <QuotaBar label={L("Лимит 5ч", "5h Limit")} pct={fallbackFiveHour} />
        )}
        {typeof fallbackWeekly === "number" && fallbackWeekly < 100 && (
          <QuotaBar label={L("Недельный лимит", "Weekly Limit")} pct={fallbackWeekly} />
        )}
      </div>
    )
  }

  return (
    <div className="space-y-2.5">
      {groups.map((group) => (
        <div
          key={group.id}
          className="rounded-xl border border-white/[0.06] bg-[#0b0c13]/90 px-3 py-2.5 space-y-2"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-semibold text-zinc-100 truncate">
              {localizeQuotaLabel(group.displayName)}
            </span>
            {group.models && group.models.length > 0 && (
              <span
                className="text-[10px] text-zinc-500 truncate max-w-[145px]"
                title={group.models.join(", ")}
              >
                {group.models.slice(0, 2).join(", ")}
              </span>
            )}
          </div>
          <div className="space-y-2">
            {group.windows.map((win) => {
              const countdown = formatResetCountdown(win.resetAt)
              return (
                <div key={win.id} className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-[11px] text-zinc-300 leading-tight">
                      {localizeQuotaLabel(win.label)}
                    </div>
                    {countdown && (
                      <div className="text-[10px] text-zinc-500 leading-tight mt-0.5">{countdown}</div>
                    )}
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {win.unlimited ? (
                      <span className="text-[11px] font-mono font-medium text-zinc-200">∞</span>
                    ) : typeof win.limit === "number" && win.limit > 0 ? (
                      <div className="text-right">
                        <div
                          className={`text-[11px] font-mono font-medium leading-tight ${
                            (win.remaining ?? 0) <= 0 ? "text-rose-300" : "text-zinc-100"
                          }`}
                          title={L(
                            `Израсходовано ${Math.round(win.used ?? 0)} из ${Math.round(win.limit)}`,
                            `Used ${Math.round(win.used ?? 0)} of ${Math.round(win.limit)}`
                          )}
                        >
                          {(win.remaining ?? 0) <= 0 ? "0" : Math.round(win.remaining ?? 0)} / {Math.round(win.limit)}
                          {win.unit
                            ? ` ${win.unit === "AI credits" ? L("кред.", "cr.") : win.unit}`
                            : ""}
                          <span className="text-zinc-500">{L(" ост.", " left")}</span>
                        </div>
                        <div className="text-[9px] font-mono text-zinc-500 leading-tight">
                          {(win.remaining ?? 0) <= 0
                            ? L("кредиты исчерпаны", "credits exhausted")
                            : L(
                                `использовано ${Math.round(win.used ?? 0)} · ${Math.round(win.remainingPct)}%`,
                                `used ${Math.round(win.used ?? 0)} · ${Math.round(win.remainingPct)}%`
                              )}
                        </div>
                      </div>
                    ) : (
                      <span className="text-[11px] font-mono font-medium text-zinc-200">
                        {Math.round(win.remainingPct)}%
                      </span>
                    )}
                    <QuotaRing pct={win.unlimited ? 100 : win.remainingPct} size={18} />
                  </div>
                </div>
              )
            })}
          </div>
        </div>
      ))}
    </div>
  )
}

export function isApiKeyAccount(acc: { authType?: string | null }): boolean {
  return acc.authType === "api_key" || acc.authType === "relay"
}

export function isLocalEndpointUrl(url?: string | null): boolean {
  if (!url) return false
  try {
    const trimmed = url.trim()
    if (!trimmed) return false
    const u = new URL(/^https?:\/\//i.test(trimmed) ? trimmed : `http://${trimmed}`)
    const h = u.hostname.toLowerCase().replace(/^\[|\]$/g, "")
    if (
      h === "localhost" ||
      h === "::1" ||
      h === "0.0.0.0" ||
      h === "host.docker.internal" ||
      h === "gateway.docker.internal" ||
      h.endsWith(".local") ||
      h.endsWith(".lan")
    ) {
      return true
    }
    if (/^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(h)) return true
    if (/^10\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(h)) return true
    if (/^192\.168\.\d{1,3}\.\d{1,3}$/.test(h)) return true
    const m172 = /^172\.(\d{1,3})\.\d{1,3}\.\d{1,3}$/.exec(h)
    if (m172) {
      const second = Number(m172[1])
      if (second >= 16 && second <= 31) return true
    }
    return false
  } catch {
    return false
  }
}

export function isLocalApiAccount(acc: {
  provider?: string | null
  authType?: string | null
  subscriptionName?: string | null
  credentialSummary?: { baseUrl?: string | null } | null
  quota?: { subscriptionName?: string | null; overallRemainingPct?: number } | null
}): boolean {
  if (isLocalEndpointUrl(acc.credentialSummary?.baseUrl)) return true
  const sub = (acc.subscriptionName || acc.quota?.subscriptionName || "").trim().toLowerCase()
  if (sub.startsWith("local api") || sub.startsWith("локальн")) return true
  return false
}

export function formatLocalEndpointUrl(url?: string | null): string {
  if (!url) return ""
  const trimmed = url.trim()
  if (!trimmed) return ""
  try {
    const u = new URL(/^https?:\/\//i.test(trimmed) ? trimmed : `http://${trimmed}`)
    const rawHost = u.hostname.toLowerCase()
    const displayHost =
      rawHost === "host.docker.internal" || rawHost === "gateway.docker.internal"
        ? "127.0.0.1"
        : u.hostname
    const portPart = u.port ? `:${u.port}` : ""
    const cleanPath = u.pathname.replace(/\/+$/, "").replace(/\/v1$/i, "")
    const prefix = u.protocol === "https:" ? "https://" : ""
    return `${prefix}${displayHost}${portPart}${cleanPath}`
  } catch {
    return trimmed.replace(/^http:\/\//i, "").replace(/\/v1\/?$/i, "").replace(/\/+$/, "")
  }
}

export function AccountLocalServerView({
  account,
}: {
  account: {
    credentialSummary?: { baseUrl?: string | null } | null
    totalRequests?: number
    totalTokens?: number
    stats?: { totalRequests?: number; totalTokens?: number }
  }
}) {
  const { L } = useI18n()
  const rawBaseUrl = account.credentialSummary?.baseUrl || ""
  const endpoint = formatLocalEndpointUrl(rawBaseUrl)
  const totalRequests = account.totalRequests ?? account.stats?.totalRequests ?? 0
  const totalTokens = account.totalTokens ?? account.stats?.totalTokens ?? 0

  return (
    <div className="rounded-xl border border-emerald-500/15 bg-[#0b0c13]/90 px-3 py-2.5 space-y-2.5">
      <div className="flex items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-zinc-200 min-w-0">
          <Server className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
          <span className="truncate">{L("Локальный сервер", "Local Server")}</span>
        </span>
        <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-medium bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 shrink-0">
          {L("Бесплатно · без лимитов", "Free · unlimited")}
        </span>
      </div>

      {endpoint && (
        <div className="flex items-center justify-between gap-2 rounded-lg bg-white/[0.03] border border-white/[0.05] px-2.5 py-1.5">
          <span className="text-[11px] font-mono text-zinc-300 truncate" title={rawBaseUrl || endpoint}>
            {endpoint}
          </span>
          <span className="text-[10px] font-medium text-teal-300/90 bg-teal-500/12 border border-teal-500/25 px-1.5 py-0.5 rounded shrink-0">
            {L("Напрямую", "Direct")}
          </span>
        </div>
      )}

      <div className="grid grid-cols-2 gap-2 pt-2 border-t border-white/[0.05]">
        <div>
          <div className="text-[10px] text-zinc-500">{L("Запросов", "Requests")}</div>
          <div className="text-xs font-mono font-medium text-zinc-200 mt-0.5 tabular-nums">
            {totalRequests}
          </div>
        </div>
        <div className="text-right">
          <div className="text-[10px] text-zinc-500">{L("Токенов", "Tokens")}</div>
          <div className="text-xs font-mono font-medium text-zinc-200 mt-0.5 tabular-nums">
            {formatTokens(totalTokens)}
          </div>
        </div>
      </div>
    </div>
  )
}

export function formatCurrencyBalance(amount: number, currency?: string): string {
  const cur = (currency || "USD").toUpperCase()
  const decimals = amount > 0 && amount < 0.1 ? 3 : 2
  const num = amount.toFixed(decimals)
  if (cur === "USD") return `$${num}`
  if (cur === "CNY" || cur === "RMB") return `¥${num}`
  if (cur === "EUR") return `€${num}`
  if (cur === "RUB") return `${num} ₽`
  if (cur === "GBP") return `£${num}`
  return `${num} ${cur}`
}

export function AccountApiBillingView({
  billing,
}: {
  billing?: AccountBillingState | null
}) {
  const { L } = useI18n()
  const { currency: displayCurrency } = useDisplayCurrency()
  const spentUsd = billing?.spentUsd ?? 0
  const spent24hUsd = billing?.spent24hUsd ?? 0
  const req24h = billing?.requests24h ?? 0
  const hasBalance = typeof billing?.balanceAmount === "number" && Number.isFinite(billing.balanceAmount)
  const balanceVal = hasBalance ? (billing!.balanceAmount as number) : null
  const nativeCurrency = (billing?.balanceCurrency || "USD").toUpperCase() === "RMB"
    ? "CNY"
    : (billing?.balanceCurrency || "USD").toUpperCase()
  const differsFromDisplay = nativeCurrency !== displayCurrency
  const observedNative =
    typeof billing?.apiObservedSpentNative === "number" && billing.apiObservedSpentNative > 0
      ? billing.apiObservedSpentNative
      : null
  const spentNativeTotal = observedNative ?? billing?.spentNative ?? spentUsd
  const spentNative24h = billing?.spent24hNative ?? spent24hUsd
  const budget = billing?.monthlyBudgetUsd ?? null
  const budgetUsedPct = budget && budget > 0 ? Math.min(100, Math.round((spentUsd / budget) * 100)) : null
  const rl = billing?.rateLimit
  const hasRateLimits = Boolean(
    rl &&
      (rl.requestsLimit != null ||
        rl.requestsRemaining != null ||
        rl.tokensLimit != null ||
        rl.tokensRemaining != null)
  )

  const balanceColor =
    billing?.balanceAvailable === false || (balanceVal !== null && balanceVal <= 0)
      ? "text-rose-300"
      : balanceVal !== null && balanceVal < 1
        ? "text-amber-300"
        : "text-emerald-300"

  const showBreakdown =
    hasBalance &&
    typeof billing?.toppedUpBalance === "number" &&
    typeof billing?.grantedBalance === "number" &&
    (billing.toppedUpBalance > 0 || billing.grantedBalance > 0)

  return (
    <div className="rounded-xl border border-white/[0.06] bg-[#0b0c13]/90 px-3 py-2.5 space-y-2.5">
      {/* Live API Balance */}
      <div className="space-y-1">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] text-zinc-400">{L("Баланс", "Balance")}</span>
          {hasBalance && balanceVal !== null ? (
            <span
              className={`text-sm font-mono font-semibold ${balanceColor}`}
              title={
                differsFromDisplay
                  ? L(
                      `Оригинал API: ${formatCurrencyBalance(balanceVal, nativeCurrency)}`,
                      `Original API: ${formatCurrencyBalance(balanceVal, nativeCurrency)}`
                    )
                  : undefined
              }
            >
              {formatAmountInDisplayCurrency(balanceVal, nativeCurrency)}
            </span>
          ) : billing?.balanceAvailable === false ? (
            <span className="text-[11px] font-medium text-rose-300">
              {L("Нет средств", "No balance")}
            </span>
          ) : (
            <span className="text-[11px] font-medium text-zinc-300">
              {L("Оплата по токенам", "Pay-as-you-go")}
            </span>
          )}
        </div>
        {showBreakdown && (
          <div className="flex items-center justify-between text-[10px] text-zinc-500 font-mono">
            <span>
              {L("Пополнено:", "Topped up:")} {formatAmountInDisplayCurrency(billing!.toppedUpBalance!, nativeCurrency)}
            </span>
            <span>
              {L("Бонус:", "Bonus:")} {formatAmountInDisplayCurrency(billing!.grantedBalance!, nativeCurrency)}
            </span>
          </div>
        )}
      </div>

      {/* Real Spend Metrics (converted to globally selected DisplayCurrency) */}
      <div className="grid grid-cols-2 gap-2 pt-2 border-t border-white/[0.05]">
        <div>
          <div className="text-[10px] text-zinc-500">{L("За 24ч", "Last 24h")}</div>
          <div className="text-xs font-mono font-medium text-zinc-200 mt-0.5">
            {nativeCurrency !== "USD"
              ? formatAmountInDisplayCurrency(spentNative24h, nativeCurrency)
              : formatUsd(spent24hUsd)}
            {req24h > 0 && <span className="text-[10px] text-zinc-500 ml-1">· {req24h}</span>}
          </div>
        </div>
        <div className="text-right">
          <div className="text-[10px] text-zinc-500">
            {observedNative !== null
              ? L("Списано (API)", "Charged (API)")
              : L("Всего потрачено", "Total spent")}
          </div>
          <div className="text-xs font-mono font-medium text-zinc-200 mt-0.5">
            {nativeCurrency !== "USD"
              ? formatAmountInDisplayCurrency(spentNativeTotal, nativeCurrency)
              : formatUsd(spentUsd)}
          </div>
        </div>
      </div>

      {/* Optional Monthly Budget Bar */}
      {budget && budget > 0 && budgetUsedPct !== null && (
        <div className="pt-2 border-t border-white/[0.05] space-y-1">
          <div className="flex items-center justify-between text-[10px]">
            <span className="text-zinc-400">{L("Бюджет / мес", "Monthly budget")}</span>
            <span className="font-mono text-zinc-200">
              {formatUsd(spentUsd)} / {formatUsd(budget)}
            </span>
          </div>
          <div className="w-full h-1.5 rounded-full bg-white/[0.07] overflow-hidden">
            <div
              className={`h-full rounded-full bg-gradient-to-r transition-all duration-500 ${
                budgetUsedPct >= 90
                  ? "from-rose-600 to-orange-500"
                  : budgetUsedPct >= 65
                    ? "from-amber-500 to-yellow-400"
                    : "from-cyan-500 to-emerald-400"
              }`}
              style={{ width: `${budgetUsedPct}%` }}
            />
          </div>
        </div>
      )}

      {/* Live Upstream Rate Limits (RPM / TPM) */}
      {hasRateLimits && rl && (
        <div className="pt-2 border-t border-white/[0.05] flex flex-wrap items-center gap-1.5 text-[10px] font-mono text-zinc-400">
          {(rl.requestsRemaining != null || rl.requestsLimit != null) && (
            <span className="px-1.5 py-0.5 rounded bg-white/[0.04] border border-white/[0.06]">
              RPM: {rl.requestsRemaining ?? "—"}
              {rl.requestsLimit != null ? `/${rl.requestsLimit}` : ""}
            </span>
          )}
          {(rl.tokensRemaining != null || rl.tokensLimit != null) && (
            <span className="px-1.5 py-0.5 rounded bg-white/[0.04] border border-white/[0.06]">
              TPM: {rl.tokensRemaining != null ? formatTokens(rl.tokensRemaining) : "—"}
              {rl.tokensLimit != null ? `/${formatTokens(rl.tokensLimit)}` : ""}
            </span>
          )}
        </div>
      )}
    </div>
  )
}

export function PanelCard({
  title,
  subtitle,
  action,
  children,
  className = "",
}: {
  title?: string
  subtitle?: string
  action?: ReactNode
  children: ReactNode
  className?: string
}) {
  return (
    <div className={`rounded-2xl border border-white/[0.08] bg-[#11121b]/90 p-5 shadow-lg shadow-black/20 ${className}`}>
      {(title || action) && (
        <div className="flex items-start justify-between gap-3 mb-4">
          <div>
            {title && <h3 className="text-sm font-semibold text-zinc-100 tracking-tight">{title}</h3>}
            {subtitle && <p className="text-xs text-zinc-400 mt-0.5">{subtitle}</p>}
          </div>
          {action}
        </div>
      )}
      {children}
    </div>
  )
}
