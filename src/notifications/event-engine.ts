import { toast, type ToastKind } from "../toast"
import { tr } from "../i18n"
import type {
  NotificationCategory,
  NotificationEventKey,
  NotificationNavTarget,
  NotificationPreferences,
} from "../types"

const STORAGE_KEY = "lg:notificationPrefs"

export const ALL_NOTIFICATION_EVENT_KEYS: NotificationEventKey[] = [
  "accountQuotaRestored",
  "accountQuotaLow",
  "accountQuotaDepleted",
  "accountQuotaChanged",
  "accountHealthChanged",
  "accountBalanceChanged",
  "accountAddedOrRemoved",
  "sessionCompleted",
  "sessionError",
  "sessionQuestion",
  "sessionPlanCompleted",
  "sessionContextCompacted",
  "sessionSubagent",
  "sessionTerminalExited",
  "automationTriggered",
  "pcApprovalRequested",
  "pcBridgeStatus",
  "followgSynced",
  "gitEvents",
  "proxyHealthChanged",
  "gatewayErrors",
  "routesUpdated",
  "pluginUpdates",
  "harnessUpdates",
  "appAndServerUpdates",
]

export const DEFAULT_NOTIFICATION_EVENTS: Record<NotificationEventKey, boolean> = {
  // Accounts & Quotas
  accountQuotaRestored: true,
  accountQuotaLow: true,
  accountQuotaDepleted: true,
  accountQuotaChanged: false,
  accountHealthChanged: true,
  accountBalanceChanged: true,
  accountAddedOrRemoved: true,
  // Sessions & Agent
  sessionCompleted: true,
  sessionError: true,
  sessionQuestion: true,
  sessionPlanCompleted: true,
  sessionContextCompacted: true,
  sessionSubagent: false,
  sessionTerminalExited: true,
  automationTriggered: true,
  // PC Bridge & Files
  pcApprovalRequested: true,
  pcBridgeStatus: true,
  followgSynced: true,
  gitEvents: true,
  // Network & Gateway
  proxyHealthChanged: true,
  gatewayErrors: true,
  routesUpdated: false,
  // System & Updates
  pluginUpdates: true,
  harnessUpdates: true,
  appAndServerUpdates: true,
}

export const DEFAULT_NOTIFICATION_PREFS: NotificationPreferences = {
  inAppToasts: true,
  osNotifications: true,
  osOnlyWhenUnfocused: true,
  quietMode: false,
  quotaLowThresholdPct: 20,
  quotaDeltaPct: 10,
  balanceLowThresholdUsd: 5,
  events: { ...DEFAULT_NOTIFICATION_EVENTS },
}

export interface NotificationEventDescriptor {
  key: NotificationEventKey
  category: NotificationCategory
  titleRu: string
  titleEn: string
  descRu: string
  descEn: string
  urgent?: boolean
}

export const NOTIFICATION_CATEGORY_META: Array<{
  id: NotificationCategory
  titleRu: string
  titleEn: string
}> = [
  { id: "accounts", titleRu: "Аккаунты и квоты", titleEn: "Accounts & Quotas" },
  { id: "sessions", titleRu: "Агент и сессии", titleEn: "Agent & Sessions" },
  { id: "pc", titleRu: "PC Bridge и файлы", titleEn: "PC Bridge & Files" },
  { id: "network", titleRu: "Сеть и API-шлюз", titleEn: "Network & Gateway" },
  { id: "system", titleRu: "Система и обновления", titleEn: "System & Updates" },
]

