import {
  Children,
  cloneElement,
  isValidElement,
  memo,
  useEffect,
  useId,
  useMemo,
  useState,
  type ReactElement,
  type ReactNode,
} from "react"
import ReactMarkdown from "react-markdown"
import remarkGfm from "remark-gfm"
import remarkMath from "remark-math"
import rehypeHighlight from "rehype-highlight"
import rehypeKatex from "rehype-katex"
import rehypeRaw from "rehype-raw"
import rehypeSanitize, { defaultSchema } from "rehype-sanitize"
import {
  AlertCircle,
  AlertTriangle,
  Check,
  Code2,
  Copy,
  Download,
  ExternalLink,
  FolderOpen,
  GitBranch,
  Info,
  Lightbulb,
  Maximize2,
  ShieldAlert,
  WrapText,
  X,
} from "lucide-react"
import { copyImageFromSrc, copyText, downloadFromSrc, guessFileName, openContextMenu } from "./ContextMenu"
import { tr, useI18n } from "../i18n"

const SANITIZE_SCHEMA = {
  ...defaultSchema,
  tagNames: [
    ...(defaultSchema.tagNames || []),
    "details",
    "summary",
    "kbd",
    "mark",
    "sub",
    "sup",
    "abbr",
    "ins",
    "del",
    "u",
  ],
  attributes: {
    ...defaultSchema.attributes,
    code: [
      ...(defaultSchema.attributes?.code || []),
      ["className", /^language-/, "math-inline", "math-display"],
    ],
    span: [...(defaultSchema.attributes?.span || []), ["className", /^math-/]],
    div: [...(defaultSchema.attributes?.div || []), ["className", /^math-/]],
    input: [
      ...(defaultSchema.attributes?.input || []),
      ["type", "checkbox"],
      "checked",
      "disabled",
    ],
    details: ["open"],
    img: ["src", "alt", "title", "width", "height"],
  },
  protocols: {
    ...defaultSchema.protocols,
    href: [...(defaultSchema.protocols?.href || ["http", "https", "mailto"]), "file", "sandbox", "pc"],
  },
}

function safeMarkdownUrlTransform(url: string): string {
  const trimmed = String(url || "").trim()
  if (!trimmed) return ""
  const colonIdx = trimmed.indexOf(":")
  const slashIdx = trimmed.indexOf("/")
  const qIdx = trimmed.indexOf("?")
  const hashIdx = trimmed.indexOf("#")
  const hasScheme =
    colonIdx > 0 &&
    (slashIdx === -1 || colonIdx < slashIdx) &&
    (qIdx === -1 || colonIdx < qIdx) &&
    (hashIdx === -1 || colonIdx < hashIdx)
  if (!hasScheme) {
    return trimmed
  }
  const scheme = trimmed.slice(0, colonIdx).toLowerCase()
  if (
    scheme === "http" ||
    scheme === "https" ||
    scheme === "mailto" ||
    scheme === "file" ||
    scheme === "sandbox" ||
    scheme === "pc"
  ) {
    return trimmed
  }
  return ""
}

