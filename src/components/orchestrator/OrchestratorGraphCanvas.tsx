import { useMemo, useRef, useState } from "react"
import {
  ArrowRight,
  Cpu,
  GitBranch,
  Layers,
  LayoutGrid,
  Play,
  Plus,
  Scale,
  Sparkles,
  Trash2,
  X,
} from "lucide-react"
import { tr, useI18n } from "../../i18n"
import type {
  EffortLevel,
  OrchestratorConditionType,
  OrchestratorGraph,
  OrchestratorGraphEdge,
  OrchestratorGraphNode,
  OrchestratorLoadStrategy,
  OrchestratorNodeKind,
  UnifiedModel,
} from "../../types"

const NODE_WIDTH = 224
const NODE_HEIGHT = 104

const NODE_STYLE_META: Record<
  OrchestratorNodeKind,
  {
    border: string
    bg: string
    badge: string
    icon: typeof Cpu
  }
> = {
  input: {
    border: "border-emerald-500/45",
    bg: "bg-emerald-500/[0.08]",
    badge: "bg-emerald-500/20 text-emerald-200 border-emerald-500/35",
    icon: Play,
  },
  router: {
    border: "border-amber-500/45",
    bg: "bg-amber-500/[0.08]",
    badge: "bg-amber-500/20 text-amber-200 border-amber-500/35",
    icon: GitBranch,
  },
  balancer: {
    border: "border-cyan-500/45",
    bg: "bg-cyan-500/[0.08]",
    badge: "bg-cyan-500/20 text-cyan-200 border-cyan-500/35",
    icon: Scale,
  },
  model: {
    border: "border-violet-500/45",
    bg: "bg-violet-500/[0.09]",
    badge: "bg-violet-500/20 text-violet-200 border-violet-500/35",
    icon: Cpu,
  },
  synthesizer: {
    border: "border-fuchsia-500/45",
    bg: "bg-fuchsia-500/[0.09]",
    badge: "bg-fuchsia-500/20 text-fuchsia-200 border-fuchsia-500/35",
    icon: Layers,
  },
}

function getNodeKindLabel(kind: OrchestratorNodeKind): string {
  switch (kind) {
    case "input":
      return tr("Вход", "Input")
    case "router":
      return tr("Роутер", "Router")
    case "balancer":
      return tr("Балансировщик", "Balancer")
    case "model":
      return tr("Модель", "Model")
    case "synthesizer":
      return tr("Синтезатор", "Synthesizer")
  }
}

function getConditionLabels(): Record<OrchestratorConditionType, string> {
  return {
    default: tr("По умолчанию", "Default"),
    always: tr("Всегда", "Always"),
    simple_chat: tr("Простой чат", "Simple chat"),
    complex_task: tr("Сложная задача", "Complex task"),
    code: tr("Код / файлы", "Code / files"),
    keywords: tr("Ключевые слова", "Keywords"),
    regex: "RegExp",
    long_context: tr("Длинный контекст", "Long context"),
    on_error: tr("При ошибке (резерв)", "On error (fallback)"),
  }
}

function getBalanceLabels(): Record<OrchestratorLoadStrategy, string> {
  return {
    weighted: tr("По весам (% нагрузки)", "Weighted (% load)"),
    round_robin: tr("По очереди (Round Robin)", "Round Robin"),
    highest_quota: tr("Максимум квоты", "Highest quota"),
    tiered_priority: tr("По приоритету", "By priority"),
    lowest_latency: tr("Минимальная задержка", "Lowest latency"),
  }
}

