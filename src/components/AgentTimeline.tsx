import { memo, useEffect, useRef, useState } from "react"
import { DiffLines } from "./workspace/CodeView"
import {
  AlertTriangle,
  Brain,
  Check,
  CheckCircle2,
  ChevronRight,
  Clock,
  Copy,
  Cpu,
  Download,
  FilePenLine,
  FilePlus2,
  FileText,
  FolderOpen,
  GitFork,
  Globe,
  Image as ImageIcon,
  Layers,
  ListTodo,
  Loader2,
  MessageSquareText,
  RefreshCw,
  Search,
  ShieldAlert,
  Sparkles,
  Terminal,
  Trash2,
  Undo2,
  XCircle,
} from "lucide-react"
import { formatTokens, formatUsd, splitModelEffort, useDisplayCurrency } from "../api"
import { readLocalUiPreferences, type UiPreferences } from "../theme"
import type { SessionMessage } from "../types"
import { copyImageFromSrc, copyText, downloadFromSrc, openContextMenu } from "./ContextMenu"
import { MarkdownContent } from "./MarkdownContent"
import { getLang, getLocale, tr, useI18n } from "../i18n"

export interface LiveToolEvent {
  toolCallId: string
  name: string
  args: Record<string, unknown>
  status?: "preparing" | "running" | "done" | "error"
  resultRaw?: string | null
  streamingChars?: number
  streamingLines?: number
  targetPreview?: string
  reasonPreview?: string
  contentPreview?: string
  rawPreview?: string
}

export interface LiveStageEvent {
  phase: string
  label: string
  detail?: string
  resolvedModel?: string
  startedAt: number
}

export interface LiveTurnMetrics {
  inputTokens: number
  outputTokens: number
  cachedTokens: number
  costUsd: number
  llmSteps: number
  accountLabel?: string
}

export type ToolIconKind =
  | "folder"
  | "read"
  | "write"
  | "edit"
  | "delete"
  | "terminal"
  | "search"
  | "web"
  | "plan"
  | "cpu"

export type TimelineStep =
  | {
      kind: "thinking"
      id: string
      text: string
      isLive?: boolean
    }
  | {
      kind: "note"
      id: string
      text: string
      isLive?: boolean
    }
  | {
      kind: "tool"
      id: string
      toolName: string
      title: string
      target: string
      reason?: string
      summary: string
      addedLines?: number
      removedLines?: number
      icon: ToolIconKind
      status: "pending" | "preparing" | "running" | "done" | "error" | "interrupted"
      argsRaw: string
      resultRaw: string | null
      streamingPreview?: string
      rawPreview?: string
      streamingChars?: number
      streamingLines?: number
      isPc: boolean
      isSsh?: boolean
    }

export interface TurnFileChange {
  path: string
  openPath: string
  action: "created" | "modified" | "deleted"
  addedLines: number
  removedLines: number
  isPc: boolean
  isBinary?: boolean
}

export interface TurnWorkSummary {
  files: TurnFileChange[]
  totalFilesCount: number
  truncated?: boolean
  totalAdded: number
  totalRemoved: number
  commandsRun: number
  commandsFailed: number
  readsCount: number
  stepsCount: number
  errorsCount: number
}

export interface TurnExecutionMetrics {
  inputTokens: number
  outputTokens: number
  cachedTokens: number
  costUsd: number
  durationMs: number
  llmSteps: number
  accountLabel: string
  orchestratorRoles: string[]
}

export type AgentTurnEntry = {
  kind: "agent_turn"
  id: string
  firstMessage: SessionMessage | null
  finalMessage: SessionMessage | null
  steps: TimelineStep[]
  workSummary: TurnWorkSummary | null
  finalText: string
  isErrorFinal: boolean
  isLive: boolean
  liveText: string
  liveThinkingLength: number
  liveStatusLabel: string
  liveStage: LiveStageEvent | null
  liveStartedAt: number | null
  model: string
  effort?: string
  harness?: string
  createdAt?: string
  metrics: TurnExecutionMetrics
}

export type ChatTimelineEntry =
  | {
      kind: "user"
      id: string
      message: SessionMessage
    }
  | AgentTurnEntry

export function formatMessageTimestamp(iso?: string | null): { short: string; full: string } | null {
  if (!iso) return null
  const ts = Date.parse(iso)
  if (!Number.isFinite(ts)) return null
  const d = new Date(ts)
  const now = new Date()
  const isToday =
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate()
  const hh = String(d.getHours()).padStart(2, "0")
  const mm = String(d.getMinutes()).padStart(2, "0")
  const loc = getLocale()
  const full = d.toLocaleString(loc, {
    year: "numeric",
    month: "long",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  })
  if (isToday) {
    return { short: `${hh}:${mm}`, full }
  }
  const monthShort = d
    .toLocaleDateString(loc, { day: "numeric", month: "short" })
    .replace(/\.$/, "")
  return { short: `${monthShort}, ${hh}:${mm}`, full }
}

export function formatHarnessBadgeLabel(harness?: string | null): string {
  const clean = String(harness || "").trim().toLowerCase()
  if (!clean || clean === "vanilla" || clean === "native") return ""
  switch (clean) {
    case "claude-code":
      return "Claude Code"
    case "codex":
      return "Codex"
    case "opencode":
      return "OpenCode"
    case "gemini-cli":
      return "Gemini CLI"
    default:
      return String(harness || "").trim()
  }
}

function pluralSteps(n: number): string {
  if (getLang() === "en") return `${n} ${n === 1 ? "step" : "steps"}`
  const mod100 = n % 100
  const mod10 = n % 10
  if (mod100 >= 11 && mod100 <= 14) return `${n} шагов`
  if (mod10 === 1) return `${n} шаг`
  if (mod10 >= 2 && mod10 <= 4) return `${n} шага`
  return `${n} шагов`
}

function pluralFiles(n: number): string {
  if (getLang() === "en") return `${n} ${n === 1 ? "file" : "files"}`
  const mod100 = n % 100
  const mod10 = n % 10
  if (mod100 >= 11 && mod100 <= 14) return `${n} файлов`
  if (mod10 === 1) return `${n} файл`
  if (mod10 >= 2 && mod10 <= 4) return `${n} файла`
  return `${n} файлов`
}

function pluralErrors(n: number): string {
  if (getLang() === "en") return `${n} ${n === 1 ? "error" : "errors"}`
  const mod100 = n % 100
  const mod10 = n % 10
  if (mod100 >= 11 && mod100 <= 14) return `${n} ошибок`
  if (mod10 === 1) return `${n} ошибка`
  if (mod10 >= 2 && mod10 <= 4) return `${n} ошибки`
  return `${n} ошибок`
}

function safeParseJson(raw: string | null | undefined): Record<string, unknown> | null {
  if (!raw) return null
  try {
    const parsed = JSON.parse(raw)
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>
    }
    return null
  } catch {
    return null
  }
}

function prettyJson(raw: string): string {
  try {
    const parsed = JSON.parse(raw)
    return JSON.stringify(
      parsed,
      (key, value) => {
        if (
          (key === "ssh_password" ||
            key === "ssh_private_key" ||
            key === "password" ||
            key === "privateKey" ||
            key === "private_key") &&
          typeof value === "string" &&
          value.length > 0
        ) {
          return "••••••••"
        }
        return value
      },
      2
    )
  } catch {
    return raw
  }
}

const WRITE_TOOL_NAMES = new Set([
  "sandbox_write_file",
  "pc_write_file",
  "pc_copy_to_sandbox",
  "session_temp_write",
  "write_file",
  "write_to_file",
  "create_file",
  "Write",
  "write",
])

const EDIT_TOOL_NAMES = new Set([
  "sandbox_edit_file",
  "sandbox_apply_patch",
  "pc_edit_file",
  "pc_apply_patch",
  "edit_file",
  "replace_file_content",
  "multi_replace_file_content",
  "Edit",
  "MultiEdit",
  "edit",
  "multiedit",
  "apply_patch",
  "str_replace",
  "replace_in_file",
  "file_change",
  "replace",
])

const DELETE_TOOL_NAMES = new Set([
  "sandbox_delete_file",
  "pc_delete_file",
  "delete_file",
  "rm",
])

const READ_SEARCH_TOOL_NAMES = new Set([
  "sandbox_read_file",
  "pc_read_file",
  "sandbox_read_files",
  "pc_read_files",
  "sandbox_file_outline",
  "pc_file_outline",
  "sandbox_grep",
  "pc_grep",
  "sandbox_glob",
  "pc_glob",
  "sandbox_search_files",
  "sandbox_list_files",
  "pc_list_dir",
  "pc_list_files",
  "followg_project_inspect",
  "read_file",
  "view_file",
  "view_file_outline",
  "view_code_item",
  "Read",
  "read",
  "cat",
  "grep_search",
  "Grep",
  "grep",
  "find_by_name",
  "Glob",
  "glob",
  "list_dir",
  "LS",
])

const COMMAND_TOOL_NAMES = new Set([
  "sandbox_run_command",
  "pc_run_command",
  "terminal_exec",
  "terminal_run",
  "run_command",
  "Bash",
  "bash",
  "exec",
  "exec_command",
  "shell",
  "execute_command",
])

/**
 * Extracts old/new file content from a file-modifying tool call so the timeline can render
 * a highlighted line diff (instead of dumping raw JSON args).
 */
function extractStepDiff(
  argsRaw: string,
  toolName: string
): { path: string; old: string; new: string } | null {
  const name = (toolName || "").trim()
  const lower = name.toLowerCase()
  const isFileWrite =
    WRITE_TOOL_NAMES.has(name) ||
    EDIT_TOOL_NAMES.has(name) ||
    /write_file|write_to_file|create_file|edit_file|replace_file_content|multi_replace_file_content|temp_write|write_temp|apply_patch|str_replace|replace_in_file/.test(
      lower
    )
  if (!isFileWrite) return null
  const args = safeParseJson(argsRaw)
  if (!args) return null
  const pick = (...keys: string[]): string => {
    for (const key of keys) {
      const value = args[key]
      if (typeof value === "string") return value
    }
    return ""
  }
  const path = pick(
    "path",
    "file_path",
    "filePath",
    "target_file",
    "TargetFile",
    "Path",
    "filename",
    "file",
    "target"
  )

  const editsArr = Array.isArray(args.Edits)
    ? args.Edits
    : Array.isArray(args.edits)
      ? args.edits
      : Array.isArray(args.ReplacementChunks)
        ? args.ReplacementChunks
        : null
  if (editsArr && editsArr.length > 0) {
    const oldParts: string[] = []
    const newParts: string[] = []
    for (const item of editsArr) {
      if (!item || typeof item !== "object") continue
      const obj = item as Record<string, unknown>
      const o =
        (typeof obj.Target === "string" && obj.Target) ||
        (typeof obj.TargetContent === "string" && obj.TargetContent) ||
        (typeof obj.old_string === "string" && obj.old_string) ||
        (typeof obj.oldText === "string" && obj.oldText) ||
        ""
      const n =
        (typeof obj.Replacement === "string" && obj.Replacement) ||
        (typeof obj.ReplacementContent === "string" && obj.ReplacementContent) ||
        (typeof obj.new_string === "string" && obj.new_string) ||
        (typeof obj.newText === "string" && obj.newText) ||
        ""
      if (o) oldParts.push(o)
      if (n) newParts.push(n)
    }
    if (oldParts.length > 0 || newParts.length > 0) {
      return { path, old: oldParts.join("\n...\n"), new: newParts.join("\n...\n") }
    }
  }

  const oldText = pick(
    "old_string",
    "oldText",
    "old_text",
    "old_str",
    "old",
    "search",
    "Target",
    "TargetContent",
    "target",
    "before"
  )
  const newText = pick(
    "new_string",
    "newText",
    "new_text",
    "new_str",
    "new",
    "replace",
    "replacement",
    "Replacement",
    "ReplacementContent",
    "content",
    "Content",
    "CodeContent",
    "text",
    "body",
    "patch",
    "diff"
  )
  if (!oldText && !newText) return null
  return { path, old: oldText, new: newText || "" }
}

