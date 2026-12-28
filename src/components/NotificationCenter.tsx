import { useEffect, useMemo, useState } from "react"
import {
  AlertTriangle,
  ArrowUpRight,
  Bell,
  BellOff,
  CheckCircle2,
  Cpu,
  Globe,
  Info,
  Laptop,
  Search,
  Settings2,
  Sparkles,
  Trash2,
  Users,
  X,
  XCircle,
} from "lucide-react"
import {
  clearNotificationHistory,
  markAllNotificationsRead,
  markNotificationRead,
  removeNotificationHistoryItem,
  setNotificationPanelOpen,
  type NotificationHistoryItem,
} from "../toast"
import { useI18n } from "../i18n"
import type { NotificationCategory, NotificationNavTarget } from "../types"

function formatTime(ts: number): string {
  try {
    return new Date(ts).toLocaleTimeString([], {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    })
  } catch {
    return ""
  }
}

function NotificationIcon({ kind }: { kind: NotificationHistoryItem["kind"] }) {
  if (kind === "error") return <XCircle className="w-4 h-4 text-rose-400 shrink-0" />
  if (kind === "success") return <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
  if (kind === "warning") return <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
  return <Info className="w-4 h-4 text-cyan-400 shrink-0" />
}

const KIND_BORDER: Record<NotificationHistoryItem["kind"], string> = {
  error: "border-rose-500/25 bg-rose-500/[0.06]",
  success: "border-emerald-500/25 bg-emerald-500/[0.06]",
  warning: "border-amber-500/25 bg-amber-500/[0.06]",
  info: "border-cyan-500/20 bg-cyan-500/[0.05]",
}

