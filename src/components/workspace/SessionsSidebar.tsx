import { useEffect, useMemo, useRef, useState, type DragEvent, type MouseEvent } from "react"
import {
  CheckSquare,
  ChevronRight,
  Cloud,
  Copy as CopyIcon,
  Download,
  FileJson,
  Folder,
  FolderInput,
  FolderOpen,
  FolderPlus,
  GitFork,
  Loader2,
  MinusSquare,
  PanelLeftClose,
  Plus,
  Search,
  Settings2,
  Square,
  Trash2,
  X,
} from "lucide-react"
import type {
  AgentProject,
  AgentSession,
  SessionContentSearchMatch,
  SessionSortMode,
} from "../../types"
import { copyText, openContextMenu, type ContextMenuItem } from "../ContextMenu"
import { BootSplash } from "../BootSplash"
import { useI18n } from "../../i18n"

const SESSIONS_DRAG_MIME = "application/x-lessgravity-session-ids"

interface SessionRowProps {
  session: AgentSession
  active: boolean
  compact?: boolean
  selectionMode: boolean
  selected: boolean
  selectedIds: Set<string>
  projects: AgentProject[]
  searchMatch?: SessionContentSearchMatch
  onRowClick: (id: string, e: MouseEvent<HTMLDivElement>) => void
  onToggleSelect: (id: string, shiftKey?: boolean) => void
  onEnterSelectionMode: (id: string, openMoveMenu?: boolean) => void
  onOpenSettings: (session: AgentSession) => void
  onExportBundle?: (id: string) => void
  onMoveSessions?: (sessionIds: string[], targetProjectId: string | null) => void
  onDelete: (id: string) => void
  onBatchDelete?: (sessionIds: string[]) => void
}

function HighlightedSnippet({
  snippet,
  matchStart,
  matchLength,
}: {
  snippet: string
  matchStart: number
  matchLength: number
}) {
  if (!snippet) return null
  if (matchStart >= 0 && matchLength > 0 && matchStart < snippet.length) {
    const before = snippet.slice(0, matchStart)
    const hit = snippet.slice(matchStart, matchStart + matchLength)
    const after = snippet.slice(matchStart + matchLength)
    return (
      <>
        {before}
        <mark className="bg-violet-500/35 text-violet-100 rounded px-0.5">{hit}</mark>
        {after}
      </>
    )
  }
  return <>{snippet}</>
}

