import { execFile } from "node:child_process"
import { readFile } from "node:fs/promises"
import os from "node:os"
import { promisify } from "node:util"

const execFileAsync = promisify(execFile)

export type LocalApiDiscoverySource = "engine" | "docker_host" | "pc_bridge" | "lan" | "electron"

export interface ScannedHostLocalApi {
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
  source?: LocalApiDiscoverySource
  reachableFromEngine?: boolean
  unreachableReason?: string
  processName?: string
}

export interface ListeningPortInfo {
  port: number
  processName?: string
  host?: string
}

export interface ScanHostLocalApisOptions {
  extraPorts?: number[]
  extraUrls?: string[]
  excludePorts?: number[]
  existingAccountUrls?: string[]
  timeoutMs?: number
}

export interface ScanHostLocalApisResult {
  servers: ScannedHostLocalApi[]
  listeningPorts: number[]
  lanIps: string[]
}

interface HostPortSpec {
  port: number
  software: string
  name: string
  provider: string
  checkOllamaTags?: boolean
  checkLlamaProps?: boolean
  processName?: string
}

const HOST_LOCAL_SPECS: HostPortSpec[] = [
  {
    port: 11434,
    software: "ollama",
    name: "Ollama",
    provider: "custom_openai",
    checkOllamaTags: true,
  },
  { port: 1234, software: "lmstudio", name: "LM Studio", provider: "custom_openai" },
  {
    port: 8080,
    software: "llamacpp",
    name: "llama.cpp / LocalAI",
    provider: "custom_openai",
    checkLlamaProps: true,
  },
  { port: 8000, software: "vllm", name: "vLLM", provider: "custom_openai" },
  { port: 1337, software: "jan", name: "Jan", provider: "custom_openai" },
  { port: 11435, software: "mlx", name: "MLX-LM", provider: "custom_openai" },
  { port: 5001, software: "koboldcpp", name: "KoboldCPP", provider: "custom_openai" },
  { port: 5000, software: "textgen", name: "Text Generation WebUI", provider: "custom_openai" },
  { port: 4000, software: "litellm", name: "LiteLLM", provider: "custom_openai" },
  { port: 8317, software: "cliproxyapi", name: "CLIProxyAPI", provider: "cliproxyapi" },
]

const KNOWN_SPEC_PORTS = new Set(HOST_LOCAL_SPECS.map((s) => s.port))

const NON_CHAT_LOCAL_MODEL_RE =
  /(?:^|[-_/:])(embed|embedding|bge-|e5-|nomic-embed|mxbai-embed|all-minilm|rerank|whisper|tts|moderation)(?:[-_/:]|$)/i

const KNOWN_AI_PROCESS_RE =
  /(?:llama|ollama|lmstudio|lm-studio|vllm|tabby|kobold|mlx|sglang|litellm|localai|jan|exo|whisper|text-gen|cliproxy|open-webui|tgi|triton|aphrodite|exllama|mistralrs)/i

const EXCLUDED_NON_AI_PORTS = new Set([
  5432, // PostgreSQL
  3306, // MySQL / MariaDB
  6379, // Redis
  27017, // MongoDB
  5173, // Vite dev server
  5174, // Vite dev server alt
  5353, // mDNS
  7000, // macOS AirPlay Receiver
])

const MAX_DYNAMIC_PORTS = 64
const PROBE_CONCURRENCY = 16

function formatHostForUrl(host: string): string {
  const clean = String(host || "").trim().replace(/^\[|\]$/g, "")
  return clean.includes(":") ? `[${clean}]` : clean
}

async function mapWithConcurrency<T, R>(
  items: T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<R>
): Promise<R[]> {
  if (items.length === 0) return []
  const results = new Array<R>(items.length)
  let nextIndex = 0
  const workers = Array.from({ length: Math.min(Math.max(1, concurrency), items.length) }, async () => {
    while (true) {
      const idx = nextIndex++
      if (idx >= items.length) break
      results[idx] = await worker(items[idx], idx)
    }
  })
  await Promise.all(workers)
  return results
}

export function collectLocalLanIpv4s(): string[] {
  const out = new Set<string>()
  try {
    const ifaces = os.networkInterfaces()
    for (const entries of Object.values(ifaces)) {
      if (!entries) continue
      for (const iface of entries) {
        if (iface.internal) continue
        const fam = String(iface.family)
        if (fam !== "IPv4" && fam !== "4") continue
        const addr = String(iface.address || "").trim()
        if (!addr || addr.startsWith("169.254.") || addr.startsWith("127.")) continue
        out.add(addr)
      }
    }
  } catch {
    // ignore
  }
  return Array.from(out)
}