export const NOTIFICATION_EVENT_CATALOG: NotificationEventDescriptor[] = [
  // 1. Accounts & Quotas
  {
    key: "accountQuotaRestored",
    category: "accounts",
    titleRu: "Лимиты / квота восстановились",
    titleEn: "Quota / limits restored",
    descRu: "Когда квота 5h/недельная/модельная сбросилась с 0% или снят rate-limit",
    descEn: "When 5h, weekly, or per-model quota resets from 0% or rate-limit clears",
  },
  {
    key: "accountQuotaLow",
    category: "accounts",
    titleRu: "Низкий остаток квоты",
    titleEn: "Low quota warning",
    descRu: "Когда остаток квоты падает ниже заданного порога (≤ %)",
    descEn: "When remaining quota drops below your configured percentage threshold",
  },
  {
    key: "accountQuotaDepleted",
    category: "accounts",
    titleRu: "Квота исчерпана (0% / 429)",
    titleEn: "Quota exhausted (0% / 429)",
    descRu: "Когда модель или аккаунт упёрлись в 0% лимита или получили HTTP 429",
    descEn: "When a model or account hits 0% remaining quota or HTTP 429 rate limit",
  },
  {
    key: "accountQuotaChanged",
    category: "accounts",
    titleRu: "Заметное изменение квоты (дельта)",
    titleEn: "Quota delta changes",
    descRu: "Уведомлять при изменении квоты на заданный шаг (≥ Δ%)",
    descEn: "Notify whenever quota changes by at least the configured delta step",
  },
  {
    key: "accountHealthChanged",
    category: "accounts",
    titleRu: "Статус и ошибки аккаунтов (401 / 403 / Восстановлен)",
    titleEn: "Account health & auth status (401 / 403 / Recovered)",
    descRu: "Истечение токена, запрет доступа (ToS/403), ошибки или возврат в Healthy",
    descEn: "Token expiration, forbidden/ToS blocks, errors, or recovery back to Healthy",
  },
  {
    key: "accountBalanceChanged",
    category: "accounts",
    titleRu: "Баланс PAYG (пополнение / низкий остаток / расход)",
    titleEn: "PAYG balance changes & low balance",
    descRu: "Обновление баланса API-ключа или падение ниже порога ($)",
    descEn: "API key balance changes or drops below your USD threshold",
  },
  {
    key: "accountAddedOrRemoved",
    category: "accounts",
    titleRu: "Добавление или удаление аккаунта",
    titleEn: "Account added or removed",
    descRu: "Когда в пул добавлен новый аккаунт/подписка или удалён существующий",
    descEn: "When a new account/subscription is added to or removed from the pool",
  },

  // 2. Agent & Sessions
  {
    key: "sessionCompleted",
    category: "sessions",
    titleRu: "Агент завершил задачу",
    titleEn: "Agent finished task",
    descRu: "Когда запуск агента успешно завершился в любой сессии",
    descEn: "When an agent run finishes successfully in any session",
  },
  {
    key: "sessionError",
    category: "sessions",
    titleRu: "Ошибка выполнения агента",
    titleEn: "Agent run failed",
    descRu: "Когда сессия завершилась с ошибкой модели, провайдера или цикла",
    descEn: "When a session stops due to a model, provider, or execution error",
  },
  {
    key: "sessionQuestion",
    category: "sessions",
    titleRu: "Агент задал вопрос (ждёт ответа)",
    titleEn: "Agent asking a question",
    descRu: "Интерактивный опрос, блокирующий дальнейшую работу агента",
    descEn: "Interactive prompt waiting for your choice before the agent can continue",
    urgent: true,
  },
  {
    key: "sessionPlanCompleted",
    category: "sessions",
    titleRu: "План выполнения завершён",
    titleEn: "Execution plan completed",
    descRu: "Когда все пункты плана агента перешли в статус «Готово»",
    descEn: "When every step in the active session execution plan is done",
  },
  {
    key: "sessionContextCompacted",
    category: "sessions",
    titleRu: "Сжатие контекста (Compaction)",
    titleEn: "Context compacted",
    descRu: "Уведомлять о завершении автоматического или ручного сжатия диалога",
    descEn: "Notify when automatic or manual context compaction finishes",
  },
  {
    key: "sessionSubagent",
    category: "sessions",
    titleRu: "Завершение и ошибки сабагентов",
    titleEn: "Subagent completed or failed",
    descRu: "Уведомления о завершении или сбое делегированных фоновых сабагентов",
    descEn: "Alerts when delegated background subagents finish or fail",
  },
  {
    key: "sessionTerminalExited",
    category: "sessions",
    titleRu: "Ошибка команды в терминале (exit ≠ 0)",
    titleEn: "Terminal command failed (exit ≠ 0)",
    descRu: "Когда фоновый или интерактивный терминал завершился с кодом ошибки",
    descEn: "When a sandbox or PC terminal process exits with a non-zero status code",
  },
  {
    key: "automationTriggered",
    category: "sessions",
    titleRu: "Отложенные задачи и триггеры очереди",
    titleEn: "Scheduled queue triggers fired",
    descRu: "Срабатывание триггеров: Cron, таймер, сброс квоты, выход ПК в сеть",
    descEn: "Cron, delay timer, quota recovery, PC online, or session idle triggers",
  },

  // 3. PC Bridge & Files
  {
    key: "pcApprovalRequested",
    category: "pc",
    titleRu: "Запрос подтверждения действия на ПК",
    titleEn: "PC action approval requested",
    descRu: "Критичный запрос разрешения на выполнение команды или правку на ПК",
    descEn: "Urgent approval request for executing a command or file edit on your PC",
    urgent: true,
  },
  {
    key: "pcBridgeStatus",
    category: "pc",
    titleRu: "Подключение и отключение PC Bridge",
    titleEn: "PC Bridge online / offline",
    descRu: "Когда компьютер подключается к серверу или теряет связь",
    descEn: "When a Desktop PC connects to or disconnects from the server",
  },
  {
    key: "followgSynced",
    category: "pc",
    titleRu: "Фоновая синхронизация файлов (.followg)",
    titleEn: "Background file sync (.followg)",
    descRu: "Когда изменения автоматически перенесены между песочницей и ПК",
    descEn: "When files are automatically synced between sandbox and PC",
  },
  {
    key: "gitEvents",
    category: "pc",
    titleRu: "Git-операции (commit, push, pull, repo)",
    titleEn: "Git operations (commit, push, pull, repo)",
    descRu: "Коммиты, пуши, пуллы и подключение репозиториев в песочнице",
    descEn: "Commits, pushes, pulls, and repository attach/detach actions in workspace",
  },

  // 4. Network & Gateway
  {
    key: "proxyHealthChanged",
    category: "network",
    titleRu: "Состояние прокси (сбой / блокировка / восстановление)",
    titleEn: "Proxy health changes (degraded / blocked / healthy)",
    descRu: "Когда прокси перестал отвечать, заблокирован или снова стал Healthy",
    descEn: "When a proxy degrades, gets blocked, or recovers back to Healthy",
  },
  {
    key: "gatewayErrors",
    category: "network",
    titleRu: "Ошибки API-шлюза (HTTP 401/403/429/5xx)",
    titleEn: "API Gateway errors (HTTP 401/403/429/5xx)",
    descRu: "Когда запрос через внешний API-шлюз завершился ошибкой",
    descEn: "When an external API Gateway request fails with an HTTP error",
  },
  {
    key: "routesUpdated",
    category: "network",
    titleRu: "Изменения правил маршрутизации моделей",
    titleEn: "Model routing rule updates",
    descRu: "Создание, изменение или удаление маршрутов в шлюзе",
    descEn: "Creating, updating, or deleting gateway model routing rules",
  },

  // 5. System & Updates
  {
    key: "pluginUpdates",
    category: "system",
    titleRu: "Плагины: обновления, установка и новые версии",
    titleEn: "Plugins: updates, installs & new versions",
    descRu: "Автообновления плагинов, ручная установка или найденные обновления",
    descEn: "Plugin auto-updates, installations, or newly detected versions",
  },
  {
    key: "harnessUpdates",
    category: "system",
    titleRu: "CLI-оболочки (Harnesses): установка и обновления",
    titleEn: "CLI Harnesses: installs & updates",
    descRu: "Завершение установки/обновления оболочки, ошибки или новая версия в npm",
    descEn: "Harness install/update completion, errors, or new npm version available",
  },
  {
    key: "appAndServerUpdates",
    category: "system",
    titleRu: "Обновления Lessgravity (клиент и сервер)",
    titleEn: "Lessgravity app & server updates",
    descRu: "Выход новой версии Desktop или Engine и готовность к перезапуску",
    descEn: "New Desktop or Engine version available or ready to relaunch",
  },
]

