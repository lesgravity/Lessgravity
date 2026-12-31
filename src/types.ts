export interface ServerProfile {
  id: string
  name: string
  url: string
  apiKey: string
  isLocalDocker: boolean
  username?: string
  role?: "admin" | "user"
  isMasterAdmin?: boolean
  /** Desktop only: whether to connect this computer as the user's single PC Bridge host (default true). */
  connectPcBridge?: boolean
}

export interface LocalDockerImageInfo {
  id: string
  repository: string
  tag: string
  fullName: string
  size: string
  createdSince: string
}

export interface DockerDeployOptions {
  image?: string
  port?: number
  exposeLan?: boolean
  preferLocalBuild?: boolean
  localSourceMode?: "folder" | "image" | "tar"
  localBuildDir?: string
  localImage?: string
  localImageTar?: string
}

export interface DesktopBridgeApi {
  platform?: string
  getInfo: () => Promise<{
    isElectron: boolean
    platform: string
    arch: string
    appVersion: string
    userDataDir?: string
  }>
  listProfiles: () => Promise<ServerProfile[]>
  saveProfiles: (profiles: ServerProfile[]) => Promise<boolean>
  dockerStatus: () => Promise<DockerStatus>
  dockerListImages: () => Promise<LocalDockerImageInfo[]>
  dockerLocalCredentials: () => Promise<{ url: string; adminApiKey: string } | null>
  dockerDeploy: (opts?: DockerDeployOptions) => Promise<{
    ok: boolean
    url: string
    adminApiKey: string
    isLocalDeploy: boolean
    logs: string
    error?: string
  }>
  dockerControl: (action: "start" | "stop" | "restart") => Promise<{ ok: boolean; output: string }>
  dockerSetNetworkExposure?: (opts: { exposeLan: boolean; port?: number }) => Promise<{
    ok: boolean
    status: DockerStatus
    logs: string
    error?: string
  }>
  dockerLogs: (tail?: number) => Promise<string>
  dockerUpdateVersion: (targetTag?: string) => Promise<{
    ok: boolean
    image: string
    logs: string
    error?: string
  }>
  dockerGetUpdateProgress?: () => Promise<DockerUpdateProgress>
  localApiScan?: (
    opts?:
      | number[]
      | {
          extraPorts?: number[]
          extraUrls?: string[]
          excludePorts?: number[]
          timeoutMs?: number
        }
  ) => Promise<{
    servers: Array<{
      id: string
      software: string
      name: string
      host: string
      port: number
      baseUrl: string
      displayUrl: string
      provider: string
      models: string[]
      modelCount: number
      latencyMs: number
      requiresAuth: boolean
      source?: "engine" | "docker_host" | "pc_bridge" | "lan" | "electron"
      reachableFromEngine?: boolean
      unreachableReason?: string
      processName?: string
    }>
    listeningPorts?: number[]
    lanIps?: string[]
  }>
  onDockerUpdateProgress?: (cb: (progress: DockerUpdateProgress) => void) => () => void
  importerScanAiApps: () => Promise<{
    apps: DiscoveredAiAppSummary[]
    totalSessions: number
    totalProjects: number
  }>
  importerReadSessions: (
    targets: Array<{
      externalKey: string
      sourceApp: string
      filePath: string
      projectRootPath?: string
      sourceWorkspaceDir?: string
      full?: boolean
    }>
  ) => Promise<ExternalSessionImportItem[]>
  sandboxPrepareDrag?: (payload: {
    cacheKey: string
    url: string
    authToken: string
    fileName: string
  }) => Promise<{ ok: boolean; localPath?: string }>
  sandboxStartNativeDrag?: (payload: { cacheKey: string }) => boolean
  pluginsReadFolder: (folderPath: string) => Promise<Record<string, string>>
  pluginsDesktopAssetsStatus?: (pluginId: string) => Promise<DesktopPluginAssetsStatus>
  pluginsDesktopInstallAssets?: (
    pluginId: string,
    assets: PluginDesktopAssetDef[]
  ) => Promise<{ ok: boolean; status: DesktopPluginAssetsStatus; error?: string }>
  pluginsDesktopRemoveAssets?: (pluginId: string) => Promise<boolean>
  pluginsDesktopOpenAssetsDir?: (pluginId: string) => Promise<boolean>
  updaterGetConfig: () => Promise<ClientUpdaterConfig>
  updaterSetConfig: (patch: Partial<ClientUpdaterConfig>) => Promise<ClientUpdaterConfig>
  updaterDownloadClient: (targetVersion?: string) => Promise<ClientUpdateResult>
  updaterGetProgress?: () => Promise<ClientUpdateProgress>
  updaterCancel?: () => Promise<boolean>
  updaterRelaunch?: () => Promise<boolean>
  safeReload?: (opts?: { forceRelaunch?: boolean; ignoreCache?: boolean }) => Promise<boolean>
  onUpdaterProgress?: (cb: (progress: ClientUpdateProgress) => void) => () => void
  pcBridgeGetState: () => Promise<PcBridgeState>
  pcBridgeConfigure: (cfg: {
    serverUrl: string | null
    apiKey: string | null
    enabled?: boolean
  }) => Promise<PcBridgeState>
  pcBridgeSetEnabled: (enabled: boolean) => Promise<PcBridgeState>
  onPcBridgeState: (cb: (state: PcBridgeState) => void) => () => void
  launchOAuthHelper: (options: {
    authUrl: string
    callbackPort?: number
    callbackPath?: string
    authMode?: "browser_callback" | "plugin_auth_code"
    title?: string
  }) => Promise<{ ok: boolean; code?: string; state?: string; fullCallbackUrl?: string; error?: string }>
  cancelOAuthHelper: () => Promise<boolean>
  openExternal: (url: string) => Promise<void>
  openPath: (targetPath: string) => Promise<string>
  setAppLanguage?: (lang: "ru" | "en") => Promise<{ ok: boolean }>
  showNotification?: (payload: {
    title: string
    body?: string
    tag?: string
    silent?: boolean
    navTarget?: unknown
  }) => Promise<{ ok: boolean }>
  onNotificationClicked?: (
    cb: (payload: { tag?: string | null; navTarget?: NotificationNavTarget | null }) => void
  ) => () => void
  showItemInFolder?: (targetPath: string) => Promise<{ ok: boolean; path?: string; error?: string }>
  readLocalFile?: (payload: {
    rawPath: string
    sessionId?: string
    projectRootPath?: string
    localWorkingDir?: string
    tempDirPath?: string
    sandboxPath?: string
  }) => Promise<{
    ok: boolean
    resolvedPath?: string
    isDirectory?: boolean
    kind?: "text" | "markdown" | "image" | "pdf" | "audio" | "video" | "binary"
    content?: string
    base64?: string
    mimeType?: string
    size?: number
    error?: string
  }>
  revealSandboxFile?: (payload: {
    sessionId: string
    relPath: string
    isDir?: boolean
    pcPath?: string
    tempDirPath?: string
    projectRootPath?: string
    sandboxPath?: string
    rawUrl?: string
    authToken?: string
  }) => Promise<{ ok: boolean; path?: string; error?: string }>
  pickFolder: (defaultPath?: string, title?: string) => Promise<string | null>
  pickFile: (options?: {
    title?: string
    defaultPath?: string
    filters?: Array<{ name: string; extensions: string[] }>
  }) => Promise<string | null>
  detectLocalGitCredentials?: (extraHosts?: string[]) => Promise<DetectedLocalGitResult>
}

