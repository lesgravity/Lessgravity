import { useEffect, useState } from "react"

export interface EngineEventMessage {
  type: string
  sessionId?: string
  userId?: string | null
  payload?: Record<string, unknown>
}

export class EngineApiClient {
  private eventsWs: WebSocket | null = null
  private eventsReconnectTimer: ReturnType<typeof setTimeout> | null = null
  private eventListeners = new Set<(event: EngineEventMessage) => void>()
  private hasConnectedOnce = false

  constructor(
    public readonly baseUrl: string,
    public readonly apiKey: string
  ) {}

  private normalizeUrl(path: string): string {
    return `${this.baseUrl.replace(/\/+$/, "")}${path}`
  }

  async request<T = unknown>(path: string, init?: RequestInit): Promise<T> {
    const res = await fetch(this.normalizeUrl(path), {
      ...init,
      headers: {
        Authorization: `Bearer ${this.apiKey}`,
        ...(init?.body ? { "Content-Type": "application/json" } : {}),
        ...(init?.headers || {}),
      },
    })
    const text = await res.text()
    let data: unknown = null
    try {
      data = text ? JSON.parse(text) : null
    } catch {
      data = text
    }
    if (!res.ok) {
      const errObj = data as { error?: { message?: string }; message?: string } | null
      throw new Error(errObj?.error?.message || errObj?.message || `HTTP ${res.status}`)
    }
    return data as T
  }

  get<T = unknown>(path: string): Promise<T> {
    return this.request<T>(path, { method: "GET" })
  }

  post<T = unknown>(path: string, body?: unknown): Promise<T> {
    return this.request<T>(path, {
      method: "POST",
      body: body !== undefined ? JSON.stringify(body) : undefined,
    })
  }

  patch<T = unknown>(path: string, body?: unknown): Promise<T> {
    return this.request<T>(path, {
      method: "PATCH",
      body: body !== undefined ? JSON.stringify(body) : undefined,
    })
  }

  put<T = unknown>(path: string, body?: unknown): Promise<T> {
    return this.request<T>(path, {
      method: "PUT",
      body: body !== undefined ? JSON.stringify(body) : undefined,
    })
  }

  del<T = unknown>(path: string): Promise<T> {
    return this.request<T>(path, { method: "DELETE" })
  }

  buildUrl(path: string): string {
    return this.normalizeUrl(path)
  }

  async getBlob(path: string): Promise<{ blob: Blob; contentType: string }> {
    const res = await fetch(this.normalizeUrl(path), {
      method: "GET",
      headers: { Authorization: `Bearer ${this.apiKey}` },
    })
    if (!res.ok) {
      let msg = `HTTP ${res.status}`
      try {
        const j = (await res.json()) as { error?: { message?: string }; message?: string }
        if (j?.error?.message || j?.message) msg = j.error?.message || j.message || msg
      } catch {
        // ignore
      }
      throw new Error(msg)
    }
    const contentType = res.headers.get("content-type") || "application/octet-stream"
    const blob = await res.blob()
    return { blob, contentType }
  }

  private ensureEventsSocket(): void {
    if (this.eventsWs || this.eventListeners.size === 0) return
    const wsBase = this.baseUrl.replace(/\/+$/, "").replace(/^http/, "ws")
    const ws = new WebSocket(`${wsBase}/ws/events?token=${encodeURIComponent(this.apiKey)}`)
    this.eventsWs = ws

    ws.onopen = () => {
      if (this.hasConnectedOnce) {
        const evt: EngineEventMessage = { type: "__reconnected__" }
        for (const fn of Array.from(this.eventListeners)) {
          try {
            fn(evt)
          } catch {
            // isolate subscriber errors
          }
        }
      }
      this.hasConnectedOnce = true
    }

    ws.onmessage = (ev) => {
      try {
        const parsed = JSON.parse(String(ev.data)) as EngineEventMessage
        if (!parsed || typeof parsed.type !== "string") return
        for (const fn of Array.from(this.eventListeners)) {
          try {
            fn(parsed)
          } catch {
            // isolate subscriber errors
          }
        }
      } catch {
        // ignore malformed frames
      }
    }

    ws.onclose = () => {
      if (this.eventsWs === ws) this.eventsWs = null
      if (this.eventListeners.size > 0 && !this.eventsReconnectTimer) {
        this.eventsReconnectTimer = setTimeout(() => {
          this.eventsReconnectTimer = null
          this.ensureEventsSocket()
        }, 3500)
      }
    }
  }