function formatDurationMs(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return ""
  if (ms < 1000) return `${Math.round(ms)}${tr("мс", "ms")}`
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)}${tr("с", "s")}`
  const m = Math.floor(ms / 60_000)
  const s = Math.round((ms % 60_000) / 1000)
  return `${m}${tr("м", "m")} ${s}${tr("с", "s")}`
}

function formatLiveElapsedMs(ms: number): string {
  const safe = Math.max(0, Number.isFinite(ms) ? ms : 0)
  if (safe < 60_000) return `${(safe / 1000).toFixed(1)}${tr("с", "s")}`
  const m = Math.floor(safe / 60_000)
  const s = Math.floor((safe % 60_000) / 1000)
  return `${m}${tr("м", "m")} ${s}${tr("с", "s")}`
}

function truncateText(s: string, max: number): string {
  const clean = s.replace(/\s+/g, " ").trim()
  if (clean.length <= max) return clean
  return `${clean.slice(0, max - 1)}…`
}

/**
 * Reads authoritative line diff metrics (`addedLines`, `removedLines`, `created`) produced
 * by the Engine / PC Bridge file tools — the UI no longer recomputes diffs client-side.
 */
function resolveToolDiffStats(
  toolName: string,
  _args: Record<string, unknown>,
  res: Record<string, unknown> | null
): { addedLines: number; removedLines: number; created: boolean } {
  const resData =
    res?.data && typeof res.data === "object" ? (res.data as Record<string, unknown>) : null
  const copiedObj =
    toolName === "pc_copy_to_sandbox" &&
    res?.copiedToSandbox &&
    typeof res.copiedToSandbox === "object"
      ? (res.copiedToSandbox as Record<string, unknown>)
      : null

  const src = copiedObj || resData || res
  let added = Number(src?.addedLines ?? res?.addedLines ?? 0) || 0
  let removed = Number(src?.removedLines ?? res?.removedLines ?? 0) || 0
  const created = Boolean(src?.created ?? res?.created)
  if (added === 0 && removed === 0) {
    const diff = extractStepDiff(JSON.stringify(_args || {}), toolName)
    if (diff) {
      if (diff.new) added = diff.new.split("\n").length
      if (diff.old) removed = diff.old.split("\n").length
    }
  }
  return { addedLines: added, removedLines: removed, created }
}

function pickArgStr(args: Record<string, unknown>, ...keys: string[]): string {
  for (const k of keys) {
    const v = args[k]
    if (typeof v === "string" && v.trim()) return v.trim()
  }
  return ""
}

function normalizeToolName(rawName: string): string {
  return String(rawName || "")
    .replace(/^mcp__lessgravity__/i, "")
    .replace(/^lessgravity[_:]/i, "")
}

function describeToolAction(
  name: string,
  argsRaw: string,
  resultRaw: string | null
): {
  title: string
  target: string
  reason: string
  summary: string
  addedLines?: number
  removedLines?: number
  icon: ToolIconKind
  failed: boolean
  isPc: boolean
  isSsh: boolean
} {
  const args = safeParseJson(argsRaw) || {}
  const res = safeParseJson(resultRaw)
  const cleanName = normalizeToolName(name)
  const resTarget = typeof res?.target === "string" ? res.target : ""
  const resTerminalObj =
    res?.terminal && typeof res.terminal === "object"
      ? (res.terminal as Record<string, unknown>)
      : null
  const resTerminalTarget = resTerminalObj ? String(resTerminalObj.target || "") : ""
  const isSsh =
    cleanName === "terminal_ssh_transfer" ||
    args.target === "ssh" ||
    resTarget === "ssh" ||
    resTerminalTarget === "ssh" ||
    Boolean(typeof args.ssh_host === "string" && args.ssh_host.trim()) ||
    Boolean(typeof args.ssh_terminal_id === "string" && args.ssh_terminal_id.trim()) ||
    Boolean(typeof res?.sshTarget === "string" && res.sshTarget.trim()) ||
    Boolean(typeof resTerminalObj?.sshTarget === "string" && resTerminalObj.sshTarget.trim())
  const isPc =
    (!isSsh && cleanName.startsWith("pc_")) ||
    args.target === "pc" ||
    resTarget === "pc" ||
    resTerminalTarget === "pc" ||
    resTerminalObj?.sshVia === "pc" ||
    (isSsh && args.ssh_via === "pc") ||
    Boolean(typeof args.pc_id === "string" && args.pc_id.trim()) ||
    Boolean(typeof res?.pcClientId === "string" && res.pcClientId.trim()) ||
    Boolean(typeof res?.pcHostname === "string" && res.pcHostname.trim()) ||
    (cleanName === "session_git_attach" && Boolean(typeof args.local_path === "string" && args.local_path.trim())) ||
    cleanName === "followg_project_inspect" ||
    cleanName === "followg_sync_paths"
  const prefix = isSsh ? "SSH · " : isPc ? tr("ПК · ", "PC · ") : ""

  let title = cleanName
  let target = ""
  let icon: ToolIconKind = "cpu"

  switch (cleanName) {
    case "preparing":
      title = tr("Генерация действия...", "Generating action...")
      target = pickArgStr(args, "path", "file_path", "filename", "command", "query", "pattern", "url", "title")
      icon = "cpu"
      break
    case "sandbox_list_files":
    case "pc_list_files":
    case "pc_list_dir":
    case "list_dir":
    case "list":
    case "LS":
      title = `${prefix}${tr("Просмотр файлов", "List files")}`
      target = pickArgStr(args, "path", "DirectoryPath", "file_path") || "."
      icon = "folder"
      break
    case "sandbox_read_file":
    case "pc_read_file":
    case "read_file":
    case "view_file":
    case "Read":
    case "read":
    case "cat":
      title = `${prefix}${tr("Чтение файла", "Read file")}`
      target = pickArgStr(args, "path", "Path", "AbsolutePath", "file_path", "filePath", "target")
      icon = "read"
      break
    case "sandbox_read_files":
    case "pc_read_files":
      title = `${prefix}${tr("Пакетное чтение", "Batch read")}`
      target = Array.isArray(args.files)
        ? `${args.files.length} ${tr("файл.", args.files.length === 1 ? "file" : "files")}`
        : ""
      icon = "read"
      break
    case "sandbox_file_outline":
    case "pc_file_outline":
    case "view_file_outline":
    case "view_code_item":
      title = `${prefix}${tr("Структура файла", "File outline")}`
      target = pickArgStr(args, "path", "Path", "AbsolutePath", "File", "file_path")
      icon = "read"
      break
    case "sandbox_write_file":
    case "pc_write_file":
    case "write_file":
    case "write_to_file":
    case "create_file":
    case "Write":
    case "write":
      title = `${prefix}${tr("Запись файла", "Write file")}`
      target = pickArgStr(args, "path", "Path", "TargetFile", "file_path", "filePath")
      icon = "write"
      break
    case "pc_copy_to_sandbox":
      title = tr("ПК → Песочница", "PC → Sandbox")
      target = pickArgStr(args, "path", "file_path")
      icon = "write"
      break
    case "sandbox_apply_patch":
    case "pc_apply_patch":
      title = `${prefix}${tr("Применение патча", "Apply patch")}`
      target =
        pickArgStr(args, "path", "Path", "TargetFile", "file_path", "filePath", "target") ||
        (Array.isArray(res?.appliedFiles) ? pluralFiles(res.appliedFiles.length) : "")
      icon = "edit"
      break
    case "sandbox_edit_file":
    case "pc_edit_file":
    case "edit_file":
    case "replace_file_content":
    case "multi_replace_file_content":
    case "Edit":
    case "MultiEdit":
    case "edit":
    case "multiedit":
    case "apply_patch":
    case "str_replace":
    case "replace_in_file":
    case "file_change":
    case "replace":
      title = `${prefix}${tr("Редактирование файла", "Edit file")}`
      target = pickArgStr(args, "path", "Path", "TargetFile", "file_path", "filePath", "target")
      icon = "edit"
      break
    case "session_temp_write":
      title = tr("Врем. файл · Запись", "Temp file · Write")
      target = String(args.filename || "")
      icon = "write"
      break
    case "session_temp_read":
      title = tr("Врем. файл · Чтение", "Temp file · Read")
      target = String(args.filename || "")
      icon = "read"
      break
    case "session_temp_list":
      title = tr("Врем. папка · Список", "Temp folder · List")
      target = "AppData"
      icon = "folder"
      break
    case "session_temp_delete":
      title = tr("Врем. файл · Удаление", "Temp file · Delete")
      target = String(args.filename || "")
      icon = "delete"
      break
    case "session_set_title":
      title = tr("Название сессии", "Session title")
      target = truncateText(String(args.title || ""), 60)
      icon = "edit"
      break
    case "sessions_list":
      title = tr("Список чатов", "List chats")
      target = truncateText(String(args.query || args.status || ""), 60)
      icon = "search"
      break
    case "sessions_read":
      title = tr("Чтение другого чата", "Read another chat")
      target = truncateText(String(args.session_id || ""), 60)
      icon = "read"
      break
    case "sessions_create":
      title = tr("Создание нового чата", "Create new chat")
      target = truncateText(String(args.title || ""), 60)
      icon = "cpu"
      break
    case "sessions_send_message":
      title = tr("Сообщение в другой чат", "Message another chat")
      target = truncateText(String(args.session_id || ""), 60)
      icon = "cpu"
      break
    case "session_update_plan":
    case "update_steps":
    case "TodoWrite":
    case "todowrite":
    case "TaskCreate":
    case "TaskUpdate":
    case "update_plan":
      title = tr("План выполнения", "Execution plan")
      target = truncateText(
        pickArgStr(args, "title", "subject", "explanation") ||
          (Array.isArray(args.steps)
            ? `${args.steps.length} ${tr("шаг.", args.steps.length === 1 ? "step" : "steps")}`
            : Array.isArray(args.todos)
              ? `${args.todos.length} ${tr("задач.", args.todos.length === 1 ? "task" : "tasks")}`
              : Array.isArray(args.plan)
                ? `${args.plan.length} ${tr("шаг.", args.plan.length === 1 ? "step" : "steps")}`
                : ""),
        60
      )
      icon = "plan"
      break
    case "update_focus":
    case "enter_plan_mode":
    case "exit_plan_mode":
      title =
        name === "enter_plan_mode"
          ? tr("Режим планирования", "Plan mode")
          : name === "exit_plan_mode"
            ? tr("Утверждение плана", "Approve plan")
            : tr("Фокус работы", "Work focus")
      target = truncateText(pickArgStr(args, "focus", "reason", "plan"), 64)
      icon = "plan"
      break
    case "session_ask_user":
    case "ask_question":
      title = tr("Уточнение у пользователя", "Ask user")
      target = truncateText(
        String(
          args.title ||
            (Array.isArray(args.questions) && args.questions[0] && typeof args.questions[0] === "object"
              ? (args.questions[0] as { question?: string }).question || ""
              : "")
        ),
        60
      )
      icon = "plan"
      break
    case "followg_project_inspect":
      title = tr("Структура проекта", "Project structure")
      target = String(args.path || ".")
      icon = "folder"
      break
    case "followg_sync_paths":
      title = tr("Синхронизация файлов", "Sync files")
      target = Array.isArray(args.paths) ? truncateText(args.paths.map(String).join(", "), 60) : ""
      icon = "folder"
      break
    case "followg_ignore_add":
      title = tr("Правила .ignoreg", ".ignoreg rules")
      target = Array.isArray(args.patterns) ? truncateText(args.patterns.map(String).join(", "), 60) : ""
      icon = "edit"
      break
    case "sandbox_delete_file":
    case "pc_delete_file":
    case "delete_file":
    case "rm":
      title = `${prefix}${tr("Удаление файла", "Delete file")}`
      target = pickArgStr(args, "path", "Path", "file_path")
      icon = "delete"
      break
    case "terminal_exec":
    case "terminal_run":
      title = `${prefix}${tr("Команда", "Command")}`
      target = truncateText(
        pickArgStr(args, "toolSummary", "description", "CommandLine", "command", "cmd", "input"),
        70
      )
      icon = "terminal"
      break
    case "terminal_open":
      title = isSsh
        ? tr("SSH · Подключение", "SSH · Connect")
        : `${prefix}${tr("Открытие терминала", "Open terminal")}`
      target = truncateText(pickArgStr(args, "ssh_host", "name", "cwd"), 60)
      icon = "terminal"
      break
    case "terminal_read":
      title = `${prefix}${tr("Чтение терминала", "Read terminal")}`
      target = truncateText(pickArgStr(args, "terminal_id", "filter_pattern"), 60)
      icon = "terminal"
      break
    case "terminal_write":
      title = `${prefix}${tr("Ввод в терминал", "Write to terminal")}`
      target = truncateText(
        args.interrupt ? "Ctrl+C" : pickArgStr(args, "input", "terminal_id"),
        60
      )
      icon = "terminal"
      break
    case "terminal_close":
      title = `${prefix}${tr("Закрытие терминала", "Close terminal")}`
      target = truncateText(pickArgStr(args, "terminal_id"), 60)
      icon = "terminal"
      break
    case "terminal_list":
      title = tr("Список терминалов", "List terminals")
      target = ""
      icon = "terminal"
      break
    case "terminal_ssh_transfer": {
      const dir = args.direction === "download" ? tr("Скачивание", "Download") : tr("Загрузка", "Upload")
      title = `SSH · ${dir}`
      const remoteP = pickArgStr(args, "remote_path")
      const localP = pickArgStr(args, "local_path")
      target = truncateText(
        args.direction === "download"
          ? `${remoteP} → ${localP}`
          : `${localP} → ${remoteP}`,
        64
      )
      icon = args.direction === "download" ? "read" : "write"
      break
    }
    case "sandbox_run_command":
    case "pc_run_command":
    case "run_command":
    case "Bash":
    case "bash":
    case "exec":
    case "exec_command":
    case "shell":
    case "execute_command":
      title = `${prefix}${tr("Команда", "Command")}`
      target = truncateText(
        pickArgStr(args, "toolSummary", "description", "CommandLine", "command", "cmd", "input"),
        70
      )
      icon = "terminal"
      break
    case "sandbox_search":
    case "sandbox_search_files":
    case "sandbox_grep":
    case "sandbox_find":
    case "pc_grep":
    case "pc_glob":
    case "grep_search":
    case "Grep":
    case "grep":
    case "find_by_name":
    case "Glob":
    case "glob":
      title = `${prefix}${tr("Поиск по коду", "Code search")}`
      target = truncateText(
        pickArgStr(args, "query", "Query", "pattern", "Pattern", "SearchPath", "path"),
        60
      )
      icon = "search"
      break
    case "pc_fetch_localhost":
    case "pc_http_probe":
    case "search_web":
    case "WebSearch":
    case "websearch":
    case "read_url_content":
    case "WebFetch":
    case "webfetch":
      title =
        cleanName === "pc_fetch_localhost" || cleanName === "pc_http_probe"
          ? tr("ПК · Localhost", "PC · Localhost")
          : cleanName === "search_web" || cleanName === "WebSearch" || cleanName === "websearch"
            ? tr("Веб-поиск", "Web search")
            : tr("Чтение страницы", "Read page")
      target = truncateText(pickArgStr(args, "query", "url", "Url"), 64)
      icon = "web"
      break
    case "subagent_create":
    case "define_subagent":
      title = tr("Создан субагент", "Subagent created")
      target = truncateText(
        [args.role, args.name, args.Name].filter((x) => typeof x === "string" && x.trim()).join(" · "),
        64
      )
      icon = "cpu"
      break
    case "subagent_list":
    case "manage_subagents":
      title = tr("Субагенты и модели", "Subagents & models")
      target = ""
      icon = "cpu"
      break
    case "subagent_read_chat":
      title = tr("Чтение чата субагента", "Read subagent chat")
      target = truncateText(String(args.subagent_id || args.agent_name || ""), 64)
      icon = "cpu"
      break
    case "subagent_send_message":
    case "send_message":
      title = tr("Сообщение субагенту", "Message subagent")
      target = truncateText(
        [args.to || args.Recipient ? `→ ${args.to || args.Recipient}` : "", args.message || args.Message]
          .filter((x) => typeof x === "string" && x.trim())
          .join(": "),
        68
      )
      icon = "cpu"
      break
    case "subagent_read_messages":
      title = tr("Сообщения субагентов", "Subagent messages")
      target = ""
      icon = "cpu"
      break
    case "agent_delegate":
    case "invoke_subagent":
    case "Task":
    case "Agent":
    case "spawn_agent":
      title = tr("Субагент", "Subagent")
      target = truncateText(
        [
          args.Role || args.role || args.subagent_type || args.TypeName || args.agent_name || args.description || args.task,
          args.Model || args.model ? `[${args.Model || args.model}]` : "",
        ]
          .filter((x) => typeof x === "string" && x.trim())
          .join(" "),
        72
      )
      icon = "cpu"
      break
    case "agent_delegate_parallel":
      title = tr("Параллельные субагенты", "Parallel subagents")
      target = Array.isArray(args.tasks)
        ? `${args.tasks.length} ${tr("задач(и)", args.tasks.length === 1 ? "task" : "tasks")}`
        : ""
      icon = "cpu"
      break
    case "system_error":
      title = tr("Системная ошибка", "System error")
      target = ""
      icon = "terminal"
      break
    default: {
      title = isPc ? `${prefix}${cleanName.startsWith("pc_") ? cleanName.slice(3) : cleanName}` : name
      const firstStr = Object.values(args).find((v) => typeof v === "string" && v.trim())
      if (typeof firstStr === "string") target = truncateText(firstStr, 60)
      icon = "cpu"
    }
  }

  let failed = false
  let summary = ""
  if (resultRaw !== null) {
    if (res) {
      if (res.ok === false || (typeof res.error === "string" && res.error.trim())) {
        failed = true
        summary = truncateText(String(res.error || tr("ошибка", "error")), 48)
      } else if (typeof res.steps === "number" && typeof res.agent === "string") {
        const dur = typeof res.durationMs === "number" && res.durationMs > 0 ? ` · ${formatDurationMs(res.durationMs)}` : ""
        const mdl = typeof res.model === "string" && res.model ? ` · ${res.model}` : ""
        summary = `${pluralSteps(res.steps)}${mdl}${dur}`
      } else if (Array.isArray(res.results) && typeof res.succeeded === "number") {
        summary = `${res.succeeded}/${res.results.length} ${tr("готово", "done")}`
      } else if (res.subagent && typeof res.subagent === "object") {
        const sa = res.subagent as { toolPreset?: string; model?: string }
        summary = [sa.toolPreset, sa.model].filter(Boolean).join(" · ")
      } else if (typeof res.completed === "number" && typeof res.total === "number") {
        summary = `${res.completed}/${res.total}`
      } else if (Array.isArray(res.appliedFiles)) {
        summary = res.appliedFiles.length === 0 ? tr("без изменений", "no changes") : pluralFiles(res.appliedFiles.length)
      } else if (Array.isArray(res.files)) {
        summary = res.files.length === 0 ? tr("пусто", "empty") : pluralFiles(res.files.length)
      } else if (typeof res.exitCode === "number") {
        failed = res.exitCode !== 0
        summary = `exit ${res.exitCode}`
      } else if (
        res.mode === "media" ||
        (res.data && typeof res.data === "object" && (res.data as Record<string, unknown>).mode === "media")
      ) {
        summary = ""
      } else if (typeof res.bytes === "number") {
        summary = `${res.bytes} ${tr("Б", "B")}`
      } else if (typeof res.content === "string") {
        const lines = res.content.split("\n").length
        summary = `${lines} ${tr("стр.", lines === 1 ? "line" : "lines")}`
      } else if (typeof res.status === "number") {
        failed = res.status >= 400
        summary = `HTTP ${res.status}`
      } else if (res.ok === true) {
        summary = tr("готово", "done")
      }
    } else if (resultRaw.trim()) {
      summary = truncateText(resultRaw, 36)
    }
  }

  let addedLines: number | undefined
  let removedLines: number | undefined
  if (
    !failed &&
    resultRaw !== null &&
    (WRITE_TOOL_NAMES.has(name) || EDIT_TOOL_NAMES.has(name) || DELETE_TOOL_NAMES.has(name))
  ) {
    if (res && Array.isArray(res.appliedFiles) && res.appliedFiles.length > 0) {
      const add = Number(res.totalAddedLines ?? 0) || 0
      const rem = Number(res.totalRemovedLines ?? 0) || 0
      if (add > 0 || rem > 0) {
        addedLines = add
        removedLines = rem
      }
    } else {
      const d = resolveToolDiffStats(name, args, res)
      if (d.addedLines > 0 || d.removedLines > 0) {
        addedLines = d.addedLines
        removedLines = d.removedLines
      }
    }
  }

  const rawReason = pickArgStr(args, "reason", "reasoning", "explanation", "intent", "thought", "summary")
  const descFallback = pickArgStr(args, "description")
  const reason =
    rawReason ||
    (descFallback && descFallback !== target && !target.startsWith(descFallback.slice(0, 32))
      ? descFallback
      : "")

  return { title, target, reason, summary, addedLines, removedLines, icon, failed, isPc, isSsh }
}

function isHostFilesystemPath(rawPath: string): boolean {
  const clean = String(rawPath || "").trim().replace(/\\/g, "/")
  if (!clean) return false
  if (clean === "/workspace" || clean.startsWith("/workspace/")) return false
  if (clean.startsWith("~/") || /^[a-zA-Z]:\//.test(clean)) return true
  if (clean.startsWith("/")) return true
  return /^(?:Users|home|Applications|Volumes|private|opt|var|tmp)\//.test(clean)
}

function normalizeOpenChangePath(rawPath: string): string {
  const clean = String(rawPath || "").trim().replace(/\\/g, "/")
  if (!clean) return ""
  if (clean.startsWith("/workspace/")) {
    return clean.slice("/workspace/".length).replace(/^\/+/, "")
  }
  if (!clean.startsWith("/") && /^(?:Users|home|Applications|Volumes|private|opt|var|tmp)\//.test(clean)) {
    return `/${clean}`
  }
  return clean
}

function normalizeDisplayChangePath(rawPath: string): string {
  return String(rawPath || "")
    .trim()
    .replace(/\\/g, "/")
    .replace(/^\/workspace\//, "")
    .replace(/^\.\//, "")
    .replace(/^\/+/, "")
}

function extractTurnWorkSummary(
  steps: TimelineStep[],
  assistantMsgs: SessionMessage[] = []
): TurnWorkSummary | null {
  const fileMap = new Map<string, TurnFileChange>()
  let commandsRun = 0
  let commandsFailed = 0
  let readsCount = 0
  let stepsCount = 0
  let errorsCount = 0

  // Prefer authoritative pre-turn -> post-turn sandbox diff stored by the Engine (covers ALL tools, shell, patches, scripts, subagents).
  let authoritativeChanges: Array<Record<string, unknown>> | null = null
  let authoritativeTotalChanged = 0
  let authoritativeTruncated = false
  for (let idx = assistantMsgs.length - 1; idx >= 0; idx--) {
    const u = (assistantMsgs[idx]?.usage || {}) as Record<string, unknown>
    if (Array.isArray(u.fileChanges)) {
      authoritativeChanges = u.fileChanges.filter(
        (item): item is Record<string, unknown> => Boolean(item) && typeof item === "object"
      )
      authoritativeTotalChanged =
        typeof u.totalChangedFiles === "number" && u.totalChangedFiles > authoritativeChanges.length
          ? u.totalChangedFiles
          : authoritativeChanges.length
      authoritativeTruncated = Boolean(u.fileChangesTruncated)
      break
    }
  }

  const hasAuthoritativeDiff = authoritativeChanges !== null
  if (authoritativeChanges) {
    for (const fc of authoritativeChanges) {
      const normKey = normalizeDisplayChangePath(String(fc.path || ""))
      if (!normKey) continue
      const rawAction = String(fc.action || "modified").toLowerCase()
      const action: TurnFileChange["action"] =
        rawAction === "created" || rawAction === "added"
          ? "created"
          : rawAction === "deleted"
            ? "deleted"
            : "modified"
      fileMap.set(normKey, {
        path: normKey,
        openPath: normKey,
        action,
        addedLines: Number(fc.addedLines || 0) || 0,
        removedLines: Number(fc.removedLines || 0) || 0,
        isPc: false,
        ...(fc.isBinary ? { isBinary: true } : {}),
      })
    }
  }

  for (const s of steps) {
    if (s.kind !== "tool" || s.status === "running" || s.status === "pending") continue
    const args = safeParseJson(s.argsRaw) || {}
    const res = safeParseJson(s.resultRaw)
    const isFailed =
      s.status === "error" ||
      res?.ok === false ||
      (typeof res?.exitCode === "number" && res.exitCode !== 0)
    stepsCount++
    if (isFailed) errorsCount++

    if (COMMAND_TOOL_NAMES.has(s.toolName)) {
      commandsRun++
      if (isFailed) commandsFailed++
      continue
    }

    if (READ_SEARCH_TOOL_NAMES.has(s.toolName)) {
      if (!isFailed) readsCount++
      continue
    }

    if (isFailed) continue

    const isWrite = WRITE_TOOL_NAMES.has(s.toolName)
    const isEdit = EDIT_TOOL_NAMES.has(s.toolName)
    const isDelete = DELETE_TOOL_NAMES.has(s.toolName)

    if (!isWrite && !isEdit && !isDelete) continue

    // When authoritative sandbox diff is present, only append out-of-sandbox PC Bridge or session temp edits from tool calls.
    if (hasAuthoritativeDiff && !s.isPc && s.toolName !== "session_temp_write") {
      continue
    }

    // Handle multi-file patch results (sandbox_apply_patch / pc_apply_patch)
    const patchFiles = res && Array.isArray(res.appliedFiles) ? res.appliedFiles : null
    if (patchFiles && patchFiles.length > 0) {
      for (const rawEntry of patchFiles) {
        if (!rawEntry || typeof rawEntry !== "object") continue
        const pf = rawEntry as Record<string, unknown>
        const rawPfPath = String(pf.path || "").trim()
        const normKey = normalizeDisplayChangePath(rawPfPath)
        if (!normKey) continue
        const actRaw = String(pf.action || "updated").toLowerCase()
        const action: TurnFileChange["action"] =
          actRaw === "added" || actRaw === "created"
            ? "created"
            : actRaw === "deleted"
              ? "deleted"
              : "modified"
        const add = Number(pf.addedLines || 0) || 0
        const rem = Number(pf.removedLines || 0) || 0
        const prev = fileMap.get(normKey)
        if (prev) {
          prev.addedLines += add
          prev.removedLines += rem
          if (action === "deleted") prev.action = "deleted"
        } else {
          const entryIsPc = s.isPc || isHostFilesystemPath(rawPfPath)
          fileMap.set(normKey, {
            path: normKey,
            openPath: entryIsPc ? normalizeOpenChangePath(rawPfPath) || normKey : normKey,
            action,
            addedLines: add,
            removedLines: rem,
            isPc: entryIsPc,
          })
        }
      }
      continue
    }

    const copiedObj =
      s.toolName === "pc_copy_to_sandbox" && res?.copiedToSandbox && typeof res.copiedToSandbox === "object"
        ? (res.copiedToSandbox as Record<string, unknown>)
        : null

    let rawPath = ""
    let openPath = ""
    if (s.toolName === "session_temp_write") {
      const fn = String(args.filename || res?.path || "").replace(/^[/\\]+/, "")
      rawPath = fn ? `temp/${fn}` : ""
      openPath = rawPath
    } else if (copiedObj && typeof copiedObj.path === "string") {
      rawPath = copiedObj.path
      openPath = copiedObj.path
    } else {
      rawPath =
        String(res?.path || "").trim() ||
        pickArgStr(args, "path", "Path", "TargetFile", "file_path", "filePath", "target")
      openPath =
        pickArgStr(args, "path", "Path", "TargetFile", "file_path", "filePath", "target") ||
        String(res?.path || "").trim()
    }
    if (!rawPath) continue

    const normKey = normalizeDisplayChangePath(rawPath)
    if (!normKey) continue
    const diffStats = resolveToolDiffStats(s.toolName, args, res)
    const fallbackAdded = diffStats.addedLines
    const removed = diffStats.removedLines
    const createdFlag = diffStats.created

    const action: TurnFileChange["action"] = isDelete
      ? "deleted"
      : createdFlag
        ? "created"
        : isWrite && !fileMap.has(normKey) && removed === 0
          ? "created"
          : "modified"

    const entryIsPc = s.isPc || (s.toolName !== "session_temp_write" && isHostFilesystemPath(openPath || rawPath))
    const resolvedOpenPath =
      s.toolName === "session_temp_write"
        ? openPath || normKey
        : entryIsPc
          ? normalizeOpenChangePath(openPath || rawPath) || normKey
          : normKey

    const prev = fileMap.get(normKey)
    if (prev) {
      prev.addedLines += fallbackAdded
      prev.removedLines += removed
      if (action === "deleted") prev.action = "deleted"
      else if (prev.action === "deleted" && isWrite) prev.action = "modified"
      if (entryIsPc && !prev.isPc) {
        prev.isPc = true
        prev.openPath = resolvedOpenPath
      }
    } else {
      fileMap.set(normKey, {
        path: normKey,
        openPath: resolvedOpenPath,
        action,
        addedLines: fallbackAdded,
        removedLines: removed,
        isPc: entryIsPc,
      })
    }
  }

  const files = Array.from(fileMap.values())
  const totalFilesCount = Math.max(files.length, authoritativeTotalChanged)
  if (files.length === 0 && commandsRun === 0) return null

  let totalAdded = 0
  let totalRemoved = 0
  for (const f of files) {
    totalAdded += f.addedLines
    totalRemoved += f.removedLines
  }

  return {
    files,
    totalFilesCount,
    ...(authoritativeTruncated ? { truncated: true } : {}),
    totalAdded,
    totalRemoved,
    commandsRun,
    commandsFailed,
    readsCount,
    stepsCount,
    errorsCount,
  }
}

/**
 * Groups flat session_messages (user / assistant / tool) into Antigravity & Claude Code style turns:
 * Each user prompt is followed by AT MOST ONE unified AgentTurn containing:
 *   1) Collapsible activity timeline (thinking + paired tool calls/results + intermediate notes)
 *   2) Single final answer (or error)
 *   3) Single footer action bar
 */
function buildLiveToolTimelineStep(liveTool: LiveToolEvent): Extract<TimelineStep, { kind: "tool" }> {
  const argsRaw = JSON.stringify(liveTool.args || {})
  const liveResultRaw = liveTool.resultRaw ?? null
  const desc = describeToolAction(liveTool.name, argsRaw, liveResultRaw)
  const liveStatus: "preparing" | "running" | "done" | "error" =
    liveTool.status === "error" || (liveTool.status === "done" && desc.failed)
      ? "error"
      : liveTool.status === "done"
        ? "done"
        : liveTool.status === "preparing"
          ? "preparing"
          : "running"
  let summary = liveStatus === "running" ? "" : desc.summary
  if (liveStatus === "preparing") {
    const parts: string[] = [tr("подготовка", "preparing")]
    if ((liveTool.streamingLines ?? 0) >= 2) {
      parts.push(`${liveTool.streamingLines} ${tr("стр", "ln")}`)
    }
    if ((liveTool.streamingChars ?? 0) >= 1024) {
      parts.push(`${((liveTool.streamingChars ?? 0) / 1024).toFixed(1)} ${tr("КБ", "KB")}`)
    } else if ((liveTool.streamingChars ?? 0) >= 80) {
      parts.push(`${liveTool.streamingChars} ${tr("Б", "B")}`)
    }
    summary = parts.join(" · ")
  }
  const resolvedTarget = desc.target || (liveTool.targetPreview ? truncateText(liveTool.targetPreview, 64) : "")
  const resolvedReason = desc.reason || liveTool.reasonPreview || ""
  return {
    kind: "tool",
    id: liveTool.toolCallId,
    toolName: liveTool.name,
    title: desc.title,
    target: resolvedTarget,
    ...(resolvedReason ? { reason: resolvedReason } : {}),
    summary,
    addedLines: liveStatus === "preparing" ? undefined : desc.addedLines,
    removedLines: liveStatus === "preparing" ? undefined : desc.removedLines,
    icon: desc.icon,
    status: liveStatus,
    argsRaw,
    resultRaw: liveResultRaw,
    ...(liveTool.contentPreview ? { streamingPreview: liveTool.contentPreview } : {}),
    ...(liveTool.rawPreview ? { rawPreview: liveTool.rawPreview } : {}),
    ...(liveTool.streamingChars !== undefined ? { streamingChars: liveTool.streamingChars } : {}),
    ...(liveTool.streamingLines !== undefined ? { streamingLines: liveTool.streamingLines } : {}),
    isPc: desc.isPc,
    isSsh: desc.isSsh,
  }
}

export function groupSessionMessages(
  messages: SessionMessage[],
  live: {
    sessionStatus?: string
    streamingThinking: string
    streamingText: string
    activeTool: LiveToolEvent | null
    activeTools?: Record<string, LiveToolEvent>
    liveStage?: LiveStageEvent | null
    sending?: boolean
    activeModel?: string
    activeEffort?: string
    activeHarness?: string
    runStartedAt?: number | null
  }
): ChatTimelineEntry[] {
  const entries: ChatTimelineEntry[] = []
  const activeToolList: LiveToolEvent[] = live.activeTools
    ? Object.values(live.activeTools)
    : live.activeTool
      ? [live.activeTool]
      : []
  const activeToolIds = new Set(
    activeToolList
      .filter((t) => t.status !== "done" && t.status !== "error")
      .map((t) => t.toolCallId)
  )
  const hasExplicitActiveTools = activeToolIds.size > 0
  const isSessionActive =
    live.sessionStatus === "running" ||
    live.sessionStatus === "awaiting_pc_approval" ||
    Boolean(live.sending) ||
    Boolean(live.liveStage) ||
    Boolean(live.streamingThinking) ||
    Boolean(live.streamingText) ||
    hasExplicitActiveTools

  let i = 0
  while (i < messages.length) {
    const m = messages[i]
    if (m.role === "user") {
      entries.push({ kind: "user", id: m.id, message: m })
      i++
      continue
    }

    // Collect consecutive non-user messages belonging to THIS single agent turn.
    // Split cleanly after a completed final assistant reply (no toolCalls, visible content, next msg not a tool result)
    // so if the user deletes a user message between two assistant replies, both replies stay distinct cards.
    const turnMsgs: SessionMessage[] = []
    while (i < messages.length && messages[i].role !== "user") {
      const cur = messages[i]
      turnMsgs.push(cur)
      i++
      if (
        cur.role === "assistant" &&
        (!cur.toolCalls || cur.toolCalls.length === 0) &&
        Boolean(cur.content?.trim()) &&
        i < messages.length &&
        messages[i].role !== "tool"
      ) {
        break
      }
    }

    const isLastBlock = i >= messages.length
    const isLiveTurn = isLastBlock && isSessionActive

    // Map tool result messages by toolCallId (and fallback queue by toolName)
    const toolResultById = new Map<string, SessionMessage>()
    const toolResultsByName = new Map<string, SessionMessage[]>()
    for (const tm of turnMsgs) {
      if (tm.role === "tool") {
        if (tm.toolCallId) {
          toolResultById.set(tm.toolCallId, tm)
        }
        const key = tm.toolName || "tool"
        const q = toolResultsByName.get(key) || []
        q.push(tm)
        toolResultsByName.set(key, q)
      }
    }
    const usedToolMsgIds = new Set<string>()

    const assistantMsgs = turnMsgs.filter((tm) => tm.role === "assistant")
    const firstAssistant = assistantMsgs[0] || turnMsgs[0] || null
    const lastAssistant = assistantMsgs[assistantMsgs.length - 1] || null

    // The final message is the last assistant message ONLY if it did not emit tool calls.
    // Never promote an EARLIER intermediate narration message ("I will now check files...") that was
    // followed by subsequent tool steps into the bottom final-answer bubble — keep every intermediate
    // narration inside `steps` in chronological order!
    // Only allow promoting `lastAssistant` itself when it is the very last message of a completed turn
    // (e.g. a final `ask_question` / `update_steps` call that has no later steps after it).
    const pureFinalMessage =
      lastAssistant && (!lastAssistant.toolCalls || lastAssistant.toolCalls.length === 0)
        ? lastAssistant
        : null
    const promotedTextMsg =
      !pureFinalMessage &&
      !isLiveTurn &&
      lastAssistant &&
      Boolean(lastAssistant.content && lastAssistant.content.trim()) &&
      turnMsgs[turnMsgs.length - 1]?.id === lastAssistant.id
        ? lastAssistant
        : null
    const finalMessage = pureFinalMessage || promotedTextMsg

    const steps: TimelineStep[] = []
    let turnModel = ""
    let turnEffort = ""
    let turnHarness = ""
    let inputTokens = 0
    let outputTokens = 0
    let cachedTokens = 0
    let costUsd = 0
    let sumLatencyMs = 0
    let turnDurationMs = 0
    let llmSteps = 0
    let accountLabel = ""
    const orchestratorRoles: string[] = []

    // Look back at the preceding user message timestamp as a fallback duration anchor
    const prevEntry = entries[entries.length - 1]
    const prevUserCreatedAt =
      prevEntry && prevEntry.kind === "user" ? new Date(prevEntry.message.createdAt).getTime() : 0

    for (let amIdx = 0; amIdx < assistantMsgs.length; amIdx++) {
      const am = assistantMsgs[amIdx]
      if (am.model) turnModel = am.model
      const u = (am.usage || {}) as Record<string, unknown>
      const rawIn = Number(u.inputTokens || 0)
      const rawOut = Number(u.outputTokens || 0)
      const rawCached = Number(u.cachedTokens || 0)
      const normIn = Math.max(rawIn, rawCached)
      const normCached = Math.min(rawCached, normIn)
      if (!(u.harnessToolCarrier === true && rawIn === 0 && rawOut === 0)) {
        llmSteps +=
          typeof u.llmCalls === "number" && Number.isFinite(u.llmCalls) && u.llmCalls > 0
            ? Math.round(u.llmCalls)
            : 1
      }
      inputTokens += normIn
      outputTokens += rawOut
      cachedTokens += normCached
      costUsd += Number(u.costUsd || 0)
      if (typeof u.avgLatencyMs === "number" && u.avgLatencyMs > 0) {
        const samples =
          typeof u.latencySamples === "number" && Number.isFinite(u.latencySamples) && u.latencySamples > 0
            ? Math.round(u.latencySamples)
            : 1
        sumLatencyMs += u.avgLatencyMs * samples
      } else {
        sumLatencyMs += Number(u.latencyMs || 0)
      }
      if (typeof u.turnDurationMs === "number" && u.turnDurationMs > 0) {
        turnDurationMs = u.turnDurationMs
      } else if (typeof u.durationMs === "number" && u.durationMs > 0) {
        turnDurationMs += u.durationMs
      }
      if (typeof u.accountLabel === "string" && u.accountLabel) accountLabel = u.accountLabel
      if (typeof u.reasoningEffort === "string" && u.reasoningEffort) turnEffort = u.reasoningEffort
      else if (typeof u.effort === "string" && u.effort) turnEffort = u.effort
      if (typeof u.harness === "string" && u.harness) turnHarness = u.harness
      else if (typeof u.harnessId === "string" && u.harnessId) turnHarness = u.harnessId
      else if (typeof u.runtime === "string" && u.runtime) turnHarness = u.runtime
      if (
        typeof u.orchestratorRoleLabel === "string" &&
        u.orchestratorRoleLabel &&
        !orchestratorRoles.includes(u.orchestratorRoleLabel)
      ) {
        orchestratorRoles.push(u.orchestratorRoleLabel)
      }

      const isFinalMsg = finalMessage !== null && am.id === finalMessage.id
      const hasLaterTurnMessages = finalMessage !== null || amIdx < assistantMsgs.length - 1
      const hasToolCalls = Boolean(am.toolCalls && am.toolCalls.length > 0)

      if (am.thinking && am.thinking.trim()) {
        steps.push({
          kind: "thinking",
          id: `${am.id}_think`,
          text: am.thinking.trim(),
        })
      }

      // Intermediate narration before tool calls goes INSIDE the timeline, NOT as a separate reply!
      if (!isFinalMsg && am.content && am.content.trim()) {
        steps.push({
          kind: "note",
          id: `${am.id}_note`,
          text: am.content.trim(),
        })
      }

      if (hasToolCalls && am.toolCalls) {
        for (const tc of am.toolCalls) {
          let resultMsg = tc.id ? toolResultById.get(tc.id) : undefined
          if (!resultMsg) {
            const q = toolResultsByName.get(tc.name)
            if (q) {
              resultMsg = q.find((candidate) => !usedToolMsgIds.has(candidate.id))
            }
          }
          if (resultMsg) usedToolMsgIds.add(resultMsg.id)

          const desc = describeToolAction(tc.name, tc.arguments, resultMsg ? resultMsg.content : null)
          const status: "pending" | "running" | "done" | "error" | "interrupted" = resultMsg
            ? desc.failed
              ? "error"
              : "done"
            : isLiveTurn
              ? !hasExplicitActiveTools || (tc.id && activeToolIds.has(tc.id))
                ? "running"
                : "pending"
              : hasLaterTurnMessages
                ? "done"
                : "interrupted"

          steps.push({
            kind: "tool",
            id: tc.id || `${am.id}_${tc.name}_${steps.length}`,
            toolName: tc.name,
            title: desc.title,
            target: desc.target,
            ...(desc.reason ? { reason: desc.reason } : {}),
            summary: desc.summary,
            addedLines: desc.addedLines,
            removedLines: desc.removedLines,
            icon: desc.icon,
            status,
            argsRaw: tc.arguments,
            resultRaw: resultMsg ? resultMsg.content : null,
            isPc: desc.isPc,
            isSsh: desc.isSsh,
          })
        }
      }
    }

    // Attach any orphan tool messages (rare edge case) cleanly inside the timeline
    for (const tm of turnMsgs) {
      if (tm.role === "tool" && !usedToolMsgIds.has(tm.id)) {
        const desc = describeToolAction(tm.toolName || "tool", "{}", tm.content)
        steps.push({
          kind: "tool",
          id: tm.id,
          toolName: tm.toolName || "tool",
          title: desc.title,
          target: desc.target,
          summary: desc.summary,
          icon: desc.icon,
          status: desc.failed ? "error" : "done",
          argsRaw: "{}",
          resultRaw: tm.content,
          isPc: desc.isPc,
          isSsh: desc.isSsh,
        })
      }
    }

    // Merge live streaming thinking / tool call onto the active last turn
    if (isLiveTurn) {
      if (live.streamingThinking.trim()) {
        steps.push({
          kind: "thinking",
          id: "live_thinking",
          text: live.streamingThinking.trim(),
          isLive: true,
        })
      }
      for (const liveTool of activeToolList) {
        if (!steps.some((s) => s.kind === "tool" && s.id === liveTool.toolCallId)) {
          steps.push(buildLiveToolTimelineStep(liveTool))
        }
      }
    }

    const finalText = finalMessage?.content || ""
    const finalUsage = (finalMessage?.usage || {}) as Record<string, unknown>
    const isErrorFinal =
      finalUsage.isError === true ||
      finalUsage.error === true ||
      finalText.startsWith("Error during agent execution:") ||
      finalText.startsWith("Ошибка выполнения:") ||
      finalText.startsWith("API Error:") ||
      finalText.startsWith("Google Antigravity отклонил") ||
      /^(?:Claude Code|Codex|OpenCode|Gemini CLI)\s+завершил/i.test(finalText.trim())
    const runningTool = [...steps].reverse().find((s) => s.kind === "tool" && s.status === "running")
    const liveStatusLabel =
      live.liveStage?.label ||
      (live.sessionStatus === "awaiting_pc_approval"
        ? tr("Ожидает подтверждения доступа к ПК...", "Awaiting PC access approval...")
        : runningTool && runningTool.kind === "tool"
          ? `${tr("Выполняет:", "Running:")} ${runningTool.title}${runningTool.target ? ` (${runningTool.target})` : ""}`
          : live.streamingThinking
            ? tr("Модель размышляет...", "Model is thinking...")
            : live.streamingText
              ? tr("Формирование ответа...", "Generating response...")
              : tr("Ожидание ответа от API...", "Waiting for API response..."))

    const finalCreatedAt = finalMessage ? new Date(finalMessage.createdAt).getTime() : 0
    const rawWallDelta =
      prevUserCreatedAt > 0 && finalCreatedAt > prevUserCreatedAt
        ? finalCreatedAt - prevUserCreatedAt
        : 0
    let fallbackDurationMs = 0
    if (rawWallDelta > 0 && rawWallDelta <= 15 * 60_000) {
      fallbackDurationMs = rawWallDelta
    } else {
      // Bound step gaps to 15 min so multi-day pauses/compactions don't show inflated timers (e.g. 2246m)
      let prevTs = prevUserCreatedAt > 0 ? prevUserCreatedAt : 0
      for (const tm of turnMsgs) {
        const curTs = Date.parse(tm.createdAt || "")
        if (Number.isFinite(curTs) && prevTs > 0 && curTs > prevTs) {
          const dt = curTs - prevTs
          if (dt <= 15 * 60_000) fallbackDurationMs += dt
        }
        if (Number.isFinite(curTs) && curTs > 0) prevTs = curTs
      }
    }
    const resolvedDurationMs = turnDurationMs || sumLatencyMs || fallbackDurationMs
    const firstMsgTs = firstAssistant?.createdAt ? Date.parse(firstAssistant.createdAt) : 0
    const resolvedCreatedAt =
      finalMessage?.createdAt ||
      lastAssistant?.createdAt ||
      firstAssistant?.createdAt ||
      (prevEntry?.kind === "user" ? prevEntry.message.createdAt : undefined)
    const liveStageModelMatch =
      (isLiveTurn && live.liveStage?.resolvedModel) ||
      (isLiveTurn && live.liveStage?.label?.startsWith("Модель: ")
        ? live.liveStage.label.slice("Модель: ".length).trim()
        : "")
    const resolvedModel =
      (turnModel && turnModel !== "auto" ? turnModel : "") ||
      liveStageModelMatch ||
      turnModel ||
      (isLiveTurn ? live.activeModel || "" : "")
    const resolvedEffort = turnEffort || (isLiveTurn ? live.activeEffort || "" : "")
    const resolvedHarness =
      turnHarness ||
      (live.activeHarness && live.activeHarness !== "vanilla" && live.activeHarness !== "native"
        ? live.activeHarness
        : "")
    const liveStartedAt = isLiveTurn
      ? live.runStartedAt ||
        (Number.isFinite(firstMsgTs) && firstMsgTs > 0 ? firstMsgTs : null) ||
        live.liveStage?.startedAt ||
        (prevUserCreatedAt > 0 ? prevUserCreatedAt : null)
      : null

    const nonCarrierAssistantCount = assistantMsgs.filter((am) => {
      const u = (am.usage || {}) as Record<string, unknown>
      return !(u.harnessToolCarrier === true && Number(u.inputTokens || 0) === 0 && Number(u.outputTokens || 0) === 0)
    }).length

    entries.push({
      kind: "agent_turn",
      id: firstAssistant?.id || `turn_${i}`,
      firstMessage: firstAssistant,
      finalMessage,
      steps,
      workSummary: extractTurnWorkSummary(steps, assistantMsgs),
      finalText,
      isErrorFinal,
      isLive: isLiveTurn,
      liveText: isLiveTurn ? live.streamingText : "",
      liveThinkingLength: isLiveTurn ? live.streamingThinking.length : 0,
      liveStatusLabel,
      liveStage: isLiveTurn ? live.liveStage || null : null,
      liveStartedAt,
      model: resolvedModel,
      effort: resolvedEffort || undefined,
      harness: resolvedHarness || undefined,
      createdAt: resolvedCreatedAt,
      metrics: {
        inputTokens,
        outputTokens,
        cachedTokens,
        costUsd,
        durationMs: resolvedDurationMs,
        llmSteps: llmSteps || nonCarrierAssistantCount,
        accountLabel,
        orchestratorRoles,
      },
    })
  }

  // If the user just sent a prompt and the session is running with no assistant messages yet,
  // immediately display a live agent turn indicator right below the user message!
  const lastEntry = entries[entries.length - 1]
  if (isSessionActive && (!lastEntry || lastEntry.kind === "user")) {
    const liveSteps: TimelineStep[] = []
    if (live.streamingThinking.trim()) {
      liveSteps.push({
        kind: "thinking",
        id: "live_thinking",
        text: live.streamingThinking.trim(),
        isLive: true,
      })
    }
    for (const liveTool of activeToolList) {
      liveSteps.push(buildLiveToolTimelineStep(liveTool))
    }
    const firstLiveTool = activeToolList[0]
    const liveStatusLabel =
      live.liveStage?.label ||
      (live.sessionStatus === "awaiting_pc_approval"
        ? tr("Ожидает подтверждения доступа к ПК...", "Awaiting PC access approval...")
        : firstLiveTool
          ? `${tr("Выполняет:", "Running:")} ${describeToolAction(firstLiveTool.name, JSON.stringify(firstLiveTool.args || {}), null).title}`
          : live.streamingThinking
            ? tr("Модель размышляет...", "Model is thinking...")
            : live.streamingText
              ? tr("Формирование ответа...", "Generating response...")
              : tr("Ожидание ответа от API...", "Waiting for API response..."))

    const lastUserTs =
      lastEntry && lastEntry.kind === "user" ? Date.parse(lastEntry.message.createdAt) : 0
    const pendingStartedAt =
      live.runStartedAt ||
      live.liveStage?.startedAt ||
      (Number.isFinite(lastUserTs) && lastUserTs > 0 ? lastUserTs : null)
    const pendingHarness =
      live.activeHarness && live.activeHarness !== "vanilla" && live.activeHarness !== "native"
        ? live.activeHarness
        : undefined

    const pendingStageModel =
      live.liveStage?.resolvedModel ||
      (live.liveStage?.label?.startsWith("Модель: ")
        ? live.liveStage.label.slice("Модель: ".length).trim()
        : "")

    entries.push({
      kind: "agent_turn",
      id: "live_pending_turn",
      firstMessage: null,
      finalMessage: null,
      steps: liveSteps,
      workSummary: null,
      finalText: "",
      isErrorFinal: false,
      isLive: true,
      liveText: live.streamingText,
      liveThinkingLength: live.streamingThinking.length,
      liveStatusLabel,
      liveStage: live.liveStage || null,
      liveStartedAt: pendingStartedAt,
      model: pendingStageModel || live.activeModel || "",
      effort: live.activeEffort || undefined,
      harness: pendingHarness,
      createdAt: pendingStartedAt ? new Date(pendingStartedAt).toISOString() : undefined,
      metrics: {
        inputTokens: 0,
        outputTokens: 0,
        cachedTokens: 0,
        costUsd: 0,
        durationMs: 0,
        llmSteps: 0,
        accountLabel: "",
        orchestratorRoles: [],
      },
    })
  }

  return entries
}

export interface LiveOverlayState {
  sessionStatus?: string
  streamingThinking: string
  streamingText: string
  activeTool: LiveToolEvent | null
  activeTools?: Record<string, LiveToolEvent>
  liveStage?: LiveStageEvent | null
  liveMetrics?: LiveTurnMetrics | null
  sending?: boolean
  activeModel?: string
  activeEffort?: string
  activeHarness?: string
  runStartedAt?: number | null
}

/**
 * O(1) live streaming overlay on top of already-grouped committed timeline entries.
 * Preserves 100% object reference equality for every historical turn so React.memo
 * skips re-rendering all completed turns on every streaming delta / stage tick!
 */
export function applyLiveOverlayToEntries(
  committedEntries: ChatTimelineEntry[],
  live: LiveOverlayState
): ChatTimelineEntry[] {
  const activeToolList: LiveToolEvent[] = live.activeTools
    ? Object.values(live.activeTools)
    : live.activeTool
      ? [live.activeTool]
      : []
  const activeToolIds = new Set(
    activeToolList
      .filter((t) => t.status !== "done" && t.status !== "error")
      .map((t) => t.toolCallId)
  )
  const isSessionActive =
    live.sessionStatus === "running" ||
    live.sessionStatus === "awaiting_pc_approval" ||
    Boolean(live.sending) ||
    Boolean(live.liveStage) ||
    Boolean(live.streamingThinking) ||
    Boolean(live.streamingText) ||
    activeToolIds.size > 0

  if (!isSessionActive) {
    return committedEntries
  }

  const lastEntry = committedEntries[committedEntries.length - 1]
  // Attach live overlay onto the last entry ONLY if it's an agent_turn whose finalMessage hasn't sealed a separate reply
  // (or it's currently still executing tool steps / thinking in the active turn)
  if (lastEntry && lastEntry.kind === "agent_turn") {
    const steps: TimelineStep[] = [...lastEntry.steps]
    // Mark matching committed tool steps that are still active as running
    for (let idx = 0; idx < steps.length; idx++) {
      const s = steps[idx]
      if (s.kind === "tool" && activeToolIds.has(s.id) && s.status !== "running") {
        steps[idx] = { ...s, status: "running" }
      }
    }
    if (live.streamingThinking.trim()) {
      steps.push({
        kind: "thinking",
        id: "live_thinking",
        text: live.streamingThinking.trim(),
        isLive: true,
      })
    }
    for (const liveTool of activeToolList) {
      if (!steps.some((s) => s.kind === "tool" && s.id === liveTool.toolCallId)) {
        steps.push(buildLiveToolTimelineStep(liveTool))
      }
    }

    const runningTool = [...steps].reverse().find((s) => s.kind === "tool" && s.status === "running")
    const liveStatusLabel =
      live.liveStage?.label ||
      (live.sessionStatus === "awaiting_pc_approval"
        ? tr("Ожидает подтверждения доступа к ПК...", "Awaiting PC access approval...")
        : runningTool && runningTool.kind === "tool"
          ? `${tr("Выполняет:", "Running:")} ${runningTool.title}${runningTool.target ? ` (${runningTool.target})` : ""}`
          : live.streamingThinking
            ? tr("Модель размышляет...", "Model is thinking...")
            : live.streamingText
              ? tr("Формирование ответа...", "Generating response...")
              : tr("Ожидание ответа от API...", "Waiting for API response..."))

    const liveStageModelMatch =
      live.liveStage?.resolvedModel ||
      (live.liveStage?.label?.startsWith("Модель: ")
        ? live.liveStage.label.slice("Модель: ".length).trim()
        : "")
    const resolvedModel =
      (lastEntry.model && lastEntry.model !== "auto" ? lastEntry.model : "") ||
      liveStageModelMatch ||
      lastEntry.model ||
      live.activeModel ||
      ""
    const firstMsgTs = lastEntry.firstMessage?.createdAt ? Date.parse(lastEntry.firstMessage.createdAt) : 0
    const prevEntry = committedEntries[committedEntries.length - 2]
    const prevUserCreatedAt =
      prevEntry && prevEntry.kind === "user" ? Date.parse(prevEntry.message.createdAt) : 0
    const liveStartedAt =
      live.runStartedAt ||
      (Number.isFinite(firstMsgTs) && firstMsgTs > 0 ? firstMsgTs : null) ||
      live.liveStage?.startedAt ||
      (Number.isFinite(prevUserCreatedAt) && prevUserCreatedAt > 0 ? prevUserCreatedAt : null)

    const lm = live.liveMetrics
    const mergedMetrics = lm
      ? {
          ...lastEntry.metrics,
          inputTokens: Math.max(lastEntry.metrics.inputTokens, lm.inputTokens || 0),
          outputTokens: Math.max(lastEntry.metrics.outputTokens, lm.outputTokens || 0),
          cachedTokens: Math.max(lastEntry.metrics.cachedTokens, lm.cachedTokens || 0),
          costUsd: Math.max(lastEntry.metrics.costUsd, lm.costUsd || 0),
          llmSteps: Math.max(lastEntry.metrics.llmSteps, lm.llmSteps || 0),
          accountLabel: lastEntry.metrics.accountLabel || lm.accountLabel || "",
        }
      : lastEntry.metrics

    const hasRunningTools = activeToolIds.size > 0
    const isToolPhase =
      hasRunningTools ||
      live.liveStage?.phase === "tool" ||
      live.liveStage?.phase === "tool_running" ||
      live.liveStage?.phase === "preparing_tool"
    // If tools are actively running/preparing while live text arrived earlier, render that text
    // as an intermediate note step inside the timeline instead of showing it as the final answer bubble!
    if (isToolPhase && live.streamingText.trim()) {
      steps.push({
        kind: "note",
        id: "live_note",
        text: live.streamingText.trim(),
        isLive: true,
      })
    }
    const nextLast: Extract<ChatTimelineEntry, { kind: "agent_turn" }> = {
      ...lastEntry,
      steps,
      isLive: true,
      liveText: isToolPhase ? "" : live.streamingText,
      liveThinkingLength: live.streamingThinking.length,
      liveStatusLabel,
      liveStage: live.liveStage || null,
      liveStartedAt,
      model: resolvedModel,
      effort: lastEntry.effort || live.activeEffort || undefined,
      metrics: mergedMetrics,
    }
    return [...committedEntries.slice(0, -1), nextLast]
  }

  // Otherwise append a fresh pending live agent turn card right below the last user message
  const liveSteps: TimelineStep[] = []
  if (live.streamingThinking.trim()) {
    liveSteps.push({
      kind: "thinking",
      id: "live_thinking",
      text: live.streamingThinking.trim(),
      isLive: true,
    })
  }
  const hasPendingTools = activeToolList.length > 0
  if (hasPendingTools && live.streamingText.trim()) {
    liveSteps.push({
      kind: "note",
      id: "live_note",
      text: live.streamingText.trim(),
      isLive: true,
    })
  }
  for (const liveTool of activeToolList) {
    liveSteps.push(buildLiveToolTimelineStep(liveTool))
  }
  const firstLiveTool = activeToolList[0]
  const liveStatusLabel =
    live.liveStage?.label ||
    (live.sessionStatus === "awaiting_pc_approval"
      ? tr("Ожидает подтверждения доступа к ПК...", "Awaiting PC access approval...")
      : firstLiveTool
        ? `${tr("Выполняет:", "Running:")} ${describeToolAction(firstLiveTool.name, JSON.stringify(firstLiveTool.args || {}), null).title}`
        : live.streamingThinking
          ? tr("Модель размышляет...", "Model is thinking...")
          : live.streamingText
            ? tr("Формирование ответа...", "Generating response...")
            : tr("Ожидание ответа от API...", "Waiting for API response..."))

  const lastUserTs =
    lastEntry && lastEntry.kind === "user" ? Date.parse(lastEntry.message.createdAt) : 0
  const pendingStartedAt =
    live.runStartedAt ||
    live.liveStage?.startedAt ||
    (Number.isFinite(lastUserTs) && lastUserTs > 0 ? lastUserTs : null)
  const pendingHarness =
    live.activeHarness && live.activeHarness !== "vanilla" && live.activeHarness !== "native"
      ? live.activeHarness
      : undefined
  const pendingStageModel =
    live.liveStage?.resolvedModel ||
    (live.liveStage?.label?.startsWith("Модель: ")
      ? live.liveStage.label.slice("Модель: ".length).trim()
      : "")

  return [
    ...committedEntries,
    {
      kind: "agent_turn",
      id: "live_pending_turn",
      firstMessage: null,
      finalMessage: null,
      steps: liveSteps,
      workSummary: null,
      finalText: "",
      isErrorFinal: false,
      isLive: true,
      liveText: hasPendingTools ? "" : live.streamingText,
      liveThinkingLength: live.streamingThinking.length,
      liveStatusLabel,
      liveStage: live.liveStage || null,
      liveStartedAt: pendingStartedAt,
      model: pendingStageModel || live.activeModel || "",
      effort: live.activeEffort || undefined,
      harness: pendingHarness,
      createdAt: pendingStartedAt ? new Date(pendingStartedAt).toISOString() : undefined,
      metrics: {
        inputTokens: live.liveMetrics?.inputTokens || 0,
        outputTokens: live.liveMetrics?.outputTokens || 0,
        cachedTokens: live.liveMetrics?.cachedTokens || 0,
        costUsd: live.liveMetrics?.costUsd || 0,
        durationMs: 0,
        llmSteps: live.liveMetrics?.llmSteps || 0,
        accountLabel: live.liveMetrics?.accountLabel || "",
        orchestratorRoles: [],
      },
    },
  ]
}

const LiveStageElapsed = memo(function LiveStageElapsed({ anchor }: { anchor?: number | null }) {
  const [elapsedMs, setElapsedMs] = useState(() => (anchor ? Math.max(0, Date.now() - anchor) : 0))
  useEffect(() => {
    if (!anchor) {
      setElapsedMs(0)
      return
    }
    const tick = () => setElapsedMs(Math.max(0, Date.now() - anchor))
    tick()
    const id = setInterval(tick, 500)
    return () => clearInterval(id)
  }, [anchor])
  const label = elapsedMs >= 300 ? formatDurationMs(elapsedMs) : ""
  if (!label) return null
  return <span className="font-mono text-[10px] text-zinc-400">{label}</span>
})

const LiveTurnElapsed = memo(function LiveTurnElapsed({
  anchor,
  title,
}: {
  anchor: number
  title: string
}) {
  const [elapsedMs, setElapsedMs] = useState(() => Math.max(0, Date.now() - anchor))
  useEffect(() => {
    const tick = () => setElapsedMs(Math.max(0, Date.now() - anchor))
    tick()
    const id = setInterval(tick, 500)
    return () => clearInterval(id)
  }, [anchor])
  return (
    <span className="inline-flex items-center gap-0.5 text-zinc-300" title={title}>
      <Clock className="w-2.5 h-2.5 text-violet-400" />
      {formatLiveElapsedMs(elapsedMs)}
    </span>
  )
})

const LiveThinkingPulse = memo(function LiveThinkingPulse({
  textLength,
}: {
  textLength: number
}) {
  const { L } = useI18n()
  const lastChangeRef = useRef<number>(Date.now())
  const [idleSec, setIdleSec] = useState(0)

  useEffect(() => {
    lastChangeRef.current = Date.now()
    setIdleSec(0)
  }, [textLength])

  useEffect(() => {
    const id = setInterval(() => {
      const s = Math.floor((Date.now() - lastChangeRef.current) / 1000)
      setIdleSec(s)
    }, 1000)
    return () => clearInterval(id)
  }, [])

  if (idleSec < 8) return null
  return (
    <div className="mt-2 pt-1.5 border-t border-violet-500/15 flex items-center gap-2 text-[10px] font-sans text-violet-300/80">
      <Loader2 className="w-3 h-3 text-violet-400 animate-spin shrink-0" />
      <span>
        {L(
          "Модель продолжает генерацию следующего шага / кода...",
          "Model is still generating the next step / code..."
        )}
      </span>
      <span className="ml-auto font-mono text-violet-300/60">{idleSec}s</span>
    </div>
  )
})

interface StepMediaPreview {
  mimeType: string
  dataUrl?: string
  path?: string
  size?: number
  isPc?: boolean
}

interface StructuredStepView {
  command?: {
    cmd: string
    cwd?: string
    exitCode?: number | null
    output?: string
    durationMs?: number
  }
  media?: StepMediaPreview
  fileBody?: {
    label: string
    path?: string
    text: string
  }
  listItems?: {
    label: string
    items: string[]
    total?: number
  }
  errorText?: string
}

function extractStepMediaPreview(step: Extract<TimelineStep, { kind: "tool" }>): StepMediaPreview | null {
  if (!step.resultRaw) return null
  if (
    !step.resultRaw.includes('"media"') &&
    !step.resultRaw.includes('"mode":"media"') &&
    !step.resultRaw.includes('"mode": "media"') &&
    !step.resultRaw.includes("Visual media loaded natively")
  ) {
    return null
  }
  const args = safeParseJson(step.argsRaw) || {}
  const res = safeParseJson(step.resultRaw)
  if (!res) return null
  const resData =
    res.data && typeof res.data === "object" && !Array.isArray(res.data)
      ? (res.data as Record<string, unknown>)
      : null
  const rawMedia =
    (resData?.media && typeof resData.media === "object" ? (resData.media as Record<string, unknown>) : null) ||
    (res.media && typeof res.media === "object" ? (res.media as Record<string, unknown>) : null)
  const contentStr =
    (typeof resData?.content === "string" && resData.content) ||
    (typeof res.content === "string" && res.content) ||
    ""
  const isMediaMode = resData?.mode === "media" || res.mode === "media"
  const placeholderMatch = contentStr.match(
    /\[(?:Visual )?media loaded natively[^:]*:\s*(.+?)\s*\(([^,)]+)(?:,\s*[^)]+)?\)\]/i
  )
  if (!rawMedia && !isMediaMode && !placeholderMatch) return null
  const mimeType =
    (typeof rawMedia?.mimeType === "string" && rawMedia.mimeType.trim()) ||
    (placeholderMatch?.[2]?.trim() || "application/octet-stream")
  const dataUrl =
    typeof rawMedia?.dataUrl === "string" && rawMedia.dataUrl.startsWith("data:")
      ? rawMedia.dataUrl
      : undefined
  const path =
    (typeof resData?.path === "string" && resData.path) ||
    (typeof res.path === "string" && res.path) ||
    pickArgStr(args, "path", "filename", "file_path") ||
    placeholderMatch?.[1]?.trim() ||
    undefined
  const size =
    typeof resData?.size === "number"
      ? resData.size
      : typeof res.size === "number"
        ? res.size
        : undefined
  return {
    mimeType,
    dataUrl,
    path,
    size,
    isPc: step.isPc,
  }
}

function ToolMediaPreviewCard({
  media,
  compact = false,
  onOpenLightbox,
  onOpenFile,
}: {
  media: StepMediaPreview
  compact?: boolean
  onOpenLightbox?: (img: { src: string; name: string }) => void
  onOpenFile?: (path: string, isPc?: boolean) => void
}) {
  const { L } = useI18n()
  const [resolvedSrc, setResolvedSrc] = useState<string | null>(media.dataUrl || null)
  const [resolvedMime, setResolvedMime] = useState<string>(media.mimeType)
  const [loadingDisk, setLoadingDisk] = useState(false)
  const [diskFailed, setDiskFailed] = useState(false)

  useEffect(() => {
    if (media.dataUrl) {
      setResolvedSrc(media.dataUrl)
      setResolvedMime(media.mimeType)
      setDiskFailed(false)
      return
    }
    if (!media.path || !media.isPc || !window.lessgravityDesktop?.readLocalFile) return
    let cancelled = false
    setLoadingDisk(true)
    window.lessgravityDesktop
      .readLocalFile({ rawPath: media.path })
      .then((res) => {
        if (cancelled) return
        if (res.ok && res.base64) {
          const mime = res.mimeType || media.mimeType || "application/octet-stream"
          setResolvedMime(mime)
          setResolvedSrc(`data:${mime};base64,${res.base64}`)
          setDiskFailed(false)
        } else {
          setDiskFailed(true)
        }
      })
      .catch(() => {
        if (!cancelled) setDiskFailed(true)
      })
      .finally(() => {
        if (!cancelled) setLoadingDisk(false)
      })
    return () => {
      cancelled = true
    }
  }, [media.dataUrl, media.path, media.isPc, media.mimeType])

  const fileName = media.path ? media.path.split(/[\\/]/).filter(Boolean).pop() || media.path : "media"
  const isImage = resolvedMime.startsWith("image/")
  const isVideo = resolvedMime.startsWith("video/")
  const isAudio = resolvedMime.startsWith("audio/")
  const isPdf = resolvedMime === "application/pdf"

  if (compact) {
    if (!isImage || !resolvedSrc) return null
    return (
      <div className="border-t border-white/[0.05] bg-[#07080f]/80 px-2.5 py-2 flex items-center">
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation()
            if (onOpenLightbox) {
              onOpenLightbox({ src: resolvedSrc, name: fileName })
            } else if (media.path && onOpenFile) {
              onOpenFile(media.path, media.isPc)
            }
          }}
          onContextMenu={(event) =>
            openContextMenu(
              event,
              [
                {
                  label: L("Копировать изображение", "Copy image"),
                  icon: <Copy className="w-3.5 h-3.5" />,
                  onSelect: () => copyImageFromSrc(resolvedSrc),
                },
                {
                  label: L("Скачать", "Download"),
                  icon: <Download className="w-3.5 h-3.5" />,
                  onSelect: () => downloadFromSrc(resolvedSrc, fileName),
                },
              ],
              { title: fileName }
            )
          }
          className="group/thumb relative rounded-lg overflow-hidden border border-white/[0.1] bg-black/40 hover:border-white/[0.25] transition cursor-zoom-in shrink-0"
          title={fileName}
        >
          <img
            src={resolvedSrc}
            alt={fileName}
            className="h-20 max-w-[180px] object-contain block"
          />
        </button>
      </div>
    )
  }

  return (
    <div className="rounded-lg border border-white/[0.08] bg-[#06070d] overflow-hidden font-sans p-2.5">
        {loadingDisk && !resolvedSrc && (
          <div className="flex items-center gap-2 text-xs text-zinc-400 py-2">
            <Loader2 className="w-3.5 h-3.5 animate-spin text-zinc-400" />
          </div>
        )}

        {isImage && resolvedSrc && (
          <div className="flex flex-col items-start gap-1.5">
            <button
              type="button"
              onClick={() => {
                if (onOpenLightbox) {
                  onOpenLightbox({ src: resolvedSrc, name: fileName })
                } else if (media.path && onOpenFile) {
                  onOpenFile(media.path, media.isPc)
                }
              }}
              onContextMenu={(event) =>
                openContextMenu(
                  event,
                  [
                    {
                      label: L("Копировать изображение", "Copy image"),
                      icon: <Copy className="w-3.5 h-3.5" />,
                      onSelect: () => copyImageFromSrc(resolvedSrc),
                    },
                    {
                      label: L("Скачать", "Download"),
                      icon: <Download className="w-3.5 h-3.5" />,
                      onSelect: () => downloadFromSrc(resolvedSrc, fileName),
                    },
                  ],
                  { title: fileName }
                )
              }
              className="rounded-lg overflow-hidden border border-white/[0.1] bg-black/50 hover:border-white/[0.25] transition cursor-zoom-in"
              title={fileName}
            >
              <img
                src={resolvedSrc}
                alt={fileName}
                className="max-h-[420px] max-w-full object-contain block"
              />
            </button>
          </div>
        )}

        {isVideo && resolvedSrc && (
          <video
            src={resolvedSrc}
            controls
            preload="metadata"
            className="max-h-[380px] max-w-full rounded-lg border border-white/[0.1] bg-black"
          />
        )}

        {isAudio && resolvedSrc && (
          <audio src={resolvedSrc} controls className="w-full max-w-md" />
        )}

        {isPdf && (
          <div className="flex items-center justify-between gap-3 py-1 text-xs text-zinc-200">
            <div className="flex items-center gap-2 min-w-0">
              <FileText className="w-4 h-4 text-rose-400 shrink-0" />
              <span className="truncate font-mono">{fileName}</span>
            </div>
            {resolvedSrc && (
              <a
                href={resolvedSrc}
                download={fileName}
                className="px-2 py-1 rounded-md bg-white/[0.08] hover:bg-white/[0.15] text-[11px] text-zinc-100 shrink-0"
              >
                {L("Скачать PDF", "Download PDF")}
              </a>
            )}
          </div>
        )}

        {!resolvedSrc && !loadingDisk && diskFailed && (
          <div className="flex items-center gap-2 text-xs text-zinc-400 py-1">
            <ImageIcon className="w-3.5 h-3.5 text-zinc-500 shrink-0" />
            <span className="truncate font-mono">{fileName}</span>
          </div>
        )}
    </div>
  )
}

function sanitizeJsonForDisplay(raw: string): string {
  if (!raw || !raw.includes("data:")) return raw
  return raw.replace(/"data:([^";]+);base64,[A-Za-z0-9+/=]{120,}"/g, (m, mime: string) => {
    const approxKb = Math.max(1, Math.round((m.length * 0.75) / 1024))
    return `"[inline ${mime} · ~${approxKb} KB]"`
  })
}

function extractStructuredStepView(
  step: Extract<TimelineStep, { kind: "tool" }>
): StructuredStepView | null {
  const args = safeParseJson(step.argsRaw) || {}
  const res = safeParseJson(step.resultRaw)
  const resData =
    res?.data && typeof res.data === "object" && !Array.isArray(res.data)
      ? (res.data as Record<string, unknown>)
      : null
  const cleanName = normalizeToolName(step.toolName)
  const view: StructuredStepView = {}

  if (res && (res.ok === false || (typeof res.error === "string" && res.error.trim()))) {
    view.errorText = String(res.error || tr("Ошибка выполнения шага", "Step execution failed"))
  }

  // 1. Terminal / shell commands
  if (COMMAND_TOOL_NAMES.has(step.toolName) || COMMAND_TOOL_NAMES.has(cleanName)) {
    const cmd = pickArgStr(args, "command", "CommandLine", "cmd", "input")
    const cwd =
      (typeof res?.cwd === "string" && res.cwd) ||
      (typeof resData?.cwd === "string" && resData.cwd) ||
      pickArgStr(args, "cwd")
    const exitCode =
      typeof res?.exitCode === "number"
        ? res.exitCode
        : typeof resData?.exitCode === "number"
          ? resData.exitCode
          : null
    const durationMs =
      typeof res?.durationMs === "number"
        ? res.durationMs
        : typeof resData?.durationMs === "number"
          ? resData.durationMs
          : undefined
    const rawOut =
      (typeof res?.output === "string" && res.output) ||
      (typeof resData?.output === "string" && resData.output) ||
      [
        typeof res?.stdout === "string" ? res.stdout : typeof resData?.stdout === "string" ? resData.stdout : "",
        typeof res?.stderr === "string" ? res.stderr : typeof resData?.stderr === "string" ? resData.stderr : "",
      ]
        .filter(Boolean)
        .join("\n")
    if (cmd || rawOut) {
      view.command = {
        cmd,
        ...(cwd ? { cwd } : {}),
        exitCode,
        ...(rawOut ? { output: rawOut } : {}),
        ...(durationMs !== undefined ? { durationMs } : {}),
      }
    }
  }

  // 1.5 Multimodal media preview (images, video, audio, PDF sent natively to LLM)
  const stepMedia = extractStepMediaPreview(step)
  if (stepMedia) {
    view.media = stepMedia
  }

  // 2. File reads / temp writes / web fetch content
  if (!view.command && !view.media) {
    const readContent =
      (typeof resData?.content === "string" && resData.content) ||
      (typeof res?.content === "string" && res.content) ||
      (typeof res?.text === "string" && res.text) ||
      ""
    if (readContent) {
      view.fileBody = {
        label: tr("Содержимое", "Content"),
        path: pickArgStr(args, "path", "filename", "url", "file_path") || undefined,
        text: readContent.length > 16_000 ? `${readContent.slice(0, 16_000)}\n…` : readContent,
      }
    } else if (
      (cleanName === "sandbox_write_file" ||
        cleanName === "pc_write_file" ||
        cleanName === "write_file" ||
        cleanName === "session_temp_write") &&
      typeof args.content === "string" &&
      args.content
    ) {
      view.fileBody = {
        label: tr("Записанное содержимое", "Written content"),
        path: pickArgStr(args, "path", "filename", "file_path") || undefined,
        text: args.content.length > 16_000 ? `${args.content.slice(0, 16_000)}\n…` : args.content,
      }
    }
  }

  // 3. Search / grep / glob / directory listing
  const rawMatches = Array.isArray(resData?.matches)
    ? resData!.matches
    : Array.isArray(res?.matches)
      ? res!.matches
      : null
  const rawFiles = Array.isArray(resData?.files)
    ? resData!.files
    : Array.isArray(res?.files)
      ? res!.files
      : Array.isArray(resData?.entries)
        ? resData!.entries
        : Array.isArray(res?.entries)
          ? res!.entries
          : null
  if (rawMatches && rawMatches.length > 0) {
    const items = rawMatches.slice(0, 40).map((m) => {
      if (typeof m === "string") return m
      if (m && typeof m === "object") {
        const obj = m as Record<string, unknown>
        const loc = [obj.path || obj.file, obj.line != null ? `:${obj.line}` : ""].filter(Boolean).join("")
        const txt = typeof obj.text === "string" ? obj.text.trim() : typeof obj.content === "string" ? obj.content.trim() : ""
        return loc && txt ? `${loc}  ${txt}` : loc || txt || JSON.stringify(obj)
      }
      return String(m)
    })
    view.listItems = {
      label: tr("Совпадения", "Matches"),
      items,
      total: rawMatches.length,
    }
  } else if (rawFiles && rawFiles.length > 0) {
    const items = rawFiles.slice(0, 50).map((f) => {
      if (typeof f === "string") return f
      if (f && typeof f === "object") {
        const obj = f as Record<string, unknown>
        const name = String(obj.path || obj.name || "")
        const kind = obj.type === "directory" || obj.isDir ? "/" : ""
        return `${name}${kind}`
      }
      return String(f)
    })
    view.listItems = {
      label: tr("Файлы", "Files"),
      items,
      total: rawFiles.length,
    }
  }

  if (!view.command && !view.fileBody && !view.listItems && !view.errorText) {
    return null
  }
  return view
}

function ToolActionIcon({ kind }: { kind: ToolIconKind }) {
  const cls = "w-3.5 h-3.5 shrink-0 text-zinc-400"
  switch (kind) {
    case "folder":
      return <FolderOpen className={cls} />
    case "read":
      return <FileText className={cls} />
    case "write":
      return <FilePlus2 className={cls} />
    case "edit":
      return <FilePenLine className={cls} />
    case "delete":
      return <Trash2 className={cls} />
    case "terminal":
      return <Terminal className={cls} />
    case "search":
      return <Search className={cls} />
    case "web":
      return <Globe className={cls} />
    case "plan":
      return <ListTodo className="w-3.5 h-3.5 shrink-0 text-violet-400" />
    default:
      return <Cpu className={cls} />
  }
}

interface AgentTurnCardProps {
  turn: Extract<ChatTimelineEntry, { kind: "agent_turn" }>
  copiedId: string | null
  busyId: string | null
  onCopy: (id: string, text: string) => void
  onRegenerate: (msg: SessionMessage) => void
  onRevert: (msg: SessionMessage) => void
  onDelete?: (msg: SessionMessage) => void
  onFork?: (msg: SessionMessage) => void
  onOpenFile?: (path: string, isPc?: boolean) => void
  onOpenLightbox?: (img: { src: string; name: string }) => void
  onInspectSubagent?: (subagentId: string) => void
}

function StageIcon({ phase }: { phase?: string }) {
  switch (phase) {
    case "awaiting_approval":
      return <ShieldAlert className="w-3.5 h-3.5 text-amber-400 animate-pulse shrink-0" />
    case "thinking":
      return <Brain className="w-3.5 h-3.5 text-violet-400 animate-pulse shrink-0" />
    case "writing":
      return <Sparkles className="w-3.5 h-3.5 text-cyan-400 animate-pulse shrink-0" />
    case "waiting_api":
      return <Globe className="w-3.5 h-3.5 text-indigo-400 animate-pulse shrink-0" />
    case "retrying":
    case "api_retry":
      return <RefreshCw className="w-3.5 h-3.5 text-amber-300 shrink-0" />
    case "compacting":
      return <Layers className="w-3.5 h-3.5 text-cyan-300 animate-pulse shrink-0" />
    case "tool":
    case "tool_running":
      return <Terminal className="w-3.5 h-3.5 text-cyan-400 animate-pulse shrink-0" />
    case "init":
      return <Cpu className="w-3.5 h-3.5 text-violet-300 shrink-0" />
    default:
      return null
  }
}

const AgentTurnCardInner = function AgentTurnCard({
  turn,
  copiedId,
  busyId,
  onCopy,
  onRegenerate,
  onRevert,
  onDelete,
  onFork,
  onOpenFile,
  onOpenLightbox,
  onInspectSubagent,
}: AgentTurnCardProps) {
  const { L, locale } = useI18n()
  useDisplayCurrency()
  const [uiPrefs, setUiPrefs] = useState<UiPreferences>(() => readLocalUiPreferences())
  useEffect(() => {
    const sync = () => setUiPrefs(readLocalUiPreferences())
    window.addEventListener("lg:ui-prefs-changed", sync)
    return () => window.removeEventListener("lg:ui-prefs-changed", sync)
  }, [])
  const hasToolSteps = turn.steps.some((s) => s.kind === "tool" || s.kind === "note")
  const hasThinkingOnly = turn.steps.length > 0 && !hasToolSteps
  const [timelineOpen, setTimelineOpen] = useState<boolean>(
    () => turn.isLive || (uiPrefs.autoExpandThinking && hasThinkingOnly)
  )
  const [expandedSteps, setExpandedSteps] = useState<Record<string, boolean>>({})
  const [showAllFiles, setShowAllFiles] = useState(false)
  const liveTurnMountAnchorRef = useRef<number>(Date.now())
  const timelineCardRef = useRef<HTMLDivElement>(null)
  const stickySentinelRef = useRef<HTMLDivElement>(null)
  const liveThinkingScrollRef = useRef<HTMLDivElement>(null)
  const [isHeaderStuck, setIsHeaderStuck] = useState(false)

  const prevIsLiveRef = useRef(turn.isLive)
  useEffect(() => {
    if (prevIsLiveRef.current && !turn.isLive) {
      setTimelineOpen(false)
      setExpandedSteps({})
    } else if (!prevIsLiveRef.current && turn.isLive) {
      liveTurnMountAnchorRef.current = Date.now()
      setTimelineOpen(true)
    }
    prevIsLiveRef.current = turn.isLive
  }, [turn.isLive])

  // Keep live thinking viewport scrolled cleanly to latest reasoning line while streaming
  useEffect(() => {
    if (!turn.isLive || !turn.liveThinkingLength) return
    const el = liveThinkingScrollRef.current
    if (!el) return
    const distFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight
    if (distFromBottom < 72) {
      el.scrollTop = el.scrollHeight
    }
  }, [turn.isLive, turn.liveThinkingLength])

  const liveElapsedAnchor =
    turn.liveStartedAt || turn.liveStage?.startedAt || liveTurnMountAnchorRef.current

  const toolCount = turn.steps.filter((s) => s.kind === "tool").length
  const thoughtCount = turn.steps.filter((s) => s.kind === "thinking").length
  const anyStepError = turn.steps.some((s) => s.kind === "tool" && s.status === "error")

  const showTimeline = turn.steps.length > 0 || turn.isLive
  const canToggleBody = turn.steps.length > 0
  const isExpanded = timelineOpen && turn.steps.length > 0

  useEffect(() => {
    if (!isExpanded) {
      setIsHeaderStuck(false)
      return
    }
    const sentinel = stickySentinelRef.current
    if (!sentinel || typeof IntersectionObserver === "undefined") return
    const rootEl = sentinel.closest<HTMLElement>('[data-lg-chat-scroll="1"]') || null
    const obs = new IntersectionObserver(
      (entries) => {
        const entry = entries[0]
        if (!entry) return
        const stuck =
          !entry.isIntersecting &&
          entry.boundingClientRect.top <= (entry.rootBounds?.top ?? 0) + 2
        setIsHeaderStuck(stuck)
      },
      { root: rootEl, threshold: [0, 1] }
    )
    obs.observe(sentinel)
    return () => obs.disconnect()
  }, [isExpanded])

  const summaryHeaderText = (() => {
    if (turn.isLive) {
      const base = turn.liveStage?.label || turn.liveStatusLabel
      return toolCount > 0 ? `${base} · ${pluralSteps(toolCount)}` : base
    }
    if (hasThinkingOnly) {
      const totalChars = turn.steps.reduce(
        (acc, s) => (s.kind === "thinking" ? acc + s.text.length : acc),
        0
      )
      return `${L("Размышления", "Reasoning")} (${totalChars} ${L("симв.", "chars")})`
    }
    const parts: string[] = []
    if (toolCount > 0) parts.push(pluralSteps(toolCount))
    if (thoughtCount > 0) {
      parts.push(
        thoughtCount === 1 ? L("размышления", "reasoning") : `${thoughtCount} ${L("размышл.", "thoughts")}`
      )
    }
    return `${L("Ход действий", "Activity")} · ${parts.join(" · ") || pluralSteps(turn.steps.length)}`
  })()

  const actionAnchor = turn.finalMessage || turn.firstMessage
  const revertAnchor = turn.firstMessage || turn.finalMessage
  const displayModel = turn.model ? splitModelEffort(turn.model) : null
  const resolvedEffort = displayModel?.effort || turn.effort || ""
  const harnessLabel = formatHarnessBadgeLabel(turn.harness)
  const timestampInfo = formatMessageTimestamp(turn.createdAt)
  const isBusy =
    (actionAnchor && busyId === actionAnchor.id) || (revertAnchor && busyId === revertAnchor.id)

  const displayAnswer = turn.liveText || turn.finalText
  const totalTok = turn.metrics.inputTokens + turn.metrics.outputTokens
  const liveStreamEstTok = turn.isLive
    ? Math.ceil((turn.liveText.length + (turn.liveThinkingLength || 0)) / 3.5)
    : 0
  const cacheDenom = Math.max(turn.metrics.inputTokens, turn.metrics.cachedTokens)
  const cachedPct =
    turn.metrics.cachedTokens > 0 && cacheDenom > 0
      ? Math.min(100, Math.round((turn.metrics.cachedTokens / cacheDenom) * 100))
      : 0
  const durationLabel = formatDurationMs(turn.metrics.durationMs)

  const modelBadgeNode =
    displayModel || harnessLabel ? (
      <span className="inline-flex items-center gap-1 text-zinc-400">
        {displayModel && <span>{displayModel.baseId}</span>}
        {resolvedEffort && (
          <span className="px-1 py-0.2 rounded bg-violet-500/15 text-violet-300">
            {resolvedEffort}
          </span>
        )}
        {harnessLabel && (
          <span className="px-1 py-0.2 rounded bg-emerald-500/15 text-emerald-300">
            {harnessLabel}
          </span>
        )}
      </span>
    ) : null

  const liveMetadataItems: Array<{ key: string; node: React.ReactNode }> = []
  if (turn.isLive) {
    if (modelBadgeNode) {
      liveMetadataItems.push({ key: "model", node: modelBadgeNode })
    }
    liveMetadataItems.push({
      key: "live_elapsed",
      node: (
        <LiveTurnElapsed
          anchor={liveElapsedAnchor}
          title={L("Время выполнения", "Elapsed time")}
        />
      ),
    })
    if (totalTok > 0 && liveStreamEstTok > 0) {
      liveMetadataItems.push({
        key: "live_tokens",
        node: (
          <span
            className="text-zinc-400"
            title={L(
              `Завершённые шаги: ${turn.metrics.inputTokens}↓ / ${turn.metrics.outputTokens}↑${
                turn.metrics.cachedTokens > 0 ? ` · Кэш: ${turn.metrics.cachedTokens}` : ""
              } · Поток: ~${liveStreamEstTok} tok`,
              `Completed steps: ${turn.metrics.inputTokens}↓ / ${turn.metrics.outputTokens}↑${
                turn.metrics.cachedTokens > 0 ? ` · Cache: ${turn.metrics.cachedTokens}` : ""
              } · Stream: ~${liveStreamEstTok} tok`
            )}
          >
            ~{formatTokens(totalTok + liveStreamEstTok)} tok
            <span className="text-zinc-600 ml-1">
              ({formatTokens(turn.metrics.inputTokens)}↓/~{formatTokens(turn.metrics.outputTokens + liveStreamEstTok)}↑)
            </span>
            {cachedPct > 0 && (
              <span
                className="ml-1.5 px-1 py-0.2 rounded bg-amber-500/10 text-amber-300/90"
                title={`${L("Прочитано из кэша промпта:", "Read from prompt cache:")} ${formatTokens(turn.metrics.cachedTokens)} tok`}
              >
                ⚡{cachedPct}% {L("кэш", "cache")}
              </span>
            )}
          </span>
        ),
      })
    } else if (totalTok > 0) {
      liveMetadataItems.push({
        key: "live_tokens",
        node: (
          <span
            className="text-zinc-400"
            title={`${L("Вход:", "Input:")} ${turn.metrics.inputTokens} · ${L("Выход:", "Output:")} ${turn.metrics.outputTokens}${
              turn.metrics.cachedTokens > 0 ? ` · ${L("Кэш:", "Cache:")} ${turn.metrics.cachedTokens}` : ""
            }`}
          >
            {formatTokens(totalTok)} tok
            <span className="text-zinc-600 ml-1">
              ({formatTokens(turn.metrics.inputTokens)}↓/{formatTokens(turn.metrics.outputTokens)}↑)
            </span>
            {cachedPct > 0 && (
              <span
                className="ml-1.5 px-1 py-0.2 rounded bg-amber-500/10 text-amber-300/90"
                title={`${L("Прочитано из кэша промпта:", "Read from prompt cache:")} ${formatTokens(turn.metrics.cachedTokens)} tok`}
              >
                ⚡{cachedPct}% {L("кэш", "cache")}
              </span>
            )}
          </span>
        ),
      })
    } else if (liveStreamEstTok > 0) {
      liveMetadataItems.push({
        key: "live_tokens",
        node: (
          <span
            className="text-zinc-400"
            title={L("Оценка сгенерированных токенов в реальном времени", "Estimated tokens generated in real time")}
          >
            ~{formatTokens(liveStreamEstTok)} tok
          </span>
        ),
      })
    }
    if (toolCount > 0) {
      liveMetadataItems.push({
        key: "live_tools",
        node: <span className="text-zinc-400">{pluralSteps(toolCount)}</span>,
      })
    }
    if (turn.metrics.llmSteps > 0) {
      liveMetadataItems.push({
        key: "live_calls",
        node: (
          <span className="text-zinc-500">
            {turn.metrics.llmSteps} {L("вызов.", turn.metrics.llmSteps === 1 ? "call" : "calls")}
          </span>
        ),
      })
    }
    if (turn.metrics.costUsd > 0) {
      liveMetadataItems.push({
        key: "live_cost",
        node: <span className="text-emerald-400/90">{formatUsd(turn.metrics.costUsd)}</span>,
      })
    }
    if (turn.metrics.accountLabel) {
      liveMetadataItems.push({
        key: "live_account",
        node: (
          <span
            className="text-zinc-500 truncate max-w-[160px]"
            title={`${L("Аккаунт:", "Account:")} ${turn.metrics.accountLabel}`}
          >
            {turn.metrics.accountLabel}
          </span>
        ),
      })
    }
  }

  const metadataItems: Array<{ key: string; node: React.ReactNode }> = []
  if (timestampInfo) {
    metadataItems.push({
      key: "timestamp",
      node: (
        <span className="text-zinc-500" title={timestampInfo.full}>
          {timestampInfo.short}
        </span>
      ),
    })
  }
  if (modelBadgeNode) {
    metadataItems.push({ key: "model", node: modelBadgeNode })
  }
  if (turn.metrics.orchestratorRoles.length > 0) {
    metadataItems.push({
      key: "orch_roles",
      node: (
        <span
          className="text-violet-300/85"
          title={`${L("Задействованные роли оркестратора:", "Orchestrator roles used:")} ${turn.metrics.orchestratorRoles.join(" → ")}`}
        >
          {turn.metrics.orchestratorRoles.join(" → ")}
        </span>
      ),
    })
  }
  if (durationLabel) {
    metadataItems.push({
      key: "duration",
      node: (
        <span className="inline-flex items-center gap-0.5 text-zinc-400" title={L("Время выполнения ответа", "Response duration")}>
          <Clock className="w-2.5 h-2.5 text-zinc-500" />
          {durationLabel}
        </span>
      ),
    })
  }
  if (totalTok > 0) {
    metadataItems.push({
      key: "tokens",
      node: (
        <span
          className="inline-flex items-center text-zinc-400"
          title={`${L("Вход:", "Input:")} ${turn.metrics.inputTokens} · ${L("Выход:", "Output:")} ${turn.metrics.outputTokens}${
            turn.metrics.cachedTokens > 0 ? ` · ${L("Кэш:", "Cache:")} ${turn.metrics.cachedTokens}` : ""
          }`}
        >
          {formatTokens(totalTok)} tok
          <span className="text-zinc-600 ml-1">
            ({formatTokens(turn.metrics.inputTokens)}↓/{formatTokens(turn.metrics.outputTokens)}↑)
          </span>
          {cachedPct > 0 && (
            <span
              className="ml-1.5 px-1 py-0.2 rounded bg-amber-500/10 text-amber-300/90"
              title={`${L("Прочитано из кэша промпта:", "Read from prompt cache:")} ${formatTokens(turn.metrics.cachedTokens)} tok`}
            >
              ⚡{cachedPct}% {L("кэш", "cache")}
            </span>
          )}
        </span>
      ),
    })
  } else {
    const fallbackChars = (turn.finalText || "").length
    metadataItems.push({
      key: "chars_fallback",
      node: (
        <span className="text-zinc-500" title={L("Размер ответа (без телеметрии токенов)", "Response size (no token telemetry)")}>
          {fallbackChars.toLocaleString(locale)} {L("симв.", "chars")}
        </span>
      ),
    })
  }
  if (turn.metrics.costUsd > 0) {
    metadataItems.push({
      key: "cost",
      node: (
        <span className="text-emerald-400/90" title={L("Оценочная стоимость запроса", "Estimated request cost")}>
          {formatUsd(turn.metrics.costUsd)}
        </span>
      ),
    })
  }
  if (toolCount > 0) {
    metadataItems.push({
      key: "tool_steps",
      node: (
        <span className="text-zinc-500" title={L("Количество выполненных шагов инструментов", "Tool steps executed")}>
          {pluralSteps(toolCount)}
        </span>
      ),
    })
  }
  if (turn.metrics.llmSteps > 1 || (toolCount > 0 && turn.metrics.llmSteps > 0)) {
    metadataItems.push({
      key: "steps",
      node: (
        <span className="text-zinc-500" title={L("Количество обращений к модели в этом ходе", "Model calls in this turn")}>
          {turn.metrics.llmSteps} {L("вызов.", turn.metrics.llmSteps === 1 ? "call" : "calls")}
        </span>
      ),
    })
  }
  if (turn.metrics.accountLabel) {
    metadataItems.push({
      key: "account",
      node: (
        <span
          className="text-zinc-500 truncate max-w-[180px]"
          title={`${L("Аккаунт:", "Account:")} ${turn.metrics.accountLabel}`}
        >
          {turn.metrics.accountLabel}
        </span>
      ),
    })
  }

  return (
    <div className="max-w-full sm:max-w-[90%] w-full min-w-0 space-y-2.5">
      {/* Unified Collapsible Agent Activity Timeline + Sticky Status/Collapse Bar (active & past messages) */}
      {showTimeline && (
        <div
          ref={timelineCardRef}
          className={`rounded-xl border transition ${
            turn.isLive
              ? turn.liveStage?.phase === "awaiting_approval"
                ? "border-amber-500/35 bg-amber-500/[0.06]"
                : "border-violet-500/30 bg-[#111221]/95"
              : "border-white/[0.08] bg-[#10111c]/90"
          }`}
        >
          <div ref={stickySentinelRef} className="h-px w-full pointer-events-none" />
          <button
            type="button"
            disabled={!canToggleBody}
            onClick={() => {
              if (!canToggleBody) return
              setTimelineOpen((v) => {
                const next = !v
                if (!next && timelineCardRef.current) {
                  requestAnimationFrame(() => {
                    timelineCardRef.current?.scrollIntoView({
                      block: "nearest",
                      behavior: "smooth",
                    })
                  })
                }
                return next
              })
            }}
            className={`lg-sticky-timeline-bar sticky -top-px z-30 -mt-px w-full px-3 py-2 flex items-center justify-between gap-2 text-xs transition-[background-color,border-color,box-shadow] ${
              isExpanded
                ? isHeaderStuck
                  ? turn.isLive
                    ? "rounded-none border-b border-white/[0.22] shadow-[0_10px_24px_-4px_rgba(0,0,0,0.96)]"
                    : "rounded-none border-b border-white/[0.2] shadow-[0_10px_24px_-4px_rgba(0,0,0,0.94)]"
                  : turn.isLive
                    ? turn.liveStage?.phase === "awaiting_approval"
                      ? "rounded-t-xl border-b border-amber-400/45 shadow-[0_6px_18px_rgba(0,0,0,0.75)]"
                      : "rounded-t-xl border-b border-violet-400/40 shadow-[0_6px_18px_rgba(0,0,0,0.75)]"
                    : "rounded-t-xl border-b border-white/[0.18] shadow-[0_6px_18px_rgba(0,0,0,0.7)]"
                : "rounded-xl"
            } ${
              turn.isLive
                ? turn.liveStage?.phase === "awaiting_approval"
                  ? "bg-[#241b11]"
                  : "bg-[#16182c]"
                : "bg-[#141524]"
            } ${canToggleBody ? "hover:bg-[#1c1f35] cursor-pointer" : "cursor-default"}`}
          >
            <div className="flex items-center gap-2 min-w-0">
              {turn.isLive ? (
                <div className="flex items-center gap-1.5 shrink-0">
                  <Loader2 className="w-3.5 h-3.5 text-violet-400 animate-spin shrink-0" />
                  {turn.liveStage?.phase && turn.liveStage.phase !== "preparing" && turn.liveStage.phase !== "sending" && (
                    <StageIcon phase={turn.liveStage.phase} />
                  )}
                </div>
              ) : anyStepError ? (
                <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0" />
              ) : hasThinkingOnly ? (
                <Brain className="w-3.5 h-3.5 text-violet-400 shrink-0" />
              ) : (
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
              )}
              <span
                className={`truncate font-medium ${
                  turn.isLive
                    ? turn.liveStage?.phase === "awaiting_approval"
                      ? "text-amber-200"
                      : "text-violet-200"
                    : "text-zinc-300"
                }`}
              >
                {summaryHeaderText}
              </span>
              {turn.isLive && turn.liveStage?.detail && (
                <span className="font-mono text-[10px] text-zinc-400 truncate max-w-[240px] px-1.5 py-0.5 rounded bg-white/[0.04] border border-white/[0.06]">
                  {turn.liveStage.detail}
                </span>
              )}
            </div>
            <div className="flex items-center gap-2 shrink-0 text-zinc-500">
              {turn.isLive && <LiveStageElapsed anchor={turn.liveStage?.startedAt} />}
              {!turn.isLive && canToggleBody && (
                <span className="text-[10px] text-zinc-500">
                  {isExpanded ? L("Скрыть", "Hide") : L("Показать", "Show")}
                </span>
              )}
              {canToggleBody && (
                <ChevronRight
                  className={`w-3.5 h-3.5 transition-transform duration-300 ease-[cubic-bezier(0.16,1,0.3,1)] ${
                    isExpanded ? "rotate-90 text-zinc-300" : ""
                  }`}
                />
              )}
            </div>
          </button>

          {isExpanded && (
            <div className="px-2.5 py-2 space-y-1 rounded-b-xl lg-accordion-reveal">
              {hasThinkingOnly && turn.steps.length === 1 && turn.steps[0].kind === "thinking" ? (
                // Single thinking block: expanding the header immediately reveals the full thought text (no second click needed!)
                <div
                  ref={turn.steps[0].isLive ? liveThinkingScrollRef : undefined}
                  className="px-2 py-1 text-[11px] font-mono text-violet-100/80 whitespace-pre-wrap max-h-72 overflow-y-auto leading-relaxed"
                >
                  {turn.steps[0].text}
                  {turn.steps[0].isLive && <LiveThinkingPulse textLength={turn.steps[0].text.length} />}
                </div>
              ) : (
                turn.steps.map((step) => {
                  const stepOpen = Boolean(expandedSteps[step.id])
                  const stepDiff = stepOpen && step.kind === "tool" ? extractStepDiff(step.argsRaw, step.toolName) : null
                  const structuredView = stepOpen && step.kind === "tool" ? extractStructuredStepView(step) : null
                  const collapsedMedia =
                    !stepOpen && step.kind === "tool" ? extractStepMediaPreview(step) : null

                  if (step.kind === "thinking") {
                    return (
                      <div
                        key={step.id}
                        className="rounded-lg bg-violet-500/[0.04] border border-violet-500/15 overflow-hidden"
                      >
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedSteps((prev) => ({ ...prev, [step.id]: !prev[step.id] }))
                          }
                          className="w-full px-2.5 py-1.5 flex items-center gap-2 text-[11px] text-violet-300/90 hover:bg-violet-500/[0.06] cursor-pointer text-left"
                        >
                          {step.isLive ? (
                            <Loader2 className="w-3 h-3 text-violet-400 animate-spin shrink-0" />
                          ) : (
                            <Brain className="w-3 h-3 text-violet-400 shrink-0" />
                          )}
                          <span className="font-medium shrink-0">{L("Размышление", "Reasoning")}</span>
                          {!stepOpen && !step.isLive && (
                            <span className="text-violet-200/50 truncate flex-1">
                              {truncateText(step.text, 90)}
                            </span>
                          )}
                          <span className="ml-auto text-violet-400/70 shrink-0">
                            <ChevronRight
                              className={`w-3 h-3 transition-transform duration-300 ease-[cubic-bezier(0.16,1,0.3,1)] ${
                                stepOpen || step.isLive ? "rotate-90 text-zinc-300" : ""
                              }`}
                            />
                          </span>
                        </button>
                        {(stepOpen || step.isLive) && (
                          <div
                            ref={step.isLive ? liveThinkingScrollRef : undefined}
                            className="px-3 pb-2.5 pt-1.5 text-[11px] font-mono text-violet-100/80 whitespace-pre-wrap border-t border-violet-500/10 max-h-60 overflow-y-auto leading-relaxed lg-accordion-reveal"
                          >
                            {step.text}
                            {step.isLive && <LiveThinkingPulse textLength={step.text.length} />}
                          </div>
                        )}
                      </div>
                    )
                  }

                  if (step.kind === "note") {
                    return (
                      <div
                        key={step.id}
                        className="flex items-start gap-2 rounded-lg border border-white/[0.06] bg-white/[0.025] px-2.5 py-2 text-xs text-zinc-200 leading-relaxed"
                      >
                        <Sparkles className="w-3.5 h-3.5 text-zinc-400 shrink-0 mt-0.5" />
                        <div className="min-w-0 flex-1">
                          <MarkdownContent content={step.text} compact streaming={Boolean(step.isLive)} />
                          {step.isLive && (
                            <span className="inline-block w-1.5 h-3.5 ml-0.5 bg-cyan-400 animate-pulse align-middle" />
                          )}
                        </div>
                      </div>
                    )
                  }

                  const liveStreamSnippet =
                    step.status === "preparing" ? step.streamingPreview || step.rawPreview || "" : ""

                  // Tool action step (paired call + result in ONE clean row + visible reasoning & live preview!)
                  return (
                    <div
                      key={step.id}
                      className={`rounded-lg border overflow-hidden ${
                        step.status === "preparing"
                          ? "border-violet-500/25 bg-[#0e1020]/90"
                          : step.status === "running"
                            ? "border-cyan-500/20 bg-[#0b0d17]/85"
                            : "border-white/[0.05] bg-[#0b0c14]/75"
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() =>
                          setExpandedSteps((prev) => ({ ...prev, [step.id]: !prev[step.id] }))
                        }
                        className="w-full px-2.5 py-1.5 flex items-center gap-2 text-xs hover:bg-white/[0.04] transition cursor-pointer text-left"
                      >
                        {step.status === "running" ? (
                          <Loader2 className="w-3.5 h-3.5 text-violet-400 animate-spin shrink-0" />
                        ) : step.status === "preparing" ? (
                          <Loader2 className="w-3.5 h-3.5 text-cyan-400 animate-spin shrink-0" />
                        ) : step.status === "pending" ? (
                          <Clock className="w-3.5 h-3.5 text-zinc-500 shrink-0" />
                        ) : step.status === "error" ? (
                          <XCircle className="w-3.5 h-3.5 text-rose-400 shrink-0" />
                        ) : step.status === "interrupted" ? (
                          <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                        ) : (
                          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                        )}

                        <ToolActionIcon kind={step.icon} />

                        <span className="font-medium text-zinc-200 shrink-0">{step.title}</span>

                        {step.target && (
                          <span className="font-mono text-[11px] text-cyan-300/90 truncate min-w-0">
                            {step.target}
                          </span>
                        )}

                        {step.isSsh && (
                          <span className="text-[10px] px-1.5 py-0.5 rounded bg-sky-500/15 text-sky-300 shrink-0">
                            SSH
                          </span>
                        )}

                        {step.isPc && (
                          <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-300 shrink-0">
                            PC Bridge
                          </span>
                        )}

                        <div className="ml-auto flex items-center gap-2 shrink-0">
                          {((step.addedLines ?? 0) > 0 || (step.removedLines ?? 0) > 0) ? (
                            <span className="inline-flex items-center gap-1 font-mono text-[10px]">
                              {(step.addedLines ?? 0) > 0 && (
                                <span className="text-emerald-400">+{step.addedLines}</span>
                              )}
                              {(step.removedLines ?? 0) > 0 && (
                                <span className="text-rose-400">-{step.removedLines}</span>
                              )}
                            </span>
                          ) : (
                            step.summary && (
                              <span
                                className={`font-mono text-[10px] ${
                                  step.status === "error"
                                    ? "text-rose-300"
                                    : step.status === "preparing"
                                      ? "text-cyan-300/80"
                                      : "text-zinc-500"
                                }`}
                              >
                                {step.summary}
                              </span>
                            )
                          )}
                          <ChevronRight
                            className={`w-3 h-3 text-zinc-500 transition-transform duration-300 ease-[cubic-bezier(0.16,1,0.3,1)] ${
                              stepOpen ? "rotate-90 text-zinc-300" : ""
                            }`}
                          />
                        </div>
                      </button>

                      {/* Model's explicit step reasoning / intent (always visible right under the step header!) */}
                      {step.reason && !stepOpen && (
                        <div
                          onClick={() =>
                            setExpandedSteps((prev) => ({ ...prev, [step.id]: !prev[step.id] }))
                          }
                          className="px-2.5 py-1 border-t border-white/[0.04] bg-violet-500/[0.03] flex items-start gap-1.5 text-[11px] text-violet-200/80 leading-snug cursor-pointer hover:bg-violet-500/[0.05] transition"
                        >
                          <Brain className="w-3 h-3 text-violet-400/80 shrink-0 mt-0.5" />
                          <span className="line-clamp-2 break-words">{step.reason}</span>
                        </div>
                      )}

                      {/* Compact visual preview right under collapsed media-read steps so you see what the AI sees immediately */}
                      {collapsedMedia && !stepOpen && (
                        <ToolMediaPreviewCard
                          media={collapsedMedia}
                          compact
                          onOpenLightbox={onOpenLightbox}
                          onOpenFile={onOpenFile}
                        />
                      )}

                      {/* Live streaming preview while the model is still typing code / command / unrecognized raw args */}
                      {liveStreamSnippet && !stepOpen && (
                        <div className="border-t border-violet-500/15 bg-[#07080f] px-2.5 py-2 space-y-1">
                          <div className="flex items-center justify-between gap-2 text-[10px] text-cyan-300/80 font-mono">
                            <span>
                              {step.streamingPreview
                                ? L("Генерируемое содержимое", "Streaming content")
                                : L("Сырой вывод модели", "Raw model stream")}
                            </span>
                            {((step.streamingLines ?? 0) > 0 || (step.streamingChars ?? 0) > 0) && (
                              <span className="text-zinc-500">
                                {(step.streamingLines ?? 0) >= 2 ? `${step.streamingLines} ${L("стр", "ln")} · ` : ""}
                                {(step.streamingChars ?? 0) >= 1024
                                  ? `${((step.streamingChars ?? 0) / 1024).toFixed(1)} ${L("КБ", "KB")}`
                                  : `${step.streamingChars ?? 0} ${L("Б", "B")}`}
                              </span>
                            )}
                          </div>
                          <pre className="text-[11px] font-mono text-zinc-300/90 whitespace-pre-wrap break-words max-h-40 overflow-y-auto leading-relaxed">
                            {liveStreamSnippet}
                            <span className="inline-block w-1.5 h-3.5 ml-0.5 bg-cyan-400 animate-pulse align-middle" />
                          </pre>
                        </div>
                      )}

                      {stepOpen && (
                        <div className="border-t border-white/[0.06] bg-[#080910] px-3 py-2 space-y-2.5 text-[11px] font-mono lg-accordion-reveal">
                          {/* Full step reasoning / intent */}
                          {step.reason && (
                            <div className="font-sans rounded-lg border border-violet-500/20 bg-violet-500/[0.05] px-2.5 py-2 flex items-start gap-2 text-xs text-violet-100/90 leading-relaxed">
                              <Brain className="w-3.5 h-3.5 text-violet-400 shrink-0 mt-0.5" />
                              <div className="min-w-0 flex-1 space-y-0.5">
                                <div className="text-[10px] uppercase tracking-wider text-violet-300/75 font-medium">
                                  {L("Намерение шага (Reasoning)", "Step intent (Reasoning)")}
                                </div>
                                <div className="whitespace-pre-wrap break-words">{step.reason}</div>
                              </div>
                            </div>
                          )}

                          {/* Live streaming body when expanded during preparing */}
                          {liveStreamSnippet && (
                            <div className="rounded-lg border border-cyan-500/20 bg-[#05060c] p-2 space-y-1">
                              <div className="text-[10px] uppercase tracking-wider text-cyan-300/80">
                                {step.streamingPreview
                                  ? L("Живой вывод", "Live stream")
                                  : L("Сырой вывод модели", "Raw model stream")}
                              </div>
                              <pre className="text-zinc-200 overflow-x-auto max-h-60 whitespace-pre-wrap break-words leading-relaxed">
                                {liveStreamSnippet}
                                <span className="inline-block w-1.5 h-3.5 ml-0.5 bg-cyan-400 animate-pulse align-middle" />
                              </pre>
                            </div>
                          )}

                          {/* Error banner */}
                          {structuredView?.errorText && (
                            <div className="font-sans rounded-lg border border-rose-500/30 bg-rose-500/[0.08] px-2.5 py-1.5 text-xs text-rose-200 flex items-start gap-2">
                              <AlertTriangle className="w-3.5 h-3.5 text-rose-400 shrink-0 mt-0.5" />
                              <span className="whitespace-pre-wrap break-words">{structuredView.errorText}</span>
                            </div>
                          )}
                          {/* Rich Subagent Cards for subagent_create / agent_delegate / agent_delegate_parallel */}
                          {(step.toolName === "agent_delegate" ||
                            step.toolName === "agent_delegate_parallel" ||
                            step.toolName === "subagent_create") &&
                            step.resultRaw !== null &&
                            (() => {
                              const parsed = safeParseJson(step.resultRaw)
                              if (!parsed) return null
                              if (step.toolName === "subagent_create" && parsed.subagent && typeof parsed.subagent === "object") {
                                const sa = parsed.subagent as {
                                  name?: string
                                  role?: string
                                  model?: string
                                  toolPreset?: string
                                  systemPrompt?: string
                                }
                                return (
                                  <div className="font-sans rounded-xl border border-violet-500/25 bg-violet-500/[0.06] p-2.5 space-y-1.5">
                                    <div className="flex flex-wrap items-center gap-1.5 text-xs">
                                      <span className="font-semibold text-white">{sa.role || sa.name}</span>
                                      {sa.name && (
                                        <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-white/[0.07] text-violet-200">
                                          {sa.name}
                                        </span>
                                      )}
                                      {sa.toolPreset && (
                                        <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-cyan-500/15 text-cyan-200">
                                          {sa.toolPreset}
                                        </span>
                                      )}
                                      {sa.model && (
                                        <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-200">
                                          {sa.model}
                                        </span>
                                      )}
                                    </div>
                                    {sa.systemPrompt && (
                                      <div className="text-[11px] text-zinc-300 whitespace-pre-wrap leading-relaxed max-h-40 overflow-y-auto">
                                        {sa.systemPrompt}
                                      </div>
                                    )}
                                  </div>
                                )
                              }
                              if (step.toolName === "agent_delegate" && typeof parsed.report === "string") {
                                return (
                                  <div className="font-sans rounded-xl border border-cyan-500/25 bg-cyan-500/[0.05] p-2.5 space-y-2">
                                    <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                                      <span className="font-semibold text-white">
                                        {String(parsed.role || parsed.agent || L("Субагент", "Subagent"))}
                                      </span>
                                      {typeof parsed.model === "string" && parsed.model && (
                                        <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-violet-500/20 text-violet-200">
                                          {parsed.model}
                                        </span>
                                      )}
                                      {typeof parsed.toolPreset === "string" && (
                                        <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-white/[0.06] text-zinc-300">
                                          {parsed.toolPreset}
                                        </span>
                                      )}
                                      {typeof parsed.subagentId === "string" &&
                                        parsed.subagentId &&
                                        onInspectSubagent && (
                                          <button
                                            type="button"
                                            onClick={() =>
                                              onInspectSubagent(String(parsed.subagentId))
                                            }
                                            className="ml-auto inline-flex items-center gap-1 px-2 py-0.5 rounded-md border border-white/[0.12] bg-white/[0.05] hover:bg-white/[0.12] text-[10px] text-zinc-100 cursor-pointer"
                                          >
                                            <MessageSquareText className="w-3 h-3" />
                                            {L("Чат сабагента →", "Subagent chat →")}
                                          </button>
                                        )}
                                    </div>
                                    <div className="text-xs text-zinc-200 max-h-64 overflow-y-auto">
                                      <MarkdownContent content={parsed.report} compact />
                                    </div>
                                  </div>
                                )
                              }
                              if (step.toolName === "agent_delegate_parallel" && Array.isArray(parsed.results)) {
                                const list = parsed.results as Array<Record<string, unknown>>
                                return (
                                  <div className="font-sans grid grid-cols-1 md:grid-cols-2 gap-2">
                                    {list.map((r, idx) => (
                                      <div
                                        key={String(r.subagentId || idx)}
                                        className={`rounded-xl border p-2.5 space-y-1.5 ${
                                          r.ok
                                            ? "border-cyan-500/25 bg-cyan-500/[0.05]"
                                            : "border-rose-500/30 bg-rose-500/[0.06]"
                                        }`}
                                      >
                                        <div className="flex flex-wrap items-center justify-between gap-1 text-[11px]">
                                          <span className="font-semibold text-white">
                                            {String(r.role || r.agent || `${L("Субагент", "Subagent")} #${idx + 1}`)}
                                          </span>
                                          <span className="font-mono text-[10px] text-zinc-400">
                                            {typeof r.model === "string" ? r.model : ""}
                                            {typeof r.steps === "number"
                                              ? ` · ${r.steps} ${L("ш.", r.steps === 1 ? "step" : "steps")}`
                                              : ""}
                                          </span>
                                        </div>
                                        {typeof r.subagentId === "string" &&
                                          r.subagentId &&
                                          onInspectSubagent && (
                                            <button
                                              type="button"
                                              onClick={() =>
                                                onInspectSubagent(String(r.subagentId))
                                              }
                                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border border-white/[0.12] bg-white/[0.05] hover:bg-white/[0.12] text-[10px] text-zinc-100 cursor-pointer"
                                            >
                                              <MessageSquareText className="w-3 h-3" />
                                              {L("Открыть чат →", "Open chat →")}
                                            </button>
                                          )}
                                        <div className="text-xs text-zinc-200 max-h-48 overflow-y-auto">
                                          <MarkdownContent
                                            content={String(r.report || r.error || L("(пусто)", "(empty)"))}
                                            compact
                                          />
                                        </div>
                                      </div>
                                    ))}
                                  </div>
                                )
                              }
                              return null
                            })()}
                          {stepDiff && (
                            <div className="font-sans">
                              {stepDiff.path && (
                                <div className="text-[10px] uppercase tracking-wider text-zinc-500 mb-1 font-mono">
                                  {L("Изменения", "Changes")} · {stepDiff.path}
                                </div>
                              )}
                              <DiffLines
                                oldText={stepDiff.old}
                                newText={stepDiff.new}
                                path={stepDiff.path}
                                maxHeight={380}
                              />
                            </div>
                          )}

                          {/* Structured Command + Terminal Output */}
                          {structuredView?.command && (
                            <div className="rounded-lg border border-white/[0.07] bg-[#05060b] overflow-hidden">
                              <div className="px-2.5 py-1.5 border-b border-white/[0.06] bg-white/[0.02] flex flex-wrap items-center justify-between gap-2 text-[10px] text-zinc-400">
                                <span className="truncate font-mono">
                                  {structuredView.command.cwd || L("Терминал", "Terminal")}
                                </span>
                                <div className="flex items-center gap-2 shrink-0">
                                  {typeof structuredView.command.durationMs === "number" && (
                                    <span>{formatDurationMs(structuredView.command.durationMs)}</span>
                                  )}
                                  {structuredView.command.exitCode !== null &&
                                    structuredView.command.exitCode !== undefined && (
                                      <span
                                        className={`px-1.5 py-0.5 rounded ${
                                          structuredView.command.exitCode === 0
                                            ? "bg-emerald-500/15 text-emerald-300"
                                            : "bg-rose-500/15 text-rose-300"
                                        }`}
                                      >
                                        exit {structuredView.command.exitCode}
                                      </span>
                                    )}
                                </div>
                              </div>
                              {structuredView.command.cmd && (
                                <pre className="px-2.5 py-1.5 text-cyan-200/95 whitespace-pre-wrap break-all border-b border-white/[0.05] max-h-36 overflow-y-auto">
                                  $ {structuredView.command.cmd}
                                </pre>
                              )}
                              {structuredView.command.output && (
                                <pre className="px-2.5 py-2 text-zinc-300 whitespace-pre-wrap break-words max-h-60 overflow-y-auto leading-relaxed">
                                  {structuredView.command.output}
                                </pre>
                              )}
                            </div>
                          )}

                          {/* Multimodal visual/audio/video/PDF preview (what the AI actually sees!) */}
                          {structuredView?.media && (
                            <ToolMediaPreviewCard
                              media={structuredView.media}
                              onOpenLightbox={onOpenLightbox}
                              onOpenFile={onOpenFile}
                            />
                          )}

                          {/* Structured File Content (when not already shown by DiffLines) */}
                          {!stepDiff && !structuredView?.media && structuredView?.fileBody && (
                            <div className="rounded-lg border border-white/[0.07] bg-[#05060b] overflow-hidden">
                              <div className="px-2.5 py-1 border-b border-white/[0.06] bg-white/[0.02] text-[10px] text-zinc-400 flex items-center justify-between gap-2">
                                <span>{structuredView.fileBody.label}</span>
                                {structuredView.fileBody.path && (
                                  <span className="text-cyan-300/80 truncate">{structuredView.fileBody.path}</span>
                                )}
                              </div>
                              <pre className="px-2.5 py-2 text-zinc-300 whitespace-pre-wrap break-words max-h-60 overflow-y-auto leading-relaxed">
                                {structuredView.fileBody.text}
                              </pre>
                            </div>
                          )}

                          {/* Structured Search Matches / File List */}
                          {structuredView?.listItems && structuredView.listItems.items.length > 0 && (
                            <div className="rounded-lg border border-white/[0.07] bg-[#05060b] overflow-hidden">
                              <div className="px-2.5 py-1 border-b border-white/[0.06] bg-white/[0.02] text-[10px] text-zinc-400 flex items-center justify-between gap-2">
                                <span>{structuredView.listItems.label}</span>
                                <span className="text-zinc-500">
                                  {structuredView.listItems.total ?? structuredView.listItems.items.length}
                                </span>
                              </div>
                              <pre className="px-2.5 py-2 text-zinc-300 whitespace-pre-wrap break-words max-h-56 overflow-y-auto leading-relaxed">
                                {structuredView.listItems.items.join("\n")}
                              </pre>
                            </div>
                          )}

                          {/* Raw JSON parameters & result (collapsed when rich view is already displayed) */}
                          <details
                            open={
                              !stepDiff &&
                              !structuredView?.command &&
                              !structuredView?.media &&
                              !structuredView?.fileBody &&
                              !structuredView?.listItems &&
                              !liveStreamSnippet
                            }
                            className="group"
                          >
                            <summary className="cursor-pointer select-none text-[10px] uppercase tracking-wider text-zinc-500 hover:text-zinc-300 py-0.5 list-none inline-flex items-center gap-1">
                              <ChevronRight className="w-3 h-3 transition-transform group-open:rotate-90" />
                              <span>
                                {L("Сырой JSON (параметры и результат)", "Raw JSON (arguments & result)")} ·{" "}
                                {step.toolName}
                              </span>
                            </summary>
                            <div className="mt-1.5 space-y-2">
                              <div>
                                <div className="text-[10px] uppercase tracking-wider text-zinc-500 mb-1">
                                  {L("Параметры", "Arguments")} ({step.toolName})
                                </div>
                                <pre
                                  onContextMenu={(event) =>
                                    openContextMenu(
                                      event,
                                      [
                                        {
                                          label: L("Копировать параметры", "Copy arguments"),
                                          hint: "⌘C",
                                          icon: <Copy className="w-3.5 h-3.5" />,
                                          onSelect: () =>
                                            copyText(
                                              prettyJson(step.argsRaw || "{}"),
                                              L("Параметры скопированы", "Arguments copied")
                                            ),
                                        },
                                      ],
                                      { title: step.toolName }
                                    )
                                  }
                                  className="text-zinc-300 overflow-x-auto max-h-40 whitespace-pre-wrap"
                                >
                                  {prettyJson(step.argsRaw || "{}")}
                                </pre>
                              </div>
                              {step.resultRaw !== null && (
                                <div className="border-t border-white/[0.05] pt-2">
                                  <div className="text-[10px] uppercase tracking-wider text-zinc-500 mb-1">
                                    {L("Результат", "Result")}
                                  </div>
                                  <pre
                                    onContextMenu={(event) =>
                                      openContextMenu(
                                        event,
                                        [
                                          {
                                            label: L("Копировать результат", "Copy result"),
                                            hint: "⌘C",
                                            icon: <Copy className="w-3.5 h-3.5" />,
                                            onSelect: () =>
                                              copyText(
                                                prettyJson(sanitizeJsonForDisplay(step.resultRaw ?? "")),
                                                L("Результат скопирован", "Result copied")
                                              ),
                                          },
                                        ],
                                        { title: step.toolName }
                                      )
                                    }
                                    className="text-zinc-300 overflow-x-auto max-h-52 whitespace-pre-wrap"
                                  >
                                    {prettyJson(sanitizeJsonForDisplay(step.resultRaw))}
                                  </pre>
                                </div>
                              )}
                            </div>
                          </details>
                        </div>
                      )}
                    </div>
                  )
                })
              )}
            </div>
          )}
        </div>
      )}

      {/* Single Final Answer (or Error Card) */}
      {displayAnswer &&
        (turn.isErrorFinal && !turn.liveText ? (
          <div className="rounded-2xl rounded-bl-sm border border-rose-500/35 bg-rose-950/25 px-4 py-3 text-sm text-rose-100 whitespace-pre-wrap leading-relaxed flex items-start gap-2.5 min-w-0">
            <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
            <div className="min-w-0 break-words [overflow-wrap:anywhere]">
              {displayAnswer.replace(/^Error during agent execution:\s*/i, "")}
            </div>
          </div>
        ) : (
          <div
            onContextMenu={(event) =>
              openContextMenu(
                event,
                [
                  {
                    label: L("Копировать ответ", "Copy response"),
                    hint: "⌘C",
                    icon: <Copy className="w-3.5 h-3.5" />,
                    onSelect: () => copyText(displayAnswer, L("Ответ скопирован", "Response copied")),
                  },
                  {
                    label: L("Копировать без Markdown", "Copy plain text"),
                    onSelect: () =>
                      copyText(
                        displayAnswer
                          .replace(/```[\s\S]*?```/g, (block) =>
                            block.replace(/^```[^\n]*\n?/, "").replace(/```$/, "")
                          )
                          .replace(/[*_`>#]/g, "")
                          .trim(),
                        L("Текст скопирован", "Text copied")
                      ),
                  },
                  {
                    label: L("Сохранить как Markdown…", "Save as Markdown…"),
                    separatorBefore: true,
                    onSelect: () =>
                      downloadFromSrc(
                        `data:text/markdown;charset=utf-8,${encodeURIComponent(displayAnswer)}`,
                        `answer-${turn.finalMessage?.id || turn.firstMessage?.id || "session"}.md`
                      ),
                  },
                ],
                {
                  title: L("Ответ модели", "Model response"),
                  subtitle: `${displayAnswer.length} ${L("симв.", "chars")}`,
                }
              )
            }
            className="lg-chat-bubble rounded-2xl rounded-bl-sm border border-white/[0.08] bg-[#12131e] px-4 py-3 text-sm text-zinc-100 leading-relaxed min-w-0 break-words"
          >
            <MarkdownContent content={displayAnswer} streaming={Boolean(turn.isLive && turn.liveText)} />
            {turn.isLive && turn.liveText && (
              <span className="inline-block w-1.5 h-4 mt-1 bg-cyan-400 animate-pulse align-middle" />
            )}
          </div>
        ))}

      {/* Work Summary Badge (files created/edited/deleted with +added/-removed lines & clickable file links) */}
      {!turn.isLive && turn.workSummary && (() => {
        const ws = turn.workSummary
        const COLLAPSE_AT = 12
        const hasMoreFiles = ws.files.length > COLLAPSE_AT
        const visibleFiles = hasMoreFiles && !showAllFiles ? ws.files.slice(0, COLLAPSE_AT) : ws.files
        return (
          <div className="rounded-xl border border-white/[0.08] bg-[#0e101a]/95 px-3 py-2.5 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
              <div className="flex flex-wrap items-center gap-2 text-zinc-300 font-medium">
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                <span>{L("Выполнено", "Completed")}</span>
                {ws.totalFilesCount > 0 && (
                  <span className="text-zinc-400 font-mono text-[10px] px-1.5 py-0.5 rounded bg-white/[0.05] border border-white/[0.06]">
                    {pluralFiles(ws.totalFilesCount)}
                  </span>
                )}
                {(ws.totalAdded > 0 || ws.totalRemoved > 0) && (
                  <span className="inline-flex items-center gap-1.5 font-mono text-[11px]">
                    {ws.totalAdded > 0 && (
                      <span className="text-emerald-400">+{ws.totalAdded}</span>
                    )}
                    {ws.totalRemoved > 0 && (
                      <span className="text-rose-400">-{ws.totalRemoved}</span>
                    )}
                  </span>
                )}
              </div>
              {ws.stepsCount > 0 && (
                <div className="flex flex-wrap items-center gap-1 text-[10px] font-mono text-zinc-400">
                  <span>{pluralSteps(ws.stepsCount)}</span>
                  {ws.errorsCount > 0 && (
                    <span className="text-rose-400">({pluralErrors(ws.errorsCount)})</span>
                  )}
                </div>
              )}
            </div>

            {ws.files.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {visibleFiles.map((fc) => {
                  const fileName = fc.path.split("/").pop() || fc.path
                  const clickable = fc.action !== "deleted" && Boolean(onOpenFile)
                  const ActionIcon =
                    fc.action === "created"
                      ? FilePlus2
                      : fc.action === "deleted"
                        ? Trash2
                        : FilePenLine
                  const iconColor =
                    fc.action === "created"
                      ? "text-emerald-400"
                      : fc.action === "deleted"
                        ? "text-rose-400"
                        : "text-cyan-400"
                  return (
                    <button
                      key={`${fc.isPc ? "pc:" : ""}${fc.path}`}
                      type="button"
                      disabled={!clickable}
                      onClick={() => {
                        if (clickable) onOpenFile!(fc.openPath, fc.isPc)
                      }}
                      title={`${
                        fc.action === "created"
                          ? L("Создан", "Created")
                          : fc.action === "deleted"
                            ? L("Удалён", "Deleted")
                            : L("Изменён", "Modified")
                      }: ${fc.path}${clickable ? L(" (нажмите, чтобы открыть)", " (click to open)") : ""}`}
                      className={`inline-flex items-center gap-1.5 max-w-full rounded-lg border px-2 py-1 text-[11px] font-mono transition ${
                        clickable
                          ? "border-white/[0.09] bg-[#141624] hover:border-violet-400/50 hover:bg-[#1a1d30] text-zinc-200 cursor-pointer"
                          : "border-white/[0.06] bg-[#11131e] text-zinc-400 cursor-default"
                      }`}
                    >
                      <ActionIcon className={`w-3 h-3 shrink-0 ${iconColor}`} />
                      <span className="truncate max-w-[210px]" dir="ltr">
                        {fileName}
                      </span>
                      {fc.path !== fileName && (
                        <span className="text-[9px] text-zinc-500 truncate max-w-[120px] hidden sm:inline">
                          {fc.path.slice(0, Math.max(0, fc.path.length - fileName.length - 1))}
                        </span>
                      )}
                      {(fc.addedLines > 0 || fc.removedLines > 0) ? (
                        <span className="inline-flex items-center gap-1 text-[10px] shrink-0">
                          {fc.addedLines > 0 && <span className="text-emerald-400">+{fc.addedLines}</span>}
                          {fc.removedLines > 0 && <span className="text-rose-400">-{fc.removedLines}</span>}
                        </span>
                      ) : fc.isBinary ? (
                        <span className="text-[9px] text-zinc-500 shrink-0">bin</span>
                      ) : null}
                    </button>
                  )
                })}
                {hasMoreFiles && (
                  <button
                    type="button"
                    onClick={() => setShowAllFiles((v) => !v)}
                    className="inline-flex items-center gap-1 rounded-lg border border-white/[0.09] bg-white/[0.04] hover:bg-white/[0.08] px-2.5 py-1 text-[11px] text-violet-300 transition cursor-pointer"
                  >
                    {showAllFiles
                      ? L("Свернуть", "Show less")
                      : `${L("Показать все", "Show all")} ${pluralFiles(ws.totalFilesCount)}`}
                  </button>
                )}
              </div>
            )}
          </div>
        )
      })()}

      {/* ALWAYS-ON Footer: Real-Time Live Telemetry while running, Completed Telemetry + Action Icons when finished */}
      {turn.isLive ? (
        <div className="flex flex-wrap items-center justify-between gap-2 pl-1 pr-0.5 text-[10px] text-zinc-500">
          <div className="flex flex-wrap items-center gap-x-1.5 gap-y-1 font-mono min-w-0">
            <span
              className={`w-1.5 h-1.5 rounded-full shrink-0 animate-pulse ${
                turn.liveStage?.phase === "writing" || turn.liveText
                  ? "bg-emerald-400"
                  : "bg-violet-400"
              }`}
            />
            {liveMetadataItems.map((item, idx) => (
              <span key={item.key} className="inline-flex items-center gap-1.5 min-w-0">
                {idx > 0 && <span className="text-zinc-600 select-none">·</span>}
                {item.node}
              </span>
            ))}
          </div>
        </div>
      ) : uiPrefs.showMessageFooters ? (
        <div className="flex flex-wrap items-center justify-between gap-2 pl-1 pr-0.5 text-[10px] text-zinc-500">
          {/* Execution metadata for EVERY completed response */}
          <div className="flex flex-wrap items-center gap-x-1.5 gap-y-1 font-mono min-w-0">
            {metadataItems.map((item, idx) => (
              <span key={item.key} className="inline-flex items-center gap-1.5 min-w-0">
                {idx > 0 && <span className="text-zinc-600 select-none">·</span>}
                {item.node}
              </span>
            ))}
          </div>

          {/* Icon-only action buttons (no text labels!) */}
          <div className="flex items-center gap-0.5 opacity-65 group-hover:opacity-100 transition text-zinc-400 shrink-0">
            {turn.finalText && (
              <button
                type="button"
                onClick={() => onCopy(turn.id, turn.finalText)}
                className="p-1.5 rounded-lg hover:bg-white/[0.07] hover:text-zinc-100 cursor-pointer"
                title={copiedId === turn.id ? L("Скопировано", "Copied") : L("Копировать ответ", "Copy response")}
              >
                {copiedId === turn.id ? (
                  <Check className="w-3.5 h-3.5 text-emerald-400" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
              </button>
            )}
            {actionAnchor && (
              <button
                type="button"
                disabled={Boolean(isBusy)}
                onClick={() => onRegenerate(actionAnchor)}
                className="p-1.5 rounded-lg hover:bg-white/[0.07] hover:text-zinc-100 cursor-pointer"
                title={L(
                  "Повторить ответ текущей моделью (с откатом изменений этого шага)",
                  "Regenerate with current model (reverts changes from this step)"
                )}
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isBusy ? "animate-spin" : ""}`} />
              </button>
            )}
            {actionAnchor && onFork && (
              <button
                type="button"
                disabled={Boolean(isBusy)}
                onClick={() => onFork(actionAnchor)}
                className="p-1.5 rounded-lg hover:bg-violet-500/15 hover:text-violet-200 cursor-pointer"
                title={L(
                  "Ответвить новую сессию от этого ответа (с состоянием файлов песочницы)",
                  "Fork a new session from this reply (with sandbox files snapshot)"
                )}
              >
                <GitFork className="w-3.5 h-3.5" />
              </button>
            )}
            {revertAnchor && (
              <button
                type="button"
                disabled={Boolean(isBusy)}
                onClick={() => onRevert(revertAnchor)}
                className="p-1.5 rounded-lg hover:bg-white/[0.07] hover:text-zinc-100 cursor-pointer"
                title={L(
                  "Откатить диалог до этого шага и вернуть изменения файлов в песочнице",
                  "Revert conversation to this step and roll back sandbox file changes"
                )}
              >
                <Undo2 className="w-3.5 h-3.5" />
              </button>
            )}
            {actionAnchor && onDelete && (
              <button
                type="button"
                disabled={Boolean(isBusy)}
                onClick={() => onDelete(actionAnchor)}
                className="p-1.5 rounded-lg hover:bg-rose-500/15 hover:text-rose-300 cursor-pointer"
                title={L(
                  "Удалить только этот ответ (не удаляя ваш запрос, последующие сообщения и файлы)",
                  "Delete only this reply (keeps your prompt, later messages, and files)"
                )}
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>
      ) : null}
    </div>
  )
}

export const AgentTurnCard = memo(AgentTurnCardInner, (prev, next) => {
  if (prev.turn !== next.turn) return false
  const prevCopied = prev.copiedId === prev.turn.id
  const nextCopied = next.copiedId === next.turn.id
  if (prevCopied !== nextCopied) return false
  const prevActionId = prev.turn.finalMessage?.id || prev.turn.firstMessage?.id
  const prevRevertId = prev.turn.firstMessage?.id || prev.turn.finalMessage?.id
  const nextActionId = next.turn.finalMessage?.id || next.turn.firstMessage?.id
  const nextRevertId = next.turn.firstMessage?.id || next.turn.finalMessage?.id
  const prevBusy = Boolean((prevActionId && prev.busyId === prevActionId) || (prevRevertId && prev.busyId === prevRevertId))
  const nextBusy = Boolean((nextActionId && next.busyId === nextActionId) || (nextRevertId && next.busyId === nextRevertId))
  if (prevBusy !== nextBusy) return false
  if (
    prev.onCopy !== next.onCopy ||
    prev.onRegenerate !== next.onRegenerate ||
    prev.onRevert !== next.onRevert ||
    prev.onDelete !== next.onDelete ||
    prev.onFork !== next.onFork ||
    prev.onOpenFile !== next.onOpenFile ||
    prev.onOpenLightbox !== next.onOpenLightbox ||
    prev.onInspectSubagent !== next.onInspectSubagent
  ) {
    return false
  }
  return true
})
