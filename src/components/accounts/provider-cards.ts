import { tr } from "../../i18n"

export interface ProviderCardDef {
  id: string
  name: string
  subtitle: string
  category: "subscription" | "api" | "relay"
  authKind: "browser_oauth" | "device_oauth" | "zcode_oauth" | "api_key"
  accent: string
  keyPortalUrl?: string
  defaultBaseUrl?: string
}

/**
 * How many models of this account are REALLY usable right now: skips models the provider has
 * already rejected (per-model cooldown) and premium models on accounts whose metered credits are
 * exhausted. Keeps the UI from promising models that cannot serve a single request.
 */
export function countUsableModels(acc: {
  provider: string
  models: string[]
  quota?: {
    perModel?: Record<string, { cooldownUntil?: string | null }>
    credits?: { remaining: number; unlimited: boolean }
    modelBilling?: Record<string, { premium: boolean }>
  }
}): number {
  const now = Date.now()
  const perModel = acc.quota?.perModel || {}
  const billing = acc.quota?.modelBilling || {}
  const credits = acc.quota?.credits
  const creditsExhausted = Boolean(credits && !credits.unlimited && credits.remaining <= 0)
  const baseUsable = new Map<string, boolean>()
  for (const m of acc.models) {
    const base = m.replace(/-(extra-low|minimal|low|medium|high|xhigh|max)$/i, "")
    const cooled = Boolean(perModel[m]?.cooldownUntil && Date.parse(String(perModel[m].cooldownUntil)) > now)
    const premium = billing[m]?.premium ?? billing[base]?.premium ?? acc.provider === "copilot"
    const usable = !cooled && !(creditsExhausted && premium)
    baseUsable.set(base, Boolean(baseUsable.get(base)) || usable)
  }
  let usableCount = 0
  for (const usable of baseUsable.values()) if (usable) usableCount++
  return usableCount
}

export function countUniqueBaseModels(models: string[]): number {
  const bases = new Set<string>()
  for (const m of models) {
    bases.add(m.replace(/-(extra-low|minimal|low|medium|high|xhigh|max)$/i, ""))
  }
  return bases.size
}

