import type {
  InstalledPlugin,
  PluginRule,
  PluginSettingField,
  PluginSkill,
} from "./types"

const LOCAL_PLUGINS_STORAGE_KEY = "lessgravity:local-plugins:v1"
const localPluginListeners = new Set<() => void>()

export type GitHubPluginSort = "stars" | "updated" | "forks" | "relevance"

export interface GitHubPluginHit {
  fullName: string
  name: string
  description: string
  stars: number
  forks?: number
  url: string
  topics: string[]
  updatedAt: string
  author: string
}

export interface GitHubPluginSearchResult {
  results: GitHubPluginHit[]
  page: number
  hasMore: boolean
  totalCount: number
  sort: GitHubPluginSort
}

function dedupeClientItemsById<T extends { id: string; content?: string }>(items: T[]): T[] {
  const byId = new Map<string, T>()
  for (const item of items || []) {
    if (!item || !item.id) continue
    const key = String(item.id).toLowerCase()
    const existing = byId.get(key)
    if (!existing) {
      byId.set(key, item)
    } else if ((item.content?.length || 0) > (existing.content?.length || 0)) {
      byId.set(key, item)
    }
  }
  return Array.from(byId.values())
}

function emitLocalPluginsChanged(): void {
  for (const fn of Array.from(localPluginListeners)) {
    try {
      fn()
    } catch {
      // isolate listener errors
    }
  }
}

export function subscribeLocalPlugins(listener: () => void): () => void {
  localPluginListeners.add(listener)
  return () => {
    localPluginListeners.delete(listener)
  }
}

const GENERIC_PLUGIN_DESC_RE =
  /^(?:(?:claude(?:\s+code)?|lessgravity)\s+plugin(?:\s*\([^)]*\))?|(?:плагин\s+)?(?:claude(?:\s+code)?|lessgravity)(?:\s+плагин)?(?:\s*\([^)]*\))?|пользовательский\s+плагин|custom\s+plugin|local\s+plugin)$/i

export function isGenericClientPluginDescription(desc: string | null | undefined): boolean {
  const s = String(desc || "").trim()
  if (!s) return true
  return GENERIC_PLUGIN_DESC_RE.test(s)
}