function isLocalOrLanUrl(rawUrl?: string | null): boolean {
  if (!rawUrl) return false
  try {
    const u = new URL(rawUrl)
    const h = u.hostname.toLowerCase().replace(/^\[|\]$/g, "")
    if (
      h === "127.0.0.1" ||
      h === "localhost" ||
      h === "::1" ||
      h === "0.0.0.0" ||
      h === "host.docker.internal" ||
      h === "gateway.docker.internal" ||
      h.endsWith(".local") ||
      h.endsWith(".lan")
    ) {
      return true
    }
    if (/^10\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(h)) return true
    if (/^192\.168\.\d{1,3}\.\d{1,3}$/.test(h)) return true
    const m172 = /^172\.(\d{1,3})\.\d{1,3}\.\d{1,3}$/.exec(h)
    if (m172) {
      const second = Number(m172[1])
      if (second >= 16 && second <= 31) return true
    }
    return false
  } catch {
    return false
  }
}

function normalizeLocalBaseUrl(rawUrl: string): string {
  let clean = String(rawUrl || "").trim().replace(/\/+$/, "")
  if (!/^https?:\/\//i.test(clean)) {
    clean = `http://${clean}`
  }
  const u = new URL(clean)
  let path = u.pathname.replace(/\/+$/, "")
  if (!path || path === "/") {
    path = "/v1"
  } else if (
    path.endsWith("/api/tags") ||
    path.endsWith("/v1/models") ||
    path.endsWith("/v1/chat/completions") ||
    path.endsWith("/props")
  ) {
    path = "/v1"
  }
  u.pathname = path
  u.search = ""
  u.hash = ""
  return u.toString().replace(/\/+$/, "")
}

function decodeProcNetIpv4(hex8: string): string | null {
  if (!/^[0-9a-fA-F]{8}$/.test(hex8)) return null
  const octets = [
    parseInt(hex8.slice(6, 8), 16),
    parseInt(hex8.slice(4, 6), 16),
    parseInt(hex8.slice(2, 4), 16),
    parseInt(hex8.slice(0, 2), 16),
  ]
  if (octets.some((n) => !Number.isFinite(n) || n < 0 || n > 255)) return null
  return octets.join(".")
}

function decodeProcNetIpv6(hex32: string): string | null {
  if (!/^[0-9a-fA-F]{32}$/.test(hex32)) return null
  const upper = hex32.toUpperCase()
  if (upper === "00000000000000000000000000000000") return "::"
  if (
    upper === "00000000000000000000000001000000" ||
    upper === "00000000000000000000000000000001"
  ) {
    return "::1"
  }
  if (upper.startsWith("0000000000000000FFFF0000")) {
    return decodeProcNetIpv4(upper.slice(24, 32))
  }
  const groups: string[] = []
  for (let w = 0; w < 4; w++) {
    const word = upper.slice(w * 8, (w + 1) * 8)
    groups.push(parseInt(word.slice(6, 8) + word.slice(4, 6), 16).toString(16))
    groups.push(parseInt(word.slice(2, 4) + word.slice(0, 2), 16).toString(16))
  }
  return groups.join(":")
}

function normalizeListeningHost(rawHost: string): string {
  const h = rawHost.trim().replace(/^\[|\]$/g, "")
  if (!h || h === "*" || h === "0.0.0.0") return "127.0.0.1"
  if (h === "::" || h === "::1") return "::1"
  if (h.toLowerCase() === "localhost") return "127.0.0.1"
  return h
}

function listeningHostPriority(host?: string): number {
  if (!host || host === "127.0.0.1") return 0
  if (host === "::1") return 1
  return 2
}

/**
 * Dynamically enumerates TCP LISTEN ports on the user's PC (macOS `lsof`,
 * Linux `/proc/net/tcp` + `/proc/net/tcp6` + optional `ss`, Windows `netstat`).
 */
