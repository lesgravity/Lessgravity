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

export const MarkdownContent = memo(function MarkdownContent({
  content,
  compact = false,
}: {
  content: string
  compact?: boolean
}) {
  const { L } = useI18n()
  const [lightboxSrc, setLightboxSrc] = useState<{ src: string; alt?: string } | null>(null)
  const normalized = useMemo(() => normalizeMathDelimiters(content), [content])

  return (
    <div
      className={`min-w-0 break-words ${
        compact ? "text-xs leading-relaxed" : "text-sm leading-relaxed"
      } text-zinc-100 [&>*:first-child]:mt-0 [&>*:last-child]:mb-0`}
    >
      <ReactMarkdown
        remarkPlugins={REMARK_PLUGINS}
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        rehypePlugins={REHYPE_PLUGINS as any}
        components={{
          h1: ({ children }) => (
            <h1 className="text-lg font-bold text-white mt-4 mb-2 pb-1 border-b border-white/[0.08]">
              {children}
            </h1>
          ),
          h2: ({ children }) => (
            <h2 className="text-base font-bold text-white mt-3.5 mb-2">{children}</h2>
          ),
          h3: ({ children }) => (
            <h3 className="text-[14.5px] font-semibold text-zinc-100 mt-3 mb-1.5">{children}</h3>
          ),
          h4: ({ children }) => (
            <h4 className="text-sm font-semibold text-zinc-200 mt-2.5 mb-1">{children}</h4>
          ),
          p: ({ children }) => <p className="my-2 leading-relaxed">{children}</p>,
          strong: ({ children }) => <strong className="font-semibold text-white">{children}</strong>,
          em: ({ children }) => <em className="italic text-zinc-200">{children}</em>,
          del: ({ children }) => <del className="line-through text-zinc-500">{children}</del>,
          mark: ({ children }) => (
            <mark className="px-1 py-0.5 rounded bg-amber-400/20 text-amber-100">{children}</mark>
          ),
          kbd: ({ children }) => (
            <kbd className="px-1.5 py-0.5 rounded-md border border-white/[0.18] bg-white/[0.07] font-mono text-[11px] text-zinc-200 shadow-inner">
              {children}
            </kbd>
          ),
          details: ({ children, ...props }) => (
            <details
              {...props}
              className="my-2.5 rounded-xl border border-white/[0.09] bg-white/[0.025] px-3.5 py-2 open:pb-3"
            >
              {children}
            </details>
          ),
          summary: ({ children }) => (
            <summary className="cursor-pointer select-none font-medium text-zinc-200 hover:text-white">
              {children}
            </summary>
          ),
          ul: ({ children, className }) => {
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
          ol: ({ children }) => (
            <ol className="my-2 pl-5 list-decimal space-y-1 marker:text-violet-300/80">{children}</ol>
          ),
          li: ({ children, className }) => {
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
          input: ({ type, checked }) => {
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
          blockquote: ({ children }) => {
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
          a: ({ href, children }) => (
            <a
              href={href}
              target="_blank"
              rel="noreferrer"
              onClick={(e) => {
                if (!href) return
                if (/^file:\/\//i.test(href)) {
                  e.preventDefault()
                  let raw = href.replace(/^file:\/\//i, "").replace(/#L\d+(?:-L?\d+)?$/i, "")
                  try {
                    raw = decodeURIComponent(raw)
                  } catch {
                    // keep original
                  }
                  if (/^\/[a-zA-Z]:\//.test(raw)) raw = raw.slice(1)
                  window.dispatchEvent(
                    new CustomEvent("lg:open-file-link", { detail: { path: raw } })
                  )
                  return
                }
                if (/^https?:\/\//i.test(href) && window.lessgravityDesktop) {
                  e.preventDefault()
                  window.lessgravityDesktop.openExternal(href).catch(() => {})
                }
              }}
              className="text-cyan-300 hover:text-cyan-200 underline decoration-cyan-500/40 underline-offset-2 transition"
            >
              {children}
            </a>
          ),
          img: ({ src, alt }) => {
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
          pre: ({ children }) => {
            const child = Array.isArray(children) ? children[0] : children
            const childProps = isValidElement(child)
              ? (child.props as { className?: string; children?: ReactNode })
              : undefined
            const match = /language-([^\s]+)/.exec(childProps?.className || "")
            const lang = match ? match[1] : ""
            const rawCode = extractText(childProps?.children ?? children).replace(/\n$/, "")
            return <CodeBlock language={lang} code={rawCode} renderedCode={children} />
          },
          code: ({ className, children, ...props }) => {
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
            return (
              <code className="px-1.5 py-0.5 mx-0.5 rounded-md bg-white/[0.07] border border-white/[0.08] font-mono text-[0.86em] text-cyan-200">
                {children}
              </code>
            )
          },
          table: ({ children }) => (
            <div className="my-2.5 overflow-x-auto rounded-xl border border-white/[0.09] bg-[#0a0b12]">
              <table className="w-full text-left border-collapse text-xs">{children}</table>
            </div>
          ),
          thead: ({ children }) => (
            <thead className="bg-white/[0.04] border-b border-white/[0.08] text-zinc-200">
              {children}
            </thead>
          ),
          tbody: ({ children }) => <tbody className="divide-y divide-white/[0.06]">{children}</tbody>,
          tr: ({ children }) => <tr className="hover:bg-white/[0.02]">{children}</tr>,
          th: ({ children }) => <th className="px-3 py-2 font-semibold">{children}</th>,
          td: ({ children }) => <td className="px-3 py-2 text-zinc-300">{children}</td>,
        }}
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
