import { getLang, getLocale, tr } from "../../i18n"
import type { SessionMessage } from "../../types"
import { formatDurationMs as formatDurationMsShared } from "../../utils/format"
import type {
  AgentTurnEntry,
  ChatTimelineEntry,
  LiveOverlayState,
  LiveStageEvent,
  LiveToolEvent,
  StepMediaPreview,
  StructuredStepView,
  TimelineStep,
  ToolIconKind,
  TurnFileChange,
  TurnWorkSummary,
} from "./timeline-types"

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

export function pluralSteps(n: number): string {
  if (getLang() === "en") return `${n} ${n === 1 ? "step" : "steps"}`
  const mod100 = n % 100
  const mod10 = n % 10
  if (mod100 >= 11 && mod100 <= 14) return `${n} шагов`
  if (mod10 === 1) return `${n} шаг`
  if (mod10 >= 2 && mod10 <= 4) return `${n} шага`
  return `${n} шагов`
}

export function pluralFiles(n: number): string {
  if (getLang() === "en") return `${n} ${n === 1 ? "file" : "files"}`
  const mod100 = n % 100
  const mod10 = n % 10
  if (mod100 >= 11 && mod100 <= 14) return `${n} файлов`
  if (mod10 === 1) return `${n} файл`
  if (mod10 >= 2 && mod10 <= 4) return `${n} файла`
  return `${n} файлов`
}

export function pluralErrors(n: number): string {
  if (getLang() === "en") return `${n} ${n === 1 ? "error" : "errors"}`
  const mod100 = n % 100
  const mod10 = n % 10
  if (mod100 >= 11 && mod100 <= 14) return `${n} ошибок`
  if (mod10 === 1) return `${n} ошибка`
  if (mod10 >= 2 && mod10 <= 4) return `${n} ошибки`
  return `${n} ошибок`
}

export function safeParseJson(raw: string | null | undefined): Record<string, unknown> | null {
  if (!raw) return null
  try {
    const parsed = JSON.parse(raw)
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>
    }
    return null
  } catch {
    const outputIdx = raw.indexOf("\nOutput:\n{")
    if (outputIdx >= 0) {
      try {
        const parsed = JSON.parse(raw.slice(outputIdx + "\nOutput:\n".length).trim())
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
          return parsed as Record<string, unknown>
        }
      } catch {
        return null
      }
    }
    return null
  }
}

export function unwrapToolResultObject(res: Record<string, unknown> | null): Record<string, unknown> | null {
  if (!res) return null
  if (Array.isArray(res.content)) {
    for (const part of res.content) {
      if (part && typeof part === "object" && (part as Record<string, unknown>).type === "text") {
        const text = (part as Record<string, unknown>).text
        if (typeof text === "string" && text.trim().startsWith("{")) {
          const inner = safeParseJson(text)
          if (inner) return inner
        }
      }
    }
  }
  if (res.result && typeof res.result === "object" && !Array.isArray(res.result)) {
    const inner = unwrapToolResultObject(res.result as Record<string, unknown>)
    if (inner) return inner
  }
  return res
}

export function prettyJson(raw: string): string {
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
  "followg_write_file",
  "write_file",
  "write_to_file",
  "WriteFile",
  "writeFile",
  "create_file",
  "create_or_update_file",
  "Write",
  "write",
])

const EDIT_TOOL_NAMES = new Set([
  "sandbox_edit_file",
  "sandbox_apply_patch",
  "pc_edit_file",
  "pc_apply_patch",
  "edit_file",
  "edit_file_content",
  "replace_file_content",
  "multi_replace_file_content",
  "Edit",
  "MultiEdit",
  "NotebookEdit",
  "edit",
  "multiedit",
  "apply_patch",
  "apply_diff",
  "patch_file",
  "str_replace",
  "replace_in_file",
  "file_change",
  "replace",
])

