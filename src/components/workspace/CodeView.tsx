import { useMemo } from "react"
import { useI18n } from "../../i18n"

/**
 * Lightweight, dependency-free syntax highlighting + line diff rendering.
 * Used by the sandbox file preview and by tool steps in the agent timeline
 * (click a changed file → see highlighted DiffLines instead of raw JSON).
 */

export type CodeLang = "ts" | "json" | "css" | "html" | "py" | "sh" | "md" | "text"

export function detectLang(path?: string | null): CodeLang {
  const p = (path || "").toLowerCase()
  const slash = p.lastIndexOf("/")
  const name = slash >= 0 ? p.slice(slash + 1) : p
  const dot = name.lastIndexOf(".")
  const ext = dot >= 0 ? name.slice(dot + 1) : ""
  switch (ext) {
    case "ts":
    case "tsx":
    case "js":
    case "jsx":
    case "mjs":
    case "cjs":
      return "ts"
    case "json":
    case "jsonc":
      return "json"
    case "css":
    case "scss":
    case "less":
      return "css"
    case "html":
    case "htm":
    case "xml":
    case "svg":
    case "vue":
      return "html"
    case "py":
      return "py"
    case "sh":
    case "bash":
    case "zsh":
    case "yml":
    case "yaml":
    case "toml":
    case "env":
      return "sh"
    case "md":
    case "mdx":
      return "md"
    default:
      return "text"
  }
}

const KEYWORDS = new Set([
  // JS/TS
  "const", "let", "var", "function", "return", "if", "else", "for", "while", "do", "switch", "case",
  "break", "continue", "new", "class", "extends", "super", "this", "import", "from", "export",
  "default", "async", "await", "try", "catch", "finally", "throw", "typeof", "instanceof", "in",
  "of", "delete", "void", "yield", "interface", "type", "enum", "implements", "public", "private",
  "protected", "readonly", "static", "declare", "namespace", "as", "satisfies", "keyof", "infer",
  // literals
  "true", "false", "null", "undefined", "NaN", "Infinity",
  // Python
  "def", "elif", "lambda", "pass", "raise", "with", "assert", "global", "nonlocal", "not", "and",
  "or", "is", "None", "True", "False", "self", "print",
  // Shell
  "then", "fi", "done", "esac", "export", "local", "echo", "cd", "source", "sudo",
])

const CLASS = {
  comment: "text-zinc-500 italic",
  string: "text-emerald-300",
  number: "text-amber-300",
  keyword: "text-violet-300",
  fn: "text-cyan-300",
  punct: "text-zinc-400",
  prop: "text-sky-300",
  plain: "text-zinc-200",
} as const

interface Token {
  t: string
  c: string
}

