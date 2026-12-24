import { Component, type ErrorInfo, type ReactNode } from "react"
import { AlertTriangle, RotateCcw, RefreshCw, X } from "lucide-react"
import { tr } from "../i18n"

export interface ErrorBoundaryAction {
  label: string
  onClick: () => void
  danger?: boolean
}

interface ErrorBoundaryProps {
  sectionName?: string
  description?: string
  /** Compact inline card mode (ideal for isolating individual plugins or cards inside a view). */
  compact?: boolean
  /** Fixed modal backdrop mode (ideal for isolating overlay modals like SettingsModal). */
  overlay?: boolean
  onReset?: () => void
  onClose?: () => void
  extraAction?: ErrorBoundaryAction
  children: ReactNode
}

interface ErrorBoundaryState {
  error: Error | null
}

function isStaleChunkOrSyntaxError(err: Error | null): boolean {
  if (!err) return false
  const text = `${err.name || ""} ${err.message || ""}`
  return (
    err.name === "SyntaxError" ||
    err.name === "ChunkLoadError" ||
    /Unexpected token|Failed to fetch dynamically imported module|Importing a module script failed|Loading chunk/i.test(
      text
    )
  )
}

/**
 * Isolates React rendering errors inside a tab, modal, or single plugin card/panel so a
 * faulty component or malformed plugin cannot crash the rest of the application.
 */
