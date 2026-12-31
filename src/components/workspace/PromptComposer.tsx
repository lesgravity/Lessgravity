import { useEffect, useMemo, useRef, useState } from "react"
import {
  AlertTriangle,
  BookMarked,
  Box,
  CalendarClock,
  Check,
  CheckCircle2,
  ChevronDown,
  Clock,
  CornerDownLeft,
  File,
  FileText,
  Gauge,
  Image as ImageIcon,
  Laptop,
  Layers,
  ListPlus,
  Loader2,
  Monitor,
  Paperclip,
  Play,
  Plus,
  Repeat,
  Search,
  Send,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Square,
  Undo2,
  Wand2,
  Workflow,
  X,
  Zap,
} from "lucide-react"
import type {
  AgentSession,
  ChatAttachment,
  EffortLevel,
  HarnessExecutionTarget,
  HarnessId,
  HarnessRecord,
  OnlinePcBridgeClient,
  PcBridgeState,
  PcPermissionMode,
  PromptTemplateRecord,
  QueueMessageTrigger,
  QueueTriggerKind,
  SanitizedAccount,
  UnifiedModel,
} from "../../types"
import { ProviderBadge, QuotaBar } from "../Logo"
import { openTextEditingMenu } from "../ContextMenu"
import { readLocalUiPreferences } from "../../theme"
import {
  getEffortMeta,
  contextTone,
  formatAttachmentSize,
  formatTokenCount,
  getSlashCommands,
  parseTemplateVars,
  renderTemplateContent,
  type ComposerPicker,
  type SessionContextStatus,
  type TemplateVarSpec,
} from "./workspace-utils"
import { useI18n } from "../../i18n"

