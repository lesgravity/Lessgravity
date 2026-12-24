import { useEffect, useMemo, useState } from "react"
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Brain,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Globe,
  KeyRound,
  Loader2,
  MessageSquareText,
  Pencil,
  Plus,
  Search,
  ShieldCheck,
  Sparkles,
  Trash2,
  Workflow,
  Wrench,
  X,
  Zap,
} from "lucide-react"
import type { EngineApiClient } from "../api"
import { tr, useI18n } from "../i18n"
import { toast } from "../toast"
import { BootSplash } from "./BootSplash"
import type {
  DockerStatus,
  EffortLevel,
  ModelRouteRule,
  OrchestratorGraph,
  OrchestratorMode,
  OrchestratorRoleConfig,
  OrchestratorRoleId,
  OrchestratorSchema,
  UnifiedModel,
} from "../types"
import { PanelCard, ProviderBadge, QuotaBar } from "./Logo"
import {
  buildGraphTemplate,
  OrchestratorGraphCanvas,
} from "./orchestrator/OrchestratorGraphCanvas"

const PATTERN_PRESETS = [
  { label: "auto", pattern: "auto", matchType: "exact" as const },
  { label: "orchestrator", pattern: "orchestrator", matchType: "exact" as const },
  { label: "coding", pattern: "coding", matchType: "exact" as const },
  { label: "deep", pattern: "deep", matchType: "exact" as const },
  { label: "fast", pattern: "fast", matchType: "exact" as const },
]

function getModeOptions(): Array<{
  id: OrchestratorMode
  title: string
  short: string
  desc: string
}> {
  return [
    {
      id: "smart_stages",
      title: tr("Умный пайплайн", "Smart pipeline"),
      short: tr("Умный", "Smart"),
      desc: tr("Чат → Быстрый; задача → Пайплайн", "Chat → Fast; task → Pipeline"),
    },
    {
      id: "always_pipeline",
      title: tr("Полный пайплайн", "Full pipeline"),
      short: tr("Полный", "Full"),
      desc: tr("Планировщик → Исполнитель → Проверяющий", "Planner → Worker → Reviewer"),
    },
    {
      id: "single_chain",
      title: tr("Единая цепочка", "Single chain"),
      short: tr("Цепочка", "Chain"),
      desc: tr("Исполнитель + пул резервных моделей", "Worker + fallback model pool"),
    },
  ]
}

function getRoleMeta(): Record<
  OrchestratorRoleId,
  {
    label: string
    subtitle: string
    required?: boolean
    accentBorder: string
    accentBg: string
    accentText: string
    badgeClass: string
    defaultInstruction: string
  }
> {
  return {
    planner: {
      label: tr("Планировщик", "Planner"),
      subtitle: tr("План (шаг 1)", "Plan (step 1)"),
      accentBorder: "border-violet-500/35",
      accentBg: "bg-violet-500/[0.07]",
      accentText: "text-violet-300",
      badgeClass: "bg-violet-500/15 text-violet-200 border-violet-500/35",
      defaultInstruction: tr(
        "Проанализируй задачу и вызови session_update_plan с чётким планом из 3–8 шагов, не выполняя крупные правки на этом этапе.",
        "Analyze the task and call session_update_plan with a clear 3–8 step plan without making large edits at this stage."
      ),
    },
    worker: {
      label: tr("Исполнитель", "Worker"),
      subtitle: tr("Код и инструменты", "Code & tools"),
      required: true,
      accentBorder: "border-emerald-500/35",
      accentBg: "bg-emerald-500/[0.07]",
      accentText: "text-emerald-300",
      badgeClass: "bg-emerald-500/15 text-emerald-200 border-emerald-500/35",
      defaultInstruction: tr(
        "Выполняй текущий план шаг за шагом с помощью инструментов, обновляй статусы через session_update_plan и проверяй результат.",
        "Execute the current plan step by step using tools, update progress via session_update_plan, and verify the result."
      ),
    },
    reviewer: {
      label: tr("Проверяющий", "Reviewer"),
      subtitle: tr("Финальный аудит", "Final audit"),
      accentBorder: "border-cyan-500/35",
      accentBg: "bg-cyan-500/[0.07]",
      accentText: "text-cyan-300",
      badgeClass: "bg-cyan-500/15 text-cyan-200 border-cyan-500/35",
      defaultInstruction: tr(
        "Критически проверь выполненную работу (корректность, упущенные требования, ошибки), при необходимости исправь и дай итоговый ответ.",
        "Critically review the completed work (correctness, missed requirements, bugs), fix any issues if needed, and deliver the final answer."
      ),
    },
    fast: {
      label: tr("Быстрый чат", "Fast chat"),
      subtitle: tr("Простые вопросы", "Simple questions"),
      accentBorder: "border-amber-500/35",
      accentBg: "bg-amber-500/[0.07]",
      accentText: "text-amber-300",
      badgeClass: "bg-amber-500/15 text-amber-200 border-amber-500/35",
      defaultInstruction: tr(
        "Отвечай кратко и по делу на простой разговорный вопрос.",
        "Answer simple conversational questions concisely and directly."
      ),
    },
  }
}

const ROLE_ORDER: OrchestratorRoleId[] = ["planner", "worker", "reviewer", "fast"]

function getEffortOptions(): Array<{ value: EffortLevel | ""; label: string }> {
  return [
    { value: "", label: tr("По умолчанию", "Default") },
    { value: "minimal", label: "Minimal" },
    { value: "low", label: "Low" },
    { value: "medium", label: "Medium" },
    { value: "high", label: "High" },
    { value: "xhigh", label: "Extra High" },
    { value: "max", label: "Max" },
  ]
}

function RoleIcon({ role, className }: { role: OrchestratorRoleId; className?: string }) {
  switch (role) {
    case "planner":
      return <Brain className={className} />
    case "worker":
      return <Wrench className={className} />
    case "reviewer":
      return <ShieldCheck className={className} />
    case "fast":
      return <Zap className={className} />
  }
}

function slugifyProfileId(raw: string): string {
  const cyr: Record<string, string> = {
    а: "a", б: "b", в: "v", г: "g", д: "d", е: "e", ё: "e", ж: "zh", з: "z",
    и: "i", й: "y", к: "k", л: "l", м: "m", н: "n", о: "o", п: "p", р: "r",
    с: "s", т: "t", у: "u", ф: "f", х: "h", ц: "ts", ч: "ch", ш: "sh", щ: "sch",
    ъ: "", ы: "y", ь: "", э: "e", ю: "yu", я: "ya",
  }
  const translit = raw
    .trim()
    .toLowerCase()
    .split("")
    .map((ch) => (ch in cyr ? cyr[ch] : ch))
    .join("")
  return translit
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40)
}

interface RoleDraftState {
  enabled: boolean
  model: string
  provider: string
  fallbackModels: string[]
  effort: EffortLevel | ""
  instruction: string
}

type RolesDraftMap = Record<OrchestratorRoleId, RoleDraftState>

function createDefaultRoles(defaultModel: string, fallbackModel = ""): RolesDraftMap {
  return {
    planner: {
      enabled: false,
      model: defaultModel,
      provider: "",
      fallbackModels: [],
      effort: "high",
      instruction: "",
    },
    worker: {
      enabled: true,
      model: defaultModel,
      provider: "",
      fallbackModels: fallbackModel && fallbackModel !== defaultModel ? [fallbackModel] : [],
      effort: "",
      instruction: "",
    },
    reviewer: {
      enabled: false,
      model: defaultModel,
      provider: "",
      fallbackModels: [],
      effort: "medium",
      instruction: "",
    },
    fast: {
      enabled: false,
      model: fallbackModel || defaultModel,
      provider: "",
      fallbackModels: [],
      effort: "low",
      instruction: "",
    },
  }
}

function routeToRolesDraft(r: ModelRouteRule, fallbackModel: string): RolesDraftMap {
  const orch = r.orchestrator
  const workerModel = orch?.roles?.worker?.model || r.targetModel || fallbackModel
  const mkRole = (
    cfg: OrchestratorRoleConfig | undefined,
    defaultEnabled: boolean,
    defaultModel: string,
    defaultEffort: EffortLevel | "" = ""
  ): RoleDraftState => ({
    enabled: cfg ? cfg.enabled !== false : defaultEnabled,
    model: cfg?.model || defaultModel,
    provider: cfg?.provider || "",
    fallbackModels: Array.isArray(cfg?.fallbackModels) ? [...cfg.fallbackModels] : [],
    effort: cfg?.effort ?? defaultEffort,
    instruction: cfg?.instruction || "",
  })

  return {
    planner: mkRole(orch?.roles?.planner, false, workerModel, "high"),
    worker: {
      enabled: true,
      model: workerModel,
      provider: orch?.roles?.worker?.provider || "",
      fallbackModels: Array.isArray(orch?.roles?.worker?.fallbackModels)
        ? [...orch.roles.worker.fallbackModels]
        : [...(r.fallbackModels || [])],
      effort: orch?.roles?.worker?.effort ?? "",
      instruction: orch?.roles?.worker?.instruction || "",
    },
    reviewer: mkRole(orch?.roles?.reviewer, false, workerModel, "medium"),
    fast: mkRole(orch?.roles?.fast, false, workerModel, "low"),
  }
}

