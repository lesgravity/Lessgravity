import { useEffect, useMemo, useRef, useState } from "react"
import {
  Bot,
  Check,
  CheckSquare,
  Download,
  FileJson,
  FileText,
  Folder,
  ListChecks,
  Loader2,
  MessageSquare,
  RefreshCw,
  Search,
  Square,
  Upload,
  X,
} from "lucide-react"
import type { EngineApiClient } from "../../api"
import { toast } from "../../toast"
import { BootSplash } from "../BootSplash"
import { useI18n } from "../../i18n"
import type {
  DiscoveredAiAppSummary,
  DiscoveredExternalSession,
  ExternalSessionImportItem,
} from "../../types"

interface SessionImportPanelProps {
  client: EngineApiClient
  embedded?: boolean
  onClose?: () => void
  onImported: () => void
}

interface SessionImportModalProps {
  open: boolean
  client: EngineApiClient
  onClose: () => void
  onImported: () => void
}

interface LoadedBundleEntry {
  id: string
  fileName: string
  item: ExternalSessionImportItem
}

const MAX_CHUNK_BYTES = 5.5 * 1024 * 1024
const encoder = new TextEncoder()

function jsonByteLength(val: unknown): number {
  return encoder.encode(JSON.stringify(val)).length
}

function takeFittingSlice<T>(items: T[], remainingBudgetBytes: number): { taken: T[]; rest: T[] } {
  if (items.length === 0) return { taken: [], rest: [] }
  const taken: T[] = []
  let used = 2 // "[]"
  for (let i = 0; i < items.length; i++) {
    const itemBytes = jsonByteLength(items[i]) + (taken.length > 0 ? 1 : 0)
    if (taken.length > 0 && used + itemBytes > remainingBudgetBytes) {
      return { taken, rest: items.slice(i) }
    }
    taken.push(items[i])
    used += itemBytes
    if (used >= remainingBudgetBytes) {
      return { taken, rest: items.slice(i + 1) }
    }
  }
  return { taken, rest: [] }
}

function parseBundleJsonPayload(rawText: string, fileName: string): ExternalSessionImportItem[] {
  const parsed = JSON.parse(rawText) as unknown
  const results: ExternalSessionImportItem[] = []
  const normalizeItem = (cand: unknown, idx: number): ExternalSessionImportItem | null => {
    if (!cand || typeof cand !== "object") return null
    const obj = cand as Record<string, unknown>
    if (!Array.isArray(obj.messages) || obj.messages.length === 0) return null
    const title =
      typeof obj.title === "string" && obj.title.trim()
        ? obj.title.trim()
        : fileName.replace(/\.(?:lg-session\.)?json$/i, "") || `Session ${idx + 1}`
    return {
      ...(obj as unknown as ExternalSessionImportItem),
      externalKey:
        typeof obj.externalKey === "string" && obj.externalKey.trim()
          ? obj.externalKey.trim()
          : `bundle:${fileName}:${idx}:${Date.now()}`,
      sourceApp:
        typeof obj.sourceApp === "string" && obj.sourceApp.trim()
          ? obj.sourceApp.trim()
          : "Lessgravity Bundle",
      title,
      messages: obj.messages as ExternalSessionImportItem["messages"],
    }
  }

  if (Array.isArray(parsed)) {
    parsed.forEach((x, i) => {
      const norm = normalizeItem(x, i)
      if (norm) results.push(norm)
    })
  } else if (parsed && typeof parsed === "object") {
    const obj = parsed as Record<string, unknown>
    if (obj.item) {
      const norm = normalizeItem(obj.item, 0)
      if (norm) results.push(norm)
    } else if (Array.isArray(obj.items)) {
      obj.items.forEach((x, i) => {
        const norm = normalizeItem(x, i)
        if (norm) results.push(norm)
      })
    } else {
      const norm = normalizeItem(obj, 0)
      if (norm) results.push(norm)
    }
  }
  return results
}

