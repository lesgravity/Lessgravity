import { useEffect, useRef, useState } from "react"
import {
  AlertTriangle,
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
  X,
} from "lucide-react"
import type { EngineApiClient } from "../../api"
import { useI18n } from "../../i18n"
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
  const { L } = useI18n()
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
  const [startingProviderId, setStartingProviderId] = useState<string | null>(null)
  const oauthHelperActiveRef = useRef(false)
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
      startBrowserSignIn(initialProvider).catch(() => {})
    }
    return () => {
      deviceFlowActiveRef.current = false
      oauthHelperActiveRef.current = false
      window.lessgravityDesktop?.cancelOAuthHelper().catch(() => {})
      if (devicePollRef.current) {
        clearTimeout(devicePollRef.current)
        devicePollRef.current = null
      }
    }
  }, [])

  function handleClose() {
    deviceFlowActiveRef.current = false
    oauthHelperActiveRef.current = false
    window.lessgravityDesktop?.cancelOAuthHelper().catch(() => {})
    if (devicePollRef.current) {
      clearTimeout(devicePollRef.current)
      devicePollRef.current = null
    }
    onClose()
  }

  function openUrlInExternalBrowser(url: string) {
    if (window.lessgravityDesktop) {
      window.lessgravityDesktop.openExternal(url).catch(() => {})
    } else {
      window.open(url, "_blank")
    }
  }

  async function runDesktopOAuthListener(waiting: {
    provider: ProviderCardDef
    state: string
    authUrl: string
    callbackPort: number
    callbackPath: string
    authMode?: "browser_callback" | "plugin_auth_code"
    pluginName?: string
  }) {
    if (!window.lessgravityDesktop) {
      window.open(waiting.authUrl, "_blank")
      return
    }
    const isPluginAuthCode = waiting.authMode === "plugin_auth_code"
    setOauthWaiting((prev) =>
      prev && prev.state === waiting.state
        ? {
            ...prev,
            statusText: isPluginAuthCode
              ? L(
                  `Открыли ваш системный браузер (${waiting.pluginName || waiting.provider.name}). Войдите в Google и нажмите «Copy to clipboard» — Lessgravity подхватит код автоматически.`,
                  `Opened your system browser (${waiting.pluginName || waiting.provider.name}). Sign in with Google and click "Copy to clipboard" — Lessgravity will capture the code automatically.`
                )
              : L(
                  "Открыли ваш системный браузер. Войдите в аккаунт и нажмите «Разрешить» — Lessgravity подхватит вход автоматически.",
                  "Opened your system browser. Sign in and click Allow — Lessgravity will complete authentication automatically."
                ),
          }
        : prev
    )
    oauthHelperActiveRef.current = true
    try {
      const helperRes = await window.lessgravityDesktop.launchOAuthHelper({
        authUrl: waiting.authUrl,
        callbackPort: waiting.callbackPort,
        callbackPath: waiting.callbackPath,
        authMode: isPluginAuthCode ? "plugin_auth_code" : "browser_callback",
        title: L(`Lessgravity — Вход в ${waiting.provider.name}`, `Lessgravity — Sign in to ${waiting.provider.name}`),
      })
      oauthHelperActiveRef.current = false

      if (helperRes.ok && helperRes.code) {
        setOauthWaiting((prev) =>
          prev
            ? {
                ...prev,
                statusText: L(
                  "Завершаем авторизацию и загружаем реальные модели и квоты...",
                  "Completing sign-in and fetching live models & quotas..."
                ),
              }
            : null
        )
        const done = await client.post<{ discoveredModels: string[] }>(
          "/api/accounts/oauth/complete",
          { state: waiting.state, code: helperRes.code }
        )
        toast.success(
          L(
            `${waiting.provider.name} успешно подключён! Загружено реальных моделей: ${done.discoveredModels?.length ?? 0}`,
            `${waiting.provider.name} connected! Loaded models: ${done.discoveredModels?.length ?? 0}`
          )
        )
        await onAdded()
        handleClose()
      } else if (helperRes.error && !/Авторизация отменена|Authorization cancelled/i.test(helperRes.error)) {
        toast.error(helperRes.error, L(`Ошибка входа (${waiting.provider.name})`, `Sign-in failed (${waiting.provider.name})`))
        setOauthWaiting((prev) =>
          prev && prev.state === waiting.state
            ? {
                ...prev,
                statusText: L(
                  `${helperRes.error}. Нажмите «Открыть в браузере снова» или вставьте итоговый URL вручную ниже.`,
                  `${helperRes.error}. Click "Open in browser again" or paste the callback URL manually below.`
                ),
              }
            : prev
        )
      }
    } catch (err) {
      oauthHelperActiveRef.current = false
      toast.error(err, L(`Ошибка входа (${waiting.provider.name})`, `Sign-in failed (${waiting.provider.name})`))
    }
  }

  async function startBrowserSignIn(card: ProviderCardDef) {
    if (startingProviderId) return
    setStartingProviderId(card.id)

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
        openUrlInExternalBrowser(res.verificationUri)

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
                toast.success(
                  L(
                    `GitHub Copilot подключён! Найдено моделей: ${poll.discoveredModels?.length ?? 0}`,
                    `GitHub Copilot connected! Discovered models: ${poll.discoveredModels?.length ?? 0}`
                  )
                )
                await onAdded()
                handleClose()
                return
              }
              if (poll.status === "expired") {
                deviceFlowActiveRef.current = false
                toast.error(L("Код GitHub истёк, попробуйте ещё раз.", "GitHub code expired, please try again."))
                setDeviceFlow(null)
                return
              }
              if (poll.status === "error") {
                deviceFlowActiveRef.current = false
                toast.error(poll.error || L("Ошибка авторизации GitHub Copilot", "GitHub Copilot authentication failed"))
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
        toast.error(err, L("Ошибка входа через GitHub", "GitHub sign-in failed"))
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
        openUrlInExternalBrowser(res.authorizeUrl)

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
                toast.success(
                  L(
                    `ZCode (Z.ai) подключён! Найдено моделей: ${poll.discoveredModels?.length ?? 0}`,
                    `ZCode (Z.ai) connected! Discovered models: ${poll.discoveredModels?.length ?? 0}`
                  )
                )
                await onAdded()
                handleClose()
                return
              }
              if (poll.status === "expired") {
                deviceFlowActiveRef.current = false
                toast.error(L("Сессия входа ZCode истекла, попробуйте ещё раз.", "ZCode sign-in session expired, please try again."))
                setZcodeFlow(null)
                return
              }
              if (poll.status === "error") {
                deviceFlowActiveRef.current = false
                toast.error(poll.error || L("Ошибка авторизации ZCode", "ZCode authentication failed"))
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
        toast.error(err, L("Ошибка входа в ZCode (Z.ai)", "ZCode (Z.ai) sign-in failed"))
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

      const nextWaiting = {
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
        statusText: isPluginAuthCode
          ? L(
              `Открыли ваш системный браузер (${startRes.pluginName || card.name}). Войдите в Google и нажмите «Copy to clipboard» — Lessgravity подхватит код автоматически.`,
              `Opened your system browser (${startRes.pluginName || card.name}). Sign in with Google and click "Copy to clipboard" — Lessgravity will capture the code automatically.`
            )
          : L(
              "Открыли ваш системный браузер. Войдите в аккаунт и нажмите «Разрешить» — Lessgravity подхватит вход автоматически.",
              "Opened your system browser. Sign in and click Allow — Lessgravity will complete authentication automatically."
            ),
      }
      setOauthWaiting(nextWaiting)

      await runDesktopOAuthListener(nextWaiting)
    } catch (err) {
      setStartingProviderId(null)
      toast.error(err, L(`Ошибка авторизации (${card.name})`, `Authentication failed (${card.name})`))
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
        L(
          `${oauthWaiting.provider.name} подключён! Найдено моделей: ${done.discoveredModels?.length ?? 0}`,
          `${oauthWaiting.provider.name} connected! Discovered models: ${done.discoveredModels?.length ?? 0}`
        )
      )
      await onAdded()
      handleClose()
    } catch (err) {
      toast.error(err, L("Ошибка завершения авторизации", "Failed to complete authentication"))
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
        L(
          `${selectedProvider.name} подключён! Подтянуто моделей: ${res.account?.models?.length ?? 0}`,
          `${selectedProvider.name} connected! Loaded models: ${res.account?.models?.length ?? 0}`
        )
      )
      await onAdded()
      handleClose()
    } catch (err) {
      toast.error(err, L(`Не удалось подключить ${selectedProvider.name}`, `Failed to connect ${selectedProvider.name}`))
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
        setLocalScanError(
          L(
            `Не удалось просканировать локальные API: ${engineScanError}`,
            `Failed to scan local APIs: ${engineScanError}`
          )
        )
      } else if (engineScanError) {
        setLocalScanError(
          L(
            `Ошибка проверки доступности на Engine (${engineScanError}). Показаны только результаты локального сканирования ПК.`,
            `Engine reachability check failed (${engineScanError}). Showing local PC scan results only.`
          )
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
          ? L(
              "Сервер слушает только 127.0.0.1 на вашем ПК и недоступен с удалённого Engine. Запустите его с --host 0.0.0.0 или используйте локальный Engine.",
              "Server is listening only on 127.0.0.1 on your PC and is unreachable from the remote Engine. Start it with --host 0.0.0.0 or use a local Engine."
            )
          : engineScanError
            ? L(
                "Сервер найден на этом ПК, но не удалось проверить доступность со стороны Engine.",
                "Server found on this PC, but Engine reachability could not be verified."
              )
            : inDocker
              ? L(
                  "Сервер найден на этом ПК, но локальный Docker-контейнер Engine не смог к нему подключиться. Запустите сервер с --host 0.0.0.0 или проверьте host.docker.internal.",
                  "Server found on this PC, but the local Engine Docker container could not reach it. Start the server with --host 0.0.0.0 or verify host.docker.internal."
                )
              : L(
                  "Сервер найден на этом ПК, но Engine не смог к нему подключиться.",
                  "Server found on this PC, but Engine could not connect to it."
                )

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
      toast.error(err, L("Не удалось просканировать локальные API", "Failed to scan local APIs"))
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
            ? L(
                `Локальный API подключён (${totalOk}) · моделей: ${totalModels}`,
                `Local API connected (${totalOk}) · models: ${totalModels}`
              )
            : L(
                `Локальный API обновлён · моделей: ${totalModels}`,
                `Local API updated · models: ${totalModels}`
              )
        )
        await onAdded()
        await runLocalApiDiscovery()
      } else if (res.errors?.length) {
        toast.error(res.errors[0], L("Ошибка подключения локального API", "Failed to connect local API"))
      }
    } catch (err) {
      toast.error(err, L("Не удалось подключить локальный API", "Failed to connect local API"))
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
        L(
          `Импортировано аккаунтов: ${res.imported}${res.errors.length ? ` (ошибок: ${res.errors.length})` : ""}`,
          `Imported accounts: ${res.imported}${res.errors.length ? ` (errors: ${res.errors.length})` : ""}`
        )
      )
      await onAdded()
      handleClose()
    } catch (err) {
      toast.error(err instanceof SyntaxError ? L("Неверный формат JSON", "Invalid JSON format") : err, L("Ошибка импорта", "Import failed"))
    }
  }

  return (
    <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-2.5 sm:p-4">
      <div className="w-full max-w-2xl max-h-[92dvh] flex flex-col rounded-2xl border border-white/[0.12] bg-[#12131e] shadow-2xl overflow-hidden">
        <div className="px-4 sm:px-5 py-3.5 sm:py-4 border-b border-white/[0.08] flex items-start sm:items-center justify-between gap-2 shrink-0">
          <div className="flex flex-wrap items-center gap-2 sm:gap-3 min-w-0">
            <h2 className="text-sm font-semibold text-white">{L("Подключить аккаунт", "Connect account")}</h2>
            <div className="flex flex-wrap gap-1 bg-[#090a10] p-0.5 rounded-xl border border-white/[0.07]">
              <button
                type="button"
                onClick={() => setModalTab("quick")}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-medium cursor-pointer ${
                  modalTab === "quick" ? "bg-violet-600/35 text-white" : "text-zinc-400"
                }`}
              >
                {L("Вход в 1 клик", "1-click sign-in")}
              </button>
              <button
                type="button"
                onClick={() => setModalTab("local")}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-medium cursor-pointer inline-flex items-center gap-1 ${
                  modalTab === "local" ? "bg-emerald-600/35 text-emerald-100" : "text-zinc-400"
                }`}
              >
                <Cpu className="w-3 h-3" /> {L("Локальные API", "Local APIs")}
              </button>
              <button
                type="button"
                onClick={() => setModalTab("import")}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-medium cursor-pointer ${
                  modalTab === "import" ? "bg-violet-600/35 text-white" : "text-zinc-400"
                }`}
              >
                {L("Импорт JSON", "Import JSON")}
              </button>
            </div>
          </div>
          <button type="button" onClick={handleClose} className="text-zinc-400 hover:text-white cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 sm:p-5 flex-1 overflow-y-auto space-y-4">
          {modalTab === "local" ? (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="text-xs font-semibold text-white">{L("Локальные AI-серверы", "Local AI servers")}</div>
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
                      {L("Подключить все", "Connect all")} (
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
                    {scanningLocal ? L("Поиск...", "Scanning...") : L("Найти снова", "Scan again")}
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
                  placeholder={L("Порт или URL (8044, http://192.168.1.50:11434)", "Port or URL (8044, http://192.168.1.50:11434)")}
                  className="flex-1 rounded-xl bg-[#090a10] border border-white/[0.1] px-3 py-2 text-xs font-mono text-zinc-100 placeholder:text-zinc-500"
                />
                <button
                  type="button"
                  disabled={scanningLocal || !localCustomInput.trim()}
                  onClick={() => runLocalApiDiscovery(localCustomInput)}
                  className="px-3.5 py-2 rounded-xl bg-white/[0.08] hover:bg-white/[0.14] disabled:opacity-40 text-xs font-medium text-zinc-100 cursor-pointer"
                >
                  {L("Проверить", "Probe")}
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
                    {L("Повторить", "Retry")}
                  </button>
                </div>
              )}

              {(scanningLocal || !localScannedOnce) && localServers.length === 0 ? (
                <div className="rounded-2xl border border-white/[0.08] bg-[#0b0c12] p-8 text-center space-y-2.5">
                  <Loader2 className="w-7 h-7 text-emerald-400 animate-spin mx-auto" />
                  <div className="text-xs font-medium text-zinc-200">{L("Поиск локальных серверов...", "Scanning for local servers...")}</div>
                </div>
              ) : localServers.length === 0 ? (
                <div className="rounded-2xl border border-white/[0.08] bg-[#0b0c12] p-6 text-center space-y-3">
                  <Cpu className="w-8 h-8 text-zinc-500 mx-auto" />
                  <div className="text-xs font-semibold text-zinc-200">
                    {L("Запущенных локальных AI-серверов не найдено", "No running local AI servers found")}
                  </div>
                  <p className="text-[11px] text-zinc-400 max-w-md mx-auto">
                    {L(
                      "Запустите локальный сервер (Ollama, LM Studio, llama.cpp, vLLM, MLX-LM) и нажмите «Найти снова».",
                      "Start a local server (Ollama, LM Studio, llama.cpp, vLLM, MLX-LM) and click Scan again."
                    )}
                  </p>
                  {localRunningInDocker && (
                    <div className="text-[10px] text-zinc-400 bg-white/[0.04] border border-white/[0.08] rounded-xl px-3 py-2 max-w-md mx-auto">
                      {L("Docker: сервер должен слушать", "Docker: server must bind to")} <code>0.0.0.0</code> (Ollama: <code>OLLAMA_HOST=0.0.0.0</code>).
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
                          label: L("Только на вашем ПК", "Local PC only"),
                          cls: "bg-amber-500/15 text-amber-300 border-amber-500/35",
                        }
                      : srv.source === "lan"
                        ? {
                            label: L("В локальной сети", "On LAN"),
                            cls: "bg-indigo-500/15 text-indigo-300 border-indigo-500/30",
                          }
                        : srv.source === "engine" && !isLocalEngine
                          ? {
                              label: L("На сервере Engine", "On Engine host"),
                              cls: "bg-violet-500/15 text-violet-300 border-violet-500/30",
                            }
                          : {
                              label: L("На этом ПК", "On this PC"),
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
                              <span className="text-[10px] text-zinc-500">{srv.latencyMs} {L("мс", "ms")}</span>
                              <span
                                className={`inline-flex items-center text-[10px] px-2 py-0.5 rounded-full border font-medium ${sourceBadge.cls}`}
                              >
                                {sourceBadge.label}
                              </span>
                              {srv.alreadyConnected && (
                                <span className="inline-flex items-center gap-1 text-[10px] px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 border border-emerald-500/35 font-medium">
                                  <Check className="w-3 h-3" /> {L("Подключено", "Connected")}
                                </span>
                              )}
                            </div>
                            <div className="text-[11px] text-zinc-400 mt-1">
                              {srv.modelCount > 0
                                ? L(`Найдено моделей: ${srv.modelCount}`, `Models found: ${srv.modelCount}`)
                                : srv.requiresAuth
                                  ? L("Сервер найден (требуется API-ключ)", "Server found (API key required)")
                                  : L("Сервер запущен, но модели ещё не загружены", "Server running, but no models loaded yet")}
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
                              ? L("Недоступен", "Unreachable")
                              : srv.alreadyConnected
                                ? L("Обновить", "Update")
                                : L("Подключить", "Connect")}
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
                                +{srv.models.length - 8} {L("ещё", "more")}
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
                            placeholder={L("API-ключ локального сервера (если задан)...", "Local server API key (if configured)...")}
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
                {L("Вставьте JSON из", "Paste JSON from")} <strong>Antigravity-Manager</strong>,{" "}
                <code>~/.claude/.credentials.json</code>, <code>codex auth.json</code>{" "}
                {L("или экспорт Lessgravity.", "or a Lessgravity export.")}
              </p>
              <textarea
                rows={8}
                value={importJson}
                onChange={(e) => setImportJson(e.target.value)}
                placeholder={L("Вставьте JSON сюда...", "Paste JSON here...")}
                className="w-full rounded-xl bg-[#090a10] border border-white/[0.1] p-3 text-xs font-mono text-zinc-100"
              />
              <button
                type="button"
                disabled={!importJson.trim()}
                onClick={handleBatchImport}
                className="w-full py-2.5 rounded-xl bg-violet-600 hover:bg-violet-500 disabled:opacity-40 text-xs font-semibold text-white cursor-pointer"
              >
                {L("Импортировать", "Import")}
              </button>
            </div>
          ) : oauthWaiting ? (
            <div className="space-y-4 py-2">
              <div className="rounded-2xl border border-violet-500/30 bg-violet-500/[0.07] p-5 text-center space-y-3">
                <Loader2 className="w-8 h-8 text-violet-400 animate-spin mx-auto" />
                <div className="text-sm font-semibold text-white">
                  {L("Вход в", "Signing in to")} {oauthWaiting.provider.name}
                </div>
                <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-white/[0.06] border border-white/[0.1] text-[11px] text-cyan-300">
                  <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
                  {oauthWaiting.resolvedProxyName
                    ? `${L("Прокси", "Proxy")}: ${oauthWaiting.resolvedProxyName}`
                    : oauthWaiting.proxyMode === "direct"
                      ? L("Напрямую (без прокси)", "Direct (no proxy)")
                      : L("Прокси из общего пула", "Proxy from shared pool")}
                </div>
                {oauthWaiting.googleGeoWarning && (
                  <div className="mx-auto max-w-md rounded-xl border border-amber-500/35 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-200 flex items-start gap-2 text-left">
                    <AlertTriangle className="w-4 h-4 shrink-0 text-amber-400 mt-0.5" />
                    <span>{oauthWaiting.googleGeoWarning}</span>
                  </div>
                )}
                <p className="text-xs text-zinc-300 max-w-md mx-auto">{oauthWaiting.statusText}</p>
                <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      if (window.lessgravityDesktop) {
                        if (oauthHelperActiveRef.current) {
                          window.lessgravityDesktop.openExternal(oauthWaiting.authUrl).catch(() => {})
                        } else {
                          void runDesktopOAuthListener(oauthWaiting)
                        }
                      } else {
                        window.open(oauthWaiting.authUrl, "_blank")
                      }
                    }}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-violet-600 hover:bg-violet-500 text-xs font-semibold text-white cursor-pointer"
                  >
                    <ExternalLink className="w-3.5 h-3.5" /> {L("Открыть в браузере снова", "Open in browser again")}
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
                    {L("Скопировать ссылку", "Copy link")}
                  </button>
                </div>
              </div>

              <div className="rounded-xl border border-white/[0.08] bg-[#0b0c12] p-3.5 space-y-2">
                <div className="text-[11px] text-zinc-400">
                  {oauthWaiting.authMode === "plugin_auth_code"
                    ? L(
                        "После нажатия «Copy to clipboard» код подхватится сам — либо вставьте его вручную сюда:",
                        'After clicking "Copy to clipboard", the code will be captured automatically — or paste it manually here:'
                      )
                    : L(
                        "Если браузер на другом устройстве или порт занят — вставьте итоговый URL (или code) после входа:",
                        "If the browser is on another device or the callback port is busy, paste the final URL (or code) after signing in:"
                      )}
                </div>
                <div className="flex gap-2">
                  <input
                    value={manualCallbackInput}
                    onChange={(e) => setManualCallbackInput(e.target.value)}
                    placeholder={
                      oauthWaiting.authMode === "plugin_auth_code"
                        ? L("Вставьте код авторизации...", "Paste authorization code...")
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
                    {L("Продолжить", "Continue")}
                  </button>
                </div>
              </div>

              <div className="flex items-center justify-between">
                <button
                  type="button"
                  onClick={() => {
                    oauthHelperActiveRef.current = false
                    window.lessgravityDesktop?.cancelOAuthHelper().catch(() => {})
                    setOauthWaiting(null)
                  }}
                  className="text-xs text-zinc-400 hover:text-white cursor-pointer"
                >
                  {L("← Выбрать другой сервис", "← Choose another provider")}
                </button>
              </div>
            </div>
          ) : zcodeFlow ? (
            <div className="rounded-2xl border border-indigo-500/30 bg-indigo-500/[0.06] p-6 text-center space-y-4">
              <Loader2 className="w-8 h-8 text-indigo-400 animate-spin mx-auto" />
              <div className="text-sm font-semibold text-white">{L("Вход в ZCode (Z.ai)", "Sign in to ZCode (Z.ai)")}</div>
              {zcodeFlow.resolvedProxyName && (
                <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-white/[0.06] border border-white/[0.1] text-[11px] text-cyan-300">
                  <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
                  {L("Прокси", "Proxy")}: {zcodeFlow.resolvedProxyName}
                </div>
              )}
              <p className="text-xs text-zinc-300 max-w-md mx-auto">
                {L(
                  "Открыли страницу входа Z.ai в вашем системном браузере. Подтвердите вход — Lessgravity автоматически получит токен, активный тариф и модели ZCode.",
                  "Opened the Z.ai sign-in page in your system browser. Confirm login — Lessgravity will automatically retrieve your token, plan, and ZCode models."
                )}
              </p>
              <div className="flex flex-wrap items-center justify-center gap-2">
                <button
                  type="button"
                  onClick={() => openUrlInExternalBrowser(zcodeFlow.authorizeUrl)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-xs font-semibold text-white cursor-pointer"
                >
                  <ExternalLink className="w-3.5 h-3.5" /> {L("Открыть в браузере снова", "Open in browser again")}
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
                  {L("Скопировать ссылку", "Copy link")}
                </button>
              </div>
              <button
                type="button"
                onClick={() => {
                  deviceFlowActiveRef.current = false
                  if (devicePollRef.current) {
                    clearTimeout(devicePollRef.current)
                    devicePollRef.current = null
                  }
                  setZcodeFlow(null)
                }}
                className="text-xs text-zinc-400 hover:text-white cursor-pointer"
              >
                {L("← Отменить", "← Cancel")}
              </button>
            </div>
          ) : deviceFlow ? (
            <div className="rounded-2xl border border-cyan-500/30 bg-cyan-500/[0.06] p-6 text-center space-y-4">
              <div className="text-sm font-semibold text-white">{L("Вход в GitHub Copilot", "Sign in to GitHub Copilot")}</div>
              {deviceFlow.resolvedProxyName && (
                <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-white/[0.06] border border-white/[0.1] text-[11px] text-cyan-300">
                  <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
                  {L("Прокси", "Proxy")}: {deviceFlow.resolvedProxyName}
                </div>
              )}
              <p className="text-xs text-zinc-300">
                {L(
                  "Код уже скопирован в буфер обмена — вставьте его на открывшейся странице GitHub в вашем браузере:",
                  "The code has been copied to your clipboard — paste it on the GitHub page opened in your browser:"
                )}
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
                {L("Ждём подтверждения...", "Waiting for confirmation...")}
              </div>
              <div className="flex flex-wrap items-center justify-center gap-2">
                <button
                  type="button"
                  onClick={() => openUrlInExternalBrowser(deviceFlow.verificationUri)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-cyan-600/80 hover:bg-cyan-500 text-xs font-semibold text-white cursor-pointer"
                >
                  <ExternalLink className="w-3.5 h-3.5" /> {L("Открыть в браузере снова", "Open in browser again")}
                </button>
              </div>
              <button
                type="button"
                onClick={() => {
                  deviceFlowActiveRef.current = false
                  if (devicePollRef.current) {
                    clearTimeout(devicePollRef.current)
                    devicePollRef.current = null
                  }
                  setDeviceFlow(null)
                }}
                className="text-xs text-zinc-400 hover:text-white cursor-pointer"
              >
                {L("← Отменить", "← Cancel")}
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
                    <ExternalLink className="w-3.5 h-3.5" /> {L("Получить ключ в браузере", "Get key in browser")}
                  </button>
                )}
              </div>

              <div>
                <label className="block text-xs text-zinc-300 mb-1.5">{L("Вставьте API ключ", "Paste API key")}</label>
                <input
                  autoFocus
                  type="password"
                  value={apiKeyInput}
                  onChange={(e) => setApiKeyInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && apiKeyInput.trim()) handleSimpleApiKeyConnect()
                  }}
                  placeholder={L(
                    "Вставьте ключ — реальный список моделей подгрузится автоматически",
                    "Paste key — available models will be fetched automatically"
                  )}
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
                  {L("Дополнительно (свой Base URL, название, прокси)", "Advanced (custom Base URL, label, proxy)")}
                </button>
                {showAdvanced && (
                  <div className="mt-2.5 grid grid-cols-1 sm:grid-cols-2 gap-2.5 p-3 rounded-xl bg-[#0b0c12] border border-white/[0.07]">
                    <input
                      value={labelInput}
                      onChange={(e) => setLabelInput(e.target.value)}
                      placeholder={L(`Название (по умолч. ${selectedProvider.name})`, `Name (default: ${selectedProvider.name})`)}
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
                      <option value="auto">{L("По умолчанию (Auto Canary)", "Default (Auto Canary)")}</option>
                      <option value="direct">{L("Нет (напрямую без прокси)", "None (direct without proxy)")}</option>
                      {countryOptions.map(([code, cnt]) => (
                        <option key={code} value={`country:${code}`}>
                          {L("Страна", "Country")}: {code} ({cnt} {L("узл.", "nodes")})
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
                  {L("← Назад", "← Back")}
                </button>
                <button
                  type="button"
                  disabled={submitting || !apiKeyInput.trim()}
                  onClick={handleSimpleApiKeyConnect}
                  className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-gradient-to-r from-violet-600 to-indigo-600 hover:from-violet-500 hover:to-indigo-500 disabled:opacity-40 text-xs font-semibold text-white cursor-pointer"
                >
                  {submitting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  {L("Подключить и загрузить модели", "Connect & fetch models")}
                </button>
              </div>
            </div>
          ) : (
            <div className="space-y-5">
              <div>
                <div className="text-xs font-semibold text-zinc-300 mb-2.5 flex items-center gap-1.5">
                  <Globe className="w-3.5 h-3.5 text-cyan-400" />
                  {L("Подписки", "Subscriptions")}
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
                            startBrowserSignIn(card)
                          }}
                          className="flex-1 inline-flex items-center justify-center gap-1.5 py-2 rounded-xl bg-white/10 hover:bg-white/20 disabled:opacity-60 text-xs font-semibold text-white transition cursor-pointer"
                        >
                          {startingProviderId === card.id ? (
                            <>
                              <Loader2 className="w-3.5 h-3.5 animate-spin" /> {L("Открытие браузера...", "Opening browser...")}
                            </>
                          ) : (
                            <>
                              <ExternalLink className="w-3.5 h-3.5" /> {L("Авторизоваться", "Sign in")}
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
                            title={L("Подключить через API-ключ AI Studio", "Connect with an AI Studio API key")}
                          >
                            {L("Ключ", "Key")}
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <div>
                <div className="text-xs font-semibold text-zinc-300 mb-2.5 flex items-center gap-1.5">
                  <KeyRound className="w-3.5 h-3.5 text-violet-400" />
                  {L("API-ключи и релеи", "API keys & relays")}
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

        {/* Bottom bar: Country / Direct proxy selection for account requests */}
        {modalTab === "quick" && !oauthWaiting && !deviceFlow && !zcodeFlow && (
          <div className="px-4 sm:px-5 py-3 border-t border-white/[0.08] bg-[#0d0e17] flex flex-wrap items-center justify-between gap-2.5 sm:gap-3 shrink-0">
            <div className="flex items-center gap-2 text-xs text-zinc-300">
              <Globe className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
              <span>{L("Прокси для запросов аккаунта:", "Proxy for account requests:")}</span>
            </div>
            <div className="flex items-center gap-2 flex-wrap w-full sm:w-auto">
              <select
                value={loginRouteChoice}
                onChange={(e) => handleChangeLoginRoute(e.target.value)}
                className="rounded-xl bg-[#090a10] border border-white/[0.12] hover:border-cyan-500/45 px-3 py-1.5 text-xs text-zinc-100 focus:outline-none focus:border-violet-500 w-full sm:w-auto sm:min-w-[210px] max-w-full cursor-pointer"
              >
                <option value="auto">{L("По умолчанию: авто-подбор чистого прокси", "Default: auto-select clean proxy")}</option>
                <option value="direct">{L("Нет (напрямую без прокси)", "None (direct without proxy)")}</option>
                {countryOptions.length > 0 && (
                  <optgroup label={L("Страна прокси", "Proxy country")}>
                    {countryOptions.map(([code, cnt]) => (
                      <option key={code} value={`country:${code}`}>
                        {L("Страна", "Country")}: {code} ({cnt} {L("узл.", "nodes")})
                      </option>
                    ))}
                  </optgroup>
                )}
                {proxies.length > 0 && (
                  <optgroup label={L("Конкретный прокси", "Specific proxy")}>
                    {proxies.map((p) => (
                      <option key={p.id} value={p.id}>
                        [{p.protocol}] {p.name}
                      </option>
                    ))}
                  </optgroup>
                )}
              </select>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