export function normalizeNotificationPrefs(
  raw: unknown,
  legacyDesktopFlag?: boolean
): NotificationPreferences {
  const obj = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {}
  const rawEvents =
    obj.events && typeof obj.events === "object" && !Array.isArray(obj.events)
      ? (obj.events as Record<string, unknown>)
      : {}
  const events: Record<NotificationEventKey, boolean> = { ...DEFAULT_NOTIFICATION_EVENTS }
  for (const key of ALL_NOTIFICATION_EVENT_KEYS) {
    if (typeof rawEvents[key] === "boolean") {
      events[key] = rawEvents[key] as boolean
    }
  }
  const lowPct = Number(obj.quotaLowThresholdPct)
  const deltaPct = Number(obj.quotaDeltaPct)
  const balUsd = Number(obj.balanceLowThresholdUsd)
  return {
    inAppToasts:
      typeof obj.inAppToasts === "boolean" ? obj.inAppToasts : DEFAULT_NOTIFICATION_PREFS.inAppToasts,
    osNotifications:
      typeof obj.osNotifications === "boolean"
        ? obj.osNotifications
        : typeof legacyDesktopFlag === "boolean"
          ? legacyDesktopFlag
          : DEFAULT_NOTIFICATION_PREFS.osNotifications,
    osOnlyWhenUnfocused:
      typeof obj.osOnlyWhenUnfocused === "boolean"
        ? obj.osOnlyWhenUnfocused
        : DEFAULT_NOTIFICATION_PREFS.osOnlyWhenUnfocused,
    quietMode:
      typeof obj.quietMode === "boolean" ? obj.quietMode : DEFAULT_NOTIFICATION_PREFS.quietMode,
    quotaLowThresholdPct: Number.isFinite(lowPct)
      ? Math.max(1, Math.min(90, Math.round(lowPct)))
      : DEFAULT_NOTIFICATION_PREFS.quotaLowThresholdPct,
    quotaDeltaPct: Number.isFinite(deltaPct)
      ? Math.max(1, Math.min(50, Math.round(deltaPct)))
      : DEFAULT_NOTIFICATION_PREFS.quotaDeltaPct,
    balanceLowThresholdUsd: Number.isFinite(balUsd)
      ? Math.max(0, Math.min(10_000, Number(balUsd.toFixed(2))))
      : DEFAULT_NOTIFICATION_PREFS.balanceLowThresholdUsd,
    events,
  }
}

