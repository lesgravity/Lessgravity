import { useEffect, useMemo, useState } from "react"
import {
  BookOpen,
  Check,
  Download,
  ExternalLink,
  FolderOpen,
  GitBranch,
  Info,
  Laptop,
  Loader2,
  Plus,
  Puzzle,
  RefreshCw,
  Search,
  Server,
  Settings2,
  Sparkles,
  Star,
  Terminal,
  Trash2,
  Wand2,
} from "lucide-react"
import type { EngineApiClient } from "../api"
import {
  deleteLocalPlugin,
  importGitHubPluginLocally,
  listLocalPlugins,
  parseClientPluginFiles,
  searchGitHubPluginsDirect,
  slugifyClientPluginName,
  subscribeLocalPlugins,
  updateLocalPlugin,
  upsertLocalPlugin,
  type GitHubPluginHit,
} from "../local-plugins"
import { toast } from "../toast"
import type { InstalledPlugin, PluginSettingField, ScannedLocalPluginBundle } from "../types"

interface PluginsViewProps {
  client: EngineApiClient
  isAdmin: boolean
  onOpenPluginSettings: (pluginId: string) => void
}

type PluginTab = "installed" | "skills" | "import" | "github"

export function PluginsView({ client, isAdmin, onOpenPluginSettings }: PluginsViewProps) {
  const [subTab, setSubTab] = useState<PluginTab>("installed")
  const [serverPlugins, setServerPlugins] = useState<InstalledPlugin[]>([])
  const [localPlugins, setLocalPlugins] = useState<InstalledPlugin[]>([])
  const [serverSupported, setServerSupported] = useState(true)
  const [installTarget, setInstallTarget] = useState<"server" | "local">(isAdmin ? "server" : "local")
  const [loading, setLoading] = useState(true)
  const [search, setSearch] = useState("")
  const [busyId, setBusyId] = useState<string | null>(null)

  // Local Claude scan state
  const [scanningClaude, setScanningClaude] = useState(false)
  const [claudeBundles, setClaudeBundles] = useState<ScannedLocalPluginBundle[]>([])

  // GitHub direct import + search
  const [repoInput, setRepoInput] = useState("")
  const [repoRef, setRepoRef] = useState("")
  const [importingRepo, setImportingRepo] = useState(false)
  const [ghQuery, setGhQuery] = useState("")
  const [ghSearching, setGhSearching] = useState(false)
  const [ghResults, setGhResults] = useState<GitHubPluginHit[]>([])
  const [ghSearchedOnce, setGhSearchedOnce] = useState(false)
  const [ghError, setGhError] = useState<string | null>(null)

  // Manual plugin / skill creator
  const [newName, setNewName] = useState("")
  const [newDesc, setNewDesc] = useState("")
  const [newFormat, setNewFormat] = useState<"lessgravity" | "claude-code">("lessgravity")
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
  const effectiveTarget: "server" | "local" = isAdmin && serverSupported ? installTarget : "local"

  useEffect(() => {
    setInstallTarget(isAdmin && serverSupported ? "server" : "local")
  }, [isAdmin, serverSupported])

  const plugins = useMemo(() => {
    const merged: InstalledPlugin[] = [
      ...serverPlugins.map((p) => ({ ...p, installScope: "server" as const })),
      ...localPlugins.map((p) => ({ ...p, installScope: "local" as const })),
    ]
    return merged
  }, [serverPlugins, localPlugins])

  async function loadPlugins() {
    setLoading(true)
    try {
      const [localList, serverRes] = await Promise.all([
        listLocalPlugins(),
        client
          .get<{ plugins: InstalledPlugin[] }>("/api/plugins")
          .then((r) => ({ ok: true as const, plugins: r.plugins || [] }))
          .catch((err: unknown) => {
            const msg = err instanceof Error ? err.message : String(err)
            const notSupported = /route not found|404/i.test(msg)
            return { ok: false as const, notSupported, err }
          }),
      ])
      setLocalPlugins(localList)
      if (serverRes.ok) {
        setServerSupported(true)
        setServerPlugins(serverRes.plugins)
      } else {
        setServerPlugins([])
        if (serverRes.notSupported) {
          setServerSupported(false)
        } else {
          toast.error(serverRes.err, "Не удалось загрузить серверные плагины")
        }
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
    const unsubLocal = subscribeLocalPlugins(() => {
      listLocalPlugins().then(setLocalPlugins).catch(() => {})
    })
    return () => {
      unsubEvents()
      unsubLocal()
    }
  }, [client])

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
      p.skills.map((s) => ({
        key: `${p.id}:${s.id}`,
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
        setLocalPlugins((prev) => prev.map((x) => (x.id === p.id ? { ...x, enabled: !p.enabled } : x)))
      } else {
        await client.patch(`/api/plugins/${p.id}`, { enabled: !p.enabled })
        setServerPlugins((prev) => prev.map((x) => (x.id === p.id ? { ...x, enabled: !p.enabled } : x)))
      }
    } catch (err) {
      toast.error(err, "Не удалось переключить плагин")
    } finally {
      setBusyId(null)
    }
  }

  async function toggleSkillEnabled(p: InstalledPlugin, skillId: string) {
    const nextSkills = p.skills.map((s) => (s.id === skillId ? { ...s, enabled: !s.enabled } : s))
    try {
      if (p.installScope === "local") {
        await updateLocalPlugin(p.id, { skills: nextSkills })
        setLocalPlugins((prev) => prev.map((x) => (x.id === p.id ? { ...x, skills: nextSkills } : x)))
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
        setLocalPlugins((prev) => prev.filter((x) => x.id !== p.id))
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
      if (effectiveTarget === "local") {
        const parsed = parseClientPluginFiles(b.files, {
          slug: b.slug,
          name: b.name,
          source: b.source,
          sourceUrl: b.path,
        })
        await upsertLocalPlugin(parsed)
        toast.success(`Плагин «${parsed.name}» установлен на этот ПК`)
      } else {
        await client.post("/api/plugins", {
          slug: b.slug,
          name: b.name,
          format: b.format,
          source: b.source,
          sourceUrl: b.path,
          files: b.files,
          isShared: true,
        })
        toast.success(`Плагин «${b.name}» установлен на сервер`)
      }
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
      if (effectiveTarget === "local") {
        const parsed = parseClientPluginFiles(files, {
          name: folderName,
          source: "local",
          sourceUrl: folder,
        })
        await upsertLocalPlugin(parsed)
        toast.success(`Установлен на ПК: «${parsed.name}» (${parsed.skills.length} скиллов)`, { id: tid })
      } else {
        const res = await client.post<{ plugin: InstalledPlugin }>("/api/plugins", {
          name: folderName,
          source: "local",
          sourceUrl: folder,
          files,
          isShared: true,
        })
        toast.success(`Установлен на сервер: «${res.plugin.name}» (${res.plugin.skills.length} скиллов)`, { id: tid })
      }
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
    const destLabel = effectiveTarget === "local" ? "на этот ПК" : "на сервер"
    const tid = toast.loading(`Установка ${target} (${destLabel})...`)
    try {
      if (effectiveTarget === "local") {
        const saved = await importGitHubPluginLocally(target, repoRef.trim() || undefined)
        toast.success(`Установлен на ПК: «${saved.name}» (${saved.skills.length} скиллов)`, { id: tid })
      } else {
        const res = await client.post<{ plugin: InstalledPlugin }>("/api/plugins/import-github", {
          repoUrl: target,
          ref: repoRef.trim() || undefined,
          isShared: true,
        })
        toast.success(`Установлен на сервер: «${res.plugin.name}» (${res.plugin.skills.length} скиллов)`, { id: tid })
      }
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

  async function handleSearchGitHub(queryOverride?: string) {
    const q = (queryOverride !== undefined ? queryOverride : ghQuery).trim()
    setGhSearching(true)
    setGhSearchedOnce(true)
    setGhError(null)
    try {
      let hits: GitHubPluginHit[] = []
      if (serverSupported) {
        try {
          const res = await client.get<{ results: GitHubPluginHit[] }>(
            `/api/plugins/github-search?q=${encodeURIComponent(q)}`
          )
          hits = res.results || []
        } catch {
          // Fall back to direct GitHub search from client
        }
      }
      if (hits.length === 0) {
        hits = await searchGitHubPluginsDirect(q)
      }
      setGhResults(hits)
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      setGhError(msg)
      toast.error(msg, "Ошибка поиска на GitHub")
    } finally {
      setGhSearching(false)
    }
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

      if (effectiveTarget === "local") {
        const slug = slugifyClientPluginName(newName.trim())
        const now = new Date().toISOString()
        const saved = await upsertLocalPlugin({
          id: `local_${slug}`,
          installScope: "local",
          ownerUserId: null,
          isShared: false,
          slug,
          name: newName.trim(),
          version: "1.0",
          description: newDesc.trim() || "Пользовательский плагин",
          author: "",
          format: newFormat,
          source: "custom",
          sourceUrl: "",
          enabled: true,
          skills: skillList,
          rules: ruleList,
          agents: [],
          mcpServers: [],
          hooks: [],
          settingsSchema: parsedSchema || [],
          settingsValues: {},
          createdAt: now,
          updatedAt: now,
        })
        toast.success(`Плагин «${saved.name}» создан на этом ПК`)
      } else {
        const res = await client.post<{ plugin: InstalledPlugin }>("/api/plugins", {
          name: newName.trim(),
          description: newDesc.trim() || "Пользовательский плагин",
          format: newFormat,
          source: "custom",
          isShared: true,
          skills: skillList,
          rules: ruleList,
          ...(parsedSchema ? { settingsSchema: parsedSchema } : {}),
        })
        toast.success(`Плагин «${res.plugin.name}» создан на сервере`)
      }
      setNewName("")
      setNewDesc("")
      setNewSkillName("")
      setNewSkillCmd("")
      setNewSkillDesc("")
      setNewSkillContent("")
      setNewRuleContent("")
      setNewSchemaJson("")
      await loadPlugins()
      setSubTab("installed")
    } catch (err) {
      toast.error(err, "Ошибка создания плагина")
    } finally {
      setCreating(false)
    }
  }

  const activeSkillsCount = useMemo(
    () => plugins.filter((p) => p.enabled).reduce((s, p) => s + p.skills.filter((k) => k.enabled).length, 0),
    [plugins]
  )

  return (
    <div className="h-full flex flex-col bg-[#09090d] text-zinc-100 overflow-hidden">
      {/* Top Header */}
      <div className="px-6 py-4 border-b border-white/[0.07] bg-[#0c0d14] flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-violet-500/25 to-cyan-500/20 border border-violet-500/35 flex items-center justify-center text-violet-300 shrink-0">
            <Puzzle className="w-4.5 h-4.5" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h1 className="text-base font-bold text-white tracking-tight">Плагины и скиллы</h1>
              <span className="px-2 py-0.5 rounded-full bg-violet-500/15 border border-violet-500/30 text-[10px] font-medium text-violet-200">
                Claude Code + Lessgravity
              </span>
            </div>
            <p className="text-xs text-zinc-400 truncate">
              Установлено плагинов: {plugins.length} · Активных скиллов: {activeSkillsCount} · Поддержка{" "}
              <code className="text-zinc-300">SKILL.md</code>, <code className="text-zinc-300">.claude-plugin</code>,{" "}
              <code className="text-zinc-300">.mcp.json</code> и собственных настроек плагинов
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          {/* Install Scope Selector: Admin defaults to Server with option for Local PC; regular users install ONLY locally on their PC */}
          {isAdmin && serverSupported ? (
            <div
              className="inline-flex items-center rounded-xl border border-white/[0.08] bg-[#090a10] p-0.5 text-[11px]"
              title="Куда устанавливать новые плагины"
            >
              <button
                type="button"
                onClick={() => setInstallTarget("server")}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg font-medium transition cursor-pointer ${
                  installTarget === "server"
                    ? "bg-emerald-500/20 text-emerald-200 border border-emerald-500/35"
                    : "text-zinc-400 hover:text-zinc-200 border border-transparent"
                }`}
              >
                <Server className="w-3 h-3" />
                <span>На сервер</span>
              </button>
              <button
                type="button"
                onClick={() => setInstallTarget("local")}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg font-medium transition cursor-pointer ${
                  installTarget === "local"
                    ? "bg-cyan-500/20 text-cyan-200 border border-cyan-500/35"
                    : "text-zinc-400 hover:text-zinc-200 border border-transparent"
                }`}
              >
                <Laptop className="w-3 h-3" />
                <span>На этот ПК</span>
              </button>
            </div>
          ) : (
            <span
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-cyan-500/12 border border-cyan-500/30 text-[11px] font-medium text-cyan-200"
              title="Плагины сохраняются и работают только на вашем компьютере"
            >
              <Laptop className="w-3.5 h-3.5" />
              <span>Установка: только на этот ПК</span>
            </span>
          )}
          {isElectron && (
            <button
              type="button"
              onClick={() => {
                setSubTab("import")
                handleScanClaudeLocal()
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/30 text-xs font-medium text-amber-200 cursor-pointer transition"
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span>Импорт из Claude Code</span>
            </button>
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

      {!serverSupported && (
        <div className="px-6 py-2 bg-cyan-500/10 border-b border-cyan-500/25 flex items-center gap-2 text-xs text-cyan-200">
          <Info className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
          <span>
            Подключённый сервер не поддерживает серверные плагины — все плагины сейчас устанавливаются и работают локально на этом ПК. Обновите сервер до v2.0 для общих серверных плагинов.
          </span>
        </div>
      )}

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
      <div className="flex-1 overflow-y-auto p-6">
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
                  Импортируйте плагин из ~/.claude, локальной папки или GitHub во вкладке «Импорт / Создать».
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                {filteredPlugins.map((p) => (
                  <div
                    key={p.id}
                    className={`rounded-2xl border p-4 flex flex-col gap-3 transition ${
                      p.enabled
                        ? "bg-[#11131d] border-white/[0.09] hover:border-violet-500/35"
                        : "bg-[#0d0e15] border-white/[0.05] opacity-70"
                    }`}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-sm font-semibold text-white truncate">{p.name}</span>
                          <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-white/[0.06] text-zinc-300">
                            v{p.version}
                          </span>
                          <span
                            className={`text-[10px] px-1.5 py-0.5 rounded font-medium ${
                              p.format === "claude-code"
                                ? "bg-amber-500/15 text-amber-300 border border-amber-500/25"
                                : "bg-violet-500/15 text-violet-300 border border-violet-500/25"
                            }`}
                          >
                            {p.format === "claude-code" ? "Claude Code" : "Lessgravity"}
                          </span>
                          <span
                            className={`inline-flex items-center gap-1 text-[10px] px-1.5 py-0.5 rounded font-medium ${
                              p.installScope === "local"
                                ? "bg-cyan-500/15 text-cyan-300 border border-cyan-500/25"
                                : "bg-emerald-500/15 text-emerald-300 border border-emerald-500/25"
                            }`}
                          >
                            {p.installScope === "local" ? (
                              <>
                                <Laptop className="w-2.5 h-2.5" />
                                <span>Этот ПК</span>
                              </>
                            ) : (
                              <>
                                <Server className="w-2.5 h-2.5" />
                                <span>Сервер</span>
                              </>
                            )}
                          </span>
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
                          p.enabled
                            ? "bg-emerald-500/20 text-emerald-300 border border-emerald-500/35 hover:bg-emerald-500/30"
                            : "bg-zinc-800 text-zinc-400 border border-white/[0.08] hover:text-white"
                        }`}
                      >
                        {p.enabled ? "Включён" : "Выключен"}
                      </button>
                    </div>

                    <p className="text-xs text-zinc-400 leading-relaxed line-clamp-2">
                      {p.description || "Без описания"}
                    </p>

                    {/* Capability Pills */}
                    <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
                      <span className="px-2 py-0.5 rounded-md bg-white/[0.04] border border-white/[0.06] text-zinc-300">
                        Скиллов: {p.skills.length}
                      </span>
                      <span className="px-2 py-0.5 rounded-md bg-white/[0.04] border border-white/[0.06] text-zinc-300">
                        Правил: {p.rules.length}
                      </span>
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
                      {p.settingsSchema.length > 0 && (
                        <span className="px-2 py-0.5 rounded-md bg-violet-500/10 border border-violet-500/25 text-violet-300">
                          Полей настроек: {p.settingsSchema.length}
                        </span>
                      )}
                    </div>

                    {/* Footer Actions */}
                    <div className="pt-2 border-t border-white/[0.05] flex items-center justify-between gap-2 mt-auto">
                      <button
                        type="button"
                        onClick={() => onOpenPluginSettings(p.id)}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white/[0.05] hover:bg-violet-500/20 border border-white/[0.08] hover:border-violet-500/35 text-xs text-zinc-200 cursor-pointer transition"
                      >
                        <Settings2 className="w-3.5 h-3.5 text-violet-300" />
                        <span>Настройки плагина</span>
                      </button>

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
                        {p.source !== "builtin" && (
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
                ))}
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
            {/* 1. Local PC Import (Claude Code ~/.claude + Pick Folder) */}
            <div className="rounded-2xl border border-white/[0.08] bg-[#11131d] p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-semibold text-white">Локальный импорт (Claude Code и папки)</h3>
                  <p className="text-xs text-zinc-400">
                    Автоматически читает <code>.claude-plugin/plugin.json</code>, <code>lessgravity-plugin.json</code>,{" "}
                    <code>SKILL.md</code>, <code>commands/*.md</code>, <code>.mcp.json</code> и <code>hooks.json</code>.
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={!isElectron || scanningClaude}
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
                    disabled={!isElectron}
                    onClick={handlePickFolderImport}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white/[0.06] hover:bg-white/[0.1] border border-white/[0.1] text-xs font-medium text-zinc-100 cursor-pointer disabled:opacity-40"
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

            {/* 3. Visual Creator for Custom Plugin + Skill + Declarative Settings Schema */}
            <form
              onSubmit={handleCreateCustomPlugin}
              className="rounded-2xl border border-white/[0.08] bg-[#11131d] p-4 space-y-3"
            >
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-semibold text-white">Создать свой плагин / скилл</h3>
                  <p className="text-xs text-zinc-400">
                    Поддерживает декларативную схему <code>settingsSchema</code> — поля автоматически появятся в окне
                    «Настройки → Плагины».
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

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <input
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder="Название плагина (например, Go Backend Toolkit)"
                  className="rounded-xl bg-[#090a10] border border-white/[0.09] px-3 py-2 text-xs text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-violet-500/50"
                />
                <input
                  value={newDesc}
                  onChange={(e) => setNewDesc(e.target.value)}
                  placeholder="Краткое описание"
                  className="rounded-xl bg-[#090a10] border border-white/[0.09] px-3 py-2 text-xs text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-violet-500/50"
                />
              </div>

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

              <textarea
                rows={3}
                value={newSchemaJson}
                onChange={(e) => setNewSchemaJson(e.target.value)}
                placeholder='Схема настроек плагина (опц. JSON): [{"key":"apiToken","label":"API Token","type":"secret"},{"key":"strict","label":"Строгий режим","type":"boolean","default":true}]'
                className="w-full rounded-xl bg-[#090a10] border border-white/[0.09] px-3 py-2 text-[11px] font-mono text-zinc-200 placeholder:text-zinc-600 focus:outline-none focus:border-violet-500/50"
              />

              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={creating || !newName.trim()}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-violet-600 hover:bg-violet-500 text-xs font-semibold text-white cursor-pointer disabled:opacity-40"
                >
                  {creating ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
                  <span>Создать плагин</span>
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
                className="flex gap-2"
              >
                <div className="relative flex-1">
                  <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    value={ghQuery}
                    onChange={(e) => setGhQuery(e.target.value)}
                    placeholder="Поиск по ключевым словам (например: testing, docker, react, security)..."
                    className="w-full rounded-xl bg-[#090a10] border border-white/[0.1] pl-9 pr-3 py-2 text-xs text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-violet-500/50"
                  />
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
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-sm font-semibold text-white">{r.fullName}</span>
                        <span className="inline-flex items-center gap-1 text-[11px] text-amber-300">
                          <Star className="w-3 h-3" />
                          {r.stars}
                        </span>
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
                        <span>{effectiveTarget === "local" ? "На ПК" : "На сервер"}</span>
                      </button>
                    </div>
                  </div>
                ))}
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