export interface DetectedLocalGitCredential {
  host: string
  provider: GitProviderKind
  label: string
  username: string
  token: string
  tokenPreview: string
  source: string
  authorName?: string
  authorEmail?: string
}

export interface DetectedLocalGitResult {
  authorName: string
  authorEmail: string
  defaultBranch: string
  credentials: DetectedLocalGitCredential[]
  checkedSources: string[]
  hostname: string
  platform: string
}

declare global {
  interface Window {
    lessgravityDesktop?: DesktopBridgeApi
  }
}

export interface DockerStatus {
  installed: boolean
  daemonRunning: boolean
  composeAvailable: boolean
  version: string | null
  containerName: string
  containerRunning: boolean
  containerStatus: string
  port?: number
  bindHost?: "0.0.0.0" | "127.0.0.1"
  lanExposed?: boolean
  lanUrls?: string[]
  localUrl: string
  hasLocalAdminKey: boolean
  deployDir: string
  detectedLocalDir?: string | null
  error?: string
}

export interface OnlinePcBridgeClient {
  clientId: string
  userId?: string
  hostname: string
  platform: string
  arch: string
  connectedAt?: string
  lastHeartbeatAt?: string
}

export interface RequestClientContext {
  clientType: "desktop" | "web" | "mobile_web" | "api"
  pcId?: string
  pcHostname?: string
  pcPlatform?: string
  pcArch?: string
  localWorkingDir?: string
}

export interface PcBridgeState {
  enabled: boolean
  connected: boolean
  serverUrl: string | null
  clientId: string
  hostname: string
  platform: string
  arch: string
  lastConnectedAt: string | null
  lastError: string | null
  rejectedCode?: "PC_BRIDGE_DISABLED" | "PC_BRIDGE_UNBOUND" | null
}

export interface AuthMeResponse {
  user: {
    id: string
    username: string
    displayName: string
    role: "admin" | "user"
    isMasterAdmin: boolean
    apiKeyExpiresAt?: string | null
    scopes: string[]
    quotas: UserQuotas
    onlinePcs?: OnlinePcBridgeClient[]
  }
  server: {
    name: string
    version: string
    allowPcBridge?: boolean
    database?: {
      backend?: "postgres" | "pglite"
      engine?: "postgresql"
      mode?: "external" | "embedded"
      version: string
      target?: string
      location?: string
    }
    isLocalDeploy?: boolean
    adminKeySource?: string
    agentCore?: {
      engine: string
      activeRuns: number
      pendingQuestions: number
      queuedMessages: number
      autoCompactEnabled: boolean
      autoCompactAtPct: number
    }
    singbox?: { available: boolean; running: boolean }
    pcOnline: boolean
  }
}

export interface UserQuotas {
  maxDailyTokens: number
  maxMonthlyTokens: number
  allowedProviders: string[]
  allowedModels: string[]
  canUseSharedAccounts: boolean
  canAddOwnAccounts: boolean
  canUseSandbox: boolean
  canUsePcBridge: boolean
  canManageOwnProxies: boolean
  canUseGitAuth?: boolean
  maxConcurrentSessions: number
}

export type EffortLevel = "minimal" | "low" | "medium" | "high" | "xhigh" | "max"
export type OrchestratorRoleId = "planner" | "worker" | "reviewer" | "fast"
export type OrchestratorMode = "smart_stages" | "always_pipeline" | "single_chain" | "graph"
export type OrchestratorNodeKind = "input" | "router" | "model" | "balancer" | "synthesizer"
export type OrchestratorLoadStrategy =
  | "highest_quota"
  | "tiered_priority"
  | "round_robin"
  | "weighted"
  | "lowest_latency"
export type OrchestratorConditionType =
  | "always"
  | "default"
  | "simple_chat"
  | "complex_task"
  | "code"
  | "keywords"
  | "regex"
  | "long_context"
  | "on_error"

export interface OrchestratorRoleConfig {
  enabled: boolean
  model: string
  provider?: string
  fallbackModels?: string[]
  effort?: EffortLevel | ""
  instruction?: string
  loadWeight?: number
}

export interface OrchestratorGraphNode {
  id: string
  kind: OrchestratorNodeKind
  label: string
  x: number
  y: number
  roleHint?: OrchestratorRoleId | "custom"
  model?: string
  provider?: string
  fallbackModels?: string[]
  effort?: EffortLevel | ""
  taskPrompt?: string
  loadWeight?: number
  conditionType?: OrchestratorConditionType
  conditionValue?: string
  balanceStrategy?: OrchestratorLoadStrategy
  fanOutMode?: "select_one" | "sequential_pipeline" | "parallel_synthesize"
  maxSteps?: number
  enabled?: boolean
}

