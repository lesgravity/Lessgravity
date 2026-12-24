import { useEffect, useMemo, useRef, useState, type ReactNode } from "react"
import { Keyboard, Search, X } from "lucide-react"
import { useI18n } from "../i18n"

export interface CommandPaletteItem {
  id: string
  group: string
  label: string
  subtitle?: string
  shortcut?: string
  icon?: ReactNode
  keywords?: string
  onRun: () => void
}

export function CommandPalette({
  open,
  items,
  onClose,
}: {
  open: boolean
  items: CommandPaletteItem[]
  onClose: () => void
}) {
  const { L } = useI18n()
  const [query, setQuery] = useState("")
  const [activeIdx, setActiveIdx] = useState(0)
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (open) {
      setQuery("")
      setActiveIdx(0)
      setTimeout(() => inputRef.current?.focus(), 10)
    }
  }, [open])

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return items
    return items.filter((item) => {
      const hay = `${item.label} ${item.subtitle || ""} ${item.group} ${item.keywords || ""}`.toLowerCase()
      return q.split(/\s+/).every((word) => hay.includes(word))
    })
  }, [items, query])

  useEffect(() => {
    setActiveIdx(0)
  }, [query])

  if (!open) return null

  const safeIdx = Math.min(activeIdx, Math.max(0, filtered.length - 1))

  function executeItem(item: CommandPaletteItem) {
    onClose()
    item.onRun()
  }

  const grouped: Array<{ group: string; entries: Array<{ item: CommandPaletteItem; index: number }> }> = []
  filtered.forEach((item, index) => {
    const last = grouped[grouped.length - 1]
    if (last && last.group === item.group) {
      last.entries.push({ item, index })
    } else {
      grouped.push({ group: item.group, entries: [{ item, index }] })
    }
  })

  return (
    <div
      className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-start justify-center pt-[6vh] sm:pt-[12vh] px-3 sm:px-4 lg-modal-backdrop"
      onClick={onClose}
    >
      <div
        className="w-full max-w-xl rounded-2xl border border-white/[0.14] bg-[#12131f] shadow-2xl shadow-black/80 overflow-hidden lg-modal-panel"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-2.5 px-4 py-3 border-b border-white/[0.08]">
          <Search className="w-4 h-4 text-violet-400 shrink-0" />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.preventDefault()
                onClose()
              } else if (e.key === "ArrowDown") {
                e.preventDefault()
                setActiveIdx((i) => (filtered.length > 0 ? (i + 1) % filtered.length : 0))
              } else if (e.key === "ArrowUp") {
                e.preventDefault()
                setActiveIdx((i) =>
                  filtered.length > 0 ? (i - 1 + filtered.length) % filtered.length : 0
                )
              } else if (e.key === "Enter" && filtered[safeIdx]) {
                e.preventDefault()
                executeItem(filtered[safeIdx])
              }
            }}
            placeholder={L("Поиск команд, разделов и действий...", "Search commands, sections, and actions...")}
            className="flex-1 bg-transparent text-sm text-zinc-100 placeholder:text-zinc-500 focus:outline-none"
          />
          <kbd className="px-1.5 py-0.5 rounded bg-white/[0.06] border border-white/[0.1] text-[10px] font-mono text-zinc-400">
            ESC
          </kbd>
        </div>

        <div className="max-h-[65dvh] sm:max-h-[55vh] overflow-y-auto p-2 space-y-2">
          {filtered.length === 0 ? (
            <div className="py-8 text-center text-xs text-zinc-500">
              {L("Команды не найдены", "No commands found")}
            </div>
          ) : (
            grouped.map((g) => (
              <div key={g.group} className="space-y-0.5">
                <div className="px-2.5 pt-1 pb-0.5 text-[10px] uppercase tracking-wider font-semibold text-zinc-500">
                  {g.group}
                </div>
                {g.entries.map(({ item, index }) => {
                  const selected = index === safeIdx
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onMouseEnter={() => setActiveIdx(index)}
                      onClick={() => executeItem(item)}
                      className={`w-full flex items-center justify-between gap-3 px-2.5 py-2 rounded-xl text-left transition cursor-pointer ${
                        selected
                          ? "bg-violet-600/25 border border-violet-500/35 text-white"
                          : "border border-transparent text-zinc-300 hover:bg-white/[0.04]"
                      }`}
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        {item.icon && <span className="text-zinc-400 shrink-0">{item.icon}</span>}
                        <div className="min-w-0">
                          <div className="text-xs font-medium truncate">{item.label}</div>
                          {item.subtitle && (
                            <div className="text-[10px] text-zinc-500 truncate">{item.subtitle}</div>
                          )}
                        </div>
                      </div>
                      {item.shortcut && (
                        <kbd className="px-1.5 py-0.5 rounded bg-white/[0.06] border border-white/[0.09] text-[10px] font-mono text-zinc-400 shrink-0">
                          {item.shortcut}
                        </kbd>
                      )}
                    </button>
                  )
                })}
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  )
}

export function ShortcutsModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { L } = useI18n()
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose()
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [open, onClose])

  if (!open) return null

  const isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/i.test(navigator.platform)
  const mod = isMac ? "⌘" : "Ctrl+"

  const shortcuts: Array<[string, string]> = [
    [`${mod}K`, L("Командная палитра", "Command palette")],
    [`${mod}⇧F`, L("Поиск по всем сессиям", "Global search across all sessions")],
    [`${mod}N`, L("Новая сессия агента", "New agent session")],
    [`${mod}B`, L("Скрыть / показать панель сессий", "Toggle sessions sidebar")],
    [`${mod}\\`, L("Скрыть / показать песочницу", "Toggle sandbox inspector")],
    [`${mod}1 – ${mod}7`, L("Переключение вкладок", "Switch tabs")],
    [`${mod}/`, L("Эта справка по клавишам", "Show this shortcuts guide")],
    ["Enter", L("Отправить сообщение", "Send message")],
    ["Shift + Enter", L("Перенос строки", "New line")],
    ["↑ / ↓", L("История промптов в пустом поле", "Prompt history in empty input")],
    ["Esc", L("Остановить генерацию / закрыть окно", "Stop generation / close dialog")],
  ]

  const slashCmds: Array<[string, string]> = [
    ["/new", L("Создать новую сессию", "Create a new session")],
    ["/clear", L("Новая сессия в текущем проекте", "New session in current project")],
    ["/model", L("Открыть выбор модели", "Open model selector")],
    ["/compact", L("Сжать контекст диалога", "Compact conversation context")],
    ["/settings", L("Настройки текущей сессии", "Current session settings")],
    ["/export", L("Экспортировать чат в Markdown (.md)", "Export chat to Markdown (.md)")],
    ["/stop", L("Остановить выполнение агента", "Stop agent run")],
    ["/<slug>", L("Вставить сохранённый шаблон промпта", "Insert a saved prompt template")],
  ]

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-2.5 sm:p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-2xl max-h-[90dvh] flex flex-col rounded-2xl border border-white/[0.12] bg-[#12131e] shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-4 sm:px-5 py-3.5 sm:py-4 border-b border-white/[0.08] flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2">
            <Keyboard className="w-4 h-4 text-violet-400" />
            <h2 className="text-sm font-semibold text-white">
              {L("Горячие клавиши и команды чата", "Keyboard Shortcuts & Chat Commands")}
            </h2>
          </div>
          <button type="button" onClick={onClose} className="text-zinc-400 hover:text-white cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 sm:p-5 overflow-y-auto grid grid-cols-1 md:grid-cols-2 gap-5 sm:gap-6 text-xs">
          <div className="space-y-2">
            <div className="text-[10px] uppercase tracking-wider font-semibold text-zinc-500">
              {L("Горячие клавиши", "Keyboard Shortcuts")}
            </div>
            <div className="space-y-1.5">
              {shortcuts.map(([key, desc]) => (
                <div
                  key={key}
                  className="flex items-center justify-between gap-2 rounded-lg bg-[#0b0c12] px-2.5 py-1.5"
                >
                  <span className="text-zinc-300">{desc}</span>
                  <kbd className="px-1.5 py-0.5 rounded bg-white/[0.07] border border-white/[0.1] font-mono text-[10px] text-zinc-200 shrink-0">
                    {key}
                  </kbd>
                </div>
              ))}
            </div>
          </div>

          <div className="space-y-2">
            <div className="text-[10px] uppercase tracking-wider font-semibold text-zinc-500">
              {L("Slash-команды в чате", "Chat Slash Commands")}
            </div>
            <div className="space-y-1.5">
              {slashCmds.map(([cmd, desc]) => (
                <div
                  key={cmd}
                  className="flex items-center justify-between gap-2 rounded-lg bg-[#0b0c12] px-2.5 py-1.5"
                >
                  <code className="font-mono text-violet-300 font-semibold">{cmd}</code>
                  <span className="text-zinc-400 text-right">{desc}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
