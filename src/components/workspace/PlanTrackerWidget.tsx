import { useEffect, useRef, useState } from "react"
import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Circle,
  Clock,
  ListTodo,
  Loader2,
  MinusCircle,
  X,
  XCircle,
} from "lucide-react"
import type { SessionPlan, SessionPlanStepStatus } from "../../types"
import { useI18n } from "../../i18n"

interface PlanTrackerWidgetProps {
  plan: SessionPlan | null
  isRunning?: boolean
  hasScrubRail?: boolean
}

function StepStatusIcon({ status, isRunning }: { status: SessionPlanStepStatus; isRunning?: boolean }) {
  switch (status) {
    case "done":
      return <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0 mt-0.5" />
    case "in_progress":
      if (!isRunning) {
        return <Clock className="w-3.5 h-3.5 text-amber-400 shrink-0 mt-0.5" />
      }
      return <Loader2 className="w-3.5 h-3.5 text-violet-400 shrink-0 mt-0.5 animate-spin" />
    case "failed":
      return <XCircle className="w-3.5 h-3.5 text-rose-400 shrink-0 mt-0.5" />
    case "skipped":
      return <MinusCircle className="w-3.5 h-3.5 text-zinc-500 shrink-0 mt-0.5" />
    default:
      return <Circle className="w-3.5 h-3.5 text-zinc-600 shrink-0 mt-0.5" />
  }
}