const CLICKABLE_FILE_EXT_RE =
  /\.(?:tsx?|jsx?|mjs|cjs|jsonc?|md|mdx|css|scss|less|html?|xml|svg|ya?ml|toml|ini|conf|cfg|env|sh|zsh|bash|fish|py|rb|go|rs|java|kt|swift|c|cc|cpp|h|hpp|cs|php|sql|txt|log|csv|pdf|png|jpe?g|gif|webp|ico|mp3|wav|mp4|webm|mov|zip|tar|gz|dmg|pkg|app|lock|dockerfile)(?::\d+(?::\d+)?)?(?:#L\d+(?:-L?\d+)?)?$/i

const MIME_LIKE_RE =
  /^(?:text|image|audio|video|application|font|multipart)\/[a-z0-9.+-]+$/i

function detectClickablePath(
  rawInput: string
): { path: string; target: "pc" | "sandbox" | "auto" } | null {
  const raw = String(rawInput || "").trim()
  if (!raw || raw.length > 320 || /[\r\n\t]/.test(raw)) return null
  if (/^https?:\/\//i.test(raw) || /^mailto:/i.test(raw) || MIME_LIKE_RE.test(raw)) return null
  if (raw.startsWith("-") || raw.startsWith("--") || raw.includes("&&") || raw.includes("|")) return null

  if (/^sandbox:\/\//i.test(raw)) {
    return { path: raw.replace(/^sandbox:\/\//i, ""), target: "sandbox" }
  }
  if (/^(?:file|pc):\/\//i.test(raw)) {
    let cleaned = raw.replace(/^(?:file|pc):\/\//i, "")
    if (/^\/[a-zA-Z]:\//.test(cleaned)) cleaned = cleaned.slice(1)
    return { path: cleaned, target: "pc" }
  }
  if (raw === "/workspace" || raw.startsWith("/workspace/")) {
    return { path: raw, target: "sandbox" }
  }
  if (
    /^\/(?:Users|home|Applications|Volumes|private|opt|var|tmp)\/[^"'<>|\r\n\t]+$/i.test(raw) ||
    /^~\/[^"'<>|\r\n\t]+$/.test(raw) ||
    /^[a-zA-Z]:[\\/][^"'<>|\r\n\t]+$/.test(raw)
  ) {
    // Reject obvious multi-word shell commands accidentally wrapped in backticks (e.g. "/Users/a/app --flag arg")
    if (!/\s--?[a-zA-Z0-9]|\s[|&;><]/.test(raw)) {
      return { path: raw, target: "pc" }
    }
  }
  if (raw === "temp" || /^temp\/[^\s"'<>]+$/i.test(raw)) {
    return { path: raw, target: "sandbox" }
  }
  // Relative file path with directory separator and recognizable extension (allows single spaces inside folder/file names)
  if (
    !/\s--?[a-zA-Z0-9]|\s[|&;><]|[\r\n\t]/.test(raw) &&
    raw.includes("/") &&
    !raw.startsWith("/") &&
    CLICKABLE_FILE_EXT_RE.test(raw)
  ) {
    return { path: raw, target: "auto" }
  }
  return null
}

/**
 * Percent-encodes raw spaces inside Markdown `(file:///...)`, `(pc://...)`, or `(sandbox:///...)`
 * link destinations outside code blocks, because CommonMark rejects unencoded spaces in `[label](url)`!
 */
function encodeLocalLinkSpaces(md: string): string {
  if (!md || !/(?:file|pc|sandbox):\/\//i.test(md)) return md
  const parts = md.split(/(```[\s\S]*?```|~~~[\s\S]*?~~~|`[^`\n]+`)/g)
  return parts
    .map((segment, idx) => {
      if (idx % 2 === 1) return segment
      return segment.replace(
        /(\[[^\]]+\]\()((?:file|pc|sandbox):\/\/[^\r\n)]+)(\))/gi,
        (full, open: string, href: string, close: string) => {
          if (!/\s/.test(href)) return full
          return `${open}${href.replace(/ /g, "%20")}${close}`
        }
      )
    })
    .join("")
}

/**
 * Converts bare host/sandbox paths in prose (outside code blocks, inline code, and existing links)
 * into clickable Markdown links so paths like `/Applications/Lessgravity.app`,
 * `/Users/artem/CoDe/IT/nintendo switch/file.jpg`, or `/workspace/...` always open directly on click.
 */
function autoLinkBarePaths(md: string): string {
  const normalized = encodeLocalLinkSpaces(md)
  if (!normalized || (!normalized.includes("/") && !normalized.includes(":\\"))) return normalized
  const parts = normalized.split(/(```[\s\S]*?```|~~~[\s\S]*?~~~|`[^`\n]+`|\[[^\]]*\]\([^)]+\))/g)
  // Matches path segments, allowing internal spaces inside directory segments that continue with `/`
  // (e.g. `/Users/artem/CoDe/IT/nintendo switch/live_test_shots/09.jpg`) or end in a known extension.
  const barePathRe =
    /(^|[\s([{"'«—–])((?:\/(?:Users|home|Applications|Volumes|opt|var|tmp|workspace)\/|~\/)(?:[^\s)\]}"'»,;:!?/]+(?: [a-zA-Z0-9._-]+(?=\/|\.(?:[a-zA-Z0-9]{1,8})(?:$|[\s)\]}"'»,;:!?])))*\/)*[^\s)\]}"'»,;:!?/]+(?: [a-zA-Z0-9._-]+\.(?:[a-zA-Z0-9]{1,8}))?)/g
  return parts
    .map((segment, idx) => {
      if (idx % 2 === 1) return segment
      return segment.replace(barePathRe, (full, prefix: string, rawPath: string) => {
        const cleanPath = rawPath.replace(/[.,;:]+$/, "")
        const trailing = rawPath.slice(cleanPath.length)
        if (!cleanPath || cleanPath.length < 4) return full
        const encoded = encodeURI(cleanPath)
        const href = cleanPath.startsWith("/workspace/")
          ? `sandbox:///${encodeURI(cleanPath.slice("/workspace/".length))}`
          : `file://${encoded}`
        return `${prefix}[${cleanPath}](${href})${trailing}`
      })
    })
    .join("")
}

function dispatchOpenFileLink(
  path: string,
  target: "pc" | "sandbox" | "auto",
  opts?: { openNative?: boolean; revealInFolder?: boolean }
) {
  window.dispatchEvent(
    new CustomEvent("lg:open-file-link", {
      detail: {
        path,
        target,
        openNative: Boolean(opts?.openNative),
        revealInFolder: Boolean(opts?.revealInFolder),
      },
    })
  )
}

/**
 * Normalizes `\[ ... \]` and `\( ... \)` LaTeX delimiters to `$$ ... $$` and `$ ... $`
 * ONLY outside fenced code blocks and inline code spans so remark-math renders every model's math.
 */
function normalizeMathDelimiters(md: string): string {
  if (!md || (!md.includes("\\(") && !md.includes("\\["))) return md
  const parts = md.split(/(```[\s\S]*?```|~~~[\s\S]*?~~~|`[^`\n]+`)/g)
  return parts
    .map((segment, idx) => {
      // Odd indices are code blocks / inline code spans — never touch them
      if (idx % 2 === 1) return segment
      return segment
        .replace(/\\\[([\s\S]+?)\\\]/g, (_m, inner: string) => `\n$$\n${inner.trim()}\n$$\n`)
        .replace(/\\\((.+?)\\\)/g, (_m, inner: string) => `$${inner.trim()}$`)
    })
    .join("")
}

function extractText(node: ReactNode): string {
  if (typeof node === "string" || typeof node === "number") return String(node)
  if (Array.isArray(node)) return node.map(extractText).join("")
  if (isValidElement(node)) {
    return extractText((node.props as { children?: ReactNode })?.children)
  }
  return ""
}

let mermaidInitialized = false

function MermaidBlock({ code }: { code: string }) {
  const { L } = useI18n()
  const reactId = useId().replace(/[^a-zA-Z0-9_-]/g, "")
  const [svg, setSvg] = useState<string | null>(null)
  const [failed, setFailed] = useState(false)
  const [showCode, setShowCode] = useState(false)
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    let cancelled = false
    const trimmed = code.trim()
    if (!trimmed) return
    import("mermaid")
      .then(async (mod) => {
        const mermaid = mod.default
        if (!mermaidInitialized) {
          mermaid.initialize({
            startOnLoad: false,
            theme: "dark",
            securityLevel: "strict",
            themeVariables: {
              darkMode: true,
              background: "#090a12",
              primaryColor: "#2d1f54",
              primaryTextColor: "#f4f4f5",
              primaryBorderColor: "#7c3aed",
              lineColor: "#67e8f9",
              secondaryColor: "#171a2b",
              tertiaryColor: "#111320",
              fontFamily: "Inter, system-ui, sans-serif",
            },
          })
          mermaidInitialized = true
        }
        const renderId = `mmd_${reactId}_${Date.now()}`
        const { svg: rendered } = await mermaid.render(renderId, trimmed)
        if (!cancelled) {
          setSvg(rendered)
          setFailed(false)
        }
      })
      .catch(() => {
        if (!cancelled) {
          setFailed(true)
        }
      })
    return () => {
      cancelled = true
    }
  }, [code, reactId])

  function handleCopy() {
    navigator.clipboard.writeText(code).catch(() => {})
    setCopied(true)
    setTimeout(() => setCopied(false), 1500)
  }

  function handleContextMenu(event: React.MouseEvent) {
    const lineCount = code.split("\n").length
    openContextMenu(
      event,
      [
        {
          label: L("Копировать код диаграммы", "Copy diagram code"),
          hint: "⌘C",
          icon: <Copy className="w-3.5 h-3.5" />,
          onSelect: () => copyText(code, L("Код диаграммы скопирован", "Diagram code copied")),
        },
        {
          label: L("Копировать как Markdown", "Copy as Markdown"),
          icon: <Code2 className="w-3.5 h-3.5" />,
          onSelect: () => copyText("```mermaid\n" + code + "\n```", L("Блок скопирован", "Block copied")),
        },
      ],
      {
        title: L("Mermaid-диаграмма", "Mermaid diagram"),
        subtitle: L(`${lineCount} строк`, `${lineCount} ${lineCount === 1 ? "line" : "lines"}`),
      }
    )
  }

  return (
    <div
      onContextMenu={handleContextMenu}
      className="my-2.5 rounded-xl border border-white/[0.09] bg-[#090a12] overflow-hidden"
    >
      <div className="flex items-center justify-between px-3 py-1.5 border-b border-white/[0.07] bg-white/[0.03] text-[11px] font-mono text-zinc-400">
        <span className="inline-flex items-center gap-1.5 text-cyan-300">
          <GitBranch className="w-3.5 h-3.5" /> mermaid
        </span>
        <div className="flex items-center gap-1">
          {svg && !failed && (
            <button
              type="button"
              onClick={() => setShowCode((v) => !v)}
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md hover:bg-white/[0.08] text-zinc-300 transition cursor-pointer text-[10px]"
            >
              <Code2 className="w-3 h-3" />
              {showCode ? L("Диаграмма", "Diagram") : L("Код", "Code")}
            </button>
          )}
          <button
            type="button"
            onClick={handleCopy}
            className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md hover:bg-white/[0.08] hover:text-zinc-100 transition cursor-pointer"
            title={L("Копировать код диаграммы", "Copy diagram code")}
          >
            {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
          </button>
        </div>
      </div>

      {svg && !failed && !showCode ? (
        <div
          className="p-4 overflow-x-auto flex justify-center bg-[#090a12] [&_svg]:max-w-full [&_svg]:h-auto"
          dangerouslySetInnerHTML={{ __html: svg }}
        />
      ) : (
        <pre className="p-3 overflow-x-auto text-[12.5px] leading-relaxed font-mono text-zinc-200">
          <code>{code}</code>
        </pre>
      )}
    </div>
  )
}

function CodeBlock({
  language,
  code,
  renderedCode,
}: {
  language: string
  code: string
  renderedCode: ReactNode
}) {
  const { L } = useI18n()
  const [copied, setCopied] = useState(false)
  const [wrapped, setWrapped] = useState(false)

  if (language.toLowerCase() === "mermaid") {
    return <MermaidBlock code={code} />
  }

  function handleCopy() {
    navigator.clipboard.writeText(code).catch(() => {})
    setCopied(true)
    setTimeout(() => setCopied(false), 1500)
  }

  function handleContextMenu(event: React.MouseEvent) {
    const lineCount = code.split("\n").length
    openContextMenu(
      event,
      [
        {
          label: L("Копировать код", "Copy code"),
          hint: "⌘C",
          icon: <Copy className="w-3.5 h-3.5" />,
          onSelect: () => copyText(code, L("Код скопирован", "Code copied")),
        },
        {
          label: L("Копировать как Markdown", "Copy as Markdown"),
          icon: <Code2 className="w-3.5 h-3.5" />,
          onSelect: () =>
            copyText("```" + (language || "") + "\n" + code + "\n```", L("Блок скопирован", "Block copied")),
        },
        {
          label: L("Сохранить как файл…", "Save as file…"),
          separatorBefore: true,
          icon: <Download className="w-3.5 h-3.5" />,
          onSelect: () => {
            const ext = language && /^[a-z0-9+#]+$/i.test(language) ? language : "txt"
            downloadFromSrc(
              `data:text/plain;charset=utf-8,${encodeURIComponent(code)}`,
              `snippet.${ext}`
            )
          },
        },
        {
          label: wrapped
            ? L("Отключить перенос строк", "Disable line wrap")
            : L("Переносить длинные строки", "Wrap long lines"),
          icon: <WrapText className="w-3.5 h-3.5" />,
          onSelect: () => setWrapped((v) => !v),
        },
      ],
      {
        title: language ? `${L("Код", "Code")} · ${language}` : L("Код", "Code"),
        subtitle: L(`${lineCount} строк`, `${lineCount} ${lineCount === 1 ? "line" : "lines"}`),
      }
    )
  }

  return (
    <div
      onContextMenu={handleContextMenu}
      className="my-2.5 rounded-xl border border-white/[0.09] bg-[#090a12] overflow-hidden"
    >
      <div className="flex items-center justify-between px-3 py-1.5 border-b border-white/[0.07] bg-white/[0.03] text-[11px] font-mono text-zinc-400">
        <span>{language || "code"}</span>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setWrapped((v) => !v)}
            className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md transition cursor-pointer ${
              wrapped
                ? "bg-violet-500/20 text-violet-200"
                : "hover:bg-white/[0.08] hover:text-zinc-100"
            }`}
            title={
              wrapped
                ? L("Отключить перенос строк", "Disable line wrap")
                : L("Переносить длинные строки", "Wrap long lines")
            }
          >
            <WrapText className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={handleCopy}
            className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md hover:bg-white/[0.08] hover:text-zinc-100 transition cursor-pointer"
            title={L("Копировать код", "Copy code")}
          >
            {copied ? (
              <Check className="w-3.5 h-3.5 text-emerald-400" />
            ) : (
              <Copy className="w-3.5 h-3.5" />
            )}
          </button>
        </div>
      </div>
      <pre
        className={`p-3 overflow-x-auto text-[12.5px] leading-relaxed font-mono text-zinc-200 ${
          wrapped ? "whitespace-pre-wrap break-words" : ""
        }`}
      >
        {renderedCode}
      </pre>
    </div>
  )
}

/** Right-click menu for every image rendered from markdown (copy / save / open / zoom). */
function openImageMenu(
  event: React.MouseEvent,
  src: string,
  alt: string | undefined,
  onZoom: () => void
): void {
  const isRemote = /^https?:/i.test(src)
  openContextMenu(
    event,
    [
      {
        label: tr("Копировать изображение", "Copy image"),
        hint: "⌘C",
        icon: <Copy className="w-3.5 h-3.5" />,
        onSelect: () => copyImageFromSrc(src),
      },
      {
        label: tr("Сохранить изображение…", "Save image…"),
        icon: <Download className="w-3.5 h-3.5" />,
        onSelect: () => downloadFromSrc(src, guessFileName(src, alt || "image")),
      },
      {
        label: tr("Открыть в браузере", "Open in browser"),
        separatorBefore: true,
        icon: <ExternalLink className="w-3.5 h-3.5" />,
        onSelect: () => {
          if (isRemote && typeof window.lessgravityDesktop !== "undefined") {
            window.lessgravityDesktop.openExternal(src).catch(() => {})
          } else {
            window.open(src, "_blank", "noopener")
          }
        },
      },
      {
        label: tr("Копировать ссылку", "Copy link"),
        icon: <Code2 className="w-3.5 h-3.5" />,
        disabled: src.startsWith("data:"),
        onSelect: () => copyText(src, tr("Ссылка скопирована", "Link copied")),
      },
      {
        label: tr("Открыть крупно", "View full size"),
        separatorBefore: true,
        icon: <Maximize2 className="w-3.5 h-3.5" />,
        onSelect: onZoom,
      },
    ],
    { title: alt || tr("Изображение", "Image") }
  )
}

type AlertKind = "NOTE" | "TIP" | "IMPORTANT" | "WARNING" | "CAUTION"

const ALERT_STYLES: Record<
  AlertKind,
  { labelRu: string; labelEn: string; border: string; bg: string; title: string; Icon: typeof Info }
> = {
  NOTE: {
    labelRu: "Заметка",
    labelEn: "Note",
    border: "border-sky-500/50",
    bg: "bg-sky-500/[0.07]",
    title: "text-sky-300",
    Icon: Info,
  },
  TIP: {
    labelRu: "Совет",
    labelEn: "Tip",
    border: "border-emerald-500/50",
    bg: "bg-emerald-500/[0.07]",
    title: "text-emerald-300",
    Icon: Lightbulb,
  },
  IMPORTANT: {
    labelRu: "Важно",
    labelEn: "Important",
    border: "border-violet-500/55",
    bg: "bg-violet-500/[0.08]",
    title: "text-violet-300",
    Icon: AlertCircle,
  },
  WARNING: {
    labelRu: "Предупреждение",
    labelEn: "Warning",
    border: "border-amber-500/55",
    bg: "bg-amber-500/[0.08]",
    title: "text-amber-300",
    Icon: AlertTriangle,
  },
  CAUTION: {
    labelRu: "Осторожно",
    labelEn: "Caution",
    border: "border-rose-500/55",
    bg: "bg-rose-500/[0.08]",
    title: "text-rose-300",
    Icon: ShieldAlert,
  },
}

function parseGitHubAlert(children: ReactNode): { kind: AlertKind; body: ReactNode } | null {
  const arr = Children.toArray(children)
  const firstIdx = arr.findIndex((c) => typeof c !== "string" || c.trim() !== "")
  if (firstIdx < 0) return null
  const first = arr[firstIdx]
  if (!isValidElement(first)) return null
  const firstProps = first.props as { children?: ReactNode }
  const innerArr = Children.toArray(firstProps.children)
  if (innerArr.length === 0 || typeof innerArr[0] !== "string") return null
  const match = /^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]\s*\n?/i.exec(innerArr[0])
  if (!match) return null
  const kind = match[1].toUpperCase() as AlertKind
  const remainder = innerArr[0].slice(match[0].length)
  const newInner = [
    ...(remainder ? [remainder] : []),
    ...innerArr.slice(1),
  ]
  const nextChildren = [...arr]
  if (newInner.length > 0) {
    nextChildren[firstIdx] = cloneElement(first as ReactElement<{ children?: ReactNode }>, {}, ...newInner)
  } else {
    nextChildren.splice(firstIdx, 1)
  }
  return { kind, body: nextChildren }
}

const REMARK_PLUGINS = [remarkGfm, remarkMath]
const REHYPE_PLUGINS = [
  rehypeRaw,
  [rehypeSanitize, SANITIZE_SCHEMA],
  [rehypeKatex, { throwOnError: false, strict: false }],
  [rehypeHighlight, { detect: false, ignoreMissing: true }],
] as const

const STREAMING_REHYPE_PLUGINS = [
  rehypeRaw,
  [rehypeSanitize, SANITIZE_SCHEMA],
] as const

export const MarkdownContent = memo(function MarkdownContent({
  content,
  compact = false,
  streaming = false,
}: {
  content: string
  compact?: boolean
  streaming?: boolean
}) {
  const { L } = useI18n()
  const [lightboxSrc, setLightboxSrc] = useState<{ src: string; alt?: string } | null>(null)
  const normalized = useMemo(
    () => (streaming ? content : autoLinkBarePaths(normalizeMathDelimiters(content))),
    [content, streaming]
  )
  const markdownComponents = useMemo(
    () => ({
      h1: ({ children }: { children?: ReactNode }) => (
        <h1 className="text-lg font-bold text-white mt-4 mb-2 pb-1 border-b border-white/[0.08]">
          {children}
        </h1>
      ),
      h2: ({ children }: { children?: ReactNode }) => (
        <h2 className="text-base font-bold text-white mt-3.5 mb-2">{children}</h2>
      ),
      h3: ({ children }: { children?: ReactNode }) => (
        <h3 className="text-[14.5px] font-semibold text-zinc-100 mt-3 mb-1.5">{children}</h3>
      ),
      h4: ({ children }: { children?: ReactNode }) => (
        <h4 className="text-sm font-semibold text-zinc-200 mt-2.5 mb-1">{children}</h4>
      ),
      p: ({ children }: { children?: ReactNode }) => <p className="my-2 leading-relaxed">{children}</p>,
      strong: ({ children }: { children?: ReactNode }) => <strong className="font-semibold text-white">{children}</strong>,
      em: ({ children }: { children?: ReactNode }) => <em className="italic text-zinc-200">{children}</em>,
      del: ({ children }: { children?: ReactNode }) => <del className="line-through text-zinc-500">{children}</del>,
      mark: ({ children }: { children?: ReactNode }) => (
        <mark className="px-1 py-0.5 rounded bg-amber-400/20 text-amber-100">{children}</mark>
      ),
      kbd: ({ children }: { children?: ReactNode }) => (
        <kbd className="px-1.5 py-0.5 rounded-md border border-white/[0.18] bg-white/[0.07] font-mono text-[11px] text-zinc-200 shadow-inner">
          {children}
        </kbd>
      ),
      details: ({ children, ...props }: { children?: ReactNode } & Record<string, unknown>) => (
        <details
          {...props}
          className="my-2.5 rounded-xl border border-white/[0.09] bg-white/[0.025] px-3.5 py-2 open:pb-3"
        >
          {children}
        </details>
      ),
      summary: ({ children }: { children?: ReactNode }) => (
        <summary className="cursor-pointer select-none font-medium text-zinc-200 hover:text-white">
          {children}
        </summary>
      ),
      ul: ({ children, className }: { children?: ReactNode; className?: string }) => {
        const isTaskList = Boolean(className && className.includes("contains-task-list"))
        return (
          <ul
            className={`my-2 space-y-1 ${
              isTaskList ? "pl-1 list-none" : "pl-5 list-disc marker:text-violet-400/80"
            }`}
          >
            {children}
          </ul>
        )
      },
      ol: ({ children }: { children?: ReactNode }) => (
        <ol className="my-2 pl-5 list-decimal space-y-1 marker:text-violet-300/80">{children}</ol>
      ),
      li: ({ children, className }: { children?: ReactNode; className?: string }) => {
        const isTaskItem = Boolean(className && className.includes("task-list-item"))
        return (
          <li
            className={
              isTaskItem
                ? "flex items-start gap-2 [&>p]:my-0"
                : "pl-0.5 [&>p]:my-0.5"
            }
          >
            {children}
          </li>
        )
      },
      input: ({ type, checked }: { type?: string; checked?: boolean }) => {
        if (type === "checkbox") {
          return (
            <input
              type="checkbox"
              checked={Boolean(checked)}
              readOnly
              className="mt-1 accent-violet-500 rounded pointer-events-none shrink-0"
            />
          )
        }
        return null
      },
      blockquote: ({ children }: { children?: ReactNode }) => {
        const alert = parseGitHubAlert(children)
        if (alert) {
          const st = ALERT_STYLES[alert.kind]
          const Icon = st.Icon
          return (
            <div
              className={`my-2.5 rounded-xl border-l-[3px] border border-white/[0.06] ${st.border} ${st.bg} px-3.5 py-2.5`}
            >
              <div className={`flex items-center gap-1.5 text-xs font-semibold mb-1 ${st.title}`}>
                <Icon className="w-3.5 h-3.5 shrink-0" />
                {L(st.labelRu, st.labelEn)}
              </div>
              <div className="text-zinc-200 [&>*:first-child]:mt-0 [&>*:last-child]:mb-0">
                {alert.body}
              </div>
            </div>
          )
        }
        return (
          <blockquote className="my-2.5 pl-3.5 border-l-2 border-violet-500/60 bg-violet-500/[0.04] py-1.5 pr-3 rounded-r-lg text-zinc-300 italic">
            {children}
          </blockquote>
        )
      },
      hr: () => <hr className="my-3.5 border-white/[0.1]" />,
      a: ({ href, children }: { href?: string; children?: ReactNode }) => {
        const rawHref = String(href || "").trim()
        const isWeb = /^https?:\/\//i.test(rawHref) || /^mailto:/i.test(rawHref)
        const isHashOnly = rawHref.startsWith("#")
        const isSandboxProto = /^sandbox:\/\//i.test(rawHref)
        const isPcProto = /^(?:file|pc):\/\//i.test(rawHref)
        const isFileOrFolderLink = !isWeb && !isHashOnly && rawHref.length > 0

        const cleanFilePath = () => {
          let cleaned = rawHref
            .replace(/^(?:file|sandbox|pc):\/\//i, "")
            .replace(/#L\d+(?:-L?\d+)?$/i, "")
          try {
            cleaned = decodeURIComponent(cleaned)
          } catch {
            // keep original
          }
          if (/^\/[a-zA-Z]:\//.test(cleaned)) cleaned = cleaned.slice(1)
          return cleaned
        }
        const linkTarget: "pc" | "sandbox" | "auto" = isSandboxProto
          ? "sandbox"
          : isPcProto
            ? "pc"
            : "auto"

        return (
          <a
            href={href}
            target={isWeb ? "_blank" : undefined}
            rel={isWeb ? "noreferrer" : undefined}
            title={
              isFileOrFolderLink
                ? L(
                    `${rawHref} (клик — открыть, ⌘/Ctrl+клик — в системе, ПКМ — меню)`,
                    `${rawHref} (click to open, ⌘/Ctrl+click to open natively, right-click for menu)`
                  )
                : rawHref || undefined
            }
            onClick={(e) => {
              if (!rawHref || isHashOnly) return
              if (isFileOrFolderLink) {
                e.preventDefault()
                dispatchOpenFileLink(cleanFilePath(), linkTarget, {
                  openNative: Boolean(e.metaKey || e.ctrlKey),
                })
                return
              }
              if (isWeb && window.lessgravityDesktop) {
                e.preventDefault()
                window.lessgravityDesktop.openExternal(rawHref).catch(() => {})
              }
            }}
            onContextMenu={(event) => {
              if (!isFileOrFolderLink) return
              const path = cleanFilePath()
              openContextMenu(
                event,
                [
                  {
                    label: L("Открыть", "Open"),
                    icon: <ExternalLink className="w-3.5 h-3.5" />,
                    onSelect: () => dispatchOpenFileLink(path, linkTarget),
                  },
                  ...(window.lessgravityDesktop
                    ? [
                        {
                          label: L("Показать в Finder / Проводнике", "Reveal in Finder / Explorer"),
                          icon: <FolderOpen className="w-3.5 h-3.5" />,
                          onSelect: () =>
                            dispatchOpenFileLink(path, linkTarget, { revealInFolder: true }),
                        },
                        {
                          label: L("Открыть в системе", "Open natively"),
                          onSelect: () =>
                            dispatchOpenFileLink(path, linkTarget, { openNative: true }),
                        },
                      ]
                    : []),
                  {
                    label: L("Копировать путь", "Copy path"),
                    separatorBefore: true,
                    icon: <Copy className="w-3.5 h-3.5" />,
                    onSelect: () => copyText(path, L("Путь скопирован", "Path copied")),
                  },
                ],
                {
                  title: path.split("/").pop() || path,
                  subtitle: path,
                }
              )
            }}
            className="text-zinc-100 hover:text-white underline decoration-white/35 hover:decoration-white/75 underline-offset-2 transition cursor-pointer"
          >
            {children}
          </a>
        )
      },
      img: ({ src, alt }: { src?: string; alt?: string }) => {
        if (!src) return null
        return (
          <img
            src={src}
            alt={alt || ""}
            onClick={() => setLightboxSrc({ src, alt })}
            onContextMenu={(event) =>
              openImageMenu(event, src, alt, () => setLightboxSrc({ src, alt }))
            }
            className="my-2 max-w-full max-h-80 rounded-xl border border-white/[0.1] object-contain cursor-zoom-in hover:border-violet-400/50 transition"
          />
        )
      },
      pre: ({ children }: { children?: ReactNode }) => {
        const child = Array.isArray(children) ? children[0] : children
        const childProps = isValidElement(child)
          ? (child.props as { className?: string; children?: ReactNode })
          : undefined
        const match = /language-([^\s]+)/.exec(childProps?.className || "")
        const lang = match ? match[1] : ""
        const rawCode = extractText(childProps?.children ?? children).replace(/\n$/, "")
        return <CodeBlock language={lang} code={rawCode} renderedCode={children} />
      },
      code: ({ className, children, ...props }: { className?: string; children?: ReactNode } & Record<string, unknown>) => {
        const isBlock = Boolean(
          className && (className.includes("language-") || className.includes("hljs"))
        )
        if (isBlock) {
          return (
            <code className={className} {...props}>
              {children}
            </code>
          )
        }
        const text = extractText(children).trim()
        const detected = detectClickablePath(text)
        if (detected) {
          return (
            <code
              role="link"
              tabIndex={0}
              onClick={(e) => {
                // If already nested inside an explicit <a>, let the outer link handle it
                if ((e.currentTarget as HTMLElement).closest("a")) return
                e.preventDefault()
                e.stopPropagation()
                dispatchOpenFileLink(detected.path, detected.target, {
                  openNative: Boolean(e.metaKey || e.ctrlKey),
                })
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault()
                  dispatchOpenFileLink(detected.path, detected.target)
                }
              }}
              onContextMenu={(event) => {
                openContextMenu(
                  event,
                  [
                    {
                      label: L("Открыть", "Open"),
                      icon: <ExternalLink className="w-3.5 h-3.5" />,
                      onSelect: () => dispatchOpenFileLink(detected.path, detected.target),
                    },
                    ...(window.lessgravityDesktop
                      ? [
                          {
                            label: L("Показать в Finder / Проводнике", "Reveal in Finder / Explorer"),
                            icon: <FolderOpen className="w-3.5 h-3.5" />,
                            onSelect: () =>
                              dispatchOpenFileLink(detected.path, detected.target, { revealInFolder: true }),
                          },
                          {
                            label: L("Открыть в системе", "Open natively"),
                            onSelect: () =>
                              dispatchOpenFileLink(detected.path, detected.target, { openNative: true }),
                          },
                        ]
                      : []),
                    {
                      label: L("Копировать путь", "Copy path"),
                      separatorBefore: true,
                      icon: <Copy className="w-3.5 h-3.5" />,
                      onSelect: () => copyText(detected.path, L("Путь скопирован", "Path copied")),
                    },
                  ],
                  {
                    title: detected.path.split("/").pop() || detected.path,
                    subtitle: detected.path,
                  }
                )
              }}
              title={L(
                `Открыть ${detected.path} (⌘/Ctrl+клик — в системе, ПКМ — меню)`,
                `Open ${detected.path} (⌘/Ctrl+click to open natively, right-click for menu)`
              )}
              className="px-1.5 py-0.5 mx-0.5 rounded-md bg-white/[0.08] hover:bg-white/[0.15] border border-white/[0.12] hover:border-white/[0.28] font-mono text-[0.86em] text-zinc-100 hover:text-white underline decoration-white/30 underline-offset-2 cursor-pointer transition"
            >
              {children}
            </code>
          )
        }
        return (
          <code className="px-1.5 py-0.5 mx-0.5 rounded-md bg-white/[0.07] border border-white/[0.08] font-mono text-[0.86em] text-cyan-200">
            {children}
          </code>
        )
      },
      table: ({ children }: { children?: ReactNode }) => (
        <div className="my-2.5 overflow-x-auto rounded-xl border border-white/[0.09] bg-[#0a0b12]">
          <table className="w-full text-left border-collapse text-xs">{children}</table>
        </div>
      ),
      thead: ({ children }: { children?: ReactNode }) => (
        <thead className="bg-white/[0.04] border-b border-white/[0.08] text-zinc-200">
          {children}
        </thead>
      ),
      tbody: ({ children }: { children?: ReactNode }) => <tbody className="divide-y divide-white/[0.06]">{children}</tbody>,
      tr: ({ children }: { children?: ReactNode }) => <tr className="hover:bg-white/[0.02]">{children}</tr>,
      th: ({ children }: { children?: ReactNode }) => <th className="px-3 py-2 font-semibold">{children}</th>,
      td: ({ children }: { children?: ReactNode }) => <td className="px-3 py-2 text-zinc-300">{children}</td>,
    }),
    [L]
  )

  return (
    <div
      className={`min-w-0 break-words ${
        compact ? "text-xs leading-relaxed" : "text-sm leading-relaxed"
      } text-zinc-100 [&>*:first-child]:mt-0 [&>*:last-child]:mb-0`}
    >
      <ReactMarkdown
        remarkPlugins={REMARK_PLUGINS}
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        rehypePlugins={(streaming ? STREAMING_REHYPE_PLUGINS : REHYPE_PLUGINS) as any}
        urlTransform={safeMarkdownUrlTransform}
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        components={markdownComponents as any}
      >
        {normalized}
      </ReactMarkdown>

      {lightboxSrc && (
        <div
          className="fixed inset-0 z-[180] bg-black/85 backdrop-blur-sm flex items-center justify-center p-6"
          onClick={() => setLightboxSrc(null)}
        >
          <button
            type="button"
            onClick={() => setLightboxSrc(null)}
            className="fixed top-5 right-5 p-2 rounded-xl bg-white/10 hover:bg-white/20 text-white cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
          <img
            src={lightboxSrc.src}
            alt={lightboxSrc.alt || ""}
            onClick={(e) => e.stopPropagation()}
            onContextMenu={(event) =>
              openImageMenu(event, lightboxSrc.src, lightboxSrc.alt, () => {})
            }
            className="max-w-[92vw] max-h-[88vh] rounded-2xl border border-white/15 shadow-2xl object-contain"
          />
        </div>
      )}
    </div>
  )
})
