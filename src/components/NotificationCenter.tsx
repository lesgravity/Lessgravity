import { useEffect } from "react"
import {
  AlertTriangle,
  Bell,
  CheckCircle2,
  Info,
  Trash2,
  X,
  XCircle,
} from "lucide-react"
import {
  clearNotificationHistory,
  removeNotificationHistoryItem,
  setNotificationPanelOpen,
  type NotificationHistoryItem,
} from "../toast"
import { useI18n } from "../i18n"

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

interface NotificationCenterProps {
  open: boolean
  items: NotificationHistoryItem[]
  anchorLeftPx: number
  onClose: () => void
}

export function NotificationCenter({
  open,
  items,
  anchorLeftPx,
  onClose,
}: NotificationCenterProps) {
  const { L } = useI18n()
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

  if (!open) return null

  return (
    <div className="fixed inset-0 z-[190] bg-black/55 md:bg-transparent backdrop-blur-[2px] md:backdrop-blur-none" onClick={onClose}>
      <div
        style={anchorLeftPx > 0 ? { left: Math.max(12, anchorLeftPx + 10) } : undefined}
        onClick={(e) => e.stopPropagation()}
        className={`fixed bottom-3 top-3 md:bottom-4 md:top-4 ${
          anchorLeftPx > 0
            ? "w-[390px] max-w-[calc(100vw-24px)]"
            : "inset-x-3 md:inset-x-auto md:left-3 md:w-[390px]"
        } rounded-2xl border border-white/[0.12] bg-[#10111c]/96 backdrop-blur-2xl shadow-2xl shadow-black/80 flex flex-col overflow-hidden lg-drawer-left lg-safe-top lg-safe-bottom`}
      >
        {/* Header */}
        <div className="px-4 py-3.5 border-b border-white/[0.08] flex items-center justify-between gap-2 bg-[#0d0e17]">
          <div className="flex items-center gap-2 min-w-0">
            <div className="w-7 h-7 rounded-xl bg-violet-500/15 border border-violet-500/30 flex items-center justify-center shrink-0">
              <Bell className="w-3.5 h-3.5 text-violet-300" />
            </div>
            <div className="min-w-0">
              <div className="text-xs font-semibold text-white flex items-center gap-1.5">
                <span>{L("Уведомления", "Notifications")}</span>
                {items.length > 0 && (
                  <span className="px-1.5 py-0.5 rounded-md bg-white/[0.07] font-mono text-[10px] text-zinc-300">
                    {items.length}
                  </span>
                )}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              disabled={items.length === 0}
              onClick={() => clearNotificationHistory()}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white/[0.05] hover:bg-rose-500/15 disabled:opacity-35 border border-white/[0.08] hover:border-rose-500/30 text-[11px] text-zinc-300 hover:text-rose-200 transition cursor-pointer"
              title={L("Очистить список уведомлений", "Clear notifications")}
            >
              <Trash2 className="w-3 h-3" />
              {L("Очистить", "Clear")}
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

        {/* Notifications List */}
        <div className="flex-1 overflow-y-auto p-3 space-y-2">
          {items.length === 0 ? (
            <div className="h-full flex flex-col items-center justify-center text-center px-6 py-12 space-y-2.5">
              <div className="w-11 h-11 rounded-2xl bg-white/[0.04] border border-white/[0.07] flex items-center justify-center">
                <Bell className="w-5 h-5 text-zinc-600" />
              </div>
              <div className="text-xs font-medium text-zinc-400">
                {L("Нет уведомлений", "No notifications")}
              </div>
            </div>
          ) : (
            items.map((item) => (
              <div
                key={`${item.id}-${item.createdAt}`}
                className={`group rounded-xl border px-3 py-2.5 flex items-start gap-2.5 transition ${KIND_BORDER[item.kind]}`}
              >
                <div className="mt-0.5">
                  <NotificationIcon kind={item.kind} />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-start justify-between gap-2">
                    <div className="text-xs font-medium text-zinc-100 leading-snug break-words">
                      {item.title}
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
                </div>
                <button
                  type="button"
                  onClick={() => removeNotificationHistoryItem(item.id)}
                  className="p-1 rounded-md text-zinc-600 opacity-0 group-hover:opacity-100 hover:text-zinc-200 hover:bg-white/[0.06] transition cursor-pointer shrink-0"
                  title={L("Удалить из списка", "Remove from list")}
                >
                  <X className="w-3 h-3" />
                </button>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  )
}