export interface OrchestratorGraphEdge {
  id: string
  source: string
  target: string
  label?: string
  conditionType?: OrchestratorConditionType
  conditionValue?: string
  weight?: number
}

export interface OrchestratorGraph {
  nodes: OrchestratorGraphNode[]
  edges: OrchestratorGraphEdge[]
}

export interface OrchestratorSchema {
  mode: OrchestratorMode
  uiMode?: "simple" | "graph"
  loadStrategy?: OrchestratorLoadStrategy
  description?: string
  roles: {
    planner?: OrchestratorRoleConfig
    worker: OrchestratorRoleConfig
    reviewer?: OrchestratorRoleConfig
    fast?: OrchestratorRoleConfig
  }
  graph?: OrchestratorGraph
}

export type SessionPlanStepStatus = "pending" | "in_progress" | "done" | "failed" | "skipped"

export interface SessionPlanStep {
  id: string
  title: string
  status: SessionPlanStepStatus
  detail?: string
}

export interface SessionPlan {
  title: string
  steps: SessionPlanStep[]
  updatedAt: string
}

export type QueueTriggerKind = "delay" | "cron" | "quota_reset" | "pc_online" | "session_idle"

export interface QueueMessageTrigger {
  kind: QueueTriggerKind
  label?: string
  paused?: boolean
  fireAt?: string | null
  cronExpr?: string
  accountId?: string | null
  accountName?: string | null
  minQuotaPct?: number
  waitForReset?: boolean
  armedAt?: string
  baselineQuotaPct?: number | null
  baselineResetAt?: string | null
  pcId?: string | null
  pcName?: string | null
  targetSessionId?: string | null
  targetSessionTitle?: string | null
  lastFiredAt?: string | null
  fireCount?: number
  notifyOnFire?: boolean
}

export interface QueuedSessionMessage {
  id: string
  content: string
  attachments?: ChatAttachment[]
  model?: string
  permissionMode?: PcPermissionMode
  reasoningEffort?: EffortLevel
  trigger?: QueueMessageTrigger | null
  /** Held out of active queue dispatch (e.g. while user is editing this message). */
  paused?: boolean
  createdAt: string
  updatedAt?: string
}

export interface SessionGitRepoBinding {
  id: string
  url: string
  name: string
  mountPath: string
  target?: "sandbox" | "pc"
  hostPath?: string
  branch?: string
  credentialId?: string | null
  lastSyncedAt?: string | null
  lastCommitHash?: string | null
  addedAt: string
}

export interface SessionGitFileChange {
  path: string
  origPath?: string
  indexStatus: string
  worktreeStatus: string
  staged: boolean
  unstaged: boolean
  untracked: boolean
  conflicted: boolean
  statusLabel: "M" | "A" | "D" | "R" | "U" | "?"
  stagedAdditions?: number
  stagedDeletions?: number
  stagedBinary?: boolean
  unstagedAdditions?: number
  unstagedDeletions?: number
  unstagedBinary?: boolean
  additions?: number
  deletions?: number
  isBinary?: boolean
}

export interface SessionGitCommitEntry {
  hash: string
  shortHash: string
  subject: string
  author: string
  date: string
}

export interface SessionGitRepoSummary {
  id: string
  name: string
  mountPath: string
  target?: "sandbox" | "pc"
  hostPath?: string
  url: string
  credentialId?: string | null
  attached: boolean
  existsOnDisk: boolean
  branch: string
  detached: boolean
  ahead: number
  behind: number
  stagedCount: number
  unstagedCount: number
  untrackedCount: number
  dirtyCount: number
  lastSyncedAt?: string | null
  lastCommitHash?: string | null
}

export interface SessionGitStatusTotals {
  stagedAdditions: number
  stagedDeletions: number
  unstagedAdditions: number
  unstagedDeletions: number
  additions: number
  deletions: number
}

export interface SessionGitStatusDetail {
  repo: SessionGitRepoSummary
  files: SessionGitFileChange[]
  branches: string[]
  commits: SessionGitCommitEntry[]
  remoteUrl: string
  hasRemote: boolean
  totals?: SessionGitStatusTotals
}

export interface SessionGitDiffResponse {
  path: string
  staged: boolean
  diff: string
  isBinary: boolean
  truncated: boolean
  additions: number
  deletions: number
}

export interface SessionForkMeta {
  sessionId: string
  sessionTitle: string
  upToSeq: number
  forkedAt: string
}

export interface GlobalSearchHit {
  sessionId: string
  sessionTitle: string
  projectId: string | null
  projectName: string | null
  messageId: string | null
  seq: number | null
  role: "session" | "user" | "assistant" | "tool"
  toolName: string | null
  snippet: string
  matchStart: number
  matchLength: number
  createdAt: string
}

export interface SessionContentSearchMatch {
  sessionId: string
  matchCount: number
  bestSeq: number | null
  role: "session" | "user" | "assistant" | "tool"
  snippet: string
  matchStart: number
  matchLength: number
  createdAt: string
}

export type SessionSortMode =
  | "updated"
  | "oldest"
  | "created"
  | "active"
  | "name"
  | "name_desc"
  | "model"

export interface PromptTemplateRecord {
  id: string
  userId: string | null
  slug: string
  title: string
  description: string
  content: string
  category: string
  isShared: boolean
  isBuiltin?: boolean
  usageCount: number
  createdAt: string
  updatedAt: string
}

export interface ActiveAutomationEntry {
  sessionId: string
  sessionTitle: string
  projectId: string | null
  item: QueuedSessionMessage
}

export interface AgentQuestionOption {
  label: string
  description?: string
}

export interface AgentQuestionItem {
  id: string
  question: string
  options: AgentQuestionOption[]
  multiSelect?: boolean
  allowCustom?: boolean
}

export interface AgentQuestionPrompt {
  id: string
  sessionId: string
  runId: string
  toolCallId: string
  title?: string
  questions: AgentQuestionItem[]
  createdAt: string
}

export interface FxRatesSnapshot {
  base: "USD"
  rates: Record<string, number>
  updatedAt: string
  source: "live_api" | "fallback"
}

export interface QuotaWindowLimit {
  id: string
  label: string
  remainingPct: number
  resetAt?: string | null
  unlimited?: boolean
  used?: number
  remaining?: number
  limit?: number
  unit?: string
}

