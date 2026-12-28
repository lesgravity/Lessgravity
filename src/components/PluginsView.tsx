import { useEffect, useMemo, useState } from "react"
import {
  AlertTriangle,
  ArrowUpCircle,
  ArrowUpDown,
  Box,
  Check,
  ChevronDown,
  ChevronRight,
  Clock,
  Cpu,
  Download,
  ExternalLink,
  EyeOff,
  FileCode2,
  FolderOpen,
  GitFork,
  Github,
  Globe,
  Laptop,
  Layers,
  Loader2,
  Monitor,
  Plus,
  Puzzle,
  RefreshCw,
  Save,
  Search,
  Server,
  Settings2,
  Sparkles,
  Star,
  Tag,
  Terminal,
  Trash2,
  User,
  X,
} from "lucide-react"
import type { EngineApiClient } from "../api"
import { getLocale, useI18n } from "../i18n"
import { toast } from "../toast"
import type {
  ExternalHarnessId,
  GitHubRepoSearchItem,
  HarnessNativePlugin,
  HarnessPluginDetails,
  HarnessProtocol,
  HarnessRecord,
  HarnessSettings,
  HarnessSettingsExecutionTarget,
  InstalledPlugin,
  PluginInstallScope,
  PluginRuntimeTarget,
  ServerSettings,
  UserQuotas,
} from "../types"
import { openExternalUrl } from "../utils/format"
import { BootSplash } from "./BootSplash"
import { IsolatedBoundary } from "./ErrorBoundary"
import { confirmRequiredPluginRisk, isRequiredPlugin } from "../utils/plugin-risk"
import { McpServersSection } from "./McpServersSection"

interface PluginsViewProps {
  client: EngineApiClient
  isAdmin: boolean
  currentUserId?: string
  quotas?: UserQuotas
  onOpenPluginSettings?: (pluginId: string) => void
  onOpenAgentSettings?: () => void
}

type GitHubSearchSortOption = "stars" | "updated" | "relevance" | "forks"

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
      ? "w-9 h-9 rounded-xl text-sm"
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

  const initials =
    (name || "LG")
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

function isDefaultLessgravityPlugin(hp: HarnessNativePlugin): boolean {
  if (hp.isDefaultPlugin) return true
  const slug = (hp.slug || "").toLowerCase()
  const src = (hp.sourceUrl || "").toLowerCase()
  return (
    slug === "lessgravity-harness-plugin" ||
    slug === "lessgravity" ||
    src.includes("lesgravity/lessgravity-harness-plugin") ||
    src.includes("lessgravity/lessgravity-harness-plugin")
  )
}

function parseExtraArgsInput(raw: string): string[] {
  const args: string[] = []
  const re = /"([^"]*)"|'([^']*)'|(\S+)/g
  let m: RegExpExecArray | null
  while ((m = re.exec(raw)) !== null) {
    const token = m[1] ?? m[2] ?? m[3] ?? ""
    if (token) args.push(token)
  }
  return args
}

function formatExtraArgs(args: unknown): string {
  if (Array.isArray(args)) {
    return args
      .map((a) => String(a ?? "").trim())
      .filter(Boolean)
      .map((a) => (/\s/.test(a) ? `"${a.replace(/"/g, '\\"')}"` : a))
      .join(" ")
  }
  return typeof args === "string" ? args : ""
}

function parseExtraEnvInput(raw: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith("#")) continue
    const eqIdx = trimmed.indexOf("=")
    if (eqIdx <= 0) continue
    const key = trimmed.slice(0, eqIdx).trim()
    const val = trimmed.slice(eqIdx + 1)
    if (key) out[key] = val
  }
  return out
}

function formatExtraEnv(env: unknown): string {
  if (!env || typeof env !== "object" || Array.isArray(env)) return ""
  return Object.entries(env as Record<string, unknown>)
    .filter(([k]) => Boolean(k.trim()))
    .map(([k, v]) => `${k}=${v ?? ""}`)
    .join("\n")
}

function formatShortDate(iso?: string): string {
  if (!iso) return ""
  const ts = Date.parse(iso)
  if (!Number.isFinite(ts)) return ""
  return new Date(ts).toLocaleDateString(getLocale())
}

function extractVanillaPluginTags(p: InstalledPlugin): string[] {
  const tags = new Set<string>()
  const raw = p.manifest as Record<string, unknown> | undefined
  if (raw) {
    for (const key of ["tags", "keywords"] as const) {
      const val = raw[key]
      if (Array.isArray(val)) {
        for (const item of val) {
          if (typeof item === "string" && item.trim()) tags.add(item.trim().toLowerCase())
        }
      }
    }
  }
  return Array.from(tags).slice(0, 6)
}