export async function enumerateLocalListeningPorts(opts?: {
  excludePorts?: number[]
  extraPorts?: number[]
}): Promise<ListeningPortInfo[]> {
  const excludeSet = new Set<number>()
  for (const p of opts?.excludePorts || []) {
    const n = Math.round(Number(p))
    if (Number.isFinite(n) && n >= 1 && n <= 65535) excludeSet.add(n)
  }
  const extraSet = new Set<number>()
  for (const p of opts?.extraPorts || []) {
    const n = Math.round(Number(p))
    if (Number.isFinite(n) && n >= 1 && n <= 65535) extraSet.add(n)
  }

  const byPort = new Map<number, ListeningPortInfo>()
  const recordEntry = (port: number, host?: string, processName?: string) => {
    if (!Number.isFinite(port) || port < 1 || port > 65535) return
    const cleanProc = processName?.replace(/\\x20/g, " ").trim() || undefined
    const normHost = host ? normalizeListeningHost(host) : undefined
    const prev = byPort.get(port)
    if (!prev) {
      byPort.set(port, {
        port,
        ...(cleanProc ? { processName: cleanProc } : {}),
        ...(normHost ? { host: normHost } : {}),
      })
      return
    }
    if (cleanProc && (!prev.processName || KNOWN_AI_PROCESS_RE.test(cleanProc))) {
      prev.processName = cleanProc
    }
    if (normHost && (!prev.host || listeningHostPriority(normHost) < listeningHostPriority(prev.host))) {
      prev.host = normHost
    }
  }

  if (process.platform === "darwin") {
    try {
      const { stdout } = await execFileAsync(
        "lsof",
        ["-nP", "-iTCP", "-sTCP:LISTEN", "-F", "pcn"],
        { timeout: 2500, maxBuffer: 2 * 1024 * 1024 }
      )
      let currentProcess: string | undefined
      for (const line of stdout.split(/\r?\n/)) {
        if (!line) continue
        const tag = line[0]
        const val = line.slice(1)
        if (tag === "p") {
          currentProcess = undefined
        } else if (tag === "c") {
          currentProcess = val.replace(/\\x20/g, " ").trim() || undefined
        } else if (tag === "n") {
          const localPart = val.split("->")[0].trim()
          const colonIdx = localPart.lastIndexOf(":")
          if (colonIdx <= 0) continue
          const port = Number(localPart.slice(colonIdx + 1))
          const rawHost = localPart.slice(0, colonIdx)
          recordEntry(port, rawHost, currentProcess)
        }
      }
    } catch {
      // lsof failed or timed out
    }
  } else if (process.platform === "linux") {
    const parseProcFile = async (path: string, isV6: boolean) => {
      try {
        const content = await readFile(path, "utf8")
        const lines = content.split(/\r?\n/).slice(1)
        for (const line of lines) {
          const cols = line.trim().split(/\s+/)
          if (cols.length < 4) continue
          if (cols[3].toUpperCase() !== "0A") continue
          const localParts = cols[1].split(":")
          if (localParts.length !== 2) continue
          const port = parseInt(localParts[1], 16)
          const decodedHost = isV6
            ? decodeProcNetIpv6(localParts[0])
            : decodeProcNetIpv4(localParts[0])
          recordEntry(port, decodedHost || undefined)
        }
      } catch {
        // ignore missing /proc/net/tcp6
      }
    }
    await Promise.all([parseProcFile("/proc/net/tcp", false), parseProcFile("/proc/net/tcp6", true)])

    try {
      const { stdout } = await execFileAsync("ss", ["-tlnpH"], {
        timeout: 1500,
        maxBuffer: 1024 * 1024,
      })
      for (const line of stdout.split(/\r?\n/)) {
        const trimmed = line.trim()
        if (!trimmed) continue
        const cols = trimmed.split(/\s+/)
        if (cols.length < 4) continue
        const localAddr = cols[3]
        const colonIdx = localAddr.lastIndexOf(":")
        if (colonIdx <= 0) continue
        const port = Number(localAddr.slice(colonIdx + 1))
        const rawHost = localAddr.slice(0, colonIdx).replace(/%[^/\]]+/, "")
        const procMatch = /users:\(\("([^"]+)"/.exec(trimmed)
        recordEntry(port, rawHost, procMatch?.[1])
      }
    } catch {
      // ss optional
    }
  } else if (process.platform === "win32") {
    const pidPorts: Array<{ pid: string; port: number; host: string }> = []
    try {
      const { stdout } = await execFileAsync("netstat", ["-ano", "-p", "TCP"], {
        timeout: 2500,
        maxBuffer: 2 * 1024 * 1024,
      })
      for (const line of stdout.split(/\r?\n/)) {
        const trimmed = line.trim()
        if (!trimmed || !/^TCP\s+/i.test(trimmed)) continue
        const cols = trimmed.split(/\s+/)
        if (cols.length < 5) continue
        const state = cols[3]
        if (!/^(?:LISTENING|LISTEN|ПРОСЛУШИВАНИЕ)$/i.test(state)) continue
        const localAddr = cols[1]
        const colonIdx = localAddr.lastIndexOf(":")
        if (colonIdx <= 0) continue
        const port = Number(localAddr.slice(colonIdx + 1))
        const rawHost = localAddr.slice(0, colonIdx)
        const pid = cols[4]
        pidPorts.push({ pid, port, host: rawHost })
        recordEntry(port, rawHost)
      }
    } catch {
      // netstat failed
    }

    if (pidPorts.length > 0) {
      try {
        const { stdout } = await execFileAsync("tasklist", ["/FO", "CSV", "/NH"], {
          timeout: 1500,
          maxBuffer: 2 * 1024 * 1024,
        })
        const pidToName = new Map<string, string>()
        for (const line of stdout.split(/\r?\n/)) {
          const m = /^"([^"]+)","(\d+)"/.exec(line.trim())
          if (m) pidToName.set(m[2], m[1].replace(/\.exe$/i, ""))
        }
        for (const item of pidPorts) {
          const name = pidToName.get(item.pid)
          if (name) recordEntry(item.port, item.host, name)
        }
      } catch {
        // tasklist optional
      }
    }
  }

  const filtered: ListeningPortInfo[] = []
  for (const entry of byPort.values()) {
    const { port, processName } = entry
    if (excludeSet.has(port)) continue
    const isExplicit = extraSet.has(port)
    const isAiProc = Boolean(processName && KNOWN_AI_PROCESS_RE.test(processName))

    if (!isExplicit) {
      if (EXCLUDED_NON_AI_PORTS.has(port)) continue
      if (port < 1024) continue
      if (port >= 49152 && !isAiProc) continue
      if (processName && /^ControlCenter$/i.test(processName)) continue
    }
    filtered.push(entry)
  }

  const priorityRank = (e: ListeningPortInfo): number => {
    if (e.processName && KNOWN_AI_PROCESS_RE.test(e.processName)) return 0
    if (KNOWN_SPEC_PORTS.has(e.port)) return 1
    if (extraSet.has(e.port)) return 2
    return 3
  }

  filtered.sort((a, b) => priorityRank(a) - priorityRank(b) || a.port - b.port)
  return filtered
}