function SessionRow({
  session,
  active,
  compact,
  selectionMode,
  selected,
  selectedIds,
  projects,
  searchMatch,
  onRowClick,
  onToggleSelect,
  onEnterSelectionMode,
  onOpenSettings,
  onExportBundle,
  onMoveSessions,
  onDelete,
  onBatchDelete,
}: SessionRowProps) {
  const { L } = useI18n()
  const iconCls = compact ? "w-3 h-3" : "w-3.5 h-3.5"
  const bulkTargets =
    selected && selectedIds.size > 1 ? Array.from(selectedIds) : [session.id]

  const buildMenuItems = (): ContextMenuItem[] => {
    const items: ContextMenuItem[] = [
      { label: L("Открыть сессию", "Open session"), onSelect: () => onToggleSelect(session.id, false) },
      {
        label: selectionMode
          ? selected
            ? L("Снять выделение", "Deselect")
            : L("Отметить сессию", "Select session")
          : L("Выбрать несколько", "Select multiple"),
        icon: selected ? <Square className={iconCls} /> : <CheckSquare className={iconCls} />,
        onSelect: () => onEnterSelectionMode(session.id),
      },
      {
        label: L("Копировать название", "Copy title"),
        icon: <CopyIcon className={iconCls} />,
        onSelect: () => copyText(session.title, L("Название скопировано", "Title copied")),
      },
      {
        label: L("Копировать ID", "Copy ID"),
        hint: session.id.slice(0, 10),
        onSelect: () => copyText(session.id, L("ID скопирован", "ID copied")),
      },
    ]

    if (onExportBundle) {
      items.push({
        label: L("Экспорт (.lg-session.json)", "Export (.lg-session.json)"),
        icon: <FileJson className={iconCls} />,
        onSelect: () => onExportBundle(session.id),
      })
    }

    if (onMoveSessions) {
      const targetLabelSuffix = bulkTargets.length > 1 ? ` (${bulkTargets.length})` : ""
      if (session.projectId || bulkTargets.length > 1) {
        items.push({
          label: `${L("Переместить", "Move")}${targetLabelSuffix} → ${L("Общие сессии", "General sessions")}`,
          separatorBefore: true,
          icon: <FolderInput className={iconCls} />,
          onSelect: () => onMoveSessions(bulkTargets, null),
        })
      }
      const otherProjects = projects.filter((p) => bulkTargets.length > 1 || p.id !== session.projectId)
      otherProjects.slice(0, 5).forEach((p, idx) => {
        items.push({
          label: `${L("Переместить", "Move")}${targetLabelSuffix} → ${p.name}`,
          separatorBefore: idx === 0 && !session.projectId && bulkTargets.length === 1,
          icon: <Folder className={iconCls} />,
          onSelect: () => onMoveSessions(bulkTargets, p.id),
        })
      })
      if (otherProjects.length > 5) {
        items.push({
          label: `${L("Выбрать проект для перемещения", "Choose project to move to")}${targetLabelSuffix}...`,
          icon: <FolderInput className={iconCls} />,
          onSelect: () => onEnterSelectionMode(session.id, true),
        })
      }
    }

    items.push({
      label: L("Настройки сессии", "Session settings"),
      separatorBefore: true,
      icon: <Settings2 className={iconCls} />,
      onSelect: () => onOpenSettings(session),
    })

    if (bulkTargets.length > 1 && onBatchDelete) {
      items.push({
        label: `${L("Удалить выбранные", "Delete selected")} (${bulkTargets.length})`,
        danger: true,
        icon: <Trash2 className={iconCls} />,
        onSelect: () => onBatchDelete(bulkTargets),
      })
    } else {
      items.push({
        label: L("Удалить сессию", "Delete session"),
        danger: true,
        icon: <Trash2 className={iconCls} />,
        onSelect: () => onDelete(session.id),
      })
    }

    return items
  }

  return (
    <div
      data-active-session={active ? "1" : undefined}
      draggable
      onDragStart={(e) => {
        e.dataTransfer.setData(SESSIONS_DRAG_MIME, JSON.stringify(bulkTargets))
        e.dataTransfer.effectAllowed = "move"
      }}
      onClick={(e) => onRowClick(session.id, e)}
      onContextMenu={(event) =>
        openContextMenu(event, buildMenuItems(), { title: session.title, subtitle: session.model })
      }
      className={`group flex items-center justify-between gap-1.5 ${
        compact ? "px-2.5 py-2" : "px-3 py-2.5"
      } rounded-xl cursor-pointer transition ${
        selected
          ? "bg-white/[0.1] border border-white/[0.24] text-white"
          : active
            ? "bg-white/[0.08] border border-white/[0.18] text-white"
            : "hover:bg-white/[0.04] border border-transparent text-zinc-300"
      }`}
    >
      {selectionMode && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation()
            onToggleSelect(session.id, e.shiftKey)
          }}
          className="p-0.5 text-zinc-300 hover:text-white shrink-0 cursor-pointer"
          title={selected ? L("Снять выделение", "Deselect") : L("Выбрать сессию", "Select session")}
        >
          {selected ? (
            <CheckSquare className="w-3.5 h-3.5 text-white" />
          ) : (
            <Square className="w-3.5 h-3.5 text-zinc-600" />
          )}
        </button>
      )}
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5">
          <span
            className={`w-1.5 h-1.5 rounded-full shrink-0 ${
              session.status === "running"
                ? "bg-cyan-400 animate-pulse"
                : session.status === "awaiting_pc_approval"
                  ? "bg-amber-400 animate-pulse"
                  : session.status === "error"
                    ? "bg-rose-400"
                    : "bg-zinc-600"
            }`}
          />
          <span className="text-xs font-medium truncate">{session.title}</span>
          {session.metadata?.forkedFrom && (
            <span
              className="shrink-0 text-violet-400/80"
              title={L(
                `Ответвление от «${session.metadata.forkedFrom.sessionTitle}»`,
                `Forked from "${session.metadata.forkedFrom.sessionTitle}"`
              )}
            >
              <GitFork className="w-3 h-3" />
            </span>
          )}
        </div>
        <div className="flex items-center justify-between gap-1.5 mt-0.5">
          <div className="text-[10px] font-mono text-zinc-500 truncate">
            {session.model} · {session.status}
          </div>
          {searchMatch && searchMatch.matchCount > 0 && (
            <span
              className="shrink-0 px-1.5 py-0.2 rounded bg-violet-500/20 border border-violet-500/30 text-[9px] font-mono text-violet-200 tabular-nums"
              title={L(
                `Совпадений в чате: ${searchMatch.matchCount}`,
                `Matches in chat: ${searchMatch.matchCount}`
              )}
            >
              {searchMatch.matchCount}
            </span>
          )}
        </div>
        {searchMatch?.snippet && searchMatch.role !== "session" && (
          <div className="mt-1 text-[10px] leading-snug text-zinc-400 line-clamp-2 break-words">
            <HighlightedSnippet
              snippet={searchMatch.snippet}
              matchStart={searchMatch.matchStart}
              matchLength={searchMatch.matchLength}
            />
          </div>
        )}
      </div>
      {!selectionMode && (
        <div className="hidden group-hover:flex group-focus-within:flex items-center gap-0.5 shrink-0">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation()
              onOpenSettings(session)
            }}
            className="p-1 rounded text-zinc-400 hover:text-white transition cursor-pointer"
            title={L("Настройки сессии", "Session settings")}
          >
            <Settings2 className={iconCls} />
          </button>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation()
              onDelete(session.id)
            }}
            className="p-1 rounded text-zinc-500 hover:text-rose-400 transition cursor-pointer"
            title={L("Удалить сессию", "Delete session")}
          >
            <Trash2 className={iconCls} />
          </button>
        </div>
      )}
    </div>
  )
}