export interface QuotaGroup {
  id: string
  displayName: string
  description?: string
  models?: string[]
  windows: QuotaWindowLimit[]
}

export interface AccountRateLimitSnapshot {
  requestsLimit?: number | null
  requestsRemaining?: number | null
  tokensLimit?: number | null
  tokensRemaining?: number | null
  resetAt?: string | null
  updatedAt?: string | null
}

export interface AccountBillingState {
  mode: "payg"
  balanceAvailable?: boolean
  balanceAmount?: number | null
  balanceCurrency?: string
  grantedBalance?: number | null
  toppedUpBalance?: number | null
  spentUsd?: number
  spent24hUsd?: number
  spentNative?: number
  spent24hNative?: number
  apiObservedSpentNative?: number
  lastSyncedBalanceAmount?: number | null
  requests24h?: number
  tokens24h?: number
  monthlyBudgetUsd?: number | null
  rateLimit?: AccountRateLimitSnapshot
  lastBalanceCheckedAt?: string | null
}

export interface UnifiedModel {
  id: string
  displayName: string
  family: string
  providers: string[]
  accountsReady: number
  accountsTotal: number
  avgQuotaPct: number
  bestTier: string
  contextWindow: number
  maxOutputTokens: number
  supportsTools: boolean
  supportsVision: boolean
  supportsThinking: boolean
  availableEfforts?: EffortLevel[]
  defaultEffort?: EffortLevel
  effortVariants?: Record<string, string>
  rawModelIds?: string[]
  isProfile?: boolean
  isOrchestrator?: boolean
  orchestratorMode?: OrchestratorMode
  orchestratorRoles?: Array<{
    role: OrchestratorRoleId
    label: string
    model: string
    effort?: EffortLevel
  }>
  profileModels?: string[]
  profileStrategy?: string
  ownerUserId?: string | null
  inputCostPer1M: number
  outputCostPer1M: number
}

export interface SanitizedAccount {
  id: string
  ownerUserId: string | null
  isShared: boolean
  provider: string
  authType: string
  label: string
  email: string
  tier: string
  subscriptionName?: string
  stickyProxyId?: string | null
  stickyProxyName?: string | null
  stickyCountry?: string | null
  stickyCountryLocked?: boolean
  proxyMode: "auto" | "direct" | "specific" | "pool"
  proxyId: string | null
  models: string[]
  quota: {
    overallRemainingPct: number
    fiveHourRemainingPct?: number
    weeklyRemainingPct?: number
    resetAt?: string | null
    subscriptionName?: string
    groups?: QuotaGroup[]
    billing?: AccountBillingState
    credits?: {
      unit: string
      limit: number
      remaining: number
      used: number
      unlimited: boolean
      resetAt?: string | null
    }
    perModel?: Record<string, { remainingPct?: number; cooldownUntil?: string | null; lastError?: string }>
    modelBilling?: Record<string, { premium: boolean; multiplier: number }>
    modelDisplayNames?: Record<string, string>
    lastCheckedAt?: string | null
    source?: "live_api" | "estimated" | "manual"
  }
  billing?: AccountBillingState | null
  healthStatus: "healthy" | "rate_limited" | "forbidden_403" | "expired_401" | "error" | "disabled"
  cooldownUntil: string | null
  priority: number
  weight: number
  enabled: boolean
  totalRequests: number
  totalTokens: number
  lastUsedAt: string | null
  lastError: string
  credentialSummary: {
    hasApiKey: boolean
    hasAccessToken: boolean
    hasRefreshToken: boolean
    expiresAt: string | null
    baseUrl: string
    projectId: string
    secretHint: string
  }
}

export interface SanitizedProxy {
  id: string
  name: string
  protocol: string
  maskedUri: string
  host: string
  port: number
  country: string
  tags: string[]
  subscriptionId: string | null
  localPort: number | null
  isAutoRouter?: boolean
  enabled: boolean
  healthStatus: "healthy" | "degraded" | "blocked" | "unchecked"
  latencyMs: number | null
  verifiedDomains: Record<
    string,
    { ok: boolean; statusCode: number; latencyMs: number; checkedAt: string; blockedReason?: string }
  >
  failCount: number
  cooldownUntil: string | null
  lastCheckedAt: string | null
  lastError: string
}

export interface ProxySubscriptionSummary {
  id: string
  name: string
  nodeCount: number
}

export interface BypassRule {
  id: string
  domainPattern: string
  service: string
  strategy: "auto_canary" | "proxy_pool" | "specific_proxy" | "direct"
  proxyId: string | null
  forceIpv4: boolean
  dohEnabled: boolean
  canaryUrl: string
  enabled: boolean
  priority: number
}

export interface ModelRouteRule {
  id: string
  ownerUserId?: string | null
  name: string
  pattern: string
  matchType: "exact" | "prefix" | "regex"
  targetModel: string
  targetProvider: string
  strategy: "highest_quota" | "tiered_priority" | "round_robin" | "lowest_latency"
  fallbackModels: string[]
  orchestrator?: OrchestratorSchema
  isBackgroundDowngrade: boolean
  enabled: boolean
  priority: number
}

export interface ChatAttachment {
  id: string
  name: string
  mimeType: string
  size: number
  kind: "image" | "text" | "binary"
  dataUrl?: string
  textContent?: string
  savedPath?: string
}

export type PcPermissionMode = "ask_always" | "ask_smart" | "full_access"

export interface AgentProject {
  id: string
  userId: string
  name: string
  rootPath: string
  description: string
  defaultModel: string
  defaultSystemPrompt: string
  defaultPermissionMode: PcPermissionMode | ""
  createdAt: string
  updatedAt: string
}

export type HarnessId = "vanilla" | "claude-code" | "codex" | "opencode" | "gemini-cli"
export type ExternalHarnessId = Exclude<HarnessId, "vanilla">
export type HarnessExecutionTarget = "sandbox" | "pc"
export type HarnessSettingsExecutionTarget = "auto" | "pc" | "engine"
export type HarnessProtocol = "native" | "anthropic" | "openai-responses" | "openai-chat" | "gemini"
export type HarnessInstallStatus = "not_installed" | "installing" | "installed" | "updating" | "error"

