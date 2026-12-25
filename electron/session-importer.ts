import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, statSync } from "node:fs"
import { createRequire } from "node:module"
import os from "node:os"
import { etr } from "./i18n"
import { basename, dirname, extname, join, relative, resolve } from "node:path"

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

const IMPORT_EFFORT_SUFFIX_RE = /[-_](minimal|low|medium|med|high|xhigh|max)$/i

function splitImportedModelEffort(
  rawModel: string | null | undefined,
  explicitEffort?: string | null
): { model: string; reasoningEffort?: string } {
  const cleaned = String(rawModel || "").trim()
  const cleanExplicit =
    typeof explicitEffort === "string" && explicitEffort.trim()
      ? explicitEffort.trim().toLowerCase()
      : undefined
  if (!cleaned || cleaned.toLowerCase() === "auto") {
    return { model: cleaned, ...(cleanExplicit ? { reasoningEffort: cleanExplicit } : {}) }
  }
  let base = cleaned
    .replace(/^(?:copilot|github-copilot|antigravity|google|vertex|anthropic|openai)[/:]/i, "")
    .trim()
  let effort = cleanExplicit
  const m = IMPORT_EFFORT_SUFFIX_RE.exec(base)
  if (m) {
    const tok = m[1].toLowerCase()
    const normalizedTok = tok === "med" ? "medium" : tok
    const stripped = base.slice(0, m.index).trim()
    if (stripped) {
      base = stripped
      if (!effort) effort = normalizedTok
    }
  } else if (/-thinking$/i.test(base)) {
    const stripped = base.replace(/-thinking$/i, "").trim()
    if (stripped) {
      base = stripped
      if (!effort) effort = "high"
    }
  }
  // Canonicalize dash version separators (e.g. claude-sonnet-5-5 -> claude-sonnet-5.5)
  base = base
    .toLowerCase()
    .replace(/-tiered$/, "")
    .replace(/(?<!\d{4}-)(?<!\d)(\d{1,2})-(\d{1,2})(?!-\d{2}\b)(?!\d)(?![bmkt](?:$|[-_:/\s]))/g, "$1.$2")
  return { model: base || cleaned, ...(effort ? { reasoningEffort: effort } : {}) }
}

/**
 * Drops stale/abandoned unfinished todo plans from historical completed sessions so imported
 * chats never display a stuck half-done checklist from an earlier turn.
 */
function finalizeImportedPlan(
  plan: ImportedSessionPlan | undefined,
  planMsgIndex: number,
  messages: ImportedMessagePayload[]
): ImportedSessionPlan | undefined {
  if (!plan || !Array.isArray(plan.steps) || plan.steps.length === 0) return undefined
  const allDone = plan.steps.every((s) => s.status === "done" || s.status === "skipped")
  if (allDone) return plan

  // 1. If a newer user turn happened AFTER this plan was last updated, the plan is obsolete.
  if (planMsgIndex >= 0) {
    const hasLaterUserTurn = messages.slice(planMsgIndex + 1).some((m) => m.role === "user")
    if (hasLaterUserTurn) return undefined
  } else {
    const planTs = Date.parse(plan.updatedAt || "")
    const lastUser = [...messages].reverse().find((m) => m.role === "user" && m.createdAt)
    const lastUserTs = lastUser?.createdAt ? Date.parse(lastUser.createdAt) : NaN
    if (Number.isFinite(planTs) && Number.isFinite(lastUserTs) && lastUserTs - planTs > 120_000) {
      return undefined
    }
  }

  // 2. If the historical session concluded cleanly with a final text reply (not mid-tool),
  // resolve leftover `in_progress` steps or drop abandoned mostly-pending checklists.
  const lastMsg = messages[messages.length - 1]
  const concludedCleanly =
    Boolean(lastMsg) &&
    lastMsg.role === "assistant" &&
    (!lastMsg.toolCalls || lastMsg.toolCalls.length === 0) &&
    Boolean(lastMsg.content && lastMsg.content.trim())

  if (concludedCleanly) {
    const hasPending = plan.steps.some((s) => s.status === "pending")
    if (!hasPending) {
      return {
        ...plan,
        steps: plan.steps.map((s) => (s.status === "in_progress" ? { ...s, status: "done" } : s)),
      }
    }
    return undefined
  }

  return plan
}

export type ExternalAiAppId =
  | "claude_code"
  | "codex"
  | "antigravity"
  | "gemini_cli"
  | "copilot_vscode"
  | "zcode"
  | "opencode"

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
  runtime?: string
  messageCount: number
  subagentCount?: number
  hasPlan?: boolean
  fileCount?: number
  createdAt: string
  updatedAt: string
  filePath: string
}

export interface ImportedToolCallPayload {
  id: string
  name: string
  arguments: string
}

export interface ImportedChatAttachment {
  id: string
  name: string
  mimeType: string
  size: number
  kind: "image" | "text" | "binary"
  dataUrl?: string
  textContent?: string
  savedPath?: string
}

export interface ImportedSessionPlanStep {
  id: string
  title: string
  status: "pending" | "in_progress" | "done" | "failed" | "skipped"
  detail?: string
}

export interface ImportedSessionPlan {
  title: string
  steps: ImportedSessionPlanStep[]
  updatedAt: string
}

export interface ImportedSubagentTranscriptEntry {
  index: number
  timestamp: string
  role: "user" | "assistant" | "tool" | "peer_message"
  content: string
  thinking?: string
  toolName?: string
  toolCalls?: Array<{ id: string; name: string; argumentsPreview: string }>
  fromId?: string
  fromName?: string
  fromRole?: string
  peerMessageId?: string
}

export interface ImportedSubagentRunPayload {
  subagentId?: string
  agentName?: string
  name?: string
  role?: string
  model?: string
  requestedModel?: string
  toolPreset?: string
  status?: "running" | "completed" | "error"
  step?: number
  maxSteps?: number
  task?: string
  summary?: string
  error?: string
  startedAt?: string
  finishedAt?: string
  transcript?: ImportedSubagentTranscriptEntry[]
}

export interface ImportedSubagentPeerMessage {
  id?: string
  sessionId?: string
  fromId?: string
  fromName?: string
  fromRole?: string
  to?: string
  message?: string
  timestamp?: string
  readBy?: string[]
}

export interface ImportedMessagePayload {
  role: "user" | "assistant" | "system" | "tool"
  content: string
  thinking?: string
  toolCalls?: ImportedToolCallPayload[] | null
  toolCallId?: string | null
  toolName?: string | null
  model?: string
  usage?: Record<string, unknown>
  attachments?: ImportedChatAttachment[]
  createdAt?: string
}

export interface ExternalSessionImportItem {
  externalKey: string
  sourceApp: string
  title: string
  projectName?: string
  projectRootPath?: string
  migratedAppDataDir?: string
  importedFiles?: Array<{ path: string; encoding?: "base64" | "utf8"; data: string }>
  importedTempFiles?: Array<{ path: string; encoding?: "base64" | "utf8"; data: string }>
  model?: string
  runtime?: string
  harnessSessionId?: string
  systemPrompt?: string
  gitRepoUrl?: string
  gitBranch?: string
  reasoningEffort?: string
  permissionMode?: "ask_always" | "ask_smart" | "full_access"
  plan?: ImportedSessionPlan | null
  subagents?: ImportedSubagentRunPayload[]
  subagentMessages?: ImportedSubagentPeerMessage[]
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
  opencode: "OpenCode",
}

interface ParsedSessionResult {
  title: string
  projectRootPath: string
  model: string
  runtime?: string
  harnessSessionId?: string
  systemPrompt?: string
  gitRepoUrl?: string
  gitBranch?: string
  reasoningEffort?: string
  permissionMode?: "ask_always" | "ask_smart" | "full_access"
  plan?: ImportedSessionPlan | null
  subagents?: ImportedSubagentRunPayload[]
  subagentMessages?: ImportedSubagentPeerMessage[]
  subagentCount?: number
  importedTempFiles?: Array<{ path: string; encoding?: "base64" | "utf8"; data: string }>
  fileCount?: number
  createdAt: string
  updatedAt: string
  messages: ImportedMessagePayload[]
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
  ".zcode",
  ".claude",
  ".codex",
  ".cursor",
  ".antigravity",
  ".gemini",
  ".opencode",
  ".video_agent",
  ".idea",
  ".vscode",
  ".lg_tmp",
  ".cache",
  ".npm",
  ".pnpm-store",
  ".yarn",
  "__MACOSX",
  "node_modules",
  ".venv",
  "venv",
  "__pycache__",
  "dist",
  "build",
  ".next",
  "target",
])

function isSharedDefaultWorkspacePath(rawPath: string): boolean {
  const norm = rawPath.replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase()
  return (
    /\/workspace\/default$/i.test(norm) ||
    /\/(?:\.zcode|\.antigravity|\.cursor|\.codex|\.claude)$/i.test(norm) ||
    /^(?:[a-z]:)?\/(?:users|home)\/[^/]+$/i.test(norm) ||
    /^\/(?:private\/)?(?:tmp|var\/tmp)$/i.test(norm)
  )
}

function buildSessionReferencedTextBlob(messages: ImportedMessagePayload[] | undefined): string {
  if (!Array.isArray(messages) || messages.length === 0) return ""
  const chunks: string[] = []
  let total = 0
  for (const m of messages) {
    if (total > 400_000) break
    if (typeof m.content === "string" && m.content) {
      const s = m.content.slice(0, 8_000)
      chunks.push(s)
      total += s.length
    }
    if (Array.isArray(m.toolCalls)) {
      for (const tc of m.toolCalls) {
        if (typeof tc.arguments === "string" && tc.arguments) {
          const s = tc.arguments.slice(0, 4_000)
          chunks.push(s)
          total += s.length
        }
      }
    }
  }
  return chunks.join("\n").toLowerCase()
}

/**
 * Counts how many top-level sessions inside an OpenCode/ZCode SQLite DB share the exact same
 * `directory`. When >1 sessions share an ephemeral draft folder (e.g. `~/.zcode/workspace/draft-*`),
 * copying every file blindly would leak files from unrelated sessions into this session!
 */
function countOpenCodeDbSessionsForDirectory(dbPath: string, dirPath: string): number {
  if (!dbPath || !dirPath || !existsSync(dbPath)) return 1
  const db = openReadOnlySqlite(dbPath)
  if (!db) return 1
  try {
    const row = db
      .prepare(
        `SELECT COUNT(*) as cnt FROM session
         WHERE directory = ?
           AND (parent_id IS NULL OR parent_id = '')
           AND (time_deleted IS NULL OR time_deleted = 0)`
      )
      .get(dirPath) as { cnt?: number } | undefined
    return Math.max(1, Number(row?.cnt || 1))
  } catch {
    return 1
  } finally {
    db.close()
  }
}

/**
 * Copies files from a legacy ephemeral AI-app workspace folder (e.g. `~/.zcode/workspace/draft-...`)
 * into Lessgravity's own AppData (`<userDataDir>/session-workspaces/<safeKey>`) and collects a bounded
 * payload of files so they can also be migrated into the server session's sandbox.
 *
 * Isolation rules:
 * - Never copies hidden AI-app/IDE directories (`.zcode`, `.video_agent`, `.idea`, `.claude`, etc.)
 *   so plans/state from OTHER sessions (e.g. `.zcode/plans/plan-sess_*.md`) never leak!
 * - If `.zcode/plans/plan-<sessionId>.md` exists for THIS exact session, imports it cleanly into `importedTempFiles`.
 * - For shared ephemeral folders (`workspace/default` or a `draft-*` shared by >1 sessions), copies ONLY
 *   files explicitly referenced in this session's messages/toolCalls so unrelated sessions' files never leak.
 */
function migrateEphemeralWorkspaceFiles(
  sourceDir: string,
  userDataDir: string | undefined,
  externalKey: string,
  opts?: {
    sessionId?: string
    messages?: ImportedMessagePayload[]
    isSharedWorkspace?: boolean
  }
): {
  migratedAppDataDir?: string
  importedFiles?: Array<{ path: string; encoding: "base64"; data: string }>
  importedTempFiles?: Array<{ path: string; encoding: "base64"; data: string }>
} {
  const srcRoot = resolve(sourceDir)
  if (!existsSync(srcRoot)) return {}
  let srcReal: string
  try {
    srcReal = realpathSync(srcRoot)
    if (!statSync(srcReal).isDirectory()) return {}
  } catch {
    return {}
  }

  const sharedMode = Boolean(opts?.isSharedWorkspace) || isSharedDefaultWorkspacePath(srcReal)
  const refBlob = sharedMode ? buildSessionReferencedTextBlob(opts?.messages) : ""

  // If ZCode created a plan strictly belonging to THIS session (`plan-<sid>.md`), put it in personal temp/artifacts
  const importedTempFiles: Array<{ path: string; encoding: "base64"; data: string }> = []
  const cleanSid = String(opts?.sessionId || "").trim()
  if (cleanSid) {
    const zcodePlanDir = join(srcReal, ".zcode", "plans")
    if (existsSync(zcodePlanDir)) {
      try {
        for (const ent of readdirSync(zcodePlanDir, { withFileTypes: true })) {
          if (!ent.isFile()) continue
          if (ent.name.includes(cleanSid) && ent.name.toLowerCase().endsWith(".md")) {
            const fullPlan = join(zcodePlanDir, ent.name)
            const st = statSync(fullPlan)
            if (st.size > 0 && st.size <= 512 * 1024) {
              importedTempFiles.push({
                path: `artifacts/${ent.name}`,
                encoding: "base64",
                data: readFileSync(fullPlan).toString("base64"),
              })
            }
          }
        }
      } catch {
        // ignore unreadable plans dir
      }
    }
  }

  // If this is a shared workspace and the session mentions no files at all, skip workspace dump completely
  if (sharedMode && !refBlob) {
    return importedTempFiles.length > 0 ? { importedTempFiles } : {}
  }

  const collected: Array<{ rel: string; full: string; size: number }> = []
  let totalBytes = 0
  const MAX_FILES = 120
  const MAX_FILE_BYTES = 3.5 * 1024 * 1024
  const MAX_TOTAL_BYTES = 24 * 1024 * 1024

  const isReferencedInSession = (relPath: string, fileName: string): boolean => {
    if (!sharedMode) return true
    const lowerRel = relPath.toLowerCase()
    if (refBlob.includes(lowerRel)) return true
    const lowerName = fileName.toLowerCase()
    // Avoid matching ultra-short/generic names like `a`, `work`, `main` unless full filename with extension is mentioned
    if (lowerName.length >= 5 && lowerName.includes(".") && refBlob.includes(lowerName)) {
      return true
    }
    return false
  }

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
      if (SKIP_MIGRATE_DIRS.has(e.name) || e.name === ".DS_Store" || e.name === "Thumbs.db") continue
      // Never copy hidden dot-directories (IDE/agent metadata) or stray temp files
      if (e.isDirectory() && e.name.startsWith(".")) continue
      if (/\.(?:swp|swo|tmp|bak)$/i.test(e.name)) continue
      const full = join(dir, e.name)
      try {
        if (e.isSymbolicLink()) continue
        if (e.isDirectory()) {
          walk(full, depth + 1)
        } else if (e.isFile()) {
          const st = statSync(full)
          // Skip 0-byte extensionless/emoji junk placeholders (e.g. `🔴`, `Using`)
          if (st.size === 0 && !extname(e.name)) continue
          if (st.size > MAX_FILE_BYTES || totalBytes + st.size > MAX_TOTAL_BYTES) continue
          const rel = relative(srcReal, full).replace(/\\/g, "/")
          if (!rel || rel.startsWith("..")) continue
          if (!isReferencedInSession(rel, e.name)) continue
          collected.push({ rel, full, size: st.size })
          totalBytes += st.size
        }
      } catch {
        // skip unreadable entry
      }
    }
  }
  walk(srcReal, 0)
  if (collected.length === 0) {
    return importedTempFiles.length > 0 ? { importedTempFiles } : {}
  }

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
    ...(importedTempFiles.length > 0 ? { importedTempFiles } : {}),
  }
}

function truncateToolOutput(raw: string, maxChars = 48_000): string {
  const s = String(raw || "")
  if (s.length <= maxChars) return s
  return `${s.slice(0, maxChars)}\n... [truncated ${s.length - maxChars} chars]`
}

function guessMimeFromExt(fileName: string): string {
  const lower = fileName.toLowerCase()
  if (lower.endsWith(".png")) return "image/png"
  if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg"
  if (lower.endsWith(".webp")) return "image/webp"
  if (lower.endsWith(".gif")) return "image/gif"
  if (lower.endsWith(".svg")) return "image/svg+xml"
  return "application/octet-stream"
}

