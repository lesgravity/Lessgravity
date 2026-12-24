import { getLang } from "../i18n"

/**
 * Shared formatting, URL classification, and browser helper utilities.
 * Zero external dependencies so any renderer component or utility can import cleanly.
 */

/** Formats token counts cleanly: 0 -> "0", 950 -> "950", 12_400 -> "12.4k", 1_550_000 -> "1.55M", 1_250_000_000 -> "1.25B". */
export function formatTokenCount(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return "0"
  if (n >= 1_000_000_000) {
    const b = n / 1_000_000_000
    return `${Number(b.toFixed(b >= 10 ? 1 : 2))}B`
  }
  if (n >= 1_000_000) {
    const m = n / 1_000_000
    return `${m >= 100 ? Math.round(m) : Number(m.toFixed(m >= 10 ? 1 : 2))}M`
  }
  if (n >= 1_000) {
    const k = n / 1_000
    return `${k >= 100 ? Math.round(k) : Number(k.toFixed(1))}k`
  }
  return String(Math.round(n))
}

/** Formats latency in milliseconds: null/0 -> "—", 42 -> "42 ms" / "42 мс", 1420 -> "1.4 s" / "1.4 с". */
export function formatLatencyMs(ms: number | null | undefined): string {
  if (ms == null || !Number.isFinite(ms) || ms <= 0) return "—"
  const en = getLang() === "en"
  if (ms >= 1000) return en ? `${(ms / 1000).toFixed(1)} s` : `${(ms / 1000).toFixed(1)} с`
  return en ? `${Math.round(ms)} ms` : `${Math.round(ms)} мс`
}

/** Formats duration in milliseconds: 420 -> "420 ms", 12_300 -> "12.3 s", 135_000 -> "2m 15s", 3_900_000 -> "1h 05m". */
export function formatDurationMs(ms: number | null | undefined): string {
  if (ms == null || !Number.isFinite(ms) || ms <= 0) return "—"
  const en = getLang() === "en"
  if (ms < 1000) return en ? `${Math.round(ms)} ms` : `${Math.round(ms)} мс`
  if (ms < 60_000) return en ? `${(ms / 1000).toFixed(1)} s` : `${(ms / 1000).toFixed(1)} с`
  const totalSec = Math.floor(ms / 1000)
  const h = Math.floor(totalSec / 3600)
  const m = Math.floor((totalSec % 3600) / 60)
  const s = totalSec % 60
  if (h > 0) return en ? `${h}h ${String(m).padStart(2, "0")}m` : `${h}ч ${String(m).padStart(2, "0")}м`
  return en ? `${m}m ${s}s` : `${m}м ${s}с`
}

/** Formats an ISO timestamp into localized relative time (EN/RU). */
export function formatRelativeTimeRu(iso?: string | null): string {
  if (!iso) return "—"
  const ts = Date.parse(iso)
  if (!Number.isFinite(ts)) return "—"
  const en = getLang() === "en"
  const diffMs = Date.now() - ts
  if (diffMs < 0) {
    const aheadMs = Math.abs(diffMs)
    if (aheadMs < 5_000) return en ? "now" : "сейчас"
    if (aheadMs < 60_000) {
      const n = Math.max(1, Math.round(aheadMs / 1000))
      return en ? `in ${n}s` : `через ${n} с`
    }
    if (aheadMs < 3_600_000) {
      const n = Math.round(aheadMs / 60_000)
      return en ? `in ${n}m` : `через ${n} мин`
    }
    if (aheadMs < 86_400_000) {
      const n = Math.round(aheadMs / 3_600_000)
      return en ? `in ${n}h` : `через ${n} ч`
    }
    const n = Math.round(aheadMs / 86_400_000)
    return en ? `in ${n}d` : `через ${n} дн`
  }
  if (diffMs < 10_000) return en ? "just now" : "только что"
  if (diffMs < 60_000) {
    const n = Math.round(diffMs / 1000)
    return en ? `${n}s ago` : `${n} с назад`
  }
  if (diffMs < 3_600_000) {
    const n = Math.floor(diffMs / 60_000)
    return en ? `${n}m ago` : `${n} мин назад`
  }
  if (diffMs < 86_400_000) {
    const n = Math.floor(diffMs / 3_600_000)
    return en ? `${n}h ago` : `${n} ч назад`
  }
  const n = Math.floor(diffMs / 86_400_000)
  return en ? `${n}d ago` : `${n} дн назад`
}

/** Formats an ISO timestamp into 24-hour local clock time `HH:MM:SS`. */
export function formatClockTime(iso?: string | null): string {
  if (!iso) return "—"
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return "—"
  const hh = String(d.getHours()).padStart(2, "0")
  const mm = String(d.getMinutes()).padStart(2, "0")
  const ss = String(d.getSeconds()).padStart(2, "0")
  return `${hh}:${mm}:${ss}`
}

/**
 * Returns true if the URL (or bare host/host:port) points to loopback or Docker host loopback:
 * `localhost`, `*.localhost`, `127.x.x.x`, `::1`, `[::1]`, `0.0.0.0`, `host.docker.internal`, `gateway.docker.internal`.
 */
export function isLoopbackUrl(url?: string | null): boolean {
  if (!url) return false
  const trimmed = url.trim()
  if (!trimmed) return false
  if (trimmed === "::1" || trimmed === "[::1]") return true
  try {
    const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) ? trimmed : `http://${trimmed}`
    const parsed = new URL(withScheme)
    const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, "")
    if (
      host === "localhost" ||
      host.endsWith(".localhost") ||
      host === "::1" ||
      host === "0:0:0:0:0:0:0:1" ||
      host === "0.0.0.0" ||
      host === "host.docker.internal" ||
      host === "gateway.docker.internal"
    ) {
      return true
    }
    return /^127\.(?:25[0-5]|2[0-4]\d|1?\d?\d)\.(?:25[0-5]|2[0-4]\d|1?\d?\d)\.(?:25[0-5]|2[0-4]\d|1?\d?\d)$/.test(host)
  } catch {
    return false
  }
}

/** Opens an external URL via Electron's `openExternal` bridge when available, falling back to `window.open`. */
export function openExternalUrl(url: string): void {
  const trimmed = String(url || "").trim()
  if (!trimmed || typeof window === "undefined") return
  const desktopOpen = window.lessgravityDesktop?.openExternal
  if (typeof desktopOpen === "function") {
    desktopOpen(trimmed).catch(() => {
      window.open(trimmed, "_blank", "noopener,noreferrer")
    })
    return
  }
  window.open(trimmed, "_blank", "noopener,noreferrer")
}

/** Triggers a browser download for a Blob and always revokes the temporary ObjectURL to prevent memory leaks. */
export function downloadBlob(blob: Blob, fileName: string): void {
  if (typeof document === "undefined" || typeof URL === "undefined") return
  const url = URL.createObjectURL(blob)
  try {
    const a = document.createElement("a")
    a.href = url
    a.download = fileName || "download"
    a.style.display = "none"
    document.body.appendChild(a)
    a.click()
    document.body.removeChild(a)
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }
}

/** Triggers a browser download for text content with automatic ObjectURL cleanup. */
export function downloadTextFile(
  content: string,
  fileName: string,
  mimeType = "text/plain;charset=utf-8"
): void {
  downloadBlob(new Blob([content], { type: mimeType }), fileName)
}