  /**
   * Multiplexed subscription to `/ws/events`.
   * All mounted views share ONE WebSocket connection per EngineApiClient instance.
   */
  subscribeEvents(listener: (event: EngineEventMessage) => void): () => void {
    this.eventListeners.add(listener)
    this.ensureEventsSocket()
    return () => {
      this.eventListeners.delete(listener)
      if (this.eventListeners.size === 0) {
        this.closeEvents()
      }
    }
  }

  closeEvents(): void {
    if (this.eventsReconnectTimer) {
      clearTimeout(this.eventsReconnectTimer)
      this.eventsReconnectTimer = null
    }
    if (this.eventsWs) {
      const ws = this.eventsWs
      this.eventsWs = null
      ws.onclose = null
      ws.close()
    }
  }
}

export const PROVIDER_COLORS: Record<string, { bg: string; text: string; border: string; label: string }> = {
  antigravity: { bg: "bg-sky-500/15", text: "text-sky-300", border: "border-sky-500/30", label: "Antigravity" },
  claude: { bg: "bg-amber-500/15", text: "text-amber-300", border: "border-amber-500/30", label: "Claude" },
  anthropic: { bg: "bg-orange-500/15", text: "text-orange-300", border: "border-orange-500/30", label: "Anthropic" },
  codex: { bg: "bg-emerald-500/15", text: "text-emerald-300", border: "border-emerald-500/30", label: "Codex" },
  openai: { bg: "bg-teal-500/15", text: "text-teal-300", border: "border-teal-500/30", label: "OpenAI" },
  glm: { bg: "bg-indigo-500/15", text: "text-indigo-300", border: "border-indigo-500/30", label: "GLM" },
  gemini: { bg: "bg-blue-500/15", text: "text-blue-300", border: "border-blue-500/30", label: "Gemini" },
  deepseek: { bg: "bg-cyan-500/15", text: "text-cyan-300", border: "border-cyan-500/30", label: "DeepSeek" },
  openrouter: { bg: "bg-fuchsia-500/15", text: "text-fuchsia-300", border: "border-fuchsia-500/30", label: "OpenRouter" },
  copilot: { bg: "bg-slate-400/15", text: "text-slate-200", border: "border-slate-400/30", label: "Copilot" },
  zcode: { bg: "bg-indigo-500/15", text: "text-indigo-200", border: "border-indigo-400/35", label: "ZCode" },
  xai: { bg: "bg-zinc-200/15", text: "text-zinc-100", border: "border-zinc-300/30", label: "xAI Grok" },
  kimi: { bg: "bg-purple-500/15", text: "text-purple-300", border: "border-purple-500/30", label: "Kimi" },
  cliproxyapi: { bg: "bg-violet-500/15", text: "text-violet-300", border: "border-violet-500/30", label: "CLIProxyAPI" },
  custom_openai: { bg: "bg-zinc-500/20", text: "text-zinc-300", border: "border-zinc-500/30", label: "Custom OpenAI" },
  custom_anthropic: { bg: "bg-rose-500/15", text: "text-rose-300", border: "border-rose-500/30", label: "Custom Claude" },
}