function normalizePlanStepStatus(raw: unknown): ImportedSessionPlanStep["status"] {
  const s = String(raw || "").toLowerCase().trim()
  if (s === "done" || s === "completed" || s === "complete") return "done"
  if (s === "in_progress" || s === "in-progress" || s === "active" || s === "running") return "in_progress"
  if (s === "failed" || s === "error") return "failed"
  if (s === "skipped" || s === "cancelled" || s === "canceled") return "skipped"
  return "pending"
}

function parseMarkdownChecklistPlan(mdText: string, titleFallback: string, updatedAt: string): ImportedSessionPlan | undefined {
  const steps: ImportedSessionPlanStep[] = []
  for (const line of mdText.split(/\r?\n/)) {
    const m = /^\s*[-*]\s+\[([ xX/!-])\]\s+(.+)$/.exec(line)
    if (!m) continue
    const marker = m[1]
    const label = m[2].replace(/<!--[\s\S]*?-->/g, "").trim()
    if (!label) continue
    const status: ImportedSessionPlanStep["status"] =
      marker === "x" || marker === "X"
        ? "done"
        : marker === "/"
          ? "in_progress"
          : marker === "-"
            ? "skipped"
            : marker === "!"
              ? "failed"
              : "pending"
    steps.push({ id: `step_${steps.length + 1}`, title: label.slice(0, 240), status })
    if (steps.length >= 60) break
  }
  if (steps.length === 0) return undefined
  return { title: titleFallback || etr("План", "Plan"), steps, updatedAt }
}

function convertMessagesToSubagentTranscript(
  messages: ImportedMessagePayload[]
): ImportedSubagentTranscriptEntry[] {
  const entries: ImportedSubagentTranscriptEntry[] = []
  let idx = 0
  for (const m of messages) {
    const role = m.role === "assistant" ? "assistant" : m.role === "tool" ? "tool" : "user"
    entries.push({
      index: idx++,
      timestamp: m.createdAt || new Date().toISOString(),
      role,
      content: String(m.content || "").slice(0, role === "tool" ? 12_000 : 32_000),
      ...(m.thinking ? { thinking: m.thinking.slice(0, 12_000) } : {}),
      ...(m.toolName ? { toolName: m.toolName } : {}),
      ...(Array.isArray(m.toolCalls) && m.toolCalls.length > 0
        ? {
            toolCalls: m.toolCalls.slice(0, 20).map((tc) => ({
              id: tc.id,
              name: tc.name,
              argumentsPreview: String(tc.arguments || "").slice(0, 400),
            })),
          }
        : {}),
    })
    if (entries.length >= 1500) break
  }
  return entries
}

function collectBoundedDirFiles(
  rootDir: string,
  opts: {
    prefix?: string
    maxFiles?: number
    maxFileBytes?: number
    maxTotalBytes?: number
    skipNames?: Set<string>
    skipSuffixes?: string[]
    skipPatterns?: RegExp[]
    countOnly?: boolean
  } = {}
): { files: Array<{ path: string; encoding: "base64"; data: string }>; count: number } {
  const srcRoot = resolve(rootDir)
  if (!existsSync(srcRoot)) return { files: [], count: 0 }
  let srcReal = ""
  try {
    srcReal = realpathSync(srcRoot)
    if (!statSync(srcReal).isDirectory()) return { files: [], count: 0 }
  } catch {
    return { files: [], count: 0 }
  }
  const maxFiles = opts.maxFiles ?? 60
  const maxFileBytes = opts.maxFileBytes ?? 2 * 1024 * 1024
  const maxTotalBytes = opts.maxTotalBytes ?? 8 * 1024 * 1024
  const skipNames = opts.skipNames ?? SKIP_MIGRATE_DIRS
  const skipSuffixes = opts.skipSuffixes ?? []
  const skipPatterns = opts.skipPatterns ?? []
  const prefix = opts.prefix ? opts.prefix.replace(/^\/+|\/+$/g, "") : ""

  const picked: Array<{ rel: string; full: string }> = []
  let totalBytes = 0
  let count = 0

  const walk = (dir: string, depth: number) => {
    if (depth > 5 || count >= maxFiles) return
    let entries
    try {
      entries = readdirSync(dir, { withFileTypes: true })
    } catch {
      return
    }
    for (const e of entries) {
      if (count >= maxFiles) break
      if (skipNames.has(e.name) || e.name === ".DS_Store") continue
      const lowerName = e.name.toLowerCase()
      if (skipSuffixes.some((sfx) => lowerName.endsWith(sfx))) continue
      if (skipPatterns.some((re) => re.test(e.name))) continue
      const full = join(dir, e.name)
      try {
        if (e.isSymbolicLink()) continue
        if (e.isDirectory()) {
          walk(full, depth + 1)
        } else if (e.isFile()) {
          const st = statSync(full)
          if (st.size > maxFileBytes || totalBytes + st.size > maxTotalBytes) continue
          const rel = relative(srcReal, full).replace(/\\/g, "/")
          if (!rel || rel.startsWith("..")) continue
          count++
          totalBytes += st.size
          if (!opts.countOnly) {
            picked.push({ rel: prefix ? `${prefix}/${rel}` : rel, full })
          }
        }
      } catch {
        // skip
      }
    }
  }
  walk(srcReal, 0)
  if (opts.countOnly) return { files: [], count }

  const files: Array<{ path: string; encoding: "base64"; data: string }> = []
  for (const item of picked) {
    try {
      const buf = readFileSync(item.full)
      files.push({ path: item.rel, encoding: "base64", data: buf.toString("base64") })
    } catch {
      // skip
    }
  }
  return { files, count: files.length }
}

function stripUnsafeUtf8Chars(s: string): string {
  if (!s) return s
  let out = s.includes("\u0000") ? s.replace(/\u0000/g, "") : s
  if (/[\uD800-\uDFFF]/.test(out)) {
    let fixed = ""
    for (let i = 0; i < out.length; i++) {
      const code = out.charCodeAt(i)
      if (code >= 0xd800 && code <= 0xdbff) {
        const next = i + 1 < out.length ? out.charCodeAt(i + 1) : 0
        if (next >= 0xdc00 && next <= 0xdfff) {
          fixed += out[i] + out[i + 1]
          i++
        } else {
          fixed += "\uFFFD"
        }
      } else if (code >= 0xdc00 && code <= 0xdfff) {
        fixed += "\uFFFD"
      } else {
        fixed += out[i]
      }
    }
    out = fixed
  }
  return out
}

function sanitizeJsonStringsDeep<T>(value: T): T {
  if (typeof value === "string") return stripUnsafeUtf8Chars(value) as unknown as T
  if (Array.isArray(value)) return value.map((v) => sanitizeJsonStringsDeep(v)) as unknown as T
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = sanitizeJsonStringsDeep(v)
    }
    return out as T
  }
  return value
}

function safeReadText(filePath: string, maxBytes = 64 * 1024 * 1024): string | null {
  try {
    const st = statSync(filePath)
    if (!st.isFile() || st.size > maxBytes) return null
    return stripUnsafeUtf8Chars(readFileSync(filePath, "utf8"))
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
function mapClaudePermissionMode(raw: unknown): "ask_always" | "ask_smart" | "full_access" | undefined {
  const s = String(raw || "").trim()
  if (s === "bypassPermissions" || s === "dontAsk") return "full_access"
  if (s === "acceptEdits") return "ask_smart"
  if (s === "default" || s === "plan") return "ask_always"
  return undefined
}

function findClaudeSubagentFiles(projDir: string, sessionId: string): string[] {
  const files: string[] = []
  const seen = new Set<string>()
  const subDir = join(projDir, sessionId, "subagents")
  if (existsSync(subDir)) {
    try {
      for (const e of readdirSync(subDir, { withFileTypes: true })) {
        if (e.isFile() && e.name.endsWith(".jsonl")) {
          const full = join(subDir, e.name)
          if (!seen.has(full)) {
            seen.add(full)
            files.push(full)
          }
        }
      }
    } catch {
      // ignore
    }
  }
  try {
    for (const e of readdirSync(projDir, { withFileTypes: true })) {
      if (!e.isFile() || !e.name.startsWith("agent-") || !e.name.endsWith(".jsonl")) continue
      const full = join(projDir, e.name)
      if (seen.has(full)) continue
      const head = safeReadText(full, 8192)
      if (head && head.includes(`"${sessionId}"`)) {
        seen.add(full)
        files.push(full)
      }
    }
  } catch {
    // ignore
  }
  return files
}

function parseClaudeCodeFile(
  filePath: string,
  opts: { full?: boolean; parseAsSubagent?: boolean; sessionId?: string } = {}
): ParsedSessionResult | null {
  const fullMode = Boolean(opts.full)
  const raw = safeReadText(filePath, fullMode ? 256 * 1024 * 1024 : 32 * 1024 * 1024)
  if (!raw) return null
  const lines = raw.split(/\r?\n/).filter((l) => l.trim().startsWith("{"))
  const messages: ImportedMessagePayload[] = []
  let projectRootPath = ""
  let model = ""
  let title = ""
  let gitBranch = ""
  let permissionMode: "ask_always" | "ask_smart" | "full_access" | undefined
  let firstTs = ""
  let lastTs = ""
  let latestPlan: ImportedSessionPlan | undefined
  let latestPlanMsgIdx = -1
  const planTasksById = new Map<string, ImportedSessionPlanStep>()
  const toolNameById = new Map<string, string>()

  for (const line of lines) {
    let rec: Record<string, unknown>
    try {
      rec = JSON.parse(line) as Record<string, unknown>
    } catch {
      continue
    }
    if (!opts.parseAsSubagent && rec.isSidechain === true) continue
    if (!projectRootPath && typeof rec.cwd === "string" && rec.cwd.trim()) {
      projectRootPath = rec.cwd.trim()
    }
    if (!gitBranch && typeof rec.gitBranch === "string" && rec.gitBranch.trim() && rec.gitBranch !== "HEAD") {
      gitBranch = rec.gitBranch.trim()
    }
    if (!permissionMode && rec.permissionMode) {
      permissionMode = mapClaudePermissionMode(rec.permissionMode)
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

    const blocks = Array.isArray(msg.content) ? msg.content : null
    const textParts: string[] = []
    const thinkParts: string[] = []
    const toolCalls: ImportedToolCallPayload[] = []
    const toolResults: Array<{ toolCallId: string; toolName: string; content: string }> = []
    const attachments: ImportedChatAttachment[] = []

    if (typeof msg.content === "string") {
      textParts.push(msg.content)
    } else if (blocks) {
      for (const blk of blocks) {
        if (typeof blk === "string") {
          textParts.push(blk)
          continue
        }
        if (!blk || typeof blk !== "object") continue
        const b = blk as Record<string, unknown>
        const bType = String(b.type || "")
        if (bType === "thinking" && typeof b.thinking === "string") {
          thinkParts.push(b.thinking)
        } else if (bType === "tool_use") {
          const tcId = typeof b.id === "string" ? b.id : `cc_tc_${messages.length}_${toolCalls.length}`
          const tcName = typeof b.name === "string" ? b.name : "tool"
          const inputObj = b.input && typeof b.input === "object" ? (b.input as Record<string, unknown>) : {}
          toolNameById.set(tcId, tcName)
          toolCalls.push({ id: tcId, name: tcName, arguments: JSON.stringify(inputObj) })
          if (tcName === "TodoWrite" && Array.isArray(inputObj.todos)) {
            const steps: ImportedSessionPlanStep[] = inputObj.todos
              .filter((x): x is Record<string, unknown> => Boolean(x && typeof x === "object"))
              .slice(0, 60)
              .map((t, idx) => ({
                id: String(t.id || `todo_${idx + 1}`),
                title: String(t.content || t.activeForm || t.title || "").slice(0, 240),
                status: normalizePlanStepStatus(t.status),
              }))
              .filter((s) => s.title)
            if (steps.length > 0) {
              latestPlan = { title: title || etr("План задач", "Task Plan"), steps, updatedAt: ts || new Date().toISOString() }
              latestPlanMsgIdx = messages.length
            }
          } else if (tcName === "TaskCreate" && typeof inputObj.subject === "string") {
            const tid = `task_${planTasksById.size + 1}`
            planTasksById.set(tid, { id: tid, title: String(inputObj.subject).slice(0, 240), status: "pending" })
            latestPlan = { title: title || etr("План задач", "Task Plan"), steps: Array.from(planTasksById.values()), updatedAt: ts || new Date().toISOString() }
            latestPlanMsgIdx = messages.length
          } else if (tcName === "TaskUpdate" && inputObj.taskId !== undefined) {
            const tid = `task_${String(inputObj.taskId)}`
            const cur = planTasksById.get(tid)
            if (cur) {
              if (inputObj.status) cur.status = normalizePlanStepStatus(inputObj.status)
              if (typeof inputObj.subject === "string") cur.title = inputObj.subject.slice(0, 240)
              latestPlan = { title: title || etr("План задач", "Task Plan"), steps: Array.from(planTasksById.values()), updatedAt: ts || new Date().toISOString() }
              latestPlanMsgIdx = messages.length
            }
          }
        } else if (bType === "tool_result") {
          const tcId = typeof b.tool_use_id === "string" ? b.tool_use_id : ""
          const toolName = (tcId && toolNameById.get(tcId)) || "tool"
          let outText = ""
          if (typeof b.content === "string") outText = b.content
          else if (Array.isArray(b.content)) outText = extractTextFromContent(b.content).text
          else if (b.content != null) outText = JSON.stringify(b.content)
          toolResults.push({
            toolCallId: tcId,
            toolName,
            content: truncateToolOutput(b.is_error ? `[error] ${outText}` : outText, 48_000),
          })
        } else if (bType === "image" && fullMode && attachments.length < 6) {
          const src = b.source && typeof b.source === "object" ? (b.source as Record<string, unknown>) : null
          if (src?.type === "base64" && typeof src.data === "string" && src.data.length <= 4 * 1024 * 1024) {
            const mime = typeof src.media_type === "string" ? src.media_type : "image/png"
            attachments.push({
              id: `cc_img_${messages.length}_${attachments.length}`,
              name: `image_${attachments.length + 1}.${mime.split("/")[1] || "png"}`,
              mimeType: mime,
              size: Math.floor((src.data.length * 3) / 4),
              kind: "image",
              dataUrl: `data:${mime};base64,${src.data}`,
            })
          }
        } else if (typeof b.text === "string") {
          textParts.push(b.text)
        } else if (typeof b.value === "string") {
          textParts.push(b.value)
        } else if (bType === "input_text" || bType === "output_text") {
          if (typeof b.text === "string") textParts.push(b.text)
        }
      }
    }

    const text = textParts.join("\n").trim()
    const thinking = thinkParts.join("\n").trim()

    if (messages.length === 0 && roleRaw === "user" && text.startsWith("<prior_session_context>")) {
      return null
    }
    if (roleRaw === "user" && !title && text && !isSystemPreambleText(text)) {
      title = makeTitleFromText(text, "")
    }

    if (roleRaw === "user") {
      if (text || thinking || attachments.length > 0) {
        messages.push({
          role: "user",
          content: text,
          ...(thinking ? { thinking } : {}),
          ...(attachments.length > 0 ? { attachments } : {}),
          ...(ts ? { createdAt: ts } : {}),
        })
      }
      for (const tr of toolResults) {
        messages.push({
          role: "tool",
          content: tr.content,
          toolCallId: tr.toolCallId || undefined,
          toolName: tr.toolName,
          ...(ts ? { createdAt: ts } : {}),
        })
      }
    } else {
      let usage: Record<string, unknown> | undefined
      const u = msg.usage && typeof msg.usage === "object" ? (msg.usage as Record<string, unknown>) : null
      if (u) {
        const inBase = Number(u.input_tokens || 0)
        const cacheRead = Number(u.cache_read_input_tokens || 0)
        const cacheCreate = Number(u.cache_creation_input_tokens || 0)
        const outTok = Number(u.output_tokens || 0)
        const totalIn = inBase + cacheRead + cacheCreate
        if (totalIn > 0 || outTok > 0) {
          usage = {
            inputTokens: totalIn,
            cachedTokens: cacheRead,
            outputTokens: outTok,
            provider: "anthropic",
          }
        }
      }
      if (text || thinking || toolCalls.length > 0) {
        messages.push({
          role: "assistant",
          content: text,
          ...(thinking ? { thinking } : {}),
          ...(toolCalls.length > 0 ? { toolCalls } : {}),
          ...(isValidModelName(msg.model) ? { model: msg.model.trim() } : {}),
          ...(usage ? { usage } : {}),
          ...(ts ? { createdAt: ts } : {}),
        })
      }
    }
  }
  if (messages.length === 0) return null
  const st = statSync(filePath)
  const fallbackIso = st.mtime.toISOString()

  const sid = opts.sessionId || basename(filePath, ".jsonl")
  const projDir = dirname(filePath)
  const subagentFiles = !opts.parseAsSubagent ? findClaudeSubagentFiles(projDir, sid) : []
  let subagents: ImportedSubagentRunPayload[] | undefined
  if (fullMode && subagentFiles.length > 0) {
    subagents = []
    for (const sf of subagentFiles.slice(0, 60)) {
      const childParsed = parseClaudeCodeFile(sf, { full: true, parseAsSubagent: true })
      if (!childParsed || childParsed.messages.length === 0) continue
      const childId = basename(sf, ".jsonl")
      const firstUser = childParsed.messages.find((m) => m.role === "user")
      const lastAsst = [...childParsed.messages].reverse().find((m) => m.role === "assistant" && m.content)
      subagents.push({
        subagentId: childId,
        agentName: childId,
        role: "Claude Code Subagent",
        model: childParsed.model || model || "claude",
        toolPreset: "full",
        status: "completed",
        step: childParsed.messages.length,
        maxSteps: Math.max(childParsed.messages.length, 30),
        task: (firstUser?.content || childParsed.title || "Subagent task").slice(0, 1200),
        summary: lastAsst?.content?.slice(0, 2000),
        startedAt: childParsed.createdAt,
        finishedAt: childParsed.updatedAt,
        transcript: convertMessagesToSubagentTranscript(childParsed.messages),
      })
    }
    if (subagents.length === 0) subagents = undefined
  }

  const finalPlan = finalizeImportedPlan(latestPlan, latestPlanMsgIdx, messages)

  // Collect Claude Code session-local tool-results/artifacts folder (e.g. `<projDir>/<sid>/tool-results/` or `<sid>/artifacts/`) if present
  const claudeTempFiles: Array<{ path: string; encoding: "base64"; data: string }> = []
  let claudeFileCount = 0
  if (!opts.parseAsSubagent) {
    const sessAuxDir = join(projDir, sid)
    if (existsSync(sessAuxDir)) {
      const aux = collectBoundedDirFiles(sessAuxDir, {
        prefix: "artifacts",
        maxFiles: 60,
        maxFileBytes: 3.5 * 1024 * 1024,
        maxTotalBytes: 18 * 1024 * 1024,
        skipNames: new Set(["subagents", ".git", "node_modules", ".DS_Store"]),
        skipSuffixes: [".jsonl"],
        countOnly: !fullMode,
      })
      claudeFileCount += aux.count
      if (fullMode && aux.files.length > 0) claudeTempFiles.push(...aux.files)
    }
    const claudePlanPath = join(os.homedir(), ".claude", "plans", `${sid}.md`)
    if (existsSync(claudePlanPath)) {
      claudeFileCount++
      if (fullMode) {
        try {
          const buf = readFileSync(claudePlanPath)
          if (buf.byteLength > 0 && buf.byteLength <= 2 * 1024 * 1024) {
            claudeTempFiles.push({
              path: "artifacts/claude-plan.md",
              encoding: "base64",
              data: buf.toString("base64"),
            })
          }
        } catch {
          // ignore
        }
      }
    }
  }

  return {
    title: title || sid,
    projectRootPath,
    model,
    runtime: "claude-code",
    harnessSessionId: sid,
    ...(gitBranch ? { gitBranch } : {}),
    ...(permissionMode ? { permissionMode } : {}),
    ...(finalPlan ? { plan: finalPlan } : {}),
    ...(subagents ? { subagents } : {}),
    ...(subagentFiles.length > 0 ? { subagentCount: subagentFiles.length } : {}),
    ...(fullMode && claudeTempFiles.length > 0 ? { importedTempFiles: claudeTempFiles } : {}),
    ...(claudeFileCount > 0 ? { fileCount: claudeFileCount } : {}),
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
        const parsed = parseClaudeCodeFile(full, { full: false, sessionId: sid })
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
          runtime: parsed.runtime,
          messageCount: parsed.messages.length,
          ...(parsed.subagentCount ? { subagentCount: parsed.subagentCount } : {}),
          ...(parsed.fileCount ? { fileCount: parsed.fileCount } : {}),
          ...(parsed.plan ? { hasPlan: true } : {}),
          createdAt: parsed.createdAt,
          updatedAt: parsed.updatedAt,
          filePath: full,
        })
        if (out.length >= 500) return out
      }
    }
  } catch {
    // ignore permission errors
  }
  return out
}