const TOKEN_RE =
  /(\/\/[^\n]*|#[^\n]*|\/\*[^\n]*?\*\/|<!--[^\n]*?-->)|(`(?:\\.|[^`\\])*`|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')|\b(0x[0-9a-fA-F]+|\d+(?:\.\d+)?)\b|\b([A-Za-z_$][\w$]*)\b|([{}()[\].,;:?=+\-*/%<>!&|^~]+)|(\s+)/g

function isHashComment(lang: CodeLang): boolean {
  return lang === "py" || lang === "sh" || lang === "md"
}

export function tokenizeLine(line: string, lang: CodeLang): Token[] {
  const tokens: Token[] = []
  if (lang === "text" || !line) return [{ t: line, c: CLASS.plain }]
  TOKEN_RE.lastIndex = 0
  let match: RegExpExecArray | null
  let lastIndex = 0
  while ((match = TOKEN_RE.exec(line))) {
    if (match.index > lastIndex) {
      tokens.push({ t: line.slice(lastIndex, match.index), c: CLASS.plain })
    }
    const [raw, comment, string, number, word, punct, space] = match
    if (comment) {
      const hashOnly = raw.startsWith("#")
      if (hashOnly && !isHashComment(lang)) {
        tokens.push({ t: raw, c: CLASS.plain })
      } else {
        tokens.push({ t: raw, c: CLASS.comment })
      }
    } else if (string) {
      tokens.push({ t: raw, c: CLASS.string })
    } else if (number) {
      tokens.push({ t: raw, c: CLASS.number })
    } else if (word) {
      const nextIsCall = /^\s*\(/.test(line.slice(match.index + raw.length))
      if (KEYWORDS.has(word)) tokens.push({ t: raw, c: CLASS.keyword })
      else if (nextIsCall) tokens.push({ t: raw, c: CLASS.fn })
      else if (lang === "json" && /^\s*":/.test(line.slice(match.index + raw.length)))
        tokens.push({ t: raw, c: CLASS.prop })
      else tokens.push({ t: raw, c: CLASS.plain })
    } else if (punct) {
      tokens.push({ t: raw, c: CLASS.punct })
    } else if (space) {
      tokens.push({ t: raw, c: CLASS.plain })
    }
    lastIndex = match.index + raw.length
  }
  if (lastIndex < line.length) tokens.push({ t: line.slice(lastIndex), c: CLASS.plain })
  return tokens
}

function HighlightedLine({ line, lang }: { line: string; lang: CodeLang }) {
  const tokens = useMemo(() => tokenizeLine(line, lang), [line, lang])
  return (
    <>
      {tokens.map((tok, i) => (
        <span key={i} className={tok.c}>
          {tok.t}
        </span>
      ))}
    </>
  )
}

const MAX_RENDER_LINES = 3000

export function CodeLines({
  code,
  lang,
  path,
  maxHeight,
  fill = false,
  emptyLabel,
}: {
  code: string
  lang?: CodeLang
  path?: string | null
  maxHeight?: number | string
  /** Fill the parent flex box and scroll inside it (used by the sandbox file preview). */
  fill?: boolean
  emptyLabel?: string
}) {
  const { L } = useI18n()
  const resolvedLang = lang || detectLang(path)
  const lines = useMemo(() => (code || "").split("\n"), [code])
  const visible = lines.slice(0, MAX_RENDER_LINES)
  if (!code?.trim()) {
    return <div className="p-3 text-[11px] text-zinc-500 italic">{emptyLabel ?? L("Пусто", "Empty")}</div>
  }
  return (
    <div
      className={`overflow-auto font-mono text-[11px] leading-[1.6] bg-[#0a0b12] ${
        fill ? "h-full w-full" : ""
      }`}
      style={maxHeight ? { maxHeight } : undefined}
    >
      <table className="w-full border-collapse">
        <tbody>
          {visible.map((line, idx) => (
            <tr key={idx} className="hover:bg-white/[0.03]">
              <td className="select-none text-right pr-3 pl-2 align-top text-zinc-600 tabular-nums w-[1%] whitespace-nowrap">
                {idx + 1}
              </td>
              <td className="align-top pr-3 whitespace-pre-wrap break-words">
                <HighlightedLine line={line} lang={resolvedLang} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {lines.length > MAX_RENDER_LINES && (
        <div className="px-3 py-2 text-[10px] text-zinc-500">
          {L(
            `Показаны первые ${MAX_RENDER_LINES} строк из ${lines.length}`,
            `Showing first ${MAX_RENDER_LINES} of ${lines.length} lines`
          )}
        </div>
      )}
    </div>
  )
}

export interface DiffLine {
  type: "same" | "add" | "del"
  text: string
  oldNo?: number
  newNo?: number
}

const MAX_DIFF_LINES = 1200

/** Line-based diff (LCS on the changed middle section). Good enough for code review in chat. */
export function computeLineDiff(oldText: string, newText: string): DiffLine[] {
  const a = (oldText || "").split("\n")
  const b = (newText || "").split("\n")
  let start = 0
  while (start < a.length && start < b.length && a[start] === b[start]) start++
  let endA = a.length - 1
  let endB = b.length - 1
  while (endA >= start && endB >= start && a[endA] === b[endB]) {
    endA--
    endB--
  }

  const out: DiffLine[] = []
  for (let i = 0; i < start; i++) out.push({ type: "same", text: a[i], oldNo: i + 1, newNo: i + 1 })

  const midA = a.slice(start, endA + 1).slice(0, MAX_DIFF_LINES)
  const midB = b.slice(start, endB + 1).slice(0, MAX_DIFF_LINES)

  const n = midA.length
  const m = midB.length
  // LCS table (guarded by MAX_DIFF_LINES on each side)
  const dp: number[][] = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(0))
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      dp[i][j] = midA[i] === midB[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1])
    }
  }
  let i = 0
  let j = 0
  while (i < n && j < m) {
    if (midA[i] === midB[j]) {
      out.push({ type: "same", text: midA[i], oldNo: start + i + 1, newNo: start + j + 1 })
      i++
      j++
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      out.push({ type: "del", text: midA[i], oldNo: start + i + 1 })
      i++
    } else {
      out.push({ type: "add", text: midB[j], newNo: start + j + 1 })
      j++
    }
  }
  while (i < n) {
    out.push({ type: "del", text: midA[i], oldNo: start + i + 1 })
    i++
  }
  while (j < m) {
    out.push({ type: "add", text: midB[j], newNo: start + j + 1 })
    j++
  }
  for (let k = endA + 1, idx = 0; k < a.length; k++, idx++) {
    out.push({ type: "same", text: a[k], oldNo: k + 1, newNo: endB + 2 + idx })
  }
  return out
}

export function DiffLines({
  oldText,
  newText,
  lang,
  path,
  maxHeight = 320,
  contextLines = 3,
}: {
  oldText: string
  newText: string
  lang?: CodeLang
  path?: string | null
  maxHeight?: number | string
  contextLines?: number
}) {
  const { L } = useI18n()
  const resolvedLang = lang || detectLang(path)
  const lines = useMemo(() => computeLineDiff(oldText, newText), [oldText, newText])

  // Collapse long runs of unchanged lines into "··· N строк без изменений ···"
  const rows = useMemo(() => {
    const out: Array<DiffLine | { type: "skip"; count: number }> = []
    let sameRun: DiffLine[] = []
    const flush = () => {
      if (sameRun.length <= contextLines * 2 + 1) {
        out.push(...sameRun)
      } else {
        out.push(...sameRun.slice(0, contextLines))
        out.push({ type: "skip", count: sameRun.length - contextLines * 2 })
        out.push(...sameRun.slice(-contextLines))
      }
      sameRun = []
    }
    for (const line of lines) {
      if (line.type === "same") {
        sameRun.push(line)
      } else {
        flush()
        out.push(line)
      }
    }
    flush()
    return out
  }, [lines, contextLines])

  const added = lines.filter((l) => l.type === "add").length
  const removed = lines.filter((l) => l.type === "del").length

  return (
    <div className="rounded-lg border border-white/[0.08] overflow-hidden">
      <div className="flex items-center gap-2 px-2.5 py-1.5 bg-[#0d0f18] border-b border-white/[0.06] text-[10px] font-mono">
        <span className="text-zinc-400">Diff</span>
        <span className="text-emerald-400">+{added}</span>
        <span className="text-rose-400">-{removed}</span>
      </div>
      <div className="overflow-auto font-mono text-[11px] leading-[1.6] bg-[#0a0b12]" style={{ maxHeight }}>
        <table className="w-full border-collapse">
          <tbody>
            {rows.map((row, idx) => {
              if (row.type === "skip") {
                return (
                  <tr key={`s${idx}`} className="bg-white/[0.02]">
                    <td colSpan={3} className="text-center text-[10px] text-zinc-600 py-0.5">
                      ··· {L(`${row.count} строк без изменений`, `${row.count} unchanged ${row.count === 1 ? "line" : "lines"}`)} ···
                    </td>
                  </tr>
                )
              }
              const bg =
                row.type === "add"
                  ? "bg-emerald-500/[0.09]"
                  : row.type === "del"
                    ? "bg-rose-500/[0.09]"
                    : ""
              const marker = row.type === "add" ? "+" : row.type === "del" ? "-" : " "
              const markerCls =
                row.type === "add" ? "text-emerald-400" : row.type === "del" ? "text-rose-400" : "text-zinc-600"
              return (
                <tr key={idx} className={bg}>
                  <td className="select-none text-right pr-2 pl-2 align-top text-zinc-600 tabular-nums w-[1%] whitespace-nowrap">
                    {row.oldNo ?? ""}
                  </td>
                  <td className="select-none text-right pr-2 align-top text-zinc-600 tabular-nums w-[1%] whitespace-nowrap">
                    {row.newNo ?? ""}
                  </td>
                  <td className="align-top pr-3 whitespace-pre-wrap break-words">
                    <span className={`select-none mr-1.5 ${markerCls}`}>{marker}</span>
                    <HighlightedLine line={row.text} lang={resolvedLang} />
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </div>
  )
}
