import { useEffect, useMemo, useRef, useState } from "react"
import {
  AlertTriangle,
  Box,
  Check,
  ChevronDown,
  File,
  FileText,
  Gauge,
  Image as ImageIcon,
  Layers,
  ListPlus,
  Loader2,
  Monitor,
  Paperclip,
  Play,
  Plus,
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
  PcBridgeState,
  PcPermissionMode,
  UnifiedModel,
} from "../../types"
import { ProviderBadge, QuotaBar } from "../Logo"
import { openTextEditingMenu } from "../ContextMenu"
import { readLocalUiPreferences } from "../../theme"
import {
  EFFORT_META,
  contextTone,
  formatAttachmentSize,
  formatTokenCount,
  SLASH_COMMANDS,
  type ComposerPicker,
  type SessionContextStatus,
} from "./workspace-utils"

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
  onStop: () => void
  onSend: () => void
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
  onStop,
  onSend,
  allowExternalHarnesses = true,
  canUsePcBridge = true,
  context,
  compacting,
  onCompactContext,
}: PromptComposerProps) {
  const [slashIdx, setSlashIdx] = useState(0)
  const [modelSearch, setModelSearch] = useState("")
  const [textareaHeight, setTextareaHeight] = useState<number>(() => {
    const raw = Number(localStorage.getItem("lg:composerHeight"))
    return Number.isFinite(raw) && raw >= 60 && raw <= 420 ? raw : 84
  })
  const [resizingHeight, setResizingHeight] = useState(false)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const [sendOnEnter, setSendOnEnter] = useState<boolean>(() => readLocalUiPreferences().sendOnEnter)

  useEffect(() => {
    const sync = () => setSendOnEnter(readLocalUiPreferences().sendOnEnter)
    window.addEventListener("lg:ui-prefs-changed", sync)
    return () => window.removeEventListener("lg:ui-prefs-changed", sync)
  }, [])

  function startResizeHeight(e: React.MouseEvent) {
    e.preventDefault()
    const startY = e.clientY
    const startH = textareaHeight
    setResizingHeight(true)
    const prevCursor = document.body.style.cursor
    const prevUserSelect = document.body.style.userSelect
    document.body.style.cursor = "ns-resize"
    document.body.style.userSelect = "none"

    let latestH = startH
    const onMove = (ev: MouseEvent) => {
      const dy = startY - ev.clientY
      latestH = Math.max(60, Math.min(420, Math.round(startH + dy)))
      setTextareaHeight(latestH)
    }
    const onUp = () => {
      window.removeEventListener("mousemove", onMove)
      window.removeEventListener("mouseup", onUp)
      document.body.style.cursor = prevCursor
      document.body.style.userSelect = prevUserSelect
      setResizingHeight(false)
      localStorage.setItem("lg:composerHeight", String(latestH))
    }
    window.addEventListener("mousemove", onMove)
    window.addEventListener("mouseup", onUp)
  }

  const slashMatches = useMemo(() => {
    if (!prompt.startsWith("/") || prompt.includes("\n") || prompt.includes(" ")) return []
    const q = prompt.toLowerCase()
    return SLASH_COMMANDS.filter((c) => c.cmd.startsWith(q))
  }, [prompt])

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
        <div className="pointer-events-auto absolute left-2.5 right-2.5 sm:left-4 sm:right-4 bottom-full mb-1.5 z-40 rounded-xl border border-white/[0.12] bg-[#12131f]/95 backdrop-blur-xl shadow-2xl shadow-black/75 p-1.5 space-y-0.5 lg-pop-in">
          {slashMatches.map((item, idx) => {
            const active = idx === Math.min(slashIdx, slashMatches.length - 1)
            return (
              <button
                key={item.cmd}
                type="button"
                onMouseEnter={() => setSlashIdx(idx)}
                onClick={() => {
                  setSlashIdx(0)
                  onRunSlashCommand(item.cmd)
                }}
                className={`w-full flex items-center justify-between gap-3 px-2.5 py-1.5 rounded-lg text-xs transition cursor-pointer ${
                  active
                    ? "bg-violet-600/25 border border-violet-500/35 text-white"
                    : "border border-transparent text-zinc-300 hover:bg-white/[0.04]"
                }`}
              >
                <code className="font-mono font-semibold text-violet-300">{item.cmd}</code>
                <span className="text-[11px] text-zinc-400">{item.desc}</span>
              </button>
            )
          })}
        </div>
      )}

      <div
        className={`lg-composer-shell pointer-events-auto relative rounded-xl border bg-[#12131f]/95 backdrop-blur-xl shadow-2xl shadow-black/75 transition-colors p-2 sm:p-3 ${
          resizingHeight
            ? "border-violet-400/70"
            : "border-white/[0.12] focus-within:border-violet-500/55"
        }`}
      >
        {/* Top-edge vertical resize handle */}
        <div
          role="separator"
          aria-orientation="horizontal"
          onMouseDown={startResizeHeight}
          onDoubleClick={() => {
            setTextareaHeight(84)
            localStorage.setItem("lg:composerHeight", "84")
          }}
          title="Потяните вверх/вниз для изменения высоты поля ввода (двойной клик — сброс)"
          className="group/resize absolute -top-2 left-3 right-3 h-4 cursor-ns-resize flex items-center justify-center z-20"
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
                    title="Убрать"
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
                    title="Убрать"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </div>
              )
            )}
          </div>
        )}

        <textarea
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
                  setSlashIdx(0)
                  onRunSlashCommand(chosen.cmd)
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
              ? "Добавить в очередь..."
              : sendOnEnter
                ? "Задача агенту... (/ команды, Enter — отправить)"
                : "Задача агенту... (/ команды, ⌘/Ctrl+Enter — отправить)"
          }
          className={`w-full resize-none overflow-y-auto bg-transparent text-sm text-zinc-100 placeholder:text-zinc-500 focus:outline-none leading-relaxed ${
            !prompt.trim() ? "max-sm:!h-[38px]" : "max-sm:max-h-[140px]"
          }`}
        />

        <div className="flex flex-wrap sm:flex-nowrap items-center gap-1 sm:gap-1.5 pt-1.5 sm:pt-2.5 border-t border-white/[0.06] mt-1 sm:mt-2">
          <div className="contents sm:flex sm:flex-nowrap sm:items-center sm:gap-1.5 sm:min-w-0 sm:flex-1">
            {/* Model & Orchestrator Picker */}
            <div className="relative min-w-0 shrink">
              <button
                type="button"
                onClick={() => togglePicker("model")}
                className="inline-flex items-center gap-1 sm:gap-1.5 max-w-full px-2 sm:px-2.5 py-1 sm:py-1.5 rounded-xl bg-[#1a1c2c] hover:bg-[#22253a] border border-white/[0.1] text-xs font-medium text-zinc-100 cursor-pointer"
                title={
                  models.length === 0
                    ? "Нет подключённых моделей"
                    : `${activeModelObj?.isOrchestrator || activeModelObj?.isProfile ? "Оркестратор" : "Модель"}: ${activeModelObj?.displayName || selectedModel}`
                }
              >
                {activeModelObj?.isOrchestrator || activeModelObj?.isProfile ? (
                  <Workflow className="w-3.5 h-3.5 text-violet-400 shrink-0" />
                ) : (
                  <Sparkles className="w-3.5 h-3.5 text-violet-400 shrink-0" />
                )}
                <span className="max-w-[130px] sm:max-w-[165px] truncate">
                  {models.length === 0
                    ? "Нет моделей"
                    : activeModelObj?.isOrchestrator || activeModelObj?.isProfile
                      ? activeModelObj.displayName
                      : selectedModel === "auto"
                        ? "auto"
                        : activeModelObj?.displayName || selectedModel}
                </span>
                <ChevronDown className="w-3 h-3 text-zinc-400 shrink-0" />
              </button>

              {openPicker === "model" && (
                <div className="fixed inset-x-3 bottom-[7.2rem] sm:inset-x-auto sm:absolute sm:left-0 sm:bottom-11 z-50 w-auto sm:w-[420px] sm:max-w-[min(85vw,calc(100vw-2rem))] max-h-[60dvh] sm:max-h-[440px] rounded-2xl border border-white/[0.14] bg-[#12131f] shadow-2xl shadow-black/80 flex flex-col overflow-hidden lg-pop-in">
                  <div className="p-2 border-b border-white/[0.07]">
                    <div className="flex items-center gap-2 rounded-xl border border-white/[0.09] bg-black/40 focus-within:border-white/[0.22] px-2.5 py-1.5 transition-colors">
                      <Search className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
                      <input
                        autoFocus
                        value={modelSearch}
                        onChange={(e) => setModelSearch(e.target.value)}
                        placeholder="Поиск модели..."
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
                          Для <strong>Claude Code</strong> используйте <strong>Авто</strong> или модели не из Antigravity (Copilot, OpenAI, Anthropic, Local). Серверы Google Antigravity блокируют CLI Claude Code.
                        </div>
                      )}
                    {filteredModels.length === 0 ? (
                      <div className="p-4 text-center space-y-2.5">
                        <div className="text-xs text-zinc-400">
                          {models.length === 0
                            ? "Нет доступных моделей"
                            : "Ничего не найдено"}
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
                            Подключить аккаунт →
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
                                ? "Серверы Google Antigravity отклоняют запросы от Claude Code CLI — используйте оболочку Vanilla"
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
                                    Только Vanilla
                                  </span>
                                )}
                                {isOrch && (
                                  <span className="text-[9px] px-1.5 py-0.5 rounded bg-violet-500/20 text-violet-200 border border-violet-500/35 shrink-0">
                                    Оркестратор
                                  </span>
                                )}
                              </div>
                              <span className="text-[10px] font-mono text-zinc-400 shrink-0">
                                {m.accountsReady}/{m.accountsTotal} акк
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
                                    ⚡ {m.availableEfforts.map((e) => EFFORT_META[e]?.short || e).join("/")}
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
                                    title={`Максимальный контекст: ${m.contextWindow.toLocaleString("ru-RU")} токенов`}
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
              <div className="relative shrink-0">
                <button
                  type="button"
                  onClick={() => togglePicker("effort")}
                  className="inline-flex items-center gap-1 px-2 py-1 sm:py-1.5 rounded-xl bg-violet-500/15 hover:bg-violet-500/25 border border-violet-500/35 text-xs font-medium text-violet-200 cursor-pointer whitespace-nowrap"
                  title={`Уровень размышлений (Effort): ${EFFORT_META[currentEffort].label}`}
                >
                  <Zap className="w-3 h-3 text-violet-300 shrink-0" />
                  <span>{EFFORT_META[currentEffort].short}</span>
                  {activeEfforts.length > 1 && <ChevronDown className="w-3 h-3 opacity-60 shrink-0" />}
                </button>

                {openPicker === "effort" && (
                  <div className="fixed inset-x-3 bottom-[7.2rem] sm:inset-x-auto sm:absolute sm:left-0 sm:bottom-11 z-50 w-auto sm:w-60 sm:max-w-[calc(100vw-2rem)] max-h-[60dvh] overflow-y-auto rounded-2xl border border-white/[0.14] bg-[#12131f] shadow-2xl shadow-black/80 p-1.5 space-y-1 lg-pop-in">
                    <div className="px-2.5 py-1 text-[10px] font-medium text-zinc-400 border-b border-white/[0.07]">
                      Уровень размышлений (Effort)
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
                          <span className="text-xs font-semibold">{EFFORT_META[eff].label}</span>
                          {currentEffort === eff && <Check className="w-3.5 h-3.5 text-violet-300" />}
                        </div>
                        <div className="text-[10px] text-zinc-400 mt-0.5 leading-snug">
                          {EFFORT_META[eff].desc}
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
                  description: "Встроенный движок Lessgravity по умолчанию",
                  iconUrl: null,
                  builtin: true,
                  installed: true,
                  plugins: [],
                } as unknown as HarnessRecord)
              const isExternal = selectedHarness !== "vanilla"
              return (
                <div className="relative shrink-0">
                  <button
                    type="button"
                    onClick={() => togglePicker("harness")}
                    className={`inline-flex items-center gap-1 sm:gap-1.5 px-2 sm:px-2.5 py-1 sm:py-1.5 rounded-xl border text-xs font-medium transition cursor-pointer whitespace-nowrap ${
                      isExternal
                        ? "bg-emerald-500/15 hover:bg-emerald-500/25 border-emerald-500/35 text-emerald-200"
                        : "bg-white/[0.05] hover:bg-white/[0.09] border-white/[0.1] text-zinc-200"
                    }`}
                    title={`Агентная оболочка (Harness): ${activeHarnessObj.name}`}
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
                        ПК
                      </span>
                    )}
                    <ChevronDown className="w-3 h-3 opacity-60 shrink-0" />
                  </button>

                  {openPicker === "harness" && (
                    <div className="fixed inset-x-3 bottom-[7.2rem] sm:inset-x-auto sm:absolute sm:left-0 sm:bottom-11 z-50 w-auto sm:w-72 sm:max-w-[calc(100vw-2rem)] max-h-[62dvh] overflow-y-auto rounded-2xl border border-white/[0.14] bg-[#12131f] shadow-2xl shadow-black/80 p-1.5 space-y-1 lg-pop-in">
                      <div className="px-2.5 py-1 text-[10px] font-medium text-zinc-400 border-b border-white/[0.07] flex items-center justify-between">
                        <span>Агентная оболочка (Harness)</span>
                        <span className="text-[9px] text-zinc-500">
                          {selectableHarnesses.length || 1} доступно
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
                                      Базовый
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
                                  ? "Нативный движок Lessgravity: инструменты, контекст, сабагенты и плагины"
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
                                      ПК Bridge
                                    </span>
                                  )}
                                  {h.plugins && h.plugins.length > 0 && (
                                    <span className="text-[9px] text-zinc-500">
                                      {h.plugins.filter((p) => p.enabled).length} плаг.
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
                          <div className="text-[10px] text-zinc-400 mb-1 px-1">Где запускать {activeHarnessObj.shortName}:</div>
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
                                        ? "Запуск в песочнице Engine (доступ к ПК работает через PC Bridge MCP — установка на ПК не нужна)"
                                        : "Запуск в изолированной песочнице Engine"
                                      : "Сначала установите харнесс на сервере Engine"
                                  }
                                  className={`flex items-center justify-center gap-1.5 px-2 py-1.5 rounded-lg text-[11px] font-medium transition cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                                    selectedHarnessTarget === "sandbox"
                                      ? "bg-emerald-500/20 text-emerald-200 border border-emerald-500/40"
                                      : "bg-white/[0.04] text-zinc-400 border border-white/[0.06] hover:text-zinc-200"
                                  }`}
                                >
                                  <Box className="w-3 h-3" />
                                  Песочница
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
                                        ? "Подключите PC Bridge (Desktop)"
                                        : !activeHarnessObj.pcAvailable
                                          ? `${activeHarnessObj.shortName} не установлен на ПК — выберите «Песочница», доступ к ПК будет через PC Bridge MCP`
                                          : "Запустить напрямую на вашем ПК через PC Bridge"
                                    }
                                    className={`flex items-center justify-center gap-1.5 px-2 py-1.5 rounded-lg text-[11px] font-medium transition cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                                      selectedHarnessTarget === "pc"
                                        ? "bg-cyan-500/20 text-cyan-200 border border-cyan-500/40"
                                        : "bg-white/[0.04] text-zinc-400 border border-white/[0.06] hover:text-zinc-200"
                                    }`}
                                  >
                                    <Monitor className="w-3 h-3" />
                                    На ПК
                                  </button>
                                )}
                              </div>
                              {selectedHarnessTarget === "sandbox" && effectivePcOnline && canUsePcBridge && (
                                <div className="text-[10px] text-zinc-500 mt-1 px-1 leading-snug">
                                  Доступ к файлам и командам ПК активен через PC Bridge MCP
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
                          Установить / настроить харнессы →
                        </button>
                      )}
                    </div>
                  )}
                </div>
              )
            })()}

            {/* Permission Level Picker */}
            <div className="relative min-w-0 shrink">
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
                title={`Уровень разрешений агента · ПК Bridge: ${effectivePcOnline ? "подключён" : "офлайн"}`}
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
                    ? "Спрашивать всегда"
                    : permissionMode === "ask_smart"
                      ? "Спрашивать"
                      : "Полный доступ"}
                </span>
                <span
                  className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                    effectivePcOnline ? "bg-emerald-400" : "bg-zinc-500"
                  }`}
                />
                <ChevronDown className="w-3 h-3 opacity-60 shrink-0" />
              </button>

              {openPicker === "perm" && (
                <div className="fixed inset-x-3 bottom-[7.2rem] sm:inset-x-auto sm:absolute sm:right-0 sm:bottom-11 z-50 w-auto sm:w-72 sm:max-w-[calc(100vw-2rem)] max-h-[60dvh] overflow-y-auto rounded-2xl border border-white/[0.14] bg-[#12131f] shadow-2xl shadow-black/80 p-1.5 space-y-1 lg-pop-in">
                  <div className="px-2.5 py-1.5 flex items-center justify-between text-[10px] text-zinc-400 border-b border-white/[0.07]">
                    <span>Уровень разрешений</span>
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
                        ПК: {effectivePcOnline ? "ON" : "OFF"}
                      </button>
                    ) : canUsePcBridge && effectivePcOnline ? (
                      <span className="px-1.5 py-0.5 rounded font-mono bg-emerald-500/15 text-emerald-300">
                        ПК: ON
                      </span>
                    ) : null}
                  </div>

                  {(
                    [
                      [
                        "ask_always",
                        "Спрашивать всегда",
                        "Подтверждать все действия на ПК",
                        "text-cyan-300",
                      ],
                      [
                        "ask_smart",
                        "Спрашивать",
                        "Чтение авто, команды с подтверждением",
                        "text-amber-300",
                      ],
                      [
                        "full_access",
                        "Полный доступ",
                        "Без подтверждений",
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
            <div className="relative shrink-0">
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
                title={`Контекст: ${formatTokenCount(context.usedTokens)} / ${formatTokenCount(context.limitTokens)} токенов · ${context.percent}%`}
              >
                {compacting ? (
                  <Loader2 className="w-3.5 h-3.5 shrink-0 animate-spin" />
                ) : (
                  <Gauge className="w-3.5 h-3.5 shrink-0" />
                )}
                <span className="tabular-nums">{Math.round(context.percent)}%</span>
              </button>

              {openPicker === "context" && (
                <div className="fixed inset-x-3 bottom-[7.2rem] sm:inset-x-auto sm:absolute sm:right-0 sm:bottom-11 z-50 w-auto sm:w-80 sm:max-w-[calc(100vw-2rem)] max-h-[62dvh] overflow-y-auto rounded-2xl border border-white/[0.14] bg-[#12131f] shadow-2xl shadow-black/80 p-3 space-y-2.5 lg-pop-in">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-zinc-100">Контекст модели</span>
                    <span className="text-[10px] text-zinc-400 tabular-nums">
                      {formatTokenCount(context.usedTokens)} / {formatTokenCount(context.limitTokens)} ·{" "}
                      {context.percent}%
                    </span>
                  </div>

                  <div className="space-y-1 text-[10px] text-zinc-400">
                    <div className="flex items-center justify-between">
                      <span>Системный промпт</span>
                      <span className="tabular-nums text-zinc-300">{formatTokenCount(context.systemTokens)}</span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span>История сообщений ({context.messagesInPrompt} из {context.messagesTotal})</span>
                      <span className="tabular-nums text-zinc-300">{formatTokenCount(context.historyTokens)}</span>
                    </div>
                    {context.compactedMessages > 0 && (
                      <>
                        <div className="flex items-center justify-between">
                          <span>Сводка сжатой части ({context.compactedMessages} сообщ.)</span>
                          <span className="tabular-nums text-zinc-300">{formatTokenCount(context.summaryTokens)}</span>
                        </div>
                        {context.compaction && (
                          <div className="pt-1 text-[10px] text-zinc-500 break-all">
                            Сжато {context.compaction.mode === "auto" ? "автоматически" : "вручную"} ·{" "}
                            {formatTokenCount(context.compaction.tokensBefore)} →{" "}
                            {formatTokenCount(context.compaction.tokensAfter)} токенов
                            <br />
                            temp/{context.compaction.summaryPath}
                          </div>
                        )}
                      </>
                    )}
                    {context.lastRequestInputTokens ? (
                      <div className="flex items-center justify-between">
                        <span>Последний запрос к модели</span>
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
                        ? "Доступно после завершения"
                        : context.canCompact
                          ? "Сжать историю в сводку"
                          : "Недостаточно сообщений"
                    }
                  >
                    {compacting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
                    {compacting ? "Сжимаю..." : "Сжать контекст"}
                  </button>

                  <div className="text-[10px] leading-snug text-zinc-500">
                    {context.autoCompactEnabled
                      ? `Авто-сжатие: ${Math.round(context.autoCompactAtPct * 100)}% · temp/context`
                      : "Авто-сжатие: выкл"}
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
                title="Отменить улучшение промпта (вернуть исходный текст)"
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
                title={`Улучшить промпт моделью «${activeModelObj?.displayName || selectedModel}»`}
                aria-label="Улучшить промпт"
              >
                {enhancing ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-violet-300" />
                ) : (
                  <Wand2 className="w-3.5 h-3.5 text-violet-300" />
                )}
              </button>
            )}
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center justify-center w-7 h-7 sm:w-8 sm:h-8 rounded-xl bg-[#1a1c2c] hover:bg-[#242740] border border-white/[0.1] text-zinc-300 hover:text-white cursor-pointer transition shrink-0"
              title="Прикрепить файлы"
              aria-label="Прикрепить файлы"
            >
              <Paperclip className="w-3.5 h-3.5" />
            </button>
            {(canStop ?? activeSessionStatus === "running") && (
              <button
                type="button"
                onClick={onStop}
                className="inline-flex items-center justify-center w-7 h-7 sm:w-8 sm:h-8 rounded-xl bg-rose-500/20 hover:bg-rose-500/30 border border-rose-500/35 text-rose-200 cursor-pointer transition shrink-0"
                title="Остановить"
                aria-label="Остановить"
              >
                <Square className="w-3.5 h-3.5 fill-current" />
              </button>
            )}
            {activeSessionStatus === "awaiting_pc_approval" && (
              <span
                className="inline-flex items-center justify-center w-7 h-7 sm:w-8 sm:h-8 rounded-xl bg-amber-500/15 text-amber-300 shrink-0"
                title="Ожидает вашего подтверждения доступа к ПК"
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
                title="Продолжить"
                aria-label="Продолжить"
              >
                <Play className="w-3.5 h-3.5 fill-current" />
              </button>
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
              title={willQueue ? "Добавить в очередь" : "Отправить"}
              aria-label={willQueue ? "Добавить в очередь" : "Отправить"}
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