export interface HarnessSettings {
  defaultTarget: HarnessSettingsExecutionTarget
  autoAttachDefaultPlugin: boolean
  defaultPluginDismissed?: boolean
  extraArgs: string[]
  extraEnv: Record<string, string>
  customBinaryPath: string
  hiddenOnPc?: boolean
}

export interface HarnessNativePluginComponentsCount {
  skills: number
  commands: number
  hooks: number
  mcpServers: number
  agents: number
}

export interface HarnessNativePlugin {
  id: string
  harnessId: ExternalHarnessId
  slug: string
  name: string
  version: string
  description: string
  author: string
  iconUrl: string | null
  sourceUrl: string
  enabled: boolean
  installPath: string
  installedCommitSha?: string | null
  latestVersion?: string | null
  updateAvailable?: boolean
  isDefaultPlugin?: boolean
  tags?: string[]
  components?: HarnessNativePluginComponentsCount
  createdAt: string
  updatedAt: string
}

export interface HarnessPluginDetails {
  plugin: HarnessNativePlugin
  tags: string[]
  components: {
    skills: string[]
    commands: string[]
    hooks: string[]
    mcpServers: string[]
    agents: string[]
  }
  files: string[]
  configFilePath: string | null
  configContent: string | null
  readmeExcerpt: string
}

export interface HarnessRecord {
  id: HarnessId
  name: string
  shortName: string
  description: string
  iconUrl: string | null
  githubRepo: string
  npmPackage: string
  protocol: HarnessProtocol
  builtin: boolean
  installed: boolean
  installStatus: HarnessInstallStatus
  installError?: string | null
  installedVersion?: string | null
  latestVersion?: string | null
  updateAvailable: boolean
  binaryPath?: string | null
  installProgress?: number | null
  pcAvailable?: boolean
  pcVersion?: string | null
  settings?: HarnessSettings
  plugins: HarnessNativePlugin[]
}

export interface GitHubRepoSearchItem {
  fullName: string
  name: string
  owner: string
  author?: string
  description: string
  iconUrl?: string | null
  stars: number
  forks?: number
  updatedAt: string
  topics: string[]
  htmlUrl?: string
  url: string
  defaultBranch?: string
}

export interface AgentSession {
  id: string
  userId: string
  projectId: string | null
  title: string
  model: string
  runtime: HarnessId | "native"
  systemPrompt: string
  sandboxPath: string
  status: "idle" | "running" | "awaiting_pc_approval" | "awaiting_user_input" | "paused" | "error" | "archived"
  activeRunId: string | null
  metadata?: {
    permissionMode?: PcPermissionMode
    forkedFrom?: SessionForkMeta | null
    attachedRepos?: SessionGitRepoBinding[]
    reasoningEffort?: EffortLevel
    harnessTarget?: HarnessExecutionTarget
    harnessSessionId?: string | null
    workingDir?: string
    plan?: SessionPlan | null | null
    queuedMessages?: QueuedSessionMessage[]
    interrupted?: {
      reason: "stopped" | "error" | "max_steps"
      error?: string
      at: string
    } | null
    [key: string]: unknown
  }
  createdAt: string
  updatedAt: string
}

export interface SessionMessage {
  id: string
  sessionId: string
  seq: number
  role: "system" | "user" | "assistant" | "tool"
  content: string
  thinking: string
  toolCalls: Array<{ id: string; name: string; arguments: string }> | null
  toolCallId: string | null
  toolName: string | null
  model: string
  accountId: string
  usage?: Record<string, unknown>
  attachments?: ChatAttachment[]
  createdAt: string
}

export interface PcApproval {
  id: string
  sessionId: string
  runId: string
  toolCallId: string
  userId: string
  clientId: string
  toolName: string
  args: Record<string, unknown>
  reason: string
  riskLevel: "low" | "medium" | "high"
  status: "pending" | "approved" | "denied" | "expired" | "offline"
  createdAt: string
  resolvedAt: string | null
}

export interface ServerSettings {
  serverName: string
  rotationStrategy: "highest_quota" | "tiered_priority" | "round_robin" | "lowest_latency"
  autoRotateOn429: boolean
  autoRefreshOn401: boolean
  autoSkipOn403: boolean
  rateLimitCooldownSec: number
  forbiddenCooldownSec: number
  backgroundDowngradeEnabled: boolean
  backgroundDowngradeModel: string
  autoProxyEnabled: boolean
  forceIpv4: boolean
  dohEnabled: boolean
  dohServers: string[]
  canaryProbeIntervalSec: number
  proxyFailCooldownSec: number
  quotaPollIntervalSec: number
  sandboxCommandTimeoutSec: number
  sandboxMaxOutputKb: number
  pcApprovalTimeoutSec: number
  allowPcBridge: boolean
  requireManualPcApproval: boolean
  logRetentionDays: number
  maxConcurrentRunsPerUser: number
  customSystemPromptPrefix: string
  autoCompactEnabled?: boolean
  autoCompactAtPct?: number
  autoQuotaRefreshEnabled?: boolean
  sandboxStrictIsolation?: boolean
  maxTerminalsPerSession?: number
  terminalCompactOutput?: boolean
  allowUserServerPlugins?: boolean
  allowUserHarnesses?: boolean
  allowSandboxGitAuth?: boolean
  avoidAutoRouterProxies?: boolean
  smartDnsBypassEnabled?: boolean
  subagentsEnabled?: boolean
  maxSubagentsPerTurn?: number
  maxSubagentSteps?: number
  serverAutoUpdateEnabled?: boolean
  serverAutoUpdatePolicy?: AutoUpdatePolicy
  pinnedServerVersion?: string
  serverPluginAutoUpdate?: boolean
  pluginUpdateCheckIntervalMin?: number
}

export type ChatWidthMode = "compact" | "standard" | "wide" | "full"

