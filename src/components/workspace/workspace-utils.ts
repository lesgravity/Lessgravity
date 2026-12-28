import { toast } from "../../toast"
import type {
  AgentProject,
  AgentSession,
  ChatAttachment,
  EffortLevel,
  HarnessId,
  SessionMessage,
  UnifiedModel,
} from "../../types"
import { downloadTextFile, formatTokenCount } from "../../utils/format"
import { getLocale, tr } from "../../i18n"

export { formatTokenCount }

export function normalizeClientHarnessId(raw?: string | null): HarnessId {
  const v = String(raw || "").trim().toLowerCase()
  if (v === "claude-code" || v === "codex" || v === "opencode" || v === "gemini-cli") {
    return v
  }
  return "vanilla"
}

export interface SandboxFileItem {
  path: string
  type: string
  size: number
  source?: "sandbox" | "temp"
  tracked?: boolean
  pcPath?: string
}

export type ComposerPicker = "model" | "effort" | "harness" | "perm" | "context" | "schedule" | null

export interface TemplateVarSpec {
  name: string
  defaultValue: string
}

export function parseTemplateVars(content: string): TemplateVarSpec[] {
  const seen = new Set<string>()
  const out: TemplateVarSpec[] = []
  const re = /\{\{\s*([a-zA-Z0-9_.-]+)(?:\s*:\s*([^}]*))?\s*\}\}/g
  let m: RegExpExecArray | null
  while ((m = re.exec(content)) !== null) {
    const name = m[1].trim()
    if (!name || seen.has(name)) continue
    seen.add(name)
    out.push({ name, defaultValue: (m[2] || "").trim() })
  }
  return out
}

export function renderTemplateContent(content: string, values: Record<string, string>): string {
  return content.replace(/\{\{\s*([a-zA-Z0-9_.-]+)(?:\s*:\s*([^}]*))?\s*\}\}/g, (_m, rawName, rawDef) => {
    const name = String(rawName || "").trim()
    const val = values[name]
    if (typeof val === "string" && val.trim().length > 0) return val.trim()
    const defVal = String(rawDef || "").trim()
    return defVal || `{{${name}}}`
  })
}

export interface ContextCompactionRecord {
  upToSeq: number
  coveredMessages: number
  tokensBefore: number
  tokensAfter: number
  limitTokens: number
  model: string
  mode: "manual" | "auto"
  strategy: "llm" | "extractive"
  summary: string
  summaryPath: string
  transcriptPath: string
  createdAt: string
}

export interface SessionContextStatus {
  sessionId: string
  model: string
  limitTokens: number
  usedTokens: number
  percent: number
  systemTokens: number
  summaryTokens: number
  historyTokens: number
  lastRequestInputTokens: number | null
  messagesTotal: number
  messagesInPrompt: number
  compactedMessages: number
  autoCompactEnabled: boolean
  autoCompactAtPct: number
  canCompact: boolean
  compaction: ContextCompactionRecord | null
  compactionsCount: number
  updatedAt: string
}

export type ContextTone = "ok" | "warn" | "danger"

export function contextTone(percent: number, autoAtPct = 0.75): ContextTone {
  if (percent >= autoAtPct * 100) return "danger"
  if (percent >= 50) return "warn"
  return "ok"
}

export function getEffortMeta(): Record<EffortLevel, { short: string; label: string; desc: string }> {
  return {
    minimal: {
      short: "Min",
      label: "Minimal",
      desc: tr("Минимальное размышление, максимальная скорость", "Minimal reasoning, maximum speed"),
    },
    low: {
      short: "Low",
      label: "Low",
      desc: tr("Быстрый ответ с лёгким анализом", "Fast response with light analysis"),
    },
    medium: {
      short: "Med",
      label: "Medium",
      desc: tr("Сбалансированное соотношение скорости и глубины", "Balanced speed and depth"),
    },
    high: {
      short: "High",
      label: "High",
      desc: tr("Глубокое рассуждение для сложных задач", "Deep reasoning for complex tasks"),
    },
    xhigh: {
      short: "XHigh",
      label: "Extra High",
      desc: tr("Максимальная глубина анализа и верификации", "Maximum depth of analysis and verification"),
    },
    max: {
      short: "Max",
      label: "Max",
      desc: tr("Полный лимит размышлений без ограничений", "Full reasoning budget with no cap"),
    },
  }
}

