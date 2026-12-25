import { tr } from "./i18n"
import type { NotificationCategory, NotificationEventKey, NotificationNavTarget } from "./types"

export type ToastKind = "error" | "success" | "info" | "warning" | "loading"

export interface ToastItem {
  id: string
  kind: ToastKind
  title: string
  description?: string
  durationMs: number
  createdAt: number
  paused?: boolean
}

export interface NotificationHistoryItem {
  id: string
  kind: Exclude<ToastKind, "loading">
  title: string
  description?: string
  createdAt: number
  read: boolean
  category?: NotificationCategory
  eventKey?: NotificationEventKey
  navTarget?: NotificationNavTarget
}

export interface ToastOptions {
  id?: string
  description?: string
  durationMs?: number
  /** Skip recording into in-memory notification history (default false) */
  ephemeral?: boolean
  /** Skip popping floating toast (still records into Notification Center history when ephemeral !== true) */
  historyOnly?: boolean
  category?: NotificationCategory
  eventKey?: NotificationEventKey
  navTarget?: NotificationNavTarget
}

type ToastListener = (items: ToastItem[]) => void
type HistoryListener = (items: NotificationHistoryItem[]) => void

const MAX_TOASTS = 5
const MAX_HISTORY = 200
const MIN_AUTO_DISMISS_MS = 3500

// Strictly in-memory stores — reset automatically when the app closes (never persisted to disk)
let items: ToastItem[] = []
let history: NotificationHistoryItem[] = []
let historyPanelOpen = false

const listeners = new Set<ToastListener>()
const historyListeners = new Set<HistoryListener>()
const timers = new Map<string, ReturnType<typeof setTimeout>>()
const remainingMsMap = new Map<string, number>()
const timerStartedAtMap = new Map<string, number>()

function emitToasts() {
  const snapshot = [...items]
  for (const l of listeners) l(snapshot)
}

function emitHistory() {
  const snapshot = [...history]
  for (const l of historyListeners) l(snapshot)
}

function clearTimer(id: string) {
  const existing = timers.get(id)
  if (existing) {
    clearTimeout(existing)
    timers.delete(id)
  }
  timerStartedAtMap.delete(id)
}

function scheduleDismiss(id: string, durationMs: number) {
  clearTimer(id)
  if (durationMs <= 0) {
    remainingMsMap.delete(id)
    return
  }
  remainingMsMap.set(id, durationMs)
  timerStartedAtMap.set(id, Date.now())
  const t = setTimeout(() => {
    dismissToast(id)
  }, durationMs)
  timers.set(id, t)
}

export function pauseToastTimer(id: string) {
  const startedAt = timerStartedAtMap.get(id)
  const prevRem = remainingMsMap.get(id)
  if (startedAt && typeof prevRem === "number") {
    const elapsed = Date.now() - startedAt
    remainingMsMap.set(id, Math.max(1500, prevRem - elapsed))
  }
  clearTimer(id)
  items = items.map((x) => (x.id === id ? { ...x, paused: true } : x))
  emitToasts()
}

export function resumeToastTimer(id: string) {
  const found = items.find((x) => x.id === id)
  if (!found || found.durationMs <= 0) return
  items = items.map((x) => (x.id === id ? { ...x, paused: false } : x))
  emitToasts()
  const rem = remainingMsMap.get(id)
  scheduleDismiss(id, Math.max(2000, typeof rem === "number" ? rem : found.durationMs))
}

export function dismissToast(id: string) {
  clearTimer(id)
  remainingMsMap.delete(id)
  const next = items.filter((x) => x.id !== id)
  if (next.length !== items.length) {
    items = next
    emitToasts()
  }
}

export function clearAllToasts() {
  for (const t of timers.values()) clearTimeout(t)
  timers.clear()
  remainingMsMap.clear()
  timerStartedAtMap.clear()
  items = []
  emitToasts()
}

export function subscribeToasts(listener: ToastListener): () => void {
  listeners.add(listener)
  listener([...items])
  return () => {
    listeners.delete(listener)
  }
}

export function subscribeNotificationHistory(listener: HistoryListener): () => void {
  historyListeners.add(listener)
  listener([...history])
  return () => {
    historyListeners.delete(listener)
  }
}

export function setNotificationPanelOpen(open: boolean) {
  historyPanelOpen = open
  if (open) {
    markAllNotificationsRead()
  }
}

export function markAllNotificationsRead() {
  let changed = false
  history = history.map((item) => {
    if (!item.read) {
      changed = true
      return { ...item, read: true }
    }
    return item
  })
  if (changed) emitHistory()
}

export function clearNotificationHistory() {
  if (history.length === 0) return
  history = []
  emitHistory()
}

export function removeNotificationHistoryItem(id: string) {
  const next = history.filter((x) => x.id !== id)
  if (next.length !== history.length) {
    history = next
    emitHistory()
  }
}

export function markNotificationRead(id: string) {
  let changed = false
  history = history.map((item) => {
    if (item.id === id && !item.read) {
      changed = true
      return { ...item, read: true }
    }
    return item
  })
  if (changed) emitHistory()
}

