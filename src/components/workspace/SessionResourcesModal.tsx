import { useEffect, useMemo, useState } from "react"
import {
  Activity,
  ArrowDownToLine,
  ArrowUpFromLine,
  Boxes,
  Clock,
  Coins,
  Database,
  Gauge,
  Layers,
  Loader2,
  RefreshCw,
  Sparkles,
  Wrench,
  X,
  Zap,
} from "lucide-react"
import { formatMoney, formatUsd, useDisplayCurrency, type EngineApiClient } from "../../api"
import { formatTokenCount, type SessionContextStatus } from "./workspace-utils"

export interface SessionUsageStats {
  sessionId: string
  title: string
  model: string
  runtime: string
  status: string
  createdAt: string
  updatedAt: string
  firstActivityAt: string | null
  lastActivityAt: string | null
  durationMs: number
  messages: { total: number; user: number; assistant: number; tool: number }
  tokens: { input: number; output: number; cached: number; total: number }
  cost: {
    usd: number
    subscription: boolean
    mixedSubscription?: boolean
    subscriptionSteps?: number
    paidSteps?: number
  }
  steps: number
  toolCalls: { total: number; byTool: Array<{ name: string; count: number }> }
  models: Array<{ model: string; steps: number; inputTokens: number; outputTokens: number; costUsd: number }>
  providers: Array<{ provider: string; steps: number; costUsd: number }>
  accounts: Array<{ accountId: string; label: string; steps: number }>
  latency: { avgMs: number; maxMs: number; lastMs: number }
  lastStep: {
    model: string
    provider: string
    latencyMs: number
    inputTokens: number
    outputTokens: number
    cachedTokens: number
    costUsd: number
    at: string
  } | null
}

interface SessionResourcesModalProps {
  client: EngineApiClient
  sessionId: string
  sessionTitle: string
  /** Optimistic totals from the loaded messages, shown before/while the API answers. */
  fallbackTokens: number
  fallbackCostUsd: number
  context: SessionContextStatus | null
  onClose: () => void
}

const STATUS_LABEL: Record<string, string> = {
  idle: "Ожидает",
  running: "Работает",
  awaiting_pc_approval: "Ждёт подтверждения",
  awaiting_user_input: "Ждёт ответа",
  error: "Ошибка",
}

function formatDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return "—"
  const totalSec = Math.round(ms / 1000)
  const h = Math.floor(totalSec / 3600)
  const m = Math.floor((totalSec % 3600) / 60)
  const s = totalSec % 60
  if (h > 0) return `${h} ч ${m} мин`
  if (m > 0) return `${m} мин ${s} с`
  return `${s} с`
}

function formatLatency(ms: number): string {
  if (!ms) return "—"
  return ms >= 1000 ? `${(ms / 1000).toFixed(1)} с` : `${Math.round(ms)} мс`
}

function formatDateTime(iso: string | null): string {
  if (!iso) return "—"
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return "—"
  return d.toLocaleString("ru-RU", {
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  })
}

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
  tone?: "neutral" | "violet" | "emerald" | "cyan" | "amber"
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
            : "text-zinc-200"
  return (
    <div className="rounded-xl border border-white/[0.07] bg-white/[0.03] px-3 py-2.5 space-y-1">
      <div className="flex items-center gap-1.5 text-[10px] uppercase tracking-wide text-zinc-500">
        {icon}
        <span className="truncate">{label}</span>
      </div>
      <div className={`text-base font-semibold tabular-nums leading-none ${toneClass}`}>{value}</div>
      {hint && <div className="text-[10px] text-zinc-500 truncate">{hint}</div>}
    </div>
  )
}

