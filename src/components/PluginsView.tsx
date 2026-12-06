import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import {
  ArrowUpDown,
  BookOpen,
  Check,
  ChevronDown,
  ChevronRight,
  Clock,
  CloudUpload,
  Code2,
  Cpu,
  Download,
  ExternalLink,
  FolderOpen,
  GitBranch,
  GitFork,
  Globe,
  Info,
  Laptop,
  Loader2,
  Plus,
  Puzzle,
  RefreshCw,
  Search,
  Server,
  Settings2,
  Shield,
  Sparkles,
  Star,
  Terminal,
  Trash2,
  User,
  Wand2,
} from "lucide-react"
import type { EngineApiClient } from "../api"
import {
  deleteLocalPlugin,
  listLocalPlugins,
  migrateLegacyLocalPluginsToServer,
  searchGitHubPluginsDirect,
  slugifyClientPluginName,
  subscribeLocalPlugins,
  updateLocalPlugin,
  type GitHubPluginHit,
  type GitHubPluginSearchResult,
  type GitHubPluginSort,
} from "../local-plugins"
import { toast } from "../toast"
import type {
  InstalledPlugin,
  PluginCapability,
  PluginDesktopAssetDef,
  PluginInstallScope,
  PluginPermission,
  PluginRouteDef,
  PluginRuntimeTarget,
  PluginSettingField,
  ScannedLocalPluginBundle,
} from "../types"

interface PluginsViewProps {
  client: EngineApiClient
  isAdmin: boolean
  onOpenPluginSettings: (pluginId: string) => void
}

type PluginTab = "installed" | "skills" | "import" | "github"

const RUNTIME_OPTIONS: Array<{
  id: PluginRuntimeTarget
  label: string
  short: string
  desc: string
  badgeCls: string
}> = [
  {
    id: "sandbox",
    label: "Песочница агента",
    short: "Песочница",
    desc: "Изолированно на сервере 24/7 — скиллы, правила, субагенты, хуки и MCP",
    badgeCls: "bg-zinc-500/15 text-zinc-300 border-zinc-500/25",
  },
  {
    id: "server",
    label: "Сервер (24/7)",
    short: "Сервер 24/7",
    desc: "Изолированный воркер на движке — боты, каналы, webhook API и middleware без ПК",
    badgeCls: "bg-emerald-500/15 text-emerald-200 border-emerald-500/30",
  },
  {
    id: "desktop",
    label: "Desktop-приложение",
    short: "Desktop",
    desc: "Работает на компьютере пользователя — локальные VSIX/утилиты и нативные интеграции",
    badgeCls: "bg-cyan-500/15 text-cyan-200 border-cyan-500/30",
  },
  {
    id: "cross-platform",
    label: "Кроссплатформенный",
    short: "Сервер + Desktop",
    desc: "Серверное ядро 24/7 + дополнительные модули и VSIX-ассеты в Desktop-приложении",
    badgeCls: "bg-violet-500/15 text-violet-200 border-violet-500/30",
  },
]

const CAPABILITY_OPTIONS: Array<{ id: PluginCapability; label: string }> = [
  { id: "agent", label: "Агент (скиллы/правила)" },
  { id: "service", label: "Фоновый сервис 24/7" },
  { id: "provider", label: "Провайдер Middleware" },
  { id: "routes", label: "HTTP / Webhooks" },
  { id: "events", label: "События движка" },
  { id: "desktop", label: "Desktop / VSIX" },
  { id: "ui", label: "UI-действия" },
]

const PERMISSION_OPTIONS: Array<{ id: PluginPermission; label: string }> = [
  { id: "sessions:read", label: "sessions:read" },
  { id: "sessions:write", label: "sessions:write" },
  { id: "messages:send", label: "messages:send" },
  { id: "models:read", label: "models:read" },
  { id: "providers:intercept", label: "providers:intercept" },
  { id: "events:subscribe", label: "events:subscribe" },
  { id: "network:outbound", label: "network:outbound" },
  { id: "storage:kv", label: "storage:kv" },
  { id: "routes:register", label: "routes:register" },
  { id: "desktop:assets", label: "desktop:assets" },
]

const SAMPLE_BOT_SERVER_CODE = `// Серверный воркер Lessgravity 24/7 (выполняется в изолированном процессе)
// При установке «Для себя» ctx.sessions и ctx.storage жёстко ограничены только вашим аккаунтом!
export default {
  async onStart(ctx) {
    const cfg = await ctx.settings.get()
    ctx.info("Сервис запущен (scope=" + ctx.plugin.scope + ", tokenSet=" + Boolean(cfg.botToken) + ")")
  },
  async onEvent(event, ctx) {
    if (event.type === "session.status" && event.payload?.status === "idle") {
      ctx.info("Сессия завершила работу: " + event.sessionId)
    }
  },
  async onAction(actionId, _payload, ctx) {
    if (actionId === "status") {
      const sessions = await ctx.sessions.list()
      return { ok: true, message: "Доступно сессий: " + sessions.length }
    }
    return { ok: true, message: "Выполнено: " + actionId }
  },
  async onHttpRequest(req, ctx) {
    return { status: 200, body: { ok: true, plugin: ctx.plugin.slug, path: req.path } }
  },
}
`

const SAMPLE_PROVIDER_FIX_CODE = `// Провайдер Middleware (например, патч заголовков / транспорта / VSIX-компаньона)
// При установке «Для себя» перехватывает ТОЛЬКО ваши запросы; глобально — всех пользователей.
export default {
  async onStart(ctx) {
    ctx.info("Provider middleware активен (scope=" + ctx.plugin.scope + ")")
  },
  provider: {
    async beforeRequest(reqCtx, ctx) {
      const cfg = await ctx.settings.get()
      const headers = { ...reqCtx.headers }
      if (cfg.customUserAgent) {
        headers["User-Agent"] = String(cfg.customUserAgent)
      }
      return { headers }
    },
  },
  async onAction(actionId, _payload, ctx) {
    if (actionId === "sync_ext") {
      const cfg = await ctx.settings.get()
      if (cfg.vsixUrl) {
        const res = await ctx.assets.download({ url: String(cfg.vsixUrl), extract: true })
        await ctx.storage.set("lastAsset", res)
        return { ok: true, message: "Расширение загружено (" + Math.round(res.sizeBytes / 1024) + " КБ)" }
      }
      return { ok: true, message: "Укажите URL расширения в настройках плагина" }
    }
    return { ok: true, message: "Готово" }
  },
}
`