function recordHistory(
  kind: ToastKind,
  id: string,
  title: string,
  opts?: Pick<ToastOptions, "description" | "category" | "eventKey" | "navTarget">
) {
  if (kind === "loading") return
  const entry: NotificationHistoryItem = {
    id,
    kind,
    title,
    description: opts?.description,
    createdAt: Date.now(),
    read: historyPanelOpen,
    ...(opts?.category ? { category: opts.category } : {}),
    ...(opts?.eventKey ? { eventKey: opts.eventKey } : {}),
    ...(opts?.navTarget ? { navTarget: opts.navTarget } : {}),
  }
  const existingIdx = history.findIndex((x) => x.id === id)
  if (existingIdx >= 0) {
    history = [entry, ...history.filter((x) => x.id !== id)].slice(0, MAX_HISTORY)
  } else {
    history = [entry, ...history].slice(0, MAX_HISTORY)
  }
  emitHistory()
}

export function formatErrorMessage(err: unknown, fallback = tr("Произошла ошибка", "An error occurred")): string {
  const raw =
    typeof err === "string"
      ? err
      : err instanceof Error
        ? err.message
        : err && typeof err === "object" && "message" in err
          ? String((err as { message?: unknown }).message ?? "")
          : ""
  const clean = raw.trim()
  if (!clean) return fallback

  const exactMap: Record<string, [string, string]> = {
    "Cannot edit another user's account": ["Нельзя изменять аккаунт другого пользователя", "Cannot edit another user's account"],
    "Cannot delete another user's account": ["Нельзя удалить аккаунт другого пользователя", "Cannot delete another user's account"],
    "Cannot delete built-in root admin": ["Нельзя удалить системного администратора", "Cannot delete built-in root admin"],
    "Forbidden: cannot manage proxies": ["Нет прав на управление прокси", "Insufficient permissions to manage proxies"],
    "Forbidden": ["Недостаточно прав для этого действия", "Insufficient permissions for this action"],
    "Unauthorized": ["Неверный API-ключ или нет доступа", "Invalid API key or unauthorized"],
    "Invalid API key": ["Неверный API-ключ", "Invalid API key"],
    "Failed to fetch": ["Не удалось подключиться к серверу", "Failed to connect to server"],
    "Load failed": ["Не удалось подключиться к серверу", "Failed to connect to server"],
    "NetworkError when attempting to fetch resource.": ["Ошибка сети: сервер недоступен", "Network error: server unreachable"],
  }

  if (exactMap[clean]) return tr(exactMap[clean][0], exactMap[clean][1])
  if (/^HTTP 401\b/i.test(clean)) return tr("Неверный API-ключ или сессия истекла (401)", "Invalid API key or session expired (401)")
  if (/^HTTP 403\b/i.test(clean)) return tr("Недостаточно прав для этого действия (403)", "Insufficient permissions for this action (403)")
  if (/^HTTP 404\b/i.test(clean)) return tr("Объект не найден на сервере (404)", "Resource not found on server (404)")
  if (/^HTTP 5\d\d\b/i.test(clean)) return tr(`Внутренняя ошибка сервера (${clean})`, `Internal server error (${clean})`)
  if (/^This operation was aborted|^The operation was aborted|^The user aborted a request/i.test(clean)) {
    return tr("Превышено время ожидания ответа", "Request timed out")
  }
  return clean
}

function push(kind: ToastKind, title: string, opts?: ToastOptions): string {
  const id = opts?.id || `t_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`
  const defaultDuration =
    kind === "loading" ? 0 : kind === "error" ? 8000 : kind === "warning" ? 6500 : 5000
  const rawDuration = opts?.durationMs !== undefined ? opts.durationMs : defaultDuration
  const durationMs =
    kind === "loading" || rawDuration <= 0
      ? 0
      : Math.max(MIN_AUTO_DISMISS_MS, rawDuration)

  const nextItem: ToastItem = {
    id,
    kind,
    title,
    description: opts?.description,
    durationMs,
    createdAt: Date.now(),
    paused: false,
  }

  if (!opts?.ephemeral) {
    recordHistory(kind, id, title, opts)
  }

  if (opts?.historyOnly) {
    return id
  }

  const idx = items.findIndex((x) => x.id === id)
  if (idx >= 0) {
    items = items.map((x) => (x.id === id ? nextItem : x))
  } else {
    const nextList = [nextItem, ...items]
    if (nextList.length > MAX_TOASTS) {
      for (const dropped of nextList.slice(MAX_TOASTS)) {
        clearTimer(dropped.id)
        remainingMsMap.delete(dropped.id)
      }
    }
    items = nextList.slice(0, MAX_TOASTS)
  }

  emitToasts()
  scheduleDismiss(id, durationMs)
  return id
}

export const toast = {
  error(
    errOrMsg: unknown,
    titleOrOpts?: string | ToastOptions,
    extraOpts?: ToastOptions
  ): string {
    const formatted = formatErrorMessage(errOrMsg)
    if (typeof titleOrOpts === "string") {
      return push("error", titleOrOpts, { ...extraOpts, description: formatted })
    }
    return push("error", formatted, titleOrOpts)
  },
  success(title: string, opts?: ToastOptions): string {
    return push("success", title, opts)
  },
  info(title: string, opts?: ToastOptions): string {
    return push("info", title, opts)
  },
  warning(title: string, opts?: ToastOptions): string {
    return push("warning", title, opts)
  },
  loading(title: string, opts?: ToastOptions): string {
    return push("loading", title, { durationMs: 0, ...opts })
  },
  dismiss: dismissToast,
  clear: clearAllToasts,
}