function getEffortOpts(): Array<{ value: EffortLevel | ""; label: string }> {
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

function uid(prefix: string): string {
  return `${prefix}_${Math.random().toString(36).slice(2, 8)}`
}

export function buildGraphTemplate(
  kind: "smart_balanced" | "load_balancer" | "pipeline" | "parallel_experts",
  models: UnifiedModel[]
): OrchestratorGraph {
  const m0 = models[0]
  const m1 = models[1] || m0
  const m2 = models[2] || m1 || m0
  const fastModel =
    models.find((m) => /flash|haiku|mini|lite|nano/i.test(m.id)) || models[models.length - 1] || m0
  const pickProv = (m?: UnifiedModel) => (m && m.providers.length === 1 ? m.providers[0] : "")

  if (kind === "load_balancer") {
    return {
      nodes: [
        { id: "in", kind: "input", label: tr("Запрос", "Request"), x: 24, y: 150 },
        {
          id: "bal",
          kind: "balancer",
          label: tr("Балансировщик нагрузки", "Load balancer"),
          balanceStrategy: "weighted",
          fanOutMode: "select_one",
          x: 280,
          y: 150,
        },
        {
          id: "m1",
          kind: "model",
          label: tr("Основной пул (60%)", "Primary pool (60%)"),
          roleHint: "worker",
          model: m0?.id || "",
          provider: pickProv(m0),
          loadWeight: 60,
          taskPrompt: tr(
            "Выполняй задачу качественно, проверяй шаги и давай точный ответ.",
            "Complete the task thoroughly, verify each step, and provide an accurate answer."
          ),
          x: 560,
          y: 36,
        },
        {
          id: "m2",
          kind: "model",
          label: tr("Второй сервис (40%)", "Secondary pool (40%)"),
          roleHint: "worker",
          model: m1?.id || m0?.id || "",
          provider: pickProv(m1),
          loadWeight: 40,
          taskPrompt: tr(
            "Выполняй задачу быстро и экономно, сохраняя качество.",
            "Complete the task quickly and efficiently while maintaining quality."
          ),
          x: 560,
          y: 236,
        },
      ],
      edges: [
        { id: "e1", source: "in", target: "bal" },
        { id: "e2", source: "bal", target: "m1", weight: 60, label: "60%" },
        { id: "e3", source: "bal", target: "m2", weight: 40, label: "40%" },
      ],
    }
  }

  if (kind === "pipeline") {
    return {
      nodes: [
        { id: "in", kind: "input", label: tr("Задача", "Task"), x: 24, y: 120 },
        {
          id: "plan",
          kind: "model",
          label: tr("Архитектор / План", "Architect / Plan"),
          roleHint: "planner",
          model: m0?.id || "",
          effort: "high",
          taskPrompt: tr(
            "Разбери задачу, составь чёткий пошаговый план через session_update_plan и выдели риски.",
            "Break down the task, build a clear step-by-step plan via session_update_plan, and call out risks."
          ),
          x: 272,
          y: 120,
        },
        {
          id: "code",
          kind: "model",
          label: tr("Кодер / Реализация", "Coder / Implement"),
          roleHint: "worker",
          model: m1?.id || m0?.id || "",
          effort: "medium",
          taskPrompt: tr(
            "Реализуй утверждённый план в коде шаг за шагом и проверь сборку/тесты.",
            "Implement the approved plan step by step in code and verify build/tests."
          ),
          x: 528,
          y: 120,
        },
        {
          id: "rev",
          kind: "model",
          label: tr("Ревьюер / Финал", "Reviewer / Final"),
          roleHint: "reviewer",
          model: m0?.id || "",
          effort: "high",
          taskPrompt: tr(
            "Проведи финальный аудит изменений, исправь найденные баги и напиши итоговый отчёт.",
            "Run a final audit of the changes, fix any bugs found, and write a final summary."
          ),
          x: 784,
          y: 120,
        },
      ],
      edges: [
        { id: "e1", source: "in", target: "plan" },
        { id: "e2", source: "plan", target: "code", label: tr("План", "Plan") },
        { id: "e3", source: "code", target: "rev", label: tr("Аудит", "Audit") },
      ],
    }
  }

  if (kind === "parallel_experts") {
    return {
      nodes: [
        { id: "in", kind: "input", label: tr("Запрос", "Request"), x: 20, y: 148 },
        {
          id: "fan",
          kind: "balancer",
          label: tr("Параллельный запуск", "Parallel fan-out"),
          fanOutMode: "parallel_synthesize",
          balanceStrategy: "highest_quota",
          x: 268,
          y: 148,
        },
        {
          id: "exp1",
          kind: "model",
          label: tr("Эксперт A (Архитектура)", "Expert A (Architecture)"),
          roleHint: "custom",
          model: m0?.id || "",
          taskPrompt: tr(
            "Проанализируй задачу с точки зрения архитектуры, производительности и масштабируемости.",
            "Analyze the task from the perspective of architecture, performance, and scalability."
          ),
          x: 536,
          y: 36,
        },
        {
          id: "exp2",
          kind: "model",
          label: tr("Эксперт B (Безопасность)", "Expert B (Security)"),
          roleHint: "custom",
          model: m1?.id || m0?.id || "",
          taskPrompt: tr(
            "Найди скрытые риски, edge-кейсы, проблемы безопасности и предложи улучшения.",
            "Identify hidden risks, edge cases, and security issues, and suggest improvements."
          ),
          x: 536,
          y: 236,
        },
        {
          id: "syn",
          kind: "synthesizer",
          label: tr("Синтезатор ответа", "Response synthesizer"),
          roleHint: "reviewer",
          model: m2?.id || m0?.id || "",
          effort: "high",
          taskPrompt: tr(
            "Объедини выводы всех экспертов в один ясный, проверенный и структурированный ответ.",
            "Combine all experts' findings into one clear, verified, well-structured response."
          ),
          x: 816,
          y: 148,
        },
      ],
      edges: [
        { id: "e1", source: "in", target: "fan" },
        { id: "e2", source: "fan", target: "exp1", label: tr("Ветка A", "Branch A") },
        { id: "e3", source: "fan", target: "exp2", label: tr("Ветка B", "Branch B") },
        { id: "e4", source: "exp1", target: "syn" },
        { id: "e5", source: "exp2", target: "syn" },
      ],
    }
  }

  // Default: "smart_balanced"
  return {
    nodes: [
      { id: "in", kind: "input", label: tr("Запрос", "Request"), x: 20, y: 150 },
      { id: "rt", kind: "router", label: tr("Роутер задач", "Task router"), x: 264, y: 150 },
      {
        id: "fast",
        kind: "model",
        label: tr("Быстрый чат", "Fast chat"),
        roleHint: "fast",
        model: fastModel?.id || m0?.id || "",
        effort: "low",
        taskPrompt: tr(
          "Отвечай кратко и по делу на простые вопросы.",
          "Answer simple questions concisely and directly."
        ),
        x: 520,
        y: 28,
      },
      {
        id: "bal",
        kind: "balancer",
        label: tr("Распределение нагрузки", "Load distribution"),
        balanceStrategy: "weighted",
        fanOutMode: "select_one",
        x: 520,
        y: 232,
      },
      {
        id: "w1",
        kind: "model",
        label: tr("Модель 1 (70%)", "Model 1 (70%)"),
        roleHint: "worker",
        model: m0?.id || "",
        loadWeight: 70,
        taskPrompt: tr(
          "Выполняй инженерную задачу шаг за шагом, проверяя результат.",
          "Execute the engineering task step by step and verify the result."
        ),
        x: 788,
        y: 156,
      },
      {
        id: "w2",
        kind: "model",
        label: tr("Модель 2 (30%)", "Model 2 (30%)"),
        roleHint: "worker",
        model: m1?.id || m0?.id || "",
        loadWeight: 30,
        taskPrompt: tr(
          "Выполняй инженерную задачу быстро и надёжно.",
          "Execute the engineering task quickly and reliably."
        ),
        x: 788,
        y: 316,
      },
    ],
    edges: [
      { id: "e1", source: "in", target: "rt" },
      { id: "e2", source: "rt", target: "fast", conditionType: "simple_chat", label: tr("Простой чат", "Simple chat") },
      { id: "e3", source: "rt", target: "bal", conditionType: "default", label: tr("Сложные задачи", "Complex tasks") },
      { id: "e4", source: "bal", target: "w1", weight: 70, label: "70%" },
      { id: "e5", source: "bal", target: "w2", weight: 30, label: "30%" },
    ],
  }
}

function autoLayoutGraph(graph: OrchestratorGraph): OrchestratorGraph {
  const depth = new Map<string, number>()
  const incoming = new Map<string, number>()
  const outgoing = new Map<string, string[]>()
  for (const n of graph.nodes) {
    incoming.set(n.id, 0)
    outgoing.set(n.id, [])
  }
  for (const e of graph.edges) {
    outgoing.get(e.source)?.push(e.target)
    incoming.set(e.target, (incoming.get(e.target) || 0) + 1)
  }
  const queue: string[] = graph.nodes
    .filter((n) => n.kind === "input" || (incoming.get(n.id) || 0) === 0)
    .map((n) => n.id)
  for (const id of queue) depth.set(id, 0)
  while (queue.length > 0) {
    const cur = queue.shift()!
    const d = depth.get(cur) || 0
    for (const nxt of outgoing.get(cur) || []) {
      if ((depth.get(nxt) ?? -1) < d + 1 && d < 10) {
        depth.set(nxt, d + 1)
        queue.push(nxt)
      }
    }
  }
  const byCol = new Map<number, OrchestratorGraphNode[]>()
  for (const n of graph.nodes) {
    const col = depth.get(n.id) ?? 1
    const arr = byCol.get(col) || []
    arr.push(n)
    byCol.set(col, arr)
  }
  const nextNodes = graph.nodes.map((n) => {
    const col = depth.get(n.id) ?? 1
    const list = byCol.get(col) || [n]
    const rowIdx = list.indexOf(n)
    return {
      ...n,
      x: 24 + col * 268,
      y: 36 + rowIdx * 150,
    }
  })
  return { nodes: nextNodes, edges: graph.edges }
}

interface OrchestratorGraphCanvasProps {
  graph: OrchestratorGraph
  models: UnifiedModel[]
  onChange: (next: OrchestratorGraph) => void
}

export function OrchestratorGraphCanvas({
  graph,
  models,
  onChange,
}: OrchestratorGraphCanvasProps) {
  const { L } = useI18n()
  const conditionLabels = getConditionLabels()
  const balanceLabels = getBalanceLabels()
  const effortOpts = getEffortOpts()
  const canvasRef = useRef<HTMLDivElement | null>(null)
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(
    () => graph.nodes.find((n) => n.kind === "model")?.id || graph.nodes[0]?.id || null
  )
  const [selectedEdgeId, setSelectedEdgeId] = useState<string | null>(null)
  const [connectingFromId, setConnectingFromId] = useState<string | null>(null)
  const [dragState, setDragState] = useState<{
    nodeId: string
    startClientX: number
    startClientY: number
    origX: number
    origY: number
  } | null>(null)

  const nodeMap = useMemo(() => new Map(graph.nodes.map((n) => [n.id, n])), [graph.nodes])
  const selectedNode = selectedNodeId ? nodeMap.get(selectedNodeId) || null : null
  const selectedEdge = selectedEdgeId ? graph.edges.find((e) => e.id === selectedEdgeId) || null : null

  const allProviders = useMemo(() => {
    const set = new Set<string>()
    for (const m of models) {
      for (const p of m.providers) set.add(p)
    }
    return Array.from(set).sort()
  }, [models])

  const canvasBounds = useMemo(() => {
    let maxX = 960
    let maxY = 440
    for (const n of graph.nodes) {
      maxX = Math.max(maxX, n.x + NODE_WIDTH + 60)
      maxY = Math.max(maxY, n.y + NODE_HEIGHT + 60)
    }
    return { width: maxX, height: maxY }
  }, [graph.nodes])

  function updateNode(id: string, patch: Partial<OrchestratorGraphNode>) {
    onChange({
      ...graph,
      nodes: graph.nodes.map((n) => (n.id === id ? { ...n, ...patch } : n)),
    })
  }

  function updateEdge(id: string, patch: Partial<OrchestratorGraphEdge>) {
    onChange({
      ...graph,
      edges: graph.edges.map((e) => (e.id === id ? { ...e, ...patch } : e)),
    })
  }

  function addNode(kind: OrchestratorNodeKind) {
    const id = uid(kind)
    const count = graph.nodes.length
    const defaultModel = models[0]?.id || ""
    const newNode: OrchestratorGraphNode = {
      id,
      kind,
      label:
        kind === "model"
          ? `${L("Модель", "Model")} #${graph.nodes.filter((n) => n.kind === "model").length + 1}`
          : kind === "balancer"
            ? L("Балансировщик", "Balancer")
            : kind === "router"
              ? L("Роутер условий", "Condition router")
              : kind === "synthesizer"
                ? L("Синтезатор", "Synthesizer")
                : L("Вход", "Input"),
      x: 80 + (count % 4) * 240,
      y: 60 + Math.floor(count / 4) * 140,
      ...(kind === "model" || kind === "synthesizer"
        ? {
            model: defaultModel,
            roleHint: kind === "synthesizer" ? "reviewer" : "worker",
            loadWeight: 50,
            fallbackModels: [],
            taskPrompt: "",
          }
        : {}),
      ...(kind === "balancer" ? { balanceStrategy: "weighted", fanOutMode: "select_one" } : {}),
      enabled: true,
    }
    onChange({
      nodes: [...graph.nodes, newNode],
      edges: graph.edges,
    })
    setSelectedNodeId(id)
    setSelectedEdgeId(null)
  }

  function removeNode(id: string) {
    const target = nodeMap.get(id)
    if (!target || (target.kind === "input" && graph.nodes.filter((n) => n.kind === "input").length <= 1)) {
      return
    }
    onChange({
      nodes: graph.nodes.filter((n) => n.id !== id),
      edges: graph.edges.filter((e) => e.source !== id && e.target !== id),
    })
    if (selectedNodeId === id) setSelectedNodeId(null)
  }

  function connectNodes(sourceId: string, targetId: string) {
    if (!sourceId || !targetId || sourceId === targetId) return
    if (graph.edges.some((e) => e.source === sourceId && e.target === targetId)) return
    const sourceNode = nodeMap.get(sourceId)
    const targetNode = nodeMap.get(targetId)
    const edge: OrchestratorGraphEdge = {
      id: uid("edge"),
      source: sourceId,
      target: targetId,
      ...(sourceNode?.kind === "balancer"
        ? { weight: targetNode?.loadWeight || 50, label: `${targetNode?.loadWeight || 50}%` }
        : sourceNode?.kind === "router"
          ? { conditionType: "default", label: L("По умолчанию", "Default") }
          : {}),
    }
    onChange({
      nodes: graph.nodes,
      edges: [...graph.edges, edge],
    })
    setSelectedEdgeId(edge.id)
    setSelectedNodeId(null)
  }

  function removeEdge(id: string) {
    onChange({
      nodes: graph.nodes,
      edges: graph.edges.filter((e) => e.id !== id),
    })
    if (selectedEdgeId === id) setSelectedEdgeId(null)
  }

  function handlePointerMove(e: React.PointerEvent) {
    if (!dragState) return
    const dx = e.clientX - dragState.startClientX
    const dy = e.clientY - dragState.startClientY
    const nx = Math.max(8, Math.round((dragState.origX + dx) / 8) * 8)
    const ny = Math.max(8, Math.round((dragState.origY + dy) / 8) * 8)
    updateNode(dragState.nodeId, { x: nx, y: ny })
  }

  function handlePointerUp() {
    if (dragState) setDragState(null)
  }

  return (
    <div className="space-y-3">
      {/* Top Toolbar: Add Blocks + Templates + Auto-Layout */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/[0.08] bg-[#090a10] p-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[10px] font-semibold uppercase tracking-wider text-zinc-500 px-1">
            {L("Добавить блок:", "Add block:")}
          </span>
          {(
            [
              ["model", L("Модель", "Model"), "text-violet-300 border-violet-500/30 bg-violet-500/10"],
              ["balancer", L("Балансировщик", "Balancer"), "text-cyan-300 border-cyan-500/30 bg-cyan-500/10"],
              ["router", L("Роутер", "Router"), "text-amber-300 border-amber-500/30 bg-amber-500/10"],
              ["synthesizer", L("Синтезатор", "Synthesizer"), "text-fuchsia-300 border-fuchsia-500/30 bg-fuchsia-500/10"],
            ] as const
          ).map(([kind, label, cls]) => (
            <button
              key={kind}
              type="button"
              onClick={() => addNode(kind)}
              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border text-[11px] font-medium hover:brightness-125 transition cursor-pointer ${cls}`}
            >
              <Plus className="w-3 h-3" />
              <span>{label}</span>
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[10px] text-zinc-500">{L("Схемы:", "Templates:")}</span>
          {(
            [
              ["smart_balanced", L("Роутер + Баланс", "Router + Balance")],
              ["load_balancer", L("Нагрузка 60/40", "60/40 Split")],
              ["pipeline", L("Пайплайн 3 шага", "3-Step Pipeline")],
              ["parallel_experts", L("Параллель → Синтез", "Parallel → Synth")],
            ] as const
          ).map(([tpl, label]) => (
            <button
              key={tpl}
              type="button"
              onClick={() => {
                const built = buildGraphTemplate(tpl, models)
                onChange(built)
                setSelectedNodeId(built.nodes.find((n) => n.kind === "model")?.id || null)
                setSelectedEdgeId(null)
              }}
              className="px-2 py-1 rounded-lg bg-white/[0.05] hover:bg-violet-500/20 border border-white/[0.08] text-[10.5px] text-zinc-300 hover:text-white cursor-pointer transition"
            >
              {label}
            </button>
          ))}
          <button
            type="button"
            onClick={() => onChange(autoLayoutGraph(graph))}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.1] text-[10.5px] text-zinc-200 cursor-pointer"
            title={L("Выровнять блоки по колонкам", "Auto-align blocks into columns")}
          >
            <LayoutGrid className="w-3 h-3" />
            <span>{L("Выровнять", "Auto-layout")}</span>
          </button>
        </div>
      </div>

      {connectingFromId && (
        <div className="rounded-xl border border-cyan-500/40 bg-cyan-500/12 px-3 py-1.5 text-xs text-cyan-200 flex items-center justify-between gap-2">
          <span>
            {L("Соединение от", "Connecting from")} <strong>{nodeMap.get(connectingFromId)?.label}</strong> →{" "}
            {L(
              "нажмите на левый вход (●) целевого блока или на сам блок",
              "click the left input port (●) or the target block"
            )}
          </span>
          <button
            type="button"
            onClick={() => setConnectingFromId(null)}
            className="px-2 py-0.5 rounded bg-white/10 hover:bg-white/20 text-[11px] cursor-pointer"
          >
            {L("Отмена", "Cancel")}
          </button>
        </div>
      )}

      {/* Main Split: Interactive Visual Canvas + Right Inspector */}
      <div className="grid grid-cols-1 xl:grid-cols-[1fr_320px] gap-3">
        {/* Draggable Node Canvas */}
        <div
          ref={canvasRef}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerLeave={handlePointerUp}
          onClick={() => {
            if (connectingFromId) setConnectingFromId(null)
          }}
          className="relative h-[470px] overflow-auto rounded-2xl border border-white/[0.1] bg-[#08090f] select-none"
          style={{
            backgroundImage:
              "radial-gradient(rgba(255,255,255,0.08) 1px, transparent 1px)",
            backgroundSize: "20px 20px",
          }}
        >
          <div
            className="relative"
            style={{ width: canvasBounds.width, height: canvasBounds.height }}
          >
            {/* SVG Edges Layer */}
            <svg
              className="absolute inset-0 pointer-events-none"
              width={canvasBounds.width}
              height={canvasBounds.height}
            >
              <defs>
                <marker
                  id="lg-arrow"
                  viewBox="0 0 10 10"
                  refX="8"
                  refY="5"
                  markerWidth="6"
                  markerHeight="6"
                  orient="auto-start-reverse"
                >
                  <path d="M 0 1 L 10 5 L 0 9 z" fill="rgba(167, 139, 250, 0.85)" />
                </marker>
                <marker
                  id="lg-arrow-active"
                  viewBox="0 0 10 10"
                  refX="8"
                  refY="5"
                  markerWidth="6"
                  markerHeight="6"
                  orient="auto-start-reverse"
                >
                  <path d="M 0 1 L 10 5 L 0 9 z" fill="#22d3ee" />
                </marker>
              </defs>
              {graph.edges.map((edge) => {
                const src = nodeMap.get(edge.source)
                const dst = nodeMap.get(edge.target)
                if (!src || !dst) return null
                const x1 = src.x + NODE_WIDTH
                const y1 = src.y + NODE_HEIGHT / 2
                const x2 = dst.x
                const y2 = dst.y + NODE_HEIGHT / 2
                const dx = Math.max(48, Math.abs(x2 - x1) * 0.48)
                const pathD = `M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}`
                const active = selectedEdgeId === edge.id
                const midX = (x1 + x2) / 2
                const midY = (y1 + y2) / 2
                const edgeBadge =
                  edge.label ||
                  (edge.weight ? `${edge.weight}%` : "") ||
                  (edge.conditionType && edge.conditionType !== "always"
                    ? conditionLabels[edge.conditionType]
                    : "")

                return (
                  <g key={edge.id} className="pointer-events-auto cursor-pointer">
                    <path
                      d={pathD}
                      fill="none"
                      stroke="transparent"
                      strokeWidth={14}
                      onClick={(ev) => {
                        ev.stopPropagation()
                        setSelectedEdgeId(edge.id)
                        setSelectedNodeId(null)
                      }}
                    />
                    <path
                      d={pathD}
                      fill="none"
                      stroke={
                        active
                          ? "#22d3ee"
                          : edge.conditionType === "on_error"
                            ? "rgba(251, 113, 133, 0.7)"
                            : "rgba(139, 92, 246, 0.65)"
                      }
                      strokeWidth={active ? 2.6 : 1.8}
                      strokeDasharray={edge.conditionType === "on_error" ? "5 4" : undefined}
                      markerEnd={active ? "url(#lg-arrow-active)" : "url(#lg-arrow)"}
                      onClick={(ev) => {
                        ev.stopPropagation()
                        setSelectedEdgeId(edge.id)
                        setSelectedNodeId(null)
                      }}
                    />
                    {edgeBadge && (
                      <g
                        transform={`translate(${midX}, ${midY})`}
                        onClick={(ev) => {
                          ev.stopPropagation()
                          setSelectedEdgeId(edge.id)
                          setSelectedNodeId(null)
                        }}
                      >
                        <rect
                          x={-42}
                          y={-10}
                          width={84}
                          height={20}
                          rx={6}
                          fill={active ? "#0e2a38" : "#121423"}
                          stroke={active ? "#22d3ee" : "rgba(255,255,255,0.14)"}
                        />
                        <text
                          textAnchor="middle"
                          dominantBaseline="central"
                          fill={active ? "#cffafe" : "#d4d4d8"}
                          fontSize={9.5}
                          fontFamily="var(--font-mono)"
                        >
                          {edgeBadge.length > 13 ? `${edgeBadge.slice(0, 12)}…` : edgeBadge}
                        </text>
                      </g>
                    )}
                  </g>
                )
              })}
            </svg>

            {/* Draggable Block Nodes */}
            {graph.nodes.map((node) => {
              const style = NODE_STYLE_META[node.kind]
              const kindLabel = getNodeKindLabel(node.kind)
              const Icon = style.icon
              const selected = selectedNodeId === node.id
              const isConnectingSource = connectingFromId === node.id

              return (
                <div
                  key={node.id}
                  style={{ left: node.x, top: node.y, width: NODE_WIDTH, minHeight: NODE_HEIGHT }}
                  onPointerDown={(ev) => {
                    if ((ev.target as HTMLElement).closest("button")) return
                    ev.stopPropagation()
                    if (connectingFromId && connectingFromId !== node.id) {
                      connectNodes(connectingFromId, node.id)
                      setConnectingFromId(null)
                      return
                    }
                    setSelectedNodeId(node.id)
                    setSelectedEdgeId(null)
                    setDragState({
                      nodeId: node.id,
                      startClientX: ev.clientX,
                      startClientY: ev.clientY,
                      origX: node.x,
                      origY: node.y,
                    })
                  }}
                  onClick={(ev) => ev.stopPropagation()}
                  className={`absolute rounded-2xl border p-2.5 transition-shadow cursor-grab active:cursor-grabbing ${style.bg} ${
                    selected
                      ? "border-violet-400 ring-2 ring-violet-500/35 shadow-lg shadow-violet-950/50 z-20"
                      : isConnectingSource
                        ? "border-cyan-400 ring-2 ring-cyan-500/35 z-20"
                        : `${style.border} hover:border-white/30 z-10`
                  }`}
                >
                  {/* Left Input Port */}
                  {node.kind !== "input" && (
                    <button
                      type="button"
                      onClick={(ev) => {
                        ev.stopPropagation()
                        if (connectingFromId && connectingFromId !== node.id) {
                          connectNodes(connectingFromId, node.id)
                          setConnectingFromId(null)
                        }
                      }}
                      title={L("Вход блока (нажмите после выбора выхода)", "Block input (click after selecting an output)")}
                      className={`absolute -left-2.5 top-1/2 -translate-y-1/2 w-4.5 h-4.5 rounded-full border-2 flex items-center justify-center cursor-pointer transition ${
                        connectingFromId && connectingFromId !== node.id
                          ? "bg-cyan-400 border-white scale-115 animate-pulse"
                          : "bg-[#11131d] border-violet-400/70 hover:bg-violet-500"
                      }`}
                    />
                  )}

                  {/* Right Output Port */}
                  <button
                    type="button"
                    onClick={(ev) => {
                      ev.stopPropagation()
                      setConnectingFromId(connectingFromId === node.id ? null : node.id)
                    }}
                    title={L(
                      "Выход блока — нажмите, чтобы протянуть связь к следующему блоку",
                      "Block output — click to connect to the next block"
                    )}
                    className={`absolute -right-2.5 top-1/2 -translate-y-1/2 w-4.5 h-4.5 rounded-full border-2 flex items-center justify-center cursor-pointer transition ${
                      isConnectingSource
                        ? "bg-cyan-400 border-white scale-115"
                        : "bg-[#11131d] border-cyan-400/75 hover:bg-cyan-400"
                    }`}
                  />

                  <div className="flex items-center justify-between gap-1.5">
                    <span className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md border text-[9.5px] font-semibold ${style.badge}`}>
                      <Icon className="w-2.5 h-2.5" />
                      {kindLabel}
                    </span>
                    <div className="flex items-center gap-1">
                      {node.kind === "model" && node.loadWeight && (
                        <span className="text-[9.5px] font-mono px-1 py-0.5 rounded bg-black/35 text-cyan-200">
                          {node.loadWeight}%
                        </span>
                      )}
                      {node.effort && (
                        <span className="text-[9px] font-mono px-1 py-0.5 rounded bg-black/35 text-amber-200">
                          {node.effort}
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="text-xs font-semibold text-white truncate mt-1.5">{node.label}</div>

                  {(node.kind === "model" || node.kind === "synthesizer") && (
                    <div className="mt-1 space-y-0.5">
                      <div className="text-[10.5px] font-mono text-violet-200 truncate">
                        {node.provider ? `${node.provider}:` : ""}
                        {node.model || L("— выберите модель —", "— select model —")}
                      </div>
                      {node.taskPrompt && (
                        <div className="text-[9.5px] text-zinc-400 line-clamp-1">
                          {node.taskPrompt}
                        </div>
                      )}
                    </div>
                  )}

                  {node.kind === "balancer" && (
                    <div className="mt-1 text-[10px] text-cyan-200/90 truncate">
                      {node.fanOutMode === "parallel_synthesize"
                        ? L("Параллельный fan-out → Синтез", "Parallel fan-out → Synthesize")
                        : node.fanOutMode === "sequential_pipeline"
                          ? L("Последовательный пайплайн", "Sequential pipeline")
                          : balanceLabels[node.balanceStrategy || "weighted"]}
                    </div>
                  )}

                  {node.kind === "router" && (
                    <div className="mt-1 text-[10px] text-amber-200/85 truncate">
                      {L("Ветвление по условиям связей", "Branching by edge conditions")}
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        </div>

        {/* Right Inspector Panel (Selected Block or Selected Edge) */}
        <div className="rounded-2xl border border-white/[0.09] bg-[#0b0d15] p-3.5 space-y-3 max-h-[470px] overflow-y-auto">
          {selectedNode ? (
            <>
              <div className="flex items-center justify-between gap-2 pb-2 border-b border-white/[0.07]">
                <div className="flex items-center gap-1.5 min-w-0">
                  <Sparkles className="w-3.5 h-3.5 text-violet-400 shrink-0" />
                  <span className="text-xs font-semibold text-white truncate">
                    {L("Блок", "Block")}: {selectedNode.label}
                  </span>
                </div>
                {selectedNode.kind !== "input" && (
                  <button
                    type="button"
                    onClick={() => removeNode(selectedNode.id)}
                    className="p-1 rounded-lg text-zinc-500 hover:text-rose-400 hover:bg-rose-500/10 cursor-pointer"
                    title={L("Удалить блок", "Delete block")}
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              <div className="space-y-1">
                <label className="text-[10.5px] text-zinc-400">{L("Название блока", "Block name")}</label>
                <input
                  value={selectedNode.label}
                  onChange={(e) => updateNode(selectedNode.id, { label: e.target.value })}
                  className="w-full rounded-xl bg-[#090a10] border border-white/[0.1] px-2.5 py-1.5 text-xs text-zinc-100 focus:outline-none focus:border-violet-500/60"
                />
              </div>

              {(selectedNode.kind === "model" || selectedNode.kind === "synthesizer") && (
                <>
                  <div className="space-y-1">
                    <label className="text-[10.5px] text-zinc-400">{L("Модель", "Model")}</label>
                    <select
                      value={selectedNode.model || ""}
                      onChange={(e) => updateNode(selectedNode.id, { model: e.target.value })}
                      className="w-full rounded-xl bg-[#090a10] border border-white/[0.1] px-2.5 py-1.5 text-xs font-mono text-zinc-100"
                    >
                      <option value="">{L("Выберите модель...", "Select model...")}</option>
                      {models.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.id} ({m.providers.join(", ")})
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <div className="space-y-1">
                      <label className="text-[10.5px] text-zinc-400">{L("Сервис / Провайдер", "Service / Provider")}</label>
                      <select
                        value={selectedNode.provider || ""}
                        onChange={(e) => updateNode(selectedNode.id, { provider: e.target.value })}
                        className="w-full rounded-xl bg-[#090a10] border border-white/[0.1] px-2 py-1.5 text-xs text-zinc-100"
                      >
                        <option value="">{L("Любой (авто)", "Any (auto)")}</option>
                        {allProviders.map((p) => (
                          <option key={p} value={p}>
                            {p}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="space-y-1">
                      <label className="text-[10.5px] text-zinc-400">Effort</label>
                      <select
                        value={selectedNode.effort || ""}
                        onChange={(e) =>
                          updateNode(selectedNode.id, { effort: e.target.value as EffortLevel | "" })
                        }
                        className="w-full rounded-xl bg-[#090a10] border border-white/[0.1] px-2 py-1.5 text-xs text-zinc-100"
                      >
                        {effortOpts.map((o) => (
                          <option key={o.value || "def"} value={o.value}>
                            {o.label}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <div className="space-y-1">
                    <div className="flex items-center justify-between text-[10.5px]">
                      <span className="text-zinc-400">{L("Вес распределения нагрузки", "Load distribution weight")}</span>
                      <span className="font-mono text-cyan-300">{selectedNode.loadWeight ?? 50}%</span>
                    </div>
                    <input
                      type="range"
                      min={1}
                      max={100}
                      value={selectedNode.loadWeight ?? 50}
                      onChange={(e) => {
                        const w = Number(e.target.value)
                        updateNode(selectedNode.id, { loadWeight: w })
                      }}
                      className="w-full accent-violet-500"
                    />
                  </div>

                  <div className="space-y-1">
                    <label className="text-[10.5px] text-zinc-400">
                      {L("Задача и системный промпт блока", "Block task & system prompt")}
                    </label>
                    <textarea
                      rows={4}
                      value={selectedNode.taskPrompt || ""}
                      onChange={(e) => updateNode(selectedNode.id, { taskPrompt: e.target.value })}
                      placeholder={L(
                        "Опишите задачу этого блока: роль, инструкции, стиль ответа, что проверять...",
                        "Describe this block's task: role, instructions, response style, what to verify..."
                      )}
                      className="w-full rounded-xl bg-[#090a10] border border-white/[0.1] px-2.5 py-2 text-[11px] text-zinc-100 placeholder:text-zinc-600 focus:outline-none focus:border-violet-500/50"
                    />
                  </div>
                </>
              )}

              {selectedNode.kind === "balancer" && (
                <>
                  <div className="space-y-1">
                    <label className="text-[10.5px] text-zinc-400">{L("Режим работы балансировщика", "Balancer mode")}</label>
                    <select
                      value={selectedNode.fanOutMode || "select_one"}
                      onChange={(e) =>
                        updateNode(selectedNode.id, {
                          fanOutMode: e.target.value as OrchestratorGraphNode["fanOutMode"],
                        })
                      }
                      className="w-full rounded-xl bg-[#090a10] border border-white/[0.1] px-2.5 py-1.5 text-xs text-zinc-100"
                    >
                      <option value="select_one">{L("Распределение нагрузки (1 модель + резервы)", "Load balancing (1 model + fallbacks)")}</option>
                      <option value="sequential_pipeline">{L("Последовательный пайплайн (все по очереди)", "Sequential pipeline (run in order)")}</option>
                      <option value="parallel_synthesize">{L("Параллельный запуск → Синтезатор", "Parallel execution → Synthesizer")}</option>
                    </select>
                  </div>

                  {(selectedNode.fanOutMode || "select_one") === "select_one" && (
                    <div className="space-y-1">
                      <label className="text-[10.5px] text-zinc-400">{L("Алгоритм балансировки", "Balancing algorithm")}</label>
                      <select
                        value={selectedNode.balanceStrategy || "weighted"}
                        onChange={(e) =>
                          updateNode(selectedNode.id, {
                            balanceStrategy: e.target.value as OrchestratorLoadStrategy,
                          })
                        }
                        className="w-full rounded-xl bg-[#090a10] border border-white/[0.1] px-2.5 py-1.5 text-xs text-zinc-100"
                      >
                        {Object.entries(balanceLabels).map(([k, lbl]) => (
                          <option key={k} value={k}>
                            {lbl}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}
                </>
              )}

              {/* Quick connect action from Inspector */}
              <div className="pt-2 border-t border-white/[0.07] space-y-1.5">
                <button
                  type="button"
                  onClick={() => setConnectingFromId(selectedNode.id)}
                  className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-xl bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-500/35 text-xs font-medium text-cyan-200 cursor-pointer"
                >
                  <ArrowRight className="w-3.5 h-3.5" />
                  <span>{L("Соединить с другим блоком…", "Connect to another block…")}</span>
                </button>
              </div>
            </>
          ) : selectedEdge ? (
            <>
              <div className="flex items-center justify-between gap-2 pb-2 border-b border-white/[0.07]">
                <span className="text-xs font-semibold text-white truncate">
                  {L("Связь", "Edge")}: {nodeMap.get(selectedEdge.source)?.label} → {nodeMap.get(selectedEdge.target)?.label}
                </span>
                <button
                  type="button"
                  onClick={() => removeEdge(selectedEdge.id)}
                  className="p-1 rounded-lg text-zinc-500 hover:text-rose-400 hover:bg-rose-500/10 cursor-pointer"
                  title={L("Удалить связь", "Delete edge")}
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>

              <div className="space-y-1">
                <label className="text-[10.5px] text-zinc-400">{L("Подпись на схеме", "Edge label")}</label>
                <input
                  value={selectedEdge.label || ""}
                  onChange={(e) => updateEdge(selectedEdge.id, { label: e.target.value })}
                  placeholder={L("Напр. Код / 70% / Аудит", "e.g. Code / 70% / Audit")}
                  className="w-full rounded-xl bg-[#090a10] border border-white/[0.1] px-2.5 py-1.5 text-xs text-zinc-100"
                />
              </div>

              <div className="space-y-1">
                <label className="text-[10.5px] text-zinc-400">{L("Условие маршрута", "Routing condition")}</label>
                <select
                  value={selectedEdge.conditionType || "default"}
                  onChange={(e) =>
                    updateEdge(selectedEdge.id, {
                      conditionType: e.target.value as OrchestratorConditionType,
                    })
                  }
                  className="w-full rounded-xl bg-[#090a10] border border-white/[0.1] px-2.5 py-1.5 text-xs text-zinc-100"
                >
                  {Object.entries(conditionLabels).map(([k, lbl]) => (
                    <option key={k} value={k}>
                      {lbl}
                    </option>
                  ))}
                </select>
              </div>

              {(selectedEdge.conditionType === "keywords" ||
                selectedEdge.conditionType === "regex" ||
                selectedEdge.conditionType === "long_context") && (
                <div className="space-y-1">
                  <label className="text-[10.5px] text-zinc-400">
                    {selectedEdge.conditionType === "long_context"
                      ? L("Порог токенов", "Token threshold")
                      : selectedEdge.conditionType === "regex"
                        ? L("Регулярное выражение", "Regular expression")
                        : L("Ключевые слова (через запятую)", "Keywords (comma-separated)")}
                  </label>
                  <input
                    value={selectedEdge.conditionValue || ""}
                    onChange={(e) => updateEdge(selectedEdge.id, { conditionValue: e.target.value })}
                    placeholder={
                      selectedEdge.conditionType === "long_context"
                        ? "32000"
                        : selectedEdge.conditionType === "regex"
                          ? "sql|postgres|migration"
                          : "python, sql, docker, deploy"
                    }
                    className="w-full rounded-xl bg-[#090a10] border border-white/[0.1] px-2.5 py-1.5 text-xs font-mono text-zinc-100"
                  />
                </div>
              )}

              <div className="space-y-1">
                <div className="flex items-center justify-between text-[10.5px]">
                  <span className="text-zinc-400">{L("Вес ветки (для балансировщика)", "Branch weight (for balancer)")}</span>
                  <span className="font-mono text-cyan-300">{selectedEdge.weight ?? 50}%</span>
                </div>
                <input
                  type="range"
                  min={1}
                  max={100}
                  value={selectedEdge.weight ?? 50}
                  onChange={(e) =>
                    updateEdge(selectedEdge.id, {
                      weight: Number(e.target.value),
                      label: `${Number(e.target.value)}%`,
                    })
                  }
                  className="w-full accent-cyan-500"
                />
              </div>

              <button
                type="button"
                onClick={() => setSelectedEdgeId(null)}
                className="inline-flex items-center gap-1 text-[11px] text-zinc-400 hover:text-white cursor-pointer"
              >
                <X className="w-3 h-3" /> {L("Закрыть инспектор связи", "Close edge inspector")}
              </button>
            </>
          ) : (
            <div className="py-12 text-center text-xs text-zinc-500 space-y-2">
              <Cpu className="w-6 h-6 mx-auto text-zinc-600" />
              <div>{L("Выберите блок или связь", "Select a block or edge")}</div>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
