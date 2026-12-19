import { Component, type ErrorInfo, type ReactNode } from "react"
import { AlertTriangle, RotateCcw, RefreshCw } from "lucide-react"

interface ErrorBoundaryProps {
  sectionName?: string
  onReset?: () => void
  children: ReactNode
}

interface ErrorBoundaryState {
  error: Error | null
}

/**
 * Isolates React rendering errors inside a tab or modal so a single faulty
 * section cannot unmount the entire application into a black screen.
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

  render() {
    if (this.state.error) {
      const title = this.props.sectionName
        ? `Ошибка отображения раздела «${this.props.sectionName}»`
        : "Произошла ошибка интерфейса"

      return (
        <div className="h-full w-full min-h-[240px] flex items-center justify-center p-6 bg-[#09090d] text-zinc-100">
          <div className="max-w-md w-full rounded-2xl border border-white/[0.08] bg-[#101016] p-5 space-y-3 shadow-[0_18px_48px_rgba(0,0,0,0.65)]">
            <div className="flex items-start gap-3">
              <span className="inline-flex items-center justify-center w-9 h-9 rounded-xl bg-white/[0.05] border border-white/[0.08] shrink-0">
                <AlertTriangle className="w-4 h-4 text-zinc-300" />
              </span>
              <div className="min-w-0 space-y-1">
                <h2 className="text-sm font-semibold text-white tracking-tight">{title}</h2>
                <p className="text-xs text-zinc-400">
                  Раздел остановлен из-за неожиданной ошибки рендера. Остальной интерфейс продолжает работать.
                </p>
              </div>
            </div>

            <pre className="rounded-xl bg-black/40 border border-white/[0.06] p-3 text-[11px] font-mono text-zinc-400 whitespace-pre-wrap break-words max-h-40 overflow-y-auto">
              {this.state.error.message || "Неизвестная ошибка рендера"}
            </pre>

            <div className="flex flex-wrap items-center gap-2 pt-1">
              <button
                type="button"
                onClick={this.handleRetry}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white/[0.09] hover:bg-white/[0.15] border border-white/[0.12] text-xs font-medium text-white transition cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Повторить
              </button>
              <button
                type="button"
                onClick={() => window.location.reload()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.08] text-xs text-zinc-300 transition cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                Перезагрузить страницу
              </button>
            </div>
          </div>
        </div>
      )
    }

    return this.props.children
  }
}