export function loadLocalNotificationPrefs(): NotificationPreferences {
  const legacyFlag =
    typeof localStorage !== "undefined"
      ? localStorage.getItem("lg:desktopNotifications") !== "0"
      : true
  try {
    const raw = typeof localStorage !== "undefined" ? localStorage.getItem(STORAGE_KEY) : null
    if (!raw) return normalizeNotificationPrefs(null, legacyFlag)
    return normalizeNotificationPrefs(JSON.parse(raw), legacyFlag)
  } catch {
    return normalizeNotificationPrefs(null, legacyFlag)
  }
}

export function saveLocalNotificationPrefs(prefs: NotificationPreferences): NotificationPreferences {
  const normalized = normalizeNotificationPrefs(prefs)
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(normalized))
    localStorage.setItem("lg:desktopNotifications", normalized.osNotifications ? "1" : "0")
  } catch {
    // ignore storage errors
  }
  return normalized
}

// --- Web Audio API subtle notification chime (no external audio assets required) ---
let sharedAudioCtx: AudioContext | null = null
let lastChimeAt = 0

export function playNotificationChime(kind: Exclude<ToastKind, "loading">): void {
  if (typeof window === "undefined") return
  const nowMs = Date.now()
  if (nowMs - lastChimeAt < 700) return
  lastChimeAt = nowMs

  try {
    const Ctx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
    if (!Ctx) return
    if (!sharedAudioCtx) sharedAudioCtx = new Ctx()
    if (sharedAudioCtx.state === "suspended") {
      void sharedAudioCtx.resume()
    }
    const ctx = sharedAudioCtx
    const t0 = ctx.currentTime

    const notes =
      kind === "error"
        ? [330, 247]
        : kind === "warning"
          ? [523.25, 440]
          : kind === "success"
            ? [587.33, 880]
            : [659.25]

    notes.forEach((freq, idx) => {
      const osc = ctx.createOscillator()
      const gain = ctx.createGain()
      osc.type = "sine"
      osc.frequency.setValueAtTime(freq, t0 + idx * 0.08)
      gain.gain.setValueAtTime(0.0001, t0 + idx * 0.08)
      gain.gain.exponentialRampToValueAtTime(0.045, t0 + idx * 0.08 + 0.015)
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + idx * 0.08 + 0.19)
      osc.connect(gain)
      gain.connect(ctx.destination)
      osc.start(t0 + idx * 0.08)
      osc.stop(t0 + idx * 0.08 + 0.21)
    })
  } catch {
    // audio playback blocked or unsupported
  }
}

function showOsNotification(opts: {
  title: string
  body?: string
  tag?: string
  navTarget?: NotificationNavTarget
  onNavigate?: (target: NotificationNavTarget) => void
}): void {
  if (typeof window === "undefined") return
  if (window.lessgravityDesktop?.showNotification) {
    window.lessgravityDesktop
      .showNotification({
        title: opts.title,
        body: opts.body,
        tag: opts.tag,
        navTarget: opts.navTarget,
      })
      .catch(() => {})
    return
  }
  if (typeof Notification !== "undefined" && Notification.permission === "granted") {
    try {
      const n = new Notification(opts.title, {
        body: opts.body,
        tag: opts.tag,
      })
      n.onclick = () => {
        try {
          window.focus()
        } catch {
          // ignore
        }
        if (opts.navTarget && opts.onNavigate) opts.onNavigate(opts.navTarget)
        n.close()
      }
    } catch {
      // ignore browser Notification restrictions
    }
  }
}

export interface EmitAppNotificationParams {
  eventKey: NotificationEventKey
  category: NotificationCategory
  kind: Exclude<ToastKind, "loading">
  title: string
  description?: string
  id?: string
  durationMs?: number
  navTarget?: NotificationNavTarget
  /** Optional bypass quiet mode (used only for critical PC approval or explicit user test) */
  bypassQuiet?: boolean
  /** Throttle window in ms for identical `id` / throttleKey */
  throttleMs?: number
  throttleKey?: string
  prefs: NotificationPreferences
  soundEnabled: boolean
  onNavigate?: (target: NotificationNavTarget) => void
}

const eventThrottleMap = new Map<string, number>()