export interface UserAgentPreferences {
  defaultModel?: string
  defaultReasoningEffort?: EffortLevel | ""
  defaultPermissionMode?: PcPermissionMode | ""
  autoCompactEnabled?: boolean | null
  autoCompactAtPct?: number | null
  customSystemPromptPrefix?: string
  cursorSpotlight?: boolean
  reduceMotion?: boolean
  compactUi?: boolean
  chatWidth?: ChatWidthMode
  autoScroll?: boolean
  autoExpandThinking?: boolean
  showMessageFooters?: boolean
  sendOnEnter?: boolean
  soundEffects?: boolean
  subagentLiveStream?: boolean
  displayCurrency?: "USD" | "RUB" | "EUR" | "CNY"
  appLanguage?: "auto" | "ru" | "en"
  desktopNotifications?: boolean
  notificationPrefs?: NotificationPreferences
  clientAutoUpdatePolicy?: AutoUpdatePolicy
  pluginAutoUpdate?: boolean
  rotationStrategy?: ServerSettings["rotationStrategy"]
  autoRotateOn429?: boolean
  autoRefreshOn401?: boolean
  autoSkipOn403?: boolean
  lastSessionId?: string
  lastSessionUpdatedAt?: number
}

export type GitProviderKind = "github" | "gitlab" | "bitbucket" | "gitea" | "custom"

export interface GitCredentialRecord {
  id: string
  ownerUserId: string | null
  isShared: boolean
  label: string
  provider: GitProviderKind
  host: string
  username: string
  tokenPrefix: string
  authorName: string
  authorEmail: string
  defaultBranch: string
  enabled: boolean
  lastUsedAt: string | null
  createdAt: string
  updatedAt: string
  canEdit: boolean
}

export interface SubagentTranscriptEntry {
  index: number
  timestamp: string
  role: "user" | "assistant" | "tool" | "peer_message"
  content: string
  thinking?: string
  toolName?: string
  toolCallId?: string
  toolCalls?: Array<{ id: string; name: string; argumentsPreview: string; arguments?: string }>
  fromId?: string
  fromName?: string
  fromRole?: string
  peerMessageId?: string
}

export interface SubagentPeerMessage {
  id: string
  sessionId: string
  fromId: string
  fromName: string
  fromRole: string
  to: string
  message: string
  timestamp: string
  readBy: string[]
}

export interface CustomSubagentDef {
  id: string
  name: string
  role: string
  description: string
  systemPrompt: string
  model?: string
  effort?: EffortLevel | ""
  toolPreset?: "read_only" | "research" | "coding" | "full"
  allowedTools?: string[]
  maxSteps?: number
  createdAt: string
}

export interface SubagentRunSummary {
  subagentId: string
  parentToolCallId?: string
  name: string
  role: string
  model: string
  requestedModel?: string
  toolPreset: string
  status: "running" | "completed" | "error"
  step: number
  maxSteps: number
  taskPreview: string
  summaryPreview?: string
  error?: string
  messageCount: number
  startedAt: string
  finishedAt?: string
}

export interface SubagentRunDetail {
  subagentId: string
  parentToolCallId?: string
  sessionId: string
  agentName: string
  role: string
  model: string
  requestedModel?: string
  toolPreset: string
  status: "running" | "completed" | "error"
  step: number
  maxSteps: number
  task: string
  startedAt: string
  finishedAt?: string
  summary?: string
  error?: string
  transcript: SubagentTranscriptEntry[]
}

export interface SessionSubagentsSnapshot {
  runs: SubagentRunSummary[]
  peerMessages: SubagentPeerMessage[]
  customSubagents?: CustomSubagentDef[]
}

export interface SessionLiveToolSnapshot {
  toolCallId: string
  name: string
  args: Record<string, unknown>
  status: "preparing" | "running" | "done" | "error"
  resultRaw?: string | null
  streamingChars?: number
  streamingLines?: number
  targetPreview?: string
  reasonPreview?: string
  contentPreview?: string
  rawPreview?: string
}

export interface SessionLiveRunSnapshot {
  runId: string
  startedAt: number
  stage: {
    phase: string
    label: string
    detail?: string
    resolvedModel?: string
    startedAt: number
  } | null
  streamingThinking: string
  streamingText: string
  liveTools: SessionLiveToolSnapshot[]
  liveMetrics: {
    inputTokens: number
    outputTokens: number
    cachedTokens: number
    costUsd: number
    llmSteps: number
    accountLabel?: string
  } | null
}

export type AutoUpdatePolicy = "always" | "incompatible_only" | "manual"

export interface TerminalCommandEntry {
  index: number
  command: string
  source: "agent" | "user"
  cwdBefore: string
  cwdAfter: string
  startedAt: string
  finishedAt: string | null
  durationMs: number | null
  exitCode: number | null
  status: "running" | "done" | "error" | "blocked" | "interrupted"
  output: string
  rawOutput?: string
}

export interface SessionTerminalInfo {
  id: string
  sessionId: string
  projectId?: string | null
  name: string
  target: "sandbox" | "pc" | "ssh"
  cwd: string
  status: "idle" | "running" | "closed"
  isolationMode: "bwrap" | "uid_jail" | "restricted_shell" | "pc_bridge" | "ssh_server" | "ssh_pc"
  pcClientId?: string
  pcHostname?: string
  sshTarget?: string
  sshVia?: "pc" | "server"
  lastCommand: string
  lastExitCode: number | null
  commandCount?: number
  bufferLength: number
  createdAt: string
  updatedAt: string
}

export type PluginSettingFieldType =
  | "string"
  | "secret"
  | "number"
  | "boolean"
  | "select"
  | "textarea"
  | "string_array"

export type PluginRuntimeTarget = "sandbox" | "server" | "desktop" | "cross-platform"
export type PluginInstallScope = "user" | "global"
export type PluginCapability = "agent" | "service" | "provider" | "routes" | "events" | "desktop" | "ui"
export type PluginPermission =
  | "sessions:read"
  | "sessions:write"
  | "messages:send"
  | "models:read"
  | "accounts:read"
  | "providers:intercept"
  | "events:subscribe"
  | "network:outbound"
  | "storage:kv"
  | "routes:register"
  | "desktop:assets"
  | "desktop:sidecar"
  | "sandbox:exec"

