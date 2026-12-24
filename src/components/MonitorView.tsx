import { Fragment, useEffect, useMemo, useState } from "react"
import {
  ArrowDown,
  ArrowUp,
  ChevronDown,
  ChevronRight,
  Download,
  Pause,
  Play,
  RefreshCw,
  Search,
  Trash2,
} from "lucide-react"
import { formatTokens, formatUsd, splitModelEffort, useDisplayCurrency, type EngineApiClient } from "../api"
import { useI18n } from "../i18n"
import { toast } from "../toast"
import { downloadBlob } from "../utils/format"
import { PanelCard, ProviderBadge } from "./Logo"
import { BootSplash } from "./BootSplash"

interface RequestLogRow {
  id: string
  timestamp: string
  protocol: string
  requested_model: string
  resolved_model: string
  base_model?: string
  effort?: string | null
  display_model?: string
  provider: string
  account_label: string
  proxy_name: string
  status_code: number
  latency_ms: number
  input_tokens: number
  output_tokens: number
  cached_tokens?: number
  estimated_cost_usd: number
  retries: number
  error_message: string
}

interface TokenStatsRow {
  model?: string
  displayName?: string
  provider: string
  requests: number
  input_tokens: number
  output_tokens: number
  cached_tokens?: number
  cost_usd: number
  cost_usd_exact?: number
  avg_latency_ms?: number
  efforts?: string[]
}

function calcCachePct(inputTokens: number, cachedTokens?: number): number | null {
  const cached = Number(cachedTokens || 0)
  const inp = Number(inputTokens || 0)
  if (cached <= 0 || inp <= 0) return null
  return Math.min(100, Math.round((cached / inp) * 100))
}

type ModelSortKey = "cost" | "tokens" | "requests" | "latency" | "name"
type ProviderSortKey = "cost" | "tokens" | "requests" | "name"
type LogSortKey = "time" | "status" | "model" | "account" | "proxy" | "tokens" | "cost" | "latency"

function SortArrow({ active, dir }: { active: boolean; dir: "asc" | "desc" }) {
  if (!active) return null
  return dir === "asc" ? <ArrowUp className="w-3 h-3 shrink-0" /> : <ArrowDown className="w-3 h-3 shrink-0" />
}

