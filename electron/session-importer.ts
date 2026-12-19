import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, statSync } from "node:fs"
import { createRequire } from "node:module"
import os from "node:os"
import { basename, dirname, join, relative, resolve } from "node:path"

interface SqliteStatementLike {
  all: (...params: unknown[]) => Array<Record<string, unknown>>
  get: (...params: unknown[]) => Record<string, unknown> | undefined
}

interface SqliteDatabaseLike {
  prepare: (sql: string) => SqliteStatementLike
  close: () => void
}

const nodeRequire = createRequire(__filename)

function openReadOnlySqlite(dbPath: string): SqliteDatabaseLike | null {
  if (!existsSync(dbPath)) return null
  try {
    const mod = nodeRequire("node:sqlite") as {
      DatabaseSync?: new (path: string, opts?: { readOnly?: boolean }) => SqliteDatabaseLike
    }
    if (!mod?.DatabaseSync) return null
    return new mod.DatabaseSync(dbPath, { readOnly: true })
  } catch {
    return null
  }
}

function toIsoTimestamp(raw: unknown, fallbackIso: string): string {
  if (typeof raw === "number" && Number.isFinite(raw) && raw > 0) {
    const ms = raw > 1e12 ? raw : raw * 1000
    const d = new Date(ms)
    return Number.isNaN(d.getTime()) ? fallbackIso : d.toISOString()
  }
  if (typeof raw === "string" && raw.trim()) {
    const d = new Date(raw.trim())
    return Number.isNaN(d.getTime()) ? fallbackIso : d.toISOString()
  }
  return fallbackIso
}

function isValidModelName(raw: unknown): raw is string {
  if (typeof raw !== "string") return false
  const trimmed = raw.trim()
  if (!trimmed) return false
  if (trimmed === "<synthetic>" || trimmed === "synthetic" || trimmed === "unknown") return false
  return true
}

export type ExternalAiAppId =
  | "claude_code"
  | "codex"
  | "antigravity"
  | "gemini_cli"
  | "copilot_vscode"
  | "zcode"

export interface DiscoveredExternalSession {
  externalKey: string
  sourceApp: ExternalAiAppId
  sourceAppLabel: string
  title: string
  projectName: string
  projectRootPath: string
  /** Original ephemeral/app-internal workspace folder (e.g. ~/.zcode/workspace/draft-*) whose files should be copied into Lessgravity AppData rather than linked as a project. */
  sourceWorkspaceDir?: string
  model: string
  messageCount: number
  createdAt: string
  updatedAt: string
  filePath: string
}

export interface ImportedMessagePayload {
  role: "user" | "assistant" | "system" | "tool"
  content: string
  thinking?: string
  model?: string
  toolName?: string
  createdAt?: string
}

export interface ExternalSessionImportItem {
  externalKey: string
  sourceApp: string
  title: string
  projectName?: string
  projectRootPath?: string
  migratedAppDataDir?: string
  importedFiles?: Array<{ path: string; encoding: "base64"; data: string }>
  model?: string
  createdAt?: string
  updatedAt?: string
  messages: ImportedMessagePayload[]
}

export interface DiscoveredAiAppSummary {
  id: ExternalAiAppId
  label: string
  detected: boolean
  sessionCount: number
  projectCount: number
  sessions: DiscoveredExternalSession[]
}

const APP_LABELS: Record<ExternalAiAppId, string> = {
  claude_code: "Claude Code",
  codex: "OpenAI Codex CLI",
  antigravity: "Antigravity IDE",
  gemini_cli: "Gemini CLI",
  copilot_vscode: "GitHub Copilot (VS Code)",
  zcode: "ZCode",
}

/**
 * Detects app-internal / ephemeral / scratch workspace directories (e.g. `~/.zcode/workspace/draft-*`,
 * `~/.zcode/workspace/default`, Antigravity scratch, Claude/Codex internal folders, `/tmp/...`, bare home dir)
 * that do NOT represent a real user project.
 */
export function isEphemeralOrAppWorkspacePath(rawPath: string | null | undefined): boolean {
  const clean = String(rawPath || "").trim().replace(/\\/g, "/").replace(/\/+$/, "")
  if (!clean) return true
  const lower = clean.toLowerCase()
  if (lower === "/" || lower === "~" || /^[a-z]:$/i.test(lower)) return true
  if (/^(?:[a-z]:)?\/(?:users|home)\/[^/]+$/i.test(clean)) return true
  if (
    /\/(?:\.zcode|\.antigravity|\.cursor|\.codex|\.claude)\//i.test(lower) ||
    /\/\.gemini\/antigravity\/(?:brain|scratch|tmp)\b/i.test(lower) ||
    /\/workspace\/(?:default|draft-[a-z0-9_-]+|untitled(?:-\d+)?|scratch(?:-[a-z0-9_-]+)?)$/i.test(lower) ||
    /^\/(?:private\/)?(?:tmp|var\/tmp|var\/folders|data\/workspaces)(?:\/|$)/i.test(lower) ||
    /\/appdata\/local\/temp(?:\/|$)/i.test(lower)
  ) {
    return true
  }
  return false
}

const SKIP_MIGRATE_DIRS = new Set([
  ".git",
  "node_modules",
  ".venv",
  "venv",
  "__pycache__",
  "dist",
  "build",
  ".next",
  "target",
])

/**
 * Copies files from a legacy ephemeral AI-app workspace folder (e.g. `~/.zcode/workspace/draft-...`)
 * into Lessgravity's own AppData (`<userDataDir>/session-workspaces/<safeKey>`) and collects a bounded
 * payload of files so they can also be migrated into the server session's sandbox.
 */
function migrateEphemeralWorkspaceFiles(
  sourceDir: string,
  userDataDir: string | undefined,
  externalKey: string
): { migratedAppDataDir?: string; importedFiles?: Array<{ path: string; encoding: "base64"; data: string }> } {
  const srcRoot = resolve(sourceDir)
  if (!existsSync(srcRoot)) return {}
  let srcReal: string
  try {
    srcReal = realpathSync(srcRoot)
    if (!statSync(srcReal).isDirectory()) return {}
  } catch {
    return {}
  }

  const collected: Array<{ rel: string; full: string; size: number }> = []
  let totalBytes = 0
  const MAX_FILES = 80
  const MAX_FILE_BYTES = 5 * 1024 * 1024
  const MAX_TOTAL_BYTES = 18 * 1024 * 1024

  const walk = (dir: string, depth: number) => {
    if (depth > 6 || collected.length >= MAX_FILES || totalBytes >= MAX_TOTAL_BYTES) return
    let entries
    try {
      entries = readdirSync(dir, { withFileTypes: true })
    } catch {
      return
    }
    for (const e of entries) {
      if (collected.length >= MAX_FILES || totalBytes >= MAX_TOTAL_BYTES) break
      if (SKIP_MIGRATE_DIRS.has(e.name) || e.name === ".DS_Store") continue
      const full = join(dir, e.name)
      try {
        if (e.isSymbolicLink()) continue
        if (e.isDirectory()) {
          walk(full, depth + 1)
        } else if (e.isFile()) {
          const st = statSync(full)
          if (st.size > MAX_FILE_BYTES || totalBytes + st.size > MAX_TOTAL_BYTES) continue
          const rel = relative(srcReal, full).replace(/\\/g, "/")
          if (!rel || rel.startsWith("..")) continue
          collected.push({ rel, full, size: st.size })
          totalBytes += st.size
        }
      } catch {
        // skip unreadable entry
      }
    }
  }
  walk(srcReal, 0)
  if (collected.length === 0) return {}

  let migratedAppDataDir: string | undefined
  if (userDataDir) {
    const safeKey = externalKey.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 72)
    const dstRoot = join(userDataDir, "session-workspaces", safeKey)
    try {
      mkdirSync(dstRoot, { recursive: true })
      for (const item of collected) {
        const dst = join(dstRoot, item.rel)
        mkdirSync(dirname(dst), { recursive: true })
        copyFileSync(item.full, dst)
      }
      migratedAppDataDir = dstRoot
    } catch {
      migratedAppDataDir = undefined
    }
  }

  const importedFiles: Array<{ path: string; encoding: "base64"; data: string }> = []
  for (const item of collected) {
    try {
      const buf = readFileSync(item.full)
      importedFiles.push({
        path: item.rel,
        encoding: "base64",
        data: buf.toString("base64"),
      })
    } catch {
      // skip unreadable file
    }
  }

  return {
    ...(migratedAppDataDir ? { migratedAppDataDir } : {}),
    ...(importedFiles.length > 0 ? { importedFiles } : {}),
  }
}

function safeReadText(filePath: string, maxBytes = 8 * 1024 * 1024): string | null {
  try {
    const st = statSync(filePath)
    if (!st.isFile() || st.size > maxBytes) return null
    return readFileSync(filePath, "utf8")
  } catch {
    return null
  }
}

