import { LessgravityLogo } from "./Logo"
import { useI18n } from "../i18n"

export interface BootSplashProps {
  title?: string
  subtitle?: string
  variant?: "fullscreen" | "overlay" | "panel" | "compact"
  fading?: boolean
  /** @deprecated Use `variant="overlay"` instead */
  overlay?: boolean
  className?: string
  onCancelAutoConnect?: () => void
}

export function BootSplash({
  title = "Lessgravity",
  subtitle,
  variant,
  fading = false,
  overlay = false,
  className = "",
  onCancelAutoConnect,
}: BootSplashProps) {
  const { L } = useI18n()
  const resolvedSubtitle = subtitle !== undefined ? subtitle : L("Загрузка...", "Loading...")
  const effectiveVariant: "fullscreen" | "overlay" | "panel" | "compact" =
    variant ?? (overlay ? "overlay" : "fullscreen")

  const isCompact = effectiveVariant === "compact"
  const containerClass =
    effectiveVariant === "overlay"
      ? "fixed inset-0 z-[100] bg-[#09090d] transition-opacity duration-200 ease-out"
      : effectiveVariant === "fullscreen"
        ? "h-screen w-screen bg-[#09090d]"
        : effectiveVariant === "compact"
          ? "w-full h-full min-h-[160px] flex-1 py-8 px-4 lg-view-reveal"
          : "w-full h-full min-h-[260px] flex-1 py-12 px-4 lg-view-reveal"

  return (
    <div
      className={`${containerClass} ${
        fading ? "opacity-0 pointer-events-none" : "opacity-100"
      } text-zinc-100 flex flex-col items-center justify-center ${
        isCompact ? "gap-3" : "gap-4"
      } select-none ${className}`}
    >
      <div
        className={`${
          isCompact ? "p-2 rounded-[14px]" : "p-2.5 rounded-[18px]"
        } bg-[radial-gradient(circle_at_50%_0%,rgba(255,255,255,0.06),transparent_70%)] shadow-[0_14px_40px_rgba(0,0,0,0.65)]`}
      >
        <LessgravityLogo size={isCompact ? 32 : 44} />
      </div>
      <div className="text-center space-y-1">
        <div
          className={`${
            isCompact ? "text-xs" : "text-sm"
          } font-semibold tracking-tight text-white`}
        >
          {title}
        </div>
        {resolvedSubtitle && (
          <div className={`${isCompact ? "text-[11px]" : "text-xs"} text-zinc-500`}>
            {resolvedSubtitle}
          </div>
        )}
      </div>
      <div className={isCompact ? "lg-boot-track !w-28" : "lg-boot-track"}>
        <div className="lg-boot-bar" />
      </div>
      {onCancelAutoConnect && (
        <button
          type="button"
          onClick={onCancelAutoConnect}
          className="mt-1 px-3 py-1.5 rounded-xl bg-white/[0.06] hover:bg-white/[0.1] border border-white/[0.08] text-xs text-zinc-300 cursor-pointer"
        >
          {L("Выбрать другой сервер", "Choose another server")}
        </button>
      )}
    </div>
  )
}