export interface PluginRouteDef {
  method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE" | "ALL"
  path: string
  auth?: "public" | "user" | "admin"
  description?: string
}

export interface PluginProviderMiddlewareDef {
  providers: string[]
  hooks?: Array<"beforeRequest" | "afterResponse" | "resolveHeaders">
}

export interface PluginEngineConfig {
  entry?: string
  service?: {
    autoStart?: boolean
    restartOnCrash?: boolean
    maxRestarts?: number
  }
  events?: string[]
  routes?: PluginRouteDef[]
  providerMiddleware?: PluginProviderMiddlewareDef
}

export interface PluginDesktopAssetDef {
  id: string
  label?: string
  kind: "vsix" | "zip" | "binary" | "file"
  url: string
  filename?: string
  sha256?: string
  extract?: boolean
}

export interface PluginDesktopConfig {
  entry?: string
  assets?: PluginDesktopAssetDef[]
  minClientVersion?: string
}

export interface PluginUiActionDef {
  id: string
  label: string
  description?: string
  variant?: "primary" | "secondary" | "danger"
  target?: "server" | "desktop"
}

export interface PluginUiConfig {
  actions?: PluginUiActionDef[]
  statusBadge?: string
}

export interface PluginManifest {
  /** Required plugin: disabling/removing it needs an explicit risk confirmation. */
  required?: boolean
  riskWarning?: string
  id?: string
  name: string
  version: string
  description: string
  author?: string | { name: string; email?: string; url?: string }
  homepage?: string
  repository?: string
  license?: string
  keywords?: string[]
  icon?: string
  runtime?: PluginRuntimeTarget
  allowedScopes?: PluginInstallScope[]
  capabilities?: PluginCapability[]
  permissions?: PluginPermission[]
  engine?: PluginEngineConfig
  desktop?: PluginDesktopConfig
  ui?: PluginUiConfig
  minEngineVersion?: string
  minClientVersion?: string
  settingsSchema?: PluginSettingField[]
}

export interface PluginRuntimeLogEntry {
  ts: string
  level: "info" | "warn" | "error"
  message: string
}

export interface PluginRuntimeStatus {
  state: "idle" | "starting" | "running" | "stopped" | "error" | "disabled" | "unsupported"
  pid?: number
  startedAt?: string
  lastError?: string
  restarts: number
  logsTail?: PluginRuntimeLogEntry[]
}

export interface DesktopPluginAssetsStatus {
  pluginId: string
  assetsDir: string
  installed: Array<{
    id: string
    kind: "vsix" | "zip" | "binary" | "file"
    url: string
    path: string
    extractedDir: string | null
    sha256: string
    sizeBytes: number
    downloadedAt: string
  }>
}

export interface PluginSettingField {
  key: string
  label: string
  type: PluginSettingFieldType
  description?: string
  placeholder?: string
  default?: string | number | boolean | string[]
  required?: boolean
  min?: number
  max?: number
  step?: number
  options?: Array<{ value: string; label: string }>
  section?: string
  scope?: "install" | "user"
}

export interface PluginSkill {
  id: string
  name: string
  description: string
  content: string
  command?: string
  tags?: string[]
  allowedTools?: string[]
  sourcePath?: string
  enabled: boolean
}

export interface PluginRule {
  id: string
  title: string
  content: string
  globs?: string[]
  alwaysApply?: boolean
}

export interface PluginUpdateMeta {
  latestVersion?: string | null
  updateAvailable?: boolean
  lastCheckedAt?: string | null
  lastUpdatedAt?: string | null
  lastUpdateError?: string | null
  latestRef?: string | null
  latestCommitSha?: string | null
  installedCommitSha?: string | null
  releaseNotes?: string | null
  releaseUrl?: string | null
}

export interface InstalledPlugin {
  id: string
  /** Canonical ownership scope: "user" ("Для себя", 24/7 on server) or "global" ("Для всех", server-wide). */
  scope?: PluginInstallScope
  ownerUserId: string | null
  isShared: boolean
  slug: string
  name: string
  version: string
  description: string
  author: string
  iconUrl?: string | null
  format: "lessgravity"
  source: "builtin" | "local" | "github" | "custom"
  sourceUrl: string
  enabled: boolean
  runtime?: PluginRuntimeTarget
  capabilities?: PluginCapability[]
  permissions?: PluginPermission[]
  allowedScopes?: PluginInstallScope[]
  manifest?: PluginManifest
  skills: PluginSkill[]
  rules: PluginRule[]
  agents: Array<{ id: string; name: string; description: string; systemPrompt: string; model?: string }>
  mcpServers: Array<{ name: string; command?: string; args?: string[]; url?: string }>
  hooks: Array<{ event: string; matcher?: string; command?: string; description?: string }>
  settingsSchema: PluginSettingField[]
  settingsValues: Record<string, unknown>
  runtimeStatus?: PluginRuntimeStatus
  userSettingsValues?: Record<string, unknown>
  userEnabledOverride?: boolean | null
  autoUpdate?: boolean | null
  effectiveAutoUpdate?: boolean
  updateMeta?: PluginUpdateMeta
  canEdit?: boolean
  canDelete?: boolean
  createdAt: string
  updatedAt: string
}

export interface DiscoveredExternalSession {
  externalKey: string
  sourceApp: string
  sourceAppLabel: string
  title: string
  projectName: string
  projectRootPath: string
  sourceWorkspaceDir?: string
  model: string
  runtime?: string
  messageCount: number
  subagentCount?: number
  hasPlan?: boolean
  fileCount?: number
  createdAt: string
  updatedAt: string
  filePath: string
}

export interface DiscoveredAiAppSummary {
  id: string
  label: string
  detected: boolean
  sessionCount: number
  projectCount: number
  sessions: DiscoveredExternalSession[]
}

export interface ImportedToolCallPayload {
  id: string
  name: string
  arguments: string
}

export interface ImportedSubagentRunPayload {
  subagentId?: string
  agentName?: string
  name?: string
  role?: string
  model?: string
  requestedModel?: string
  toolPreset?: string
  status?: "running" | "completed" | "error"
  step?: number
  maxSteps?: number
  task?: string
  summary?: string
  error?: string
  startedAt?: string
  finishedAt?: string
  transcript?: SubagentTranscriptEntry[]
}

