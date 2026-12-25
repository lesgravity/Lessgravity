import { useEffect, useState } from "react"
import {
  ArrowDown,
  ArrowUp,
  CalendarClock,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  GripVertical,
  Laptop,
  ListOrdered,
  Paperclip,
  Pause,
  Pencil,
  Play,
  Repeat,
  RotateCcw,
  Trash2,
  X,
  Zap,
} from "lucide-react"
import type { QueueMessageTrigger, QueuedSessionMessage } from "../../types"
import { useI18n } from "../../i18n"

interface MessageQueueBarProps {
  queue: QueuedSessionMessage[]
  isRunning: boolean
  busy?: boolean
  onEdit: (itemId: string, content: string) => Promise<void> | void
  onSetItemPaused?: (itemId: string, paused: boolean) => Promise<void> | void
  onToggleTriggerPause?: (itemId: string, paused: boolean) => Promise<void> | void
  onDelete: (itemId: string) => Promise<void> | void
  onReorder: (orderedIds: string[]) => Promise<void> | void
  onRunNext?: (itemId?: string) => Promise<void> | void
}

function formatTriggerCountdown(
  fireAt: string | null | undefined,
  nowMs: number,
  locale: string,
  L: (ru: string, en: string) => string
): string {
  if (!fireAt) return ""
  const ts = Date.parse(fireAt)
  if (!Number.isFinite(ts)) return ""
  const diffMs = ts - nowMs
  if (diffMs <= 0) return L("сейчас", "due now")
  const mins = Math.ceil(diffMs / 60_000)
  if (mins < 60) return L(`через ${mins}м`, `in ${mins}m`)
  const hrs = Math.floor(mins / 60)
  const remM = mins % 60
  if (hrs < 24) return L(`через ${hrs}ч ${remM}м`, `in ${hrs}h ${remM}m`)
  return new Date(ts).toLocaleString(locale, {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  })
}

