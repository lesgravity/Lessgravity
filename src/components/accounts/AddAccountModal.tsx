import { useEffect, useRef, useState } from "react"
import {
  AlertTriangle,
  AppWindow,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Cpu,
  ExternalLink,
  Globe,
  KeyRound,
  Loader2,
  PlugZap,
  RefreshCw,
  ShieldCheck,
  Trash2,
  X,
} from "lucide-react"
import type { EngineApiClient } from "../../api"
import { toast } from "../../toast"
import type { SanitizedAccount, SanitizedProxy } from "../../types"
import { PROVIDER_CARDS, type ProviderCardDef } from "./provider-cards"

type LocalApiDiscoverySource = "engine" | "docker_host" | "pc_bridge" | "lan" | "electron"

interface DiscoveredLocalApi {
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
  alreadyConnected: boolean
  existingAccountId?: string
  source?: LocalApiDiscoverySource
  reachableFromEngine?: boolean
  unreachableReason?: string
  processName?: string
}

interface DesktopLocalApiScanResult {
  servers: Array<Omit<DiscoveredLocalApi, "alreadyConnected" | "existingAccountId">>
  listeningPorts?: number[]
  lanIps?: string[]
}

function isLoopbackUrl(rawUrl: string): boolean {
  try {
    const u = new URL(rawUrl)
    const h = u.hostname.toLowerCase().replace(/^\[|\]$/g, "")
    return h === "localhost" || h === "127.0.0.1" || h === "::1"
  } catch {
    return false
  }
}

function formatLocalAccountLabel(name: string, port: number): string {
  const trimmed = (name || "Local API").trim()
  if (new RegExp(`\\(:${port}\\)$|:${port}\\b`).test(trimmed)) {
    return trimmed
  }
  return `${trimmed} (:${port})`
}

function invokeDesktopLocalApiScan(opts: {
  extraPorts?: number[]
  extraUrls?: string[]
  timeoutMs?: number
}): Promise<DesktopLocalApiScanResult> | null {
  const fn = window.lessgravityDesktop?.localApiScan as
    | ((args?: {
        extraPorts?: number[]
        extraUrls?: string[]
        timeoutMs?: number
      }) => Promise<DesktopLocalApiScanResult>)
    | undefined
  if (!fn) return null
  return fn(opts)
}

interface AddAccountModalProps {
  client: EngineApiClient
  isAdmin: boolean
  proxies: SanitizedProxy[]
  initialTab: "quick" | "local" | "import"
  initialProvider?: ProviderCardDef | null
  autoStartOAuth?: boolean
  onClose: () => void
  onAdded: () => Promise<void>
}

