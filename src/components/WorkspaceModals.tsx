import { useState } from "react"
import {
  Check,
  Copy,
  Folder,
  FolderOpen,
  FolderPlus,
  HardDrive,
  Loader2,
  Settings2,
  Trash2,
  X,
} from "lucide-react"
import type {
  AgentProject,
  AgentSession,
  EffortLevel,
  PcPermissionMode,
  UnifiedModel,
} from "../types"
import { toast } from "../toast"
import {
  getLocalProjectFolder,
  getLocalSessionFolder,
  hasLocalProjectFolder,
  hasLocalSessionFolder,
} from "../utils/local-folders"
import { useI18n } from "../i18n"

export interface ProjectModalProps {
  project: AgentProject | null // null = create mode
  models: UnifiedModel[]
  onClose: () => void
  onSave: (payload: {
    id?: string
    name: string
    rootPath: string
    /** Folder on THIS PC only (never shared between computers). "" = personal memory. */
    localFolder: string | null
    description: string
    defaultModel: string
    defaultSystemPrompt: string
    defaultPermissionMode: PcPermissionMode | ""
  }) => Promise<void>
  onDelete?: (id: string) => Promise<void>
  serverUrl: string
}

export function ProjectModal({ project, models, onClose, onSave, onDelete, serverUrl }: ProjectModalProps) {
  const { L } = useI18n()
  const [name, setName] = useState(project?.name || "")
  const [rootPath, setRootPath] = useState(
    project && hasLocalProjectFolder(serverUrl, project.id)
      ? getLocalProjectFolder(serverUrl, project.id)
      : project?.rootPath || ""
  )
  const isDesktop = !!window.lessgravityDesktop
  const [description, setDescription] = useState(project?.description || "")
  const [defaultModel, setDefaultModel] = useState(project?.defaultModel || "")
  const [defaultPermissionMode, setDefaultPermissionMode] = useState<PcPermissionMode | "">(
    project?.defaultPermissionMode || ""
  )
  const [defaultSystemPrompt, setDefaultSystemPrompt] = useState(project?.defaultSystemPrompt || "")
  const [saving, setSaving] = useState(false)

  async function handlePickFolder() {
    if (!window.lessgravityDesktop) return
    const picked = await window.lessgravityDesktop.pickFolder(rootPath || undefined)
    if (picked) {
      setRootPath(picked)
      if (!name.trim()) {
        const base = picked.replace(/[\\/]+$/, "").split(/[\\/]/).pop()
        if (base) setName(base)
      }
    }
  }

  async function handleSubmit() {
    if (!name.trim()) {
      toast.error(L("Укажите название проекта", "Enter a project name"))
      return
    }
    setSaving(true)
    try {
      await onSave({
        id: project?.id,
        name: name.trim(),
        rootPath: isDesktop ? rootPath.trim() : project?.rootPath || "",
        localFolder: isDesktop ? rootPath.trim() : null,
        description: description.trim(),
        defaultModel,
        defaultSystemPrompt,
        defaultPermissionMode,
      })
      onClose()
    } catch (err) {
      toast.error(err, L("Не удалось сохранить проект", "Failed to save project"))
    } finally {
      setSaving(false)
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-2.5 sm:p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg max-h-[92dvh] flex flex-col rounded-2xl border border-white/[0.12] bg-[#12131e] shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-4 sm:px-5 py-3.5 sm:py-4 border-b border-white/[0.08] flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <FolderPlus className="w-4 h-4 text-violet-400 shrink-0" />
            <h2 className="text-sm font-semibold text-white truncate">
              {project
                ? `${L("Настройки проекта", "Project settings")}: ${project.name}`
                : L("Новый проект", "New project")}
            </h2>
          </div>
          <button type="button" onClick={onClose} className="text-zinc-400 hover:text-white cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 sm:p-5 flex-1 overflow-y-auto space-y-4 text-xs">
          <label className="block space-y-1">
            <span className="text-[11px] text-zinc-400">{L("Название проекта", "Project name")}</span>
            <input
              autoFocus
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={L("Название проекта", "Project name")}
              className="w-full rounded-xl bg-[#090a10] border border-white/[0.1] px-3 py-2 text-xs text-zinc-100 focus:outline-none focus:border-violet-500/60"
            />
          </label>

          {isDesktop && (
          <div className="space-y-1">
            <span className="text-[11px] text-zinc-400">{L("Папка проекта на этом ПК", "Project folder on this PC")}</span>
            <div className="flex items-center gap-2">
              <input
                value={rootPath}
                onChange={(e) => setRootPath(e.target.value)}
                placeholder={L("Пусто — личная память программы", "Empty — app personal workspace")}
                className="flex-1 rounded-xl bg-[#090a10] border border-white/[0.1] px-3 py-2 text-xs font-mono text-zinc-100 focus:outline-none focus:border-violet-500/60"
              />
              {window.lessgravityDesktop && (
                <button
                  type="button"
                  onClick={handlePickFolder}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.1] text-xs text-zinc-200 cursor-pointer whitespace-nowrap"
                >
                  <FolderOpen className="w-3.5 h-3.5 text-cyan-400" />
                  {L("Выбрать...", "Browse...")}
                </button>
              )}
            </div>
          </div>
          )}

          <label className="block space-y-1">
            <span className="text-[11px] text-zinc-400">{L("Описание", "Description")}</span>
            <input
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder={L("Стек или заметки", "Tech stack or notes")}
              className="w-full rounded-xl bg-[#090a10] border border-white/[0.1] px-3 py-2 text-xs text-zinc-100 focus:outline-none focus:border-violet-500/60"
            />
          </label>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="block space-y-1">
              <span className="text-[11px] text-zinc-400">{L("Модель по умолчанию", "Default model")}</span>
              <select
                value={defaultModel}
                onChange={(e) => setDefaultModel(e.target.value)}
                className="w-full rounded-xl bg-[#090a10] border border-white/[0.1] px-2.5 py-2 text-xs text-zinc-100 focus:outline-none"
              >
                <option value="">{L("По умолчанию (auto)", "Default (auto)")}</option>
                {models.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.displayName}
                  </option>
                ))}
              </select>
            </label>

            <label className="block space-y-1">
              <span className="text-[11px] text-zinc-400">{L("Разрешения ПК по умолчанию", "Default PC permissions")}</span>
              <select
                value={defaultPermissionMode}
                onChange={(e) => setDefaultPermissionMode(e.target.value as PcPermissionMode | "")}
                className="w-full rounded-xl bg-[#090a10] border border-white/[0.1] px-2.5 py-2 text-xs text-zinc-100 focus:outline-none"
              >
                <option value="">{L("Не переопределять", "Do not override")}</option>
                <option value="ask_always">{L("Спрашивать всегда", "Always ask")}</option>
                <option value="ask_smart">{L("Спрашивать", "Ask smart")}</option>
                <option value="full_access">{L("Полный доступ", "Full access")}</option>
              </select>
            </label>
          </div>

          <label className="block space-y-1">
            <span className="text-[11px] text-zinc-400">{L("Системные инструкции", "System instructions")}</span>
            <textarea
              rows={3}
              value={defaultSystemPrompt}
              onChange={(e) => setDefaultSystemPrompt(e.target.value)}
              placeholder={L(
                "Например: пиши код на TypeScript, запускай тесты после изменений...",
                "e.g. Write TypeScript code, run tests after changes..."
              )}
              className="w-full rounded-xl bg-[#090a10] border border-white/[0.1] px-3 py-2 text-xs text-zinc-100 focus:outline-none focus:border-violet-500/60 resize-none"
            />
          </label>
        </div>

        <div className="px-4 sm:px-5 py-3.5 border-t border-white/[0.08] bg-[#0d0e17] flex flex-wrap items-center justify-between gap-2 shrink-0">
          <div>
            {project && onDelete && (
              <button
                type="button"
                onClick={async () => {
                  try {
                    await onDelete(project.id)
                    onClose()
                  } catch (err) {
                    toast.error(err, L("Не удалось удалить проект", "Failed to delete project"))
                  }
                }}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-rose-500/10 hover:bg-rose-500/20 text-xs text-rose-300 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" /> {L("Удалить проект", "Delete project")}
              </button>
            )}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-3 py-2 rounded-xl bg-white/[0.05] hover:bg-white/[0.1] text-xs text-zinc-300 cursor-pointer"
            >
              {L("Отмена", "Cancel")}
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={handleSubmit}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-gradient-to-r from-violet-600 to-indigo-600 hover:from-violet-500 hover:to-indigo-500 disabled:opacity-45 text-xs font-semibold text-white cursor-pointer"
            >
              {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              {project ? L("Сохранить", "Save") : L("Создать проект", "Create project")}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}