export function SessionImportPanel({
  client,
  embedded = false,
  onClose,
  onImported,
}: SessionImportPanelProps) {
  const { L, locale } = useI18n()
  const [scanning, setScanning] = useState(false)
  const [importing, setImporting] = useState(false)
  const [apps, setApps] = useState<DiscoveredAiAppSummary[]>([])
  const [importedKeys, setImportedKeys] = useState<Set<string>>(new Set())
  const [hideImported, setHideImported] = useState(true)
  const [overwriteExisting, setOverwriteExisting] = useState(true)
  const [selectedKeys, setSelectedKeys] = useState<Set<string>>(new Set())
  const [loadedBundles, setLoadedBundles] = useState<LoadedBundleEntry[]>([])
  const [selectedBundleIds, setSelectedBundleIds] = useState<Set<string>>(new Set())
  const [activeAppFilter, setActiveAppFilter] = useState<string>("all")
  const [search, setSearch] = useState("")
  const [progressText, setProgressText] = useState("")
  const [lastResult, setLastResult] = useState<{
    importedSessions: number
    updatedSessions: number
    skippedDuplicates: number
    createdProjects: number
    importedMessages: number
    importedSubagents: number
    importedFiles: number
  } | null>(null)

  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const isElectron = Boolean(window.lessgravityDesktop?.importerScanAiApps)

  async function scanPc() {
    if (!window.lessgravityDesktop?.importerScanAiApps) return
    setScanning(true)
    setLastResult(null)
    try {
      const [res, existingRes] = await Promise.all([
        window.lessgravityDesktop.importerScanAiApps(),
        client
          .get<{ sessions: Array<{ metadata?: { importedFrom?: { externalKey?: string } } }> }>("/api/sessions?limit=2000")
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
      toast.error(err, L("Не удалось просканировать ИИ-приложения на ПК", "Failed to scan AI apps on this PC"))
    } finally {
      setScanning(false)
    }
  }

  useEffect(() => {
    if (isElectron) {
      scanPc()
    }
  }, [isElectron])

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

  const totalSelectedCount = selectedKeys.size + selectedBundleIds.size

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

  async function handleBundleFilesPicked(fileList: FileList | null) {
    if (!fileList || fileList.length === 0) return
    const added: LoadedBundleEntry[] = []
    for (const file of Array.from(fileList)) {
      try {
        const text = await file.text()
        const parsedItems = parseBundleJsonPayload(text, file.name)
        for (let i = 0; i < parsedItems.length; i++) {
          added.push({
            id: `${file.name}_${Date.now()}_${i}_${Math.random().toString(36).slice(2, 6)}`,
            fileName: file.name,
            item: parsedItems[i],
          })
        }
      } catch (err) {
        toast.error(err, L(`Ошибка чтения ${file.name}`, `Failed to read ${file.name}`))
      }
    }
    if (added.length === 0) {
      toast.info(L("В выбранном файле не найдены сессии для импорта", "No importable sessions found in selected file"))
      return
    }
    setLoadedBundles((prev) => [...prev, ...added])
    setSelectedBundleIds((prev) => {
      const next = new Set(prev)
      for (const b of added) next.add(b.id)
      return next
    })
    toast.success(L(`Загружено файлов сессий: ${added.length}`, `Loaded session files: ${added.length}`))
  }

  async function uploadSessionChunked(
    item: ExternalSessionImportItem,
    labelPrefix: string
  ): Promise<{
    importedSessions: number
    updatedSessions: number
    skippedDuplicates: number
    createdProjects: number
    importedMessages: number
    importedSubagents: number
    importedFiles: number
  }> {
    const baseItem: ExternalSessionImportItem = {
      externalKey: item.externalKey,
      sourceApp: item.sourceApp,
      title: item.title,
      ...(item.projectName ? { projectName: item.projectName } : {}),
      ...(item.projectRootPath ? { projectRootPath: item.projectRootPath } : {}),
      ...(item.migratedAppDataDir ? { migratedAppDataDir: item.migratedAppDataDir } : {}),
      ...(item.model ? { model: item.model } : {}),
      ...(item.runtime ? { runtime: item.runtime } : {}),
      ...(item.harnessSessionId ? { harnessSessionId: item.harnessSessionId } : {}),
      ...(item.systemPrompt ? { systemPrompt: item.systemPrompt } : {}),
      ...(item.gitRepoUrl ? { gitRepoUrl: item.gitRepoUrl } : {}),
      ...(item.gitBranch ? { gitBranch: item.gitBranch } : {}),
      ...(item.reasoningEffort ? { reasoningEffort: item.reasoningEffort } : {}),
      ...(item.permissionMode ? { permissionMode: item.permissionMode } : {}),
      plan: item.plan ?? null,
      ...(item.customSubagents ? { customSubagents: item.customSubagents } : {}),
      ...(item.createdAt ? { createdAt: item.createdAt } : {}),
      ...(item.updatedAt ? { updatedAt: item.updatedAt } : {}),
      messages: [],
    }

    const baseBytes = jsonByteLength(baseItem)
    const msgBudget = Math.max(512 * 1024, MAX_CHUNK_BYTES - baseBytes - 4096)
    const firstMsgSlice = takeFittingSlice(item.messages || [], msgBudget)

    let remMessages = firstMsgSlice.rest
    let remSubagents = item.subagents || []
    let remSubMessages = item.subagentMessages || []
    let remFiles = item.importedFiles || []
    let remTempFiles = item.importedTempFiles || []

    const headItem: ExternalSessionImportItem = {
      ...baseItem,
      ...(overwriteExisting && (remSubagents.length > 0 || remSubMessages.length > 0)
        ? { subagents: [], subagentMessages: [] }
        : {}),
      messages: firstMsgSlice.taken,
    }

    // Pack small secondary arrays into the initial request if room remains
    let curUsed = jsonByteLength(headItem)
    if (remMessages.length === 0) {
      if (remSubMessages.length > 0) {
        const s = takeFittingSlice(remSubMessages, Math.max(0, MAX_CHUNK_BYTES - curUsed - 1024))
        if (s.taken.length > 0) {
          headItem.subagentMessages = s.taken
          remSubMessages = s.rest
          curUsed = jsonByteLength(headItem)
        }
      }
      if (remSubagents.length > 0 && curUsed < MAX_CHUNK_BYTES - 16_384) {
        const s = takeFittingSlice(remSubagents, MAX_CHUNK_BYTES - curUsed - 1024)
        if (s.taken.length > 0) {
          headItem.subagents = s.taken
          remSubagents = s.rest
          curUsed = jsonByteLength(headItem)
        }
      }
      if (remFiles.length > 0 && curUsed < MAX_CHUNK_BYTES - 16_384) {
        const s = takeFittingSlice(remFiles, MAX_CHUNK_BYTES - curUsed - 1024)
        if (s.taken.length > 0) {
          headItem.importedFiles = s.taken
          remFiles = s.rest
          curUsed = jsonByteLength(headItem)
        }
      }
      if (remTempFiles.length > 0 && curUsed < MAX_CHUNK_BYTES - 16_384) {
        const s = takeFittingSlice(remTempFiles, MAX_CHUNK_BYTES - curUsed - 1024)
        if (s.taken.length > 0) {
          headItem.importedTempFiles = s.taken
          remTempFiles = s.rest
        }
      }
    }

    setProgressText(`${labelPrefix} (${L("создание...", "creating...")})`)
    const initRes = await client.post<{
      importedSessions: number
      updatedSessions?: number
      skippedDuplicates: number
      createdProjects: number
      importedMessages: number
      importedSubagents?: number
      importedFiles?: number
      sessionIds?: string[]
    }>("/api/import/sessions", {
      items: [headItem],
      overwriteExisting,
    })

    let totalMsgs = initRes.importedMessages || 0
    let totalSubs = initRes.importedSubagents || 0
    let totalFiles = initRes.importedFiles || 0
    const sessionId = initRes.sessionIds?.[0]
    if (!sessionId || (initRes.skippedDuplicates > 0 && !overwriteExisting)) {
      return {
        importedSessions: initRes.importedSessions || 0,
        updatedSessions: initRes.updatedSessions || 0,
        skippedDuplicates: initRes.skippedDuplicates || 0,
        createdProjects: initRes.createdProjects || 0,
        importedMessages: totalMsgs,
        importedSubagents: totalSubs,
        importedFiles: totalFiles,
      }
    }

    let partIdx = 2
    while (
      remMessages.length > 0 ||
      remSubagents.length > 0 ||
      remSubMessages.length > 0 ||
      remFiles.length > 0 ||
      remTempFiles.length > 0
    ) {
      let budget = MAX_CHUNK_BYTES - 1024
      const body: Record<string, unknown> = {}

      if (remMessages.length > 0) {
        const s = takeFittingSlice(remMessages, budget)
        body.messages = s.taken
        remMessages = s.rest
        budget -= jsonByteLength(s.taken)
      }
      if (remSubagents.length > 0 && budget > 32_768) {
        const s = takeFittingSlice(remSubagents, budget)
        if (s.taken.length > 0) {
          body.subagents = s.taken
          remSubagents = s.rest
          budget -= jsonByteLength(s.taken)
        }
      }
      if (remSubMessages.length > 0 && budget > 32_768) {
        const s = takeFittingSlice(remSubMessages, budget)
        if (s.taken.length > 0) {
          body.subagentMessages = s.taken
          remSubMessages = s.rest
          budget -= jsonByteLength(s.taken)
        }
      }
      if (remFiles.length > 0 && budget > 32_768) {
        const s = takeFittingSlice(remFiles, budget)
        if (s.taken.length > 0) {
          body.importedFiles = s.taken
          remFiles = s.rest
          budget -= jsonByteLength(s.taken)
        }
      }
      if (remTempFiles.length > 0 && budget > 32_768) {
        const s = takeFittingSlice(remTempFiles, budget)
        if (s.taken.length > 0) {
          body.importedTempFiles = s.taken
          remTempFiles = s.rest
        }
      }

      if (Object.keys(body).length === 0) break
      setProgressText(`${labelPrefix} (${L("часть", "part")} ${partIdx++})`)
      const appRes = await client.post<{
        appendedMessages: number
        appendedSubagents: number
        appendedFiles?: number
      }>(`/api/import/sessions/${encodeURIComponent(sessionId)}/append`, body)
      totalMsgs += appRes.appendedMessages || 0
      totalSubs += appRes.appendedSubagents || 0
      totalFiles += appRes.appendedFiles || 0
    }

    return {
      importedSessions: initRes.importedSessions || 0,
      updatedSessions: initRes.updatedSessions || 0,
      skippedDuplicates: initRes.skippedDuplicates || 0,
      createdProjects: initRes.createdProjects || 0,
      importedMessages: totalMsgs,
      importedSubagents: totalSubs,
      importedFiles: totalFiles,
    }
  }

  async function handleImport() {
    const allDiscovered = apps.flatMap((a) => a.sessions)
    const chosenPc = isElectron ? allDiscovered.filter((s) => selectedKeys.has(s.externalKey)) : []
    const chosenBundles = loadedBundles.filter((b) => selectedBundleIds.has(b.id))
    const totalCount = chosenPc.length + chosenBundles.length
    if (totalCount === 0) {
      toast.info(L("Выберите хотя бы одну сессию или файл для импорта", "Select at least one session or file to import"))
      return
    }

    setImporting(true)
    setLastResult(null)
    const tid = toast.loading(
      L(
        `Импорт ${totalCount} сессий...`,
        `Importing ${totalCount} ${totalCount === 1 ? "session" : "sessions"}...`
      )
    )
    try {
      let importedSessions = 0
      let updatedSessions = 0
      let skippedDuplicates = 0
      let createdProjects = 0
      let importedMessages = 0
      let importedSubagents = 0
      let importedFiles = 0
      let curIdx = 0
      const succeededKeys = new Set<string>()
      const failedItems: string[] = []

      // Read & stream 1 PC session at a time to eliminate memory spikes and 413 Body Too Large errors
      for (const s of chosenPc) {
        curIdx++
        if (!window.lessgravityDesktop?.importerReadSessions) continue
        try {
          setProgressText(`${L("Чтение", "Reading")} ${curIdx}/${totalCount}: ${s.title}`)
          const payloads = await window.lessgravityDesktop.importerReadSessions([
            {
              externalKey: s.externalKey,
              sourceApp: s.sourceApp,
              filePath: s.filePath,
              projectRootPath: s.projectRootPath,
              full: true,
              ...(s.sourceWorkspaceDir ? { sourceWorkspaceDir: s.sourceWorkspaceDir } : {}),
            },
          ])
          for (const item of payloads) {
            const r = await uploadSessionChunked(
              item,
              `${L("Сессия", "Session")} ${curIdx}/${totalCount}: ${item.title.slice(0, 32)}`
            )
            importedSessions += r.importedSessions
            updatedSessions += r.updatedSessions
            skippedDuplicates += r.skippedDuplicates
            createdProjects += r.createdProjects
            importedMessages += r.importedMessages
            importedSubagents += r.importedSubagents
            importedFiles += r.importedFiles
          }
          succeededKeys.add(s.externalKey)
        } catch (itemErr) {
          const msg = itemErr instanceof Error ? itemErr.message : String(itemErr)
          failedItems.push(`${s.title}: ${msg}`)
        }
      }

      for (const b of chosenBundles) {
        curIdx++
        try {
          const r = await uploadSessionChunked(
            b.item,
            `${L("Файл", "File")} ${curIdx}/${totalCount}: ${b.item.title.slice(0, 32)}`
          )
          importedSessions += r.importedSessions
          updatedSessions += r.updatedSessions
          skippedDuplicates += r.skippedDuplicates
          createdProjects += r.createdProjects
          importedMessages += r.importedMessages
          importedSubagents += r.importedSubagents
          importedFiles += r.importedFiles
        } catch (itemErr) {
          const msg = itemErr instanceof Error ? itemErr.message : String(itemErr)
          failedItems.push(`${b.item.title}: ${msg}`)
        }
      }

      if (succeededKeys.size > 0) {
        setImportedKeys((prev) => {
          const next = new Set(prev)
          for (const k of succeededKeys) next.add(k)
          return next
        })
        setSelectedKeys((prev) => {
          const next = new Set(prev)
          for (const k of succeededKeys) next.delete(k)
          return next
        })
      }

      const summary = {
        importedSessions,
        updatedSessions,
        skippedDuplicates,
        createdProjects,
        importedMessages,
        importedSubagents,
        importedFiles,
      }
      setLastResult(summary)
      setProgressText("")
      if (failedItems.length > 0 && importedSessions + updatedSessions === 0) {
        toast.error(L(`Не удалось импортировать: ${failedItems[0]}`, `Import failed: ${failedItems[0]}`), {
          id: tid,
        })
      } else if (failedItems.length > 0) {
        toast.warning(
          L(
            `Импортировано: ${importedSessions + updatedSessions}, ошибок: ${failedItems.length}`,
            `Imported: ${importedSessions + updatedSessions}, errors: ${failedItems.length}`
          ),
          {
            id: tid,
            description: failedItems.slice(0, 2).join(" · "),
          }
        )
      } else {
        toast.success(
          L(
            `Новых: ${importedSessions}, обновлено: ${updatedSessions}, проектов: ${createdProjects}`,
            `New: ${importedSessions}, updated: ${updatedSessions}, projects: ${createdProjects}`
          ),
          {
            id: tid,
            description: `${L("Сообщений:", "Messages:")} ${importedMessages} · ${L("Файлов:", "Files:")} ${importedFiles} · ${L("Субагентов:", "Subagents:")} ${importedSubagents}${
              skippedDuplicates > 0 ? ` · ${L("Пропущено:", "Skipped:")} ${skippedDuplicates}` : ""
            }`,
          }
        )
      }
      onImported()
    } catch (err) {
      setProgressText("")
      toast.error(err, { id: tid })
    } finally {
      setImporting(false)
    }
  }

  return (
    <div className={embedded ? "flex-1 flex flex-col min-h-0 h-full overflow-hidden bg-[#090a0f]" : "w-full h-full flex flex-col overflow-hidden"}>
      <input
        ref={fileInputRef}
        type="file"
        accept=".json,.lg-session.json"
        multiple
        className="hidden"
        onChange={(e) => {
          handleBundleFilesPicked(e.target.files)
          e.target.value = ""
        }}
      />

      {/* Header */}
      <div
        className={`px-3.5 sm:px-5 ${
          embedded ? "py-2.5" : "py-3"
        } border-b border-white/[0.08] bg-[#06070b] flex flex-wrap items-center justify-between gap-2.5 sm:gap-3 shrink-0`}
      >
        <div className="flex items-center gap-2.5 min-w-0 flex-1">
          <div className="w-7 h-7 rounded-xl bg-white/[0.06] border border-white/[0.12] flex items-center justify-center text-zinc-200 shrink-0">
            <Download className="w-3.5 h-3.5" />
          </div>
          <div className="min-w-0">
            <h2 className="text-xs font-semibold text-white truncate">
              {L("Импорт сессий и проектов", "Import sessions & projects")}
            </h2>
            <p className="text-[11px] text-zinc-500 truncate">
              {L(
                "История, шаги, субагенты, планы, статистика и файлы",
                "History, steps, subagents, plans, stats, and files"
              )}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            disabled={importing}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.1] text-xs text-zinc-200 cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0"
            title={L("Импортировать файл формата .lg-session.json", "Import a .lg-session.json file")}
          >
            <Upload className="w-3.5 h-3.5 shrink-0" />
            <span>{L("Из файла", "From file")}</span>
          </button>
          {isElectron && (
            <button
              type="button"
              onClick={scanPc}
              disabled={scanning || importing}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.1] text-xs text-zinc-200 cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <RefreshCw className={`w-3.5 h-3.5 shrink-0 ${scanning ? "animate-spin" : ""}`} />
              <span>{L("Сканировать", "Scan")}</span>
            </button>
          )}
          {!embedded && onClose && (
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg text-zinc-400 hover:text-white hover:bg-white/[0.08] cursor-pointer shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>
      </div>

        {/* Loaded .lg-session.json Bundles (both Desktop & Web UI) */}
        {loadedBundles.length > 0 && (
          <div className="px-5 py-2.5 border-b border-white/[0.07] bg-white/[0.02] space-y-1.5 max-h-40 overflow-y-auto">
            <div className="text-[10px] font-semibold uppercase tracking-wider text-zinc-400">
              {L("Загруженные файлы (.lg-session.json)", "Loaded files (.lg-session.json)")}
            </div>
            {loadedBundles.map((b) => {
              const checked = selectedBundleIds.has(b.id)
              return (
                <div
                  key={b.id}
                  onClick={() =>
                    setSelectedBundleIds((prev) => {
                      const next = new Set(prev)
                      if (next.has(b.id)) next.delete(b.id)
                      else next.add(b.id)
                      return next
                    })
                  }
                  className={`px-2.5 py-1.5 rounded-lg border flex items-center gap-2.5 cursor-pointer transition ${
                    checked
                      ? "bg-white/[0.08] border-white/[0.2]"
                      : "bg-[#0d0e14] border-white/[0.06] hover:border-white/[0.14]"
                  }`}
                >
                  {checked ? (
                    <CheckSquare className="w-3.5 h-3.5 text-white shrink-0" />
                  ) : (
                    <Square className="w-3.5 h-3.5 text-zinc-600 shrink-0" />
                  )}
                  <FileJson className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
                  <span className="text-xs text-white truncate flex-1">{b.item.title}</span>
                  <span className="text-[10px] text-zinc-400">
                    {b.item.messages.length} {L("сообщ.", b.item.messages.length === 1 ? "msg" : "msgs")}
                  </span>
                  {(b.item.subagents?.length || 0) > 0 && (
                    <span className="text-[10px] text-zinc-400">
                      {b.item.subagents?.length}{" "}
                      {L("субаг.", b.item.subagents?.length === 1 ? "subagent" : "subagents")}
                    </span>
                  )}
                </div>
              )
            })}
          </div>
        )}

        {!isElectron ? (
          <div className="flex-1 flex flex-col items-center justify-center p-8 text-center gap-3">
            <div className="w-12 h-12 rounded-2xl bg-white/[0.05] border border-white/[0.1] flex items-center justify-center text-zinc-300">
              <FileJson className="w-6 h-6" />
            </div>
            <div className="text-sm font-semibold text-white">
              {L("Импорт из файла (.lg-session.json)", "Import from file (.lg-session.json)")}
            </div>
            <p className="text-xs text-zinc-400 max-w-md">
              {L(
                "В Web-режиме вы можете импортировать экспортированные файлы сессий (.lg-session.json). Для автоматического сканирования локальных ИИ-приложений откройте Desktop-версию Lessgravity.",
                "In Web mode you can import exported session files (.lg-session.json). To automatically scan local AI apps, open the Lessgravity Desktop app."
              )}
            </p>
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="mt-1 inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-white text-black hover:bg-zinc-200 text-xs font-semibold cursor-pointer transition"
            >
              <Upload className="w-3.5 h-3.5" />
              <span>{L("Выбрать .lg-session.json", "Choose .lg-session.json")}</span>
            </button>
          </div>
        ) : (
          <>
            {/* App Filter Pills */}
            <div className="px-5 py-2.5 border-b border-white/[0.06] flex flex-wrap items-center gap-1.5 bg-[#07080c]">
              <button
                type="button"
                onClick={() => setActiveAppFilter("all")}
                className={`px-2.5 py-1 rounded-lg text-xs font-medium border transition cursor-pointer ${
                  activeAppFilter === "all"
                    ? "bg-white text-black border-white"
                    : "bg-white/[0.03] border-white/[0.07] text-zinc-400 hover:text-zinc-200"
                }`}
              >
                {L("Все", "All")} ({appVisibleCounts.total})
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
                        ? "bg-white text-black border-white"
                        : count > 0
                          ? "bg-white/[0.03] border-white/[0.08] text-zinc-300 hover:bg-white/[0.07]"
                          : "bg-white/[0.01] border-white/[0.04] text-zinc-600"
                    }`}
                  >
                    <span>{app.label}</span>
                    <span className="font-mono text-[10px] opacity-80">{count}</span>
                  </button>
                )
              })}
            </div>

            {/* Search + Toggles + Select All */}
            <div className="px-5 py-2 border-b border-white/[0.06] flex items-center gap-2 flex-wrap">
              <div className="relative flex-1 min-w-[200px]">
                <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder={L("Фильтр по названию, проекту или пути...", "Filter by title, project, or path...")}
                  className="w-full rounded-lg bg-[#050609] border border-white/[0.09] pl-8 pr-3 py-1.5 text-xs text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-white/30"
                />
              </div>
              <button
                type="button"
                onClick={() => setOverwriteExisting((v) => !v)}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-xs cursor-pointer shrink-0 transition ${
                  overwriteExisting
                    ? "bg-white/[0.1] border-white/[0.22] text-white"
                    : "bg-white/[0.03] border-white/[0.07] text-zinc-400 hover:text-zinc-200"
                }`}
                title={L(
                  "Обновлять ранее импортированные сессии (дозаписывать полную историю, шаги, субагентов и статистику)",
                  "Update previously imported sessions (append full history, steps, subagents, and stats)"
                )}
              >
                {overwriteExisting ? (
                  <CheckSquare className="w-3.5 h-3.5 text-white" />
                ) : (
                  <Square className="w-3.5 h-3.5 text-zinc-500" />
                )}
                <span>{L("Обновлять повторные", "Update existing")}</span>
              </button>
              {alreadyImportedCount > 0 && (
                <button
                  type="button"
                  onClick={() => setHideImported((v) => !v)}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-xs cursor-pointer shrink-0 transition ${
                    hideImported
                      ? "bg-white/[0.08] border-white/[0.16] text-zinc-100"
                      : "bg-white/[0.03] border-white/[0.07] text-zinc-400 hover:text-zinc-200"
                  }`}
                  title={L(
                    "Скрывать или показывать сессии, которые уже перенесены в Lessgravity",
                    "Hide or show sessions already imported into Lessgravity"
                  )}
                >
                  <span>{L("Скрыть импорт.", "Hide imported")} ({alreadyImportedCount})</span>
                </button>
              )}
              <button
                type="button"
                onClick={toggleAllVisible}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.08] text-xs text-zinc-300 cursor-pointer shrink-0"
              >
                {allVisibleSelected ? (
                  <CheckSquare className="w-3.5 h-3.5 text-white" />
                ) : (
                  <Square className="w-3.5 h-3.5 text-zinc-500" />
                )}
                <span>{allVisibleSelected ? L("Снять все", "Deselect all") : L("Выбрать все", "Select all")}</span>
              </button>
            </div>

            {/* Session List */}
            <div className="flex-1 overflow-y-auto p-4 space-y-1.5">
              {scanning ? (
                <BootSplash
                  variant="panel"
                  title={L("Импорт сессий", "Session import")}
                  subtitle={L("Сканирование установленных ИИ-приложений...", "Scanning installed AI apps...")}
                />
              ) : flatSessions.length === 0 ? (
                <div className="h-full flex flex-col items-center justify-center gap-2 text-zinc-500">
                  <MessageSquare className="w-7 h-7 text-zinc-600" />
                  <span className="text-xs">
                    {L("Сессии не найдены для выбранного фильтра.", "No sessions found for the selected filter.")}
                  </span>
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
                          ? "bg-white/[0.07] border-white/[0.24]"
                          : "bg-[#0d0e14] border-white/[0.06] hover:border-white/[0.15]"
                      }`}
                    >
                      <div className="pt-0.5 shrink-0">
                        {checked ? (
                          <CheckSquare className="w-4 h-4 text-white" />
                        ) : (
                          <Square className="w-4 h-4 text-zinc-600" />
                        )}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-xs font-medium text-white truncate max-w-[420px]">
                            {s.title}
                          </span>
                          <span className="px-1.5 py-0.5 rounded bg-white/[0.06] text-[10px] text-zinc-300">
                            {s.sourceAppLabel}
                          </span>
                          {alreadyImported && (
                            <span className="px-1.5 py-0.5 rounded bg-emerald-500/10 border border-emerald-500/25 text-[10px] text-emerald-300">
                              {L("Импортировано", "Imported")}
                            </span>
                          )}
                          {s.runtime && (
                            <span className="px-1.5 py-0.5 rounded bg-white/[0.05] text-[10px] font-mono text-zinc-400">
                              {s.runtime}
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
                            <span className="inline-flex items-center gap-1 text-zinc-300 truncate max-w-[360px]">
                              <Folder className="w-3 h-3 shrink-0 text-zinc-400" />
                              <span className="truncate">{s.projectRootPath}</span>
                            </span>
                          )}
                          <span>
                            {s.messageCount} {L("сообщ.", s.messageCount === 1 ? "msg" : "msgs")}
                          </span>
                          {(s.subagentCount || 0) > 0 && (
                            <span className="inline-flex items-center gap-1 text-zinc-400">
                              <Bot className="w-3 h-3" />
                              {s.subagentCount} {L("субаг.", s.subagentCount === 1 ? "subagent" : "subagents")}
                            </span>
                          )}
                          {s.hasPlan && (
                            <span className="inline-flex items-center gap-1 text-zinc-400">
                              <ListChecks className="w-3 h-3" />
                              {L("План", "Plan")}
                            </span>
                          )}
                          {(s.fileCount || 0) > 0 && (
                            <span className="inline-flex items-center gap-1 text-zinc-400">
                              <FileText className="w-3 h-3" />
                              {s.fileCount} {L("файл.", s.fileCount === 1 ? "file" : "files")}
                            </span>
                          )}
                          <span>{new Date(s.updatedAt).toLocaleDateString(locale)}</span>
                        </div>
                      </div>
                    </div>
                  )
                })
              )}
            </div>
          </>
        )}

        {/* Footer */}
        <div className="px-3.5 sm:px-5 py-3 border-t border-white/[0.07] bg-[#06070b] flex flex-wrap items-center justify-between gap-2.5 sm:gap-3">
          <div className="text-xs text-zinc-400 truncate">
            {importing && progressText ? (
              <span className="inline-flex items-center gap-1.5 text-zinc-200">
                <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                <span className="truncate">{progressText}</span>
              </span>
            ) : lastResult ? (
              <span className="inline-flex items-center gap-1.5 text-emerald-300">
                <Check className="w-3.5 h-3.5 shrink-0" />
                <span>
                  {L(
                    `Новых: ${lastResult.importedSessions}, обновлено: ${lastResult.updatedSessions}, сообщений: ${lastResult.importedMessages}, файлов: ${lastResult.importedFiles}, субагентов: ${lastResult.importedSubagents}`,
                    `New: ${lastResult.importedSessions}, updated: ${lastResult.updatedSessions}, messages: ${lastResult.importedMessages}, files: ${lastResult.importedFiles}, subagents: ${lastResult.importedSubagents}`
                  )}
                </span>
              </span>
            ) : (
              <span>
                {L("Выбрано:", "Selected:")} <strong className="text-white">{totalSelectedCount}</strong>
                {overwriteExisting
                  ? L(" (с дозаписью шагов и субагентов)", " (updating steps & subagents)")
                  : L(" (дубликаты пропускаются)", " (skipping duplicates)")}
              </span>
            )}
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {!embedded && onClose && (
              <button
                type="button"
                onClick={onClose}
                className="px-3 py-1.5 rounded-xl bg-white/[0.05] hover:bg-white/[0.1] text-xs text-zinc-300 cursor-pointer"
              >
                {L("Закрыть", "Close")}
              </button>
            )}
            <button
              type="button"
              disabled={importing || totalSelectedCount === 0}
              onClick={handleImport}
              className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-xl bg-white hover:bg-zinc-200 text-xs font-semibold text-black cursor-pointer disabled:opacity-40 transition"
            >
              {importing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
              <span>{L("Импортировать", "Import")} ({totalSelectedCount})</span>
            </button>
          </div>
        </div>
    </div>
  )
}

export function SessionImportModal({ open, client, onClose, onImported }: SessionImportModalProps) {
  if (!open) return null
  return (
    <div
      className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-0 sm:p-4 lg-fade-in"
      onClick={onClose}
    >
      <div
        data-lg-no-spotlight="1"
        className="w-full max-w-4xl h-[100dvh] sm:h-[82dvh] rounded-none sm:rounded-2xl border-0 sm:border border-white/[0.1] bg-[#090a0f] shadow-2xl flex flex-col overflow-hidden lg-modal-panel lg-safe-top lg-safe-bottom"
        onClick={(e) => e.stopPropagation()}
      >
        <SessionImportPanel client={client} onClose={onClose} onImported={onImported} />
      </div>
    </div>
  )
}