export function AddAccountModal({
  client,
  isAdmin,
  proxies,
  initialTab,
  initialProvider = null,
  autoStartOAuth = false,
  onClose,
  onAdded,
}: AddAccountModalProps) {
  const [modalTab, setModalTab] = useState<"quick" | "local" | "import">(initialTab)
  const [selectedProvider, setSelectedProvider] = useState<ProviderCardDef | null>(initialProvider)
  const [oauthWaiting, setOauthWaiting] = useState<{
    provider: ProviderCardDef
    state: string
    authUrl: string
    callbackPort: number
    callbackPath: string
    statusText: string
    authMode?: "browser_callback" | "plugin_auth_code"
    pluginName?: string
    resolvedProxyId?: string | null
    resolvedProxyName?: string | null
    resolvedProxyCountry?: string | null
    googleGeoWarning?: string | null
    proxyMode: "auto" | "direct" | "specific"
  } | null>(null)
  const [manualCallbackInput, setManualCallbackInput] = useState("")
  const [copiedUrl, setCopiedUrl] = useState(false)
  const [clearingCookies, setClearingCookies] = useState(false)
  const [startingProviderId, setStartingProviderId] = useState<string | null>(null)
  const [deviceFlow, setDeviceFlow] = useState<{
    deviceCode: string
    userCode: string
    verificationUri: string
    resolvedProxyId?: string | null
    resolvedProxyName?: string | null
    resolvedProxyCountry?: string | null
    proxyMode: "auto" | "direct" | "specific"
  } | null>(null)
  const [zcodeFlow, setZcodeFlow] = useState<{
    flowId: string
    authorizeUrl: string
    resolvedProxyId?: string | null
    resolvedProxyName?: string | null
    resolvedProxyCountry?: string | null
    proxyMode: "auto" | "direct" | "specific"
  } | null>(null)
  const devicePollRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const deviceFlowActiveRef = useRef(false)

  const [apiKeyInput, setApiKeyInput] = useState("")
  const [labelInput, setLabelInput] = useState("")
  const [baseUrlInput, setBaseUrlInput] = useState(initialProvider?.defaultBaseUrl || "")
  // Default country/route choice before login: "auto" (preconfigured Auto Canary), "direct" ("Нет"), "country:XX", or specific proxy ID
  const [loginRouteChoice, setLoginRouteChoice] = useState<string>(() => {
    const saved = localStorage.getItem("lg:accountLoginRoute")
    return saved || "auto"
  })
  const [localOAuthProxy, setLocalOAuthProxy] = useState("")
  const [showAdvanced, setShowAdvanced] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [importJson, setImportJson] = useState("")

  // Local AI API auto-discovery state
  const [scanningLocal, setScanningLocal] = useState(false)
  const [localServers, setLocalServers] = useState<DiscoveredLocalApi[]>([])
  const [localRunningInDocker, setLocalRunningInDocker] = useState(false)
  const [localScannedOnce, setLocalScannedOnce] = useState(false)
  const [localScanError, setLocalScanError] = useState<string | null>(null)
  const [localCustomInput, setLocalCustomInput] = useState("")
  const [localApiKeys, setLocalApiKeys] = useState<Record<string, string>>({})
  const [connectingLocalId, setConnectingLocalId] = useState<string | null>(null)
  const [connectingAllLocal, setConnectingAllLocal] = useState(false)
  const isLocalEngine = isLoopbackUrl(client.baseUrl)

  const countryOptions = (() => {
    const map = new Map<string, number>()
    for (const p of proxies) {
      if (!p.enabled) continue
      const c = (p.country || "").trim().toUpperCase()
      if (!c) continue
      map.set(c, (map.get(c) || 0) + 1)
    }
    return Array.from(map.entries()).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
  })()

  function resolveSelectedLoginRoute(): {
    proxyMode: "auto" | "direct" | "specific"
    proxyId: string | null
    proxyCountry: string | null
  } {
    if (loginRouteChoice === "direct") {
      return { proxyMode: "direct", proxyId: null, proxyCountry: null }
    }
    if (loginRouteChoice.startsWith("country:")) {
      return {
        proxyMode: "auto",
        proxyId: null,
        proxyCountry: loginRouteChoice.slice(8).trim().toUpperCase() || null,
      }
    }
    if (loginRouteChoice !== "auto" && proxies.some((p) => p.id === loginRouteChoice)) {
      return { proxyMode: "specific", proxyId: loginRouteChoice, proxyCountry: null }
    }
    return { proxyMode: "auto", proxyId: null, proxyCountry: null }
  }

  function handleChangeLoginRoute(nextVal: string) {
    setLoginRouteChoice(nextVal)
    localStorage.setItem("lg:accountLoginRoute", nextVal)
  }

  useEffect(() => {
    if (autoStartOAuth && initialProvider && initialProvider.authKind !== "api_key") {
      startBrowserSignIn(initialProvider, window.lessgravityDesktop ? "embedded" : "system_browser").catch(() => {})
    }
    return () => {
      deviceFlowActiveRef.current = false
      window.lessgravityDesktop?.cancelOAuthHelper().catch(() => {})
      window.lessgravityDesktop?.closeInAppAuthWindow?.().catch(() => {})
      if (devicePollRef.current) {
        clearTimeout(devicePollRef.current)
        devicePollRef.current = null
      }
    }
  }, [])

  function handleClose() {
    deviceFlowActiveRef.current = false
    window.lessgravityDesktop?.cancelOAuthHelper().catch(() => {})
    window.lessgravityDesktop?.closeInAppAuthWindow?.().catch(() => {})
    if (devicePollRef.current) {
      clearTimeout(devicePollRef.current)
      devicePollRef.current = null
    }
    onClose()
  }

  function buildEngineProxyPayload(params: {
    proxyMode: "auto" | "direct" | "specific"
    proxyId?: string | null
    proxyCountry?: string | null
    preferGoogleClean?: boolean
  }) {
    return {
      engineUrl: client.baseUrl,
      authToken: client.apiKey,
      proxyMode: params.proxyId ? ("specific" as const) : params.proxyMode,
      proxyId: params.proxyId ?? null,
      proxyCountry: params.proxyCountry ?? null,
      preferGoogleClean: Boolean(params.preferGoogleClean),
    }
  }

  async function handleClearOAuthCookies() {
    if (!window.lessgravityDesktop?.clearOAuthCookies) return
    setClearingCookies(true)
    try {
      await window.lessgravityDesktop.clearOAuthCookies()
      toast.success("Куки встроенного браузера входа очищены")
    } catch (err) {
      toast.error(err, "Не удалось очистить куки")
    } finally {
      setClearingCookies(false)
    }
  }

  async function startBrowserSignIn(
    card: ProviderCardDef,
    mode: "embedded" | "system_browser" | "isolated_proxy" = window.lessgravityDesktop ? "embedded" : "system_browser"
  ) {
    if (startingProviderId) return
    setStartingProviderId(card.id)
    const useEmbedded = Boolean(window.lessgravityDesktop) && mode !== "system_browser"
    const manualLocalProxy = localOAuthProxy.trim() || undefined

    if (card.authKind === "device_oauth") {
      try {
        const routeCfg = resolveSelectedLoginRoute()
        const res = await client.post<{
          deviceCode: string
          userCode: string
          verificationUri: string
          interval: number
          resolvedProxyId?: string | null
          resolvedProxyName?: string | null
          resolvedProxyCountry?: string | null
        }>("/api/accounts/oauth/device/start", {
          isShared: isAdmin,
          proxyMode: routeCfg.proxyMode,
          proxyId: routeCfg.proxyId,
          proxyCountry: routeCfg.proxyCountry,
        })
        setStartingProviderId(null)
        setDeviceFlow({
          deviceCode: res.deviceCode,
          userCode: res.userCode,
          verificationUri: res.verificationUri,
          resolvedProxyId: res.resolvedProxyId ?? routeCfg.proxyId,
          resolvedProxyName: res.resolvedProxyName ?? null,
          resolvedProxyCountry: res.resolvedProxyCountry ?? routeCfg.proxyCountry,
          proxyMode: routeCfg.proxyMode,
        })
        navigator.clipboard.writeText(res.userCode).catch(() => {})
        if (useEmbedded && window.lessgravityDesktop?.openInAppAuthWindow) {
          const proxyTag = res.resolvedProxyName ? ` (${res.resolvedProxyName})` : ""
          window.lessgravityDesktop
            .openInAppAuthWindow({
              authUrl: res.verificationUri,
              title: `Lessgravity — Вход в GitHub Copilot${proxyTag}`,
              proxyRules: manualLocalProxy,
              engineProxy: buildEngineProxyPayload({
                proxyMode: routeCfg.proxyMode,
                proxyId: res.resolvedProxyId ?? routeCfg.proxyId,
                proxyCountry: res.resolvedProxyCountry ?? routeCfg.proxyCountry,
              }),
            })
            .catch(() => {})
        } else if (window.lessgravityDesktop) {
          window.lessgravityDesktop.openExternal(res.verificationUri).catch(() => {})
        } else {
          window.open(res.verificationUri, "_blank")
        }

        if (devicePollRef.current) clearTimeout(devicePollRef.current)
        deviceFlowActiveRef.current = true
        let pollDelaySec = Math.max(6, (res.interval || 5) + 1)

        const scheduleNextPoll = (delaySec: number) => {
          if (!deviceFlowActiveRef.current) return
          devicePollRef.current = setTimeout(async () => {
            if (!deviceFlowActiveRef.current) return
            try {
              const poll = await client.post<{
                status: string
                interval?: number
                error?: string
                discoveredModels?: string[]
              }>("/api/accounts/oauth/device/poll", { deviceCode: res.deviceCode })

              if (!deviceFlowActiveRef.current) return
              if (poll.status === "completed") {
                deviceFlowActiveRef.current = false
                window.lessgravityDesktop?.closeInAppAuthWindow?.().catch(() => {})
                toast.success(
                  `GitHub Copilot подключён! Найдено моделей: ${poll.discoveredModels?.length ?? 0}`
                )
                await onAdded()
                handleClose()
                return
              }
              if (poll.status === "expired") {
                deviceFlowActiveRef.current = false
                window.lessgravityDesktop?.closeInAppAuthWindow?.().catch(() => {})
                toast.error("Код GitHub истёк, попробуйте ещё раз.")
                setDeviceFlow(null)
                return
              }
              if (poll.status === "error") {
                deviceFlowActiveRef.current = false
                window.lessgravityDesktop?.closeInAppAuthWindow?.().catch(() => {})
                toast.error(poll.error || "Ошибка авторизации GitHub Copilot")
                setDeviceFlow(null)
                return
              }
              if (poll.status === "slow_down") {
                pollDelaySec = Math.max(pollDelaySec + 5, (poll.interval || pollDelaySec + 5) + 1)
              }
            } catch {
              // network hiccup — retry after current interval
            }
            scheduleNextPoll(pollDelaySec)
          }, delaySec * 1000)
        }

        scheduleNextPoll(pollDelaySec)
      } catch (err) {
        setStartingProviderId(null)
        toast.error(err, "Ошибка входа через GitHub")
      }
      return
    }

    if (card.authKind === "zcode_oauth") {
      try {
        const routeCfg = resolveSelectedLoginRoute()
        const res = await client.post<{
          flowId: string
          authorizeUrl: string
          interval: number
          resolvedProxyId?: string | null
          resolvedProxyName?: string | null
          resolvedProxyCountry?: string | null
        }>("/api/accounts/oauth/zcode/start", {
          isShared: isAdmin,
          proxyMode: routeCfg.proxyMode,
          proxyId: routeCfg.proxyId,
          proxyCountry: routeCfg.proxyCountry,
        })
        setStartingProviderId(null)
        setZcodeFlow({
          flowId: res.flowId,
          authorizeUrl: res.authorizeUrl,
          resolvedProxyId: res.resolvedProxyId ?? routeCfg.proxyId,
          resolvedProxyName: res.resolvedProxyName ?? null,
          resolvedProxyCountry: res.resolvedProxyCountry ?? routeCfg.proxyCountry,
          proxyMode: routeCfg.proxyMode,
        })
        if (useEmbedded && window.lessgravityDesktop?.openInAppAuthWindow) {
          const proxyTag = res.resolvedProxyName ? ` (${res.resolvedProxyName})` : ""
          window.lessgravityDesktop
            .openInAppAuthWindow({
              authUrl: res.authorizeUrl,
              title: `Lessgravity — Вход в ZCode (Z.ai)${proxyTag}`,
              proxyRules: manualLocalProxy,
              engineProxy: buildEngineProxyPayload({
                proxyMode: routeCfg.proxyMode,
                proxyId: res.resolvedProxyId ?? routeCfg.proxyId,
                proxyCountry: res.resolvedProxyCountry ?? routeCfg.proxyCountry,
              }),
            })
            .catch(() => {})
        } else if (window.lessgravityDesktop) {
          window.lessgravityDesktop.openExternal(res.authorizeUrl).catch(() => {})
        } else {
          window.open(res.authorizeUrl, "_blank")
        }

        if (devicePollRef.current) clearTimeout(devicePollRef.current)
        deviceFlowActiveRef.current = true
        const pollDelaySec = Math.max(3, res.interval || 3)

        const scheduleZcodePoll = () => {
          if (!deviceFlowActiveRef.current) return
          devicePollRef.current = setTimeout(async () => {
            if (!deviceFlowActiveRef.current) return
            try {
              const poll = await client.post<{
                status: string
                error?: string
                discoveredModels?: string[]
              }>("/api/accounts/oauth/zcode/poll", { flowId: res.flowId })

              if (!deviceFlowActiveRef.current) return
              if (poll.status === "completed") {
                deviceFlowActiveRef.current = false
                window.lessgravityDesktop?.closeInAppAuthWindow?.().catch(() => {})
                toast.success(
                  `ZCode (Z.ai) подключён! Найдено моделей: ${poll.discoveredModels?.length ?? 0}`
                )
                await onAdded()
                handleClose()
                return
              }
              if (poll.status === "expired") {
                deviceFlowActiveRef.current = false
                window.lessgravityDesktop?.closeInAppAuthWindow?.().catch(() => {})
                toast.error("Сессия входа ZCode истекла, попробуйте ещё раз.")
                setZcodeFlow(null)
                return
              }
              if (poll.status === "error") {
                deviceFlowActiveRef.current = false
                window.lessgravityDesktop?.closeInAppAuthWindow?.().catch(() => {})
                toast.error(poll.error || "Ошибка авторизации ZCode")
                setZcodeFlow(null)
                return
              }
            } catch {
              // retry on next tick
            }
            scheduleZcodePoll()
          }, pollDelaySec * 1000)
        }

        scheduleZcodePoll()
      } catch (err) {
        setStartingProviderId(null)
        toast.error(err, "Ошибка входа в ZCode (Z.ai)")
      }
      return
    }

    try {
      const routeCfg = resolveSelectedLoginRoute()
      const startRes = await client.post<{
        state: string
        authUrl: string
        callbackPort: number
        callbackPath: string
        authMode?: "browser_callback" | "plugin_auth_code"
        pluginName?: string
        resolvedProxyId?: string | null
        resolvedProxyName?: string | null
        resolvedProxyCountry?: string | null
        googleGeoWarning?: string | null
      }>("/api/accounts/oauth/start", {
        provider: card.id,
        isShared: isAdmin,
        proxyMode: routeCfg.proxyMode,
        proxyId: routeCfg.proxyId,
        proxyCountry: routeCfg.proxyCountry,
      })
      setStartingProviderId(null)

      const isPluginAuthCode = startRes.authMode === "plugin_auth_code"
      const effectiveProxyId = startRes.resolvedProxyId ?? routeCfg.proxyId
      const effectiveProxyCountry = startRes.resolvedProxyCountry ?? routeCfg.proxyCountry
      const proxyLabel = startRes.resolvedProxyName
        ? `через прокси «${startRes.resolvedProxyName}»`
        : routeCfg.proxyMode === "direct"
          ? "напрямую (без прокси)"
          : "через прокси приложения"

      setOauthWaiting({
        provider: card,
        state: startRes.state,
        authUrl: startRes.authUrl,
        callbackPort: startRes.callbackPort,
        callbackPath: startRes.callbackPath,
        authMode: startRes.authMode,
        pluginName: startRes.pluginName,
        resolvedProxyId: effectiveProxyId,
        resolvedProxyName: startRes.resolvedProxyName ?? null,
        resolvedProxyCountry: effectiveProxyCountry,
        googleGeoWarning: startRes.googleGeoWarning ?? null,
        proxyMode: routeCfg.proxyMode,
        statusText: useEmbedded
          ? isPluginAuthCode
            ? `Открыли защищённое окно браузера (${proxyLabel}, куки сохраняются в appData). Войдите в Google и нажмите «Copy to clipboard» — Lessgravity сам подхватит код и подключит аккаунт через ${startRes.pluginName || card.name}.`
            : `Открыли защищённое окно браузера (${proxyLabel}, куки сохраняются в appData). Войдите в аккаунт и нажмите «Разрешить» — вход завершится автоматически.`
          : isPluginAuthCode
            ? `Вход через официальный плагин ${startRes.pluginName || card.name} (agy --hub). Войдите в Google в браузере и нажмите «Copy to clipboard» (или вставьте код ниже).`
            : "Открыли ваш браузер. Войдите в аккаунт и нажмите «Разрешить» — Lessgravity подхватит вход автоматически.",
      })

      if (window.lessgravityDesktop) {
        const proxyTag = startRes.resolvedProxyName ? ` (${startRes.resolvedProxyName})` : ""
        const helperRes = await window.lessgravityDesktop.launchOAuthHelper({
          authUrl: startRes.authUrl,
          callbackPort: startRes.callbackPort,
          callbackPath: startRes.callbackPath,
          mode: useEmbedded ? "embedded" : "system_browser",
          authMode: isPluginAuthCode ? "plugin_auth_code" : "browser_callback",
          title: `Lessgravity — Вход в ${card.name}${proxyTag}`,
          proxyRules: manualLocalProxy,
          engineProxy: useEmbedded
            ? buildEngineProxyPayload({
                proxyMode: routeCfg.proxyMode,
                proxyId: effectiveProxyId,
                proxyCountry: effectiveProxyCountry,
                preferGoogleClean: card.id === "antigravity" || card.id === "gemini",
              })
            : undefined,
        })

        if (helperRes.ok && helperRes.code) {
          setOauthWaiting((prev) =>
            prev
              ? { ...prev, statusText: "Завершаем авторизацию и загружаем реальные модели и квоты..." }
              : null
          )
          const done = await client.post<{ discoveredModels: string[] }>(
            "/api/accounts/oauth/complete",
            { state: startRes.state, code: helperRes.code }
          )
          toast.success(
            `${card.name} успешно подключён! Загружено реальных моделей: ${done.discoveredModels?.length ?? 0}`
          )
          await onAdded()
          handleClose()
        } else if (
          helperRes.error &&
          helperRes.error !== "Авторизация отменена" &&
          helperRes.error !== "Окно авторизации закрыто до завершения"
        ) {
          toast.error(helperRes.error, `Ошибка входа (${card.name})`)
        }
      } else {
        window.open(startRes.authUrl, "_blank")
      }
    } catch (err) {
      setStartingProviderId(null)
      toast.error(err, `Ошибка авторизации (${card.name})`)
    }
  }

  async function handleManualComplete() {
    if (!oauthWaiting || !manualCallbackInput.trim()) return
    setSubmitting(true)
    try {
      const input = manualCallbackInput.trim()
      const done = await client.post<{ discoveredModels: string[] }>(
        "/api/accounts/oauth/complete",
        {
          state: oauthWaiting.state,
          ...(input.startsWith("http") ? { callbackUrl: input } : { code: input }),
        }
      )
      toast.success(
        `${oauthWaiting.provider.name} подключён! Найдено моделей: ${done.discoveredModels?.length ?? 0}`
      )
      await onAdded()
      handleClose()
    } catch (err) {
      toast.error(err, "Ошибка завершения авторизации")
    } finally {
      setSubmitting(false)
    }
  }

  async function handleSimpleApiKeyConnect() {
    if (!selectedProvider || !apiKeyInput.trim()) return
    setSubmitting(true)
    try {
      const routeCfg = resolveSelectedLoginRoute()
      const res = await client.post<{ account: SanitizedAccount }>("/api/accounts", {
        provider: selectedProvider.id,
        label: labelInput.trim() || selectedProvider.name,
        tier: "payg",
        isShared: isAdmin,
        proxyMode: routeCfg.proxyMode,
        proxyId: routeCfg.proxyId,
        proxyCountry: routeCfg.proxyCountry,
        credentials: {
          apiKey: apiKeyInput.trim(),
          ...(baseUrlInput.trim() ? { baseUrl: baseUrlInput.trim() } : {}),
        },
      })
      toast.success(
        `${selectedProvider.name} подключён! Подтянуто моделей: ${res.account?.models?.length ?? 0}`
      )
      await onAdded()
      handleClose()
    } catch (err) {
      toast.error(err, `Не удалось подключить ${selectedProvider.name}`)
    } finally {
      setSubmitting(false)
    }
  }

  async function runLocalApiDiscovery(extraInput?: string) {
    setScanningLocal(true)
    setLocalScanError(null)
    try {
      const extraRaw = (extraInput ?? localCustomInput).trim()
      const extraUrls: string[] = []
      const extraPorts: number[] = []
      if (extraRaw) {
        if (/^:?\d{2,5}$/.test(extraRaw)) {
          const p = Number(extraRaw.replace(/^:/, ""))
          if (p >= 1 && p <= 65535) extraPorts.push(p)
        } else {
          extraUrls.push(extraRaw)
          try {
            const parsed = new URL(/^https?:\/\//i.test(extraRaw) ? extraRaw : `http://${extraRaw}`)
            const p = Number(parsed.port || (parsed.protocol === "https:" ? 443 : 80))
            if (isLoopbackUrl(parsed.toString()) && Number.isFinite(p) && p >= 1 && p <= 65535) {
              extraPorts.push(p)
            }
          } catch {
            // keep raw URL for Engine validation
          }
        }
      }

      // 1) In Electron Desktop, run OS listening-port scan FIRST so custom PC ports (e.g. :8044)
      //    are discovered immediately and forwarded to Engine for real reachability verification.
      let hostRes: DesktopLocalApiScanResult | null = null
      let hostScanError: string | null = null
      const desktopScanPromise = invokeDesktopLocalApiScan({
        ...(extraPorts.length > 0 ? { extraPorts } : {}),
        ...(extraUrls.length > 0 ? { extraUrls } : {}),
        timeoutMs: 1200,
      })
      if (desktopScanPromise) {
        try {
          hostRes = await desktopScanPromise
        } catch (err) {
          hostScanError = err instanceof Error ? err.message : String(err)
        }
      }

      const pcPorts = Array.from(
        new Set([
          ...extraPorts,
          ...(hostRes?.servers || []).map((s) => s.port),
          ...(hostRes?.listeningPorts || []),
        ])
      )
        .filter((p) => Number.isFinite(p) && p >= 1 && p <= 65535)
        .slice(0, 64)
      const pcLanIps = Array.isArray(hostRes?.lanIps) ? hostRes!.lanIps : []
      const pcServers = Array.isArray(hostRes?.servers) ? hostRes!.servers : []

      // 2) Call Engine `/api/accounts/discover-local` so Engine probes its own host, Docker host,
      //    PC Bridge, and PC LAN IPs, and verifies real Engine-side reachability + alreadyConnected status.
      let engineRes: {
        runningInDocker: boolean
        scannedPorts: number[]
        scannedHosts?: string[]
        pcBridgeConnected?: boolean
        servers: DiscoveredLocalApi[]
      } | null = null
      let engineScanError: string | null = null
      try {
        engineRes = await client.post("/api/accounts/discover-local", {
          ...(extraUrls.length > 0 ? { extraUrls } : {}),
          ...(pcPorts.length > 0 ? { extraPorts: pcPorts } : {}),
          ...(pcLanIps.length > 0 ? { pcLanIps } : {}),
          ...(pcServers.length > 0 ? { pcServers } : {}),
        })
      } catch (err) {
        engineScanError = err instanceof Error ? err.message : String(err)
      }

      if (engineScanError && hostScanError) {
        setLocalScanError(`Не удалось просканировать локальные API: ${engineScanError}`)
      } else if (engineScanError) {
        setLocalScanError(
          `Ошибка проверки доступности на Engine (${engineScanError}). Показаны только результаты локального сканирования ПК.`
        )
      }

      const inDocker = Boolean(engineRes?.runningInDocker)
      setLocalRunningInDocker(inDocker)

      const isLocalAliasHost = (h: string) => {
        const clean = (h || "").toLowerCase().replace(/^\[|\]$/g, "")
        return (
          clean === "127.0.0.1" ||
          clean === "localhost" ||
          clean === "::1" ||
          clean === "host.docker.internal" ||
          clean === "gateway.docker.internal"
        )
      }
      const pcLanSet = new Set(pcLanIps)
      const merged: DiscoveredLocalApi[] = []

      // Prefer Engine-verified entries (with real reachability + exact alreadyConnected status)
      for (const s of engineRes?.servers || []) {
        merged.push({
          ...s,
          reachableFromEngine: s.reachableFromEngine !== false,
        })
      }

      // Merge any Electron-discovered servers not already represented in Engine response
      // NEVER blindly rewrite 127.0.0.1 -> host.docker.internal unless Engine itself confirmed it!
      for (const hs of pcServers) {
        const existing = merged.find(
          (item) =>
            item.port === hs.port &&
            ((isLocalAliasHost(item.host) || pcLanSet.has(item.host)) &&
              (isLocalAliasHost(hs.host) || pcLanSet.has(hs.host)) ||
              item.host === hs.host)
        )
        if (existing) {
          if (!existing.processName && hs.processName) existing.processName = hs.processName
          if (hs.models.length > existing.models.length) {
            existing.models = Array.from(new Set([...existing.models, ...hs.models]))
            existing.modelCount = existing.models.length
          }
          continue
        }

        const unreachableReason = !isLocalEngine
          ? "Сервер слушает только 127.0.0.1 на вашем ПК и недоступен с удалённого Engine. Запустите его с --host 0.0.0.0 или используйте локальный Engine."
          : engineScanError
            ? "Сервер найден на этом ПК, но не удалось проверить доступность со стороны Engine."
            : inDocker
              ? "Сервер найден на этом ПК, но локальный Docker-контейнер Engine не смог к нему подключиться. Запустите сервер с --host 0.0.0.0 или проверьте host.docker.internal."
              : "Сервер найден на этом ПК, но Engine не смог к нему подключиться."

        merged.push({
          ...hs,
          alreadyConnected: false,
          source: !isLocalEngine ? "pc_bridge" : "electron",
          reachableFromEngine: false,
          unreachableReason,
        })
      }

      const list = merged.sort(
        (a, b) =>
          Number(a.reachableFromEngine === false) - Number(b.reachableFromEngine === false) ||
          Number(a.alreadyConnected) - Number(b.alreadyConnected) ||
          b.modelCount - a.modelCount ||
          a.port - b.port
      )
      setLocalServers(list)
      setLocalScannedOnce(true)
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      setLocalScanError(msg)
      setLocalScannedOnce(true)
      toast.error(err, "Не удалось просканировать локальные API")
    } finally {
      setScanningLocal(false)
    }
  }

  useEffect(() => {
    if (modalTab === "local" && !localScannedOnce && !scanningLocal) {
      runLocalApiDiscovery().catch(() => {})
    }
  }, [modalTab])

  async function handleConnectLocalServers(targets: DiscoveredLocalApi[]) {
    const connectable = targets.filter((s) => s.reachableFromEngine !== false)
    if (connectable.length === 0) return
    const isBulk = connectable.length > 1
    if (isBulk) setConnectingAllLocal(true)
    else setConnectingLocalId(connectable[0].id)
    try {
      const res = await client.post<{
        ok: boolean
        connected: Array<{ label?: string; models?: string[] }>
        updated: Array<{ label?: string; models?: string[] }>
        errors: string[]
      }>("/api/accounts/connect-local", {
        servers: connectable.map((s) => ({
          baseUrl: s.baseUrl,
          label: formatLocalAccountLabel(s.name, s.port),
          name: s.name,
          software: s.software,
          provider: s.provider,
          apiKey: localApiKeys[s.id]?.trim() || undefined,
          models: s.models,
          isShared: isAdmin,
        })),
      })
      const totalOk = (res.connected?.length || 0) + (res.updated?.length || 0)
      if (totalOk > 0) {
        const totalModels = [...(res.connected || []), ...(res.updated || [])].reduce(
          (acc, item) => acc + (item.models?.length || 0),
          0
        )
        toast.success(
          res.connected.length > 0
            ? `Локальный API подключён (${totalOk}) · моделей: ${totalModels}`
            : `Локальный API обновлён · моделей: ${totalModels}`
        )
        await onAdded()
        await runLocalApiDiscovery()
      } else if (res.errors?.length) {
        toast.error(res.errors[0], "Ошибка подключения локального API")
      }
    } catch (err) {
      toast.error(err, "Не удалось подключить локальный API")
    } finally {
      setConnectingAllLocal(false)
      setConnectingLocalId(null)
    }
  }

  async function handleBatchImport() {
    try {
      const parsed = JSON.parse(importJson)
      const res = await client.post<{ imported: number; errors: string[] }>("/api/accounts/import", {
        payload: parsed,
        isShared: isAdmin,
      })
      toast.success(
        `Импортировано аккаунтов: ${res.imported}${res.errors.length ? ` (ошибок: ${res.errors.length})` : ""}`
      )
      await onAdded()
      handleClose()
    } catch (err) {
      toast.error(err instanceof SyntaxError ? "Неверный формат JSON" : err, "Ошибка импорта")
    }
  }

  return (
    <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="w-full max-w-2xl rounded-2xl border border-white/[0.12] bg-[#12131e] shadow-2xl overflow-hidden">
        <div className="px-5 py-4 border-b border-white/[0.08] flex items-center justify-between">
          <div className="flex items-center gap-3">
            <h2 className="text-sm font-semibold text-white">Подключить аккаунт</h2>
            <div className="flex gap-1 bg-[#090a10] p-0.5 rounded-xl border border-white/[0.07]">
              <button
                type="button"
                onClick={() => setModalTab("quick")}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-medium cursor-pointer ${
                  modalTab === "quick" ? "bg-violet-600/35 text-white" : "text-zinc-400"
                }`}
              >
                Вход в 1 клик
              </button>
              <button
                type="button"
                onClick={() => setModalTab("local")}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-medium cursor-pointer inline-flex items-center gap-1 ${
                  modalTab === "local" ? "bg-emerald-600/35 text-emerald-100" : "text-zinc-400"
                }`}
              >
                <Cpu className="w-3 h-3" /> Локальные API
              </button>
              <button
                type="button"
                onClick={() => setModalTab("import")}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-medium cursor-pointer ${
                  modalTab === "import" ? "bg-violet-600/35 text-white" : "text-zinc-400"
                }`}
              >
                Импорт JSON
              </button>
            </div>
          </div>
          <button type="button" onClick={handleClose} className="text-zinc-400 hover:text-white cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 max-h-[76vh] overflow-y-auto space-y-4">
          {modalTab === "local" ? (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="text-xs font-semibold text-white">Автопоиск локальных AI-серверов</div>
                  <p className="text-[11px] text-zinc-400 mt-0.5">
                    Автоматически находит запущенные на любых портах Ollama, LM Studio, llama.cpp, vLLM, Jan, MLX-LM, KoboldCPP, LiteLLM и подключает напрямую (без прокси, $0).
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  {localServers.filter((s) => !s.alreadyConnected && s.reachableFromEngine !== false).length >= 2 && (
                    <button
                      type="button"
                      disabled={connectingAllLocal || scanningLocal}
                      onClick={() =>
                        handleConnectLocalServers(
                          localServers.filter((s) => !s.alreadyConnected && s.reachableFromEngine !== false)
                        )
                      }
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-45 text-[11px] font-semibold text-white cursor-pointer"
                    >
                      {connectingAllLocal ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <PlugZap className="w-3.5 h-3.5" />
                      )}
                      Подключить все (
                      {localServers.filter((s) => !s.alreadyConnected && s.reachableFromEngine !== false).length})
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={scanningLocal}
                    onClick={() => runLocalApiDiscovery()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white/[0.06] hover:bg-white/[0.11] border border-white/[0.1] text-[11px] font-medium text-zinc-200 cursor-pointer"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${scanningLocal ? "animate-spin" : ""}`} />
                    {scanningLocal ? "Поиск..." : "Найти снова"}
                  </button>
                </div>
              </div>

              {/* Optional custom port / LAN GPU server probe */}
              <div className="flex gap-2">
                <input
                  value={localCustomInput}
                  onChange={(e) => setLocalCustomInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && localCustomInput.trim()) {
                      runLocalApiDiscovery(localCustomInput)
                    }
                  }}
                  placeholder="Свой порт или адрес в локальной сети (напр. 8044 или http://192.168.1.50:11434)"
                  className="flex-1 rounded-xl bg-[#090a10] border border-white/[0.1] px-3 py-2 text-xs font-mono text-zinc-100 placeholder:text-zinc-500"
                />
                <button
                  type="button"
                  disabled={scanningLocal || !localCustomInput.trim()}
                  onClick={() => runLocalApiDiscovery(localCustomInput)}
                  className="px-3.5 py-2 rounded-xl bg-white/[0.08] hover:bg-white/[0.14] disabled:opacity-40 text-xs font-medium text-zinc-100 cursor-pointer"
                >
                  Проверить
                </button>
              </div>

              {localScanError && (
                <div className="rounded-xl border border-amber-500/35 bg-amber-500/10 px-3 py-2.5 text-[11px] text-amber-200 flex items-start justify-between gap-2.5">
                  <div className="flex items-start gap-2 min-w-0">
                    <AlertTriangle className="w-4 h-4 shrink-0 text-amber-400 mt-0.5" />
                    <span className="break-words">{localScanError}</span>
                  </div>
                  <button
                    type="button"
                    disabled={scanningLocal}
                    onClick={() => runLocalApiDiscovery()}
                    className="shrink-0 px-2.5 py-1 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 text-[10px] font-semibold text-amber-100 cursor-pointer"
                  >
                    Повторить
                  </button>
                </div>
              )}

              {(scanningLocal || !localScannedOnce) && localServers.length === 0 ? (
                <div className="rounded-2xl border border-white/[0.08] bg-[#0b0c12] p-8 text-center space-y-2.5">
                  <Loader2 className="w-7 h-7 text-emerald-400 animate-spin mx-auto" />
                  <div className="text-xs font-medium text-zinc-200">
                    Сканируем открытые локальные порты (Ollama, LM Studio, llama.cpp, vLLM, MLX-LM...)
                  </div>
                </div>
              ) : localServers.length === 0 ? (
                <div className="rounded-2xl border border-white/[0.08] bg-[#0b0c12] p-6 text-center space-y-3">
                  <Cpu className="w-8 h-8 text-zinc-500 mx-auto" />
                  <div className="text-xs font-semibold text-zinc-200">
                    Запущенных локальных AI-серверов не найдено
                  </div>
                  <p className="text-[11px] text-zinc-400 max-w-md mx-auto">
                    Запустите <strong>Ollama</strong>, <strong>LM Studio</strong> (Local Server),{" "}
                    <strong>llama-server</strong> (на любом порту), <strong>vLLM</strong>, <strong>Jan</strong> или{" "}
                    <strong>MLX-LM</strong> и нажмите «Найти снова» — приложение само обнаружит и подключит модели.
                  </p>
                  {localRunningInDocker && (
                    <div className="text-[10px] text-amber-300/80 bg-amber-500/10 border border-amber-500/20 rounded-xl px-3 py-2 max-w-md mx-auto">
                      Движок работает в Docker — убедитесь, что локальный сервер слушает на <code>0.0.0.0</code> или доступен через{" "}
                      <code>host.docker.internal</code> (для Ollama: <code>OLLAMA_HOST=0.0.0.0</code>).
                    </div>
                  )}
                </div>
              ) : (
                <div className="space-y-2.5">
                  {localServers.map((srv) => {
                    const isBusy = connectingAllLocal || connectingLocalId === srv.id
                    const isUnreachable = srv.reachableFromEngine === false
                    const sourceBadge = isUnreachable
                      ? {
                          label: "Только на вашем ПК",
                          cls: "bg-amber-500/15 text-amber-300 border-amber-500/35",
                        }
                      : srv.source === "lan"
                        ? {
                            label: "В локальной сети",
                            cls: "bg-indigo-500/15 text-indigo-300 border-indigo-500/30",
                          }
                        : srv.source === "engine" && !isLocalEngine
                          ? {
                              label: "На сервере Engine",
                              cls: "bg-violet-500/15 text-violet-300 border-violet-500/30",
                            }
                          : {
                              label: "На этом ПК",
                              cls: "bg-sky-500/15 text-sky-300 border-sky-500/30",
                            }
                    return (
                      <div
                        key={`${srv.id}:${srv.baseUrl}`}
                        className={`rounded-2xl border p-3.5 space-y-2.5 transition ${
                          srv.alreadyConnected
                            ? "border-emerald-500/30 bg-emerald-500/[0.05]"
                            : isUnreachable
                              ? "border-amber-500/30 bg-amber-500/[0.04]"
                              : "border-white/[0.1] bg-[#0b0c12]"
                        }`}
                      >
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="text-xs font-semibold text-white">{srv.name}</span>
                              <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-white/[0.06] text-zinc-300">
                                {srv.displayUrl}
                              </span>
                              <span className="text-[10px] text-zinc-500">{srv.latencyMs} мс</span>
                              <span
                                className={`inline-flex items-center text-[10px] px-2 py-0.5 rounded-full border font-medium ${sourceBadge.cls}`}
                              >
                                {sourceBadge.label}
                              </span>
                              {srv.alreadyConnected && (
                                <span className="inline-flex items-center gap-1 text-[10px] px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 border border-emerald-500/35 font-medium">
                                  <Check className="w-3 h-3" /> Подключено
                                </span>
                              )}
                            </div>
                            <div className="text-[11px] text-zinc-400 mt-1">
                              {srv.modelCount > 0
                                ? `Найдено моделей: ${srv.modelCount}`
                                : srv.requiresAuth
                                  ? "Сервер найден (требуется API-ключ)"
                                  : "Сервер запущен, но модели ещё не загружены"}
                            </div>
                          </div>
                          <button
                            type="button"
                            disabled={isBusy || isUnreachable}
                            title={isUnreachable ? srv.unreachableReason : undefined}
                            onClick={() => handleConnectLocalServers([srv])}
                            className={`shrink-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold transition ${
                              isUnreachable
                                ? "bg-white/[0.05] text-zinc-400 cursor-not-allowed"
                                : srv.alreadyConnected
                                  ? "bg-white/[0.07] hover:bg-white/[0.12] text-zinc-200 cursor-pointer"
                                  : "bg-emerald-600 hover:bg-emerald-500 text-white cursor-pointer"
                            } disabled:opacity-50`}
                          >
                            {isBusy ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : isUnreachable ? (
                              <AlertTriangle className="w-3.5 h-3.5 text-amber-400" />
                            ) : srv.alreadyConnected ? (
                              <RefreshCw className="w-3.5 h-3.5" />
                            ) : (
                              <PlugZap className="w-3.5 h-3.5" />
                            )}
                            {isUnreachable
                              ? "Недоступен"
                              : srv.alreadyConnected
                                ? "Обновить"
                                : "Подключить"}
                          </button>
                        </div>

                        {isUnreachable && srv.unreachableReason && (
                          <div className="rounded-xl border border-amber-500/25 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-200/90 flex items-start gap-2">
                            <AlertTriangle className="w-3.5 h-3.5 shrink-0 text-amber-400 mt-0.5" />
                            <span>{srv.unreachableReason}</span>
                          </div>
                        )}

                        {srv.models.length > 0 && (
                          <div className="flex flex-wrap gap-1.5">
                            {srv.models.slice(0, 8).map((m) => (
                              <span
                                key={m}
                                className="text-[10px] font-mono px-2 py-0.5 rounded-lg bg-white/[0.04] border border-white/[0.07] text-zinc-300"
                              >
                                {m}
                              </span>
                            ))}
                            {srv.models.length > 8 && (
                              <span className="text-[10px] px-2 py-0.5 text-zinc-500">
                                +{srv.models.length - 8} ещё
                              </span>
                            )}
                          </div>
                        )}

                        {srv.requiresAuth && !isUnreachable && (
                          <input
                            type="password"
                            value={localApiKeys[srv.id] || ""}
                            onChange={(e) =>
                              setLocalApiKeys((prev) => ({ ...prev, [srv.id]: e.target.value }))
                            }
                            placeholder="API-ключ локального сервера (если задан)..."
                            className="w-full rounded-xl bg-[#090a10] border border-white/[0.1] px-3 py-1.5 text-xs font-mono text-zinc-100"
                          />
                        )}
                      </div>
                    )
                  })}
                </div>
              )}
            </div>
          ) : modalTab === "import" ? (
            <div className="space-y-3">
              <p className="text-xs text-zinc-400">
                Вставьте JSON из <strong>Antigravity-Manager</strong>,{" "}
                <code>~/.claude/.credentials.json</code>, <code>codex auth.json</code> или экспорт Lessgravity.
              </p>
              <textarea
                rows={8}
                value={importJson}
                onChange={(e) => setImportJson(e.target.value)}
                placeholder="Вставьте JSON сюда..."
                className="w-full rounded-xl bg-[#090a10] border border-white/[0.1] p-3 text-xs font-mono text-zinc-100"
              />
              <button
                type="button"
                disabled={!importJson.trim()}
                onClick={handleBatchImport}
                className="w-full py-2.5 rounded-xl bg-violet-600 hover:bg-violet-500 disabled:opacity-40 text-xs font-semibold text-white cursor-pointer"
              >
                Импортировать
              </button>
            </div>
          ) : oauthWaiting ? (
            <div className="space-y-4 py-2">
              <div className="rounded-2xl border border-violet-500/30 bg-violet-500/[0.07] p-5 text-center space-y-3">
                <Loader2 className="w-8 h-8 text-violet-400 animate-spin mx-auto" />
                <div className="text-sm font-semibold text-white">
                  Вход в {oauthWaiting.provider.name}
                </div>
                <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-white/[0.06] border border-white/[0.1] text-[11px] text-cyan-300">
                  <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
                  {oauthWaiting.resolvedProxyName
                    ? `Прокси: ${oauthWaiting.resolvedProxyName}`
                    : oauthWaiting.proxyMode === "direct"
                      ? "Напрямую (без прокси)"
                      : "Прокси из общего пула"}
                </div>
                {oauthWaiting.googleGeoWarning && (
                  <div className="mx-auto max-w-md rounded-xl border border-amber-500/35 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-200 flex items-start gap-2 text-left">
                    <AlertTriangle className="w-4 h-4 shrink-0 text-amber-400 mt-0.5" />
                    <span>{oauthWaiting.googleGeoWarning}</span>
                  </div>
                )}
                <p className="text-xs text-zinc-300 max-w-md mx-auto">{oauthWaiting.statusText}</p>
                <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                  {window.lessgravityDesktop && (
                    <button
                      type="button"
                      onClick={() => {
                        const cur = oauthWaiting
                        window.lessgravityDesktop
                          ?.launchOAuthHelper({
                            authUrl: cur.authUrl,
                            callbackPort: cur.callbackPort,
                            callbackPath: cur.callbackPath,
                            mode: "embedded",
                            authMode: cur.authMode || "browser_callback",
                            title: `Lessgravity — Вход в ${cur.provider.name}${cur.resolvedProxyName ? ` (${cur.resolvedProxyName})` : ""}`,
                            proxyRules: localOAuthProxy.trim() || undefined,
                            engineProxy: buildEngineProxyPayload({
                              proxyMode: cur.proxyMode,
                              proxyId: cur.resolvedProxyId,
                              proxyCountry: cur.resolvedProxyCountry,
                              preferGoogleClean:
                                cur.provider.id === "antigravity" || cur.provider.id === "gemini",
                            }),
                          })
                          .then(async (helperRes) => {
                            if (helperRes.ok && helperRes.code) {
                              setOauthWaiting((prev) =>
                                prev
                                  ? {
                                      ...prev,
                                      statusText:
                                        "Завершаем авторизацию и загружаем реальные модели и квоты...",
                                    }
                                  : null
                              )
                              const done = await client.post<{ discoveredModels: string[] }>(
                                "/api/accounts/oauth/complete",
                                { state: cur.state, code: helperRes.code }
                              )
                              toast.success(
                                `${cur.provider.name} успешно подключён! Загружено реальных моделей: ${done.discoveredModels?.length ?? 0}`
                              )
                              await onAdded()
                              handleClose()
                            } else if (
                              helperRes.error &&
                              helperRes.error !== "Авторизация отменена" &&
                              helperRes.error !== "Окно авторизации закрыто до завершения"
                            ) {
                              toast.error(helperRes.error, `Ошибка входа (${cur.provider.name})`)
                            }
                          })
                          .catch((err) => toast.error(err, `Ошибка входа (${cur.provider.name})`))
                      }}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-violet-600 hover:bg-violet-500 text-xs font-semibold text-white cursor-pointer"
                    >
                      <AppWindow className="w-3.5 h-3.5" /> Открыть окно входа снова
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      if (window.lessgravityDesktop) {
                        window.lessgravityDesktop.openExternal(oauthWaiting.authUrl)
                      } else {
                        window.open(oauthWaiting.authUrl, "_blank")
                      }
                    }}
                    className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs cursor-pointer ${
                      window.lessgravityDesktop
                        ? "bg-white/[0.07] hover:bg-white/[0.12] text-zinc-200"
                        : "bg-violet-600 hover:bg-violet-500 font-semibold text-white"
                    }`}
                  >
                    <ExternalLink className="w-3.5 h-3.5" /> Во внешнем браузере
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard.writeText(oauthWaiting.authUrl)
                      setCopiedUrl(true)
                      setTimeout(() => setCopiedUrl(false), 1800)
                    }}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white/[0.07] hover:bg-white/[0.12] text-xs text-zinc-200 cursor-pointer"
                  >
                    {copiedUrl ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                    Скопировать ссылку
                  </button>
                </div>
              </div>

              <div className="rounded-xl border border-white/[0.08] bg-[#0b0c12] p-3.5 space-y-2">
                <div className="text-[11px] text-zinc-400">
                  {oauthWaiting.authMode === "plugin_auth_code"
                    ? "После нажатия «Copy to clipboard» код подхватится сам — либо вставьте его вручную сюда:"
                    : "Если браузер на другом устройстве или порт занят — вставьте итоговый URL (или code) после входа:"}
                </div>
                <div className="flex gap-2">
                  <input
                    value={manualCallbackInput}
                    onChange={(e) => setManualCallbackInput(e.target.value)}
                    placeholder={
                      oauthWaiting.authMode === "plugin_auth_code"
                        ? "Вставьте код авторизации..."
                        : `http://localhost:${oauthWaiting.callbackPort}${oauthWaiting.callbackPath}?code=...`
                    }
                    className="flex-1 rounded-xl bg-[#090a10] border border-white/[0.1] px-3 py-2 text-xs font-mono text-zinc-100"
                  />
                  <button
                    type="button"
                    disabled={submitting || !manualCallbackInput.trim()}
                    onClick={handleManualComplete}
                    className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-xs font-semibold text-white cursor-pointer"
                  >
                    Продолжить
                  </button>
                </div>
              </div>

              <div className="flex items-center justify-between">
                <button
                  type="button"
                  onClick={() => {
                    window.lessgravityDesktop?.cancelOAuthHelper().catch(() => {})
                    setOauthWaiting(null)
                  }}
                  className="text-xs text-zinc-400 hover:text-white cursor-pointer"
                >
                  ← Выбрать другой сервис
                </button>
                {window.lessgravityDesktop?.clearOAuthCookies && (
                  <button
                    type="button"
                    disabled={clearingCookies}
                    onClick={handleClearOAuthCookies}
                    className="inline-flex items-center gap-1.5 text-[11px] text-zinc-400 hover:text-rose-300 cursor-pointer"
                    title="Удалить сохранённые куки встроенного браузера входа (для смены аккаунта)"
                  >
                    <Trash2 className="w-3 h-3" />
                    Очистить куки входа
                  </button>
                )}
              </div>
            </div>
          ) : zcodeFlow ? (
            <div className="rounded-2xl border border-indigo-500/30 bg-indigo-500/[0.06] p-6 text-center space-y-4">
              <Loader2 className="w-8 h-8 text-indigo-400 animate-spin mx-auto" />
              <div className="text-sm font-semibold text-white">Вход в ZCode (Z.ai)</div>
              {zcodeFlow.resolvedProxyName && (
                <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-white/[0.06] border border-white/[0.1] text-[11px] text-cyan-300">
                  <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
                  Прокси: {zcodeFlow.resolvedProxyName}
                </div>
              )}
              <p className="text-xs text-zinc-300 max-w-md mx-auto">
                {window.lessgravityDesktop
                  ? "Открыли встроенное окно входа Z.ai через выбранный прокси (куки сохраняются в appData). Подтвердите вход — Lessgravity автоматически получит токен, тариф и модели."
                  : "Открыли страницу входа Z.ai в вашем браузере. Подтвердите вход — Lessgravity автоматически получит токен, активный тариф и модели ZCode."}
              </p>
              <div className="flex flex-wrap items-center justify-center gap-2">
                {window.lessgravityDesktop?.openInAppAuthWindow && (
                  <button
                    type="button"
                    onClick={() => {
                      window.lessgravityDesktop
                        ?.openInAppAuthWindow?.({
                          authUrl: zcodeFlow.authorizeUrl,
                          title: `Lessgravity — Вход в ZCode (Z.ai)${zcodeFlow.resolvedProxyName ? ` (${zcodeFlow.resolvedProxyName})` : ""}`,
                          proxyRules: localOAuthProxy.trim() || undefined,
                          engineProxy: buildEngineProxyPayload({
                            proxyMode: zcodeFlow.proxyMode,
                            proxyId: zcodeFlow.resolvedProxyId,
                            proxyCountry: zcodeFlow.resolvedProxyCountry,
                          }),
                        })
                        .catch(() => {})
                    }}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-xs font-semibold text-white cursor-pointer"
                  >
                    <AppWindow className="w-3.5 h-3.5" /> Открыть окно входа снова
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    if (window.lessgravityDesktop) {
                      window.lessgravityDesktop.openExternal(zcodeFlow.authorizeUrl)
                    } else {
                      window.open(zcodeFlow.authorizeUrl, "_blank")
                    }
                  }}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white/[0.08] hover:bg-white/[0.14] text-xs text-zinc-200 cursor-pointer"
                >
                  <ExternalLink className="w-3.5 h-3.5" /> Во внешнем браузере
                </button>
                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard.writeText(zcodeFlow.authorizeUrl)
                    setCopiedUrl(true)
                    setTimeout(() => setCopiedUrl(false), 1800)
                  }}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white/[0.08] hover:bg-white/[0.14] text-xs text-zinc-200 cursor-pointer"
                >
                  {copiedUrl ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                  Скопировать ссылку
                </button>
              </div>
              <button
                type="button"
                onClick={() => {
                  deviceFlowActiveRef.current = false
                  window.lessgravityDesktop?.closeInAppAuthWindow?.().catch(() => {})
                  if (devicePollRef.current) {
                    clearTimeout(devicePollRef.current)
                    devicePollRef.current = null
                  }
                  setZcodeFlow(null)
                }}
                className="text-xs text-zinc-400 hover:text-white cursor-pointer"
              >
                ← Отменить
              </button>
            </div>
          ) : deviceFlow ? (
            <div className="rounded-2xl border border-cyan-500/30 bg-cyan-500/[0.06] p-6 text-center space-y-4">
              <div className="text-sm font-semibold text-white">Вход в GitHub Copilot</div>
              {deviceFlow.resolvedProxyName && (
                <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-white/[0.06] border border-white/[0.1] text-[11px] text-cyan-300">
                  <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
                  Прокси: {deviceFlow.resolvedProxyName}
                </div>
              )}
              <p className="text-xs text-zinc-300">
                Код уже скопирован в буфер обмена — вставьте его в открывшемся окне GitHub:
              </p>
              <div className="inline-flex items-center gap-3 px-5 py-3 rounded-2xl bg-black/50 border border-white/[0.12]">
                <span className="text-2xl font-mono font-bold tracking-[0.2em] text-cyan-300">
                  {deviceFlow.userCode}
                </span>
                <button
                  type="button"
                  onClick={() => navigator.clipboard.writeText(deviceFlow.userCode)}
                  className="p-1.5 rounded-lg bg-white/[0.08] text-zinc-200 cursor-pointer"
                >
                  <Copy className="w-4 h-4" />
                </button>
              </div>
              <div className="flex items-center justify-center gap-2 text-xs text-zinc-400">
                <Loader2 className="w-4 h-4 animate-spin text-cyan-400" />
                Ждём подтверждения...
              </div>
              <div className="flex flex-wrap items-center justify-center gap-2">
                {window.lessgravityDesktop?.openInAppAuthWindow && (
                  <button
                    type="button"
                    onClick={() => {
                      window.lessgravityDesktop
                        ?.openInAppAuthWindow?.({
                          authUrl: deviceFlow.verificationUri,
                          title: `Lessgravity — Вход в GitHub Copilot${deviceFlow.resolvedProxyName ? ` (${deviceFlow.resolvedProxyName})` : ""}`,
                          proxyRules: localOAuthProxy.trim() || undefined,
                          engineProxy: buildEngineProxyPayload({
                            proxyMode: deviceFlow.proxyMode,
                            proxyId: deviceFlow.resolvedProxyId,
                            proxyCountry: deviceFlow.resolvedProxyCountry,
                          }),
                        })
                        .catch(() => {})
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-cyan-600/80 hover:bg-cyan-500 text-xs font-semibold text-white cursor-pointer"
                  >
                    <AppWindow className="w-3.5 h-3.5" /> Открыть окно входа снова
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    if (window.lessgravityDesktop) {
                      window.lessgravityDesktop.openExternal(deviceFlow.verificationUri)
                    } else {
                      window.open(deviceFlow.verificationUri, "_blank")
                    }
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white/[0.08] hover:bg-white/[0.14] text-xs text-zinc-200 cursor-pointer"
                >
                  <ExternalLink className="w-3.5 h-3.5" /> Во внешнем браузере
                </button>
              </div>
              <button
                type="button"
                onClick={() => {
                  deviceFlowActiveRef.current = false
                  window.lessgravityDesktop?.closeInAppAuthWindow?.().catch(() => {})
                  if (devicePollRef.current) {
                    clearTimeout(devicePollRef.current)
                    devicePollRef.current = null
                  }
                  setDeviceFlow(null)
                }}
                className="text-xs text-zinc-400 hover:text-white cursor-pointer"
              >
                ← Отменить
              </button>
            </div>
          ) : selectedProvider && selectedProvider.authKind === "api_key" ? (
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <div className="text-sm font-semibold text-white">{selectedProvider.name}</div>
                  <div className="text-xs text-zinc-400">{selectedProvider.subtitle}</div>
                </div>
                {selectedProvider.keyPortalUrl && (
                  <button
                    type="button"
                    onClick={() => {
                      if (window.lessgravityDesktop) {
                        window.lessgravityDesktop.openExternal(selectedProvider.keyPortalUrl!)
                      } else {
                        window.open(selectedProvider.keyPortalUrl!, "_blank")
                      }
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] text-xs text-cyan-300 cursor-pointer"
                  >
                    <ExternalLink className="w-3.5 h-3.5" /> Получить ключ в браузере
                  </button>
                )}
              </div>

              <div>
                <label className="block text-xs text-zinc-300 mb-1.5">Вставьте API ключ</label>
                <input
                  autoFocus
                  type="password"
                  value={apiKeyInput}
                  onChange={(e) => setApiKeyInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && apiKeyInput.trim()) handleSimpleApiKeyConnect()
                  }}
                  placeholder="Вставьте ключ — реальный список моделей подгрузится автоматически"
                  className="w-full rounded-xl bg-[#090a10] border border-white/[0.12] px-3.5 py-2.5 text-sm font-mono text-zinc-100 focus:outline-none focus:border-violet-500"
                />
              </div>

              <div>
                <button
                  type="button"
                  onClick={() => setShowAdvanced((v) => !v)}
                  className="inline-flex items-center gap-1 text-[11px] text-zinc-400 hover:text-zinc-200 cursor-pointer"
                >
                  {showAdvanced ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
                  Дополнительно (свой Base URL, название, прокси)
                </button>
                {showAdvanced && (
                  <div className="mt-2.5 grid grid-cols-1 sm:grid-cols-2 gap-2.5 p-3 rounded-xl bg-[#0b0c12] border border-white/[0.07]">
                    <input
                      value={labelInput}
                      onChange={(e) => setLabelInput(e.target.value)}
                      placeholder={`Название (по умолч. ${selectedProvider.name})`}
                      className="rounded-xl bg-[#090a10] border border-white/[0.1] px-3 py-2 text-xs text-zinc-100"
                    />
                    <input
                      value={baseUrlInput}
                      onChange={(e) => setBaseUrlInput(e.target.value)}
                      placeholder={selectedProvider.defaultBaseUrl || "https://..."}
                      className="rounded-xl bg-[#090a10] border border-white/[0.1] px-3 py-2 text-xs font-mono text-zinc-100"
                    />
                    <select
                      value={loginRouteChoice}
                      onChange={(e) => handleChangeLoginRoute(e.target.value)}
                      className="sm:col-span-2 rounded-xl bg-[#090a10] border border-white/[0.1] px-3 py-2 text-xs text-zinc-100"
                    >
                      <option value="auto">По умолчанию (Auto Canary)</option>
                      <option value="direct">Нет (напрямую без прокси)</option>
                      {countryOptions.map(([code, cnt]) => (
                        <option key={code} value={`country:${code}`}>
                          Страна: {code} ({cnt} узл.)
                        </option>
                      ))}
                      {proxies.map((p) => (
                        <option key={p.id} value={p.id}>
                          [{p.protocol}] {p.name}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
              </div>

              <div className="flex items-center justify-between pt-2">
                <button
                  type="button"
                  onClick={() => setSelectedProvider(null)}
                  className="text-xs text-zinc-400 hover:text-white cursor-pointer"
                >
                  ← Назад
                </button>
                <button
                  type="button"
                  disabled={submitting || !apiKeyInput.trim()}
                  onClick={handleSimpleApiKeyConnect}
                  className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-gradient-to-r from-violet-600 to-indigo-600 hover:from-violet-500 hover:to-indigo-500 disabled:opacity-40 text-xs font-semibold text-white cursor-pointer"
                >
                  {submitting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  Подключить и загрузить модели
                </button>
              </div>
            </div>
          ) : (
            <div className="space-y-5">
              <div>
                <div className="text-xs font-semibold text-zinc-300 mb-2.5 flex items-center gap-1.5">
                  <Globe className="w-3.5 h-3.5 text-cyan-400" />
                  {window.lessgravityDesktop
                    ? "Подписки — встроенный вход через прокси приложения (куки в appData)"
                    : "Подписки — вход в 1 клик через ваш браузер"}
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {PROVIDER_CARDS.filter((c) => c.category === "subscription").map((card) => (
                    <div
                      key={card.id}
                      className={`rounded-2xl border bg-gradient-to-br p-3.5 flex flex-col justify-between gap-2.5 ${card.accent}`}
                    >
                      <div>
                        <div className="text-sm font-semibold text-white">{card.name}</div>
                        <div className="text-[11px] text-zinc-400 mt-0.5">{card.subtitle}</div>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          disabled={startingProviderId !== null}
                          onClick={() => {
                            setSelectedProvider(card)
                            startBrowserSignIn(card, window.lessgravityDesktop ? "embedded" : "system_browser")
                          }}
                          className="flex-1 inline-flex items-center justify-center gap-1.5 py-2 rounded-xl bg-white/10 hover:bg-white/20 disabled:opacity-60 text-xs font-semibold text-white transition cursor-pointer"
                        >
                          {startingProviderId === card.id ? (
                            <>
                              <Loader2 className="w-3.5 h-3.5 animate-spin" /> Запуск окна входа...
                            </>
                          ) : (
                            <>
                              {window.lessgravityDesktop ? (
                                <AppWindow className="w-3.5 h-3.5" />
                              ) : (
                                <ExternalLink className="w-3.5 h-3.5" />
                              )}{" "}
                              Авторизоваться
                            </>
                          )}
                        </button>
                        {card.id === "gemini" && (
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedProvider({ ...card, authKind: "api_key" })
                              setBaseUrlInput("https://generativelanguage.googleapis.com")
                            }}
                            className="px-2.5 py-2 rounded-xl bg-black/30 hover:bg-black/50 text-[11px] text-zinc-200 cursor-pointer"
                            title="Подключить через API-ключ AI Studio"
                          >
                            Ключ
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>

                {window.lessgravityDesktop && (
                  <div className="mt-2.5">
                    <button
                      type="button"
                      onClick={() => setShowAdvanced((v) => !v)}
                      className="inline-flex items-center gap-1 text-[11px] text-zinc-500 hover:text-zinc-300 cursor-pointer"
                    >
                      {showAdvanced ? <ChevronDown className="w-3 h-3" /> : <ChevronRight className="w-3 h-3" />}
                      Дополнительно: внешний браузер или ручной локальный прокси
                    </button>
                    {showAdvanced && (
                      <div className="mt-2 p-3 rounded-xl bg-[#0b0c12] border border-white/[0.08] space-y-2">
                        <input
                          value={localOAuthProxy}
                          onChange={(e) => setLocalOAuthProxy(e.target.value)}
                          placeholder="Опционально: локальный прокси вместо серверного (например, socks5://127.0.0.1:1080)"
                          className="w-full rounded-lg bg-[#090a10] border border-white/[0.1] px-2.5 py-1.5 text-xs font-mono text-zinc-100"
                        />
                        <div className="flex flex-wrap gap-1.5">
                          {PROVIDER_CARDS.filter((c) => c.category === "subscription").map((c) => (
                            <button
                              key={c.id}
                              type="button"
                              onClick={() => {
                                setSelectedProvider(c)
                                startBrowserSignIn(c, "system_browser")
                              }}
                              className="px-2.5 py-1 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.1] text-[11px] text-zinc-300 cursor-pointer"
                            >
                              Внешний браузер: {c.name}
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>

              <div>
                <div className="text-xs font-semibold text-zinc-300 mb-2.5 flex items-center gap-1.5">
                  <KeyRound className="w-3.5 h-3.5 text-violet-400" />
                  API-ключи и релеи (GLM, OpenAI, Anthropic, DeepSeek, OpenRouter, Grok, Kimi…)
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  {PROVIDER_CARDS.filter((c) => c.category !== "subscription").map((card) => (
                    <button
                      key={card.id}
                      type="button"
                      onClick={() => {
                        setSelectedProvider(card)
                        setBaseUrlInput(card.defaultBaseUrl || "")
                      }}
                      className="text-left rounded-xl border border-white/[0.08] bg-[#0b0c12] hover:border-violet-500/45 p-3 transition cursor-pointer"
                    >
                      <div className="text-xs font-semibold text-zinc-100">{card.name}</div>
                      <div className="text-[10px] text-zinc-500 mt-0.5 truncate">{card.subtitle}</div>
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Bottom bar: Country / Direct proxy selection + cookie reset */}
        {modalTab === "quick" && !oauthWaiting && !deviceFlow && !zcodeFlow && (
          <div className="px-5 py-3 border-t border-white/[0.08] bg-[#0d0e17] flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-xs text-zinc-300">
              <Globe className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
              <span>Прокси для окна входа и аккаунта:</span>
            </div>
            <div className="flex items-center gap-2 flex-wrap">
              <select
                value={loginRouteChoice}
                onChange={(e) => handleChangeLoginRoute(e.target.value)}
                className="rounded-xl bg-[#090a10] border border-white/[0.12] hover:border-cyan-500/45 px-3 py-1.5 text-xs text-zinc-100 focus:outline-none focus:border-violet-500 min-w-[210px] max-w-full cursor-pointer"
              >
                <option value="auto">По умолчанию: авто-подбор чистого прокси</option>
                <option value="direct">Нет (напрямую без прокси)</option>
                {countryOptions.length > 0 && (
                  <optgroup label="Страна прокси">
                    {countryOptions.map(([code, cnt]) => (
                      <option key={code} value={`country:${code}`}>
                        Страна: {code} ({cnt} узл.)
                      </option>
                    ))}
                  </optgroup>
                )}
                {proxies.length > 0 && (
                  <optgroup label="Конкретный прокси">
                    {proxies.map((p) => (
                      <option key={p.id} value={p.id}>
                        [{p.protocol}] {p.name}
                      </option>
                    ))}
                  </optgroup>
                )}
              </select>
              {window.lessgravityDesktop?.clearOAuthCookies && (
                <button
                  type="button"
                  disabled={clearingCookies}
                  onClick={handleClearOAuthCookies}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-white/[0.05] hover:bg-rose-500/15 border border-white/[0.08] hover:border-rose-500/35 text-[11px] text-zinc-400 hover:text-rose-200 transition cursor-pointer"
                  title="Очистить сохранённые куки встроенного окна входа (хранятся в appData)"
                >
                  <Trash2 className="w-3 h-3" />
                  Сбросить куки
                </button>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