function classifySoftwareFromProcessName(processName?: string): { software: string; name: string } | null {
  if (!processName) return null
  const p = processName.toLowerCase()
  if (p.includes("ollama")) return { software: "ollama", name: "Ollama" }
  if (p.includes("llama")) return { software: "llamacpp", name: "llama.cpp" }
  if (p.includes("lmstudio") || p.includes("lm-studio")) return { software: "lmstudio", name: "LM Studio" }
  if (p.includes("vllm")) return { software: "vllm", name: "vLLM" }
  if (p.includes("mlx")) return { software: "mlx", name: "MLX-LM" }
  if (p.includes("kobold")) return { software: "koboldcpp", name: "KoboldCPP" }
  if (p.includes("litellm")) return { software: "litellm", name: "LiteLLM" }
  if (p.includes("localai")) return { software: "localai", name: "LocalAI" }
  if (p.includes("jan")) return { software: "jan", name: "Jan" }
  if (p.includes("cliproxy")) return { software: "cliproxyapi", name: "CLIProxyAPI" }
  if (p.includes("tabby")) return { software: "openai_compat", name: "TabbyAPI" }
  if (p.includes("sglang")) return { software: "openai_compat", name: "SGLang" }
  if (p.includes("text-gen")) return { software: "textgen", name: "Text Generation WebUI" }
  return null
}

function classifySoftware(
  spec: HostPortSpec,
  headers: Headers,
  modelsJson: unknown,
  ollamaDetected: boolean,
  llamaPropsDetected: boolean
): { software: string; name: string } {
  const srv = (headers.get("server") || "").toLowerCase()
  const powered = (headers.get("x-powered-by") || "").toLowerCase()

  if (ollamaDetected || srv.includes("ollama")) {
    return { software: "ollama", name: "Ollama" }
  }
  if (llamaPropsDetected || srv.includes("llama.cpp")) {
    return { software: "llamacpp", name: "llama.cpp" }
  }
  if (srv.includes("uvicorn") || srv.includes("vllm")) {
    if (spec.port === 4000) return { software: "litellm", name: "LiteLLM" }
    return { software: "vllm", name: "vLLM" }
  }
  if (powered.includes("lm studio") || srv.includes("lm studio")) {
    return { software: "lmstudio", name: "LM Studio" }
  }
  if (modelsJson && typeof modelsJson === "object") {
    const data = (modelsJson as { data?: Array<{ owned_by?: string }> }).data
    if (Array.isArray(data)) {
      const owners = data.map((d) => String(d?.owned_by || "").toLowerCase())
      if (owners.some((o) => o === "library" || o.includes("ollama"))) {
        return { software: "ollama", name: "Ollama" }
      }
      if (owners.some((o) => o.includes("organization_owner") || o.includes("lmstudio"))) {
        return { software: "lmstudio", name: "LM Studio" }
      }
      if (owners.some((o) => o.includes("llamacpp"))) {
        return { software: "llamacpp", name: "llama.cpp" }
      }
      if (owners.some((o) => o.includes("vllm"))) {
        return { software: "vllm", name: "vLLM" }
      }
      if (owners.some((o) => o.includes("localai"))) {
        return { software: "localai", name: "LocalAI" }
      }
      if (owners.some((o) => o.includes("mlx"))) {
        return { software: "mlx", name: "MLX-LM" }
      }
    }
  }
  const byProc = classifySoftwareFromProcessName(spec.processName)
  if (byProc) return byProc
  return { software: spec.software, name: spec.name }
}