export function PluginsView({
  client,
  isAdmin,
  currentUserId,
  quotas: _quotas,
  onOpenPluginSettings,
  onOpenAgentSettings,
}: PluginsViewProps) {
  const { L, locale } = useI18n()
  const [allowUserServerPlugins, setAllowUserServerPlugins] = useState(false)
  const [allowUserHarnesses, setAllowUserHarnesses] = useState(false)
  const isElectron = Boolean(window.lessgravityDesktop)

  const [plugins, setPlugins] = useState<InstalledPlugin[]>([])
  const [harnesses, setHarnesses] = useState<HarnessRecord[]>([])
  const [loading, setLoading] = useState(true)
  const [searchQuery, setSearchQuery] = useState("")

  // Container expand/collapse state
  const [vanillaExpanded, setVanillaExpanded] = useState(true)
  const [expandedHarnesses, setExpandedHarnesses] = useState<Record<string, boolean>>({})

  // Native Lessgravity plugin installer drawer (with sort + pagination)
  const [showVanillaInstall, setShowVanillaInstall] = useState(false)
  const [vanillaRepoUrl, setVanillaRepoUrl] = useState("")
  const [vanillaScope, setVanillaScope] = useState<PluginInstallScope>(isAdmin ? "global" : "user")
  const [installingVanilla, setInstallingVanilla] = useState(false)
  const [vanillaGhQuery, setVanillaGhQuery] = useState("")
  const [vanillaGhSort, setVanillaGhSort] = useState<GitHubSearchSortOption>("stars")
  const [vanillaGhPage, setVanillaGhPage] = useState(1)
  const [vanillaGhHasMore, setVanillaGhHasMore] = useState(false)
  const [vanillaGhResults, setVanillaGhResults] = useState<GitHubRepoSearchItem[]>([])
  const [vanillaGhLoading, setVanillaGhLoading] = useState(false)
  const [vanillaGhLoadingMore, setVanillaGhLoadingMore] = useState(false)
  const [installingVanillaRepo, setInstallingVanillaRepo] = useState<string | null>(null)

  // Per-harness native plugin installer drawer (`harnessId` or null, with sort + pagination)
  const [pluginDrawerHarnessId, setPluginDrawerHarnessId] = useState<ExternalHarnessId | null>(null)
  const [harnessRepoUrl, setHarnessRepoUrl] = useState("")
  const [installingHarnessPluginUrl, setInstallingHarnessPluginUrl] = useState<string | null>(null)
  const [harnessGhQuery, setHarnessGhQuery] = useState("")
  const [harnessGhSort, setHarnessGhSort] = useState<GitHubSearchSortOption>("stars")
  const [harnessGhPage, setHarnessGhPage] = useState(1)
  const [harnessGhHasMore, setHarnessGhHasMore] = useState(false)
  const [harnessGhResults, setHarnessGhResults] = useState<GitHubRepoSearchItem[]>([])
  const [harnessGhLoading, setHarnessGhLoading] = useState(false)
  const [harnessGhLoadingMore, setHarnessGhLoadingMore] = useState(false)

  // Harness Native Plugin Settings / Inspector Modal
  const [inspectModal, setInspectModal] = useState<{
    harnessId: ExternalHarnessId
    harnessName: string
    plugin: HarnessNativePlugin
    loading: boolean
    details: HarnessPluginDetails | null
    configDraft: string
    saving: boolean
    showFiles: boolean
  } | null>(null)

  // Harness Settings Modal (defaultTarget, autoAttachDefaultPlugin, extraArgs, extraEnv, customBinaryPath)
  const [harnessSettingsModal, setHarnessSettingsModal] = useState<{
    harness: HarnessRecord
    loading: boolean
    saving: boolean
    defaultTarget: HarnessSettingsExecutionTarget
    autoAttachDefaultPlugin: boolean
    extraArgsDraft: string
    extraEnvDraft: string
    customBinaryPath: string
  } | null>(null)

  // Harness Delete / Uninstall Modal (Engine / PC npm uninstall / Hide PC / All)
  const [uninstallModalHarness, setUninstallModalHarness] = useState<HarnessRecord | null>(null)
  const [uninstallingScope, setUninstallingScope] = useState<string | null>(null)
  const [restoringDefaultHarnessId, setRestoringDefaultHarnessId] = useState<ExternalHarnessId | null>(null)

  // Busy flags
  const [checkingUpdates, setCheckingUpdates] = useState(false)
  const [updatingAll, setUpdatingAll] = useState(false)
  const [busyPluginId, setBusyPluginId] = useState<string | null>(null)
  const [busyHarnessId, setBusyHarnessId] = useState<string | null>(null)
  const [busyHarnessPluginId, setBusyHarnessPluginId] = useState<string | null>(null)

  async function refreshAll(silent = false) {
    if (!silent) setLoading(true)
    try {
      const [plgRes, harRes, settingsRes] = await Promise.all([
        client.get<{ plugins: InstalledPlugin[] }>("/api/plugins"),
        client.get<{ harnesses: HarnessRecord[] }>("/api/harnesses").catch(() => ({ harnesses: [] })),
        client.get<Partial<ServerSettings>>("/api/settings").catch(() => null),
      ])
      setAllowUserServerPlugins(settingsRes?.allowUserServerPlugins === true)
      setAllowUserHarnesses(settingsRes?.allowUserHarnesses === true)
      setPlugins(Array.isArray(plgRes.plugins) ? plgRes.plugins : [])
      const nextHarnesses = Array.isArray(harRes.harnesses) ? harRes.harnesses : []
      setHarnesses(nextHarnesses)
      setExpandedHarnesses((prev) => {
        const next = { ...prev }
        for (const h of nextHarnesses) {
          if ((h.installed || h.pcAvailable) && !h.builtin && next[h.id] === undefined) {
            next[h.id] = true
          }
        }
        return next
      })
    } catch (err) {
      if (!silent) toast.error(err, L("Не удалось загрузить плагины и харнессы", "Failed to load plugins and harnesses"))
    } finally {
      if (!silent) setLoading(false)
    }
  }

  useEffect(() => {
    refreshAll().catch(() => {})
    return client.subscribeEvents((ev) => {
      if (
        ev.type === "plugins.updated" ||
        ev.type === "harnesses.updated" ||
        ev.type === "pc_bridge.status" ||
        ev.type === "settings.updated"
      ) {
        refreshAll(true).catch(() => {})
      }
    })
  }, [client])

  // --- Derived lists ---
  const filteredVanillaPlugins = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    if (!q) return plugins
    return plugins.filter((p) => {
      const tags = extractVanillaPluginTags(p)
      const caps = p.capabilities || []
      return (
        p.name.toLowerCase().includes(q) ||
        p.slug.toLowerCase().includes(q) ||
        p.description.toLowerCase().includes(q) ||
        p.author.toLowerCase().includes(q) ||
        tags.some((t) => t.includes(q)) ||
        caps.some((c) => c.toLowerCase().includes(q))
      )
    })
  }, [plugins, searchQuery])

  const externalHarnesses = useMemo(() => harnesses.filter((h) => !h.builtin), [harnesses])

  const installedHarnesses = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    return externalHarnesses
      .filter((h) => h.installed || h.pcAvailable)
      .filter((h) => {
        if (!q) return true
        if (h.name.toLowerCase().includes(q) || h.id.toLowerCase().includes(q)) return true
        if ("lessgravity-harness-plugin".includes(q)) return true
        return h.plugins.some(
          (p) =>
            p.name.toLowerCase().includes(q) ||
            p.description.toLowerCase().includes(q) ||
            p.slug.toLowerCase().includes(q) ||
            (p.tags || []).some((t) => t.toLowerCase().includes(q))
        )
      })
  }, [externalHarnesses, searchQuery])

  const availableHarnesses = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    return externalHarnesses
      .filter((h) => !h.installed && !h.pcAvailable)
      .filter((h) => {
        if (!q) return true
        return (
          h.name.toLowerCase().includes(q) ||
          h.id.toLowerCase().includes(q) ||
          (h.npmPackage || "").toLowerCase().includes(q)
        )
      })
  }, [externalHarnesses, searchQuery])

  const pluginUpdatesCount = plugins.filter((p) => p.updateMeta?.updateAvailable && p.canEdit !== false).length
  const harnessUpdatesCount = isAdmin
    ? installedHarnesses.filter((h) => h.installed && h.updateAvailable).length
    : 0
  const totalUpdatesCount = pluginUpdatesCount + harnessUpdatesCount

  // --- Global Update Check & Update All ---
  async function handleCheckAllUpdates() {
    setCheckingUpdates(true)
    const tid = toast.loading(
      isAdmin
        ? L("Проверка обновлений плагинов и харнессов...", "Checking plugin and harness updates...")
        : L("Проверка обновлений плагинов...", "Checking plugin updates...")
    )
    try {
      const [plgRes, harRes] = await Promise.all([
        client.post<{ checked: number; updatesAvailable: number }>("/api/plugins/check-updates").catch(() => ({
          checked: 0,
          updatesAvailable: 0,
        })),
        isAdmin
          ? client.post<{ harnesses: HarnessRecord[] }>("/api/harnesses/check-updates").catch(() => ({ harnesses: [] }))
          : Promise.resolve({ harnesses: [] as HarnessRecord[] }),
      ])
      await refreshAll(true)
      const harUpdates = isAdmin
        ? (harRes.harnesses || []).filter((h) => h.installed && h.updateAvailable).length
        : 0
      const total = (plgRes.updatesAvailable || 0) + harUpdates
      toast.success(
        total > 0
          ? isAdmin
            ? L(
                `Найдено обновлений: ${total} (плагины: ${plgRes.updatesAvailable || 0}, харнессы: ${harUpdates})`,
                `Updates found: ${total} (plugins: ${plgRes.updatesAvailable || 0}, harnesses: ${harUpdates})`
              )
            : L(`Найдено обновлений плагинов: ${total}`, `Plugin updates found: ${total}`)
          : isAdmin
            ? L("Все плагины и харнессы актуальны", "All plugins and harnesses are up to date")
            : L("Все плагины актуальны", "All plugins are up to date"),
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
    const tid = toast.loading(
      isAdmin
        ? L("Обновление плагинов и харнессов...", "Updating plugins and harnesses...")
        : L("Обновление плагинов...", "Updating plugins...")
    )
    try {
      let updatedCount = 0
      if (pluginUpdatesCount > 0) {
        const res = await client.post<{ updated?: number; updatedCount?: number }>("/api/plugins/update-all")
        updatedCount += res.updatedCount ?? res.updated ?? 0
      }
      if (isAdmin) {
        for (const h of installedHarnesses.filter((x) => x.installed && x.updateAvailable)) {
          await client.post(`/api/harnesses/${h.id}/update`)
          updatedCount++
        }
      }
      await refreshAll(true)
      toast.success(L(`Обновлено компонентов: ${updatedCount}`, `Components updated: ${updatedCount}`), { id: tid })
    } catch (err) {
      toast.error(err, { id: tid })
    } finally {
      setUpdatingAll(false)
    }
  }

  // --- Native Lessgravity (Vanilla) Plugin Actions ---
  async function handleToggleVanillaPlugin(plugin: InstalledPlugin) {
    const wasActive = plugin.enabled && plugin.userEnabledOverride !== false
    if (wasActive && !confirmRequiredPluginRisk(plugin, "disable")) return
    setBusyPluginId(plugin.id)
    try {
      if (plugin.canEdit !== false) {
        await client.patch(`/api/plugins/${plugin.id}`, {
          enabled: !plugin.enabled,
          ...(wasActive ? { confirmRisk: true } : {}),
        })
      } else {
        await client.patch(`/api/plugins/${plugin.id}/user-settings`, {
          enabledOverride: !wasActive,
          ...(wasActive ? { confirmRisk: true } : {}),
        })
      }
      await refreshAll(true)
    } catch (err) {
      toast.error(err, L("Не удалось переключить плагин", "Failed to toggle plugin"))
    } finally {
      setBusyPluginId(null)
    }
  }

  async function handleToggleVanillaAutoUpdate(plugin: InstalledPlugin) {
    if (plugin.canEdit === false) return
    const next = plugin.autoUpdate === false
    setBusyPluginId(plugin.id)
    try {
      await client.patch(`/api/plugins/${plugin.id}`, { autoUpdate: next })
      setPlugins((prev) => prev.map((x) => (x.id === plugin.id ? { ...x, autoUpdate: next } : x)))
      toast.success(
        next
          ? L(`Автообновление «${plugin.name}» включено`, `Auto-update for "${plugin.name}" enabled`)
          : L(`Автообновление «${plugin.name}» выключено`, `Auto-update for "${plugin.name}" disabled`)
      )
    } catch (err) {
      toast.error(err, L("Не удалось изменить автообновление", "Failed to update auto-update setting"))
    } finally {
      setBusyPluginId(null)
    }
  }

  async function handleUpdateVanillaPlugin(plugin: InstalledPlugin) {
    setBusyPluginId(plugin.id)
    const tid = toast.loading(L(`Обновление «${plugin.name}»...`, `Updating "${plugin.name}"...`))
    try {
      const res = await client.post<{ previousVersion: string; newVersion: string }>(
        `/api/plugins/${plugin.id}/update`
      )
      await refreshAll(true)
      toast.success(
        L(
          `«${plugin.name}» обновлён: v${res.previousVersion} → v${res.newVersion}`,
          `"${plugin.name}" updated: v${res.previousVersion} → v${res.newVersion}`
        ),
        { id: tid }
      )
    } catch (err) {
      toast.error(err, { id: tid })
    } finally {
      setBusyPluginId(null)
    }
  }

  async function handleDeleteVanillaPlugin(plugin: InstalledPlugin) {
    if (isRequiredPlugin(plugin)) {
      if (!confirmRequiredPluginRisk(plugin, "delete")) return
    } else if (
      !window.confirm(L(`Удалить плагин Lessgravity «${plugin.name}»?`, `Delete Lessgravity plugin "${plugin.name}"?`))
    ) {
      return
    }
    setBusyPluginId(plugin.id)
    try {
      await client.del(`/api/plugins/${plugin.id}${isRequiredPlugin(plugin) ? "?confirmRisk=1" : ""}`)
      await window.lessgravityDesktop?.pluginsDesktopRemoveAssets?.(plugin.id).catch(() => {})
      await refreshAll(true)
      toast.success(L(`Плагин «${plugin.name}» удалён`, `Plugin "${plugin.name}" deleted`))
    } catch (err) {
      toast.error(err, L("Не удалось удалить плагин", "Failed to delete plugin"))
    } finally {
      setBusyPluginId(null)
    }
  }

  async function handleInstallVanillaFromGitHub(repoSpec?: string) {
    const target = (repoSpec ?? vanillaRepoUrl).trim()
    if (!target) return
    setInstallingVanilla(true)
    if (repoSpec) setInstallingVanillaRepo(repoSpec)
    const tid = toast.loading(
      L(`Установка плагина Lessgravity из ${target}...`, `Installing Lessgravity plugin from ${target}...`)
    )
    try {
      const res = await client.post<{ plugin: InstalledPlugin }>("/api/plugins/import-github", {
        repoUrl: target,
        scope: vanillaScope,
        isShared: vanillaScope === "global",
      })
      if (!repoSpec) setVanillaRepoUrl("")
      await refreshAll(true)
      toast.success(
        L(
          `Установлен плагин «${res.plugin.name}» (v${res.plugin.version})`,
          `Installed plugin "${res.plugin.name}" (v${res.plugin.version})`
        ),
        { id: tid }
      )
    } catch (err) {
      toast.error(err, { id: tid })
    } finally {
      setInstallingVanilla(false)
      setInstallingVanillaRepo(null)
    }
  }

  async function handlePickVanillaFolder() {
    if (!window.lessgravityDesktop?.pickFolder || !window.lessgravityDesktop?.pluginsReadFolder) return
    const folder = await window.lessgravityDesktop.pickFolder(
      undefined,
      L("Выберите папку нативного плагина Lessgravity", "Select native Lessgravity plugin folder")
    )
    if (!folder) return
    setInstallingVanilla(true)
    const tid = toast.loading(
      L("Чтение и установка локального плагина Lessgravity...", "Reading and installing local Lessgravity plugin...")
    )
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
      toast.success(L(`Установлен плагин «${res.plugin.name}»`, `Installed plugin "${res.plugin.name}"`), { id: tid })
    } catch (err) {
      toast.error(err, { id: tid })
    } finally {
      setInstallingVanilla(false)
    }
  }

  async function handleSearchVanillaGitHub(
    query = vanillaGhQuery,
    sort: GitHubSearchSortOption = vanillaGhSort,
    page = 1,
    append = false
  ) {
    if (append) setVanillaGhLoadingMore(true)
    else setVanillaGhLoading(true)
    try {
      const res = await client.get<{
        items?: GitHubRepoSearchItem[]
        results?: GitHubRepoSearchItem[]
        hasMore?: boolean
      }>(
        `/api/plugins/github-search?q=${encodeURIComponent(query.trim())}&sort=${encodeURIComponent(sort)}&page=${page}&perPage=12`
      )
      const incoming = Array.isArray(res.items)
        ? res.items
        : Array.isArray(res.results)
          ? res.results
          : []
      setVanillaGhPage(page)
      setVanillaGhHasMore(Boolean(res.hasMore))
      setVanillaGhResults((prev) => {
        if (!append) return incoming
        const seen = new Set(prev.map((x) => x.fullName.toLowerCase()))
        return [...prev, ...incoming.filter((x) => !seen.has(x.fullName.toLowerCase()))]
      })
    } catch (err) {
      toast.error(err, L("Ошибка поиска плагинов Lessgravity на GitHub", "Failed to search Lessgravity plugins on GitHub"))
    } finally {
      setVanillaGhLoading(false)
      setVanillaGhLoadingMore(false)
    }
  }

  // --- Harness Install / Update / Uninstall Actions ---
  async function handleInstallHarness(h: HarnessRecord) {
    setBusyHarnessId(h.id)
    const tid = toast.loading(L(`Установка «${h.name}» (${h.npmPackage})...`, `Installing "${h.name}" (${h.npmPackage})...`))
    try {
      const res = await client.post<{ harness: HarnessRecord }>(`/api/harnesses/${h.id}/install`)
      await refreshAll(true)
      setExpandedHarnesses((prev) => ({ ...prev, [h.id]: true }))
      toast.success(
        L(
          `«${h.name}» установлен${res.harness?.installedVersion ? ` (v${res.harness.installedVersion})` : ""}`,
          `"${h.name}" installed${res.harness?.installedVersion ? ` (v${res.harness.installedVersion})` : ""}`
        ),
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
    const tid = toast.loading(L(`Обновление «${h.name}»...`, `Updating "${h.name}"...`))
    try {
      const res = await client.post<{ harness: HarnessRecord }>(`/api/harnesses/${h.id}/update`)
      await refreshAll(true)
      toast.success(
        L(
          `«${h.name}» обновлён до v${res.harness?.installedVersion || "latest"}`,
          `"${h.name}" updated to v${res.harness?.installedVersion || "latest"}`
        ),
        { id: tid }
      )
    } catch (err) {
      toast.error(err, { id: tid })
      await refreshAll(true)
    } finally {
      setBusyHarnessId(null)
    }
  }

  async function handleUninstallHarnessWithScope(
    h: HarnessRecord,
    scope: "engine" | "pc" | "hide_pc" | "all"
  ) {
    setUninstallingScope(scope)
    setBusyHarnessId(h.id)
    const labelMap: Record<typeof scope, string> = {
      engine: L(`Удаление «${h.name}» с Engine...`, `Removing "${h.name}" from Engine...`),
      pc: L(`Удаление «${h.name}» с ПК (npm uninstall -g)...`, `Uninstalling "${h.name}" from PC (npm uninstall -g)...`),
      hide_pc: L(`Скрытие «${h.name}» (ПК) в Lessgravity...`, `Hiding "${h.name}" (PC) in Lessgravity...`),
      all: L(`Удаление «${h.name}» с Engine и ПК...`, `Removing "${h.name}" from Engine and PC...`),
    }
    const tid = toast.loading(labelMap[scope])
    try {
      await client.del(`/api/harnesses/${h.id}?scope=${encodeURIComponent(scope)}`)
      if (pluginDrawerHarnessId === h.id) setPluginDrawerHarnessId(null)
      setUninstallModalHarness(null)
      await refreshAll(true)
      const doneMap: Record<typeof scope, string> = {
        engine: L(`Харнесс «${h.name}» удалён с Engine`, `Harness "${h.name}" removed from Engine`),
        pc: L(`Харнесс «${h.name}» удалён с ПК`, `Harness "${h.name}" uninstalled from PC`),
        hide_pc: L(`Харнесс «${h.name}» скрыт с ПК в Lessgravity`, `Harness "${h.name}" hidden from PC in Lessgravity`),
        all: L(`Харнесс «${h.name}» удалён с Engine и ПК`, `Harness "${h.name}" removed from Engine and PC`),
      }
      toast.success(doneMap[scope], { id: tid })
    } catch (err) {
      toast.error(err, { id: tid })
    } finally {
      setUninstallingScope(null)
      setBusyHarnessId(null)
    }
  }

  async function handleOpenHarnessSettings(h: HarnessRecord) {
    setHarnessSettingsModal({
      harness: h,
      loading: true,
      saving: false,
      defaultTarget: h.settings?.defaultTarget || "auto",
      autoAttachDefaultPlugin: h.settings?.autoAttachDefaultPlugin !== false,
      extraArgsDraft: formatExtraArgs(h.settings?.extraArgs),
      extraEnvDraft: formatExtraEnv(h.settings?.extraEnv),
      customBinaryPath: h.settings?.customBinaryPath || "",
    })
    try {
      const res = await client.get<
        { settings?: Partial<HarnessSettings> & { executionTarget?: string } } &
          Partial<HarnessSettings> & { executionTarget?: string }
      >(`/api/harnesses/${h.id}/settings`)
      const s = res?.settings && typeof res.settings === "object" ? res.settings : res
      const targetRaw = s?.defaultTarget ?? s?.executionTarget
      const defaultTarget: HarnessSettingsExecutionTarget =
        targetRaw === "pc" || targetRaw === "engine" || targetRaw === "auto" ? targetRaw : "auto"
      setHarnessSettingsModal((prev) =>
        prev && prev.harness.id === h.id
          ? {
              ...prev,
              loading: false,
              defaultTarget,
              autoAttachDefaultPlugin: s?.autoAttachDefaultPlugin !== false,
              extraArgsDraft: formatExtraArgs(s?.extraArgs),
              extraEnvDraft: formatExtraEnv(s?.extraEnv),
              customBinaryPath: typeof s?.customBinaryPath === "string" ? s.customBinaryPath : "",
            }
          : prev
      )
    } catch (err) {
      toast.error(err, L("Не удалось загрузить настройки харнесса", "Failed to load harness settings"))
      setHarnessSettingsModal((prev) => (prev && prev.harness.id === h.id ? { ...prev, loading: false } : prev))
    }
  }

  async function handleSaveHarnessSettings() {
    if (!harnessSettingsModal) return
    const targetId = harnessSettingsModal.harness.id
    setHarnessSettingsModal((prev) => (prev ? { ...prev, saving: true } : null))
    try {
      await client.patch(`/api/harnesses/${targetId}/settings`, {
        defaultTarget: harnessSettingsModal.defaultTarget,
        autoAttachDefaultPlugin: harnessSettingsModal.autoAttachDefaultPlugin,
        extraArgs: parseExtraArgsInput(harnessSettingsModal.extraArgsDraft),
        extraEnv: parseExtraEnvInput(harnessSettingsModal.extraEnvDraft),
        customBinaryPath: harnessSettingsModal.customBinaryPath.trim(),
      })
      await refreshAll(true)
      toast.success(
        L(`Настройки «${harnessSettingsModal.harness.name}» сохранены`, `Settings for "${harnessSettingsModal.harness.name}" saved`)
      )
      setHarnessSettingsModal(null)
    } catch (err) {
      toast.error(err, L("Не удалось сохранить настройки харнесса", "Failed to save harness settings"))
      setHarnessSettingsModal((prev) => (prev ? { ...prev, saving: false } : null))
    }
  }

  async function handleInstallDefaultHarnessPlugin(harnessId: ExternalHarnessId, harnessName: string) {
    setRestoringDefaultHarnessId(harnessId)
    const tid = toast.loading(
      L(
        `Установка встроенного плагина Lessgravity для ${harnessName}...`,
        `Installing built-in Lessgravity plugin for ${harnessName}...`
      )
    )
    try {
      await client.post(`/api/harnesses/${harnessId}/plugins/install-default`)
      await refreshAll(true)
      toast.success(
        L(
          `Встроенный плагин Lessgravity установлен для ${harnessName}`,
          `Built-in Lessgravity plugin installed for ${harnessName}`
        ),
        { id: tid }
      )
    } catch (err) {
      toast.error(err, { id: tid })
    } finally {
      setRestoringDefaultHarnessId(null)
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
    setHarnessGhPage(1)
    setHarnessGhHasMore(false)
    setHarnessGhResults([])
    await handleSearchHarnessPlugins(harnessId, "", harnessGhSort, 1, false)
  }

  async function handleSearchHarnessPlugins(
    harnessId: ExternalHarnessId,
    query: string,
    sort: GitHubSearchSortOption = harnessGhSort,
    page = 1,
    append = false
  ) {
    if (append) setHarnessGhLoadingMore(true)
    else setHarnessGhLoading(true)
    try {
      const apiSort = sort === "relevance" ? "best-match" : sort
      const res = await client.get<{
        items?: GitHubRepoSearchItem[]
        results?: GitHubRepoSearchItem[]
        hasMore?: boolean
      }>(
        `/api/harnesses/${harnessId}/plugins/search?q=${encodeURIComponent(query.trim())}&sort=${encodeURIComponent(apiSort)}&page=${page}`
      )
      const incoming = Array.isArray(res.items)
        ? res.items
        : Array.isArray(res.results)
          ? res.results
          : []
      setHarnessGhPage(page)
      setHarnessGhHasMore(Boolean(res.hasMore))
      setHarnessGhResults((prev) => {
        if (!append) return incoming
        const seen = new Set(prev.map((x) => x.fullName.toLowerCase()))
        return [...prev, ...incoming.filter((x) => !seen.has(x.fullName.toLowerCase()))]
      })
    } catch (err) {
      toast.error(err, L("Ошибка поиска плагинов на GitHub", "Failed to search plugins on GitHub"))
    } finally {
      setHarnessGhLoading(false)
      setHarnessGhLoadingMore(false)
    }
  }

  async function handleInstallHarnessPlugin(harnessId: ExternalHarnessId, repoSpec?: string) {
    const target = (repoSpec ?? harnessRepoUrl).trim()
    if (!target) return
    setInstallingHarnessPluginUrl(target)
    const tid = toast.loading(L(`Установка плагина в ${harnessId}...`, `Installing plugin into ${harnessId}...`))
    try {
      const res = await client.post<{ plugin: HarnessNativePlugin }>(
        `/api/harnesses/${harnessId}/plugins/import-github`,
        { repoUrl: target }
      )
      if (!repoSpec) setHarnessRepoUrl("")
      await refreshAll(true)
      toast.success(L(`Плагин «${res.plugin.name}» установлен`, `Plugin "${res.plugin.name}" installed`), { id: tid })
    } catch (err) {
      toast.error(err, { id: tid })
    } finally {
      setInstallingHarnessPluginUrl(null)
    }
  }

  async function handleToggleHarnessPlugin(harnessId: ExternalHarnessId, plugin: HarnessNativePlugin) {
    setBusyHarnessPluginId(plugin.id)
    try {
      const res = await client.patch<{ plugin: HarnessNativePlugin }>(
        `/api/harnesses/${harnessId}/plugins/${plugin.id}`,
        { enabled: !plugin.enabled }
      )
      await refreshAll(true)
      if (inspectModal && inspectModal.plugin.id === plugin.id && res.plugin) {
        setInspectModal((prev) => (prev ? { ...prev, plugin: res.plugin } : null))
      }
    } catch (err) {
      toast.error(err, L("Не удалось переключить плагин", "Failed to toggle plugin"))
    } finally {
      setBusyHarnessPluginId(null)
    }
  }

  async function handleUpdateHarnessPlugin(harnessId: ExternalHarnessId, plugin: HarnessNativePlugin) {
    setBusyHarnessPluginId(plugin.id)
    const tid = toast.loading(L(`Обновление «${plugin.name}»...`, `Updating "${plugin.name}"...`))
    try {
      await client.post(`/api/harnesses/${harnessId}/plugins/${plugin.id}/update`)
      await refreshAll(true)
      if (inspectModal && inspectModal.plugin.id === plugin.id) {
        await handleOpenHarnessPluginSettings(harnessId, inspectModal.harnessName, plugin)
      }
      toast.success(L(`Плагин «${plugin.name}» обновлён`, `Plugin "${plugin.name}" updated`), { id: tid })
    } catch (err) {
      toast.error(err, { id: tid })
    } finally {
      setBusyHarnessPluginId(null)
    }
  }

  async function handleDeleteHarnessPlugin(harnessId: ExternalHarnessId, plugin: HarnessNativePlugin) {
    if (!window.confirm(L(`Удалить плагин «${plugin.name}»?`, `Delete plugin "${plugin.name}"?`))) return
    setBusyHarnessPluginId(plugin.id)
    try {
      await client.del(`/api/harnesses/${harnessId}/plugins/${plugin.id}`)
      if (inspectModal?.plugin.id === plugin.id) setInspectModal(null)
      await refreshAll(true)
      toast.success(L(`Плагин «${plugin.name}» удалён`, `Plugin "${plugin.name}" deleted`))
    } catch (err) {
      toast.error(err, L("Не удалось удалить плагин", "Failed to delete plugin"))
    } finally {
      setBusyHarnessPluginId(null)
    }
  }

  async function handleOpenHarnessPluginSettings(
    harnessId: ExternalHarnessId,
    harnessName: string,
    plugin: HarnessNativePlugin
  ) {
    setInspectModal({
      harnessId,
      harnessName,
      plugin,
      loading: true,
      details: null,
      configDraft: "",
      saving: false,
      showFiles: false,
    })
    try {
      const details = await client.get<HarnessPluginDetails>(
        `/api/harnesses/${harnessId}/plugins/${plugin.id}/details`
      )
      setInspectModal((prev) =>
        prev && prev.plugin.id === plugin.id
          ? {
              ...prev,
              loading: false,
              plugin: details.plugin,
              details,
              configDraft: details.configContent || "",
            }
          : prev
      )
    } catch (err) {
      toast.error(err, L("Не удалось загрузить детали плагина", "Failed to load plugin details"))
      setInspectModal((prev) => (prev ? { ...prev, loading: false } : null))
    }
  }

  async function handleSaveHarnessPluginConfig() {
    if (!inspectModal) return
    try {
      JSON.parse(inspectModal.configDraft)
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err)
      toast.error(L(`Ошибка синтаксиса JSON: ${detail}`, `JSON syntax error: ${detail}`))
      return
    }
    setInspectModal((prev) => (prev ? { ...prev, saving: true } : null))
    try {
      const updated = await client.patch<HarnessPluginDetails>(
        `/api/harnesses/${inspectModal.harnessId}/plugins/${inspectModal.plugin.id}/config`,
        {
          configContent: inspectModal.configDraft,
          configFilePath: inspectModal.details?.configFilePath || undefined,
        }
      )
      setInspectModal((prev) =>
        prev
          ? {
              ...prev,
              saving: false,
              plugin: updated.plugin,
              details: updated,
              configDraft: updated.configContent || prev.configDraft,
            }
          : null
      )
      await refreshAll(true)
      toast.success(L("Конфигурация плагина сохранена", "Plugin configuration saved"))
    } catch (err) {
      toast.error(err, L("Не удалось сохранить конфигурацию", "Failed to save configuration"))
      setInspectModal((prev) => (prev ? { ...prev, saving: false } : null))
    }
  }

  function renderGitHubRepoCard(
    repo: GitHubRepoSearchItem,
    opts: {
      already: boolean
      installing: boolean
      accent: "indigo" | "emerald"
      onInstall: () => void
    }
  ) {
    const hoverText = opts.accent === "emerald" ? "hover:text-emerald-300" : "hover:text-indigo-300"
    const installBtn =
      opts.accent === "emerald"
        ? "bg-emerald-600/85 hover:bg-emerald-500 text-white"
        : "bg-indigo-600/85 hover:bg-indigo-500 text-white"
    const updatedLabel = formatShortDate(repo.updatedAt)

    return (
      <div
        key={repo.fullName}
        className="rounded-xl border border-white/[0.07] bg-white/[0.025] p-2.5 flex items-start justify-between gap-2.5"
      >
        <div className="flex items-start gap-2.5 min-w-0 flex-1">
          <RepoIcon iconUrl={repo.iconUrl} name={repo.name} size="sm" />
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5 flex-wrap">
              <button
                type="button"
                onClick={() => openExternalUrl(repo.htmlUrl || repo.url)}
                className={`text-xs font-semibold text-white ${hoverText} truncate cursor-pointer text-left`}
              >
                {repo.name}
              </button>
              <span
                className="inline-flex items-center gap-0.5 text-[10px] text-amber-300/90 shrink-0"
                title={L("Звёзды", "Stars")}
              >
                <Star className="w-2.5 h-2.5" />
                {repo.stars.toLocaleString(locale)}
              </span>
              {(repo.forks || 0) > 0 && (
                <span
                  className="inline-flex items-center gap-0.5 text-[10px] text-zinc-400 shrink-0"
                  title={L("Форки", "Forks")}
                >
                  <GitFork className="w-2.5 h-2.5" />
                  {(repo.forks || 0).toLocaleString(locale)}
                </span>
              )}
              {updatedLabel && (
                <span
                  className="inline-flex items-center gap-0.5 text-[10px] text-zinc-500 shrink-0"
                  title={L("Обновлён", "Updated")}
                >
                  <Clock className="w-2.5 h-2.5" />
                  {updatedLabel}
                </span>
              )}
            </div>
            <div className="text-[10px] text-zinc-500 truncate">{repo.fullName}</div>
            {repo.description && (
              <p className="text-[11px] text-zinc-400 line-clamp-2 mt-0.5 leading-snug">{repo.description}</p>
            )}
            {Array.isArray(repo.topics) && repo.topics.length > 0 && (
              <div className="flex flex-wrap gap-1 mt-1.5">
                {repo.topics.slice(0, 6).map((topic) => (
                  <span
                    key={topic}
                    className="px-1.5 py-0.5 rounded bg-white/[0.05] border border-white/[0.06] text-[9.5px] text-zinc-400 font-mono"
                  >
                    #{topic}
                  </span>
                ))}
              </div>
            )}
          </div>
        </div>
        <button
          type="button"
          disabled={opts.already || opts.installing}
          onClick={opts.onInstall}
          className={`shrink-0 px-2.5 py-1 rounded-lg text-[11px] font-semibold cursor-pointer transition ${
            opts.already
              ? "bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 cursor-default"
              : installBtn
          }`}
        >
          {opts.already ? (
            <span className="inline-flex items-center gap-1">
              <Check className="w-3 h-3" /> {L("Установлен", "Installed")}
            </span>
          ) : opts.installing ? (
            <Loader2 className="w-3 h-3 animate-spin" />
          ) : (
            L("Установить", "Install")
          )}
        </button>
      </div>
    )
  }

  if (loading && plugins.length === 0 && harnesses.length === 0) {
    return (
      <BootSplash
        variant="panel"
        title={L("Плагины и харнессы", "Plugins & Harnesses")}
        subtitle={L("Загрузка плагинов и оболочек...", "Loading plugins and harnesses...")}
        className="h-full"
      />
    )
  }

  return (
    <div className="h-full overflow-y-auto px-3.5 sm:px-6 py-4 sm:py-5 space-y-4 sm:space-y-5">
      {/* Page Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-xl bg-gradient-to-br from-indigo-500/25 via-violet-500/20 to-cyan-500/25 border border-indigo-400/30 flex items-center justify-center">
            <Puzzle className="w-4 h-4 text-indigo-200" />
          </div>
          <h1 className="text-base font-bold text-white tracking-tight">
            {L("Плагины, MCP и Харнессы", "Plugins, MCP & Harnesses")}
          </h1>
          <span className="px-2 py-0.5 rounded-md bg-white/[0.05] text-[10.5px] font-mono text-zinc-400">
            {L(
              `${plugins.length + installedHarnesses.reduce((acc, h) => acc + h.plugins.length, 0)} плаг.`,
              `${plugins.length + installedHarnesses.reduce((acc, h) => acc + h.plugins.length, 0)} plugins`
            )}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
          <div className="relative flex-1 sm:flex-initial min-w-0">
            <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={L("Поиск по названию или тегам...", "Search by name or tags...")}
              className="pl-8 pr-3 py-1.5 w-full sm:w-56 rounded-xl bg-white/[0.04] border border-white/[0.08] text-xs text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-indigo-500/50"
            />
          </div>

          <button
            type="button"
            disabled={checkingUpdates}
            onClick={() => handleCheckAllUpdates()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white/[0.05] hover:bg-white/[0.09] border border-white/[0.08] text-xs font-medium text-zinc-200 transition cursor-pointer disabled:opacity-50"
          >
            {checkingUpdates ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
            <span>{L("Проверить обновления", "Check Updates")}</span>
          </button>

          {totalUpdatesCount > 0 && (
            <button
              type="button"
              disabled={updatingAll}
              onClick={() => handleUpdateAll()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-sky-500/20 hover:bg-sky-500/30 border border-sky-400/35 text-xs font-semibold text-sky-200 transition cursor-pointer disabled:opacity-50"
            >
              {updatingAll ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <ArrowUpCircle className="w-3.5 h-3.5" />}
              <span>{L(`Обновить все (${totalUpdatesCount})`, `Update All (${totalUpdatesCount})`)}</span>
            </button>
          )}
        </div>
      </div>

      {loading ? (
        <BootSplash
          variant="panel"
          title={L("Плагины и харнессы", "Plugins & Harnesses")}
          subtitle={L("Загрузка плагинов и оболочек...", "Loading plugins and harnesses...")}
        />
      ) : (
        <div className="space-y-5">
          {/* =================================================================
              SECTION 1: LESSGRAVITY (VANILLA) NATIVE CONTAINER CARD
             ================================================================= */}
          <div className="rounded-2xl border border-indigo-500/25 bg-[#10121d]/90 shadow-lg shadow-black/25 overflow-hidden">
            {/* Compact Single-Row Container Header (no verbose description) */}
            <div className="px-4 py-3 flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.06] bg-gradient-to-r from-indigo-500/[0.08] via-violet-500/[0.04] to-transparent">
              <div className="flex items-center gap-2.5 min-w-0">
                <button
                  type="button"
                  onClick={() => setVanillaExpanded((v) => !v)}
                  className="p-1 rounded-lg hover:bg-white/[0.07] text-zinc-400 cursor-pointer"
                  title={vanillaExpanded ? L("Свернуть", "Collapse") : L("Развернуть", "Expand")}
                >
                  {vanillaExpanded ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
                </button>
                <RepoIcon name="Lessgravity Vanilla" size="lg" fallbackKind="vanilla" />
                <div className="flex items-center gap-2 flex-wrap min-w-0">
                  <h2 className="text-sm font-bold text-white">Lessgravity · Vanilla</h2>
                  <span className="px-2 py-0.5 rounded-md bg-indigo-500/20 border border-indigo-400/35 text-[10px] font-semibold text-indigo-200">
                    {L("Базовый", "Built-in")}
                  </span>
                  <span className="px-2 py-0.5 rounded-md bg-white/[0.06] text-[10px] font-mono text-zinc-300">
                    {L(`${plugins.length} плаг.`, `${plugins.length} plugins`)}
                  </span>
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0 flex-wrap">
                {onOpenAgentSettings && (
                  <button
                    type="button"
                    onClick={() => onOpenAgentSettings()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white/[0.05] hover:bg-violet-500/20 border border-white/[0.08] hover:border-violet-500/35 text-xs font-medium text-zinc-200 transition cursor-pointer"
                    title={L("Настройки встроенного агента Vanilla", "Built-in Vanilla agent settings")}
                  >
                    <Settings2 className="w-3.5 h-3.5 text-violet-300" />
                    <span>{L("Настройки", "Settings")}</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    const next = !showVanillaInstall
                    setShowVanillaInstall(next)
                    setVanillaExpanded(true)
                    if (next && vanillaGhResults.length === 0) {
                      handleSearchVanillaGitHub("", vanillaGhSort, 1, false).catch(() => {})
                    }
                  }}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold transition cursor-pointer border shrink-0 ${
                    showVanillaInstall
                      ? "bg-indigo-600 border-indigo-400/50 text-white"
                      : "bg-indigo-500/15 hover:bg-indigo-500/25 border-indigo-400/35 text-indigo-200"
                  }`}
                >
                  {showVanillaInstall ? <X className="w-3.5 h-3.5" /> : <Plus className="w-3.5 h-3.5" />}
                  <span>{L("Установить плагин", "Install Plugin")}</span>
                </button>
              </div>
            </div>

            {vanillaExpanded && (
              <div className="p-4 space-y-4">
                {/* Inline Native Lessgravity Plugin Installer Drawer */}
                {showVanillaInstall && (
                  <div className="rounded-xl border border-indigo-500/30 bg-[#0b0d16] p-3.5 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="text-xs font-semibold text-indigo-200 flex items-center gap-1.5">
                        <Github className="w-3.5 h-3.5" />
                        <span>{L("GitHub или локальная папка", "GitHub or Local Folder")}</span>
                      </div>
                      {!isAdmin && !allowUserServerPlugins && (
                        <span
                          className="px-2 py-0.5 rounded-md bg-white/[0.04] border border-white/[0.07] text-[10.5px] text-zinc-400"
                          title={L(
                            "Администратор ограничил серверные и кроссплатформенные плагины для обычных пользователей",
                            "The administrator restricted server and cross-platform plugins for regular users"
                          )}
                        >
                          {L("Только sandbox-плагины", "Sandbox plugins only")}
                        </span>
                      )}
                      {isAdmin && (
                        <div className="inline-flex rounded-lg bg-white/[0.04] p-0.5 border border-white/[0.07]">
                          <button
                            type="button"
                            onClick={() => setVanillaScope("global")}
                            className={`px-2 py-0.5 rounded-md text-[10.5px] font-medium cursor-pointer ${
                              vanillaScope === "global" ? "bg-emerald-500/20 text-emerald-200" : "text-zinc-400"
                            }`}
                          >
                            {L("Для всех", "Global")}
                          </button>
                          <button
                            type="button"
                            onClick={() => setVanillaScope("user")}
                            className={`px-2 py-0.5 rounded-md text-[10.5px] font-medium cursor-pointer ${
                              vanillaScope === "user" ? "bg-violet-500/20 text-violet-200" : "text-zinc-400"
                            }`}
                          >
                            {L("Для себя", "Personal")}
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
                        placeholder={L("https://github.com/owner/repo или owner/repo", "https://github.com/owner/repo or owner/repo")}
                        className="flex-1 min-w-0 w-full sm:w-auto sm:min-w-[240px] px-3 py-1.5 rounded-xl bg-white/[0.04] border border-white/[0.09] text-xs text-white placeholder:text-zinc-500 focus:outline-none focus:border-indigo-500/50"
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
                        <span>{L("Установить", "Install")}</span>
                      </button>
                      {isElectron && (
                        <button
                          type="button"
                          disabled={installingVanilla}
                          onClick={() => handlePickVanillaFolder()}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white/[0.06] hover:bg-white/[0.1] border border-white/[0.08] text-xs font-medium text-zinc-200 cursor-pointer disabled:opacity-50"
                        >
                          <FolderOpen className="w-3.5 h-3.5 text-cyan-300" />
                          <span>{L("Из папки", "From Folder")}</span>
                        </button>
                      )}
                    </div>

                    {/* Native Lessgravity GitHub Search with Sort & Pagination */}
                    <div className="pt-2 border-t border-white/[0.06] space-y-2.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <input
                          value={vanillaGhQuery}
                          onChange={(e) => setVanillaGhQuery(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") {
                              handleSearchVanillaGitHub(vanillaGhQuery, vanillaGhSort, 1, false)
                            }
                          }}
                          placeholder={L("Поиск плагинов Lessgravity на GitHub...", "Search Lessgravity plugins on GitHub...")}
                          className="flex-1 min-w-0 w-full sm:w-auto sm:min-w-[200px] px-3 py-1.5 rounded-xl bg-white/[0.03] border border-white/[0.07] text-xs text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-indigo-500/40"
                        />
                        <div
                          className="inline-flex items-center gap-1.5 rounded-xl bg-white/[0.03] border border-white/[0.08] px-2.5 py-1.5 text-xs text-zinc-200"
                          title={L("Сортировка результатов", "Sort results")}
                        >
                          <ArrowUpDown className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
                          <select
                            value={vanillaGhSort}
                            onChange={(e) => {
                              const nextSort = e.target.value as GitHubSearchSortOption
                              setVanillaGhSort(nextSort)
                              handleSearchVanillaGitHub(vanillaGhQuery, nextSort, 1, false).catch(() => {})
                            }}
                            className="bg-transparent text-xs text-zinc-100 focus:outline-none cursor-pointer"
                          >
                            <option value="stars" className="bg-[#0e101a]">{L("По звёздам", "Most stars")}</option>
                            <option value="updated" className="bg-[#0e101a]">{L("По обновлению", "Recently updated")}</option>
                            <option value="relevance" className="bg-[#0e101a]">{L("По релевантности", "Most relevant")}</option>
                            <option value="forks" className="bg-[#0e101a]">{L("По форкам", "Most forks")}</option>
                          </select>
                        </div>
                        <button
                          type="button"
                          disabled={vanillaGhLoading}
                          onClick={() => handleSearchVanillaGitHub(vanillaGhQuery, vanillaGhSort, 1, false)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white/[0.06] hover:bg-white/[0.1] text-xs font-medium text-zinc-200 cursor-pointer"
                        >
                          {vanillaGhLoading ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Search className="w-3.5 h-3.5" />
                          )}
                          <span>{L("Найти", "Search")}</span>
                        </button>
                      </div>

                      {vanillaGhResults.length > 0 && (
                        <div className="space-y-2">
                          <div className="grid grid-cols-1 md:grid-cols-2 gap-2 max-h-72 overflow-y-auto pr-1">
                            {vanillaGhResults.map((repo) => {
                              const already = plugins.some(
                                (p) =>
                                  p.sourceUrl?.toLowerCase().includes(repo.fullName.toLowerCase()) ||
                                  p.slug.toLowerCase() === repo.name.toLowerCase()
                              )
                              return renderGitHubRepoCard(repo, {
                                already,
                                installing: installingVanillaRepo === repo.fullName,
                                accent: "indigo",
                                onInstall: () => handleInstallVanillaFromGitHub(repo.fullName),
                              })
                            })}
                          </div>
                          {vanillaGhHasMore && (
                            <div className="flex justify-center pt-1">
                              <button
                                type="button"
                                disabled={vanillaGhLoadingMore}
                                onClick={() =>
                                  handleSearchVanillaGitHub(vanillaGhQuery, vanillaGhSort, vanillaGhPage + 1, true)
                                }
                                className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.08] text-[11px] text-zinc-300 cursor-pointer disabled:opacity-50"
                              >
                                {vanillaGhLoadingMore && <Loader2 className="w-3 h-3 animate-spin" />}
                                <span>{L("Загрузить ещё", "Load more")}</span>
                              </button>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                )}

                {/* Nested Native Lessgravity Plugin Cards */}
                {filteredVanillaPlugins.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-white/[0.08] bg-white/[0.015] p-5 text-center text-xs text-zinc-500">
                    {L("Плагины не найдены", "No plugins found")}
                  </div>
                ) : (
                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
                    {filteredVanillaPlugins.map((p) => (
                      <IsolatedBoundary
                        key={p.id}
                        sectionName={L(`Плагин «${String(p.name || p.id)}»`, `Plugin "${String(p.name || p.id)}"`)}
                        compact
                        extraAction={
                          p.source !== "builtin" && p.canDelete !== false
                            ? {
                                label: L("Удалить плагин", "Delete plugin"),
                                danger: true,
                                onClick: () => {
                                  void handleDeleteVanillaPlugin(p)
                                },
                              }
                            : undefined
                        }
                        render={() => {
                          const rtKey: PluginRuntimeTarget = p.runtime || "sandbox"
                          const rt = RUNTIME_BADGE[rtKey] || RUNTIME_BADGE.sandbox
                          const effectiveActive = p.enabled && p.userEnabledOverride !== false
                          const isPersonal = p.scope === "user" || !p.isShared
                          const iconUrl = p.iconUrl || p.manifest?.icon || null
                          const hasUpdate = Boolean(p.updateMeta?.updateAvailable && p.canEdit !== false)
                          const isBusy = busyPluginId === p.id
                          const caps = Array.isArray(p.capabilities) ? p.capabilities : []
                          const extraTags = extractVanillaPluginTags(p)
                          const isGitHub = p.source === "github" || Boolean(p.sourceUrl?.includes("github.com"))
                          const skillsCount = Array.isArray(p.skills) ? p.skills.length : 0
                          const rulesCount = Array.isArray(p.rules) ? p.rules.length : 0
                          const mcpCount = Array.isArray(p.mcpServers) ? p.mcpServers.length : 0
                          const agentsCount = Array.isArray(p.agents) ? p.agents.length : 0
                          const schemaCount = Array.isArray(p.settingsSchema) ? p.settingsSchema.length : 0

                          return (
                        <div
                          className={`rounded-xl border p-3.5 transition flex flex-col justify-between gap-2.5 ${
                            effectiveActive
                              ? "border-white/[0.1] bg-[#141726]/90"
                              : "border-white/[0.05] bg-[#0e101a]/70 opacity-75"
                          }`}
                        >
                          <div className="flex items-start gap-3 min-w-0">
                            <RepoIcon iconUrl={iconUrl} name={String(p.name || p.id)} size="md" />
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <span className="text-sm font-semibold text-white truncate">{String(p.name || p.id)}</span>
                                <span className="px-1.5 py-0.5 rounded bg-white/[0.07] font-mono text-[10px] text-zinc-300">
                                  v{String(p.version || "1.0")}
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
                                  {isPersonal ? L("Личный", "Personal") : L("Общий", "Shared")}
                                </span>
                                {isRequiredPlugin(p) && (
                                  <span
                                    title={p.manifest?.riskWarning || L("Обязательный плагин", "Required plugin")}
                                    className="px-1.5 py-0.5 rounded border border-amber-500/30 bg-amber-500/10 text-amber-200 text-[10px] font-medium"
                                  >
                                    {L("Обязательный", "Required")}
                                  </span>
                                )}
                                {p.runtimeStatus?.state === "running" && (
                                  <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300 text-[10px]">
                                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                                    {L("Работает", "Running")}
                                  </span>
                                )}
                                {p.runtimeStatus?.state === "error" && (
                                  <span className="px-1.5 py-0.5 rounded bg-rose-500/15 text-rose-300 text-[10px]">
                                    {L("Ошибка", "Error")}
                                  </span>
                                )}
                              </div>
                              {typeof p.description === "string" && p.description.trim() && (
                                <p className="text-xs text-zinc-400 mt-1 line-clamp-2 leading-relaxed">
                                  {p.description.trim()}
                                </p>
                              )}

                              {/* Capability & Tag Pills */}
                              <div className="flex flex-wrap items-center gap-1.5 mt-2 text-[10px]">
                                {skillsCount > 0 && (
                                  <span className="px-1.5 py-0.5 rounded-md bg-white/[0.05] border border-white/[0.07] text-zinc-300">
                                    {L(`Скиллов: ${skillsCount}`, `Skills: ${skillsCount}`)}
                                  </span>
                                )}
                                {rulesCount > 0 && (
                                  <span className="px-1.5 py-0.5 rounded-md bg-white/[0.05] border border-white/[0.07] text-zinc-300">
                                    {L(`Правил: ${rulesCount}`, `Rules: ${rulesCount}`)}
                                  </span>
                                )}
                                {mcpCount > 0 && (
                                  <span className="px-1.5 py-0.5 rounded-md bg-cyan-500/10 border border-cyan-500/25 text-cyan-300">
                                    MCP: {mcpCount}
                                  </span>
                                )}
                                {agentsCount > 0 && (
                                  <span className="px-1.5 py-0.5 rounded-md bg-indigo-500/10 border border-indigo-500/25 text-indigo-300">
                                    {L(`Агентов: ${agentsCount}`, `Agents: ${agentsCount}`)}
                                  </span>
                                )}
                                {caps.includes("service") && (
                                  <span className="px-1.5 py-0.5 rounded-md bg-emerald-500/10 border border-emerald-500/25 text-emerald-300">
                                    {L("Сервис 24/7", "24/7 Service")}
                                  </span>
                                )}
                                {caps.includes("provider") && (
                                  <span className="px-1.5 py-0.5 rounded-md bg-amber-500/10 border border-amber-500/25 text-amber-300">
                                    {L("Провайдер", "Provider")}
                                  </span>
                                )}
                                {caps.includes("routes") && (
                                  <span className="px-1.5 py-0.5 rounded-md bg-sky-500/10 border border-sky-500/25 text-sky-300">
                                    API / Webhooks
                                  </span>
                                )}
                                {caps.includes("desktop") && (
                                  <span className="px-1.5 py-0.5 rounded-md bg-cyan-500/10 border border-cyan-500/25 text-cyan-300">
                                    Desktop
                                  </span>
                                )}
                                {schemaCount > 0 && (
                                  <span className="px-1.5 py-0.5 rounded-md bg-violet-500/10 border border-violet-500/25 text-violet-300">
                                    {L(`Настроек: ${schemaCount}`, `Settings: ${schemaCount}`)}
                                  </span>
                                )}
                                {extraTags.map((tag) => (
                                  <span
                                    key={tag}
                                    className="px-1.5 py-0.5 rounded-md bg-white/[0.04] border border-white/[0.06] text-zinc-400 font-mono"
                                  >
                                    #{tag}
                                  </span>
                                ))}
                              </div>

                              <div className="flex items-center gap-2 mt-1.5 text-[10.5px] text-zinc-500 flex-wrap">
                                {p.author && <span>@{p.author}</span>}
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

                          {(() => {
                            const canManageVanilla =
                              isAdmin ||
                              (p.canEdit !== false &&
                                (!p.ownerUserId || !currentUserId || p.ownerUserId === currentUserId))
                            return (
                              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-white/[0.06]">
                                <div className="flex items-center gap-1.5 flex-wrap">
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

                                  {onOpenPluginSettings && canManageVanilla && (
                                    <button
                                      type="button"
                                      onClick={() => onOpenPluginSettings(p.id)}
                                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white/[0.05] hover:bg-violet-500/20 border border-white/[0.08] hover:border-violet-500/35 text-[11px] text-zinc-200 cursor-pointer transition"
                                      title={L("Настройки плагина", "Plugin settings")}
                                    >
                                      <Settings2 className="w-3 h-3 text-violet-300" />
                                      <span>{L("Настройки", "Settings")}</span>
                                    </button>
                                  )}

                                  {hasUpdate && canManageVanilla && (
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

                                  {canManageVanilla && isGitHub && (
                                    <button
                                      type="button"
                                      disabled={isBusy}
                                      onClick={() => handleToggleVanillaAutoUpdate(p)}
                                      title={
                                        p.autoUpdate === false
                                          ? L("Автообновление выключено (нажмите, чтобы включить)", "Auto-update disabled (click to enable)")
                                          : L("Автообновление включено (нажмите, чтобы выключить)", "Auto-update enabled (click to disable)")
                                      }
                                      className={`px-2 py-1 rounded-lg text-[10px] font-medium border cursor-pointer transition ${
                                        p.autoUpdate === false
                                          ? "bg-zinc-800/80 border-white/[0.08] text-zinc-500"
                                          : p.effectiveAutoUpdate === false
                                            ? "bg-amber-500/10 border-amber-500/25 text-amber-300"
                                            : "bg-emerald-500/10 border-emerald-500/25 text-emerald-300"
                                      }`}
                                    >
                                      {p.autoUpdate === false
                                        ? L("Авто: ВЫКЛ", "Auto: OFF")
                                        : p.effectiveAutoUpdate === false
                                          ? L("Авто: пауза", "Auto: paused")
                                          : L("Авто: ВКЛ", "Auto: ON")}
                                    </button>
                                  )}
                                </div>

                                {p.canDelete !== false && canManageVanilla && p.source !== "builtin" && (
                                  <button
                                    type="button"
                                    disabled={isBusy}
                                    onClick={() => handleDeleteVanillaPlugin(p)}
                                    className="p-1.5 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 text-rose-300 cursor-pointer"
                                    title={L("Удалить плагин", "Delete plugin")}
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                )}
                              </div>
                            )
                          })()}
                        </div>
                          )
                        }}
                      />
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* =================================================================
              SECTION 1B: STANDALONE MCP SERVERS (DIRECT, WITHOUT PLUGINS)
             ================================================================= */}
          <McpServersSection
            client={client}
            isAdmin={isAdmin}
            currentUserId={currentUserId}
            searchQuery={searchQuery}
          />

          {/* =================================================================
              SECTION 2: INSTALLED HARNESSES (CONTAINER CARDS WITH NESTED PLUGINS)
             ================================================================= */}
          {(isAdmin || allowUserHarnesses) && installedHarnesses.length > 0 && (
            <div className="space-y-4">
              <div className="flex items-center gap-2">
                <Cpu className="w-4 h-4 text-emerald-400" />
                <h2 className="text-sm font-bold text-white">
                  {L(`Установленные харнессы (${installedHarnesses.length})`, `Installed Harnesses (${installedHarnesses.length})`)}
                </h2>
              </div>

              {installedHarnesses.map((h) => {
                const extId = h.id as ExternalHarnessId
                const isExpanded = expandedHarnesses[h.id] !== false
                const isDrawerOpen = pluginDrawerHarnessId === extId
                const isPcOnly = !h.installed && Boolean(h.pcAvailable)
                const isInstalling = busyHarnessId === h.id || h.installStatus === "installing"
                const isBusy = busyHarnessId === h.id || h.installStatus === "updating" || h.installStatus === "installing"
                const proto = PROTOCOL_BADGE[h.protocol] || PROTOCOL_BADGE.native
                const hasDefaultPlugin = h.plugins.some(isDefaultLessgravityPlugin)
                const sortedPlugins = [...h.plugins].sort((a, b) => {
                  const ad = isDefaultLessgravityPlugin(a) ? 0 : 1
                  const bd = isDefaultLessgravityPlugin(b) ? 0 : 1
                  return ad - bd
                })

                return (
                  <div
                    key={h.id}
                    className={`rounded-2xl border bg-[#10131e]/95 shadow-lg shadow-black/25 overflow-hidden ${
                      isPcOnly ? "border-cyan-500/25" : "border-emerald-500/25"
                    }`}
                  >
                    {/* Compact Single-Row Harness Container Header (no unnecessary descriptions!) */}
                    <div
                      className={`px-4 py-3 flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.06] bg-gradient-to-r ${
                        isPcOnly
                          ? "from-cyan-500/[0.08] via-sky-500/[0.03] to-transparent"
                          : "from-emerald-500/[0.08] via-teal-500/[0.03] to-transparent"
                      }`}
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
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
                        <div className="flex items-center gap-2 flex-wrap min-w-0">
                          <h3 className="text-sm font-bold text-white">{h.name}</h3>
                          {h.installed && h.installedVersion ? (
                            <span className="px-1.5 py-0.5 rounded bg-white/[0.07] font-mono text-[10px] text-zinc-200">
                              v{h.installedVersion}
                            </span>
                          ) : isPcOnly && h.pcVersion ? (
                            <span
                              className="px-1.5 py-0.5 rounded bg-white/[0.07] font-mono text-[10px] text-zinc-200 max-w-[160px] truncate"
                              title={h.pcVersion}
                            >
                              {h.pcVersion}
                            </span>
                          ) : null}
                          <span className={`px-1.5 py-0.5 rounded border text-[10px] font-medium ${proto.cls}`}>
                            {proto.label}
                          </span>
                          {h.installed && (
                            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300 text-[10px] font-medium">
                              <Box className="w-2.5 h-2.5" />
                              Engine
                            </span>
                          )}
                          {h.pcAvailable && (
                            <span
                              className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-medium ${
                                isPcOnly
                                  ? "bg-cyan-500/20 border border-cyan-400/35 text-cyan-200"
                                  : "bg-cyan-500/15 text-cyan-300"
                              }`}
                              title={
                                h.pcVersion
                                  ? L(`На ПК: ${h.pcVersion}`, `On PC: ${h.pcVersion}`)
                                  : L("Обнаружен на ПК через PC Bridge", "Detected on PC via PC Bridge")
                              }
                            >
                              <Monitor className="w-2.5 h-2.5" />
                              {L("На ПК", "On PC")}
                            </span>
                          )}
                          <span className="px-1.5 py-0.5 rounded bg-white/[0.05] text-[10px] font-mono text-zinc-400">
                            {L(`${h.plugins.length} плаг.`, `${h.plugins.length} plugins`)}
                          </span>
                          {h.githubRepo && (
                            <button
                              type="button"
                              onClick={() => openExternalUrl(`https://github.com/${h.githubRepo}`)}
                              className="inline-flex items-center gap-0.5 text-[11px] text-emerald-300/75 hover:text-emerald-200 cursor-pointer"
                            >
                              <span>{h.githubRepo}</span>
                              <ExternalLink className="w-2.5 h-2.5" />
                            </button>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center gap-2 shrink-0 flex-wrap">
                        {isAdmin ? (
                          <>
                            {isPcOnly && (
                              <button
                                type="button"
                                disabled={isInstalling}
                                onClick={() => handleInstallHarness(h)}
                                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white/[0.06] hover:bg-emerald-600/80 border border-white/[0.1] hover:border-emerald-400/40 text-xs font-medium text-zinc-200 hover:text-white transition cursor-pointer disabled:opacity-50"
                                title={L(
                                  `Также установить ${h.name} на сервер Engine (песочница)`,
                                  `Also install ${h.name} on the Engine server (sandbox)`
                                )}
                              >
                                {isInstalling ? (
                                  <>
                                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                    <span>{L("Установка...", "Installing...")}</span>
                                  </>
                                ) : (
                                  <>
                                    <Download className="w-3.5 h-3.5" />
                                    <span>{L("На Engine", "To Engine")}</span>
                                  </>
                                )}
                              </button>
                            )}

                            {h.installed && h.updateAvailable && (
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
                                <span>v{h.latestVersion || "new"}</span>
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
                              <span>{L(`Плагин для ${h.shortName}`, `Plugin for ${h.shortName}`)}</span>
                            </button>

                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => handleOpenHarnessSettings(h)}
                              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-white/[0.05] hover:bg-violet-500/20 border border-white/[0.08] hover:border-violet-500/35 text-xs font-medium text-zinc-200 transition cursor-pointer disabled:opacity-50"
                              title={L(`Настройки харнесса ${h.name}`, `${h.name} harness settings`)}
                            >
                              <Settings2 className="w-3.5 h-3.5 text-violet-300" />
                              <span>{L("Настройки", "Settings")}</span>
                            </button>

                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => setUninstallModalHarness(h)}
                              className="p-1.5 rounded-xl bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/20 text-rose-300 cursor-pointer disabled:opacity-50 transition"
                              title={L(`Удалить ${h.name}`, `Remove ${h.name}`)}
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </>
                        ) : (
                          <span className="px-2 py-0.5 rounded-lg bg-white/[0.04] border border-white/[0.06] text-[10.5px] text-zinc-500">
                            {L("Только просмотр", "View only")}
                          </span>
                        )}
                      </div>
                    </div>

                    {isExpanded && (
                      <div className="p-4 space-y-4">
                        {h.installError && h.installStatus === "error" && (
                          <div className="px-3 py-2 rounded-xl bg-rose-500/10 border border-rose-500/25 text-[11px] text-rose-300 line-clamp-2">
                            {h.installError}
                          </div>
                        )}
                        {/* Inline Native Plugin Installer Drawer INSIDE this Harness Card */}
                        {isDrawerOpen && (
                          <div className="rounded-xl border border-emerald-500/30 bg-[#0b0e16] p-3.5 space-y-3">
                            <div className="flex flex-wrap items-center gap-2">
                              <input
                                value={harnessRepoUrl}
                                onChange={(e) => setHarnessRepoUrl(e.target.value)}
                                onKeyDown={(e) => {
                                  if (e.key === "Enter" && harnessRepoUrl.trim()) {
                                    handleInstallHarnessPlugin(extId)
                                  }
                                }}
                                placeholder={L(
                                  "https://github.com/owner/repo или owner/repo",
                                  "https://github.com/owner/repo or owner/repo"
                                )}
                                className="flex-1 min-w-0 w-full sm:w-auto sm:min-w-[240px] px-3 py-1.5 rounded-xl bg-white/[0.04] border border-white/[0.09] text-xs text-white placeholder:text-zinc-500 focus:outline-none focus:border-emerald-500/50"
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
                                <span>{L("Установить", "Install")}</span>
                              </button>
                            </div>

                            {/* Native GitHub Search for THIS Harness with Sort & Pagination */}
                            <div className="pt-2 border-t border-white/[0.06] space-y-2.5">
                              <div className="flex flex-wrap items-center gap-2">
                                <input
                                  value={harnessGhQuery}
                                  onChange={(e) => setHarnessGhQuery(e.target.value)}
                                  onKeyDown={(e) => {
                                    if (e.key === "Enter") {
                                      handleSearchHarnessPlugins(extId, harnessGhQuery, harnessGhSort, 1, false)
                                    }
                                  }}
                                  placeholder={L(
                                    `Поиск плагинов и скиллов для ${h.name} на GitHub...`,
                                    `Search plugins and skills for ${h.name} on GitHub...`
                                  )}
                                  className="flex-1 min-w-0 w-full sm:w-auto sm:min-w-[200px] px-3 py-1.5 rounded-xl bg-white/[0.03] border border-white/[0.07] text-xs text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-emerald-500/40"
                                />
                                <div
                                  className="inline-flex items-center gap-1.5 rounded-xl bg-white/[0.03] border border-white/[0.08] px-2.5 py-1.5 text-xs text-zinc-200"
                                  title={L("Сортировка результатов", "Sort results")}
                                >
                                  <ArrowUpDown className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
                                  <select
                                    value={harnessGhSort}
                                    onChange={(e) => {
                                      const nextSort = e.target.value as GitHubSearchSortOption
                                      setHarnessGhSort(nextSort)
                                      handleSearchHarnessPlugins(extId, harnessGhQuery, nextSort, 1, false).catch(() => {})
                                    }}
                                    className="bg-transparent text-xs text-zinc-100 focus:outline-none cursor-pointer"
                                  >
                                    <option value="stars" className="bg-[#0e101a]">{L("По звёздам", "Most stars")}</option>
                                    <option value="updated" className="bg-[#0e101a]">{L("По обновлению", "Recently updated")}</option>
                                    <option value="relevance" className="bg-[#0e101a]">{L("По релевантности", "Most relevant")}</option>
                                    <option value="forks" className="bg-[#0e101a]">{L("По форкам", "Most forks")}</option>
                                  </select>
                                </div>
                                <button
                                  type="button"
                                  disabled={harnessGhLoading}
                                  onClick={() =>
                                    handleSearchHarnessPlugins(extId, harnessGhQuery, harnessGhSort, 1, false)
                                  }
                                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white/[0.06] hover:bg-white/[0.1] text-xs font-medium text-zinc-200 cursor-pointer"
                                >
                                  {harnessGhLoading ? (
                                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                  ) : (
                                    <Search className="w-3.5 h-3.5" />
                                  )}
                                  <span>{L("Найти", "Search")}</span>
                                </button>
                              </div>

                              {harnessGhResults.length > 0 && (
                                <div className="space-y-2">
                                  <div className="grid grid-cols-1 md:grid-cols-2 gap-2 max-h-72 overflow-y-auto pr-1">
                                    {harnessGhResults.map((repo) => {
                                      const already = h.plugins.some(
                                        (hp) =>
                                          hp.sourceUrl?.toLowerCase().includes(repo.fullName.toLowerCase()) ||
                                          hp.slug.toLowerCase() === repo.name.toLowerCase()
                                      )
                                      return renderGitHubRepoCard(repo, {
                                        already,
                                        installing: installingHarnessPluginUrl === repo.fullName,
                                        accent: "emerald",
                                        onInstall: () => handleInstallHarnessPlugin(extId, repo.fullName),
                                      })
                                    })}
                                  </div>
                                  {harnessGhHasMore && (
                                    <div className="flex justify-center pt-1">
                                      <button
                                        type="button"
                                        disabled={harnessGhLoadingMore}
                                        onClick={() =>
                                          handleSearchHarnessPlugins(
                                            extId,
                                            harnessGhQuery,
                                            harnessGhSort,
                                            harnessGhPage + 1,
                                            true
                                          )
                                        }
                                        className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.08] text-[11px] text-zinc-300 cursor-pointer disabled:opacity-50"
                                      >
                                        {harnessGhLoadingMore && <Loader2 className="w-3 h-3 animate-spin" />}
                                        <span>{L("Загрузить ещё", "Load more")}</span>
                                      </button>
                                    </div>
                                  )}
                                </div>
                              )}
                            </div>
                          </div>
                        )}

                        {/* Nested Native Plugin Plaques inside this Harness Container */}
                        {sortedPlugins.length === 0 ? (
                          <div className="rounded-xl border border-dashed border-white/[0.08] bg-white/[0.015] p-4 flex flex-col items-center justify-center gap-2.5 text-center">
                            <span className="text-xs text-zinc-500">
                              {L("Плагины не установлены", "No plugins installed")}
                            </span>
                            {isAdmin && !hasDefaultPlugin && (
                              <button
                                type="button"
                                disabled={restoringDefaultHarnessId === extId}
                                onClick={() => handleInstallDefaultHarnessPlugin(extId, h.name)}
                                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-500/15 hover:bg-indigo-500/25 border border-indigo-400/30 text-[11px] font-medium text-indigo-200 transition cursor-pointer disabled:opacity-50"
                              >
                                {restoringDefaultHarnessId === extId ? (
                                  <Loader2 className="w-3 h-3 animate-spin" />
                                ) : (
                                  <Sparkles className="w-3 h-3 text-indigo-300" />
                                )}
                                <span>
                                  {L("Восстановить встроенный плагин Lessgravity", "Restore built-in Lessgravity plugin")}
                                </span>
                              </button>
                            )}
                          </div>
                        ) : (
                          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                            {sortedPlugins.map((hp) => (
                              <IsolatedBoundary
                                key={hp.id}
                                sectionName={L(`Плагин «${String(hp.name || hp.id)}»`, `Plugin "${String(hp.name || hp.id)}"`)}
                                compact
                                extraAction={
                                  isAdmin
                                    ? {
                                        label: L("Удалить плагин", "Delete plugin"),
                                        danger: true,
                                        onClick: () => {
                                          void handleDeleteHarnessPlugin(extId, hp)
                                        },
                                      }
                                    : undefined
                                }
                                render={() => {
                                  const hpBusy = busyHarnessPluginId === hp.id
                                  const comps = hp.components
                                  const tags = (Array.isArray(hp.tags) ? hp.tags : []).slice(0, 6)
                                  const isDefault = isDefaultLessgravityPlugin(hp)

                                  return (
                                <div
                                  className={`rounded-xl border p-3 flex flex-col justify-between gap-2.5 transition ${
                                    hp.enabled
                                      ? isDefault
                                        ? "border-white/[0.16] bg-gradient-to-br from-[#212127] via-[#15151a] to-[#101014]"
                                        : "border-white/[0.09] bg-[#141825]"
                                      : "border-white/[0.05] bg-[#0e1019]/70 opacity-70"
                                  }`}
                                >
                                  <div className="flex items-start gap-2.5 min-w-0">
                                    <RepoIcon iconUrl={hp.iconUrl} name={hp.name} size="sm" fallbackKind={isDefault ? "vanilla" : "plugin"} />
                                    <div className="min-w-0 flex-1">
                                      <div className="flex items-center gap-1.5 flex-wrap">
                                        <span className="text-xs font-semibold text-white truncate">{hp.name}</span>
                                        <span className="px-1.5 py-0.5 rounded bg-white/[0.07] font-mono text-[9.5px] text-zinc-300">
                                          v{hp.version}
                                        </span>
                                        {isDefault && (
                                          <span
                                            className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-indigo-500/20 border border-indigo-400/35 text-indigo-200 text-[9.5px] font-semibold"
                                            title={L(
                                              "Встроенный плагин интеграции Lessgravity из GitHub — автоматически подключается к каждому харнессу",
                                              "Built-in Lessgravity integration plugin from GitHub — automatically attached to every harness"
                                            )}
                                          >
                                            <Sparkles className="w-2.5 h-2.5 text-indigo-300" />
                                            {L("Встроенный · Lessgravity", "Built-in · Lessgravity")}
                                          </span>
                                        )}
                                      </div>
                                      {hp.description && (
                                        <p className="text-[11px] text-zinc-400 mt-0.5 line-clamp-2 leading-snug">
                                          {hp.description}
                                        </p>
                                      )}

                                      {/* Component & Tag Pills */}
                                      {((comps &&
                                        (comps.skills > 0 ||
                                          comps.commands > 0 ||
                                          comps.hooks > 0 ||
                                          comps.mcpServers > 0 ||
                                          comps.agents > 0)) ||
                                        tags.length > 0) && (
                                        <div className="flex flex-wrap items-center gap-1 mt-1.5 text-[9.5px]">
                                          {comps && comps.skills > 0 && (
                                            <span className="px-1.5 py-0.5 rounded bg-white/[0.05] border border-white/[0.07] text-zinc-300">
                                              {L(`Скиллов: ${comps.skills}`, `Skills: ${comps.skills}`)}
                                            </span>
                                          )}
                                          {comps && comps.commands > 0 && (
                                            <span className="px-1.5 py-0.5 rounded bg-emerald-500/10 border border-emerald-500/25 text-emerald-300">
                                              {L(`Команд: ${comps.commands}`, `Commands: ${comps.commands}`)}
                                            </span>
                                          )}
                                          {comps && comps.hooks > 0 && (
                                            <span className="px-1.5 py-0.5 rounded bg-amber-500/10 border border-amber-500/25 text-amber-300">
                                              {L(`Хуков: ${comps.hooks}`, `Hooks: ${comps.hooks}`)}
                                            </span>
                                          )}
                                          {comps && comps.mcpServers > 0 && (
                                            <span className="px-1.5 py-0.5 rounded bg-cyan-500/10 border border-cyan-500/25 text-cyan-300">
                                              MCP: {comps.mcpServers}
                                            </span>
                                          )}
                                          {comps && comps.agents > 0 && (
                                            <span className="px-1.5 py-0.5 rounded bg-indigo-500/10 border border-indigo-500/25 text-indigo-300">
                                              {L(`Агентов: ${comps.agents}`, `Agents: ${comps.agents}`)}
                                            </span>
                                          )}
                                          {tags
                                            .filter((t) => !["skills", "commands", "hooks", "mcp", "agents"].includes(t))
                                            .map((t) => (
                                              <span
                                                key={t}
                                                className="px-1.5 py-0.5 rounded bg-white/[0.04] border border-white/[0.06] text-zinc-400 font-mono"
                                              >
                                                #{t}
                                              </span>
                                            ))}
                                        </div>
                                      )}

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
                                    {isAdmin ? (
                                      <>
                                        <div className="flex items-center gap-1.5">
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
                                          <button
                                            type="button"
                                            onClick={() => handleOpenHarnessPluginSettings(extId, h.name, hp)}
                                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-white/[0.05] hover:bg-violet-500/20 border border-white/[0.08] hover:border-violet-500/35 text-[10.5px] text-zinc-200 cursor-pointer transition"
                                            title={L("Настройки и конфигурация плагина", "Plugin settings and configuration")}
                                          >
                                            <Settings2 className="w-3 h-3 text-violet-300" />
                                            <span>{L("Настройки", "Settings")}</span>
                                          </button>
                                        </div>
                                        <div className="flex items-center gap-1">
                                          {hp.sourceUrl && (
                                            <button
                                              type="button"
                                              disabled={hpBusy}
                                              onClick={() => handleUpdateHarnessPlugin(extId, hp)}
                                              className="p-1 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] text-zinc-300 cursor-pointer"
                                              title={L("Обновить плагин из GitHub", "Update plugin from GitHub")}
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
                                            title={L("Удалить плагин", "Delete plugin")}
                                          >
                                            <Trash2 className="w-3 h-3" />
                                          </button>
                                        </div>
                                      </>
                                    ) : (
                                      <span
                                        className={`px-2 py-0.5 rounded-md border text-[10px] font-medium ${
                                          hp.enabled
                                            ? "bg-emerald-500/10 border-emerald-500/25 text-emerald-300"
                                            : "bg-white/[0.04] border-white/[0.06] text-zinc-500"
                                        }`}
                                      >
                                        {hp.enabled ? L("Активен", "Active") : L("Выключен", "Disabled")}
                                      </span>
                                    )}
                                  </div>
                                </div>
                                  )
                                }}
                              />
                            ))}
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
              SECTION 3: AVAILABLE HARNESSES CATALOG (COMPACT, ZERO FLUFF)
             ================================================================= */}
          {isAdmin && availableHarnesses.length > 0 && (
            <div className="space-y-3">
              <div className="flex items-center gap-2">
                <Globe className="w-4 h-4 text-sky-400" />
                <h2 className="text-sm font-bold text-white">{L("Подключить харнесс", "Add Harness")}</h2>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {availableHarnesses.map((h) => {
                  const isInstalling = busyHarnessId === h.id || h.installStatus === "installing"
                  const proto = PROTOCOL_BADGE[h.protocol] || PROTOCOL_BADGE.native
                  return (
                    <div
                      key={h.id}
                      className="rounded-2xl border border-white/[0.08] bg-[#11131e]/90 p-3.5 flex flex-col justify-between gap-2.5 hover:border-white/[0.14] transition"
                    >
                      <div className="flex items-center justify-between gap-3">
                        <div className="flex items-center gap-3 min-w-0">
                          <RepoIcon iconUrl={h.iconUrl} name={h.name} size="lg" fallbackKind="harness" />
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span className="text-sm font-bold text-white">{h.name}</span>
                              <span className={`px-1.5 py-0.5 rounded border text-[10px] font-medium ${proto.cls}`}>
                                {proto.label}
                              </span>
                              {h.pcAvailable && (
                                <span
                                  className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-cyan-500/15 text-cyan-300 text-[10px]"
                                  title={
                                    h.pcVersion
                                      ? L(`На ПК: ${h.pcVersion}`, `On PC: ${h.pcVersion}`)
                                      : L("Обнаружен на ПК", "Detected on PC")
                                  }
                                >
                                  <Laptop className="w-2.5 h-2.5" />
                                  {L("На ПК", "On PC")}
                                </span>
                              )}
                            </div>
                            <div className="flex items-center gap-2 mt-1 text-[10.5px] text-zinc-500 font-mono flex-wrap">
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
                          </div>
                        </div>

                        <button
                          type="button"
                          disabled={isInstalling}
                          onClick={() => handleInstallHarness(h)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-xs font-semibold text-white transition cursor-pointer disabled:opacity-60 shrink-0"
                        >
                          {isInstalling ? (
                            <>
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              <span>{L("Установка...", "Installing...")}</span>
                            </>
                          ) : (
                            <>
                              <Download className="w-3.5 h-3.5" />
                              <span>{L("Установить", "Install")}</span>
                            </>
                          )}
                        </button>
                      </div>

                      {h.installError && h.installStatus === "error" && (
                        <div className="px-2.5 py-1.5 rounded-lg bg-rose-500/10 border border-rose-500/25 text-[11px] text-rose-300 line-clamp-2">
                          {h.installError}
                        </div>
                      )}
                    </div>
                  )
                })}
              </div>
            </div>
          )}
        </div>
      )}

      {/* =================================================================
          HARNESS NATIVE PLUGIN SETTINGS & INSPECTOR MODAL
         ================================================================= */}
      {inspectModal && (
        <div
          className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-2.5 sm:p-4"
          onClick={() => setInspectModal(null)}
        >
          <div
            className="w-full max-w-2xl max-h-[90dvh] sm:max-h-[85dvh] rounded-2xl border border-white/[0.12] bg-[#10121e] shadow-2xl flex flex-col overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Modal Header */}
            <div className="px-5 py-3.5 border-b border-white/[0.08] flex items-center justify-between gap-3 bg-[#141728]">
              <div className="flex items-center gap-3 min-w-0">
                <RepoIcon iconUrl={inspectModal.plugin.iconUrl} name={inspectModal.plugin.name} size="md" />
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <h3 className="text-sm font-bold text-white truncate">{inspectModal.plugin.name}</h3>
                    <span className="px-1.5 py-0.5 rounded bg-white/[0.08] font-mono text-[10px] text-zinc-300">
                      v{inspectModal.plugin.version}
                    </span>
                    <span className="px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300 text-[10px] font-medium">
                      {inspectModal.harnessName}
                    </span>
                    {isDefaultLessgravityPlugin(inspectModal.plugin) && (
                      <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-indigo-500/20 border border-indigo-400/35 text-indigo-200 text-[10px] font-semibold">
                        <Sparkles className="w-2.5 h-2.5 text-indigo-300" />
                        {L("Встроенный · Lessgravity", "Built-in · Lessgravity")}
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-2 text-[11px] text-zinc-400 mt-0.5">
                    {inspectModal.plugin.author && <span>@{inspectModal.plugin.author}</span>}
                    {inspectModal.plugin.sourceUrl && (
                      <button
                        type="button"
                        onClick={() => openExternalUrl(inspectModal.plugin.sourceUrl)}
                        className="inline-flex items-center gap-0.5 text-emerald-300 hover:text-emerald-200 cursor-pointer"
                      >
                        <span>GitHub</span>
                        <ExternalLink className="w-3 h-3" />
                      </button>
                    )}
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setInspectModal(null)}
                className="p-1.5 rounded-lg hover:bg-white/[0.08] text-zinc-400 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Modal Body */}
            <div className="p-5 overflow-y-auto space-y-4 text-xs">
              {inspectModal.loading ? (
                <BootSplash
                  variant="compact"
                  title={L("Параметры плагина", "Plugin Settings")}
                  subtitle={L("Загрузка конфигурации...", "Loading configuration...")}
                />
              ) : (
                <>
                  {inspectModal.plugin.description && (
                    <p className="text-zinc-300 leading-relaxed">{inspectModal.plugin.description}</p>
                  )}

                  {/* Quick controls & path */}
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/[0.07] bg-white/[0.025] px-3 py-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <button
                        type="button"
                        disabled={busyHarnessPluginId === inspectModal.plugin.id}
                        onClick={() => handleToggleHarnessPlugin(inspectModal.harnessId, inspectModal.plugin)}
                        className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border cursor-pointer ${
                          inspectModal.plugin.enabled
                            ? "bg-emerald-500/20 border-emerald-500/35 text-emerald-200"
                            : "bg-zinc-800 border-white/[0.08] text-zinc-400"
                        }`}
                      >
                        {inspectModal.plugin.enabled ? L("Включён (ON)", "Enabled (ON)") : L("Выключен (OFF)", "Disabled (OFF)")}
                      </button>
                      {inspectModal.plugin.sourceUrl && (
                        <button
                          type="button"
                          disabled={busyHarnessPluginId === inspectModal.plugin.id}
                          onClick={() => handleUpdateHarnessPlugin(inspectModal.harnessId, inspectModal.plugin)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white/[0.06] hover:bg-white/[0.1] text-[11px] text-zinc-200 cursor-pointer"
                        >
                          <RefreshCw className="w-3 h-3" />
                          <span>{L("Обновить", "Update")}</span>
                        </button>
                      )}
                    </div>
                    <span className="font-mono text-[10px] text-zinc-500 truncate max-w-[300px]" title={inspectModal.plugin.installPath}>
                      {inspectModal.plugin.installPath}
                    </span>
                  </div>

                  {/* Tags & Components */}
                  {inspectModal.details && (
                    <div className="space-y-2">
                      {inspectModal.details.tags.length > 0 && (
                        <div className="flex flex-wrap items-center gap-1.5">
                          <Tag className="w-3 h-3 text-zinc-500" />
                          {inspectModal.details.tags.map((t) => (
                            <span
                              key={t}
                              className="px-2 py-0.5 rounded-md bg-white/[0.05] border border-white/[0.08] text-[10.5px] font-mono text-zinc-300"
                            >
                              #{t}
                            </span>
                          ))}
                        </div>
                      )}

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        {inspectModal.details.components.skills.length > 0 && (
                          <div className="rounded-xl border border-white/[0.07] bg-white/[0.02] p-2.5">
                            <div className="text-[10.5px] font-semibold text-zinc-300 mb-1">
                              {L(
                                `Скиллы (${inspectModal.details.components.skills.length})`,
                                `Skills (${inspectModal.details.components.skills.length})`
                              )}
                            </div>
                            <div className="flex flex-wrap gap-1">
                              {inspectModal.details.components.skills.map((s) => (
                                <span key={s} className="px-1.5 py-0.5 rounded bg-indigo-500/15 text-indigo-200 font-mono text-[10px]">
                                  {s}
                                </span>
                              ))}
                            </div>
                          </div>
                        )}
                        {inspectModal.details.components.commands.length > 0 && (
                          <div className="rounded-xl border border-white/[0.07] bg-white/[0.02] p-2.5">
                            <div className="text-[10.5px] font-semibold text-zinc-300 mb-1">
                              {L(
                                `Команды (${inspectModal.details.components.commands.length})`,
                                `Commands (${inspectModal.details.components.commands.length})`
                              )}
                            </div>
                            <div className="flex flex-wrap gap-1">
                              {inspectModal.details.components.commands.map((c) => (
                                <span key={c} className="px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-200 font-mono text-[10px]">
                                  /{c}
                                </span>
                              ))}
                            </div>
                          </div>
                        )}
                        {inspectModal.details.components.mcpServers.length > 0 && (
                          <div className="rounded-xl border border-white/[0.07] bg-white/[0.02] p-2.5">
                            <div className="text-[10.5px] font-semibold text-zinc-300 mb-1">
                              {L(
                                `MCP серверы (${inspectModal.details.components.mcpServers.length})`,
                                `MCP Servers (${inspectModal.details.components.mcpServers.length})`
                              )}
                            </div>
                            <div className="flex flex-wrap gap-1">
                              {inspectModal.details.components.mcpServers.map((m) => (
                                <span key={m} className="px-1.5 py-0.5 rounded bg-cyan-500/15 text-cyan-200 font-mono text-[10px]">
                                  {m}
                                </span>
                              ))}
                            </div>
                          </div>
                        )}
                        {inspectModal.details.components.hooks.length > 0 && (
                          <div className="rounded-xl border border-white/[0.07] bg-white/[0.02] p-2.5">
                            <div className="text-[10.5px] font-semibold text-zinc-300 mb-1">
                              {L(
                                `Хуки (${inspectModal.details.components.hooks.length})`,
                                `Hooks (${inspectModal.details.components.hooks.length})`
                              )}
                            </div>
                            <div className="flex flex-wrap gap-1">
                              {inspectModal.details.components.hooks.map((hk) => (
                                <span key={hk} className="px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-200 font-mono text-[10px]">
                                  {hk}
                                </span>
                              ))}
                            </div>
                          </div>
                        )}
                      </div>
                    </div>
                  )}

                  {/* Editable Native JSON Config */}
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <div className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-zinc-200">
                        <FileCode2 className="w-3.5 h-3.5 text-violet-300" />
                        <span>
                          {L(
                            `Конфигурация (${inspectModal.details?.configFilePath || "plugin.json"})`,
                            `Configuration (${inspectModal.details?.configFilePath || "plugin.json"})`
                          )}
                        </span>
                      </div>
                      <button
                        type="button"
                        disabled={inspectModal.saving || !inspectModal.configDraft.trim()}
                        onClick={() => handleSaveHarnessPluginConfig()}
                        className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-violet-600 hover:bg-violet-500 text-[11px] font-semibold text-white cursor-pointer disabled:opacity-50"
                      >
                        {inspectModal.saving ? (
                          <Loader2 className="w-3 h-3 animate-spin" />
                        ) : (
                          <Save className="w-3 h-3" />
                        )}
                        <span>{L("Сохранить JSON", "Save JSON")}</span>
                      </button>
                    </div>
                    <textarea
                      value={inspectModal.configDraft}
                      onChange={(e) =>
                        setInspectModal((prev) => (prev ? { ...prev, configDraft: e.target.value } : null))
                      }
                      rows={10}
                      spellCheck={false}
                      placeholder='{\n  "name": "..."\n}'
                      className="w-full rounded-xl bg-[#090a12] border border-white/[0.1] p-3 font-mono text-[11px] text-zinc-200 leading-relaxed focus:outline-none focus:border-violet-500/50"
                    />
                  </div>

                  {/* Installed Files List */}
                  {inspectModal.details && inspectModal.details.files.length > 0 && (
                    <div className="rounded-xl border border-white/[0.07] bg-white/[0.02] overflow-hidden">
                      <button
                        type="button"
                        onClick={() =>
                          setInspectModal((prev) => (prev ? { ...prev, showFiles: !prev.showFiles } : null))
                        }
                        className="w-full px-3 py-2 flex items-center justify-between text-[11px] text-zinc-300 hover:bg-white/[0.03] cursor-pointer"
                      >
                        <span>
                          {L(
                            `Файлы плагина (${inspectModal.details.files.length})`,
                            `Plugin files (${inspectModal.details.files.length})`
                          )}
                        </span>
                        {inspectModal.showFiles ? (
                          <ChevronDown className="w-3.5 h-3.5" />
                        ) : (
                          <ChevronRight className="w-3.5 h-3.5" />
                        )}
                      </button>
                      {inspectModal.showFiles && (
                        <div className="px-3 pb-2.5 max-h-40 overflow-y-auto font-mono text-[10.5px] text-zinc-400 space-y-0.5 border-t border-white/[0.05] pt-2">
                          {inspectModal.details.files.map((f) => (
                            <div key={f} className="truncate">
                              {f}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </>
              )}
            </div>
          </div>
        </div>
      )}

      {/* =================================================================
          HARNESS SETTINGS MODAL (GET/PATCH /api/harnesses/:id/settings)
         ================================================================= */}
      {harnessSettingsModal && (() => {
        const liveHarness =
          harnesses.find((x) => x.id === harnessSettingsModal.harness.id) || harnessSettingsModal.harness
        const extId = liveHarness.id as ExternalHarnessId
        const hasDefault = liveHarness.plugins.some(isDefaultLessgravityPlugin)
        return (
          <div
            className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-2.5 sm:p-4"
            onClick={() => !harnessSettingsModal.saving && setHarnessSettingsModal(null)}
          >
            <div
              className="w-full max-w-xl max-h-[90dvh] sm:max-h-[85dvh] rounded-2xl border border-white/[0.12] bg-[#10121e] shadow-2xl flex flex-col overflow-hidden"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="px-5 py-3.5 border-b border-white/[0.08] flex items-center justify-between gap-3 bg-[#141728]">
                <div className="flex items-center gap-3 min-w-0">
                  <RepoIcon iconUrl={liveHarness.iconUrl} name={liveHarness.name} size="md" fallbackKind="harness" />
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <h3 className="text-sm font-bold text-white truncate">
                        {L(`Настройки · ${liveHarness.name}`, `Settings · ${liveHarness.name}`)}
                      </h3>
                      {liveHarness.installed && (
                        <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300 text-[10px]">
                          <Box className="w-2.5 h-2.5" /> Engine
                        </span>
                      )}
                      {liveHarness.pcAvailable && (
                        <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-cyan-500/15 text-cyan-300 text-[10px]">
                          <Monitor className="w-2.5 h-2.5" /> {L("На ПК", "On PC")}
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] text-zinc-400 font-mono truncate">{liveHarness.npmPackage}</div>
                  </div>
                </div>
                <button
                  type="button"
                  disabled={harnessSettingsModal.saving}
                  onClick={() => setHarnessSettingsModal(null)}
                  className="p-1.5 rounded-lg hover:bg-white/[0.08] text-zinc-400 hover:text-white cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="p-5 overflow-y-auto space-y-4 text-xs">
                {harnessSettingsModal.loading ? (
                  <BootSplash
                    variant="compact"
                    title={L("Настройки оболочки", "Harness Settings")}
                    subtitle={L("Загрузка параметров харнесса...", "Loading harness settings...")}
                  />
                ) : (
                  <>
                    {/* Execution target selector */}
                    <div className="space-y-1.5">
                      <label className="block text-[11px] font-semibold text-zinc-300">
                        {L("Среда выполнения по умолчанию", "Default execution target")}
                      </label>
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                        {(
                          [
                            {
                              id: "auto",
                              label: L("Авто (Engine → ПК)", "Auto (Engine → PC)"),
                              hint: L("Песочница Engine (+ PC Bridge), иначе ПК", "Engine sandbox (+ PC Bridge), otherwise PC"),
                            },
                            {
                              id: "pc",
                              label: L("Только на ПК", "PC only"),
                              hint: L("Запуск напрямую через PC Bridge", "Run directly via PC Bridge"),
                            },
                            {
                              id: "engine",
                              label: L("Только на Engine", "Engine only"),
                              hint: L("Песочница на сервере (+ PC Bridge MCP)", "Server sandbox (+ PC Bridge MCP)"),
                            },
                          ] as const
                        ).map((opt) => {
                          const active = harnessSettingsModal.defaultTarget === opt.id
                          return (
                            <button
                              key={opt.id}
                              type="button"
                              onClick={() =>
                                setHarnessSettingsModal((prev) =>
                                  prev ? { ...prev, defaultTarget: opt.id } : null
                                )
                              }
                              className={`rounded-xl border p-2.5 text-left transition cursor-pointer ${
                                active
                                  ? "border-violet-500/55 bg-violet-500/15 text-white"
                                  : "border-white/[0.08] bg-white/[0.02] text-zinc-300 hover:border-white/[0.15]"
                              }`}
                            >
                              <div className="text-[11px] font-semibold">{opt.label}</div>
                              <div className="text-[10px] text-zinc-400 mt-0.5 leading-snug">{opt.hint}</div>
                            </button>
                          )
                        })}
                      </div>
                    </div>

                    {/* Auto-attach default Lessgravity plugin */}
                    <div className="rounded-xl border border-white/[0.08] bg-white/[0.02] p-3 space-y-2.5">
                      <label className="flex items-start gap-2.5 cursor-pointer select-none">
                        <input
                          type="checkbox"
                          checked={harnessSettingsModal.autoAttachDefaultPlugin}
                          onChange={(e) =>
                            setHarnessSettingsModal((prev) =>
                              prev ? { ...prev, autoAttachDefaultPlugin: e.target.checked } : null
                            )
                          }
                          className="mt-0.5 rounded accent-violet-500 cursor-pointer"
                        />
                        <div className="min-w-0">
                          <div className="text-xs font-semibold text-zinc-100">
                            {L(
                              "Автоматически подключать встроенный плагин Lessgravity",
                              "Automatically attach built-in Lessgravity plugin"
                            )}
                          </div>
                          <div className="text-[11px] text-zinc-400 mt-0.5">
                            {L(
                              `Подключает официальный плагин интеграции Lessgravity при каждом запуске ${liveHarness.shortName}`,
                              `Attaches the official Lessgravity integration plugin every time ${liveHarness.shortName} runs`
                            )}
                          </div>
                        </div>
                      </label>

                      {!hasDefault && (
                        <div className="pt-2 border-t border-white/[0.06] flex items-center justify-between gap-2 flex-wrap">
                          <span className="text-[11px] text-amber-300/90">
                            {L("Встроенный плагин сейчас не установлен", "Built-in plugin is not installed")}
                          </span>
                          <button
                            type="button"
                            disabled={restoringDefaultHarnessId === extId}
                            onClick={() => handleInstallDefaultHarnessPlugin(extId, liveHarness.name)}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-600/85 hover:bg-indigo-500 text-[11px] font-semibold text-white cursor-pointer disabled:opacity-50"
                          >
                            {restoringDefaultHarnessId === extId ? (
                              <Loader2 className="w-3 h-3 animate-spin" />
                            ) : (
                              <Sparkles className="w-3 h-3" />
                            )}
                            <span>
                              {L("Установить встроенный плагин Lessgravity", "Install built-in Lessgravity plugin")}
                            </span>
                          </button>
                        </div>
                      )}
                    </div>

                    {/* Extra CLI flags */}
                    <div className="space-y-1.5">
                      <label className="flex items-center gap-1.5 text-[11px] font-semibold text-zinc-300">
                        <Terminal className="w-3.5 h-3.5 text-cyan-400" />
                        {L("Дополнительные CLI-флаги (через пробел)", "Extra CLI flags (space-separated)")}
                      </label>
                      <input
                        value={harnessSettingsModal.extraArgsDraft}
                        onChange={(e) =>
                          setHarnessSettingsModal((prev) =>
                            prev ? { ...prev, extraArgsDraft: e.target.value } : null
                          )
                        }
                        placeholder={L("Например: --verbose --max-turns 25", "e.g., --verbose --max-turns 25")}
                        spellCheck={false}
                        className="w-full rounded-xl bg-[#090a12] border border-white/[0.1] px-3 py-2 font-mono text-xs text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-violet-500/50"
                      />
                    </div>

                    {/* Extra ENV vars */}
                    <div className="space-y-1.5">
                      <label className="block text-[11px] font-semibold text-zinc-300">
                        {L(
                          "Дополнительные переменные окружения (KEY=VALUE, по одной на строку)",
                          "Extra environment variables (KEY=VALUE, one per line)"
                        )}
                      </label>
                      <textarea
                        rows={4}
                        value={harnessSettingsModal.extraEnvDraft}
                        onChange={(e) =>
                          setHarnessSettingsModal((prev) =>
                            prev ? { ...prev, extraEnvDraft: e.target.value } : null
                          )
                        }
                        placeholder={"CUSTOM_FLAG=1\nLOG_LEVEL=debug"}
                        spellCheck={false}
                        className="w-full rounded-xl bg-[#090a12] border border-white/[0.1] px-3 py-2 font-mono text-xs text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-violet-500/50"
                      />
                    </div>

                    {/* Custom binary path */}
                    <div className="space-y-1.5">
                      <label className="block text-[11px] font-semibold text-zinc-300">
                        {L("Свой путь к бинарнику (опционально)", "Custom binary path (optional)")}
                      </label>
                      <input
                        value={harnessSettingsModal.customBinaryPath}
                        onChange={(e) =>
                          setHarnessSettingsModal((prev) =>
                            prev ? { ...prev, customBinaryPath: e.target.value } : null
                          )
                        }
                        placeholder={L("Оставьте пустым для автоопределения", "Leave blank for auto-detection")}
                        spellCheck={false}
                        className="w-full rounded-xl bg-[#090a12] border border-white/[0.1] px-3 py-2 font-mono text-xs text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-violet-500/50"
                      />
                    </div>
                  </>
                )}
              </div>

              <div className="px-5 py-3 border-t border-white/[0.08] bg-[#121422] flex items-center justify-end gap-2">
                <button
                  type="button"
                  disabled={harnessSettingsModal.saving}
                  onClick={() => setHarnessSettingsModal(null)}
                  className="px-3.5 py-1.5 rounded-xl bg-white/[0.06] hover:bg-white/[0.1] text-xs font-medium text-zinc-300 cursor-pointer"
                >
                  {L("Отмена", "Cancel")}
                </button>
                <button
                  type="button"
                  disabled={harnessSettingsModal.loading || harnessSettingsModal.saving}
                  onClick={() => handleSaveHarnessSettings()}
                  className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-xl bg-violet-600 hover:bg-violet-500 disabled:opacity-50 text-xs font-semibold text-white cursor-pointer"
                >
                  {harnessSettingsModal.saving ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Save className="w-3.5 h-3.5" />
                  )}
                  <span>{L("Сохранить", "Save")}</span>
                </button>
              </div>
            </div>
          </div>
        )
      })()}

      {/* =================================================================
          HARNESS UNINSTALL CONFIRMATION MODAL (Engine / PC / Hide / All)
         ================================================================= */}
      {isAdmin && uninstallModalHarness && (
        <div
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => !uninstallingScope && setUninstallModalHarness(null)}
        >
          <div
            className="w-full max-w-md rounded-2xl border border-rose-500/25 bg-[#10121e] shadow-2xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-3.5 border-b border-white/[0.08] flex items-center justify-between gap-3 bg-[#171320]">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-8 h-8 rounded-xl bg-rose-500/15 border border-rose-500/30 flex items-center justify-center shrink-0">
                  <AlertTriangle className="w-4 h-4 text-rose-400" />
                </div>
                <div className="min-w-0">
                  <h3 className="text-sm font-bold text-white truncate">
                    {L(`Удалить ${uninstallModalHarness.name}`, `Remove ${uninstallModalHarness.name}`)}
                  </h3>
                  <div className="text-[11px] font-mono text-zinc-400 truncate">
                    {uninstallModalHarness.npmPackage}
                  </div>
                </div>
              </div>
              <button
                type="button"
                disabled={Boolean(uninstallingScope)}
                onClick={() => setUninstallModalHarness(null)}
                className="p-1.5 rounded-lg hover:bg-white/[0.08] text-zinc-400 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-3 text-xs">
              <p className="text-zinc-300 leading-relaxed">
                {L(
                  `Выберите, откуда удалить харнесс «${uninstallModalHarness.name}»:`,
                  `Choose where to remove the "${uninstallModalHarness.name}" harness from:`
                )}
              </p>

              <div className="space-y-2">
                {uninstallModalHarness.installed && (
                  <button
                    type="button"
                    disabled={Boolean(uninstallingScope)}
                    onClick={() => handleUninstallHarnessWithScope(uninstallModalHarness, "engine")}
                    className="w-full flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-xl border border-rose-500/30 bg-rose-500/10 hover:bg-rose-500/20 text-left transition cursor-pointer disabled:opacity-50"
                  >
                    <div className="min-w-0">
                      <div className="font-semibold text-rose-200 flex items-center gap-1.5">
                        <Box className="w-3.5 h-3.5 shrink-0" />
                        <span>{L("Удалить с Engine", "Remove from Engine")}</span>
                      </div>
                      <div className="text-[11px] text-zinc-400 mt-0.5">
                        {L(
                          "Удалит CLI и плагины из песочницы сервера Lessgravity",
                          "Removes the CLI and plugins from the Lessgravity server sandbox"
                        )}
                      </div>
                    </div>
                    {uninstallingScope === "engine" ? (
                      <Loader2 className="w-4 h-4 animate-spin text-rose-300 shrink-0" />
                    ) : (
                      <Trash2 className="w-4 h-4 text-rose-300 shrink-0" />
                    )}
                  </button>
                )}

                {uninstallModalHarness.pcAvailable && (
                  <>
                    <button
                      type="button"
                      disabled={Boolean(uninstallingScope)}
                      onClick={() => handleUninstallHarnessWithScope(uninstallModalHarness, "pc")}
                      className="w-full flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-xl border border-rose-500/30 bg-rose-500/10 hover:bg-rose-500/20 text-left transition cursor-pointer disabled:opacity-50"
                    >
                      <div className="min-w-0">
                        <div className="font-semibold text-rose-200 flex items-center gap-1.5">
                          <Monitor className="w-3.5 h-3.5 shrink-0" />
                          <span>{L("Удалить с ПК (npm uninstall -g)", "Uninstall from PC (npm uninstall -g)")}</span>
                        </div>
                        <div className="text-[11px] text-zinc-400 mt-0.5">
                          {L("Выполнит ", "Runs ")}
                          <code className="text-zinc-300">npm uninstall -g {uninstallModalHarness.npmPackage}</code>
                          {L(" на вашем ПК", " on your PC")}
                        </div>
                      </div>
                      {uninstallingScope === "pc" ? (
                        <Loader2 className="w-4 h-4 animate-spin text-rose-300 shrink-0" />
                      ) : (
                        <Trash2 className="w-4 h-4 text-rose-300 shrink-0" />
                      )}
                    </button>

                    <button
                      type="button"
                      disabled={Boolean(uninstallingScope)}
                      onClick={() => handleUninstallHarnessWithScope(uninstallModalHarness, "hide_pc")}
                      className="w-full flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-xl border border-white/[0.1] bg-white/[0.04] hover:bg-white/[0.08] text-left transition cursor-pointer disabled:opacity-50"
                    >
                      <div className="min-w-0">
                        <div className="font-semibold text-zinc-200 flex items-center gap-1.5">
                          <EyeOff className="w-3.5 h-3.5 shrink-0 text-zinc-400" />
                          <span>{L("Скрыть с ПК в Lessgravity", "Hide PC harness in Lessgravity")}</span>
                        </div>
                        <div className="text-[11px] text-zinc-400 mt-0.5">
                          {L(
                            "Не удаляет бинарник с компьютера, только скрывает его из списка",
                            "Keeps the binary on your machine and only hides it from the list"
                          )}
                        </div>
                      </div>
                      {uninstallingScope === "hide_pc" && (
                        <Loader2 className="w-4 h-4 animate-spin text-zinc-300 shrink-0" />
                      )}
                    </button>
                  </>
                )}

                {uninstallModalHarness.installed && uninstallModalHarness.pcAvailable && (
                  <button
                    type="button"
                    disabled={Boolean(uninstallingScope)}
                    onClick={() => handleUninstallHarnessWithScope(uninstallModalHarness, "all")}
                    className="w-full flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-xl border border-rose-500/45 bg-rose-600/20 hover:bg-rose-600/30 text-left transition cursor-pointer disabled:opacity-50"
                  >
                    <div className="min-w-0">
                      <div className="font-semibold text-rose-100 flex items-center gap-1.5">
                        <Trash2 className="w-3.5 h-3.5 shrink-0" />
                        <span>{L("Удалить везде (Engine + ПК)", "Remove everywhere (Engine + PC)")}</span>
                      </div>
                      <div className="text-[11px] text-rose-200/75 mt-0.5">
                        {L(
                          "Полностью удалит харнесс с сервера Engine и через npm на ПК",
                          "Completely removes the harness from the Engine server and via npm on your PC"
                        )}
                      </div>
                    </div>
                    {uninstallingScope === "all" && (
                      <Loader2 className="w-4 h-4 animate-spin text-rose-200 shrink-0" />
                    )}
                  </button>
                )}
              </div>
            </div>

            <div className="px-5 py-3 border-t border-white/[0.08] bg-[#121422] flex justify-end">
              <button
                type="button"
                disabled={Boolean(uninstallingScope)}
                onClick={() => setUninstallModalHarness(null)}
                className="px-3.5 py-1.5 rounded-xl bg-white/[0.06] hover:bg-white/[0.1] text-xs font-medium text-zinc-300 cursor-pointer"
              >
                {L("Отмена", "Cancel")}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