export function getSlashCommands() {
  return [
    { cmd: "/new", desc: tr("Создать новую сессию", "Create a new session") },
    { cmd: "/clear", desc: tr("Новая сессия в текущем проекте", "New session in current project") },
    { cmd: "/model", desc: tr("Выбрать модель", "Select model") },
    { cmd: "/compact", desc: tr("Сжать контекст и подвести итог", "Compact context and summarize") },
    { cmd: "/settings", desc: tr("Настройки текущей сессии", "Current session settings") },
    { cmd: "/export", desc: tr("Экспорт диалога в Markdown (.md)", "Export conversation to Markdown (.md)") },
    { cmd: "/stop", desc: tr("Остановить выполнение агента", "Stop agent execution") },
  ] as const
}

export function getSamplePrompts(): readonly string[] {
  return [
    tr(
      "Проанализируй структуру проекта в песочнице и предложи план улучшений",
      "Analyze the project structure in the sandbox and propose an improvement plan"
    ),
    tr(
      "Напиши скрипт и проверь его тестами в серверной песочнице",
      "Write a script and verify it with tests in the server sandbox"
    ),
    tr(
      "Проверь доступность локального сервиса на моём ПК (с запросом подтверждения)",
      "Check the availability of a local service on my PC (with confirmation)"
    ),
    tr(
      "Сравни подходы к архитектуре и создай прототип модуля",
      "Compare architecture approaches and build a module prototype"
    ),
  ]
}

const TEXT_EXT_RE =
  /\.(txt|md|markdown|json|jsonl|ya?ml|toml|ini|cfg|conf|env|xml|svg|html?|css|scss|less|js|mjs|cjs|jsx|ts|tsx|py|pyw|go|rs|java|kt|kts|swift|c|h|cc|cpp|hpp|cs|rb|php|sh|bash|zsh|fish|ps1|bat|sql|graphql|gql|csv|tsv|log|dockerfile|makefile|gitignore|dockerignore|editorconfig|lock)$/i

export const MAX_CHAT_ATTACHMENTS = 10
const MAX_ATTACHMENT_BYTES = 20 * 1024 * 1024