export function formatTokens(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}k`
  return String(n)
}

export type DisplayCurrency = "USD" | "RUB" | "CNY" | "EUR"

export const DEFAULT_FX_RATES: Record<string, number> = {
  USD: 1,
  CNY: 7.25,
  RMB: 7.25,
  RUB: 90,
  EUR: 0.92,
  GBP: 0.79,
}

const FX_STORAGE_KEY = "lg:fxRatesCache"
const currencyListeners = new Set<() => void>()

function readInitialFxRates(): Record<string, number> {
  try {
    const raw = localStorage.getItem(FX_STORAGE_KEY)
    if (raw) {
      const parsed = JSON.parse(raw) as Record<string, number>
      if (parsed && typeof parsed === "object" && Number(parsed.RUB) > 0) {
        return { ...DEFAULT_FX_RATES, ...parsed }
      }
    }
  } catch {
    // ignore storage errors
  }
  return { ...DEFAULT_FX_RATES }
}

let currentDisplayCurrency: DisplayCurrency = loadDisplayCurrency()
let currentFxRates: Record<string, number> = readInitialFxRates()

function emitCurrencyChange(): void {
  for (const fn of Array.from(currencyListeners)) {
    try {
      fn()
    } catch {
      // isolate subscriber errors
    }
  }
}

export function loadDisplayCurrency(): DisplayCurrency {
  try {
    const saved = localStorage.getItem("lg:displayCurrency")
    if (saved === "USD" || saved === "RUB" || saved === "CNY" || saved === "EUR") return saved
  } catch {
    // ignore storage errors
  }
  return "USD"
}

export function saveDisplayCurrency(currency: DisplayCurrency): void {
  currentDisplayCurrency = currency
  try {
    localStorage.setItem("lg:displayCurrency", currency)
  } catch {
    // ignore
  }
  emitCurrencyChange()
}

export function getGlobalFxRates(): Record<string, number> {
  return currentFxRates
}

export function updateGlobalFxRates(rates?: Record<string, number> | null): void {
  if (!rates || typeof rates !== "object") return
  const merged: Record<string, number> = { ...currentFxRates }
  let changed = false
  for (const [k, v] of Object.entries(rates)) {
    const n = Number(v)
    if (Number.isFinite(n) && n > 0 && merged[k.toUpperCase()] !== n) {
      merged[k.toUpperCase()] = n
      changed = true
    }
  }
  if (!changed) return
  currentFxRates = merged
  try {
    localStorage.setItem(FX_STORAGE_KEY, JSON.stringify(merged))
  } catch {
    // ignore
  }
  emitCurrencyChange()
}

export function subscribeDisplayCurrency(listener: () => void): () => void {
  currencyListeners.add(listener)
  return () => {
    currencyListeners.delete(listener)
  }
}

/**
 * Reactive hook for global display currency & live FX rates.
 * Any component calling `formatUsd` or `formatConvertedUsd` that uses this hook
 * re-renders immediately when the user switches currency in Settings or Dashboard.
 */
export function useDisplayCurrency(): {
  currency: DisplayCurrency
  fxRates: Record<string, number>
  setCurrency: (next: DisplayCurrency) => void
} {
  const [, setTick] = useState(0)
  useEffect(() => {
    return subscribeDisplayCurrency(() => setTick((n) => n + 1))
  }, [])
  return {
    currency: currentDisplayCurrency,
    fxRates: currentFxRates,
    setCurrency: saveDisplayCurrency,
  }
}

export function currencySymbol(currency?: string | null): string {
  const cur = (currency || "USD").toUpperCase()
  if (cur === "USD") return "$"
  if (cur === "CNY" || cur === "RMB") return "¥"
  if (cur === "RUB") return "₽"
  if (cur === "EUR") return "€"
  if (cur === "GBP") return "£"
  return `${cur} `
}

/**
 * Formats an amount in any currency cleanly, preserving sub-cent precision for tiny API calls.
 */
export function formatMoney(
  amount: number | null | undefined,
  currency = "USD",
  opts?: { decimals?: number }
): string {
  const val = Number(amount ?? 0)
  const cur = (currency || "USD").toUpperCase() === "RMB" ? "CNY" : (currency || "USD").toUpperCase()
  const sym = currencySymbol(cur)
  const defaultDecimals = cur === "USD" || cur === "EUR" || cur === "GBP" ? (Math.abs(val) < 10 ? 3 : 2) : 2
  const decimals = opts?.decimals ?? defaultDecimals
  if (!Number.isFinite(val) || val <= 0) {
    return cur === "RUB" ? `0.${"0".repeat(decimals)} ₽` : `${sym}0.${"0".repeat(decimals)}`
  }
  const threshold = Math.pow(10, -decimals)
  if (val < threshold) {
    return cur === "RUB" ? `<${threshold.toFixed(decimals)} ₽` : `<${sym}${threshold.toFixed(decimals)}`
  }
  const formatted = val.toFixed(decimals)
  return cur === "RUB" ? `${formatted} ₽` : `${sym}${formatted}`
}

export function convertUsdToCurrency(
  usd: number | null | undefined,
  targetCurrency: DisplayCurrency,
  fxRates?: Record<string, number> | null
): number {
  const val = Number(usd ?? 0)
  if (!Number.isFinite(val) || val === 0) return 0
  if (targetCurrency === "USD") return val
  const rate = Number(fxRates?.[targetCurrency] || currentFxRates[targetCurrency] || DEFAULT_FX_RATES[targetCurrency] || 1)
  return val * rate
}

export function convertCurrencyAmount(
  amount: number | null | undefined,
  fromCurrency: string,
  toCurrency: DisplayCurrency,
  fxRates?: Record<string, number> | null
): number {
  const val = Number(amount ?? 0)
  if (!Number.isFinite(val) || val === 0) return 0
  const src = (fromCurrency || "USD").toUpperCase() === "RMB" ? "CNY" : (fromCurrency || "USD").toUpperCase()
  if (src === toCurrency) return val
  const rates = fxRates || currentFxRates
  const srcRate = src === "USD" ? 1 : Number(rates[src] || DEFAULT_FX_RATES[src] || 1)
  const usd = srcRate > 0 ? val / srcRate : val
  return convertUsdToCurrency(usd, toCurrency, rates)
}

export function formatConvertedUsd(
  usd: number | null | undefined,
  displayCurrency: DisplayCurrency = currentDisplayCurrency,
  fxRates?: Record<string, number> | null,
  opts?: { decimals?: number }
): string {
  const converted = convertUsdToCurrency(usd, displayCurrency, fxRates || currentFxRates)
  return formatMoney(converted, displayCurrency, opts)
}

export function formatAmountInDisplayCurrency(
  amount: number | null | undefined,
  sourceCurrency = "USD",
  opts?: { decimals?: number }
): string {
  const converted = convertCurrencyAmount(amount, sourceCurrency, currentDisplayCurrency, currentFxRates)
  return formatMoney(converted, currentDisplayCurrency, opts)
}

/**
 * Formats a USD cost in the globally selected DisplayCurrency (USD / RUB / CNY / EUR)
 * using live FX rates. Preserves sub-cent precision for tiny API calls.
 */
export function formatUsd(cost: number | null | undefined, exactCost?: number | null): string {
  const val = Number(exactCost !== undefined && exactCost !== null ? exactCost : cost ?? 0)
  if (currentDisplayCurrency === "USD") {
    if (!Number.isFinite(val) || val <= 0) return "$0.000"
    const rounded = Math.round(val * 1000) / 1000
    if (rounded === 0) return "<$0.001"
    return `$${rounded.toFixed(3)}`
  }
  return formatConvertedUsd(val, currentDisplayCurrency, currentFxRates)
}

export function splitModelEffort(modelId: string): { baseId: string; effort: string | null } {
  const trimmed = (modelId || "").trim()
  const m = /-(extra-low|minimal|low|medium|high|xhigh|max)$/i.exec(trimmed)
  if (!m) return { baseId: trimmed, effort: null }
  return {
    baseId: trimmed.slice(0, m.index),
    effort: m[1].toLowerCase(),
  }
}