interface SessionsSidebarProps {
  width: number
  fullWidth?: boolean
  loading?: boolean
  error?: string | null
  projects: AgentProject[]
  sessions: AgentSession[]
  filteredSessions: AgentSession[]
  activeSessionId: string | null
  collapsedProjects: Record<string, boolean>
  sessionSearch: string
  sessionSort: SessionSortMode
  contentSearchMatches?: Record<string, SessionContentSearchMatch>
  contentSearchLoading?: boolean
  onSessionSearchChange: (val: string) => void
  onSessionSortChange: (val: SessionSortMode) => void
  onSelectSearchMatch?: (sessionId: string, seq: number | null) => void
  onToggleProjectCollapse: (projectId: string) => void
  onOpenProjectModal: (project: AgentProject | null) => void
  onCreateSession: (projectId: string | null) => void
  onSelectSession: (sessionId: string) => void
  onOpenSessionSettings: (session: AgentSession) => void
  onDeleteSession: (sessionId: string) => void
  onBatchDeleteSessions?: (sessionIds: string[]) => Promise<void> | void
  onBatchMoveSessions?: (sessionIds: string[], targetProjectId: string | null) => Promise<void> | void
  onExportSessionBundle?: (sessionId: string) => void
  onOpenImport?: () => void
  onOpenGlobalSearch?: () => void
  onRetry?: () => void
  onClose: () => void
}