export function emitAppNotification(params: EmitAppNotificationParams): void {
  const { prefs, eventKey, category, kind, title, description, id, durationMs, navTarget } = params
  if (!prefs.events[eventKey]) return

  if (params.throttleMs && params.throttleMs > 0) {
    const tk = params.throttleKey || id || `${eventKey}:${title}`
    const prev = eventThrottleMap.get(tk) || 0
    const now = Date.now()
    if (now - prev < params.throttleMs) return
    eventThrottleMap.set(tk, now)
    if (eventThrottleMap.size > 1000) {
      const oldest = eventThrottleMap.keys().next().value
      if (oldest !== undefined) eventThrottleMap.delete(oldest)
    }
  }

  const descriptor = NOTIFICATION_EVENT_CATALOG.find((e) => e.key === eventKey)
  const isUrgent = Boolean(params.bypassQuiet || descriptor?.urgent)
  const muted = prefs.quietMode && !isUrgent
  const historyOnly = muted || !prefs.inAppToasts

  const toastOpts = {
    id,
    description,
    durationMs,
    historyOnly,
    category,
    eventKey,
    navTarget,
  }

  if (kind === "error") {
    if (description) {
      toast.error(description, title, toastOpts)
    } else {
      toast.error(title, toastOpts)
    }
  } else if (kind === "success") {
    toast.success(title, toastOpts)
  } else if (kind === "warning") {
    toast.warning(title, toastOpts)
  } else {
    toast.info(title, toastOpts)
  }

  if (!muted && prefs.osNotifications) {
    const isFocused = typeof document !== "undefined" ? document.hasFocus() : true
    if (!prefs.osOnlyWhenUnfocused || !isFocused || isUrgent) {
      showOsNotification({
        title,
        body: description,
        tag: id || eventKey,
        navTarget,
        onNavigate: params.onNavigate,
      })
    }
  }

  if (!muted && params.soundEnabled) {
    playNotificationChime(kind)
  }
}

// =========================================================================
// Stateful Account Quota & Health Diff Tracker (port + enhancements)
// =========================================================================

export interface TrackedWindowSnap {
  id: string
  label: string
  remainingPct: number
  resetAt: string | null
}

export interface TrackedAccountSnap {
  id: string
  provider: string
  label: string
  authType: string
  isPayg: boolean
  enabled: boolean
  healthStatus: string
  overallRemainingPct: number | null
  fiveHourRemainingPct: number | null
  weeklyRemainingPct: number | null
  resetAt: string | null
  cooldownUntil: string | null
  lastError: string
  groups: Record<
    string,
    {
      id: string
      displayName: string
      windows: Record<string, TrackedWindowSnap>
    }
  >
  billing: {
    balanceAmount: number | null
    balanceCurrency: string
    spentUsd: number
  } | null
}

export type AccountDiffEvent =
  | {
      type: "account_created"
      account: TrackedAccountSnap
    }
  | {
      type: "account_deleted"
      accountId: string
      label: string
      provider: string
    }
  | {
      type: "quota_restored"
      account: TrackedAccountSnap
      windowKey: string
      windowLabel: string
      beforePct: number
      afterPct: number
      resetAt: string | null
    }
  | {
      type: "quota_depleted"
      account: TrackedAccountSnap
      windowKey: string
      windowLabel: string
      beforePct: number
      resetAt: string | null
      modelId?: string
    }
  | {
      type: "quota_changed"
      account: TrackedAccountSnap
      windowKey: string
      windowLabel: string
      beforePct: number
      afterPct: number
      deltaPct: number
    }
  | {
      type: "quota_low"
      account: TrackedAccountSnap
      windowKey: string
      windowLabel: string
      pct: number
      resetAt: string | null
    }
  | {
      type: "health_changed"
      account: TrackedAccountSnap
      fromStatus: string
      toStatus: string
    }
  | {
      type: "balance_changed"
      account: TrackedAccountSnap
      beforeBalance: number
      afterBalance: number
      delta: number
      currency: string
      crossedLowThreshold: boolean
    }
  | {
      type: "model_unavailable"
      account: TrackedAccountSnap
      modelId: string
    }

function clampPct(val: unknown): number | null {
  if (val === null || val === undefined) return null
  const n = Number(val)
  if (!Number.isFinite(n)) return null
  return Math.max(0, Math.min(100, Math.round(n)))
}

export function extractAccountSnap(raw: unknown): TrackedAccountSnap | null {
  if (!raw || typeof raw !== "object") return null
  const acc = raw as Record<string, unknown>
  if (!acc.id) return null
  const quota = acc.quota && typeof acc.quota === "object" ? (acc.quota as Record<string, unknown>) : {}
  const rawBilling = (acc.billing || quota.billing || null) as Record<string, unknown> | null

  const groups: TrackedAccountSnap["groups"] = {}
  if (Array.isArray(quota.groups)) {
    for (const gRaw of quota.groups) {
      const g = gRaw as Record<string, unknown>
      if (!g || !g.id) continue
      const windows: Record<string, TrackedWindowSnap> = {}
      const list = Array.isArray(g.windows) ? g.windows : []
      for (const wRaw of list) {
        const w = wRaw as Record<string, unknown>
        if (!w || !w.id) continue
        const pct = clampPct(w.remainingPct)
        if (pct === null) continue
        windows[String(w.id)] = {
          id: String(w.id),
          label: String(w.label || w.id),
          remainingPct: pct,
          resetAt: typeof w.resetAt === "string" ? w.resetAt : null,
        }
      }
      if (Object.keys(windows).length > 0) {
        groups[String(g.id)] = {
          id: String(g.id),
          displayName: String(g.displayName || g.id),
          windows,
        }
      }
    }
  }

  const authType = String(acc.authType || "oauth")
  const isPayg = authType === "api_key" || authType === "relay"
  const billing =
    rawBilling && typeof rawBilling === "object"
      ? {
          balanceAmount:
            typeof rawBilling.balanceAmount === "number" && Number.isFinite(rawBilling.balanceAmount)
              ? Number(rawBilling.balanceAmount.toFixed(4))
              : null,
          balanceCurrency: String(rawBilling.balanceCurrency || "USD"),
          spentUsd:
            typeof rawBilling.spentUsd === "number" && Number.isFinite(rawBilling.spentUsd)
              ? Number(rawBilling.spentUsd.toFixed(6))
              : 0,
        }
      : null

  return {
    id: String(acc.id),
    provider: String(acc.provider || "").toLowerCase(),
    label: String(acc.label || acc.email || acc.provider || acc.id),
    authType,
    isPayg,
    enabled: acc.enabled !== false,
    healthStatus: String(acc.healthStatus || "healthy"),
    overallRemainingPct: isPayg ? null : clampPct(quota.overallRemainingPct ?? 100),
    fiveHourRemainingPct: isPayg
      ? null
      : clampPct(quota.fiveHourRemainingPct ?? quota.overallRemainingPct ?? 100),
    weeklyRemainingPct: isPayg ? null : clampPct(quota.weeklyRemainingPct ?? 100),
    resetAt: typeof quota.resetAt === "string" ? quota.resetAt : null,
    cooldownUntil: typeof acc.cooldownUntil === "string" ? acc.cooldownUntil : null,
    lastError: String(acc.lastError || ""),
    groups,
    billing,
  }
}