export const PROVIDER_CARDS: ProviderCardDef[] = [
  {
    id: "antigravity",
    name: "Google Antigravity",
    subtitle: "Google OAuth",
    category: "subscription",
    authKind: "browser_oauth",
    accent: "from-sky-500/20 to-blue-600/10 border-sky-500/35 hover:border-sky-400/70",
  },
  {
    id: "claude",
    name: "Claude (Pro / Max)",
    subtitle: "claude.ai OAuth",
    category: "subscription",
    authKind: "browser_oauth",
    accent: "from-amber-500/20 to-orange-600/10 border-amber-500/35 hover:border-amber-400/70",
  },
  {
    id: "codex",
    name: "ChatGPT / Codex",
    subtitle: "OpenAI OAuth",
    category: "subscription",
    authKind: "browser_oauth",
    accent: "from-emerald-500/20 to-teal-600/10 border-emerald-500/35 hover:border-emerald-400/70",
  },
  {
    id: "gemini",
    name: "Google Gemini",
    subtitle: "Google OAuth / AI Studio",
    category: "subscription",
    authKind: "browser_oauth",
    keyPortalUrl: "https://aistudio.google.com/apikey",
    accent: "from-blue-500/20 to-indigo-600/10 border-blue-500/35 hover:border-blue-400/70",
  },
  {
    id: "copilot",
    name: "GitHub Copilot",
    subtitle: "GitHub OAuth",
    category: "subscription",
    authKind: "device_oauth",
    accent: "from-slate-400/20 to-zinc-600/10 border-slate-400/35 hover:border-slate-300/70",
  },
  {
    id: "zcode",
    name: "ZCode (Z.ai)",
    subtitle: "Z.ai OAuth · GLM-5.3",
    category: "subscription",
    authKind: "zcode_oauth",
    accent: "from-indigo-500/20 to-violet-600/10 border-indigo-400/35 hover:border-indigo-300/70",
  },
  {
    id: "glm",
    name: "Zhipu GLM / Z.ai",
    subtitle: "Coding Plan / BigModel API",
    category: "api",
    authKind: "api_key",
    keyPortalUrl: "https://z.ai/manage-apikey/apikey-list",
    defaultBaseUrl: "https://api.z.ai/api/paas/v4",
    accent: "from-indigo-500/15 to-violet-600/10 border-indigo-500/30 hover:border-indigo-400/60",
  },
  {
    id: "openai",
    name: "OpenAI API",
    get subtitle() {
      return tr("Оплаченные токены Platform", "Paid Platform tokens")
    },
    category: "api",
    authKind: "api_key",
    keyPortalUrl: "https://platform.openai.com/api-keys",
    defaultBaseUrl: "https://api.openai.com/v1",
    accent: "from-teal-500/15 to-emerald-600/10 border-teal-500/30 hover:border-teal-400/60",
  },
  {
    id: "anthropic",
    name: "Anthropic API",
    get subtitle() {
      return tr("Оплаченные токены Console", "Paid Console tokens")
    },
    category: "api",
    authKind: "api_key",
    keyPortalUrl: "https://console.anthropic.com/settings/keys",
    defaultBaseUrl: "https://api.anthropic.com",
    accent: "from-orange-500/15 to-amber-600/10 border-orange-500/30 hover:border-orange-400/60",
  },
  {
    id: "deepseek",
    name: "DeepSeek",
    get subtitle() {
      return tr("DeepSeek API ключ", "DeepSeek API key")
    },
    category: "api",
    authKind: "api_key",
    keyPortalUrl: "https://platform.deepseek.com/api_keys",
    defaultBaseUrl: "https://api.deepseek.com/v1",
    accent: "from-cyan-500/15 to-blue-600/10 border-cyan-500/30 hover:border-cyan-400/60",
  },
  {
    id: "openrouter",
    name: "OpenRouter",
    get subtitle() {
      return tr("Все модели по одному ключу", "All models via one key")
    },
    category: "api",
    authKind: "api_key",
    keyPortalUrl: "https://openrouter.ai/keys",
    defaultBaseUrl: "https://openrouter.ai/api/v1",
    accent: "from-fuchsia-500/15 to-pink-600/10 border-fuchsia-500/30 hover:border-fuchsia-400/60",
  },
  {
    id: "xai",
    name: "xAI Grok",
    get subtitle() {
      return tr("xAI Console API ключ", "xAI Console API key")
    },
    category: "api",
    authKind: "api_key",
    keyPortalUrl: "https://console.x.ai/",
    defaultBaseUrl: "https://api.x.ai/v1",
    accent: "from-zinc-400/15 to-zinc-600/10 border-zinc-400/30 hover:border-zinc-300/60",
  },
  {
    id: "kimi",
    name: "Moonshot Kimi",
    get subtitle() {
      return tr("Kimi Open Platform ключ", "Kimi Open Platform key")
    },
    category: "api",
    authKind: "api_key",
    keyPortalUrl: "https://platform.moonshot.ai/console/api-keys",
    defaultBaseUrl: "https://api.moonshot.ai/v1",
    accent: "from-purple-500/15 to-violet-600/10 border-purple-500/30 hover:border-purple-400/60",
  },
  {
    id: "cliproxyapi",
    name: "CLIProxyAPI",
    get subtitle() {
      return tr("Подключить внешний релей", "Connect external relay")
    },
    category: "relay",
    authKind: "api_key",
    defaultBaseUrl: "http://127.0.0.1:8317/v1",
    accent: "from-violet-500/15 to-indigo-600/10 border-violet-500/30 hover:border-violet-400/60",
  },
  {
    id: "custom_openai",
    name: "Custom OpenAI",
    get subtitle() {
      return tr("Ollama / vLLM / любой relay", "Ollama / vLLM / any relay")
    },
    category: "relay",
    authKind: "api_key",
    defaultBaseUrl: "https://api.openai.com/v1",
    accent: "from-zinc-500/15 to-zinc-700/10 border-zinc-500/30 hover:border-zinc-400/60",
  },
]