function extractTextFromContent(content: unknown): { text: string; thinking: string } {
  if (typeof content === "string") return { text: content, thinking: "" }
  if (!Array.isArray(content)) return { text: "", thinking: "" }
  const textParts: string[] = []
  const thinkParts: string[] = []
  for (const block of content) {
    if (typeof block === "string") {
      textParts.push(block)
      continue
    }
    if (!block || typeof block !== "object") continue
    const b = block as Record<string, unknown>
    if (b.type === "thinking" && typeof b.thinking === "string") {
      thinkParts.push(b.thinking)
    } else if (typeof b.text === "string") {
      textParts.push(b.text)
    } else if (typeof b.value === "string") {
      textParts.push(b.value)
    } else if (b.type === "input_text" && typeof b.text === "string") {
      textParts.push(b.text)
    } else if (b.type === "output_text" && typeof b.text === "string") {
      textParts.push(b.text)
    }
  }
  return { text: textParts.join("\n").trim(), thinking: thinkParts.join("\n").trim() }
}

function makeTitleFromText(raw: string, fallback: string): string {
  const first = String(raw || "")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim()
  if (!first) return fallback
  return first.length <= 72 ? first : `${first.slice(0, 71)}…`
}

function isGenericSessionTitle(t: string): boolean {
  return /^(?:untitled(?:\s+session)?|new\s+(?:session|chat)|session|chat|zcode\s+session|antigravity\s+session)$/i.test(
    String(t || "").trim()
  )
}

function isSystemPreambleText(text: string): boolean {
  const trimmed = String(text || "").trim()
  return (
    !trimmed ||
    /^Available agent types for the Agent tool:/i.test(trimmed) ||
    /^<(?:system|environment_context|prior_session_context)\b/i.test(trimmed)
  )
}

// ============================================================================
// 1. Claude Code (~/.claude/projects/<encoded>/*.jsonl)
// ============================================================================
function parseClaudeCodeFile(filePath: string): {
  title: string
  projectRootPath: string
  model: string
  createdAt: string
  updatedAt: string
  messages: ImportedMessagePayload[]
} | null {
  const raw = safeReadText(filePath)
  if (!raw) return null
  const lines = raw.split(/\r?\n/).filter((l) => l.trim().startsWith("{"))
  const messages: ImportedMessagePayload[] = []
  let projectRootPath = ""
  let model = ""
  let title = ""
  let firstTs = ""
  let lastTs = ""

  for (const line of lines) {
    let rec: Record<string, unknown>
    try {
      rec = JSON.parse(line) as Record<string, unknown>
    } catch {
      continue
    }
    if (rec.isSidechain === true) continue
    if (!projectRootPath && typeof rec.cwd === "string" && rec.cwd.trim()) {
      projectRootPath = rec.cwd.trim()
    }
    if (typeof rec.summary === "string" && rec.summary.trim() && !title) {
      title = rec.summary.trim()
    }
    const ts = typeof rec.timestamp === "string" ? rec.timestamp : ""
    if (ts) {
      if (!firstTs) firstTs = ts
      lastTs = ts
    }
    const msg = rec.message && typeof rec.message === "object" ? (rec.message as Record<string, unknown>) : null
    if (!msg) continue
    const roleRaw = String(msg.role || rec.type || "")
    if (roleRaw !== "user" && roleRaw !== "assistant") continue
    if (isValidModelName(msg.model)) model = msg.model.trim()
    const { text, thinking } = extractTextFromContent(msg.content)
    if (!text && !thinking) continue
    if (messages.length === 0 && roleRaw === "user" && text.trim().startsWith("<prior_session_context>")) {
      return null
    }
    if (roleRaw === "user" && !title) title = makeTitleFromText(text, "")
    messages.push({
      role: roleRaw,
      content: text,
      ...(thinking ? { thinking } : {}),
      ...(isValidModelName(msg.model) ? { model: msg.model.trim() } : {}),
      ...(ts ? { createdAt: ts } : {}),
    })
  }
  if (messages.length === 0) return null
  const st = statSync(filePath)
  const fallbackIso = st.mtime.toISOString()
  return {
    title: title || basename(filePath, ".jsonl"),
    projectRootPath,
    model,
    createdAt: firstTs || st.birthtime.toISOString() || fallbackIso,
    updatedAt: lastTs || fallbackIso,
    messages,
  }
}

function scanClaudeCode(): DiscoveredExternalSession[] {
  const root = join(os.homedir(), ".claude", "projects")
  if (!existsSync(root)) return []
  const out: DiscoveredExternalSession[] = []
  const seenIds = new Set<string>()
  try {
    for (const dirEntry of readdirSync(root, { withFileTypes: true })) {
      if (!dirEntry.isDirectory()) continue
      const projDir = join(root, dirEntry.name)
      for (const f of readdirSync(projDir, { withFileTypes: true })) {
        if (!f.isFile() || !f.name.endsWith(".jsonl") || f.name.startsWith("agent-")) continue
        const sid = basename(f.name, ".jsonl")
        if (!sid || seenIds.has(sid)) continue
        const full = join(projDir, f.name)
        const parsed = parseClaudeCodeFile(full)
        if (!parsed) continue
        seenIds.add(sid)
        const projPath = parsed.projectRootPath || ""
        out.push({
          externalKey: `claude_code:${sid}`,
          sourceApp: "claude_code",
          sourceAppLabel: APP_LABELS.claude_code,
          title: parsed.title,
          projectName: projPath ? basename(projPath) : dirEntry.name,
          projectRootPath: projPath,
          model: parsed.model,
          messageCount: parsed.messages.length,
          createdAt: parsed.createdAt,
          updatedAt: parsed.updatedAt,
          filePath: full,
        })
        if (out.length >= 120) return out
      }
    }
  } catch {
    // ignore permission errors
  }
  return out
}

