import { useCallback, useEffect, useState } from "react"
import {
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Code2,
  Edit3,
  Globe,
  Laptop,
  Loader2,
  Play,
  Plug,
  Plus,
  Server,
  Trash2,
  Wrench,
  X,
  XCircle,
} from "lucide-react"
import type { EngineApiClient } from "../api"
import { useI18n } from "../i18n"
import { toast } from "../toast"
import type { McpServerTestResult, StandaloneMcpServer } from "../types"

interface McpServersSectionProps {
  client: EngineApiClient
  isAdmin: boolean
  currentUserId?: string
  searchQuery?: string
}

type McpRouteMode = "pc" | "server" | "http"

function parseArgsLine(raw: string): string[] {
  const args: string[] = []
  const re = /"([^"]*)"|'([^']*)'|(\S+)/g
  let m: RegExpExecArray | null
  while ((m = re.exec(raw)) !== null) {
    const tok = m[1] ?? m[2] ?? m[3] ?? ""
    if (tok) args.push(tok)
  }
  return args
}

function formatArgsLine(args: string[]): string {
  return args
    .map((a) => (/\s/.test(a) ? `"${a.replace(/"/g, '\\"')}"` : a))
    .join(" ")
}

function parseKeyValLines(raw: string, separator: "=" | ":"): Record<string, string> {
  const out: Record<string, string> = {}
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith("#")) continue
    const idx = trimmed.indexOf(separator)
    if (idx <= 0) continue
    const k = trimmed.slice(0, idx).trim()
    const v = trimmed.slice(idx + 1).trim()
    if (k) out[k] = v
  }
  return out
}

function slugifyId(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "_")
    .replace(/^[_-]+|[_-]+$/g, "")
    .slice(0, 48)
}