export class AccountQuotaTracker {
  private readonly snapshots = new Map<string, TrackedAccountSnap>()
  private readonly lowAlertState = new Set<string>() // `${accountId}:${windowKey}`
  private readonly lowBalanceAlerted = new Set<string>() // accountId

  reset(): void {
    this.snapshots.clear()
    this.lowAlertState.clear()
    this.lowBalanceAlerted.clear()
  }

  seed(accounts: unknown[]): void {
    for (const raw of accounts) {
      const snap = extractAccountSnap(raw)
      if (snap) this.snapshots.set(snap.id, snap)
    }
  }

  observeDeleted(accountId: string): AccountDiffEvent | null {
    const prev = this.snapshots.get(accountId)
    this.snapshots.delete(accountId)
    for (const k of Array.from(this.lowAlertState)) {
      if (k.startsWith(`${accountId}:`)) this.lowAlertState.delete(k)
    }
    this.lowBalanceAlerted.delete(accountId)
    if (!prev) return null
    return {
      type: "account_deleted",
      accountId,
      label: prev.label,
      provider: prev.provider,
    }
  }

  observe(
    rawAccount: unknown,
    action: string,
    opts: {
      quotaLowThresholdPct: number
      quotaDeltaPct: number
      balanceLowThresholdUsd: number
      modelId?: string
    }
  ): AccountDiffEvent[] {
    const next = extractAccountSnap(rawAccount)
    if (!next) return []

    const prev = this.snapshots.get(next.id)
    this.snapshots.set(next.id, next)

    if (!prev) {
      if (action === "created") {
        return [{ type: "account_created", account: next }]
      }
      return []
    }

    const events: AccountDiffEvent[] = []
    const windowPairs = this.collectWindowPairs(prev, next)
    let emittedRestore = false
    let emittedDeplete = false

    for (const wp of windowPairs) {
      const { key, label, beforePct, afterPct, resetAt } = wp
      const delta = afterPct - beforePct

      const wasDepleted = beforePct <= 5 || prev.healthStatus === "rate_limited"
      const becameRestored =
        (beforePct === 0 && afterPct > 0) ||
        (wasDepleted && afterPct >= 20) ||
        (delta >= 15 && afterPct >= 50) ||
        (prev.healthStatus === "rate_limited" && next.healthStatus === "healthy" && afterPct > 0)

      if (becameRestored && delta > 0) {
        emittedRestore = true
        this.lowAlertState.delete(`${next.id}:${key}`)
        events.push({
          type: "quota_restored",
          account: next,
          windowKey: key,
          windowLabel: label,
          beforePct,
          afterPct,
          resetAt,
        })
        continue
      }

      const becameDepleted =
        (beforePct > 0 && afterPct === 0) ||
        (action === "model_rate_limited" && afterPct === 0 && prev.healthStatus !== "rate_limited")

      if (becameDepleted) {
        emittedDeplete = true
        this.lowAlertState.add(`${next.id}:${key}`)
        events.push({
          type: "quota_depleted",
          account: next,
          windowKey: key,
          windowLabel: label,
          beforePct,
          resetAt,
          modelId: opts.modelId,
        })
        continue
      }

      if (delta !== 0 && Math.abs(delta) >= Math.max(1, opts.quotaDeltaPct)) {
        events.push({
          type: "quota_changed",
          account: next,
          windowKey: key,
          windowLabel: label,
          beforePct,
          afterPct,
          deltaPct: delta,
        })
      }
    }

    // Account-wide rate-limit fallback when no specific window reported 0%
    if (
      !emittedRestore &&
      !emittedDeplete &&
      prev.healthStatus !== "rate_limited" &&
      next.healthStatus === "rate_limited"
    ) {
      emittedDeplete = true
      events.push({
        type: "quota_depleted",
        account: next,
        windowKey: "overall",
        windowLabel: opts.modelId || "Overall",
        beforePct: prev.overallRemainingPct ?? 100,
        resetAt: next.resetAt || next.cooldownUntil,
        modelId: opts.modelId,
      })
    } else if (
      !emittedRestore &&
      prev.healthStatus === "rate_limited" &&
      next.healthStatus === "healthy"
    ) {
      emittedRestore = true
      events.push({
        type: "quota_restored",
        account: next,
        windowKey: "overall",
        windowLabel: "Overall",
        beforePct: prev.overallRemainingPct ?? 0,
        afterPct: next.overallRemainingPct ?? 100,
        resetAt: next.resetAt,
      })
    }

    // Per-window low threshold hysteresis
    if (!next.isPayg && next.enabled) {
      const threshold = Math.max(1, Math.min(90, opts.quotaLowThresholdPct))
      const windows = this.listSnapshotWindows(next)
      for (const w of windows) {
        const stateKey = `${next.id}:${w.key}`
        if (w.pct > 0 && w.pct <= threshold) {
          if (
            !this.lowAlertState.has(stateKey) &&
            !events.some((e) => e.type === "quota_depleted" && e.windowKey === w.key)
          ) {
            this.lowAlertState.add(stateKey)
            events.push({
              type: "quota_low",
              account: next,
              windowKey: w.key,
              windowLabel: w.label,
              pct: w.pct,
              resetAt: w.resetAt,
            })
          }
        } else if (w.pct > Math.min(99, threshold + 5)) {
          this.lowAlertState.delete(stateKey)
        }
      }
    }

    // Health transitions (401, 403, error, healthy)
    if (prev.healthStatus !== next.healthStatus) {
      const coveredByRestore =
        emittedRestore && prev.healthStatus === "rate_limited" && next.healthStatus === "healthy"
      const coveredByDeplete = emittedDeplete && next.healthStatus === "rate_limited"
      if (!coveredByRestore && !coveredByDeplete) {
        events.push({
          type: "health_changed",
          account: next,
          fromStatus: prev.healthStatus,
          toStatus: next.healthStatus,
        })
      }
    }

    if (action === "model_unavailable" && opts.modelId) {
      events.push({
        type: "model_unavailable",
        account: next,
        modelId: opts.modelId,
      })
    }

    // PAYG Balance diff + low balance threshold
    if (
      prev.billing &&
      next.billing &&
      typeof prev.billing.balanceAmount === "number" &&
      typeof next.billing.balanceAmount === "number"
    ) {
      const diff = Number((next.billing.balanceAmount - prev.billing.balanceAmount).toFixed(4))
      const lowThr = Math.max(0, opts.balanceLowThresholdUsd)
      const crossedLow =
        lowThr > 0 &&
        next.billing.balanceAmount <= lowThr &&
        !this.lowBalanceAlerted.has(next.id)
      if (crossedLow) {
        this.lowBalanceAlerted.add(next.id)
      } else if (lowThr > 0 && next.billing.balanceAmount > lowThr * 1.1) {
        this.lowBalanceAlerted.delete(next.id)
      }
      if (Math.abs(diff) >= 0.05 || crossedLow) {
        events.push({
          type: "balance_changed",
          account: next,
          beforeBalance: prev.billing.balanceAmount,
          afterBalance: next.billing.balanceAmount,
          delta: diff,
          currency: next.billing.balanceCurrency || "USD",
          crossedLowThreshold: crossedLow,
        })
      }
    }

    return events
  }