export function SessionsSidebar({
  width,
  fullWidth = false,
  loading = false,
  error = null,
  projects,
  sessions,
  filteredSessions,
  activeSessionId,
  collapsedProjects,
  sessionSearch,
  sessionSort,
  contentSearchMatches = {},
  contentSearchLoading = false,
  onSessionSearchChange,
  onSessionSortChange,
  onSelectSearchMatch,
  onToggleProjectCollapse,
  onOpenProjectModal,
  onCreateSession,
  onSelectSession,
  onOpenSessionSettings,
  onDeleteSession,
  onBatchDeleteSessions,
  onBatchMoveSessions,
  onExportSessionBundle,
  onOpenImport,
  onOpenGlobalSearch,
  onRetry,
  onClose,
}: SessionsSidebarProps) {
  const { L } = useI18n()
  const [selectionMode, setSelectionMode] = useState(false)
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set())
  const [lastClickedId, setLastClickedId] = useState<string | null>(null)
  const [moveMenuOpen, setMoveMenuOpen] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [bulkBusy, setBulkBusy] = useState(false)
  const [dragOverTarget, setDragOverTarget] = useState<string | null>(null)

  const listContainerRef = useRef<HTMLDivElement>(null)
  const GENERAL_GROUP_KEY = "__general__"
  const hasActiveSearch = Boolean(sessionSearch.trim())
  const validProjIds = useMemo(() => new Set(projects.map((p) => p.id)), [projects])
  const unassigned = useMemo(
    () => filteredSessions.filter((s) => !s.projectId || !validProjIds.has(s.projectId)),
    [filteredSessions, validProjIds]
  )
  const activeOrRunningProjectIds = useMemo(() => {
    const ids = new Set<string>()
    for (const s of sessions) {
      if (s.id === activeSessionId || s.status === "running") {
        if (s.projectId && validProjIds.has(s.projectId)) {
          ids.add(s.projectId)
        } else {
          ids.add(GENERAL_GROUP_KEY)
        }
      }
    }
    return ids
  }, [sessions, activeSessionId, validProjIds])
  const generalLockedOpen = hasActiveSearch || activeOrRunningProjectIds.has(GENERAL_GROUP_KEY)
  const generalCollapsed = generalLockedOpen ? false : Boolean(collapsedProjects[GENERAL_GROUP_KEY])

  const visibleSessionOrder = useMemo(() => {
    const order: string[] = []
    for (const proj of projects) {
      const projLockedOpen = hasActiveSearch || activeOrRunningProjectIds.has(proj.id)
      const projCollapsed = projLockedOpen ? false : collapsedProjects[proj.id] !== false
      if (projCollapsed) continue
      for (const s of filteredSessions) {
        if (s.projectId === proj.id) order.push(s.id)
      }
    }
    if (!generalCollapsed) {
      for (const s of unassigned) order.push(s.id)
    }
    return order
  }, [projects, collapsedProjects, filteredSessions, unassigned, generalCollapsed, hasActiveSearch, activeOrRunningProjectIds])

  useEffect(() => {
    if (!activeSessionId) return
    const frame = requestAnimationFrame(() => {
      const el = listContainerRef.current?.querySelector<HTMLElement>('[data-active-session="1"]')
      if (el) {
        el.scrollIntoView({ block: "nearest", behavior: "auto" })
      }
    })
    return () => cancelAnimationFrame(frame)
  }, [activeSessionId])

  useEffect(() => {
    const validIds = new Set(sessions.map((s) => s.id))
    setSelectedIds((prev) => {
      let changed = false
      const next = new Set<string>()
      for (const id of prev) {
        if (validIds.has(id)) next.add(id)
        else changed = true
      }
      return changed ? next : prev
    })
  }, [sessions])

  useEffect(() => {
    if (!selectionMode) return
    const onEsc = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setSelectionMode(false)
        setSelectedIds(new Set())
        setMoveMenuOpen(false)
        setConfirmDelete(false)
      }
    }
    window.addEventListener("keydown", onEsc)
    return () => window.removeEventListener("keydown", onEsc)
  }, [selectionMode])

  function clearSelection() {
    setSelectionMode(false)
    setSelectedIds(new Set())
    setLastClickedId(null)
    setMoveMenuOpen(false)
    setConfirmDelete(false)
  }

  function applyToggleId(id: string, shiftKey?: boolean) {
    setConfirmDelete(false)
    if (shiftKey && lastClickedId && visibleSessionOrder.includes(lastClickedId) && visibleSessionOrder.includes(id)) {
      const a = visibleSessionOrder.indexOf(lastClickedId)
      const b = visibleSessionOrder.indexOf(id)
      const [lo, hi] = a <= b ? [a, b] : [b, a]
      setSelectedIds((prev) => {
        const next = new Set(prev)
        for (let i = lo; i <= hi; i++) next.add(visibleSessionOrder[i])
        return next
      })
    } else {
      setSelectedIds((prev) => {
        const next = new Set(prev)
        if (next.has(id)) next.delete(id)
        else next.add(id)
        return next
      })
    }
    setLastClickedId(id)
  }

  function handleRowClick(id: string, e: MouseEvent<HTMLDivElement>) {
    if (e.metaKey || e.ctrlKey || e.shiftKey) {
      e.preventDefault()
      setSelectionMode(true)
      applyToggleId(id, e.shiftKey)
      return
    }
    if (selectionMode) {
      applyToggleId(id, false)
      return
    }
    setLastClickedId(id)
    const match = hasActiveSearch ? contentSearchMatches[id] : undefined
    if (match && match.bestSeq && onSelectSearchMatch) {
      onSelectSearchMatch(id, match.bestSeq)
      return
    }
    onSelectSession(id)
  }

  function handleToggleGroup(groupIds: string[]) {
    if (groupIds.length === 0) return
    setConfirmDelete(false)
    const allSelected = groupIds.every((id) => selectedIds.has(id))
    setSelectedIds((prev) => {
      const next = new Set(prev)
      if (allSelected) {
        for (const id of groupIds) next.delete(id)
      } else {
        for (const id of groupIds) next.add(id)
      }
      return next
    })
  }

  function handleEnterSelectionMode(id: string, openMoveMenu?: boolean) {
    setSelectionMode(true)
    setSelectedIds((prev) => {
      const next = new Set(prev)
      next.add(id)
      return next
    })
    setLastClickedId(id)
    if (openMoveMenu) setMoveMenuOpen(true)
  }

  async function runBatchDelete(ids: string[]) {
    if (ids.length === 0 || !onBatchDeleteSessions) return
    setBulkBusy(true)
    try {
      await onBatchDeleteSessions(ids)
      clearSelection()
    } finally {
      setBulkBusy(false)
    }
  }

  async function runBatchMove(ids: string[], targetProjectId: string | null) {
    if (ids.length === 0 || !onBatchMoveSessions) return
    setBulkBusy(true)
    try {
      await onBatchMoveSessions(ids, targetProjectId)
      setMoveMenuOpen(false)
      setConfirmDelete(false)
    } finally {
      setBulkBusy(false)
    }
  }

  function makeDropHandlers(dropKey: string, targetProjectId: string | null) {
    return {
      onDragOver: (e: DragEvent) => {
        if (!onBatchMoveSessions || !e.dataTransfer.types.includes(SESSIONS_DRAG_MIME)) return
        e.preventDefault()
        e.dataTransfer.dropEffect = "move"
        if (dragOverTarget !== dropKey) setDragOverTarget(dropKey)
      },
      onDragLeave: () => {
        if (dragOverTarget === dropKey) setDragOverTarget(null)
      },
      onDrop: (e: DragEvent) => {
        setDragOverTarget(null)
        if (!onBatchMoveSessions) return
        const raw = e.dataTransfer.getData(SESSIONS_DRAG_MIME)
        if (!raw) return
        e.preventDefault()
        try {
          const ids = JSON.parse(raw) as unknown
          if (Array.isArray(ids)) {
            const clean = ids.map(String).filter(Boolean)
            if (clean.length > 0) {
              runBatchMove(clean, targetProjectId).catch(() => {})
            }
          }
        } catch {
          // ignore invalid drop payload
        }
      },
    }
  }

  const allFilteredSelected =
    filteredSessions.length > 0 && filteredSessions.every((s) => selectedIds.has(s.id))

  return (
    <div
      style={fullWidth ? undefined : { width }}
      className={`${fullWidth ? "w-full h-full" : "shrink-0"} border-r border-white/[0.07] bg-[#0a0b10] flex flex-col min-w-0 lg-panel-left relative z-20 overflow-hidden`}
    >
      <div className="px-3 py-3 border-b border-white/[0.06] flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <Cloud className="w-4 h-4 text-zinc-300 shrink-0" />
          <span className="text-xs font-semibold text-zinc-200 truncate">{L("Проекты и сессии", "Projects & Sessions")}</span>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          {sessions.length > 0 && (
            <button
              type="button"
              onClick={() => {
                if (selectionMode) clearSelection()
                else setSelectionMode(true)
              }}
              className={`p-1.5 rounded-lg border transition cursor-pointer ${
                selectionMode
                  ? "bg-white text-black border-white"
                  : "bg-white/[0.04] hover:bg-white/[0.09] text-zinc-300 border-white/[0.08]"
              }`}
              title={selectionMode ? L("Выйти из режима выбора", "Exit selection mode") : L("Выбрать несколько сессий", "Select multiple sessions")}
            >
              <CheckSquare className="w-3.5 h-3.5" />
            </button>
          )}
          {onOpenGlobalSearch && (
            <button
              type="button"
              onClick={onOpenGlobalSearch}
              className="p-1.5 rounded-lg bg-violet-500/12 hover:bg-violet-500/22 text-violet-300 border border-violet-500/25 transition cursor-pointer"
              title={L("Полнотекстовый поиск по всем сессиям (⌘⇧F)", "Full-text search across all sessions (⌘⇧F)")}
            >
              <Search className="w-3.5 h-3.5" />
            </button>
          )}
          {onOpenImport && (
            <button
              type="button"
              onClick={onOpenImport}
              className="p-1.5 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] text-zinc-200 border border-white/[0.09] transition cursor-pointer"
              title={L("Импорт сессий и проектов", "Import sessions & projects")}
            >
              <Download className="w-3.5 h-3.5" />
            </button>
          )}
          <button
            type="button"
            onClick={() => onOpenProjectModal(null)}
            className="p-1.5 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] text-zinc-200 border border-white/[0.09] transition cursor-pointer"
            title={L("Новый проект", "New project")}
          >
            <FolderPlus className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => onCreateSession(null)}
            className="p-1.5 rounded-lg bg-white/[0.08] hover:bg-white/[0.14] text-white border border-white/[0.12] transition cursor-pointer"
            title={L("Новая общая сессия", "New general session")}
          >
            <Plus className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-zinc-500 hover:text-zinc-200 hover:bg-white/[0.06] transition cursor-pointer"
            title={L("Скрыть панель сессий", "Hide sessions sidebar")}
          >
            <PanelLeftClose className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {(sessions.length > 0 || projects.length > 0) && (
        <div className="px-2 pt-2 pb-1 flex items-center gap-1.5 border-b border-white/[0.05]">
          <div className="relative flex-1 min-w-0">
            {contentSearchLoading ? (
              <Loader2 className="w-3 h-3 text-violet-400 animate-spin absolute left-2 top-1/2 -translate-y-1/2" />
            ) : (
              <Search className="w-3 h-3 text-zinc-500 absolute left-2 top-1/2 -translate-y-1/2" />
            )}
            <input
              value={sessionSearch}
              onChange={(e) => onSessionSearchChange(e.target.value)}
              placeholder={L("Поиск по чатам...", "Search all chats...")}
              className="w-full rounded-lg bg-[#06070b] border border-white/[0.08] pl-6 pr-6 py-1 text-[11px] text-zinc-200 placeholder:text-zinc-500 focus:outline-none focus:border-white/30"
            />
            {sessionSearch && (
              <button
                type="button"
                onClick={() => onSessionSearchChange("")}
                className="p-0.5 rounded text-zinc-500 hover:text-zinc-200 absolute right-1.5 top-1/2 -translate-y-1/2 cursor-pointer"
                title={L("Очистить поиск", "Clear search")}
              >
                <X className="w-3 h-3" />
              </button>
            )}
          </div>
          <select
            value={sessionSort}
            onChange={(e) => onSessionSortChange(e.target.value as SessionSortMode)}
            className="rounded-lg bg-[#06070b] border border-white/[0.08] px-1.5 py-1 text-[10px] text-zinc-400 focus:outline-none cursor-pointer shrink-0"
            title={L("Сортировка чатов", "Sort chats")}
          >
            <option value="updated">{L("Недавние", "Recent")}</option>
            <option value="created">{L("По созданию", "Created")}</option>
            <option value="oldest">{L("Старые", "Oldest")}</option>
            <option value="active">{L("Активные", "Active")}</option>
            <option value="name">{L("А–Я", "A–Z")}</option>
            <option value="name_desc">{L("Я–А", "Z–A")}</option>
            <option value="model">{L("Модель", "Model")}</option>
          </select>
        </div>
      )}

      <div ref={listContainerRef} className="flex-1 overflow-y-auto p-2 space-y-2">
        {loading && projects.length === 0 && sessions.length === 0 ? (
          <BootSplash
            variant="compact"
            title="Lessgravity"
            subtitle={L("Загрузка сессий...", "Loading sessions...")}
          />
        ) : !loading && error && projects.length === 0 && sessions.length === 0 ? (
          <div className="px-3 py-8 text-center text-xs text-zinc-400 space-y-3 lg-view-reveal">
            <div className="text-zinc-300 font-medium">{L("Не удалось загрузить сессии", "Failed to load sessions")}</div>
            <div className="text-[11px] text-zinc-500 break-words">{error}</div>
            {onRetry && (
              <button
                type="button"
                onClick={onRetry}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white/[0.07] hover:bg-white/[0.12] text-zinc-200 border border-white/[0.1] text-[11px] font-medium transition cursor-pointer"
              >
                {L("Повторить", "Retry")}
              </button>
            )}
          </div>
        ) : projects.length === 0 && sessions.length === 0 ? (
          <div className="px-3 py-8 text-center text-xs text-zinc-500 space-y-3">
            <div>{L("Нет сессий", "No sessions")}</div>
            {onOpenImport && (
              <button
                type="button"
                onClick={onOpenImport}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] text-zinc-200 border border-white/[0.12] text-[11px] font-medium transition cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                {L("Импорт сессий", "Import sessions")}
              </button>
            )}
          </div>
        ) : (
          <>
            {projects.map((proj) => {
              const projSessions = filteredSessions.filter((s) => s.projectId === proj.id)
              if (
                sessionSearch.trim() &&
                projSessions.length === 0 &&
                !proj.name.toLowerCase().includes(sessionSearch.trim().toLowerCase())
              ) {
                return null
              }
              const projLockedOpen = hasActiveSearch || activeOrRunningProjectIds.has(proj.id)
              const collapsed = projLockedOpen ? false : collapsedProjects[proj.id] !== false
              const shortPath = proj.rootPath
                ? proj.rootPath.split(/[\\/]/).filter(Boolean).slice(-2).join("/")
                : ""
              const projSessionIds = projSessions.map((s) => s.id)
              const projSelCount = projSessionIds.filter((id) => selectedIds.has(id)).length
              const projAllSel = projSessionIds.length > 0 && projSelCount === projSessionIds.length
              const isDropTarget = dragOverTarget === proj.id

              return (
                <div key={proj.id} className="space-y-1">
                  <div
                    {...makeDropHandlers(proj.id, proj.id)}
                    onClick={() => {
                      if (projLockedOpen) return
                      onToggleProjectCollapse(proj.id)
                    }}
                    className={`group flex items-center justify-between gap-1.5 px-2 py-1.5 rounded-xl border transition ${
                      projLockedOpen ? "cursor-default" : "cursor-pointer"
                    } ${
                      isDropTarget
                        ? "bg-white/[0.12] border-white/[0.45] ring-1 ring-white/30"
                        : "bg-white/[0.03] hover:bg-white/[0.06] border-white/[0.06]"
                    }`}
                    title={
                      activeOrRunningProjectIds.has(proj.id)
                        ? `${proj.rootPath || proj.name} — ${L("папка открыта, пока внутри активная или запущенная сессия", "folder stays open while an active or running session is inside")}`
                        : proj.rootPath || proj.name
                    }
                  >
                    <div className="flex items-center gap-1.5 min-w-0 flex-1">
                      {selectionMode && projSessionIds.length > 0 && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation()
                            handleToggleGroup(projSessionIds)
                          }}
                          className="p-0.5 text-zinc-300 hover:text-white shrink-0 cursor-pointer"
                          title={
                            projAllSel
                              ? L("Снять выбор проекта", "Deselect project sessions")
                              : L("Выбрать все сессии проекта", "Select all project sessions")
                          }
                        >
                          {projAllSel ? (
                            <CheckSquare className="w-3.5 h-3.5 text-white" />
                          ) : projSelCount > 0 ? (
                            <MinusSquare className="w-3.5 h-3.5 text-zinc-300" />
                          ) : (
                            <Square className="w-3.5 h-3.5 text-zinc-600" />
                          )}
                        </button>
                      )}
                      <ChevronRight
                        className={`w-3 h-3 text-zinc-500 shrink-0 transition-transform duration-300 ease-[cubic-bezier(0.16,1,0.3,1)] ${
                          collapsed ? "" : "rotate-90 text-zinc-300"
                        }`}
                      />
                      {collapsed ? (
                        <Folder className="w-3.5 h-3.5 text-zinc-300 shrink-0" />
                      ) : (
                        <FolderOpen className="w-3.5 h-3.5 text-white shrink-0" />
                      )}
                      <div className="min-w-0 flex-1">
                        <div className="text-[11px] font-semibold text-zinc-100 truncate">
                          {proj.name}
                        </div>
                        {shortPath && (
                          <div className="text-[9px] font-mono text-zinc-500 truncate">
                            {shortPath}
                          </div>
                        )}
                      </div>
                    </div>
                    <div
                      className="flex items-center gap-0.5 shrink-0"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <button
                        type="button"
                        onClick={() => onCreateSession(proj.id)}
                        className="p-1 rounded-md text-zinc-400 hover:text-white hover:bg-white/[0.1] transition cursor-pointer"
                        title={L(`Новая сессия в проекте «${proj.name}»`, `New session in "${proj.name}"`)}
                      >
                        <Plus className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() => onOpenProjectModal(proj)}
                        className="p-1 rounded-md text-zinc-500 hover:text-zinc-200 hover:bg-white/[0.08] transition cursor-pointer"
                        title={L(`Настройки проекта «${proj.name}»`, `Settings for "${proj.name}"`)}
                      >
                        <Settings2 className="w-3 h-3" />
                      </button>
                    </div>
                  </div>

                  {!collapsed && (
                    <div className="pl-2.5 space-y-1 border-l border-white/[0.06] ml-3 lg-accordion-reveal">
                      {projSessions.length === 0 ? (
                        <button
                          type="button"
                          onClick={() => onCreateSession(proj.id)}
                          className="w-full text-left px-2.5 py-1.5 rounded-lg text-[10px] text-zinc-500 hover:text-zinc-200 hover:bg-white/[0.03] transition cursor-pointer"
                        >
                          {L("+ Создать первую сессию...", "+ Create first session...")}
                        </button>
                      ) : (
                        projSessions.map((s) => (
                          <SessionRow
                            key={s.id}
                            session={s}
                            active={s.id === activeSessionId}
                            compact
                            selectionMode={selectionMode}
                            selected={selectedIds.has(s.id)}
                            selectedIds={selectedIds}
                            projects={projects}
                            searchMatch={hasActiveSearch ? contentSearchMatches[s.id] : undefined}
                            onRowClick={handleRowClick}
                            onToggleSelect={applyToggleId}
                            onEnterSelectionMode={handleEnterSelectionMode}
                            onOpenSettings={onOpenSessionSettings}
                            onExportBundle={onExportSessionBundle}
                            onMoveSessions={
                              onBatchMoveSessions
                                ? (ids, pid) => {
                                    runBatchMove(ids, pid).catch(() => {})
                                  }
                                : undefined
                            }
                            onDelete={onDeleteSession}
                            onBatchDelete={
                              onBatchDeleteSessions
                                ? (ids) => {
                                    runBatchDelete(ids).catch(() => {})
                                  }
                                : undefined
                            }
                          />
                        ))
                      )}
                    </div>
                  )}
                </div>
              )
            })}

            {/* General (standalone) sessions: first-class collapsible group & permanent drag-and-drop zone (no settings button) */}
            {(() => {
              if (hasActiveSearch && unassigned.length === 0) return null
              const unassignedIds = unassigned.map((s) => s.id)
              const unassignedSelCount = unassignedIds.filter((id) => selectedIds.has(id)).length
              const unassignedAllSel =
                unassignedIds.length > 0 && unassignedSelCount === unassignedIds.length
              const isGeneralDropTarget = dragOverTarget === "unassigned"

              return (
                <div
                  {...makeDropHandlers("unassigned", null)}
                  className="space-y-1"
                >
                  <div
                    onClick={() => {
                      if (generalLockedOpen) return
                      onToggleProjectCollapse(GENERAL_GROUP_KEY)
                    }}
                    className={`group flex items-center justify-between gap-1.5 px-2 py-1.5 rounded-xl border transition ${
                      generalLockedOpen ? "cursor-default" : "cursor-pointer"
                    } ${
                      isGeneralDropTarget
                        ? "bg-white/[0.12] border-white/[0.45] ring-1 ring-white/30"
                        : "bg-white/[0.03] hover:bg-white/[0.06] border-white/[0.06]"
                    }`}
                    title={
                      activeOrRunningProjectIds.has(GENERAL_GROUP_KEY)
                        ? L(
                            "Общие сессии — группа открыта, пока внутри активная или запущенная сессия",
                            "General sessions — stays open while an active or running session is inside"
                          )
                        : L(
                            "Общие сессии (без привязки к проекту — независимые настройки)",
                            "General sessions (not linked to a project — independent settings)"
                          )
                    }
                  >
                    <div className="flex items-center gap-1.5 min-w-0 flex-1">
                      {selectionMode && unassignedIds.length > 0 && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation()
                            handleToggleGroup(unassignedIds)
                          }}
                          className="p-0.5 text-zinc-300 hover:text-white shrink-0 cursor-pointer"
                          title={
                            unassignedAllSel
                              ? L("Снять выбор общих сессий", "Deselect general sessions")
                              : L("Выбрать все общие сессии", "Select all general sessions")
                          }
                        >
                          {unassignedAllSel ? (
                            <CheckSquare className="w-3.5 h-3.5 text-white" />
                          ) : unassignedSelCount > 0 ? (
                            <MinusSquare className="w-3.5 h-3.5 text-zinc-300" />
                          ) : (
                            <Square className="w-3.5 h-3.5 text-zinc-600" />
                          )}
                        </button>
                      )}
                      <ChevronRight
                        className={`w-3 h-3 text-zinc-500 shrink-0 transition-transform duration-300 ease-[cubic-bezier(0.16,1,0.3,1)] ${
                          generalCollapsed ? "" : "rotate-90 text-zinc-300"
                        }`}
                      />
                      <Cloud
                        className={`w-3.5 h-3.5 shrink-0 ${
                          generalCollapsed ? "text-zinc-400" : "text-zinc-200"
                        }`}
                      />
                      <div className="min-w-0 flex-1">
                        <div className="text-[11px] font-semibold text-zinc-100 truncate">
                          {L("Общие сессии", "General sessions")}
                        </div>
                      </div>
                    </div>
                    <div
                      className="flex items-center gap-0.5 shrink-0"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <button
                        type="button"
                        onClick={() => onCreateSession(null)}
                        className="p-1 rounded-md text-zinc-400 hover:text-white hover:bg-white/[0.1] transition cursor-pointer"
                        title={L("Новая общая сессия", "New general session")}
                      >
                        <Plus className="w-3 h-3" />
                      </button>
                    </div>
                  </div>

                  {!generalCollapsed && (
                    <div
                      className={`pl-2.5 space-y-1 border-l ml-3 lg-accordion-reveal ${
                        isGeneralDropTarget ? "border-white/[0.35]" : "border-white/[0.06]"
                      }`}
                    >
                      {unassigned.length === 0 ? (
                        <button
                          type="button"
                          onClick={() => onCreateSession(null)}
                          className={`w-full text-left px-2.5 py-1.5 rounded-lg text-[10px] transition cursor-pointer ${
                            isGeneralDropTarget
                              ? "text-white bg-white/[0.08]"
                              : "text-zinc-500 hover:text-zinc-200 hover:bg-white/[0.03]"
                          }`}
                        >
                          {isGeneralDropTarget
                            ? L("Отпустите, чтобы перенести в Общие сессии", "Drop to move to General sessions")
                            : L("+ Создать первую сессию...", "+ Create first session...")}
                        </button>
                      ) : (
                        unassigned.map((s) => (
                          <SessionRow
                            key={s.id}
                            session={s}
                            active={s.id === activeSessionId}
                            compact
                            selectionMode={selectionMode}
                            selected={selectedIds.has(s.id)}
                            selectedIds={selectedIds}
                            projects={projects}
                            searchMatch={hasActiveSearch ? contentSearchMatches[s.id] : undefined}
                            onRowClick={handleRowClick}
                            onToggleSelect={applyToggleId}
                            onEnterSelectionMode={handleEnterSelectionMode}
                            onOpenSettings={onOpenSessionSettings}
                            onExportBundle={onExportSessionBundle}
                            onMoveSessions={
                              onBatchMoveSessions
                                ? (ids, pid) => {
                                    runBatchMove(ids, pid).catch(() => {})
                                  }
                                : undefined
                            }
                            onDelete={onDeleteSession}
                            onBatchDelete={
                              onBatchDeleteSessions
                                ? (ids) => {
                                    runBatchDelete(ids).catch(() => {})
                                  }
                                : undefined
                            }
                          />
                        ))
                      )}
                    </div>
                  )}
                </div>
              )
            })()}
            {hasActiveSearch && filteredSessions.length === 0 && !contentSearchLoading && (
              <div className="px-3 py-6 text-center text-[11px] text-zinc-500">
                {L("Совпадений в чатах не найдено", "No matching chats found")}
              </div>
            )}
          </>
        )}
      </div>

      {/* Sticky Bulk Action Bar */}
      {(selectionMode || selectedIds.size > 0) && (
        <div className="border-t border-white/[0.1] bg-[#06070b] p-2 space-y-2 relative shrink-0">
          {moveMenuOpen && selectedIds.size > 0 && onBatchMoveSessions && (
            <div className="absolute bottom-full left-2 right-2 mb-1.5 rounded-xl border border-white/[0.14] bg-[#0e1017] shadow-2xl p-1.5 max-h-56 overflow-y-auto z-30 space-y-0.5">
              <div className="px-2 py-1 text-[10px] uppercase tracking-wider text-zinc-500 font-semibold">
                {L(
                  `Переместить ${selectedIds.size} сессий в:`,
                  `Move ${selectedIds.size} ${selectedIds.size === 1 ? "session" : "sessions"} to:`
                )}
              </div>
              <button
                type="button"
                disabled={bulkBusy}
                onClick={() => runBatchMove(Array.from(selectedIds), null)}
                className="w-full text-left px-2 py-1.5 rounded-lg text-xs text-zinc-200 hover:bg-white/[0.08] flex items-center gap-2 cursor-pointer"
              >
                <FolderInput className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
                <span className="truncate">{L("Общие сессии (без проекта)", "General sessions (no project)")}</span>
              </button>
              {projects.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  disabled={bulkBusy}
                  onClick={() => runBatchMove(Array.from(selectedIds), p.id)}
                  className="w-full text-left px-2 py-1.5 rounded-lg text-xs text-zinc-200 hover:bg-white/[0.08] flex items-center gap-2 cursor-pointer"
                >
                  <Folder className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
                  <span className="truncate">{p.name}</span>
                </button>
              ))}
            </div>
          )}

          <div className="flex items-center justify-between gap-2 text-[11px]">
            <span className="text-zinc-300 font-medium">
              {L("Выбрано:", "Selected:")} <strong className="text-white">{selectedIds.size}</strong>
            </span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() =>
                  setSelectedIds(
                    allFilteredSelected ? new Set() : new Set(filteredSessions.map((s) => s.id))
                  )
                }
                className="px-1.5 py-0.5 rounded bg-white/[0.05] hover:bg-white/[0.1] text-zinc-300 cursor-pointer"
              >
                {allFilteredSelected ? L("Сброс", "Reset") : L("Все", "All")}
              </button>
              <button
                type="button"
                onClick={clearSelection}
                className="p-0.5 rounded text-zinc-500 hover:text-white cursor-pointer"
                title={L("Закрыть режим выбора", "Exit selection mode")}
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {selectedIds.size > 0 && (
            <div className="flex items-center gap-1.5">
              {onBatchMoveSessions && (
                <button
                  type="button"
                  disabled={bulkBusy}
                  onClick={() => {
                    setConfirmDelete(false)
                    setMoveMenuOpen((v) => !v)
                  }}
                  className="flex-1 inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-white/[0.07] hover:bg-white/[0.13] border border-white/[0.1] text-xs text-zinc-100 cursor-pointer disabled:opacity-40"
                >
                  <FolderInput className="w-3.5 h-3.5" />
                  <span>{L("Переместить", "Move")}</span>
                </button>
              )}
              {onBatchDeleteSessions && (
                <button
                  type="button"
                  disabled={bulkBusy}
                  onClick={() => {
                    setMoveMenuOpen(false)
                    if (!confirmDelete) {
                      setConfirmDelete(true)
                      return
                    }
                    runBatchDelete(Array.from(selectedIds))
                  }}
                  className={`flex-1 inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-xs cursor-pointer disabled:opacity-40 transition ${
                    confirmDelete
                      ? "bg-rose-600 hover:bg-rose-500 border-rose-500 text-white font-semibold"
                      : "bg-rose-500/15 hover:bg-rose-500/25 border-rose-500/30 text-rose-300"
                  }`}
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>
                    {confirmDelete
                      ? `${L("Подтвердить", "Confirm")} (${selectedIds.size})`
                      : L("Удалить", "Delete")}
                  </span>
                </button>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  )
}