export function SessionResourcesModal({
  client,
  sessionId,
  sessionTitle,
  fallbackTokens,
  fallbackCostUsd,
  context,
  onClose,
}: SessionResourcesModalProps) {
  const { currency } = useDisplayCurrency()
  const [usage, setUsage] = useState<SessionUsageStats | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const load = useMemo(
    () => async () => {
      setLoading(true)
      setError(null)
      try {
        const res = await client.get<{ usage: SessionUsageStats }>(`/api/sessions/${sessionId}/usage`)
        setUsage(res.usage)
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err))
      } finally {
        setLoading(false)
      }
    },
    [client, sessionId]
  )

  useEffect(() => {
    load().catch(() => {})
  }, [load])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose()
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [onClose])

  const tokens = usage?.tokens ?? { input: 0, output: 0, cached: 0, total: fallbackTokens }
  const costUsd = usage?.cost.usd ?? fallbackCostUsd
  const hasPaidCost = costUsd > 0
  const pureSubscription = !hasPaidCost && Boolean(usage?.cost.subscription)
  const mixedSubscription = hasPaidCost && Boolean(usage?.cost.mixedSubscription)
  const cacheShare = tokens.input > 0 ? Math.round((tokens.cached / tokens.input) * 100) : 0
  const providerLabel = usage?.lastStep?.provider || usage?.providers[0]?.provider || "—"
  const maxToolCount = Math.max(1, ...(usage?.toolCalls.byTool.map((t) => t.count) || [1]))

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4 lg-modal-backdrop"
      onClick={onClose}
    >
      <div
        className="w-full max-w-2xl max-h-[86vh] overflow-hidden rounded-2xl border border-white/[0.12] bg-[#12131e] shadow-2xl shadow-black/80 flex flex-col lg-modal-panel"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-white/[0.08] flex items-start justify-between gap-3">
          <div className="min-w-0 space-y-1">
            <div className="flex items-center gap-2">
              <span className="inline-flex items-center justify-center w-7 h-7 rounded-xl bg-violet-500/15 border border-violet-500/30">
                <Activity className="w-4 h-4 text-violet-300" />
              </span>
              <h2 className="text-sm font-semibold text-white truncate">Потраченные ресурсы</h2>
              <span
                className={`px-1.5 py-0.5 rounded-md text-[10px] font-medium border ${
                  usage?.status === "running"
                    ? "bg-emerald-500/15 border-emerald-500/30 text-emerald-300"
                    : usage?.status === "error"
                      ? "bg-rose-500/15 border-rose-500/30 text-rose-300"
                      : "bg-white/[0.05] border-white/[0.1] text-zinc-300"
                }`}
              >
                {STATUS_LABEL[usage?.status || ""] || usage?.status || "—"}
              </span>
            </div>
            <div className="flex items-center gap-1.5 flex-wrap min-w-0">
              <span className="text-[11px] text-zinc-300 truncate max-w-[260px]">{sessionTitle}</span>
              {usage?.model && (
                <span className="px-1.5 py-0.5 rounded-md bg-violet-500/12 border border-violet-500/25 text-[10px] text-violet-300 font-mono">
                  {usage.model}
                </span>
              )}
              {providerLabel !== "—" && (
                <span className="px-1.5 py-0.5 rounded-md bg-cyan-500/12 border border-cyan-500/25 text-[10px] text-cyan-300">
                  {providerLabel}
                </span>
              )}
            </div>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={() => load().catch(() => {})}
              className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.06] transition cursor-pointer"
              title="Обновить статистику"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.06] transition cursor-pointer"
              title="Закрыть"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="px-5 py-4 space-y-3 overflow-y-auto">
          {error && (
            <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-[11px] text-rose-200">
              Не удалось загрузить статистику: {error}
            </div>
          )}

          {!usage && loading && (
            <div className="flex items-center gap-2 text-xs text-zinc-400 py-6 justify-center">
              <Loader2 className="w-4 h-4 animate-spin" />
              Считаю потраченные ресурсы…
            </div>
          )}

          {/* Token / cost hero */}
          <div className="rounded-2xl border border-white/[0.08] bg-gradient-to-br from-white/[0.06] to-white/[0.02] p-3.5">
            <div className="flex items-end justify-between gap-3 flex-wrap">
              <div>
                <div className="text-[10px] uppercase tracking-wide text-zinc-500 flex items-center gap-1.5">
                  <Sparkles className="w-3 h-3 text-violet-300" />
                  Токены сессии
                </div>
                <div className="mt-1 text-2xl font-semibold text-white tabular-nums leading-none">
                  {formatTokenCount(tokens.total)}
                </div>
                <div className="mt-1 text-[10px] text-zinc-500">
                  {usage?.steps ? `${usage.steps} шагов модели` : "нет завершённых шагов"}
                  {tokens.cached > 0 ? ` · кэш ${cacheShare}%` : ""}
                </div>
              </div>
              <div className="text-right">
                <div className="text-[10px] uppercase tracking-wide text-zinc-500 flex items-center gap-1.5 justify-end">
                  <Coins className="w-3 h-3 text-emerald-300" />
                  Стоимость
                </div>
                <div className="mt-1 text-2xl font-semibold text-emerald-300 tabular-nums leading-none">
                  {pureSubscription ? formatMoney(0, currency) : formatUsd(costUsd)}
                </div>
                <div className="mt-1 text-[10px] text-zinc-500">
                  {pureSubscription
                    ? "включено в подписку"
                    : mixedSubscription
                      ? "платные API-шаги (часть по подписке)"
                      : "оценка по тарифу модели"}
                </div>
              </div>
            </div>

            <div className="mt-3 grid grid-cols-3 gap-2">
              <div className="rounded-xl bg-black/25 border border-white/[0.06] px-2.5 py-1.5">
                <div className="text-[9px] uppercase tracking-wide text-zinc-500 flex items-center gap-1">
                  <ArrowDownToLine className="w-2.5 h-2.5" /> Вход
                </div>
                <div className="text-xs font-semibold text-zinc-200 tabular-nums">
                  {formatTokenCount(tokens.input)}
                </div>
              </div>
              <div className="rounded-xl bg-black/25 border border-white/[0.06] px-2.5 py-1.5">
                <div className="text-[9px] uppercase tracking-wide text-zinc-500 flex items-center gap-1">
                  <ArrowUpFromLine className="w-2.5 h-2.5" /> Выход
                </div>
                <div className="text-xs font-semibold text-zinc-200 tabular-nums">
                  {formatTokenCount(tokens.output)}
                </div>
              </div>
              <div className="rounded-xl bg-black/25 border border-white/[0.06] px-2.5 py-1.5">
                <div className="text-[9px] uppercase tracking-wide text-zinc-500 flex items-center gap-1">
                  <Database className="w-2.5 h-2.5" /> Из кэша
                </div>
                <div className="text-xs font-semibold text-zinc-200 tabular-nums">
                  {formatTokenCount(tokens.cached)}
                </div>
              </div>
            </div>
          </div>

          {/* KPI grid */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            <StatCard
              icon={<Zap className="w-3 h-3" />}
              label="Шаги"
              value={String(usage?.steps ?? 0)}
              hint={usage?.latency.avgMs ? `ср. ${formatLatency(usage.latency.avgMs)}` : undefined}
              tone="violet"
            />
            <StatCard
              icon={<Wrench className="w-3 h-3" />}
              label="Инструменты"
              value={String(usage?.toolCalls.total ?? 0)}
              hint={usage?.toolCalls.byTool[0] ? `чаще: ${usage.toolCalls.byTool[0].name}` : undefined}
              tone="cyan"
            />
            <StatCard
              icon={<Layers className="w-3 h-3" />}
              label="Сообщения"
              value={String(usage?.messages.total ?? 0)}
              hint={usage ? `${usage.messages.user} / ${usage.messages.assistant} / ${usage.messages.tool}` : undefined}
            />
            <StatCard
              icon={<Clock className="w-3 h-3" />}
              label="Длительность"
              value={formatDuration(usage?.durationMs ?? 0)}
              hint={usage?.lastActivityAt ? formatDateTime(usage.lastActivityAt) : undefined}
              tone="amber"
            />
          </div>

          {/* Context */}
          {context && (
            <div className="rounded-xl border border-white/[0.07] bg-white/[0.03] px-3 py-2.5 space-y-2">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-1.5 text-[10px] uppercase tracking-wide text-zinc-500">
                  <Gauge className="w-3 h-3" /> Контекстное окно
                </div>
                <div className="text-[10px] text-zinc-400 tabular-nums">
                  {formatTokenCount(context.usedTokens)} / {formatTokenCount(context.limitTokens)} ·{" "}
                  {Math.round(context.percent)}%
                </div>
              </div>
              <div className="grid grid-cols-3 gap-2 text-[10px] text-zinc-400">
                <div className="flex items-center justify-between gap-2">
                  <span>Системный</span>
                  <span className="tabular-nums text-zinc-300">{formatTokenCount(context.systemTokens)}</span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span>История</span>
                  <span className="tabular-nums text-zinc-300">{formatTokenCount(context.historyTokens)}</span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span>Сводка</span>
                  <span className="tabular-nums text-zinc-300">{formatTokenCount(context.summaryTokens)}</span>
                </div>
              </div>
              {(context.compactedMessages > 0 || context.compaction) && (
                <div className="text-[10px] text-zinc-500">
                  {context.compaction
                    ? `Сжато ${context.compaction.mode === "auto" ? "автоматически" : "вручную"}: ${formatTokenCount(
                        context.compaction.tokensBefore
                      )} → ${formatTokenCount(context.compaction.tokensAfter)} токенов`
                    : `Сжато сообщений: ${context.compactedMessages}`}
                </div>
              )}
            </div>
          )}

          {/* Models */}
          {(usage?.models.length || 0) > 0 && (
            <div className="rounded-xl border border-white/[0.07] bg-white/[0.03] px-3 py-2.5 space-y-1.5">
              <div className="text-[10px] uppercase tracking-wide text-zinc-500 flex items-center gap-1.5">
                <Boxes className="w-3 h-3" /> Модели
              </div>
              <div className="space-y-1">
                {usage!.models.map((m) => (
                  <div key={m.model} className="flex items-center justify-between gap-2 text-[11px]">
                    <span className="font-mono text-zinc-300 truncate">{m.model}</span>
                    <span className="text-zinc-500 tabular-nums shrink-0">
                      {m.steps} шаг. · {formatTokenCount(m.inputTokens + m.outputTokens)} tok
                      {m.costUsd > 0 ? ` · ${formatUsd(m.costUsd)}` : ""}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Tools */}
          {(usage?.toolCalls.byTool.length || 0) > 0 && (
            <div className="rounded-xl border border-white/[0.07] bg-white/[0.03] px-3 py-2.5 space-y-1.5">
              <div className="text-[10px] uppercase tracking-wide text-zinc-500 flex items-center gap-1.5">
                <Wrench className="w-3 h-3" /> Вызовы инструментов
              </div>
              <div className="space-y-1">
                {usage!.toolCalls.byTool.map((t) => (
                  <div key={t.name} className="flex items-center gap-2 text-[11px]">
                    <span className="font-mono text-zinc-300 w-32 truncate shrink-0">{t.name}</span>
                    <span className="flex-1 h-1 rounded-full bg-white/[0.06] overflow-hidden">
                      <span
                        className="block h-full rounded-full bg-cyan-400/70"
                        style={{ width: `${Math.max(4, (t.count / maxToolCount) * 100)}%` }}
                      />
                    </span>
                    <span className="tabular-nums text-zinc-500 w-6 text-right shrink-0">{t.count}</span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Accounts / latency */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <div className="rounded-xl border border-white/[0.07] bg-white/[0.03] px-3 py-2.5 space-y-1">
              <div className="text-[10px] uppercase tracking-wide text-zinc-500">Аккаунты</div>
              {(usage?.accounts.length || 0) === 0 ? (
                <div className="text-[11px] text-zinc-500">нет данных</div>
              ) : (
                usage!.accounts.map((a) => (
                  <div key={a.accountId} className="flex items-center justify-between gap-2 text-[11px]">
                    <span className="text-zinc-300 truncate">{a.label || a.accountId}</span>
                    <span className="text-zinc-500 tabular-nums shrink-0">{a.steps} шаг.</span>
                  </div>
                ))
              )}
            </div>
            <div className="rounded-xl border border-white/[0.07] bg-white/[0.03] px-3 py-2.5 space-y-1">
              <div className="text-[10px] uppercase tracking-wide text-zinc-500">Задержки</div>
              <div className="flex items-center justify-between text-[11px] text-zinc-300">
                <span>Средняя</span>
                <span className="tabular-nums">{formatLatency(usage?.latency.avgMs ?? 0)}</span>
              </div>
              <div className="flex items-center justify-between text-[11px] text-zinc-300">
                <span>Максимальная</span>
                <span className="tabular-nums">{formatLatency(usage?.latency.maxMs ?? 0)}</span>
              </div>
              <div className="flex items-center justify-between text-[11px] text-zinc-300">
                <span>Последний шаг</span>
                <span className="tabular-nums">{formatLatency(usage?.latency.lastMs ?? 0)}</span>
              </div>
            </div>
          </div>

          <div className="text-[10px] text-zinc-500 leading-snug">
            Стоимость — оценка по тарифам моделей; для подписочных провайдеров (Copilot, Antigravity, ZCode,
            OAuth-подписки) она не начисляется. Начало сессии: {formatDateTime(usage?.createdAt ?? null)}.
          </div>
        </div>
      </div>
    </div>
  )
}