export function PlanTrackerWidget({ plan, isRunning, hasScrubRail = false }: PlanTrackerWidgetProps) {
  const { L } = useI18n()
  const [collapsed, setCollapsed] = useState<boolean>(() => {
    const saved = localStorage.getItem("lg:planTracker:collapsed")
    if (saved !== null) return saved === "true"
    return typeof window !== "undefined" && window.innerWidth < 768
  })
  const [dismissedVersion, setDismissedVersion] = useState<string | null>(null)

  const listContainerRef = useRef<HTMLDivElement | null>(null)
  const focusStepElRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    localStorage.setItem("lg:planTracker:collapsed", String(collapsed))
  }, [collapsed])

  const steps = plan?.steps || []
  const total = steps.length
  const planVersion = `${plan?.updatedAt || ""}:${total}:${steps.map((step) => `${step.id}:${step.status}`).join(",")}`
  const doneCount = steps.filter((step) => step.status === "done").length
  const skippedCount = steps.filter((step) => step.status === "skipped").length
  const failedCount = steps.filter((step) => step.status === "failed").length
  const completedCount = doneCount + skippedCount

  let focusStepIdx = steps.findIndex((step) => step.status === "in_progress")
  if (focusStepIdx === -1) {
    focusStepIdx = steps.findIndex((step) => step.status === "failed")
  }
  if (focusStepIdx === -1) {
    focusStepIdx = steps.findIndex((step) => step.status === "pending")
  }
  if (focusStepIdx === -1) {
    for (let idx = steps.length - 1; idx >= 0; idx--) {
      if (steps[idx].status === "done" || steps[idx].status === "skipped") {
        focusStepIdx = idx
        break
      }
    }
  }
  const focusStep = focusStepIdx >= 0 ? steps[focusStepIdx] : null
  const activeStep = focusStep?.status === "in_progress" ? focusStep : null
  const allCompleted = total > 0 && completedCount === total && failedCount === 0
  const pct = Math.round((completedCount / Math.max(1, total)) * 100)

  useEffect(() => {
    if (collapsed) return
    const container = listContainerRef.current
    const targetEl = focusStepElRef.current
    if (!container || !targetEl) return
    const topOffset = targetEl.offsetTop - container.offsetTop
    const bottomOffset = topOffset + targetEl.offsetHeight
    if (topOffset < container.scrollTop) {
      container.scrollTo({ top: Math.max(0, topOffset - 6), behavior: "smooth" })
    } else if (bottomOffset > container.scrollTop + container.clientHeight) {
      container.scrollTo({
        top: Math.max(0, bottomOffset - container.clientHeight + 6),
        behavior: "smooth",
      })
    }
  }, [collapsed, focusStepIdx, focusStep?.title, focusStep?.status])

  if (!plan || total === 0 || dismissedVersion === planVersion) return null

  const headerTitle = collapsed
    ? focusStep?.title || plan.title || L("План выполнения", "Execution plan")
    : plan.title || L("План выполнения", "Execution plan")

  return (
    <div
      className={`absolute top-1.5 right-2 left-2 sm:left-auto sm:top-2.5 ${
        hasScrubRail
          ? "sm:right-10 sm:max-w-[calc(100%-3.5rem)]"
          : "sm:right-4 sm:max-w-[calc(100%-2rem)]"
      } z-30 pointer-events-none flex justify-end max-w-[calc(100%-1rem)]`}
    >
      <div
        className={`pointer-events-auto rounded-2xl border shadow-2xl shadow-black/80 overflow-hidden transition-[width,border-color,background-color] duration-200 ${
          collapsed ? "w-auto max-w-full sm:max-w-[340px]" : "w-full sm:w-[340px] max-w-full"
        } ${
          allCompleted
            ? "border-emerald-400/35 bg-[#0e1514]/98"
            : activeStep && isRunning
              ? "border-white/[0.18] bg-[#13141c]/98"
              : "border-white/[0.13] bg-[#121319]/98"
        }`}
      >
        <div className="flex items-center min-w-0">
          <button
            type="button"
            onClick={() => setCollapsed((prev) => !prev)}
            className="flex-1 min-w-0 px-2.5 sm:px-3 py-1.5 sm:py-2 flex items-center justify-between gap-2 text-xs hover:bg-white/[0.03] transition cursor-pointer text-left"
            title={
              collapsed
                ? `${plan.title || L("План выполнения", "Execution plan")} (${completedCount}/${total})${focusStep ? ` · ${focusStep.title}` : ""} — ${L("нажмите, чтобы развернуть", "click to expand")}`
                : L("Свернуть список шагов плана", "Collapse plan steps")
            }
          >
            <div className="flex items-center gap-2 min-w-0">
              {activeStep ? (
                isRunning ? (
                  <Loader2 className="w-3.5 h-3.5 text-violet-300 shrink-0 animate-spin" />
                ) : (
                  <Clock className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                )
              ) : allCompleted ? (
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
              ) : failedCount > 0 ? (
                <XCircle className="w-3.5 h-3.5 text-rose-400 shrink-0" />
              ) : (
                <ListTodo className="w-3.5 h-3.5 text-zinc-300 shrink-0" />
              )}
              <span className="font-medium text-zinc-100 truncate">{headerTitle}</span>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <span className="font-mono text-[10px] px-1.5 py-0.5 rounded-md bg-white/[0.07] text-zinc-200 border border-white/[0.08] tabular-nums">
                {completedCount}/{total}
              </span>
              <div className="w-12 h-1.5 rounded-full bg-white/[0.08] overflow-hidden">
                <div
                  className={`h-full rounded-full transition-all duration-300 ${
                    allCompleted
                      ? "bg-emerald-400"
                      : failedCount > 0
                        ? "bg-rose-400"
                        : "bg-gradient-to-r from-violet-500 to-cyan-400"
                  }`}
                  style={{ width: `${pct}%` }}
                />
              </div>
              {collapsed ? (
                <ChevronDown className="w-3.5 h-3.5 text-zinc-400" />
              ) : (
                <ChevronUp className="w-3.5 h-3.5 text-zinc-300" />
              )}
            </div>
          </button>

          <button
            type="button"
            onClick={() => setDismissedVersion(planVersion)}
            className="pr-2.5 pl-1 py-1.5 sm:py-2 text-zinc-500 hover:text-zinc-200 transition cursor-pointer shrink-0"
            title={L("Скрыть список задач до следующего обновления", "Hide task list until next update")}
            aria-label={L("Скрыть список задач", "Hide task list")}
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>

        {!collapsed && (
          <div
            ref={listContainerRef}
            className="relative border-t border-white/[0.08] max-h-[42dvh] sm:max-h-[280px] overflow-y-auto px-2 py-2 space-y-1"
          >
            {steps.map((step, idx) => {
              const isActive = step.status === "in_progress"
              const isDone = step.status === "done"
              const isSkipped = step.status === "skipped"
              const isFailed = step.status === "failed"
              return (
                <div
                  key={`${step.id}-${idx}`}
                  ref={idx === focusStepIdx ? focusStepElRef : null}
                  className={`rounded-xl px-2.5 py-1.5 flex items-start gap-2 text-xs transition ${
                    isActive && isRunning
                      ? "bg-violet-500/15 border border-violet-500/30 text-white"
                      : isActive
                        ? "bg-amber-500/10 border border-amber-500/25 text-amber-100"
                        : isFailed
                          ? "bg-rose-500/10 border border-rose-500/25 text-rose-200"
                          : idx === focusStepIdx && !allCompleted
                            ? "bg-white/[0.05] border border-white/[0.12] text-zinc-100"
                            : "border border-transparent"
                  }`}
                >
                  <StepStatusIcon status={step.status} isRunning={isRunning} />
                  <div className="min-w-0 flex-1">
                    <div
                      className={`leading-snug break-words ${
                        isDone
                          ? "text-zinc-400 line-through decoration-zinc-600"
                          : isSkipped
                            ? "text-zinc-500 line-through"
                            : isActive
                              ? "text-zinc-100 font-medium"
                              : isFailed
                                ? "text-rose-200"
                                : "text-zinc-300"
                      }`}
                    >
                      {step.title}
                    </div>
                    {step.detail && (
                      <div className="text-[10px] text-zinc-500 mt-0.5 leading-snug break-words">
                        {step.detail}
                      </div>
                    )}
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </div>
    </div>
  )
}