// ============================================================================
// 2. OpenAI Codex CLI (~/.codex/sessions/**/*.jsonl + ~/.codex/state_5.sqlite)
// ============================================================================
interface CodexThreadMeta {
  id: string
  rolloutPath: string
  title: string
  cwd: string
  gitBranch: string
  gitOriginUrl: string
  attachedParentId: string
}

interface CodexStateIndex {
  byRollout: Map<string, CodexThreadMeta>
  byId: Map<string, CodexThreadMeta>
  childrenByParent: Map<string, string[]>
  childThreadIds: Set<string>
}

function loadCodexStateIndex(): CodexStateIndex | null {
  const dbPath = join(os.homedir(), ".codex", "state_5.sqlite")
  const db = openReadOnlySqlite(dbPath)
  if (!db) return null
  const byRollout = new Map<string, CodexThreadMeta>()
  const byId = new Map<string, CodexThreadMeta>()
  const childrenByParent = new Map<string, string[]>()
  const childThreadIds = new Set<string>()
  try {
    const rows = db
      .prepare("SELECT id, rollout_path, title, cwd, git_branch, git_origin_url, attached_thread_parent_id FROM threads")
      .all()
    for (const r of rows) {
      const id = String(r.id || "").trim()
      const rolloutPath = String(r.rollout_path || "").trim()
      if (!id) continue
      const meta: CodexThreadMeta = {
        id,
        rolloutPath,
        title: typeof r.title === "string" ? r.title.trim() : "",
        cwd: typeof r.cwd === "string" ? r.cwd.trim() : "",
        gitBranch: typeof r.git_branch === "string" ? r.git_branch.trim() : "",
        gitOriginUrl: typeof r.git_origin_url === "string" ? r.git_origin_url.trim() : "",
        attachedParentId:
          typeof r.attached_thread_parent_id === "string" ? r.attached_thread_parent_id.trim() : "",
      }
      byId.set(id, meta)
      if (rolloutPath) byRollout.set(rolloutPath, meta)
      if (meta.attachedParentId) {
        childThreadIds.add(id)
        const list = childrenByParent.get(meta.attachedParentId) || []
        if (!list.includes(id)) list.push(id)
        childrenByParent.set(meta.attachedParentId, list)
      }
    }
    try {
      const edges = db.prepare("SELECT parent_thread_id, child_thread_id FROM thread_spawn_edges").all()
      for (const e of edges) {
        const pid = String(e.parent_thread_id || "").trim()
        const cid = String(e.child_thread_id || "").trim()
        if (!pid || !cid) continue
        childThreadIds.add(cid)
        const list = childrenByParent.get(pid) || []
        if (!list.includes(cid)) list.push(cid)
        childrenByParent.set(pid, list)
      }
    } catch {
      // thread_spawn_edges optional
    }
  } catch {
    return null
  } finally {
    db.close()
  }
  return { byRollout, byId, childrenByParent, childThreadIds }
}

function parseCodexFile(
  filePath: string,
  opts: { full?: boolean; codexIndex?: CodexStateIndex | null } = {}
): ParsedSessionResult | null {
  const fullMode = Boolean(opts.full)
  const raw = safeReadText(filePath, fullMode ? 256 * 1024 * 1024 : 32 * 1024 * 1024)
  if (!raw) return null
  const lines = raw.split(/\r?\n/).filter((l) => l.trim().startsWith("{"))
  const messages: ImportedMessagePayload[] = []
  let projectRootPath = ""
  let model = ""
  let title = ""
  let harnessSessionId = ""
  let gitBranch = ""
  let gitRepoUrl = ""
  let reasoningEffort = ""
  let firstTs = ""
  let lastTs = ""
  let latestPlan: ImportedSessionPlan | undefined
  let latestPlanMsgIdx = -1

  let pendingThinking: string[] = []
  let pendingToolCalls: ImportedToolCallPayload[] = []
  const toolNameByCallId = new Map<string, string>()

  const flushPendingToolCallsAsAssistant = (ts: string) => {
    if (pendingToolCalls.length === 0) return
    const thinking = pendingThinking.join("\n\n").trim()
    pendingThinking = []
    messages.push({
      role: "assistant",
      content: "",
      ...(thinking ? { thinking } : {}),
      toolCalls: pendingToolCalls,
      ...(model ? { model } : {}),
      ...(ts ? { createdAt: ts } : {}),
    })
    pendingToolCalls = []
  }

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
      if (isValidModelName(payload.model)) model = payload.model.trim()
      const sid = typeof payload.session_id === "string" ? payload.session_id : typeof payload.id === "string" ? payload.id : ""
      if (sid && !harnessSessionId) harnessSessionId = sid
      const gitObj = payload.git && typeof payload.git === "object" ? (payload.git as Record<string, unknown>) : null
      if (gitObj) {
        if (typeof gitObj.branch === "string" && gitObj.branch) gitBranch = gitObj.branch
        if (typeof gitObj.repository_url === "string" && gitObj.repository_url) gitRepoUrl = gitObj.repository_url
      }
      continue
    }
    if (rec.type === "turn_context" && payload) {
      if (!projectRootPath && typeof payload.cwd === "string") projectRootPath = payload.cwd
      if (isValidModelName(payload.model)) model = payload.model.trim()
      if (!reasoningEffort && typeof payload.effort === "string") reasoningEffort = payload.effort
      continue
    }
    if (rec.type === "event_msg" && payload?.type === "thread_settings_applied") {
      const tsObj = payload.thread_settings && typeof payload.thread_settings === "object" ? (payload.thread_settings as Record<string, unknown>) : null
      if (tsObj && isValidModelName(tsObj.model)) model = tsObj.model.trim()
      if (!harnessSessionId && typeof payload.thread_id === "string") harnessSessionId = payload.thread_id
      continue
    }

    if (rec.type === "response_item" && payload) {
      const pType = String(payload.type || "")
      if (pType === "reasoning") {
        const sum = extractTextFromContent(payload.summary).text || extractTextFromContent(payload.content).text
        if (sum) pendingThinking.push(sum)
      } else if (pType === "function_call" || pType === "custom_tool_call") {
        const tcId = String(payload.call_id || payload.id || `cx_tc_${messages.length}_${pendingToolCalls.length}`)
        const tcName = String(payload.name || "tool")
        const rawArgs =
          typeof payload.arguments === "string"
            ? payload.arguments
            : payload.arguments != null
              ? JSON.stringify(payload.arguments)
              : typeof payload.input === "string"
                ? JSON.stringify({ input: payload.input })
                : "{}"
        toolNameByCallId.set(tcId, tcName)
        pendingToolCalls.push({ id: tcId, name: tcName, arguments: rawArgs })
        if (tcName === "update_plan") {
          try {
            const parsedArgs = JSON.parse(rawArgs) as Record<string, unknown>
            if (Array.isArray(parsedArgs.plan)) {
              const steps = parsedArgs.plan
                .filter((x): x is Record<string, unknown> => Boolean(x && typeof x === "object"))
                .slice(0, 60)
                .map((s, idx) => ({
                  id: `cx_plan_${idx + 1}`,
                  title: String(s.step || s.title || "").slice(0, 240),
                  status: normalizePlanStepStatus(s.status),
                }))
                .filter((s) => s.title)
              if (steps.length > 0) {
                latestPlan = { title: title || etr("План Codex", "Codex Plan"), steps, updatedAt: ts || new Date().toISOString() }
                latestPlanMsgIdx = messages.length
              }
            }
          } catch {
            // ignore
          }
        }
      } else if (pType === "function_call_output" || pType === "custom_tool_call_output") {
        flushPendingToolCallsAsAssistant(ts)
        const tcId = String(payload.call_id || "")
        const tcName = (tcId && toolNameByCallId.get(tcId)) || "tool"
        let outText = ""
        if (typeof payload.output === "string") outText = payload.output
        else if (Array.isArray(payload.output)) outText = extractTextFromContent(payload.output).text
        else if (payload.output != null) outText = JSON.stringify(payload.output)
        messages.push({
          role: "tool",
          content: truncateToolOutput(outText, 48_000),
          ...(tcId ? { toolCallId: tcId } : {}),
          toolName: tcName,
          ...(ts ? { createdAt: ts } : {}),
        })
      } else if (pType === "message") {
        const role = payload.role === "assistant" ? "assistant" : payload.role === "user" ? "user" : null
        if (!role) continue
        const { text, thinking } = extractTextFromContent(payload.content)
        if (!text && !thinking && (role !== "assistant" || pendingToolCalls.length === 0)) continue
        if (role === "user" && /^<environment_context>|^# AGENTS\.md instructions/i.test(text.trim())) continue
        if (role === "user") {
          flushPendingToolCallsAsAssistant(ts)
          if (!title && text) title = makeTitleFromText(text, "")
          messages.push({ role: "user", content: text, ...(thinking ? { thinking } : {}), ...(ts ? { createdAt: ts } : {}) })
        } else {
          // Flush any pending tool calls FIRST so assistant reply text is emitted as a clean text-only message!
          if (pendingToolCalls.length > 0) {
            flushPendingToolCallsAsAssistant(ts)
          }
          const allThink = [pendingThinking.join("\n\n").trim(), thinking].filter(Boolean).join("\n\n").trim()
          pendingThinking = []
          if (text || allThink) {
            messages.push({
              role: "assistant",
              content: text,
              ...(allThink ? { thinking: allThink } : {}),
              ...(model ? { model } : {}),
              ...(ts ? { createdAt: ts } : {}),
            })
          }
        }
      }
    } else if (rec.type === "event_msg" && payload) {
      if (payload.type === "user_message" && typeof payload.message === "string" && payload.message.trim()) {
        flushPendingToolCallsAsAssistant(ts)
        if (!title) title = makeTitleFromText(payload.message, "")
        const prev = messages[messages.length - 1]
        if (!prev || prev.role !== "user" || prev.content !== payload.message.trim()) {
          messages.push({ role: "user", content: payload.message.trim(), ...(ts ? { createdAt: ts } : {}) })
        }
      } else if (payload.type === "agent_message" && typeof payload.message === "string" && payload.message.trim()) {
        if (pendingToolCalls.length > 0) {
          flushPendingToolCallsAsAssistant(ts)
        }
        const allThink = pendingThinking.join("\n\n").trim()
        pendingThinking = []
        const prev = messages[messages.length - 1]
        if (!prev || prev.role !== "assistant" || prev.content !== payload.message.trim()) {
          messages.push({
            role: "assistant",
            content: payload.message.trim(),
            ...(allThink ? { thinking: allThink } : {}),
            ...(model ? { model } : {}),
            ...(ts ? { createdAt: ts } : {}),
          })
        }
      } else if (payload.type === "token_count" && payload.info && typeof payload.info === "object") {
        const lastUsage = (payload.info as Record<string, unknown>).last_token_usage as Record<string, unknown> | undefined
        if (lastUsage && typeof lastUsage === "object") {
          const inTok = Number(lastUsage.input_tokens || 0)
          const cacheTok = Math.min(inTok, Number(lastUsage.cached_input_tokens || 0))
          const outTok = Number(lastUsage.output_tokens || 0) + Number(lastUsage.reasoning_output_tokens || 0)
          if (inTok > 0 || outTok > 0) {
            for (let i = messages.length - 1; i >= 0; i--) {
              if (messages[i].role === "assistant" && !messages[i].usage) {
                messages[i].usage = {
                  inputTokens: inTok,
                  cachedTokens: cacheTok,
                  outputTokens: outTok,
                  provider: "openai",
                }
                break
              }
            }
          }
        }
      }
    }
  }
  flushPendingToolCallsAsAssistant(lastTs)
  if (messages.length === 0) return null

  const dbMeta = opts.codexIndex?.byRollout.get(filePath)
  const resolvedTid = harnessSessionId || dbMeta?.id || ""
  const resolvedTitle = dbMeta?.title || title || basename(filePath, ".jsonl")
  const resolvedRoot = projectRootPath || dbMeta?.cwd || ""

  const childIds = resolvedTid ? opts.codexIndex?.childrenByParent.get(resolvedTid) || [] : []
  let subagents: ImportedSubagentRunPayload[] | undefined
  if (fullMode && childIds.length > 0 && opts.codexIndex) {
    subagents = []
    for (const cid of childIds.slice(0, 60)) {
      const childMeta = opts.codexIndex.byId.get(cid)
      if (!childMeta?.rolloutPath || !existsSync(childMeta.rolloutPath)) continue
      const parsedChild = parseCodexFile(childMeta.rolloutPath, { full: true, codexIndex: null })
      if (!parsedChild || parsedChild.messages.length === 0) continue
      const firstUser = parsedChild.messages.find((m) => m.role === "user")
      const lastAsst = [...parsedChild.messages].reverse().find((m) => m.role === "assistant" && m.content)
      subagents.push({
        subagentId: cid,
        agentName: childMeta.title || `codex_${cid.slice(0, 8)}`,
        role: "Codex Subagent",
        model: parsedChild.model || model || "codex",
        toolPreset: "full",
        status: "completed",
        step: parsedChild.messages.length,
        maxSteps: Math.max(parsedChild.messages.length, 30),
        task: (firstUser?.content || childMeta.title || "Subagent task").slice(0, 1200),
        summary: lastAsst?.content?.slice(0, 2000),
        startedAt: parsedChild.createdAt,
        finishedAt: parsedChild.updatedAt,
        transcript: convertMessagesToSubagentTranscript(parsedChild.messages),
      })
    }
    if (subagents.length === 0) subagents = undefined
  }

  const finalPlan = finalizeImportedPlan(latestPlan, latestPlanMsgIdx, messages)
  const st = statSync(filePath)
  const fallbackIso = st.mtime.toISOString()
  return {
    title: resolvedTitle,
    projectRootPath: resolvedRoot,
    model,
    runtime: "codex",
    ...(resolvedTid ? { harnessSessionId: resolvedTid } : {}),
    ...(gitBranch || dbMeta?.gitBranch ? { gitBranch: gitBranch || dbMeta?.gitBranch } : {}),
    ...(gitRepoUrl || dbMeta?.gitOriginUrl ? { gitRepoUrl: gitRepoUrl || dbMeta?.gitOriginUrl } : {}),
    ...(reasoningEffort ? { reasoningEffort } : {}),
    ...(finalPlan ? { plan: finalPlan } : {}),
    ...(subagents ? { subagents } : {}),
    ...(childIds.length > 0 ? { subagentCount: childIds.length } : {}),
    createdAt: firstTs || fallbackIso,
    updatedAt: lastTs || fallbackIso,
    messages,
  }
}