  private listSnapshotWindows(
    snap: TrackedAccountSnap
  ): Array<{ key: string; label: string; pct: number; resetAt: string | null }> {
    const out: Array<{ key: string; label: string; pct: number; resetAt: string | null }> = []
    for (const [gid, g] of Object.entries(snap.groups || {})) {
      for (const [wid, w] of Object.entries(g.windows || {})) {
        out.push({
          key: `${gid}:${wid}`,
          label: `${g.displayName} · ${w.label}`,
          pct: w.remainingPct,
          resetAt: w.resetAt || snap.resetAt,
        })
      }
    }
    if (out.length === 0 && snap.overallRemainingPct !== null) {
      out.push({
        key: "overall",
        label: "Overall",
        pct: snap.overallRemainingPct,
        resetAt: snap.resetAt,
      })
    }
    return out
  }

  private collectWindowPairs(
    prev: TrackedAccountSnap,
    next: TrackedAccountSnap
  ): Array<{
    key: string
    label: string
    beforePct: number
    afterPct: number
    resetAt: string | null
  }> {
    const pairs: Array<{
      key: string
      label: string
      beforePct: number
      afterPct: number
      resetAt: string | null
    }> = []

    const nextGroupIds = Object.keys(next.groups || {})
    if (nextGroupIds.length > 0) {
      for (const gid of nextGroupIds) {
        const ng = next.groups[gid]
        const pg = prev.groups?.[gid]
        for (const [wid, nw] of Object.entries(ng.windows || {})) {
          const pw = pg?.windows?.[wid]
          if (!pw) continue
          pairs.push({
            key: `${gid}:${wid}`,
            label: `${ng.displayName} · ${nw.label}`,
            beforePct: pw.remainingPct,
            afterPct: nw.remainingPct,
            resetAt: nw.resetAt || next.resetAt,
          })
        }
      }
    }

    if (pairs.length === 0 && !next.isPayg) {
      if (
        prev.fiveHourRemainingPct !== null &&
        next.fiveHourRemainingPct !== null &&
        prev.fiveHourRemainingPct !== next.fiveHourRemainingPct
      ) {
        pairs.push({
          key: "5h",
          label: "5h",
          beforePct: prev.fiveHourRemainingPct,
          afterPct: next.fiveHourRemainingPct,
          resetAt: next.resetAt,
        })
      }
      if (
        prev.weeklyRemainingPct !== null &&
        next.weeklyRemainingPct !== null &&
        prev.weeklyRemainingPct !== next.weeklyRemainingPct
      ) {
        pairs.push({
          key: "weekly",
          label: "Weekly",
          beforePct: prev.weeklyRemainingPct,
          afterPct: next.weeklyRemainingPct,
          resetAt: next.resetAt,
        })
      }
      if (
        pairs.length === 0 &&
        prev.overallRemainingPct !== null &&
        next.overallRemainingPct !== null
      ) {
        pairs.push({
          key: "overall",
          label: "Overall",
          beforePct: prev.overallRemainingPct,
          afterPct: next.overallRemainingPct,
          resetAt: next.resetAt,
        })
      }
    }
    return pairs
  }
}