function rolesDraftToGraph(roles: RolesDraftMap, mode: OrchestratorMode): OrchestratorGraph {
  const nodes: OrchestratorGraph["nodes"] = [{ id: "in", kind: "input", label: tr("Запрос", "Request"), x: 20, y: 140 }]
  const edges: OrchestratorGraph["edges"] = []
  let prevId = "in"
  let col = 1

  if (mode !== "single_chain" && roles.fast.enabled && roles.fast.model) {
    nodes.push({ id: "rt", kind: "router", label: tr("Роутер", "Router"), x: 24 + col * 240, y: 140 })
    edges.push({ id: "e_in_rt", source: "in", target: "rt" })
    col++
    nodes.push({
      id: "fast",
      kind: "model",
      label: tr("Быстрый чат", "Fast chat"),
      roleHint: "fast",
      model: roles.fast.model,
      provider: roles.fast.provider || undefined,
      fallbackModels: roles.fast.fallbackModels,
      effort: roles.fast.effort,
      taskPrompt: roles.fast.instruction,
      x: 24 + col * 240,
      y: 28,
    })
    edges.push({ id: "e_rt_fast", source: "rt", target: "fast", conditionType: "simple_chat", label: tr("Простой чат", "Simple chat") })
    prevId = "rt"
  }

  if (mode !== "single_chain" && roles.planner.enabled && roles.planner.model) {
    nodes.push({
      id: "planner",
      kind: "model",
      label: tr("Планировщик", "Planner"),
      roleHint: "planner",
      model: roles.planner.model,
      provider: roles.planner.provider || undefined,
      fallbackModels: roles.planner.fallbackModels,
      effort: roles.planner.effort,
      taskPrompt: roles.planner.instruction,
      x: 24 + col * 240,
      y: 210,
    })
    edges.push({
      id: "e_prev_plan",
      source: prevId,
      target: "planner",
      ...(prevId === "rt" ? { conditionType: "default" as const, label: tr("Сложные", "Complex") } : {}),
    })
    prevId = "planner"
    col++
  }

  nodes.push({
    id: "worker",
    kind: "model",
    label: tr("Исполнитель", "Worker"),
    roleHint: "worker",
    model: roles.worker.model,
    provider: roles.worker.provider || undefined,
    fallbackModels: roles.worker.fallbackModels,
    effort: roles.worker.effort,
    taskPrompt: roles.worker.instruction,
    x: 24 + col * 240,
    y: 210,
  })
  edges.push({
    id: "e_prev_work",
    source: prevId,
    target: "worker",
    ...(prevId === "rt" ? { conditionType: "default" as const, label: tr("Задачи", "Tasks") } : {}),
  })
  prevId = "worker"
  col++

  if (mode !== "single_chain" && roles.reviewer.enabled && roles.reviewer.model) {
    nodes.push({
      id: "reviewer",
      kind: "model",
      label: tr("Проверяющий", "Reviewer"),
      roleHint: "reviewer",
      model: roles.reviewer.model,
      provider: roles.reviewer.provider || undefined,
      fallbackModels: roles.reviewer.fallbackModels,
      effort: roles.reviewer.effort,
      taskPrompt: roles.reviewer.instruction,
      x: 24 + col * 240,
      y: 210,
    })
    edges.push({ id: "e_work_rev", source: prevId, target: "reviewer", label: tr("Аудит", "Audit") })
  }

  return { nodes, edges }
}