function extractModels(payload: unknown): string[] {
  if (!payload || typeof payload !== "object") return []
  const obj = payload as {
    data?: Array<{ id?: string; name?: string; model?: string; type?: string }>
    models?: Array<{ id?: string; name?: string; model?: string }>
  }
  const out: string[] = []
  if (Array.isArray(obj.data)) {
    for (const m of obj.data) {
      if (String(m?.type || "").toLowerCase().includes("embed")) continue
      const id = String(m?.id || m?.name || m?.model || "").trim()
      if (id && !NON_CHAT_LOCAL_MODEL_RE.test(id)) out.push(id)
    }
  }
  if (Array.isArray(obj.models)) {
    for (const m of obj.models) {
      const id = String(m?.name || m?.model || m?.id || "").trim()
      if (id && !NON_CHAT_LOCAL_MODEL_RE.test(id)) out.push(id)
    }
  }
  return Array.from(new Set(out)).slice(0, 120)
}

async function isLessgravityEngineOrigin(origin: string, timeoutMs: number): Promise<boolean> {
  try {
    const res = await fetch(`${origin}/health`, {
      method: "GET",
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(Math.min(timeoutMs, 600)),
    })
    if ((res.headers.get("x-service") || "").toLowerCase() === "lessgravity-engine") {
      return true
    }
    if (!res.ok) return false
    const ct = (res.headers.get("content-type") || "").toLowerCase()
    if (!ct.includes("json")) return false
    const parsed = (await res.json().catch(() => null)) as Record<string, unknown> | null
    if (parsed && String(parsed.service || "").toLowerCase() === "lessgravity-engine") {
      return true
    }
  } catch {
    // ignore
  }
  return false
}