// =========================================================================
// Proxy Health Diff Tracker
// =========================================================================

export interface ProxyHealthSnap {
  id: string
  name: string
  healthStatus: string
  latencyMs: number
  lastError: string
}

export class ProxyHealthTracker {
  private readonly statuses = new Map<string, string>()

  reset(): void {
    this.statuses.clear()
  }

  seed(proxies: unknown[]): void {
    for (const raw of proxies) {
      if (!raw || typeof raw !== "object") continue
      const p = raw as Record<string, unknown>
      if (p.id && typeof p.healthStatus === "string") {
        this.statuses.set(String(p.id), p.healthStatus)
      }
    }
  }

  observe(
    rawProxy: unknown,
    explicitPreviousStatus?: string
  ): { proxy: ProxyHealthSnap; fromStatus: string; toStatus: string } | null {
    if (!rawProxy || typeof rawProxy !== "object") return null
    const p = rawProxy as Record<string, unknown>
    if (!p.id || typeof p.healthStatus !== "string") return null
    const id = String(p.id)
    const toStatus = p.healthStatus
    const prev = explicitPreviousStatus || this.statuses.get(id)
    this.statuses.set(id, toStatus)
    if (!prev || prev === toStatus) return null
    if (toStatus === "unchecked") return null
    return {
      proxy: {
        id,
        name: String(p.name || p.host || id),
        healthStatus: toStatus,
        latencyMs: Number(p.latencyMs) || 0,
        lastError: String(p.lastError || ""),
      },
      fromStatus: prev,
      toStatus,
    }
  }
}

export function formatResetCountdown(iso: string | null | undefined): string {
  if (!iso) return ""
  const ms = Date.parse(iso)
  if (!Number.isFinite(ms)) return ""
  const diffMin = Math.max(0, Math.round((ms - Date.now()) / 60_000))
  if (diffMin <= 1) return tr("сброс скоро", "resets soon")
  const h = Math.floor(diffMin / 60)
  const m = diffMin % 60
  if (h >= 24) {
    const d = Math.floor(h / 24)
    const remH = h % 24
    return tr(`сброс через ${d}д ${remH}ч`, `resets in ${d}d ${remH}h`)
  }
  return h > 0 ? tr(`сброс через ${h}ч ${m}м`, `resets in ${h}h ${m}m`) : tr(`сброс через ${m}м`, `resets in ${m}m`)
}

export function formatHealthLabel(status: string): string {
  switch (status) {
    case "healthy":
      return tr("Работает", "Healthy")
    case "rate_limited":
      return tr("Лимит (429)", "Rate limited (429)")
    case "expired_401":
      return tr("Токен истёк (401)", "Token expired (401)")
    case "forbidden_403":
      return tr("Доступ запрещён (403)", "Forbidden (403)")
    case "degraded":
      return tr("Нестабилен", "Degraded")
    case "blocked":
      return tr("Заблокирован", "Blocked")
    case "error":
      return tr("Ошибка", "Error")
    default:
      return status
  }
}
