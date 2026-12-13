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
}

interface HostPortSpec {
  port: number
  software: string
  name: string
  provider: string
  checkOllamaTags?: boolean
}

const HOST_LOCAL_SPECS: HostPortSpec[] = [
  { port: 11434, software: "ollama", name: "Ollama", provider: "custom_openai", checkOllamaTags: true },
  { port: 1234, software: "lmstudio", name: "LM Studio", provider: "custom_openai" },
  { port: 8080, software: "llamacpp", name: "llama.cpp / LocalAI", provider: "custom_openai" },
  { port: 8000, software: "vllm", name: "vLLM", provider: "custom_openai" },
  { port: 1337, software: "jan", name: "Jan", provider: "custom_openai" },
  { port: 11435, software: "mlx", name: "MLX-LM", provider: "custom_openai" },
  { port: 5001, software: "koboldcpp", name: "KoboldCPP", provider: "custom_openai" },
  { port: 5000, software: "textgen", name: "Text Generation WebUI", provider: "custom_openai" },
  { port: 4000, software: "litellm", name: "LiteLLM", provider: "custom_openai" },
  { port: 8317, software: "cliproxyapi", name: "CLIProxyAPI", provider: "cliproxyapi" },
]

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
      if (id) out.push(id)
    }
  }
  if (Array.isArray(obj.models)) {
    for (const m of obj.models) {
      const id = String(m?.name || m?.model || m?.id || "").trim()
      if (id) out.push(id)
    }
  }
  return Array.from(new Set(out)).slice(0, 120)
}

async function probeHostPort(spec: HostPortSpec, timeoutMs: number): Promise<ScannedHostLocalApi | null> {
  const started = Date.now()
  const origin = `http://127.0.0.1:${spec.port}`
  let reachable = false
  let requiresAuth = false
  let models: string[] = []
  let software = spec.software
  let name = spec.name

  try {
    const res = await fetch(`${origin}/v1/models`, {
      method: "GET",
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(timeoutMs),
    })
    const ct = (res.headers.get("content-type") || "").toLowerCase()
    if (res.status === 401 || res.status === 403) {
      const txt = await res.text().catch(() => "")
      if (ct.includes("json") || /api.?key|unauthorized|bearer|openai|litellm/i.test(txt)) {
        reachable = true
        requiresAuth = true
      }
    } else if (res.ok) {
      const parsed = (await res.json().catch(() => null)) as Record<string, unknown> | null
      if (parsed && (Array.isArray(parsed.data) || parsed.object === "list" || Array.isArray(parsed.models))) {
        reachable = true
        models = extractModels(parsed)
      }
    }
  } catch {
    // port closed
  }

  if (spec.checkOllamaTags) {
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
          software = "ollama"
          name = "Ollama"
          models = Array.from(new Set([...models, ...extractModels(parsed)]))
        }
      }
    } catch {
      // ignore
    }
  }

  if (!reachable) return null
  return {
    id: `${software}:127.0.0.1:${spec.port}`,
    software,
    name,
    host: "127.0.0.1",
    port: spec.port,
    baseUrl: `${origin}/v1`,
    displayUrl: `${origin}/v1`,
    provider: software === "cliproxyapi" ? "cliproxyapi" : spec.provider,
    models,
    modelCount: models.length,
    latencyMs: Math.max(1, Date.now() - started),
    requiresAuth,
  }
}

export async function scanHostLocalApis(extraPorts?: number[]): Promise<{ servers: ScannedHostLocalApi[] }> {
  const specs: HostPortSpec[] = [...HOST_LOCAL_SPECS]
  const seen = new Set(specs.map((s) => s.port))
  for (const rawPort of extraPorts || []) {
    const p = Math.round(Number(rawPort))
    if (Number.isFinite(p) && p >= 1 && p <= 65535 && !seen.has(p)) {
      seen.add(p)
      specs.push({ port: p, software: "openai_compat", name: `Local API (:${p})`, provider: "custom_openai", checkOllamaTags: true })
    }
  }
  const results = (await Promise.all(specs.map((s) => probeHostPort(s, 1100)))).filter(
    (x): x is ScannedHostLocalApi => Boolean(x)
  )
  return { servers: results }
}
