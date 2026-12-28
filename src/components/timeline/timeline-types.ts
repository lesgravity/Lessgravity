import type { SessionMessage } from "../../types"

export interface LiveToolEvent {
  toolCallId: string
  name: string
  args: Record<string, unknown>
  status?: "preparing" | "running" | "done" | "error"
  resultRaw?: string | null
  streamingChars?: number
  streamingLines?: number
  targetPreview?: string
  reasonPreview?: string
  contentPreview?: string
  rawPreview?: string
}

export interface LiveStageEvent {
  phase: string
  label: string
  detail?: string
  resolvedModel?: string
  startedAt: number
}

export interface LiveTurnMetrics {
  inputTokens: number
  outputTokens: number
  cachedTokens: number
  costUsd: number
  llmSteps: number
  accountLabel?: string
}

export type ToolIconKind =
  | "folder"
  | "read"
  | "write"
  | "edit"
  | "delete"
  | "terminal"
  | "search"
  | "web"
  | "plan"
  | "cpu"

export type TimelineStep =
  | {
      kind: "thinking"
      id: string
      text: string
      isLive?: boolean
    }
  | {
      kind: "note"
      id: string
      text: string
      isLive?: boolean
    }
  | {
      kind: "tool"
      id: string
      toolName: string
      title: string
      target: string
      reason?: string
      summary: string
      addedLines?: number
      removedLines?: number
      icon: ToolIconKind
      status: "pending" | "preparing" | "running" | "done" | "error" | "interrupted"
      argsRaw: string
      resultRaw: string | null
      streamingPreview?: string
      rawPreview?: string
      streamingChars?: number
      streamingLines?: number
      isPc: boolean
      isSsh?: boolean
    }

export interface TurnFileChange {
  path: string
  openPath: string
  action: "created" | "modified" | "deleted"
  addedLines: number
  removedLines: number
  isPc: boolean
  isBinary?: boolean
}

export interface TurnWorkSummary {
  files: TurnFileChange[]
  totalFilesCount: number
  truncated?: boolean
  totalAdded: number
  totalRemoved: number
  commandsRun: number
  commandsFailed: number
  readsCount: number
  stepsCount: number
  errorsCount: number
}

export interface TurnExecutionMetrics {
  inputTokens: number
  outputTokens: number
  cachedTokens: number
  costUsd: number
  durationMs: number
  llmSteps: number
  accountLabel: string
  orchestratorRoles: string[]
}

export type AgentTurnEntry = {
  kind: "agent_turn"
  id: string
  firstMessage: SessionMessage | null
  finalMessage: SessionMessage | null
  steps: TimelineStep[]
  workSummary: TurnWorkSummary | null
  finalText: string
  isErrorFinal: boolean
  isLive: boolean
  liveText: string
  liveThinkingLength: number
  liveStatusLabel: string
  liveStage: LiveStageEvent | null
  liveStartedAt: number | null
  model: string
  effort?: string
  harness?: string
  createdAt?: string
  metrics: TurnExecutionMetrics
}

export type ChatTimelineEntry =
  | {
      kind: "user"
      id: string
      message: SessionMessage
    }
  | AgentTurnEntry

export interface LiveOverlayState {
  sessionStatus?: string
  streamingThinking: string
  streamingText: string
  activeTool: LiveToolEvent | null
  activeTools?: Record<string, LiveToolEvent>
  liveStage?: LiveStageEvent | null
  liveMetrics?: LiveTurnMetrics | null
  sending?: boolean
  activeModel?: string
  activeEffort?: string
  activeHarness?: string
  runStartedAt?: number | null
}

export interface StepMediaPreview {
  mimeType: string
  dataUrl?: string
  path?: string
  size?: number
  isPc?: boolean
}

export interface StructuredStepView {
  command?: {
    cmd: string
    cwd?: string
    exitCode?: number | null
    output?: string
    durationMs?: number
  }
  fileBody?: {
    label: string
    path?: string
    text: string
  }
  listItems?: {
    label: string
    items: string[]
    total: number
  }
  media?: StepMediaPreview
  errorText?: string
}
