import { existsSync, readdirSync, readFileSync, statSync } from "node:fs"
import os from "node:os"
import { basename, join, relative, resolve } from "node:path"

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

export interface ScannedLocalPluginBundle {
  slug: string
  name: string
  source: "claude-local" | "local"
  format: "claude-code" | "lessgravity"
  path: string
  files: Record<string, string>
  skillCount: number
}

const APP_LABELS: Record<ExternalAiAppId, string> = {
  claude_code: "Claude Code",
  codex: "OpenAI Codex CLI",
  antigravity: "Antigravity IDE",
  gemini_cli: "Gemini CLI",
  copilot_vscode: "GitHub Copilot (VS Code)",
  zcode: "ZCode",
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
    if (typeof msg.model === "string" && msg.model) model = msg.model
    const { text, thinking } = extractTextFromContent(msg.content)
    if (!text && !thinking) continue
    if (roleRaw === "user" && !title) title = makeTitleFromText(text, "")
    messages.push({
      role: roleRaw,
      content: text,
      ...(thinking ? { thinking } : {}),
      ...(typeof msg.model === "string" ? { model: msg.model } : {}),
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
  try {
    for (const dirEntry of readdirSync(root, { withFileTypes: true })) {
      if (!dirEntry.isDirectory()) continue
      const projDir = join(root, dirEntry.name)
      for (const f of readdirSync(projDir, { withFileTypes: true })) {
        if (!f.isFile() || !f.name.endsWith(".jsonl") || f.name.startsWith("agent-")) continue
        const full = join(projDir, f.name)
        const parsed = parseClaudeCodeFile(full)
        if (!parsed) continue
        const projPath = parsed.projectRootPath || ""
        out.push({
          externalKey: `claude_code:${basename(f.name, ".jsonl")}`,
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
function parseAntigravityFile(filePath: string): {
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
  let title = ""
  let projectRootPath = ""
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
    const roleRaw = String(rec.role || rec.type || "").toLowerCase()
    const isUser = roleRaw === "user" || roleRaw === "human"
    const isAsst = roleRaw === "assistant" || roleRaw === "model"
    if (!isUser && !isAsst) continue
    const contentSource = rec.content ?? rec.text ?? rec.parts ?? rec.message
    const { text, thinking } = extractTextFromContent(contentSource)
    if (!text && !thinking) continue
    if (!projectRootPath) {
      const wsMatch = /Active Workspaces:\s*\n-\s*([^\n]+)/i.exec(text)
      if (wsMatch?.[1]) projectRootPath = wsMatch[1].trim()
    }
    // Extract clean user request if wrapped in <USER_REQUEST>
    let cleanText = text
    const urMatch = /<USER_REQUEST>\s*([\s\S]*?)\s*<\/USER_REQUEST>/i.exec(text)
    if (isUser && urMatch?.[1]) cleanText = urMatch[1].trim()
    if (!cleanText && !thinking) continue
    if (isUser && !title) title = makeTitleFromText(cleanText, "")
    messages.push({
      role: isUser ? "user" : "assistant",
      content: cleanText,
      ...(thinking ? { thinking } : {}),
      ...(ts ? { createdAt: ts } : {}),
    })
  }
  if (messages.length === 0) return null
  const st = statSync(filePath)
  const fallbackIso = st.mtime.toISOString()
  return {
    title: title || "Antigravity Session",
    projectRootPath,
    model: "",
    createdAt: firstTs || fallbackIso,
    updatedAt: lastTs || fallbackIso,
    messages,
  }
}

function scanAntigravity(): DiscoveredExternalSession[] {
  const root = join(os.homedir(), ".gemini", "antigravity", "brain")
  if (!existsSync(root)) return []
  const out: DiscoveredExternalSession[] = []
  try {
    for (const convDir of readdirSync(root, { withFileTypes: true })) {
      if (!convDir.isDirectory()) continue
      const transcript = join(root, convDir.name, ".system_generated", "logs", "transcript.jsonl")
      if (!existsSync(transcript)) continue
      const parsed = parseAntigravityFile(transcript)
      if (!parsed) continue
      out.push({
        externalKey: `antigravity:${convDir.name}`,
        sourceApp: "antigravity",
        sourceAppLabel: APP_LABELS.antigravity,
        title: parsed.title,
        projectName: parsed.projectRootPath ? basename(parsed.projectRootPath) : "",
        projectRootPath: parsed.projectRootPath,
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
// 5. GitHub Copilot Chat (VS Code workspaceStorage/*/chatSessions/*.json)
// ============================================================================
function getVsCodeWorkspaceStorageDirs(): string[] {
  const home = os.homedir()
  const candidates =
    process.platform === "darwin"
      ? [
          join(home, "Library", "Application Support", "Code", "User", "workspaceStorage"),
          join(home, "Library", "Application Support", "Code - Insiders", "User", "workspaceStorage"),
        ]
      : process.platform === "win32"
        ? [
            join(process.env.APPDATA || join(home, "AppData", "Roaming"), "Code", "User", "workspaceStorage"),
            join(process.env.APPDATA || join(home, "AppData", "Roaming"), "Code - Insiders", "User", "workspaceStorage"),
          ]
        : [
            join(home, ".config", "Code", "User", "workspaceStorage"),
            join(home, ".config", "Code - Insiders", "User", "workspaceStorage"),
          ]
  return candidates.filter((d) => existsSync(d))
}

function parseCopilotChatFile(filePath: string, workspaceRoot: string): {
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
  const reqs = Array.isArray(json.requests) ? (json.requests as Array<Record<string, unknown>>) : []
  const messages: ImportedMessagePayload[] = []
  let title = typeof json.customTitle === "string" ? json.customTitle.trim() : ""
  let model = ""

  for (const r of reqs) {
    const userMsg = r.message && typeof r.message === "object" ? (r.message as Record<string, unknown>) : null
    const userText = typeof userMsg?.text === "string" ? userMsg.text.trim() : ""
    const ts = typeof r.timestamp === "number" ? new Date(r.timestamp).toISOString() : undefined
    if (userText) {
      if (!title) title = makeTitleFromText(userText, "")
      messages.push({ role: "user", content: userText, ...(ts ? { createdAt: ts } : {}) })
    }
    if (typeof r.modelId === "string" && r.modelId) model = r.modelId.replace(/^copilot\//, "")
    const respArr = Array.isArray(r.response) ? (r.response as Array<Record<string, unknown>>) : []
    const respText = respArr
      .map((part) => (typeof part.value === "string" ? part.value : ""))
      .filter(Boolean)
      .join("")
      .trim()
    if (respText) {
      messages.push({ role: "assistant", content: respText, ...(model ? { model } : {}), ...(ts ? { createdAt: ts } : {}) })
    }
  }
  if (messages.length === 0) return null
  const st = statSync(filePath)
  const createdIso =
    typeof json.creationDate === "number" ? new Date(json.creationDate).toISOString() : st.mtime.toISOString()
  const updatedIso =
    typeof json.lastMessageDate === "number" ? new Date(json.lastMessageDate).toISOString() : st.mtime.toISOString()
  return {
    title: title || "Copilot Chat",
    projectRootPath: workspaceRoot,
    model,
    createdAt: createdIso,
    updatedAt: updatedIso,
    messages,
  }
}

function scanCopilotVsCode(): DiscoveredExternalSession[] {
  const out: DiscoveredExternalSession[] = []
  for (const storageRoot of getVsCodeWorkspaceStorageDirs()) {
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
          if (!f.isFile() || !f.name.endsWith(".json")) continue
          const full = join(chatDir, f.name)
          const parsed = parseCopilotChatFile(full, workspaceRoot)
          if (!parsed) continue
          out.push({
            externalKey: `copilot_vscode:${wsEntry.name}:${basename(f.name, ".json")}`,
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
  return out
}

// ============================================================================
// 6. ZCode (~/.zcode/sessions/**/*.json or ~/.zcode/*.jsonl)
// ============================================================================
function scanZCode(): DiscoveredExternalSession[] {
  const root = join(os.homedir(), ".zcode")
  if (!existsSync(root)) return []
  const out: DiscoveredExternalSession[] = []
  const walk = (dir: string, depth: number) => {
    if (depth > 4 || out.length >= 60) return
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
          const st = statSync(full)
          const firstUser = msgs.find((m) => m.role === "user")
          const cwd = typeof obj.cwd === "string" ? obj.cwd : typeof obj.projectPath === "string" ? obj.projectPath : ""
          out.push({
            externalKey: `zcode:${relative(root, full).replace(/\\/g, "/")}`,
            sourceApp: "zcode",
            sourceAppLabel: APP_LABELS.zcode,
            title:
              typeof obj.title === "string" && obj.title.trim()
                ? obj.title.trim()
                : makeTitleFromText(extractTextFromContent(firstUser?.content).text, "ZCode Session"),
            projectName: cwd ? basename(cwd) : "",
            projectRootPath: cwd,
            model: typeof obj.model === "string" ? obj.model : "",
            messageCount: msgs.length,
            createdAt: typeof obj.createdAt === "string" ? obj.createdAt : st.mtime.toISOString(),
            updatedAt: typeof obj.updatedAt === "string" ? obj.updatedAt : st.mtime.toISOString(),
            filePath: full,
          })
        } catch {
          // skip non-session json
        }
      }
    }
  }
  walk(root, 0)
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
    sessions.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    const projects = new Set<string>()
    for (const s of sessions) {
      if (s.projectRootPath) {
        projects.add(s.projectRootPath.toLowerCase())
        allProjects.add(s.projectRootPath.toLowerCase())
      }
    }
    return {
      id,
      label: APP_LABELS[id],
      detected: sessions.length > 0,
      sessionCount: sessions.length,
      projectCount: projects.size,
      sessions,
    }
  })

  return {
    apps,
    totalSessions: apps.reduce((sum, a) => sum + a.sessionCount, 0),
    totalProjects: allProjects.size,
  }
}

export function readExternalSessionsForImport(
  targets: Array<{ externalKey: string; sourceApp: ExternalAiAppId; filePath: string; projectRootPath?: string }>
): ExternalSessionImportItem[] {
  const out: ExternalSessionImportItem[] = []
  for (const t of targets) {
    if (!t.filePath || !existsSync(t.filePath)) continue
    let parsed: {
      title: string
      projectRootPath: string
      model: string
      createdAt: string
      updatedAt: string
      messages: ImportedMessagePayload[]
    } | null = null

    if (t.sourceApp === "claude_code") parsed = parseClaudeCodeFile(t.filePath)
    else if (t.sourceApp === "codex") parsed = parseCodexFile(t.filePath)
    else if (t.sourceApp === "antigravity") parsed = parseAntigravityFile(t.filePath)
    else if (t.sourceApp === "gemini_cli") parsed = parseGeminiCliFile(t.filePath)
    else if (t.sourceApp === "copilot_vscode") parsed = parseCopilotChatFile(t.filePath, t.projectRootPath || "")
    else if (t.sourceApp === "zcode") {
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
              model: String(obj.model || ""),
              createdAt: typeof obj.createdAt === "string" ? obj.createdAt : st.mtime.toISOString(),
              updatedAt: typeof obj.updatedAt === "string" ? obj.updatedAt : st.mtime.toISOString(),
              messages,
            }
          }
        } catch {
          // ignore
        }
      }
    }

    if (!parsed || parsed.messages.length === 0) continue
    const rootPath = parsed.projectRootPath || t.projectRootPath || ""
    out.push({
      externalKey: t.externalKey,
      sourceApp: APP_LABELS[t.sourceApp] || t.sourceApp,
      title: parsed.title,
      projectName: rootPath ? basename(rootPath) : undefined,
      projectRootPath: rootPath || undefined,
      model: parsed.model || undefined,
      createdAt: parsed.createdAt,
      updatedAt: parsed.updatedAt,
      messages: parsed.messages,
    })
  }
  return out
}

// ============================================================================
// Local Claude Code / Lessgravity Plugin Folder Reader & Scanner
// ============================================================================

export function readPluginDirectoryFiles(dirPath: string): Record<string, string> {
  const files: Record<string, string> = {}
  const root = resolve(dirPath)
  if (!existsSync(root)) return files

  const walk = (cur: string, depth: number) => {
    if (depth > 4 || Object.keys(files).length >= 50) return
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
        if (
          rel === "lessgravity-plugin.json" ||
          rel === ".claude-plugin/plugin.json" ||
          rel === "plugin.json" ||
          rel === ".mcp.json" ||
          rel === "hooks/hooks.json" ||
          rel === "CLAUDE.md" ||
          rel === "AGENTS.md" ||
          /(^|\/)SKILL\.md$/i.test(rel) ||
          /^(?:commands|agents|rules)\/[^/]+\.md$/i.test(rel)
        ) {
          const text = safeReadText(full, 256 * 1024)
          if (text !== null) files[rel] = text
        }
      }
    }
  }
  walk(root, 0)
  return files
}

export function scanLocalClaudePlugins(): ScannedLocalPluginBundle[] {
  const claudeRoot = join(os.homedir(), ".claude")
  if (!existsSync(claudeRoot)) return []
  const found: ScannedLocalPluginBundle[] = []

  // 1. Installed Claude Code plugins in ~/.claude/plugins/*
  const pluginsDir = join(claudeRoot, "plugins")
  if (existsSync(pluginsDir)) {
    try {
      for (const entry of readdirSync(pluginsDir, { withFileTypes: true })) {
        if (!entry.isDirectory() || entry.name === "cache") continue
        const full = join(pluginsDir, entry.name)
        const files = readPluginDirectoryFiles(full)
        if (Object.keys(files).length === 0) continue
        const skillCount = Object.keys(files).filter((k) => /(^|\/)SKILL\.md$/i.test(k) || k.startsWith("commands/")).length
        found.push({
          slug: entry.name.toLowerCase().replace(/[^a-z0-9_-]+/g, "-"),
          name: entry.name,
          source: "claude-local",
          format: files["lessgravity-plugin.json"] ? "lessgravity" : "claude-code",
          path: full,
          files,
          skillCount,
        })
      }
    } catch {
      // ignore
    }
  }

  // 2. Standalone personal Claude skills & commands (~/.claude/skills, ~/.claude/commands, ~/.claude/CLAUDE.md)
  const personalFiles: Record<string, string> = {}
  const skillsDir = join(claudeRoot, "skills")
  if (existsSync(skillsDir)) {
    for (const [rel, content] of Object.entries(readPluginDirectoryFiles(skillsDir))) {
      personalFiles[`skills/${rel}`] = content
    }
  }
  const cmdsDir = join(claudeRoot, "commands")
  if (existsSync(cmdsDir)) {
    for (const [rel, content] of Object.entries(readPluginDirectoryFiles(cmdsDir))) {
      personalFiles[`commands/${rel}`] = content
    }
  }
  const claudeMd = safeReadText(join(claudeRoot, "CLAUDE.md"), 128 * 1024)
  if (claudeMd) personalFiles["CLAUDE.md"] = claudeMd

  if (Object.keys(personalFiles).length > 0) {
    const skillCount = Object.keys(personalFiles).filter(
      (k) => /(^|\/)SKILL\.md$/i.test(k) || k.startsWith("commands/")
    ).length
    found.unshift({
      slug: "claude-personal-skills",
      name: "Claude Code Personal Skills",
      source: "claude-local",
      format: "claude-code",
      path: claudeRoot,
      files: personalFiles,
      skillCount,
    })
  }

  return found
}