function toLocalDateTimeInputValue(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0")
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`
}

function isValidFiveFieldCron(expr: string): boolean {
  const parts = expr.trim().split(/\s+/)
  if (parts.length !== 5) return false
  return parts.every((p) => /^[\d*,\-/]+$/.test(p))
}

interface PromptComposerProps {
  prompt: string
  sending: boolean
  enhancing?: boolean
  canUndoEnhance?: boolean
  activeSessionStatus: AgentSession["status"] | undefined
  pendingAttachments: ChatAttachment[]
  userPromptHistory: string[]
  historyCursor: number
  models: UnifiedModel[]
  selectedModel: string
  selectedEffort: EffortLevel
  harnesses?: HarnessRecord[]
  selectedHarness?: HarnessId
  selectedHarnessTarget?: HarnessExecutionTarget
  permissionMode: PcPermissionMode
  effectivePcOnline: boolean
  pcBridgeState: PcBridgeState | null
  openPicker: ComposerPicker
  onOpenPickerChange: (picker: ComposerPicker) => void
  onPromptChange: (value: string) => void
  onHistoryCursorChange: (cursor: number) => void
  onAddFiles: (files: FileList | File[]) => void
  onRemoveAttachment: (id: string) => void
  onOpenLightbox: (img: { src: string; name: string }) => void
  onRunSlashCommand: (cmd: string) => void
  onSelectModel: (model: UnifiedModel) => void
  onSelectEffort: (effort: EffortLevel) => void
  onSelectHarness?: (harnessId: HarnessId, targetOverride?: HarnessExecutionTarget) => void
  onOpenPluginsTab?: () => void
  onSelectPermissionMode: (mode: PcPermissionMode) => void
  onTogglePcBridge: (enabled: boolean) => void
  onEnhancePrompt?: () => void
  onUndoEnhance?: () => void
  onGoToAccounts?: () => void
  canContinue?: boolean
  onContinue?: () => void
  /** True whenever a run looks alive locally (running / awaiting approval / streaming) — keeps the Stop button reachable. */
  canStop?: boolean
  /** True when submitting will place the prompt into the Pull Message queue instead of starting immediately. */
  willQueue?: boolean
  queuedCount?: number
  scheduledCount?: number
  onStop: () => void
  onSend: () => void
  /** Queue the current draft with an event or time trigger. */
  onQueueWithTrigger?: (trigger: QueueMessageTrigger) => void
  /** Saved prompt templates merged into `/` autocomplete and Templates button. */
  promptTemplates?: PromptTemplateRecord[]
  selectedTemplateTrigger?: { template: PromptTemplateRecord; nonce: number; alreadyCounted?: boolean } | null
  onOpenTemplatesModal?: () => void
  onTemplateUsed?: (tpl: PromptTemplateRecord) => void
  /** Accounts, sessions, and online PCs for configuring event triggers. */
  accounts?: SanitizedAccount[]
  sessions?: AgentSession[]
  onlinePcs?: OnlinePcBridgeClient[]
  activeSessionId?: string | null
  /** Live context-window fill for the active session (null until loaded). */
  context?: SessionContextStatus | null
  compacting?: boolean
  onCompactContext?: () => void
  allowExternalHarnesses?: boolean
  canUsePcBridge?: boolean
}

export function PromptComposer({
  prompt,
  sending,
  enhancing,
  canUndoEnhance,
  activeSessionStatus,
  pendingAttachments,
  userPromptHistory,
  historyCursor,
  models,
  selectedModel,
  selectedEffort,
  harnesses = [],
  selectedHarness = "vanilla",
  selectedHarnessTarget = "sandbox",
  permissionMode,
  effectivePcOnline,
  pcBridgeState,
  openPicker,
  onOpenPickerChange,
  onPromptChange,
  onHistoryCursorChange,
  onAddFiles,
  onRemoveAttachment,
  onOpenLightbox,
  onRunSlashCommand,
  onSelectModel,
  onSelectEffort,
  onSelectHarness,
  onOpenPluginsTab,
  onSelectPermissionMode,
  onTogglePcBridge,
  onEnhancePrompt,
  onUndoEnhance,
  onGoToAccounts,
  canContinue,
  onContinue,
  canStop,
  willQueue,
  queuedCount = 0,
  scheduledCount = 0,
  onStop,
  onSend,
  onQueueWithTrigger,
  promptTemplates = [],
  selectedTemplateTrigger,
  onOpenTemplatesModal,
  onTemplateUsed,
  accounts = [],
  sessions = [],
  onlinePcs = [],
  activeSessionId = null,
  allowExternalHarnesses = true,
  canUsePcBridge = true,
  context,
  compacting,
  onCompactContext,
}: PromptComposerProps) {
  const { L, lang, locale } = useI18n()
  const effortMeta = useMemo(() => getEffortMeta(), [lang])
  const slashCommands = useMemo(() => getSlashCommands(), [lang])
  const [slashIdx, setSlashIdx] = useState(0)
  const [modelSearch, setModelSearch] = useState("")
  const [textareaHeight, setTextareaHeight] = useState<number>(() => {
    const raw = Number(localStorage.getItem("lg:composerHeight"))
    return Number.isFinite(raw) && raw >= 60 && raw <= 420 ? raw : 84
  })
  const [resizingHeight, setResizingHeight] = useState(false)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const [sendOnEnter, setSendOnEnter] = useState<boolean>(() => readLocalUiPreferences().sendOnEnter)

  // Inline {{variable}} fill state when picking a prompt template with variables
  const [activeTemplateFill, setActiveTemplateFill] = useState<{
    template: PromptTemplateRecord
    vars: TemplateVarSpec[]
    values: Record<string, string>
    alreadyCounted?: boolean
  } | null>(null)
  const lastTemplateNonceRef = useRef<number>(0)

  // Event / Schedule Queue popover state
  const [triggerKind, setTriggerKind] = useState<QueueTriggerKind>("delay")
  const [delayLocalStr, setDelayLocalStr] = useState<string>(() =>
    toLocalDateTimeInputValue(new Date(Date.now() + 60 * 60_000))
  )
  const [cronExpr, setCronExpr] = useState("0 9 * * *")
  const [quotaAccountId, setQuotaAccountId] = useState<string>("")
  const [quotaMinPct, setQuotaMinPct] = useState<number>(10)
  const [quotaWaitReset, setQuotaWaitReset] = useState<boolean>(true)
  const [pcTargetId, setPcTargetId] = useState<string>("")
  const [idleTargetSessionId, setIdleTargetSessionId] = useState<string>("")
  const [triggerLabel, setTriggerLabel] = useState<string>("")

  // Refresh default delay time & sensible defaults whenever the schedule popover opens
  useEffect(() => {
    if (openPicker !== "schedule") return
    setDelayLocalStr(toLocalDateTimeInputValue(new Date(Date.now() + 60 * 60_000)))
    const runningOther = sessions.find((s) => s.id !== activeSessionId && s.status === "running")
    if (runningOther && !idleTargetSessionId) {
      setIdleTargetSessionId(runningOther.id)
    } else if (!idleTargetSessionId) {
      const anyOther = sessions.find((s) => s.id !== activeSessionId)
      if (anyOther) setIdleTargetSessionId(anyOther.id)
    }
  }, [openPicker, sessions, activeSessionId])

  function applySelectedTemplate(tpl: PromptTemplateRecord, alreadyCounted = false) {
    const vars = parseTemplateVars(tpl.content)
    if (vars.length === 0) {
      setActiveTemplateFill(null)
      onPromptChange(tpl.content)
      if (!alreadyCounted) onTemplateUsed?.(tpl)
      setTimeout(() => textareaRef.current?.focus(), 0)
      return
    }
    const initValues: Record<string, string> = {}
    for (const v of vars) initValues[v.name] = v.defaultValue
    setActiveTemplateFill({ template: tpl, vars, values: initValues, alreadyCounted })
    if (prompt.trim().startsWith("/")) {
      onPromptChange("")
    }
  }

  function commitActiveTemplateFill() {
    if (!activeTemplateFill) return
    const rendered = renderTemplateContent(activeTemplateFill.template.content, activeTemplateFill.values)
    onPromptChange(rendered)
    if (!activeTemplateFill.alreadyCounted) onTemplateUsed?.(activeTemplateFill.template)
    setActiveTemplateFill(null)
    setTimeout(() => textareaRef.current?.focus(), 0)
  }

  useEffect(() => {
    if (!selectedTemplateTrigger) return
    if (selectedTemplateTrigger.nonce === lastTemplateNonceRef.current) return
    lastTemplateNonceRef.current = selectedTemplateTrigger.nonce
    applySelectedTemplate(selectedTemplateTrigger.template, Boolean(selectedTemplateTrigger.alreadyCounted))
  }, [selectedTemplateTrigger])

  useEffect(() => {
    const sync = () => setSendOnEnter(readLocalUiPreferences().sendOnEnter)
    window.addEventListener("lg:ui-prefs-changed", sync)
    return () => window.removeEventListener("lg:ui-prefs-changed", sync)
  }, [])

  const heightDragRef = useRef<{
    pointerId: number
    startY: number
    startH: number
    latestH: number
  } | null>(null)

  useEffect(() => {
    return () => {
      if (heightDragRef.current) {
        heightDragRef.current = null
        document.body.classList.remove("lg-resizing")
        document.body.style.cursor = ""
      }
    }
  }, [])

  function handleResizePointerDown(e: React.PointerEvent<HTMLDivElement>) {
    if (e.button !== 0) return
    e.preventDefault()
    e.stopPropagation()
    const ta = textareaRef.current
    const startH = ta ? ta.getBoundingClientRect().height : textareaHeight
    heightDragRef.current = {
      pointerId: e.pointerId,
      startY: e.clientY,
      startH,
      latestH: startH,
    }
    try {
      e.currentTarget.setPointerCapture(e.pointerId)
    } catch {
      // ignore
    }
    document.body.classList.add("lg-resizing")
    document.body.style.cursor = "ns-resize"
    setResizingHeight(true)
  }

  function handleResizePointerMove(e: React.PointerEvent<HTMLDivElement>) {
    const sess = heightDragRef.current
    if (!sess || sess.pointerId !== e.pointerId) return
    const dy = sess.startY - e.clientY
    const nextH = Math.max(60, Math.min(480, Math.round(sess.startH + dy)))
    sess.latestH = nextH
    if (textareaRef.current) {
      // Direct 1:1 DOM height update — zero React re-renders during drag
      textareaRef.current.style.height = `${nextH}px`
    }
  }

  function handleResizePointerUp(e: React.PointerEvent<HTMLDivElement>) {
    const sess = heightDragRef.current
    if (!sess || sess.pointerId !== e.pointerId) return
    try {
      e.currentTarget.releasePointerCapture(e.pointerId)
    } catch {
      // ignore
    }
    heightDragRef.current = null
    document.body.classList.remove("lg-resizing")
    document.body.style.cursor = ""
    setResizingHeight(false)
    setTextareaHeight(sess.latestH)
    try {
      localStorage.setItem("lg:composerHeight", String(sess.latestH))
    } catch {
      // ignore
    }
  }

  const slashMatches = useMemo(() => {
    if (!prompt.startsWith("/") || prompt.includes("\n") || prompt.includes(" ")) return []
    const q = prompt.toLowerCase()
    const cleanQ = q.slice(1)
    const builtIns: Array<{
      cmd: string
      desc: string
      template?: PromptTemplateRecord
      varCount?: number
    }> = slashCommands
      .filter((c) => c.cmd.startsWith(q))
      .map((c) => ({ cmd: c.cmd, desc: c.desc }))
    const builtInSet = new Set(slashCommands.map((c) => c.cmd.toLowerCase()))
    const tplMatches = promptTemplates
      .filter((tpl) => {
        const cmd = `/${tpl.slug}`.toLowerCase()
        if (builtInSet.has(cmd)) return false
        if (!cleanQ) return true
        return (
          tpl.slug.toLowerCase().includes(cleanQ) ||
          tpl.title.toLowerCase().includes(cleanQ)
        )
      })
      .slice(0, 12)
      .map((tpl) => ({
        cmd: `/${tpl.slug}`,
        desc: tpl.title || tpl.description || tpl.slug,
        template: tpl,
        varCount: parseTemplateVars(tpl.content).length,
      }))
    return [...builtIns, ...tplMatches]
  }, [prompt, slashCommands, promptTemplates])

  function executeSlashMatch(item: (typeof slashMatches)[number]) {
    setSlashIdx(0)
    if (item.template) {
      applySelectedTemplate(item.template)
    } else {
      onRunSlashCommand(item.cmd)
    }
  }

  function buildCurrentTrigger(): QueueMessageTrigger | null {
    const cleanLabel = triggerLabel.trim() || undefined
    if (triggerKind === "delay") {
      const ts = Date.parse(delayLocalStr)
      if (!Number.isFinite(ts)) return null
      return {
        kind: "delay",
        fireAt: new Date(Math.max(ts, Date.now() + 5_000)).toISOString(),
        label: cleanLabel,
        notifyOnFire: true,
      }
    }
    if (triggerKind === "cron") {
      const expr = cronExpr.trim()
      if (!isValidFiveFieldCron(expr)) return null
      return {
        kind: "cron",
        cronExpr: expr,
        label: cleanLabel,
        notifyOnFire: true,
      }
    }
    if (triggerKind === "quota_reset") {
      const acc = quotaAccountId ? accounts.find((a) => a.id === quotaAccountId) : null
      return {
        kind: "quota_reset",
        accountId: acc ? acc.id : null,
        accountName: acc ? acc.label || acc.email || acc.provider : null,
        minQuotaPct: Math.max(1, Math.min(100, Math.round(quotaMinPct || 10))),
        waitForReset: quotaWaitReset,
        label: cleanLabel,
        notifyOnFire: true,
      }
    }
    if (triggerKind === "pc_online") {
      const pc = pcTargetId ? onlinePcs.find((p) => p.clientId === pcTargetId) : null
      return {
        kind: "pc_online",
        pcId: pc ? pc.clientId : null,
        pcName: pc ? pc.hostname : null,
        label: cleanLabel,
        notifyOnFire: true,
      }
    }
    if (triggerKind === "session_idle") {
      const target = sessions.find((s) => s.id === idleTargetSessionId)
      if (!target) return null
      return {
        kind: "session_idle",
        targetSessionId: target.id,
        targetSessionTitle: target.title,
        label: cleanLabel,
        notifyOnFire: true,
      }
    }
    return null
  }

  const canSubmitSchedule =
    Boolean(onQueueWithTrigger) &&
    !sending &&
    (Boolean(prompt.trim()) || pendingAttachments.length > 0) &&
    buildCurrentTrigger() !== null

  const filteredModels = useMemo(() => {
    const q = modelSearch.trim().toLowerCase()
    const matched = !q
      ? models
      : models.filter(
          (m) =>
            m.id.toLowerCase().includes(q) ||
            m.displayName.toLowerCase().includes(q) ||
            m.providers.some((p) => p.toLowerCase().includes(q)) ||
            (m.profileModels || []).some((pm) => pm.toLowerCase().includes(q)) ||
            (m.orchestratorRoles || []).some(
              (r) => r.label.toLowerCase().includes(q) || r.model.toLowerCase().includes(q)
            )
        )
    // Always pin the currently selected model at the very top of the list
    const idx = matched.findIndex((m) => m.id === selectedModel)
    if (idx <= 0) return matched
    return [matched[idx], ...matched.slice(0, idx), ...matched.slice(idx + 1)]
  }, [models, modelSearch, selectedModel])

  const activeModelObj = useMemo(
    () => models.find((m) => m.id === selectedModel) || null,
    [models, selectedModel]
  )
  const activeEfforts = activeModelObj?.availableEfforts || []
  const currentEffort: EffortLevel | null = activeEfforts.length
    ? activeEfforts.includes(selectedEffort)
      ? selectedEffort
      : activeModelObj?.defaultEffort || activeEfforts[0]
    : null
  const ctxTone = context ? contextTone(context.percent, context.autoCompactAtPct) : "ok"

  const togglePicker = (target: Exclude<ComposerPicker, null>) =>
    onOpenPickerChange(openPicker === target ? null : target)

  return (
    <div className="px-2 sm:px-4 pb-[max(0.45rem,env(safe-area-inset-bottom))] sm:pb-3.5 pt-1 bg-transparent relative z-40 pointer-events-none">
      {openPicker !== null && (
        <div
          className="sm:hidden fixed inset-0 z-40 bg-black/45 pointer-events-auto"
          onClick={() => onOpenPickerChange(null)}
        />
      )}
      {slashMatches.length > 0 && (
        <div className="pointer-events-auto absolute left-2.5 right-2.5 sm:left-4 sm:right-4 bottom-full mb-1.5 z-40 rounded-xl border border-white/[0.12] bg-[#121216]/98 shadow-2xl shadow-black/75 p-1.5 space-y-0.5 max-h-[280px] overflow-y-auto lg-pop-in">
          {slashMatches.map((item, idx) => {
            const active = idx === Math.min(slashIdx, slashMatches.length - 1)
            return (
              <button
                key={item.cmd}
                type="button"
                onMouseEnter={() => setSlashIdx(idx)}
                onClick={() => executeSlashMatch(item)}
                className={`w-full flex items-center justify-between gap-3 px-2.5 py-1.5 rounded-lg text-xs transition cursor-pointer ${
                  active
                    ? "bg-white/[0.09] border border-white/[0.16] text-white"
                    : "border border-transparent text-zinc-300 hover:bg-white/[0.04]"
                }`}
              >
                <div className="flex items-center gap-1.5 min-w-0">
                  <code className="font-mono font-semibold text-zinc-100 shrink-0">{item.cmd}</code>
                  {item.template && (
                    <span className="px-1.5 py-0.2 rounded bg-white/[0.06] border border-white/[0.1] text-[9px] text-zinc-300 shrink-0">
                      {L("шаблон", "template")}
                    </span>
                  )}
                  {(item.varCount ?? 0) > 0 && (
                    <span className="px-1 py-0.2 rounded bg-white/[0.07] text-[9px] font-mono text-zinc-200 shrink-0">
                      {`{{${item.varCount}}}`}
                    </span>
                  )}
                </div>
                <span className="text-[11px] text-zinc-400 truncate">{item.desc}</span>
              </button>
            )
          })}
          {onOpenTemplatesModal && (
            <button
              type="button"
              onClick={() => {
                onPromptChange("")
                onOpenTemplatesModal()
              }}
              className="w-full flex items-center justify-between gap-2 px-2.5 py-1.5 mt-1 border-t border-white/[0.07] text-[11px] text-zinc-200 hover:text-white hover:bg-white/[0.05] rounded-b-lg cursor-pointer transition"
            >
              <span className="inline-flex items-center gap-1.5">
                <BookMarked className="w-3 h-3" />
                {L("Библиотека шаблонов и slash-команд…", "Manage prompt & slash templates…")}
              </span>
              <span className="text-[10px] text-zinc-500 font-mono">{promptTemplates.length}</span>
            </button>
          )}
        </div>
      )}

      <div
        className={`lg-composer-shell pointer-events-auto relative rounded-xl border bg-[#12131f]/95 shadow-2xl shadow-black/75 transition-colors p-2 sm:p-3 ${
          resizingHeight
            ? "border-violet-400/70"
            : "border-white/[0.12] focus-within:border-violet-500/55"
        }`}
      >
        {/* Top-edge vertical resize handle */}
        <div
          role="separator"
          aria-orientation="horizontal"
          onPointerDown={handleResizePointerDown}
          onPointerMove={handleResizePointerMove}
          onPointerUp={handleResizePointerUp}
          onPointerCancel={handleResizePointerUp}
          onDoubleClick={() => {
            setTextareaHeight(84)
            localStorage.setItem("lg:composerHeight", "84")
          }}
          title={L(
            "Потяните вверх/вниз для изменения высоты поля ввода (двойной клик — сброс)",
            "Drag up/down to resize input height (double-click to reset)"
          )}
          className="group/resize absolute -top-2 left-3 right-3 h-4 cursor-ns-resize touch-none flex items-center justify-center z-20"
        >
          <span
            className={`h-[3px] rounded-full transition-all ${
              resizingHeight
                ? "w-16 bg-violet-400"
                : "w-10 bg-white/15 group-hover/resize:w-14 group-hover/resize:bg-violet-400/80"
            }`}
          />
        </div>
        <input
          ref={fileInputRef}
          type="file"
          multiple
          className="hidden"
          onChange={(e) => {
            if (e.target.files && e.target.files.length > 0) {
              onAddFiles(e.target.files)
            }
            e.target.value = ""
          }}
        />

        {pendingAttachments.length > 0 && (
          <div className="flex flex-wrap items-center gap-2 pb-2.5 mb-2 border-b border-white/[0.06]">
            {pendingAttachments.map((att) =>
              att.kind === "image" && att.dataUrl ? (
                <div
                  key={att.id}
                  className="relative group/att w-14 h-14 rounded-xl overflow-hidden border border-white/[0.14] bg-[#090a12] shrink-0"
                  title={`${att.name} (${formatAttachmentSize(att.size)})`}
                >
                  <img
                    src={att.dataUrl}
                    alt={att.name}
                    onClick={() => onOpenLightbox({ src: att.dataUrl!, name: att.name })}
                    className="w-full h-full object-cover cursor-zoom-in"
                  />
                  <button
                    type="button"
                    onClick={() => onRemoveAttachment(att.id)}
                    className="absolute top-0.5 right-0.5 w-4 h-4 rounded-full bg-black/80 hover:bg-rose-600 text-white flex items-center justify-center cursor-pointer transition"
                    title={L("Убрать", "Remove")}
                  >
                    <X className="w-2.5 h-2.5" />
                  </button>
                </div>
              ) : (
                <div
                  key={att.id}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-white/[0.12] bg-[#0b0c14] pl-2.5 pr-1.5 py-1.5 text-xs text-zinc-200 max-w-[220px]"
                  title={`${att.name} (${formatAttachmentSize(att.size)})`}
                >
                  {att.kind === "text" ? (
                    <FileText className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
                  ) : att.mimeType.startsWith("image/") ? (
                    <ImageIcon className="w-3.5 h-3.5 text-violet-400 shrink-0" />
                  ) : (
                    <File className="w-3.5 h-3.5 text-violet-300 shrink-0" />
                  )}
                  <span className="truncate font-mono text-[11px]">{att.name}</span>
                  <span className="text-[10px] text-zinc-500 shrink-0">
                    {formatAttachmentSize(att.size)}
                  </span>
                  <button
                    type="button"
                    onClick={() => onRemoveAttachment(att.id)}
                    className="p-0.5 rounded-md text-zinc-500 hover:text-rose-400 hover:bg-white/[0.06] cursor-pointer shrink-0"
                    title={L("Убрать", "Remove")}
                  >
                    <X className="w-3 h-3" />
                  </button>
                </div>
              )
            )}
          </div>
        )}

        {activeTemplateFill && (
          <div className="mb-2 p-2.5 rounded-xl border border-violet-500/35 bg-violet-500/[0.08] space-y-2 lg-fade-in">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 min-w-0">
                <BookMarked className="w-3.5 h-3.5 text-violet-300 shrink-0" />
                <code className="text-[11px] font-mono font-semibold text-violet-200 shrink-0">
                  /{activeTemplateFill.template.slug}
                </code>
                <span className="text-[11px] text-zinc-300 truncate">
                  {activeTemplateFill.template.title}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setActiveTemplateFill(null)}
                className="p-0.5 rounded text-zinc-400 hover:text-white cursor-pointer shrink-0"
                title={L("Отмена", "Cancel")}
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
              {activeTemplateFill.vars.map((v, idx) => (
                <label key={v.name} className="flex flex-col gap-0.5">
                  <span className="text-[10px] font-mono text-violet-200/80 px-0.5">
                    {`{{${v.name}}}`}
                  </span>
                  <input
                    autoFocus={idx === 0}
                    value={activeTemplateFill.values[v.name] ?? ""}
                    onChange={(e) =>
                      setActiveTemplateFill((prev) =>
                        prev
                          ? { ...prev, values: { ...prev.values, [v.name]: e.target.value } }
                          : prev
                      )
                    }
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && !e.shiftKey) {
                        e.preventDefault()
                        commitActiveTemplateFill()
                      } else if (e.key === "Escape") {
                        e.preventDefault()
                        setActiveTemplateFill(null)
                      }
                    }}
                    placeholder={v.defaultValue || v.name}
                    className="rounded-lg bg-[#090a12] border border-white/[0.12] focus:border-violet-400/70 px-2 py-1 text-xs text-zinc-100 placeholder:text-zinc-500 focus:outline-none"
                  />
                </label>
              ))}
            </div>
            <div className="flex items-center justify-end gap-1.5">
              <button
                type="button"
                onClick={() => setActiveTemplateFill(null)}
                className="px-2.5 py-1 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] text-[11px] text-zinc-300 cursor-pointer transition"
              >
                {L("Отмена", "Cancel")}
              </button>
              <button
                type="button"
                onClick={commitActiveTemplateFill}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-violet-600 hover:bg-violet-500 text-[11px] font-semibold text-white cursor-pointer transition"
              >
                <CornerDownLeft className="w-3 h-3" />
                {L("Вставить шаблон", "Insert template")}
              </button>
            </div>
          </div>
        )}

        <textarea
          ref={textareaRef}
          style={{ height: textareaHeight }}
          value={prompt}
          onContextMenu={(e) => openTextEditingMenu(e, e.currentTarget)}
          onPaste={(e) => {
            const items = Array.from(e.clipboardData?.items || [])
            const files: File[] = []
            for (const item of items) {
              if (item.kind === "file") {
                const f = item.getAsFile()
                if (f) files.push(f)
              }
            }
            if (files.length > 0) {
              e.preventDefault()
              onAddFiles(files)
            }
          }}
          onChange={(e) => {
            onPromptChange(e.target.value)
            setSlashIdx(0)
            onHistoryCursorChange(-1)
          }}
          onKeyDown={(e) => {
            if (slashMatches.length > 0) {
              if (e.key === "ArrowDown") {
                e.preventDefault()
                setSlashIdx((i) => (i + 1) % slashMatches.length)
                return
              }
              if (e.key === "ArrowUp") {
                e.preventDefault()
                setSlashIdx((i) => (i - 1 + slashMatches.length) % slashMatches.length)
                return
              }
              if (e.key === "Tab" || (e.key === "Enter" && !e.shiftKey)) {
                e.preventDefault()
                const chosen = slashMatches[Math.min(slashIdx, slashMatches.length - 1)]
                if (chosen) {
                  executeSlashMatch(chosen)
                }
                return
              }
              if (e.key === "Escape") {
                e.preventDefault()
                onPromptChange("")
                return
              }
            }
            if (
              e.key === "ArrowUp" &&
              !e.shiftKey &&
              userPromptHistory.length > 0 &&
              (prompt === "" || historyCursor >= 0) &&
              (e.currentTarget.selectionStart ?? 0) === 0
            ) {
              e.preventDefault()
              const nextCursor =
                historyCursor < 0 ? userPromptHistory.length - 1 : Math.max(0, historyCursor - 1)
              onHistoryCursorChange(nextCursor)
              onPromptChange(userPromptHistory[nextCursor])
              return
            }
            if (e.key === "ArrowDown" && !e.shiftKey && historyCursor >= 0) {
              e.preventDefault()
              if (historyCursor + 1 >= userPromptHistory.length) {
                onHistoryCursorChange(-1)
                onPromptChange("")
              } else {
                const nextCursor = historyCursor + 1
                onHistoryCursorChange(nextCursor)
                onPromptChange(userPromptHistory[nextCursor])
              }
              return
            }
            if (
              (sendOnEnter
                ? e.key === "Enter" && !e.shiftKey && !e.metaKey && !e.ctrlKey && !e.altKey
                : e.key === "Enter" && (e.metaKey || e.ctrlKey)) &&
              !e.nativeEvent.isComposing
            ) {
              e.preventDefault()
              onSend()
            }
          }}
          placeholder={
            willQueue
              ? L("Добавить в очередь...", "Add to queue...")
              : sendOnEnter
                ? L(
                    "Задача агенту... (/ команды, Enter — отправить)",
                    "Message the agent... (/ commands, Enter to send)"
                  )
                : L(
                    "Задача агенту... (/ команды, ⌘/Ctrl+Enter — отправить)",
                    "Message the agent... (/ commands, ⌘/Ctrl+Enter to send)"
                  )
          }
          className={`w-full resize-none overflow-y-auto bg-transparent text-sm text-zinc-100 placeholder:text-zinc-500 focus:outline-none leading-relaxed ${
            !prompt.trim() ? "max-sm:!h-[38px]" : "max-sm:max-h-[140px]"
          }`}
        />

        <div className="relative flex flex-wrap items-center gap-1 sm:gap-1.5 pt-1.5 sm:pt-2.5 border-t border-white/[0.06] mt-1 sm:mt-2 min-w-0">
          <div className="flex flex-wrap items-center gap-1 sm:gap-1.5 min-w-0 flex-1">
            {/* Model & Orchestrator Picker */}
            <div className="relative sm:static min-w-0 shrink">
              <button
                type="button"
                onClick={() => togglePicker("model")}
                className="inline-flex items-center gap-1 sm:gap-1.5 max-w-full px-2 sm:px-2.5 py-1 sm:py-1.5 rounded-xl bg-[#1a1c2c] hover:bg-[#22253a] border border-white/[0.1] text-xs font-medium text-zinc-100 cursor-pointer"
                title={
                  models.length === 0
                    ? L("Нет подключённых моделей", "No connected models")
                    : `${
                        activeModelObj?.isOrchestrator || activeModelObj?.isProfile
                          ? L("Оркестратор", "Orchestrator")
                          : L("Модель", "Model")
                      }: ${activeModelObj?.displayName || selectedModel}`
                }
              >
                {activeModelObj?.isOrchestrator || activeModelObj?.isProfile ? (
                  <Workflow className="w-3.5 h-3.5 text-violet-400 shrink-0" />
                ) : (
                  <Sparkles className="w-3.5 h-3.5 text-violet-400 shrink-0" />
                )}
                <span className="max-w-[130px] sm:max-w-[165px] truncate">
                  {models.length === 0
                    ? L("Нет моделей", "No models")
                    : activeModelObj?.isOrchestrator || activeModelObj?.isProfile
                      ? activeModelObj.displayName
                      : selectedModel === "auto"
                        ? "auto"
                        : activeModelObj?.displayName || selectedModel}
                </span>
                <ChevronDown className="w-3 h-3 text-zinc-400 shrink-0" />
              </button>

              {openPicker === "model" && (
                <div className="fixed inset-x-3 bottom-[7.2rem] sm:inset-x-auto sm:absolute sm:left-0 sm:bottom-full sm:mb-2 z-50 w-auto sm:w-[min(420px,100%)] sm:max-w-full max-h-[60dvh] sm:max-h-[440px] rounded-2xl border border-white/[0.14] bg-[#12131f] shadow-2xl shadow-black/80 flex flex-col overflow-hidden lg-pop-in">
                  <div className="p-2 border-b border-white/[0.07]">
                    <div className="flex items-center gap-2 rounded-xl border border-white/[0.09] bg-black/40 focus-within:border-white/[0.22] px-2.5 py-1.5 transition-colors">
                      <Search className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
                      <input
                        autoFocus
                        value={modelSearch}
                        onChange={(e) => setModelSearch(e.target.value)}
                        placeholder={L("Поиск модели...", "Search models...")}
                        className="flex-1 min-w-0 bg-transparent border-0 text-xs text-zinc-100 placeholder:text-zinc-500 focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => onOpenPickerChange(null)}
                        className="text-zinc-500 hover:text-zinc-200 cursor-pointer shrink-0"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                  <div className="overflow-y-auto p-1.5 space-y-1">
                    {selectedHarness === "claude-code" &&
                      filteredModels.some(
                        (m) =>
                          m.providers.length > 0 &&
                          m.providers.every((p) => p === "antigravity")
                      ) && (
                        <div className="mx-1 mb-1 px-2.5 py-1.5 rounded-xl border border-amber-500/25 bg-amber-500/[0.07] text-[10px] text-amber-200/90 leading-snug">
                          {L(
                            "Для Claude Code используйте Авто или модели не из Antigravity (Copilot, OpenAI, Anthropic, Local). Серверы Google Antigravity блокируют CLI Claude Code.",
                            "For Claude Code, use Auto or non-Antigravity models (Copilot, OpenAI, Anthropic, Local). Google Antigravity servers block the Claude Code CLI."
                          )}
                        </div>
                      )}
                    {filteredModels.length === 0 ? (
                      <div className="p-4 text-center space-y-2.5">
                        <div className="text-xs text-zinc-400">
                          {models.length === 0
                            ? L("Нет доступных моделей", "No models available")
                            : L("Ничего не найдено", "Nothing found")}
                        </div>
                        {models.length === 0 && onGoToAccounts && (
                          <button
                            type="button"
                            onClick={() => {
                              onOpenPickerChange(null)
                              onGoToAccounts()
                            }}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-violet-600 hover:bg-violet-500 text-xs font-semibold text-white cursor-pointer"
                          >
                            {L("Подключить аккаунт →", "Connect account →")}
                          </button>
                        )}
                      </div>
                    ) : (
                      filteredModels.map((m) => {
                        const isOrch = Boolean(m.isOrchestrator || m.isProfile)
                        const isAntigravityOnlyForClaude =
                          selectedHarness === "claude-code" &&
                          m.providers.length > 0 &&
                          m.providers.every((p) => p === "antigravity")
                        return (
                          <button
                            key={m.id}
                            type="button"
                            onClick={() => {
                              onSelectModel(m)
                              onOpenPickerChange(null)
                            }}
                            title={
                              isAntigravityOnlyForClaude
                                ? L(
                                    "Серверы Google Antigravity отклоняют запросы от Claude Code CLI — используйте оболочку Vanilla",
                                    "Google Antigravity servers reject requests from Claude Code CLI — use the Vanilla harness"
                                  )
                                : undefined
                            }
                            className={`w-full text-left px-3 py-2 rounded-xl transition cursor-pointer ${
                              selectedModel === m.id
                                ? "bg-violet-600/20 border border-violet-500/40"
                                : isAntigravityOnlyForClaude
                                  ? "opacity-60 hover:opacity-90 hover:bg-white/[0.04] border border-transparent"
                                  : "hover:bg-white/[0.05] border border-transparent"
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <div className="flex items-center gap-1.5 min-w-0">
                                {isOrch && (
                                  <Workflow className="w-3.5 h-3.5 text-violet-400 shrink-0" />
                                )}
                                <span className="text-xs font-semibold text-zinc-100 truncate">
                                  {m.displayName}
                                </span>
                                {isAntigravityOnlyForClaude && (
                                  <span className="text-[9px] px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-300 border border-amber-500/30 shrink-0">
                                    {L("Только Vanilla", "Vanilla only")}
                                  </span>
                                )}
                                {isOrch && (
                                  <span className="text-[9px] px-1.5 py-0.5 rounded bg-violet-500/20 text-violet-200 border border-violet-500/35 shrink-0">
                                    {L("Оркестратор", "Orchestrator")}
                                  </span>
                                )}
                              </div>
                              <span className="text-[10px] font-mono text-zinc-400 shrink-0">
                                {m.accountsReady}/{m.accountsTotal} {L("акк", "acc")}
                              </span>
                            </div>
                            {m.orchestratorRoles && m.orchestratorRoles.length > 0 ? (
                              <div className="flex flex-wrap items-center gap-1 mt-1 text-[10px] font-mono text-zinc-400">
                                {m.orchestratorRoles.map((r, rIdx) => (
                                  <span key={`${r.role}-${rIdx}`} className="inline-flex items-center gap-1">
                                    {rIdx > 0 && <span className="text-zinc-600">→</span>}
                                    <span className="px-1.5 py-0.5 rounded bg-white/[0.04] border border-white/[0.07] text-zinc-300">
                                      <span className="text-violet-300">{r.label}:</span> {r.model}
                                    </span>
                                  </span>
                                ))}
                              </div>
                            ) : (
                              m.profileModels &&
                              m.profileModels.length > 0 && (
                                <div className="text-[10px] font-mono text-zinc-400 truncate mt-0.5">
                                  {m.profileModels.join(" → ")}
                                </div>
                              )
                            )}
                            <div className="flex items-center justify-between gap-2 mt-1.5">
                              <div className="flex flex-wrap items-center gap-1">
                                {m.providers.slice(0, 4).map((p) => (
                                  <ProviderBadge key={p} provider={p} />
                                ))}
                                {m.availableEfforts && m.availableEfforts.length > 0 ? (
                                  <span className="text-[10px] px-1.5 py-0.5 rounded bg-violet-500/15 text-violet-300 font-mono">
                                    ⚡ {m.availableEfforts.map((e) => effortMeta[e]?.short || e).join("/")}
                                  </span>
                                ) : (
                                  m.supportsThinking && (
                                    <span className="text-[10px] px-1.5 py-0.5 rounded bg-violet-500/15 text-violet-300">
                                      Think
                                    </span>
                                  )
                                )}
                                {m.contextWindow > 0 && (
                                  <span
                                    className="text-[10px] px-1.5 py-0.5 rounded bg-white/[0.05] text-zinc-400 font-mono"
                                    title={`${L("Максимальный контекст:", "Max context:")} ${m.contextWindow.toLocaleString(locale)} ${L("токенов", "tokens")}`}
                                  >
                                    {formatTokenCount(m.contextWindow)} ctx
                                  </span>
                                )}
                              </div>
                              <div className="w-16">
                                <QuotaBar pct={m.avgQuotaPct} compact />
                              </div>
                            </div>
                          </button>
                        )
                      })
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* Effort Picker */}
            {activeEfforts.length > 0 && currentEffort && (
              <div className="relative sm:static shrink-0">
                <button
                  type="button"
                  onClick={() => togglePicker("effort")}
                  className="inline-flex items-center gap-1 px-2 py-1 sm:py-1.5 rounded-xl bg-violet-500/15 hover:bg-violet-500/25 border border-violet-500/35 text-xs font-medium text-violet-200 cursor-pointer whitespace-nowrap"
                  title={`${L("Уровень размышлений (Effort):", "Reasoning effort:")} ${effortMeta[currentEffort].label}`}
                >
                  <Zap className="w-3 h-3 text-violet-300 shrink-0" />
                  <span>{effortMeta[currentEffort].short}</span>
                  {activeEfforts.length > 1 && <ChevronDown className="w-3 h-3 opacity-60 shrink-0" />}
                </button>

                {openPicker === "effort" && (
                  <div className="fixed inset-x-3 bottom-[7.2rem] sm:inset-x-auto sm:absolute sm:left-0 sm:bottom-full sm:mb-2 z-50 w-auto sm:w-[min(240px,100%)] sm:max-w-full max-h-[60dvh] overflow-y-auto rounded-2xl border border-white/[0.14] bg-[#12131f] shadow-2xl shadow-black/80 p-1.5 space-y-1 lg-pop-in">
                    <div className="px-2.5 py-1 text-[10px] font-medium text-zinc-400 border-b border-white/[0.07]">
                      {L("Уровень размышлений (Effort)", "Reasoning effort")}
                    </div>
                    {activeEfforts.map((eff) => (
                      <button
                        key={eff}
                        type="button"
                        onClick={() => {
                          onSelectEffort(eff)
                          onOpenPickerChange(null)
                        }}
                        className={`w-full text-left px-2.5 py-2 rounded-xl transition cursor-pointer ${
                          currentEffort === eff
                            ? "bg-violet-600/25 border border-violet-500/40 text-white"
                            : "hover:bg-white/[0.05] border border-transparent text-zinc-300"
                        }`}
                      >
                        <div className="flex items-center justify-between">
                          <span className="text-xs font-semibold">{effortMeta[eff].label}</span>
                          {currentEffort === eff && <Check className="w-3.5 h-3.5 text-violet-300" />}
                        </div>
                        <div className="text-[10px] text-zinc-400 mt-0.5 leading-snug">
                          {effortMeta[eff].desc}
                        </div>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* Agent Harness Picker (Vanilla base + installed external harnesses when allowed) */}
            {onSelectHarness && (() => {
              const selectableHarnesses = harnesses.filter((h) => {
                if (h.builtin) return true
                if (!allowExternalHarnesses) return false
                return h.installed || (h.pcAvailable && effectivePcOnline && canUsePcBridge)
              })
              const activeHarnessObj =
                harnesses.find((h) => h.id === selectedHarness) ||
                ({
                  id: "vanilla",
                  name: "Vanilla (Lessgravity)",
                  shortName: "Vanilla",
                  description: L("Встроенный движок Lessgravity по умолчанию", "Default built-in Lessgravity engine"),
                  iconUrl: null,
                  builtin: true,
                  installed: true,
                  plugins: [],
                } as unknown as HarnessRecord)
              const isExternal = selectedHarness !== "vanilla"
              return (
                <div className="relative sm:static shrink-0">
                  <button
                    type="button"
                    onClick={() => togglePicker("harness")}
                    className={`inline-flex items-center gap-1 sm:gap-1.5 px-2 sm:px-2.5 py-1 sm:py-1.5 rounded-xl border text-xs font-medium transition cursor-pointer whitespace-nowrap ${
                      isExternal
                        ? "bg-emerald-500/15 hover:bg-emerald-500/25 border-emerald-500/35 text-emerald-200"
                        : "bg-white/[0.05] hover:bg-white/[0.09] border-white/[0.1] text-zinc-200"
                    }`}
                    title={`${L("Агентная оболочка (Harness):", "Agent harness:")} ${activeHarnessObj.name}`}
                  >
                    {activeHarnessObj.iconUrl ? (
                      <img
                        src={activeHarnessObj.iconUrl}
                        alt=""
                        className="w-3.5 h-3.5 rounded-sm object-cover shrink-0"
                        onError={(e) => {
                          ;(e.currentTarget as HTMLImageElement).style.display = "none"
                        }}
                      />
                    ) : (
                      <Layers
                        className={`w-3.5 h-3.5 shrink-0 ${isExternal ? "text-emerald-300" : "text-indigo-300"}`}
                      />
                    )}
                    <span>{activeHarnessObj.shortName || "Vanilla"}</span>
                    {isExternal && selectedHarnessTarget === "pc" && (
                      <span className="px-1 py-0.2 rounded bg-cyan-500/20 text-cyan-200 text-[9px] font-semibold">
                        {L("ПК", "PC")}
                      </span>
                    )}
                    <ChevronDown className="w-3 h-3 opacity-60 shrink-0" />
                  </button>

                  {openPicker === "harness" && (
                    <div className="fixed inset-x-3 bottom-[7.2rem] sm:inset-x-auto sm:absolute sm:left-0 sm:bottom-full sm:mb-2 z-50 w-auto sm:w-[min(288px,100%)] sm:max-w-full max-h-[62dvh] overflow-y-auto rounded-2xl border border-white/[0.14] bg-[#12131f] shadow-2xl shadow-black/80 p-1.5 space-y-1 lg-pop-in">
                      <div className="px-2.5 py-1 text-[10px] font-medium text-zinc-400 border-b border-white/[0.07] flex items-center justify-between">
                        <span>{L("Агентная оболочка (Harness)", "Agent harness")}</span>
                        <span className="text-[9px] text-zinc-500">
                          {selectableHarnesses.length || 1} {L("доступно", "available")}
                        </span>
                      </div>

                      <div className="max-h-64 overflow-y-auto space-y-1">
                        {(selectableHarnesses.length > 0 ? selectableHarnesses : [activeHarnessObj]).map((h) => {
                          const isSelected = selectedHarness === h.id
                          return (
                            <button
                              key={h.id}
                              type="button"
                              onClick={() => {
                                let targetOverride: HarnessExecutionTarget | undefined
                                if (h.id !== "vanilla") {
                                  if (!h.installed && h.pcAvailable) {
                                    targetOverride = "pc"
                                  } else if (h.installed && !h.pcAvailable) {
                                    targetOverride = "sandbox"
                                  } else if (h.installed && h.pcAvailable) {
                                    if (h.settings?.defaultTarget === "pc" && effectivePcOnline) {
                                      targetOverride = "pc"
                                    } else if (h.settings?.defaultTarget === "engine") {
                                      targetOverride = "sandbox"
                                    }
                                  }
                                }
                                onSelectHarness(h.id, targetOverride)
                                if (h.id === "vanilla") {
                                  onOpenPickerChange(null)
                                }
                              }}
                              className={`w-full text-left px-2.5 py-2 rounded-xl transition cursor-pointer ${
                                isSelected
                                  ? "bg-indigo-600/25 border border-indigo-500/40 text-white"
                                  : "hover:bg-white/[0.05] border border-transparent text-zinc-300"
                              }`}
                            >
                              <div className="flex items-center justify-between gap-2">
                                <div className="flex items-center gap-2 min-w-0">
                                  {h.iconUrl ? (
                                    <img
                                      src={h.iconUrl}
                                      alt=""
                                      className="w-4 h-4 rounded object-cover shrink-0 bg-white/5"
                                    />
                                  ) : (
                                    <Layers className="w-4 h-4 text-indigo-300 shrink-0" />
                                  )}
                                  <span className="text-xs font-semibold truncate">{h.shortName || h.name}</span>
                                  {h.builtin && (
                                    <span className="px-1.5 py-0.5 rounded bg-indigo-500/20 text-indigo-200 text-[9px] font-medium">
                                      {L("Базовый", "Built-in")}
                                    </span>
                                  )}
                                  {!h.builtin && h.installedVersion && (
                                    <span className="text-[9px] font-mono text-zinc-400">
                                      v{h.installedVersion}
                                    </span>
                                  )}
                                </div>
                                {isSelected && <Check className="w-3.5 h-3.5 text-indigo-300 shrink-0" />}
                              </div>
                              <div className="text-[10px] text-zinc-400 mt-0.5 leading-snug line-clamp-2">
                                {h.builtin
                                  ? L(
                                      "Нативный движок Lessgravity: инструменты, контекст, сабагенты и плагины",
                                      "Native Lessgravity engine: tools, context, subagents, and plugins"
                                    )
                                  : h.description}
                              </div>
                              {!h.builtin && (
                                <div className="flex items-center gap-1.5 mt-1">
                                  {h.installed && (
                                    <span className="px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300 text-[9px]">
                                      Engine
                                    </span>
                                  )}
                                  {h.pcAvailable && (
                                    <span className="px-1.5 py-0.5 rounded bg-cyan-500/15 text-cyan-300 text-[9px]">
                                      {L("ПК Bridge", "PC Bridge")}
                                    </span>
                                  )}
                                  {h.plugins && h.plugins.length > 0 && (
                                    <span className="text-[9px] text-zinc-500">
                                      {h.plugins.filter((p) => p.enabled).length} {L("плаг.", "plugins")}
                                    </span>
                                  )}
                                </div>
                              )}
                            </button>
                          )
                        })}
                      </div>

                      {isExternal && (
                        <div className="pt-1.5 mt-1 border-t border-white/[0.08] px-1">
                          <div className="text-[10px] text-zinc-400 mb-1 px-1">
                            {L("Где запускать", "Where to run")} {activeHarnessObj.shortName}:
                          </div>
                              <div className="grid grid-cols-2 gap-1">
                                <button
                                  type="button"
                                  disabled={!activeHarnessObj.installed}
                                  onClick={() => {
                                    onSelectHarness(selectedHarness, "sandbox")
                                    onOpenPickerChange(null)
                                  }}
                                  title={
                                    activeHarnessObj.installed
                                      ? effectivePcOnline && canUsePcBridge
                                        ? L(
                                            "Запуск в песочнице Engine (доступ к ПК работает через PC Bridge MCP — установка на ПК не нужна)",
                                            "Run in Engine sandbox (PC access works via PC Bridge MCP — no local install required)"
                                          )
                                        : L("Запуск в изолированной песочнице Engine", "Run in isolated Engine sandbox")
                                      : L("Сначала установите харнесс на сервере Engine", "Install the harness on the Engine server first")
                                  }
                                  className={`flex items-center justify-center gap-1.5 px-2 py-1.5 rounded-lg text-[11px] font-medium transition cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                                    selectedHarnessTarget === "sandbox"
                                      ? "bg-emerald-500/20 text-emerald-200 border border-emerald-500/40"
                                      : "bg-white/[0.04] text-zinc-400 border border-white/[0.06] hover:text-zinc-200"
                                  }`}
                                >
                                  <Box className="w-3 h-3" />
                                  {L("Песочница", "Sandbox")}
                                </button>
                                {canUsePcBridge && (
                                  <button
                                    type="button"
                                    disabled={!effectivePcOnline || !activeHarnessObj.pcAvailable}
                                    onClick={() => {
                                      onSelectHarness(selectedHarness, "pc")
                                      onOpenPickerChange(null)
                                    }}
                                    title={
                                      !effectivePcOnline
                                        ? L("Подключите PC Bridge (Desktop)", "Connect PC Bridge (Desktop)")
                                        : !activeHarnessObj.pcAvailable
                                          ? L(
                                              `${activeHarnessObj.shortName} не установлен на ПК — выберите «Песочница», доступ к ПК будет через PC Bridge MCP`,
                                              `${activeHarnessObj.shortName} is not installed on your PC — select "Sandbox"; PC access works via PC Bridge MCP`
                                            )
                                          : L(
                                              "Запустить напрямую на вашем ПК через PC Bridge",
                                              "Run directly on your PC via PC Bridge"
                                            )
                                    }
                                    className={`flex items-center justify-center gap-1.5 px-2 py-1.5 rounded-lg text-[11px] font-medium transition cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                                      selectedHarnessTarget === "pc"
                                        ? "bg-cyan-500/20 text-cyan-200 border border-cyan-500/40"
                                        : "bg-white/[0.04] text-zinc-400 border border-white/[0.06] hover:text-zinc-200"
                                    }`}
                                  >
                                    <Monitor className="w-3 h-3" />
                                    {L("На ПК", "On PC")}
                                  </button>
                                )}
                              </div>
                              {selectedHarnessTarget === "sandbox" && effectivePcOnline && canUsePcBridge && (
                                <div className="text-[10px] text-zinc-500 mt-1 px-1 leading-snug">
                                  {L(
                                    "Доступ к файлам и командам ПК активен через PC Bridge MCP",
                                    "PC file and command access active via PC Bridge MCP"
                                  )}
                                </div>
                              )}
                            </div>
                          )}

                          {allowExternalHarnesses && onOpenPluginsTab && (
                        <button
                          type="button"
                          onClick={() => {
                            onOpenPickerChange(null)
                            onOpenPluginsTab()
                          }}
                          className="w-full flex items-center justify-center gap-1.5 px-2.5 py-1.5 mt-1 rounded-xl border-t border-white/[0.07] bg-white/[0.03] hover:bg-white/[0.07] text-[11px] font-medium text-indigo-300 transition cursor-pointer"
                        >
                          <Plus className="w-3 h-3" />
                          {L("Установить / настроить харнессы →", "Install / configure harnesses →")}
                        </button>
                      )}
                    </div>
                  )}
                </div>
              )
            })()}

            {/* Permission Level Picker */}
            <div className="relative sm:static min-w-0 shrink">
              <button
                type="button"
                onClick={() => togglePicker("perm")}
                className={`inline-flex items-center gap-1 sm:gap-1.5 max-w-[148px] sm:max-w-full px-2 sm:px-2.5 py-1 sm:py-1.5 rounded-xl border text-xs font-medium transition cursor-pointer whitespace-nowrap ${
                  permissionMode === "full_access"
                    ? "bg-rose-500/15 border-rose-500/35 text-rose-200 hover:bg-rose-500/25"
                    : permissionMode === "ask_smart"
                      ? "bg-amber-500/15 border-amber-500/35 text-amber-200 hover:bg-amber-500/25"
                      : "bg-cyan-500/12 border-cyan-500/30 text-cyan-200 hover:bg-cyan-500/20"
                }`}
                title={`${L("Уровень разрешений агента · ПК Bridge:", "Agent permissions · PC Bridge:")} ${
                  effectivePcOnline ? L("подключён", "online") : L("офлайн", "offline")
                }`}
              >
                {permissionMode === "full_access" ? (
                  <ShieldAlert className="w-3.5 h-3.5 shrink-0 text-rose-300" />
                ) : permissionMode === "ask_smart" ? (
                  <Shield className="w-3.5 h-3.5 shrink-0 text-amber-300" />
                ) : (
                  <ShieldCheck className="w-3.5 h-3.5 shrink-0 text-cyan-300" />
                )}
                <span className="truncate">
                  {permissionMode === "ask_always"
                    ? L("Спрашивать всегда", "Always ask")
                    : permissionMode === "ask_smart"
                      ? L("Спрашивать", "Ask smart")
                      : L("Полный доступ", "Full access")}
                </span>
                <span
                  className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                    effectivePcOnline ? "bg-emerald-400" : "bg-zinc-500"
                  }`}
                />
                <ChevronDown className="w-3 h-3 opacity-60 shrink-0" />
              </button>

              {openPicker === "perm" && (
                <div className="fixed inset-x-3 bottom-[7.2rem] sm:inset-x-auto sm:absolute sm:right-0 sm:bottom-full sm:mb-2 z-50 w-auto sm:w-[min(288px,100%)] sm:max-w-full max-h-[60dvh] overflow-y-auto rounded-2xl border border-white/[0.14] bg-[#12131f] shadow-2xl shadow-black/80 p-1.5 space-y-1 lg-pop-in">
                  <div className="px-2.5 py-1.5 flex items-center justify-between text-[10px] text-zinc-400 border-b border-white/[0.07]">
                    <span>{L("Уровень разрешений", "Permission level")}</span>
                    {canUsePcBridge && window.lessgravityDesktop ? (
                      <button
                        type="button"
                        onClick={() => onTogglePcBridge(!pcBridgeState?.enabled)}
                        className={`px-1.5 py-0.5 rounded font-mono cursor-pointer ${
                          effectivePcOnline
                            ? "bg-emerald-500/15 text-emerald-300"
                            : "bg-zinc-700/50 text-zinc-400"
                        }`}
                      >
                        {L("ПК:", "PC:")} {effectivePcOnline ? "ON" : "OFF"}
                      </button>
                    ) : canUsePcBridge && effectivePcOnline ? (
                      <span className="px-1.5 py-0.5 rounded font-mono bg-emerald-500/15 text-emerald-300">
                        {L("ПК:", "PC:")} ON
                      </span>
                    ) : null}
                  </div>

                  {(
                    [
                      [
                        "ask_always",
                        L("Спрашивать всегда", "Always ask"),
                        L("Подтверждать все действия на ПК", "Confirm every action on PC"),
                        "text-cyan-300",
                      ],
                      [
                        "ask_smart",
                        L("Спрашивать", "Ask smart"),
                        L("Чтение авто, команды с подтверждением", "Auto-read, confirm writes & commands"),
                        "text-amber-300",
                      ],
                      [
                        "full_access",
                        L("Полный доступ", "Full access"),
                        L("Без подтверждений", "No confirmations"),
                        "text-rose-300",
                      ],
                    ] as const
                  ).map(([mode, title, desc, color]) => (
                    <button
                      key={mode}
                      type="button"
                      onClick={() => {
                        onSelectPermissionMode(mode)
                        onOpenPickerChange(null)
                      }}
                      className={`w-full text-left px-2.5 py-2 rounded-xl transition cursor-pointer ${
                        permissionMode === mode
                          ? "bg-white/[0.08] border border-white/[0.14]"
                          : "hover:bg-white/[0.04] border border-transparent"
                      }`}
                    >
                      <div className="flex items-center justify-between">
                        <span className={`text-xs font-semibold ${color}`}>{title}</span>
                        {permissionMode === mode && <Check className="w-3.5 h-3.5 text-white" />}
                      </div>
                      <div className="text-[10px] text-zinc-400 mt-0.5 leading-snug">{desc}</div>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Right Cluster: Context Meter ALWAYS flush next to Enhance / Attach / Send */}
          <div className="flex items-center gap-1 sm:gap-1.5 ml-auto shrink-0">
          {/* Context Window Meter + manual compaction (auto-compaction kicks in at the threshold) */}
          {context && (
            <div className="relative sm:static shrink-0">
              <button
                type="button"
                onClick={() => togglePicker("context")}
                className={`inline-flex items-center gap-1 sm:gap-1.5 px-2 py-1 sm:py-1.5 rounded-xl border text-xs font-medium transition cursor-pointer whitespace-nowrap ${
                  ctxTone === "danger"
                    ? "bg-rose-500/15 border-rose-500/35 text-rose-200 hover:bg-rose-500/25"
                    : ctxTone === "warn"
                      ? "bg-amber-500/15 border-amber-500/35 text-amber-200 hover:bg-amber-500/25"
                      : "bg-emerald-500/10 border-emerald-500/25 text-emerald-200 hover:bg-emerald-500/20"
                }`}
                title={`${L("Контекст:", "Context:")} ${formatTokenCount(context.usedTokens)} / ${formatTokenCount(
                  context.limitTokens
                )} ${L("токенов", "tokens")} · ${context.percent}%`}
              >
                {compacting ? (
                  <Loader2 className="w-3.5 h-3.5 shrink-0 animate-spin" />
                ) : (
                  <Gauge className="w-3.5 h-3.5 shrink-0" />
                )}
                <span className="tabular-nums">{Math.round(context.percent)}%</span>
              </button>

              {openPicker === "context" && (
                <div className="fixed inset-x-3 bottom-[7.2rem] sm:inset-x-auto sm:absolute sm:right-0 sm:bottom-full sm:mb-2 z-50 w-auto sm:w-[min(320px,100%)] sm:max-w-full max-h-[62dvh] overflow-y-auto rounded-2xl border border-white/[0.14] bg-[#12131f] shadow-2xl shadow-black/80 p-3 space-y-2.5 lg-pop-in">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-zinc-100">{L("Контекст модели", "Model context")}</span>
                    <span className="text-[10px] text-zinc-400 tabular-nums">
                      {formatTokenCount(context.usedTokens)} / {formatTokenCount(context.limitTokens)} ·{" "}
                      {context.percent}%
                    </span>
                  </div>

                  <div className="space-y-1 text-[10px] text-zinc-400">
                    <div className="flex items-center justify-between">
                      <span>{L("Системный промпт", "System prompt")}</span>
                      <span className="tabular-nums text-zinc-300">{formatTokenCount(context.systemTokens)}</span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span>
                        {L(
                          `История сообщений (${context.messagesInPrompt} из ${context.messagesTotal})`,
                          `Message history (${context.messagesInPrompt} of ${context.messagesTotal})`
                        )}
                      </span>
                      <span className="tabular-nums text-zinc-300">{formatTokenCount(context.historyTokens)}</span>
                    </div>
                    {context.compactedMessages > 0 && (
                      <>
                        <div className="flex items-center justify-between">
                          <span>
                            {L(
                              `Сводка сжатой части (${context.compactedMessages} сообщ.)`,
                              `Compacted summary (${context.compactedMessages} ${context.compactedMessages === 1 ? "msg" : "msgs"})`
                            )}
                          </span>
                          <span className="tabular-nums text-zinc-300">{formatTokenCount(context.summaryTokens)}</span>
                        </div>
                        {context.compaction && (
                          <div className="pt-1 text-[10px] text-zinc-500 break-all">
                            {L("Сжато", "Compacted")}{" "}
                            {context.compaction.mode === "auto"
                              ? L("автоматически", "automatically")
                              : L("вручную", "manually")}{" "}
                            · {formatTokenCount(context.compaction.tokensBefore)} →{" "}
                            {formatTokenCount(context.compaction.tokensAfter)} {L("токенов", "tokens")}
                            <br />
                            temp/{context.compaction.summaryPath}
                          </div>
                        )}
                      </>
                    )}
                    {context.lastRequestInputTokens ? (
                      <div className="flex items-center justify-between">
                        <span>{L("Последний запрос к модели", "Last model request")}</span>
                        <span className="tabular-nums text-zinc-300">
                          {formatTokenCount(context.lastRequestInputTokens)}
                        </span>
                      </div>
                    ) : null}
                  </div>

                  <button
                    type="button"
                    disabled={Boolean(compacting) || !context.canCompact || activeSessionStatus === "running"}
                    onClick={() => {
                      onCompactContext?.()
                      onOpenPickerChange(null)
                    }}
                    className="w-full inline-flex items-center justify-center gap-1.5 px-2.5 py-2 rounded-xl bg-violet-500/20 hover:bg-violet-500/30 disabled:opacity-40 border border-violet-500/35 text-xs font-semibold text-violet-100 cursor-pointer transition"
                    title={
                      activeSessionStatus === "running"
                        ? L("Доступно после завершения", "Available once finished")
                        : context.canCompact
                          ? L("Сжать историю в сводку", "Compact history into a summary")
                          : L("Недостаточно сообщений", "Not enough messages")
                    }
                  >
                    {compacting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
                    {compacting ? L("Сжимаю...", "Compacting...") : L("Сжать контекст", "Compact context")}
                  </button>

                  <div className="text-[10px] leading-snug text-zinc-500">
                    {context.autoCompactEnabled
                      ? `${L("Авто-сжатие:", "Auto-compact:")} ${Math.round(context.autoCompactAtPct * 100)}% · temp/context`
                      : L("Авто-сжатие: выкл", "Auto-compact: off")}
                  </div>
                </div>
              )}
            </div>
          )}

          <div className="flex flex-nowrap items-center gap-1 sm:gap-1.5 shrink-0">
            {canUndoEnhance && onUndoEnhance && (
              <button
                type="button"
                onClick={onUndoEnhance}
                className="inline-flex items-center justify-center p-1 sm:p-1.5 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/35 text-amber-200 hover:text-amber-100 cursor-pointer transition"
                title={L(
                  "Отменить улучшение промпта (вернуть исходный текст)",
                  "Undo prompt enhancement (restore original text)"
                )}
              >
                <Undo2 className="w-3.5 h-3.5" />
              </button>
            )}
            {onEnhancePrompt && (
              <button
                type="button"
                disabled={Boolean(enhancing) || sending || !prompt.trim()}
                onClick={onEnhancePrompt}
                className="inline-flex items-center justify-center w-7 h-7 sm:w-8 sm:h-8 rounded-xl bg-violet-500/15 hover:bg-violet-500/25 disabled:opacity-35 border border-violet-500/35 text-violet-200 hover:text-white cursor-pointer transition shrink-0"
                title={L(
                  `Улучшить промпт моделью «${activeModelObj?.displayName || selectedModel}»`,
                  `Enhance prompt with "${activeModelObj?.displayName || selectedModel}"`
                )}
                aria-label={L("Улучшить промпт", "Enhance prompt")}
              >
                {enhancing ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-violet-300" />
                ) : (
                  <Wand2 className="w-3.5 h-3.5 text-violet-300" />
                )}
              </button>
            )}
            {onOpenTemplatesModal && (
              <button
                type="button"
                onClick={onOpenTemplatesModal}
                className="inline-flex items-center justify-center w-7 h-7 sm:w-8 sm:h-8 rounded-xl bg-[#1a1c2c] hover:bg-[#242740] border border-white/[0.1] text-zinc-300 hover:text-violet-200 cursor-pointer transition shrink-0"
                title={L("Библиотека шаблонов (/шаблоны)", "Prompt templates library (/templates)")}
                aria-label={L("Шаблоны промптов", "Prompt templates")}
              >
                <BookMarked className="w-3.5 h-3.5" />
              </button>
            )}
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center justify-center w-7 h-7 sm:w-8 sm:h-8 rounded-xl bg-[#1a1c2c] hover:bg-[#242740] border border-white/[0.1] text-zinc-300 hover:text-white cursor-pointer transition shrink-0"
              title={L("Прикрепить файлы", "Attach files")}
              aria-label={L("Прикрепить файлы", "Attach files")}
            >
              <Paperclip className="w-3.5 h-3.5" />
            </button>
            {(canStop ?? activeSessionStatus === "running") && (
              <button
                type="button"
                onClick={onStop}
                className="inline-flex items-center justify-center w-7 h-7 sm:w-8 sm:h-8 rounded-xl bg-rose-500/20 hover:bg-rose-500/30 border border-rose-500/35 text-rose-200 cursor-pointer transition shrink-0"
                title={L("Остановить", "Stop")}
                aria-label={L("Остановить", "Stop")}
              >
                <Square className="w-3.5 h-3.5 fill-current" />
              </button>
            )}
            {activeSessionStatus === "awaiting_pc_approval" && (
              <span
                className="inline-flex items-center justify-center w-7 h-7 sm:w-8 sm:h-8 rounded-xl bg-amber-500/15 text-amber-300 shrink-0"
                title={L("Ожидает вашего подтверждения доступа к ПК", "Awaiting your PC access approval")}
              >
                <AlertTriangle className="w-3.5 h-3.5" />
              </span>
            )}
            {canContinue && onContinue && activeSessionStatus !== "running" && (
              <button
                type="button"
                disabled={sending}
                onClick={onContinue}
                className="inline-flex items-center justify-center w-7 h-7 sm:w-8 sm:h-8 rounded-xl bg-emerald-600/25 hover:bg-emerald-600/40 disabled:opacity-40 border border-emerald-500/40 text-emerald-200 cursor-pointer transition shrink-0"
                title={L("Продолжить", "Continue")}
                aria-label={L("Продолжить", "Continue")}
              >
                <Play className="w-3.5 h-3.5 fill-current" />
              </button>
            )}
            {onQueueWithTrigger && (
              <div className="relative sm:static shrink-0">
                <button
                  type="button"
                  onClick={() => togglePicker("schedule")}
                  className={`relative inline-flex items-center justify-center w-7 h-7 sm:w-8 sm:h-8 rounded-xl border cursor-pointer transition shrink-0 ${
                    openPicker === "schedule"
                      ? "bg-amber-500/25 border-amber-400/50 text-amber-100"
                      : scheduledCount > 0
                        ? "bg-amber-500/15 hover:bg-amber-500/25 border-amber-500/35 text-amber-200"
                        : "bg-[#1a1c2c] hover:bg-[#242740] border-white/[0.1] text-zinc-300 hover:text-amber-200"
                  }`}
                  title={L(
                    "Отложить отправку в очередь по событию или расписанию (таймер, квота, cron, ПК онлайн)",
                    "Queue with event or schedule trigger (timer, quota reset, cron, PC online)"
                  )}
                  aria-label={L("Отложенная отправка по событию", "Schedule or event trigger")}
                >
                  <CalendarClock className="w-3.5 h-3.5" />
                  {scheduledCount > 0 && (
                    <span className="absolute -top-1 -right-1 min-w-[14px] h-[14px] px-0.5 rounded-full bg-amber-500 text-black text-[9px] font-bold font-mono flex items-center justify-center leading-none">
                      {scheduledCount}
                    </span>
                  )}
                </button>

                {openPicker === "schedule" && (
                  <div className="fixed inset-x-3 bottom-[7.2rem] sm:inset-x-auto sm:absolute sm:right-0 sm:bottom-full sm:mb-2 z-50 w-auto sm:w-[min(376px,100%)] sm:max-w-full max-h-[68dvh] overflow-y-auto rounded-2xl border border-white/[0.14] bg-[#12131f] shadow-2xl shadow-black/80 p-3 space-y-2.5 lg-pop-in">
                    <div className="flex items-center justify-between gap-2 pb-1.5 border-b border-white/[0.08]">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <CalendarClock className="w-4 h-4 text-amber-300 shrink-0" />
                        <span className="text-xs font-semibold text-white truncate">
                          {L("В очередь по событию / таймеру", "Queue on event / schedule")}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => onOpenPickerChange(null)}
                        className="p-0.5 rounded text-zinc-500 hover:text-zinc-200 cursor-pointer shrink-0"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>

                    {/* Trigger Kind Tabs */}
                    <div className="grid grid-cols-5 gap-1">
                      {(
                        [
                          { id: "delay", icon: Clock, label: L("Таймер", "Timer") },
                          { id: "quota_reset", icon: Gauge, label: L("Квота", "Quota") },
                          { id: "cron", icon: Repeat, label: "Cron" },
                          { id: "pc_online", icon: Laptop, label: L("ПК", "PC") },
                          { id: "session_idle", icon: CheckCircle2, label: L("Чат", "Chat") },
                        ] as Array<{ id: QueueTriggerKind; icon: typeof Clock; label: string }>
                      ).map((tab) => {
                        const Icon = tab.icon
                        const active = triggerKind === tab.id
                        return (
                          <button
                            key={tab.id}
                            type="button"
                            onClick={() => setTriggerKind(tab.id)}
                            className={`flex flex-col items-center justify-center gap-0.5 py-1.5 px-1 rounded-xl border text-[10px] font-medium transition cursor-pointer ${
                              active
                                ? "bg-violet-600/25 border-violet-500/45 text-white"
                                : "bg-white/[0.03] border-white/[0.07] text-zinc-400 hover:text-zinc-200 hover:bg-white/[0.06]"
                            }`}
                          >
                            <Icon className="w-3.5 h-3.5 shrink-0" />
                            <span className="truncate max-w-full">{tab.label}</span>
                          </button>
                        )
                      })}
                    </div>

                    {/* Delay / One-shot Timer */}
                    {triggerKind === "delay" && (
                      <div className="space-y-2">
                        <div className="flex flex-wrap gap-1">
                          {[
                            { label: L("+15 мин", "+15m"), ms: 15 * 60_000 },
                            { label: L("+1 час", "+1h"), ms: 60 * 60_000 },
                            { label: L("+3 часа", "+3h"), ms: 3 * 60 * 60_000 },
                            { label: L("+6 часов", "+6h"), ms: 6 * 60 * 60_000 },
                          ].map((p) => (
                            <button
                              key={p.label}
                              type="button"
                              onClick={() =>
                                setDelayLocalStr(toLocalDateTimeInputValue(new Date(Date.now() + p.ms)))
                              }
                              className="px-2 py-1 rounded-lg bg-white/[0.05] hover:bg-amber-500/20 border border-white/[0.09] hover:border-amber-500/40 text-[11px] text-zinc-200 cursor-pointer transition"
                            >
                              {p.label}
                            </button>
                          ))}
                          <button
                            type="button"
                            onClick={() => {
                              const d = new Date()
                              d.setDate(d.getDate() + 1)
                              d.setHours(9, 0, 0, 0)
                              setDelayLocalStr(toLocalDateTimeInputValue(d))
                            }}
                            className="px-2 py-1 rounded-lg bg-white/[0.05] hover:bg-amber-500/20 border border-white/[0.09] hover:border-amber-500/40 text-[11px] text-zinc-200 cursor-pointer transition"
                          >
                            {L("Завтра 09:00", "Tomorrow 09:00")}
                          </button>
                        </div>
                        <label className="block space-y-1">
                          <span className="text-[10px] text-zinc-400">
                            {L("Дата и время запуска", "Fire date & time")}
                          </span>
                          <input
                            type="datetime-local"
                            value={delayLocalStr}
                            onChange={(e) => setDelayLocalStr(e.target.value)}
                            className="w-full rounded-xl bg-[#090a12] border border-white/[0.12] px-2.5 py-1.5 text-xs text-zinc-100 focus:outline-none focus:border-amber-400/60"
                          />
                        </label>
                      </div>
                    )}

                    {/* Quota Reset Trigger */}
                    {triggerKind === "quota_reset" && (
                      <div className="space-y-2">
                        <label className="block space-y-1">
                          <span className="text-[10px] text-zinc-400">
                            {L("Аккаунт для отслеживания квоты", "Account to watch")}
                          </span>
                          <select
                            value={quotaAccountId}
                            onChange={(e) => setQuotaAccountId(e.target.value)}
                            className="w-full rounded-xl bg-[#090a12] border border-white/[0.12] px-2.5 py-1.5 text-xs text-zinc-100 focus:outline-none focus:border-emerald-400/60"
                          >
                            <option value="">
                              {L("Любой активный аккаунт (при обновлении квоты)", "Any active account (on quota recovery)")}
                            </option>
                            {accounts.map((acc) => {
                              const pct = Math.round(acc.quota?.overallRemainingPct ?? 0)
                              const resetStr = acc.quota?.resetAt
                                ? ` · ↻ ${new Date(acc.quota.resetAt).toLocaleTimeString(locale, {
                                    hour: "2-digit",
                                    minute: "2-digit",
                                  })}`
                                : ""
                              return (
                                <option key={acc.id} value={acc.id}>
                                  {acc.label || acc.email || acc.id} ({acc.provider} · {pct}%{resetStr})
                                </option>
                              )
                            })}
                          </select>
                        </label>

                        <div className="space-y-1">
                          <div className="flex items-center justify-between text-[10px] text-zinc-400">
                            <span>{L("Минимальный остаток квоты", "Minimum remaining quota")}</span>
                            <span className="font-mono text-emerald-300 font-semibold">{quotaMinPct}%</span>
                          </div>
                          <div className="flex items-center gap-1">
                            {[5, 10, 25, 50, 90].map((v) => (
                              <button
                                key={v}
                                type="button"
                                onClick={() => setQuotaMinPct(v)}
                                className={`flex-1 py-1 rounded-lg border text-[10px] font-mono cursor-pointer transition ${
                                  quotaMinPct === v
                                    ? "bg-emerald-500/20 border-emerald-500/45 text-emerald-200"
                                    : "bg-white/[0.03] border-white/[0.08] text-zinc-400 hover:text-zinc-200"
                                }`}
                              >
                                ≥{v}%
                              </button>
                            ))}
                          </div>
                        </div>

                        <label className="flex items-start gap-2 text-[11px] text-zinc-300 cursor-pointer pt-0.5">
                          <input
                            type="checkbox"
                            checked={quotaWaitReset}
                            onChange={(e) => setQuotaWaitReset(e.target.checked)}
                            className="mt-0.5 accent-emerald-500"
                          />
                          <span className="leading-snug">
                            {L(
                              "Ждать именно следующего сброса/роста квоты (не отправлять сразу, если квота сейчас уже выше порога)",
                              "Wait for the next quota reset/increase (don't fire immediately if already above threshold)"
                            )}
                          </span>
                        </label>
                      </div>
                    )}

                    {/* Cron Recurring Schedule */}
                    {triggerKind === "cron" && (
                      <div className="space-y-2">
                        <div className="flex flex-wrap gap-1">
                          {[
                            { label: L("Каждый день 09:00", "Daily 09:00"), expr: "0 9 * * *" },
                            { label: L("Будни 09:00", "Weekdays 09:00"), expr: "0 9 * * 1-5" },
                            { label: L("Каждый час", "Hourly"), expr: "0 * * * *" },
                            { label: L("Пн 10:00", "Mon 10:00"), expr: "0 10 * * 1" },
                          ].map((p) => (
                            <button
                              key={p.expr}
                              type="button"
                              onClick={() => setCronExpr(p.expr)}
                              className={`px-2 py-1 rounded-lg border text-[11px] cursor-pointer transition ${
                                cronExpr === p.expr
                                  ? "bg-violet-500/25 border-violet-500/45 text-violet-100"
                                  : "bg-white/[0.04] border-white/[0.08] text-zinc-300 hover:bg-white/[0.08]"
                              }`}
                            >
                              {p.label}
                            </button>
                          ))}
                        </div>
                        <label className="block space-y-1">
                          <span className="text-[10px] text-zinc-400">
                            {L("Cron-выражение (мин час день месяц день_нед)", "Cron expression (min hour day month dow)")}
                          </span>
                          <input
                            value={cronExpr}
                            onChange={(e) => setCronExpr(e.target.value)}
                            placeholder="0 9 * * 1-5"
                            className={`w-full rounded-xl bg-[#090a12] border px-2.5 py-1.5 text-xs font-mono text-zinc-100 focus:outline-none ${
                              isValidFiveFieldCron(cronExpr)
                                ? "border-white/[0.12] focus:border-violet-400/60"
                                : "border-rose-500/60"
                            }`}
                          />
                        </label>
                        <div className="text-[10px] text-zinc-500 leading-snug">
                          {L(
                            "Повторяющаяся задача остаётся в очереди и автоматически перепланируется после каждого запуска.",
                            "Recurring items stay in the queue and automatically reschedule after each run."
                          )}
                        </div>
                      </div>
                    )}

                    {/* PC Online Trigger */}
                    {triggerKind === "pc_online" && (
                      <div className="space-y-2">
                        <label className="block space-y-1">
                          <span className="text-[10px] text-zinc-400">
                            {L("Какой ПК ждать", "Which PC to wait for")}
                          </span>
                          <select
                            value={pcTargetId}
                            onChange={(e) => setPcTargetId(e.target.value)}
                            className="w-full rounded-xl bg-[#090a12] border border-white/[0.12] px-2.5 py-1.5 text-xs text-zinc-100 focus:outline-none focus:border-cyan-400/60"
                          >
                            <option value="">
                              {L("Любой ваш ПК через PC Bridge", "Any of your PC Bridge devices")}
                            </option>
                            {onlinePcs.map((pc) => (
                              <option key={pc.clientId} value={pc.clientId}>
                                {pc.hostname} ({pc.platform}/{pc.arch})
                              </option>
                            ))}
                          </select>
                        </label>
                        <div className="text-[10px] text-zinc-400 leading-snug">
                          {effectivePcOnline
                            ? L(
                                "ПК сейчас в сети — задача может запуститься сразу при добавлении, если не поставить её на паузу.",
                                "A PC is currently online — the task may run immediately unless paused."
                              )
                            : L(
                                "Сообщение останется в очереди и автоматически отправится, как только PC Bridge подключится.",
                                "The message stays queued and fires automatically as soon as PC Bridge comes online."
                              )}
                        </div>
                      </div>
                    )}

                    {/* Another Session Idle Trigger */}
                    {triggerKind === "session_idle" && (
                      <div className="space-y-2">
                        <label className="block space-y-1">
                          <span className="text-[10px] text-zinc-400">
                            {L("После завершения какой сессии отправить", "Fire when this session becomes idle")}
                          </span>
                          <select
                            value={idleTargetSessionId}
                            onChange={(e) => setIdleTargetSessionId(e.target.value)}
                            className="w-full rounded-xl bg-[#090a12] border border-white/[0.12] px-2.5 py-1.5 text-xs text-zinc-100 focus:outline-none focus:border-indigo-400/60"
                          >
                            <option value="">{L("Выберите сессию...", "Select a session...")}</option>
                            {sessions
                              .filter((s) => s.id !== activeSessionId)
                              .map((s) => (
                                <option key={s.id} value={s.id}>
                                  {s.status === "running" ? "● " : ""}
                                  {s.title} ({s.status})
                                </option>
                              ))}
                          </select>
                        </label>
                      </div>
                    )}

                    {/* Optional short label */}
                    <input
                      value={triggerLabel}
                      onChange={(e) => setTriggerLabel(e.target.value)}
                      maxLength={60}
                      placeholder={L("Пометка события (необязательно)", "Event label (optional)")}
                      className="w-full rounded-xl bg-[#090a12] border border-white/[0.09] px-2.5 py-1.5 text-[11px] text-zinc-200 placeholder:text-zinc-500 focus:outline-none focus:border-violet-400/50"
                    />

                    {!prompt.trim() && pendingAttachments.length === 0 && (
                      <div className="text-[10px] text-amber-300/90 bg-amber-500/10 border border-amber-500/25 rounded-lg px-2.5 py-1.5">
                        {L(
                          "Введите текст задачи в поле чата, затем нажмите кнопку ниже.",
                          "Type your prompt in the chat box first, then click the button below."
                        )}
                      </div>
                    )}

                    <button
                      type="button"
                      disabled={!canSubmitSchedule}
                      onClick={() => {
                        const trig = buildCurrentTrigger()
                        if (!trig) return
                        onQueueWithTrigger(trig)
                        setTriggerLabel("")
                        onOpenPickerChange(null)
                      }}
                      className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-gradient-to-r from-amber-500 to-violet-600 hover:from-amber-400 hover:to-violet-500 disabled:opacity-40 text-xs font-semibold text-white cursor-pointer transition shadow-md shadow-black/40"
                    >
                      <CalendarClock className="w-3.5 h-3.5" />
                      {L("В очередь по событию", "Queue with event trigger")}
                    </button>
                  </div>
                )}
              </div>
            )}
            <button
              type="button"
              disabled={sending || (!prompt.trim() && pendingAttachments.length === 0)}
              onClick={onSend}
              className={`relative inline-flex items-center justify-center gap-1 h-7 min-w-7 px-2 sm:h-8 sm:min-w-8 sm:px-2.5 rounded-xl disabled:opacity-40 text-xs font-semibold text-white cursor-pointer transition-all shrink-0 lg-btn-press ${
                willQueue
                  ? "bg-gradient-to-r from-indigo-600 to-cyan-600 hover:from-indigo-500 hover:to-cyan-500"
                  : "bg-gradient-to-r from-violet-600 to-indigo-600 hover:from-violet-500 hover:to-indigo-500"
              }`}
              title={willQueue ? L("Добавить в очередь", "Add to queue") : L("Отправить", "Send")}
              aria-label={willQueue ? L("Добавить в очередь", "Add to queue") : L("Отправить", "Send")}
            >
              {willQueue ? (
                <>
                  <ListPlus className="w-3.5 h-3.5 shrink-0" />
                  {queuedCount > 0 && (
                    <span className="px-1 py-0.25 rounded-md bg-black/25 text-[10px] font-mono tabular-nums leading-none">
                      {queuedCount}
                    </span>
                  )}
                </>
              ) : (
                <Send className="w-3.5 h-3.5 shrink-0" />
              )}
            </button>
          </div>
          </div>
        </div>
      </div>
    </div>
  )
}