// ============================================================================
// 2. OpenAI Codex CLI (~/.codex/sessions/**/*.jsonl)
// ============================================================================
function parseCodexFile(filePath: string): {
  title: string
  projectRootPath: string
  model: string
  createdAt: string
  updatedAt: string
  messages: ImportedMessagePayload[]
} | null {
  const raw = safeReadText(filePath)
  if (!raw) return null
  const lines = raw.split(/\r?\n/).filter((l) => l.trim().startsWith("{"))
  const messages: ImportedMessagePayload[] = []
  let projectRootPath = ""
  let model = ""
  let title = ""
  let firstTs = ""
  let lastTs = ""

  for (const line of lines) {
    let rec: Record<string, unknown>
    try {
      rec = JSON.parse(line) as Record<string, unknown>
    } catch {
      continue
    }
    const ts = typeof rec.timestamp === "string" ? rec.timestamp : ""
    if (ts) {
      if (!firstTs) firstTs = ts
      lastTs = ts
    }
    const payload = rec.payload && typeof rec.payload === "object" ? (rec.payload as Record<string, unknown>) : null
    if (rec.type === "session_meta" && payload) {
      if (typeof payload.cwd === "string") projectRootPath = payload.cwd
      if (typeof payload.model === "string") model = payload.model
      continue
    }
    if (rec.type === "turn_context" && payload) {
      if (!projectRootPath && typeof payload.cwd === "string") projectRootPath = payload.cwd
      if (typeof payload.model === "string") model = payload.model
      continue
    }
    if (rec.type === "response_item" && payload && payload.type === "message") {
      const role = payload.role === "assistant" ? "assistant" : payload.role === "user" ? "user" : null
      if (!role) continue
      const { text, thinking } = extractTextFromContent(payload.content)
      if (!text && !thinking) continue
      // Skip Codex injected environment preamble
      if (role === "user" && /^<environment_context>|^# AGENTS\.md instructions/i.test(text.trim())) continue
      if (role === "user" && !title) title = makeTitleFromText(text, "")
      messages.push({ role, content: text, ...(thinking ? { thinking } : {}), ...(ts ? { createdAt: ts } : {}) })
    } else if (rec.type === "event_msg" && payload) {
      if (payload.type === "user_message" && typeof payload.message === "string" && payload.message.trim()) {
        if (!title) title = makeTitleFromText(payload.message, "")
        // Avoid duplicating if response_item already captured the identical turn
        const prev = messages[messages.length - 1]
        if (!prev || prev.role !== "user" || prev.content !== payload.message.trim()) {
          messages.push({ role: "user", content: payload.message.trim(), ...(ts ? { createdAt: ts } : {}) })
        }
      } else if (payload.type === "agent_message" && typeof payload.message === "string" && payload.message.trim()) {
        const prev = messages[messages.length - 1]
        if (!prev || prev.role !== "assistant" || prev.content !== payload.message.trim()) {
          messages.push({ role: "assistant", content: payload.message.trim(), ...(ts ? { createdAt: ts } : {}) })
        }
      }
    }
  }
  if (messages.length === 0) return null
  const st = statSync(filePath)
  const fallbackIso = st.mtime.toISOString()
  return {
    title: title || basename(filePath, ".jsonl"),
    projectRootPath,
    model,
    createdAt: firstTs || fallbackIso,
    updatedAt: lastTs || fallbackIso,
    messages,
  }
}

function scanCodex(): DiscoveredExternalSession[] {
  const root = join(os.homedir(), ".codex", "sessions")
  if (!existsSync(root)) return []
  const out: DiscoveredExternalSession[] = []
  const walk = (dir: string, depth: number) => {
    if (depth > 5 || out.length >= 120) return
    let entries
    try {
      entries = readdirSync(dir, { withFileTypes: true })
    } catch {
      return
    }
    for (const e of entries) {
      if (out.length >= 120) return
      const full = join(dir, e.name)
      if (e.isDirectory()) walk(full, depth + 1)
      else if (e.isFile() && e.name.endsWith(".jsonl")) {
        const parsed = parseCodexFile(full)
        if (!parsed) continue
        out.push({
          externalKey: `codex:${relative(root, full).replace(/\\/g, "/")}`,
          sourceApp: "codex",
          sourceAppLabel: APP_LABELS.codex,
          title: parsed.title,
          projectName: parsed.projectRootPath ? basename(parsed.projectRootPath) : "",
          projectRootPath: parsed.projectRootPath,
          model: parsed.model,
          messageCount: parsed.messages.length,
          createdAt: parsed.createdAt,
          updatedAt: parsed.updatedAt,
          filePath: full,
        })
      }
    }
  }
  walk(root, 0)
  return out
}

// ============================================================================
// 3. Antigravity IDE (~/.gemini/antigravity/brain/*/.system_generated/logs/transcript.jsonl)
// ============================================================================
interface AntigravitySummaryMeta {
  title: string
  workspacePath: string
  parentConversationId: string
  nestingDepth: number
  agentName: string
  inParentsTable: boolean
}

function parseAntigravityWorkspaceUri(rawUris: unknown): string {
  if (typeof rawUris !== "string" || !rawUris.trim()) return ""
  try {
    const arr = JSON.parse(rawUris) as unknown
    if (!Array.isArray(arr)) return ""
    for (const item of arr) {
      if (typeof item !== "string" || !item.startsWith("file://")) continue
      try {
        return decodeURIComponent(new URL(item).pathname).replace(/\/+$/, "")
      } catch {
        // ignore invalid URI
      }
    }
  } catch {
    // ignore malformed workspace_uris JSON
  }
  return ""
}

function loadAntigravitySummaryMap(): Map<string, AntigravitySummaryMeta> {
  const map = new Map<string, AntigravitySummaryMeta>()
  const dbPath = join(os.homedir(), ".gemini", "antigravity", "conversation_summaries.db")
  const db = openReadOnlySqlite(dbPath)
  if (!db) return map
  try {
    const parentChildIds = new Set<string>()
    try {
      const parentRows = db.prepare("SELECT conversation_id FROM conversation_parents").all()
      for (const r of parentRows) {
        const cid = typeof r.conversation_id === "string" ? r.conversation_id.trim() : ""
        if (cid) parentChildIds.add(cid)
      }
    } catch {
      // conversation_parents table may be absent on older Antigravity versions
    }

    const rows = db
      .prepare(
        "SELECT conversation_id, title, workspace_uris, parent_conversation_id, nesting_depth, agent_name FROM conversation_summaries"
      )
      .all()
    for (const r of rows) {
      const cid = typeof r.conversation_id === "string" ? r.conversation_id.trim() : ""
      if (!cid) continue
      map.set(cid, {
        title: typeof r.title === "string" ? r.title.trim() : "",
        workspacePath: parseAntigravityWorkspaceUri(r.workspace_uris),
        parentConversationId:
          typeof r.parent_conversation_id === "string" ? r.parent_conversation_id.trim() : "",
        nestingDepth: typeof r.nesting_depth === "number" ? r.nesting_depth : Number(r.nesting_depth || 0),
        agentName: typeof r.agent_name === "string" ? r.agent_name.trim() : "",
        inParentsTable: parentChildIds.has(cid),
      })
    }
  } catch {
    // ignore schema mismatch cleanly
  } finally {
    db.close()
  }
  return map
}

function parseAntigravityFile(filePath: string): {
  title: string
  projectRootPath: string
  model: string
  createdAt: string
  updatedAt: string
  messages: ImportedMessagePayload[]
} | null {
  const raw = safeReadText(filePath, 32 * 1024 * 1024)
  if (!raw) return null
  const lines = raw.split(/\r?\n/).filter((l) => l.trim().startsWith("{"))
  const messages: ImportedMessagePayload[] = []
  let title = ""
  let projectRootPath = ""
  let model = ""
  let firstTs = ""
  let lastTs = ""
  let hasExplicitUserInput = false

  for (const line of lines) {
    let rec: Record<string, unknown>
    try {
      rec = JSON.parse(line) as Record<string, unknown>
    } catch {
      continue
    }
    const ts =
      typeof rec.created_at === "string"
        ? rec.created_at
        : typeof rec.timestamp === "string"
          ? rec.timestamp
          : ""
    if (ts) {
      if (!firstTs) firstTs = ts
      lastTs = ts
    }

    const typeRaw = String(rec.type || "").toUpperCase()
    const sourceRaw = String(rec.source || "").toUpperCase()
    const roleRaw = String(rec.role || "").toLowerCase()
    const isUser = typeRaw === "USER_INPUT" || roleRaw === "user" || roleRaw === "human"
    const isAsst =
      typeRaw === "PLANNER_RESPONSE" || roleRaw === "assistant" || roleRaw === "model"

    if (typeRaw === "USER_INPUT" || sourceRaw === "USER_EXPLICIT") {
      hasExplicitUserInput = true
    }

    // Even in system/context entries, harvest Active Workspaces if not found yet
    if (!projectRootPath && typeof rec.content === "string") {
      const wsMatch = /Active Workspaces:\s*\n-\s*([^\n]+)/i.exec(rec.content)
      if (wsMatch?.[1]) projectRootPath = wsMatch[1].trim()
    }
    if (!isUser && !isAsst) continue

    if (isValidModelName(rec.model)) model = rec.model.trim()
    const contentSource = rec.content ?? rec.text ?? rec.parts ?? rec.message
    const extracted = extractTextFromContent(contentSource)
    const directThinking = typeof rec.thinking === "string" ? rec.thinking.trim() : ""
    const thinking = extracted.thinking || directThinking
    let text = extracted.text

    if (!projectRootPath && text) {
      const wsMatch = /Active Workspaces:\s*\n-\s*([^\n]+)/i.exec(text)
      if (wsMatch?.[1]) projectRootPath = wsMatch[1].trim()
    }
    // Extract clean user request if wrapped in <USER_REQUEST>
    if (isUser && text) {
      const urMatch = /<USER_REQUEST>\s*([\s\S]*?)\s*<\/USER_REQUEST>/i.exec(text)
      if (urMatch?.[1]) text = urMatch[1].trim()
      else if (text.startsWith("<CONTEXT_SUMMARY>")) {
        // Skip synthetic context compaction summaries without a user request
        continue
      }
    }
    if (!text && !thinking) continue
    if (isUser && !title) title = makeTitleFromText(text, "")
    messages.push({
      role: isUser ? "user" : "assistant",
      content: text,
      ...(thinking ? { thinking } : {}),
      ...(isAsst && isValidModelName(rec.model) ? { model: rec.model.trim() } : {}),
      ...(ts ? { createdAt: ts } : {}),
    })
  }
  if (messages.length === 0 || !hasExplicitUserInput) return null
  const st = statSync(filePath)
  const fallbackIso = st.mtime.toISOString()
  return {
    title: title || "Antigravity Session",
    projectRootPath,
    model,
    createdAt: firstTs || fallbackIso,
    updatedAt: lastTs || fallbackIso,
    messages,
  }
}

function scanAntigravity(): DiscoveredExternalSession[] {
  const root = join(os.homedir(), ".gemini", "antigravity", "brain")
  if (!existsSync(root)) return []
  const summaryMap = loadAntigravitySummaryMap()
  const out: DiscoveredExternalSession[] = []
  try {
    for (const convDir of readdirSync(root, { withFileTypes: true })) {
      if (!convDir.isDirectory()) continue
      const summary = summaryMap.get(convDir.name)
      if (
        summary &&
        (summary.parentConversationId ||
          summary.nestingDepth > 0 ||
          summary.agentName ||
          summary.inParentsTable)
      ) {
        continue
      }
      const transcript = join(root, convDir.name, ".system_generated", "logs", "transcript.jsonl")
      if (!existsSync(transcript)) continue
      const parsed = parseAntigravityFile(transcript)
      if (!parsed) continue
      const resolvedTitle = summary?.title || parsed.title
      const resolvedRoot = parsed.projectRootPath || summary?.workspacePath || ""
      out.push({
        externalKey: `antigravity:${convDir.name}`,
        sourceApp: "antigravity",
        sourceAppLabel: APP_LABELS.antigravity,
        title: resolvedTitle,
        projectName: resolvedRoot ? basename(resolvedRoot) : "",
        projectRootPath: resolvedRoot,
        model: parsed.model,
        messageCount: parsed.messages.length,
        createdAt: parsed.createdAt,
        updatedAt: parsed.updatedAt,
        filePath: transcript,
      })
      if (out.length >= 120) break
    }
  } catch {
    // ignore
  }
  return out
}

// ============================================================================
// 4. Gemini CLI (~/.gemini/tmp/*/chats/session-*.json)
// ============================================================================
function parseGeminiCliFile(filePath: string): {
  title: string
  projectRootPath: string
  model: string
  createdAt: string
  updatedAt: string
  messages: ImportedMessagePayload[]
} | null {
  const raw = safeReadText(filePath)
  if (!raw) return null
  let json: Record<string, unknown>
  try {
    json = JSON.parse(raw) as Record<string, unknown>
  } catch {
    return null
  }
  const rawMsgs = Array.isArray(json.messages) ? (json.messages as Array<Record<string, unknown>>) : []
  const messages: ImportedMessagePayload[] = []
  let title = ""
  let model = ""
  for (const m of rawMsgs) {
    const type = String(m.type || m.role || "").toLowerCase()
    const role = type === "user" ? "user" : type === "gemini" || type === "assistant" || type === "model" ? "assistant" : null
    if (!role) continue
    if (typeof m.model === "string" && m.model) model = m.model
    const { text, thinking } = extractTextFromContent(m.content)
    if (!text && !thinking) continue
    if (role === "user" && !title) title = makeTitleFromText(text, "")
    messages.push({
      role,
      content: text,
      ...(thinking ? { thinking } : {}),
      ...(typeof m.model === "string" ? { model: m.model } : {}),
      ...(typeof m.timestamp === "string" ? { createdAt: m.timestamp } : {}),
    })
  }
  if (messages.length === 0) return null
  const st = statSync(filePath)
  return {
    title: title || basename(filePath, ".json"),
    projectRootPath: typeof json.projectRoot === "string" ? json.projectRoot : "",
    model,
    createdAt: typeof json.startTime === "string" ? json.startTime : st.mtime.toISOString(),
    updatedAt: typeof json.lastUpdated === "string" ? json.lastUpdated : st.mtime.toISOString(),
    messages,
  }
}

function scanGeminiCli(): DiscoveredExternalSession[] {
  const root = join(os.homedir(), ".gemini", "tmp")
  if (!existsSync(root)) return []
  const out: DiscoveredExternalSession[] = []
  try {
    for (const hashDir of readdirSync(root, { withFileTypes: true })) {
      if (!hashDir.isDirectory()) continue
      const chatsDir = join(root, hashDir.name, "chats")
      if (!existsSync(chatsDir)) continue
      for (const f of readdirSync(chatsDir, { withFileTypes: true })) {
        if (!f.isFile() || !f.name.endsWith(".json")) continue
        const full = join(chatsDir, f.name)
        const parsed = parseGeminiCliFile(full)
        if (!parsed) continue
        out.push({
          externalKey: `gemini_cli:${hashDir.name}:${f.name}`,
          sourceApp: "gemini_cli",
          sourceAppLabel: APP_LABELS.gemini_cli,
          title: parsed.title,
          projectName: parsed.projectRootPath ? basename(parsed.projectRootPath) : "",
          projectRootPath: parsed.projectRootPath,
          model: parsed.model,
          messageCount: parsed.messages.length,
          createdAt: parsed.createdAt,
          updatedAt: parsed.updatedAt,
          filePath: full,
        })
        if (out.length >= 120) return out
      }
    }
  } catch {
    // ignore
  }
  return out
}

// ============================================================================
// 5. GitHub Copilot (VS Code Chat JSON/JSONL + Copilot session-store.db + session-state events)
// ============================================================================
function getVsCodeUserDirs(): string[] {
  const home = os.homedir()
  const candidates =
    process.platform === "darwin"
      ? [
          join(home, "Library", "Application Support", "Code", "User"),
          join(home, "Library", "Application Support", "Code - Insiders", "User"),
        ]
      : process.platform === "win32"
        ? [
            join(process.env.APPDATA || join(home, "AppData", "Roaming"), "Code", "User"),
            join(process.env.APPDATA || join(home, "AppData", "Roaming"), "Code - Insiders", "User"),
          ]
        : [
            join(home, ".config", "Code", "User"),
            join(home, ".config", "Code - Insiders", "User"),
          ]
  return candidates.filter((d) => existsSync(d))
}

function setNestedPath(target: Record<string, unknown>, pathKeys: Array<string | number>, value: unknown): void {
  if (!pathKeys.length) return
  let cur: unknown = target
  for (let i = 0; i < pathKeys.length - 1; i++) {
    const k = pathKeys[i]
    const nextKey = pathKeys[i + 1]
    if (cur && typeof cur === "object") {
      const obj = cur as Record<string | number, unknown>
      if (obj[k] === undefined || obj[k] === null || typeof obj[k] !== "object") {
        obj[k] = typeof nextKey === "number" ? [] : {}
      }
      cur = obj[k]
    } else {
      return
    }
  }
  if (cur && typeof cur === "object") {
    ;(cur as Record<string | number, unknown>)[pathKeys[pathKeys.length - 1]] = value
  }
}

function appendNestedPath(target: Record<string, unknown>, pathKeys: Array<string | number>, value: unknown): void {
  if (!pathKeys.length) return
  let cur: unknown = target
  for (let i = 0; i < pathKeys.length - 1; i++) {
    const k = pathKeys[i]
    const nextKey = pathKeys[i + 1]
    if (cur && typeof cur === "object") {
      const obj = cur as Record<string | number, unknown>
      if (obj[k] === undefined || obj[k] === null || typeof obj[k] !== "object") {
        obj[k] = typeof nextKey === "number" ? [] : {}
      }
      cur = obj[k]
    } else {
      return
    }
  }
  if (cur && typeof cur === "object") {
    const last = pathKeys[pathKeys.length - 1]
    const obj = cur as Record<string | number, unknown>
    if (!Array.isArray(obj[last])) obj[last] = []
    const arr = obj[last] as unknown[]
    if (Array.isArray(value)) arr.push(...value)
    else arr.push(value)
  }
}

/**
 * Reconstructs modern VS Code Copilot incremental `.jsonl` chat sessions (`kind: 0|1|2`)
 * as well as classic `.json` chat session snapshots.
 */
function loadVsCodeChatSessionObject(filePath: string): Record<string, unknown> | null {
  const raw = safeReadText(filePath, 24 * 1024 * 1024)
  if (!raw) return null
  if (filePath.endsWith(".json")) {
    try {
      return JSON.parse(raw) as Record<string, unknown>
    } catch {
      return null
    }
  }
  const lines = raw.split(/\r?\n/).filter((l) => l.trim().startsWith("{"))
  let state: Record<string, unknown> | null = null
  for (const line of lines) {
    let rec: { kind?: number; k?: Array<string | number>; v?: unknown }
    try {
      rec = JSON.parse(line) as { kind?: number; k?: Array<string | number>; v?: unknown }
    } catch {
      continue
    }
    if (rec.kind === 0 && rec.v && typeof rec.v === "object" && !Array.isArray(rec.v)) {
      state = rec.v as Record<string, unknown>
    } else if (state && rec.kind === 1 && Array.isArray(rec.k)) {
      setNestedPath(state, rec.k, rec.v)
    } else if (state && rec.kind === 2 && Array.isArray(rec.k)) {
      appendNestedPath(state, rec.k, rec.v)
    }
  }
  return state
}

function parseCopilotChatFile(filePath: string, workspaceRoot: string): {
  title: string
  projectRootPath: string
  model: string
  createdAt: string
  updatedAt: string
  messages: ImportedMessagePayload[]
} | null {
  const json = loadVsCodeChatSessionObject(filePath)
  if (!json) return null
  const reqs = Array.isArray(json.requests) ? (json.requests as Array<Record<string, unknown>>) : []
  const messages: ImportedMessagePayload[] = []
  let title = typeof json.customTitle === "string" ? json.customTitle.trim() : ""
  let model = ""

  for (const r of reqs) {
    if (!r || typeof r !== "object") continue
    const userMsg = r.message && typeof r.message === "object" ? (r.message as Record<string, unknown>) : null
    const userText =
      typeof userMsg?.text === "string"
        ? userMsg.text.trim()
        : typeof r.message === "string"
          ? r.message.trim()
          : ""
    const ts = typeof r.timestamp === "number" ? new Date(r.timestamp).toISOString() : undefined
    if (userText) {
      if (!title) title = makeTitleFromText(userText, "")
      messages.push({ role: "user", content: userText, ...(ts ? { createdAt: ts } : {}) })
    }
    if (typeof r.modelId === "string" && r.modelId) model = r.modelId.replace(/^copilot\//, "")
    const respArr = Array.isArray(r.response) ? (r.response as Array<Record<string, unknown>>) : []
    const respText = respArr
      .map((part) => {
        if (!part || typeof part !== "object") return ""
        if (typeof part.value === "string") return part.value
        if (part.value && typeof part.value === "object" && typeof (part.value as { value?: unknown }).value === "string") {
          return String((part.value as { value: string }).value)
        }
        return ""
      })
      .filter(Boolean)
      .join("")
      .trim()
    if (respText) {
      messages.push({
        role: "assistant",
        content: respText,
        ...(model ? { model } : {}),
        ...(ts ? { createdAt: ts } : {}),
      })
    }
  }
  if (messages.length === 0) return null
  const st = statSync(filePath)
  const createdIso = toIsoTimestamp(json.creationDate, st.mtime.toISOString())
  const updatedIso = toIsoTimestamp(json.lastMessageDate, st.mtime.toISOString())
  return {
    title: title || "Copilot Chat",
    projectRootPath: workspaceRoot,
    model,
    createdAt: createdIso,
    updatedAt: updatedIso,
    messages,
  }
}

function readCopilotDbSession(
  dbPath: string,
  sessionId: string
): {
  title: string
  projectRootPath: string
  model: string
  createdAt: string
  updatedAt: string
  messages: ImportedMessagePayload[]
} | null {
  const db = openReadOnlySqlite(dbPath)
  if (!db) return null
  try {
    const sess = db
      .prepare("SELECT id, cwd, repository, summary, created_at, updated_at FROM sessions WHERE id = ?")
      .get(sessionId)
    if (!sess) return null
    const turns = db
      .prepare(
        "SELECT turn_index, user_message, assistant_response, timestamp FROM turns WHERE session_id = ? ORDER BY turn_index ASC, id ASC"
      )
      .all(sessionId)
    let model = ""
    try {
      const mRow = db
        .prepare("SELECT model FROM assistant_usage_events WHERE session_id = ? AND model IS NOT NULL AND model != '' ORDER BY id DESC LIMIT 1")
        .get(sessionId)
      if (isValidModelName(mRow?.model)) model = mRow.model.trim()
    } catch {
      // optional table
    }

    const messages: ImportedMessagePayload[] = []
    let firstUserText = ""
    for (const t of turns) {
      const ts = typeof t.timestamp === "string" && t.timestamp ? t.timestamp : undefined
      const u = typeof t.user_message === "string" ? t.user_message.trim() : ""
      const a = typeof t.assistant_response === "string" ? t.assistant_response.trim() : ""
      if (u) {
        if (!firstUserText) firstUserText = u
        messages.push({ role: "user", content: u, ...(ts ? { createdAt: ts } : {}) })
      }
      if (a) {
        messages.push({
          role: "assistant",
          content: a,
          ...(model ? { model } : {}),
          ...(ts ? { createdAt: ts } : {}),
        })
      }
    }
    if (messages.length === 0) return null
    const fallbackIso = new Date().toISOString()
    const summary = typeof sess.summary === "string" ? sess.summary.trim() : ""
    return {
      title: summary ? makeTitleFromText(summary, "Copilot Session") : makeTitleFromText(firstUserText, "Copilot Session"),
      projectRootPath: typeof sess.cwd === "string" ? sess.cwd.trim() : "",
      model,
      createdAt: toIsoTimestamp(sess.created_at, fallbackIso),
      updatedAt: toIsoTimestamp(sess.updated_at, fallbackIso),
      messages,
    }
  } catch {
    return null
  } finally {
    db.close()
  }
}

function parseCopilotEventsFile(filePath: string): {
  title: string
  projectRootPath: string
  model: string
  createdAt: string
  updatedAt: string
  messages: ImportedMessagePayload[]
} | null {
  const raw = safeReadText(filePath, 48 * 1024 * 1024)
  if (!raw) return null
  let projectRootPath = ""
  let title = ""
  let model = ""
  let firstTs = ""
  let lastTs = ""

  // Read sibling workspace.yaml metadata if present
  const wsYamlPath = join(resolve(filePath, ".."), "workspace.yaml")
  const wsYaml = safeReadText(wsYamlPath, 32 * 1024)
  if (wsYaml) {
    const cwdMatch = /^cwd:\s*(.+)$/m.exec(wsYaml)
    if (cwdMatch?.[1]) projectRootPath = cwdMatch[1].trim().replace(/^['"]|['"]$/g, "")
    const nameMatch = /^name:\s*(.+)$/m.exec(wsYaml)
    if (nameMatch?.[1]) title = nameMatch[1].trim().replace(/^['"]|['"]$/g, "")
  }

  const messages: ImportedMessagePayload[] = []
  const lines = raw.split(/\r?\n/)
  for (const line of lines) {
    if (!line.startsWith("{")) continue
    let rec: { type?: string; timestamp?: string; data?: Record<string, unknown> }
    try {
      rec = JSON.parse(line) as { type?: string; timestamp?: string; data?: Record<string, unknown> }
    } catch {
      continue
    }
    const ts = typeof rec.timestamp === "string" ? rec.timestamp : ""
    if (ts) {
      if (!firstTs) firstTs = ts
      lastTs = ts
    }
    const d = rec.data && typeof rec.data === "object" ? rec.data : {}
    if (rec.type === "session.start") {
      if (isValidModelName(d.selectedModel)) model = d.selectedModel.trim()
      const ctx = d.context && typeof d.context === "object" ? (d.context as Record<string, unknown>) : null
      if (!projectRootPath && typeof ctx?.cwd === "string") projectRootPath = ctx.cwd.trim()
    } else if (rec.type === "user.message") {
      const content = typeof d.content === "string" ? d.content.trim() : ""
      if (!content) continue
      if (!title) title = makeTitleFromText(content, "")
      messages.push({ role: "user", content, ...(ts ? { createdAt: ts } : {}) })
    } else if (rec.type === "assistant.message") {
      if (isValidModelName(d.model)) model = d.model.trim()
      const content = typeof d.content === "string" ? d.content.trim() : ""
      const thinking = typeof d.reasoningText === "string" ? d.reasoningText.trim() : ""
      if (!content && !thinking) continue
      messages.push({
        role: "assistant",
        content,
        ...(thinking ? { thinking } : {}),
        ...(isValidModelName(d.model) ? { model: d.model.trim() } : model ? { model } : {}),
        ...(ts ? { createdAt: ts } : {}),
      })
    }
  }
  if (messages.length === 0) return null
  const st = statSync(filePath)
  const fallbackIso = st.mtime.toISOString()
  return {
    title: title || "GitHub Copilot Session",
    projectRootPath,
    model,
    createdAt: firstTs || fallbackIso,
    updatedAt: lastTs || fallbackIso,
    messages,
  }
}

function scanCopilotVsCode(): DiscoveredExternalSession[] {
  const out: DiscoveredExternalSession[] = []
  const seenIds = new Set<string>()
  const home = os.homedir()
  const vsUserDirs = getVsCodeUserDirs()

  // 1. Copilot SQLite session-store.db (~/.copilot/session-store.db + VS Code globalStorage/github.copilot-chat/session-store.db)
  const storeCandidates = [
    join(home, ".copilot", "session-store.db"),
    ...vsUserDirs.map((d) => join(d, "globalStorage", "github.copilot-chat", "session-store.db")),
  ]
  for (const dbPath of storeCandidates) {
    const db = openReadOnlySqlite(dbPath)
    if (!db) continue
    try {
      const rows = db
        .prepare(
          `SELECT s.id, s.cwd, s.summary, s.created_at, s.updated_at,
                  (SELECT count(*) FROM turns t WHERE t.session_id = s.id) as turn_count,
                  (SELECT user_message FROM turns t WHERE t.session_id = s.id AND user_message IS NOT NULL AND trim(user_message) != '' ORDER BY t.turn_index ASC, t.id ASC LIMIT 1) as first_user
           FROM sessions s
           ORDER BY s.updated_at DESC
           LIMIT 120`
        )
        .all()
      for (const r of rows) {
        const sid = String(r.id || "")
        if (!sid || seenIds.has(sid)) continue
        const turnCount = Number(r.turn_count || 0)
        if (turnCount <= 0) continue
        seenIds.add(sid)
        let model = ""
        try {
          const mRow = db
            .prepare("SELECT model FROM assistant_usage_events WHERE session_id = ? AND model IS NOT NULL AND model != '' ORDER BY id DESC LIMIT 1")
            .get(sid)
          if (isValidModelName(mRow?.model)) model = mRow.model.trim()
        } catch {
          // ignore
        }
        const cwd = typeof r.cwd === "string" ? r.cwd.trim() : ""
        const summary = typeof r.summary === "string" ? r.summary.trim() : ""
        const firstUser = typeof r.first_user === "string" ? r.first_user.trim() : ""
        const fallbackIso = new Date().toISOString()
        out.push({
          externalKey: `copilot_vscode:${sid}`,
          sourceApp: "copilot_vscode",
          sourceAppLabel: APP_LABELS.copilot_vscode,
          title: summary ? makeTitleFromText(summary, "Copilot Session") : makeTitleFromText(firstUser, "Copilot Session"),
          projectName: cwd ? basename(cwd) : "",
          projectRootPath: cwd,
          model,
          messageCount: turnCount * 2,
          createdAt: toIsoTimestamp(r.created_at, fallbackIso),
          updatedAt: toIsoTimestamp(r.updated_at, fallbackIso),
          filePath: `${dbPath}#copilot_db:${sid}`,
        })
      }
    } catch {
      // ignore incompatible db
    } finally {
      db.close()
    }
  }

  // 2. Copilot Agent ~/.copilot/session-state/*/events.jsonl (for sessions not already in session-store.db)
  const stateDir = join(home, ".copilot", "session-state")
  if (existsSync(stateDir)) {
    try {
      for (const entry of readdirSync(stateDir, { withFileTypes: true })) {
        if (!entry.isDirectory() || entry.name.startsWith(".") || seenIds.has(entry.name)) continue
        const evFile = join(stateDir, entry.name, "events.jsonl")
        if (!existsSync(evFile)) continue
        const parsed = parseCopilotEventsFile(evFile)
        if (!parsed) continue
        seenIds.add(entry.name)
        out.push({
          externalKey: `copilot_vscode:${entry.name}`,
          sourceApp: "copilot_vscode",
          sourceAppLabel: APP_LABELS.copilot_vscode,
          title: parsed.title,
          projectName: parsed.projectRootPath ? basename(parsed.projectRootPath) : "",
          projectRootPath: parsed.projectRootPath,
          model: parsed.model,
          messageCount: parsed.messages.length,
          createdAt: parsed.createdAt,
          updatedAt: parsed.updatedAt,
          filePath: evFile,
        })
        if (out.length >= 120) return out
      }
    } catch {
      // ignore
    }
  }

  // 3. VS Code workspaceStorage/*/chatSessions/*.{json,jsonl} + globalStorage/emptyWindowChatSessions/*.{json,jsonl}
  for (const userDir of vsUserDirs) {
    const storageRoot = join(userDir, "workspaceStorage")
    if (existsSync(storageRoot)) {
      try {
        for (const wsEntry of readdirSync(storageRoot, { withFileTypes: true })) {
          if (!wsEntry.isDirectory()) continue
          const wsDir = join(storageRoot, wsEntry.name)
          const chatDir = join(wsDir, "chatSessions")
          if (!existsSync(chatDir)) continue
          let workspaceRoot = ""
          const wsJsonRaw = safeReadText(join(wsDir, "workspace.json"), 64 * 1024)
          if (wsJsonRaw) {
            try {
              const wj = JSON.parse(wsJsonRaw) as { folder?: string }
              if (typeof wj.folder === "string" && wj.folder.startsWith("file://")) {
                workspaceRoot = decodeURIComponent(new URL(wj.folder).pathname)
              }
            } catch {
              // ignore
            }
          }
          for (const f of readdirSync(chatDir, { withFileTypes: true })) {
            if (!f.isFile() || (!f.name.endsWith(".json") && !f.name.endsWith(".jsonl"))) continue
            const sid = f.name.replace(/\.jsonl?$/, "")
            if (seenIds.has(sid)) continue
            const full = join(chatDir, f.name)
            const parsed = parseCopilotChatFile(full, workspaceRoot)
            if (!parsed) continue
            seenIds.add(sid)
            out.push({
              externalKey: `copilot_vscode:${wsEntry.name}:${sid}`,
              sourceApp: "copilot_vscode",
              sourceAppLabel: APP_LABELS.copilot_vscode,
              title: parsed.title,
              projectName: workspaceRoot ? basename(workspaceRoot) : "",
              projectRootPath: workspaceRoot,
              model: parsed.model,
              messageCount: parsed.messages.length,
              createdAt: parsed.createdAt,
              updatedAt: parsed.updatedAt,
              filePath: full,
            })
            if (out.length >= 120) return out
          }
        }
      } catch {
        // ignore
      }
    }

    const emptyChatDir = join(userDir, "globalStorage", "emptyWindowChatSessions")
    if (existsSync(emptyChatDir)) {
      try {
        for (const f of readdirSync(emptyChatDir, { withFileTypes: true })) {
          if (!f.isFile() || (!f.name.endsWith(".json") && !f.name.endsWith(".jsonl"))) continue
          const sid = f.name.replace(/\.jsonl?$/, "")
          if (seenIds.has(sid)) continue
          const full = join(emptyChatDir, f.name)
          const parsed = parseCopilotChatFile(full, "")
          if (!parsed) continue
          seenIds.add(sid)
          out.push({
            externalKey: `copilot_vscode:global:${sid}`,
            sourceApp: "copilot_vscode",
            sourceAppLabel: APP_LABELS.copilot_vscode,
            title: parsed.title,
            projectName: "",
            projectRootPath: "",
            model: parsed.model,
            messageCount: parsed.messages.length,
            createdAt: parsed.createdAt,
            updatedAt: parsed.updatedAt,
            filePath: full,
          })
          if (out.length >= 120) return out
        }
      } catch {
        // ignore
      }
    }
  }
  return out
}

// ============================================================================
// 6. ZCode (~/.zcode/cli/db/db.sqlite + legacy ~/.zcode/**/*.json)
// ============================================================================
function extractZCodeModel(msgObj: Record<string, unknown>): string {
  if (isValidModelName(msgObj.modelId)) return msgObj.modelId.trim()
  const m = msgObj.model && typeof msgObj.model === "object" ? (msgObj.model as Record<string, unknown>) : null
  if (m && isValidModelName(m.modelID)) return m.modelID.trim()
  if (m && isValidModelName(m.modelId)) return m.modelId.trim()
  if (isValidModelName(msgObj.model)) return msgObj.model.trim()
  const sel =
    msgObj.modelSelection && typeof msgObj.modelSelection === "object"
      ? (msgObj.modelSelection as Record<string, unknown>)
      : null
  if (sel && isValidModelName(sel.modelId)) return sel.modelId.trim()
  if (sel && isValidModelName(sel.modelID)) return sel.modelID.trim()
  return ""
}

function readZCodeDbSession(
  dbPath: string,
  sessionId: string
): {
  title: string
  projectRootPath: string
  model: string
  createdAt: string
  updatedAt: string
  messages: ImportedMessagePayload[]
} | null {
  const db = openReadOnlySqlite(dbPath)
  if (!db) return null
  try {
    const sess = db
      .prepare("SELECT id, title, directory, path, time_created, time_updated FROM session WHERE id = ?")
      .get(sessionId)
    if (!sess) return null

    const msgRows = db
      .prepare(
        "SELECT id, time_created, sequence, data FROM message WHERE session_id = ? ORDER BY COALESCE(sequence, 0) ASC, time_created ASC"
      )
      .all(sessionId)

    const partRows = db
      .prepare(
        "SELECT message_id, time_created, sequence, data FROM part WHERE session_id = ? ORDER BY COALESCE(sequence, 0) ASC, time_created ASC"
      )
      .all(sessionId)

    const partsByMsg = new Map<string, Array<Record<string, unknown>>>()
    for (const p of partRows) {
      const mid = String(p.message_id || "")
      if (!mid) continue
      try {
        const parsedPart = JSON.parse(String(p.data || "{}")) as Record<string, unknown>
        const list = partsByMsg.get(mid) || []
        list.push(parsedPart)
        partsByMsg.set(mid, list)
      } catch {
        // skip malformed part
      }
    }

    const messages: ImportedMessagePayload[] = []
    let model = ""
    let firstUserText = ""
    const fallbackIso = new Date().toISOString()

    for (const row of msgRows) {
      let msgObj: Record<string, unknown>
      try {
        msgObj = JSON.parse(String(row.data || "{}")) as Record<string, unknown>
      } catch {
        continue
      }
      const roleRaw = String(msgObj.role || "").toLowerCase()
      if (roleRaw !== "user" && roleRaw !== "assistant") continue
      const mModel = extractZCodeModel(msgObj)
      if (mModel) model = mModel

      const mid = String(row.id || "")
      const parts = partsByMsg.get(mid) || []
      const textChunks: string[] = []
      const thinkChunks: string[] = []
      for (const p of parts) {
        const pType = String(p.type || "")
        if (pType === "text" && typeof p.text === "string" && p.text.trim()) {
          textChunks.push(p.text.trim())
        } else if (pType === "reasoning" && typeof p.text === "string" && p.text.trim()) {
          thinkChunks.push(p.text.trim())
        }
      }
      if (textChunks.length === 0 && typeof msgObj.content === "string" && msgObj.content.trim()) {
        textChunks.push(msgObj.content.trim())
      }
      const content = textChunks.join("\n\n").trim()
      const thinking = thinkChunks.join("\n\n").trim()
      if (!content && !thinking) continue

      if (roleRaw === "user" && !firstUserText && content && !isSystemPreambleText(content)) {
        firstUserText = content
      }
      const createdAt = toIsoTimestamp(row.time_created, fallbackIso)
      messages.push({
        role: roleRaw,
        content,
        ...(thinking ? { thinking } : {}),
        ...(roleRaw === "assistant" && mModel ? { model: mModel } : {}),
        createdAt,
      })
    }

    if (messages.length === 0) return null
    const rawTitle = typeof sess.title === "string" ? sess.title.trim() : ""
    const effectiveTitle = rawTitle && !isGenericSessionTitle(rawTitle) ? rawTitle : ""
    const cwd =
      typeof sess.directory === "string" && sess.directory.trim()
        ? sess.directory.trim()
        : typeof sess.path === "string"
          ? sess.path.trim()
          : ""
    return {
      title: effectiveTitle || makeTitleFromText(firstUserText, rawTitle || "ZCode Session"),
      projectRootPath: cwd,
      model,
      createdAt: toIsoTimestamp(sess.time_created, fallbackIso),
      updatedAt: toIsoTimestamp(sess.time_updated, fallbackIso),
      messages,
    }
  } catch {
    return null
  } finally {
    db.close()
  }
}

function scanZCode(): DiscoveredExternalSession[] {
  const home = os.homedir()
  const root = join(home, ".zcode")
  if (!existsSync(root)) return []
  const out: DiscoveredExternalSession[] = []
  const seenIds = new Set<string>()

  // 1. Primary ZCode SQLite database (~/.zcode/cli/db/db.sqlite)
  const dbPath = join(root, "cli", "db", "db.sqlite")
  const db = openReadOnlySqlite(dbPath)
  if (db) {
    try {
      const sessions = db
        .prepare(
          `SELECT s.id, s.title, s.directory, s.path, s.time_created, s.time_updated,
                  (SELECT count(*) FROM message m WHERE m.session_id = s.id) as msg_count
           FROM session s
           WHERE s.parent_id IS NULL
             AND (s.time_deleted IS NULL OR s.time_deleted = 0)
           ORDER BY s.time_updated DESC
           LIMIT 120`
        )
        .all()
      const fallbackIso = new Date().toISOString()

      for (const s of sessions) {
        const sid = String(s.id || "")
        if (!sid || seenIds.has(sid)) continue
        const msgCount = Number(s.msg_count || 0)
        if (msgCount <= 0) continue

        // Extract latest model from session's assistant/user message metadata
        let model = ""
        try {
          const mRows = db
            .prepare("SELECT data FROM message WHERE session_id = ? ORDER BY time_created DESC LIMIT 6")
            .all(sid)
          for (const mr of mRows) {
            const parsed = JSON.parse(String(mr.data || "{}")) as Record<string, unknown>
            const candidate = extractZCodeModel(parsed)
            if (candidate) {
              model = candidate
              break
            }
          }
        } catch {
          // ignore
        }

        let title = typeof s.title === "string" ? s.title.trim() : ""
        if (!title || isGenericSessionTitle(title)) {
          const origTitle = title
          title = ""
          try {
            const firstPart = db
              .prepare("SELECT data FROM part WHERE session_id = ? ORDER BY COALESCE(sequence, 0) ASC, time_created ASC LIMIT 12")
              .all(sid)
            for (const fp of firstPart) {
              const pObj = JSON.parse(String(fp.data || "{}")) as Record<string, unknown>
              if (
                pObj.type === "text" &&
                typeof pObj.text === "string" &&
                pObj.text.trim() &&
                !isSystemPreambleText(pObj.text)
              ) {
                title = makeTitleFromText(pObj.text, "")
                if (title) break
              }
            }
          } catch {
            // ignore
          }
          if (!title) title = origTitle
        }

        const cwd =
          typeof s.directory === "string" && s.directory.trim()
            ? s.directory.trim()
            : typeof s.path === "string"
              ? s.path.trim()
              : ""
        seenIds.add(sid)
        out.push({
          externalKey: `zcode:${sid}`,
          sourceApp: "zcode",
          sourceAppLabel: APP_LABELS.zcode,
          title: title || "ZCode Session",
          projectName: cwd ? basename(cwd) : "",
          projectRootPath: cwd,
          model,
          messageCount: msgCount,
          createdAt: toIsoTimestamp(s.time_created, fallbackIso),
          updatedAt: toIsoTimestamp(s.time_updated, fallbackIso),
          filePath: `${dbPath}#zcode_db:${sid}`,
        })
      }
    } catch {
      // ignore schema errors
    } finally {
      db.close()
    }
  }

  // 2. Fallback: standalone JSON session files in ~/.zcode/sessions (if any)
  const sessionsDir = join(root, "sessions")
  if (existsSync(sessionsDir) && out.length < 120) {
    const walk = (dir: string, depth: number) => {
      if (depth > 3 || out.length >= 120) return
      let entries
      try {
        entries = readdirSync(dir, { withFileTypes: true })
      } catch {
        return
      }
      for (const e of entries) {
        const full = join(dir, e.name)
        if (e.isDirectory()) {
          if (e.name === "node_modules" || e.name === "cache") continue
          walk(full, depth + 1)
        } else if (e.isFile() && e.name.endsWith(".json")) {
          const raw = safeReadText(full, 2 * 1024 * 1024)
          if (!raw) continue
          try {
            const obj = JSON.parse(raw) as Record<string, unknown>
            if (!Array.isArray(obj.messages) || obj.messages.length === 0) continue
            const msgs = (obj.messages as Array<Record<string, unknown>>).filter(
              (m) => m && (m.role === "user" || m.role === "assistant")
            )
            if (msgs.length === 0) continue
            const jsonSid =
              typeof obj.id === "string" && obj.id.trim() ? obj.id.trim() : basename(full, ".json")
            if (!jsonSid || seenIds.has(jsonSid)) continue
            seenIds.add(jsonSid)
            const st = statSync(full)
            const firstUser = msgs.find(
              (m) => m.role === "user" && !isSystemPreambleText(extractTextFromContent(m.content).text)
            )
            const fallbackUser = firstUser || msgs.find((m) => m.role === "user")
            const rawJsonTitle = typeof obj.title === "string" ? obj.title.trim() : ""
            const cwd =
              typeof obj.cwd === "string" ? obj.cwd : typeof obj.projectPath === "string" ? obj.projectPath : ""
            out.push({
              externalKey: `zcode:${jsonSid}`,
              sourceApp: "zcode",
              sourceAppLabel: APP_LABELS.zcode,
              title:
                rawJsonTitle && !isGenericSessionTitle(rawJsonTitle)
                  ? rawJsonTitle
                  : makeTitleFromText(
                      extractTextFromContent(fallbackUser?.content).text,
                      rawJsonTitle || "ZCode Session"
                    ),
              projectName: cwd ? basename(cwd) : "",
              projectRootPath: cwd,
              model: isValidModelName(obj.model) ? obj.model.trim() : "",
              messageCount: msgs.length,
              createdAt: toIsoTimestamp(obj.createdAt, st.mtime.toISOString()),
              updatedAt: toIsoTimestamp(obj.updatedAt, st.mtime.toISOString()),
              filePath: full,
            })
          } catch {
            // skip non-session json
          }
        }
      }
    }
    walk(sessionsDir, 0)
  }

  return out
}

// ============================================================================
// Public Scan & Full Read API
// ============================================================================

export function scanAllInstalledAiApps(): {
  apps: DiscoveredAiAppSummary[]
  totalSessions: number
  totalProjects: number
} {
  const buckets: Array<{ id: ExternalAiAppId; sessions: DiscoveredExternalSession[] }> = [
    { id: "claude_code", sessions: scanClaudeCode() },
    { id: "codex", sessions: scanCodex() },
    { id: "antigravity", sessions: scanAntigravity() },
    { id: "gemini_cli", sessions: scanGeminiCli() },
    { id: "copilot_vscode", sessions: scanCopilotVsCode() },
    { id: "zcode", sessions: scanZCode() },
  ]

  const allProjects = new Set<string>()
  const apps: DiscoveredAiAppSummary[] = buckets.map(({ id, sessions }) => {
    // Strip fake/ephemeral AI-app workspaces (e.g. ~/.zcode/workspace/draft-*, default) so sessions
    // without a real user project are never grouped into bogus projects; preserve sourceWorkspaceDir
    // so any files inside those folders get copied into Lessgravity AppData on import.
    const normalized = sessions.map((s) => {
      if (s.projectRootPath && isEphemeralOrAppWorkspacePath(s.projectRootPath)) {
        return {
          ...s,
          sourceWorkspaceDir: s.projectRootPath,
          projectName: "",
          projectRootPath: "",
        }
      }
      return s
    })
    normalized.sort((a, b) => {
      const tsCmp = b.updatedAt.localeCompare(a.updatedAt)
      if (tsCmp !== 0) return tsCmp
      return b.messageCount - a.messageCount
    })

    // Universal deduplication: drop duplicate externalKey entries and near-simultaneous identical retries (within 30 min)
    const seenKeys = new Set<string>()
    const seenNearDups = new Map<string, number>()
    const deduped: DiscoveredExternalSession[] = []
    for (const s of normalized) {
      if (seenKeys.has(s.externalKey)) continue
      seenKeys.add(s.externalKey)
      const normTitle = s.title.toLowerCase().replace(/\s+/g, " ").trim()
      const normProj = (s.projectRootPath || "").trim().toLowerCase()
      const dupGroupKey = `${normTitle}\0${normProj}\0${s.messageCount}`
      const curMs = Date.parse(s.updatedAt)
      const prevMs = seenNearDups.get(dupGroupKey)
      if (
        prevMs !== undefined &&
        Number.isFinite(prevMs) &&
        Number.isFinite(curMs) &&
        Math.abs(prevMs - curMs) <= 30 * 60 * 1000
      ) {
        continue
      }
      if (Number.isFinite(curMs)) {
        seenNearDups.set(dupGroupKey, curMs)
      }
      deduped.push(s)
    }

    const projects = new Set<string>()
    for (const s of deduped) {
      if (s.projectRootPath) {
        projects.add(s.projectRootPath.toLowerCase())
        allProjects.add(s.projectRootPath.toLowerCase())
      }
    }
    return {
      id,
      label: APP_LABELS[id],
      detected: deduped.length > 0,
      sessionCount: deduped.length,
      projectCount: projects.size,
      sessions: deduped,
    }
  })

  return {
    apps,
    totalSessions: apps.reduce((sum, a) => sum + a.sessionCount, 0),
    totalProjects: allProjects.size,
  }
}

export function readExternalSessionsForImport(
  targets: Array<{
    externalKey: string
    sourceApp: ExternalAiAppId
    filePath: string
    projectRootPath?: string
    sourceWorkspaceDir?: string
  }>,
  userDataDir?: string
): ExternalSessionImportItem[] {
  const hasAntigravity = targets.some((t) => t.sourceApp === "antigravity")
  const agSummaryMap = hasAntigravity ? loadAntigravitySummaryMap() : null
  const out: ExternalSessionImportItem[] = []
  for (const t of targets) {
    if (!t.filePath) continue
    let parsed: {
      title: string
      projectRootPath: string
      model: string
      createdAt: string
      updatedAt: string
      messages: ImportedMessagePayload[]
    } | null = null

    if (t.filePath.includes("#zcode_db:")) {
      const [dbPath, sid] = t.filePath.split("#zcode_db:")
      if (dbPath && sid && existsSync(dbPath)) {
        parsed = readZCodeDbSession(dbPath, sid)
      }
    } else if (t.filePath.includes("#copilot_db:")) {
      const [dbPath, sid] = t.filePath.split("#copilot_db:")
      if (dbPath && sid && existsSync(dbPath)) {
        parsed = readCopilotDbSession(dbPath, sid)
      }
    } else {
      if (!existsSync(t.filePath)) continue
      if (t.sourceApp === "claude_code") parsed = parseClaudeCodeFile(t.filePath)
      else if (t.sourceApp === "codex") parsed = parseCodexFile(t.filePath)
      else if (t.sourceApp === "antigravity") {
        parsed = parseAntigravityFile(t.filePath)
        if (parsed && agSummaryMap) {
          const convId = t.externalKey.replace(/^antigravity:/, "")
          const summary = agSummaryMap.get(convId)
          if (summary?.title) parsed.title = summary.title
          if (!parsed.projectRootPath && summary?.workspacePath) {
            parsed.projectRootPath = summary.workspacePath
          }
        }
      }
      else if (t.sourceApp === "gemini_cli") parsed = parseGeminiCliFile(t.filePath)
      else if (t.sourceApp === "copilot_vscode") {
        parsed = t.filePath.endsWith("events.jsonl")
          ? parseCopilotEventsFile(t.filePath)
          : parseCopilotChatFile(t.filePath, t.projectRootPath || "")
      } else if (t.sourceApp === "zcode") {
        const raw = safeReadText(t.filePath)
        if (raw) {
          try {
            const obj = JSON.parse(raw) as Record<string, unknown>
            const rawMsgs = Array.isArray(obj.messages) ? (obj.messages as Array<Record<string, unknown>>) : []
            const messages: ImportedMessagePayload[] = []
            for (const m of rawMsgs) {
              if (m.role !== "user" && m.role !== "assistant") continue
              const { text, thinking } = extractTextFromContent(m.content)
              if (text || thinking) messages.push({ role: m.role, content: text, ...(thinking ? { thinking } : {}) })
            }
            if (messages.length > 0) {
              const st = statSync(t.filePath)
              parsed = {
                title: typeof obj.title === "string" && obj.title.trim() ? obj.title : basename(t.filePath, ".json"),
                projectRootPath: String(obj.cwd || obj.projectPath || t.projectRootPath || ""),
                model: isValidModelName(obj.model) ? obj.model.trim() : "",
                createdAt: toIsoTimestamp(obj.createdAt, st.mtime.toISOString()),
                updatedAt: toIsoTimestamp(obj.updatedAt, st.mtime.toISOString()),
                messages,
              }
            }
          } catch {
            // ignore
          }
        }
      }
    }

    if (!parsed || parsed.messages.length === 0) continue
    const rawRoot = parsed.projectRootPath || t.projectRootPath || ""
    const isEphemeral = Boolean(rawRoot) && isEphemeralOrAppWorkspacePath(rawRoot)
    const realProjectRoot = isEphemeral ? "" : rawRoot
    const legacyWorkspaceDir = t.sourceWorkspaceDir || (isEphemeral ? rawRoot : "")
    const migrated =
      !realProjectRoot && legacyWorkspaceDir
        ? migrateEphemeralWorkspaceFiles(legacyWorkspaceDir, userDataDir, t.externalKey)
        : {}

    out.push({
      externalKey: t.externalKey,
      sourceApp: APP_LABELS[t.sourceApp] || t.sourceApp,
      title: parsed.title,
      projectName: realProjectRoot ? basename(realProjectRoot) : undefined,
      projectRootPath: realProjectRoot || undefined,
      ...(migrated.migratedAppDataDir ? { migratedAppDataDir: migrated.migratedAppDataDir } : {}),
      ...(migrated.importedFiles ? { importedFiles: migrated.importedFiles } : {}),
      model: parsed.model || undefined,
      createdAt: parsed.createdAt,
      updatedAt: parsed.updatedAt,
      messages: parsed.messages,
    })
  }
  return out
}

// ============================================================================
// Native Lessgravity Plugin Folder Reader
// ============================================================================

export function readPluginDirectoryFiles(dirPath: string): Record<string, string> {
  const files: Record<string, string> = {}
  const root = resolve(dirPath)
  if (!existsSync(root)) return files

  const MAX_PLUGIN_FILE_BYTES = 256 * 1024

  const walk = (cur: string, depth: number) => {
    if (depth > 4 || Object.keys(files).length >= 80) return
    let entries
    try {
      entries = readdirSync(cur, { withFileTypes: true })
    } catch {
      return
    }
    for (const e of entries) {
      if (e.name === "node_modules" || e.name === ".git" || e.name === "dist") continue
      const full = join(cur, e.name)
      const rel = relative(root, full).replace(/\\/g, "/")
      if (e.isDirectory()) {
        walk(full, depth + 1)
      } else if (e.isFile()) {
        if (/^(?:icon|logo)\.png$/i.test(rel)) {
          try {
            const st = statSync(full)
            if (st.isFile() && st.size <= MAX_PLUGIN_FILE_BYTES) {
              files[rel] = `data:image/png;base64,${readFileSync(full).toString("base64")}`
            }
          } catch {
            // ignore unreadable icon
          }
          continue
        }
        if (
          rel === "lessgravity-plugin.json" ||
          rel === "package.json" ||
          rel === ".mcp.json" ||
          rel === "hooks/hooks.json" ||
          rel === "AGENTS.md" ||
          /^readme\.md$/i.test(rel) ||
          /^(?:icon|logo)\.svg$/i.test(rel) ||
          /(^|\/)SKILL\.md$/i.test(rel) ||
          /^(?:commands|agents|rules)\/[^/]+\.md$/i.test(rel) ||
          /^(?:server|desktop|scripts|src|lib)\/(?:[^/]+\/){0,3}[^/]+\.(?:mjs|cjs|js|ts|json|sh|md)$/i.test(rel)
        ) {
          const text = safeReadText(full, MAX_PLUGIN_FILE_BYTES)
          if (text !== null) files[rel] = text
        }
      }
    }
  }
  walk(root, 0)
  return files
}