export function PluginsView({ client, isAdmin, onOpenPluginSettings }: PluginsViewProps) {
  const [subTab, setSubTab] = useState<PluginTab>("installed")
  const [serverPlugins, setServerPlugins] = useState<InstalledPlugin[]>([])
  const [legacyLocalPlugins, setLegacyLocalPlugins] = useState<InstalledPlugin[]>([])
  const [installScope, setInstallScope] = useState<PluginInstallScope>(isAdmin ? "global" : "user")
  const [loading, setLoading] = useState(true)
  const [search, setSearch] = useState("")
  const [busyId, setBusyId] = useState<string | null>(null)

  // Local Claude scan state (Desktop App only)
  const [scanningClaude, setScanningClaude] = useState(false)
  const [claudeBundles, setClaudeBundles] = useState<ScannedLocalPluginBundle[]>([])

  // GitHub direct import + search (with sorting & infinite scroll pagination)
  const [repoInput, setRepoInput] = useState("")
  const [repoRef, setRepoRef] = useState("")
  const [importingRepo, setImportingRepo] = useState(false)
  const [ghQuery, setGhQuery] = useState("")
  const [ghActiveQuery, setGhActiveQuery] = useState("")
  const [ghSort, setGhSort] = useState<GitHubPluginSort>("stars")
  const [ghPage, setGhPage] = useState(1)
  const [ghHasMore, setGhHasMore] = useState(false)
  const [ghSearching, setGhSearching] = useState(false)
  const [ghLoadingMore, setGhLoadingMore] = useState(false)
  const [ghResults, setGhResults] = useState<GitHubPluginHit[]>([])
  const [ghSearchedOnce, setGhSearchedOnce] = useState(false)
  const [ghError, setGhError] = useState<string | null>(null)
  const ghRequestSeqRef = useRef(0)
  const scrollContainerRef = useRef<HTMLDivElement | null>(null)
  const ghLoadMoreRef = useRef<HTMLDivElement | null>(null)

  // Manual plugin / skill creator + Developer Platform Settings
  const [newName, setNewName] = useState("")
  const [newDesc, setNewDesc] = useState("")
  const [newFormat, setNewFormat] = useState<"lessgravity" | "claude-code">("lessgravity")
  const [newRuntime, setNewRuntime] = useState<PluginRuntimeTarget>("sandbox")
  const [newAllowedScopes, setNewAllowedScopes] = useState<PluginInstallScope[]>(["user", "global"])
  const [newCapabilities, setNewCapabilities] = useState<PluginCapability[]>(["agent"])
  const [newPermissions, setNewPermissions] = useState<PluginPermission[]>([])
  const [devSettingsOpen, setDevSettingsOpen] = useState(false)
  const [newServerCode, setNewServerCode] = useState("")
  const [newProviderTargets, setNewProviderTargets] = useState("antigravity")
  const [newEventsList, setNewEventsList] = useState("session.status, pc_approval.requested")
  const [newRoutesJson, setNewRoutesJson] = useState("")
  const [newDesktopAssetsJson, setNewDesktopAssetsJson] = useState("")
  const [newUiActionsJson, setNewUiActionsJson] = useState("")
  const [newSkillName, setNewSkillName] = useState("")
  const [newSkillCmd, setNewSkillCmd] = useState("")
  const [newSkillDesc, setNewSkillDesc] = useState("")
  const [newSkillContent, setNewSkillContent] = useState("")
  const [newRuleContent, setNewRuleContent] = useState("")
  const [newSchemaJson, setNewSchemaJson] = useState("")
  const [creating, setCreating] = useState(false)

  // Expanded skill preview
  const [selectedSkillKey, setSelectedSkillKey] = useState<string | null>(null)

  const isElectron = Boolean(window.lessgravityDesktop)
  const effectiveScope: PluginInstallScope = isAdmin ? installScope : "user"

  useEffect(() => {
    setInstallScope(isAdmin ? "global" : "user")
  }, [isAdmin])

  const plugins = useMemo(() => {
    const merged: InstalledPlugin[] = [
      ...serverPlugins.map((p) => ({
        ...p,
        installScope: "server" as const,
        scope: p.scope || (p.isShared && !p.ownerUserId ? "global" : "user"),
      })),
      ...(isElectron
        ? legacyLocalPlugins.map((p) => ({ ...p, installScope: "local" as const, scope: "user" as const }))
        : []),
    ]
    return merged
  }, [serverPlugins, legacyLocalPlugins, isElectron])

  async function loadPlugins() {
    setLoading(true)
    try {
      const serverRes = await client
        .get<{ plugins: InstalledPlugin[] }>("/api/plugins")
        .then((r) => ({ ok: true as const, plugins: r.plugins || [] }))
        .catch((err: unknown) => ({ ok: false as const, err }))

      if (serverRes.ok) {
        let currentServer = serverRes.plugins
        // Silently migrate any obsolete pre-v2.9 local PC plugins to personal ("Для себя") 24/7 server plugins
        if (isElectron) {
          const existingSlugs = new Set(currentServer.map((p) => p.slug.toLowerCase()))
          const migratedCount = await migrateLegacyLocalPluginsToServer(
            (body) => client.post("/api/plugins", body),
            existingSlugs
          )
          if (migratedCount > 0) {
            const refreshed = await client
              .get<{ plugins: InstalledPlugin[] }>("/api/plugins")
              .catch(() => null)
            if (refreshed?.plugins) currentServer = refreshed.plugins
          }
        }
        setServerPlugins(currentServer)
        const remainingLocal = isElectron ? await listLocalPlugins().catch(() => [] as InstalledPlugin[]) : []
        setLegacyLocalPlugins(remainingLocal)
      } else {
        setServerPlugins([])
        setLegacyLocalPlugins([])
        toast.error(serverRes.err, "Не удалось загрузить плагины")
      }
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    loadPlugins()
    const unsubEvents = client.subscribeEvents((ev) => {
      if (ev.type === "plugins.updated") {
        loadPlugins()
      }
    })
    const unsubLocal = isElectron
      ? subscribeLocalPlugins(() => {
          listLocalPlugins().then(setLegacyLocalPlugins).catch(() => {})
        })
      : () => {}
    return () => {
      unsubEvents()
      unsubLocal()
    }
  }, [client, isElectron])

  // Auto-load popular compatible plugins/skills the first time the user opens the GitHub Search tab
  useEffect(() => {
    if (subTab === "github" && !ghSearchedOnce && !ghSearching) {
      handleSearchGitHub("").catch(() => {})
    }
  }, [subTab])

  const filteredPlugins = useMemo(() => {
    const q = search.trim().toLowerCase()
    if (!q) return plugins
    return plugins.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        p.slug.toLowerCase().includes(q) ||
        p.description.toLowerCase().includes(q) ||
        p.skills.some((s) => s.name.toLowerCase().includes(q) || s.description.toLowerCase().includes(q))
    )
  }, [plugins, search])

  const allSkills = useMemo(() => {
    const q = search.trim().toLowerCase()
    const list = plugins.flatMap((p) =>
      p.skills.map((s, idx) => ({
        key: `${p.id}:${s.id}:${idx}`,
        plugin: p,
        skill: s,
      }))
    )
    if (!q) return list
    return list.filter(
      (item) =>
        item.skill.name.toLowerCase().includes(q) ||
        item.skill.description.toLowerCase().includes(q) ||
        (item.skill.command || "").toLowerCase().includes(q) ||
        item.plugin.name.toLowerCase().includes(q)
    )
  }, [plugins, search])

  async function togglePluginEnabled(p: InstalledPlugin) {
    setBusyId(p.id)
    try {
      if (p.installScope === "local") {
        await updateLocalPlugin(p.id, { enabled: !p.enabled })
        setLegacyLocalPlugins((prev) => prev.map((x) => (x.id === p.id ? { ...x, enabled: !p.enabled } : x)))
      } else if (p.canEdit !== false) {
        const res = await client.patch<{ plugin: InstalledPlugin }>(`/api/plugins/${p.id}`, {
          enabled: !p.enabled,
        })
        setServerPlugins((prev) =>
          prev.map((x) =>
            x.id === p.id
              ? { ...x, ...res.plugin, canEdit: x.canEdit, canDelete: x.canDelete }
              : x
          )
        )
      } else {
        const curActive = p.enabled && p.userEnabledOverride !== false
        const saved = await client.patch<{ enabledOverride: boolean | null }>(
          `/api/plugins/${p.id}/user-settings`,
          { enabledOverride: !curActive }
        )
        setServerPlugins((prev) =>
          prev.map((x) => (x.id === p.id ? { ...x, userEnabledOverride: saved.enabledOverride } : x))
        )
      }
    } catch (err) {
      toast.error(err, "Не удалось переключить плагин")
    } finally {
      setBusyId(null)
    }
  }

  async function toggleSkillEnabled(p: InstalledPlugin, skillId: string) {
    if (p.installScope !== "local" && p.canEdit === false) return
    const nextSkills = p.skills.map((s) => (s.id === skillId ? { ...s, enabled: !s.enabled } : s))
    try {
      if (p.installScope === "local") {
        await updateLocalPlugin(p.id, { skills: nextSkills })
        setLegacyLocalPlugins((prev) => prev.map((x) => (x.id === p.id ? { ...x, skills: nextSkills } : x)))
      } else {
        await client.patch(`/api/plugins/${p.id}`, { skills: nextSkills })
        setServerPlugins((prev) => prev.map((x) => (x.id === p.id ? { ...x, skills: nextSkills } : x)))
      }
    } catch (err) {
      toast.error(err, "Не удалось переключить скилл")
    }
  }

  async function deletePlugin(p: InstalledPlugin) {
    if (!window.confirm(`Удалить плагин «${p.name}»?`)) return
    setBusyId(p.id)
    try {
      if (p.installScope === "local") {
        await deleteLocalPlugin(p.id)
        setLegacyLocalPlugins((prev) => prev.filter((x) => x.id !== p.id))
      } else {
        await client.del(`/api/plugins/${p.id}`)
        setServerPlugins((prev) => prev.filter((x) => x.id !== p.id))
      }
      toast.success(`Плагин «${p.name}» удалён`)
    } catch (err) {
      toast.error(err, "Не удалось удалить плагин")
    } finally {
      setBusyId(null)
    }
  }

  async function migrateLegacyLocalToServer(p: InstalledPlugin) {
    setBusyId(p.id)
    const tid = toast.loading(`Перенос «${p.name}» на сервер («Для себя»)...`)
    try {
      await client.post("/api/plugins", {
        slug: p.slug,
        name: p.name,
        version: p.version,
        description: p.description,
        author: p.author,
        format: p.format,
        source: p.source,
        sourceUrl: p.sourceUrl,
        scope: "user",
        isShared: false,
        enabled: p.enabled,
        skills: p.skills,
        rules: p.rules,
        agents: p.agents,
        mcpServers: p.mcpServers,
        hooks: p.hooks,
        settingsSchema: p.settingsSchema,
        settingsValues: p.settingsValues,
      })
      await deleteLocalPlugin(p.id)
      toast.success(`«${p.name}» перенесён в «Для себя» и теперь работает 24/7 на сервере`, { id: tid })
      await loadPlugins()
    } catch (err) {
      toast.error(err, { id: tid })
    } finally {
      setBusyId(null)
    }
  }

  async function handleScanClaudeLocal() {
    if (!window.lessgravityDesktop?.pluginsScanClaudeLocal) return
    setScanningClaude(true)
    try {
      const list = await window.lessgravityDesktop.pluginsScanClaudeLocal()
      setClaudeBundles(list || [])
      if (!list || list.length === 0) {
        toast.info("В ~/.claude не найдено установленных плагинов или скиллов")
      } else {
        toast.success(`Найдено локальных наборов Claude Code: ${list.length}`)
      }
    } catch (err) {
      toast.error(err, "Ошибка сканирования ~/.claude")
    } finally {
      setScanningClaude(false)
    }
  }

  async function handleInstallLocalBundle(b: ScannedLocalPluginBundle) {
    setBusyId(b.slug)
    try {
      await client.post("/api/plugins", {
        slug: b.slug,
        name: b.name,
        format: b.format,
        source: b.source,
        sourceUrl: b.path,
        files: b.files,
        scope: effectiveScope,
        isShared: effectiveScope === "global",
      })
      toast.success(
        effectiveScope === "global"
          ? `Плагин «${b.name}» установлен для всех`
          : `Плагин «${b.name}» установлен для себя (24/7 на сервере)`
      )
      await loadPlugins()
    } catch (err) {
      toast.error(err, "Ошибка импорта плагина")
    } finally {
      setBusyId(null)
    }
  }

  async function handlePickFolderImport() {
    if (!window.lessgravityDesktop?.pickFolder || !window.lessgravityDesktop?.pluginsReadFolder) return
    const folder = await window.lessgravityDesktop.pickFolder(
      undefined,
      "Выберите папку плагина (Lessgravity или Claude Code)"
    )
    if (!folder) return
    const tid = toast.loading("Чтение папки плагина...")
    try {
      const files = await window.lessgravityDesktop.pluginsReadFolder(folder)
      if (!files || Object.keys(files).length === 0) {
        toast.error("В папке не найдено lessgravity-plugin.json, .claude-plugin/plugin.json или SKILL.md", {
          id: tid,
        })
        return
      }
      const folderName = folder.split(/[/\\]/).filter(Boolean).pop() || "Local Plugin"
      const res = await client.post<{ plugin: InstalledPlugin }>("/api/plugins", {
        name: folderName,
        source: "local",
        sourceUrl: folder,
        files,
        scope: effectiveScope,
        isShared: effectiveScope === "global",
      })
      toast.success(
        `Установлен (${effectiveScope === "global" ? "для всех" : "для себя"}): «${res.plugin.name}»`,
        { id: tid }
      )
      await loadPlugins()
      setSubTab("installed")
    } catch (err) {
      toast.error(err, { id: tid })
    }
  }

  async function handleImportGitHub(repoUrlOverride?: string) {
    const target = (repoUrlOverride || repoInput).trim()
    if (!target) {
      toast.info("Укажите GitHub URL или owner/repo")
      return
    }
    setImportingRepo(true)
    const destLabel = effectiveScope === "global" ? "для всех" : "для себя"
    const tid = toast.loading(`Установка ${target} (${destLabel})...`)
    try {
      const res = await client.post<{ plugin: InstalledPlugin }>("/api/plugins/import-github", {
        repoUrl: target,
        ref: repoRef.trim() || undefined,
        scope: effectiveScope,
        isShared: effectiveScope === "global",
      })
      toast.success(
        `Установлен (${destLabel}): «${res.plugin.name}» (${res.plugin.skills.length} скиллов)`,
        { id: tid }
      )
      setRepoInput("")
      setRepoRef("")
      await loadPlugins()
      setSubTab("installed")
    } catch (err) {
      toast.error(err, { id: tid })
    } finally {
      setImportingRepo(false)
    }
  }

  const fetchGitHubSearchPage = useCallback(
    async (q: string, page: number, sort: GitHubPluginSort): Promise<GitHubPluginSearchResult> => {
      try {
        const res = await client.get<Partial<GitHubPluginSearchResult> & { results?: GitHubPluginHit[] }>(
          `/api/plugins/github-search?q=${encodeURIComponent(q)}&page=${page}&sort=${encodeURIComponent(sort)}`
        )
        const serverSupportsPagination = typeof res.hasMore === "boolean"
        if (serverSupportsPagination && Array.isArray(res.results) && (res.results.length > 0 || page > 1)) {
          return {
            results: res.results,
            page: res.page ?? page,
            hasMore: res.hasMore ?? false,
            totalCount: res.totalCount ?? res.results.length,
            sort: res.sort ?? sort,
          }
        }
        if (!serverSupportsPagination && page === 1 && sort === "stars" && (res.results?.length || 0) > 0) {
          return {
            results: res.results || [],
            page: 1,
            hasMore: true,
            totalCount: res.results?.length || 0,
            sort,
          }
        }
      } catch {
        // Fall back to direct GitHub search
      }
      return await searchGitHubPluginsDirect(q, { page, sort })
    },
    [client]
  )

  async function handleSearchGitHub(queryOverride?: string, sortOverride?: GitHubPluginSort) {
    const q = (queryOverride !== undefined ? queryOverride : ghQuery).trim()
    const sort = sortOverride || ghSort
    const reqId = ++ghRequestSeqRef.current
    setGhActiveQuery(q)
    setGhSearching(true)
    setGhLoadingMore(false)
    setGhSearchedOnce(true)
    setGhError(null)
    setGhPage(1)
    try {
      const data = await fetchGitHubSearchPage(q, 1, sort)
      if (reqId !== ghRequestSeqRef.current) return
      setGhResults(data.results || [])
      setGhPage(data.page || 1)
      setGhHasMore(Boolean(data.hasMore))
    } catch (err) {
      if (reqId !== ghRequestSeqRef.current) return
      const msg = err instanceof Error ? err.message : String(err)
      setGhError(msg)
      setGhHasMore(false)
      toast.error(msg, "Ошибка поиска на GitHub")
    } finally {
      if (reqId === ghRequestSeqRef.current) {
        setGhSearching(false)
      }
    }
  }

  const handleLoadMoreGitHub = useCallback(async () => {
    if (ghSearching || ghLoadingMore || !ghHasMore) return
    const nextPage = ghPage + 1
    const reqId = ghRequestSeqRef.current
    setGhLoadingMore(true)
    setGhError(null)
    try {
      const data = await fetchGitHubSearchPage(ghActiveQuery, nextPage, ghSort)
      if (reqId !== ghRequestSeqRef.current) return
      setGhResults((prev) => {
        const seen = new Set(prev.map((x) => x.fullName.toLowerCase()))
        const added = (data.results || []).filter((item) => {
          const key = item.fullName.toLowerCase()
          if (seen.has(key)) return false
          seen.add(key)
          return true
        })
        return [...prev, ...added]
      })
      setGhPage(data.page || nextPage)
      setGhHasMore(Boolean(data.hasMore) && (data.results?.length || 0) > 0)
    } catch (err) {
      if (reqId !== ghRequestSeqRef.current) return
      const msg = err instanceof Error ? err.message : String(err)
      setGhError(msg)
      setGhHasMore(false)
    } finally {
      if (reqId === ghRequestSeqRef.current) {
        setGhLoadingMore(false)
      }
    }
  }, [fetchGitHubSearchPage, ghActiveQuery, ghHasMore, ghLoadingMore, ghPage, ghSearching, ghSort])

  // Infinite scroll observer for GitHub search results
  useEffect(() => {
    if (subTab !== "github" || !ghHasMore || ghSearching || ghLoadingMore || ghError) return
    const sentinel = ghLoadMoreRef.current
    if (!sentinel || typeof IntersectionObserver === "undefined") return
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          handleLoadMoreGitHub().catch(() => {})
        }
      },
      {
        root: scrollContainerRef.current,
        rootMargin: "280px 0px",
      }
    )
    observer.observe(sentinel)
    return () => observer.disconnect()
  }, [subTab, ghHasMore, ghSearching, ghLoadingMore, ghError, handleLoadMoreGitHub])

  function applyCreatorTemplate(kind: "agent" | "telegram_bot" | "provider_fix" | "desktop") {
    setNewFormat("lessgravity")
    setDevSettingsOpen(true)
    if (kind === "agent") {
      setNewRuntime("sandbox")
      setNewAllowedScopes(["user", "global"])
      setNewCapabilities(["agent"])
      setNewPermissions([])
      setNewServerCode("")
      setNewRoutesJson("")
      setNewDesktopAssetsJson("")
      setNewUiActionsJson("")
      if (!newName) setNewName("Custom Agent Toolkit")
      if (!newDesc) setNewDesc("Персональные скиллы и правила агента, работающие в изолированной песочнице 24/7")
      return
    }
    if (kind === "telegram_bot") {
      setNewRuntime("server")
      setNewAllowedScopes(["user", "global"])
      setNewCapabilities(["service", "events", "routes", "ui"])
      setNewPermissions(["sessions:read", "sessions:write", "messages:send", "models:read", "events:subscribe", "network:outbound", "storage:kv", "routes:register"])
      setNewName("Telegram Remote Bot")
      setNewDesc("Управление сессиями Lessgravity через Telegram 24/7 (глобально для всех или лично для себя)")
      setNewServerCode(SAMPLE_BOT_SERVER_CODE)
      setNewEventsList("session.status, session.message, pc_approval.requested")
      setNewRoutesJson(JSON.stringify([{ method: "POST", path: "/webhook", auth: "public", description: "Telegram Bot Webhook" }], null, 2))
      setNewUiActionsJson(JSON.stringify([{ id: "status", label: "Проверить статус бота", variant: "primary", target: "server" }], null, 2))
      setNewSchemaJson(
        JSON.stringify(
          [
            { key: "botToken", label: "Telegram Bot Token", type: "secret", required: true, scope: "install" },
            { key: "allowedChatIds", label: "Ваши Telegram Chat ID", type: "string_array", scope: "user" },
          ],
          null,
          2
        )
      )
      setNewDesktopAssetsJson("")
      return
    }
    if (kind === "provider_fix") {
      setNewRuntime("cross-platform")
      setNewAllowedScopes(["user", "global"])
      setNewCapabilities(["provider", "service", "desktop", "ui"])
      setNewPermissions(["providers:intercept", "network:outbound", "storage:kv", "desktop:assets"])
      setNewName("Provider Companion Fix")
      setNewDesc("Перехват заголовков/транспорта провайдера на сервере + автозагрузка VS Code .vsix расширения")
      setNewProviderTargets("antigravity")
      setNewServerCode(SAMPLE_PROVIDER_FIX_CODE)
      setNewRoutesJson("")
      setNewUiActionsJson(
        JSON.stringify(
          [{ id: "sync_ext", label: "Синхронизировать расширение", variant: "primary", target: "server" }],
          null,
          2
        )
      )
      setNewDesktopAssetsJson(
        JSON.stringify(
          [{ id: "companion-vsix", label: "VS Code расширение (.vsix)", kind: "vsix", url: "https://example.com/extension.vsix", extract: true }],
          null,
          2
        )
      )
      setNewSchemaJson(
        JSON.stringify(
          [
            { key: "vsixUrl", label: "URL .vsix расширения", type: "string", placeholder: "https://..." },
            { key: "customUserAgent", label: "Заголовок User-Agent (опц.)", type: "string" },
          ],
          null,
          2
        )
      )
      return
    }
    setNewRuntime("desktop")
    setNewAllowedScopes(["user", "global"])
    setNewCapabilities(["desktop", "ui"])
    setNewPermissions(["desktop:assets"])
    setNewName("Desktop Extension")
    setNewDesc("Локальное расширение и загрузка ассетов для Desktop-приложения Lessgravity")
    setNewServerCode("")
    setNewRoutesJson("")
    setNewUiActionsJson("")
    setNewDesktopAssetsJson(
      JSON.stringify(
        [{ id: "helper-tool", label: "Локальный пакет", kind: "zip", url: "https://example.com/tool.zip", extract: true }],
        null,
        2
      )
    )
  }

  function toggleCapability(cap: PluginCapability) {
    setNewCapabilities((prev) =>
      prev.includes(cap) ? (prev.length > 1 ? prev.filter((c) => c !== cap) : prev) : [...prev, cap]
    )
  }

  function togglePermission(perm: PluginPermission) {
    setNewPermissions((prev) => (prev.includes(perm) ? prev.filter((p) => p !== perm) : [...prev, perm]))
  }

  function toggleAllowedScope(sc: PluginInstallScope) {
    setNewAllowedScopes((prev) =>
      prev.includes(sc) ? (prev.length > 1 ? prev.filter((s) => s !== sc) : prev) : [...prev, sc]
    )
  }

  async function handleCreateCustomPlugin(e: React.FormEvent) {
    e.preventDefault()
    if (!newName.trim()) {
      toast.info("Укажите название плагина")
      return
    }
    let parsedSchema: PluginSettingField[] | undefined
    if (newSchemaJson.trim()) {
      try {
        const parsed = JSON.parse(newSchemaJson)
        if (!Array.isArray(parsed)) {
          toast.error("settingsSchema должен быть JSON-массивом полей")
          return
        }
        parsedSchema = parsed as PluginSettingField[]
      } catch (err) {
        toast.error(err, "Некорректный JSON в settingsSchema")
        return
      }
    }
    let parsedRoutes: PluginRouteDef[] | undefined
    if (newRoutesJson.trim()) {
      try {
        const p = JSON.parse(newRoutesJson)
        if (!Array.isArray(p)) throw new Error("routes должен быть массивом")
        parsedRoutes = p as PluginRouteDef[]
      } catch (err) {
        toast.error(err, "Некорректный JSON в HTTP routes")
        return
      }
    }
    let parsedDesktopAssets: PluginDesktopAssetDef[] | undefined
    if (newDesktopAssetsJson.trim()) {
      try {
        const p = JSON.parse(newDesktopAssetsJson)
        if (!Array.isArray(p)) throw new Error("desktop.assets должен быть массивом")
        parsedDesktopAssets = p as PluginDesktopAssetDef[]
      } catch (err) {
        toast.error(err, "Некорректный JSON в Desktop assets")
        return
      }
    }
    let parsedUiActions: Array<{ id: string; label: string; variant?: "primary" | "secondary" | "danger"; target?: "server" | "desktop" }> | undefined
    if (newUiActionsJson.trim()) {
      try {
        const p = JSON.parse(newUiActionsJson)
        if (!Array.isArray(p)) throw new Error("ui.actions должен быть массивом")
        parsedUiActions = p
      } catch (err) {
        toast.error(err, "Некорректный JSON в UI actions")
        return
      }
    }

    setCreating(true)
    try {
      const skillList = newSkillName.trim()
        ? [
            {
              id: slugifyClientPluginName(newSkillName.trim()),
              name: newSkillName.trim(),
              command: newSkillCmd.trim() || undefined,
              description: newSkillDesc.trim() || newSkillName.trim(),
              content: newSkillContent.trim() || `# ${newSkillName.trim()}`,
              enabled: true,
            },
          ]
        : []
      const ruleList = newRuleContent.trim()
        ? [{ id: "custom-rule", title: "Custom Rule", content: newRuleContent.trim(), alwaysApply: true }]
        : []

      const needsServerEngine = newRuntime === "server" || newRuntime === "cross-platform"
      const hasServerCode = needsServerEngine && newServerCode.trim().length > 0
      const eventsArr = newCapabilities.includes("events")
        ? newEventsList.split(/[,\n]+/).map((s) => s.trim()).filter(Boolean)
        : undefined
      const providersArr = newCapabilities.includes("provider")
        ? newProviderTargets.split(/[,\n]+/).map((s) => s.trim().toLowerCase()).filter(Boolean)
        : undefined

      const manifestObj: Record<string, unknown> = {
        name: newName.trim(),
        version: "1.0",
        description: newDesc.trim() || "Пользовательский плагин",
        runtime: newRuntime,
        allowedScopes: newAllowedScopes,
        capabilities: newCapabilities,
        permissions: newPermissions,
        ...(parsedSchema ? { settingsSchema: parsedSchema } : {}),
        ...(needsServerEngine
          ? {
              engine: {
                ...(hasServerCode ? { entry: "server/index.mjs" } : {}),
                ...(newCapabilities.includes("service")
                  ? { service: { autoStart: true, restartOnCrash: true, maxRestarts: 5 } }
                  : {}),
                ...(eventsArr && eventsArr.length > 0 ? { events: eventsArr } : {}),
                ...(parsedRoutes && parsedRoutes.length > 0 ? { routes: parsedRoutes } : {}),
                ...(providersArr && providersArr.length > 0
                  ? { providerMiddleware: { providers: providersArr, hooks: ["beforeRequest", "afterResponse"] } }
                  : {}),
              },
            }
          : {}),
        ...((newRuntime === "desktop" || newRuntime === "cross-platform") && parsedDesktopAssets?.length
          ? { desktop: { assets: parsedDesktopAssets } }
          : {}),
        ...(parsedUiActions?.length ? { ui: { actions: parsedUiActions } } : {}),
        ...(skillList.length > 0 ? { skills: skillList } : {}),
        ...(ruleList.length > 0 ? { rules: ruleList } : {}),
      }

      const filesMap: Record<string, string> | undefined = hasServerCode
        ? {
            "lessgravity-plugin.json": JSON.stringify(manifestObj, null, 2),
            "server/index.mjs": newServerCode,
          }
        : undefined

      const res = await client.post<{ plugin: InstalledPlugin }>("/api/plugins", {
        name: newName.trim(),
        description: newDesc.trim() || "Пользовательский плагин",
        format: newFormat,
        source: "custom",
        scope: effectiveScope,
        isShared: effectiveScope === "global",
        runtime: newRuntime,
        allowedScopes: newAllowedScopes,
        capabilities: newCapabilities,
        permissions: newPermissions,
        manifest: manifestObj,
        ...(filesMap ? { files: filesMap } : { skills: skillList, rules: ruleList }),
        ...(parsedSchema ? { settingsSchema: parsedSchema } : {}),
      })
      toast.success(
        `Плагин «${res.plugin.name}» создан (${effectiveScope === "global" ? "для всех" : "для себя · 24/7"})`
      )
      setNewName("")
      setNewDesc("")
      setNewSkillName("")
      setNewSkillCmd("")
      setNewSkillDesc("")
      setNewSkillContent("")
      setNewRuleContent("")
      setNewSchemaJson("")
      setNewServerCode("")
      setNewRoutesJson("")
      setNewDesktopAssetsJson("")
      setNewUiActionsJson("")
      await loadPlugins()
      setSubTab("installed")
    } catch (err) {
      toast.error(err, "Ошибка создания плагина")
    } finally {
      setCreating(false)
    }
  }

  const activeSkillsCount = useMemo(
    () =>
      plugins
        .filter((p) => p.enabled && p.userEnabledOverride !== false)
        .reduce((s, p) => s + p.skills.filter((k) => k.enabled).length, 0),
    [plugins]
  )

  return (
    <div className="h-full flex flex-col bg-[#09090d] text-zinc-100 overflow-hidden">
      {/* Top Header */}
      <div className="px-6 py-4 border-b border-white/[0.07] bg-[#0c0d14] flex items-center justify-between gap-4">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-violet-500/25 to-cyan-500/20 border border-violet-500/35 flex items-center justify-center text-violet-300 shrink-0">
            <Puzzle className="w-4.5 h-4.5" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2 min-w-0">
              <h1 className="text-base font-bold text-white tracking-tight truncate">Плагины и скиллы</h1>
              <span className="px-2 py-0.5 rounded-full bg-violet-500/15 border border-violet-500/30 text-[10px] font-medium text-violet-200 shrink-0">
                Lessgravity + Claude Code
              </span>
            </div>
            <p className="text-xs text-zinc-400 truncate">
              Установлено плагинов: {plugins.length} · Активных скиллов: {activeSkillsCount}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {/* Install Ownership Scope: Admin chooses "Для всех" vs "Для себя"; regular users always install "Для себя" (24/7 isolated on server) */}
          {isAdmin ? (
            <div
              className="inline-flex items-center rounded-xl border border-white/[0.08] bg-[#090a10] p-0.5 text-[11px]"
              title="Область установки новых плагинов на сервере"
            >
              <button
                type="button"
                onClick={() => setInstallScope("global")}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg font-medium transition cursor-pointer whitespace-nowrap ${
                  installScope === "global"
                    ? "bg-emerald-500/20 text-emerald-200 border border-emerald-500/35"
                    : "text-zinc-400 hover:text-zinc-200 border border-transparent"
                }`}
              >
                <Globe className="w-3 h-3" />
                <span>Для всех</span>
              </button>
              <button
                type="button"
                onClick={() => setInstallScope("user")}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg font-medium transition cursor-pointer whitespace-nowrap ${
                  installScope === "user"
                    ? "bg-violet-500/20 text-violet-200 border border-violet-500/35"
                    : "text-zinc-400 hover:text-zinc-200 border border-transparent"
                }`}
              >
                <User className="w-3 h-3" />
                <span>Для себя</span>
              </button>
            </div>
          ) : (
            <span
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-violet-500/12 border border-violet-500/30 text-[11px] font-medium text-violet-200 whitespace-nowrap"
              title="Плагины устанавливаются в вашей изолированной области на сервере и работают 24/7 даже без включённого ПК"
            >
              <User className="w-3.5 h-3.5" />
              <span>Для себя · 24/7</span>
            </span>
          )}
          <button
            type="button"
            onClick={loadPlugins}
            className="p-2 rounded-xl bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.08] text-zinc-300 cursor-pointer"
            title="Обновить список"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
          </button>
        </div>
      </div>

      {/* Tabs + Search Bar */}
      <div className="px-6 py-2.5 border-b border-white/[0.06] bg-[#0b0c12] flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1.5">
          {[
            { id: "installed" as const, label: `Установленные (${plugins.length})`, icon: Puzzle },
            { id: "skills" as const, label: `Скиллы (${allSkills.length})`, icon: BookOpen },
            { id: "import" as const, label: "Импорт / Создать", icon: Plus },
            { id: "github" as const, label: "GitHub Поиск", icon: GitBranch },
          ].map((t) => {
            const Icon = t.icon
            const active = subTab === t.id
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setSubTab(t.id)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium border transition cursor-pointer ${
                  active
                    ? "bg-violet-600/25 border-violet-500/45 text-white"
                    : "bg-white/[0.02] border-white/[0.06] text-zinc-400 hover:text-zinc-200 hover:bg-white/[0.05]"
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{t.label}</span>
              </button>
            )
          })}
        </div>

        {(subTab === "installed" || subTab === "skills") && (
          <div className="relative w-64">
            <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Поиск плагинов и скиллов..."
              className="w-full rounded-xl bg-[#090a10] border border-white/[0.08] pl-8 pr-3 py-1.5 text-xs text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-violet-500/50"
            />
          </div>
        )}
      </div>

      {/* Main Scrollable Content */}
      <div ref={scrollContainerRef} className="flex-1 overflow-y-auto p-6">
        {subTab === "installed" && (
          <div className="max-w-5xl mx-auto space-y-3">
            {loading && plugins.length === 0 ? (
              <div className="py-20 flex flex-col items-center gap-2 text-zinc-400">
                <Loader2 className="w-6 h-6 animate-spin text-violet-400" />
                <span className="text-xs">Загрузка плагинов...</span>
              </div>
            ) : filteredPlugins.length === 0 ? (
              <div className="py-16 text-center rounded-2xl border border-dashed border-white/[0.1] bg-white/[0.01] space-y-2">
                <Puzzle className="w-8 h-8 text-zinc-600 mx-auto" />
                <div className="text-sm font-medium text-zinc-300">Плагины не найдены</div>
                <p className="text-xs text-zinc-500">
                  {isElectron
                    ? "Установите плагин из GitHub, локальной папки или создайте свой во вкладке «Импорт / Создать»."
                    : "Установите плагин из GitHub или создайте свой во вкладке «Импорт / Создать»."}
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                {filteredPlugins.map((p) => {
                  const runtimeKey: PluginRuntimeTarget = p.runtime || "sandbox"
                  const rtOpt = RUNTIME_OPTIONS.find((r) => r.id === runtimeKey) || RUNTIME_OPTIONS[0]
                  const isPersonal = p.scope === "user" || !p.isShared
                  const isLegacyLocal = p.installScope === "local"
                  const effectiveActive = p.enabled && p.userEnabledOverride !== false
                  const canEdit = isLegacyLocal || p.canEdit !== false
                  const canDelete = isLegacyLocal || (p.canDelete !== false && p.source !== "builtin")
                  const caps = p.capabilities || []
                  const hasWorker =
                    !isLegacyLocal &&
                    (runtimeKey === "server" || runtimeKey === "cross-platform") &&
                    Boolean(p.manifest?.engine?.entry)

                  return (
                    <div
                      key={p.id}
                      className={`rounded-2xl border p-4 flex flex-col gap-3 transition ${
                        effectiveActive
                          ? "bg-[#11131d] border-white/[0.09] hover:border-violet-500/35"
                          : "bg-[#0d0e15] border-white/[0.05] opacity-70"
                      }`}
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="text-sm font-semibold text-white truncate">{p.name}</span>
                            <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-white/[0.06] text-zinc-300">
                              v{p.version}
                            </span>
                            <span
                              className={`inline-flex items-center gap-1 text-[10px] px-1.5 py-0.5 rounded font-medium border ${
                                isLegacyLocal
                                  ? "bg-cyan-500/15 text-cyan-300 border-cyan-500/25"
                                  : isPersonal
                                    ? "bg-violet-500/15 text-violet-200 border-violet-500/30"
                                    : "bg-emerald-500/15 text-emerald-200 border-emerald-500/30"
                              }`}
                            >
                              {isLegacyLocal ? (
                                <>
                                  <Laptop className="w-2.5 h-2.5" />
                                  <span>Локально (ПК)</span>
                                </>
                              ) : isPersonal ? (
                                <>
                                  <User className="w-2.5 h-2.5" />
                                  <span>Для себя</span>
                                </>
                              ) : (
                                <>
                                  <Globe className="w-2.5 h-2.5" />
                                  <span>Общий</span>
                                </>
                              )}
                            </span>
                            <span className={`text-[10px] px-1.5 py-0.5 rounded font-medium border ${rtOpt.badgeCls}`}>
                              {rtOpt.short}
                            </span>
                            {hasWorker && p.runtimeStatus && (
                              <span
                                className={`inline-flex items-center gap-1 text-[10px] px-1.5 py-0.5 rounded border ${
                                  p.runtimeStatus.state === "running"
                                    ? "bg-emerald-500/15 text-emerald-300 border-emerald-500/30"
                                    : p.runtimeStatus.state === "error"
                                      ? "bg-rose-500/15 text-rose-300 border-rose-500/30"
                                      : "bg-zinc-700/40 text-zinc-400 border-white/[0.08]"
                                }`}
                                title={p.runtimeStatus.lastError || `Статус сервиса: ${p.runtimeStatus.state}`}
                              >
                                <span
                                  className={`w-1.5 h-1.5 rounded-full ${
                                    p.runtimeStatus.state === "running"
                                      ? "bg-emerald-400 animate-pulse"
                                      : p.runtimeStatus.state === "error"
                                        ? "bg-rose-400"
                                        : "bg-zinc-500"
                                  }`}
                                />
                                {p.runtimeStatus.state === "running"
                                  ? "Онлайн"
                                  : p.runtimeStatus.state === "error"
                                    ? "Ошибка"
                                    : "Стоп"}
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-zinc-500 mt-0.5 font-mono truncate">
                            {p.slug}
                            {p.author ? ` · ${p.author}` : ""}
                            {p.source === "builtin" ? " · встроенный" : ""}
                          </div>
                        </div>

                        <button
                          type="button"
                          disabled={busyId === p.id}
                          onClick={() => togglePluginEnabled(p)}
                          className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold transition cursor-pointer shrink-0 ${
                            effectiveActive
                              ? "bg-emerald-500/20 text-emerald-300 border border-emerald-500/35 hover:bg-emerald-500/30"
                              : "bg-zinc-800 text-zinc-400 border border-white/[0.08] hover:text-white"
                          }`}
                        >
                          {canEdit
                            ? p.enabled
                              ? "Включён"
                              : "Выключен"
                            : effectiveActive
                              ? "Активен"
                              : "Скрыт"}
                        </button>
                      </div>

                      <p className="text-xs text-zinc-400 leading-relaxed line-clamp-2">
                        {p.description || "Без описания"}
                      </p>

                      {!isElectron && runtimeKey === "desktop" && (
                        <div className="px-2.5 py-1.5 rounded-lg bg-cyan-500/10 border border-cyan-500/20 text-[10.5px] text-cyan-200 inline-flex items-center gap-1.5">
                          <Info className="w-3 h-3 shrink-0" />
                          <span>Активируется в Desktop-приложении</span>
                        </div>
                      )}

                      {/* Capability Pills */}
                      <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
                        {p.skills.length > 0 && (
                          <span className="px-2 py-0.5 rounded-md bg-white/[0.04] border border-white/[0.06] text-zinc-300">
                            Скиллов: {p.skills.length}
                          </span>
                        )}
                        {p.rules.length > 0 && (
                          <span className="px-2 py-0.5 rounded-md bg-white/[0.04] border border-white/[0.06] text-zinc-300">
                            Правил: {p.rules.length}
                          </span>
                        )}
                        {p.mcpServers.length > 0 && (
                          <span className="px-2 py-0.5 rounded-md bg-cyan-500/10 border border-cyan-500/25 text-cyan-300">
                            MCP: {p.mcpServers.length}
                          </span>
                        )}
                        {p.agents.length > 0 && (
                          <span className="px-2 py-0.5 rounded-md bg-indigo-500/10 border border-indigo-500/25 text-indigo-300">
                            Агентов: {p.agents.length}
                          </span>
                        )}
                        {caps.includes("service") && (
                          <span className="px-2 py-0.5 rounded-md bg-emerald-500/10 border border-emerald-500/25 text-emerald-300">
                            Сервис 24/7
                          </span>
                        )}
                        {caps.includes("provider") && (
                          <span className="px-2 py-0.5 rounded-md bg-amber-500/10 border border-amber-500/25 text-amber-300">
                            Провайдер
                          </span>
                        )}
                        {caps.includes("routes") && (
                          <span className="px-2 py-0.5 rounded-md bg-sky-500/10 border border-sky-500/25 text-sky-300">
                            API / Webhooks
                          </span>
                        )}
                        {caps.includes("desktop") && (
                          <span className="px-2 py-0.5 rounded-md bg-cyan-500/10 border border-cyan-500/25 text-cyan-300">
                            Desktop
                          </span>
                        )}
                        {p.settingsSchema.length > 0 && (
                          <span className="px-2 py-0.5 rounded-md bg-violet-500/10 border border-violet-500/25 text-violet-300">
                            Настроек: {p.settingsSchema.length}
                          </span>
                        )}
                      </div>

                      {/* Footer Actions */}
                      <div className="pt-2 border-t border-white/[0.05] flex items-center justify-between gap-2 mt-auto">
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => onOpenPluginSettings(p.id)}
                            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white/[0.05] hover:bg-violet-500/20 border border-white/[0.08] hover:border-violet-500/35 text-xs text-zinc-200 cursor-pointer transition"
                          >
                            <Settings2 className="w-3.5 h-3.5 text-violet-300" />
                            <span>Настройки</span>
                          </button>
                          {isLegacyLocal && (
                            <button
                              type="button"
                              disabled={busyId === p.id}
                              onClick={() => migrateLegacyLocalToServer(p)}
                              className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-violet-500/15 hover:bg-violet-500/25 border border-violet-500/30 text-[11px] text-violet-200 cursor-pointer transition"
                              title="Перенести в личную область на сервере, чтобы работал 24/7 без ПК"
                            >
                              <CloudUpload className="w-3 h-3" />
                              <span>На сервер 24/7</span>
                            </button>
                          )}
                        </div>

                        <div className="flex items-center gap-1.5">
                          {p.sourceUrl && p.sourceUrl.startsWith("http") && (
                            <button
                              type="button"
                              onClick={() =>
                                window.lessgravityDesktop
                                  ? window.lessgravityDesktop.openExternal(p.sourceUrl)
                                  : window.open(p.sourceUrl, "_blank")
                              }
                              className="p-1.5 rounded-lg text-zinc-500 hover:text-zinc-200 hover:bg-white/[0.06] cursor-pointer"
                              title="Открыть источник"
                            >
                              <ExternalLink className="w-3.5 h-3.5" />
                            </button>
                          )}
                          {canDelete && (
                            <button
                              type="button"
                              disabled={busyId === p.id}
                              onClick={() => deletePlugin(p)}
                              className="p-1.5 rounded-lg text-zinc-500 hover:text-rose-400 hover:bg-rose-500/10 cursor-pointer"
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

        {subTab === "skills" && (
          <div className="max-w-5xl mx-auto grid grid-cols-1 lg:grid-cols-5 gap-4">
            <div className="lg:col-span-2 space-y-2">
              {allSkills.length === 0 ? (
                <div className="p-8 text-center rounded-2xl border border-dashed border-white/[0.1] text-xs text-zinc-500">
                  Скиллы не найдены.
                </div>
              ) : (
                allSkills.map(({ key, plugin, skill }) => {
                  const selected = selectedSkillKey === key || (!selectedSkillKey && allSkills[0]?.key === key)
                  const canEditSkill = plugin.installScope === "local" || plugin.canEdit !== false
                  return (
                    <div
                      key={key}
                      onClick={() => setSelectedSkillKey(key)}
                      className={`p-3 rounded-xl border cursor-pointer transition ${
                        selected
                          ? "bg-violet-500/15 border-violet-500/40"
                          : "bg-[#11131d] border-white/[0.06] hover:border-white/[0.14]"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <Wand2 className="w-3.5 h-3.5 text-violet-300 shrink-0" />
                          <span className="text-xs font-semibold text-white truncate">{skill.name}</span>
                          {skill.command && (
                            <span className="px-1.5 py-0.5 rounded bg-cyan-500/15 text-cyan-300 font-mono text-[10px]">
                              {skill.command}
                            </span>
                          )}
                        </div>
                        {canEditSkill ? (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation()
                              toggleSkillEnabled(plugin, skill.id)
                            }}
                            className={`px-2 py-0.5 rounded text-[10px] font-semibold cursor-pointer ${
                              skill.enabled
                                ? "bg-emerald-500/20 text-emerald-300"
                                : "bg-zinc-800 text-zinc-500"
                            }`}
                          >
                            {skill.enabled ? "ON" : "OFF"}
                          </button>
                        ) : (
                          <span
                            className={`px-2 py-0.5 rounded text-[10px] font-semibold ${
                              skill.enabled ? "bg-emerald-500/15 text-emerald-300" : "bg-zinc-800 text-zinc-500"
                            }`}
                          >
                            {skill.enabled ? "ON" : "OFF"}
                          </span>
                        )}
                      </div>
                      <p className="text-[11px] text-zinc-400 mt-1 line-clamp-2">{skill.description}</p>
                      <div className="text-[10px] text-zinc-500 font-mono mt-1.5">
                        {plugin.slug}:{skill.id}
                      </div>
                    </div>
                  )
                })
              )}
            </div>

            <div className="lg:col-span-3">
              {(() => {
                const chosen =
                  allSkills.find((x) => x.key === selectedSkillKey) || allSkills[0] || null
                if (!chosen) {
                  return (
                    <div className="h-64 rounded-2xl border border-white/[0.06] bg-[#0e1018] flex items-center justify-center text-xs text-zinc-500">
                      Выберите скилл слева для просмотра инструкций SKILL.md
                    </div>
                  )
                }
                return (
                  <div className="rounded-2xl border border-white/[0.08] bg-[#0e1018] overflow-hidden flex flex-col">
                    <div className="px-4 py-3 border-b border-white/[0.07] flex items-center justify-between gap-2">
                      <div>
                        <div className="text-sm font-semibold text-white">{chosen.skill.name}</div>
                        <div className="text-[11px] text-zinc-400">
                          Плагин: {chosen.plugin.name} · Вызов агентом:{" "}
                          <code className="text-violet-300">
                            skill_load(&quot;{chosen.plugin.slug}:{chosen.skill.id}&quot;)
                          </code>
                        </div>
                      </div>
                      {chosen.skill.command && (
                        <span className="px-2 py-1 rounded-lg bg-cyan-500/15 border border-cyan-500/30 font-mono text-xs text-cyan-200">
                          {chosen.skill.command}
                        </span>
                      )}
                    </div>
                    <pre className="p-4 text-xs font-mono text-zinc-200 whitespace-pre-wrap break-words max-h-[56vh] overflow-y-auto leading-relaxed">
                      {chosen.skill.content}
                    </pre>
                  </div>
                )
              })()}
            </div>
          </div>
        )}

        {subTab === "import" && (
          <div className="max-w-4xl mx-auto space-y-5">
            {/* 1. Local PC Import (Desktop App ONLY — completely hidden in Web!) */}
            {isElectron && (
              <div className="rounded-2xl border border-white/[0.08] bg-[#11131d] p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-semibold text-white">Локальный импорт (Claude Code и папки)</h3>
                    <p className="text-xs text-zinc-400">
                      Читает <code>lessgravity-plugin.json</code>, <code>.claude-plugin/plugin.json</code>,{" "}
                      <code>SKILL.md</code>, <code>server/*.mjs</code>, <code>.mcp.json</code> и <code>hooks.json</code>.
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={scanningClaude}
                      onClick={handleScanClaudeLocal}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/30 text-xs font-medium text-amber-200 cursor-pointer disabled:opacity-40"
                    >
                      {scanningClaude ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Sparkles className="w-3.5 h-3.5" />
                      )}
                      <span>Сканировать ~/.claude</span>
                    </button>
                    <button
                      type="button"
                      onClick={handlePickFolderImport}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white/[0.06] hover:bg-white/[0.1] border border-white/[0.1] text-xs font-medium text-zinc-100 cursor-pointer"
                    >
                      <FolderOpen className="w-3.5 h-3.5 text-violet-300" />
                      <span>Выбрать папку...</span>
                    </button>
                  </div>
                </div>

                {claudeBundles.length > 0 && (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-2 pt-2">
                    {claudeBundles.map((b) => (
                      <div
                        key={b.slug}
                        className="p-3 rounded-xl border border-amber-500/25 bg-amber-500/[0.06] flex items-center justify-between gap-2"
                      >
                        <div className="min-w-0">
                          <div className="text-xs font-semibold text-white truncate">{b.name}</div>
                          <div className="text-[10px] text-zinc-400 truncate">
                            Файлов: {Object.keys(b.files).length} · Скиллов/команд: {b.skillCount}
                          </div>
                        </div>
                        <button
                          type="button"
                          disabled={busyId === b.slug}
                          onClick={() => handleInstallLocalBundle(b)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-violet-600 hover:bg-violet-500 text-xs font-semibold text-white cursor-pointer shrink-0 disabled:opacity-50"
                        >
                          <Download className="w-3 h-3" />
                          <span>Импорт</span>
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* 2. GitHub Repository Direct Import */}
            <div className="rounded-2xl border border-white/[0.08] bg-[#11131d] p-4 space-y-3">
              <div>
                <h3 className="text-sm font-semibold text-white">Установка из GitHub репозитория</h3>
                <p className="text-xs text-zinc-400">
                  Укажите любой публичный репозиторий с плагином Lessgravity или Claude Code (<code>owner/repo</code> или
                  полная ссылка).
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <input
                  value={repoInput}
                  onChange={(e) => setRepoInput(e.target.value)}
                  placeholder="https://github.com/owner/my-lessgravity-plugin"
                  className="flex-1 min-w-[240px] rounded-xl bg-[#090a10] border border-white/[0.09] px-3 py-2 text-xs text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-violet-500/50"
                />
                <input
                  value={repoRef}
                  onChange={(e) => setRepoRef(e.target.value)}
                  placeholder="ветка/тег (опц.)"
                  className="w-36 rounded-xl bg-[#090a10] border border-white/[0.09] px-3 py-2 text-xs text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-violet-500/50"
                />
                <button
                  type="button"
                  disabled={importingRepo || !repoInput.trim()}
                  onClick={() => handleImportGitHub()}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-violet-600 hover:bg-violet-500 text-xs font-semibold text-white cursor-pointer disabled:opacity-40"
                >
                  {importingRepo ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
                  <span>Установить</span>
                </button>
              </div>
            </div>

            {/* 3. Visual Creator for Custom Plugin + Developer Platform Settings */}
            <form
              onSubmit={handleCreateCustomPlugin}
              className="rounded-2xl border border-white/[0.08] bg-[#11131d] p-4 space-y-3.5"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-semibold text-white">Создать свой плагин</h3>
                  <p className="text-xs text-zinc-400">
                    Создайте скилл для агента, серверного бота 24/7, middleware для провайдера или Desktop-расширение.
                  </p>
                </div>
                <select
                  value={newFormat}
                  onChange={(e) => setNewFormat(e.target.value as "lessgravity" | "claude-code")}
                  className="rounded-xl bg-[#090a10] border border-white/[0.09] px-2.5 py-1.5 text-xs text-zinc-200 focus:outline-none"
                >
                  <option value="lessgravity">Формат Lessgravity</option>
                  <option value="claude-code">Формат Claude Code</option>
                </select>
              </div>

              {/* Quick Developer Templates */}
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[11px] text-zinc-500 mr-1">Шаблон:</span>
                {[
                  { id: "agent" as const, label: "Скилл / Правила" },
                  { id: "telegram_bot" as const, label: "Серверный бот 24/7" },
                  { id: "provider_fix" as const, label: "Провайдер Middleware (фикс)" },
                  { id: "desktop" as const, label: "Desktop + VSIX" },
                ].map((tpl) => (
                  <button
                    key={tpl.id}
                    type="button"
                    onClick={() => applyCreatorTemplate(tpl.id)}
                    className="px-2.5 py-1 rounded-lg bg-white/[0.04] hover:bg-violet-500/20 border border-white/[0.08] hover:border-violet-500/35 text-[11px] text-zinc-200 cursor-pointer transition"
                  >
                    {tpl.label}
                  </button>
                ))}
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <input
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder="Название плагина (например, Telegram Remote Bot)"
                  className="rounded-xl bg-[#090a10] border border-white/[0.09] px-3 py-2 text-xs text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-violet-500/50"
                />
                <input
                  value={newDesc}
                  onChange={(e) => setNewDesc(e.target.value)}
                  placeholder="Краткое описание"
                  className="rounded-xl bg-[#090a10] border border-white/[0.09] px-3 py-2 text-xs text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-violet-500/50"
                />
              </div>

              {/* Collapsible Developer Platform Settings (Runtime Target, Allowed Scopes, Capabilities, Permissions, Code) */}
              <div className="rounded-xl border border-violet-500/25 bg-[#0c0d16] overflow-hidden">
                <button
                  type="button"
                  onClick={() => setDevSettingsOpen((v) => !v)}
                  className="w-full px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs font-semibold text-violet-200 hover:bg-white/[0.02] cursor-pointer"
                >
                  <span className="flex items-center gap-2">
                    <Code2 className="w-3.5 h-3.5 text-violet-400" />
                    <span>Настройки разработчика (среда выполнения, возможности и права)</span>
                    <span className="px-1.5 py-0.5 rounded bg-violet-500/20 font-mono text-[10px] text-violet-200">
                      {newRuntime}
                    </span>
                  </span>
                  {devSettingsOpen ? (
                    <ChevronDown className="w-3.5 h-3.5 text-zinc-400" />
                  ) : (
                    <ChevronRight className="w-3.5 h-3.5 text-zinc-400" />
                  )}
                </button>

                {devSettingsOpen && (
                  <div className="p-3.5 pt-1 border-t border-white/[0.06] space-y-3.5">
                    {/* Runtime Target Selector */}
                    <div className="space-y-1.5">
                      <div className="text-[11px] font-medium text-zinc-300 flex items-center gap-1.5">
                        <Cpu className="w-3.5 h-3.5 text-emerald-400" />
                        <span>Где выполняется плагин (runtime)</span>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        {RUNTIME_OPTIONS.map((opt) => {
                          const active = newRuntime === opt.id
                          return (
                            <button
                              key={opt.id}
                              type="button"
                              onClick={() => setNewRuntime(opt.id)}
                              className={`text-left p-2.5 rounded-xl border transition cursor-pointer ${
                                active
                                  ? "bg-violet-600/20 border-violet-500/50 text-white"
                                  : "bg-[#090a10] border-white/[0.07] text-zinc-300 hover:border-white/[0.15]"
                              }`}
                            >
                              <div className="flex items-center justify-between gap-1 text-xs font-semibold">
                                <span>{opt.label}</span>
                                <span className="font-mono text-[9.5px] text-zinc-400">{opt.id}</span>
                              </div>
                              <div className="text-[10.5px] text-zinc-400 mt-0.5 leading-snug">{opt.desc}</div>
                            </button>
                          )
                        })}
                      </div>
                    </div>

                    {/* Allowed Installation Scopes */}
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-[11px] text-zinc-400">Допустимые области установки:</span>
                      {(
                        [
                          ["user", "Для себя (user · 24/7)"],
                          ["global", "Для всех (global · сервер)"],
                        ] as const
                      ).map(([scId, label]) => {
                        const on = newAllowedScopes.includes(scId)
                        return (
                          <button
                            key={scId}
                            type="button"
                            onClick={() => toggleAllowedScope(scId)}
                            className={`px-2.5 py-1 rounded-lg text-[11px] border cursor-pointer transition ${
                              on
                                ? "bg-violet-500/20 border-violet-500/45 text-violet-100"
                                : "bg-[#090a10] border-white/[0.08] text-zinc-500"
                            }`}
                          >
                            {label}
                          </button>
                        )
                      })}
                    </div>

                    {/* Capabilities */}
                    <div className="space-y-1.5">
                      <div className="text-[11px] text-zinc-400">Точки расширения (capabilities):</div>
                      <div className="flex flex-wrap gap-1.5">
                        {CAPABILITY_OPTIONS.map((cap) => {
                          const on = newCapabilities.includes(cap.id)
                          return (
                            <button
                              key={cap.id}
                              type="button"
                              onClick={() => toggleCapability(cap.id)}
                              className={`px-2.5 py-1 rounded-lg text-[11px] border cursor-pointer transition ${
                                on
                                  ? "bg-emerald-500/20 border-emerald-500/40 text-emerald-200"
                                  : "bg-[#090a10] border-white/[0.08] text-zinc-400 hover:text-zinc-200"
                              }`}
                            >
                              {cap.label}
                            </button>
                          )
                        })}
                      </div>
                    </div>

                    {/* Permissions */}
                    <div className="space-y-1.5">
                      <div className="text-[11px] text-zinc-400 flex items-center gap-1.5">
                        <Shield className="w-3 h-3 text-amber-400" />
                        <span>Запрашиваемые права SDK (permissions):</span>
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {PERMISSION_OPTIONS.map((perm) => {
                          const on = newPermissions.includes(perm.id)
                          return (
                            <button
                              key={perm.id}
                              type="button"
                              onClick={() => togglePermission(perm.id)}
                              className={`px-2 py-0.5 rounded-md font-mono text-[10.5px] border cursor-pointer transition ${
                                on
                                  ? "bg-amber-500/20 border-amber-500/40 text-amber-200"
                                  : "bg-[#090a10] border-white/[0.08] text-zinc-500 hover:text-zinc-300"
                              }`}
                            >
                              {perm.label}
                            </button>
                          )
                        })}
                      </div>
                    </div>

                    {/* Server Runtime Code & Triggers */}
                    {(newRuntime === "server" || newRuntime === "cross-platform") && (
                      <div className="space-y-2.5 pt-1 border-t border-white/[0.06]">
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                          {newCapabilities.includes("provider") && (
                            <div className="space-y-1">
                              <label className="text-[11px] text-zinc-400">
                                Целевые провайдеры (через запятую или *)
                              </label>
                              <input
                                value={newProviderTargets}
                                onChange={(e) => setNewProviderTargets(e.target.value)}
                                placeholder="antigravity, anthropic"
                                className="w-full rounded-xl bg-[#090a10] border border-white/[0.09] px-3 py-1.5 text-xs font-mono text-zinc-100"
                              />
                            </div>
                          )}
                          {newCapabilities.includes("events") && (
                            <div className="space-y-1">
                              <label className="text-[11px] text-zinc-400">Подписка на события движка</label>
                              <input
                                value={newEventsList}
                                onChange={(e) => setNewEventsList(e.target.value)}
                                placeholder="session.status, session.message, pc_approval.requested"
                                className="w-full rounded-xl bg-[#090a10] border border-white/[0.09] px-3 py-1.5 text-xs font-mono text-zinc-100"
                              />
                            </div>
                          )}
                        </div>

                        <div className="space-y-1">
                          <label className="text-[11px] text-zinc-400">
                            Серверный модуль <code>server/index.mjs</code> (ESM, изолированный воркер)
                          </label>
                          <textarea
                            rows={7}
                            value={newServerCode}
                            onChange={(e) => setNewServerCode(e.target.value)}
                            placeholder="export default { async onStart(ctx) { ... }, async onAction(id, payload, ctx) { ... } }"
                            className="w-full rounded-xl bg-[#07080d] border border-white/[0.09] px-3 py-2 text-[11px] font-mono text-emerald-200 placeholder:text-zinc-600 focus:outline-none focus:border-violet-500/50"
                          />
                        </div>

                        {newCapabilities.includes("routes") && (
                          <textarea
                            rows={2}
                            value={newRoutesJson}
                            onChange={(e) => setNewRoutesJson(e.target.value)}
                            placeholder='HTTP маршруты (JSON): [{"method":"POST","path":"/webhook","auth":"public"}]'
                            className="w-full rounded-xl bg-[#090a10] border border-white/[0.09] px-3 py-2 text-[11px] font-mono text-zinc-200 placeholder:text-zinc-600"
                          />
                        )}
                      </div>
                    )}

                    {(newRuntime === "desktop" || newRuntime === "cross-platform") && (
                      <textarea
                        rows={2}
                        value={newDesktopAssetsJson}
                        onChange={(e) => setNewDesktopAssetsJson(e.target.value)}
                        placeholder='Desktop ассеты (JSON): [{"id":"ext","label":"VS Code VSIX","kind":"vsix","url":"https://...","extract":true}]'
                        className="w-full rounded-xl bg-[#090a10] border border-white/[0.09] px-3 py-2 text-[11px] font-mono text-cyan-200 placeholder:text-zinc-600"
                      />
                    )}

                    {newCapabilities.includes("ui") && (
                      <textarea
                        rows={2}
                        value={newUiActionsJson}
                        onChange={(e) => setNewUiActionsJson(e.target.value)}
                        placeholder='UI кнопки действий (JSON): [{"id":"status","label":"Проверить","variant":"primary","target":"server"}]'
                        className="w-full rounded-xl bg-[#090a10] border border-white/[0.09] px-3 py-2 text-[11px] font-mono text-zinc-200 placeholder:text-zinc-600"
                      />
                    )}
                  </div>
                )}
              </div>

              {newCapabilities.includes("agent") && (
                <>
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                    <input
                      value={newSkillName}
                      onChange={(e) => setNewSkillName(e.target.value)}
                      placeholder="Имя скилла (напр. api-audit)"
                      className="rounded-xl bg-[#090a10] border border-white/[0.09] px-3 py-2 text-xs text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-violet-500/50"
                    />
                    <input
                      value={newSkillCmd}
                      onChange={(e) => setNewSkillCmd(e.target.value)}
                      placeholder="Slash-команда (напр. /audit)"
                      className="rounded-xl bg-[#090a10] border border-white/[0.09] px-3 py-2 text-xs text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-violet-500/50"
                    />
                    <input
                      value={newSkillDesc}
                      onChange={(e) => setNewSkillDesc(e.target.value)}
                      placeholder="Когда вызывать скилл"
                      className="rounded-xl bg-[#090a10] border border-white/[0.09] px-3 py-2 text-xs text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-violet-500/50"
                    />
                  </div>

                  <textarea
                    rows={4}
                    value={newSkillContent}
                    onChange={(e) => setNewSkillContent(e.target.value)}
                    placeholder="Инструкции скилла (SKILL.md) — агент загрузит их по требованию через skill_load..."
                    className="w-full rounded-xl bg-[#090a10] border border-white/[0.09] px-3 py-2 text-xs font-mono text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-violet-500/50"
                  />

                  <textarea
                    rows={2}
                    value={newRuleContent}
                    onChange={(e) => setNewRuleContent(e.target.value)}
                    placeholder="Постоянное правило (опционально) — добавляется в системный промпт агента пока плагин включён"
                    className="w-full rounded-xl bg-[#090a10] border border-white/[0.09] px-3 py-2 text-xs text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-violet-500/50"
                  />
                </>
              )}

              <textarea
                rows={3}
                value={newSchemaJson}
                onChange={(e) => setNewSchemaJson(e.target.value)}
                placeholder='Схема настроек плагина (опц. JSON): [{"key":"apiToken","label":"API Token","type":"secret","scope":"install"},{"key":"chatId","label":"Ваш Chat ID","type":"string","scope":"user"}]'
                className="w-full rounded-xl bg-[#090a10] border border-white/[0.09] px-3 py-2 text-[11px] font-mono text-zinc-200 placeholder:text-zinc-600 focus:outline-none focus:border-violet-500/50"
              />

              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={creating || !newName.trim()}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-violet-600 hover:bg-violet-500 text-xs font-semibold text-white cursor-pointer disabled:opacity-40"
                >
                  {creating ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
                  <span>
                    {effectiveScope === "global"
                      ? "Создать плагин (для всех)"
                      : "Создать плагин (для себя)"}
                  </span>
                </button>
              </div>
            </form>
          </div>
        )}

        {subTab === "github" && (
          <div className="max-w-4xl mx-auto space-y-4">
            <div className="rounded-2xl border border-violet-500/25 bg-gradient-to-r from-violet-500/10 to-cyan-500/10 p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-sm font-semibold text-white">
                  <GitBranch className="w-4 h-4 text-violet-300" />
                  <span>Поиск плагинов и скиллов на GitHub</span>
                </div>
                <span className="px-2 py-0.5 rounded-full bg-white/[0.08] text-[10px] text-zinc-300">
                  Lessgravity · Claude Code · Agent Skills
                </span>
              </div>
              <form
                onSubmit={(e) => {
                  e.preventDefault()
                  handleSearchGitHub()
                }}
                className="flex flex-wrap gap-2"
              >
                <div className="relative flex-1 min-w-[220px]">
                  <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    value={ghQuery}
                    onChange={(e) => setGhQuery(e.target.value)}
                    placeholder="Поиск по ключевым словам (например: testing, docker, react, security)..."
                    className="w-full rounded-xl bg-[#090a10] border border-white/[0.1] pl-9 pr-3 py-2 text-xs text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-violet-500/50"
                  />
                </div>
                <div
                  className="inline-flex items-center gap-1.5 rounded-xl bg-[#090a10] border border-white/[0.1] px-2.5 py-1.5 text-xs text-zinc-200"
                  title="Сортировка результатов"
                >
                  <ArrowUpDown className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
                  <select
                    value={ghSort}
                    onChange={(e) => {
                      const nextSort = e.target.value as GitHubPluginSort
                      setGhSort(nextSort)
                      handleSearchGitHub(ghQuery, nextSort).catch(() => {})
                    }}
                    className="bg-transparent text-xs text-zinc-100 focus:outline-none cursor-pointer"
                  >
                    <option value="stars">По звёздам</option>
                    <option value="updated">По обновлению</option>
                    <option value="relevance">По релевантности</option>
                    <option value="forks">По форкам</option>
                  </select>
                </div>
                <button
                  type="submit"
                  disabled={ghSearching}
                  className="px-4 py-2 rounded-xl bg-violet-600 hover:bg-violet-500 text-xs font-semibold text-white cursor-pointer disabled:opacity-50 inline-flex items-center gap-1.5"
                >
                  {ghSearching ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Search className="w-3.5 h-3.5" />}
                  <span>Найти</span>
                </button>
              </form>
              {ghError && (
                <div className="text-xs text-amber-300 bg-amber-500/10 border border-amber-500/25 rounded-xl px-3 py-2">
                  {ghError}
                </div>
              )}
            </div>

            {ghSearching && ghResults.length === 0 ? (
              <div className="py-16 flex flex-col items-center gap-2 text-zinc-400">
                <Loader2 className="w-6 h-6 animate-spin text-violet-400" />
                <span className="text-xs">Поиск плагинов и скиллов на GitHub...</span>
              </div>
            ) : ghResults.length > 0 ? (
              <div className="space-y-2.5">
                {ghResults.map((r) => (
                  <div
                    key={r.fullName}
                    className="p-4 rounded-2xl border border-white/[0.08] bg-[#11131d] flex items-center justify-between gap-4"
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="flex items-center gap-2.5 flex-wrap">
                        <span className="text-sm font-semibold text-white">{r.fullName}</span>
                        <span className="inline-flex items-center gap-1 text-[11px] text-amber-300" title="Звёзды">
                          <Star className="w-3 h-3" />
                          {r.stars.toLocaleString("ru-RU")}
                        </span>
                        {(r.forks || 0) > 0 && (
                          <span className="inline-flex items-center gap-1 text-[11px] text-zinc-400" title="Форки">
                            <GitFork className="w-3 h-3" />
                            {(r.forks || 0).toLocaleString("ru-RU")}
                          </span>
                        )}
                        {r.updatedAt && (
                          <span
                            className="inline-flex items-center gap-1 text-[10.5px] text-zinc-500"
                            title={`Обновлено: ${new Date(r.updatedAt).toLocaleString("ru-RU")}`}
                          >
                            <Clock className="w-3 h-3" />
                            {new Date(r.updatedAt).toLocaleDateString("ru-RU")}
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-zinc-400 line-clamp-2">{r.description || "Без описания"}</p>
                      <div className="flex flex-wrap gap-1 pt-0.5">
                        {r.topics.slice(0, 6).map((t) => (
                          <span
                            key={t}
                            className="px-1.5 py-0.5 rounded bg-white/[0.05] text-[10px] text-zinc-400 font-mono"
                          >
                            #{t}
                          </span>
                        ))}
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() =>
                          window.lessgravityDesktop
                            ? window.lessgravityDesktop.openExternal(r.url)
                            : window.open(r.url, "_blank")
                        }
                        className="p-2 rounded-xl bg-white/[0.05] hover:bg-white/[0.1] text-zinc-300 cursor-pointer"
                        title="Открыть на GitHub"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        disabled={importingRepo}
                        onClick={() => handleImportGitHub(r.fullName)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-violet-600 hover:bg-violet-500 text-xs font-semibold text-white cursor-pointer disabled:opacity-40"
                      >
                        <Download className="w-3.5 h-3.5" />
                        <span>{effectiveScope === "global" ? "Для всех" : "Для себя"}</span>
                      </button>
                    </div>
                  </div>
                ))}

                {/* Infinite scroll sentinel & load-more footer */}
                <div ref={ghLoadMoreRef} className="py-3 flex flex-col items-center justify-center gap-2">
                  {ghLoadingMore ? (
                    <div className="inline-flex items-center gap-2 text-xs text-zinc-400">
                      <Loader2 className="w-4 h-4 animate-spin text-violet-400" />
                      <span>Загрузка следующих плагинов...</span>
                    </div>
                  ) : ghHasMore ? (
                    <button
                      type="button"
                      onClick={() => handleLoadMoreGitHub().catch(() => {})}
                      className="px-4 py-1.5 rounded-xl bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.08] text-xs text-zinc-300 cursor-pointer transition"
                    >
                      Загрузить ещё (показано {ghResults.length})
                    </button>
                  ) : (
                    <div className="text-[11px] text-zinc-500">
                      Показаны все найденные результаты ({ghResults.length})
                    </div>
                  )}
                </div>
              </div>
            ) : ghSearchedOnce && !ghSearching ? (
              <div className="py-12 text-center rounded-2xl border border-dashed border-white/[0.08] text-xs text-zinc-500 space-y-1">
                <Terminal className="w-6 h-6 mx-auto text-zinc-600" />
                <div>По запросу ничего не найдено. Попробуйте другой запрос или прямой импорт по ссылке во вкладке «Импорт / Создать».</div>
              </div>
            ) : (
              <div className="py-12 text-center rounded-2xl border border-dashed border-white/[0.08] text-xs text-zinc-500">
                Нажмите «Найти», чтобы загрузить каталог плагинов Lessgravity и Claude Code с GitHub.
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