async function probeHostTarget(
  host: string,
  spec: HostPortSpec,
  timeoutMs: number,
  protocol: "http" | "https" = "http",
  customBasePath = "",
  excludedEnginePorts?: Set<number>
): Promise<ScannedHostLocalApi | null> {
  const started = Date.now()
  const cleanHost = host.trim().replace(/^\[|\]$/g, "")
  const origin = `${protocol}://${formatHostForUrl(cleanHost)}:${spec.port}`
  const v1Prefix = customBasePath ? customBasePath.replace(/\/+$/, "") : "/v1"
  let reachable = false
  let requiresAuth = false
  let authBody = ""
  let ollamaDetected = false
  let llamaPropsDetected = false
  let models: string[] = []
  let modelsJson: unknown = null
  let respHeaders = new Headers()

  try {
    const res = await fetch(`${origin}${v1Prefix}/models`, {
      method: "GET",
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(timeoutMs),
    })
    respHeaders = res.headers
    const ct = (res.headers.get("content-type") || "").toLowerCase()
    if ((res.headers.get("x-service") || "").toLowerCase() === "lessgravity-engine") {
      excludedEnginePorts?.add(spec.port)
      return null
    }
    if (res.status === 401 || res.status === 403) {
      const txt = await res.text().catch(() => "")
      if (/lessgravity-engine|Master\s*\(\.env\)\s*or\s*User\s*API\s*key/i.test(txt)) {
        excludedEnginePorts?.add(spec.port)
        return null
      }
      if (ct.includes("json") || /api.?key|unauthorized|bearer|openai|litellm/i.test(txt)) {
        reachable = true
        requiresAuth = true
        authBody = txt
      }
    } else if (res.ok) {
      const parsed = (await res.json().catch(() => null)) as Record<string, unknown> | null
      if (parsed && String(parsed.service || "").toLowerCase() === "lessgravity-engine") {
        excludedEnginePorts?.add(spec.port)
        return null
      }
      if (parsed && (Array.isArray(parsed.data) || parsed.object === "list" || Array.isArray(parsed.models))) {
        reachable = true
        modelsJson = parsed
        models = extractModels(parsed)
      }
    }
  } catch {
    // port closed or timed out
  }

  const shouldCheckOllama =
    spec.checkOllamaTags ||
    (!reachable && (spec.port === 11434 || Boolean(spec.processName && /ollama/i.test(spec.processName))))
  if (shouldCheckOllama && !((respHeaders.get("server") || "").toLowerCase().includes("llama.cpp"))) {
    try {
      const res = await fetch(`${origin}/api/tags`, {
        method: "GET",
        headers: { Accept: "application/json" },
        signal: AbortSignal.timeout(Math.min(timeoutMs, 900)),
      })
      if (res.ok) {
        const parsed = (await res.json().catch(() => null)) as { models?: unknown[] } | null
        if (parsed && Array.isArray(parsed.models)) {
          reachable = true
          ollamaDetected = true
          models = Array.from(new Set([...models, ...extractModels(parsed)]))
        }
      }
    } catch {
      // ignore
    }
  }

  if (!reachable) return null

  // CRITICAL Self-Exclusion: NEVER discover Lessgravity Engine itself!
  if (await isLessgravityEngineOrigin(origin, timeoutMs)) {
    excludedEnginePorts?.add(spec.port)
    return null
  }

  // Guard against non-AI local apps with global 401/403 auth middleware on every URL
  if (requiresAuth) {
    const hasExplicitAiMarker =
      /api.?key|openai|litellm|llama\.cpp|ollama|vllm|lm.?studio|cliproxy/i.test(authBody) ||
      /llama|ollama|vllm|lm studio/i.test(respHeaders.get("server") || "") ||
      Boolean(spec.processName && KNOWN_AI_PROCESS_RE.test(spec.processName))
    if (!hasExplicitAiMarker) {
      try {
        const probe404 = await fetch(`${origin}/__lg_nonexistent_probe__`, {
          method: "GET",
          signal: AbortSignal.timeout(Math.min(timeoutMs, 500)),
        })
        if (probe404.status === 401 || probe404.status === 403) {
          return null
        }
      } catch {
        // ignore
      }
    }
  }

  // llama.cpp `/props` fingerprint check
  const srvHdr = (respHeaders.get("server") || "").toLowerCase()
  const shouldCheckLlamaProps =
    !ollamaDetected &&
    !requiresAuth &&
    (spec.checkLlamaProps ||
      srvHdr.includes("llama") ||
      Boolean(spec.processName && /llama/i.test(spec.processName)) ||
      spec.software === "openai_compat")
  if (shouldCheckLlamaProps) {
    try {
      const res = await fetch(`${origin}/props`, {
        method: "GET",
        headers: { Accept: "application/json" },
        signal: AbortSignal.timeout(Math.min(timeoutMs, 500)),
      })
      if (res.ok) {
        const j = (await res.json().catch(() => null)) as Record<string, unknown> | null
        if (
          j &&
          ("default_generation_settings" in j ||
            "total_slots" in j ||
            "model_path" in j ||
            "model_alias" in j)
        ) {
          llamaPropsDetected = true
          const alias = typeof j.model_alias === "string" ? j.model_alias.trim() : ""
          if (models.length === 0 && alias && !NON_CHAT_LOCAL_MODEL_RE.test(alias)) {
            models = [alias]
          }
        }
      }
    } catch {
      // ignore
    }
  }

  const { software, name } = classifySoftware(
    spec,
    respHeaders,
    modelsJson,
    ollamaDetected,
    llamaPropsDetected
  )
  const isLoopback = cleanHost === "127.0.0.1" || cleanHost === "localhost" || cleanHost === "::1"
  const fullBaseUrl = `${origin}${v1Prefix}`

  return {
    id: `${software}:${cleanHost}:${spec.port}`,
    software,
    name,
    host: cleanHost,
    port: spec.port,
    baseUrl: fullBaseUrl,
    displayUrl: fullBaseUrl,
    provider: software === "cliproxyapi" ? "cliproxyapi" : spec.provider,
    models,
    modelCount: models.length,
    latencyMs: Math.max(1, Date.now() - started),
    requiresAuth,
    source: isLoopback ? "electron" : "lan",
    ...(spec.processName ? { processName: spec.processName } : {}),
  }
}