function scanCodex(): DiscoveredExternalSession[] {
  const root = join(os.homedir(), ".codex", "sessions")
  if (!existsSync(root)) return []
  const codexIndex = loadCodexStateIndex()
  const out: DiscoveredExternalSession[] = []
  const walk = (dir: string, depth: number) => {
    if (depth > 5 || out.length >= 500) return
    let entries
    try {
      entries = readdirSync(dir, { withFileTypes: true })
    } catch {
      return
    }
    for (const e of entries) {
      if (out.length >= 500) return
      const full = join(dir, e.name)
      if (e.isDirectory()) walk(full, depth + 1)
      else if (e.isFile() && e.name.endsWith(".jsonl")) {
        const dbMeta = codexIndex?.byRollout.get(full)
        if (dbMeta && codexIndex?.childThreadIds.has(dbMeta.id)) continue
        const parsed = parseCodexFile(full, { full: false, codexIndex })
        if (!parsed) continue
        if (parsed.harnessSessionId && codexIndex?.childThreadIds.has(parsed.harnessSessionId)) continue
        out.push({
          externalKey: `codex:${relative(root, full).replace(/\\/g, "/")}`,
          sourceApp: "codex",
          sourceAppLabel: APP_LABELS.codex,
          title: parsed.title,
          projectName: parsed.projectRootPath ? basename(parsed.projectRootPath) : "",
          projectRootPath: parsed.projectRootPath,
          model: parsed.model,
          runtime: parsed.runtime,
          messageCount: parsed.messages.length,
          ...(parsed.subagentCount ? { subagentCount: parsed.subagentCount } : {}),
          ...(parsed.fileCount ? { fileCount: parsed.fileCount } : {}),
          ...(parsed.plan ? { hasPlan: true } : {}),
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

function decodeAntigravityToolArgs(rawArgs: unknown): Record<string, unknown> {
  if (!rawArgs || typeof rawArgs !== "object" || Array.isArray(rawArgs)) return {}
  const decoded: Record<string, unknown> = {}
  for (const [k, val] of Object.entries(rawArgs as Record<string, unknown>)) {
    if (typeof val === "string") {
      const trimmed = val.trim()
      if (
        (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
        (trimmed.startsWith("{") && trimmed.endsWith("}")) ||
        (trimmed.startsWith("[") && trimmed.endsWith("]")) ||
        trimmed === "true" ||
        trimmed === "false" ||
        trimmed === "null" ||
        /^-?\d+(?:\.\d+)?$/.test(trimmed)
      ) {
        try {
          decoded[k] = JSON.parse(trimmed)
          continue
        } catch {
          // keep original string
        }
      }
    }
    decoded[k] = val
  }
  return decoded
}

function stripAntigravityGenericHeader(rawContent: string): string {
  return String(rawContent || "")
    .replace(/^(?:\s*(?:Created At|Completed At):[^\r\n]*(?:\r?\n|$))+/i, "")
    .trim()
}

function collectAntigravityChildrenIds(
  parentConvId: string,
  summaryMap: Map<string, AntigravitySummaryMeta>
): string[] {
  const result: string[] = []
  const visited = new Set<string>([parentConvId])
  const queue = [parentConvId]
  while (queue.length > 0 && result.length < 100) {
    const cur = queue.shift()!
    for (const [cid, meta] of summaryMap.entries()) {
      if (visited.has(cid)) continue
      if (meta.parentConversationId === cur) {
        visited.add(cid)
        result.push(cid)
        queue.push(cid)
      }
    }
  }
  return result
}

function attachAntigravityUploadedImages(
  convDirPath: string,
  messages: ImportedMessagePayload[]
): Array<{ path: string; encoding: "base64"; data: string }> {
  const uploadedTempFiles: Array<{ path: string; encoding: "base64"; data: string }> = []
  const upDir = join(convDirPath, ".user_uploaded")
  if (!existsSync(upDir)) return uploadedTempFiles
  let entries
  try {
    entries = readdirSync(upDir, { withFileTypes: true })
  } catch {
    return uploadedTempFiles
  }
  const userIndices = messages
    .map((m, idx) => ({ idx, tsMs: m.createdAt ? Date.parse(m.createdAt) : NaN }))
    .filter((x) => messages[x.idx].role === "user")
  if (userIndices.length === 0) return uploadedTempFiles

  // Process chronologically so timestamps match user prompts predictably
  const sortedEntries: Array<{ name: string; full: string; size: number; mediaMs: number }> = []
  for (const e of entries) {
    if (!e.isFile() || e.name === ".DS_Store") continue
    const full = join(upDir, e.name)
    try {
      const st = statSync(full)
      const tsMatch = /^media_(\d{10,15})_/.exec(e.name)
      const mediaMs = tsMatch?.[1] ? Number(tsMatch[1]) : st.mtimeMs
      sortedEntries.push({ name: e.name, full, size: st.size, mediaMs })
    } catch {
      // ignore unreadable entry
    }
  }
  sortedEntries.sort((a, b) => a.mediaMs - b.mediaMs)

  let count = 0
  let totalBytes = 0
  const MAX_FILES = 80
  const MAX_FILE_BYTES = 3.5 * 1024 * 1024
  const MAX_TOTAL_BYTES = 24 * 1024 * 1024

  for (const item of sortedEntries) {
    if (count >= MAX_FILES || totalBytes >= MAX_TOTAL_BYTES) break
    if (item.size <= 0 || item.size > MAX_FILE_BYTES || totalBytes + item.size > MAX_TOTAL_BYTES) continue
    const isImage = /\.(?:png|jpe?g|webp|gif|avif|bmp)$/i.test(item.name)

    // Find the earliest user message posted shortly after (or nearest to) the upload timestamp.
    // If no timestamp falls within 30 minutes, fall back to the nearest user message by absolute diff
    // instead of dumping unrelated old uploads onto the final message.
    let bestMsgIdx = userIndices[userIndices.length - 1].idx
    let bestScore = Infinity
    let nearestMsgIdx = bestMsgIdx
    let nearestAbsDiff = Infinity
    for (const u of userIndices) {
      if (!Number.isFinite(u.tsMs)) continue
      const diff = u.tsMs - item.mediaMs
      const absDiff = Math.abs(diff)
      if (absDiff < nearestAbsDiff) {
        nearestAbsDiff = absDiff
        nearestMsgIdx = u.idx
      }
      if (diff >= -15_000 && diff <= 30 * 60_000) {
        const score = diff >= 0 ? diff : absDiff + 60_000
        if (score < bestScore) {
          bestScore = score
          bestMsgIdx = u.idx
        }
      }
    }
    if (!Number.isFinite(bestScore) && nearestAbsDiff < 24 * 60 * 60_000) {
      bestMsgIdx = nearestMsgIdx
    }

    try {
      const buf = readFileSync(item.full)
      const b64 = buf.toString("base64")
      const relTempPath = `attachments/${item.name}`
      uploadedTempFiles.push({
        path: relTempPath,
        encoding: "base64",
        data: b64,
      })
      const mime = guessMimeFromExt(item.name)
      const targetMsg = messages[bestMsgIdx]
      if (!targetMsg.attachments) targetMsg.attachments = []
      if (isImage && targetMsg.attachments.length < 10) {
        targetMsg.attachments.push({
          id: `ag_img_${count}_${item.name.slice(0, 24)}`,
          name: item.name,
          mimeType: mime,
          size: item.size,
          kind: "image",
          savedPath: `temp/${relTempPath}`,
          dataUrl: `data:${mime};base64,${b64}`,
        })
      } else if (!isImage && targetMsg.attachments.length < 10) {
        const isText = mime.startsWith("text/") || /\.(?:md|txt|json|csv|xml|ya?ml|ts|tsx|js|jsx|py|sh|sql|log)$/i.test(item.name)
        targetMsg.attachments.push({
          id: `ag_file_${count}_${item.name.slice(0, 24)}`,
          name: item.name,
          mimeType: mime,
          size: item.size,
          kind: isText ? "text" : "binary",
          savedPath: `temp/${relTempPath}`,
        })
      }
      count++
      totalBytes += item.size
    } catch {
      // skip unreadable upload
    }
  }
  return uploadedTempFiles
}

function parseAntigravityFile(
  filePath: string,
  opts: {
    full?: boolean
    parseAsSubagent?: boolean
    summaryMap?: Map<string, AntigravitySummaryMeta> | null
    visitedSubagents?: Set<string>
  } = {}
): ParsedSessionResult | null {
  const fullMode = Boolean(opts.full)
  let targetLogPath = filePath
  if (fullMode && basename(filePath) === "transcript.jsonl") {
    const fullSibling = join(dirname(filePath), "transcript_full.jsonl")
    if (existsSync(fullSibling)) targetLogPath = fullSibling
  }
  const raw = safeReadText(targetLogPath, fullMode ? 256 * 1024 * 1024 : 64 * 1024 * 1024)
  if (!raw) return null

  const convDirPath = resolve(dirname(filePath), "../..")
  const convId = basename(convDirPath)
  const lines = raw.split(/\r?\n/).filter((l) => l.trim().startsWith("{"))
  const messages: ImportedMessagePayload[] = []
  let title = ""
  let projectRootPath = ""
  let model = ""
  let firstTs = ""
  let lastTs = ""
  let hasExplicitUserInput = false
  let latestPlan: ImportedSessionPlan | undefined
  let latestPlanMsgIdx = -1
  let pendingToolCalls: Array<{ id: string; name: string; args?: Record<string, unknown> }> = []
  let pendingPostToolReply: { text: string; model?: string; ts?: string } | null = null
  const flushPendingPostToolReply = () => {
    if (!pendingPostToolReply) return
    const reply = pendingPostToolReply
    pendingPostToolReply = null
    if (reply.text.trim()) {
      messages.push({
        role: "assistant",
        content: reply.text.trim(),
        ...(reply.model ? { model: reply.model } : {}),
        ...(reply.ts ? { createdAt: reply.ts } : {}),
      })
    }
  }
  const invokeMetaByConvId = new Map<string, { role: string; model: string; prompt: string; timestamp: string }>()
  const subagentMessages: ImportedSubagentPeerMessage[] = []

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

    const stepIdx = typeof rec.step_index === "number" ? rec.step_index : messages.length
    const typeRaw = String(rec.type || "").toUpperCase()
    const sourceRaw = String(rec.source || "").toUpperCase()
    const roleRaw = String(rec.role || "").toLowerCase()

    // Harvest Active Workspaces from system/user context if missing
    if (!projectRootPath && typeof rec.content === "string") {
      const wsMatch = /Active Workspaces:\s*\n-\s*([^\n]+)/i.exec(rec.content)
      if (wsMatch?.[1]) projectRootPath = wsMatch[1].trim()
    }

    if (typeRaw === "USER_INPUT" || sourceRaw === "USER_EXPLICIT") {
      hasExplicitUserInput = true
    }

    if (typeRaw === "ERROR_MESSAGE") {
      const errText = typeof rec.error === "string" ? rec.error.trim() : ""
      if (errText && messages.length > 0) {
        messages.push({
          role: "tool",
          content: `[error] ${errText.slice(0, 12_000)}`,
          toolName: "system_error",
          ...(ts ? { createdAt: ts } : {}),
        })
      }
      continue
    }

    if (typeRaw === "GENERIC") {
      const paired = pendingToolCalls.shift()
      let content = stripAntigravityGenericHeader(
        typeof rec.content === "string" ? rec.content : extractTextFromContent(rec.content).text
      )
      if (fullMode && content) {
        const truncMatch = /\/\.system_generated\/steps\/(\d+)\/output\.txt/.exec(content)
        if (truncMatch?.[1]) {
          const stepOutFile = join(convDirPath, ".system_generated", "steps", truncMatch[1], "output.txt")
          const fullOut = safeReadText(stepOutFile, 2 * 1024 * 1024)
          if (fullOut) content = fullOut
        }
      }
      if (paired || content) {
        const toolName = paired?.name || "tool_output"
        if (toolName === "invoke_subagent") {
          const cidMatch = /"conversationId"\s*:\s*"([a-f0-9-]{8,})"/i.exec(content)
          if (cidMatch?.[1]) {
            const pArgs = paired?.args || {}
            const existing = invokeMetaByConvId.get(cidMatch[1])
            invokeMetaByConvId.set(cidMatch[1], {
              role:
                (typeof pArgs.Role === "string" && pArgs.Role.trim()) ||
                (typeof pArgs.TypeName === "string" && pArgs.TypeName.trim()) ||
                existing?.role ||
                "Subagent",
              model: (typeof pArgs.Model === "string" && pArgs.Model.trim()) || existing?.model || model,
              prompt: (typeof pArgs.Prompt === "string" && pArgs.Prompt.trim()) || existing?.prompt || "",
              timestamp: ts || existing?.timestamp || "",
            })
          }
        }
        messages.push({
          role: "tool",
          content: truncateToolOutput(content || "OK", 48_000),
          ...(paired?.id ? { toolCallId: paired.id } : {}),
          toolName,
          ...(ts ? { createdAt: ts } : {}),
        })
      }
      if (pendingToolCalls.length === 0) {
        flushPendingPostToolReply()
      }
      continue
    }

    const isUser = typeRaw === "USER_INPUT" || roleRaw === "user" || roleRaw === "human"
    const isAsst =
      typeRaw === "PLANNER_RESPONSE" || roleRaw === "assistant" || roleRaw === "model"
    if (!isUser && !isAsst) continue

    flushPendingPostToolReply()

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

    if (isUser) {
      pendingToolCalls = []
      if (text) {
        const urMatch = /<USER_REQUEST>\s*([\s\S]*?)\s*<\/USER_REQUEST>/i.exec(text)
        if (urMatch?.[1]) {
          text = urMatch[1].trim()
        } else if (text.startsWith("<CONTEXT_SUMMARY>")) {
          continue
        } else {
          text = text.replace(/<ADDITIONAL_METADATA>[\s\S]*?<\/ADDITIONAL_METADATA>/gi, "").trim()
        }
      }
      if (!text && !thinking) continue
      if (!title) title = makeTitleFromText(text, "")
      messages.push({
        role: "user",
        content: text,
        ...(thinking ? { thinking } : {}),
        ...(ts ? { createdAt: ts } : {}),
      })
      continue
    }

    // Assistant / PLANNER_RESPONSE
    const rawToolCalls = Array.isArray(rec.tool_calls) ? rec.tool_calls : []
    const toolCalls: ImportedToolCallPayload[] = []
    pendingToolCalls = []
    let askQuestionFallbackText = ""
    for (let i = 0; i < rawToolCalls.length; i++) {
      const tc = rawToolCalls[i]
      if (!tc || typeof tc !== "object") continue
      const tcObj = tc as Record<string, unknown>
      const tcName = String(tcObj.name || "tool")
      const decodedArgs = decodeAntigravityToolArgs(tcObj.args ?? tcObj.arguments)
      const tcId =
        typeof tcObj.id === "string" && tcObj.id.trim()
          ? tcObj.id.trim()
          : `ag_tc_${stepIdx}_${i}`
      toolCalls.push({ id: tcId, name: tcName, arguments: JSON.stringify(decodedArgs) })
      pendingToolCalls.push({ id: tcId, name: tcName, args: decodedArgs })

      if (tcName === "update_steps" && Array.isArray(decodedArgs.steps)) {
        const steps = decodedArgs.steps
          .filter((x): x is Record<string, unknown> => Boolean(x && typeof x === "object"))
          .slice(0, 60)
          .map((s, idx) => ({
            id: `ag_step_${idx + 1}`,
            title: String(s.title || "").slice(0, 240),
            status: normalizePlanStepStatus(s.status),
          }))
          .filter((s) => s.title)
        if (steps.length > 0) {
          latestPlan = { title: title || etr("План шагов", "Execution Plan"), steps, updatedAt: ts || new Date().toISOString() }
          latestPlanMsgIdx = messages.length
        }
      } else if (tcName === "ask_question" && Array.isArray(decodedArgs.questions) && !text) {
        const qs = decodedArgs.questions
          .filter((q): q is Record<string, unknown> => Boolean(q && typeof q === "object"))
          .map((q) => String(q.question || "").trim())
          .filter(Boolean)
        if (qs.length > 0) askQuestionFallbackText = qs.join("\n")
      } else if (tcName === "send_message" && typeof decodedArgs.Message === "string" && typeof decodedArgs.Recipient === "string") {
        subagentMessages.push({
          id: `ag_pm_${stepIdx}_${i}`,
          fromId: convId,
          fromName: "Coordinator",
          fromRole: "Coordinator",
          to: decodedArgs.Recipient,
          message: decodedArgs.Message.slice(0, 8000),
          timestamp: ts || new Date().toISOString(),
        })
      }
    }

    const inUncached = Number(rec.input_tokens || 0)
    const cacheRead = Number(rec.cache_read_tokens || 0)
    const outTok = Number(rec.output_tokens || 0)
    const usage =
      inUncached > 0 || cacheRead > 0 || outTok > 0
        ? {
            inputTokens: inUncached + cacheRead,
            cachedTokens: cacheRead,
            outputTokens: outTok,
            provider: "antigravity",
          }
        : undefined

    const effectiveText = text || askQuestionFallbackText
    if (!effectiveText && !thinking && toolCalls.length === 0) continue

    // When Antigravity emits visible prose alongside UI/meta tool calls (e.g. `update_steps`, `ask_question`,
    // `update_focus`), keep the tool step separate and emit the visible prose right AFTER the tool results
    // so the reply text is never swallowed inside collapsed steps!
    const hasUiMetaTool =
      toolCalls.length > 0 &&
      toolCalls.every((tc) =>
        tc.name === "update_steps" ||
        tc.name === "update_focus" ||
        tc.name === "ask_question" ||
        tc.name === "notify_user"
      )
    const recModel = isValidModelName(rec.model) ? rec.model.trim() : undefined

    if (hasUiMetaTool && effectiveText) {
      messages.push({
        role: "assistant",
        content: "",
        ...(thinking ? { thinking } : {}),
        toolCalls,
        ...(recModel ? { model: recModel } : {}),
        ...(usage ? { usage } : {}),
        ...(ts ? { createdAt: ts } : {}),
      })
      pendingPostToolReply = { text: effectiveText, model: recModel, ts: ts || undefined }
    } else {
      messages.push({
        role: "assistant",
        content: effectiveText,
        ...(thinking ? { thinking } : {}),
        ...(toolCalls.length > 0 ? { toolCalls } : {}),
        ...(recModel ? { model: recModel } : {}),
        ...(usage ? { usage } : {}),
        ...(ts ? { createdAt: ts } : {}),
      })
    }
  }
  flushPendingPostToolReply()

  if (messages.length === 0 || (!opts.parseAsSubagent && !hasExplicitUserInput)) return null

  if (!latestPlan) {
    const taskMd = safeReadText(join(convDirPath, "task.md"), 256 * 1024)
    if (taskMd) {
      latestPlan = parseMarkdownChecklistPlan(taskMd, title || etr("Задачи", "Tasks"), lastTs || new Date().toISOString())
      latestPlanMsgIdx = -1
    }
  }
  latestPlan = finalizeImportedPlan(latestPlan, latestPlanMsgIdx, messages)

  const uploadedTempFiles =
    fullMode && !opts.parseAsSubagent
      ? attachAntigravityUploadedImages(convDirPath, messages)
      : []

  // Child subagents
  const agBrainRoot = resolve(convDirPath, "..")
  const childIdSet = new Set<string>()
  if (opts.summaryMap) {
    for (const cid of collectAntigravityChildrenIds(convId, opts.summaryMap)) childIdSet.add(cid)
  }
  for (const cid of invokeMetaByConvId.keys()) childIdSet.add(cid)

  let subagents: ImportedSubagentRunPayload[] | undefined
  if (fullMode && !opts.parseAsSubagent && childIdSet.size > 0) {
    const visited = opts.visitedSubagents || new Set<string>([convId])
    subagents = []
    for (const cid of Array.from(childIdSet).slice(0, 120)) {
      if (visited.has(cid)) continue
      visited.add(cid)
      const childTranscript = join(agBrainRoot, cid, ".system_generated", "logs", "transcript.jsonl")
      if (!existsSync(childTranscript)) continue
      const parsedChild = parseAntigravityFile(childTranscript, {
        full: true,
        parseAsSubagent: true,
        summaryMap: opts.summaryMap,
        visitedSubagents: visited,
      })
      if (!parsedChild || parsedChild.messages.length === 0) continue
      const sMeta = opts.summaryMap?.get(cid)
      const invMeta = invokeMetaByConvId.get(cid)
      const firstUser = parsedChild.messages.find((m) => m.role === "user")
      const lastAsst = [...parsedChild.messages].reverse().find((m) => m.role === "assistant" && m.content)
      const roleLabel = invMeta?.role || sMeta?.agentName || "research"
      subagents.push({
        subagentId: cid,
        agentName: sMeta?.agentName || roleLabel,
        role: roleLabel,
        model: parsedChild.model || invMeta?.model || model || "antigravity",
        toolPreset: "full",
        status: "completed",
        step: parsedChild.messages.length,
        maxSteps: Math.max(parsedChild.messages.length, 40),
        task: (firstUser?.content || sMeta?.title || parsedChild.title || "Subagent task").slice(0, 1200),
        summary: lastAsst?.content?.slice(0, 2000),
        startedAt: parsedChild.createdAt,
        finishedAt: parsedChild.updatedAt,
        transcript: convertMessagesToSubagentTranscript(parsedChild.messages),
      })
    }
    if (subagents.length === 0) subagents = undefined
  }

  const artifactSkip = new Set([
    ".system_generated",
    ".user_uploaded",
    ".tempmediaStorage",
    ".cache",
    ".tmp",
    ".git",
    "node_modules",
    ".DS_Store",
  ])
  const artifactInfo =
    !opts.parseAsSubagent
      ? collectBoundedDirFiles(convDirPath, {
          prefix: "artifacts",
          maxFiles: 120,
          maxFileBytes: 3.5 * 1024 * 1024,
          maxTotalBytes: 24 * 1024 * 1024,
          skipNames: artifactSkip,
          skipSuffixes: [".pb", ".metadata.json"],
          skipPatterns: [/\.resolved(?:\.\d+)?$/i],
          countOnly: !fullMode,
        })
      : { files: [], count: 0 }

  // Count `.user_uploaded` files in scan mode too so file badge reflects both artifacts & uploaded files
  let uploadDirCount = uploadedTempFiles.length
  if (!fullMode && !opts.parseAsSubagent) {
    const upDir = join(convDirPath, ".user_uploaded")
    if (existsSync(upDir)) {
      try {
        uploadDirCount = readdirSync(upDir, { withFileTypes: true }).filter(
          (e) => e.isFile() && e.name !== ".DS_Store"
        ).length
      } catch {
        uploadDirCount = 0
      }
    }
  }
  const combinedTempFiles = [...artifactInfo.files, ...uploadedTempFiles]
  const totalFileCount = artifactInfo.count + uploadDirCount

  const st = statSync(targetLogPath)
  const fallbackIso = st.mtime.toISOString()
  return {
    title: title || "Antigravity Session",
    projectRootPath,
    model,
    harnessSessionId: convId,
    ...(latestPlan ? { plan: latestPlan } : {}),
    ...(subagents ? { subagents } : {}),
    ...(subagentMessages.length > 0 ? { subagentMessages } : {}),
    ...(childIdSet.size > 0 ? { subagentCount: childIdSet.size } : {}),
    ...(fullMode && combinedTempFiles.length > 0 ? { importedTempFiles: combinedTempFiles } : {}),
    ...(totalFileCount > 0 ? { fileCount: totalFileCount } : {}),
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
      const parsed = parseAntigravityFile(transcript, { full: false, summaryMap })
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
        ...(parsed.subagentCount ? { subagentCount: parsed.subagentCount } : {}),
        ...(parsed.plan ? { hasPlan: true } : {}),
        ...(parsed.fileCount ? { fileCount: parsed.fileCount } : {}),
        createdAt: parsed.createdAt,
        updatedAt: parsed.updatedAt,
        filePath: transcript,
      })
      if (out.length >= 500) break
    }
  } catch {
    // ignore
  }
  return out
}

// ============================================================================
// 4. Gemini CLI (~/.gemini/tmp/*/chats/session-*.json)
// ============================================================================
function parseGeminiCliFile(
  filePath: string,
  opts: { full?: boolean } = {}
): ParsedSessionResult | null {
  const fullMode = Boolean(opts.full)
  const raw = safeReadText(filePath, fullMode ? 128 * 1024 * 1024 : 24 * 1024 * 1024)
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
    if (isValidModelName(m.model)) model = m.model.trim()
    const ts = typeof m.timestamp === "string" ? m.timestamp : undefined
    const { text, thinking } = extractTextFromContent(m.content)
    const thoughtBlocks = Array.isArray(m.thoughts)
      ? m.thoughts
          .filter((x): x is Record<string, unknown> => Boolean(x && typeof x === "object"))
          .map((th) => {
            const subj = typeof th.subject === "string" ? th.subject.trim() : ""
            const desc = typeof th.description === "string" ? th.description.trim() : typeof th.text === "string" ? th.text.trim() : ""
            return [subj, desc].filter(Boolean).join(": ")
          })
          .filter(Boolean)
          .join("\n\n")
      : ""
    const combinedThinking = [thoughtBlocks, thinking].filter(Boolean).join("\n\n").trim()

    const rawCalls = Array.isArray(m.toolCalls) ? (m.toolCalls as Array<Record<string, unknown>>) : []
    const toolCalls: ImportedToolCallPayload[] = []
    const toolResultMsgs: ImportedMessagePayload[] = []
    for (let idx = 0; idx < rawCalls.length; idx++) {
      const tc = rawCalls[idx]
      const tcId = typeof tc.id === "string" && tc.id ? tc.id : `gm_tc_${messages.length}_${idx}`
      const tcName = typeof tc.name === "string" ? tc.name : "tool"
      const argsStr =
        typeof tc.args === "string"
          ? tc.args
          : JSON.stringify(tc.args && typeof tc.args === "object" ? tc.args : {})
      toolCalls.push({ id: tcId, name: tcName, arguments: argsStr })
      const disp =
        typeof tc.resultDisplay === "string"
          ? tc.resultDisplay
          : Array.isArray(tc.result)
            ? extractTextFromContent(tc.result).text || JSON.stringify(tc.result)
            : tc.result != null
              ? JSON.stringify(tc.result)
              : ""
      if (disp) {
        toolResultMsgs.push({
          role: "tool",
          content: truncateToolOutput(disp, 48_000),
          toolCallId: tcId,
          toolName: tcName,
          ...(ts ? { createdAt: ts } : {}),
        })
      }
    }

    let usage: Record<string, unknown> | undefined
    const tok = m.tokens && typeof m.tokens === "object" ? (m.tokens as Record<string, unknown>) : null
    if (role === "assistant" && tok) {
      const rawIn = Number(tok.input || 0)
      const cacheTok = Number(tok.cached || 0)
      const outTok = Number(tok.output || 0) + Number(tok.thoughts || 0)
      const inTok = rawIn >= cacheTok ? rawIn : rawIn + cacheTok
      if (inTok > 0 || outTok > 0) {
        usage = {
          inputTokens: inTok,
          cachedTokens: Math.min(inTok, cacheTok),
          outputTokens: outTok,
          provider: "gemini",
        }
      }
    }

    if (!text && !combinedThinking && toolCalls.length === 0) continue
    if (role === "user" && !title) title = makeTitleFromText(text, "")
    messages.push({
      role,
      content: text,
      ...(combinedThinking ? { thinking: combinedThinking } : {}),
      ...(toolCalls.length > 0 ? { toolCalls } : {}),
      ...(isValidModelName(m.model) ? { model: m.model.trim() } : {}),
      ...(usage ? { usage } : {}),
      ...(ts ? { createdAt: ts } : {}),
    })
    for (const tr of toolResultMsgs) messages.push(tr)
  }
  if (messages.length === 0) return null
  const st = statSync(filePath)
  const sid = typeof json.sessionId === "string" ? json.sessionId : basename(filePath, ".json")
  return {
    title: title || basename(filePath, ".json"),
    projectRootPath: typeof json.projectRoot === "string" ? json.projectRoot : "",
    model,
    runtime: "gemini-cli",
    harnessSessionId: sid,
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
        const parsed = parseGeminiCliFile(full, { full: false })
        if (!parsed) continue
        out.push({
          externalKey: `gemini_cli:${hashDir.name}:${f.name}`,
          sourceApp: "gemini_cli",
          sourceAppLabel: APP_LABELS.gemini_cli,
          title: parsed.title,
          projectName: parsed.projectRootPath ? basename(parsed.projectRootPath) : "",
          projectRootPath: parsed.projectRootPath,
          model: parsed.model,
          runtime: parsed.runtime,
          messageCount: parsed.messages.length,
          createdAt: parsed.createdAt,
          updatedAt: parsed.updatedAt,
          filePath: full,
        })
        if (out.length >= 500) return out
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

function parseCopilotChatFile(
  filePath: string,
  workspaceRoot: string,
  opts: { full?: boolean } = {}
): ParsedSessionResult | null {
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
    let usage: Record<string, unknown> | undefined
    const resObj = r.result && typeof r.result === "object" ? (r.result as Record<string, unknown>) : null
    const metaUsage = resObj?.usage && typeof resObj.usage === "object" ? (resObj.usage as Record<string, unknown>) : null
    if (metaUsage) {
      const inTok = Number(metaUsage.promptTokens || metaUsage.inputTokens || 0)
      const outTok = Number(metaUsage.completionTokens || metaUsage.outputTokens || 0)
      if (inTok > 0 || outTok > 0) usage = { inputTokens: inTok, outputTokens: outTok, provider: "copilot" }
    }

    // Emit response parts chronologically so final text after tool calls becomes a clean text-only assistant reply
    let curText: string[] = []
    let curThink: string[] = []
    let curToolCalls: ImportedToolCallPayload[] = []
    let curToolResults: ImportedMessagePayload[] = []
    const emittedForReq: ImportedMessagePayload[] = []

    const flushCurBatch = () => {
      const respText = curText.join("").trim()
      const thinking = curThink.join("\n\n").trim()
      if (!respText && !thinking && curToolCalls.length === 0) return
      const msg: ImportedMessagePayload = {
        role: "assistant",
        content: respText,
        ...(thinking ? { thinking } : {}),
        ...(curToolCalls.length > 0 ? { toolCalls: curToolCalls } : {}),
        ...(model ? { model } : {}),
        ...(ts ? { createdAt: ts } : {}),
      }
      emittedForReq.push(msg)
      for (const tr of curToolResults) emittedForReq.push(tr)
      curText = []
      curThink = []
      curToolCalls = []
      curToolResults = []
    }

    for (const part of respArr) {
      if (!part || typeof part !== "object") continue
      const pKind = String(part.kind || "")
      if (pKind === "thinking") {
        const val = typeof part.value === "string" ? part.value : ""
        if (val.trim()) curThink.push(val.trim())
        continue
      }
      if (pKind === "toolInvocationSerialized" || pKind === "prepareToolInvocation") {
        const toolName = String(part.toolName || part.toolId || "tool")
        const tcId = String(part.toolCallId || `cp_tc_${messages.length}_${emittedForReq.length}_${curToolCalls.length}`)
        const invMsg =
          part.invocationMessage && typeof part.invocationMessage === "object"
            ? String((part.invocationMessage as Record<string, unknown>).value || "")
            : typeof part.invocationMessage === "string"
              ? part.invocationMessage
              : ""
        const toolSpecificData =
          part.toolSpecificData && typeof part.toolSpecificData === "object"
            ? (part.toolSpecificData as Record<string, unknown>)
            : null
        const cmdVal =
          toolSpecificData && typeof toolSpecificData.commandLine === "object" && toolSpecificData.commandLine
            ? String((toolSpecificData.commandLine as Record<string, unknown>).original || "")
            : ""
        curToolCalls.push({
          id: tcId,
          name: toolName,
          arguments: JSON.stringify(cmdVal ? { command: cmdVal } : invMsg ? { description: invMsg } : {}),
        })
        if (opts.full && part.resultDetails && typeof part.resultDetails === "object") {
          const rd = part.resultDetails as Record<string, unknown>
          const outText =
            typeof rd.output === "string"
              ? rd.output
              : Array.isArray(rd.output)
                ? extractTextFromContent(rd.output).text
                : ""
          if (outText) {
            curToolResults.push({
              role: "tool",
              content: truncateToolOutput(outText, 48_000),
              toolCallId: tcId,
              toolName,
              ...(ts ? { createdAt: ts } : {}),
            })
          }
        }
        continue
      }
      const chunkStr =
        typeof part.value === "string"
          ? part.value
          : part.value && typeof part.value === "object" && typeof (part.value as { value?: unknown }).value === "string"
            ? String((part.value as { value: string }).value)
            : ""
      if (chunkStr) {
        if (curToolCalls.length > 0 && chunkStr.trim()) {
          flushCurBatch()
        }
        curText.push(chunkStr)
      }
    }
    flushCurBatch()
    if (usage) {
      for (let ei = emittedForReq.length - 1; ei >= 0; ei--) {
        if (emittedForReq[ei].role === "assistant") {
          emittedForReq[ei].usage = usage
          break
        }
      }
    }
    for (const em of emittedForReq) messages.push(em)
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
  sessionId: string,
  opts: { full?: boolean } = {}
): ParsedSessionResult | null {
  const fullMode = Boolean(opts.full)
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
    const usageByTurn = new Map<
      number,
      { model: string; inTok: number; outTok: number; cacheTok: number; durationMs: number }
    >()
    const subagentRunsByAgent = new Map<string, ImportedSubagentRunPayload>()
    try {
      const usageRows = db
        .prepare(
          "SELECT turn_index, agent_id, parent_tool_call_id, model, input_tokens, output_tokens, cache_read_tokens, duration_ms, created_at FROM assistant_usage_events WHERE session_id = ? ORDER BY id ASC"
        )
        .all(sessionId)
      for (const ur of usageRows) {
        if (isValidModelName(ur.model)) model = ur.model.trim()
        const parentTc = typeof ur.parent_tool_call_id === "string" ? ur.parent_tool_call_id.trim() : ""
        const agentId = typeof ur.agent_id === "string" ? ur.agent_id.trim() : ""
        if (parentTc || agentId) {
          const key = parentTc || agentId
          if (!subagentRunsByAgent.has(key)) {
            subagentRunsByAgent.set(key, {
              subagentId: key,
              agentName: agentId || `subagent_${key.slice(0, 8)}`,
              role: "Copilot Subagent",
              model: isValidModelName(ur.model) ? ur.model.trim() : model || "copilot",
              toolPreset: "full",
              status: "completed",
              step: 1,
              maxSteps: 10,
              task: "Subagent execution",
              startedAt: typeof ur.created_at === "string" ? ur.created_at : undefined,
              transcript: [],
            })
          }
          continue
        }
        const ti = Number(ur.turn_index ?? -1)
        if (ti < 0) continue
        const cur = usageByTurn.get(ti) || { model: "", inTok: 0, outTok: 0, cacheTok: 0, durationMs: 0 }
        if (isValidModelName(ur.model)) cur.model = ur.model.trim()
        const rawIn = Number(ur.input_tokens || 0)
        const cacheTok = Number(ur.cache_read_tokens || 0)
        cur.inTok += rawIn >= cacheTok ? rawIn : rawIn + cacheTok
        cur.cacheTok += cacheTok
        cur.outTok += Number(ur.output_tokens || 0)
        cur.durationMs += Number(ur.duration_ms || 0)
        usageByTurn.set(ti, cur)
      }
    } catch {
      // optional table
    }

    const eventsByTurn = new Map<number, Array<Record<string, unknown>>>()
    if (fullMode) {
      try {
        const trajRows = db
          .prepare(
            "SELECT tool_call_id, turn_index, event_type, command, output, exit_code, event_key, event_value, created_at FROM forge_trajectory_events WHERE session_id = ? ORDER BY id ASC"
          )
          .all(sessionId)
        for (const ev of trajRows) {
          const ti = Number(ev.turn_index ?? -1)
          const list = eventsByTurn.get(ti) || []
          list.push(ev)
          eventsByTurn.set(ti, list)
        }
      } catch {
        // optional table
      }
    }

    let plan: ImportedSessionPlan | undefined
    try {
      const cpRows = db
        .prepare(
          "SELECT checkpoint_number, title, work_done, next_steps, created_at FROM checkpoints WHERE session_id = ? ORDER BY checkpoint_number ASC"
        )
        .all(sessionId)
      if (cpRows.length > 0) {
        plan = {
          title: typeof sess.summary === "string" && sess.summary.trim() ? sess.summary.trim() : "Checkpoints",
          steps: cpRows.slice(0, 60).map((c, idx) => ({
            id: `cp_chk_${c.checkpoint_number ?? idx + 1}`,
            title: String(c.title || c.work_done || `Checkpoint #${idx + 1}`).slice(0, 240),
            status: "done",
          })),
          updatedAt: String(cpRows[cpRows.length - 1]?.created_at || new Date().toISOString()),
        }
      }
    } catch {
      // optional table
    }

    const stateDir = join(os.homedir(), ".copilot", "session-state", sessionId)
    if (!plan && existsSync(join(stateDir, "plan.md"))) {
      const planMd = safeReadText(join(stateDir, "plan.md"), 256 * 1024)
      if (planMd) plan = parseMarkdownChecklistPlan(planMd, "Copilot Plan", new Date().toISOString())
    }

    // If sibling events.jsonl exists, harvest richer turn details / subagents if needed
    const siblingEventsPath = join(stateDir, "events.jsonl")
    const parsedEvents = fullMode && existsSync(siblingEventsPath) ? parseCopilotEventsFile(siblingEventsPath, { full: true }) : null

    const messages: ImportedMessagePayload[] = []
    let firstUserText = ""
    for (const t of turns) {
      const ti = Number(t.turn_index ?? 0)
      const ts = typeof t.timestamp === "string" && t.timestamp ? t.timestamp : undefined
      const u = typeof t.user_message === "string" ? t.user_message.trim() : ""
      const a = typeof t.assistant_response === "string" ? t.assistant_response.trim() : ""
      if (u) {
        if (!firstUserText) firstUserText = u
        messages.push({ role: "user", content: u, ...(ts ? { createdAt: ts } : {}) })
      }
      const turnEvents = eventsByTurn.get(ti) || []
      const turnToolCalls: ImportedToolCallPayload[] = []
      const turnToolResults: ImportedMessagePayload[] = []
      for (let i = 0; i < turnEvents.length; i++) {
        const ev = turnEvents[i]
        const cmd = typeof ev.command === "string" ? ev.command.trim() : ""
        const outStr = typeof ev.output === "string" ? ev.output : typeof ev.event_value === "string" ? ev.event_value : ""
        const evName = cmd ? "Bash" : String(ev.event_key || ev.event_type || "tool")
        const tcId = String(ev.tool_call_id || `cp_traj_${ti}_${i}`)
        turnToolCalls.push({
          id: tcId,
          name: evName,
          arguments: JSON.stringify(cmd ? { command: cmd } : { detail: String(ev.event_type || "") }),
        })
        if (outStr || ev.exit_code !== null) {
          const exitStr = typeof ev.exit_code === "number" ? `Command exited with code ${ev.exit_code}\n` : ""
          turnToolResults.push({
            role: "tool",
            content: truncateToolOutput(`${exitStr}${outStr}`.trim() || "OK", 48_000),
            toolCallId: tcId,
            toolName: evName,
            ...(typeof ev.created_at === "string" ? { createdAt: ev.created_at } : ts ? { createdAt: ts } : {}),
          })
        }
      }
      const tUsage = usageByTurn.get(ti)
      const usageObj =
        tUsage && (tUsage.inTok > 0 || tUsage.outTok > 0)
          ? {
              inputTokens: tUsage.inTok,
              cachedTokens: Math.min(tUsage.inTok, tUsage.cacheTok),
              outputTokens: tUsage.outTok,
              ...(tUsage.durationMs > 0 ? { durationMs: tUsage.durationMs } : {}),
              provider: "copilot",
            }
          : undefined
      if (turnToolCalls.length > 0) {
        messages.push({
          role: "assistant",
          content: "",
          toolCalls: turnToolCalls,
          ...(tUsage?.model || model ? { model: tUsage?.model || model } : {}),
          ...(!a && usageObj ? { usage: usageObj } : {}),
          ...(ts ? { createdAt: ts } : {}),
        })
        for (const tr of turnToolResults) messages.push(tr)
      }
      if (a) {
        messages.push({
          role: "assistant",
          content: a,
          ...(tUsage?.model || model ? { model: tUsage?.model || model } : {}),
          ...(usageObj ? { usage: usageObj } : {}),
          ...(ts ? { createdAt: ts } : {}),
        })
      }
    }
    const finalMessages =
      parsedEvents && parsedEvents.messages.length > messages.length ? parsedEvents.messages : messages
    if (finalMessages.length === 0) return null

    const tempFiles =
      fullMode && existsSync(stateDir)
        ? collectBoundedDirFiles(stateDir, {
            prefix: "copilot-state",
            maxFiles: 40,
            maxFileBytes: 2 * 1024 * 1024,
            maxTotalBytes: 6 * 1024 * 1024,
            skipNames: new Set([".git", "node_modules", ".DS_Store", "rewind-snapshots"]),
            skipSuffixes: [".jsonl", ".yaml", ".lock"],
          })
        : { files: [], count: 0 }

    const mergedSubagents =
      parsedEvents?.subagents && parsedEvents.subagents.length > 0
        ? parsedEvents.subagents
        : subagentRunsByAgent.size > 0
          ? Array.from(subagentRunsByAgent.values())
          : undefined

    const fallbackIso = new Date().toISOString()
    const summary = typeof sess.summary === "string" ? sess.summary.trim() : ""
    return {
      title: summary ? makeTitleFromText(summary, "Copilot Session") : makeTitleFromText(firstUserText, "Copilot Session"),
      projectRootPath: typeof sess.cwd === "string" ? sess.cwd.trim() : "",
      model: model || parsedEvents?.model || "",
      ...(parsedEvents?.plan || plan ? { plan: parsedEvents?.plan || plan } : {}),
      ...(mergedSubagents ? { subagents: mergedSubagents, subagentCount: mergedSubagents.length } : {}),
      ...(tempFiles.files.length > 0 ? { importedTempFiles: tempFiles.files, fileCount: tempFiles.count } : {}),
      createdAt: toIsoTimestamp(sess.created_at, fallbackIso),
      updatedAt: toIsoTimestamp(sess.updated_at, fallbackIso),
      messages: finalMessages,
    }
  } catch {
    return null
  } finally {
    db.close()
  }
}

function parseCopilotEventsFile(
  filePath: string,
  opts: { full?: boolean } = {}
): ParsedSessionResult | null {
  const fullMode = Boolean(opts.full)
  const raw = safeReadText(filePath, fullMode ? 128 * 1024 * 1024 : 32 * 1024 * 1024)
  if (!raw) return null
  let projectRootPath = ""
  let title = ""
  let model = ""
  let gitBranch = ""
  let firstTs = ""
  let lastTs = ""

  const stateDir = resolve(filePath, "..")
  const wsYamlPath = join(stateDir, "workspace.yaml")
  const wsYaml = safeReadText(wsYamlPath, 32 * 1024)
  if (wsYaml) {
    const cwdMatch = /^cwd:\s*(.+)$/m.exec(wsYaml)
    if (cwdMatch?.[1]) projectRootPath = cwdMatch[1].trim().replace(/^['"]|['"]$/g, "")
    const nameMatch = /^name:\s*(.+)$/m.exec(wsYaml)
    if (nameMatch?.[1]) title = nameMatch[1].trim().replace(/^['"]|['"]$/g, "")
    const brMatch = /^branch:\s*(.+)$/m.exec(wsYaml)
    if (brMatch?.[1]) gitBranch = brMatch[1].trim().replace(/^['"]|['"]$/g, "")
  }

  let plan: ImportedSessionPlan | undefined
  if (existsSync(join(stateDir, "plan.md"))) {
    const planMd = safeReadText(join(stateDir, "plan.md"), 256 * 1024)
    if (planMd) plan = parseMarkdownChecklistPlan(planMd, title || "Copilot Plan", new Date().toISOString())
  }

  const messages: ImportedMessagePayload[] = []
  const subagentsMap = new Map<string, ImportedSubagentRunPayload>()
  const toolNameByCallId = new Map<string, string>()
  const activeToolCallsById = new Map<string, ImportedToolCallPayload>()
  let pendingToolCalls: ImportedToolCallPayload[] = []

  const flushPendingToolCalls = (ts: string) => {
    if (pendingToolCalls.length === 0) return
    messages.push({
      role: "assistant",
      content: "",
      toolCalls: pendingToolCalls,
      ...(model ? { model } : {}),
      ...(ts ? { createdAt: ts } : {}),
    })
    pendingToolCalls = []
  }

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
      if (!gitBranch && typeof ctx?.branch === "string") gitBranch = ctx.branch.trim()
    } else if (rec.type === "user.message") {
      flushPendingToolCalls(ts)
      const content = typeof d.content === "string" ? d.content.trim() : ""
      if (!content) continue
      if (!title) title = makeTitleFromText(content, "")
      messages.push({ role: "user", content, ...(ts ? { createdAt: ts } : {}) })
    } else if (rec.type === "tool.execution_start") {
      const tcId = String(d.toolCallId || `cp_ev_${messages.length}_${pendingToolCalls.length}`)
      const tcName = String(d.toolName || "tool")
      toolNameByCallId.set(tcId, tcName)
      if (!activeToolCallsById.has(tcId)) {
        const argsStr =
          typeof d.arguments === "string"
            ? d.arguments
            : JSON.stringify(d.arguments && typeof d.arguments === "object" ? d.arguments : {})
        const tc: ImportedToolCallPayload = { id: tcId, name: tcName, arguments: argsStr }
        activeToolCallsById.set(tcId, tc)
        pendingToolCalls.push(tc)
      }
    } else if (rec.type === "tool.execution_complete") {
      flushPendingToolCalls(ts)
      const tcId = String(d.toolCallId || "")
      const tcName = (tcId && toolNameByCallId.get(tcId)) || String(d.toolName || "tool")
      let outStr = ""
      if (typeof d.result === "string") outStr = d.result
      else if (d.result && typeof d.result === "object") {
        const resObj = d.result as Record<string, unknown>
        outStr = typeof resObj.content === "string" ? resObj.content : JSON.stringify(resObj)
      } else if (d.error) {
        outStr = `[error] ${typeof d.error === "string" ? d.error : JSON.stringify(d.error)}`
      }
      if (outStr || tcId) {
        messages.push({
          role: "tool",
          content: truncateToolOutput(outStr || "OK", 48_000),
          ...(tcId ? { toolCallId: tcId } : {}),
          toolName: tcName,
          ...(ts ? { createdAt: ts } : {}),
        })
      }
      // Copilot Agent often puts its final answer in `task_complete` summary with an empty assistant text block
      if (tcName === "task_complete" && outStr.trim()) {
        let turnHasAsstText = false
        for (let k = messages.length - 1; k >= 0; k--) {
          if (messages[k].role === "user") break
          if (messages[k].role === "assistant" && messages[k].content && messages[k].content.trim()) {
            turnHasAsstText = true
            break
          }
        }
        if (!turnHasAsstText) {
          messages.push({
            role: "assistant",
            content: outStr.trim(),
            ...(model ? { model } : {}),
            ...(ts ? { createdAt: ts } : {}),
          })
        }
      }
    } else if (rec.type === "assistant.message") {
      if (isValidModelName(d.model)) model = d.model.trim()
      const content = typeof d.content === "string" ? d.content.trim() : ""
      const thinking = typeof d.reasoningText === "string" ? d.reasoningText.trim() : ""
      const rawReqs = Array.isArray(d.toolRequests) ? (d.toolRequests as Array<Record<string, unknown>>) : []
      // Flush previously-started tool calls before a plain final text reply so text isn't glued onto tools
      if (rawReqs.length === 0 && pendingToolCalls.length > 0) {
        flushPendingToolCalls(ts)
      }
      const reqCalls: ImportedToolCallPayload[] = [...pendingToolCalls]
      pendingToolCalls = []
      for (let i = 0; i < rawReqs.length; i++) {
        const tr = rawReqs[i]
        const tcId = String(tr.toolCallId || tr.id || `cp_req_${messages.length}_${i}`)
        const tcName = String(tr.name || tr.toolName || "tool")
        toolNameByCallId.set(tcId, tcName)
        if (!activeToolCallsById.has(tcId)) {
          const tc: ImportedToolCallPayload = {
            id: tcId,
            name: tcName,
            arguments: typeof tr.arguments === "string" ? tr.arguments : JSON.stringify(tr.arguments ?? {}),
          }
          activeToolCallsById.set(tcId, tc)
          reqCalls.push(tc)
        }
      }
      if (!content && !thinking && reqCalls.length === 0) continue
      messages.push({
        role: "assistant",
        content,
        ...(thinking ? { thinking } : {}),
        ...(reqCalls.length > 0 ? { toolCalls: reqCalls } : {}),
        ...(isValidModelName(d.model) ? { model: d.model.trim() } : model ? { model } : {}),
        ...(ts ? { createdAt: ts } : {}),
      })
    } else if (rec.type === "assistant.usage") {
      const inTok = Number(d.inputTokens || 0)
      const cacheTok = Number(d.cacheReadTokens || 0)
      const outTok = Number(d.outputTokens || 0)
      const dur = Number(d.duration || d.durationMs || 0)
      if (inTok > 0 || outTok > 0) {
        for (let i = messages.length - 1; i >= 0; i--) {
          if (messages[i].role === "assistant" && !messages[i].usage) {
            messages[i].usage = {
              inputTokens: inTok >= cacheTok ? inTok : inTok + cacheTok,
              cachedTokens: cacheTok,
              outputTokens: outTok,
              ...(dur > 0 ? { durationMs: dur } : {}),
              provider: "copilot",
            }
            break
          }
        }
      }
    } else if (rec.type === "subagent.started") {
      const sid = String(d.toolCallId || d.agentName || `cp_sub_${subagentsMap.size}`)
      subagentsMap.set(sid, {
        subagentId: sid,
        agentName: String(d.agentDisplayName || d.agentName || "Copilot Subagent"),
        role: String(d.agentName || "Copilot Subagent"),
        model: model || "copilot",
        toolPreset: "full",
        status: "running",
        step: 1,
        maxSteps: 10,
        task: String(d.agentDescription || d.agentDisplayName || "Subagent task").slice(0, 1200),
        startedAt: ts || undefined,
        transcript: [],
      })
    } else if (rec.type === "subagent.completed" || rec.type === "subagent.failed") {
      const sid = String(d.toolCallId || d.agentName || "")
      const existing = sid ? subagentsMap.get(sid) : undefined
      if (existing) {
        existing.status = rec.type === "subagent.failed" ? "error" : "completed"
        existing.finishedAt = ts || undefined
      }
    }
  }
  flushPendingToolCalls(lastTs)
  if (messages.length === 0) return null
  plan = finalizeImportedPlan(plan, -1, messages)
  const st = statSync(filePath)
  const fallbackIso = st.mtime.toISOString()
  return {
    title: title || "GitHub Copilot Session",
    projectRootPath,
    model,
    ...(gitBranch ? { gitBranch } : {}),
    ...(plan ? { plan } : {}),
    ...(subagentsMap.size > 0 ? { subagents: Array.from(subagentsMap.values()), subagentCount: subagentsMap.size } : {}),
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
           LIMIT 500`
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
        const parsed = parseCopilotEventsFile(evFile, { full: false })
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
          ...(parsed.subagentCount ? { subagentCount: parsed.subagentCount } : {}),
          ...(parsed.fileCount ? { fileCount: parsed.fileCount } : {}),
          ...(parsed.plan ? { hasPlan: true } : {}),
          createdAt: parsed.createdAt,
          updatedAt: parsed.updatedAt,
          filePath: evFile,
        })
        if (out.length >= 500) return out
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
            const parsed = parseCopilotChatFile(full, workspaceRoot, { full: false })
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
            if (out.length >= 500) return out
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
          const parsed = parseCopilotChatFile(full, "", { full: false })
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
          if (out.length >= 500) return out
        }
      } catch {
        // ignore
      }
    }
  }
  return out
}

// ============================================================================
// 6 & 7. ZCode & OpenCode Shared SQLite Reader + JSON Storage Fallback
// ============================================================================
function extractZCodeModel(msgObj: Record<string, unknown>): string {
  if (isValidModelName(msgObj.modelId)) return msgObj.modelId.trim()
  if (isValidModelName(msgObj.modelID)) return msgObj.modelID.trim()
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

function readOpenCodeStyleDbSession(
  dbPath: string,
  sessionId: string,
  opts: { defaultTitle: string; runtime?: string; full?: boolean; includeChildren?: boolean }
): ParsedSessionResult | null {
  const fullMode = Boolean(opts.full)
  const db = openReadOnlySqlite(dbPath)
  if (!db) return null
  try {
    const sess = db.prepare("SELECT * FROM session WHERE id = ?").get(sessionId)
    if (!sess) return null

    let msgRows: Array<Record<string, unknown>> = []
    try {
      msgRows = db
        .prepare("SELECT id, time_created, data FROM message WHERE session_id = ? ORDER BY COALESCE(sequence, 0) ASC, time_created ASC")
        .all(sessionId)
    } catch {
      msgRows = db
        .prepare("SELECT id, time_created, data FROM message WHERE session_id = ? ORDER BY time_created ASC")
        .all(sessionId)
    }

    let partRows: Array<Record<string, unknown>> = []
    try {
      partRows = db
        .prepare("SELECT message_id, time_created, data FROM part WHERE session_id = ? ORDER BY COALESCE(sequence, 0) ASC, time_created ASC")
        .all(sessionId)
    } catch {
      partRows = db
        .prepare("SELECT message_id, time_created, data FROM part WHERE session_id = ? ORDER BY time_created ASC")
        .all(sessionId)
    }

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
      const createdAt = toIsoTimestamp(row.time_created, fallbackIso)
      const parts = partsByMsg.get(mid) || []
      const attachments: ImportedChatAttachment[] = []
      let stepInTok = 0
      let stepCacheTok = 0
      let stepOutTok = 0
      let stepCostUsd = 0

      // Emit parts in chronological order so reply `text` parts AFTER `tool` calls become a clean
      // trailing text-only assistant message instead of being swallowed inside `toolCalls`!
      const emittedForRow: ImportedMessagePayload[] = []
      let curText: string[] = []
      let curThink: string[] = []
      let curToolCalls: ImportedToolCallPayload[] = []
      let curToolResults: ImportedMessagePayload[] = []

      const flushOpenCodeBatch = () => {
        const content = curText.join("\n\n").trim()
        const thinking = curThink.join("\n\n").trim()
        if (!content && !thinking && curToolCalls.length === 0) return
        if (roleRaw === "user" && !firstUserText && content && !isSystemPreambleText(content)) {
          firstUserText = content
        }
        emittedForRow.push({
          role: roleRaw,
          content,
          ...(thinking ? { thinking } : {}),
          ...(curToolCalls.length > 0 ? { toolCalls: curToolCalls } : {}),
          ...(roleRaw === "assistant" && mModel ? { model: mModel } : {}),
          createdAt,
        })
        for (const tr of curToolResults) emittedForRow.push(tr)
        curText = []
        curThink = []
        curToolCalls = []
        curToolResults = []
      }

      for (let i = 0; i < parts.length; i++) {
        const p = parts[i]
        const pType = String(p.type || "")
        if (pType === "text" && typeof p.text === "string" && p.text.trim()) {
          if (roleRaw === "assistant" && curToolCalls.length > 0) {
            flushOpenCodeBatch()
          }
          curText.push(p.text.trim())
        } else if (pType === "reasoning" && typeof p.text === "string" && p.text.trim()) {
          if (roleRaw === "assistant" && curToolCalls.length > 0) {
            flushOpenCodeBatch()
          }
          curThink.push(p.text.trim())
        } else if (pType === "tool") {
          const tcId = String(p.callID || p.id || `zc_tc_${mid}_${i}`)
          const tcName = String(p.tool || "tool")
          const state = p.state && typeof p.state === "object" ? (p.state as Record<string, unknown>) : null
          const inputObj = state?.input && typeof state.input === "object" ? state.input : {}
          curToolCalls.push({ id: tcId, name: tcName, arguments: JSON.stringify(inputObj) })
          const rawOut =
            typeof state?.output === "string"
              ? state.output
              : typeof state?.error === "string"
                ? `[error] ${state.error}`
                : state?.status === "completed"
                  ? "OK"
                  : ""
          if (rawOut) {
            curToolResults.push({
              role: "tool",
              content: truncateToolOutput(rawOut, 48_000),
              toolCallId: tcId,
              toolName: tcName,
              createdAt,
            })
          }
        } else if (pType === "step-finish") {
          const tokens = p.tokens && typeof p.tokens === "object" ? (p.tokens as Record<string, unknown>) : null
          if (tokens) {
            const cache = tokens.cache && typeof tokens.cache === "object" ? (tokens.cache as Record<string, unknown>) : null
            const rawIn = Number(tokens.input || 0)
            const cRead = Number(cache?.read || 0)
            const cWrite = Number(cache?.write || 0)
            stepInTok += rawIn >= cRead ? rawIn + cWrite : rawIn + cRead + cWrite
            stepCacheTok += cRead
            stepOutTok += Number(tokens.output || 0) + Number(tokens.reasoning || 0)
          }
          if (typeof p.cost === "number" && p.cost > 0) stepCostUsd += p.cost
        } else if (pType === "file" && fullMode && attachments.length < 6) {
          const url = typeof p.url === "string" ? p.url : ""
          if (url.startsWith("data:image/") && url.length <= 4 * 1024 * 1024) {
            attachments.push({
              id: `zc_img_${mid}_${attachments.length}`,
              name: typeof p.filename === "string" ? p.filename : `image_${attachments.length + 1}.png`,
              mimeType: typeof p.mime === "string" ? p.mime : "image/png",
              size: url.length,
              kind: "image",
              dataUrl: url,
            })
          }
        }
      }

      if (emittedForRow.length === 0 && curText.length === 0 && typeof msgObj.content === "string" && msgObj.content.trim()) {
        curText.push(msgObj.content.trim())
      }
      flushOpenCodeBatch()

      if (emittedForRow.length === 0 && attachments.length > 0) {
        emittedForRow.push({
          role: roleRaw,
          content: "",
          attachments,
          ...(roleRaw === "assistant" && mModel ? { model: mModel } : {}),
          createdAt,
        })
      } else if (emittedForRow.length > 0 && attachments.length > 0) {
        emittedForRow[0].attachments = attachments
      }

      if (emittedForRow.length === 0) continue

      if (roleRaw === "assistant") {
        const timeObj = msgObj.time && typeof msgObj.time === "object" ? (msgObj.time as Record<string, unknown>) : null
        const durMs =
          timeObj && typeof timeObj.completed === "number" && typeof timeObj.created === "number"
            ? Math.max(0, timeObj.completed - timeObj.created)
            : 0
        if (stepInTok > 0 || stepOutTok > 0 || durMs > 0) {
          const usage = {
            inputTokens: stepInTok,
            cachedTokens: Math.min(stepInTok, stepCacheTok),
            outputTokens: stepOutTok,
            ...(stepCostUsd > 0 ? { costUsd: stepCostUsd } : {}),
            ...(durMs > 0 ? { durationMs: durMs } : {}),
          }
          for (let ei = emittedForRow.length - 1; ei >= 0; ei--) {
            if (emittedForRow[ei].role === "assistant") {
              emittedForRow[ei].usage = usage
              break
            }
          }
        }
      }

      for (const em of emittedForRow) messages.push(em)
    }

    if (messages.length === 0) return null

    let plan: ImportedSessionPlan | undefined
    try {
      const todoRows = db
        .prepare("SELECT content, status, time_updated FROM todo WHERE session_id = ? ORDER BY position ASC")
        .all(sessionId)
      if (todoRows.length > 0) {
        const steps = todoRows
          .slice(0, 60)
          .map((t, idx) => ({
            id: `zc_todo_${idx + 1}`,
            title: String(t.content || "").slice(0, 240),
            status: normalizePlanStepStatus(t.status),
          }))
          .filter((s) => s.title)
        if (steps.length > 0) {
          plan = finalizeImportedPlan(
            {
              title: etr("Список задач", "Task List"),
              steps,
              updatedAt: toIsoTimestamp(todoRows[todoRows.length - 1]?.time_updated, fallbackIso),
            },
            -1,
            messages
          )
        }
      }
    } catch {
      // todo table optional
    }

    let childRows: Array<Record<string, unknown>> = []
    try {
      childRows = db
        .prepare(
          "SELECT id, title, time_created, time_updated FROM session WHERE parent_id = ? AND (time_deleted IS NULL OR time_deleted = 0) ORDER BY time_created ASC"
        )
        .all(sessionId)
    } catch {
      childRows = []
    }

    let subagents: ImportedSubagentRunPayload[] | undefined
    if (fullMode && opts.includeChildren && childRows.length > 0) {
      subagents = []
      for (const cr of childRows.slice(0, 60)) {
        const cid = String(cr.id || "")
        if (!cid) continue
        const childParsed = readOpenCodeStyleDbSession(dbPath, cid, {
          defaultTitle: String(cr.title || "Subagent"),
          runtime: opts.runtime,
          full: true,
          includeChildren: false,
        })
        if (!childParsed || childParsed.messages.length === 0) continue
        const firstUser = childParsed.messages.find((m) => m.role === "user")
        const lastAsst = [...childParsed.messages].reverse().find((m) => m.role === "assistant" && m.content)
        subagents.push({
          subagentId: cid,
          agentName: String(cr.title || `sub_${cid.slice(0, 8)}`),
          role: "Subagent",
          model: childParsed.model || model || "auto",
          toolPreset: "full",
          status: "completed",
          step: childParsed.messages.length,
          maxSteps: Math.max(childParsed.messages.length, 30),
          task: (firstUser?.content || childParsed.title || "Subagent task").slice(0, 1200),
          summary: lastAsst?.content?.slice(0, 2000),
          startedAt: childParsed.createdAt,
          finishedAt: childParsed.updatedAt,
          transcript: convertMessagesToSubagentTranscript(childParsed.messages),
        })
      }
      if (subagents.length === 0) subagents = undefined
    }

    const rawTitle = typeof sess.title === "string" ? sess.title.trim() : ""
    const effectiveTitle = rawTitle && !isGenericSessionTitle(rawTitle) ? rawTitle : ""
    const cwd =
      typeof sess.directory === "string" && sess.directory.trim()
        ? sess.directory.trim()
        : typeof sess.path === "string"
          ? sess.path.trim()
          : ""
    return {
      title: effectiveTitle || makeTitleFromText(firstUserText, rawTitle || opts.defaultTitle),
      projectRootPath: cwd,
      model,
      ...(opts.runtime ? { runtime: opts.runtime } : {}),
      harnessSessionId: sessionId,
      ...(plan ? { plan } : {}),
      ...(subagents ? { subagents } : {}),
      ...(childRows.length > 0 ? { subagentCount: childRows.length } : {}),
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

function scanOpenCodeStyleDb(
  dbPath: string,
  sourceApp: "zcode" | "opencode",
  hashTag: string,
  defaultTitle: string,
  runtime: string | undefined,
  seenIds: Set<string>,
  out: DiscoveredExternalSession[]
): void {
  const db = openReadOnlySqlite(dbPath)
  if (!db) return
  try {
    const sessions = db
      .prepare(
        `SELECT s.*,
                (SELECT count(*) FROM message m WHERE m.session_id = s.id) as msg_count,
                (SELECT count(*) FROM session c WHERE c.parent_id = s.id AND (c.time_deleted IS NULL OR c.time_deleted = 0)) as child_count
         FROM session s
         WHERE (s.parent_id IS NULL OR s.parent_id = '')
           AND (s.time_deleted IS NULL OR s.time_deleted = 0)
         ORDER BY s.time_updated DESC
         LIMIT 500`
      )
      .all()
    const fallbackIso = new Date().toISOString()

    for (const s of sessions) {
      if (out.length >= 500) break
      const sid = String(s.id || "")
      if (!sid || seenIds.has(sid)) continue
      const msgCount = Number(s.msg_count || 0)
      if (msgCount <= 0) continue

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
          let firstPart: Array<Record<string, unknown>> = []
          try {
            firstPart = db
              .prepare("SELECT data FROM part WHERE session_id = ? ORDER BY COALESCE(sequence, 0) ASC, time_created ASC LIMIT 12")
              .all(sid)
          } catch {
            firstPart = db
              .prepare("SELECT data FROM part WHERE session_id = ? ORDER BY time_created ASC LIMIT 12")
              .all(sid)
          }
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
      const childCount = Number(s.child_count || 0)
      seenIds.add(sid)
      out.push({
        externalKey: `${sourceApp}:${sid}`,
        sourceApp,
        sourceAppLabel: APP_LABELS[sourceApp],
        title: title || defaultTitle,
        projectName: cwd ? basename(cwd) : "",
        projectRootPath: cwd,
        model,
        ...(runtime ? { runtime } : {}),
        messageCount: msgCount,
        ...(childCount > 0 ? { subagentCount: childCount } : {}),
        createdAt: toIsoTimestamp(s.time_created, fallbackIso),
        updatedAt: toIsoTimestamp(s.time_updated, fallbackIso),
        filePath: `${dbPath}${hashTag}${sid}`,
      })
    }
  } catch {
    // ignore schema errors
  } finally {
    db.close()
  }
}

function readOpenCodeJsonSession(
  sessionJsonPath: string,
  opts: { full?: boolean } = {}
): ParsedSessionResult | null {
  const rawSess = safeReadText(sessionJsonPath, 2 * 1024 * 1024)
  if (!rawSess) return null
  let sess: Record<string, unknown>
  try {
    sess = JSON.parse(rawSess) as Record<string, unknown>
  } catch {
    return null
  }
  const sid = String(sess.id || basename(sessionJsonPath, ".json"))
  const storageRoot = resolve(dirname(sessionJsonPath), "../..")
  const msgDir = join(storageRoot, "message", sid)
  const messages: ImportedMessagePayload[] = []
  let model = ""
  let firstUserText = ""
  const fallbackIso = new Date().toISOString()

  if (existsSync(msgDir)) {
    const msgFiles = readdirSync(msgDir).filter((f) => f.endsWith(".json"))
    const msgObjs: Array<Record<string, unknown>> = []
    for (const mf of msgFiles) {
      const mRaw = safeReadText(join(msgDir, mf), 2 * 1024 * 1024)
      if (!mRaw) continue
      try {
        msgObjs.push(JSON.parse(mRaw) as Record<string, unknown>)
      } catch {
        // skip
      }
    }
    msgObjs.sort((a, b) => Number((a.time as Record<string, unknown>)?.created || 0) - Number((b.time as Record<string, unknown>)?.created || 0))
    for (const msgObj of msgObjs) {
      const role = msgObj.role === "assistant" ? "assistant" : msgObj.role === "user" ? "user" : null
      if (!role) continue
      const mModel = extractZCodeModel(msgObj)
      if (mModel) model = mModel
      const mid = String(msgObj.id || "")
      const createdAt = toIsoTimestamp((msgObj.time as Record<string, unknown>)?.created, fallbackIso)
      const partDir = join(storageRoot, "part", mid)
      let curText: string[] = []
      let curThink: string[] = []
      let curToolCalls: ImportedToolCallPayload[] = []
      let curToolResults: ImportedMessagePayload[] = []
      const flushJsonPartBatch = () => {
        const content = curText.join("\n\n").trim()
        const thinking = curThink.join("\n\n").trim()
        if (!content && !thinking && curToolCalls.length === 0) return
        if (role === "user" && !firstUserText && content) firstUserText = content
        messages.push({
          role,
          content,
          ...(thinking ? { thinking } : {}),
          ...(curToolCalls.length > 0 ? { toolCalls: curToolCalls } : {}),
          ...(role === "assistant" && mModel ? { model: mModel } : {}),
          createdAt,
        })
        for (const tr of curToolResults) messages.push(tr)
        curText = []
        curThink = []
        curToolCalls = []
        curToolResults = []
      }
      if (mid && existsSync(partDir)) {
        const pFiles = readdirSync(partDir).filter((f) => f.endsWith(".json")).sort()
        for (const pf of pFiles) {
          const pRaw = safeReadText(join(partDir, pf), 4 * 1024 * 1024)
          if (!pRaw) continue
          try {
            const p = JSON.parse(pRaw) as Record<string, unknown>
            if (p.type === "text" && typeof p.text === "string" && p.text.trim()) {
              if (role === "assistant" && curToolCalls.length > 0) flushJsonPartBatch()
              curText.push(p.text.trim())
            } else if (p.type === "reasoning" && typeof p.text === "string" && p.text.trim()) {
              if (role === "assistant" && curToolCalls.length > 0) flushJsonPartBatch()
              curThink.push(p.text.trim())
            } else if (p.type === "tool" && opts.full !== false) {
              const tcId = String(p.callID || p.id || `oc_tc_${mid}_${curToolCalls.length}`)
              const tcName = String(p.tool || "tool")
              const state = p.state && typeof p.state === "object" ? (p.state as Record<string, unknown>) : null
              curToolCalls.push({ id: tcId, name: tcName, arguments: JSON.stringify(state?.input ?? {}) })
              const outStr = typeof state?.output === "string" ? state.output : typeof state?.error === "string" ? `[error] ${state.error}` : ""
              if (outStr) {
                curToolResults.push({ role: "tool", content: truncateToolOutput(outStr, 48_000), toolCallId: tcId, toolName: tcName, createdAt })
              }
            }
          } catch {
            // skip
          }
        }
      }
      flushJsonPartBatch()
    }
  }
  if (messages.length === 0) return null
  const cwd = typeof sess.directory === "string" ? sess.directory.trim() : ""
  const rawTitle = typeof sess.title === "string" ? sess.title.trim() : ""
  return {
    title: rawTitle && !isGenericSessionTitle(rawTitle) ? rawTitle : makeTitleFromText(firstUserText, "OpenCode Session"),
    projectRootPath: cwd,
    model,
    runtime: "opencode",
    harnessSessionId: sid,
    createdAt: toIsoTimestamp((sess.time as Record<string, unknown>)?.created, fallbackIso),
    updatedAt: toIsoTimestamp((sess.time as Record<string, unknown>)?.updated, fallbackIso),
    messages,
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
  scanOpenCodeStyleDb(dbPath, "zcode", "#zcode_db:", "ZCode Session", undefined, seenIds, out)

  // 2. Fallback: standalone JSON session files in ~/.zcode/sessions (if any)
  const sessionsDir = join(root, "sessions")
  if (existsSync(sessionsDir) && out.length < 500) {
    const walk = (dir: string, depth: number) => {
      if (depth > 3 || out.length >= 500) return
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

function scanOpenCode(): DiscoveredExternalSession[] {
  const home = os.homedir()
  const out: DiscoveredExternalSession[] = []
  const seenIds = new Set<string>()
  const dbCandidates = [
    join(home, ".local", "share", "opencode", "opencode.db"),
    join(home, ".opencode", "opencode.db"),
    join(home, "Library", "Application Support", "opencode", "opencode.db"),
    ...(process.env.XDG_DATA_HOME ? [join(process.env.XDG_DATA_HOME, "opencode", "opencode.db")] : []),
  ]
  for (const dbPath of dbCandidates) {
    if (existsSync(dbPath)) {
      scanOpenCodeStyleDb(dbPath, "opencode", "#opencode_db:", "OpenCode Session", "opencode", seenIds, out)
    }
  }
  const storageSessDir = join(home, ".local", "share", "opencode", "storage", "session")
  if (existsSync(storageSessDir) && out.length < 500) {
    try {
      for (const projDir of readdirSync(storageSessDir, { withFileTypes: true })) {
        if (!projDir.isDirectory()) continue
        const pPath = join(storageSessDir, projDir.name)
        for (const f of readdirSync(pPath, { withFileTypes: true })) {
          if (!f.isFile() || !f.name.endsWith(".json")) continue
          const full = join(pPath, f.name)
          const parsed = readOpenCodeJsonSession(full, { full: false })
          if (!parsed) continue
          const sid = parsed.harnessSessionId || basename(f.name, ".json")
          if (seenIds.has(sid)) continue
          seenIds.add(sid)
          out.push({
            externalKey: `opencode:${sid}`,
            sourceApp: "opencode",
            sourceAppLabel: APP_LABELS.opencode,
            title: parsed.title,
            projectName: parsed.projectRootPath ? basename(parsed.projectRootPath) : "",
            projectRootPath: parsed.projectRootPath,
            model: parsed.model,
            runtime: "opencode",
            messageCount: parsed.messages.length,
            createdAt: parsed.createdAt,
            updatedAt: parsed.updatedAt,
            filePath: full,
          })
          if (out.length >= 500) return out
        }
      }
    } catch {
      // ignore
    }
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
    { id: "opencode", sessions: scanOpenCode() },
  ]

  const allProjects = new Set<string>()
  const apps: DiscoveredAiAppSummary[] = buckets.map(({ id, sessions }) => {
    // Strip fake/ephemeral AI-app workspaces (e.g. ~/.zcode/workspace/draft-*, default) so sessions
    // without a real user project are never grouped into bogus projects; preserve sourceWorkspaceDir
    // so any files inside those folders get copied into Lessgravity AppData on import.
    const normalized = sessions.map((s) => {
      const splitModel = s.model ? splitImportedModelEffort(s.model) : null
      const modelLabel = splitModel
        ? splitModel.reasoningEffort
          ? `${splitModel.model} (${splitModel.reasoningEffort})`
          : splitModel.model
        : s.model
      if (s.projectRootPath && isEphemeralOrAppWorkspacePath(s.projectRootPath)) {
        return {
          ...s,
          model: modelLabel,
          sourceWorkspaceDir: s.projectRootPath,
          projectName: "",
          projectRootPath: "",
        }
      }
      return { ...s, model: modelLabel }
    })
    normalized.sort((a, b) => {
      const tsCmp = b.updatedAt.localeCompare(a.updatedAt)
      if (tsCmp !== 0) return tsCmp
      return b.messageCount - a.messageCount
    })

    // Deduplicate only identical externalKey or identical source filePath; preserve distinct
    // sessions within the same sourceApp even if they share a short title within 30 minutes.
    const seenKeys = new Set<string>()
    const seenFilePaths = new Set<string>()
    const deduped: DiscoveredExternalSession[] = []
    for (const s of normalized) {
      if (seenKeys.has(s.externalKey)) continue
      if (s.filePath && seenFilePaths.has(s.filePath)) continue
      seenKeys.add(s.externalKey)
      if (s.filePath) seenFilePaths.add(s.filePath)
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
    full?: boolean
  }>,
  userDataDir?: string
): ExternalSessionImportItem[] {
  const hasAntigravity = targets.some((t) => t.sourceApp === "antigravity")
  const hasCodex = targets.some((t) => t.sourceApp === "codex")
  const agSummaryMap = hasAntigravity ? loadAntigravitySummaryMap() : null
  const codexIndex = hasCodex ? loadCodexStateIndex() : null
  const out: ExternalSessionImportItem[] = []
  for (const t of targets) {
    if (!t.filePath) continue
    const fullMode = t.full !== false
    let parsed: ParsedSessionResult | null = null

    if (t.filePath.includes("#zcode_db:")) {
      const [dbPath, sid] = t.filePath.split("#zcode_db:")
      if (dbPath && sid && existsSync(dbPath)) {
        parsed = readOpenCodeStyleDbSession(dbPath, sid, {
          defaultTitle: "ZCode Session",
          full: fullMode,
          includeChildren: true,
        })
      }
    } else if (t.filePath.includes("#opencode_db:")) {
      const [dbPath, sid] = t.filePath.split("#opencode_db:")
      if (dbPath && sid && existsSync(dbPath)) {
        parsed = readOpenCodeStyleDbSession(dbPath, sid, {
          defaultTitle: "OpenCode Session",
          runtime: "opencode",
          full: fullMode,
          includeChildren: true,
        })
      }
    } else if (t.filePath.includes("#copilot_db:")) {
      const [dbPath, sid] = t.filePath.split("#copilot_db:")
      if (dbPath && sid && existsSync(dbPath)) {
        parsed = readCopilotDbSession(dbPath, sid, { full: fullMode })
      }
    } else {
      if (!existsSync(t.filePath)) continue
      if (t.sourceApp === "claude_code") {
        parsed = parseClaudeCodeFile(t.filePath, { full: fullMode })
      } else if (t.sourceApp === "codex") {
        parsed = parseCodexFile(t.filePath, { full: fullMode, codexIndex })
      } else if (t.sourceApp === "antigravity") {
        parsed = parseAntigravityFile(t.filePath, { full: fullMode, summaryMap: agSummaryMap })
        if (parsed && agSummaryMap) {
          const convId = t.externalKey.replace(/^antigravity:/, "")
          const summary = agSummaryMap.get(convId)
          if (summary?.title) parsed.title = summary.title
          if (!parsed.projectRootPath && summary?.workspacePath) {
            parsed.projectRootPath = summary.workspacePath
          }
        }
      } else if (t.sourceApp === "gemini_cli") {
        parsed = parseGeminiCliFile(t.filePath, { full: fullMode })
      } else if (t.sourceApp === "copilot_vscode") {
        parsed = t.filePath.endsWith("events.jsonl")
          ? parseCopilotEventsFile(t.filePath, { full: fullMode })
          : parseCopilotChatFile(t.filePath, t.projectRootPath || "", { full: fullMode })
      } else if (t.sourceApp === "opencode") {
        parsed = readOpenCodeJsonSession(t.filePath, { full: fullMode })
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
    let sharedEphemeralCount = 1
    let sourceSessionId = parsed.harnessSessionId || ""
    if (!realProjectRoot && legacyWorkspaceDir) {
      if (t.filePath.includes("#zcode_db:")) {
        const [dbPath, sid] = t.filePath.split("#zcode_db:")
        if (sid) sourceSessionId = sid
        sharedEphemeralCount = countOpenCodeDbSessionsForDirectory(dbPath, legacyWorkspaceDir)
      } else if (t.filePath.includes("#opencode_db:")) {
        const [dbPath, sid] = t.filePath.split("#opencode_db:")
        if (sid) sourceSessionId = sid
        sharedEphemeralCount = countOpenCodeDbSessionsForDirectory(dbPath, legacyWorkspaceDir)
      }
    }
    const migrated =
      !realProjectRoot && legacyWorkspaceDir
        ? migrateEphemeralWorkspaceFiles(legacyWorkspaceDir, userDataDir, t.externalKey, {
            sessionId: sourceSessionId,
            messages: parsed.messages,
            isSharedWorkspace: sharedEphemeralCount > 1,
          })
        : {}
    const mergedImportedTempFiles = [
      ...(parsed.importedTempFiles || []),
      ...(migrated.importedTempFiles || []),
    ]

    const normSessModel = splitImportedModelEffort(parsed.model, parsed.reasoningEffort)
    const normalizedMessages = parsed.messages.map((m) => {
      if (!m.model) return m
      const nm = splitImportedModelEffort(m.model)
      return {
        ...m,
        model: nm.model,
        ...(nm.reasoningEffort
          ? {
              usage: {
                ...(m.usage || {}),
                ...(m.usage && "reasoningEffort" in m.usage ? {} : { reasoningEffort: nm.reasoningEffort }),
              },
            }
          : {}),
      }
    })

    out.push(
      sanitizeJsonStringsDeep({
        externalKey: t.externalKey,
        sourceApp: APP_LABELS[t.sourceApp] || t.sourceApp,
        title: parsed.title,
        projectName: realProjectRoot ? basename(realProjectRoot) : undefined,
        projectRootPath: realProjectRoot || undefined,
        ...(migrated.migratedAppDataDir ? { migratedAppDataDir: migrated.migratedAppDataDir } : {}),
        ...(migrated.importedFiles ? { importedFiles: migrated.importedFiles } : {}),
        ...(mergedImportedTempFiles.length > 0 ? { importedTempFiles: mergedImportedTempFiles } : {}),
        model: normSessModel.model || undefined,
        ...(parsed.runtime ? { runtime: parsed.runtime } : {}),
        ...(parsed.harnessSessionId ? { harnessSessionId: parsed.harnessSessionId } : {}),
        ...(parsed.systemPrompt ? { systemPrompt: parsed.systemPrompt } : {}),
        ...(parsed.gitRepoUrl ? { gitRepoUrl: parsed.gitRepoUrl } : {}),
        ...(parsed.gitBranch ? { gitBranch: parsed.gitBranch } : {}),
        ...(normSessModel.reasoningEffort ? { reasoningEffort: normSessModel.reasoningEffort } : {}),
        ...(parsed.permissionMode ? { permissionMode: parsed.permissionMode } : {}),
        plan: parsed.plan ?? null,
        ...(parsed.subagents ? { subagents: parsed.subagents } : {}),
        ...(parsed.subagentMessages ? { subagentMessages: parsed.subagentMessages } : {}),
        createdAt: parsed.createdAt,
        updatedAt: parsed.updatedAt,
        messages: normalizedMessages,
      })
    )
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
