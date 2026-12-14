import { useEffect, useMemo, useState } from "react"
import {
  ArrowUpCircle,
  Box,
  Check,
  ChevronDown,
  ChevronRight,
  Cpu,
  Download,
  ExternalLink,
  FolderOpen,
  Github,
  Globe,
  Laptop,
  Layers,
  Loader2,
  Monitor,
  Plus,
  Puzzle,
  RefreshCw,
  Search,
  Server,
  Settings,
  Sparkles,
  Star,
  Trash2,
  User,
  X,
} from "lucide-react"
import type { EngineApiClient } from "../api"
import { toast } from "../toast"
import type {
  ExternalHarnessId,
  GitHubRepoSearchItem,
  HarnessNativePlugin,
  HarnessProtocol,
  HarnessRecord,
  InstalledPlugin,
  PluginInstallScope,
  PluginRuntimeTarget,
} from "../types"
import { openExternalUrl } from "../utils/format"

interface PluginsViewProps {
  client: EngineApiClient
  isAdmin: boolean
  onOpenPluginSettings?: (pluginId: string) => void
}

const RUNTIME_BADGE: Record<PluginRuntimeTarget, { label: string; cls: string }> = {
  sandbox: { label: "Vanilla", cls: "bg-indigo-500/15 text-indigo-200 border-indigo-500/30" },
  server: { label: "Server 24/7", cls: "bg-emerald-500/15 text-emerald-200 border-emerald-500/30" },
  desktop: { label: "Desktop", cls: "bg-cyan-500/15 text-cyan-200 border-cyan-500/30" },
  "cross-platform": { label: "Server + Desktop", cls: "bg-amber-500/15 text-amber-200 border-amber-500/30" },
}

const PROTOCOL_BADGE: Record<HarnessProtocol, { label: string; cls: string }> = {
  native: { label: "Native", cls: "bg-indigo-500/15 text-indigo-200 border-indigo-500/30" },
  anthropic: { label: "Anthropic /v1/messages", cls: "bg-orange-500/15 text-orange-200 border-orange-500/30" },
  "openai-responses": { label: "OpenAI /v1/responses", cls: "bg-emerald-500/15 text-emerald-200 border-emerald-500/30" },
  "openai-chat": { label: "OpenAI /v1/chat", cls: "bg-sky-500/15 text-sky-200 border-sky-500/30" },
  gemini: { label: "Gemini /v1beta", cls: "bg-violet-500/15 text-violet-200 border-violet-500/30" },
}

