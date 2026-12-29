import { useMemo, useState } from "react"
import {
  formatConvertedUsd,
  formatMoney,
  PROVIDER_COLORS,
  type DisplayCurrency,
} from "../../api"
import { useI18n } from "../../i18n"
import { formatTokenCount } from "../accounts/QuotaStats"
import { ProviderBadge } from "../Logo"

export interface TimeSeriesBucket {
  key: string
  label: string
  requests: number
  inputTokens: number
  outputTokens: number
  cachedTokens: number
  tokens: number
  costUsd: number
  errors: number
  avgLatencyMs: number
}

export interface ProviderBreakdownItem {
  provider: string
  accounts: number
  healthy: number
  rateLimited: number
  forbidden: number
  isApiOnly: boolean
  avgRemainingPct: number | null
  balanceAmount: number | null
  balanceCurrency: string | null
  spentNative: number
  spent24hNative: number
  requests24h: number
  tokens24h: number
  cachedTokens24h: number
  costUsd24h: number
  requests7d: number
  tokens7d: number
  costUsd7d: number
  requestsAll?: number
  tokensAll?: number
  cachedTokensAll?: number
  costUsdAll?: number
}

export interface ModelBreakdownItem {
  model: string
  provider: string
  requests: number
  inputTokens: number
  outputTokens: number
  cachedTokens: number
  tokens: number
  costUsd: number
  avgLatencyMs: number
  requests24h: number
  tokens24h: number
  costUsd24h: number
}

/** Smooth circular radial gauge for overall subscription quota pool. */
export function QuotaRadialGauge({
  pct,
  label,
  sublabel,
  size = 112,
}: {
  pct: number
  label?: string
  sublabel?: string
  size?: number
}) {
  const { L } = useI18n()
  const resolvedLabel = label ?? L("Пул квот", "Quota pool")
  const clamped = Math.max(0, Math.min(100, Math.round(pct)))
  const stroke = 9
  const radius = (size - stroke) / 2
  const circ = 2 * Math.PI * radius
  const dashOffset = circ * (1 - clamped / 100)
  const gradId = `lg-quota-gauge-${size}-${clamped >= 60 ? "ok" : clamped >= 25 ? "warn" : "crit"}`
  const stops =
    clamped >= 60
      ? ["#5c5c68", "#b8b8c4", "#f5f5f8"]
      : clamped >= 25
        ? ["#9c732e", "#cca050", "#e6c786"]
        : ["#8a2630", "#c44550", "#e27882"]

  return (
    <div className="relative inline-flex items-center justify-center shrink-0" style={{ width: size, height: size }}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="-rotate-90">
        <defs>
          <linearGradient id={gradId} x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor={stops[0]} />
            <stop offset="55%" stopColor={stops[1]} />
            <stop offset="100%" stopColor={stops[2]} />
          </linearGradient>
        </defs>
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke="rgba(255,255,255,0.08)"
          strokeWidth={stroke}
        />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke={`url(#${gradId})`}
          strokeWidth={stroke}
          strokeDasharray={circ}
          strokeDashoffset={dashOffset}
          strokeLinecap="round"
          className="transition-all duration-700 ease-out"
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center text-center px-2">
        <span className="text-2xl font-bold text-white tabular-nums leading-none">{clamped}%</span>
        <span className="text-[9.5px] uppercase tracking-wider text-zinc-400 mt-1">{resolvedLabel}</span>
        {sublabel && <span className="text-[9px] text-zinc-500 mt-0.5 truncate max-w-[82px]">{sublabel}</span>}
      </div>
    </div>
  )
}

export type ChartMetric = "tokens" | "requests" | "cost" | "latency"