export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { error: null }

  static getDerivedStateFromError(error: unknown): ErrorBoundaryState {
    return {
      error: error instanceof Error ? error : new Error(String(error)),
    }
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("[ErrorBoundary]", this.props.sectionName || "App", error, info)
  }

  private handleRetry = () => {
    this.setState({ error: null })
    this.props.onReset?.()
  }

  private handleReload = () => {
    const desktop = typeof window !== "undefined" ? window.lessgravityDesktop : undefined
    const staleChunk = isStaleChunkOrSyntaxError(this.state.error)
    if (desktop) {
      // In Electron, NEVER blindly call window.location.reload() on chunk/ASAR errors —
      // if app.asar changed on disk after an update, only a full process relaunch is safe.
      if (desktop.safeReload) {
        desktop.safeReload({ forceRelaunch: staleChunk, ignoreCache: true }).catch(() => {
          desktop.updaterRelaunch?.()
        })
        return
      }
      if (staleChunk && desktop.updaterRelaunch) {
        desktop.updaterRelaunch().catch(() => {})
        return
      }
    }
    window.location.reload()
  }

  render() {
    if (this.state.error) {
      const { sectionName, description, compact, overlay, onClose, extraAction } = this.props
      const staleChunk = isStaleChunkOrSyntaxError(this.state.error)
      const isElectron = typeof window !== "undefined" && Boolean(window.lessgravityDesktop)

      const title = sectionName
        ? tr(`Ошибка отображения: ${sectionName}`, `Render error: ${sectionName}`)
        : tr("Произошла ошибка интерфейса", "An interface error occurred")

      const subtitle =
        description ||
        (staleChunk && isElectron
          ? tr(
              "Файлы приложения были обновлены на диске во время работы. Перезапустите приложение, чтобы загрузить новую версию.",
              "App files were updated on disk while running. Restart the app to load the new version."
            )
          : compact
            ? tr(
                "Этот элемент изолирован из-за ошибки. Остальные разделы и плагины продолжают работать.",
                "This element was isolated due to an error. Other sections and plugins continue running."
              )
            : tr(
                "Раздел остановлен из-за неожиданной ошибки рендера. Остальной интерфейс продолжает работать.",
                "This section stopped due to an unexpected render error. The rest of the UI continues working."
              ))

      if (compact) {
        return (
          <div className="rounded-2xl border border-rose-500/25 bg-[#111018] p-4 space-y-2.5 text-zinc-100">
            <div className="flex items-start gap-2.5">
              <span className="inline-flex items-center justify-center w-8 h-8 rounded-xl bg-rose-500/12 border border-rose-500/25 shrink-0">
                <AlertTriangle className="w-4 h-4 text-rose-300" />
              </span>
              <div className="min-w-0 flex-1 space-y-0.5">
                <h3 className="text-xs font-semibold text-white truncate">{title}</h3>
                <p className="text-[11px] text-zinc-400 leading-snug">{subtitle}</p>
              </div>
            </div>

            <pre className="rounded-xl bg-black/40 border border-white/[0.06] px-3 py-2 text-[10.5px] font-mono text-rose-200/80 whitespace-pre-wrap break-words max-h-28 overflow-y-auto">
              {this.state.error.message || tr("Неизвестная ошибка рендера", "Unknown render error")}
            </pre>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={this.handleRetry}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-white/[0.08] hover:bg-white/[0.14] border border-white/[0.12] text-[11px] font-medium text-white transition cursor-pointer"
              >
                <RotateCcw className="w-3 h-3" />
                {tr("Повторить", "Retry")}
              </button>
              {extraAction && (
                <button
                  type="button"
                  onClick={() => {
                    extraAction.onClick()
                    this.setState({ error: null })
                  }}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border text-[11px] font-medium transition cursor-pointer ${
                    extraAction.danger
                      ? "bg-rose-500/15 hover:bg-rose-500/25 border-rose-500/35 text-rose-200"
                      : "bg-white/[0.05] hover:bg-white/[0.1] border-white/[0.1] text-zinc-200"
                  }`}
                >
                  {extraAction.label}
                </button>
              )}
            </div>
          </div>
        )
      }

      const card = (
        <div className="max-w-md w-full rounded-2xl border border-white/[0.08] bg-[#101016] p-5 space-y-3 shadow-[0_18px_48px_rgba(0,0,0,0.65)]">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-start gap-3 min-w-0">
              <span className="inline-flex items-center justify-center w-9 h-9 rounded-xl bg-white/[0.05] border border-white/[0.08] shrink-0">
                <AlertTriangle className="w-4 h-4 text-zinc-300" />
              </span>
              <div className="min-w-0 space-y-1">
                <h2 className="text-sm font-semibold text-white tracking-tight">{title}</h2>
                <p className="text-xs text-zinc-400">{subtitle}</p>
              </div>
            </div>
            {onClose && (
              <button
                type="button"
                onClick={() => {
                  this.setState({ error: null })
                  onClose()
                }}
                className="p-1.5 rounded-lg text-zinc-400 hover:text-white hover:bg-white/[0.08] transition cursor-pointer shrink-0"
                title={tr("Закрыть", "Close")}
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>

          <pre className="rounded-xl bg-black/40 border border-white/[0.06] p-3 text-[11px] font-mono text-zinc-400 whitespace-pre-wrap break-words max-h-40 overflow-y-auto">
            {this.state.error.message || tr("Неизвестная ошибка рендера", "Unknown render error")}
          </pre>

          <div className="flex flex-wrap items-center gap-2 pt-1">
            <button
              type="button"
              onClick={this.handleRetry}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white/[0.09] hover:bg-white/[0.15] border border-white/[0.12] text-xs font-medium text-white transition cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              {tr("Повторить", "Retry")}
            </button>
            <button
              type="button"
              onClick={this.handleReload}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.08] text-xs text-zinc-300 transition cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              {staleChunk && isElectron
                ? tr("Перезапустить приложение", "Restart application")
                : tr("Перезагрузить", "Reload")}
            </button>
            {extraAction && (
              <button
                type="button"
                onClick={() => {
                  extraAction.onClick()
                  this.setState({ error: null })
                }}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-xs font-medium transition cursor-pointer ${
                  extraAction.danger
                    ? "bg-rose-500/15 hover:bg-rose-500/25 border-rose-500/35 text-rose-200"
                    : "bg-white/[0.05] hover:bg-white/[0.1] border-white/[0.1] text-zinc-200"
                }`}
              >
                {extraAction.label}
              </button>
            )}
          </div>
        </div>
      )

      if (overlay) {
        return (
          <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4 text-zinc-100">
            {card}
          </div>
        )
      }

      return (
        <div className="h-full w-full min-h-[240px] flex items-center justify-center p-6 bg-[#09090d] text-zinc-100">
          {card}
        </div>
      )
    }

    return this.props.children
  }
}

function IsolatedSlot({ render }: { render: () => ReactNode }) {
  return <>{render()}</>
}

/**
 * Functional wrapper around ErrorBoundary that executes `render()` inside a child component,
 * guaranteeing that ANY synchronous error thrown while rendering a plugin card or panel is
 * caught inside this local boundary rather than bubbling up to the parent view.
 */
export function IsolatedBoundary({
  render,
  ...boundaryProps
}: Omit<ErrorBoundaryProps, "children"> & { render: () => ReactNode }) {
  return (
    <ErrorBoundary {...boundaryProps}>
      <IsolatedSlot render={render} />
    </ErrorBoundary>
  )
}