export function formatAttachmentSize(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${bytes} B`
}

export function resolveEffectiveEffort(
  models: UnifiedModel[],
  selectedModel: string,
  selectedEffort: EffortLevel
): EffortLevel | undefined {
  const activeModel = models.find((m) => m.id === selectedModel)
  if (!activeModel?.availableEfforts?.length) return undefined
  return activeModel.availableEfforts.includes(selectedEffort)
    ? selectedEffort
    : activeModel.defaultEffort || activeModel.availableEfforts[0]
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result || ""))
    reader.onerror = () =>
      reject(new Error(tr(`Не удалось прочитать файл ${file.name}`, `Failed to read file ${file.name}`)))
    reader.readAsDataURL(file)
  })
}

const IMAGE_OPTIMIZE_THRESHOLD_BYTES = 180 * 1024
const IMAGE_MAX_EDGE_PX = 1600

/**
 * Downscales & re-encodes oversized Retina PNG/JPEG screenshots via native <canvas> to WebP/JPEG
 * before upload (e.g. 1.2 MB macOS Retina PNG -> ~80 KB crisp WebP), keeping uploads fast without
 * degrading UI/code legibility. Animated GIFs and small images pass through untouched.
 */
async function readImageAttachmentOptimized(
  file: File,
  rawMime: string
): Promise<{ dataUrl: string; mimeType: string; size: number }> {
  const fallback = async () => {
    const dataUrl = await readFileAsDataUrl(file)
    return { dataUrl, mimeType: rawMime, size: file.size }
  }
  if (rawMime === "image/gif" || file.size <= IMAGE_OPTIMIZE_THRESHOLD_BYTES) {
    return fallback()
  }
  if (typeof document === "undefined" || typeof URL === "undefined") {
    return fallback()
  }

  let objectUrl = ""
  try {
    objectUrl = URL.createObjectURL(file)
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image()
      el.onload = () => resolve(el)
      el.onerror = () => reject(new Error("Image decode failed"))
      el.src = objectUrl
    })
    const srcW = img.naturalWidth || img.width
    const srcH = img.naturalHeight || img.height
    if (!srcW || !srcH) return fallback()

    const scale = Math.min(1, IMAGE_MAX_EDGE_PX / Math.max(srcW, srcH))
    const dstW = Math.max(1, Math.round(srcW * scale))
    const dstH = Math.max(1, Math.round(srcH * scale))
    const canvas = document.createElement("canvas")
    canvas.width = dstW
    canvas.height = dstH
    const ctx = canvas.getContext("2d")
    if (!ctx) return fallback()
    ctx.drawImage(img, 0, 0, dstW, dstH)

    const toBlob = (type: string, quality: number) =>
      new Promise<Blob | null>((resolve) => canvas.toBlob((b) => resolve(b), type, quality))

    const webpBlob = await toBlob("image/webp", 0.84)
    const candidate =
      webpBlob && webpBlob.type === "image/webp" && webpBlob.size > 0
        ? webpBlob
        : await toBlob("image/jpeg", 0.85)
    if (!candidate || candidate.size >= file.size * 0.9) {
      return fallback()
    }
    const compressedDataUrl = await new Promise<string>((resolve, reject) => {
      const r = new FileReader()
      r.onload = () => resolve(String(r.result || ""))
      r.onerror = () => reject(new Error("Blob encode failed"))
      r.readAsDataURL(candidate)
    })
    return {
      dataUrl: compressedDataUrl,
      mimeType: candidate.type || "image/webp",
      size: candidate.size,
    }
  } catch {
    return fallback()
  } finally {
    if (objectUrl) URL.revokeObjectURL(objectUrl)
  }
}

export async function readFilesAsAttachments(
  inputFiles: FileList | File[],
  existingCount: number
): Promise<ChatAttachment[]> {
  const arr = Array.from(inputFiles)
  if (arr.length === 0) return []

  const remainingSlots = MAX_CHAT_ATTACHMENTS - existingCount
  if (remainingSlots <= 0) {
    toast.warning(
      tr(
        `Можно прикрепить не более ${MAX_CHAT_ATTACHMENTS} файлов к одному сообщению`,
        `You can attach up to ${MAX_CHAT_ATTACHMENTS} files per message`
      )
    )
    return []
  }

  const toProcess = arr.slice(0, remainingSlots)
  if (arr.length > remainingSlots) {
    toast.warning(
      tr(
        `Добавлены первые ${remainingSlots} из ${arr.length} файлов (лимит ${MAX_CHAT_ATTACHMENTS})`,
        `Added first ${remainingSlots} of ${arr.length} files (limit ${MAX_CHAT_ATTACHMENTS})`
      )
    )
  }

  const created: ChatAttachment[] = []
  for (const f of toProcess) {
    if (f.size > MAX_ATTACHMENT_BYTES) {
      toast.error(
        tr(`Файл «${f.name}» превышает лимит 20 МБ`, `File "${f.name}" exceeds the 20 MB limit`)
      )
      continue
    }
    const mime = f.type || "application/octet-stream"
    const isImage = mime.startsWith("image/") && mime !== "image/svg+xml"
    const isText =
      !isImage &&
      (mime.startsWith("text/") ||
        mime === "application/json" ||
        mime === "application/xml" ||
        mime === "application/javascript" ||
        mime === "application/typescript" ||
        mime === "image/svg+xml" ||
        TEXT_EXT_RE.test(f.name))

    try {
      const id = `att_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`
      if (isImage) {
        const optimized = await readImageAttachmentOptimized(f, mime)
        created.push({
          id,
          name: f.name || `image-${Date.now()}.png`,
          mimeType: optimized.mimeType,
          size: optimized.size,
          kind: "image",
          dataUrl: optimized.dataUrl,
        })
      } else if (isText) {
        const textContent = await f.text()
        created.push({
          id,
          name: f.name,
          mimeType: mime === "application/octet-stream" ? "text/plain" : mime,
          size: f.size,
          kind: "text",
          textContent,
        })
      } else {
        const dataUrl = await readFileAsDataUrl(f)
        created.push({
          id,
          name: f.name,
          mimeType: mime,
          size: f.size,
          kind: "binary",
          dataUrl,
        })
      }
    } catch (err) {
      toast.error(err, tr(`Ошибка чтения ${f.name}`, `Failed to read ${f.name}`))
    }
  }
  return created
}

export function exportSessionToMarkdown(
  session: AgentSession,
  project: AgentProject | null,
  messages: SessionMessage[]
): void {
  if (messages.length === 0) return
  const lines: string[] = [
    `# ${session.title}`,
    "",
    `- ${tr("Модель", "Model")}: \`${session.model}\``,
    ...(project ? [`- ${tr("Проект", "Project")}: **${project.name}**`] : []),
    `- ${tr("Дата экспорта", "Export date")}: ${new Date().toLocaleString(getLocale())}`,
    "",
    "---",
    "",
  ]
  for (const m of messages) {
    if (m.role === "user") {
      lines.push(`## ${tr("Пользователь", "User")}`, "", m.content, "")
    } else if (m.role === "assistant") {
      if (m.thinking?.trim()) {
        lines.push(
          `<details><summary>${tr("Размышления", "Reasoning")}</summary>`,
          "",
          m.thinking.trim(),
          "",
          "</details>",
          ""
        )
      }
      if (m.content?.trim()) {
        lines.push(`## ${tr("Агент", "Agent")} (${m.model || session.model})`, "", m.content, "")
      }
    }
  }
  const slug = (session.title || "session").replace(/[^a-zA-Zа-яА-Я0-9_-]+/g, "_").slice(0, 40)
  downloadTextFile(lines.join("\n"), `${slug}-${Date.now()}.md`, "text/markdown;charset=utf-8")
  toast.success(tr("Диалог экспортирован в Markdown", "Conversation exported to Markdown"))
}