function RepoIcon({
  iconUrl,
  name,
  size = "md",
  fallbackKind = "plugin",
}: {
  iconUrl?: string | null
  name: string
  size?: "sm" | "md" | "lg"
  fallbackKind?: "plugin" | "harness" | "vanilla"
}) {
  const [failed, setFailed] = useState(false)
  const dims =
    size === "lg"
      ? "w-10 h-10 rounded-xl text-sm"
      : size === "sm"
        ? "w-7 h-7 rounded-lg text-[11px]"
        : "w-9 h-9 rounded-xl text-xs"

  useEffect(() => {
    setFailed(false)
  }, [iconUrl])

  if (iconUrl && !failed) {
    return (
      <img
        src={iconUrl}
        alt={name}
        onError={() => setFailed(true)}
        className={`${dims} shrink-0 object-cover border border-white/[0.12] bg-white/[0.04]`}
      />
    )
  }

  const initials = (name || "LG")
    .split(/[\s\-_/]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((s) => s[0]?.toUpperCase() || "")
    .join("") || "LG"

  const grad =
    fallbackKind === "vanilla"
      ? "from-indigo-500/30 via-violet-500/25 to-cyan-500/25 border-indigo-400/35 text-indigo-100"
      : fallbackKind === "harness"
        ? "from-emerald-500/25 via-teal-500/20 to-sky-500/25 border-emerald-400/30 text-emerald-100"
        : "from-violet-500/25 via-fuchsia-500/20 to-indigo-500/25 border-violet-400/30 text-violet-100"

  return (
    <div
      className={`${dims} shrink-0 bg-gradient-to-br ${grad} border flex items-center justify-center font-bold tracking-tight select-none`}
    >
      {fallbackKind === "vanilla" ? <Layers className="w-4 h-4 text-indigo-200" /> : initials}
    </div>
  )
}

export function PluginsView({ client, isAdmin, onOpenPluginSettings }: PluginsViewProps) {
  const isElectron = Boolean(window.lessgravityDesktop)

  const [plugins, setPlugins] = useState<InstalledPlugin[]>([])
  const [harnesses, setHarnesses] = useState<HarnessRecord[]>([])
  const [loading, setLoading] = useState(true)
  const [searchQuery, setSearchQuery] = useState("")

  // Container expand/collapse state
  const [vanillaExpanded, setVanillaExpanded] = useState(true)
  const [expandedHarnesses, setExpandedHarnesses] = useState<Record<string, boolean>>({})

  // Native Lessgravity plugin installer drawer
  const [showVanillaInstall, setShowVanillaInstall] = useState(false)
  const [vanillaRepoUrl, setVanillaRepoUrl] = useState("")
  const [vanillaScope, setVanillaScope] = useState<PluginInstallScope>(isAdmin ? "global" : "user")
  const [installingVanilla, setInstallingVanilla] = useState(false)
  const [vanillaGhQuery, setVanillaGhQuery] = useState("")
  const [vanillaGhResults, setVanillaGhResults] = useState<GitHubRepoSearchItem[]>([])
  const [vanillaGhLoading, setVanillaGhLoading] = useState(false)
  const [installingVanillaRepo, setInstallingVanillaRepo] = useState<string | null>(null)

  // Per-harness native plugin installer drawer (`harnessId` or null)
  const [pluginDrawerHarnessId, setPluginDrawerHarnessId] = useState<ExternalHarnessId | null>(null)
  const [harnessRepoUrl, setHarnessRepoUrl] = useState("")
  const [installingHarnessPluginUrl, setInstallingHarnessPluginUrl] = useState<string | null>(null)
  const [harnessGhQuery, setHarnessGhQuery] = useState("")
  const [harnessGhResults, setHarnessGhResults] = useState<GitHubRepoSearchItem[]>([])
  const [harnessGhLoading, setHarnessGhLoading] = useState(false)

  // Busy flags
  const [checkingUpdates, setCheckingUpdates] = useState(false)
  const [updatingAll, setUpdatingAll] = useState(false)
  const [busyPluginId, setBusyPluginId] = useState<string | null>(null)
  const [busyHarnessId, setBusyHarnessId] = useState<string | null>(null)
  const [busyHarnessPluginId, setBusyHarnessPluginId] = useState<string | null>(null)

  async function refreshAll(silent = false) {
    if (!silent) setLoading(true)
    try {
      const [plgRes, harRes] = await Promise.all([
        client.get<{ plugins: InstalledPlugin[] }>("/api/plugins"),
        client.get<{ harnesses: HarnessRecord[] }>("/api/harnesses").catch(() => ({ harnesses: [] })),
      ])
      setPlugins(Array.isArray(plgRes.plugins) ? plgRes.plugins : [])
      const nextHarnesses = Array.isArray(harRes.harnesses) ? harRes.harnesses : []
      setHarnesses(nextHarnesses)
      setExpandedHarnesses((prev) => {
        const next = { ...prev }
        for (const h of nextHarnesses) {
          if (h.installed && !h.builtin && next[h.id] === undefined) {
            next[h.id] = true
          }
        }
        return next
      })
    } catch (err) {
      if (!silent) toast.error(err, "Не удалось загрузить плагины и харнессы")
    } finally {
      if (!silent) setLoading(false)
    }
  }

  useEffect(() => {
    refreshAll().catch(() => {})
    return client.subscribeEvents((ev) => {
      if (ev.type === "plugins.updated" || ev.type === "harnesses.updated" || ev.type === "pc_bridge.status") {
        refreshAll(true).catch(() => {})
      }
    })
  }, [client])

  // --- Derived lists ---
  const filteredVanillaPlugins = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    if (!q) return plugins
    return plugins.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        p.slug.toLowerCase().includes(q) ||
        p.description.toLowerCase().includes(q) ||
        p.author.toLowerCase().includes(q)
    )
  }, [plugins, searchQuery])

  const externalHarnesses = useMemo(() => harnesses.filter((h) => !h.builtin), [harnesses])

  const installedHarnesses = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    return externalHarnesses
      .filter((h) => h.installed)
      .filter((h) => {
        if (!q) return true
        if (h.name.toLowerCase().includes(q) || h.description.toLowerCase().includes(q)) return true
        return h.plugins.some(
          (p) =>
            p.name.toLowerCase().includes(q) ||
            p.description.toLowerCase().includes(q) ||
            p.slug.toLowerCase().includes(q)
        )
      })
  }, [externalHarnesses, searchQuery])

  const availableHarnesses = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    return externalHarnesses
      .filter((h) => !h.installed)
      .filter((h) => {
        if (!q) return true
        return (
          h.name.toLowerCase().includes(q) ||
          h.description.toLowerCase().includes(q) ||
          h.npmPackage.toLowerCase().includes(q)
        )
      })
  }, [externalHarnesses, searchQuery])

  const pluginUpdatesCount = plugins.filter((p) => p.updateMeta?.updateAvailable && p.canEdit !== false).length
  const harnessUpdatesCount = installedHarnesses.filter((h) => h.updateAvailable).length
  const totalUpdatesCount = pluginUpdatesCount + harnessUpdatesCount

  // --- Global Update Check & Update All ---
  async function handleCheckAllUpdates() {
    setCheckingUpdates(true)
    const tid = toast.loading("Проверка обновлений плагинов и харнессов...")
    try {
      const [plgRes, harRes] = await Promise.all([
        client.post<{ checked: number; updatesAvailable: number }>("/api/plugins/check-updates").catch(() => ({
          checked: 0,
          updatesAvailable: 0,
        })),
        client.post<{ harnesses: HarnessRecord[] }>("/api/harnesses/check-updates").catch(() => ({ harnesses: [] })),
      ])
      await refreshAll(true)
      const harUpdates = (harRes.harnesses || []).filter((h) => h.installed && h.updateAvailable).length
      const total = (plgRes.updatesAvailable || 0) + harUpdates
      toast.success(
        total > 0
          ? `Найдено обновлений: ${total} (плагины: ${plgRes.updatesAvailable || 0}, харнессы: ${harUpdates})`
          : "Все плагины и харнессы актуальны",
        { id: tid }
      )
    } catch (err) {
      toast.error(err, { id: tid })
    } finally {
      setCheckingUpdates(false)
    }
  }

  async function handleUpdateAll() {
    setUpdatingAll(true)
    const tid = toast.loading("Обновление плагинов и харнессов...")
    try {
      let updatedCount = 0
      if (pluginUpdatesCount > 0) {
        const res = await client.post<{ updated: number }>("/api/plugins/update-all")
        updatedCount += res.updated || 0
      }
      for (const h of installedHarnesses.filter((x) => x.updateAvailable)) {
        await client.post(`/api/harnesses/${h.id}/update`)
        updatedCount++
      }
      await refreshAll(true)
      toast.success(`Обновлено компонентов: ${updatedCount}`, { id: tid })
    } catch (err) {
      toast.error(err, { id: tid })
    } finally {
      setUpdatingAll(false)
    }
  }

  // --- Native Lessgravity (Vanilla) Plugin Actions ---
  async function handleToggleVanillaPlugin(plugin: InstalledPlugin) {
    setBusyPluginId(plugin.id)
    try {
      if (plugin.canEdit !== false) {
        await client.patch(`/api/plugins/${plugin.id}`, { enabled: !plugin.enabled })
      } else {
        const curActive = plugin.enabled && plugin.userEnabledOverride !== false
        await client.patch(`/api/plugins/${plugin.id}/user-settings`, { enabledOverride: !curActive })
      }
      await refreshAll(true)
    } catch (err) {
      toast.error(err, "Не удалось переключить плагин")
    } finally {
      setBusyPluginId(null)
    }
  }

  async function handleUpdateVanillaPlugin(plugin: InstalledPlugin) {
    setBusyPluginId(plugin.id)
    const tid = toast.loading(`Обновление «${plugin.name}»...`)
    try {
      const res = await client.post<{ previousVersion: string; newVersion: string }>(
        `/api/plugins/${plugin.id}/update`
      )
      await refreshAll(true)
      toast.success(`«${plugin.name}» обновлён: v${res.previousVersion} → v${res.newVersion}`, { id: tid })
    } catch (err) {
      toast.error(err, { id: tid })
    } finally {
      setBusyPluginId(null)
    }
  }

  async function handleDeleteVanillaPlugin(plugin: InstalledPlugin) {
    if (!window.confirm(`Удалить плагин Lessgravity «${plugin.name}»?`)) return
    setBusyPluginId(plugin.id)
    try {
      await client.del(`/api/plugins/${plugin.id}`)
      await window.lessgravityDesktop?.pluginsDesktopRemoveAssets?.(plugin.id).catch(() => {})
      await refreshAll(true)
      toast.success(`Плагин «${plugin.name}» удалён`)
    } catch (err) {
      toast.error(err, "Не удалось удалить плагин")
    } finally {
      setBusyPluginId(null)
    }
  }

  async function handleInstallVanillaFromGitHub(repoSpec?: string) {
    const target = (repoSpec ?? vanillaRepoUrl).trim()
    if (!target) return
    setInstallingVanilla(true)
    if (repoSpec) setInstallingVanillaRepo(repoSpec)
    const tid = toast.loading(`Установка плагина Lessgravity из ${target}...`)
    try {
      const res = await client.post<{ plugin: InstalledPlugin }>("/api/plugins/import-github", {
        repoUrl: target,
        scope: vanillaScope,
        isShared: vanillaScope === "global",
      })
      if (!repoSpec) setVanillaRepoUrl("")
      await refreshAll(true)
      toast.success(`Установлен плагин «${res.plugin.name}» (v${res.plugin.version})`, { id: tid })
    } catch (err) {
      toast.error(err, { id: tid })
    } finally {
      setInstallingVanilla(false)
      setInstallingVanillaRepo(null)
    }
  }

  async function handlePickVanillaFolder() {
    if (!window.lessgravityDesktop?.pickFolder || !window.lessgravityDesktop?.pluginsReadFolder) return
    const folder = await window.lessgravityDesktop.pickFolder(undefined, "Выберите папку нативного плагина Lessgravity")
    if (!folder) return
    setInstallingVanilla(true)
    const tid = toast.loading("Чтение и установка локального плагина Lessgravity...")
    try {
      const files = await window.lessgravityDesktop.pluginsReadFolder(folder)
      const folderName = folder.split(/[\\/]/).filter(Boolean).pop() || "plugin"
      const res = await client.post<{ plugin: InstalledPlugin }>("/api/plugins", {
        name: folderName,
        source: "local",
        scope: vanillaScope,
        isShared: vanillaScope === "global",
        files,
      })
      await refreshAll(true)
      toast.success(`Установлен плагин «${res.plugin.name}»`, { id: tid })
    } catch (err) {
      toast.error(err, { id: tid })
    } finally {
      setInstallingVanilla(false)
    }
  }

  async function handleSearchVanillaGitHub(query = vanillaGhQuery) {
    setVanillaGhLoading(true)
    try {
      const res = await client.get<{ items: GitHubRepoSearchItem[] }>(
        `/api/plugins/github-search?q=${encodeURIComponent(query.trim())}&perPage=12`
      )
      setVanillaGhResults(Array.isArray(res.items) ? res.items : [])
    } catch (err) {
      toast.error(err, "Ошибка поиска плагинов Lessgravity на GitHub")
    } finally {
      setVanillaGhLoading(false)
    }
  }

  // --- Harness Install / Update / Uninstall Actions ---
  async function handleInstallHarness(h: HarnessRecord) {
    setBusyHarnessId(h.id)
    const tid = toast.loading(`Установка харнесса «${h.name}» (${h.npmPackage})...`)
    try {
      const res = await client.post<{ harness: HarnessRecord }>(`/api/harnesses/${h.id}/install`)
      await refreshAll(true)
      setExpandedHarnesses((prev) => ({ ...prev, [h.id]: true }))
      toast.success(
        `Харнесс «${h.name}» установлен${res.harness?.installedVersion ? ` (v${res.harness.installedVersion})` : ""}`,
        { id: tid }
      )
    } catch (err) {
      toast.error(err, { id: tid })
      await refreshAll(true)
    } finally {
      setBusyHarnessId(null)
    }
  }

  async function handleUpdateHarness(h: HarnessRecord) {
    setBusyHarnessId(h.id)
    const tid = toast.loading(`Обновление харнесса «${h.name}»...`)
    try {
      const res = await client.post<{ harness: HarnessRecord }>(`/api/harnesses/${h.id}/update`)
      await refreshAll(true)
      toast.success(
        `Харнесс «${h.name}» обновлён до v${res.harness?.installedVersion || "latest"}`,
        { id: tid }
      )
    } catch (err) {
      toast.error(err, { id: tid })
      await refreshAll(true)
    } finally {
      setBusyHarnessId(null)
    }
  }

  async function handleUninstallHarness(h: HarnessRecord) {
    if (!window.confirm(`Удалить харнесс «${h.name}» и его нативные плагины с сервера Engine?`)) return
    setBusyHarnessId(h.id)
    try {
      await client.del(`/api/harnesses/${h.id}`)
      if (pluginDrawerHarnessId === h.id) setPluginDrawerHarnessId(null)
      await refreshAll(true)
      toast.success(`Харнесс «${h.name}» удалён`)
    } catch (err) {
      toast.error(err, "Не удалось удалить харнесс")
    } finally {
      setBusyHarnessId(null)
    }
  }

  // --- Per-Harness Native Plugin Actions ---
  async function handleOpenHarnessPluginDrawer(harnessId: ExternalHarnessId) {
    if (pluginDrawerHarnessId === harnessId) {
      setPluginDrawerHarnessId(null)
      return
    }
    setPluginDrawerHarnessId(harnessId)
    setExpandedHarnesses((prev) => ({ ...prev, [harnessId]: true }))
    setHarnessRepoUrl("")
    setHarnessGhQuery("")
    setHarnessGhResults([])
    await handleSearchHarnessPlugins(harnessId, "")
  }

  async function handleSearchHarnessPlugins(harnessId: ExternalHarnessId, query: string) {
    setHarnessGhLoading(true)
    try {
      const res = await client.get<{ items: GitHubRepoSearchItem[] }>(
        `/api/harnesses/${harnessId}/plugins/search?q=${encodeURIComponent(query.trim())}`
      )
      setHarnessGhResults(Array.isArray(res.items) ? res.items : [])
    } catch (err) {
      toast.error(err, "Ошибка поиска плагинов на GitHub")
    } finally {
      setHarnessGhLoading(false)
    }
  }

  async function handleInstallHarnessPlugin(harnessId: ExternalHarnessId, repoSpec?: string) {
    const target = (repoSpec ?? harnessRepoUrl).trim()
    if (!target) return
    setInstallingHarnessPluginUrl(target)
    const tid = toast.loading(`Установка нативного плагина в ${harnessId}...`)
    try {
      const res = await client.post<{ plugin: HarnessNativePlugin }>(
        `/api/harnesses/${harnessId}/plugins/import-github`,
        { repoUrl: target }
      )
      if (!repoSpec) setHarnessRepoUrl("")
      await refreshAll(true)
      toast.success(`Плагин «${res.plugin.name}» установлен нативно в ${harnessId}`, { id: tid })
    } catch (err) {
      toast.error(err, { id: tid })
    } finally {
      setInstallingHarnessPluginUrl(null)
    }
  }

  async function handleToggleHarnessPlugin(harnessId: ExternalHarnessId, plugin: HarnessNativePlugin) {
    setBusyHarnessPluginId(plugin.id)
    try {
      await client.patch(`/api/harnesses/${harnessId}/plugins/${plugin.id}`, { enabled: !plugin.enabled })
      await refreshAll(true)
    } catch (err) {
      toast.error(err, "Не удалось переключить плагин харнесса")
    } finally {
      setBusyHarnessPluginId(null)
    }
  }

  async function handleUpdateHarnessPlugin(harnessId: ExternalHarnessId, plugin: HarnessNativePlugin) {
    setBusyHarnessPluginId(plugin.id)
    const tid = toast.loading(`Обновление «${plugin.name}»...`)
    try {
      await client.post(`/api/harnesses/${harnessId}/plugins/${plugin.id}/update`)
      await refreshAll(true)
      toast.success(`Плагин «${plugin.name}» обновлён`, { id: tid })
    } catch (err) {
      toast.error(err, { id: tid })
    } finally {
      setBusyHarnessPluginId(null)
    }
  }

  async function handleDeleteHarnessPlugin(harnessId: ExternalHarnessId, plugin: HarnessNativePlugin) {
    if (!window.confirm(`Удалить плагин «${plugin.name}» из харнесса?`)) return
    setBusyHarnessPluginId(plugin.id)
    try {
      await client.del(`/api/harnesses/${harnessId}/plugins/${plugin.id}`)
      await refreshAll(true)
      toast.success(`Плагин «${plugin.name}» удалён`)
    } catch (err) {
      toast.error(err, "Не удалось удалить плагин")
    } finally {
      setBusyHarnessPluginId(null)
    }
  }

  return (
    <div className="h-full overflow-y-auto px-6 py-5 space-y-6">
      {/* Page Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-indigo-500/25 via-violet-500/20 to-cyan-500/25 border border-indigo-400/30 flex items-center justify-center">
              <Puzzle className="w-4 h-4 text-indigo-200" />
            </div>
            <div>
              <h1 className="text-lg font-bold text-white tracking-tight">Плагины и Харнессы</h1>
              <p className="text-xs text-zinc-400">
                Нативные плагины Lessgravity (Vanilla) и подключаемые агентные оболочки со своими нативными плагинами
              </p>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Поиск плагинов и харнессов..."
              className="pl-8 pr-3 py-1.5 w-56 rounded-xl bg-white/[0.04] border border-white/[0.08] text-xs text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-indigo-500/50"
            />
          </div>

          <button
            type="button"
            disabled={checkingUpdates}
            onClick={() => handleCheckAllUpdates()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white/[0.05] hover:bg-white/[0.09] border border-white/[0.08] text-xs font-medium text-zinc-200 transition cursor-pointer disabled:opacity-50"
          >
            {checkingUpdates ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
            <span>Проверить обновления</span>
          </button>

          {totalUpdatesCount > 0 && (
            <button
              type="button"
              disabled={updatingAll}
              onClick={() => handleUpdateAll()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-sky-500/20 hover:bg-sky-500/30 border border-sky-400/35 text-xs font-semibold text-sky-200 transition cursor-pointer disabled:opacity-50"
            >
              {updatingAll ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <ArrowUpCircle className="w-3.5 h-3.5" />}
              <span>Обновить все ({totalUpdatesCount})</span>
            </button>
          )}
        </div>
      </div>

      {loading ? (
        <div className="flex items-center justify-center py-20 text-zinc-400 gap-2 text-sm">
          <Loader2 className="w-4 h-4 animate-spin text-indigo-400" />
          <span>Загрузка плагинов и харнессов...</span>
        </div>
      ) : (
        <div className="space-y-6">
          {/* =================================================================
              SECTION 1: LESSGRAVITY (VANILLA) NATIVE CONTAINER CARD
             ================================================================= */}
          <div className="rounded-2xl border border-indigo-500/25 bg-[#10121d]/90 shadow-lg shadow-black/25 overflow-hidden">
            {/* Container Header */}
            <div className="p-4 flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.06] bg-gradient-to-r from-indigo-500/[0.08] via-violet-500/[0.04] to-transparent">
              <div className="flex items-center gap-3 min-w-0">
                <button
                  type="button"
                  onClick={() => setVanillaExpanded((v) => !v)}
                  className="p-1 rounded-lg hover:bg-white/[0.07] text-zinc-400 cursor-pointer"
                  title={vanillaExpanded ? "Свернуть" : "Развернуть"}
                >
                  {vanillaExpanded ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
                </button>
                <RepoIcon name="Lessgravity Vanilla" size="lg" fallbackKind="vanilla" />
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <h2 className="text-sm font-bold text-white">Lessgravity · Vanilla</h2>
                    <span className="px-2 py-0.5 rounded-md bg-indigo-500/20 border border-indigo-400/35 text-[10px] font-semibold text-indigo-200">
                      Базовый · По умолчанию
                    </span>
                    <span className="px-2 py-0.5 rounded-md bg-white/[0.06] text-[10px] font-mono text-zinc-300">
                      {plugins.length} нативн. плаг.
                    </span>
                  </div>
                  <p className="text-xs text-zinc-400 mt-0.5">
                    Встроенный агентный движок Lessgravity. Здесь устанавливаются только нативные плагины формата{" "}
                    <code className="text-indigo-300/90">lessgravity-plugin.json</code> (провайдеры, сервисы, роуты, UI, правила и скиллы Vanilla).
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    const next = !showVanillaInstall
                    setShowVanillaInstall(next)
                    setVanillaExpanded(true)
                    if (next && vanillaGhResults.length === 0) {
                      handleSearchVanillaGitHub("").catch(() => {})
                    }
                  }}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold transition cursor-pointer border ${
                    showVanillaInstall
                      ? "bg-indigo-600 border-indigo-400/50 text-white"
                      : "bg-indigo-500/15 hover:bg-indigo-500/25 border-indigo-400/35 text-indigo-200"
                  }`}
                >
                  {showVanillaInstall ? <X className="w-3.5 h-3.5" /> : <Plus className="w-3.5 h-3.5" />}
                  <span>Установить плагин Lessgravity</span>
                </button>
              </div>
            </div>

            {vanillaExpanded && (
              <div className="p-4 space-y-4">
                {/* Inline Native Lessgravity Plugin Installer Drawer */}
                {showVanillaInstall && (
                  <div className="rounded-xl border border-indigo-500/30 bg-[#0b0d16] p-4 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="text-xs font-semibold text-indigo-200 flex items-center gap-1.5">
                        <Github className="w-3.5 h-3.5" />
                        Установка нативного плагина Lessgravity из GitHub или папки
                      </div>
                      {isAdmin && (
                        <div className="inline-flex rounded-lg bg-white/[0.04] p-0.5 border border-white/[0.07]">
                          <button
                            type="button"
                            onClick={() => setVanillaScope("global")}
                            className={`px-2 py-0.5 rounded-md text-[10.5px] font-medium cursor-pointer ${
                              vanillaScope === "global" ? "bg-emerald-500/20 text-emerald-200" : "text-zinc-400"
                            }`}
                          >
                            Для всех
                          </button>
                          <button
                            type="button"
                            onClick={() => setVanillaScope("user")}
                            className={`px-2 py-0.5 rounded-md text-[10.5px] font-medium cursor-pointer ${
                              vanillaScope === "user" ? "bg-violet-500/20 text-violet-200" : "text-zinc-400"
                            }`}
                          >
                            Для себя
                          </button>
                        </div>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <input
                        value={vanillaRepoUrl}
                        onChange={(e) => setVanillaRepoUrl(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" && vanillaRepoUrl.trim()) handleInstallVanillaFromGitHub()
                        }}
                        placeholder="https://github.com/owner/lessgravity-plugin или owner/repo"
                        className="flex-1 min-w-[240px] px-3 py-1.5 rounded-xl bg-white/[0.04] border border-white/[0.09] text-xs text-white placeholder:text-zinc-500 focus:outline-none focus:border-indigo-500/50"
                      />
                      <button
                        type="button"
                        disabled={installingVanilla || !vanillaRepoUrl.trim()}
                        onClick={() => handleInstallVanillaFromGitHub()}
                        className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-xs font-semibold text-white cursor-pointer disabled:opacity-50"
                      >
                        {installingVanilla && !installingVanillaRepo ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Download className="w-3.5 h-3.5" />
                        )}
                        <span>Установить</span>
                      </button>
                      {isElectron && (
                        <button
                          type="button"
                          disabled={installingVanilla}
                          onClick={() => handlePickVanillaFolder()}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white/[0.06] hover:bg-white/[0.1] border border-white/[0.08] text-xs font-medium text-zinc-200 cursor-pointer disabled:opacity-50"
                        >
                          <FolderOpen className="w-3.5 h-3.5 text-cyan-300" />
                          <span>Из папки</span>
                        </button>
                      )}
                    </div>

                    {/* Native Lessgravity GitHub Search */}
                    <div className="pt-2 border-t border-white/[0.06] space-y-2.5">
                      <div className="flex items-center gap-2">
                        <input
                          value={vanillaGhQuery}
                          onChange={(e) => setVanillaGhQuery(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") handleSearchVanillaGitHub(vanillaGhQuery)
                          }}
                          placeholder="Поиск нативных плагинов Lessgravity на GitHub..."
                          className="flex-1 px-3 py-1.5 rounded-xl bg-white/[0.03] border border-white/[0.07] text-xs text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-indigo-500/40"
                        />
                        <button
                          type="button"
                          disabled={vanillaGhLoading}
                          onClick={() => handleSearchVanillaGitHub(vanillaGhQuery)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white/[0.06] hover:bg-white/[0.1] text-xs font-medium text-zinc-200 cursor-pointer"
                        >
                          {vanillaGhLoading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Search className="w-3.5 h-3.5" />}
                          <span>Найти</span>
                        </button>
                      </div>

                      {vanillaGhResults.length > 0 && (
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-2 max-h-64 overflow-y-auto pr-1">
                          {vanillaGhResults.map((repo) => {
                            const already = plugins.some(
                              (p) =>
                                p.sourceUrl?.toLowerCase().includes(repo.fullName.toLowerCase()) ||
                                p.slug.toLowerCase() === repo.name.toLowerCase()
                            )
                            return (
                              <div
                                key={repo.fullName}
                                className="rounded-xl border border-white/[0.07] bg-white/[0.025] p-2.5 flex items-start justify-between gap-2.5"
                              >
                                <div className="flex items-start gap-2.5 min-w-0">
                                  <RepoIcon iconUrl={repo.iconUrl} name={repo.name} size="sm" />
                                  <div className="min-w-0">
                                    <div className="flex items-center gap-1.5">
                                      <button
                                        type="button"
                                        onClick={() => openExternalUrl(repo.htmlUrl || repo.url)}
                                        className="text-xs font-semibold text-white hover:text-indigo-300 truncate cursor-pointer text-left"
                                      >
                                        {repo.name}
                                      </button>
                                      <span className="inline-flex items-center gap-0.5 text-[10px] text-amber-300/90 shrink-0">
                                        <Star className="w-2.5 h-2.5" />
                                        {repo.stars}
                                      </span>
                                    </div>
                                    <div className="text-[10px] text-zinc-500 truncate">{repo.fullName}</div>
                                    {repo.description && (
                                      <p className="text-[11px] text-zinc-400 line-clamp-2 mt-0.5 leading-snug">
                                        {repo.description}
                                      </p>
                                    )}
                                  </div>
                                </div>
                                <button
                                  type="button"
                                  disabled={already || installingVanillaRepo === repo.fullName}
                                  onClick={() => handleInstallVanillaFromGitHub(repo.fullName)}
                                  className={`shrink-0 px-2.5 py-1 rounded-lg text-[11px] font-semibold cursor-pointer transition ${
                                    already
                                      ? "bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 cursor-default"
                                      : "bg-indigo-600/80 hover:bg-indigo-500 text-white"
                                  }`}
                                >
                                  {already ? (
                                    <span className="inline-flex items-center gap-1">
                                      <Check className="w-3 h-3" /> Установлен
                                    </span>
                                  ) : installingVanillaRepo === repo.fullName ? (
                                    <Loader2 className="w-3 h-3 animate-spin" />
                                  ) : (
                                    "Установить"
                                  )}
                                </button>
                              </div>
                            )
                          })}
                        </div>
                      )}
                    </div>
                  </div>
                )}

                {/* Nested Native Lessgravity Plugin Cards */}
                {filteredVanillaPlugins.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-white/[0.08] bg-white/[0.015] p-6 text-center text-xs text-zinc-500">
                    Нативные плагины Lessgravity не найдены. Нажмите «Установить плагин Lessgravity», чтобы добавить из GitHub или папки.
                  </div>
                ) : (
                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
                    {filteredVanillaPlugins.map((p) => {
                      const rtKey: PluginRuntimeTarget = p.runtime || "sandbox"
                      const rt = RUNTIME_BADGE[rtKey] || RUNTIME_BADGE.sandbox
                      const effectiveActive = p.enabled && p.userEnabledOverride !== false
                      const isPersonal = p.scope === "user" || !p.isShared
                      const iconUrl = p.iconUrl || p.manifest?.icon || null
                      const hasUpdate = Boolean(p.updateMeta?.updateAvailable && p.canEdit !== false)
                      const isBusy = busyPluginId === p.id

                      return (
                        <div
                          key={p.id}
                          className={`rounded-xl border p-3.5 transition flex flex-col justify-between gap-3 ${
                            effectiveActive
                              ? "border-white/[0.1] bg-[#141726]/90"
                              : "border-white/[0.05] bg-[#0e101a]/70 opacity-75"
                          }`}
                        >
                          <div className="flex items-start justify-between gap-3">
                            <div className="flex items-start gap-3 min-w-0">
                              <RepoIcon iconUrl={iconUrl} name={p.name} size="md" />
                              <div className="min-w-0">
                                <div className="flex items-center gap-1.5 flex-wrap">
                                  <span className="text-sm font-semibold text-white truncate">{p.name}</span>
                                  <span className="px-1.5 py-0.5 rounded bg-white/[0.07] font-mono text-[10px] text-zinc-300">
                                    v{p.version}
                                  </span>
                                  <span className={`px-1.5 py-0.5 rounded border text-[10px] font-medium ${rt.cls}`}>
                                    {rt.label}
                                  </span>
                                  <span
                                    className={`inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[10px] ${
                                      isPersonal
                                        ? "bg-violet-500/15 text-violet-300"
                                        : "bg-emerald-500/15 text-emerald-300"
                                    }`}
                                  >
                                    {isPersonal ? <User className="w-2.5 h-2.5" /> : <Server className="w-2.5 h-2.5" />}
                                    {isPersonal ? "Личный" : "Общий"}
                                  </span>
                                  {p.runtimeStatus?.state === "running" && (
                                    <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300 text-[10px]">
                                      <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                                      Работает
                                    </span>
                                  )}
                                  {p.runtimeStatus?.state === "error" && (
                                    <span className="px-1.5 py-0.5 rounded bg-rose-500/15 text-rose-300 text-[10px]">
                                      Ошибка
                                    </span>
                                  )}
                                </div>
                                <p className="text-xs text-zinc-400 mt-1 line-clamp-2 leading-relaxed">
                                  {p.description?.trim() || "Нативный плагин Lessgravity"}
                                </p>
                                <div className="flex items-center gap-2 mt-1.5 text-[10.5px] text-zinc-500 flex-wrap">
                                  {p.author && <span>@{p.author}</span>}
                                  {p.skills.length > 0 && <span>· {p.skills.length} скилл.</span>}
                                  {p.rules.length > 0 && <span>· {p.rules.length} прав.</span>}
                                  {p.sourceUrl && (
                                    <button
                                      type="button"
                                      onClick={() => openExternalUrl(p.sourceUrl)}
                                      className="inline-flex items-center gap-0.5 text-indigo-300/80 hover:text-indigo-200 cursor-pointer"
                                    >
                                      <span>GitHub</span>
                                      <ExternalLink className="w-2.5 h-2.5" />
                                    </button>
                                  )}
                                </div>
                              </div>
                            </div>
                          </div>

                          <div className="flex items-center justify-between gap-2 pt-2 border-t border-white/[0.06]">
                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => handleToggleVanillaPlugin(p)}
                                className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition cursor-pointer ${
                                  effectiveActive
                                    ? "bg-emerald-500/20 border-emerald-500/35 text-emerald-200"
                                    : "bg-zinc-800 border-white/[0.08] text-zinc-400"
                                }`}
                              >
                                {effectiveActive ? "ON" : "OFF"}
                              </button>

                              {hasUpdate && (
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => handleUpdateVanillaPlugin(p)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-sky-500/20 hover:bg-sky-500/30 border border-sky-400/35 text-[11px] font-semibold text-sky-200 cursor-pointer"
                                >
                                  <ArrowUpCircle className="w-3 h-3" />
                                  <span>v{p.updateMeta?.latestVersion || "new"}</span>
                                </button>
                              )}
                            </div>

                            <div className="flex items-center gap-1">
                              {onOpenPluginSettings && (
                                <button
                                  type="button"
                                  onClick={() => onOpenPluginSettings(p.id)}
                                  className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] text-[11px] text-zinc-300 cursor-pointer"
                                  title="Настройки плагина"
                                >
                                  <Settings className="w-3 h-3" />
                                  <span>Настройки</span>
                                </button>
                              )}
                              {p.canDelete !== false && p.source !== "builtin" && (
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => handleDeleteVanillaPlugin(p)}
                                  className="p-1.5 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 text-rose-300 cursor-pointer"
                                  title="Удалить плагин"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </div>
                          </div>
                        </div>
                      )
                    })}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* =================================================================
              SECTION 2: INSTALLED HARNESSES (CONTAINER CARDS WITH NESTED PLUGINS)
             ================================================================= */}
          {installedHarnesses.length > 0 && (
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Cpu className="w-4 h-4 text-emerald-400" />
                  <h2 className="text-sm font-bold text-white">Установленные харнессы ({installedHarnesses.length})</h2>
                </div>
                <span className="text-[11px] text-zinc-500">
                  Плагины внутри каждого харнесса устанавливаются и работают нативно в его собственной среде
                </span>
              </div>

              {installedHarnesses.map((h) => {
                const extId = h.id as ExternalHarnessId
                const isExpanded = expandedHarnesses[h.id] !== false
                const isDrawerOpen = pluginDrawerHarnessId === extId
                const isBusy = busyHarnessId === h.id || h.installStatus === "updating"
                const proto = PROTOCOL_BADGE[h.protocol] || PROTOCOL_BADGE.native

                return (
                  <div
                    key={h.id}
                    className="rounded-2xl border border-emerald-500/25 bg-[#10131e]/95 shadow-lg shadow-black/25 overflow-hidden"
                  >
                    {/* Harness Container Header */}
                    <div className="p-4 flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.06] bg-gradient-to-r from-emerald-500/[0.08] via-teal-500/[0.03] to-transparent">
                      <div className="flex items-center gap-3 min-w-0">
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedHarnesses((prev) => ({ ...prev, [h.id]: !isExpanded }))
                          }
                          className="p-1 rounded-lg hover:bg-white/[0.07] text-zinc-400 cursor-pointer"
                        >
                          {isExpanded ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
                        </button>
                        <RepoIcon iconUrl={h.iconUrl} name={h.name} size="lg" fallbackKind="harness" />
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <h3 className="text-sm font-bold text-white">{h.name}</h3>
                            {h.installedVersion && (
                              <span className="px-1.5 py-0.5 rounded bg-white/[0.07] font-mono text-[10px] text-zinc-200">
                                v{h.installedVersion}
                              </span>
                            )}
                            <span className={`px-1.5 py-0.5 rounded border text-[10px] font-medium ${proto.cls}`}>
                              {proto.label}
                            </span>
                            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300 text-[10px] font-medium">
                              <Box className="w-2.5 h-2.5" />
                              Engine
                            </span>
                            {h.pcAvailable && (
                              <span
                                className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-cyan-500/15 text-cyan-300 text-[10px] font-medium"
                                title={h.pcVersion ? `На ПК: ${h.pcVersion}` : "Обнаружен на вашем ПК"}
                              >
                                <Monitor className="w-2.5 h-2.5" />
                                На ПК
                              </span>
                            )}
                            <span className="px-1.5 py-0.5 rounded bg-white/[0.05] text-[10px] font-mono text-zinc-400">
                              {h.plugins.length} плаг.
                            </span>
                          </div>
                          <p className="text-xs text-zinc-400 mt-0.5 flex items-center gap-2 flex-wrap">
                            <span>{h.description}</span>
                            {h.githubRepo && (
                              <button
                                type="button"
                                onClick={() => openExternalUrl(`https://github.com/${h.githubRepo}`)}
                                className="inline-flex items-center gap-0.5 text-emerald-300/80 hover:text-emerald-200 cursor-pointer"
                              >
                                <span>{h.githubRepo}</span>
                                <ExternalLink className="w-2.5 h-2.5" />
                              </button>
                            )}
                          </p>
                        </div>
                      </div>

                      <div className="flex items-center gap-2 shrink-0 flex-wrap">
                        {h.updateAvailable && (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => handleUpdateHarness(h)}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-sky-500/20 hover:bg-sky-500/30 border border-sky-400/35 text-xs font-semibold text-sky-200 cursor-pointer disabled:opacity-50"
                          >
                            {isBusy ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <ArrowUpCircle className="w-3.5 h-3.5" />
                            )}
                            <span>Обновить до v{h.latestVersion || "latest"}</span>
                          </button>
                        )}

                        <button
                          type="button"
                          onClick={() => handleOpenHarnessPluginDrawer(extId)}
                          className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold transition cursor-pointer border ${
                            isDrawerOpen
                              ? "bg-emerald-600 border-emerald-400/50 text-white"
                              : "bg-emerald-500/15 hover:bg-emerald-500/25 border-emerald-400/35 text-emerald-200"
                          }`}
                        >
                          {isDrawerOpen ? <X className="w-3.5 h-3.5" /> : <Plus className="w-3.5 h-3.5" />}
                          <span>Плагин для {h.shortName}</span>
                        </button>

                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => handleUninstallHarness(h)}
                          className="p-1.5 rounded-xl bg-rose-500/10 hover:bg-rose-500/20 text-rose-300 cursor-pointer disabled:opacity-50"
                          title={`Удалить харнесс ${h.name}`}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>

                    {isExpanded && (
                      <div className="p-4 space-y-4">
                        {/* Inline Native Plugin Installer Drawer INSIDE this Harness Card */}
                        {isDrawerOpen && (
                          <div className="rounded-xl border border-emerald-500/30 bg-[#0b0e16] p-4 space-y-3">
                            <div className="text-xs font-semibold text-emerald-200 flex items-center gap-1.5">
                              <Sparkles className="w-3.5 h-3.5" />
                              Нативная установка плагина в {h.name} (без прослоек совместимости)
                            </div>

                            <div className="flex flex-wrap items-center gap-2">
                              <input
                                value={harnessRepoUrl}
                                onChange={(e) => setHarnessRepoUrl(e.target.value)}
                                onKeyDown={(e) => {
                                  if (e.key === "Enter" && harnessRepoUrl.trim()) {
                                    handleInstallHarnessPlugin(extId)
                                  }
                                }}
                                placeholder={`https://github.com/owner/repo (нативный плагин/скилл ${h.shortName})`}
                                className="flex-1 min-w-[240px] px-3 py-1.5 rounded-xl bg-white/[0.04] border border-white/[0.09] text-xs text-white placeholder:text-zinc-500 focus:outline-none focus:border-emerald-500/50"
                              />
                              <button
                                type="button"
                                disabled={!harnessRepoUrl.trim() || installingHarnessPluginUrl !== null}
                                onClick={() => handleInstallHarnessPlugin(extId)}
                                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-xs font-semibold text-white cursor-pointer disabled:opacity-50"
                              >
                                {installingHarnessPluginUrl === harnessRepoUrl.trim() ? (
                                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                ) : (
                                  <Download className="w-3.5 h-3.5" />
                                )}
                                <span>Установить в {h.shortName}</span>
                              </button>
                            </div>

                            {/* Native GitHub Search for THIS Harness */}
                            <div className="pt-2 border-t border-white/[0.06] space-y-2.5">
                              <div className="flex items-center gap-2">
                                <input
                                  value={harnessGhQuery}
                                  onChange={(e) => setHarnessGhQuery(e.target.value)}
                                  onKeyDown={(e) => {
                                    if (e.key === "Enter") handleSearchHarnessPlugins(extId, harnessGhQuery)
                                  }}
                                  placeholder={`Поиск плагинов/скиллов для ${h.name} на GitHub...`}
                                  className="flex-1 px-3 py-1.5 rounded-xl bg-white/[0.03] border border-white/[0.07] text-xs text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-emerald-500/40"
                                />
                                <button
                                  type="button"
                                  disabled={harnessGhLoading}
                                  onClick={() => handleSearchHarnessPlugins(extId, harnessGhQuery)}
                                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white/[0.06] hover:bg-white/[0.1] text-xs font-medium text-zinc-200 cursor-pointer"
                                >
                                  {harnessGhLoading ? (
                                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                  ) : (
                                    <Search className="w-3.5 h-3.5" />
                                  )}
                                  <span>Найти</span>
                                </button>
                              </div>

                              {harnessGhResults.length > 0 && (
                                <div className="grid grid-cols-1 md:grid-cols-2 gap-2 max-h-64 overflow-y-auto pr-1">
                                  {harnessGhResults.map((repo) => {
                                    const already = h.plugins.some(
                                      (hp) =>
                                        hp.sourceUrl?.toLowerCase().includes(repo.fullName.toLowerCase()) ||
                                        hp.slug.toLowerCase() === repo.name.toLowerCase()
                                    )
                                    return (
                                      <div
                                        key={repo.fullName}
                                        className="rounded-xl border border-white/[0.07] bg-white/[0.025] p-2.5 flex items-start justify-between gap-2.5"
                                      >
                                        <div className="flex items-start gap-2.5 min-w-0">
                                          <RepoIcon iconUrl={repo.iconUrl} name={repo.name} size="sm" />
                                          <div className="min-w-0">
                                            <div className="flex items-center gap-1.5">
                                              <button
                                                type="button"
                                                onClick={() => openExternalUrl(repo.htmlUrl || repo.url)}
                                                className="text-xs font-semibold text-white hover:text-emerald-300 truncate cursor-pointer text-left"
                                              >
                                                {repo.name}
                                              </button>
                                              <span className="inline-flex items-center gap-0.5 text-[10px] text-amber-300/90 shrink-0">
                                                <Star className="w-2.5 h-2.5" />
                                                {repo.stars}
                                              </span>
                                            </div>
                                            <div className="text-[10px] text-zinc-500 truncate">{repo.fullName}</div>
                                            {repo.description && (
                                              <p className="text-[11px] text-zinc-400 line-clamp-2 mt-0.5 leading-snug">
                                                {repo.description}
                                              </p>
                                            )}
                                          </div>
                                        </div>
                                        <button
                                          type="button"
                                          disabled={already || installingHarnessPluginUrl === repo.fullName}
                                          onClick={() => handleInstallHarnessPlugin(extId, repo.fullName)}
                                          className={`shrink-0 px-2.5 py-1 rounded-lg text-[11px] font-semibold cursor-pointer transition ${
                                            already
                                              ? "bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 cursor-default"
                                              : "bg-emerald-600/80 hover:bg-emerald-500 text-white"
                                          }`}
                                        >
                                          {already ? (
                                            <span className="inline-flex items-center gap-1">
                                              <Check className="w-3 h-3" /> Установлен
                                            </span>
                                          ) : installingHarnessPluginUrl === repo.fullName ? (
                                            <Loader2 className="w-3 h-3 animate-spin" />
                                          ) : (
                                            "Установить"
                                          )}
                                        </button>
                                      </div>
                                    )
                                  })}
                                </div>
                              )}
                            </div>
                          </div>
                        )}

                        {/* Nested Native Plugin Plaques inside this Harness Container */}
                        {h.plugins.length === 0 ? (
                          <div className="rounded-xl border border-dashed border-white/[0.08] bg-white/[0.015] p-5 text-center text-xs text-zinc-500">
                            Нативные плагины для {h.name} ещё не установлены. Нажмите «+ Плагин для {h.shortName}», чтобы скачать их напрямую из GitHub.
                          </div>
                        ) : (
                          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                            {h.plugins.map((hp) => {
                              const hpBusy = busyHarnessPluginId === hp.id
                              return (
                                <div
                                  key={hp.id}
                                  className={`rounded-xl border p-3 flex flex-col justify-between gap-2.5 transition ${
                                    hp.enabled
                                      ? "border-white/[0.09] bg-[#141825]"
                                      : "border-white/[0.05] bg-[#0e1019]/70 opacity-70"
                                  }`}
                                >
                                  <div className="flex items-start gap-2.5 min-w-0">
                                    <RepoIcon iconUrl={hp.iconUrl} name={hp.name} size="sm" />
                                    <div className="min-w-0 flex-1">
                                      <div className="flex items-center gap-1.5 flex-wrap">
                                        <span className="text-xs font-semibold text-white truncate">{hp.name}</span>
                                        <span className="px-1.5 py-0.5 rounded bg-white/[0.07] font-mono text-[9.5px] text-zinc-300">
                                          v{hp.version}
                                        </span>
                                      </div>
                                      <p className="text-[11px] text-zinc-400 mt-0.5 line-clamp-2 leading-snug">
                                        {hp.description || `Нативный плагин для ${h.name}`}
                                      </p>
                                      <div className="flex items-center gap-2 mt-1 text-[10px] text-zinc-500">
                                        {hp.author && <span>@{hp.author}</span>}
                                        {hp.sourceUrl && (
                                          <button
                                            type="button"
                                            onClick={() => openExternalUrl(hp.sourceUrl)}
                                            className="inline-flex items-center gap-0.5 text-emerald-300/80 hover:text-emerald-200 cursor-pointer"
                                          >
                                            <span>GitHub</span>
                                            <ExternalLink className="w-2.5 h-2.5" />
                                          </button>
                                        )}
                                      </div>
                                    </div>
                                  </div>

                                  <div className="flex items-center justify-between gap-2 pt-2 border-t border-white/[0.05]">
                                    <button
                                      type="button"
                                      disabled={hpBusy}
                                      onClick={() => handleToggleHarnessPlugin(extId, hp)}
                                      className={`px-2 py-0.5 rounded-lg text-[10.5px] font-semibold border cursor-pointer ${
                                        hp.enabled
                                          ? "bg-emerald-500/20 border-emerald-500/35 text-emerald-200"
                                          : "bg-zinc-800 border-white/[0.08] text-zinc-400"
                                      }`}
                                    >
                                      {hp.enabled ? "ON" : "OFF"}
                                    </button>
                                    <div className="flex items-center gap-1">
                                      {hp.sourceUrl && (
                                        <button
                                          type="button"
                                          disabled={hpBusy}
                                          onClick={() => handleUpdateHarnessPlugin(extId, hp)}
                                          className="p-1 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] text-zinc-300 cursor-pointer"
                                          title="Обновить плагин из GitHub"
                                        >
                                          {hpBusy ? (
                                            <Loader2 className="w-3 h-3 animate-spin" />
                                          ) : (
                                            <RefreshCw className="w-3 h-3" />
                                          )}
                                        </button>
                                      )}
                                      <button
                                        type="button"
                                        disabled={hpBusy}
                                        onClick={() => handleDeleteHarnessPlugin(extId, hp)}
                                        className="p-1 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 text-rose-300 cursor-pointer"
                                        title="Удалить плагин"
                                      >
                                        <Trash2 className="w-3 h-3" />
                                      </button>
                                    </div>
                                  </div>
                                </div>
                              )
                            })}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
          )}

          {/* =================================================================
              SECTION 3: AVAILABLE HARNESSES CATALOG (INSTALL ON DEMAND)
             ================================================================= */}
          {availableHarnesses.length > 0 && (
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Globe className="w-4 h-4 text-sky-400" />
                  <h2 className="text-sm font-bold text-white">Подключить агентный харнесс</h2>
                </div>
                <span className="text-[11px] text-zinc-500">
                  Устанавливаются по желанию в изолированную среду Engine и работают через любые модели Lessgravity
                </span>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {availableHarnesses.map((h) => {
                  const isInstalling = busyHarnessId === h.id || h.installStatus === "installing"
                  const proto = PROTOCOL_BADGE[h.protocol] || PROTOCOL_BADGE.native
                  return (
                    <div
                      key={h.id}
                      className="rounded-2xl border border-white/[0.08] bg-[#11131e]/90 p-4 flex flex-col justify-between gap-3 hover:border-white/[0.14] transition"
                    >
                      <div className="flex items-start gap-3">
                        <RepoIcon iconUrl={h.iconUrl} name={h.name} size="lg" fallbackKind="harness" />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="text-sm font-bold text-white">{h.name}</span>
                            <span className={`px-1.5 py-0.5 rounded border text-[10px] font-medium ${proto.cls}`}>
                              {proto.label}
                            </span>
                            {h.pcAvailable && (
                              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-cyan-500/15 text-cyan-300 text-[10px]">
                                <Laptop className="w-2.5 h-2.5" />
                                Уже есть на ПК
                              </span>
                            )}
                          </div>
                          <p className="text-xs text-zinc-400 mt-1 leading-relaxed">{h.description}</p>
                          <div className="flex items-center gap-2 mt-1.5 text-[10.5px] text-zinc-500 font-mono flex-wrap">
                            <span>{h.npmPackage}</span>
                            {h.githubRepo && (
                              <button
                                type="button"
                                onClick={() => openExternalUrl(`https://github.com/${h.githubRepo}`)}
                                className="inline-flex items-center gap-0.5 text-sky-300/80 hover:text-sky-200 cursor-pointer font-sans"
                              >
                                <span>GitHub</span>
                                <ExternalLink className="w-2.5 h-2.5" />
                              </button>
                            )}
                          </div>
                          {h.installError && h.installStatus === "error" && (
                            <div className="mt-2 px-2.5 py-1.5 rounded-lg bg-rose-500/10 border border-rose-500/25 text-[11px] text-rose-300 line-clamp-2">
                              {h.installError}
                            </div>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center justify-between gap-2 pt-2.5 border-t border-white/[0.06]">
                        <span className="text-[11px] text-zinc-500">
                          {h.pcAvailable
                            ? "Доступен на ПК · можно также установить на Engine"
                            : "Не установлен — установите для выбора в чате"}
                        </span>
                        <button
                          type="button"
                          disabled={isInstalling}
                          onClick={() => handleInstallHarness(h)}
                          className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-xs font-semibold text-white transition cursor-pointer disabled:opacity-60"
                        >
                          {isInstalling ? (
                            <>
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              <span>Установка...</span>
                            </>
                          ) : (
                            <>
                              <Download className="w-3.5 h-3.5" />
                              <span>Установить</span>
                            </>
                          )}
                        </button>
                      </div>
                    </div>
                  )
                })}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
