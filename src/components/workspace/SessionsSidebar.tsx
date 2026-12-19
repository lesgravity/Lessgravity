import {
  ChevronRight,
  Cloud,
  Copy as CopyIcon,
  Download,
  Folder,
  FolderOpen,
  FolderPlus,
  PanelLeftClose,
  Plus,
  Search,
  Settings2,
  Trash2,
} from "lucide-react"
import type { AgentProject, AgentSession } from "../../types"
import { copyText, openContextMenu } from "../ContextMenu"

interface SessionRowProps {
  session: AgentSession
  active: boolean
  compact?: boolean
  onSelect: (id: string) => void
  onOpenSettings: (session: AgentSession) => void
  onDelete: (id: string) => void
}

function SessionRow({
  session,
  active,
  compact,
  onSelect,
  onOpenSettings,
  onDelete,
}: SessionRowProps) {
  const iconCls = compact ? "w-3 h-3" : "w-3.5 h-3.5"
  return (
    <div
      onClick={() => onSelect(session.id)}
      onContextMenu={(event) =>
        openContextMenu(
          event,
          [
            { label: "Открыть сессию", onSelect: () => onSelect(session.id) },
            {
              label: "Копировать название",
              icon: <CopyIcon className={iconCls} />,
              onSelect: () => copyText(session.title, "Название скопировано"),
            },
            {
              label: "Копировать ID",
              hint: session.id.slice(0, 10),
              onSelect: () => copyText(session.id, "ID скопирован"),
            },
            {
              label: "Настройки сессии",
              separatorBefore: true,
              icon: <Settings2 className={iconCls} />,
              onSelect: () => onOpenSettings(session),
            },
            {
              label: "Удалить сессию",
              danger: true,
              icon: <Trash2 className={iconCls} />,
              onSelect: () => onDelete(session.id),
            },
          ],
          { title: session.title, subtitle: session.model }
        )
      }
      className={`group flex items-center justify-between gap-1.5 ${
        compact ? "px-2.5 py-2" : "px-3 py-2.5"
      } rounded-xl cursor-pointer transition ${
        active
          ? "bg-violet-600/20 border border-violet-500/35 text-white"
          : "hover:bg-white/[0.04] border border-transparent text-zinc-300"
      }`}
    >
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
        </div>
        <div className="text-[10px] font-mono text-zinc-500 truncate mt-0.5">
          {session.model} · {session.status}
        </div>
      </div>
      <div className="hidden group-hover:flex group-focus-within:flex items-center gap-0.5 shrink-0">
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation()
            onOpenSettings(session)
          }}
          className="p-1 rounded text-zinc-400 hover:text-white transition cursor-pointer"
          title="Настройки сессии"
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
          title="Удалить сессию"
        >
          <Trash2 className={iconCls} />
        </button>
      </div>
    </div>
  )
}

interface SessionsSidebarProps {
  width: number
  loading?: boolean
  error?: string | null
  projects: AgentProject[]
  sessions: AgentSession[]
  filteredSessions: AgentSession[]
  activeSessionId: string | null
  collapsedProjects: Record<string, boolean>
  sessionSearch: string
  sessionSort: "updated" | "name" | "active"
  onSessionSearchChange: (val: string) => void
  onSessionSortChange: (val: "updated" | "name" | "active") => void
  onToggleProjectCollapse: (projectId: string) => void
  onOpenProjectModal: (project: AgentProject | null) => void
  onCreateSession: (projectId: string | null) => void
  onSelectSession: (sessionId: string) => void
  onOpenSessionSettings: (session: AgentSession) => void
  onDeleteSession: (sessionId: string) => void
  onOpenImport?: () => void
  onRetry?: () => void
  onClose: () => void
}

