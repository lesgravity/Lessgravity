import { useState } from "react"
import {
  ArrowDown,
  ArrowUp,
  Check,
  ChevronDown,
  ChevronUp,
  GripVertical,
  ListOrdered,
  Paperclip,
  Pencil,
  Play,
  Trash2,
  X,
} from "lucide-react"
import type { QueuedSessionMessage } from "../../types"
import { useI18n } from "../../i18n"

interface MessageQueueBarProps {
  queue: QueuedSessionMessage[]
  isRunning: boolean
  busy?: boolean
  onEdit: (itemId: string, content: string) => Promise<void> | void
  onDelete: (itemId: string) => Promise<void> | void
  onReorder: (orderedIds: string[]) => Promise<void> | void
  onRunNext?: (itemId?: string) => Promise<void> | void
}

export function MessageQueueBar({
  queue,
  isRunning,
  busy,
  onEdit,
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

  if (queue.length === 0) return null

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

  function moveByStep(index: number, delta: -1 | 1) {
    const nextIdx = index + delta
    if (nextIdx < 0 || nextIdx >= queue.length) return
    const ids = queue.map((q) => q.id)
    const [moved] = ids.splice(index, 1)
    ids.splice(nextIdx, 0, moved)
    onReorder(ids)
  }

  return (
    <div className="mx-4 mb-2 rounded-xl border border-violet-500/25 bg-[#111323]/95 backdrop-blur-xl shadow-lg shadow-black/50 overflow-hidden lg-fade-up">
      {/* Header */}
      <div className="px-3 py-2 flex items-center justify-between gap-2 border-b border-white/[0.06] bg-violet-500/[0.06]">
        <button
          type="button"
          onClick={() => setCollapsed((v) => !v)}
          className="flex items-center gap-2 min-w-0 text-left cursor-pointer group"
        >
          <ListOrdered className="w-3.5 h-3.5 text-violet-400 shrink-0" />
          <span className="text-xs font-semibold text-zinc-100">{L("Очередь сообщений", "Message queue")}</span>
          <span className="px-1.5 py-0.5 rounded-md bg-violet-500/25 border border-violet-500/35 text-[10px] font-mono font-semibold text-violet-200 tabular-nums">
            {queue.length}
          </span>
          {!isRunning && (
            <span className="text-[10px] text-zinc-500 hidden sm:inline">{L("Пауза", "Paused")}</span>
          )}
          {collapsed ? (
            <ChevronUp className="w-3.5 h-3.5 text-zinc-400 group-hover:text-zinc-200 shrink-0" />
          ) : (
            <ChevronDown className="w-3.5 h-3.5 text-zinc-400 group-hover:text-zinc-200 shrink-0" />
          )}
        </button>

        {!isRunning && onRunNext && (
          <button
            type="button"
            disabled={busy}
            onClick={() => onRunNext()}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-violet-600/30 hover:bg-violet-600/45 disabled:opacity-40 border border-violet-500/40 text-[11px] font-semibold text-violet-100 cursor-pointer shrink-0 transition"
            title={L("Запустить первое сообщение из очереди", "Run first queued message")}
          >
            <Play className="w-3 h-3 fill-current" /> {L("Запустить", "Run")}
          </button>
        )}
      </div>

      {/* Queue Items */}
      {!collapsed && (
        <div className="max-h-52 overflow-y-auto divide-y divide-white/[0.05]">
          {queue.map((item, idx) => {
            const isEditing = editingId === item.id
            const isDragged = draggedId === item.id
            const showBefore = dropTarget?.id === item.id && dropTarget.position === "before"
            const showAfter = dropTarget?.id === item.id && dropTarget.position === "after"

            return (
              <div
                key={item.id}
                draggable={!isEditing}
                onDragStart={(e) => {
                  if (isEditing) return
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
                  isDragged ? "opacity-40 bg-violet-500/10" : "hover:bg-white/[0.025]"
                } ${showBefore ? "border-t-2 border-t-violet-400" : ""} ${
                  showAfter ? "border-b-2 border-b-violet-400" : ""
                }`}
              >
                {isEditing ? (
                  <div className="space-y-1.5">
                    <textarea
                      autoFocus
                      rows={2}
                      value={editDraft}
                      onChange={(e) => setEditDraft(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Escape") {
                          e.preventDefault()
                          setEditingId(null)
                          setEditDraft("")
                        } else if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                          e.preventDefault()
                          commitEdit(item.id)
                        }
                      }}
                      className="w-full resize-none rounded-lg border border-violet-500/45 bg-[#0a0b14] px-2.5 py-1.5 text-xs text-zinc-100 focus:outline-none leading-relaxed"
                    />
                    <div className="flex items-center justify-end gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          setEditingId(null)
                          setEditDraft("")
                        }}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] text-[11px] text-zinc-300 cursor-pointer transition"
                      >
                        <X className="w-3 h-3" /> {L("Отмена", "Cancel")}
                      </button>
                      <button
                        type="button"
                        disabled={savingId === item.id || (!editDraft.trim() && !(item.attachments?.length))}
                        onClick={() => commitEdit(item.id)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-violet-600 hover:bg-violet-500 disabled:opacity-40 text-[11px] font-semibold text-white cursor-pointer transition"
                      >
                        <Check className="w-3 h-3" /> {L("Сохранить", "Save")}
                      </button>
                    </div>
                  </div>
                ) : (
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
                        {item.content || <span className="italic text-zinc-500">{L("(только вложения)", "(attachments only)")}</span>}
                      </div>
                      {(item.attachments && item.attachments.length > 0) || item.model ? (
                        <div className="flex flex-wrap items-center gap-1.5 mt-1">
                          {item.attachments && item.attachments.length > 0 && (
                            <span className="inline-flex items-center gap-1 text-[10px] px-1.5 py-0.5 rounded bg-white/[0.05] text-zinc-400">
                              <Paperclip className="w-2.5 h-2.5" />
                              {item.attachments.length} {L("файл.", item.attachments.length === 1 ? "file" : "files")}
                            </span>
                          )}
                          {item.model && (
                            <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-white/[0.04] text-zinc-400 truncate max-w-[160px]">
                              {item.model}
                            </span>
                          )}
                        </div>
                      ) : null}
                    </div>

                    {/* Row actions */}
                    <div className="flex items-center gap-0.5 shrink-0 opacity-75 group-hover:opacity-100 transition">
                      {queue.length > 1 && (
                        <>
                          <button
                            type="button"
                            disabled={idx === 0}
                            onClick={() => moveByStep(idx, -1)}
                            className="p-1 rounded-md text-zinc-500 hover:text-zinc-200 hover:bg-white/[0.06] disabled:opacity-25 cursor-pointer transition"
                            title={L("Выше в очереди", "Move up in queue")}
                          >
                            <ArrowUp className="w-3 h-3" />
                          </button>
                          <button
                            type="button"
                            disabled={idx === queue.length - 1}
                            onClick={() => moveByStep(idx, 1)}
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
                        onClick={() => {
                          setEditingId(item.id)
                          setEditDraft(item.content)
                        }}
                        className="p-1 rounded-md text-zinc-400 hover:text-violet-200 hover:bg-white/[0.06] cursor-pointer transition"
                        title={L("Редактировать", "Edit")}
                      >
                        <Pencil className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() => onDelete(item.id)}
                        className="p-1 rounded-md text-zinc-400 hover:text-rose-300 hover:bg-rose-500/15 cursor-pointer transition"
                        title={L("Удалить из очереди", "Remove from queue")}
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}
