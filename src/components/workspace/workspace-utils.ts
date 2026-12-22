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
import { formatTokenCount } from "../../utils/format"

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

export type ComposerPicker = "model" | "effort" | "harness" | "perm" | "context" | null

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

export const EFFORT_META: Record<EffortLevel, { short: string; label: string; desc: string }> = {
  minimal: { short: "Min", label: "Minimal", desc: "Минимальное размышление, максимальная скорость" },
  low: { short: "Low", label: "Low", desc: "Быстрый ответ с лёгким анализом" },
  medium: { short: "Med", label: "Medium", desc: "Сбалансированное соотношение скорости и глубины" },
  high: { short: "High", label: "High", desc: "Глубокое рассуждение для сложных задач" },
  xhigh: { short: "XHigh", label: "Extra High", desc: "Максимальная глубина анализа и верификации" },
  max: { short: "Max", label: "Max", desc: "Полный лимит размышлений без ограничений" },
}

export const SLASH_COMMANDS = [
  { cmd: "/new", desc: "Создать новую сессию" },
  { cmd: "/clear", desc: "Новая сессия в текущем проекте" },
  { cmd: "/model", desc: "Выбрать модель" },
  { cmd: "/compact", desc: "Сжать контекст и подвести итог" },
  { cmd: "/settings", desc: "Настройки текущей сессии" },
  { cmd: "/export", desc: "Экспорт диалога в Markdown (.md)" },
  { cmd: "/stop", desc: "Остановить выполнение агента" },
] as const

export const SAMPLE_PROMPTS = [
  "Проанализируй структуру проекта в песочнице и предложи план улучшений",
  "Напиши скрипт и проверь его тестами в серверной песочнице",
  "Проверь доступность локального сервиса на моём ПК (с запросом подтверждения)",
  "Сравни подходы к архитектуре и создай прототип модуля",
] as const

const TEXT_EXT_RE =
  /\.(txt|md|markdown|json|jsonl|ya?ml|toml|ini|cfg|conf|env|xml|svg|html?|css|scss|less|js|mjs|cjs|jsx|ts|tsx|py|pyw|go|rs|java|kt|kts|swift|c|h|cc|cpp|hpp|cs|rb|php|sh|bash|zsh|fish|ps1|bat|sql|graphql|gql|csv|tsv|log|dockerfile|makefile|gitignore|dockerignore|editorconfig|lock)$/i

export const MAX_CHAT_ATTACHMENTS = 10
const MAX_ATTACHMENT_BYTES = 15 * 1024 * 1024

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
    reader.onerror = () => reject(new Error(`Не удалось прочитать файл ${file.name}`))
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
    toast.warning(`Можно прикрепить не более ${MAX_CHAT_ATTACHMENTS} файлов к одному сообщению`)
    return []
  }

  const toProcess = arr.slice(0, remainingSlots)
  if (arr.length > remainingSlots) {
    toast.warning(
      `Добавлены первые ${remainingSlots} из ${arr.length} файлов (лимит ${MAX_CHAT_ATTACHMENTS})`
    )
  }

  const created: ChatAttachment[] = []
  for (const f of toProcess) {
    if (f.size > MAX_ATTACHMENT_BYTES) {
      toast.error(`Файл «${f.name}» превышает лимит 15 МБ`)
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
      toast.error(err, `Ошибка чтения ${f.name}`)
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
    `- Модель: \`${session.model}\``,
    ...(project ? [`- Проект: **${project.name}**`] : []),
    `- Дата экспорта: ${new Date().toLocaleString()}`,
    "",
    "---",
    "",
  ]
  for (const m of messages) {
    if (m.role === "user") {
      lines.push("## Пользователь", "", m.content, "")
    } else if (m.role === "assistant") {
      if (m.thinking?.trim()) {
        lines.push("<details><summary>Размышления</summary>", "", m.thinking.trim(), "", "</details>", "")
      }
      if (m.content?.trim()) {
        lines.push(`## Агент (${m.model || session.model})`, "", m.content, "")
      }
    }
  }
  const blob = new Blob([lines.join("\n")], { type: "text/markdown;charset=utf-8" })
  const url = URL.createObjectURL(blob)
  const a = document.createElement("a")
  a.href = url
  const slug = (session.title || "session").replace(/[^a-zA-Zа-яА-Я0-9_-]+/g, "_").slice(0, 40)
  a.download = `${slug}-${Date.now()}.md`
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
  toast.success("Диалог экспортирован в Markdown")
}