export interface SessionSettingsModalProps {
  session: AgentSession
  projects: AgentProject[]
  models: UnifiedModel[]
  tempDirInfo: { path: string; location: "pc_appdata" | "server_appdata" } | null
  onClose: () => void
  onSave: (
    sessionId: string,
    payload: {
      title: string
      projectId: string | null
      workingDir: string
      /** Folder on THIS PC only. "" = personal memory, null = not changed (web). */
      localFolder: string | null
      model: string
      permissionMode: PcPermissionMode
      reasoningEffort: EffortLevel | ""
      systemPrompt: string
    }
  ) => Promise<void>
  onDelete: (sessionId: string) => Promise<void>
  serverUrl: string
}

export function SessionSettingsModal({
  session,
  projects,
  models,
  tempDirInfo,
  onClose,
  onSave,
  onDelete,
  serverUrl,
}: SessionSettingsModalProps) {
  const { L } = useI18n()
  const linkedProject = projects.find((p) => p.id === session.projectId) || null
  const [title, setTitle] = useState(session.title || "")
  const [projectId, setProjectId] = useState<string>(session.projectId || "")
  const legacyWorkingDir =
    (typeof session.metadata?.workingDir === "string" && session.metadata.workingDir) ||
    linkedProject?.rootPath ||
    ""
  const isDesktop = !!window.lessgravityDesktop
  const [workingDir, setWorkingDir] = useState<string>(
    hasLocalSessionFolder(serverUrl, session.id)
      ? getLocalSessionFolder(serverUrl, session.id)
      : session.projectId && hasLocalProjectFolder(serverUrl, session.projectId)
        ? getLocalProjectFolder(serverUrl, session.projectId)
        : legacyWorkingDir
  )
  const [model, setModel] = useState(session.model || "auto")
  const [reasoningEffort, setReasoningEffort] = useState<EffortLevel | "">(
    (session.metadata?.reasoningEffort as EffortLevel | undefined) || ""
  )
  const [permissionMode, setPermissionMode] = useState<PcPermissionMode>(
    (session.metadata?.permissionMode as PcPermissionMode | undefined) || "ask_always"
  )
  const [systemPrompt, setSystemPrompt] = useState(session.systemPrompt || "")
  const [saving, setSaving] = useState(false)
  const [copiedTemp, setCopiedTemp] = useState(false)

  const selectedModelObj = models.find((m) => m.id === model)
  const efforts = selectedModelObj?.availableEfforts || []

  async function handlePickFolder() {
    if (!window.lessgravityDesktop) return
    const picked = await window.lessgravityDesktop.pickFolder(workingDir || undefined)
    if (picked) setWorkingDir(picked)
  }

  async function handleSubmit() {
    setSaving(true)
    try {
      await onSave(session.id, {
        title: title.trim() || session.title,
        projectId: projectId || null,
        workingDir: isDesktop
          ? workingDir.trim()
          : typeof session.metadata?.workingDir === "string"
            ? session.metadata.workingDir
            : "",
        localFolder: isDesktop ? workingDir.trim() : null,
        model,
        permissionMode,
        reasoningEffort,
        systemPrompt,
      })
      onClose()
    } catch (err) {
      toast.error(err, L("Не удалось сохранить настройки сессии", "Failed to save session settings"))
    } finally {
      setSaving(false)
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-2.5 sm:p-4 lg-modal-backdrop"
      onClick={onClose}
    >
      <div
        className="w-full max-w-xl max-h-[92dvh] flex flex-col rounded-2xl border border-white/[0.12] bg-[#12131e] shadow-2xl overflow-hidden lg-modal-panel"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-4 sm:px-5 py-3.5 sm:py-4 border-b border-white/[0.08] flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <Settings2 className="w-4 h-4 text-violet-400 shrink-0" />
            <h2 className="text-sm font-semibold text-white truncate">{L("Настройки сессии", "Session settings")}</h2>
          </div>
          <button type="button" onClick={onClose} className="text-zinc-400 hover:text-white cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 sm:p-5 flex-1 overflow-y-auto space-y-4 text-xs">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="block space-y-1">
              <span className="text-[11px] text-zinc-400">{L("Название сессии", "Session title")}</span>
              <input
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                className="w-full rounded-xl bg-[#090a10] border border-white/[0.1] px-3 py-2 text-xs text-zinc-100 focus:outline-none focus:border-violet-500/60"
              />
            </label>

            <label className="block space-y-1">
              <span className="text-[11px] text-zinc-400">{L("Проект", "Project")}</span>
              <select
                value={projectId}
                onChange={(e) => {
                  const nextId = e.target.value
                  setProjectId(nextId)
                  if (nextId && hasLocalProjectFolder(serverUrl, nextId)) {
                    setWorkingDir(getLocalProjectFolder(serverUrl, nextId))
                  }
                }}
                className="w-full rounded-xl bg-[#090a10] border border-white/[0.1] px-2.5 py-2 text-xs text-zinc-100 focus:outline-none"
              >
                <option value="">{L("Без проекта", "No project")}</option>
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </label>
          </div>

          {isDesktop && (
          <div className="space-y-1">
            <span className="text-[11px] text-zinc-400">{L("Рабочая папка на этом ПК", "Working folder on this PC")}</span>
            <div className="flex items-center gap-2">
              <input
                value={workingDir}
                onChange={(e) => setWorkingDir(e.target.value)}
                placeholder={L("Пусто — личная память программы", "Empty — app personal workspace")}
                className="flex-1 rounded-xl bg-[#090a10] border border-white/[0.1] px-3 py-2 text-xs font-mono text-zinc-100 focus:outline-none focus:border-violet-500/60"
              />
              {window.lessgravityDesktop && (
                <button
                  type="button"
                  onClick={handlePickFolder}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.1] text-xs text-zinc-200 cursor-pointer whitespace-nowrap"
                >
                  <Folder className="w-3.5 h-3.5 text-cyan-400" />
                  {L("Выбрать...", "Browse...")}
                </button>
              )}
            </div>
          </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="block space-y-1">
              <span className="text-[11px] text-zinc-400">{L("Модель", "Model")}</span>
              <select
                value={model}
                onChange={(e) => setModel(e.target.value)}
                className="w-full rounded-xl bg-[#090a10] border border-white/[0.1] px-2.5 py-2 text-xs text-zinc-100 focus:outline-none"
              >
                <option value="auto">auto</option>
                {models.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.displayName}
                  </option>
                ))}
              </select>
            </label>

            <label className="block space-y-1">
              <span className="text-[11px] text-zinc-400">{L("Уровень размышлений (Effort)", "Reasoning effort")}</span>
              <select
                value={reasoningEffort}
                onChange={(e) => setReasoningEffort(e.target.value as EffortLevel | "")}
                className="w-full rounded-xl bg-[#090a10] border border-white/[0.1] px-2.5 py-2 text-xs text-zinc-100 focus:outline-none"
              >
                <option value="">{L("По умолчанию", "Default")}</option>
                {(efforts.length > 0 ? efforts : (["minimal", "low", "medium", "high", "xhigh", "max"] as EffortLevel[])).map(
                  (e) => (
                    <option key={e} value={e}>
                      {e}
                    </option>
                  )
                )}
              </select>
            </label>
          </div>

          <label className="block space-y-1">
            <span className="text-[11px] text-zinc-400">{L("Уровень разрешений ПК", "PC permission level")}</span>
            <select
              value={permissionMode}
              onChange={(e) => setPermissionMode(e.target.value as PcPermissionMode)}
              className="w-full rounded-xl bg-[#090a10] border border-white/[0.1] px-2.5 py-2 text-xs text-zinc-100 focus:outline-none"
            >
              <option value="ask_always">{L("Спрашивать всегда", "Always ask")}</option>
              <option value="ask_smart">{L("Спрашивать (чтение авто)", "Ask smart (auto-read)")}</option>
              <option value="full_access">{L("Полный доступ", "Full access")}</option>
            </select>
          </label>

          <label className="block space-y-1">
            <span className="text-[11px] text-zinc-400">{L("Системный промпт сессии", "Session system prompt")}</span>
            <textarea
              rows={3}
              value={systemPrompt}
              onChange={(e) => setSystemPrompt(e.target.value)}
              placeholder={L(
                "Дополнительные правила и контекст именно для этой сессии...",
                "Extra rules and context specific to this session..."
              )}
              className="w-full rounded-xl bg-[#090a10] border border-white/[0.1] px-3 py-2 text-xs text-zinc-100 focus:outline-none focus:border-violet-500/60 resize-none"
            />
          </label>

          {/* Per-session AppData temp folder */}
          {tempDirInfo && (
            <div className="rounded-xl border border-white/[0.08] bg-[#0b0c12] p-3 space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-medium text-zinc-300 flex items-center gap-1.5">
                  <HardDrive className="w-3.5 h-3.5 text-violet-400" />
                  {L("Временная папка сессии", "Session temporary folder")}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard.writeText(tempDirInfo.path).catch(() => {})
                    setCopiedTemp(true)
                    setTimeout(() => setCopiedTemp(false), 1500)
                  }}
                  className="p-1 rounded-md hover:bg-white/[0.08] text-zinc-400 hover:text-zinc-100 cursor-pointer"
                  title={L("Скопировать путь", "Copy path")}
                >
                  {copiedTemp ? (
                    <Check className="w-3.5 h-3.5 text-emerald-400" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                </button>
              </div>
              <div className="font-mono text-[10px] text-zinc-400 break-all">{tempDirInfo.path}</div>
            </div>
          )}
        </div>

        <div className="px-4 sm:px-5 py-3.5 border-t border-white/[0.08] bg-[#0d0e17] flex flex-wrap items-center justify-between gap-2 shrink-0">
          <button
            type="button"
            onClick={async () => {
              try {
                await onDelete(session.id)
                onClose()
              } catch (err) {
                toast.error(err, L("Не удалось удалить сессию", "Failed to delete session"))
              }
            }}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-rose-500/10 hover:bg-rose-500/20 text-xs text-rose-300 cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5" /> {L("Удалить сессию", "Delete session")}
          </button>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-3 py-2 rounded-xl bg-white/[0.05] hover:bg-white/[0.1] text-xs text-zinc-300 cursor-pointer"
            >
              {L("Отмена", "Cancel")}
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={handleSubmit}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-gradient-to-r from-violet-600 to-indigo-600 hover:from-violet-500 hover:to-indigo-500 disabled:opacity-45 text-xs font-semibold text-white cursor-pointer"
            >
              {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              {L("Сохранить", "Save")}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
