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
    <div className="fixed inset-0 z-[190]" onClick={onClose}>
      <div
        style={{ left: Math.max(12, anchorLeftPx + 10) }}
        onClick={(e) => e.stopPropagation()}
        className="fixed bottom-4 top-4 w-[390px] max-w-[calc(100vw-24px)] rounded-2xl border border-white/[0.12] bg-[#10111c]/96 backdrop-blur-2xl shadow-2xl shadow-black/80 flex flex-col overflow-hidden animate-[fadeInSlide_150ms_ease-out]"
      >
        {/* Header */}
        <div className="px-4 py-3.5 border-b border-white/[0.08] flex items-center justify-between gap-2 bg-[#0d0e17]">
          <div className="flex items-center gap-2 min-w-0">
            <div className="w-7 h-7 rounded-xl bg-violet-500/15 border border-violet-500/30 flex items-center justify-center shrink-0">
              <Bell className="w-3.5 h-3.5 text-violet-300" />
            </div>
            <div className="min-w-0">
              <div className="text-xs font-semibold text-white flex items-center gap-1.5">
                <span>Уведомления</span>
                {items.length > 0 && (
                  <span className="px-1.5 py-0.5 rounded-md bg-white/[0.07] font-mono text-[10px] text-zinc-300">
                    {items.length}
                  </span>
                )}
              </div>
              <div className="text-[10px] text-zinc-500 truncate">
                Хранятся в памяти текущего запуска
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              disabled={items.length === 0}
              onClick={() => clearNotificationHistory()}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white/[0.05] hover:bg-rose-500/15 disabled:opacity-35 border border-white/[0.08] hover:border-rose-500/30 text-[11px] text-zinc-300 hover:text-rose-200 transition cursor-pointer"
              title="Очистить список уведомлений"
            >
              <Trash2 className="w-3 h-3" />
              Очистить
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg text-zinc-400 hover:text-white hover:bg-white/[0.06] cursor-pointer"
              title="Закрыть"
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
              <div className="text-xs font-medium text-zinc-300">Список уведомлений пуст</div>
              <div className="text-[11px] text-zinc-500 max-w-[240px]">
                Все уведомления за текущий запуск приложения будут сохраняться здесь.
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
                  title="Удалить из списка"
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
