import { useEffect, useMemo, useRef, useState, type ReactNode } from "react"
import {
  AlertTriangle,
  ArrowLeft,
  BookOpen,
  Braces,
  Check,
  Copy,
  CornerDownLeft,
  Globe,
  Info,
  Loader2,
  Pencil,
  Plus,
  Search,
  Sparkles,
  Trash2,
  User,
  X,
  Zap,
} from "lucide-react"
import type { EngineApiClient } from "../../api"
import { useI18n } from "../../i18n"
import { toast } from "../../toast"
import type { PromptTemplateRecord } from "../../types"

export interface ParsedTemplateVariable {
  name: string
  defaultValue: string
}

const TEMPLATE_VAR_PATTERN =
  /\{\{\s*([a-zA-Z0-9_\u0400-\u04FF.-][a-zA-Z0-9_\u0400-\u04FF .-]*?)(?:\s*:\s*([^{}\n\r]*?))?\s*\}\}/g

/** Extracts unique `{{name}}` and `{{name:default}}` variables in order of appearance. */
export function extractTemplateVariables(content: string): ParsedTemplateVariable[] {
  if (!content) return []
  const re = new RegExp(TEMPLATE_VAR_PATTERN.source, "g")
  const seen = new Map<string, ParsedTemplateVariable>()
  let m: RegExpExecArray | null
  while ((m = re.exec(content)) !== null) {
    const name = (m[1] || "").trim()
    if (!name) continue
    const defaultValue = m[2] !== undefined ? m[2].trim() : ""
    const existing = seen.get(name)
    if (!existing) {
      seen.set(name, { name, defaultValue })
    } else if (!existing.defaultValue && defaultValue) {
      existing.defaultValue = defaultValue
    }
  }
  return Array.from(seen.values())
}

/** Replaces all `{{name}}` / `{{name:default}}` tokens with user values (falling back to defaultValue). */
export function applyTemplateVariables(
  content: string,
  values: Record<string, string>
): string {
  if (!content) return ""
  const extracted = extractTemplateVariables(content)
  const defaultsByName = new Map(extracted.map((v) => [v.name, v.defaultValue]))
  const re = new RegExp(TEMPLATE_VAR_PATTERN.source, "g")
  return content.replace(re, (_full, rawName: string, rawDefault?: string) => {
    const name = String(rawName || "").trim()
    if (!name) return ""
    const provided = values[name]
    if (typeof provided === "string" && provided.trim().length > 0) {
      return provided
    }
    const tokenDefault = rawDefault !== undefined ? rawDefault.trim() : ""
    if (tokenDefault.length > 0) return tokenDefault
    return defaultsByName.get(name) || ""
  })
}

export interface PromptTemplatesModalProps {
  open: boolean
  client: EngineApiClient
  isAdmin: boolean
  templates: PromptTemplateRecord[]
  initialDraft?: { title?: string; content?: string; slug?: string } | null
  onTemplatesChange: (next: PromptTemplateRecord[]) => void
  onUseTemplate: (tpl: PromptTemplateRecord) => void
  onClose: () => void
}

type EditorMode = "preview" | "create" | "edit"

const RESERVED_SLUGS = new Set([
  "new",
  "clear",
  "model",
  "compact",
  "settings",
  "export",
  "stop",
  "help",
])

const CORE_CATEGORIES = ["engineering", "debugging", "testing", "security", "general"] as const
const PRESET_FORM_CATEGORIES = [
  "engineering",
  "debugging",
  "testing",
  "security",
  "docs",
  "devops",
  "general",
] as const

const CYRILLIC_TO_LATIN: Record<string, string> = {
  а: "a",
  б: "b",
  в: "v",
  г: "g",
  д: "d",
  е: "e",
  ё: "e",
  ж: "zh",
  з: "z",
  и: "i",
  й: "y",
  к: "k",
  л: "l",
  м: "m",
  н: "n",
  о: "o",
  п: "p",
  р: "r",
  с: "s",
  т: "t",
  у: "u",
  ф: "f",
  х: "h",
  ц: "ts",
  ч: "ch",
  ш: "sh",
  щ: "sch",
  ъ: "",
  ы: "y",
  ь: "",
  э: "e",
  ю: "yu",
  я: "ya",
}

function transliterateForSlug(raw: string): string {
  return raw
    .toLowerCase()
    .split("")
    .map((ch) => (ch in CYRILLIC_TO_LATIN ? CYRILLIC_TO_LATIN[ch] : ch))
    .join("")
}

/** Smooth sanitization while typing in slug field (keeps intermediate hyphens). */
function sanitizeSlugDraft(raw: string): string {
  return String(raw || "")
    .toLowerCase()
    .replace(/^\/+/, "")
    .replace(/\s+/g, "-")
    .replace(/[^a-z0-9_-]/g, "")
    .replace(/-{2,}/g, "-")
    .slice(0, 40)
}

/** Final canonical slug matching backend `normalizeSlug`. */
function normalizeSlugFinal(raw: string): string {
  return transliterateForSlug(String(raw || ""))
    .trim()
    .replace(/^\/+/, "")
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/-{2,}/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40)
}

function renderContentWithVariableHighlights(content: string): ReactNode[] {
  if (!content) return []
  const re = new RegExp(TEMPLATE_VAR_PATTERN.source, "g")
  const nodes: ReactNode[] = []
  let lastIdx = 0
  let match: RegExpExecArray | null
  let keyIdx = 0
  while ((match = re.exec(content)) !== null) {
    if (match.index > lastIdx) {
      nodes.push(content.slice(lastIdx, match.index))
    }
    const rawToken = match[0]
    nodes.push(
      <span
        key={`var-${keyIdx++}`}
        className="inline-block rounded-md bg-white/[0.09] border border-white/[0.18] px-1.5 py-[1px] text-white font-mono text-[11px]"
      >
        {rawToken}
      </span>
    )
    lastIdx = match.index + rawToken.length
  }
  if (lastIdx < content.length) {
    nodes.push(content.slice(lastIdx))
  }
  return nodes
}

