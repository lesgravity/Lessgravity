import { useEffect, useState } from "react"
import { Check, HelpCircle, Loader2, Send, SkipForward } from "lucide-react"
import type { AgentQuestionPrompt } from "../../types"
import { useI18n } from "../../i18n"

interface AgentQuestionCardProps {
  prompt: AgentQuestionPrompt
  onSubmit: (payload: {
    answers: Record<string, string[]>
    customText?: Record<string, string>
    cancelled?: boolean
  }) => Promise<void> | void
}

export function AgentQuestionCard({ prompt, onSubmit }: AgentQuestionCardProps) {
  const { L } = useI18n()
  const [selected, setSelected] = useState<Record<string, string[]>>({})
  const [customText, setCustomText] = useState<Record<string, string>>({})
  const [submitting, setSubmitting] = useState(false)

  useEffect(() => {
    setSelected({})
    setCustomText({})
    setSubmitting(false)
  }, [prompt.id])

  function toggleOption(qId: string, label: string, multiSelect?: boolean) {
    setSelected((prev) => {
      const curr = prev[qId] || []
      if (multiSelect) {
        const exists = curr.includes(label)
        return {
          ...prev,
          [qId]: exists ? curr.filter((x) => x !== label) : [...curr, label],
        }
      }
      return {
        ...prev,
        [qId]: curr[0] === label ? [] : [label],
      }
    })
  }

  const allAnswered = prompt.questions.every((q) => {
    const picks = selected[q.id] || []
    const custom = (customText[q.id] || "").trim()
    return picks.length > 0 || custom.length > 0
  })

  async function handleConfirm() {
    if (!allAnswered || submitting) return
    setSubmitting(true)
    try {
      const cleanedCustom: Record<string, string> = {}
      for (const q of prompt.questions) {
        const val = (customText[q.id] || "").trim()
        if (val) cleanedCustom[q.id] = val
      }
      await onSubmit({
        answers: selected,
        ...(Object.keys(cleanedCustom).length > 0 ? { customText: cleanedCustom } : {}),
        cancelled: false,
      })
    } finally {
      setSubmitting(false)
    }
  }

  async function handleSkip() {
    if (submitting) return
    setSubmitting(true)
    try {
      await onSubmit({ answers: {}, cancelled: true })
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="mx-4 mb-2 rounded-2xl border border-cyan-500/35 bg-gradient-to-b from-[#13172b]/98 to-[#0f1120]/98 backdrop-blur-xl shadow-2xl shadow-black/60 overflow-hidden lg-scale-in">
      {/* Header */}
      <div className="px-4 py-2.5 border-b border-white/[0.07] bg-cyan-500/[0.08] flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <span className="w-6 h-6 rounded-lg bg-cyan-500/20 border border-cyan-400/35 flex items-center justify-center shrink-0">
            <HelpCircle className="w-3.5 h-3.5 text-cyan-300" />
          </span>
          <div className="min-w-0">
            <div className="text-xs font-semibold text-cyan-100 truncate">
              {prompt.title || L("Уточнение агента", "Agent clarification")}
            </div>
          </div>
        </div>
        <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-cyan-500/15 text-cyan-300 border border-cyan-500/30 shrink-0">
          {L("Ждёт ответа", "Awaiting reply")}
        </span>
      </div>

      {/* Questions */}
      <div className="p-4 space-y-4 max-h-[340px] overflow-y-auto">
        {prompt.questions.map((q, qIdx) => {
          const picks = selected[q.id] || []
          return (
            <div key={q.id} className="space-y-2">
              <div className="flex items-baseline justify-between gap-2">
                <div className="text-xs font-semibold text-zinc-100 leading-snug">
                  {prompt.questions.length > 1 && (
                    <span className="text-cyan-400 font-mono mr-1.5">{qIdx + 1}.</span>
                  )}
                  {q.question}
                </div>
                {q.multiSelect && (
                  <span className="text-[10px] text-zinc-400 shrink-0">{L("можно несколько", "select multiple")}</span>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                {q.options.map((opt) => {
                  const active = picks.includes(opt.label)
                  return (
                    <button
                      key={opt.label}
                      type="button"
                      disabled={submitting}
                      onClick={() => toggleOption(q.id, opt.label, q.multiSelect)}
                      className={`text-left px-3 py-2 rounded-xl border transition-all cursor-pointer lg-btn-press ${
                        active
                          ? "bg-cyan-500/20 border-cyan-400/55 text-white shadow-sm shadow-cyan-950/50"
                          : "bg-white/[0.03] border-white/[0.08] text-zinc-200 hover:bg-white/[0.06] hover:border-white/[0.16]"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-medium leading-snug">{opt.label}</span>
                        <span
                          className={`w-4 h-4 rounded-md border flex items-center justify-center shrink-0 transition ${
                            active
                              ? "bg-cyan-500 border-cyan-400 text-slate-950"
                              : "border-white/20 bg-black/25"
                          }`}
                        >
                          {active && <Check className="w-3 h-3 stroke-[3]" />}
                        </span>
                      </div>
                      {opt.description && (
                        <div className="text-[10px] text-zinc-400 mt-1 leading-snug">
                          {opt.description}
                        </div>
                      )}
                    </button>
                  )
                })}
              </div>

              {q.allowCustom !== false && (
                <input
                  type="text"
                  disabled={submitting}
                  value={customText[q.id] || ""}
                  onChange={(e) =>
                    setCustomText((prev) => ({
                      ...prev,
                      [q.id]: e.target.value,
                    }))
                  }
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && allAnswered) {
                      e.preventDefault()
                      handleConfirm()
                    }
                  }}
                  placeholder={L("Или введите свой вариант / уточнение...", "Or enter your own option / clarification...")}
                  className="w-full px-3 py-1.5 rounded-xl bg-[#090b14] border border-white/[0.09] focus:border-cyan-500/50 text-xs text-zinc-100 placeholder:text-zinc-500 focus:outline-none transition"
                />
              )}
            </div>
          )
        })}
      </div>

      {/* Footer */}
      <div className="px-4 py-2.5 border-t border-white/[0.07] bg-black/20 flex items-center justify-between gap-2">
        <button
          type="button"
          disabled={submitting}
          onClick={handleSkip}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white/[0.05] hover:bg-white/[0.09] disabled:opacity-40 text-xs text-zinc-300 cursor-pointer transition"
        >
          <SkipForward className="w-3.5 h-3.5" /> {L("На усмотрение агента", "Let agent decide")}
        </button>

        <button
          type="button"
          disabled={!allAnswered || submitting}
          onClick={handleConfirm}
          className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-xl bg-gradient-to-r from-cyan-600 to-violet-600 hover:from-cyan-500 hover:to-violet-500 disabled:opacity-40 text-xs font-semibold text-white cursor-pointer shadow-lg shadow-cyan-950/40 transition lg-btn-press"
        >
          {submitting ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
          ) : (
            <Send className="w-3.5 h-3.5" />
          )}
          {L("Отправить ответ", "Submit answer")}
        </button>
      </div>
    </div>
  )
}