export function SessionsSidebar({
  width,
  loading = false,
  error = null,
  projects,
  sessions,
  filteredSessions,
  activeSessionId,
  collapsedProjects,
  sessionSearch,
  sessionSort,
  onSessionSearchChange,
  onSessionSortChange,
  onToggleProjectCollapse,
  onOpenProjectModal,
  onCreateSession,
  onSelectSession,
  onOpenSessionSettings,
  onDeleteSession,
  onOpenImport,
  onRetry,
  onClose,
}: SessionsSidebarProps) {
  const validProjIds = new Set(projects.map((p) => p.id))
  const unassigned = filteredSessions.filter((s) => !s.projectId || !validProjIds.has(s.projectId))

  return (
    <div
      style={{ width }}
      className="shrink-0 border-r border-white/[0.07] bg-[#0c0d14] flex flex-col min-w-0 lg-panel-left"
    >
      <div className="px-3 py-3 border-b border-white/[0.06] flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <Cloud className="w-4 h-4 text-violet-400 shrink-0" />
          <span className="text-xs font-semibold text-zinc-200 truncate">Проекты и сессии</span>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          {onOpenImport && (
            <button
              type="button"
              onClick={onOpenImport}
              className="p-1.5 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-300 border border-emerald-500/30 transition cursor-pointer"
              title="Импорт сессий и проектов из ИИ-приложений на ПК"
            >
              <Download className="w-3.5 h-3.5" />
            </button>
          )}
          <button
            type="button"
            onClick={() => onOpenProjectModal(null)}
            className="p-1.5 rounded-lg bg-cyan-500/15 hover:bg-cyan-500/25 text-cyan-300 border border-cyan-500/30 transition cursor-pointer"
            title="Новый проект"
          >
            <FolderPlus className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => onCreateSession(null)}
            className="p-1.5 rounded-lg bg-violet-600/20 hover:bg-violet-600/35 text-violet-300 border border-violet-500/30 transition cursor-pointer"
            title="Новая общая сессия"
          >
            <Plus className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-zinc-500 hover:text-zinc-200 hover:bg-white/[0.06] transition cursor-pointer"
            title="Скрыть панель сессий"
          >
            <PanelLeftClose className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {(sessions.length > 0 || projects.length > 0) && (
        <div className="px-2 pt-2 pb-1 flex items-center gap-1.5 border-b border-white/[0.05]">
          <div className="relative flex-1 min-w-0">
            <Search className="w-3 h-3 text-zinc-500 absolute left-2 top-1/2 -translate-y-1/2" />
            <input
              value={sessionSearch}
              onChange={(e) => onSessionSearchChange(e.target.value)}
              placeholder="Фильтр..."
              className="w-full rounded-lg bg-[#090a10] border border-white/[0.08] pl-6 pr-2 py-1 text-[11px] text-zinc-200 placeholder:text-zinc-500 focus:outline-none focus:border-violet-500/50"
            />
          </div>
          <select
            value={sessionSort}
            onChange={(e) => onSessionSortChange(e.target.value as "updated" | "name" | "active")}
            className="rounded-lg bg-[#090a10] border border-white/[0.08] px-1.5 py-1 text-[10px] text-zinc-400 focus:outline-none cursor-pointer shrink-0"
            title="Сортировка сессий"
          >
            <option value="updated">Новые</option>
            <option value="active">Активные</option>
            <option value="name">А–Я</option>
          </select>
        </div>
      )}

      <div className="flex-1 overflow-y-auto p-2 space-y-2">
        {loading && projects.length === 0 && sessions.length === 0 ? (
          <div className="space-y-2.5 p-1 lg-view-reveal">
            <div className="flex items-center gap-1.5 pb-1">
              <div className="h-7 flex-1 rounded-lg lg-skeleton" />
              <div className="h-7 w-16 rounded-lg lg-skeleton" />
            </div>
            <div className="space-y-1.5">
              {[0, 1].map((idx) => (
                <div
                  key={`sk_proj_${idx}`}
                  className="rounded-xl border border-white/[0.05] bg-[#101118]/80 px-2.5 py-2 space-y-1.5"
                >
                  <div className="h-3 w-28 rounded lg-skeleton" />
                  <div className="h-2 w-20 rounded lg-skeleton" />
                </div>
              ))}
            </div>
            <div className="pt-1 space-y-1.5">
              <div className="h-2.5 w-20 rounded lg-skeleton mx-1" />
              {[0, 1, 2, 3].map((idx) => (
                <div
                  key={`sk_sess_${idx}`}
                  className="rounded-xl border border-white/[0.04] bg-[#0e0f15] px-3 py-2.5 space-y-1.5"
                >
                  <div className="h-3 w-36 rounded lg-skeleton" />
                  <div className="h-2.5 w-24 rounded lg-skeleton" />
                </div>
              ))}
            </div>
          </div>
        ) : !loading && error && projects.length === 0 && sessions.length === 0 ? (
          <div className="px-3 py-8 text-center text-xs text-zinc-400 space-y-3 lg-view-reveal">
            <div className="text-zinc-300 font-medium">Не удалось загрузить сессии</div>
            <div className="text-[11px] text-zinc-500 break-words">{error}</div>
            {onRetry && (
              <button
                type="button"
                onClick={onRetry}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white/[0.07] hover:bg-white/[0.12] text-zinc-200 border border-white/[0.1] text-[11px] font-medium transition cursor-pointer"
              >
                Повторить
              </button>
            )}
          </div>
        ) : projects.length === 0 && sessions.length === 0 ? (
          <div className="px-3 py-8 text-center text-xs text-zinc-500 space-y-3">
            <div>Нет сессий</div>
            {onOpenImport && (
              <button
                type="button"
                onClick={onOpenImport}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-300 border border-emerald-500/30 text-[11px] font-medium transition cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                Импорт с ПК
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
              // Projects are collapsed by default (undefined = collapsed); only an explicit false expands.
              const collapsed = collapsedProjects[proj.id] !== false
              const shortPath = proj.rootPath
                ? proj.rootPath.split(/[\\/]/).filter(Boolean).slice(-2).join("/")
                : ""
              return (
                <div key={proj.id} className="space-y-1">
                  <div
                    onClick={() => onToggleProjectCollapse(proj.id)}
                    className="group flex items-center justify-between gap-1.5 px-2 py-1.5 rounded-xl bg-white/[0.03] hover:bg-white/[0.06] border border-white/[0.06] cursor-pointer transition"
                    title={proj.rootPath || proj.name}
                  >
                    <div className="flex items-center gap-1.5 min-w-0 flex-1">
                      <ChevronRight
                        className={`w-3 h-3 text-zinc-500 shrink-0 transition-transform duration-300 ease-[cubic-bezier(0.16,1,0.3,1)] ${
                          collapsed ? "" : "rotate-90 text-zinc-300"
                        }`}
                      />
                      {collapsed ? (
                        <Folder className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
                      ) : (
                        <FolderOpen className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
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
                        className="p-1 rounded-md text-zinc-400 hover:text-violet-300 hover:bg-violet-500/15 transition cursor-pointer"
                        title={`Новая сессия в проекте «${proj.name}»`}
                      >
                        <Plus className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() => onOpenProjectModal(proj)}
                        className="p-1 rounded-md text-zinc-500 hover:text-zinc-200 hover:bg-white/[0.08] transition cursor-pointer"
                        title={`Настройки проекта «${proj.name}»`}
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
                          className="w-full text-left px-2.5 py-1.5 rounded-lg text-[10px] text-zinc-500 hover:text-violet-300 hover:bg-white/[0.03] transition cursor-pointer"
                        >
                          + Создать первую сессию...
                        </button>
                      ) : (
                        projSessions.map((s) => (
                          <SessionRow
                            key={s.id}
                            session={s}
                            active={s.id === activeSessionId}
                            compact
                            onSelect={onSelectSession}
                            onOpenSettings={onOpenSessionSettings}
                            onDelete={onDeleteSession}
                          />
                        ))
                      )}
                    </div>
                  )}
                </div>
              )
            })}

            {unassigned.length > 0 && (
              <div className="space-y-1">
                {projects.length > 0 && (
                  <div className="px-2 pt-1 text-[10px] uppercase tracking-wider text-zinc-500 font-semibold">
                    Общие сессии
                  </div>
                )}
                {unassigned.map((s) => (
                  <SessionRow
                    key={s.id}
                    session={s}
                    active={s.id === activeSessionId}
                    onSelect={onSelectSession}
                    onOpenSettings={onOpenSessionSettings}
                    onDelete={onDeleteSession}
                  />
                ))}
              </div>
            )}
          </>
        )}
      </div>
    </div>
  )
}