export async function scanHostLocalApis(
  input?: number[] | ScanHostLocalApisOptions
): Promise<ScanHostLocalApisResult> {
  const opts: ScanHostLocalApisOptions = Array.isArray(input) ? { extraPorts: input } : input || {}
  const timeoutMs = Math.max(300, Math.min(5000, Math.round(opts.timeoutMs ?? 1100)))

  const excludeSet = new Set<number>()
  for (const rawPort of opts.excludePorts || []) {
    const p = Math.round(Number(rawPort))
    if (Number.isFinite(p) && p >= 1 && p <= 65535) excludeSet.add(p)
  }

  const extraPortsSet = new Set<number>()
  const extraUrlsList: string[] = [...(opts.extraUrls || [])]
  for (const rawPort of opts.extraPorts || []) {
    const p = Math.round(Number(rawPort))
    if (Number.isFinite(p) && p >= 1 && p <= 65535 && !excludeSet.has(p)) {
      extraPortsSet.add(p)
    }
  }
  for (const rawUrl of opts.existingAccountUrls || []) {
    if (!isLocalOrLanUrl(rawUrl)) continue
    try {
      const u = new URL(rawUrl)
      const p = Number(u.port || (u.protocol === "https:" ? 443 : 80))
      const h = u.hostname.toLowerCase().replace(/^\[|\]$/g, "")
      if (Number.isFinite(p) && p >= 1 && p <= 65535 && !excludeSet.has(p)) {
        if (h === "127.0.0.1" || h === "localhost" || h === "::1" || h === "host.docker.internal") {
          extraPortsSet.add(p)
        } else {
          extraUrlsList.push(rawUrl)
        }
      }
    } catch {
      // ignore
    }
  }

  const lanIps = collectLocalLanIpv4s()
  const listeningEntries = await enumerateLocalListeningPorts({
    excludePorts: Array.from(excludeSet),
    extraPorts: Array.from(extraPortsSet),
  })
  const listeningByPort = new Map<number, ListeningPortInfo>()
  for (const entry of listeningEntries) {
    listeningByPort.set(entry.port, entry)
  }

  const specs: HostPortSpec[] = []
  const specByPort = new Map<number, HostPortSpec>()
  const addSpec = (spec: HostPortSpec) => {
    if (excludeSet.has(spec.port)) return
    const existing = specByPort.get(spec.port)
    if (existing) {
      if (spec.processName && !existing.processName) existing.processName = spec.processName
      if (spec.checkOllamaTags) existing.checkOllamaTags = true
      if (spec.checkLlamaProps) existing.checkLlamaProps = true
      return
    }
    specByPort.set(spec.port, spec)
    specs.push(spec)
  }

  // 1) Known AI process listening ports FIRST (e.g. llama-server on :8044)
  for (const entry of listeningEntries) {
    if (entry.processName && KNOWN_AI_PROCESS_RE.test(entry.processName)) {
      const known = HOST_LOCAL_SPECS.find((k) => k.port === entry.port)
      const byProc = classifySoftwareFromProcessName(entry.processName)
      addSpec({
        port: entry.port,
        software: known?.software || byProc?.software || "openai_compat",
        name: known?.name || byProc?.name || `Local API (:${entry.port})`,
        provider: known?.provider || (byProc?.software === "cliproxyapi" ? "cliproxyapi" : "custom_openai"),
        checkOllamaTags: known?.checkOllamaTags || /ollama/i.test(entry.processName),
        checkLlamaProps: true,
        processName: entry.processName,
      })
    }
  }

  // 2) Well-known AI server default ports
  for (const known of HOST_LOCAL_SPECS) {
    const listening = listeningByPort.get(known.port)
    addSpec({
      ...known,
      ...(listening?.processName ? { processName: listening.processName } : {}),
    })
  }

  // 3) Explicit extraPorts
  for (const p of extraPortsSet) {
    const listening = listeningByPort.get(p)
    const byProc = classifySoftwareFromProcessName(listening?.processName)
    addSpec({
      port: p,
      software: byProc?.software || "openai_compat",
      name: byProc?.name || `Local API (:${p})`,
      provider: byProc?.software === "cliproxyapi" ? "cliproxyapi" : "custom_openai",
      checkOllamaTags: true,
      checkLlamaProps: true,
      ...(listening?.processName ? { processName: listening.processName } : {}),
    })
  }

  // 4) Remaining dynamically enumerated TCP listening ports (capped at MAX_DYNAMIC_PORTS)
  let dynamicAdded = 0
  for (const entry of listeningEntries) {
    if (specByPort.has(entry.port)) continue
    if (dynamicAdded >= MAX_DYNAMIC_PORTS) break
    dynamicAdded++
    addSpec({
      port: entry.port,
      software: "openai_compat",
      name: `Local API (:${entry.port})`,
      provider: "custom_openai",
      checkOllamaTags: false,
      checkLlamaProps: true,
      ...(entry.processName ? { processName: entry.processName } : {}),
    })
  }

  interface ProbeTask {
    host: string
    spec: HostPortSpec
    timeoutMs: number
    protocol: "http" | "https"
    customBasePath: string
  }

  const probeTasks: ProbeTask[] = []
  const seenProbeKeys = new Set<string>()
  const enqueueProbe = (task: ProbeTask) => {
    const key = `${task.protocol}://${formatHostForUrl(task.host)}:${task.spec.port}${task.customBasePath || "/v1"}`
    if (seenProbeKeys.has(key)) return
    seenProbeKeys.add(key)
    probeTasks.push(task)
  }

  for (const spec of specs) {
    const listening = listeningByPort.get(spec.port)
    const primaryHost = listening?.host || "127.0.0.1"
    enqueueProbe({ host: primaryHost, spec, timeoutMs, protocol: "http", customBasePath: "" })
    if (primaryHost !== "127.0.0.1") {
      enqueueProbe({ host: "127.0.0.1", spec, timeoutMs, protocol: "http", customBasePath: "" })
    }
  }

  // Always probe any explicit custom URLs directly
  for (const raw of extraUrlsList) {
    const trimmed = String(raw || "").trim()
    if (!trimmed) continue
    try {
      const normalized = normalizeLocalBaseUrl(trimmed)
      const u = new URL(normalized)
      if (!isLocalOrLanUrl(normalized)) continue
      const port = Number(u.port || (u.protocol === "https:" ? 443 : 80))
      if (excludeSet.has(port)) continue
      const protocol = u.protocol === "https:" ? "https" : "http"
      const customPath = u.pathname || "/v1"
      const cleanHost = u.hostname.replace(/^\[|\]$/g, "")
      const listening = listeningByPort.get(port)
      enqueueProbe({
        host: cleanHost,
        spec: {
          port,
          software: "openai_compat",
          name: `Local API (${cleanHost}:${port})`,
          provider: "custom_openai",
          checkOllamaTags: true,
          checkLlamaProps: true,
          ...(listening?.processName ? { processName: listening.processName } : {}),
        },
        timeoutMs: Math.max(timeoutMs, 1800),
        protocol,
        customBasePath: customPath,
      })
    } catch {
      // ignore invalid URL
    }
  }

  const excludedEnginePorts = new Set<number>()
  const rawResults = (
    await mapWithConcurrency(probeTasks, PROBE_CONCURRENCY, (task) =>
      probeHostTarget(
        task.host,
        task.spec,
        task.timeoutMs,
        task.protocol,
        task.customBasePath,
        excludedEnginePorts
      )
    )
  ).filter((x): x is ScannedHostLocalApi => Boolean(x))

  // Deduplicate equivalent loopback endpoints (prefer 127.0.0.1 over ::1)
  const byKey = new Map<string, ScannedHostLocalApi>()
  for (const item of rawResults) {
    const isLoop = item.host === "127.0.0.1" || item.host === "localhost" || item.host === "::1"
    const key = isLoop ? `local:${item.port}` : `${item.host}:${item.port}`
    const prev = byKey.get(key)
    if (!prev || (prev.host !== "127.0.0.1" && item.host === "127.0.0.1")) {
      if (prev) {
        if (!item.processName && prev.processName) item.processName = prev.processName
        if (prev.models.length > item.models.length) {
          item.models = Array.from(new Set([...item.models, ...prev.models]))
          item.modelCount = item.models.length
        }
      }
      byKey.set(key, item)
    } else {
      if (!prev.processName && item.processName) prev.processName = item.processName
      if (item.models.length > prev.models.length) {
        prev.models = Array.from(new Set([...prev.models, ...item.models]))
        prev.modelCount = prev.models.length
      }
    }
  }

  const servers = Array.from(byKey.values()).sort(
    (a, b) => b.modelCount - a.modelCount || a.port - b.port
  )

  // Return confirmed AI server ports first, plus remaining non-Engine enumerated listening ports
  const listeningPorts = Array.from(
    new Set([
      ...servers.map((s) => s.port),
      ...listeningEntries
        .map((e) => e.port)
        .filter((p) => !excludedEnginePorts.has(p)),
    ])
  ).slice(0, 64)

  return {
    servers,
    listeningPorts,
    lanIps,
  }
}