/** Interactive SVG area + bar timeline chart with hover tooltip, cache overlay & currency formatting. */
export function UsageTimelineChart({
  buckets,
  metric,
  currency,
  fxRates,
  emptyHint,
}: {
  buckets: TimeSeriesBucket[]
  metric: ChartMetric
  currency: DisplayCurrency
  fxRates?: Record<string, number> | null
  emptyHint?: string
}) {
  const { L } = useI18n()
  const resolvedEmptyHint = emptyHint ?? L("Пока нет запросов за выбранный период", "No requests for this period yet")
  const [hoverIdx, setHoverIdx] = useState<number | null>(null)

  const getValue = (b: TimeSeriesBucket) => {
    if (metric === "requests") return b.requests
    if (metric === "cost") return b.costUsd
    if (metric === "latency") return b.avgLatencyMs
    return b.tokens
  }

  const values = buckets.map(getValue)
  const maxVal = Math.max(0, ...values)
  const hasAny = maxVal > 0
  const safeMax = maxVal > 0 ? maxVal * 1.12 : 1

  const W = 680
  const H = 188
  const padL = 10
  const padR = 10
  const padT = 14
  const padB = 26
  const chartW = W - padL - padR
  const chartH = H - padT - padB

  const stepX = buckets.length > 0 ? chartW / buckets.length : chartW
  const barW = Math.max(4, Math.min(26, stepX * 0.56))

  const points = useMemo(() => {
    return buckets.map((b, i) => {
      const v = getValue(b)
      const cx = padL + i * stepX + stepX / 2
      const h = hasAny ? Math.max(v > 0 ? 3 : 0, (v / safeMax) * chartH) : 0
      const y = padT + chartH - h
      const cacheRatio = b.tokens > 0 ? Math.min(1, b.cachedTokens / b.tokens) : 0
      const cacheH = metric === "tokens" ? h * cacheRatio : 0
      return { cx, y, h, cacheH, v, b }
    })
  }, [buckets, metric, safeMax, hasAny, stepX, chartH])

  const areaPath = useMemo(() => {
    if (points.length === 0 || !hasAny) return ""
    const first = points[0]
    const last = points[points.length - 1]
    const line = points.map((p, idx) => `${idx === 0 ? "M" : "L"}${p.cx.toFixed(1)},${p.y.toFixed(1)}`).join(" ")
    return `${line} L${last.cx.toFixed(1)},${(padT + chartH).toFixed(1)} L${first.cx.toFixed(1)},${(padT + chartH).toFixed(1)} Z`
  }, [points, hasAny, chartH])

  const linePath = useMemo(() => {
    if (points.length === 0 || !hasAny) return ""
    return points.map((p, idx) => `${idx === 0 ? "M" : "L"}${p.cx.toFixed(1)},${p.y.toFixed(1)}`).join(" ")
  }, [points, hasAny])

  const palette =
    metric === "cost"
      ? { stroke: "#e2e2ea", barFrom: "#3c3c46", barTo: "#dcdce6", area: "rgba(255,255,255,0.09)" }
      : metric === "requests"
        ? { stroke: "#d4d4de", barFrom: "#35353f", barTo: "#cfcfd9", area: "rgba(255,255,255,0.08)" }
        : metric === "latency"
          ? { stroke: "#c8c8d4", barFrom: "#32323c", barTo: "#c2c2ce", area: "rgba(255,255,255,0.07)" }
          : { stroke: "#e8e8f0", barFrom: "#3a3a44", barTo: "#e8e8f0", area: "rgba(255,255,255,0.1)" }

  const activePoint = hoverIdx !== null && points[hoverIdx] ? points[hoverIdx] : null
  const labelEvery = buckets.length > 16 ? 4 : buckets.length > 9 ? 2 : 1

  const formatMetric = (b: TimeSeriesBucket) => {
    if (metric === "requests") return `${b.requests} ${L("запр.", "req")}`
    if (metric === "cost") return formatConvertedUsd(b.costUsd, currency, fxRates)
    if (metric === "latency") return b.avgLatencyMs ? `${b.avgLatencyMs} ${L("мс", "ms")}` : "—"
    return `${formatTokenCount(b.tokens)} tok`
  }

  return (
    <div className="relative select-none">
      {!hasAny && (
        <div className="absolute inset-0 flex items-center justify-center pointer-events-none z-10">
          <span className="text-xs text-zinc-500 bg-[#0d0e18]/80 px-3 py-1 rounded-full border border-white/[0.06]">
            {resolvedEmptyHint}
          </span>
        </div>
      )}

      {/* Hover Tooltip */}
      {activePoint && (
        <div
          className="pointer-events-none absolute -top-2 z-20 px-3 py-2 rounded-xl border border-white/[0.14] bg-[#0e101c]/96 backdrop-blur-xl shadow-2xl shadow-black/75 text-[11px] min-w-[175px] transition-all duration-100"
          style={{
            left: `${Math.min(72, Math.max(4, (activePoint.cx / W) * 100))}%`,
            transform: activePoint.cx / W > 0.65 ? "translateX(-70%)" : "translateX(-15%)",
          }}
        >
          <div className="flex items-center justify-between gap-3 border-b border-white/[0.07] pb-1 mb-1">
            <span className="font-mono font-semibold text-white">{activePoint.b.label}</span>
            <span className="font-mono font-semibold text-violet-300">{formatMetric(activePoint.b)}</span>
          </div>
          <div className="grid grid-cols-2 gap-x-3 gap-y-0.5 text-[10px] text-zinc-400 tabular-nums">
            <span>{L("Запросов:", "Requests:")}</span>
            <span className="text-right text-zinc-200">{activePoint.b.requests}</span>
            <span>{L("Токенов:", "Tokens:")}</span>
            <span className="text-right text-zinc-200">{formatTokenCount(activePoint.b.tokens)}</span>
            {activePoint.b.cachedTokens > 0 && (
              <>
                <span>{L("Из кэша:", "Cached:")}</span>
                <span className="text-right text-cyan-300">{formatTokenCount(activePoint.b.cachedTokens)}</span>
              </>
            )}
            <span>{L("Расход:", "Spend:")}</span>
            <span className="text-right text-zinc-100">
              {formatConvertedUsd(activePoint.b.costUsd, currency, fxRates)}
            </span>
            {activePoint.b.avgLatencyMs > 0 && (
              <>
                <span>{L("Задержка:", "Latency:")}</span>
                <span className="text-right text-zinc-200">{activePoint.b.avgLatencyMs} {L("мс", "ms")}</span>
              </>
            )}
            {activePoint.b.errors > 0 && (
              <>
                <span>{L("Ошибок:", "Errors:")}</span>
                <span className="text-right text-rose-300">{activePoint.b.errors}</span>
              </>
            )}
          </div>
        </div>
      )}

      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="w-full h-[188px] overflow-visible"
        onMouseLeave={() => setHoverIdx(null)}
      >
        <defs>
          <linearGradient id={`bar-grad-${metric}`} x1="0" y1="1" x2="0" y2="0">
            <stop offset="0%" stopColor={palette.barFrom} stopOpacity="0.65" />
            <stop offset="100%" stopColor={palette.barTo} stopOpacity="0.95" />
          </linearGradient>
          <linearGradient id={`area-grad-${metric}`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={palette.area} />
            <stop offset="100%" stopColor="rgba(0,0,0,0)" />
          </linearGradient>
        </defs>

        {/* Horizontal grid lines */}
        {[0, 0.33, 0.66, 1].map((frac) => {
          const y = padT + chartH * (1 - frac)
          return (
            <line
              key={frac}
              x1={padL}
              x2={W - padR}
              y1={y}
              y2={y}
              stroke="rgba(255,255,255,0.05)"
              strokeDasharray={frac === 0 ? undefined : "3 4"}
            />
          )
        })}

        {/* Soft area + trendline */}
        {areaPath && <path d={areaPath} fill={`url(#area-grad-${metric})`} />}
        {linePath && (
          <path
            d={linePath}
            fill="none"
            stroke={palette.stroke}
            strokeOpacity="0.4"
            strokeWidth="1.5"
            strokeLinejoin="round"
          />
        )}

        {/* Bars + interactive columns */}
        {points.map((p, i) => {
          const isHovered = hoverIdx === i
          const x = p.cx - barW / 2
          return (
            <g key={p.b.key} onMouseEnter={() => setHoverIdx(i)} className="cursor-pointer">
              <rect
                x={padL + i * stepX}
                y={padT}
                width={stepX}
                height={chartH + padB}
                fill={isHovered ? "rgba(255,255,255,0.035)" : "transparent"}
                rx={4}
              />
              {p.h > 0 && (
                <rect
                  x={x}
                  y={p.y}
                  width={barW}
                  height={p.h}
                  rx={Math.min(4, barW / 2)}
                  fill={`url(#bar-grad-${metric})`}
                  opacity={isHovered ? 1 : 0.82}
                  className="transition-all duration-300"
                />
              )}
              {/* Cached token share highlight inside bar */}
              {p.cacheH > 1.5 && (
                <rect
                  x={x}
                  y={padT + chartH - p.cacheH}
                  width={barW}
                  height={p.cacheH}
                  rx={Math.min(3, barW / 2)}
                  fill="#ffffff"
                  opacity={isHovered ? 0.45 : 0.28}
                />
              )}
              {/* Error indicator dot */}
              {p.b.errors > 0 && (
                <circle cx={p.cx} cy={Math.max(padT + 4, p.y - 5)} r={2.5} fill="#df5964" />
              )}
              {/* X-axis tick labels */}
              {(i % labelEvery === 0 || i === points.length - 1) && (
                <text
                  x={p.cx}
                  y={H - 6}
                  textAnchor="middle"
                  fill={isHovered ? "#e4e4e7" : "#71717a"}
                  fontSize="9.5"
                  fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
                >
                  {p.b.label}
                </text>
              )}
            </g>
          )
        })}
      </svg>
    </div>
  )
}

const PROVIDER_PALETTE = [
  "#f2f2f6",
  "#c4c4cf",
  "#9898a6",
  "#747482",
  "#565662",
  "#40404a",
  "#2e2e36",
  "#212128",
]

/** Interactive SVG Donut breakdown by provider. */
export function ProviderDonutChart({
  providers,
  metric,
  period = "7d",
  currency,
  fxRates,
}: {
  providers: ProviderBreakdownItem[]
  metric: "tokens" | "cost" | "requests"
  period?: "24h" | "7d" | "14d" | "all"
  currency: DisplayCurrency
  fxRates?: Record<string, number> | null
}) {
  const { L } = useI18n()
  const [activeProvider, setActiveProvider] = useState<string | null>(null)

  const items = useMemo(() => {
    const mapped = providers.map((p, idx) => {
      const value =
        period === "all"
          ? metric === "cost"
            ? p.costUsdAll ?? p.costUsd7d
            : metric === "requests"
              ? p.requestsAll ?? p.requests7d
              : p.tokensAll ?? p.tokens7d
          : period === "24h"
            ? metric === "cost"
              ? p.costUsd24h
              : metric === "requests"
                ? p.requests24h
                : p.tokens24h
            : metric === "cost"
              ? p.costUsd7d
              : metric === "requests"
                ? p.requests7d
                : p.tokens7d
      return { ...p, value, color: PROVIDER_PALETTE[idx % PROVIDER_PALETTE.length] }
    })
    const total = mapped.reduce((s, x) => s + x.value, 0)
    return {
      total,
      list: mapped.map((x) => ({ ...x, share: total > 0 ? x.value / total : 0 })),
    }
  }, [providers, metric, period])

  const size = 132
  const stroke = 16
  const r = (size - stroke) / 2
  const circ = 2 * Math.PI * r

  const segments = useMemo(() => {
    let acc = 0
    return items.list
      .filter((x) => x.share > 0)
      .map((x) => {
        const segLen = x.share * circ
        const dashOffset = -acc
        acc += segLen
        return { ...x, segLen, dashOffset }
      })
  }, [items, circ])

  const focused = activeProvider
    ? items.list.find((x) => x.provider === activeProvider) || null
    : null

  const formatMetricVal = (v: number) => {
    if (metric === "cost") return formatConvertedUsd(v, currency, fxRates)
    if (metric === "requests") return `${formatTokenCount(v)}`
    return formatTokenCount(v)
  }

  return (
    <div className="flex flex-col sm:flex-row items-center gap-4">
      <div className="relative shrink-0" style={{ width: size, height: size }}>
        <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="-rotate-90">
          <circle
            cx={size / 2}
            cy={size / 2}
            r={r}
            fill="none"
            stroke="rgba(255,255,255,0.06)"
            strokeWidth={stroke}
          />
          {segments.map((seg) => {
            const isDim = activeProvider !== null && activeProvider !== seg.provider
            return (
              <circle
                key={seg.provider}
                cx={size / 2}
                cy={size / 2}
                r={r}
                fill="none"
                stroke={seg.color}
                strokeWidth={activeProvider === seg.provider ? stroke + 3 : stroke}
                strokeDasharray={`${Math.max(1, seg.segLen - 1.5)} ${circ}`}
                strokeDashoffset={seg.dashOffset}
                opacity={isDim ? 0.3 : 0.95}
                className="transition-all duration-300 cursor-pointer"
                onMouseEnter={() => setActiveProvider(seg.provider)}
                onMouseLeave={() => setActiveProvider(null)}
              />
            )
          })}
        </svg>
        <div className="absolute inset-0 flex flex-col items-center justify-center text-center px-3 pointer-events-none">
          <div className="text-sm font-bold text-white tabular-nums leading-tight">
            {focused ? `${Math.round(focused.share * 100)}%` : formatMetricVal(items.total)}
          </div>
          <div className="text-[9.5px] text-zinc-400 truncate max-w-[80px] mt-0.5">
            {focused
              ? PROVIDER_COLORS[focused.provider]?.label || focused.provider
              : period === "all"
                ? metric === "cost"
                  ? L("за всё время", "all time")
                  : metric === "requests"
                    ? L("запросов", "all reqs")
                    : L("токенов", "all tokens")
                : period === "24h"
                  ? metric === "cost"
                    ? L("за 24ч", "last 24h")
                    : metric === "requests"
                      ? L("запросов 24ч", "24h reqs")
                      : L("токенов 24ч", "24h tokens")
                  : metric === "cost"
                    ? L("за 7 дней", "last 7d")
                    : metric === "requests"
                      ? L("запросов 7д", "7d reqs")
                      : L("токенов 7д", "7d tokens")}
          </div>
        </div>
      </div>

      <div className="flex-1 w-full min-w-0 space-y-1.5 max-h-[164px] overflow-y-auto pr-1">
        {items.list.length === 0 ? (
          <div className="text-xs text-zinc-500">{L("Нет активных провайдеров", "No active providers")}</div>
        ) : (
          items.list.map((p) => {
            const label = PROVIDER_COLORS[p.provider]?.label || p.provider
            const active = activeProvider === p.provider
            return (
              <div
                key={p.provider}
                onMouseEnter={() => setActiveProvider(p.provider)}
                onMouseLeave={() => setActiveProvider(null)}
                className={`flex items-center justify-between gap-2 px-2 py-1 rounded-lg transition cursor-default ${
                  active ? "bg-white/[0.06]" : "hover:bg-white/[0.03]"
                }`}
              >
                <div className="flex items-center gap-2 min-w-0">
                  <span
                    className="w-2.5 h-2.5 rounded-full shrink-0"
                    style={{ backgroundColor: p.color }}
                  />
                  <span className="text-xs text-zinc-200 truncate font-medium">{label}</span>
                  <span className="text-[10px] text-zinc-500 tabular-nums shrink-0">
                    {p.healthy}/{p.accounts}
                  </span>
                </div>
                <div className="flex items-center gap-2 shrink-0 font-mono text-[11px] tabular-nums">
                  <span className="text-zinc-300">{formatMetricVal(p.value)}</span>
                  <span className="text-[10px] text-zinc-500 w-8 text-right">
                    {Math.round(p.share * 100)}%
                  </span>
                </div>
              </div>
            )
          })
        )}
      </div>
    </div>
  )
}

/** Ranked horizontal usage bars for Top Models (styled after SessionResourcesModal). */
export function RankedModelBars({
  models,
  currency,
  fxRates,
  emptyLabel,
}: {
  models: ModelBreakdownItem[]
  currency: DisplayCurrency
  fxRates?: Record<string, number> | null
  emptyLabel?: string
}) {
  const { L } = useI18n()
  if (models.length === 0) {
    return (
      <div className="py-8 text-center text-xs text-zinc-500">
        {emptyLabel || L("Нет вызовов моделей за последние 14 дней", "No model calls in the last 14 days")}
      </div>
    )
  }
  const maxTok = Math.max(1, ...models.map((m) => m.tokens))

  return (
    <div className="space-y-2.5 max-h-[300px] overflow-y-auto pr-1">
      {models.map((m) => {
        const pct = Math.max(3, Math.round((m.tokens / maxTok) * 100))
        const cachePct = m.inputTokens > 0 ? Math.round((m.cachedTokens / m.inputTokens) * 100) : 0
        return (
          <div
            key={`${m.provider}:${m.model}`}
            className="rounded-xl border border-white/[0.06] bg-black/25 px-3 py-2 space-y-1.5"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 min-w-0">
                <ProviderBadge provider={m.provider} />
                <span className="text-xs font-mono font-medium text-zinc-100 truncate" title={m.model}>
                  {m.model}
                </span>
              </div>
              <div className="flex items-center gap-2 shrink-0 text-[11px] font-mono tabular-nums">
                <span className="text-zinc-200">{formatTokenCount(m.tokens)} tok</span>
                <span className="text-zinc-300">
                  {m.costUsd > 0 ? formatConvertedUsd(m.costUsd, currency, fxRates) : formatMoney(0, currency)}
                </span>
              </div>
            </div>
            <div className="w-full h-1.5 rounded-full bg-white/[0.07] overflow-hidden">
              <div
                className="h-full rounded-full bg-gradient-to-r from-violet-500 via-indigo-400 to-cyan-400 transition-all duration-500"
                style={{ width: `${pct}%` }}
              />
            </div>
            <div className="flex items-center justify-between text-[10px] text-zinc-500 tabular-nums">
              <span>
                {m.requests} {L("запр.", "req")} ({L("24ч", "24h")}: {m.requests24h})
                {cachePct > 0 ? ` · ${L("кэш", "cache")} ${cachePct}%` : ""}
              </span>
              <span>{m.avgLatencyMs > 0 ? `${L("ср.", "avg")} ${m.avgLatencyMs} ${L("мс", "ms")}` : ""}</span>
            </div>
          </div>
        )
      })}
    </div>
  )
}