const DELETE_TOOL_NAMES = new Set([
  "sandbox_delete_file",
  "pc_delete_file",
  "followg_delete_file",
  "delete_file",
  "remove_file",
  "unlink",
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
export function extractStepDiff(
  argsRaw: string,
  toolName: string
): { path: string; old: string; new: string } | null {
  const name = normalizeToolName((toolName || "").trim())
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

export function formatDurationMs(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return ""
  return formatDurationMsShared(ms)
}

export function formatLiveElapsedMs(ms: number): string {
  const safe = Math.max(0, Number.isFinite(ms) ? ms : 0)
  if (safe < 60_000) return `${(safe / 1000).toFixed(1)}${tr("с", "s")}`
  const m = Math.floor(safe / 60_000)
  const s = Math.floor((safe % 60_000) / 1000)
  return `${m}${tr("м", "m")} ${s}${tr("с", "s")}`
}

export function truncateText(s: string, max: number): string {
  const clean = s.replace(/\s+/g, " ").trim()
  if (clean.length <= max) return clean
  return `${clean.slice(0, max - 1)}…`
}

/**
 * Reads authoritative line diff metrics (`addedLines`, `removedLines`, `created`) produced
 * by the Engine / PC Bridge file tools — the UI no longer recomputes diffs client-side.
 */
function countDiffLines(text: string): number {
  if (!text) return 0
  const trimmedTrailing = text.replace(/\r?\n$/, "")
  if (!trimmedTrailing) return 0
  return trimmedTrailing.split(/\r?\n/).length
}

function resolveToolDiffStats(
  toolName: string,
  args: Record<string, unknown>,
  rawRes: Record<string, unknown> | null
): { addedLines: number; removedLines: number; created: boolean } {
  const cleanName = normalizeToolName(toolName)
  const res = unwrapToolResultObject(rawRes)
  const resData =
    res?.data && typeof res.data === "object" && !Array.isArray(res.data)
      ? (res.data as Record<string, unknown>)
      : null
  const copiedObj =
    cleanName === "pc_copy_to_sandbox" &&
    res?.copiedToSandbox &&
    typeof res.copiedToSandbox === "object"
      ? (res.copiedToSandbox as Record<string, unknown>)
      : null

  const src = copiedObj || resData || res
  const hasAuthoritativeAdded =
    typeof src?.addedLines === "number" || typeof res?.addedLines === "number"
  const hasAuthoritativeRemoved =
    typeof src?.removedLines === "number" || typeof res?.removedLines === "number"
  let added = Number(src?.addedLines ?? res?.addedLines ?? 0) || 0
  let removed = Number(src?.removedLines ?? res?.removedLines ?? 0) || 0
  const created = Boolean(src?.created ?? res?.created)
  if (!hasAuthoritativeAdded && !hasAuthoritativeRemoved && added === 0 && removed === 0) {
    const diff = extractStepDiff(JSON.stringify(args || {}), cleanName)
    if (diff) {
      if (diff.new) added = countDiffLines(diff.new)
      if (diff.old) removed = countDiffLines(diff.old)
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

export function normalizeToolName(rawName: string): string {
  return String(rawName || "")
    .replace(/^mcp__lessgravity__/i, "")
    .replace(/^lessgravity[_:]/i, "")
    .replace(/^default_api:/i, "")
    .replace(/^functions[.:]/i, "")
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
  const res = unwrapToolResultObject(safeParseJson(resultRaw))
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
    case "followg_write_file":
    case "write_file":
    case "write_to_file":
    case "WriteFile":
    case "writeFile":
    case "create_file":
    case "create_or_update_file":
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
      title =
        args.background === true
          ? `${prefix}${tr("Фоновая задача", "Background task")}`
          : `${prefix}${tr("Команда", "Command")}`
      target = truncateText(
        pickArgStr(args, "toolSummary", "description", "name", "CommandLine", "command", "cmd", "input"),
        70
      )
      icon = "terminal"
      break
    case "terminal_wait": {
      title = `${prefix}${tr("Ожидание терминала", "Wait for terminal")}`
      const waitIds = Array.isArray(args.terminal_ids)
        ? args.terminal_ids.filter((item): item is string => typeof item === "string" && item.trim().length > 0)
        : []
      const singleId = pickArgStr(args, "terminal_id")
      if (singleId) {
        target = truncateText(singleId, 60)
      } else if (waitIds.length > 0) {
        target = `${waitIds.length} ${tr("терм.", waitIds.length === 1 ? "term." : "terms.")}`
      } else {
        target = tr("активные задачи", "running tasks")
      }
      icon = "terminal"
      break
    }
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
      } else if (res.background === true || (cleanName === "terminal_exec" && res.status === "running")) {
        const bgName = typeof res.terminalName === "string" && res.terminalName ? ` · ${truncateText(res.terminalName, 24)}` : ""
        summary = `${tr("в фоне", "in background")}${bgName}`
      } else if (cleanName === "terminal_wait" && Array.isArray(res.results)) {
        const waitResults = res.results as Array<Record<string, unknown>>
        const finishedCount = waitResults.filter((item) => item.status !== "running").length
        const anyFailed = waitResults.some(
          (item) => typeof item.exitCode === "number" && item.exitCode !== 0
        )
        failed = anyFailed
        if (res.timedOut === true) {
          summary = `${finishedCount}/${waitResults.length} · ${tr("таймаут", "timed out")}`
        } else if (waitResults.length === 1 && typeof waitResults[0]?.exitCode === "number") {
          summary = `exit ${waitResults[0].exitCode}`
        } else {
          summary = `${finishedCount}/${waitResults.length} ${tr("готово", "done")}`
        }
      } else if (typeof res.exitCode === "number") {
        failed = res.exitCode !== 0
        summary = `exit ${res.exitCode}`
      } else if (
        res.mode === "media" ||
        (res.data && typeof res.data === "object" && (res.data as Record<string, unknown>).mode === "media")
      ) {
        const mediaPayload =
          res.mode === "media" ? res : ((res.data as Record<string, unknown>) || {})
        const nestedMedia =
          mediaPayload.media && typeof mediaPayload.media === "object"
            ? (mediaPayload.media as Record<string, unknown>)
            : null
        const rawMime =
          typeof nestedMedia?.mimeType === "string"
            ? nestedMedia.mimeType
            : typeof mediaPayload.mimeType === "string"
              ? mediaPayload.mimeType
              : ""
        const mimeShort =
          rawMime === "application/pdf"
            ? "PDF"
            : rawMime === "image/jpeg" || rawMime === "image/jpg"
              ? "JPEG"
              : rawMime === "image/svg+xml"
                ? "SVG"
                : rawMime === "audio/mpeg"
                  ? "MP3"
                  : rawMime.includes("/")
                    ? rawMime.split("/")[1].replace(/^x-/, "").split("+")[0].toUpperCase()
                    : ""
        const rawSize = typeof mediaPayload.size === "number" ? mediaPayload.size : undefined
        const sizeLabel =
          typeof rawSize === "number" && Number.isFinite(rawSize) && rawSize > 0
            ? rawSize >= 1024 * 1024
              ? `${(rawSize / (1024 * 1024)).toFixed(1)} ${tr("МБ", "MB")}`
              : rawSize >= 1024
                ? `${Math.round(rawSize / 1024)} ${tr("КБ", "KB")}`
                : `${rawSize} ${tr("Б", "B")}`
            : ""
        summary = [mimeShort, sizeLabel].filter(Boolean).join(" · ")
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
    (WRITE_TOOL_NAMES.has(cleanName) || EDIT_TOOL_NAMES.has(cleanName) || DELETE_TOOL_NAMES.has(cleanName))
  ) {
    if (res && Array.isArray(res.appliedFiles) && res.appliedFiles.length > 0) {
      const add = Number(res.totalAddedLines ?? 0) || 0
      const rem = Number(res.totalRemovedLines ?? 0) || 0
      if (add > 0 || rem > 0) {
        addedLines = add
        removedLines = rem
      }
    } else {
      const d = resolveToolDiffStats(cleanName, args, res)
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
    const cleanToolName = normalizeToolName(s.toolName)
    const args = safeParseJson(s.argsRaw) || {}
    const res = unwrapToolResultObject(safeParseJson(s.resultRaw))
    const isFailed =
      s.status === "error" ||
      res?.ok === false ||
      (typeof res?.exitCode === "number" && res.exitCode !== 0)
    stepsCount++
    if (isFailed) errorsCount++

    if (COMMAND_TOOL_NAMES.has(cleanToolName)) {
      commandsRun++
      if (isFailed) commandsFailed++
      continue
    }

    if (READ_SEARCH_TOOL_NAMES.has(cleanToolName)) {
      if (!isFailed) readsCount++
      continue
    }

    if (isFailed) continue

    const isWrite = WRITE_TOOL_NAMES.has(cleanToolName)
    const isEdit = EDIT_TOOL_NAMES.has(cleanToolName)
    const isDelete = DELETE_TOOL_NAMES.has(cleanToolName)

    if (!isWrite && !isEdit && !isDelete) continue

    // When authoritative sandbox diff is present, only append out-of-sandbox PC Bridge or session temp edits from tool calls.
    if (hasAuthoritativeDiff && !s.isPc && cleanToolName !== "session_temp_write") {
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
      cleanToolName === "pc_copy_to_sandbox" && res?.copiedToSandbox && typeof res.copiedToSandbox === "object"
        ? (res.copiedToSandbox as Record<string, unknown>)
        : null

    let rawPath = ""
    let openPath = ""
    if (cleanToolName === "session_temp_write") {
      const fn = String(args.filename || res?.path || "").replace(/^[/\\]+/, "")
      rawPath = fn ? `temp/${fn}` : ""
      openPath = rawPath
    } else if (copiedObj && typeof copiedObj.path === "string") {
      rawPath = copiedObj.path
      openPath = copiedObj.path
    } else {
      const resData = res?.data && typeof res.data === "object" && !Array.isArray(res.data) ? (res.data as Record<string, unknown>) : null
      rawPath =
        String(resData?.path || res?.path || "").trim() ||
        pickArgStr(args, "path", "Path", "TargetFile", "file_path", "filePath", "target")
      openPath =
        pickArgStr(args, "path", "Path", "TargetFile", "file_path", "filePath", "target") ||
        String(resData?.path || res?.path || "").trim()
    }
    if (!rawPath) continue

    const normKey = normalizeDisplayChangePath(rawPath)
    if (!normKey) continue
    const diffStats = resolveToolDiffStats(cleanToolName, args, res)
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

    const entryIsPc = s.isPc || (cleanToolName !== "session_temp_write" && isHostFilesystemPath(openPath || rawPath))
    const resolvedOpenPath =
      cleanToolName === "session_temp_write"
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
    addedLines: liveStatus === "preparing" || liveStatus === "running" ? undefined : desc.addedLines,
    removedLines: liveStatus === "preparing" || liveStatus === "running" ? undefined : desc.removedLines,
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
            addedLines: status === "done" ? desc.addedLines : undefined,
            removedLines: status === "done" ? desc.removedLines : undefined,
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
          ...(desc.reason ? { reason: desc.reason } : {}),
          summary: desc.summary,
          addedLines: desc.addedLines,
          removedLines: desc.removedLines,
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
    const liveToolById = new Map(activeToolList.map((t) => [t.toolCallId, t]))
    for (let idx = 0; idx < steps.length; idx++) {
      const step = steps[idx]
      if (step.kind !== "tool") continue
      const liveTool = liveToolById.get(step.id)
      if (!liveTool) continue
      if (step.resultRaw === null && (liveTool.status === "done" || liveTool.status === "error")) {
        const mergedLiveTool: LiveToolEvent =
          Object.keys(liveTool.args || {}).length > 0
            ? liveTool
            : { ...liveTool, args: safeParseJson(step.argsRaw) || {} }
        steps[idx] = buildLiveToolTimelineStep(mergedLiveTool)
      } else if (activeToolIds.has(step.id) && step.status !== "running") {
        steps[idx] = { ...step, status: "running" }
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

export function extractStepMediaPreview(step: Extract<TimelineStep, { kind: "tool" }>): StepMediaPreview | null {
  if (!step.resultRaw) return null
  if (
    !step.resultRaw.includes('"media"') &&
    !step.resultRaw.includes('\\"media\\"') &&
    !step.resultRaw.includes('"mode":"media"') &&
    !step.resultRaw.includes('"mode": "media"') &&
    !step.resultRaw.includes('\\"mode\\":\\"media\\"') &&
    !step.resultRaw.includes("Visual media loaded natively")
  ) {
    return null
  }
  const args = safeParseJson(step.argsRaw) || {}
  const res = unwrapToolResultObject(safeParseJson(step.resultRaw))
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

export function sanitizeJsonForDisplay(raw: string): string {
  if (!raw || !raw.includes("data:")) return raw
  return raw.replace(/"data:([^";]+);base64,[A-Za-z0-9+/=]{120,}"/g, (m, mime: string) => {
    const approxKb = Math.max(1, Math.round((m.length * 0.75) / 1024))
    return `"[inline ${mime} · ~${approxKb} KB]"`
  })
}

export function extractStructuredStepView(
  step: Extract<TimelineStep, { kind: "tool" }>
): StructuredStepView | null {
  const args = safeParseJson(step.argsRaw) || {}
  const res = unwrapToolResultObject(safeParseJson(step.resultRaw))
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

  if (!view.command && !view.fileBody && !view.listItems && !view.media && !view.errorText) {
    return null
  }
  return view
}
