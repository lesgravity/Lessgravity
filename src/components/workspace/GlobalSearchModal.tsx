import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import {
  AlertCircle,
  Bot,
  CornerDownLeft,
  Folder,
  Loader2,
  MessageSquare,
  RotateCcw,
  Search,
  User,
  Wrench,
  X,
} from "lucide-react"
import type { EngineApiClient } from "../../api"
import { useI18n } from "../../i18n"
import type { AgentProject, GlobalSearchHit } from "../../types"

export interface GlobalSearchModalProps {
  open: boolean
  client: EngineApiClient
  projects: AgentProject[]
  activeProjectId?: string | null
  onClose: () => void
  onSelectHit: (hit: GlobalSearchHit) => void
}

type SearchRoleFilter = "all" | "user" | "assistant" | "tool"

function formatHitTimestamp(iso: string, locale: string): { short: string; full: string } {
  if (!iso) return { short: "", full: "" }
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return { short: "", full: "" }
  const now = new Date()
  const sameDay =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate()
  const timeStr = date.toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit" })
  const full = date.toLocaleString(locale)
  if (sameDay) {
    return { short: timeStr, full }
  }
  const sameYear = date.getFullYear() === now.getFullYear()
  const dateStr = date.toLocaleDateString(
    locale,
    sameYear
      ? { day: "numeric", month: "short" }
      : { day: "numeric", month: "short", year: "numeric" }
  )
  return { short: `${dateStr}, ${timeStr}`, full }
}

function renderHighlightedSnippet(snippet: string, matchStart: number, matchLength: number) {
  if (!snippet) return null
  if (matchStart < 0 || matchLength <= 0 || matchStart >= snippet.length) {
    return <span>{snippet}</span>
  }
  const end = Math.min(snippet.length, matchStart + matchLength)
  const before = snippet.slice(0, matchStart)
  const match = snippet.slice(matchStart, end)
  const after = snippet.slice(end)
  return (
    <>
      {before}
      <mark className="bg-violet-500/35 text-violet-100 rounded px-0.5">{match}</mark>
      {after}
    </>
  )
}