export function MonitorView({ client, isAdmin = false }: { client: EngineApiClient; isAdmin?: boolean }) {
  useDisplayCurrency()
  const { L, locale } = useI18n()
  const [logs, setLogs] = useState<RequestLogRow[]>([])
  const [byModel, setByModel] = useState<TokenStatsRow[]>([])
  const [byProvider, setByProvider] = useState<TokenStatsRow[]>([])
  const [autoRefresh, setAutoRefresh] = useState(true)
  const [loading, setLoading] = useState(true)
  const [initialLoaded, setInitialLoaded] = useState(false)
  const [clearing, setClearing] = useState(false)

  // Model & provider stats sorting
  const [modelSort, setModelSort] = useState<ModelSortKey>("cost")
  const [modelSortDir, setModelSortDir] = useState<"asc" | "desc">("desc")
  const [providerSort, setProviderSort] = useState<ProviderSortKey>("cost")
  const [providerSortDir, setProviderSortDir] = useState<"asc" | "desc">("desc")

  // Logs search, filter, sort & row expansion
  const [logSearch, setLogSearch] = useState("")
  const [logStatusFilter, setLogStatusFilter] = useState<"all" | "ok" | "error">("all")
  const [logProviderFilter, setLogProviderFilter] = useState("all")
  const [logSort, setLogSort] = useState<LogSortKey>("time")
  const [logSortDir, setLogSortDir] = useState<"asc" | "desc">("desc")
  const [expandedLogId, setExpandedLogId] = useState<string | null>(null)

  async function load() {
    setLoading(true)
    try {
      const [logsRes, statsRes] = await Promise.all([
        client.get<{ logs: RequestLogRow[] }>("/api/logs/requests?limit=250"),
        client.get<{ byModel: TokenStatsRow[]; byProvider: TokenStatsRow[] }>("/api/stats/tokens"),
      ])
      setLogs(logsRes.logs || [])
      setByModel(statsRes.byModel || [])
      setByProvider(statsRes.byProvider || [])
    } finally {
      setLoading(false)
      setInitialLoaded(true)
    }
  }

  useEffect(() => {
    load().catch(() => {})
  }, [client])

  useEffect(() => {
    if (!autoRefresh) return
    const t = setInterval(() => load().catch(() => {}), 8000)
    return () => clearInterval(t)
  }, [client, autoRefresh])

  const sortedByModel = useMemo(() => {
    const dir = modelSortDir === "asc" ? 1 : -1
    return [...byModel].sort((a, b) => {
      if (modelSort === "cost") {
        return ((a.cost_usd_exact ?? a.cost_usd ?? 0) - (b.cost_usd_exact ?? b.cost_usd ?? 0)) * dir
      }
      if (modelSort === "tokens") {
        return (a.input_tokens + a.output_tokens - (b.input_tokens + b.output_tokens)) * dir
      }
      if (modelSort === "requests") return (a.requests - b.requests) * dir
      if (modelSort === "latency") return ((a.avg_latency_ms || 0) - (b.avg_latency_ms || 0)) * dir
      return (a.displayName || a.model || "").localeCompare(b.displayName || b.model || "") * dir
    })
  }, [byModel, modelSort, modelSortDir])

  const sortedByProvider = useMemo(() => {
    const dir = providerSortDir === "asc" ? 1 : -1
    return [...byProvider].sort((a, b) => {
      if (providerSort === "cost") {
        return ((a.cost_usd_exact ?? a.cost_usd ?? 0) - (b.cost_usd_exact ?? b.cost_usd ?? 0)) * dir
      }
      if (providerSort === "tokens") {
        return (a.input_tokens + a.output_tokens - (b.input_tokens + b.output_tokens)) * dir
      }
      if (providerSort === "requests") return (a.requests - b.requests) * dir
      return a.provider.localeCompare(b.provider) * dir
    })
  }, [byProvider, providerSort, providerSortDir])

  const totalSummary = useMemo(() => {
    let requests = 0
    let inputTokens = 0
    let cachedTokens = 0
    let tokens = 0
    let costExact = 0
    for (const r of byProvider) {
      requests += r.requests
      inputTokens += r.input_tokens
      cachedTokens += r.cached_tokens || 0
      tokens += r.input_tokens + r.output_tokens
      costExact += r.cost_usd_exact ?? r.cost_usd ?? 0
    }
    return {
      requests,
      tokens,
      cachedTokens,
      cachePct: calcCachePct(inputTokens, cachedTokens),
      costExact,
    }
  }, [byProvider])

  const availableProviders = useMemo(() => {
    const set = new Set<string>()
    for (const l of logs) if (l.provider) set.add(l.provider)
    return Array.from(set).sort()
  }, [logs])

  const filteredSortedLogs = useMemo(() => {
    const q = logSearch.trim().toLowerCase()
    const filtered = logs.filter((l) => {
      if (logStatusFilter === "ok" && !(l.status_code >= 200 && l.status_code < 300)) return false
      if (logStatusFilter === "error" && l.status_code >= 200 && l.status_code < 300) return false
      if (logProviderFilter !== "all" && l.provider !== logProviderFilter) return false
      if (!q) return true
      return (
        (l.resolved_model || "").toLowerCase().includes(q) ||
        (l.base_model || "").toLowerCase().includes(q) ||
        (l.account_label || "").toLowerCase().includes(q) ||
        (l.provider || "").toLowerCase().includes(q) ||
        (l.proxy_name || "").toLowerCase().includes(q) ||
        (l.error_message || "").toLowerCase().includes(q) ||
        String(l.status_code).includes(q)
      )
    })

    const dir = logSortDir === "asc" ? 1 : -1
    return [...filtered].sort((a, b) => {
      switch (logSort) {
        case "time":
          return (Date.parse(a.timestamp) - Date.parse(b.timestamp)) * dir
        case "status":
          return (a.status_code - b.status_code) * dir
        case "model":
          return (a.resolved_model || "").localeCompare(b.resolved_model || "") * dir
        case "account":
          return (a.account_label || a.provider).localeCompare(b.account_label || b.provider) * dir
        case "proxy":
          return (a.proxy_name || "direct").localeCompare(b.proxy_name || "direct") * dir
        case "tokens":
          return (a.input_tokens + a.output_tokens - (b.input_tokens + b.output_tokens)) * dir
        case "cost":
          return ((a.estimated_cost_usd || 0) - (b.estimated_cost_usd || 0)) * dir
        case "latency":
          return ((a.latency_ms || 0) - (b.latency_ms || 0)) * dir
      }
    })
  }, [logs, logSearch, logStatusFilter, logProviderFilter, logSort, logSortDir])

  function toggleLogSort(col: LogSortKey) {
    if (logSort === col) {
      setLogSortDir((d) => (d === "desc" ? "asc" : "desc"))
    } else {
      setLogSort(col)
      setLogSortDir(col === "model" || col === "account" || col === "proxy" ? "asc" : "desc")
    }
  }

  function handleExportCsv() {
    const header = [
      "timestamp",
      "status_code",
      "provider",
      "model",
      "account",
      "proxy",
      "input_tokens",
      "cached_tokens",
      "output_tokens",
      "estimated_cost_usd",
      "latency_ms",
      "retries",
      "error_message",
    ]
    const esc = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""')}"`
    const rows = filteredSortedLogs.map((l) =>
      [
        l.timestamp,
        l.status_code,
        l.provider,
        l.resolved_model,
        l.account_label,
        l.proxy_name || "direct",
        l.input_tokens,
        l.cached_tokens ?? 0,
        l.output_tokens,
        l.estimated_cost_usd,
        l.latency_ms,
        l.retries,
        l.error_message,
      ]
        .map(esc)
        .join(",")
    )
    const blob = new Blob([[header.join(","), ...rows].join("\n")], { type: "text/csv;charset=utf-8" })
    downloadBlob(blob, `lessgravity-logs-${Date.now()}.csv`)
  }

  async function handleClearLogs() {
    if (!isAdmin || clearing) return
    if (
      !window.confirm(
        L(
          "Очистить всю историю запросов и сбросить накопленную статистику расходов? Это действие необратимо.",
          "Clear all request history and reset accumulated spend statistics? This cannot be undone."
        )
      )
    ) {
      return
    }
    setClearing(true)
    try {
      const res = await client.del<{ ok: boolean; deleted: number }>("/api/logs/requests")
      toast.success(L(`История запросов очищена (${res.deleted || 0})`, `Request history cleared (${res.deleted || 0})`))
      await load()
    } catch (err) {
      toast.error(err, L("Не удалось очистить историю запросов", "Failed to clear request history"))
    } finally {
      setClearing(false)
    }
  }

  if (!initialLoaded && logs.length === 0 && byModel.length === 0 && byProvider.length === 0) {
    return (
      <BootSplash
        variant="panel"
        title={L("Монитор запросов", "Request Monitor")}
        subtitle={L("Загрузка логов и телеметрии...", "Loading logs and telemetry...")}
        className="h-full"
      />
    )
  }

  return (
    <div className="h-full overflow-y-auto p-3.5 sm:p-6 space-y-5 sm:space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg sm:text-xl font-bold text-white tracking-tight">
            {L("Мониторинг и статистика", "Monitoring & Stats")}
          </h1>
          <p className="text-xs text-zinc-400 mt-0.5 font-mono">
            {L("Всего", "Total")}: {totalSummary.requests} req · {formatTokens(totalSummary.tokens)} tok
            {totalSummary.cachePct !== null && (
              <span
                className="text-cyan-300/90"
                title={`${L("Кэшировано входных токенов", "Cached input tokens")}: ${formatTokens(totalSummary.cachedTokens)}`}
              >
                {" "}
                ({L("кэш", "cache")} {totalSummary.cachePct}%)
              </span>
            )}{" "}
            · <span className="text-emerald-300">{formatUsd(totalSummary.costExact, totalSummary.costExact)}</span>
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setAutoRefresh((v) => !v)}
            className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border text-xs cursor-pointer transition ${
              autoRefresh
                ? "bg-emerald-500/10 border-emerald-500/30 text-emerald-300"
                : "bg-white/[0.05] border-white/[0.08] text-zinc-400"
            }`}
            title={L("Автообновление каждые 8 секунд", "Auto-refresh every 8 seconds")}
          >
            {autoRefresh ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
            {autoRefresh ? "Live" : L("Пауза", "Paused")}
          </button>
          <button
            type="button"
            disabled={filteredSortedLogs.length === 0}
            onClick={handleExportCsv}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white/[0.05] hover:bg-white/[0.1] disabled:opacity-40 border border-white/[0.08] text-xs text-zinc-200 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" /> CSV
          </button>
          {isAdmin && (
            <button
              type="button"
              disabled={clearing || totalSummary.requests === 0}
              onClick={handleClearLogs}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-rose-500/10 hover:bg-rose-500/20 disabled:opacity-40 border border-rose-500/25 text-xs text-rose-200 cursor-pointer disabled:cursor-not-allowed transition"
              title={L("Удалить историю запросов и сбросить статистику расходов", "Clear request history and reset spend statistics")}
            >
              <Trash2 className="w-3.5 h-3.5" /> {L("Очистить", "Clear")}
            </button>
          )}
          <button
            type="button"
            onClick={() => load()}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white/[0.06] hover:bg-white/[0.1] text-xs text-zinc-200 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} /> {L("Обновить", "Refresh")}
          </button>
        </div>
      </div>

      {!initialLoaded && logs.length === 0 && byModel.length === 0 && byProvider.length === 0 ? (
        <BootSplash
          variant="panel"
          title={L("Монитор запросов", "Request Monitor")}
          subtitle={L("Загрузка логов и телеметрии...", "Loading logs and telemetry...")}
        />
      ) : (
      <>
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <PanelCard
          title={L("Расходы и токены по моделям", "Spend & tokens by model")}
          action={
            <div className="flex items-center gap-1.5 rounded-lg border border-white/[0.08] bg-[#0b0c12] px-2 py-1 text-[11px] shrink-0">
              <select
                value={modelSort}
                onChange={(e) => setModelSort(e.target.value as ModelSortKey)}
                className="bg-transparent text-zinc-300 focus:outline-none cursor-pointer pr-4"
              >
                <option value="cost">{L("По расходам", "By spend")}</option>
                <option value="tokens">{L("По токенам", "By tokens")}</option>
                <option value="requests">{L("По запросам", "By requests")}</option>
                <option value="latency">{L("По задержке", "By latency")}</option>
                <option value="name">{L("По имени", "By name")}</option>
              </select>
              <button
                type="button"
                onClick={() => setModelSortDir((d) => (d === "desc" ? "asc" : "desc"))}
                className="p-0.5 text-zinc-400 hover:text-white cursor-pointer"
              >
                {modelSortDir === "desc" ? <ArrowDown className="w-3 h-3" /> : <ArrowUp className="w-3 h-3" />}
              </button>
            </div>
          }
        >
          {sortedByModel.length === 0 ? (
            <div className="py-6 text-center text-xs text-zinc-500">{L("Нет данных", "No data")}</div>
          ) : (
            <div className="space-y-2 max-h-72 overflow-y-auto pr-0.5">
              {sortedByModel.map((r, i) => (
                <div
                  key={`${r.provider}-${r.model}-${i}`}
                  className="flex flex-col xl:flex-row xl:items-center xl:justify-between gap-1.5 xl:gap-2 text-xs bg-[#0b0c12] rounded-lg px-3 py-2"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <ProviderBadge provider={r.provider} />
                    <div className="min-w-0 flex-1">
                      <div className="font-medium text-zinc-100 truncate">
                        {r.displayName || r.model}
                      </div>
                      {r.displayName && r.model && r.displayName !== r.model && (
                        <div className="font-mono text-[10px] text-zinc-500 truncate">{r.model}</div>
                      )}
                    </div>
                  </div>
                  <div className="font-mono text-[11px] xl:text-xs text-zinc-400 xl:shrink-0 xl:text-right flex flex-wrap items-center justify-between xl:justify-end gap-x-2 gap-y-0.5">
                    <span>
                      {r.requests} req · {formatTokens(r.input_tokens + r.output_tokens)} tok
                      {(() => {
                        const pct = calcCachePct(r.input_tokens, r.cached_tokens)
                        return pct !== null ? (
                          <span
                            className="text-cyan-300/90"
                            title={L(
                              `Кэш промпта: ${formatTokens(r.cached_tokens || 0)} из ${formatTokens(r.input_tokens)} входных`,
                              `Prompt cache: ${formatTokens(r.cached_tokens || 0)} of ${formatTokens(r.input_tokens)} input`
                            )}
                          >
                            {" "}
                            ({L("кэш", "cache")} {pct}%)
                          </span>
                        ) : null
                      })()}
                      {r.avg_latency_ms ? ` · ${Math.round(r.avg_latency_ms)}ms` : ""}
                    </span>
                    <span className="text-emerald-300 font-semibold whitespace-nowrap">
                      {formatUsd(r.cost_usd, r.cost_usd_exact)}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </PanelCard>

        <PanelCard
          title={L("Расходы по провайдерам", "Spend by provider")}
          action={
            <div className="flex items-center gap-1.5 rounded-lg border border-white/[0.08] bg-[#0b0c12] px-2 py-1 text-[11px] shrink-0">
              <select
                value={providerSort}
                onChange={(e) => setProviderSort(e.target.value as ProviderSortKey)}
                className="bg-transparent text-zinc-300 focus:outline-none cursor-pointer pr-4"
              >
                <option value="cost">{L("По расходам", "By spend")}</option>
                <option value="tokens">{L("По токенам", "By tokens")}</option>
                <option value="requests">{L("По запросам", "By requests")}</option>
                <option value="name">{L("По имени", "By name")}</option>
              </select>
              <button
                type="button"
                onClick={() => setProviderSortDir((d) => (d === "desc" ? "asc" : "desc"))}
                className="p-0.5 text-zinc-400 hover:text-white cursor-pointer"
              >
                {providerSortDir === "desc" ? <ArrowDown className="w-3 h-3" /> : <ArrowUp className="w-3 h-3" />}
              </button>
            </div>
          }
        >
          {sortedByProvider.length === 0 ? (
            <div className="py-6 text-center text-xs text-zinc-500">{L("Нет данных", "No data")}</div>
          ) : (
            <div className="space-y-2 max-h-72 overflow-y-auto pr-0.5">
              {sortedByProvider.map((r) => (
                <div
                  key={r.provider}
                  className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1.5 sm:gap-2 text-xs bg-[#0b0c12] rounded-lg px-3 py-2"
                >
                  <div className="shrink-0 self-start sm:self-center">
                    <ProviderBadge provider={r.provider} />
                  </div>
                  <div className="font-mono text-[11px] sm:text-xs text-zinc-300 sm:text-right flex flex-wrap items-center justify-between sm:justify-end gap-x-2 gap-y-0.5">
                    <span>
                      {r.requests} req · in {formatTokens(r.input_tokens)}
                      {(() => {
                        const pct = calcCachePct(r.input_tokens, r.cached_tokens)
                        return pct !== null ? (
                          <span
                            className="text-cyan-300/90"
                            title={L(
                              `Кэш промпта: ${formatTokens(r.cached_tokens || 0)} из ${formatTokens(r.input_tokens)} входных`,
                              `Prompt cache: ${formatTokens(r.cached_tokens || 0)} of ${formatTokens(r.input_tokens)} input`
                            )}
                          >
                            {" "}
                            ({L("кэш", "cache")} {pct}%)
                          </span>
                        ) : null
                      })()}{" "}
                      / out {formatTokens(r.output_tokens)}
                    </span>
                    <span className="text-emerald-300 font-semibold whitespace-nowrap">
                      {formatUsd(r.cost_usd, r.cost_usd_exact)}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </PanelCard>
      </div>

      <PanelCard
        title={`${L("Лог запросов", "Request log")} (${filteredSortedLogs.length}${filteredSortedLogs.length !== logs.length ? ` ${L("из", "of")} ${logs.length}` : ""})`}
        action={
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                value={logSearch}
                onChange={(e) => setLogSearch(e.target.value)}
                placeholder={L("Поиск модели, аккаунта, ошибки...", "Search model, account, error...")}
                className="w-52 rounded-xl bg-[#0b0c12] border border-white/[0.08] pl-8 pr-2.5 py-1.5 text-xs text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-violet-500/50"
              />
            </div>

            <div className="flex rounded-xl border border-white/[0.08] bg-[#0b0c12] p-0.5 text-[11px]">
              {(
                [
                  ["all", L("Все", "All")],
                  ["ok", "2xx"],
                  ["error", L("Ошибки", "Errors")],
                ] as const
              ).map(([id, lbl]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setLogStatusFilter(id)}
                  className={`px-2.5 py-1 rounded-lg cursor-pointer transition ${
                    logStatusFilter === id
                      ? id === "error"
                        ? "bg-rose-500/20 text-rose-200"
                        : "bg-violet-600/30 text-violet-200"
                      : "text-zinc-400 hover:text-zinc-200"
                  }`}
                >
                  {lbl}
                </button>
              ))}
            </div>

            {availableProviders.length > 1 && (
              <select
                value={logProviderFilter}
                onChange={(e) => setLogProviderFilter(e.target.value)}
                className="rounded-xl bg-[#0b0c12] border border-white/[0.08] px-2.5 py-1.5 text-xs text-zinc-300 focus:outline-none cursor-pointer"
              >
                <option value="all">{L("Все провайдеры", "All providers")}</option>
                {availableProviders.map((p) => (
                  <option key={p} value={p}>
                    {p}
                  </option>
                ))}
              </select>
            )}
          </div>
        }
      >
        <div className="overflow-auto max-h-[480px] pr-1">
          <table className="w-full text-left text-xs">
            <thead className="sticky top-0 bg-[#131422] z-10 shadow-[0_4px_12px_rgba(0,0,0,0.55)]">
              <tr className="border-b border-white/[0.15] text-zinc-300 select-none">
                <th className="py-2 pr-3">
                  <button
                    type="button"
                    onClick={() => toggleLogSort("time")}
                    className="inline-flex items-center gap-1 hover:text-white cursor-pointer"
                  >
                    {L("Время", "Time")} <SortArrow active={logSort === "time"} dir={logSortDir} />
                  </button>
                </th>
                <th className="py-2 pr-3">
                  <button
                    type="button"
                    onClick={() => toggleLogSort("status")}
                    className="inline-flex items-center gap-1 hover:text-white cursor-pointer"
                  >
                    {L("Статус", "Status")} <SortArrow active={logSort === "status"} dir={logSortDir} />
                  </button>
                </th>
                <th className="py-2 pr-3">
                  <button
                    type="button"
                    onClick={() => toggleLogSort("model")}
                    className="inline-flex items-center gap-1 hover:text-white cursor-pointer"
                  >
                    {L("Модель", "Model")} <SortArrow active={logSort === "model"} dir={logSortDir} />
                  </button>
                </th>
                <th className="py-2 pr-3">
                  <button
                    type="button"
                    onClick={() => toggleLogSort("account")}
                    className="inline-flex items-center gap-1 hover:text-white cursor-pointer"
                  >
                    {L("Аккаунт", "Account")} <SortArrow active={logSort === "account"} dir={logSortDir} />
                  </button>
                </th>
                <th className="py-2 pr-3">
                  <button
                    type="button"
                    onClick={() => toggleLogSort("proxy")}
                    className="inline-flex items-center gap-1 hover:text-white cursor-pointer"
                  >
                    {L("Прокси", "Proxy")} <SortArrow active={logSort === "proxy"} dir={logSortDir} />
                  </button>
                </th>
                <th className="py-2 pr-3">
                  <button
                    type="button"
                    onClick={() => toggleLogSort("tokens")}
                    className="inline-flex items-center gap-1 hover:text-white cursor-pointer"
                  >
                    {L("Токены", "Tokens")} <SortArrow active={logSort === "tokens"} dir={logSortDir} />
                  </button>
                </th>
                <th className="py-2 pr-3">
                  <button
                    type="button"
                    onClick={() => toggleLogSort("cost")}
                    className="inline-flex items-center gap-1 hover:text-white cursor-pointer"
                  >
                    {L("Стоимость", "Cost")} <SortArrow active={logSort === "cost"} dir={logSortDir} />
                  </button>
                </th>
                <th className="py-2">
                  <button
                    type="button"
                    onClick={() => toggleLogSort("latency")}
                    className="inline-flex items-center gap-1 hover:text-white cursor-pointer"
                  >
                    Latency <SortArrow active={logSort === "latency"} dir={logSortDir} />
                  </button>
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.05] font-mono text-[11px]">
              {filteredSortedLogs.length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-8 text-center text-zinc-500 font-sans">
                    {L("Записей по выбранному фильтру нет", "No entries match the selected filter")}
                  </td>
                </tr>
              ) : (
                filteredSortedLogs.map((l) => {
                  const split = splitModelEffort(l.resolved_model)
                  const baseModel = l.base_model || split.baseId
                  const effort = l.effort ?? split.effort
                  const expanded = expandedLogId === l.id
                  return (
                    <Fragment key={l.id}>
                      <tr
                        onClick={() => setExpandedLogId(expanded ? null : l.id)}
                        className="hover:bg-white/[0.03] cursor-pointer transition"
                      >
                        <td className="py-2 pr-3 text-zinc-500 whitespace-nowrap">
                          <span className="inline-flex items-center gap-1">
                            {expanded ? (
                              <ChevronDown className="w-3 h-3 text-zinc-500" />
                            ) : (
                              <ChevronRight className="w-3 h-3 text-zinc-600" />
                            )}
                            {new Date(l.timestamp).toLocaleTimeString(locale)}
                          </span>
                        </td>
                        <td className="py-2 pr-3">
                          <span
                            className={`px-1.5 py-0.5 rounded ${
                              l.status_code >= 200 && l.status_code < 300
                                ? "bg-emerald-500/15 text-emerald-300"
                                : "bg-rose-500/15 text-rose-300"
                            }`}
                          >
                            {l.status_code}
                          </span>
                        </td>
                        <td className="py-2 pr-3 text-zinc-200">
                          <span className="inline-flex items-center gap-1.5">
                            <span>{baseModel}</span>
                            {effort && (
                              <span className="px-1.5 py-0.5 rounded bg-violet-500/15 text-violet-300 text-[10px]">
                                {effort}
                              </span>
                            )}
                          </span>
                        </td>
                        <td className="py-2 pr-3 text-zinc-300">{l.account_label || l.provider}</td>
                        <td className="py-2 pr-3 text-cyan-300">{l.proxy_name || "direct"}</td>
                        <td className="py-2 pr-3 text-zinc-400">
                          {l.input_tokens + l.output_tokens}
                          {l.retries > 0 && <span className="text-amber-300 ml-1">({l.retries}r)</span>}
                        </td>
                        <td className="py-2 pr-3 text-emerald-300/90">
                          {formatUsd(l.estimated_cost_usd)}
                        </td>
                        <td className="py-2 text-zinc-400">{l.latency_ms}ms</td>
                      </tr>
                      {expanded && (
                        <tr className="bg-[#090a11]">
                          <td colSpan={8} className="px-4 py-2.5 text-[11px] space-y-1.5">
                            <div className="flex flex-wrap gap-x-5 gap-y-1 text-zinc-400">
                              <span>
                                {L("Время", "Time")}: <strong className="text-zinc-200">{new Date(l.timestamp).toLocaleString(locale)}</strong>
                              </span>
                              <span>
                                {L("Протокол", "Protocol")}: <strong className="text-zinc-200">{l.protocol}</strong>
                              </span>
                              <span>
                                {L("Запрос → Модель", "Request → Model")}:{" "}
                                <strong className="text-zinc-200">
                                  {l.requested_model} → {l.resolved_model}
                                </strong>
                              </span>
                              <span>
                                {L("Токены", "Tokens")}:{" "}
                                <strong className="text-zinc-200">
                                  {l.input_tokens}↓
                                  {(l.cached_tokens || 0) > 0 && (
                                    <span className="text-cyan-300 ml-1">
                                      ({L("кэш", "cache")} {l.cached_tokens} · {calcCachePct(l.input_tokens, l.cached_tokens)}%)
                                    </span>
                                  )}{" "}
                                  / {l.output_tokens}↑
                                </strong>
                              </span>
                              {l.retries > 0 && (
                                <span className="text-amber-300">{L("Ретраи", "Retries")}: {l.retries}</span>
                              )}
                            </div>
                            {l.error_message && (
                              <pre className="rounded-lg bg-rose-950/30 border border-rose-500/25 p-2 text-rose-200 whitespace-pre-wrap break-all max-h-40 overflow-y-auto">
                                {l.error_message}
                              </pre>
                            )}
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  )
                })
              )}
            </tbody>
          </table>
        </div>
      </PanelCard>
      </>
      )}
    </div>
  )
}
