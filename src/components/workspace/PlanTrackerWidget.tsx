import { useEffect, useState } from "react"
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

interface PlanTrackerWidgetProps {
  plan: SessionPlan | null
  isRunning?: boolean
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

export function PlanTrackerWidget({ plan, isRunning }: PlanTrackerWidgetProps) {
  const [collapsed, setCollapsed] = useState<boolean>(
    () => localStorage.getItem("lg:planTracker:collapsed") === "true"
  )

  useEffect(() => {
    localStorage.setItem("lg:planTracker:collapsed", String(collapsed))
  }, [collapsed])

  if (!plan || !plan.steps || plan.steps.length === 0) return null

  const total = plan.steps.length
  const doneCount = plan.steps.filter((s) => s.status === "done").length
  const skippedCount = plan.steps.filter((s) => s.status === "skipped").length
  const failedCount = plan.steps.filter((s) => s.status === "failed").length
  const activeStep = plan.steps.find((s) => s.status === "in_progress") || null
  const allCompleted = doneCount + skippedCount === total && failedCount === 0
  const pct = Math.round(((doneCount + skippedCount) / Math.max(1, total)) * 100)

  if (collapsed) {
    return (
      <div className="pointer-events-auto lg-scale-in">
        <button
          type="button"
          onClick={() => setCollapsed(false)}
          className={`group flex items-center gap-2 px-3 py-1.5 rounded-xl border backdrop-blur-xl shadow-xl shadow-black/60 text-xs transition cursor-pointer ${
            allCompleted
              ? "border-emerald-500/35 bg-[#0e1715]/92 hover:border-emerald-400/55 text-emerald-200"
              : activeStep && isRunning
                ? "border-violet-500/40 bg-[#121323]/92 hover:border-violet-400/65 text-zinc-100"
                : "border-white/[0.12] bg-[#11121e]/92 hover:border-white/[0.22] text-zinc-200"
          }`}
          title={`План: ${plan.title} (${doneCount}/${total}) — нажмите, чтобы развернуть`}
        >
          {allCompleted ? (
            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
          ) : activeStep && isRunning ? (
            <Loader2 className="w-3.5 h-3.5 text-violet-400 animate-spin shrink-0" />
          ) : (
            <ListTodo className="w-3.5 h-3.5 text-violet-400 shrink-0" />
          )}
          <span className="font-medium max-w-[160px] truncate">
            {activeStep ? activeStep.title : plan.title || "План"}
          </span>
          <span className="font-mono text-[10px] px-1.5 py-0.5 rounded-md bg-white/[0.07] text-zinc-300 shrink-0">
            {doneCount}/{total}
          </span>
          <div className="w-10 h-1.5 rounded-full bg-white/[0.08] overflow-hidden shrink-0">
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
          <ChevronDown className="w-3.5 h-3.5 text-zinc-400 group-hover:text-white shrink-0" />
        </button>
      </div>
    )
  }

  return (
    <div
      className={`pointer-events-auto w-[310px] max-w-[calc(100vw-2.5rem)] rounded-2xl border backdrop-blur-xl shadow-2xl shadow-black/75 overflow-hidden transition lg-scale-in ${
        allCompleted
          ? "border-emerald-500/35 bg-[#0e1514]/94"
          : "border-violet-500/30 bg-[#11121f]/94"
      }`}
    >
      {/* Header */}
      <button
        type="button"
        onClick={() => setCollapsed(true)}
        className="w-full px-3.5 py-2.5 flex items-center justify-between gap-2 hover:bg-white/[0.03] transition cursor-pointer text-left"
        title="Свернуть план"
      >
        <div className="flex items-center gap-2 min-w-0">
          {allCompleted ? (
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
          ) : activeStep && isRunning ? (
            <Loader2 className="w-4 h-4 text-violet-400 animate-spin shrink-0" />
          ) : (
            <ListTodo className="w-4 h-4 text-violet-400 shrink-0" />
          )}
          <div className="min-w-0">
            <div className="text-xs font-semibold text-white truncate">
              {plan.title || "План выполнения"}
            </div>
            <div className="text-[10px] font-mono text-zinc-400">
              {allCompleted
                ? `Выполнено · ${doneCount}/${total}`
                : `${doneCount} из ${total} · ${pct}%`}
            </div>
          </div>
        </div>
        <div className="p-1 rounded-lg text-zinc-400 hover:text-white shrink-0">
          <ChevronUp className="w-3.5 h-3.5" />
        </div>
      </button>

      {/* Progress Bar */}
      <div className="px-3.5 pb-2">
        <div className="h-1.5 w-full rounded-full bg-white/[0.07] overflow-hidden">
          <div
            className={`h-full rounded-full transition-all duration-500 ${
              allCompleted
                ? "bg-emerald-400"
                : failedCount > 0
                  ? "bg-gradient-to-r from-violet-500 to-rose-400"
                  : "bg-gradient-to-r from-violet-500 via-indigo-400 to-cyan-400"
            }`}
            style={{ width: `${pct}%` }}
          />
        </div>
      </div>

      {/* Checklist */}
      <div className="border-t border-white/[0.06] max-h-[260px] overflow-y-auto px-2 py-2 space-y-1">
        {plan.steps.map((step, idx) => {
          const isActive = step.status === "in_progress"
          const isDone = step.status === "done"
          const isSkipped = step.status === "skipped"
          const isFailed = step.status === "failed"
          return (
            <div
              key={`${step.id}-${idx}`}
              className={`rounded-xl px-2.5 py-1.5 flex items-start gap-2 text-xs transition ${
                isActive
                  ? "bg-violet-500/15 border border-violet-500/30 text-white"
                  : isFailed
                    ? "bg-rose-500/10 border border-rose-500/25 text-rose-200"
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
    </div>
  )
}
