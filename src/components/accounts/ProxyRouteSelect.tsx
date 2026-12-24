import { tr, useI18n } from "../../i18n"
import type { ProxySubscriptionSummary, SanitizedAccount, SanitizedProxy } from "../../types"

export function accountToProxyRouteValue(
  acc: Pick<SanitizedAccount, "proxyMode" | "proxyId" | "stickyCountry" | "stickyCountryLocked">
): string {
  if (acc.proxyMode === "pool" && acc.proxyId) return `pool:${acc.proxyId}`
  if (acc.proxyMode === "specific" && acc.proxyId) return acc.proxyId
  if (acc.proxyMode === "auto" && acc.stickyCountryLocked && acc.stickyCountry) {
    return `country:${acc.stickyCountry.toUpperCase()}`
  }
  return acc.proxyMode || "auto"
}

export function parseProxyRouteValue(val: string): {
  proxyMode: "auto" | "direct" | "specific" | "pool"
  proxyId: string | null
  proxyCountry?: string | null
} {
  if (val === "auto" || val === "direct" || val === "pool") {
    return { proxyMode: val, proxyId: null }
  }
  if (val.startsWith("country:")) {
    return { proxyMode: "auto", proxyId: null, proxyCountry: val.slice(8).trim().toUpperCase() || null }
  }
  if (val.startsWith("pool:")) {
    return { proxyMode: "pool", proxyId: val.slice(5) || null }
  }
  return { proxyMode: "specific", proxyId: val }
}

export function getLockedPoolLabel(
  proxyId: string | null,
  subscriptions: ProxySubscriptionSummary[]
): string | null {
  if (!proxyId) return null
  if (proxyId === "__manual__") return tr("Ручные прокси", "Manual proxies")
  return subscriptions.find((s) => s.id === proxyId)?.name || proxyId
}

export interface ProxyRouteSelectProps {
  value: string
  proxies: SanitizedProxy[]
  subscriptions: ProxySubscriptionSummary[]
  onChange: (value: string) => void
  className?: string
  compact?: boolean
}

export function ProxyRouteSelect({
  value,
  proxies,
  subscriptions,
  onChange,
  className = "",
  compact = false,
}: ProxyRouteSelectProps) {
  const { L } = useI18n()
  const manualProxies = proxies.filter((p) => !p.subscriptionId)

  const countryBuckets = (() => {
    const map = new Map<string, number>()
    for (const p of proxies) {
      if (!p.enabled) continue
      const c = (p.country || "").trim().toUpperCase()
      if (!c) continue
      map.set(c, (map.get(c) || 0) + 1)
    }
    return Array.from(map.entries()).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
  })()

  const summarizeCountries = (items: SanitizedProxy[]): string => {
    const set = new Set<string>()
    for (const p of items) {
      if (p.country) set.add(p.country.toUpperCase())
    }
    const list = Array.from(set).slice(0, 4)
    return list.length > 0 ? `${list.join(",")}${set.size > 4 ? "…" : ""}` : ""
  }

  return (
    <select
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className={className}
    >
      <optgroup label={L("Автоматические маршруты", "Automatic routes")}>
        <option value="auto">
          {compact
            ? L("🔒 1 страна · 1 прокси", "🔒 1 country · 1 proxy")
            : L("🔒 Одна страна + один прокси (IP не меняется)", "🔒 Single country + single proxy (sticky IP)")}
        </option>
        <option value="pool">
          {compact
            ? L("Любой пул (ротация IP)", "Any pool (IP rotation)")
            : L("Любой пул прокси (ротация IP — не рекомендуется)", "Any proxy pool (IP rotation — not recommended)")}
        </option>
        <option value="direct">
          {compact
            ? L("Нет (напрямую)", "None (direct)")
            : L("Нет — напрямую без прокси (DoH / IPv4)", "None — direct without proxy (DoH / IPv4)")}
        </option>
      </optgroup>

      {countryBuckets.length > 0 && (
        <optgroup label={L("Страна прокси (один узел, sticky)", "Proxy country (single node, sticky)")}>
          {countryBuckets.map(([code, count]) => (
            <option key={code} value={`country:${code}`}>
              🌍 {L("Страна", "Country")}: {code} ({count} {L("узл.", "nodes")})
            </option>
          ))}
        </optgroup>
      )}

      {(subscriptions.length > 0 || manualProxies.length > 0) && (
        <optgroup label={L("Лок на пул прокси (иначе другой пул той же страны)", "Lock to proxy pool (fallback to same country)")}>
          {subscriptions.map((sub) => {
            const subNodes = proxies.filter((p) => p.subscriptionId === sub.id)
            const countries = summarizeCountries(subNodes)
            return (
              <option key={sub.id} value={`pool:${sub.id}`}>
                🔒 {L("Пул", "Pool")}: {sub.name} ({subNodes.length || sub.nodeCount}
                {countries ? ` · ${countries}` : ""})
              </option>
            )
          })}
          {manualProxies.length > 0 && (
            <option value="pool:__manual__">
              🔒 {L("Пул: Ручные прокси", "Pool: Manual proxies")} ({manualProxies.length}
              {summarizeCountries(manualProxies) ? ` · ${summarizeCountries(manualProxies)}` : ""})
            </option>
          )}
        </optgroup>
      )}

      {proxies.length > 0 && (
        <optgroup label={L("Конкретный прокси", "Specific proxy")}>
          {proxies.map((p) => (
            <option key={p.id} value={p.id}>
              [{p.protocol}] {p.name}
            </option>
          ))}
        </optgroup>
      )}
    </select>
  )
}
