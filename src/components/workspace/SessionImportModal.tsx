import { useEffect, useMemo, useState } from "react"
import {
  Check,
  CheckSquare,
  Download,
  Folder,
  Loader2,
  MessageSquare,
  RefreshCw,
  Search,
  Sparkles,
  Square,
  X,
} from "lucide-react"
import type { EngineApiClient } from "../../api"
import { toast } from "../../toast"
import type { DiscoveredAiAppSummary, DiscoveredExternalSession } from "../../types"

interface SessionImportModalProps {
  open: boolean
  client: EngineApiClient
  onClose: () => void
  onImported: () => void
}

export function SessionImportModal({ open, client, onClose, onImported }: SessionImportModalProps) {
  const [scanning, setScanning] = useState(false)
  const [importing, setImporting] = useState(false)
  const [apps, setApps] = useState<DiscoveredAiAppSummary[]>([])
  const [importedKeys, setImportedKeys] = useState<Set<string>>(new Set())
  const [hideImported, setHideImported] = useState(true)
  const [selectedKeys, setSelectedKeys] = useState<Set<string>>(new Set())
  const [activeAppFilter, setActiveAppFilter] = useState<string>("all")
  const [search, setSearch] = useState("")
  const [lastResult, setLastResult] = useState<{
    importedSessions: number
    skippedDuplicates: number
    createdProjects: number
    importedMessages: number
  } | null>(null)

  const isElectron = Boolean(window.lessgravityDesktop?.importerScanAiApps)

  async function scanPc() {
    if (!window.lessgravityDesktop?.importerScanAiApps) return
    setScanning(true)
    setLastResult(null)
    try {
      const [res, existingRes] = await Promise.all([
        window.lessgravityDesktop.importerScanAiApps(),
        client
          .get<{ sessions: Array<{ metadata?: { importedFrom?: { externalKey?: string } } }> }>("/api/sessions")
          .catch(() => ({ sessions: [] })),
      ])
      const alreadyImported = new Set<string>()
      for (const s of existingRes.sessions || []) {
        const k = s.metadata?.importedFrom?.externalKey
        if (typeof k === "string" && k.trim()) alreadyImported.add(k.trim())
      }
      setImportedKeys(alreadyImported)
      const nextApps = res.apps || []
      setApps(nextApps)
      const selectable = new Set<string>()
      for (const a of nextApps) {
        for (const s of a.sessions) {
          if (!alreadyImported.has(s.externalKey)) selectable.add(s.externalKey)
        }
      }
      setSelectedKeys(selectable)
    } catch (err) {
      toast.error(err, "Не удалось просканировать ИИ-приложения на ПК")
    } finally {
      setScanning(false)
    }
  }

  useEffect(() => {
    if (open && isElectron) {
      scanPc()
    }
  }, [open])

  const appVisibleCounts = useMemo(() => {
    const map = new Map<string, number>()
    let total = 0
    for (const app of apps) {
      const count = hideImported
        ? app.sessions.filter((s) => !importedKeys.has(s.externalKey)).length
        : app.sessions.length
      map.set(app.id, count)
      total += count
    }
    return { map, total }
  }, [apps, hideImported, importedKeys])

  const alreadyImportedCount = useMemo(
    () => apps.reduce((sum, a) => sum + a.sessions.filter((s) => importedKeys.has(s.externalKey)).length, 0),
    [apps, importedKeys]
  )

  const flatSessions = useMemo(() => {
    const out: DiscoveredExternalSession[] = []
    for (const app of apps) {
      if (activeAppFilter !== "all" && app.id !== activeAppFilter) continue
      for (const s of app.sessions) {
        if (hideImported && importedKeys.has(s.externalKey)) continue
        out.push(s)
      }
    }
    const q = search.trim().toLowerCase()
    if (!q) return out
    return out.filter(
      (s) =>
        s.title.toLowerCase().includes(q) ||
        s.projectName.toLowerCase().includes(q) ||
        s.projectRootPath.toLowerCase().includes(q) ||
        s.sourceAppLabel.toLowerCase().includes(q)
    )
  }, [apps, activeAppFilter, search, hideImported, importedKeys])

  const allVisibleSelected =
    flatSessions.length > 0 && flatSessions.every((s) => selectedKeys.has(s.externalKey))

  function toggleOne(key: string) {
    setSelectedKeys((prev) => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }

  function toggleAllVisible() {
    setSelectedKeys((prev) => {
      const next = new Set(prev)
      if (allVisibleSelected) {
        for (const s of flatSessions) next.delete(s.externalKey)
      } else {
        for (const s of flatSessions) next.add(s.externalKey)
      }
      return next
    })
  }

  async function handleImport() {
    if (!window.lessgravityDesktop?.importerReadSessions) return
    const allDiscovered = apps.flatMap((a) => a.sessions)
    const chosen = allDiscovered.filter((s) => selectedKeys.has(s.externalKey))
    if (chosen.length === 0) {
      toast.info("Выберите хотя бы одну сессию для импорта")
      return
    }
    setImporting(true)
    const tid = toast.loading(`Импорт ${chosen.length} сессий...`)
    try {
      // Process in batches of 25 so huge transcripts never exceed payload size
      let importedSessions = 0
      let skippedDuplicates = 0
      let createdProjects = 0
      let importedMessages = 0

      for (let i = 0; i < chosen.length; i += 25) {
        const slice = chosen.slice(i, i + 25)
        const payloads = await window.lessgravityDesktop.importerReadSessions(
          slice.map((s) => ({
            externalKey: s.externalKey,
            sourceApp: s.sourceApp,
            filePath: s.filePath,
            projectRootPath: s.projectRootPath,
            ...(s.sourceWorkspaceDir ? { sourceWorkspaceDir: s.sourceWorkspaceDir } : {}),
          }))
        )
        if (payloads.length === 0) continue
        const res = await client.post<{
          importedSessions: number
          skippedDuplicates: number
          createdProjects: number
          importedMessages: number
        }>("/api/import/sessions", { items: payloads })
        importedSessions += res.importedSessions
        skippedDuplicates += res.skippedDuplicates
        createdProjects += res.createdProjects
        importedMessages += res.importedMessages
      }

      const summary = { importedSessions, skippedDuplicates, createdProjects, importedMessages }
      setLastResult(summary)
      toast.success(
        `Импортировано сессий: ${importedSessions}, проектов: ${createdProjects}`,
        {
          id: tid,
          description:
            skippedDuplicates > 0
              ? `Пропущено дубликатов: ${skippedDuplicates} · Сообщений: ${importedMessages}`
              : `Сообщений перенесено: ${importedMessages}`,
        }
      )
      onImported()
    } catch (err) {
      toast.error(err, { id: tid })
    } finally {
      setImporting(false)
    }
  }

  if (!open) return null

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4 lg-fade-in"
      onClick={onClose}
    >
      <div
        data-lg-no-spotlight="1"
        className="w-full max-w-4xl h-[80vh] rounded-2xl border border-white/[0.1] bg-[#0e1018] shadow-2xl flex flex-col overflow-hidden lg-modal-panel"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-3.5 border-b border-white/[0.07] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-xl bg-violet-500/20 border border-violet-500/35 flex items-center justify-center text-violet-300 shrink-0">
              <Download className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm font-semibold text-white truncate">
                Импорт сессий и проектов с ПК
              </h2>
            </div>
          </div>
          <div className="flex items-center gap-2">
            {isElectron && (
              <button
                type="button"
                onClick={scanPc}
                disabled={scanning || importing}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.08] text-xs text-zinc-200 cursor-pointer disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${scanning ? "animate-spin" : ""}`} />
                <span>Сканировать</span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg text-zinc-400 hover:text-white hover:bg-white/[0.08] cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {!isElectron ? (
          <div className="flex-1 flex flex-col items-center justify-center p-8 text-center gap-3">
            <Sparkles className="w-10 h-10 text-violet-400/70" />
            <div className="text-sm font-semibold text-white">Доступно в Desktop-приложении</div>
            <p className="text-xs text-zinc-400 max-w-md">
              Откройте Desktop-приложение Lessgravity для импорта локальных сессий.
            </p>
          </div>
        ) : (
          <>
            {/* App Filter Pills */}
            <div className="px-5 py-2.5 border-b border-white/[0.06] flex flex-wrap items-center gap-1.5 bg-[#0b0c13]">
              <button
                type="button"
                onClick={() => setActiveAppFilter("all")}
                className={`px-2.5 py-1 rounded-lg text-xs font-medium border transition cursor-pointer ${
                  activeAppFilter === "all"
                    ? "bg-violet-500/20 border-violet-500/45 text-white"
                    : "bg-white/[0.03] border-white/[0.07] text-zinc-400 hover:text-zinc-200"
                }`}
              >
                Все ({appVisibleCounts.total})
              </button>
              {apps.map((app) => {
                const count = appVisibleCounts.map.get(app.id) ?? 0
                return (
                  <button
                    key={app.id}
                    type="button"
                    onClick={() => setActiveAppFilter(app.id)}
                    className={`px-2.5 py-1 rounded-lg text-xs font-medium border transition cursor-pointer inline-flex items-center gap-1.5 ${
                      activeAppFilter === app.id
                        ? "bg-violet-500/20 border-violet-500/45 text-white"
                        : count > 0
                          ? "bg-white/[0.03] border-white/[0.07] text-zinc-300 hover:bg-white/[0.07]"
                          : "bg-white/[0.01] border-white/[0.04] text-zinc-600"
                    }`}
                  >
                    <span>{app.label}</span>
                    <span className="font-mono text-[10px] opacity-80">{count}</span>
                  </button>
                )
              })}
            </div>

            {/* Search + Select All */}
            <div className="px-5 py-2 border-b border-white/[0.06] flex items-center gap-2">
              <div className="relative flex-1">
                <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Фильтр по названию, проекту или пути..."
                  className="w-full rounded-lg bg-[#090a10] border border-white/[0.08] pl-8 pr-3 py-1.5 text-xs text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-violet-500/50"
                />
              </div>
              {alreadyImportedCount > 0 && (
                <button
                  type="button"
                  onClick={() => setHideImported((v) => !v)}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-xs cursor-pointer shrink-0 transition ${
                    hideImported
                      ? "bg-white/[0.08] border-white/[0.16] text-zinc-100"
                      : "bg-white/[0.03] border-white/[0.07] text-zinc-400 hover:text-zinc-200"
                  }`}
                  title="Скрывать или показывать сессии, которые уже перенесены в Lessgravity"
                >
                  <span>Скрывать импортированные ({alreadyImportedCount})</span>
                </button>
              )}
              <button
                type="button"
                onClick={toggleAllVisible}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.08] text-xs text-zinc-300 cursor-pointer shrink-0"
              >
                {allVisibleSelected ? (
                  <CheckSquare className="w-3.5 h-3.5 text-violet-400" />
                ) : (
                  <Square className="w-3.5 h-3.5 text-zinc-500" />
                )}
                <span>{allVisibleSelected ? "Снять все" : "Выбрать все"}</span>
              </button>
            </div>

            {/* Session List */}
            <div className="flex-1 overflow-y-auto p-4 space-y-1.5">
              {scanning ? (
                <div className="h-full flex flex-col items-center justify-center gap-2 text-zinc-400">
                  <Loader2 className="w-6 h-6 animate-spin text-violet-400" />
                  <span className="text-xs">Сканирование установленных ИИ-приложений...</span>
                </div>
              ) : flatSessions.length === 0 ? (
                <div className="h-full flex flex-col items-center justify-center gap-2 text-zinc-500">
                  <MessageSquare className="w-7 h-7 text-zinc-600" />
                  <span className="text-xs">Сессии не найдены для выбранного фильтра.</span>
                </div>
              ) : (
                flatSessions.map((s) => {
                  const checked = selectedKeys.has(s.externalKey)
                  const alreadyImported = importedKeys.has(s.externalKey)
                  return (
                    <div
                      key={s.externalKey}
                      onClick={() => toggleOne(s.externalKey)}
                      className={`p-2.5 rounded-xl border flex items-start gap-3 cursor-pointer transition ${
                        checked
                          ? "bg-violet-500/10 border-violet-500/35"
                          : "bg-[#11131d] border-white/[0.06] hover:border-white/[0.14]"
                      }`}
                    >
                      <div className="pt-0.5 shrink-0">
                        {checked ? (
                          <CheckSquare className="w-4 h-4 text-violet-400" />
                        ) : (
                          <Square className="w-4 h-4 text-zinc-600" />
                        )}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-xs font-medium text-white truncate max-w-[440px]">
                            {s.title}
                          </span>
                          <span className="px-1.5 py-0.5 rounded bg-white/[0.06] text-[10px] text-zinc-300">
                            {s.sourceAppLabel}
                          </span>
                          {alreadyImported && (
                            <span className="px-1.5 py-0.5 rounded bg-emerald-500/15 border border-emerald-500/30 text-[10px] text-emerald-300">
                              Импортировано
                            </span>
                          )}
                          {s.model && (
                            <span className="text-[10px] font-mono text-zinc-500 truncate max-w-[160px]">
                              {s.model}
                            </span>
                          )}
                        </div>
                        <div className="mt-1 flex items-center gap-3 text-[11px] text-zinc-500 flex-wrap">
                          {s.projectRootPath && (
                            <span className="inline-flex items-center gap-1 text-cyan-300/80 truncate max-w-[380px]">
                              <Folder className="w-3 h-3 shrink-0" />
                              <span className="truncate">{s.projectRootPath}</span>
                            </span>
                          )}
                          <span>{s.messageCount} сообщ.</span>
                          <span>{new Date(s.updatedAt).toLocaleDateString()}</span>
                        </div>
                      </div>
                    </div>
                  )
                })
              )}
            </div>

            {/* Footer */}
            <div className="px-5 py-3 border-t border-white/[0.07] bg-[#0b0c13] flex items-center justify-between gap-3">
              <div className="text-xs text-zinc-400">
                {lastResult ? (
                  <span className="inline-flex items-center gap-1.5 text-emerald-300">
                    <Check className="w-3.5 h-3.5" />
                    Перенесено: {lastResult.importedSessions} сессий, {lastResult.createdProjects} проектов
                    {lastResult.skippedDuplicates > 0 ? ` (дубликатов пропущено: ${lastResult.skippedDuplicates})` : ""}
                  </span>
                ) : (
                  <span>
                    Выбрано сессий: <strong className="text-white">{selectedKeys.size}</strong> (дубликаты
                    пропускаются автоматически)
                  </span>
                )}
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-3 py-1.5 rounded-xl bg-white/[0.05] hover:bg-white/[0.1] text-xs text-zinc-300 cursor-pointer"
                >
                  Закрыть
                </button>
                <button
                  type="button"
                  disabled={importing || selectedKeys.size === 0}
                  onClick={handleImport}
                  className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-xl bg-violet-600 hover:bg-violet-500 text-xs font-semibold text-white cursor-pointer disabled:opacity-40"
                >
                  {importing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
                  <span>Импортировать ({selectedKeys.size})</span>
                </button>
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  )
}
