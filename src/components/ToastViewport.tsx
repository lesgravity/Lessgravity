import { useEffect, useState } from "react"
import { AlertTriangle, CheckCircle2, Info, Loader2, X, XCircle } from "lucide-react"
import { useI18n } from "../i18n"
import {
  dismissToast,
  pauseToastTimer,
  resumeToastTimer,
  subscribeToasts,
  type ToastItem,
  type ToastKind,
} from "../toast"

const KIND_STYLES: Record<
  ToastKind,
  { border: string; iconBg: string; iconColor: string; titleColor: string; barColor: string }
> = {
  error: {
    border: "border-rose-500/35 bg-[#191018]/95 shadow-rose-950/40",
    iconBg: "bg-rose-500/15",
    iconColor: "text-rose-400",
    titleColor: "text-rose-100",
    barColor: "bg-rose-400/75",
  },
  success: {
    border: "border-emerald-500/35 bg-[#101815]/95 shadow-emerald-950/40",
    iconBg: "bg-emerald-500/15",
    iconColor: "text-emerald-400",
    titleColor: "text-emerald-50",
    barColor: "bg-emerald-400/75",
  },
  warning: {
    border: "border-amber-500/35 bg-[#19150e]/95 shadow-amber-950/40",
    iconBg: "bg-amber-500/15",
    iconColor: "text-amber-400",
    titleColor: "text-amber-50",
    barColor: "bg-amber-400/75",
  },
  info: {
    border: "border-cyan-500/30 bg-[#10141c]/95 shadow-cyan-950/40",
    iconBg: "bg-cyan-500/15",
    iconColor: "text-cyan-400",
    titleColor: "text-zinc-100",
    barColor: "bg-cyan-400/75",
  },
  loading: {
    border: "border-violet-500/35 bg-[#13121e]/95 shadow-violet-950/40",
    iconBg: "bg-violet-500/15",
    iconColor: "text-violet-300",
    titleColor: "text-zinc-100",
    barColor: "bg-violet-400/75",
  },
}

function ToastIcon({ kind, className }: { kind: ToastKind; className: string }) {
  if (kind === "error") return <XCircle className={className} />
  if (kind === "success") return <CheckCircle2 className={className} />
  if (kind === "warning") return <AlertTriangle className={className} />
  if (kind === "loading") return <Loader2 className={`${className} animate-spin`} />
  return <Info className={className} />
}

export function ToastViewport() {
  const { L } = useI18n()
  const [items, setItems] = useState<ToastItem[]>([])

  useEffect(() => {
    return subscribeToasts(setItems)
  }, [])

  if (items.length === 0) return null

  return (
    <div
      className="fixed top-[max(0.75rem,env(safe-area-inset-top))] inset-x-3 sm:inset-x-auto sm:top-4 sm:right-4 z-[200] flex flex-col gap-2.5 sm:w-[360px] max-w-[calc(100vw-1.5rem)] pointer-events-none"
      aria-live="polite"
      aria-atomic="false"
    >
      {items.map((item) => {
        const st = KIND_STYLES[item.kind]
        return (
          <div
            key={`${item.id}-${item.createdAt}`}
            onMouseEnter={() => pauseToastTimer(item.id)}
            onMouseLeave={() => resumeToastTimer(item.id)}
            className={`pointer-events-auto relative overflow-hidden flex items-start gap-2.5 rounded-2xl border backdrop-blur-xl px-3.5 py-3 shadow-2xl transition-all duration-200 lg-toast-in ${st.border}`}
          >
            <div className={`w-7 h-7 rounded-xl flex items-center justify-center shrink-0 mt-0.5 ${st.iconBg}`}>
              <ToastIcon kind={item.kind} className={`w-4 h-4 ${st.iconColor}`} />
            </div>
            <div className="flex-1 min-w-0 pt-0.5">
              <div className={`text-xs font-semibold leading-snug break-words ${st.titleColor}`}>
                {item.title}
              </div>
              {item.description && (
                <div className="text-[11px] text-zinc-400 leading-relaxed mt-0.5 break-words">
                  {item.description}
                </div>
              )}
            </div>
            <button
              type="button"
              onClick={() => dismissToast(item.id)}
              className="p-1 rounded-lg text-zinc-500 hover:text-zinc-200 hover:bg-white/[0.06] shrink-0 cursor-pointer"
              title={L("Закрыть", "Close")}
            >
              <X className="w-3.5 h-3.5" />
            </button>
            {item.durationMs > 0 && (
              <div className="absolute left-0 right-0 bottom-0 h-[2px] bg-white/[0.06]">
                <div
                  className={`h-full origin-left ${st.barColor}`}
                  style={{
                    animationName: "toastProgressShrink",
                    animationDuration: `${item.durationMs}ms`,
                    animationTimingFunction: "linear",
                    animationFillMode: "forwards",
                    animationPlayState: item.paused ? "paused" : "running",
                  }}
                />
              </div>
            )}
          </div>
        )
      })}
    </div>
  )
}