function CategoryBadge({ category }: { category: NotificationCategory }) {
  const { L } = useI18n()
  const meta: Record<NotificationCategory, { label: string; cls: string; Icon: typeof Bell }> = {
    accounts: {
      label: L("Аккаунты", "Accounts"),
      cls: "bg-violet-500/15 text-violet-200 border-violet-500/25",
      Icon: Users,
    },
    sessions: {
      label: L("Агент", "Agent"),
      cls: "bg-emerald-500/12 text-emerald-200 border-emerald-500/25",
      Icon: Sparkles,
    },
    pc: {
      label: L("ПК / Git", "PC / Git"),
      cls: "bg-cyan-500/12 text-cyan-200 border-cyan-500/25",
      Icon: Laptop,
    },
    network: {
      label: L("Сеть", "Network"),
      cls: "bg-amber-500/12 text-amber-200 border-amber-500/25",
      Icon: Globe,
    },
    system: {
      label: L("Система", "System"),
      cls: "bg-zinc-500/15 text-zinc-200 border-white/[0.12]",
      Icon: Cpu,
    },
  }
  const m = meta[category]
  const Icon = m.Icon
  return (
    <span className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md border text-[9px] font-medium ${m.cls}`}>
      <Icon className="w-2.5 h-2.5" />
      {m.label}
    </span>
  )
}

type FilterTab = "all" | NotificationCategory

interface NotificationCenterProps {
  open: boolean
  items: NotificationHistoryItem[]
  anchorLeftPx: number
  quietMode?: boolean
  onToggleQuietMode?: () => void
  onOpenSettings?: () => void
  onNavigate?: (target: NotificationNavTarget) => void
  onClose: () => void
}

export function NotificationCenter({
  open,
  items,
  anchorLeftPx,
  quietMode = false,
  onToggleQuietMode,
  onOpenSettings,
  onNavigate,
  onClose,
}: NotificationCenterProps) {
  const { L } = useI18n()
  const [filter, setFilter] = useState<FilterTab>("all")
  const [search, setSearch] = useState("")

  useEffect(() => {
    setNotificationPanelOpen(open)
    return () => {
      if (open) setNotificationPanelOpen(false)
    }
  }, [open])

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose()
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [open, onClose])

  const counts = useMemo(() => {
    const map: Record<FilterTab, number> = {
      all: items.length,
      accounts: 0,
      sessions: 0,
      pc: 0,
      network: 0,
      system: 0,
    }
    for (const item of items) {
      if (item.category && map[item.category] !== undefined) {
        map[item.category] += 1
      }
    }
    return map
  }, [items])

  const filteredItems = useMemo(() => {
    const q = search.trim().toLowerCase()
    return items.filter((item) => {
      if (filter !== "all" && item.category !== filter) return false
      if (!q) return true
      return (
        item.title.toLowerCase().includes(q) ||
        (item.description || "").toLowerCase().includes(q)
      )
    })
  }, [items, filter, search])

  if (!open) return null

  const filterTabs: Array<{ id: FilterTab; label: string }> = [
    { id: "all", label: L("Все", "All") },
    { id: "accounts", label: L("Квоты", "Quotas") },
    { id: "sessions", label: L("Агент", "Agent") },
    { id: "pc", label: L("ПК / Git", "PC / Git") },
    { id: "network", label: L("Сеть", "Network") },
    { id: "system", label: L("Система", "System") },
  ]

  return (
    <div
      className="fixed inset-0 z-[190] bg-black/45 md:bg-transparent"
      onClick={onClose}
    >
      <div
        style={anchorLeftPx > 0 ? { left: Math.max(12, anchorLeftPx + 10) } : undefined}
        onClick={(e) => e.stopPropagation()}
        className={`fixed bottom-3 md:bottom-4 max-h-[calc(100dvh-24px)] md:max-h-[min(82vh,calc(100dvh-32px))] ${
          anchorLeftPx > 0
            ? "w-[420px] max-w-[calc(100vw-24px)]"
            : "inset-x-3 md:inset-x-auto md:left-3 md:w-[420px]"
        } rounded-2xl border border-white/[0.12] bg-[#10111c]/98 shadow-2xl shadow-black/80 flex flex-col overflow-hidden lg-drawer-left lg-safe-bottom`}
      >
        {/* Header */}
        <div className="px-4 py-3 border-b border-white/[0.08] flex items-center justify-between gap-2 bg-[#0d0e17]">
          <div className="flex items-center gap-2 min-w-0">
            <div
              className={`w-7 h-7 rounded-xl border flex items-center justify-center shrink-0 ${
                quietMode
                  ? "bg-amber-500/15 border-amber-500/30"
                  : "bg-violet-500/15 border-violet-500/30"
              }`}
            >
              {quietMode ? (
                <BellOff className="w-3.5 h-3.5 text-amber-300" />
              ) : (
                <Bell className="w-3.5 h-3.5 text-violet-300" />
              )}
            </div>
            <div className="min-w-0">
              <div className="text-xs font-semibold text-white flex items-center gap-1.5">
                <span>{L("Уведомления", "Notifications")}</span>
                {items.length > 0 && (
                  <span className="px-1.5 py-0.5 rounded-md bg-white/[0.07] font-mono text-[10px] text-zinc-300">
                    {items.length}
                  </span>
                )}
                {quietMode && (
                  <span className="px-1.5 py-0.5 rounded-md bg-amber-500/15 border border-amber-500/25 text-[9px] text-amber-200">
                    {L("Без звука", "Quiet")}
                  </span>
                )}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            {onToggleQuietMode && (
              <button
                type="button"
                onClick={onToggleQuietMode}
                className={`p-1.5 rounded-lg border transition cursor-pointer ${
                  quietMode
                    ? "bg-amber-500/15 border-amber-500/30 text-amber-200"
                    : "bg-white/[0.04] border-white/[0.08] text-zinc-400 hover:text-white hover:bg-white/[0.08]"
                }`}
                title={
                  quietMode
                    ? L("Выключить режим «Не беспокоить»", "Disable Quiet mode")
                    : L("Включить режим «Не беспокоить» (всплывающие уведомления скрыты)", "Enable Quiet mode (hide popups)")
                }
              >
                <BellOff className="w-3.5 h-3.5" />
              </button>
            )}
            {onOpenSettings && (
              <button
                type="button"
                onClick={() => {
                  onClose()
                  onOpenSettings()
                }}
                className="p-1.5 rounded-lg bg-white/[0.04] border border-white/[0.08] text-zinc-400 hover:text-white hover:bg-white/[0.08] transition cursor-pointer"
                title={L("Настроить события уведомлений", "Configure notification events")}
              >
                <Settings2 className="w-3.5 h-3.5" />
              </button>
            )}
            <button
              type="button"
              disabled={items.length === 0}
              onClick={() => clearNotificationHistory()}
              className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg bg-white/[0.05] hover:bg-rose-500/15 disabled:opacity-35 border border-white/[0.08] hover:border-rose-500/30 text-[11px] text-zinc-300 hover:text-rose-200 transition cursor-pointer"
              title={L("Очистить список уведомлений", "Clear notifications")}
            >
              <Trash2 className="w-3 h-3" />
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg text-zinc-400 hover:text-white hover:bg-white/[0.06] cursor-pointer"
              title={L("Закрыть", "Close")}
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Category Filter Tabs + Search (shown only when notifications exist so empty state stays compact) */}
        {items.length > 0 && (
          <div className="px-3 pt-2.5 pb-2 border-b border-white/[0.06] bg-[#0b0c14] space-y-2 shrink-0">
            <div className="flex items-center gap-1 overflow-x-auto pb-0.5" style={{ scrollbarWidth: "none" }}>
              {filterTabs.map((ft) => {
                const active = filter === ft.id
                const c = counts[ft.id]
                return (
                  <button
                    key={ft.id}
                    type="button"
                    onClick={() => setFilter(ft.id)}
                    className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[10px] font-medium whitespace-nowrap border transition cursor-pointer ${
                      active
                        ? "bg-violet-600/25 border-violet-500/40 text-white"
                        : "bg-white/[0.03] border-white/[0.07] text-zinc-400 hover:text-zinc-200 hover:bg-white/[0.06]"
                    }`}
                  >
                    <span>{ft.label}</span>
                    {c > 0 && (
                      <span className="font-mono text-[9px] opacity-75">{c}</span>
                    )}
                  </button>
                )
              })}
            </div>
            {items.length > 3 && (
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder={L("Поиск по уведомлениям...", "Search notifications...")}
                  className="w-full rounded-xl bg-[#07080e] border border-white/[0.08] pl-8 pr-7 py-1.5 text-[11px] text-zinc-200 placeholder:text-zinc-600 focus:outline-none focus:border-violet-500/40"
                />
                {search && (
                  <button
                    type="button"
                    onClick={() => setSearch("")}
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-zinc-500 hover:text-zinc-200 cursor-pointer"
                  >
                    <X className="w-3 h-3" />
                  </button>
                )}
              </div>
            )}
          </div>
        )}

        {/* Notifications List */}
        <div className="min-h-0 flex-1 overflow-y-auto p-3 space-y-2">
          {filteredItems.length === 0 ? (
            <div className="flex flex-col items-center justify-center text-center px-4 py-5 space-y-2">
              <div className="w-9 h-9 rounded-xl bg-white/[0.04] border border-white/[0.07] flex items-center justify-center">
                <Bell className="w-4 h-4 text-zinc-600" />
              </div>
              <div className="text-xs font-medium text-zinc-400">
                {items.length === 0
                  ? L("Нет уведомлений", "No notifications")
                  : L("Ничего не найдено по фильтру", "No matching notifications")}
              </div>
              {onOpenSettings && items.length === 0 && (
                <button
                  type="button"
                  onClick={() => {
                    onClose()
                    onOpenSettings()
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white/[0.06] hover:bg-white/[0.11] border border-white/[0.1] text-[11px] text-zinc-200 transition cursor-pointer"
                >
                  <Settings2 className="w-3.5 h-3.5 text-violet-300" />
                  {L("Настроить события (25 типов)", "Configure events (25 types)")}
                </button>
              )}
            </div>
          ) : (
            filteredItems.map((item) => {
              const clickable = Boolean(item.navTarget && onNavigate)
              return (
                <div
                  key={`${item.id}-${item.createdAt}`}
                  onClick={() => {
                    markNotificationRead(item.id)
                    if (clickable && item.navTarget && onNavigate) {
                      onNavigate(item.navTarget)
                      onClose()
                    }
                  }}
                  className={`group rounded-xl border px-3 py-2.5 flex items-start gap-2.5 transition ${
                    KIND_BORDER[item.kind]
                  } ${clickable ? "cursor-pointer hover:border-white/[0.22]" : ""}`}
                >
                  <div className="mt-0.5">
                    <NotificationIcon kind={item.kind} />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-start justify-between gap-2">
                      <div className="text-xs font-medium text-zinc-100 leading-snug break-words flex items-center gap-1.5">
                        {!item.read && (
                          <span className="w-1.5 h-1.5 rounded-full bg-violet-400 shrink-0" />
                        )}
                        <span>{item.title}</span>
                      </div>
                      <span className="text-[10px] font-mono text-zinc-500 shrink-0">
                        {formatTime(item.createdAt)}
                      </span>
                    </div>
                    {item.description && (
                      <div className="text-[11px] text-zinc-400 leading-relaxed mt-1 break-words">
                        {item.description}
                      </div>
                    )}
                    {(item.category || clickable) && (
                      <div className="mt-1.5 flex items-center justify-between gap-2">
                        <div>{item.category && <CategoryBadge category={item.category} />}</div>
                        {clickable && (
                          <span className="inline-flex items-center gap-0.5 text-[10px] text-violet-300/80 group-hover:text-violet-200 transition">
                            {L("Открыть", "Open")}
                            <ArrowUpRight className="w-3 h-3" />
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation()
                      removeNotificationHistoryItem(item.id)
                    }}
                    className="p-1 rounded-md text-zinc-600 opacity-0 group-hover:opacity-100 hover:text-zinc-200 hover:bg-white/[0.06] transition cursor-pointer shrink-0"
                    title={L("Удалить из списка", "Remove from list")}
                  >
                    <X className="w-3 h-3" />
                  </button>
                </div>
              )
            })
          )}
        </div>

        {items.some((i) => !i.read) && (
          <div className="px-3 py-2 border-t border-white/[0.07] bg-[#0b0c14] flex justify-end">
            <button
              type="button"
              onClick={() => markAllNotificationsRead()}
              className="text-[11px] text-violet-300 hover:text-violet-200 cursor-pointer"
            >
              {L("Отметить все как прочитанные", "Mark all as read")}
            </button>
          </div>
        )}
      </div>
    </div>
  )
}