function TriggerBadge({
  trigger,
  nowMs,
}: {
  trigger: QueueMessageTrigger
  nowMs: number
}) {
  const { L, locale } = useI18n()
  const paused = Boolean(trigger.paused)

  if (trigger.kind === "delay") {
    const countdown = formatTriggerCountdown(trigger.fireAt, nowMs, locale, L)
    return (
      <span
        className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md border text-[10px] font-medium ${
          paused
            ? "bg-zinc-500/10 border-zinc-500/25 text-zinc-400"
            : "bg-amber-500/15 border-amber-500/35 text-amber-200"
        }`}
        title={trigger.fireAt ? new Date(trigger.fireAt).toLocaleString(locale) : undefined}
      >
        <Clock className="w-2.5 h-2.5 shrink-0" />
        <span className="truncate max-w-[200px]">
          {trigger.label || L("Отложено", "Scheduled")}
          {countdown ? ` · ${countdown}` : ""}
        </span>
      </span>
    )
  }

  if (trigger.kind === "cron") {
    const nextStr = formatTriggerCountdown(trigger.fireAt, nowMs, locale, L)
    return (
      <span
        className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md border text-[10px] font-medium ${
          paused
            ? "bg-zinc-500/10 border-zinc-500/25 text-zinc-400"
            : "bg-cyan-500/15 border-cyan-500/35 text-cyan-200"
        }`}
        title={
          trigger.fireAt
            ? `${L("Следующий запуск:", "Next run:")} ${new Date(trigger.fireAt).toLocaleString(locale)}`
            : trigger.cronExpr
        }
      >
        <Repeat className="w-2.5 h-2.5 shrink-0" />
        <span className="font-mono">{trigger.cronExpr}</span>
        {nextStr && <span className="opacity-80">· {nextStr}</span>}
        {Number(trigger.fireCount || 0) > 0 && (
          <span className="opacity-70 font-mono">×{trigger.fireCount}</span>
        )}
      </span>
    )
  }

  if (trigger.kind === "quota_reset") {
    const pct = trigger.minQuotaPct ?? 15
    const who = trigger.accountName ? ` (${trigger.accountName})` : ""
    return (
      <span
        className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md border text-[10px] font-medium ${
          paused
            ? "bg-zinc-500/10 border-zinc-500/25 text-zinc-400"
            : "bg-emerald-500/15 border-emerald-500/35 text-emerald-200"
        }`}
      >
        <Zap className="w-2.5 h-2.5 shrink-0" />
        <span className="truncate max-w-[240px]">
          {trigger.waitForReset
            ? L(`Сброс квоты ≥${pct}%${who}`, `Quota reset ≥${pct}%${who}`)
            : L(`Квота ≥${pct}%${who}`, `Quota ≥${pct}%${who}`)}
        </span>
      </span>
    )
  }

  if (trigger.kind === "pc_online") {
    const pcLabel = trigger.pcName ? ` (${trigger.pcName})` : ""
    return (
      <span
        className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md border text-[10px] font-medium ${
          paused
            ? "bg-zinc-500/10 border-zinc-500/25 text-zinc-400"
            : "bg-sky-500/15 border-sky-500/35 text-sky-200"
        }`}
      >
        <Laptop className="w-2.5 h-2.5 shrink-0" />
        <span className="truncate max-w-[200px]">
          {L(`Когда ПК онлайн${pcLabel}`, `When PC online${pcLabel}`)}
        </span>
      </span>
    )
  }

  return (
    <span
      className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md border text-[10px] font-medium ${
        paused
          ? "bg-zinc-500/10 border-zinc-500/25 text-zinc-400"
          : "bg-violet-500/15 border-violet-500/35 text-violet-200"
      }`}
    >
      <CheckCircle2 className="w-2.5 h-2.5 shrink-0" />
      <span className="truncate max-w-[220px]">
        {L(
          `После «${trigger.targetSessionTitle || "сессии"}»`,
          `After "${trigger.targetSessionTitle || "session"}"`
        )}
      </span>
    </span>
  )
}

export function MessageQueueBar({
  queue,
  isRunning,
  busy,
  onEdit,
  onSetItemPaused,
  onToggleTriggerPause,
  onDelete,
  onReorder,
  onRunNext,
}: MessageQueueBarProps) {
  const { L } = useI18n()
  const [collapsed, setCollapsed] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editDraft, setEditDraft] = useState("")
  const [savingId, setSavingId] = useState<string | null>(null)
  const [draggedId, setDraggedId] = useState<string | null>(null)
  const [dropTarget, setDropTarget] = useState<{ id: string; position: "before" | "after" } | null>(null)
  const [nowMs, setNowMs] = useState(() => Date.now())

  // Items actively queued vs items temporarily pulled out of the queue (being edited / paused)
  const editingItem = editingId ? queue.find((q) => q.id === editingId) || null : null
  const activeQueue = queue.filter((q) => q.id !== editingId && !q.paused)
  const heldItems = queue.filter((q) => q.id !== editingId && Boolean(q.paused))

  const scheduledCount = activeQueue.filter((q) => Boolean(q.trigger)).length
  const plainCount = activeQueue.length - scheduledCount

  // Clear local editing state if the item disappeared from queue
  useEffect(() => {
    if (editingId && !queue.some((q) => q.id === editingId)) {
      setEditingId(null)
      setEditDraft("")
    }
  }, [queue, editingId])

  // Lightweight 30s ticker only while countdown triggers exist in the queue
  useEffect(() => {
    if (!queue.some((q) => q.trigger?.kind === "delay" || q.trigger?.kind === "cron")) return
    const t = setInterval(() => setNowMs(Date.now()), 30_000)
    return () => clearInterval(t)
  }, [queue])

  if (queue.length === 0) return null

  function beginEdit(item: QueuedSessionMessage) {
    // Release any previously held item before switching to a new one
    if (editingId && editingId !== item.id && onSetItemPaused) {
      void onSetItemPaused(editingId, false)
    }
    setEditingId(item.id)
    setEditDraft(item.content)
    setCollapsed(false)
    // Immediately hold the item out of the server-side queue so it can NEVER fire half-edited!
    if (onSetItemPaused && !item.paused) {
      void onSetItemPaused(item.id, true)
    }
  }

  function cancelEdit() {
    const prevId = editingId
    setEditingId(null)
    setEditDraft("")
    if (prevId && onSetItemPaused) {
      void onSetItemPaused(prevId, false)
    }
  }

  async function commitEdit(itemId: string) {
    const trimmed = editDraft.trim()
    const item = queue.find((q) => q.id === itemId)
    if (!trimmed && !(item?.attachments && item.attachments.length > 0)) return
    setSavingId(itemId)
    try {
      await onEdit(itemId, trimmed)
      setEditingId(null)
      setEditDraft("")
    } finally {
      setSavingId(null)
    }
  }

  function applyMove(sourceId: string, targetId: string, position: "before" | "after") {
    if (sourceId === targetId) return
    const ids = queue.map((q) => q.id)
    const fromIdx = ids.indexOf(sourceId)
    if (fromIdx < 0) return
    ids.splice(fromIdx, 1)
    let toIdx = ids.indexOf(targetId)
    if (toIdx < 0) return
    if (position === "after") toIdx += 1
    ids.splice(toIdx, 0, sourceId)
    onReorder(ids)
  }

  function moveActiveByStep(activeIdx: number, delta: -1 | 1) {
    const nextActiveIdx = activeIdx + delta
    if (nextActiveIdx < 0 || nextActiveIdx >= activeQueue.length) return
    const sourceId = activeQueue[activeIdx].id
    const targetId = activeQueue[nextActiveIdx].id
    applyMove(sourceId, targetId, delta < 0 ? "before" : "after")
  }

  return (
    <div className="mx-4 mb-2 space-y-2 lg-fade-up">
      {/* Editing Draft Card — strictly OUTSIDE the active queue so it can NEVER auto-send mid-edit */}
      {editingItem && (
        <div className="rounded-xl border border-amber-500/35 bg-[#151423]/95 backdrop-blur-xl shadow-lg shadow-black/50 p-3 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <Pencil className="w-3.5 h-3.5 text-amber-300 shrink-0" />
              <span className="text-xs font-semibold text-amber-100 truncate">
                {L("Редактирование сообщения (снято с очереди)", "Editing message (removed from active queue)")}
              </span>
            </div>
            <span className="text-[10px] px-1.5 py-0.5 rounded-md bg-amber-500/15 border border-amber-500/30 text-amber-200 shrink-0">
              {L("Не отправится до сохранения", "Won't send until saved")}
            </span>
          </div>
          <textarea
            autoFocus
            rows={2}
            value={editDraft}
            onChange={(e) => setEditDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.preventDefault()
                cancelEdit()
              } else if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault()
                void commitEdit(editingItem.id)
              }
            }}
            className="w-full resize-none rounded-lg border border-amber-500/40 bg-[#0a0b14] px-2.5 py-1.5 text-xs text-zinc-100 focus:outline-none leading-relaxed"
          />
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => {
                const delId = editingItem.id
                setEditingId(null)
                setEditDraft("")
                void onDelete(delId)
              }}
              className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/25 text-[11px] text-rose-200 cursor-pointer transition"
            >
              <Trash2 className="w-3 h-3" /> {L("Удалить", "Delete")}
            </button>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={cancelEdit}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] text-[11px] text-zinc-300 cursor-pointer transition"
              >
                <X className="w-3 h-3" /> {L("Отмена", "Cancel")}
              </button>
              <button
                type="button"
                disabled={
                  savingId === editingItem.id ||
                  (!editDraft.trim() && !(editingItem.attachments?.length))
                }
                onClick={() => void commitEdit(editingItem.id)}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-violet-600 hover:bg-violet-500 disabled:opacity-40 text-[11px] font-semibold text-white cursor-pointer transition"
              >
                <Check className="w-3 h-3" /> {L("Сохранить в очередь", "Save & re-queue")}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Active Queue Panel */}
      {(activeQueue.length > 0 || heldItems.length > 0) && (
        <div className="rounded-xl border border-violet-500/25 bg-[#111323]/95 backdrop-blur-xl shadow-lg shadow-black/50 overflow-hidden">
          {/* Full-width clickable Header with unified hover highlight */}
          <div
            role="button"
            tabIndex={0}
            onClick={() => setCollapsed((v) => !v)}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault()
                setCollapsed((v) => !v)
              }
            }}
            aria-expanded={!collapsed}
            className={`group w-full px-3 py-2 flex items-center justify-between gap-2 bg-violet-500/[0.06] hover:bg-violet-500/[0.12] active:bg-violet-500/[0.15] cursor-pointer select-none transition-colors ${
              !collapsed ? "border-b border-white/[0.06]" : ""
            }`}
          >
            <div className="flex items-center gap-2 min-w-0 flex-1">
              {scheduledCount > 0 && plainCount === 0 ? (
                <CalendarClock className="w-3.5 h-3.5 text-amber-400 shrink-0" />
              ) : (
                <ListOrdered className="w-3.5 h-3.5 text-violet-400 shrink-0" />
              )}
              <span className="text-xs font-semibold text-zinc-100 group-hover:text-white transition-colors truncate">
                {scheduledCount > 0 && plainCount === 0
                  ? L("Отложенные / по событию", "Scheduled / Event queue")
                  : L("Очередь сообщений", "Message queue")}
              </span>
              <span className="px-1.5 py-0.5 rounded-md bg-violet-500/25 border border-violet-500/35 text-[10px] font-mono font-semibold text-violet-200 tabular-nums shrink-0">
                {activeQueue.length}
              </span>
              {scheduledCount > 0 && plainCount > 0 && (
                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-amber-500/15 border border-amber-500/30 text-[10px] font-medium text-amber-200 shrink-0">
                  <CalendarClock className="w-2.5 h-2.5" />
                  {scheduledCount} {L("по событию", "event")}
                </span>
              )}
              {heldItems.length > 0 && (
                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-zinc-500/15 border border-white/[0.1] text-[10px] font-medium text-zinc-300 shrink-0">
                  <Pause className="w-2.5 h-2.5" />
                  {heldItems.length} {L("на паузе", "held")}
                </span>
              )}
              {!isRunning && plainCount > 0 && (
                <span className="text-[10px] text-zinc-500 hidden sm:inline shrink-0">
                  {L("Пауза", "Paused")}
                </span>
              )}
              <span className="ml-auto flex items-center text-zinc-400 group-hover:text-zinc-100 transition-colors shrink-0">
                {collapsed ? (
                  <ChevronUp className="w-3.5 h-3.5" />
                ) : (
                  <ChevronDown className="w-3.5 h-3.5" />
                )}
              </span>
            </div>

            {!isRunning && onRunNext && plainCount > 0 && (
              <button
                type="button"
                disabled={busy}
                onClick={(e) => {
                  e.stopPropagation()
                  const firstPlain = activeQueue.find((q) => !q.trigger)
                  onRunNext(firstPlain?.id)
                }}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-violet-600/30 hover:bg-violet-600/50 disabled:opacity-40 border border-violet-500/40 text-[11px] font-semibold text-violet-100 cursor-pointer shrink-0 transition"
                title={L("Запустить первое сообщение из очереди", "Run first queued message")}
              >
                <Play className="w-3 h-3 fill-current" /> {L("Запустить", "Run")}
              </button>
            )}
          </div>

          {/* Queue Items */}
          {!collapsed && (
            <div className="max-h-60 overflow-y-auto divide-y divide-white/[0.05]">
              {activeQueue.map((item, idx) => {
                const isDragged = draggedId === item.id
                const showBefore = dropTarget?.id === item.id && dropTarget.position === "before"
                const showAfter = dropTarget?.id === item.id && dropTarget.position === "after"
                const trig = item.trigger || null

                return (
                  <div
                    key={item.id}
                    draggable
                    onDragStart={(e) => {
                      setDraggedId(item.id)
                      e.dataTransfer.effectAllowed = "move"
                      try {
                        e.dataTransfer.setData("text/plain", item.id)
                      } catch {
                        // ignore
                      }
                    }}
                    onDragOver={(e) => {
                      if (!draggedId || draggedId === item.id) return
                      e.preventDefault()
                      e.dataTransfer.dropEffect = "move"
                      const rect = e.currentTarget.getBoundingClientRect()
                      const position: "before" | "after" =
                        e.clientY < rect.top + rect.height / 2 ? "before" : "after"
                      setDropTarget((prev) =>
                        prev?.id === item.id && prev.position === position ? prev : { id: item.id, position }
                      )
                    }}
                    onDragLeave={() => {
                      setDropTarget((prev) => (prev?.id === item.id ? null : prev))
                    }}
                    onDrop={(e) => {
                      e.preventDefault()
                      const sourceId = draggedId || e.dataTransfer.getData("text/plain")
                      if (sourceId && sourceId !== item.id && dropTarget?.id === item.id) {
                        applyMove(sourceId, item.id, dropTarget.position)
                      }
                      setDraggedId(null)
                      setDropTarget(null)
                    }}
                    onDragEnd={() => {
                      setDraggedId(null)
                      setDropTarget(null)
                    }}
                    className={`group relative px-3 py-2 transition-all ${
                      isDragged ? "opacity-40 bg-violet-500/10" : "hover:bg-white/[0.03]"
                    } ${trig?.paused ? "opacity-65" : ""} ${showBefore ? "border-t-2 border-t-violet-400" : ""} ${
                      showAfter ? "border-b-2 border-b-violet-400" : ""
                    }`}
                  >
                    <div className="flex items-start gap-2">
                      <div
                        className="mt-0.5 text-zinc-600 group-hover:text-zinc-300 cursor-grab active:cursor-grabbing shrink-0 transition"
                        title={L("Перетащите для изменения порядка", "Drag to reorder")}
                      >
                        <GripVertical className="w-3.5 h-3.5" />
                      </div>
                      <span className="mt-0.5 text-[10px] font-mono text-violet-300/80 bg-violet-500/10 border border-violet-500/20 rounded px-1 py-0.25 shrink-0 tabular-nums">
                        #{idx + 1}
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="text-xs text-zinc-200 line-clamp-2 whitespace-pre-wrap break-words leading-snug">
                          {item.content || (
                            <span className="italic text-zinc-500">
                              {L("(только вложения)", "(attachments only)")}
                            </span>
                          )}
                        </div>
                        {(trig || (item.attachments && item.attachments.length > 0) || item.model) && (
                          <div className="flex flex-wrap items-center gap-1.5 mt-1">
                            {trig && <TriggerBadge trigger={trig} nowMs={nowMs} />}
                            {trig?.paused && (
                              <span className="text-[10px] px-1.5 py-0.5 rounded bg-zinc-700/50 text-zinc-300">
                                {L("На паузе", "Paused")}
                              </span>
                            )}
                            {item.attachments && item.attachments.length > 0 && (
                              <span className="inline-flex items-center gap-1 text-[10px] px-1.5 py-0.5 rounded bg-white/[0.05] text-zinc-400">
                                <Paperclip className="w-2.5 h-2.5" />
                                {item.attachments.length}{" "}
                                {L("файл.", item.attachments.length === 1 ? "file" : "files")}
                              </span>
                            )}
                            {item.model && (
                              <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-white/[0.04] text-zinc-400 truncate max-w-[160px]">
                                {item.model}
                              </span>
                            )}
                          </div>
                        )}
                      </div>

                      {/* Row actions */}
                      <div className="flex items-center gap-0.5 shrink-0 opacity-80 group-hover:opacity-100 transition">
                        {trig && onToggleTriggerPause && (
                          <button
                            type="button"
                            onClick={() => onToggleTriggerPause(item.id, !trig.paused)}
                            className={`p-1 rounded-md cursor-pointer transition ${
                              trig.paused
                                ? "text-amber-300 hover:bg-amber-500/15"
                                : "text-zinc-400 hover:text-amber-200 hover:bg-white/[0.06]"
                            }`}
                            title={
                              trig.paused
                                ? L("Возобновить триггер", "Resume trigger")
                                : L("Поставить триггер на паузу", "Pause trigger")
                            }
                          >
                            {trig.paused ? <Play className="w-3 h-3" /> : <Pause className="w-3 h-3" />}
                          </button>
                        )}
                        {activeQueue.length > 1 && (
                          <>
                            <button
                              type="button"
                              disabled={idx === 0}
                              onClick={() => moveActiveByStep(idx, -1)}
                              className="p-1 rounded-md text-zinc-500 hover:text-zinc-200 hover:bg-white/[0.06] disabled:opacity-25 cursor-pointer transition"
                              title={L("Выше в очереди", "Move up in queue")}
                            >
                              <ArrowUp className="w-3 h-3" />
                            </button>
                            <button
                              type="button"
                              disabled={idx === activeQueue.length - 1}
                              onClick={() => moveActiveByStep(idx, 1)}
                              className="p-1 rounded-md text-zinc-500 hover:text-zinc-200 hover:bg-white/[0.06] disabled:opacity-25 cursor-pointer transition"
                              title={L("Ниже в очереди", "Move down in queue")}
                            >
                              <ArrowDown className="w-3 h-3" />
                            </button>
                          </>
                        )}
                        {!isRunning && onRunNext && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => onRunNext(item.id)}
                            className="p-1 rounded-md text-emerald-400 hover:text-emerald-200 hover:bg-emerald-500/15 cursor-pointer transition"
                            title={L("Запустить это сообщение сейчас", "Run this message now")}
                          >
                            <Play className="w-3 h-3 fill-current" />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => beginEdit(item)}
                          className="p-1 rounded-md text-zinc-400 hover:text-violet-200 hover:bg-white/[0.06] cursor-pointer transition"
                          title={L(
                            "Редактировать (временно снимается с очереди)",
                            "Edit (temporarily held out of queue)"
                          )}
                        >
                          <Pencil className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onDelete(item.id)}
                          className="p-1 rounded-md text-zinc-500 hover:text-rose-300 hover:bg-rose-500/10 cursor-pointer transition"
                          title={L("Удалить из очереди", "Remove from queue")}
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </div>
                    </div>
                  </div>
                )
              })}

              {/* Held / paused items (e.g. left paused from another tab or reload) */}
              {heldItems.map((item) => (
                <div
                  key={item.id}
                  className="group relative px-3 py-2 bg-amber-500/[0.03] hover:bg-amber-500/[0.06] transition-all opacity-80"
                >
                  <div className="flex items-start gap-2">
                    <span className="mt-0.5 text-[10px] font-medium text-amber-300 bg-amber-500/15 border border-amber-500/30 rounded px-1.5 py-0.25 shrink-0">
                      {L("Пауза", "Held")}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="text-xs text-zinc-300 line-clamp-2 whitespace-pre-wrap break-words leading-snug">
                        {item.content || (
                          <span className="italic text-zinc-500">
                            {L("(только вложения)", "(attachments only)")}
                          </span>
                        )}
                      </div>
                    </div>
                    <div className="flex items-center gap-0.5 shrink-0">
                      {onSetItemPaused && (
                        <button
                          type="button"
                          onClick={() => void onSetItemPaused(item.id, false)}
                          className="p-1 rounded-md text-emerald-300 hover:bg-emerald-500/15 cursor-pointer transition"
                          title={L("Вернуть в очередь", "Return to queue")}
                        >
                          <RotateCcw className="w-3 h-3" />
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => beginEdit(item)}
                        className="p-1 rounded-md text-zinc-400 hover:text-violet-200 hover:bg-white/[0.06] cursor-pointer transition"
                        title={L("Редактировать", "Edit")}
                      >
                        <Pencil className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() => onDelete(item.id)}
                        className="p-1 rounded-md text-zinc-500 hover:text-rose-300 hover:bg-rose-500/10 cursor-pointer transition"
                        title={L("Удалить", "Delete")}
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  )
}