export function PromptTemplatesModal({
  open,
  client,
  isAdmin,
  templates,
  initialDraft,
  onTemplatesChange,
  onUseTemplate,
  onClose,
}: PromptTemplatesModalProps) {
  const { L, lang, locale } = useI18n()
  const onTemplatesChangeRef = useRef(onTemplatesChange)
  onTemplatesChangeRef.current = onTemplatesChange

  const [search, setSearch] = useState("")
  const [categoryFilter, setCategoryFilter] = useState("all")
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [mode, setMode] = useState<EditorMode>("preview")
  const [mobileShowDetail, setMobileShowDetail] = useState(false)

  // Form state
  const [editingId, setEditingId] = useState<string | null>(null)
  const [forkedFromBuiltinSlug, setForkedFromBuiltinSlug] = useState<string | null>(null)
  const [slug, setSlug] = useState("")
  const [slugManuallyEdited, setSlugManuallyEdited] = useState(false)
  const [title, setTitle] = useState("")
  const [category, setCategory] = useState("general")
  const [description, setDescription] = useState("")
  const [content, setContent] = useState("")
  const [isShared, setIsShared] = useState(false)

  const [saving, setSaving] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null)
  const [copiedId, setCopiedId] = useState<string | null>(null)

  const searchInputRef = useRef<HTMLInputElement>(null)
  const contentRef = useRef<HTMLTextAreaElement>(null)
  const titleInputRef = useRef<HTMLInputElement>(null)

  const getCategoryLabel = (cat: string): string => {
    switch (cat.toLowerCase()) {
      case "all":
        return L("Все", "All")
      case "engineering":
        return L("Разработка", "Engineering")
      case "debugging":
        return L("Отладка", "Debugging")
      case "testing":
        return L("Тесты", "Testing")
      case "security":
        return L("Безопасность", "Security")
      case "general":
        return L("Общее", "General")
      case "docs":
        return L("Документация", "Docs")
      case "devops":
        return "DevOps"
      default:
        return cat.charAt(0).toUpperCase() + cat.slice(1)
    }
  }

  // Initialize modal state whenever opened
  useEffect(() => {
    if (!open) return
    setSearch("")
    setCategoryFilter("all")
    setConfirmDeleteId(null)
    setCopiedId(null)

    if (initialDraft && (initialDraft.content || initialDraft.title || initialDraft.slug)) {
      const draftTitle = initialDraft.title || ""
      const draftSlug = initialDraft.slug
        ? sanitizeSlugDraft(initialDraft.slug)
        : normalizeSlugFinal(draftTitle)
      setMode("create")
      setEditingId(null)
      setForkedFromBuiltinSlug(null)
      setTitle(draftTitle)
      setSlug(draftSlug)
      setSlugManuallyEdited(Boolean(initialDraft.slug))
      setCategory("general")
      setDescription("")
      setContent(initialDraft.content || "")
      setIsShared(false)
      setMobileShowDetail(true)
      setTimeout(() => titleInputRef.current?.focus(), 20)
    } else {
      setMode("preview")
      setEditingId(null)
      setForkedFromBuiltinSlug(null)
      setSelectedId((prev) =>
        prev && templates.some((t) => t.id === prev) ? prev : templates[0]?.id ?? null
      )
      setMobileShowDetail(false)
      setTimeout(() => searchInputRef.current?.focus(), 20)
    }

    // Background sync to keep list fresh with server
    let active = true
    client
      .get<{ templates?: PromptTemplateRecord[] }>("/api/templates")
      .then((res) => {
        if (!active || !Array.isArray(res?.templates)) return
        onTemplatesChangeRef.current(res.templates)
      })
      .catch(() => {
        // Keep existing templates prop silently
      })
    return () => {
      active = false
    }
    // Intentionally triggered on open / initialDraft change
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, initialDraft])

  // Ensure selectedId remains valid when templates list changes
  useEffect(() => {
    if (!open || mode !== "preview") return
    if (selectedId && templates.some((t) => t.id === selectedId)) return
    setSelectedId(templates[0]?.id ?? null)
  }, [open, mode, selectedId, templates])

  // Escape key handling
  useEffect(() => {
    if (!open) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault()
        if (confirmDeleteId) {
          setConfirmDeleteId(null)
        } else {
          onClose()
        }
      }
    }
    window.addEventListener("keydown", onKeyDown)
    return () => window.removeEventListener("keydown", onKeyDown)
  }, [open, confirmDeleteId, onClose])

  // Build available category filter pills
  const categoryPills = useMemo(() => {
    const set = new Set<string>(["all", ...CORE_CATEGORIES])
    for (const t of templates) {
      const c = (t.category || "general").trim().toLowerCase()
      if (c) set.add(c)
    }
    return Array.from(set)
  }, [templates])

  // Filter templates by search & category
  const filteredTemplates = useMemo(() => {
    const q = search.trim().toLowerCase()
    const cleanQ = q.replace(/^\/+/, "")
    return templates.filter((tpl) => {
      if (categoryFilter !== "all") {
        const cat = (tpl.category || "general").trim().toLowerCase()
        if (cat !== categoryFilter) return false
      }
      if (!q) return true
      const hay = `${tpl.slug} /${tpl.slug} ${tpl.title} ${tpl.description} ${tpl.category} ${tpl.content}`.toLowerCase()
      return cleanQ.split(/\s+/).every((word) => hay.includes(word))
    })
  }, [templates, search, categoryFilter])

  const selectedTemplate = useMemo(
    () => templates.find((t) => t.id === selectedId) ?? null,
    [templates, selectedId]
  )

  const selectedVariables = useMemo(
    () => (selectedTemplate ? extractTemplateVariables(selectedTemplate.content) : []),
    [selectedTemplate]
  )

  const draftVariables = useMemo(() => extractTemplateVariables(content), [content])

  const normalizedDraftSlug = useMemo(() => normalizeSlugFinal(slug), [slug])

  const slugValidation = useMemo(() => {
    const pick = (ru: string, en: string) => (lang === "en" ? en : ru)
    if (!slug.trim()) return { kind: "empty" as const, message: "" }
    if (!normalizedDraftSlug) {
      return {
        kind: "error" as const,
        message: pick(
          "Используйте латинские буквы, цифры, дефис или подчёркивание",
          "Use lowercase letters, digits, hyphens, or underscores"
        ),
      }
    }
    if (RESERVED_SLUGS.has(normalizedDraftSlug)) {
      return {
        kind: "error" as const,
        message: pick(
          `Команда /${normalizedDraftSlug} зарезервирована системным чатом`,
          `Slug /${normalizedDraftSlug} is reserved by a built-in chat command`
        ),
      }
    }
    const existingCustom = templates.find(
      (t) => !t.isBuiltin && t.slug === normalizedDraftSlug && t.id !== editingId
    )
    if (existingCustom) {
      return {
        kind: "warn" as const,
        message: pick(
          `Шаблон /${normalizedDraftSlug} уже существует`,
          `A template with /${normalizedDraftSlug} already exists`
        ),
      }
    }
    const existingBuiltin = templates.find((t) => t.isBuiltin && t.slug === normalizedDraftSlug)
    if (existingBuiltin) {
      return {
        kind: "info" as const,
        message: pick(
          `Переопределит встроенный шаблон /${normalizedDraftSlug} для вашего аккаунта`,
          `Will override built-in /${normalizedDraftSlug} for your account`
        ),
      }
    }
    return { kind: "ok" as const, message: "" }
  }, [slug, normalizedDraftSlug, templates, editingId, lang])

  if (!open) return null

  function openCreateForm(seed?: {
    title?: string
    slug?: string
    description?: string
    content?: string
    category?: string
    isShared?: boolean
    forkedFromBuiltinSlug?: string | null
  }) {
    setMode("create")
    setEditingId(null)
    setConfirmDeleteId(null)
    setForkedFromBuiltinSlug(seed?.forkedFromBuiltinSlug ?? null)
    setTitle(seed?.title ?? "")
    setSlug(seed?.slug ? sanitizeSlugDraft(seed.slug) : "")
    setSlugManuallyEdited(Boolean(seed?.slug))
    setCategory(seed?.category || "general")
    setDescription(seed?.description ?? "")
    setContent(seed?.content ?? "")
    setIsShared(Boolean(seed?.isShared && isAdmin))
    setMobileShowDetail(true)
    setTimeout(() => titleInputRef.current?.focus(), 15)
  }

  function openEditForm(tpl: PromptTemplateRecord) {
    setMode("edit")
    setEditingId(tpl.id)
    setConfirmDeleteId(null)
    setForkedFromBuiltinSlug(null)
    setTitle(tpl.title)
    setSlug(tpl.slug)
    setSlugManuallyEdited(true)
    setCategory(tpl.category || "general")
    setDescription(tpl.description || "")
    setContent(tpl.content)
    setIsShared(Boolean(tpl.isShared))
    setMobileShowDetail(true)
    setTimeout(() => titleInputRef.current?.focus(), 15)
  }

  function handleCustomizeOrDuplicate(tpl: PromptTemplateRecord) {
    if (tpl.isBuiltin) {
      openCreateForm({
        slug: tpl.slug,
        title: tpl.title,
        description: tpl.description,
        content: tpl.content,
        category: tpl.category || "general",
        isShared: false,
        forkedFromBuiltinSlug: tpl.slug,
      })
    } else {
      openCreateForm({
        slug: `${tpl.slug}-copy`.slice(0, 40),
        title: `${tpl.title} (${L("копия", "copy")})`.slice(0, 120),
        description: tpl.description,
        content: tpl.content,
        category: tpl.category || "general",
        isShared: false,
        forkedFromBuiltinSlug: null,
      })
    }
  }

  function handleUse(tpl: PromptTemplateRecord) {
    if (!tpl.isBuiltin) {
      client.post(`/api/templates/${encodeURIComponent(tpl.id)}/use`).catch(() => {})
      onTemplatesChange(
        templates.map((item) =>
          item.id === tpl.id ? { ...item, usageCount: (item.usageCount || 0) + 1 } : item
        )
      )
    }
    onUseTemplate(tpl)
  }

  async function refreshTemplatesFromServer(fallback: PromptTemplateRecord[]) {
    try {
      const res = await client.get<{ templates?: PromptTemplateRecord[] }>("/api/templates")
      if (Array.isArray(res?.templates)) {
        onTemplatesChange(res.templates)
        return res.templates
      }
    } catch {
      // fall back to local list
    }
    onTemplatesChange(fallback)
    return fallback
  }

  async function handleSave() {
    const finalSlug = normalizeSlugFinal(slug || title)
    const finalTitle = title.trim() || finalSlug
    const finalContent = content.trim()
    const finalCategory = category.trim().toLowerCase() || "general"
    const finalDescription = description.trim()

    if (!finalSlug) {
      toast.error(
        L(
          "Укажите slash-команду (например, review или fix-pr)",
          "Enter a slash slug (e.g. review or fix-pr)"
        )
      )
      return
    }
    if (RESERVED_SLUGS.has(finalSlug)) {
      toast.error(
        L(
          `Команда /${finalSlug} зарезервирована встроенной командой чата`,
          `Slug /${finalSlug} is reserved by a built-in command`
        )
      )
      return
    }
    if (!finalContent) {
      toast.error(L("Введите текст шаблона промпта", "Template prompt content is required"))
      contentRef.current?.focus()
      return
    }

    setSaving(true)
    try {
      const payload = {
        slug: finalSlug,
        title: finalTitle.slice(0, 120),
        description: finalDescription.slice(0, 240),
        content: finalContent,
        category: finalCategory.slice(0, 48),
        ...(isAdmin ? { isShared } : {}),
      }

      if (mode === "edit" && editingId) {
        const res = await client.patch<{ template: PromptTemplateRecord | null }>(
          `/api/templates/${encodeURIComponent(editingId)}`,
          payload
        )
        const updated = res?.template
        const fallback = updated
          ? templates.map((t) => (t.id === updated.id ? updated : t))
          : templates
        await refreshTemplatesFromServer(fallback)
        if (updated) setSelectedId(updated.id)
        setMode("preview")
        setEditingId(null)
        toast.success(L(`Шаблон /${finalSlug} обновлён`, `Template /${finalSlug} updated`))
      } else {
        const res = await client.post<{ template: PromptTemplateRecord | null }>(
          "/api/templates",
          payload
        )
        const created = res?.template
        const fallback = created
          ? [created, ...templates.filter((t) => !(t.isBuiltin && t.slug === created.slug))]
          : templates
        await refreshTemplatesFromServer(fallback)
        if (created) setSelectedId(created.id)
        setMode("preview")
        setEditingId(null)
        setForkedFromBuiltinSlug(null)
        toast.success(L(`Шаблон /${finalSlug} создан`, `Template /${finalSlug} created`))
      }
    } catch (err) {
      toast.error(err, L("Не удалось сохранить шаблон", "Failed to save template"))
    } finally {
      setSaving(false)
    }
  }

  async function handleDelete(tpl: PromptTemplateRecord) {
    if (tpl.isBuiltin) return
    setDeleting(true)
    try {
      await client.del(`/api/templates/${encodeURIComponent(tpl.id)}`)
      const fallback = templates.filter((t) => t.id !== tpl.id)
      const nextList = await refreshTemplatesFromServer(fallback)
      setConfirmDeleteId(null)
      setMode("preview")
      // If a built-in with the same slug was restored, select it; otherwise first template
      const restored = nextList.find((t) => t.slug === tpl.slug)
      setSelectedId(restored?.id ?? nextList[0]?.id ?? null)
      toast.success(L(`Шаблон /${tpl.slug} удалён`, `Template /${tpl.slug} deleted`))
    } catch (err) {
      toast.error(err, L("Не удалось удалить шаблон", "Failed to delete template"))
    } finally {
      setDeleting(false)
    }
  }

  function handleInsertVariableSnippet() {
    const el = contentRef.current
    const token = "{{variable:default}}"
    if (!el) {
      setContent((prev) => (prev ? `${prev} ${token}` : token))
      return
    }
    const start = el.selectionStart ?? content.length
    const end = el.selectionEnd ?? content.length
    const next = content.slice(0, start) + token + content.slice(end)
    setContent(next)
    setTimeout(() => {
      el.focus()
      el.setSelectionRange(start + 2, start + 10)
    }, 0)
  }

  async function handleCopyContent(tpl: PromptTemplateRecord) {
    try {
      await navigator.clipboard.writeText(tpl.content)
      setCopiedId(tpl.id)
      toast.success(L("Текст шаблона скопирован", "Template content copied"))
      setTimeout(() => setCopiedId((prev) => (prev === tpl.id ? null : prev)), 1800)
    } catch {
      toast.error(L("Не удалось скопировать", "Failed to copy"))
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-2.5 sm:p-4 lg-modal-backdrop"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={L("Библиотека шаблонов промптов", "Prompt templates library")}
    >
      <div
        className="w-full max-w-5xl h-[90dvh] max-h-[760px] flex flex-col rounded-2xl border border-white/[0.12] bg-[#111115] shadow-2xl shadow-black/80 overflow-hidden lg-modal-panel"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Modal Header */}
        <div className="px-4 sm:px-5 py-3.5 border-b border-white/[0.08] flex items-center justify-between gap-3 shrink-0 bg-[#141418]">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-xl bg-[#1c1c21] border border-white/[0.12] flex items-center justify-center text-zinc-200 shrink-0 shadow-[inset_0_1px_0_rgba(255,255,255,0.1)]">
              <BookOpen className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h2 className="text-sm font-semibold text-white truncate">
                  {L("Библиотека шаблонов и slash-команд", "Prompt & Slash Templates")}
                </h2>
                <span className="px-1.5 py-0.5 rounded-md bg-white/[0.06] border border-white/[0.08] text-[10px] font-mono text-zinc-400 shrink-0">
                  {templates.length}
                </span>
              </div>
              <p className="text-[11px] text-zinc-400 truncate">
                {L(
                  "Введите /slug в чате для быстрого вызова или выберите шаблон ниже",
                  "Type /slug in the chat composer to invoke any template, or manage them below"
                )}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            title={L("Закрыть", "Close")}
            className="p-1.5 rounded-lg text-zinc-400 hover:text-white hover:bg-white/[0.07] transition cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body: Responsive Two-Column Layout */}
        <div className="flex-1 min-h-0 grid grid-cols-1 md:grid-cols-[350px_1fr] lg:grid-cols-[380px_1fr] overflow-hidden">
          {/* LEFT PANE: Search, Categories, Template List */}
          <div
            className={`${
              mobileShowDetail ? "hidden md:flex" : "flex"
            } flex-col min-h-0 border-r border-white/[0.08] bg-[#0b0b0e]`}
          >
            {/* Search & New Button */}
            <div className="p-3 border-b border-white/[0.07] space-y-2.5 shrink-0">
              <div className="flex items-center gap-2">
                <div className="flex-1 flex items-center gap-2 rounded-xl bg-[#070709] border border-white/[0.1] px-2.5 py-1.5 focus-within:border-white/[0.25] transition">
                  <Search className="w-3.5 h-3.5 text-zinc-500 shrink-0" />
                  <input
                    ref={searchInputRef}
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder={L("Поиск /slug или текста...", "Search /slug or text...")}
                    className="flex-1 min-w-0 bg-transparent text-xs text-zinc-100 placeholder:text-zinc-500 focus:outline-none"
                  />
                  {search && (
                    <button
                      type="button"
                      onClick={() => setSearch("")}
                      className="text-zinc-500 hover:text-zinc-200 cursor-pointer"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => openCreateForm()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#24242b] hover:bg-[#303039] border border-white/[0.18] text-white text-xs font-medium shadow-[inset_0_1px_0_rgba(255,255,255,0.16)] transition cursor-pointer shrink-0"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>{L("Новый", "New")}</span>
                </button>
              </div>

              {/* Category Pills */}
              <div className="flex items-center gap-1 flex-wrap">
                {categoryPills.map((cat) => {
                  const active = categoryFilter === cat
                  return (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => setCategoryFilter(cat)}
                      className={`px-2 py-0.5 rounded-lg text-[10px] font-medium transition cursor-pointer ${
                        active
                          ? "bg-[#222228] border border-white/[0.2] text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.12)]"
                          : "bg-white/[0.03] border border-white/[0.07] text-zinc-400 hover:text-zinc-200 hover:bg-white/[0.07]"
                      }`}
                    >
                      {getCategoryLabel(cat)}
                    </button>
                  )
                })}
              </div>
            </div>

            {/* Templates List */}
            <div className="flex-1 min-h-0 overflow-y-auto p-2 space-y-1.5">
              {filteredTemplates.length === 0 ? (
                <div className="py-10 px-4 text-center space-y-2.5">
                  <div className="text-xs text-zinc-400">
                    {L("Шаблоны не найдены", "No templates found")}
                  </div>
                  <div className="flex items-center justify-center gap-2 flex-wrap">
                    {(search || categoryFilter !== "all") && (
                      <button
                        type="button"
                        onClick={() => {
                          setSearch("")
                          setCategoryFilter("all")
                        }}
                        className="px-2.5 py-1 rounded-lg bg-white/[0.06] hover:bg-white/[0.1] border border-white/[0.1] text-[11px] text-zinc-200 cursor-pointer"
                      >
                        {L("Сбросить фильтр", "Clear filters")}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() =>
                        openCreateForm({
                          slug: search.trim() ? normalizeSlugFinal(search) : "",
                          title: search.trim(),
                        })
                      }
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#222228] hover:bg-[#2c2c34] border border-white/[0.16] text-[11px] text-zinc-100 cursor-pointer"
                    >
                      <Plus className="w-3 h-3" />
                      {L("Создать шаблон", "Create template")}
                    </button>
                  </div>
                </div>
              ) : (
                filteredTemplates.map((tpl) => {
                  const isSelected = mode === "preview" && selectedId === tpl.id
                  const vars = extractTemplateVariables(tpl.content)
                  return (
                    <div
                      key={tpl.id}
                      role="button"
                      tabIndex={0}
                      onClick={() => {
                        setSelectedId(tpl.id)
                        setMode("preview")
                        setConfirmDeleteId(null)
                        setMobileShowDetail(true)
                      }}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault()
                          setSelectedId(tpl.id)
                          setMode("preview")
                          setConfirmDeleteId(null)
                          setMobileShowDetail(true)
                        }
                      }}
                      className={`group rounded-xl border p-2.5 transition cursor-pointer space-y-1.5 ${
                        isSelected
                          ? "bg-[#1c1c21] border-white/[0.2] shadow-[inset_0_1px_0_rgba(255,255,255,0.12)]"
                          : "bg-[#121216] border-white/[0.06] hover:border-white/[0.14] hover:bg-[#17171c]"
                      }`}
                    >
                      {/* Top Line: /slug, badges, usage, quick Use */}
                      <div className="flex items-center justify-between gap-1.5">
                        <div className="flex items-center gap-1.5 min-w-0 flex-wrap">
                          <span className="font-mono text-[11px] font-semibold px-1.5 py-0.5 rounded-md bg-white/[0.07] border border-white/[0.13] text-zinc-100 truncate max-w-[140px]">
                            /{tpl.slug}
                          </span>
                          {tpl.isBuiltin ? (
                            <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md bg-white/[0.04] border border-white/[0.09] text-[9px] font-medium text-zinc-300">
                              <Sparkles className="w-2.5 h-2.5 text-zinc-400" />
                              {L("Встроенный", "Built-in")}
                            </span>
                          ) : tpl.isShared ? (
                            <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md bg-white/[0.04] border border-white/[0.09] text-[9px] font-medium text-zinc-300">
                              <Globe className="w-2.5 h-2.5 text-zinc-400" />
                              {L("Общий", "Shared")}
                            </span>
                          ) : null}
                          {tpl.usageCount > 0 && (
                            <span
                              title={L("Использований", "Usage count")}
                              className="inline-flex items-center gap-0.5 text-[10px] text-zinc-500 tabular-nums"
                            >
                              <Zap className="w-2.5 h-2.5 text-zinc-400" />
                              {tpl.usageCount}
                            </span>
                          )}
                        </div>

                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation()
                            handleUse(tpl)
                          }}
                          title={L("Использовать шаблон", "Use template")}
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-[#222228] hover:bg-[#2d2d35] border border-white/[0.14] text-[10px] font-medium text-zinc-100 transition cursor-pointer shrink-0"
                        >
                          <CornerDownLeft className="w-2.5 h-2.5" />
                          {L("Вставить", "Use")}
                        </button>
                      </div>

                      {/* Title & Description */}
                      <div className="min-w-0">
                        <div
                          className={`text-xs font-semibold truncate ${
                            isSelected ? "text-white" : "text-zinc-200"
                          }`}
                        >
                          {tpl.title}
                        </div>
                        {tpl.description && (
                          <div className="text-[11px] text-zinc-400 line-clamp-2 mt-0.5 leading-snug">
                            {tpl.description}
                          </div>
                        )}
                      </div>

                      {/* Variable Chips */}
                      {vars.length > 0 && (
                        <div className="flex items-center gap-1 flex-wrap pt-0.5">
                          {vars.slice(0, 4).map((v) => (
                            <span
                              key={v.name}
                              className="px-1.5 py-0.5 rounded bg-white/[0.04] border border-white/[0.08] font-mono text-[10px] text-zinc-300"
                            >
                              {`{{${v.name}}}`}
                            </span>
                          ))}
                          {vars.length > 4 && (
                            <span className="text-[10px] text-zinc-500 font-mono">
                              +{vars.length - 4}
                            </span>
                          )}
                        </div>
                      )}
                    </div>
                  )
                })
              )}
            </div>
          </div>

          {/* RIGHT PANE: Preview OR Create/Edit Form */}
          <div
            className={`${
              mobileShowDetail ? "flex" : "hidden md:flex"
            } flex-col min-h-0 bg-[#111115] overflow-hidden`}
          >
            {/* Mobile Back Button */}
            <div className="md:hidden px-4 py-2 border-b border-white/[0.07] bg-[#0b0b0e] shrink-0">
              <button
                type="button"
                onClick={() => setMobileShowDetail(false)}
                className="inline-flex items-center gap-1.5 text-xs text-zinc-300 hover:text-white cursor-pointer"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                {L("Назад к списку", "Back to list")}
              </button>
            </div>

            {mode === "create" || mode === "edit" ? (
              /* CREATE / EDIT FORM */
              <form
                onSubmit={(e) => {
                  e.preventDefault()
                  handleSave()
                }}
                onKeyDown={(e) => {
                  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
                    e.preventDefault()
                    handleSave()
                  }
                }}
                className="flex-1 min-h-0 flex flex-col overflow-hidden"
              >
                <div className="px-5 py-3.5 border-b border-white/[0.08] flex items-center justify-between gap-2 shrink-0">
                  <div className="flex items-center gap-2 min-w-0">
                    <Pencil className="w-4 h-4 text-zinc-300 shrink-0" />
                    <h3 className="text-sm font-semibold text-white truncate">
                      {mode === "edit"
                        ? L("Редактирование шаблона", "Edit Template")
                        : forkedFromBuiltinSlug
                          ? L(
                              `Настройка копии /${forkedFromBuiltinSlug}`,
                              `Customize /${forkedFromBuiltinSlug}`
                            )
                          : L("Новый шаблон промпта", "New Prompt Template")}
                    </h3>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setMode("preview")
                      setEditingId(null)
                      setForkedFromBuiltinSlug(null)
                      if (!selectedTemplate) setMobileShowDetail(false)
                    }}
                    className="text-xs text-zinc-400 hover:text-zinc-200 cursor-pointer"
                  >
                    {L("Отмена", "Cancel")}
                  </button>
                </div>

                <div className="flex-1 min-h-0 overflow-y-auto p-5 space-y-4 text-xs">
                  {forkedFromBuiltinSlug && (
                    <div className="rounded-xl bg-white/[0.04] border border-white/[0.1] px-3 py-2 flex items-start gap-2 text-[11px] text-zinc-300">
                      <Info className="w-3.5 h-3.5 text-zinc-400 shrink-0 mt-0.5" />
                      <span>
                        {L(
                          `Оставьте команду /${forkedFromBuiltinSlug}, чтобы переопределить встроенный шаблон для вашего аккаунта, или задайте новый /slug для отдельной копии.`,
                          `Keep /${forkedFromBuiltinSlug} to override the built-in template for your account, or choose a new /slug for a separate copy.`
                        )}
                      </span>
                    </div>
                  )}

                  {/* Title & Slug row */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                    <label className="block space-y-1">
                      <span className="text-[11px] font-medium text-zinc-300">
                        {L("Название", "Title")}
                      </span>
                      <input
                        ref={titleInputRef}
                        value={title}
                        onChange={(e) => {
                          const nextTitle = e.target.value
                          setTitle(nextTitle)
                          if (mode === "create" && !slugManuallyEdited) {
                            setSlug(normalizeSlugFinal(nextTitle))
                          }
                        }}
                        maxLength={120}
                        placeholder={L("Например: Code Review PR", "e.g. Code Review PR")}
                        className="w-full rounded-xl bg-[#070709] border border-white/[0.1] px-3 py-2 text-xs text-zinc-100 placeholder:text-zinc-600 focus:outline-none focus:border-white/[0.25]"
                      />
                    </label>

                    <div className="space-y-1">
                      <span className="block text-[11px] font-medium text-zinc-300">
                        {L("Slash-команда", "Slash slug")}
                      </span>
                      <div className="flex items-center rounded-xl bg-[#070709] border border-white/[0.1] focus-within:border-white/[0.25] overflow-hidden">
                        <span className="pl-3 pr-1 font-mono text-xs font-semibold text-zinc-400 select-none">
                          /
                        </span>
                        <input
                          value={slug}
                          onChange={(e) => {
                            setSlugManuallyEdited(true)
                            setSlug(sanitizeSlugDraft(e.target.value))
                          }}
                          maxLength={40}
                          placeholder="review"
                          className="flex-1 min-w-0 bg-transparent pr-3 py-2 font-mono text-xs text-zinc-100 placeholder:text-zinc-600 focus:outline-none"
                        />
                      </div>
                      {slugValidation.message && (
                        <div
                          className={`text-[10px] flex items-center gap-1 pt-0.5 ${
                            slugValidation.kind === "error"
                              ? "text-rose-400"
                              : slugValidation.kind === "warn"
                                ? "text-amber-300"
                                : "text-zinc-300"
                          }`}
                        >
                          {slugValidation.kind === "info" ? (
                            <Info className="w-3 h-3 shrink-0" />
                          ) : (
                            <AlertTriangle className="w-3 h-3 shrink-0" />
                          )}
                          <span>{slugValidation.message}</span>
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Category & Quick Presets */}
                  <div className="space-y-1.5">
                    <label className="block space-y-1">
                      <span className="text-[11px] font-medium text-zinc-300">
                        {L("Категория", "Category")}
                      </span>
                      <input
                        value={category}
                        onChange={(e) => setCategory(e.target.value)}
                        maxLength={48}
                        placeholder="engineering"
                        className="w-full rounded-xl bg-[#070709] border border-white/[0.1] px-3 py-2 text-xs text-zinc-100 placeholder:text-zinc-600 focus:outline-none focus:border-white/[0.25]"
                      />
                    </label>
                    <div className="flex items-center gap-1 flex-wrap">
                      {PRESET_FORM_CATEGORIES.map((cat) => {
                        const active = category.trim().toLowerCase() === cat
                        return (
                          <button
                            key={cat}
                            type="button"
                            onClick={() => setCategory(cat)}
                            className={`px-2 py-0.5 rounded-md text-[10px] transition cursor-pointer ${
                              active
                                ? "bg-[#24242b] border border-white/[0.2] text-white"
                                : "bg-white/[0.04] border border-white/[0.08] text-zinc-400 hover:text-zinc-200"
                            }`}
                          >
                            {getCategoryLabel(cat)}
                          </button>
                        )
                      })}
                    </div>
                  </div>

                  {/* Description */}
                  <label className="block space-y-1">
                    <span className="text-[11px] font-medium text-zinc-300">
                      {L("Описание (необязательно)", "Description (optional)")}
                    </span>
                    <input
                      value={description}
                      onChange={(e) => setDescription(e.target.value)}
                      maxLength={240}
                      placeholder={L(
                        "Короткое пояснение, что делает этот шаблон",
                        "Short explanation of what this template does"
                      )}
                      className="w-full rounded-xl bg-[#070709] border border-white/[0.1] px-3 py-2 text-xs text-zinc-100 placeholder:text-zinc-600 focus:outline-none focus:border-white/[0.25]"
                    />
                  </label>

                  {/* Content Textarea */}
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-medium text-zinc-300">
                        {L("Текст шаблона промпта", "Prompt template content")}
                      </span>
                      <button
                        type="button"
                        onClick={handleInsertVariableSnippet}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-white/[0.06] hover:bg-white/[0.11] border border-white/[0.12] text-[10px] font-mono text-zinc-200 transition cursor-pointer"
                      >
                        <Braces className="w-3 h-3" />
                        + {"{{var}}"}
                      </button>
                    </div>
                    <textarea
                      ref={contentRef}
                      value={content}
                      onChange={(e) => setContent(e.target.value)}
                      rows={7}
                      placeholder={L(
                        "Например: Проверь {{target:последние изменения}} на баги и проблемы производительности...",
                        "e.g. Review {{target:recent changes}} for bugs, edge cases, and performance issues..."
                      )}
                      className="w-full rounded-xl bg-[#070709] border border-white/[0.1] px-3 py-2.5 text-xs font-mono leading-relaxed text-zinc-100 placeholder:text-zinc-600 focus:outline-none focus:border-white/[0.25] resize-y min-h-[140px]"
                    />
                    <div className="text-[11px] text-zinc-500">
                      {L(
                        "Поддерживает переменные {{name}} и {{name:default}}",
                        "Supports {{name}} and {{name:default}} variables"
                      )}
                    </div>
                  </div>

                  {/* Live Detected Variables Preview */}
                  <div className="rounded-xl bg-[#0b0b0e] border border-white/[0.08] p-3 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-zinc-300">
                        <Braces className="w-3.5 h-3.5 text-zinc-400" />
                        {L("Обнаруженные переменные", "Detected variables")}
                      </span>
                      <span className="text-[10px] font-mono text-zinc-500">
                        {draftVariables.length}
                      </span>
                    </div>
                    {draftVariables.length === 0 ? (
                      <div className="text-[11px] text-zinc-500">
                        {L(
                          "Переменные пока не найдены. Добавьте {{target}} или {{scope:весь проект}}.",
                          "No variables detected yet. Add tokens like {{target}} or {{scope:current file}}."
                        )}
                      </div>
                    ) : (
                      <div className="flex items-center gap-1.5 flex-wrap">
                        {draftVariables.map((v) => (
                          <span
                            key={v.name}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-white/[0.06] border border-white/[0.12] font-mono text-[11px] text-zinc-100"
                          >
                            <span>{`{{${v.name}}}`}</span>
                            {v.defaultValue && (
                              <span className="text-zinc-400 text-[10px]">
                                = {v.defaultValue}
                              </span>
                            )}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Admin-only Shared Checkbox */}
                  {isAdmin && (
                    <label className="flex items-start gap-2.5 rounded-xl bg-[#0b0b0e] border border-white/[0.08] px-3 py-2.5 cursor-pointer hover:border-white/[0.15] transition">
                      <input
                        type="checkbox"
                        checked={isShared}
                        onChange={(e) => setIsShared(e.target.checked)}
                        className="mt-0.5 rounded border-white/20 bg-[#070709] accent-zinc-200 cursor-pointer"
                      />
                      <div className="space-y-0.5">
                        <div className="text-xs font-medium text-zinc-200 flex items-center gap-1.5">
                          <Globe className="w-3.5 h-3.5 text-zinc-400" />
                          {L("Общий для всех пользователей", "Shared with all users")}
                        </div>
                        <div className="text-[11px] text-zinc-500">
                          {L(
                            "Шаблон станет доступен всем пользователям этого сервера (только администратор).",
                            "Makes this template visible to all users on this server (admin only)."
                          )}
                        </div>
                      </div>
                    </label>
                  )}
                </div>

                {/* Form Footer */}
                <div className="px-5 py-3 border-t border-white/[0.08] bg-[#0e0e12] flex items-center justify-between gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => {
                      setMode("preview")
                      setEditingId(null)
                      setForkedFromBuiltinSlug(null)
                      if (!selectedTemplate) setMobileShowDetail(false)
                    }}
                    className="px-3.5 py-2 rounded-xl bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.09] text-xs text-zinc-300 transition cursor-pointer"
                  >
                    {L("Отмена", "Cancel")}
                  </button>
                  <button
                    type="submit"
                    disabled={saving || slugValidation.kind === "error"}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#24242b] hover:bg-[#303039] border border-white/[0.18] disabled:opacity-50 disabled:cursor-not-allowed text-xs font-medium text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.16)] transition cursor-pointer"
                  >
                    {saving ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Check className="w-3.5 h-3.5" />
                    )}
                    {mode === "edit"
                      ? L("Сохранить изменения", "Save changes")
                      : L("Сохранить шаблон", "Save template")}
                  </button>
                </div>
              </form>
            ) : selectedTemplate ? (
              /* PREVIEW PANE */
              <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
                {/* Preview Header */}
                <div className="px-5 py-4 border-b border-white/[0.08] space-y-3 shrink-0">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0 space-y-1.5">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-mono text-xs font-semibold px-2 py-0.5 rounded-lg bg-white/[0.08] border border-white/[0.15] text-white">
                          /{selectedTemplate.slug}
                        </span>
                        <span className="px-2 py-0.5 rounded-md bg-white/[0.05] border border-white/[0.08] text-[10px] font-medium text-zinc-300">
                          {getCategoryLabel(selectedTemplate.category || "general")}
                        </span>
                        {selectedTemplate.isBuiltin ? (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-white/[0.05] border border-white/[0.1] text-[10px] font-medium text-zinc-300">
                            <Sparkles className="w-3 h-3 text-zinc-400" />
                            {L("Встроенный", "Built-in")}
                          </span>
                        ) : selectedTemplate.isShared ? (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-white/[0.05] border border-white/[0.1] text-[10px] font-medium text-zinc-300">
                            <Globe className="w-3 h-3 text-zinc-400" />
                            {L("Общий", "Shared")}
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-white/[0.04] border border-white/[0.08] text-[10px] text-zinc-400">
                            <User className="w-3 h-3" />
                            {L("Личный", "Personal")}
                          </span>
                        )}
                      </div>
                      <h3 className="text-base font-semibold text-white leading-snug">
                        {selectedTemplate.title}
                      </h3>
                      {selectedTemplate.description && (
                        <p className="text-xs text-zinc-400 leading-relaxed">
                          {selectedTemplate.description}
                        </p>
                      )}
                    </div>

                    <button
                      type="button"
                      onClick={() => handleUse(selectedTemplate)}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#24242b] hover:bg-[#303039] border border-white/[0.18] text-xs font-medium text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.16)] transition cursor-pointer shrink-0"
                    >
                      <CornerDownLeft className="w-3.5 h-3.5" />
                      {L("Использовать", "Use template")}
                    </button>
                  </div>

                  {/* Secondary Actions Row */}
                  <div className="flex items-center justify-between gap-2 flex-wrap pt-1">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      {selectedTemplate.isBuiltin ? (
                        <button
                          type="button"
                          onClick={() => handleCustomizeOrDuplicate(selectedTemplate)}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.11] border border-white/[0.11] text-[11px] font-medium text-zinc-200 transition cursor-pointer"
                        >
                          <Copy className="w-3 h-3" />
                          {L("Настроить / Дублировать", "Customize / Duplicate")}
                        </button>
                      ) : (
                        <>
                          <button
                            type="button"
                            onClick={() => openEditForm(selectedTemplate)}
                            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.11] border border-white/[0.1] text-[11px] text-zinc-200 transition cursor-pointer"
                          >
                            <Pencil className="w-3 h-3" />
                            {L("Редактировать", "Edit")}
                          </button>
                          <button
                            type="button"
                            onClick={() => handleCustomizeOrDuplicate(selectedTemplate)}
                            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.08] text-[11px] text-zinc-300 transition cursor-pointer"
                          >
                            <Copy className="w-3 h-3" />
                            {L("Дублировать", "Duplicate")}
                          </button>
                          {confirmDeleteId === selectedTemplate.id ? (
                            <div className="inline-flex items-center gap-1.5 pl-2 pr-1 py-1 rounded-lg bg-rose-500/15 border border-rose-500/35 text-[11px]">
                              <span className="text-rose-200">
                                {L("Удалить?", "Delete?")}
                              </span>
                              <button
                                type="button"
                                disabled={deleting}
                                onClick={() => handleDelete(selectedTemplate)}
                                className="px-2 py-0.5 rounded-md bg-rose-600 hover:bg-rose-500 text-white font-medium disabled:opacity-50 cursor-pointer"
                              >
                                {deleting ? "..." : L("Да", "Yes")}
                              </button>
                              <button
                                type="button"
                                disabled={deleting}
                                onClick={() => setConfirmDeleteId(null)}
                                className="px-2 py-0.5 rounded-md bg-white/[0.08] hover:bg-white/[0.14] text-zinc-200 cursor-pointer"
                              >
                                {L("Нет", "No")}
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(selectedTemplate.id)}
                              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/25 text-[11px] text-rose-300 transition cursor-pointer"
                            >
                              <Trash2 className="w-3 h-3" />
                              {L("Удалить", "Delete")}
                            </button>
                          )}
                        </>
                      )}
                    </div>

                    <div className="flex items-center gap-3 text-[10px] text-zinc-500">
                      {!selectedTemplate.isBuiltin && (
                        <span className="inline-flex items-center gap-1">
                          <Zap className="w-3 h-3 text-zinc-400" />
                          {L(
                            `Использований: ${selectedTemplate.usageCount}`,
                            `Used ${selectedTemplate.usageCount}×`
                          )}
                        </span>
                      )}
                      {selectedTemplate.updatedAt && !selectedTemplate.isBuiltin && (
                        <span>
                          {new Date(selectedTemplate.updatedAt).toLocaleDateString(locale)}
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                {/* Preview Body */}
                <div className="flex-1 min-h-0 overflow-y-auto p-5 space-y-4">
                  {/* Detected Variables */}
                  {selectedVariables.length > 0 && (
                    <div className="rounded-xl bg-[#0b0b0e] border border-white/[0.08] p-3.5 space-y-2">
                      <div className="flex items-center gap-1.5 text-[11px] font-medium text-zinc-300">
                        <Braces className="w-3.5 h-3.5 text-zinc-400" />
                        {L("Переменные шаблона", "Template variables")}
                        <span className="text-zinc-500 font-normal">
                          ({selectedVariables.length})
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5 flex-wrap">
                        {selectedVariables.map((v) => (
                          <div
                            key={v.name}
                            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white/[0.06] border border-white/[0.12] font-mono text-[11px]"
                          >
                            <span className="text-zinc-100">{`{{${v.name}}}`}</span>
                            {v.defaultValue ? (
                              <span className="text-zinc-400 text-[10px]">
                                = {v.defaultValue}
                              </span>
                            ) : (
                              <span className="text-zinc-500 text-[10px]">
                                ({L("обязательная", "required")})
                              </span>
                            )}
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Template Prompt Content Card */}
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] uppercase tracking-wider font-semibold text-zinc-500">
                        {L("Содержимое промпта", "Prompt content")}
                      </span>
                      <button
                        type="button"
                        onClick={() => handleCopyContent(selectedTemplate)}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.08] text-[10px] text-zinc-300 transition cursor-pointer"
                      >
                        {copiedId === selectedTemplate.id ? (
                          <>
                            <Check className="w-3 h-3 text-emerald-400" />
                            {L("Скопировано", "Copied")}
                          </>
                        ) : (
                          <>
                            <Copy className="w-3 h-3" />
                            {L("Копировать", "Copy")}
                          </>
                        )}
                      </button>
                    </div>
                    <div className="rounded-xl bg-[#070709] border border-white/[0.09] p-4 text-xs leading-relaxed text-zinc-200 whitespace-pre-wrap break-words font-mono shadow-[inset_0_2px_6px_rgba(0,0,0,0.65)]">
                      {renderContentWithVariableHighlights(selectedTemplate.content)}
                    </div>
                  </div>
                </div>
              </div>
            ) : (
              /* EMPTY RIGHT PANE */
              <div className="flex-1 flex flex-col items-center justify-center p-8 text-center space-y-3">
                <div className="w-11 h-11 rounded-2xl bg-[#1c1c21] border border-white/[0.12] flex items-center justify-center text-zinc-300">
                  <BookOpen className="w-5 h-5" />
                </div>
                <div className="space-y-1">
                  <div className="text-sm font-medium text-zinc-200">
                    {L("Выберите или создайте шаблон", "Select or create a template")}
                  </div>
                  <p className="text-xs text-zinc-500 max-w-sm">
                    {L(
                      "Создавайте многоразовые промпты с переменными {{name:default}} и вызывайте их через /slug в любом чате.",
                      "Create reusable prompts with {{name:default}} variables and trigger them via /slug in any chat."
                    )}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => openCreateForm()}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#24242b] hover:bg-[#303039] border border-white/[0.18] text-xs font-medium text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.16)] transition cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  {L("Новый шаблон", "New Template")}
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