export function GlobalSearchModal({
  open,
  client,
  projects,
  activeProjectId,
  onClose,
  onSelectHit,
}: GlobalSearchModalProps) {
  const { L, lang, locale } = useI18n()
  const [query, setQuery] = useState("")
  const [role, setRole] = useState<SearchRoleFilter>("all")
  const [projectId, setProjectId] = useState("")
  const [results, setResults] = useState<GlobalSearchHit[]>([])
  const [total, setTotal] = useState(0)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [hasSearched, setHasSearched] = useState(false)
  const [activeIdx, setActiveIdx] = useState(0)
  const [retryTick, setRetryTick] = useState(0)

  const inputRef = useRef<HTMLInputElement>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const requestSeqRef = useRef(0)
  const immediateRef = useRef(false)

  const isMac =
    typeof navigator !== "undefined" && /Mac|iPhone|iPad|iPod/i.test(navigator.platform)
  const shortcutLabel = isMac ? "⌘⇧F" : "Ctrl+⇧F"

  // Focus & select existing query whenever modal opens
  useEffect(() => {
    if (!open) return
    setActiveIdx(0)
    const t = setTimeout(() => {
      inputRef.current?.focus()
      inputRef.current?.select()
    }, 10)
    return () => clearTimeout(t)
  }, [open])

  // Clear invalid project filter if project list changes
  useEffect(() => {
    if (projectId && !projects.some((p) => p.id === projectId)) {
      setProjectId("")
    }
  }, [projectId, projects])

  // Debounced search with AbortController + sequence staleness guard
  useEffect(() => {
    if (!open) return
    const trimmed = query.trim()
    if (!trimmed) {
      requestSeqRef.current += 1
      setResults([])
      setTotal(0)
      setLoading(false)
      setError(null)
      setHasSearched(false)
      setActiveIdx(0)
      return
    }

    const seq = ++requestSeqRef.current
    const controller = new AbortController()
    const delayMs = immediateRef.current ? 0 : 180
    immediateRef.current = false

    const timer = setTimeout(async () => {
      setLoading(true)
      setError(null)
      try {
        const params = new URLSearchParams()
        params.set("q", trimmed)
        params.set("role", role)
        if (projectId) params.set("projectId", projectId)
        params.set("limit", "40")

        const res = await client.request<{ results?: GlobalSearchHit[]; total?: number }>(
          `/api/sessions/search?${params.toString()}`,
          { method: "GET", signal: controller.signal }
        )

        if (controller.signal.aborted || seq !== requestSeqRef.current) return
        const nextResults = Array.isArray(res?.results) ? res.results : []
        setResults(nextResults)
        setTotal(typeof res?.total === "number" ? res.total : nextResults.length)
        setHasSearched(true)
        setActiveIdx(0)
      } catch (err) {
        if (controller.signal.aborted || seq !== requestSeqRef.current) return
        const msg = err instanceof Error ? err.message : String(err)
        setError(msg.trim() || "__SEARCH_ERROR__")
        setResults([])
        setTotal(0)
        setHasSearched(true)
      } finally {
        if (!controller.signal.aborted && seq === requestSeqRef.current) {
          setLoading(false)
        }
      }
    }, delayMs)

    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [open, query, role, projectId, retryTick, client])

  const safeIdx = Math.min(activeIdx, Math.max(0, results.length - 1))

  const handleSelect = useCallback(
    (hit: GlobalSearchHit) => {
      onClose()
      onSelectHit(hit)
    },
    [onClose, onSelectHit]
  )

  // Scroll highlighted result into view on keyboard navigation
  useEffect(() => {
    if (!open || results.length === 0) return
    const container = listRef.current
    if (!container) return
    const target = container.querySelector<HTMLElement>(`[data-search-idx="${safeIdx}"]`)
    target?.scrollIntoView({ block: "nearest" })
  }, [open, safeIdx, results.length])

  // Global keyboard navigation while modal is open
  useEffect(() => {
    if (!open) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault()
        e.stopPropagation()
        onClose()
        return
      }
      const activeTag = document.activeElement?.tagName
      if (activeTag === "SELECT") return

      if (e.key === "ArrowDown") {
        e.preventDefault()
        setActiveIdx((i) => (results.length > 0 ? (i + 1) % results.length : 0))
      } else if (e.key === "ArrowUp") {
        e.preventDefault()
        setActiveIdx((i) => (results.length > 0 ? (i - 1 + results.length) % results.length : 0))
      } else if (e.key === "Enter" && results[safeIdx]) {
        e.preventDefault()
        handleSelect(results[safeIdx])
      }
    }
    window.addEventListener("keydown", onKeyDown)
    return () => window.removeEventListener("keydown", onKeyDown)
  }, [open, results, safeIdx, onClose, handleSelect])

  const roleOptions: Array<{ id: SearchRoleFilter; label: string }> = useMemo(
    () => [
      { id: "all", label: lang === "en" ? "All" : "Все" },
      { id: "user", label: lang === "en" ? "Prompts" : "Запросы" },
      { id: "assistant", label: lang === "en" ? "Replies" : "Ответы" },
      { id: "tool", label: lang === "en" ? "Tools" : "Инструменты" },
    ],
    [lang]
  )

  if (!open) return null

  const hasActiveFilters = role !== "all" || Boolean(projectId)
  const activeProject = activeProjectId ? projects.find((p) => p.id === activeProjectId) : null

  function renderRoleBadge(hit: GlobalSearchHit) {
    if (hit.role === "user") {
      return (
        <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-violet-500/15 border border-violet-500/30 text-[10px] font-medium text-violet-300 shrink-0">
          <User className="w-2.5 h-2.5" />
          {L("Запрос", "User")}
        </span>
      )
    }
    if (hit.role === "assistant") {
      return (
        <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-emerald-500/15 border border-emerald-500/30 text-[10px] font-medium text-emerald-300 shrink-0">
          <Bot className="w-2.5 h-2.5" />
          {L("Ответ", "Assistant")}
        </span>
      )
    }
    if (hit.role === "tool") {
      return (
        <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-amber-500/15 border border-amber-500/30 text-[10px] font-medium text-amber-300 shrink-0 max-w-[180px]">
          <Wrench className="w-2.5 h-2.5 shrink-0" />
          <span className="truncate">
            {hit.toolName
              ? `${L("Инструмент", "Tool")}: ${hit.toolName}`
              : L("Инструмент", "Tool")}
          </span>
        </span>
      )
    }
    return (
      <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-cyan-500/15 border border-cyan-500/30 text-[10px] font-medium text-cyan-300 shrink-0">
        <MessageSquare className="w-2.5 h-2.5" />
        {L("Чат", "Chat")}
      </span>
    )
  }

  return (
    <div
      className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-start justify-center pt-[5vh] sm:pt-[10vh] px-3 sm:px-4 lg-modal-backdrop"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={L("Глобальный поиск по сессиям", "Global session search")}
    >
      <div
        className="w-full max-w-2xl max-h-[84dvh] flex flex-col rounded-2xl border border-white/[0.14] bg-[#12131f] shadow-2xl shadow-black/80 overflow-hidden lg-modal-panel"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Search Input Header */}
        <div className="flex items-center gap-2.5 px-4 py-3 border-b border-white/[0.08] shrink-0">
          {loading ? (
            <Loader2 className="w-4 h-4 text-violet-400 animate-spin shrink-0" />
          ) : (
            <Search className="w-4 h-4 text-violet-400 shrink-0" />
          )}
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={L(
              "Поиск по всем чатам, запросам, ответам и инструментам...",
              "Search across all chats, prompts, replies, and tool outputs..."
            )}
            className="flex-1 min-w-0 bg-transparent text-sm text-zinc-100 placeholder:text-zinc-500 focus:outline-none"
          />
          {query && (
            <button
              type="button"
              onClick={() => {
                setQuery("")
                inputRef.current?.focus()
              }}
              title={L("Очистить поиск", "Clear search")}
              className="p-1 rounded-lg text-zinc-500 hover:text-zinc-200 hover:bg-white/[0.06] transition cursor-pointer shrink-0"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
          <kbd className="hidden sm:inline-flex items-center px-1.5 py-0.5 rounded bg-violet-500/12 border border-violet-500/25 text-[10px] font-mono text-violet-300 shrink-0">
            {shortcutLabel}
          </kbd>
          <kbd className="px-1.5 py-0.5 rounded bg-white/[0.06] border border-white/[0.1] text-[10px] font-mono text-zinc-400 shrink-0">
            ESC
          </kbd>
        </div>

        {/* Filter Bar */}
        <div className="px-3.5 py-2 border-b border-white/[0.07] bg-[#0d0e18]/80 flex flex-wrap items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-1 flex-wrap">
            {roleOptions.map((opt) => {
              const active = role === opt.id
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => {
                    immediateRef.current = true
                    setRole(opt.id)
                    inputRef.current?.focus()
                  }}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-medium transition cursor-pointer ${
                    active
                      ? "bg-violet-600/25 border border-violet-500/40 text-violet-200 shadow-sm shadow-violet-950/40"
                      : "bg-white/[0.03] border border-white/[0.07] text-zinc-400 hover:text-zinc-200 hover:bg-white/[0.07]"
                  }`}
                >
                  {opt.label}
                </button>
              )
            })}
          </div>

          <div className="flex items-center gap-1.5 min-w-0">
            {activeProject && projectId !== activeProject.id && (
              <button
                type="button"
                onClick={() => {
                  immediateRef.current = true
                  setProjectId(activeProject.id)
                  inputRef.current?.focus()
                }}
                title={L("Фильтр по текущему проекту", "Filter to active project")}
                className="hidden sm:inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-cyan-500/10 hover:bg-cyan-500/20 border border-cyan-500/25 text-[10px] text-cyan-300 transition cursor-pointer max-w-[140px]"
              >
                <Folder className="w-3 h-3 shrink-0" />
                <span className="truncate">{activeProject.name}</span>
              </button>
            )}
            <select
              value={projectId}
              onChange={(e) => {
                immediateRef.current = true
                setProjectId(e.target.value)
              }}
              aria-label={L("Фильтр по проекту", "Filter by project")}
              className="max-w-[190px] rounded-lg bg-[#090a12] border border-white/[0.1] px-2.5 py-1 text-[11px] text-zinc-200 focus:outline-none focus:border-violet-500/60 cursor-pointer"
            >
              <option value="">{L("Все проекты", "All projects")}</option>
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.id === activeProjectId ? `${p.name} (${L("текущий", "active")})` : p.name}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Results Area */}
        <div ref={listRef} className="flex-1 min-h-0 overflow-y-auto p-2 space-y-1">
          {!query.trim() ? (
            <div className="py-12 px-6 text-center space-y-2.5">
              <div className="mx-auto w-10 h-10 rounded-xl bg-violet-500/12 border border-violet-500/25 flex items-center justify-center text-violet-400">
                <Search className="w-5 h-5" />
              </div>
              <div className="text-xs font-medium text-zinc-200">
                {L("Полнотекстовый поиск по всем сессиям", "Full-text search across all sessions")}
              </div>
              <p className="text-[11px] text-zinc-500 max-w-sm mx-auto leading-relaxed">
                {L(
                  "Введите ключевые слова, имена файлов, ошибки или команды. Несколько слов ищутся вместе в рамках одного сообщения.",
                  "Type keywords, filenames, errors, or commands. Multiple words match together within the same message."
                )}
              </p>
            </div>
          ) : error ? (
            <div className="py-10 px-6 text-center space-y-3">
              <div className="mx-auto w-9 h-9 rounded-xl bg-rose-500/12 border border-rose-500/25 flex items-center justify-center text-rose-400">
                <AlertCircle className="w-4 h-4" />
              </div>
              <div className="space-y-1">
                <div className="text-xs font-medium text-rose-200">
                  {L("Не удалось выполнить поиск", "Search failed")}
                </div>
                <div className="text-[11px] text-zinc-400 max-w-md mx-auto break-words">
                  {error === "__SEARCH_ERROR__"
                    ? L("Ошибка поиска по сессиям", "Failed to search sessions")
                    : error}
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  immediateRef.current = true
                  setRetryTick((n) => n + 1)
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.1] text-[11px] text-zinc-200 transition cursor-pointer"
              >
                <RotateCcw className="w-3 h-3" />
                {L("Повторить", "Retry")}
              </button>
            </div>
          ) : loading && results.length === 0 ? (
            <div className="py-12 px-6 flex flex-col items-center justify-center gap-2.5 text-zinc-400">
              <Loader2 className="w-5 h-5 text-violet-400 animate-spin" />
              <span className="text-xs">
                {L("Поиск по всем сессиям...", "Searching across all sessions...")}
              </span>
            </div>
          ) : hasSearched && results.length === 0 ? (
            <div className="py-12 px-6 text-center space-y-2.5">
              <div className="mx-auto w-10 h-10 rounded-xl bg-white/[0.04] border border-white/[0.08] flex items-center justify-center text-zinc-500">
                <Search className="w-5 h-5" />
              </div>
              <div className="text-xs font-medium text-zinc-300">
                {L("Ничего не найдено", "Nothing found")}
              </div>
              <p className="text-[11px] text-zinc-500">
                {L(
                  `По запросу «${query.trim()}» совпадений нет.`,
                  `No matches found for "${query.trim()}".`
                )}
              </p>
              {hasActiveFilters && (
                <button
                  type="button"
                  onClick={() => {
                    immediateRef.current = true
                    setRole("all")
                    setProjectId("")
                    inputRef.current?.focus()
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-violet-600/20 hover:bg-violet-600/30 border border-violet-500/35 text-[11px] text-violet-200 transition cursor-pointer"
                >
                  <RotateCcw className="w-3 h-3" />
                  {L("Сбросить фильтры", "Reset filters")}
                </button>
              )}
            </div>
          ) : (
            results.map((hit, idx) => {
              const selected = idx === safeIdx
              const ts = formatHitTimestamp(hit.createdAt, locale)
              const hitKey = `${hit.sessionId}:${hit.messageId || "session"}:${hit.seq ?? "none"}:${idx}`
              return (
                <button
                  key={hitKey}
                  type="button"
                  data-search-idx={idx}
                  onMouseEnter={() => setActiveIdx(idx)}
                  onClick={() => handleSelect(hit)}
                  className={`w-full text-left px-3 py-2.5 rounded-xl border transition cursor-pointer flex flex-col gap-1.5 ${
                    selected
                      ? "bg-violet-600/22 border-violet-500/40 shadow-sm shadow-violet-950/40"
                      : "bg-transparent border-transparent hover:bg-white/[0.04]"
                  }`}
                >
                  {/* Hit Header Row */}
                  <div className="flex items-center justify-between gap-2 min-w-0">
                    <div className="flex items-center gap-1.5 min-w-0 flex-1">
                      {renderRoleBadge(hit)}
                      <span
                        className={`text-xs font-medium truncate ${
                          selected ? "text-white" : "text-zinc-200"
                        }`}
                      >
                        {hit.sessionTitle || L("Без названия", "Untitled session")}
                      </span>
                      {hit.projectName && (
                        <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-cyan-500/10 border border-cyan-500/25 text-[10px] text-cyan-300 shrink-0 max-w-[140px]">
                          <Folder className="w-2.5 h-2.5 shrink-0" />
                          <span className="truncate">{hit.projectName}</span>
                        </span>
                      )}
                      {hit.seq !== null && (
                        <span className="text-[10px] font-mono text-zinc-500 shrink-0">
                          #{hit.seq}
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      {ts.short && (
                        <span
                          title={ts.full}
                          className="text-[10px] text-zinc-500 tabular-nums whitespace-nowrap"
                        >
                          {ts.short}
                        </span>
                      )}
                      {selected && (
                        <CornerDownLeft className="w-3 h-3 text-violet-300 shrink-0" />
                      )}
                    </div>
                  </div>

                  {/* Highlighted Snippet */}
                  <div className="text-[11px] leading-relaxed text-zinc-400 line-clamp-2 break-words font-normal">
                    {renderHighlightedSnippet(
                      hit.snippet || hit.sessionTitle,
                      hit.matchStart,
                      hit.matchLength
                    )}
                  </div>
                </button>
              )
            })
          )}
        </div>

        {/* Footer Hints */}
        <div className="px-4 py-2 border-t border-white/[0.07] bg-[#0b0c14] flex items-center justify-between gap-2 text-[10px] text-zinc-500 shrink-0">
          <div className="flex items-center gap-3 flex-wrap">
            <span className="inline-flex items-center gap-1">
              <kbd className="px-1 py-0.5 rounded bg-white/[0.06] border border-white/[0.1] font-mono text-zinc-400">
                ↑↓
              </kbd>
              {L("Навигация", "Navigate")}
            </span>
            <span className="inline-flex items-center gap-1">
              <kbd className="px-1 py-0.5 rounded bg-white/[0.06] border border-white/[0.1] font-mono text-zinc-400">
                ↵
              </kbd>
              {L("Перейти к сообщению", "Jump to match")}
            </span>
            <span className="inline-flex items-center gap-1">
              <kbd className="px-1 py-0.5 rounded bg-white/[0.06] border border-white/[0.1] font-mono text-zinc-400">
                ESC
              </kbd>
              {L("Закрыть", "Close")}
            </span>
          </div>

          {query.trim() && hasSearched && !error && (
            <div className="text-[10px] text-zinc-400 tabular-nums shrink-0">
              {total > results.length
                ? L(
                    `Показано ${results.length} из ${total}`,
                    `Showing ${results.length} of ${total}`
                  )
                : L(`Найдено: ${results.length}`, `${results.length} results`)}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