export function GatewayView({
  client,
  isAdmin,
  currentUserId,
  onGoToAccounts,
}: {
  client: EngineApiClient
  isAdmin: boolean
  currentUserId: string
  onGoToAccounts?: () => void
}) {
  const { L } = useI18n()
  const modeOptions = getModeOptions()
  const roleMeta = getRoleMeta()
  const effortOptions = getEffortOptions()
  const [routes, setRoutes] = useState<ModelRouteRule[]>([])
  const [liveModels, setLiveModels] = useState<UnifiedModel[]>([])
  const [loading, setLoading] = useState(true)
  const [copiedId, setCopiedId] = useState<string | null>(null)

  // Orchestrator Schema Constructor State
  const [editingId, setEditingId] = useState<string | null>(null)
  const [name, setName] = useState("")
  const [pattern, setPattern] = useState("")
  const [patternTouched, setPatternTouched] = useState(false)
  const [matchType, setMatchType] = useState<"exact" | "prefix" | "regex">("exact")
  const [strategy, setStrategy] = useState<ModelRouteRule["strategy"]>("highest_quota")
  const [mode, setMode] = useState<OrchestratorMode>("smart_stages")
  const [editorMode, setEditorMode] = useState<"simple" | "graph">("simple")
  const [graphDraft, setGraphDraft] = useState<OrchestratorGraph>(() => buildGraphTemplate("smart_balanced", []))
  const [description, setDescription] = useState("")
  const [roles, setRoles] = useState<RolesDraftMap>(() => createDefaultRoles(""))
  const [isBackgroundDowngrade, setIsBackgroundDowngrade] = useState(false)

  // Per-role dropdown / instruction UI state
  const [openRolePicker, setOpenRolePicker] = useState<{
    role: OrchestratorRoleId
    kind: "primary" | "fallback"
  } | null>(null)
  const [roleSearch, setRoleSearch] = useState("")
  const [openInstructions, setOpenInstructions] = useState<Record<OrchestratorRoleId, boolean>>({
    planner: false,
    worker: false,
    reviewer: false,
    fast: false,
  })
  const [saving, setSaving] = useState(false)
  const [dockerStatus, setDockerStatus] = useState<DockerStatus | null>(null)
  const [togglingLan, setTogglingLan] = useState(false)
  const [snippetScope, setSnippetScope] = useState<"local" | "lan">("local")

  const [catalogSearch, setCatalogSearch] = useState("")
  const [catalogSort, setCatalogSort] = useState<"id" | "providers" | "accounts" | "quota">("quota")
  const [catalogSortDir, setCatalogSortDir] = useState<"asc" | "desc">("desc")

  async function load() {
    try {
      const [rtRes, mRes] = await Promise.all([
        client.get<{ routes: ModelRouteRule[] }>("/api/model-routes"),
        client.get<{ data: UnifiedModel[] }>("/v1/models"),
      ])
      setRoutes(rtRes.routes || [])
      const live = mRes.data || []
      setLiveModels(live)
      const realOnly = live.filter((m) => m.family !== "router")
      if (realOnly.length > 0) {
        setRoles((prev) => {
          if (prev.worker.model) return prev
          return createDefaultRoles(realOnly[0].id, realOnly[1]?.id || "")
        })
        setGraphDraft((prev) => {
          const hasAnyModel = prev.nodes.some((n) => Boolean(n.model))
          return hasAnyModel ? prev : buildGraphTemplate("smart_balanced", realOnly)
        })
      }
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    load().catch(() => {})
    if (window.lessgravityDesktop?.dockerStatus) {
      window.lessgravityDesktop
        .dockerStatus()
        .then((st) => {
          setDockerStatus(st)
          if (st.lanExposed && st.lanUrls && st.lanUrls.length > 0) {
            setSnippetScope("lan")
          }
        })
        .catch(() => {})
    }
    return client.subscribeEvents((event) => {
      if (event.type === "account.updated" || event.type === "routes.updated") {
        load().catch(() => {})
      }
    })
  }, [client])

  async function handleToggleLanExposure() {
    if (!window.lessgravityDesktop?.dockerSetNetworkExposure || !dockerStatus || togglingLan) return
    const nextExpose = !dockerStatus.lanExposed
    setTogglingLan(true)
    const tid = toast.loading(
      nextExpose
        ? L("Открытие порта API в локальную сеть...", "Exposing API port on LAN...")
        : L("Закрытие внешнего порта (только localhost)...", "Restricting API port to localhost...")
    )
    try {
      const res = await window.lessgravityDesktop.dockerSetNetworkExposure({ exposeLan: nextExpose })
      if (res.status) setDockerStatus(res.status)
      if (!res.ok) {
        toast.error(res.error || L("Не удалось изменить проброс порта", "Failed to change port binding"), { id: tid })
        return
      }
      if (nextExpose && res.status.lanUrls?.[0]) {
        setSnippetScope("lan")
        toast.success(L(`API доступен по сети: ${res.status.lanUrls[0]}`, `API reachable on LAN: ${res.status.lanUrls[0]}`), { id: tid })
      } else {
        setSnippetScope("local")
        toast.success(L("API доступен только локально (127.0.0.1)", "API restricted to localhost (127.0.0.1)"), { id: tid })
      }
    } catch (err) {
      toast.error(err, { id: tid })
    } finally {
      setTogglingLan(false)
    }
  }

  const realModels = useMemo(
    () => liveModels.filter((m) => m.family !== "router"),
    [liveModels]
  )

  function pickSmartModels() {
    const flagship =
      realModels.find((m) => /opus|carbon|argon|gpt-5|gpt-6/i.test(m.id)) || realModels[0]
    const coder =
      realModels.find((m) => /sonnet|neon|codex|deepseek/i.test(m.id) && m.id !== flagship?.id) ||
      realModels[1] ||
      flagship
    const fast =
      realModels.find((m) => /flash|haiku|mini|nano|lite/i.test(m.id)) ||
      realModels[realModels.length - 1] ||
      coder
    return {
      flagship: flagship?.id || "",
      coder: coder?.id || flagship?.id || "",
      fast: fast?.id || coder?.id || flagship?.id || "",
    }
  }

  function applyTemplate(kind: "full" | "plan_work" | "work_review" | "chain") {
    const { flagship, coder, fast } = pickSmartModels()
    if (!flagship) return
    setOpenRolePicker(null)
    if (kind === "full") {
      setMode("smart_stages")
      if (!name && !editingId) {
        setName(L("Полный оркестратор", "Full orchestrator"))
        if (!patternTouched) setPattern("orchestrator")
      }
      setDescription(
        L(
          "Планировщик проектирует шаги, Исполнитель реализует, Проверяющий делает аудит",
          "Planner designs steps, Worker implements, Reviewer audits"
        )
      )
      setRoles({
        planner: {
          enabled: true,
          model: flagship,
          provider: "",
          fallbackModels: coder !== flagship ? [coder] : [],
          effort: "high",
          instruction: "",
        },
        worker: {
          enabled: true,
          model: coder,
          provider: "",
          fallbackModels: flagship !== coder ? [flagship] : [],
          effort: "medium",
          instruction: "",
        },
        reviewer: {
          enabled: true,
          model: flagship,
          provider: "",
          fallbackModels: [],
          effort: "medium",
          instruction: "",
        },
        fast: {
          enabled: true,
          model: fast,
          provider: "",
          fallbackModels: [],
          effort: "low",
          instruction: "",
        },
      })
    } else if (kind === "plan_work") {
      setMode("smart_stages")
      if (!name && !editingId) {
        setName(L("Планировщик + Кодер", "Planner + Coder"))
        if (!patternTouched) setPattern("coding")
      }
      setDescription(L("Сильная модель строит план, быстрая рабочая модель реализует", "Strong model plans, fast worker model implements"))
      setRoles({
        planner: { enabled: true, model: flagship, provider: "", fallbackModels: [], effort: "high", instruction: "" },
        worker: {
          enabled: true,
          model: coder,
          provider: "",
          fallbackModels: flagship !== coder ? [flagship] : [],
          effort: "medium",
          instruction: "",
        },
        reviewer: { enabled: false, model: flagship, provider: "", fallbackModels: [], effort: "medium", instruction: "" },
        fast: { enabled: true, model: fast, provider: "", fallbackModels: [], effort: "low", instruction: "" },
      })
    } else if (kind === "work_review") {
      setMode("smart_stages")
      if (!name && !editingId) {
        setName(L("Кодер + Ревьюер", "Coder + Reviewer"))
        if (!patternTouched) setPattern("deep")
      }
      setDescription(L("Исполнитель делает задачу, затем Проверяющий аудирует результат", "Worker executes the task, then Reviewer audits the result"))
      setRoles({
        planner: { enabled: false, model: flagship, provider: "", fallbackModels: [], effort: "high", instruction: "" },
        worker: { enabled: true, model: coder, provider: "", fallbackModels: [], effort: "medium", instruction: "" },
        reviewer: { enabled: true, model: flagship, provider: "", fallbackModels: [], effort: "high", instruction: "" },
        fast: { enabled: false, model: fast, provider: "", fallbackModels: [], effort: "low", instruction: "" },
      })
    } else {
      setMode("single_chain")
      if (!name && !editingId) {
        setName(L("Резервный пул", "Fallback pool"))
        if (!patternTouched) setPattern("auto")
      }
      setDescription(L("Единая цепочка с автоматическим переключением на резервные модели", "Single chain with automatic failover to fallback models"))
      const extras = realModels
        .map((m) => m.id)
        .filter((id) => id !== flagship)
        .slice(0, 3)
      setRoles({
        planner: { enabled: false, model: flagship, provider: "", fallbackModels: [], effort: "high", instruction: "" },
        worker: { enabled: true, model: flagship, provider: "", fallbackModels: extras, effort: "", instruction: "" },
        reviewer: { enabled: false, model: flagship, provider: "", fallbackModels: [], effort: "medium", instruction: "" },
        fast: { enabled: false, model: fast, provider: "", fallbackModels: [], effort: "low", instruction: "" },
      })
    }
  }

  function copy(id: string, text: string) {
    navigator.clipboard.writeText(text)
    setCopiedId(id)
    setTimeout(() => setCopiedId(null), 1500)
  }

  function startEditRoute(r: ModelRouteRule) {
    setEditingId(r.id)
    setName(r.name)
    setPattern(r.pattern)
    setPatternTouched(true)
    setMatchType(r.matchType)
    setStrategy(r.strategy)
    const isGraph = r.orchestrator?.mode === "graph" && Boolean(r.orchestrator.graph?.nodes?.length)
    setMode(isGraph ? "graph" : r.orchestrator?.mode || "single_chain")
    setEditorMode(isGraph ? "graph" : "simple")
    const draftedRoles = routeToRolesDraft(r, realModels[0]?.id || r.targetModel)
    setRoles(draftedRoles)
    setGraphDraft(
      isGraph && r.orchestrator?.graph
        ? r.orchestrator.graph
        : rolesDraftToGraph(draftedRoles, r.orchestrator?.mode || "smart_stages")
    )
    setDescription(r.orchestrator?.description || "")
    setIsBackgroundDowngrade(r.isBackgroundDowngrade)
    setOpenRolePicker(null)
  }

  function resetConstructor() {
    setEditingId(null)
    setName("")
    setPattern("")
    setPatternTouched(false)
    setMatchType("exact")
    setStrategy("highest_quota")
    setMode("smart_stages")
    setEditorMode("simple")
    setDescription("")
    setRoles(createDefaultRoles(realModels[0]?.id || "", realModels[1]?.id || ""))
    setGraphDraft(buildGraphTemplate("smart_balanced", realModels))
    setIsBackgroundDowngrade(false)
    setOpenRolePicker(null)
    setOpenInstructions({ planner: false, worker: false, reviewer: false, fast: false })
  }

  function updateRole(role: OrchestratorRoleId, patch: Partial<RoleDraftState>) {
    setRoles((prev) => ({
      ...prev,
      [role]: { ...prev[role], ...patch },
    }))
  }

  function addRoleFallback(role: OrchestratorRoleId, modelId: string) {
    const clean = modelId.trim()
    if (!clean) return
    setRoles((prev) => {
      const cur = prev[role]
      if (cur.model === clean || cur.fallbackModels.includes(clean)) return prev
      return {
        ...prev,
        [role]: { ...cur, fallbackModels: [...cur.fallbackModels, clean] },
      }
    })
    setRoleSearch("")
    setOpenRolePicker(null)
  }

  function moveRoleFallback(role: OrchestratorRoleId, index: number, dir: -1 | 1) {
    setRoles((prev) => {
      const list = [...prev[role].fallbackModels]
      const nextIdx = index + dir
      if (nextIdx < 0 || nextIdx >= list.length) return prev
      const [item] = list.splice(index, 1)
      list.splice(nextIdx, 0, item)
      return { ...prev, [role]: { ...prev[role], fallbackModels: list } }
    })
  }

  function removeRoleFallback(role: OrchestratorRoleId, modelId: string) {
    setRoles((prev) => ({
      ...prev,
      [role]: {
        ...prev[role],
        fallbackModels: prev[role].fallbackModels.filter((x) => x !== modelId),
      },
    }))
  }

  function getFilteredRoleModels(role: OrchestratorRoleId, kind: "primary" | "fallback"): UnifiedModel[] {
    const q = roleSearch.trim().toLowerCase()
    const cur = roles[role]
    const list = realModels.filter((o) => {
      if (kind === "fallback" && (o.id === cur.model || cur.fallbackModels.includes(o.id))) {
        return false
      }
      if (!q) return true
      return (
        o.id.toLowerCase().includes(q) ||
        o.displayName.toLowerCase().includes(q) ||
        o.providers.some((p) => p.toLowerCase().includes(q))
      )
    })
    // Pin currently selected model at the top for primary pickers
    if (kind === "primary" && cur.model) {
      const idx = list.findIndex((m) => m.id === cur.model)
      if (idx > 0) return [list[idx], ...list.slice(0, idx), ...list.slice(idx + 1)]
    }
    return list
  }

  async function handleSaveOrchestrator() {
    const firstGraphModel = graphDraft.nodes.find(
      (n) => (n.kind === "model" || n.kind === "synthesizer") && n.model?.trim()
    )
    const primaryTarget = editorMode === "graph" ? firstGraphModel?.model?.trim() || "" : roles.worker.model.trim()
    if (!name.trim() || !pattern.trim() || !primaryTarget) return
    setSaving(true)
    try {
      const buildRolePayload = (role: OrchestratorRoleId): OrchestratorRoleConfig | undefined => {
        const r = roles[role]
        if (role !== "worker" && (mode === "single_chain" || !r.enabled || !r.model.trim())) {
          return undefined
        }
        return {
          enabled: true,
          model: r.model.trim(),
          ...(r.provider.trim() ? { provider: r.provider.trim() } : {}),
          fallbackModels: r.fallbackModels.filter((x) => x && x !== r.model.trim()),
          ...(r.effort ? { effort: r.effort } : {}),
          ...(r.instruction.trim() ? { instruction: r.instruction.trim() } : {}),
        }
      }

      const workerCfg =
        editorMode === "graph"
          ? {
              enabled: true,
              model: primaryTarget,
              ...(firstGraphModel?.provider ? { provider: firstGraphModel.provider } : {}),
              fallbackModels: Array.from(
                new Set(
                  graphDraft.nodes
                    .filter((n) => (n.kind === "model" || n.kind === "synthesizer") && n.model)
                    .map((n) => (n.provider ? `${n.provider}:${n.model}` : n.model!))
                    .filter((m) => m !== primaryTarget)
                )
              ),
              ...(firstGraphModel?.effort ? { effort: firstGraphModel.effort } : {}),
              ...(firstGraphModel?.taskPrompt ? { instruction: firstGraphModel.taskPrompt } : {}),
            }
          : buildRolePayload("worker")!
      const plannerCfg = editorMode === "graph" ? undefined : buildRolePayload("planner")
      const reviewerCfg = editorMode === "graph" ? undefined : buildRolePayload("reviewer")
      const fastCfg = editorMode === "graph" ? undefined : buildRolePayload("fast")

      const orchestrator: OrchestratorSchema = {
        mode: editorMode === "graph" ? "graph" : mode === "graph" ? "smart_stages" : mode,
        uiMode: editorMode,
        description: description.trim(),
        roles: {
          worker: workerCfg,
          ...(plannerCfg ? { planner: plannerCfg } : {}),
          ...(reviewerCfg ? { reviewer: reviewerCfg } : {}),
          ...(fastCfg ? { fast: fastCfg } : {}),
        },
        ...(editorMode === "graph" ? { graph: graphDraft } : {}),
      }

      await client.post("/api/model-routes", {
        ...(editingId ? { id: editingId } : {}),
        name: name.trim(),
        pattern: pattern.trim(),
        matchType,
        strategy,
        targetModel: workerCfg.model,
        fallbackModels: workerCfg.fallbackModels || [],
        orchestrator,
        isBackgroundDowngrade,
      })
      resetConstructor()
      toast.success(
        editingId
          ? L("Схема оркестратора обновлена", "Orchestrator schema updated")
          : L("Схема оркестратора создана", "Orchestrator schema created")
      )
      await load()
    } catch (err) {
      toast.error(err, L("Не удалось сохранить схему оркестратора", "Failed to save orchestrator schema"))
    } finally {
      setSaving(false)
    }
  }

  const isLocalConnection = /^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?(\/|$)/i.test(client.baseUrl)
  const primaryLanUrl = isLocalConnection ? dockerStatus?.lanUrls?.[0] || null : null
  const base = (
    snippetScope === "lan" && isLocalConnection && dockerStatus?.lanExposed && primaryLanUrl
      ? primaryLanUrl
      : client.baseUrl
  ).replace(/\/+$/, "")
  const snippets = [
    {
      id: "claude",
      title: "Claude Code CLI (Anthropic Protocol)",
      code: `export ANTHROPIC_BASE_URL="${base}"\nexport ANTHROPIC_API_KEY="<YOUR_API_KEY>"\nexport ANTHROPIC_MODEL="auto"\nexport ANTHROPIC_SMALL_FAST_MODEL="auto"\nclaude`,
    },
    {
      id: "openai",
      title: "OpenAI / Codex / Cursor / Cherry Studio",
      code: `Base URL: ${base}/v1\nAPI Key:  <YOUR_API_KEY>\nModel:    auto`,
    },
    {
      id: "curl",
      title: L("Быстрый тест cURL", "Quick cURL test"),
      code: `curl ${base}/v1/models \\\n  -H "Authorization: Bearer <YOUR_API_KEY>"`,
    },
  ]

  const sortedCatalogModels = useMemo(() => {
    const q = catalogSearch.trim().toLowerCase()
    const filtered = q
      ? realModels.filter(
          (m) =>
            m.id.toLowerCase().includes(q) ||
            m.displayName.toLowerCase().includes(q) ||
            m.providers.some((p) => p.toLowerCase().includes(q))
        )
      : realModels
    const dir = catalogSortDir === "asc" ? 1 : -1
    return [...filtered].sort((a, b) => {
      if (catalogSort === "id") return a.id.localeCompare(b.id) * dir
      if (catalogSort === "providers")
        return a.providers.join(",").localeCompare(b.providers.join(",")) * dir
      if (catalogSort === "accounts") return (a.accountsReady - b.accountsReady) * dir
      return (a.avgQuotaPct - b.avgQuotaPct) * dir
    })
  }, [realModels, catalogSearch, catalogSort, catalogSortDir])

  function toggleCatalogSort(col: typeof catalogSort) {
    if (catalogSort === col) {
      setCatalogSortDir((d) => (d === "desc" ? "asc" : "desc"))
    } else {
      setCatalogSort(col)
      setCatalogSortDir(col === "id" || col === "providers" ? "asc" : "desc")
    }
  }

  if (loading && realModels.length === 0) {
    return (
      <BootSplash
        variant="panel"
        title={L("API Шлюз и оркестраторы", "API Gateway & Orchestrators")}
        subtitle={L("Загрузка моделей и маршрутов...", "Loading models and routes...")}
        className="h-full"
      />
    )
  }

  return (
    <div className="h-full overflow-y-auto p-3.5 sm:p-6 space-y-5 sm:space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-lg sm:text-xl font-bold text-white tracking-tight">
          {L("API Шлюз и оркестраторы", "API Gateway & Orchestrators")}
        </h1>
        {dockerStatus?.lanExposed && primaryLanUrl && (
          <div className="inline-flex rounded-xl border border-white/[0.08] bg-[#0b0c12] p-0.5 text-[11px]">
            <button
              type="button"
              onClick={() => setSnippetScope("local")}
              className={`px-2.5 py-1 rounded-lg transition cursor-pointer ${
                snippetScope === "local" ? "bg-white/[0.12] text-white font-medium" : "text-zinc-400 hover:text-zinc-200"
              }`}
            >
              Localhost
            </button>
            <button
              type="button"
              onClick={() => setSnippetScope("lan")}
              className={`px-2.5 py-1 rounded-lg transition cursor-pointer ${
                snippetScope === "lan" ? "bg-white/[0.12] text-white font-medium" : "text-zinc-400 hover:text-zinc-200"
              }`}
            >
              LAN ({primaryLanUrl.replace(/^https?:\/\//, "")})
            </button>
          </div>
        )}
      </div>

      {/* Local Docker LAN Port-Forwarding Bar (Desktop App + Local Engine) */}
      {window.lessgravityDesktop && isLocalConnection && dockerStatus && isAdmin && (
        <div className="rounded-2xl border border-white/[0.08] bg-[#11131d]/90 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-8 h-8 rounded-xl bg-white/[0.05] border border-white/[0.08] flex items-center justify-center shrink-0">
              <Globe className={`w-4 h-4 ${dockerStatus.lanExposed ? "text-emerald-400" : "text-zinc-400"}`} />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-xs font-semibold text-white">
                  {L("Проброс порта API в сеть", "Expose API port on LAN")}
                </span>
                <span
                  className={`text-[10px] font-mono px-1.5 py-0.5 rounded-md border ${
                    dockerStatus.lanExposed
                      ? "bg-emerald-500/10 border-emerald-500/30 text-emerald-300"
                      : "bg-white/[0.04] border-white/[0.08] text-zinc-400"
                  }`}
                >
                  {dockerStatus.lanExposed
                    ? `0.0.0.0:${dockerStatus.port || 8787}`
                    : `127.0.0.1:${dockerStatus.port || 8787}`}
                </span>
              </div>
              {dockerStatus.lanExposed && dockerStatus.lanUrls && dockerStatus.lanUrls.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5 mt-1.5">
                  {dockerStatus.lanUrls.map((u) => (
                    <button
                      key={u}
                      type="button"
                      onClick={() => copy(`lan:${u}`, u)}
                      className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-lg bg-[#090a10] border border-white/[0.08] hover:border-white/[0.18] text-[11px] font-mono text-zinc-200 transition cursor-pointer"
                      title={L("Скопировать сетевой адрес", "Copy network address")}
                    >
                      <span>{u}</span>
                      {copiedId === `lan:${u}` ? (
                        <Check className="w-3 h-3 text-emerald-400" />
                      ) : (
                        <Copy className="w-3 h-3 text-zinc-400" />
                      )}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>

          <button
            type="button"
            disabled={togglingLan || !dockerStatus.daemonRunning}
            onClick={handleToggleLanExposure}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-xs font-medium transition cursor-pointer disabled:opacity-40 ${
              dockerStatus.lanExposed
                ? "bg-emerald-500/15 border-emerald-500/35 text-emerald-200 hover:bg-emerald-500/20"
                : "bg-white/[0.06] border-white/[0.12] text-zinc-200 hover:bg-white/[0.1]"
            }`}
          >
            {togglingLan && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
            {dockerStatus.lanExposed ? L("Открыт в LAN", "Exposed on LAN") : L("Открыть в LAN", "Expose on LAN")}
          </button>
        </div>
      )}

      {/* Integration Snippets */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        {snippets.map((s) => (
          <PanelCard
            key={s.id}
            title={s.title}
            action={
              <button
                type="button"
                onClick={() => copy(s.id, s.code)}
                className="p-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-zinc-300 cursor-pointer"
              >
                {copiedId === s.id ? (
                  <Check className="w-3.5 h-3.5 text-emerald-400" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
              </button>
            }
          >
            <pre className="rounded-xl bg-[#090a10] border border-white/[0.07] p-3 text-[11px] font-mono text-cyan-200 overflow-x-auto whitespace-pre-wrap">
              {s.code}
            </pre>
          </PanelCard>
        ))}
      </div>

      {/* Orchestrator Schema Builder */}
      <PanelCard title={L("Схемы оркестраторов", "Orchestrator schemas")}>
        {/* Existing Orchestrator Schemas List */}
        {routes.length > 0 && (
          <div className="space-y-2.5 mb-5 max-h-[420px] overflow-y-auto pr-1">
            {routes.map((r) => {
              const isEditing = editingId === r.id
              const canModify = isAdmin || r.ownerUserId === currentUserId
              const orch = r.orchestrator
              const orchMode = orch?.mode || "single_chain"
              const isGraphRoute = orchMode === "graph" && Boolean(orch?.graph?.nodes?.length)
              const modeMeta = isGraphRoute
                ? {
                    title: L(
                      `Блоки (${orch?.graph?.nodes.length || 0} бл. · ${orch?.graph?.edges.length || 0} св.)`,
                      `Blocks (${orch?.graph?.nodes.length || 0} nodes · ${orch?.graph?.edges.length || 0} edges)`
                    ),
                  }
                : modeOptions.find((m) => m.id === orchMode) || modeOptions[2]
              const displayRoles: Array<{ role: OrchestratorRoleId; cfg: OrchestratorRoleConfig }> =
                orch?.roles
                  ? (["fast", "planner", "worker", "reviewer"] as OrchestratorRoleId[])
                      .filter((id) => {
                        const c = orch.roles[id]
                        if (!c || !c.enabled) return false
                        if (orchMode === "single_chain" && id !== "worker") return false
                        return true
                      })
                      .map((id) => ({ role: id, cfg: orch.roles[id]! }))
                  : [
                      {
                        role: "worker",
                        cfg: {
                          enabled: true,
                          model: r.targetModel,
                          fallbackModels: r.fallbackModels,
                        },
                      },
                    ]

              return (
                <div
                  key={r.id}
                  className={`rounded-xl border px-4 py-3 transition ${
                    isEditing
                      ? "border-violet-500/50 bg-violet-500/[0.08]"
                      : "border-white/[0.07] bg-[#0b0c12] hover:border-white/[0.14]"
                  }`}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="space-y-2 min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <Workflow className="w-3.5 h-3.5 text-violet-400 shrink-0" />
                        <span className="text-xs font-semibold text-white">{r.name}</span>
                        <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-200 border border-amber-500/30">
                          {r.pattern}
                        </span>
                        {r.matchType === "exact" && (
                          <span className="text-[10px] px-1.5 py-0.5 rounded bg-violet-500/20 text-violet-200 border border-violet-500/30">
                            {L("Оркестратор в чате", "Chat orchestrator")}
                          </span>
                        )}
                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-cyan-500/15 text-cyan-200 border border-cyan-500/25">
                          {modeMeta.title}
                        </span>
                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-white/[0.06] text-zinc-400">
                          {r.ownerUserId ? L("Личный", "Personal") : L("Общий", "Shared")}
                        </span>
                        <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-indigo-500/15 text-indigo-300">
                          {r.strategy === "highest_quota"
                            ? L("Макс. квота", "Highest quota")
                            : r.strategy === "tiered_priority"
                              ? L("По порядку", "Priority order")
                              : r.strategy === "round_robin"
                                ? "Round Robin"
                                : L("Мин. задержка", "Lowest latency")}
                        </span>
                      </div>

                      {orch?.description && (
                        <div className="text-[11px] text-zinc-400">{orch.description}</div>
                      )}

                      {/* Role Pipeline OR Visual Graph Blocks Preview */}
                      {isGraphRoute && orch?.graph ? (
                        <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                          {orch.graph.nodes
                            .filter((n) => n.kind !== "input")
                            .map((n, idx) => (
                              <span key={n.id} className="inline-flex items-center gap-1.5">
                                {idx > 0 && <span className="text-zinc-600 font-mono">→</span>}
                                <span
                                  className={`inline-flex items-center gap-1.5 px-2 py-1 rounded-lg border ${
                                    n.kind === "balancer"
                                      ? "bg-cyan-500/15 text-cyan-200 border-cyan-500/30"
                                      : n.kind === "router"
                                        ? "bg-amber-500/15 text-amber-200 border-amber-500/30"
                                        : n.kind === "synthesizer"
                                          ? "bg-fuchsia-500/15 text-fuchsia-200 border-fuchsia-500/30"
                                          : "bg-violet-500/15 text-violet-200 border-violet-500/30"
                                  }`}
                                >
                                  <span className="font-medium">{n.label}</span>
                                  {n.model && (
                                    <span className="font-mono font-semibold text-white">
                                      {n.provider ? `${n.provider}:` : ""}
                                      {n.model}
                                    </span>
                                  )}
                                  {n.loadWeight && n.kind === "model" && (
                                    <span className="text-[9px] font-mono px-1 rounded bg-black/30 text-cyan-200">
                                      {n.loadWeight}%
                                    </span>
                                  )}
                                </span>
                              </span>
                            ))}
                        </div>
                      ) : (
                      <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                        {displayRoles.map(({ role, cfg }, idx) => {
                          const meta = roleMeta[role]
                          const fbCount = cfg.fallbackModels?.length || 0
                          return (
                            <span key={role} className="inline-flex items-center gap-1.5">
                              {idx > 0 && <span className="text-zinc-600 font-mono">→</span>}
                              <span
                                className={`inline-flex items-center gap-1.5 px-2 py-1 rounded-lg border ${meta.badgeClass}`}
                              >
                                <RoleIcon role={role} className="w-3 h-3 shrink-0" />
                                <span className="font-medium">{meta.label}:</span>
                                <span className="font-mono font-semibold text-white">
                                  {cfg.provider ? `${cfg.provider}:` : ""}
                                  {cfg.model}
                                </span>
                                {cfg.effort && (
                                  <span className="text-[9px] font-mono px-1 rounded bg-black/30 text-zinc-200">
                                    {cfg.effort}
                                  </span>
                                )}
                                {fbCount > 0 && (
                                  <span className="text-[9px] font-mono text-zinc-300/80">
                                    +{fbCount} {L("рез.", "fb")}
                                  </span>
                                )}
                              </span>
                            </span>
                          )
                        })}
                      </div>
                      )}
                    </div>

                    {canModify && (
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => startEditRoute(r)}
                          className="p-1.5 rounded-lg text-zinc-400 hover:text-violet-300 hover:bg-violet-500/15 cursor-pointer"
                          title={L("Редактировать схему", "Edit schema")}
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            try {
                              await client.del(`/api/model-routes/${r.id}`)
                              if (editingId === r.id) resetConstructor()
                              toast.success(L("Схема оркестратора удалена", "Orchestrator schema deleted"))
                              await load()
                            } catch (err) {
                              toast.error(err, L("Не удалось удалить схему", "Failed to delete schema"))
                            }
                          }}
                          className="p-1.5 rounded-lg text-zinc-500 hover:text-rose-400 hover:bg-rose-500/10 cursor-pointer"
                          title={L("Удалить схему", "Delete schema")}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              )
            })}
          </div>
        )}

        {loading && realModels.length === 0 ? (
          <BootSplash
            variant="compact"
            title={L("Маршруты моделей", "Model routes")}
            subtitle={L("Загрузка моделей и профилей...", "Loading models and profiles...")}
          />
        ) : realModels.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-white/[0.12] bg-[#0b0c12] p-8 text-center space-y-3">
            <KeyRound className="w-7 h-7 text-zinc-500 mx-auto" />
            <div className="text-sm font-medium text-zinc-200">{L("Нет подключённых моделей", "No connected models")}</div>
            {onGoToAccounts && (
              <button
                type="button"
                onClick={onGoToAccounts}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-violet-600 hover:bg-violet-500 text-xs font-semibold text-white cursor-pointer"
              >
                {L("Перейти во вкладку «Аккаунты» →", "Go to Accounts →")}
              </button>
            )}
          </div>
        ) : (
          <div className="rounded-2xl border border-violet-500/25 bg-[#0c0d16] p-4 space-y-4">
            {/* Constructor Header + Mode Toggle (Simple vs Visual Blocks) + Quick Templates */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2.5 flex-wrap">
                <div className="flex items-center gap-2">
                  <Sparkles className="w-4 h-4 text-violet-400" />
                  <span className="text-xs font-semibold text-white">
                    {editingId
                      ? L(`Редактирование оркестратора: ${name || editingId}`, `Editing orchestrator: ${name || editingId}`)
                      : L("Конструктор схемы оркестратора", "Orchestrator schema builder")}
                  </span>
                </div>
                {/* Simple Mode vs Visual Block Graph Switcher */}
                <div className="inline-flex items-center rounded-xl border border-white/[0.1] bg-[#090a10] p-0.5 text-[11px]">
                  <button
                    type="button"
                    onClick={() => {
                      setEditorMode("simple")
                      if (mode === "graph") setMode("smart_stages")
                    }}
                    className={`px-2.5 py-1 rounded-lg font-medium transition cursor-pointer ${
                      editorMode === "simple"
                        ? "bg-violet-600/35 text-white border border-violet-500/45"
                        : "text-zinc-400 hover:text-zinc-200 border border-transparent"
                    }`}
                  >
                    {L("Упрощённый", "Simplified")}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      if (editorMode !== "graph") {
                        setGraphDraft((prev) =>
                          prev.nodes.some((n) => n.model)
                            ? prev
                            : rolesDraftToGraph(roles, mode)
                        )
                      }
                      setEditorMode("graph")
                      setMode("graph")
                    }}
                    className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg font-medium transition cursor-pointer ${
                      editorMode === "graph"
                        ? "bg-cyan-600/30 text-cyan-100 border border-cyan-500/45"
                        : "text-zinc-400 hover:text-zinc-200 border border-transparent"
                    }`}
                  >
                    <Workflow className="w-3 h-3" />
                    <span>{L("Визуальные блоки", "Visual blocks")}</span>
                  </button>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                {editorMode === "simple" && (
                  <>
                    <span className="text-[10px] text-zinc-500 mr-0.5">{L("Шаблоны:", "Templates:")}</span>
                    {(
                      [
                        ["full", L("Полный (4 роли)", "Full (4 roles)")],
                        ["plan_work", L("План + Код", "Plan + Code")],
                        ["work_review", L("Код + Ревью", "Code + Review")],
                        ["chain", L("Цепочка", "Chain")],
                      ] as const
                    ).map(([tplId, tplLabel]) => (
                      <button
                        key={tplId}
                        type="button"
                        onClick={() => applyTemplate(tplId)}
                        className="text-[10px] px-2 py-1 rounded-lg bg-white/[0.05] hover:bg-violet-500/20 border border-white/[0.08] hover:border-violet-500/35 text-zinc-300 hover:text-violet-100 cursor-pointer transition"
                      >
                        {tplLabel}
                      </button>
                    ))}
                  </>
                )}
                {editingId && (
                  <button
                    type="button"
                    onClick={resetConstructor}
                    className="ml-1 text-[11px] text-zinc-400 hover:text-white inline-flex items-center gap-1 cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" /> {L("Отмена", "Cancel")}
                  </button>
                )}
              </div>
            </div>

            {/* Metadata Row */}
            <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
              <div>
                <label className="block text-[11px] text-zinc-400 mb-1">
                  {L("1. Название оркестратора", "1. Orchestrator name")}
                </label>
                <input
                  value={name}
                  onChange={(e) => {
                    const nextName = e.target.value
                    setName(nextName)
                    if (!patternTouched && !editingId) {
                      setPattern(slugifyProfileId(nextName))
                    }
                  }}
                  placeholder={L("Напр. Инженерный оркестратор", "e.g. Engineering orchestrator")}
                  className="w-full rounded-xl bg-[#090a10] border border-white/[0.1] px-3 py-2 text-xs text-zinc-100 focus:outline-none focus:border-violet-500/60"
                />
              </div>

              <div>
                <label className="block text-[11px] text-zinc-400 mb-1">
                  {L("2. ID в чате / API", "2. Chat / API ID")}
                </label>
                <input
                  value={pattern}
                  onChange={(e) => {
                    setPattern(e.target.value)
                    setPatternTouched(true)
                  }}
                  placeholder="orchestrator / coding / auto"
                  className="w-full rounded-xl bg-[#090a10] border border-white/[0.1] px-3 py-2 text-xs font-mono text-amber-200 focus:outline-none focus:border-violet-500/60"
                />
                <div className="flex flex-wrap gap-1 mt-1.5">
                  {PATTERN_PRESETS.map((pr) => (
                    <button
                      key={pr.label}
                      type="button"
                      onClick={() => {
                        setPattern(pr.pattern)
                        setPatternTouched(true)
                        setMatchType(pr.matchType)
                        if (!name) {
                          setName(
                            pr.label === "orchestrator"
                              ? L("Оркестратор", "Orchestrator")
                              : pr.label === "coding"
                                ? L("Coding Оркестратор", "Coding Orchestrator")
                                : pr.label === "deep"
                                  ? "Deep Research"
                                  : pr.label === "fast"
                                    ? "Fast"
                                    : "Auto"
                          )
                        }
                      }}
                      className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-white/[0.05] hover:bg-violet-500/20 text-zinc-400 hover:text-violet-200 cursor-pointer"
                    >
                      {pr.label}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className="block text-[11px] text-zinc-400 mb-1">{L("Тип совпадения", "Match type")}</label>
                <select
                  value={matchType}
                  onChange={(e) => setMatchType(e.target.value as "exact" | "prefix" | "regex")}
                  className="w-full rounded-xl bg-[#090a10] border border-white/[0.1] px-3 py-2 text-xs text-zinc-100"
                >
                  <option value="exact">{L("exact (чат + API)", "exact (chat + API)")}</option>
                  <option value="prefix">prefix</option>
                  <option value="regex">regex</option>
                </select>
              </div>

              <div>
                <label className="block text-[11px] text-zinc-400 mb-1">{L("Балансировка пула роли", "Role pool balancing")}</label>
                <select
                  value={strategy}
                  onChange={(e) => setStrategy(e.target.value as ModelRouteRule["strategy"])}
                  className="w-full rounded-xl bg-[#090a10] border border-white/[0.1] px-3 py-2 text-xs text-zinc-100"
                >
                  <option value="highest_quota">{L("Макс. квота", "Highest quota")}</option>
                  <option value="tiered_priority">{L("По порядку", "Priority order")}</option>
                  <option value="round_robin">Round Robin</option>
                  <option value="lowest_latency">{L("Мин. задержка", "Lowest latency")}</option>
                </select>
              </div>
            </div>

            {/* Optional Description */}
            <div>
              <input
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder={L("Краткое описание схемы (опционально)...", "Short schema description (optional)...")}
                className="w-full rounded-xl bg-[#090a10] border border-white/[0.08] px-3 py-1.5 text-xs text-zinc-200 placeholder:text-zinc-500 focus:outline-none focus:border-violet-500/50"
              />
            </div>

            {/* Visual Block Graph Mode OR Simplified Roles Mode */}
            {editorMode === "graph" ? (
              <OrchestratorGraphCanvas
                graph={graphDraft}
                models={realModels}
                onChange={setGraphDraft}
              />
            ) : (
            <>
            {/* Execution Mode Selector */}
            <div className="space-y-1.5">
              <label className="block text-[11px] text-zinc-400">{L("3. Режим оркестрации", "3. Orchestration mode")}</label>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
                {modeOptions.map((opt) => {
                  const active = mode === opt.id
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setMode(opt.id)}
                      className={`text-left rounded-xl border p-3 transition cursor-pointer ${
                        active
                          ? "border-violet-500/50 bg-violet-500/15 text-white"
                          : "border-white/[0.08] bg-[#090a10] text-zinc-300 hover:border-white/[0.16]"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold">{opt.title}</span>
                        {active && <Check className="w-3.5 h-3.5 text-violet-300 shrink-0" />}
                      </div>
                      <p className="text-[10px] text-zinc-400 mt-1 leading-snug">{opt.desc}</p>
                    </button>
                  )
                })}
              </div>
            </div>

            {/* 4 Role Cards */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <label className="text-[11px] text-zinc-400">
                  {L("4. Роли оркестратора", "4. Orchestrator roles")} ({realModels.length} {L("мод.", "models")})
                </label>
              </div>

              <div className="grid grid-cols-1 xl:grid-cols-2 gap-3">
                {ROLE_ORDER.map((roleId) => {
                  const meta = roleMeta[roleId]
                  const cfg = roles[roleId]
                  const disabledByMode = mode === "single_chain" && roleId !== "worker"
                  const isActive = !disabledByMode && (meta.required || cfg.enabled)
                  const isPrimaryOpen =
                    openRolePicker?.role === roleId && openRolePicker.kind === "primary"
                  const isFallbackOpen =
                    openRolePicker?.role === roleId && openRolePicker.kind === "fallback"

                  return (
                    <div
                      key={roleId}
                      className={`rounded-xl border p-3.5 space-y-3 transition ${
                        isActive
                          ? `${meta.accentBorder} ${meta.accentBg}`
                          : "border-white/[0.07] bg-[#090a10]/80 opacity-65"
                      }`}
                    >
                      {/* Role Card Header */}
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-start gap-2 min-w-0">
                          <div
                            className={`p-1.5 rounded-lg border ${
                              isActive ? meta.badgeClass : "border-white/[0.08] bg-white/[0.03] text-zinc-500"
                            }`}
                          >
                            <RoleIcon role={roleId} className="w-3.5 h-3.5" />
                          </div>
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              <span className="text-xs font-semibold text-white">{meta.label}</span>
                              {meta.required && (
                                <span className="text-[9px] px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-200 border border-emerald-500/30">
                                  {L("Обязательная", "Required")}
                                </span>
                              )}
                            </div>
                            <p className="text-[10px] text-zinc-400 leading-snug mt-0.5">
                              {disabledByMode
                                ? L("Не используется в режиме «Единая цепочка»", 'Not used in "Single chain" mode')
                                : meta.subtitle}
                            </p>
                          </div>
                        </div>

                        {!meta.required && !disabledByMode && (
                          <button
                            type="button"
                            onClick={() => updateRole(roleId, { enabled: !cfg.enabled })}
                            className={`px-2.5 py-1 rounded-lg text-[10px] font-semibold border transition cursor-pointer shrink-0 ${
                              cfg.enabled
                                ? "bg-violet-600/30 border-violet-400/50 text-violet-100"
                                : "bg-white/[0.04] border-white/[0.1] text-zinc-400 hover:text-zinc-200"
                            }`}
                          >
                            {cfg.enabled ? L("ВКЛ", "ON") : L("ВЫКЛ", "OFF")}
                          </button>
                        )}
                      </div>

                      {isActive && (
                        <>
                          {/* Model + Effort Row */}
                          <div className="grid grid-cols-1 sm:grid-cols-[1fr_130px] gap-2">
                            <div className="relative">
                              <button
                                type="button"
                                onClick={() => {
                                  setRoleSearch("")
                                  setOpenRolePicker(
                                    isPrimaryOpen ? null : { role: roleId, kind: "primary" }
                                  )
                                }}
                                className="w-full flex items-center justify-between gap-2 rounded-xl bg-[#090a10] border border-white/[0.12] hover:border-violet-400/50 px-3 py-2 text-xs cursor-pointer"
                              >
                                <div className="flex items-center gap-1.5 min-w-0">
                                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 shrink-0" />
                                  <span className="font-mono text-zinc-100 truncate">
                                    {cfg.model || L("Выберите модель...", "Select model...")}
                                  </span>
                                </div>
                                <ChevronDown className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
                              </button>

                              {isPrimaryOpen && (
                                <div className="absolute left-0 right-0 top-10 z-50 rounded-2xl border border-white/[0.14] bg-[#131422] shadow-2xl shadow-black/85 overflow-hidden">
                                  <div className="p-2 border-b border-white/[0.08]">
                                    <div className="flex items-center gap-2 rounded-xl border border-white/[0.09] bg-black/40 focus-within:border-white/[0.22] px-2.5 py-1.5 transition-colors">
                                      <Search className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
                                      <input
                                        autoFocus
                                        value={roleSearch}
                                        onChange={(e) => setRoleSearch(e.target.value)}
                                        placeholder={L("Поиск модели...", "Search model...")}
                                        className="flex-1 min-w-0 bg-transparent border-0 text-xs text-zinc-100 placeholder:text-zinc-500 focus:outline-none"
                                      />
                                    </div>
                                  </div>
                                  <div className="max-h-52 overflow-y-auto p-1.5 space-y-1">
                                    {getFilteredRoleModels(roleId, "primary").map((o) => (
                                      <button
                                        key={o.id}
                                        type="button"
                                        onClick={() => {
                                          updateRole(roleId, {
                                            model: o.id,
                                            fallbackModels: cfg.fallbackModels.filter(
                                              (x) => x !== o.id
                                            ),
                                          })
                                          setOpenRolePicker(null)
                                          setRoleSearch("")
                                        }}
                                        className={`w-full text-left px-2.5 py-1.5 rounded-xl flex items-center justify-between gap-2 cursor-pointer ${
                                          cfg.model === o.id
                                            ? "bg-violet-500/20 border border-violet-500/40"
                                            : "hover:bg-white/[0.05] border border-transparent"
                                        }`}
                                      >
                                        <div className="flex items-center gap-1.5 min-w-0">
                                          <span className="text-xs font-mono text-zinc-100 truncate">
                                            {o.id}
                                          </span>
                                          <span className="text-[10px] text-zinc-500 shrink-0">
                                            ({o.accountsReady})
                                          </span>
                                        </div>
                                        <div className="flex items-center gap-1 shrink-0">
                                          {o.providers.slice(0, 2).map((p) => (
                                            <ProviderBadge key={p} provider={p} />
                                          ))}
                                          <div className="w-10">
                                            <QuotaBar pct={o.avgQuotaPct} compact />
                                          </div>
                                        </div>
                                      </button>
                                    ))}
                                  </div>
                                </div>
                              )}
                            </div>

                            <select
                              value={cfg.effort}
                              onChange={(e) =>
                                updateRole(roleId, { effort: e.target.value as EffortLevel | "" })
                              }
                              className="rounded-xl bg-[#090a10] border border-white/[0.12] px-2.5 py-2 text-xs text-zinc-200 focus:outline-none"
                              title={L("Уровень размышлений (Effort) для этой роли", "Reasoning effort level for this role")}
                            >
                              {effortOptions.map((eo) => (
                                <option key={eo.value || "default"} value={eo.value}>
                                  {eo.value ? `⚡ ${eo.label}` : eo.label}
                                </option>
                              ))}
                            </select>
                          </div>

                          {/* Optional Service/Provider Lock for Role */}
                          {(() => {
                            const matchedModel = realModels.find((m) => m.id === cfg.model)
                            const provs = matchedModel?.providers || []
                            if (provs.length <= 1 && !cfg.provider) return null
                            return (
                              <div className="flex items-center gap-2 text-[10.5px]">
                                <span className="text-zinc-500 shrink-0">{L("Сервис:", "Provider:")}</span>
                                <select
                                  value={cfg.provider}
                                  onChange={(e) => updateRole(roleId, { provider: e.target.value })}
                                  className="rounded-lg bg-[#090a10] border border-white/[0.1] px-2 py-1 text-[11px] text-zinc-200 focus:outline-none"
                                >
                                  <option value="">
                                    {L("Любой доступный", "Any available")} ({provs.join(", ") || L("авто", "auto")})
                                  </option>
                                  {Array.from(new Set([...provs, ...(cfg.provider ? [cfg.provider] : [])])).map((p) => (
                                    <option key={p} value={p}>
                                      {p}
                                    </option>
                                  ))}
                                </select>
                              </div>
                            )
                          })()}

                          {/* Fallback Chain for Role */}
                          <div className="flex flex-wrap items-center gap-1.5">
                            {cfg.fallbackModels.map((fb, idx) => (
                              <div
                                key={`${fb}-${idx}`}
                                className="inline-flex items-center gap-1 rounded-lg border border-white/[0.1] bg-[#090a10] pl-2 pr-1 py-0.5 text-[11px]"
                              >
                                <span className="text-[9px] font-mono text-zinc-500">#{idx + 1}</span>
                                <span className="font-mono text-zinc-200 max-w-[140px] truncate">
                                  {fb}
                                </span>
                                <button
                                  type="button"
                                  disabled={idx === 0}
                                  onClick={() => moveRoleFallback(roleId, idx, -1)}
                                  className="p-0.5 text-zinc-500 hover:text-white disabled:opacity-25 cursor-pointer"
                                >
                                  <ArrowLeft className="w-2.5 h-2.5" />
                                </button>
                                <button
                                  type="button"
                                  disabled={idx === cfg.fallbackModels.length - 1}
                                  onClick={() => moveRoleFallback(roleId, idx, 1)}
                                  className="p-0.5 text-zinc-500 hover:text-white disabled:opacity-25 cursor-pointer"
                                >
                                  <ArrowRight className="w-2.5 h-2.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => removeRoleFallback(roleId, fb)}
                                  className="p-0.5 text-zinc-500 hover:text-rose-400 cursor-pointer"
                                >
                                  <X className="w-2.5 h-2.5" />
                                </button>
                              </div>
                            ))}

                            <div className="relative">
                              <button
                                type="button"
                                onClick={() => {
                                  setRoleSearch("")
                                  setOpenRolePicker(
                                    isFallbackOpen ? null : { role: roleId, kind: "fallback" }
                                  )
                                }}
                                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg border border-dashed border-white/[0.18] hover:border-violet-400/60 bg-white/[0.02] hover:bg-violet-500/10 text-[10px] text-zinc-300 hover:text-violet-200 cursor-pointer"
                              >
                                <Plus className="w-3 h-3" /> {L("Резерв", "Fallback")}
                              </button>

                              {isFallbackOpen && (
                                <div className="absolute right-0 sm:left-0 sm:right-auto top-7 z-50 w-72 max-w-[calc(100vw-3rem)] rounded-2xl border border-white/[0.14] bg-[#131422] shadow-2xl shadow-black/85 overflow-hidden">
                                  <div className="p-2 border-b border-white/[0.08]">
                                    <div className="flex items-center gap-2 rounded-xl border border-white/[0.09] bg-black/40 focus-within:border-white/[0.22] px-2.5 py-1.5 transition-colors">
                                      <Search className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
                                      <input
                                        autoFocus
                                        value={roleSearch}
                                        onChange={(e) => setRoleSearch(e.target.value)}
                                        placeholder={L("Добавить резервную модель...", "Add fallback model...")}
                                        className="flex-1 min-w-0 bg-transparent border-0 text-xs text-zinc-100 placeholder:text-zinc-500 focus:outline-none"
                                      />
                                    </div>
                                  </div>
                                  <div className="max-h-48 overflow-y-auto p-1.5 space-y-1">
                                    {getFilteredRoleModels(roleId, "fallback").length === 0 ? (
                                      <div className="p-2.5 text-center text-[11px] text-zinc-500">
                                        {L("Все доступные модели уже добавлены", "All available models already added")}
                                      </div>
                                    ) : (
                                      getFilteredRoleModels(roleId, "fallback").map((o) => (
                                        <button
                                          key={o.id}
                                          type="button"
                                          onClick={() => addRoleFallback(roleId, o.id)}
                                          className="w-full text-left px-2.5 py-1.5 rounded-lg hover:bg-white/[0.06] flex items-center justify-between gap-2 cursor-pointer"
                                        >
                                          <span className="text-xs font-mono text-zinc-100 truncate">
                                            {o.id}
                                          </span>
                                          <span className="text-[10px] text-emerald-300 shrink-0">
                                            {o.avgQuotaPct}%
                                          </span>
                                        </button>
                                      ))
                                    )}
                                  </div>
                                </div>
                              )}
                            </div>

                            <button
                              type="button"
                              onClick={() =>
                                setOpenInstructions((prev) => ({
                                  ...prev,
                                  [roleId]: !prev[roleId],
                                }))
                              }
                              className={`ml-auto inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[10px] transition cursor-pointer ${
                                cfg.instruction.trim()
                                  ? "bg-violet-500/20 text-violet-200 border border-violet-500/30"
                                  : "text-zinc-500 hover:text-zinc-200 hover:bg-white/[0.05]"
                              }`}
                              title={L("Системная инструкция для этой роли", "System instruction for this role")}
                            >
                              <MessageSquareText className="w-3 h-3" />
                              {L("Инструкция", "Instruction")}
                              {openInstructions[roleId] ? (
                                <ChevronUp className="w-3 h-3" />
                              ) : (
                                <ChevronDown className="w-3 h-3" />
                              )}
                            </button>
                          </div>

                          {openInstructions[roleId] && (
                            <textarea
                              rows={2}
                              value={cfg.instruction}
                              onChange={(e) => updateRole(roleId, { instruction: e.target.value })}
                              placeholder={meta.defaultInstruction}
                              className="w-full resize-none rounded-xl bg-[#090a10] border border-white/[0.1] px-2.5 py-2 text-[11px] text-zinc-200 placeholder:text-zinc-600 focus:outline-none focus:border-violet-500/50"
                            />
                          )}
                        </>
                      )}
                    </div>
                  )
                })}
              </div>
            </div>

            {/* Constructor Footer */}
            </>
            )}
            <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-white/[0.07]">
              <label className="flex items-center gap-2 text-xs text-zinc-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={isBackgroundDowngrade}
                  onChange={(e) => setIsBackgroundDowngrade(e.target.checked)}
                  className="accent-violet-500"
                />
                {L("Использовать для фоновых задач", "Use for background tasks")}
              </label>

              <button
                type="button"
                disabled={
                  saving ||
                  !name.trim() ||
                  !pattern.trim() ||
                  (editorMode === "graph"
                    ? !graphDraft.nodes.some((n) => (n.kind === "model" || n.kind === "synthesizer") && n.model?.trim())
                    : !roles.worker.model.trim())
                }
                onClick={handleSaveOrchestrator}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-gradient-to-r from-violet-600 to-indigo-600 hover:from-violet-500 hover:to-indigo-500 disabled:opacity-40 text-xs font-semibold text-white cursor-pointer"
              >
                <Check className="w-3.5 h-3.5" />
                {editingId
                  ? L("Сохранить схему оркестратора", "Save orchestrator schema")
                  : L("Создать схему оркестратора", "Create orchestrator schema")}
              </button>
            </div>
          </div>
        )}
      </PanelCard>

      {/* Unified Live Models Table */}
      <PanelCard
        title={`${L("Доступные модели", "Available models")} (${sortedCatalogModels.length}${sortedCatalogModels.length !== realModels.length ? ` ${L("из", "of")} ${realModels.length}` : ""})`}
        action={
          realModels.length > 0 ? (
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                value={catalogSearch}
                onChange={(e) => setCatalogSearch(e.target.value)}
                placeholder={L("Поиск модели или провайдера...", "Search model or provider...")}
                className="w-52 rounded-xl bg-[#0b0c12] border border-white/[0.08] pl-8 pr-2.5 py-1.5 text-xs text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-violet-500/50"
              />
            </div>
          ) : undefined
        }
      >
        {loading && realModels.length === 0 ? (
          <BootSplash
            variant="compact"
            title={L("Каталог моделей", "Model catalog")}
            subtitle={L("Загрузка доступных моделей...", "Loading available models...")}
          />
        ) : realModels.length === 0 ? (
          <div className="py-8 text-center text-xs text-zinc-500">
            {L(
              "Список пуст — подключите хотя бы один аккаунт во вкладке «Аккаунты».",
              "No models yet — connect at least one account in the Accounts tab."
            )}
          </div>
        ) : (
          <div className="overflow-auto max-h-[420px] pr-1">
            <table className="w-full text-left text-xs">
              <thead className="sticky top-0 bg-[#131422] z-10 shadow-[0_4px_12px_rgba(0,0,0,0.55)]">
                <tr className="border-b border-white/[0.15] text-zinc-300 select-none">
                  <th className="py-2 pr-3">
                    <button
                      type="button"
                      onClick={() => toggleCatalogSort("id")}
                      className="inline-flex items-center gap-1 hover:text-white cursor-pointer"
                    >
                      Model ID
                      {catalogSort === "id" &&
                        (catalogSortDir === "asc" ? (
                          <ArrowUp className="w-3 h-3" />
                        ) : (
                          <ArrowDown className="w-3 h-3" />
                        ))}
                    </button>
                  </th>
                  <th className="py-2 pr-3">
                    <button
                      type="button"
                      onClick={() => toggleCatalogSort("providers")}
                      className="inline-flex items-center gap-1 hover:text-white cursor-pointer"
                    >
                      {L("Провайдеры", "Providers")}
                      {catalogSort === "providers" &&
                        (catalogSortDir === "asc" ? (
                          <ArrowUp className="w-3 h-3" />
                        ) : (
                          <ArrowDown className="w-3 h-3" />
                        ))}
                    </button>
                  </th>
                  <th className="py-2 pr-3">
                    <button
                      type="button"
                      onClick={() => toggleCatalogSort("accounts")}
                      className="inline-flex items-center gap-1 hover:text-white cursor-pointer"
                    >
                      {L("Аккаунтов", "Accounts")}
                      {catalogSort === "accounts" &&
                        (catalogSortDir === "asc" ? (
                          <ArrowUp className="w-3 h-3" />
                        ) : (
                          <ArrowDown className="w-3 h-3" />
                        ))}
                    </button>
                  </th>
                  <th className="py-2">
                    <button
                      type="button"
                      onClick={() => toggleCatalogSort("quota")}
                      className="inline-flex items-center gap-1 hover:text-white cursor-pointer"
                    >
                      {L("Квота", "Quota")}
                      {catalogSort === "quota" &&
                        (catalogSortDir === "asc" ? (
                          <ArrowUp className="w-3 h-3" />
                        ) : (
                          <ArrowDown className="w-3 h-3" />
                        ))}
                    </button>
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.05]">
                {sortedCatalogModels.map((m) => (
                  <tr key={m.id} className="hover:bg-white/[0.02]">
                    <td className="py-2.5 pr-3 font-mono text-zinc-100">
                      <div className="flex items-center gap-2">
                        <span>{m.id}</span>
                        {m.displayName && m.displayName.toLowerCase() !== m.id.toLowerCase() && (
                          <span className="text-[10px] font-sans text-zinc-500">
                            {m.displayName}
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="py-2.5 pr-3">
                      <div className="flex flex-wrap gap-1">
                        {m.providers.map((p) => (
                          <ProviderBadge key={p} provider={p} />
                        ))}
                      </div>
                    </td>
                    <td className="py-2.5 pr-3 font-mono text-zinc-300">
                      {m.accountsReady}/{m.accountsTotal}
                    </td>
                    <td className="py-2.5 font-mono text-emerald-300">{m.avgQuotaPct}%</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </PanelCard>
    </div>
  )
}