export function findElementForSeq(container: HTMLElement, targetSeq: number): HTMLElement | null {
  const exactUser = container.querySelector<HTMLElement>(`[data-lg-user-seq="${targetSeq}"]`)
  if (exactUser) return exactUser
  const turns = container.querySelectorAll<HTMLElement>("[data-lg-turn-min-seq]")
  for (const node of turns) {
    const minSeq = Number(node.dataset.lgTurnMinSeq)
    const maxSeq = Number(node.dataset.lgTurnMaxSeq)
    if (Number.isFinite(minSeq) && Number.isFinite(maxSeq) && targetSeq >= minSeq && targetSeq <= maxSeq) {
      return node
    }
  }
  return null
}

export function takeSmoothChunk(
  buffer: string,
  maxCharsPerTick: number
): { chunk: string; rest: string } {
  if (buffer.length <= maxCharsPerTick) {
    return { chunk: buffer, rest: "" }
  }
  let cut = maxCharsPerTick
  const lookAheadEnd = Math.min(buffer.length, maxCharsPerTick + 14)
  for (let index = maxCharsPerTick; index < lookAheadEnd; index++) {
    const char = buffer[index]
    if (char === " " || char === "\n" || char === "\t") {
      cut = index + 1
      break
    }
  }
  return { chunk: buffer.slice(0, cut), rest: buffer.slice(cut) }
}