export interface ExternalSessionImportItem {
  externalKey: string
  sourceApp: string
  title: string
  projectName?: string
  projectRootPath?: string
  migratedAppDataDir?: string
  importedFiles?: Array<{ path: string; encoding?: "base64" | "utf8"; data: string }>
  importedTempFiles?: Array<{ path: string; encoding?: "base64" | "utf8"; data: string }>
  model?: string
  runtime?: string
  harnessSessionId?: string
  systemPrompt?: string
  gitRepoUrl?: string
  gitBranch?: string
  reasoningEffort?: string
  permissionMode?: PcPermissionMode
  plan?: SessionPlan | null
  customSubagents?: CustomSubagentDef[]
  subagents?: ImportedSubagentRunPayload[]
  subagentMessages?: Array<Partial<SubagentPeerMessage>>
  createdAt?: string
  updatedAt?: string
  messages: Array<{
    role: "user" | "assistant" | "system" | "tool"
    content: string
    thinking?: string
    toolCalls?: ImportedToolCallPayload[] | null
    toolCallId?: string | null
    toolName?: string | null
    model?: string
    usage?: Record<string, unknown>
    attachments?: ChatAttachment[]
    createdAt?: string
  }>
}

export interface ClientUpdaterConfig {
  clientAutoUpdateEnabled: boolean
  clientAutoUpdatePolicy?: AutoUpdatePolicy
  pinnedClientVersion: string
  lastCheckedAt: string | null
  isLocalDevBuild?: boolean
}

export interface ClientUpdateProgress {
  status:
    | "idle"
    | "checking"
    | "downloading"
    | "installing"
    | "ready_to_relaunch"
    | "opened_installer"
    | "error"
  version: string
  fileName?: string
  receivedBytes: number
  totalBytes: number
  percent: number
  message: string
  downloadedPath?: string
  releaseUrl?: string
  error?: string
}

export interface ClientUpdateResult {
  ok: boolean
  version: string
  installedInPlace?: boolean
  readyToRelaunch?: boolean
  downloadedPath?: string
  releaseUrl?: string
  alreadyRunning?: boolean
  error?: string
}

export interface DockerUpdateProgress {
  status: "idle" | "pulling" | "building" | "recreating" | "waiting_health" | "done" | "error"
  targetTag: string
  image: string
  message: string
  error?: string
}

export interface DesktopReleaseInfo {
  tag: string
  version: string
  major: number
  minor: number
  publishedAt: string
  url: string
  notes?: string
  platformAsset?: { name: string; downloadUrl: string; size: number } | null
}

export interface ServerSelfUpdateProgress {
  status: "idle" | "pulling" | "preparing" | "restarting" | "done" | "error"
  phase?: "idle" | "pulling" | "extracting" | "preparing" | "restarting" | "done" | "error"
  targetTag: string
  image: string
  percent: number
  downloadedBytes?: number
  totalBytes?: number
  layersDone?: number
  layersTotal?: number
  message: string
  error?: string
  updatedAt?: string
}

export interface UpdateStatusResponse {
  serverVersion: string
  serverMajor: number
  serverMinor: number
  clientVersion: string | null
  compatible: boolean
  requiresSyncUpdate: boolean
  reason: string
  recommendedCommonVersion: string
  recommendedClientVersion: string
  recommendedServerVersion: string
  latestDesktop: DesktopReleaseInfo | null
  latestEngine: DesktopReleaseInfo | null
  clientUpdateAvailable: boolean
  serverUpdateAvailable: boolean
  availableDesktopVersions: DesktopReleaseInfo[]
  availableEngineVersions?: DesktopReleaseInfo[]
  serverAutoUpdateEnabled?: boolean
  serverAutoUpdatePolicy?: AutoUpdatePolicy
  pinnedServerVersion?: string
  dockerImage?: string
  isLocalDeploy?: boolean
  selfUpdateSupported?: boolean
  bootId?: string
  serverUpdateProgress?: ServerSelfUpdateProgress
  checkedAt: string
  fetchError: string | null
}

export type NavTab =
  | "workspace"
  | "dashboard"
  | "accounts"
  | "proxies"
  | "gateway"
  | "monitor"
  | "plugins"
  | "admin"

export type NotificationCategory = "accounts" | "sessions" | "pc" | "network" | "system"

export type NotificationEventKey =
  | "accountQuotaRestored"
  | "accountQuotaLow"
  | "accountQuotaDepleted"
  | "accountQuotaChanged"
  | "accountHealthChanged"
  | "accountBalanceChanged"
  | "accountAddedOrRemoved"
  | "sessionCompleted"
  | "sessionError"
  | "sessionQuestion"
  | "sessionPlanCompleted"
  | "sessionContextCompacted"
  | "sessionSubagent"
  | "sessionTerminalExited"
  | "automationTriggered"
  | "pcApprovalRequested"
  | "pcBridgeStatus"
  | "followgSynced"
  | "gitEvents"
  | "proxyHealthChanged"
  | "gatewayErrors"
  | "routesUpdated"
  | "pluginUpdates"
  | "harnessUpdates"
  | "appAndServerUpdates"

export interface NotificationNavTarget {
  tab: NavTab
  sessionId?: string
  settingsSection?: string
}

export interface NotificationPreferences {
  inAppToasts: boolean
  osNotifications: boolean
  osOnlyWhenUnfocused: boolean
  quietMode: boolean
  quotaLowThresholdPct: number
  quotaDeltaPct: number
  balanceLowThresholdUsd: number
  events: Record<NotificationEventKey, boolean>
}

export interface StandaloneMcpServer {
  id: string
  ownerUserId: string | null
  isShared: boolean
  name: string
  label: string
  description: string
  transport: "stdio" | "http"
  target: "server" | "pc"
  command: string
  args: string[]
  url: string
  envKeys: string[]
  headerKeys: string[]
  enabled: boolean
  createdAt: string
  updatedAt: string
}

export interface McpServerTestResult {
  ok: boolean
  latencyMs: number
  tools: Array<{ name: string; description: string }>
  error?: string
}