function extractMarkdownSummary(markdown: string | null | undefined): string {
  if (!markdown) return ""
  const lines = markdown.replace(/\r\n/g, "\n").split("\n")
  let inCodeBlock = false
  const out: string[] = []
  for (const raw of lines) {
    const trimmed = raw.trim()
    if (trimmed.startsWith("```")) {
      inCodeBlock = !inCodeBlock
      continue
    }
    if (inCodeBlock) continue
    if (!trimmed) {
      if (out.length > 0) break
      continue
    }
    if (
      trimmed.startsWith("#") ||
      trimmed.startsWith("![") ||
      trimmed.startsWith("[![") ||
      trimmed.startsWith("<") ||
      /^[-*_]{3,}$/.test(trimmed) ||
      trimmed.startsWith(">")
    ) {
      if (out.length > 0) break
      continue
    }
    out.push(
      trimmed
        .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
        .replace(/[`*_~]+/g, "")
        .trim()
    )
    if (out.join(" ").length >= 220) break
  }
  const summary = out.join(" ").replace(/\s+/g, " ").trim()
  if (!summary) return ""
  return summary.length > 260 ? `${summary.slice(0, 257).trimEnd()}...` : summary
}

/**
 * Resolves a meaningful human-readable description for a plugin card/settings header,
 * replacing empty or legacy generic placeholders (like "Claude Code plugin (6 skills)")
 * with real info from manifest/skills/rules.
 */
export function resolvePluginDisplayDescription(plugin: InstalledPlugin): string {
  const direct = String(plugin.description || "").trim()
  if (direct && !isGenericClientPluginDescription(direct)) {
    return direct
  }
  const manifestDesc = String(plugin.manifest?.description || "").trim()
  if (manifestDesc && !isGenericClientPluginDescription(manifestDesc)) {
    return manifestDesc
  }
  const skills = plugin.skills || []
  const normName = String(plugin.name || "").trim().toLowerCase()
  const normSlug = String(plugin.slug || "").trim().toLowerCase()
  const primarySkill =
    skills.find((s) => {
      const sn = String(s.name || "").trim().toLowerCase()
      const si = String(s.id || "").trim().toLowerCase()
      return Boolean(s.description?.trim()) && (sn === normName || si === normSlug || sn === normSlug)
    }) || skills.find((s) => Boolean(s.description?.trim()))

  if (primarySkill?.description?.trim()) {
    const d = primarySkill.description.trim()
    return d.length > 260 ? `${d.slice(0, 257).trimEnd()}...` : d
  }

  for (const r of plugin.rules || []) {
    const summary = extractMarkdownSummary(r.content)
    if (summary) return summary
    if (r.title?.trim()) return r.title.trim()
  }

  if (skills.length > 0) {
    const names = skills
      .map((s) => s.name || s.id || "")
      .filter(Boolean)
      .slice(0, 4)
      .join(", ")
    if (names) {
      return `Скиллы: ${names}${skills.length > 4 ? ` и ещё ${skills.length - 4}` : ""}`
    }
  }
  return ""
}

export function slugifyClientPluginName(raw: string): string {
  const base = String(raw || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "")
  return base || `plugin-${Date.now().toString(36)}`
}

function parseMarkdownFrontmatter(raw: string): {
  frontmatter: Record<string, unknown>
  body: string
} {
  const normalized = String(raw || "").replace(/\r\n/g, "\n")
  if (!normalized.startsWith("---\n")) {
    return { frontmatter: {}, body: normalized.trim() }
  }
  const endIdx = normalized.indexOf("\n---", 4)
  if (endIdx < 0) {
    return { frontmatter: {}, body: normalized.trim() }
  }
  const fmBlock = normalized.slice(4, endIdx)
  const body = normalized.slice(endIdx + 4).replace(/^\s*\n/, "").trim()
  const fm: Record<string, unknown> = {}
  let currentListKey: string | null = null
  for (const rawLine of fmBlock.split("\n")) {
    const trimmed = rawLine.trim()
    if (!trimmed || trimmed.startsWith("#")) continue
    if (currentListKey && /^\s*-\s+/.test(rawLine)) {
      const item = rawLine.replace(/^\s*-\s+/, "").trim().replace(/^["']|["']$/g, "")
      const existing = fm[currentListKey]
      if (Array.isArray(existing)) existing.push(item)
      continue
    }
    currentListKey = null
    const colon = trimmed.indexOf(":")
    if (colon <= 0) continue
    const key = trimmed.slice(0, colon).trim()
    const valRaw = trimmed.slice(colon + 1).trim()
    if (!valRaw) {
      fm[key] = []
      currentListKey = key
      continue
    }
    if (valRaw.startsWith("[") && valRaw.endsWith("]")) {
      fm[key] = valRaw
        .slice(1, -1)
        .split(",")
        .map((s) => s.trim().replace(/^["']|["']$/g, ""))
        .filter(Boolean)
      continue
    }
    if (valRaw === "true") fm[key] = true
    else if (valRaw === "false") fm[key] = false
    else if (/^-?\d+(?:\.\d+)?$/.test(valRaw)) fm[key] = Number(valRaw)
    else fm[key] = valRaw.replace(/^["']|["']$/g, "")
  }
  return { frontmatter: fm, body }
}

function buildDefaultSettingsValues(
  schema: PluginSettingField[],
  existing?: Record<string, unknown>
): Record<string, unknown> {
  const out: Record<string, unknown> = { ...(existing || {}) }
  for (const field of schema) {
    if (out[field.key] === undefined) {
      if (field.default !== undefined) out[field.key] = field.default
      else if (field.type === "boolean") out[field.key] = false
      else if (field.type === "number") out[field.key] = field.min ?? 0
      else if (field.type === "string_array") out[field.key] = []
      else out[field.key] = ""
    }
  }
  return out
}

function normalizeSettingSchema(raw: unknown): PluginSettingField[] {
  if (!Array.isArray(raw)) return []
  const validTypes = new Set(["string", "secret", "number", "boolean", "select", "textarea", "string_array"])
  const out: PluginSettingField[] = []
  for (const item of raw) {
    if (!item || typeof item !== "object") continue
    const f = item as Record<string, unknown>
    const key = String(f.key || "").trim()
    if (!key) continue
    const type = validTypes.has(String(f.type)) ? (String(f.type) as PluginSettingField["type"]) : "string"
    out.push({
      key,
      label: String(f.label || key),
      type,
      description: typeof f.description === "string" ? f.description : undefined,
      placeholder: typeof f.placeholder === "string" ? f.placeholder : undefined,
      default: f.default as PluginSettingField["default"],
      required: Boolean(f.required),
      min: typeof f.min === "number" ? f.min : undefined,
      max: typeof f.max === "number" ? f.max : undefined,
      step: typeof f.step === "number" ? f.step : undefined,
      options: Array.isArray(f.options)
        ? f.options
            .filter((o): o is Record<string, unknown> => Boolean(o && typeof o === "object"))
            .map((o) => ({ value: String(o.value ?? ""), label: String(o.label ?? o.value ?? "") }))
        : undefined,
      section: typeof f.section === "string" ? f.section : undefined,
    })
  }
  return out
}

/**
 * Parses a directory/repo map of files (Lessgravity or Claude Code format) into an InstalledPlugin
 * ready to be stored locally on the user's PC.
 */
export function parseClientPluginFiles(
  files: Record<string, string>,
  opts?: {
    slug?: string
    name?: string
    description?: string
    source?: InstalledPlugin["source"]
    sourceUrl?: string
  }
): InstalledPlugin {
  const norm = new Map<string, string>()
  for (const [k, v] of Object.entries(files || {})) {
    const clean = k.replace(/\\/g, "/").replace(/^\.?\//, "")
    if (clean && typeof v === "string") norm.set(clean, v)
  }

  let format: "lessgravity" | "claude-code" = "lessgravity"
  let rawManifest: Record<string, unknown> = {}
  const lgRaw = norm.get("lessgravity-plugin.json") || norm.get("plugin.json")
  const claudeRaw = norm.get(".claude-plugin/plugin.json")
  if (lgRaw) {
    format = "lessgravity"
    try {
      rawManifest = JSON.parse(lgRaw) as Record<string, unknown>
    } catch {
      rawManifest = {}
    }
  } else if (claudeRaw) {
    format = "claude-code"
    try {
      rawManifest = JSON.parse(claudeRaw) as Record<string, unknown>
    } catch {
      rawManifest = {}
    }
  } else {
    for (const k of norm.keys()) {
      if (/(^|\/)SKILL\.md$/i.test(k) || k.startsWith("commands/") || k === ".mcp.json" || k === "CLAUDE.md") {
        format = "claude-code"
        break
      }
    }
  }

  const skills: PluginSkill[] = []
  const rules: PluginRule[] = []
  const agents: InstalledPlugin["agents"] = []
  const mcpServers: InstalledPlugin["mcpServers"] = []
  const hooks: InstalledPlugin["hooks"] = []

  for (const [path, content] of norm.entries()) {
    if (/(^|\/)SKILL\.md$/i.test(path)) {
      const { frontmatter, body } = parseMarkdownFrontmatter(content)
      const dirParts = path.split("/")
      const folderName = dirParts.length >= 2 ? dirParts[dirParts.length - 2] : opts?.name || "skill"
      const name = String(frontmatter.name || folderName).trim()
      const desc = String(frontmatter.description || body.split("\n")[0] || name).trim().slice(0, 300)
      skills.push({
        id: slugifyClientPluginName(name),
        name,
        description: desc,
        content: body || content,
        command: typeof frontmatter.command === "string" ? frontmatter.command : undefined,
        tags: Array.isArray(frontmatter.tags) ? frontmatter.tags.map(String) : undefined,
        sourcePath: path,
        enabled: true,
      })
    } else if (/^commands\/[^/]+\.md$/i.test(path)) {
      const { frontmatter, body } = parseMarkdownFrontmatter(content)
      const base = path.replace(/^commands\//i, "").replace(/\.md$/i, "")
      const name = String(frontmatter.name || base).trim()
      skills.push({
        id: slugifyClientPluginName(`cmd-${name}`),
        name,
        description: String(frontmatter.description || `Команда /${base}`).trim(),
        content: body || content,
        command: `/${base}`,
        sourcePath: path,
        enabled: true,
      })
    } else if (/^agents\/[^/]+\.md$/i.test(path)) {
      const { frontmatter, body } = parseMarkdownFrontmatter(content)
      const base = path.replace(/^agents\//i, "").replace(/\.md$/i, "")
      const name = String(frontmatter.name || base).trim()
      agents.push({
        id: slugifyClientPluginName(name),
        name,
        description: String(frontmatter.description || `Agent ${name}`).trim(),
        systemPrompt: body || content,
        model: typeof frontmatter.model === "string" ? frontmatter.model : undefined,
      })
    } else if (/^rules\/[^/]+\.md$/i.test(path) || path === "CLAUDE.md" || path === "AGENTS.md") {
      const { frontmatter, body } = parseMarkdownFrontmatter(content)
      const title = String(frontmatter.title || path.replace(/^rules\//i, "").replace(/\.md$/i, "")).trim()
      rules.push({
        id: slugifyClientPluginName(title),
        title,
        content: body || content,
        globs: Array.isArray(frontmatter.globs) ? frontmatter.globs.map(String) : undefined,
        alwaysApply: frontmatter.alwaysApply !== false,
      })
    }
  }

  const mcpRaw = norm.get(".mcp.json") || norm.get("mcp.json")
  if (mcpRaw) {
    try {
      const parsed = JSON.parse(mcpRaw) as { mcpServers?: Record<string, Record<string, unknown>> }
      const map = parsed.mcpServers || (parsed as Record<string, Record<string, unknown>>)
      if (map && typeof map === "object") {
        for (const [name, cfg] of Object.entries(map)) {
          if (!cfg || typeof cfg !== "object") continue
          mcpServers.push({
            name,
            command: typeof cfg.command === "string" ? cfg.command : undefined,
            args: Array.isArray(cfg.args) ? cfg.args.map(String) : undefined,
            url: typeof cfg.url === "string" ? cfg.url : undefined,
          })
        }
      }
    } catch {
      // ignore malformed .mcp.json
    }
  }

  const hooksRaw = norm.get("hooks/hooks.json")
  if (hooksRaw) {
    try {
      const parsed = JSON.parse(hooksRaw) as { hooks?: Record<string, unknown[]> }
      const map = parsed.hooks || (parsed as Record<string, unknown[]>)
      if (map && typeof map === "object") {
        for (const [event, entries] of Object.entries(map)) {
          if (!Array.isArray(entries)) continue
          for (const item of entries) {
            if (!item || typeof item !== "object") continue
            const h = item as Record<string, unknown>
            const inner = Array.isArray(h.hooks) ? (h.hooks as Array<Record<string, unknown>>) : [h]
            for (const ih of inner) {
              hooks.push({
                event,
                matcher: typeof h.matcher === "string" ? h.matcher : undefined,
                command: typeof ih.command === "string" ? ih.command : undefined,
                description: typeof ih.description === "string" ? ih.description : undefined,
              })
            }
          }
        }
      }
    } catch {
      // ignore malformed hooks.json
    }
  }

  const uniqueSkills = dedupeClientItemsById(skills)
  const uniqueRules = dedupeClientItemsById(rules)
  const uniqueAgents = dedupeClientItemsById(agents)

  const settingsSchema = normalizeSettingSchema(rawManifest.settingsSchema)
  const name = String(opts?.name || rawManifest.name || uniqueSkills[0]?.name || "Local Plugin").trim()
  const slug = slugifyClientPluginName(opts?.slug || String(rawManifest.id || rawManifest.name || name))
  const authorObj = rawManifest.author as string | { name?: string } | undefined
  const author =
    typeof authorObj === "string"
      ? authorObj
      : authorObj && typeof authorObj === "object"
        ? String(authorObj.name || "")
        : ""
  const now = new Date().toISOString()

  const readmeContent =
    norm.get("README.md") ||
    norm.get("readme.md") ||
    Array.from(norm.entries()).find(([k]) => /^readme\.md$/i.test(k))?.[1] ||
    ""
  const rawDesc = String(opts?.description || rawManifest.description || "").trim()
  const resolvedDesc =
    (rawDesc && !isGenericClientPluginDescription(rawDesc) ? rawDesc : "") ||
    extractMarkdownSummary(readmeContent) ||
    uniqueSkills.find((s) => Boolean(s.description?.trim()))?.description?.trim() ||
    ""

  return {
    id: `local_${slug}`,
    installScope: "local",
    ownerUserId: null,
    isShared: false,
    slug,
    name,
    version: String(rawManifest.version || "1.0"),
    description: resolvedDesc,
    author,
    format,
    source: opts?.source || "local",
    sourceUrl: opts?.sourceUrl || "",
    enabled: true,
    skills: uniqueSkills,
    rules: uniqueRules,
    agents: uniqueAgents,
    mcpServers,
    hooks,
    settingsSchema,
    settingsValues: buildDefaultSettingsValues(settingsSchema),
    createdAt: now,
    updatedAt: now,
  }
}

export async function listLocalPlugins(): Promise<InstalledPlugin[]> {
  let raw: InstalledPlugin[] = []
  if (window.lessgravityDesktop?.pluginsReadLocalStore) {
    try {
      raw = await window.lessgravityDesktop.pluginsReadLocalStore()
    } catch {
      raw = []
    }
  } else {
    try {
      const saved = localStorage.getItem(LOCAL_PLUGINS_STORAGE_KEY)
      raw = saved ? (JSON.parse(saved) as InstalledPlugin[]) : []
    } catch {
      raw = []
    }
  }
  return (Array.isArray(raw) ? raw : []).map((p) => ({
    ...p,
    installScope: "local" as const,
    skills: dedupeClientItemsById(Array.isArray(p.skills) ? p.skills : []),
    rules: dedupeClientItemsById(Array.isArray(p.rules) ? p.rules : []),
    agents: dedupeClientItemsById(Array.isArray(p.agents) ? p.agents : []),
    mcpServers: Array.isArray(p.mcpServers) ? p.mcpServers : [],
    hooks: Array.isArray(p.hooks) ? p.hooks : [],
    settingsSchema: Array.isArray(p.settingsSchema) ? p.settingsSchema : [],
    settingsValues: p.settingsValues || {},
  }))
}

async function persistLocalPlugins(list: InstalledPlugin[]): Promise<void> {
  const normalized = list.map((p) => ({ ...p, installScope: "local" as const }))
  if (window.lessgravityDesktop?.pluginsWriteLocalStore) {
    await window.lessgravityDesktop.pluginsWriteLocalStore(normalized)
  } else {
    try {
      localStorage.setItem(LOCAL_PLUGINS_STORAGE_KEY, JSON.stringify(normalized))
    } catch {
      // ignore storage quota errors
    }
  }
  emitLocalPluginsChanged()
}

export async function persistLocalPluginsPublic(list: InstalledPlugin[]): Promise<void> {
  await persistLocalPlugins(list)
}

let legacyMigrationInFlight: Promise<number> | null = null

/**
 * Automatically migrates any obsolete PC-only local plugins (from pre-v2.9 builds)
 * into personal 24/7 server plugins (`scope: "user"`) and clears the legacy local store.
 */
export async function migrateLegacyLocalPluginsToServer(
  postPlugin: (body: Record<string, unknown>) => Promise<unknown>,
  existingServerSlugs: Set<string>
): Promise<number> {
  if (legacyMigrationInFlight) return legacyMigrationInFlight
  legacyMigrationInFlight = (async () => {
    const legacy = await listLocalPlugins().catch(() => [] as InstalledPlugin[])
    if (legacy.length === 0) return 0
    let migrated = 0
    const remaining: InstalledPlugin[] = []
    for (const p of legacy) {
      if (existingServerSlugs.has(p.slug.toLowerCase())) {
        migrated++
        continue
      }
      try {
        const inferredFormat =
          p.format === "lessgravity" &&
          p.source !== "custom" &&
          p.source !== "builtin" &&
          !p.manifest?.engine &&
          !p.manifest?.desktop
            ? "claude-code"
            : p.format
        const resolvedDesc = resolvePluginDisplayDescription(p)
        await postPlugin({
          slug: p.slug,
          name: p.name,
          version: p.version,
          description: resolvedDesc,
          author: p.author,
          format: inferredFormat,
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
        existingServerSlugs.add(p.slug.toLowerCase())
        migrated++
      } catch {
        remaining.push(p)
      }
    }
    await persistLocalPlugins(remaining)
    return migrated
  })().finally(() => {
    legacyMigrationInFlight = null
  })
  return legacyMigrationInFlight
}

export async function upsertLocalPlugin(plugin: InstalledPlugin): Promise<InstalledPlugin> {
  const list = await listLocalPlugins()
  const now = new Date().toISOString()
  const idx = list.findIndex((p) => p.id === plugin.id || p.slug === plugin.slug)
  const existing = idx >= 0 ? list[idx] : null
  const saved: InstalledPlugin = {
    ...plugin,
    id: existing ? existing.id : plugin.id.startsWith("local_") ? plugin.id : `local_${plugin.slug}`,
    installScope: "local",
    isShared: false,
    settingsValues: buildDefaultSettingsValues(plugin.settingsSchema || [], {
      ...(existing?.settingsValues || {}),
      ...(plugin.settingsValues || {}),
    }),
    createdAt: existing?.createdAt || plugin.createdAt || now,
    updatedAt: now,
  }
  if (idx >= 0) list[idx] = saved
  else list.unshift(saved)
  await persistLocalPlugins(list)
  return saved
}

export async function updateLocalPlugin(
  id: string,
  patch: Partial<Pick<InstalledPlugin, "enabled" | "skills" | "rules" | "settingsValues" | "name" | "description">>
): Promise<InstalledPlugin | null> {
  const list = await listLocalPlugins()
  const idx = list.findIndex((p) => p.id === id)
  if (idx < 0) return null
  const updated: InstalledPlugin = {
    ...list[idx],
    ...patch,
    installScope: "local",
    updatedAt: new Date().toISOString(),
  }
  list[idx] = updated
  await persistLocalPlugins(list)
  return updated
}

export async function deleteLocalPlugin(id: string): Promise<void> {
  const list = await listLocalPlugins()
  await persistLocalPlugins(list.filter((p) => p.id !== id))
}

/**
 * Returns enabled local PC plugins stripped of any `secret` setting values,
 * ready to be attached to the user's own session requests so their local plugins
 * work seamlessly with the agent without being stored on the server.
 */
export async function getActiveLocalPluginsForAgent(): Promise<InstalledPlugin[]> {
  const list = await listLocalPlugins()
  return list
    .filter((p) => p.enabled)
    .map((p) => {
      const secretKeys = new Set(p.settingsSchema.filter((f) => f.type === "secret").map((f) => f.key))
      const safeValues: Record<string, unknown> = {}
      for (const [k, v] of Object.entries(p.settingsValues || {})) {
        if (!secretKeys.has(k)) safeValues[k] = v
      }
      return {
        ...p,
        settingsValues: safeValues,
      }
    })
}

const GH_SEARCH_CACHE_TTL_MS = 90_000
const ghSearchCache = new Map<string, { at: number; result: GitHubPluginSearchResult }>()

async function runGitHubRepoQuery(
  searchQuery: string,
  opts?: { perPage?: number; page?: number; sort?: GitHubPluginSort }
): Promise<{ items: GitHubPluginHit[]; totalCount: number; rawCount: number }> {
  const perPage = Math.max(5, Math.min(30, Math.round(opts?.perPage ?? 15)))
  const page = Math.max(1, Math.min(15, Math.round(opts?.page ?? 1)))
  const sort = opts?.sort || "stars"
  const sortParams = sort === "relevance" ? "" : `&sort=${encodeURIComponent(sort)}&order=desc`
  const url = `https://api.github.com/search/repositories?q=${encodeURIComponent(searchQuery)}${sortParams}&per_page=${perPage}&page=${page}`
  const res = await fetch(url, {
    headers: { Accept: "application/vnd.github+json" },
  })
  if (!res.ok) {
    if (res.status === 403 || res.status === 429) {
      throw new Error("Достигнут лимит запросов GitHub API. Попробуйте снова через минуту или укажите owner/repo вручную.")
    }
    throw new Error(`GitHub Search API вернул HTTP ${res.status}`)
  }
  const json = (await res.json()) as {
    total_count?: number
    items?: Array<{
      full_name: string
      name: string
      description: string | null
      stargazers_count: number
      forks_count?: number
      html_url: string
      topics?: string[]
      updated_at: string
      owner?: { login?: string }
    }>
  }
  const rawItems = json.items || []
  return {
    totalCount: Number(json.total_count || 0),
    rawCount: rawItems.length,
    items: rawItems.map((item) => ({
      fullName: item.full_name,
      name: item.name,
      description: item.description || "",
      stars: item.stargazers_count || 0,
      forks: item.forks_count || 0,
      url: item.html_url,
      topics: item.topics || [],
      updatedAt: item.updated_at,
      author: item.owner?.login || "",
    })),
  }
}

function mergeAndRankGitHubHits(
  batches: GitHubPluginHit[][],
  opts: { sort: GitHubPluginSort; page: number; limit?: number }
): GitHubPluginHit[] {
  const seen = new Map<string, GitHubPluginHit>()
  if (opts.sort === "relevance") {
    const maxLen = batches.reduce((m, b) => Math.max(m, b.length), 0)
    for (let i = 0; i < maxLen; i++) {
      for (const list of batches) {
        const hit = list[i]
        if (!hit) continue
        const key = hit.fullName.toLowerCase()
        if (!seen.has(key)) seen.set(key, hit)
      }
    }
    return Array.from(seen.values()).slice(0, opts.limit ?? 30)
  }

  for (const list of batches) {
    for (const hit of list) {
      const key = hit.fullName.toLowerCase()
      if (!seen.has(key)) seen.set(key, hit)
    }
  }
  const hasLgTopic = (h: GitHubPluginHit) =>
    h.topics.some((t) => t.toLowerCase() === "lessgravity-plugin")
  return Array.from(seen.values())
    .sort((a, b) => {
      if (opts.sort === "stars" && opts.page === 1) {
        const aLg = hasLgTopic(a) ? 1 : 0
        const bLg = hasLgTopic(b) ? 1 : 0
        if (aLg !== bLg) return bLg - aLg
      }
      if (opts.sort === "updated") {
        return (Date.parse(b.updatedAt) || 0) - (Date.parse(a.updatedAt) || 0)
      }
      if (opts.sort === "forks") {
        return (b.forks || 0) - (a.forks || 0) || b.stars - a.stars
      }
      return b.stars - a.stars
    })
    .slice(0, opts.limit ?? 30)
}

async function runParallelGitHubQueries(
  queries: string[],
  opts: { perPage: number; page: number; sort: GitHubPluginSort }
): Promise<GitHubPluginSearchResult> {
  const settled = await Promise.allSettled(queries.map((q) => runGitHubRepoQuery(q, opts)))
  const fulfilled: Array<{ items: GitHubPluginHit[]; totalCount: number; rawCount: number }> = []
  let firstErr: unknown = null
  for (const s of settled) {
    if (s.status === "fulfilled") {
      fulfilled.push(s.value)
    } else if (!firstErr) {
      firstErr = s.reason
    }
  }
  if (fulfilled.length === 0 && firstErr) {
    throw firstErr
  }
  const results = mergeAndRankGitHubHits(
    fulfilled.map((f) => f.items),
    { sort: opts.sort, page: opts.page, limit: Math.max(24, opts.perPage * queries.length) }
  )
  const hasMore =
    opts.page < 15 &&
    fulfilled.some((f) => f.rawCount >= opts.perPage && opts.page * opts.perPage < Math.min(f.totalCount, 1000))
  const totalCount = fulfilled.reduce((sum, f) => sum + Math.min(f.totalCount, 1000), 0)
  return { results, page: opts.page, hasMore, totalCount, sort: opts.sort }
}

/**
 * Searches public GitHub repositories for Lessgravity and Claude Code compatible plugins & skills
 * with sorting and pagination (`page`, `hasMore`).
 */
export async function searchGitHubPluginsDirect(
  query: string,
  opts?: { page?: number; sort?: GitHubPluginSort; perPage?: number }
): Promise<GitHubPluginSearchResult> {
  const q = String(query || "").trim()
  const sort: GitHubPluginSort = opts?.sort || "stars"
  const page = Math.max(1, Math.min(15, Math.round(Number(opts?.page || 1) || 1)))
  const perPage = Math.max(8, Math.min(25, Math.round(Number(opts?.perPage || 15) || 15)))
  const cacheKey = `${q.toLowerCase()}|${sort}|${page}|${perPage}`
  const cached = ghSearchCache.get(cacheKey)
  if (cached && Date.now() - cached.at < GH_SEARCH_CACHE_TTL_MS) {
    return cached.result
  }

  let result: GitHubPluginSearchResult
  if (!q) {
    result = await runParallelGitHubQueries(
      ["topic:lessgravity-plugin", "topic:claude-code-plugin", "topic:claude-skills", "topic:agent-skills"],
      { perPage: 12, page, sort }
    )
  } else if (/^[a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+$/.test(q)) {
    result = await runParallelGitHubQueries(
      page === 1
        ? [`repo:${q}`, `${q.replace("/", " ")} claude in:name,description`]
        : [`${q.replace("/", " ")} claude in:name,description`],
      { perPage: 12, page, sort }
    )
  } else {
    result = await runParallelGitHubQueries(
      [`${q} claude skill in:name,description`, `${q} claude plugin in:name,description`],
      { perPage, page, sort }
    )
    if (result.results.length === 0 && page === 1) {
      result = await runParallelGitHubQueries(
        [`${q} agent skill in:name,description`, `${q} mcp in:name,description`],
        { perPage, page, sort }
      )
    }
    if (result.results.length === 0 && page === 1) {
      result = await runParallelGitHubQueries([`${q} lessgravity in:name,description,readme`], {
        perPage,
        page,
        sort,
      })
    }
  }

  ghSearchCache.set(cacheKey, { at: Date.now(), result })
  return result
}

/**
 * Imports a Lessgravity or Claude Code plugin directly from a public GitHub repository
 * into the user's local PC plugin store (`installScope: "local"`).
 */
export async function importGitHubPluginLocally(
  repoInput: string,
  refOverride?: string
): Promise<InstalledPlugin> {
  const m = /(?:github\.com\/)?([a-zA-Z0-9_.-]+)\/([a-zA-Z0-9_.-]+?)(?:\.git)?(?:\/|$)/i.exec(repoInput.trim())
  if (!m) {
    throw new Error("Укажите корректный GitHub URL или формат owner/repo")
  }
  const owner = m[1]
  const repo = m[2]
  const ref = (refOverride || "").trim() || "HEAD"

  const treeRes = await fetch(
    `https://api.github.com/repos/${owner}/${repo}/git/trees/${encodeURIComponent(ref)}?recursive=1`,
    { headers: { Accept: "application/vnd.github+json" } }
  )
  if (!treeRes.ok) {
    throw new Error(`Не удалось загрузить репозиторий ${owner}/${repo} с GitHub (HTTP ${treeRes.status})`)
  }
  const treeJson = (await treeRes.json()) as {
    sha?: string
    tree?: Array<{ path: string; type: string; size?: number }>
  }
  const wantedPaths = (treeJson.tree || [])
    .filter((e) => e.type === "blob" && (e.size || 0) <= 256 * 1024)
    .map((e) => e.path)
    .filter(
      (p) =>
        p === "lessgravity-plugin.json" ||
        p === ".claude-plugin/plugin.json" ||
        p === "plugin.json" ||
        p === ".mcp.json" ||
        p === "hooks/hooks.json" ||
        p === "CLAUDE.md" ||
        p === "AGENTS.md" ||
        /^readme\.md$/i.test(p) ||
        /(^|\/)SKILL\.md$/i.test(p) ||
        /^commands\/[^/]+\.md$/i.test(p) ||
        /^agents\/[^/]+\.md$/i.test(p) ||
        /^rules\/[^/]+\.md$/i.test(p)
    )
    .slice(0, 40)

  if (wantedPaths.length === 0) {
    throw new Error(
      `В репозитории ${owner}/${repo} не найдено манифестов Lessgravity (lessgravity-plugin.json) или Claude Code (.claude-plugin/plugin.json, SKILL.md, commands/*.md)`
    )
  }

  const branch = ref === "HEAD" ? treeJson.sha || "main" : ref
  const files: Record<string, string> = {}
  await Promise.all(
    wantedPaths.map(async (relPath) => {
      const rawUrl = `https://raw.githubusercontent.com/${owner}/${repo}/${encodeURIComponent(branch)}/${relPath}`
      const r = await fetch(rawUrl)
      if (r.ok) files[relPath] = await r.text()
    })
  )

  const parsed = parseClientPluginFiles(files, {
    slug: slugifyClientPluginName(`${owner}-${repo}`),
    name: repo,
    source: "github",
    sourceUrl: `https://github.com/${owner}/${repo}`,
  })
  return await upsertLocalPlugin(parsed)
}
