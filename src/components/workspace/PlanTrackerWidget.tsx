import { useEffect, useRef, useState } from "react"
import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Circle,
  ListTodo,
  Loader2,
  MinusCircle,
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
      return (
        <Loader2
          className={`w-3.5 h-3.5 text-violet-400 shrink-0 mt-0.5 ${isRunning ? "animate-spin" : ""}`}
        />
      )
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
    // On mobile screens start collapsed as a sleek single-line pill so chat messages remain visible
    return typeof window !== "undefined" && window.innerWidth < 768
  })

  const focusStepElRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    localStorage.setItem("lg:planTracker:collapsed", String(collapsed))
  }, [collapsed])

  const steps = plan?.steps || []
  const total = steps.length
  const doneCount = steps.filter((s) => s.status === "done").length
  const skippedCount = steps.filter((s) => s.status === "skipped").length
  const failedCount = steps.filter((s) => s.status === "failed").length

  // Always highlight & show the LATEST currently running step, or otherwise the LATEST completed step
  let focusStepIdx = -1
  for (let i = steps.length - 1; i >= 0; i--) {
    if (steps[i].status === "in_progress") {
      focusStepIdx = i
      break
    }
  }
  if (focusStepIdx === -1) {
    for (let i = steps.length - 1; i >= 0; i--) {
      if (steps[i].status === "done") {
        focusStepIdx = i
        break
      }
    }
  }
  if (focusStepIdx === -1) {
    for (let i = steps.length - 1; i >= 0; i--) {
      if (steps[i].status === "failed") {
        focusStepIdx = i
        break
      }
    }
  }
  const focusStep = focusStepIdx >= 0 ? steps[focusStepIdx] : null
  const activeStep = focusStep?.status === "in_progress" ? focusStep : null
  const allCompleted = total > 0 && doneCount + skippedCount === total && failedCount === 0
  const pct = Math.round(((doneCount + skippedCount) / Math.max(1, total)) * 100)

  useEffect(() => {
    if (!collapsed && focusStepElRef.current) {
      focusStepElRef.current.scrollIntoView({ block: "nearest", behavior: "smooth" })
    }
  }, [collapsed, focusStepIdx, focusStep?.title, focusStep?.status])

  if (!plan || total === 0) return null

  // Single unified collapsible top-right floating card (never splits into two separate boxes)
  return (
    <div
      className={`absolute top-1.5 right-2 left-2 sm:left-auto sm:top-2.5 ${
        hasScrubRail
          ? "sm:right-10 sm:max-w-[calc(100%-3.5rem)]"
          : "sm:right-4 sm:max-w-[calc(100%-2rem)]"
      } z-30 pointer-events-none flex justify-end max-w-[calc(100%-1rem)]`}
    >
      <div
        className={`pointer-events-auto rounded-2xl border backdrop-blur-xl shadow-2xl shadow-black/80 overflow-hidden transition-[width,border-color,background-color] duration-200 ${
          collapsed ? "w-auto max-w-full sm:max-w-[340px]" : "w-full sm:w-[340px] max-w-full"
        } ${
          allCompleted
            ? "border-emerald-400/35 bg-[#0e1514]/96"
            : activeStep && isRunning
              ? "border-white/[0.18] bg-[#13141c]/96"
              : "border-white/[0.13] bg-[#121319]/96"
        }`}
      >
        <button
          type="button"
          onClick={() => setCollapsed((c) => !c)}
          className="w-full px-2.5 sm:px-3 py-1.5 sm:py-2 flex items-center justify-between gap-2 text-xs hover:bg-white/[0.03] transition cursor-pointer text-left"
          title={
            collapsed
              ? `${plan.title || L("План выполнения", "Execution plan")} (${doneCount}/${total})${focusStep ? ` · ${focusStep.title}` : ""} — ${L("нажмите, чтобы развернуть", "click to expand")}`
              : L("Свернуть список шагов плана", "Collapse plan steps")
          }
        >
          <div className="flex items-center gap-2 min-w-0">
            {activeStep ? (
              <Loader2 className={`w-3.5 h-3.5 text-zinc-200 shrink-0 ${isRunning ? "animate-spin" : ""}`} />
            ) : focusStep?.status === "done" || allCompleted ? (
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
            ) : focusStep?.status === "failed" ? (
              <XCircle className="w-3.5 h-3.5 text-rose-400 shrink-0" />
            ) : (
              <ListTodo className="w-3.5 h-3.5 text-zinc-300 shrink-0" />
            )}
            <span className="font-medium text-zinc-100 truncate">
              {focusStep ? focusStep.title : plan.title || L("План выполнения", "Execution plan")}
            </span>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <span className="font-mono text-[10px] px-1.5 py-0.5 rounded-md bg-white/[0.07] text-zinc-200 border border-white/[0.08]">
              {doneCount}/{total}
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

        {!collapsed && (
          <div className="border-t border-white/[0.08] max-h-[42dvh] sm:max-h-[280px] overflow-y-auto px-2 py-2 space-y-1">
            {plan.steps.map((step, idx) => {
              const isActive = step.status === "in_progress"
              const isDone = step.status === "done"
              const isSkipped = step.status === "skipped"
              const isFailed = step.status === "failed"
              return (
                <div
                  key={`${step.id}-${idx}`}
                  ref={idx === focusStepIdx ? focusStepElRef : null}
                  className={`rounded-xl px-2.5 py-1.5 flex items-start gap-2 text-xs transition ${
                    isActive
                      ? "bg-violet-500/15 border border-violet-500/30 text-white"
                      : isFailed
                        ? "bg-rose-500/10 border border-rose-500/25 text-rose-200"
                        : idx === focusStepIdx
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