export function McpServersSection({
  client,
  isAdmin,
  currentUserId,
  searchQuery = "",
}: McpServersSectionProps) {
  const { L } = useI18n()
  const [expanded, setExpanded] = useState(true)
  const [servers, setServers] = useState<StandaloneMcpServer[]>([])
  const [pcOnline, setPcOnline] = useState(false)
  const [loading, setLoading] = useState(true)

  // Add / Edit / JSON Import inline panel state
  const [panelMode, setPanelMode] = useState<null | "form" | "json">(null)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [label, setLabel] = useState("")
  const [name, setName] = useState("")
  const [description, setDescription] = useState("")
  const [routeMode, setRouteMode] = useState<McpRouteMode>("pc")
  const [command, setCommand] = useState("")
  const [argsText, setArgsText] = useState("")
  const [url, setUrl] = useState("")
  const [envText, setEnvText] = useState("")
  const [headersText, setHeadersText] = useState("")
  const [isShared, setIsShared] = useState(false)
  const [saving, setSaving] = useState(false)

  // JSON import state
  const [jsonInput, setJsonInput] = useState("")
  const [jsonTarget, setJsonTarget] = useState<"pc" | "server">("pc")
  const [jsonShared, setJsonShared] = useState(false)
  const [importingJson, setImportingJson] = useState(false)

  // Per-server testing / actions state
  const [testingId, setTestingId] = useState<string | null>(null)
  const [testResults, setTestResults] = useState<Record<string, McpServerTestResult>>({})
  const [expandedToolsId, setExpandedToolsId] = useState<Record<string, boolean>>({})
  const [togglingId, setTogglingId] = useState<string | null>(null)
  const [deletingId, setDeletingId] = useState<string | null>(null)

  const loadServers = useCallback(async () => {
    try {
      const res = await client.get<{ servers: StandaloneMcpServer[]; pcOnline?: boolean }>("/api/mcp-servers")
      setServers(Array.isArray(res?.servers) ? res.servers : [])
      setPcOnline(Boolean(res?.pcOnline))
    } catch {
      // non-fatal on older servers
    } finally {
      setLoading(false)
    }
  }, [client])

  useEffect(() => {
    loadServers().catch(() => {})
  }, [loadServers])

  function resetForm() {
    setEditingId(null)
    setLabel("")
    setName("")
    setDescription("")
    setRouteMode(pcOnline ? "pc" : "server")
    setCommand("")
    setArgsText("")
    setUrl("")
    setEnvText("")
    setHeadersText("")
    setIsShared(false)
  }

  function openNewForm() {
    resetForm()
    setExpanded(true)
    setPanelMode((prev) => (prev === "form" && !editingId ? null : "form"))
  }

  function openEditForm(srv: StandaloneMcpServer) {
    setEditingId(srv.id)
    setLabel(srv.label)
    setName(srv.name)
    setDescription(srv.description || "")
    setRouteMode(srv.transport === "http" ? "http" : srv.target === "pc" ? "pc" : "server")
    setCommand(srv.command || "")
    setArgsText(formatArgsLine(srv.args || []))
    setUrl(srv.url || "")
    setEnvText(srv.envKeys.length > 0 ? srv.envKeys.map((k) => `${k}=`).join("\n") : "")
    setHeadersText(srv.headerKeys.length > 0 ? srv.headerKeys.map((k) => `${k}: `).join("\n") : "")
    setIsShared(srv.isShared)
    setExpanded(true)
    setPanelMode("form")
  }

  function openJsonImport() {
    setExpanded(true)
    setJsonTarget(pcOnline ? "pc" : "server")
    setPanelMode((prev) => (prev === "json" ? null : "json"))
  }

  async function handleSaveForm() {
    const cleanName = slugifyId(name || label)
    if (!cleanName) {
      toast.error(L("Укажите название или ID MCP-сервера", "Enter an MCP server name or ID"))
      return
    }
    if (routeMode === "http") {
      if (!url.trim() || !/^https?:\/\//i.test(url.trim())) {
        toast.error(L("Укажите корректный http:// или https:// URL", "Enter a valid http:// or https:// URL"))
        return
      }
    } else if (!command.trim()) {
      toast.error(L("Укажите команду запуска (например npx, uvx или путь к бинарнику)", "Enter a command (e.g. npx, uvx, or binary path)"))
      return
    }

    setSaving(true)
    try {
      const payload = {
        name: cleanName,
        label: label.trim() || cleanName,
        description: description.trim(),
        transport: routeMode === "http" ? ("http" as const) : ("stdio" as const),
        target: routeMode === "pc" ? ("pc" as const) : ("server" as const),
        command: routeMode === "http" ? "" : command.trim(),
        args: routeMode === "http" ? [] : parseArgsLine(argsText),
        url: routeMode === "http" ? url.trim() : "",
        env: parseKeyValLines(envText, "="),
        headers: parseKeyValLines(headersText, ":"),
        ...(isAdmin ? { isShared } : {}),
      }

      if (editingId) {
        await client.patch(`/api/mcp-servers/${editingId}`, payload)
        toast.success(L(`MCP-сервер «${payload.label}» обновлён`, `MCP server "${payload.label}" updated`))
      } else {
        await client.post("/api/mcp-servers", payload)
        toast.success(L(`MCP-сервер «${payload.label}» добавлен`, `MCP server "${payload.label}" added`))
      }
      setPanelMode(null)
      resetForm()
      await loadServers()
    } catch (err) {
      toast.error(err, L("Не удалось сохранить MCP-сервер", "Failed to save MCP server"))
    } finally {
      setSaving(false)
    }
  }

  async function handleImportJson() {
    if (!jsonInput.trim()) return
    setImportingJson(true)
    try {
      const res = await client.post<{ importedCount: number; servers: StandaloneMcpServer[] }>(
        "/api/mcp-servers/import-json",
        {
          json: jsonInput,
          target: jsonTarget,
          ...(isAdmin ? { isShared: jsonShared } : {}),
        }
      )
      toast.success(
        L(
          `Импортировано MCP-серверов: ${res.importedCount}`,
          `Imported ${res.importedCount} MCP server(s)`
        )
      )
      setJsonInput("")
      setPanelMode(null)
      await loadServers()
    } catch (err) {
      toast.error(err, L("Ошибка импорта MCP JSON", "Failed to import MCP JSON"))
    } finally {
      setImportingJson(false)
    }
  }

  async function handleToggle(srv: StandaloneMcpServer) {
    setTogglingId(srv.id)
    try {
      const res = await client.patch<{ server: StandaloneMcpServer }>(`/api/mcp-servers/${srv.id}`, {
        enabled: !srv.enabled,
      })
      setServers((prev) => prev.map((s) => (s.id === srv.id ? res.server : s)))
    } catch (err) {
      toast.error(err, L("Не удалось переключить MCP-сервер", "Failed to toggle MCP server"))
    } finally {
      setTogglingId(null)
    }
  }

  async function handleDelete(srv: StandaloneMcpServer) {
    if (!window.confirm(L(`Удалить MCP-сервер «${srv.label}»?`, `Delete MCP server "${srv.label}"?`))) return
    setDeletingId(srv.id)
    try {
      await client.del(`/api/mcp-servers/${srv.id}`)
      setServers((prev) => prev.filter((s) => s.id !== srv.id))
      toast.success(L(`MCP-сервер «${srv.label}» удалён`, `MCP server "${srv.label}" deleted`))
    } catch (err) {
      toast.error(err, L("Не удалось удалить MCP-сервер", "Failed to delete MCP server"))
    } finally {
      setDeletingId(null)
    }
  }

  async function handleTest(srv: StandaloneMcpServer) {
    setTestingId(srv.id)
    try {
      const res = await client.post<McpServerTestResult>(`/api/mcp-servers/${srv.id}/test`, {})
      setTestResults((prev) => ({ ...prev, [srv.id]: res }))
      if (res.ok) {
        setExpandedToolsId((prev) => ({ ...prev, [srv.id]: true }))
        toast.success(
          L(
            `${srv.label}: найдено ${res.tools.length} инстр. (${res.latencyMs} мс)`,
            `${srv.label}: ${res.tools.length} tool(s) discovered (${res.latencyMs}ms)`
          )
        )
      } else {
        toast.error(res.error || L("Проверка MCP не удалась", "MCP test failed"))
      }
    } catch (err) {
      toast.error(err, L("Ошибка проверки MCP-сервера", "Failed to test MCP server"))
    } finally {
      setTestingId(null)
    }
  }

  const q = searchQuery.trim().toLowerCase()
  const filtered = q
    ? servers.filter(
        (s) =>
          s.label.toLowerCase().includes(q) ||
          s.name.toLowerCase().includes(q) ||
          s.command.toLowerCase().includes(q) ||
          s.url.toLowerCase().includes(q) ||
          s.description.toLowerCase().includes(q)
      )
    : servers

  const enabledCount = servers.filter((s) => s.enabled).length

  return (
    <div className="rounded-2xl border border-white/[0.1] bg-[#10121d]/90 shadow-lg shadow-black/25 overflow-hidden">
      {/* Header */}
      <div className="px-4 py-3 flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.06] bg-white/[0.02]">
        <div className="flex items-center gap-2.5 min-w-0">
          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            className="p-1 rounded-lg hover:bg-white/[0.07] text-zinc-400 cursor-pointer"
            title={expanded ? L("Свернуть", "Collapse") : L("Развернуть", "Expand")}
          >
            {expanded ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
          </button>
          <div className="w-9 h-9 rounded-xl bg-white/[0.06] border border-white/[0.12] flex items-center justify-center shrink-0">
            <Plug className="w-4 h-4 text-zinc-200" />
          </div>
          <div className="flex items-center gap-2 flex-wrap min-w-0">
            <h2 className="text-sm font-bold text-white">
              {L("MCP-серверы (напрямую, без плагинов)", "MCP Servers (Direct, No Plugins)")}
            </h2>
            <span className="px-2 py-0.5 rounded-md bg-white/[0.06] text-[10px] font-mono text-zinc-300">
              {L(`${enabledCount}/${servers.length} акт.`, `${enabledCount}/${servers.length} active`)}
            </span>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0 flex-wrap">
          <button
            type="button"
            onClick={openJsonImport}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium transition cursor-pointer border ${
              panelMode === "json"
                ? "bg-white/[0.14] border-white/[0.25] text-white"
                : "bg-white/[0.05] hover:bg-white/[0.09] border-white/[0.08] text-zinc-200"
            }`}
          >
            <Code2 className="w-3.5 h-3.5" />
            <span>{L("Вставить JSON", "Paste JSON")}</span>
          </button>
          <button
            type="button"
            onClick={openNewForm}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold transition cursor-pointer border ${
              panelMode === "form" && !editingId
                ? "bg-white/[0.16] border-white/[0.28] text-white"
                : "bg-white/[0.08] hover:bg-white/[0.14] border-white/[0.15] text-white"
            }`}
          >
            {panelMode === "form" && !editingId ? <X className="w-3.5 h-3.5" /> : <Plus className="w-3.5 h-3.5" />}
            <span>{L("Добавить MCP", "Add MCP")}</span>
          </button>
        </div>
      </div>

      {expanded && (
        <div className="p-4 space-y-3">
          {/* Inline Form: Add or Edit MCP Server */}
          {panelMode === "form" && (
            <div className="rounded-xl border border-white/[0.12] bg-[#0a0b12] p-3.5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="text-xs font-semibold text-white">
                  {editingId
                    ? L("Редактировать MCP-сервер", "Edit MCP Server")
                    : L("Новый MCP-сервер", "New MCP Server")}
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setPanelMode(null)
                    resetForm()
                  }}
                  className="p-1 rounded-md text-zinc-400 hover:text-white hover:bg-white/[0.07] cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <label className="space-y-1">
                  <span className="text-[11px] text-zinc-400">{L("Название", "Display name")}</span>
                  <input
                    value={label}
                    onChange={(e) => {
                      const val = e.target.value
                      setLabel(val)
                      if (!editingId) setName(slugifyId(val))
                    }}
                    placeholder="DaVinci Resolve Studio"
                    className="w-full rounded-lg bg-[#06070c] border border-white/[0.1] px-2.5 py-1.5 text-xs text-zinc-100 placeholder:text-zinc-600 focus:outline-none focus:border-white/[0.25]"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-[11px] text-zinc-400">
                    {L("Идентификатор (префикс тулов mcp__<id>__*)", "Server ID (tool prefix mcp__<id>__*)")}
                  </span>
                  <input
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="davinci_resolve"
                    spellCheck={false}
                    className="w-full rounded-lg bg-[#06070c] border border-white/[0.1] px-2.5 py-1.5 text-xs font-mono text-zinc-100 placeholder:text-zinc-600 focus:outline-none focus:border-white/[0.25]"
                  />
                </label>
              </div>

              {/* 3-way route picker */}
              <div className="space-y-1">
                <span className="text-[11px] text-zinc-400">{L("Где запускать MCP-сервер", "Where to run MCP server")}</span>
                <div className="grid grid-cols-3 gap-1.5">
                  {(
                    [
                      {
                        id: "pc" as const,
                        icon: <Laptop className="w-3.5 h-3.5 shrink-0" />,
                        title: L("ПК (PC Bridge)", "PC (PC Bridge)"),
                        desc: L("Локальные приложения на Mac/Win (DaVinci, Blender, Xcode)", "Local desktop apps (DaVinci, Blender, Xcode)"),
                      },
                      {
                        id: "server" as const,
                        icon: <Server className="w-3.5 h-3.5 shrink-0" />,
                        title: L("Сервер (Engine)", "Server (Engine)"),
                        desc: L("Stdio-процесс 24/7 внутри сервера Lessgravity", "24/7 stdio process inside Engine server"),
                      },
                      {
                        id: "http" as const,
                        icon: <Globe className="w-3.5 h-3.5 shrink-0" />,
                        title: L("Удалённый URL", "Remote HTTP/SSE"),
                        desc: L("Streamable HTTP / SSE MCP по https://...", "Streamable HTTP / SSE MCP endpoint"),
                      },
                    ]
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setRouteMode(opt.id)}
                      className={`text-left rounded-xl border p-2.5 transition cursor-pointer ${
                        routeMode === opt.id
                          ? "bg-white/[0.1] border-white/[0.28] text-white"
                          : "bg-white/[0.02] border-white/[0.08] text-zinc-400 hover:bg-white/[0.05] hover:text-zinc-200"
                      }`}
                    >
                      <div className="flex items-center gap-1.5 text-xs font-semibold">
                        {opt.icon}
                        <span className="truncate">{opt.title}</span>
                      </div>
                      <div className="text-[10px] text-zinc-500 mt-0.5 leading-snug">{opt.desc}</div>
                    </button>
                  ))}
                </div>
              </div>

              {routeMode === "http" ? (
                <div className="space-y-2.5">
                  <label className="block space-y-1">
                    <span className="text-[11px] text-zinc-400">{L("URL эндпоинта MCP", "MCP Endpoint URL")}</span>
                    <input
                      value={url}
                      onChange={(e) => setUrl(e.target.value)}
                      placeholder="https://mcp.example.com/mcp"
                      spellCheck={false}
                      className="w-full rounded-lg bg-[#06070c] border border-white/[0.1] px-2.5 py-1.5 text-xs font-mono text-zinc-100 placeholder:text-zinc-600 focus:outline-none focus:border-white/[0.25]"
                    />
                  </label>
                  <label className="block space-y-1">
                    <span className="text-[11px] text-zinc-400">
                      {L("HTTP-заголовки (по одному на строку: Authorization: Bearer ...)", "HTTP headers (one per line: Authorization: Bearer ...)")}
                    </span>
                    <textarea
                      value={headersText}
                      onChange={(e) => setHeadersText(e.target.value)}
                      rows={2}
                      spellCheck={false}
                      placeholder="Authorization: Bearer ..."
                      className="w-full rounded-lg bg-[#06070c] border border-white/[0.1] px-2.5 py-1.5 text-xs font-mono text-zinc-100 placeholder:text-zinc-600 focus:outline-none focus:border-white/[0.25]"
                    />
                  </label>
                </div>
              ) : (
                <div className="space-y-2.5">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <label className="space-y-1">
                      <span className="text-[11px] text-zinc-400">{L("Команда / путь к бинарнику", "Command / binary path")}</span>
                      <input
                        value={command}
                        onChange={(e) => setCommand(e.target.value)}
                        placeholder={
                          routeMode === "pc"
                            ? "/Applications/DaVinci Resolve/DaVinci Resolve.app/Contents/Applications/ResolveMCP"
                            : "npx"
                        }
                        spellCheck={false}
                        className="w-full rounded-lg bg-[#06070c] border border-white/[0.1] px-2.5 py-1.5 text-xs font-mono text-zinc-100 placeholder:text-zinc-600 focus:outline-none focus:border-white/[0.25]"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="text-[11px] text-zinc-400">{L("Аргументы (через пробел)", "Arguments (space-separated)")}</span>
                      <input
                        value={argsText}
                        onChange={(e) => setArgsText(e.target.value)}
                        placeholder="-y @modelcontextprotocol/server-filesystem /path"
                        spellCheck={false}
                        className="w-full rounded-lg bg-[#06070c] border border-white/[0.1] px-2.5 py-1.5 text-xs font-mono text-zinc-100 placeholder:text-zinc-600 focus:outline-none focus:border-white/[0.25]"
                      />
                    </label>
                  </div>
                  <label className="block space-y-1">
                    <span className="text-[11px] text-zinc-400">
                      {L("Переменные окружения (KEY=VALUE, шифруются на сервере)", "Environment variables (KEY=VALUE, encrypted on server)")}
                    </span>
                    <textarea
                      value={envText}
                      onChange={(e) => setEnvText(e.target.value)}
                      rows={2}
                      spellCheck={false}
                      placeholder="API_TOKEN=..."
                      className="w-full rounded-lg bg-[#06070c] border border-white/[0.1] px-2.5 py-1.5 text-xs font-mono text-zinc-100 placeholder:text-zinc-600 focus:outline-none focus:border-white/[0.25]"
                    />
                  </label>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                {isAdmin ? (
                  <label className="inline-flex items-center gap-2 text-xs text-zinc-300 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={isShared}
                      onChange={(e) => setIsShared(e.target.checked)}
                      className="rounded border-white/20 bg-[#06070c]"
                    />
                    <span>{L("Общий для всех пользователей сервера", "Shared across all server users")}</span>
                  </label>
                ) : (
                  <div />
                )}
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setPanelMode(null)
                      resetForm()
                    }}
                    className="px-3 py-1.5 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] text-xs text-zinc-300 cursor-pointer"
                  >
                    {L("Отмена", "Cancel")}
                  </button>
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => handleSaveForm()}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-white/[0.14] hover:bg-white/[0.22] border border-white/[0.2] text-xs font-semibold text-white cursor-pointer disabled:opacity-40"
                  >
                    {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                    <span>{editingId ? L("Сохранить", "Save") : L("Добавить", "Add")}</span>
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* Inline Panel: Paste standard Cursor / Claude Desktop mcpServers JSON */}
          {panelMode === "json" && (
            <div className="rounded-xl border border-white/[0.12] bg-[#0a0b12] p-3.5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="text-xs font-semibold text-white">
                  {L("Импорт из стандартного MCP JSON (как в Cursor / Claude Desktop)", "Import standard MCP JSON (Cursor / Claude Desktop format)")}
                </div>
                <button
                  type="button"
                  onClick={() => setPanelMode(null)}
                  className="p-1 rounded-md text-zinc-400 hover:text-white hover:bg-white/[0.07] cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
              <textarea
                value={jsonInput}
                onChange={(e) => setJsonInput(e.target.value)}
                rows={6}
                spellCheck={false}
                placeholder={`{\n  "mcpServers": {\n    "davinci_resolve": {\n      "command": "/Applications/DaVinci Resolve/DaVinci Resolve.app/Contents/Applications/ResolveMCP"\n    }\n  }\n}`}
                className="w-full rounded-lg bg-[#06070c] border border-white/[0.1] p-2.5 text-xs font-mono text-zinc-100 placeholder:text-zinc-600 focus:outline-none focus:border-white/[0.25]"
              />
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs text-zinc-300">
                  <span className="text-zinc-400">{L("Запускать stdio на:", "Run stdio on:")}</span>
                  <div className="inline-flex rounded-lg bg-[#06070c] border border-white/[0.1] p-0.5">
                    <button
                      type="button"
                      onClick={() => setJsonTarget("pc")}
                      className={`px-2 py-0.5 rounded text-[11px] cursor-pointer ${
                        jsonTarget === "pc" ? "bg-white/[0.14] text-white" : "text-zinc-400 hover:text-zinc-200"
                      }`}
                    >
                      {L("ПК (PC Bridge)", "PC (PC Bridge)")}
                    </button>
                    <button
                      type="button"
                      onClick={() => setJsonTarget("server")}
                      className={`px-2 py-0.5 rounded text-[11px] cursor-pointer ${
                        jsonTarget === "server" ? "bg-white/[0.14] text-white" : "text-zinc-400 hover:text-zinc-200"
                      }`}
                    >
                      {L("Сервер (Engine)", "Server (Engine)")}
                    </button>
                  </div>
                  {isAdmin && (
                    <label className="inline-flex items-center gap-1.5 ml-2 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={jsonShared}
                        onChange={(e) => setJsonShared(e.target.checked)}
                      />
                      <span>{L("Общий", "Shared")}</span>
                    </label>
                  )}
                </div>
                <button
                  type="button"
                  disabled={importingJson || !jsonInput.trim()}
                  onClick={() => handleImportJson()}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-white/[0.14] hover:bg-white/[0.22] border border-white/[0.2] text-xs font-semibold text-white cursor-pointer disabled:opacity-40"
                >
                  {importingJson && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>{L("Импортировать", "Import")}</span>
                </button>
              </div>
            </div>
          )}

          {/* Server List */}
          {loading ? (
            <div className="py-4 text-center text-xs text-zinc-500">
              {L("Загрузка MCP-серверов...", "Loading MCP servers...")}
            </div>
          ) : filtered.length === 0 ? (
            <div className="rounded-xl border border-dashed border-white/[0.08] bg-white/[0.015] px-4 py-5 text-center space-y-1.5">
              <div className="text-xs font-medium text-zinc-300">
                {servers.length === 0
                  ? L("Standalone MCP-серверы пока не добавлены", "No standalone MCP servers yet")
                  : L("Ничего не найдено по фильтру", "No MCP servers match filter")}
              </div>
              {servers.length === 0 && (
                <div className="text-[11px] text-zinc-500 max-w-lg mx-auto">
                  {L(
                    "Подключайте любой локальный (на ПК через PC Bridge), серверный или удалённый HTTP MCP-сервер напрямую без создания плагинов — инструменты сразу станут доступны в чате.",
                    "Connect any local PC (via PC Bridge), server stdio, or remote HTTP MCP server directly without creating plugins — its tools appear in chat immediately."
                  )}
                </div>
              )}
            </div>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-2.5">
              {filtered.map((srv) => {
                const canModify = isAdmin || (!srv.isShared && srv.ownerUserId === currentUserId)
                const testRes = testResults[srv.id]
                const toolsOpen = Boolean(expandedToolsId[srv.id])
                const routeBadge =
                  srv.transport === "http"
                    ? {
                        label: "HTTP/SSE",
                        cls: "bg-white/[0.07] text-zinc-200 border-white/[0.14]",
                        icon: <Globe className="w-2.5 h-2.5 shrink-0" />,
                      }
                    : srv.target === "pc"
                      ? {
                          label: L("ПК · PC Bridge", "PC · Bridge"),
                          cls: pcOnline
                            ? "bg-amber-500/15 text-amber-200 border-amber-500/30"
                            : "bg-zinc-800 text-zinc-400 border-white/[0.1]",
                          icon: <Laptop className="w-2.5 h-2.5 shrink-0" />,
                        }
                      : {
                          label: L("Сервер", "Server"),
                          cls: "bg-emerald-500/15 text-emerald-200 border-emerald-500/30",
                          icon: <Server className="w-2.5 h-2.5 shrink-0" />,
                        }

                return (
                  <div
                    key={srv.id}
                    className={`rounded-xl border p-3 transition space-y-2 ${
                      srv.enabled
                        ? "border-white/[0.1] bg-[#0b0c14]/90"
                        : "border-white/[0.05] bg-[#08090f]/70 opacity-65"
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span
                            className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                              srv.enabled
                                ? srv.transport === "stdio" && srv.target === "pc" && !pcOnline
                                  ? "bg-amber-400"
                                  : "bg-emerald-400"
                                : "bg-zinc-600"
                            }`}
                          />
                          <span className="text-xs font-semibold text-white truncate">{srv.label}</span>
                          <span className="text-[10px] font-mono text-zinc-500 truncate">mcp__{srv.name}__*</span>
                        </div>
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span
                            className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md border text-[10px] font-medium ${routeBadge.cls}`}
                          >
                            {routeBadge.icon}
                            {routeBadge.label}
                          </span>
                          {srv.isShared && (
                            <span className="px-1.5 py-0.5 rounded-md bg-white/[0.05] border border-white/[0.08] text-[10px] text-zinc-400">
                              {L("Общий", "Shared")}
                            </span>
                          )}
                          {srv.envKeys.length > 0 && (
                            <span className="px-1.5 py-0.5 rounded-md bg-white/[0.04] text-[10px] font-mono text-zinc-400">
                              env: {srv.envKeys.length}
                            </span>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          disabled={testingId === srv.id}
                          onClick={() => handleTest(srv)}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-white/[0.05] hover:bg-white/[0.11] border border-white/[0.08] text-[10.5px] text-zinc-200 cursor-pointer disabled:opacity-40"
                          title={L("Проверить подключение и получить список инструментов", "Test connection & discover tools")}
                        >
                          {testingId === srv.id ? (
                            <Loader2 className="w-3 h-3 animate-spin" />
                          ) : (
                            <Play className="w-3 h-3" />
                          )}
                          <span>{L("Тест", "Test")}</span>
                        </button>
                        {canModify && (
                          <>
                            <button
                              type="button"
                              disabled={togglingId === srv.id}
                              onClick={() => handleToggle(srv)}
                              className={`px-2 py-1 rounded-lg border text-[10.5px] font-medium cursor-pointer transition ${
                                srv.enabled
                                  ? "bg-emerald-500/15 border-emerald-500/30 text-emerald-200 hover:bg-emerald-500/25"
                                  : "bg-white/[0.04] border-white/[0.08] text-zinc-400 hover:text-zinc-200"
                              }`}
                            >
                              {srv.enabled ? L("Вкл", "On") : L("Выкл", "Off")}
                            </button>
                            <button
                              type="button"
                              onClick={() => openEditForm(srv)}
                              className="p-1.5 rounded-lg bg-white/[0.04] hover:bg-white/[0.1] border border-white/[0.07] text-zinc-400 hover:text-white cursor-pointer"
                              title={L("Редактировать", "Edit")}
                            >
                              <Edit3 className="w-3 h-3" />
                            </button>
                            <button
                              type="button"
                              disabled={deletingId === srv.id}
                              onClick={() => handleDelete(srv)}
                              className="p-1.5 rounded-lg bg-white/[0.04] hover:bg-rose-500/15 border border-white/[0.07] hover:border-rose-500/30 text-zinc-400 hover:text-rose-200 cursor-pointer disabled:opacity-40"
                              title={L("Удалить", "Delete")}
                            >
                              {deletingId === srv.id ? (
                                <Loader2 className="w-3 h-3 animate-spin" />
                              ) : (
                                <Trash2 className="w-3 h-3" />
                              )}
                            </button>
                          </>
                        )}
                      </div>
                    </div>

                    <div className="rounded-lg bg-[#06070c] border border-white/[0.06] px-2.5 py-1.5 text-[10.5px] font-mono text-zinc-400 truncate">
                      {srv.transport === "http"
                        ? srv.url
                        : [srv.command, ...(srv.args || [])].join(" ")}
                    </div>

                    {testRes && (
                      <div
                        className={`rounded-lg border px-2.5 py-2 text-[11px] space-y-1.5 ${
                          testRes.ok
                            ? "border-emerald-500/25 bg-emerald-500/[0.06]"
                            : "border-rose-500/25 bg-rose-500/[0.06]"
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-1.5 min-w-0">
                            {testRes.ok ? (
                              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                            ) : (
                              <XCircle className="w-3.5 h-3.5 text-rose-400 shrink-0" />
                            )}
                            <span className={testRes.ok ? "text-emerald-200 font-medium" : "text-rose-200 break-words"}>
                              {testRes.ok
                                ? L(
                                    `Подключено · ${testRes.tools.length} инстр. (${testRes.latencyMs} мс)`,
                                    `Connected · ${testRes.tools.length} tool(s) (${testRes.latencyMs}ms)`
                                  )
                                : testRes.error}
                            </span>
                          </div>
                          {testRes.ok && testRes.tools.length > 0 && (
                            <button
                              type="button"
                              onClick={() =>
                                setExpandedToolsId((prev) => ({ ...prev, [srv.id]: !prev[srv.id] }))
                              }
                              className="inline-flex items-center gap-1 text-[10px] text-zinc-300 hover:text-white cursor-pointer shrink-0"
                            >
                              <Wrench className="w-3 h-3" />
                              <span>{toolsOpen ? L("Скрыть", "Hide") : L("Список", "List")}</span>
                            </button>
                          )}
                        </div>
                        {testRes.ok && toolsOpen && testRes.tools.length > 0 && (
                          <div className="max-h-36 overflow-y-auto pt-1 border-t border-white/[0.07] space-y-1">
                            {testRes.tools.map((t) => (
                              <div key={t.name} className="text-[10.5px] leading-snug">
                                <span className="font-mono text-zinc-200">{t.name}</span>
                                {t.description && (
                                  <span className="text-zinc-500"> — {t.description}</span>
                                )}
                              </div>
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
        </div>
      )}
    </div>
  )
}
