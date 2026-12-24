import { useEffect, useState } from "react"
import {
  Container,
  Eye,
  EyeOff,
  FileArchive,
  FolderOpen,
  Globe,
  KeyRound,
  Layers,
  Loader2,
  Pencil,
  Play,
  RefreshCw,
  Server,
  ShieldCheck,
  Sparkles,
  Trash2,
  User,
  X,
} from "lucide-react"
import { EngineApiClient } from "../api"
import { useI18n } from "../i18n"
import { toast } from "../toast"
import type {
  AuthMeResponse,
  DockerStatus,
  LocalDockerImageInfo,
  ServerProfile,
} from "../types"
import { LessgravityLogo } from "./Logo"
import { BootSplash } from "./BootSplash"

interface ConnectScreenProps {
  profiles: ServerProfile[]
  onConnected: (profile: ServerProfile, auth: AuthMeResponse) => void
  onUpdateProfile: (profile: ServerProfile) => Promise<void> | void
  onDeleteProfile: (id: string) => void
}

function maskApiKey(key: string): string {
  const k = (key || "").trim()
  if (!k) return ""
  if (k.length <= 8) return `${k.slice(0, 2)}•••${k.slice(-2)}`
  if (k.startsWith("lg_usr_") || k.startsWith("lg_admin_")) {
    return `${k.slice(0, 11)}…${k.slice(-4)}`
  }
  return `${k.slice(0, 4)}…${k.slice(-4)}`
}

function renderRoleBadge(p: ServerProfile) {
  if (p.isMasterAdmin) {
    return (
      <span
        title="Master Admin (.env)"
        className="text-[10px] px-1.5 py-0.5 rounded bg-violet-500/20 text-violet-200 border border-violet-500/35 font-medium whitespace-nowrap shrink-0"
      >
        Master
      </span>
    )
  }
  if (p.role === "admin") {
    return (
      <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-200 border border-amber-500/30 font-medium whitespace-nowrap shrink-0">
        Admin
      </span>
    )
  }
  if (p.role === "user") {
    return (
      <span className="text-[10px] px-1.5 py-0.5 rounded bg-cyan-500/15 text-cyan-200 border border-cyan-500/30 font-medium whitespace-nowrap shrink-0">
        User
      </span>
    )
  }
  return null
}

export function ConnectScreen({
  profiles,
  onConnected,
  onUpdateProfile,
  onDeleteProfile,
}: ConnectScreenProps) {
  const { L } = useI18n()
  const isElectron = Boolean(window.lessgravityDesktop)
  const defaultOrigin =
    typeof window !== "undefined" &&
    window.location.protocol.startsWith("http") &&
    !window.location.port.startsWith("517")
      ? window.location.origin
      : "http://127.0.0.1:8787"

  const [url, setUrl] = useState(defaultOrigin)
  const [apiKey, setApiKey] = useState("")
  const [showKey, setShowKey] = useState(false)
  const [profileName, setProfileName] = useState("My Lessgravity Engine")
  const [connectWithPcBridge, setConnectWithPcBridge] = useState(true)
  const [connecting, setConnecting] = useState(false)

  // Detect if Web UI is served directly by a running lessgravity-engine on the same origin
  const canProbeSameOrigin =
    !isElectron &&
    typeof window !== "undefined" &&
    window.location.protocol.startsWith("http") &&
    !window.location.port.startsWith("517")
  const [checkingSameOrigin, setCheckingSameOrigin] = useState(canProbeSameOrigin)
  const [hostedEngine, setHostedEngine] = useState<{
    origin: string
    host: string
    serverName: string
    isLocalDeploy: boolean
  } | null>(null)
  const [showOtherServer, setShowOtherServer] = useState(false)

  // Saved server edit modal
  const [editingProfile, setEditingProfile] = useState<ServerProfile | null>(null)
  const [editName, setEditName] = useState("")
  const [editUrl, setEditUrl] = useState("")
  const [editApiKey, setEditApiKey] = useState("")
  const [editShowKey, setEditShowKey] = useState(false)
  const [savingEdit, setSavingEdit] = useState(false)

  // Local Docker deployment state
  const [dockerStatus, setDockerStatus] = useState<DockerStatus | null>(null)
  const [dockerImage, setDockerImage] = useState("ghcr.io/lesgravity/lessgravity-engine:latest")
  const [dockerPort, setDockerPort] = useState(8787)
  const [dockerExposeLan, setDockerExposeLan] = useState(true)
  const [useLocalSource, setUseLocalSource] = useState(false)
  const [localSourceMode, setLocalSourceMode] = useState<"folder" | "image" | "tar">("folder")
  const [localBuildDir, setLocalBuildDir] = useState("")
  const [localImages, setLocalImages] = useState<LocalDockerImageInfo[]>([])
  const [loadingImages, setLoadingImages] = useState(false)
  const [selectedLocalImage, setSelectedLocalImage] = useState("")
  const [localImageTar, setLocalImageTar] = useState("")
  const [deploying, setDeploying] = useState(false)
  const [deployLogs, setDeployLogs] = useState("")

  // Backfill username / role for previously saved keys that don't have identity metadata yet
  useEffect(() => {
    const missing = profiles.filter((p) => !p.username && p.url && p.apiKey)
    if (missing.length === 0) return
    let cancelled = false
    for (const p of missing) {
      const ctrl = new AbortController()
      const timer = setTimeout(() => ctrl.abort(), 2200)
      const client = new EngineApiClient(p.url, p.apiKey)
      client
        .request<AuthMeResponse>("/api/auth/me", { method: "GET", signal: ctrl.signal })
        .then((me) => {
          if (cancelled || !me?.user) return
          onUpdateProfile({
            ...p,
            username: me.user.username,
            role: me.user.role,
            isMasterAdmin: me.user.isMasterAdmin,
          })
        })
        .catch(() => {})
        .finally(() => clearTimeout(timer))
    }
    return () => {
      cancelled = true
    }
  }, [profiles.map((p) => `${p.id}:${p.username || ""}`).join("|")])

  useEffect(() => {
    if (!canProbeSameOrigin) return
    let cancelled = false
    const ctrl = new AbortController()
    const timer = setTimeout(() => ctrl.abort(), 1800)
    fetch(`${window.location.origin}/health`, { signal: ctrl.signal })
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { service?: string; serverName?: string; isLocalDeploy?: boolean } | null) => {
        if (cancelled) return
        if (data?.service === "lessgravity-engine") {
          setHostedEngine({
            origin: window.location.origin,
            host: window.location.host,
            serverName: data.serverName || "Lessgravity",
            isLocalDeploy: Boolean(data.isLocalDeploy),
          })
          setUrl(window.location.origin)
          if (data.serverName) setProfileName(data.serverName)
        }
      })
      .catch(() => {})
      .finally(() => {
        clearTimeout(timer)
        if (!cancelled) setCheckingSameOrigin(false)
      })
    return () => {
      cancelled = true
      clearTimeout(timer)
      ctrl.abort()
    }
  }, [canProbeSameOrigin])

  async function refreshLocalDockerImages() {
    if (!window.lessgravityDesktop) return
    setLoadingImages(true)
    try {
      const imgs = await window.lessgravityDesktop.dockerListImages()
      setLocalImages(imgs)
      if (!selectedLocalImage && imgs.length > 0) {
        setSelectedLocalImage(imgs[0].fullName)
      }
    } catch {
      // ignore
    } finally {
      setLoadingImages(false)
    }
  }

  useEffect(() => {
    if (!window.lessgravityDesktop) return
    window.lessgravityDesktop
      .dockerStatus()
      .then((st) => {
        setDockerStatus(st)
        if (st.detectedLocalDir) {
          setLocalBuildDir((prev) => prev || st.detectedLocalDir || "")
        }
      })
      .catch(() => {})
  }, [])

  useEffect(() => {
    if (useLocalSource && localSourceMode === "image" && localImages.length === 0) {
      refreshLocalDockerImages().catch(() => {})
    }
  }, [useLocalSource, localSourceMode])

  async function connectToEngine(
    targetUrl: string,
    targetKey: string,
    name: string,
    isLocalDocker: boolean,
    existingId?: string,
    connectPcBridgeOverride?: boolean
  ) {
    setConnecting(true)
    try {
      const client = new EngineApiClient(targetUrl.trim(), targetKey.trim())
      const auth = await client.get<AuthMeResponse>("/api/auth/me")
      const existingProfile = existingId ? profiles.find((p) => p.id === existingId) : undefined
      const wantsBridge = isElectron
        ? connectPcBridgeOverride !== undefined
          ? connectPcBridgeOverride
          : existingProfile?.connectPcBridge !== undefined
            ? existingProfile.connectPcBridge
            : connectWithPcBridge
        : false
      const profile: ServerProfile = {
        id: existingId || `srv_${Date.now()}`,
        name: name.trim() || auth.server.name || targetUrl,
        url: targetUrl.trim().replace(/\/+$/, ""),
        apiKey: targetKey.trim(),
        isLocalDocker: Boolean(isLocalDocker || auth.server.isLocalDeploy),
        username: auth.user.username,
        role: auth.user.role,
        isMasterAdmin: auth.user.isMasterAdmin,
        ...(isElectron ? { connectPcBridge: wantsBridge } : {}),
      }
      onConnected(profile, auth)
    } catch (err) {
      toast.error(err, L("Не удалось подключиться к серверу", "Failed to connect to server"))
    } finally {
      setConnecting(false)
    }
  }

  function openEditProfileModal(p: ServerProfile) {
    setEditingProfile(p)
    setEditName(p.name)
    setEditUrl(p.url)
    setEditApiKey(p.apiKey)
    setEditShowKey(false)
  }

  async function handleSaveEditedProfile(connectAfter = false) {
    if (!editingProfile) return
    const cleanUrl = editUrl.trim().replace(/\/+$/, "")
    const cleanKey = editApiKey.trim()
    const cleanName = editName.trim() || cleanUrl
    if (!cleanUrl) {
      toast.error(L("Укажите URL движка", "Enter the engine URL"))
      return
    }
    if (!cleanKey) {
      toast.error(L("Укажите API-ключ", "Enter an API key"))
      return
    }

    setSavingEdit(true)
    try {
      const changedCreds = cleanUrl !== editingProfile.url || cleanKey !== editingProfile.apiKey
      let nextProfile: ServerProfile = {
        ...editingProfile,
        name: cleanName,
        url: cleanUrl,
        apiKey: cleanKey,
        ...(changedCreds ? { username: undefined, role: undefined, isMasterAdmin: undefined } : {}),
      }

      if (connectAfter) {
        const client = new EngineApiClient(cleanUrl, cleanKey)
        const auth = await client.get<AuthMeResponse>("/api/auth/me")
        nextProfile = {
          ...nextProfile,
          username: auth.user.username,
          role: auth.user.role,
          isMasterAdmin: auth.user.isMasterAdmin,
        }
        await onUpdateProfile(nextProfile)
        setEditingProfile(null)
        toast.success(L("Настройки сервера сохранены", "Server settings saved"))
        onConnected(nextProfile, auth)
        return
      }

      // Best-effort probe identity when credentials changed so user badge stays accurate
      if (changedCreds) {
        try {
          const client = new EngineApiClient(cleanUrl, cleanKey)
          const auth = await client.get<AuthMeResponse>("/api/auth/me")
          nextProfile = {
            ...nextProfile,
            username: auth.user.username,
            role: auth.user.role,
            isMasterAdmin: auth.user.isMasterAdmin,
          }
        } catch {
          // keep saved even if offline right now
        }
      }

      await onUpdateProfile(nextProfile)
      setEditingProfile(null)
      toast.success(L("Настройки сервера обновлены", "Server settings updated"))
    } catch (err) {
      toast.error(err, L("Ошибка сохранения настроек", "Failed to save settings"))
    } finally {
      setSavingEdit(false)
    }
  }

  async function handlePickBuildDir() {
    if (!window.lessgravityDesktop) return
    const picked = await window.lessgravityDesktop.pickFolder(
      localBuildDir || undefined,
      L("Выберите папку с Dockerfile (lessgravity-engine)", "Select folder containing Dockerfile (lessgravity-engine)")
    )
    if (picked) setLocalBuildDir(picked)
  }

  async function handlePickTarFile() {
    if (!window.lessgravityDesktop) return
    const picked = await window.lessgravityDesktop.pickFile({
      title: L("Выберите .tar архив Docker-образа", "Select a Docker image .tar archive"),
      defaultPath: localImageTar || undefined,
      filters: [{ name: "Docker Image Archive", extensions: ["tar", "gz", "tgz"] }],
    })
    if (picked) setLocalImageTar(picked)
  }

  async function handleDeployLocalDocker() {
    if (!window.lessgravityDesktop) return
    setDeploying(true)
    setDeployLogs(
      L(
        "Проверка Docker и развёртывание контейнера lessgravity-engine...",
        "Checking Docker and deploying the lessgravity-engine container..."
      )
    )
    const tid = toast.loading(
      L("Развёртывание локального Docker-контейнера...", "Deploying local Docker container...")
    )
    try {
      const res = await window.lessgravityDesktop.dockerDeploy({
        image: dockerImage,
        port: dockerPort,
        exposeLan: dockerExposeLan,
        preferLocalBuild: useLocalSource,
        localSourceMode: useLocalSource ? localSourceMode : undefined,
        localBuildDir: useLocalSource && localSourceMode === "folder" ? localBuildDir : undefined,
        localImage: useLocalSource && localSourceMode === "image" ? selectedLocalImage : undefined,
        localImageTar: useLocalSource && localSourceMode === "tar" ? localImageTar : undefined,
      })
      setDeployLogs(res.logs || "")
      if (!res.ok) {
        toast.error(res.error || L("Ошибка развёртывания Docker", "Docker deployment failed"), { id: tid })
        return
      }
      toast.success(L("Контейнер запущен, подключаемся...", "Container started, connecting..."), { id: tid })
      await connectToEngine(res.url, res.adminApiKey, "Local Docker Engine", true)
    } catch (err) {
      toast.error(err, { id: tid })
    } finally {
      setDeploying(false)
    }
  }

  async function handleConnectExistingLocalDocker() {
    if (!window.lessgravityDesktop) return
    try {
      const creds = await window.lessgravityDesktop.dockerLocalCredentials()
      if (!creds) {
        toast.warning(
          L(
            "Учётные данные локального Docker ещё не созданы. Нажмите «Развернуть».",
            "Local Docker credentials have not been created yet. Click Deploy."
          )
        )
        return
      }
      await connectToEngine(creds.url, creds.adminApiKey, "Local Docker Engine", true)
    } catch (err) {
      toast.error(err, L("Не удалось подключиться к локальному Docker", "Failed to connect to local Docker"))
    }
  }

  const editModal = editingProfile && (
    <div
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={() => setEditingProfile(null)}
    >
      <div
        className="w-full max-w-md rounded-2xl border border-white/[0.12] bg-[#12131e] shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-4 border-b border-white/[0.08] flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <Server className="w-4 h-4 text-violet-400 shrink-0" />
            <h2 className="text-sm font-semibold text-white truncate">
              {L("Настройки сервера", "Server Settings")}
            </h2>
          </div>
          <button
            type="button"
            onClick={() => setEditingProfile(null)}
            className="text-zinc-400 hover:text-white cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-3.5 text-xs">
          <label className="block space-y-1">
            <span className="text-[11px] text-zinc-400">{L("Название профиля", "Profile name")}</span>
            <input
              autoFocus
              value={editName}
              onChange={(e) => setEditName(e.target.value)}
              placeholder="My Lessgravity Engine"
              className="w-full rounded-xl bg-[#090a10] border border-white/[0.1] px-3 py-2 text-xs text-zinc-100 focus:outline-none focus:border-violet-500/60"
            />
          </label>

          <label className="block space-y-1">
            <span className="text-[11px] text-zinc-400">{L("URL движка", "Engine URL")}</span>
            <input
              value={editUrl}
              onChange={(e) => setEditUrl(e.target.value)}
              placeholder="http://127.0.0.1:8787"
              className="w-full rounded-xl bg-[#090a10] border border-white/[0.1] px-3 py-2 text-xs font-mono text-zinc-100 focus:outline-none focus:border-violet-500/60"
            />
          </label>

          <label className="block space-y-1">
            <span className="text-[11px] text-zinc-400">
              {L("API ключ / токен доступа", "API key / access token")}
            </span>
            <div className="relative">
              <input
                type={editShowKey ? "text" : "password"}
                value={editApiKey}
                onChange={(e) => setEditApiKey(e.target.value)}
                placeholder={L("lg_admin_... или lg_usr_...", "lg_admin_... or lg_usr_...")}
                className="w-full rounded-xl bg-[#090a10] border border-white/[0.1] pl-3 pr-9 py-2 text-xs font-mono text-zinc-100 focus:outline-none focus:border-violet-500/60"
              />
              <button
                type="button"
                onClick={() => setEditShowKey((v) => !v)}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-zinc-500 hover:text-zinc-200 cursor-pointer"
                tabIndex={-1}
              >
                {editShowKey ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
              </button>
            </div>
          </label>
        </div>

        <div className="px-5 py-3.5 border-t border-white/[0.08] bg-[#0d0e17] flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={() => setEditingProfile(null)}
            className="px-3 py-2 rounded-xl bg-white/[0.05] hover:bg-white/[0.1] text-xs text-zinc-300 cursor-pointer"
          >
            {L("Отмена", "Cancel")}
          </button>
          <button
            type="button"
            disabled={savingEdit}
            onClick={() => handleSaveEditedProfile(false)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white/[0.08] hover:bg-white/[0.14] text-xs font-medium text-white cursor-pointer"
          >
            {L("Сохранить", "Save")}
          </button>
          <button
            type="button"
            disabled={savingEdit}
            onClick={() => handleSaveEditedProfile(true)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-gradient-to-r from-violet-600 to-indigo-600 hover:from-violet-500 hover:to-indigo-500 disabled:opacity-45 text-xs font-semibold text-white cursor-pointer"
          >
            {savingEdit && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
            {L("Сохранить и войти", "Save & Connect")}
          </button>
        </div>
      </div>
    </div>
  )

  if (checkingSameOrigin) {
    return (
      <BootSplash
        variant="fullscreen"
        title="Lessgravity"
        subtitle={L("Проверка подключения к серверу...", "Checking server connection...")}
      />
    )
  }

  // Hosted Same-Origin Web Mode: clean minimal token-only login!
  if (hostedEngine && !showOtherServer) {
    const sameOriginProfiles = profiles.filter(
      (p) => p.url.replace(/\/+$/, "") === hostedEngine.origin.replace(/\/+$/, "")
    )
    return (
      <div className="lg-h-screen w-full bg-[#09090d] text-zinc-100 flex items-center justify-center p-4 lg-safe-top lg-safe-bottom relative overflow-y-auto">
        <div className="pointer-events-none fixed inset-0 overflow-hidden">
          <div className="absolute -top-40 left-1/3 w-[520px] h-[520px] rounded-full bg-violet-600/12 blur-[140px]" />
          <div className="absolute -bottom-40 right-1/3 w-[480px] h-[480px] rounded-full bg-cyan-500/10 blur-[140px]" />
        </div>

        <div className="relative w-full max-w-sm rounded-2xl border border-white/[0.09] bg-[#11121b]/95 p-6 shadow-2xl space-y-5">
          <div className="flex flex-col items-center text-center space-y-2">
            <LessgravityLogo size={40} />
            <div>
              <h1 className="text-lg font-bold text-white tracking-tight">
                {hostedEngine.serverName}
              </h1>
              <div className="text-[11px] font-mono text-zinc-500 mt-0.5">
                {hostedEngine.host}
              </div>
            </div>
          </div>

          <div className="space-y-3">
            <label className="block space-y-1.5">
              <span className="text-xs font-medium text-zinc-400 flex items-center gap-1.5">
                <KeyRound className="w-3.5 h-3.5 text-violet-400" />
                {L("Токен доступа", "Access token")}
              </span>
              <div className="relative">
                <input
                  autoFocus
                  type={showKey ? "text" : "password"}
                  value={apiKey}
                  onChange={(e) => setApiKey(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && apiKey.trim()) {
                      connectToEngine(
                        hostedEngine.origin,
                        apiKey,
                        hostedEngine.serverName,
                        hostedEngine.isLocalDeploy
                      )
                    }
                  }}
                  placeholder={L("Введите API-ключ...", "Enter API key...")}
                  className="w-full rounded-xl bg-[#0b0c12] border border-white/[0.1] pl-3.5 pr-9 py-2.5 text-sm font-mono text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-violet-500/60"
                />
                <button
                  type="button"
                  onClick={() => setShowKey((v) => !v)}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-zinc-500 hover:text-zinc-200 cursor-pointer"
                  tabIndex={-1}
                >
                  {showKey ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </label>

            <button
              type="button"
              disabled={connecting || !apiKey.trim()}
              onClick={() =>
                connectToEngine(
                  hostedEngine.origin,
                  apiKey,
                  hostedEngine.serverName,
                  hostedEngine.isLocalDeploy
                )
              }
              className="w-full flex items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-violet-600 to-indigo-600 hover:from-violet-500 hover:to-indigo-500 disabled:opacity-40 py-2.5 text-sm font-semibold text-white transition cursor-pointer"
            >
              {connecting ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <ShieldCheck className="w-4 h-4" />
              )}
              {L("Войти", "Sign In")}
            </button>
          </div>

          {sameOriginProfiles.length > 0 && (
            <div className="pt-3 border-t border-white/[0.06] space-y-1.5">
              <div className="text-[10px] uppercase tracking-wider text-zinc-500 px-0.5">
                {L("Сохранённые ключи", "Saved Keys")}
              </div>
              {sameOriginProfiles.map((p) => (
                <div
                  key={p.id}
                  role="button"
                  tabIndex={0}
                  onClick={() => connectToEngine(p.url, p.apiKey, p.name, p.isLocalDocker, p.id)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault()
                      connectToEngine(p.url, p.apiKey, p.name, p.isLocalDocker, p.id)
                    }
                  }}
                  className="lg-spotlight-card group flex items-center justify-between gap-2 rounded-xl bg-[#12131d] border border-white/[0.08] px-3 py-2 cursor-pointer"
                >
                  <div className="flex-1 min-w-0 text-left">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <User className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
                      <span className="text-xs font-medium text-zinc-100 truncate">
                        {p.username ? `@${p.username}` : p.name || L("Сохранённый ключ", "Saved key")}
                      </span>
                      {renderRoleBadge(p)}
                    </div>
                    <div className="text-[10px] font-mono text-zinc-500 truncate mt-0.5 pl-5">
                      {maskApiKey(p.apiKey)}
                    </div>
                  </div>
                  <div className="flex items-center gap-0.5 shrink-0">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation()
                        openEditProfileModal(p)
                      }}
                      className="p-1 rounded-lg text-zinc-500 hover:text-zinc-100 hover:bg-white/[0.08] transition cursor-pointer"
                      title={L("Изменить", "Edit")}
                    >
                      <Pencil className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation()
                        onDeleteProfile(p.id)
                      }}
                      className="p-1 rounded-lg text-zinc-500 hover:text-rose-400 hover:bg-rose-500/10 transition cursor-pointer"
                      title={L("Забыть ключ", "Forget key")}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}

          <div className="text-center pt-1">
            <button
              type="button"
              onClick={() => setShowOtherServer(true)}
              className="text-[11px] text-zinc-500 hover:text-zinc-300 transition cursor-pointer"
            >
              {L("Подключиться к другому серверу", "Connect to another server")}
            </button>
          </div>
        </div>

        {editModal}
      </div>
    )
  }

  return (
    <div className="lg-h-screen w-full overflow-y-auto bg-[#09090d] text-zinc-100 relative lg-safe-top lg-safe-bottom">
      {/* Ambient radial glow */}
      <div className="pointer-events-none fixed inset-0 overflow-hidden">
        <div className="absolute -top-40 left-1/4 w-[620px] h-[620px] rounded-full bg-violet-600/12 blur-[140px]" />
        <div className="absolute -bottom-40 right-1/4 w-[560px] h-[560px] rounded-full bg-cyan-500/10 blur-[140px]" />
      </div>

      <div className="relative max-w-5xl mx-auto px-4 py-6 sm:px-6 sm:py-12">
        {/* Hero */}
        <div className="flex flex-col items-center text-center mb-10">
          {hostedEngine && showOtherServer && (
            <button
              type="button"
              onClick={() => setShowOtherServer(false)}
              className="mb-4 px-3 py-1 rounded-xl bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.08] text-xs text-zinc-300 cursor-pointer"
            >
              {L(`← Вернуться к входу на ${hostedEngine.host}`, `← Back to ${hostedEngine.host} sign-in`)}
            </button>
          )}
          <div className="flex items-center gap-3 mb-2">
            <LessgravityLogo size={42} />
            <span className="text-3xl font-bold tracking-tight bg-gradient-to-r from-white via-violet-200 to-cyan-200 bg-clip-text text-transparent">
              Lessgravity
            </span>
          </div>
        </div>

        {/* Saved Server Profiles */}
        {profiles.length > 0 && (
          <div className="mb-8">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-zinc-400 mb-3">
              {L("Сохранённые серверы", "Saved Servers")}
            </h2>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              {profiles.map((p) => (
                <div
                  key={p.id}
                  role="button"
                  tabIndex={0}
                  onClick={() => connectToEngine(p.url, p.apiKey, p.name, p.isLocalDocker, p.id)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault()
                      connectToEngine(p.url, p.apiKey, p.name, p.isLocalDocker, p.id)
                    }
                  }}
                  className="lg-spotlight-card group flex items-start justify-between gap-2 rounded-2xl border border-white/[0.08] bg-[#12131d] px-4 py-3 cursor-pointer"
                >
                  <div className="text-left flex-1 min-w-0">
                    <div className="flex items-center gap-2">
                      <Server className="w-4 h-4 text-zinc-300 shrink-0" />
                      <span className="text-sm font-medium text-zinc-100 truncate">{p.name}</span>
                    </div>
                    <div className="text-[11px] font-mono text-zinc-400 truncate mt-0.5">{p.url}</div>
                    <div className="flex items-center gap-1.5 mt-1.5 flex-nowrap overflow-hidden">
                      {p.username ? (
                        <span className="inline-flex items-center gap-1 text-[10px] font-mono text-zinc-300 bg-white/[0.05] px-1.5 py-0.5 rounded min-w-0 truncate">
                          <User className="w-2.5 h-2.5 text-zinc-400 shrink-0" />
                          <span className="truncate">@{p.username}</span>
                        </span>
                      ) : (
                        <span className="text-[10px] font-mono text-zinc-500 truncate min-w-0">
                          {maskApiKey(p.apiKey)}
                        </span>
                      )}
                      {renderRoleBadge(p)}
                      {p.isLocalDocker && (
                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 whitespace-nowrap shrink-0">
                          Local Docker
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="flex items-center gap-0.5 shrink-0">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation()
                        openEditProfileModal(p)
                      }}
                      className="p-1.5 rounded-lg text-zinc-500 hover:text-zinc-100 hover:bg-white/[0.08] transition cursor-pointer"
                      title={L("Изменить настройки сервера", "Edit server settings")}
                    >
                      <Pencil className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation()
                        onDeleteProfile(p.id)
                      }}
                      className="p-1.5 rounded-lg text-zinc-500 hover:text-rose-400 hover:bg-rose-500/10 transition cursor-pointer"
                      title={L("Удалить профиль", "Delete profile")}
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        <div className={isElectron ? "grid grid-cols-1 lg:grid-cols-2 gap-6" : "max-w-xl mx-auto"}>
          {/* Card 1: Manual / Remote Server Connect */}
          <div className="rounded-2xl border border-white/[0.08] bg-[#11121b]/90 p-4 sm:p-6 shadow-xl">
            <div className="flex items-center gap-3 mb-4">
              <div className="w-10 h-10 rounded-xl bg-violet-500/15 border border-violet-500/30 flex items-center justify-center">
                <Globe className="w-5 h-5 text-violet-300" />
              </div>
              <div>
                <h2 className="text-base font-semibold text-white">
                  {L("Подключиться к серверу", "Connect to Server")}
                </h2>
              </div>
            </div>

            <div className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-zinc-400 mb-1.5">
                  {L("Название профиля", "Profile name")}
                </label>
                <input
                  value={profileName}
                  onChange={(e) => setProfileName(e.target.value)}
                  className="w-full rounded-xl bg-[#0b0c12] border border-white/[0.09] px-3.5 py-2.5 text-sm text-zinc-100 focus:outline-none focus:border-violet-500/60"
                  placeholder="Production VPS"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-zinc-400 mb-1.5">
                  {L("URL движка (lessgravity-engine)", "Engine URL (lessgravity-engine)")}
                </label>
                <input
                  value={url}
                  onChange={(e) => setUrl(e.target.value)}
                  className="w-full rounded-xl bg-[#0b0c12] border border-white/[0.09] px-3.5 py-2.5 text-sm font-mono text-zinc-100 focus:outline-none focus:border-violet-500/60"
                  placeholder={L("https://your-server.example или http://127.0.0.1:8787", "https://your-server.example or http://127.0.0.1:8787")}
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-zinc-400 mb-1.5 flex items-center gap-1.5">
                  <KeyRound className="w-3.5 h-3.5 text-violet-400" />
                  {L("API ключ доступа", "API access key")}
                </label>
                <div className="relative">
                  <input
                    type={showKey ? "text" : "password"}
                    value={apiKey}
                    onChange={(e) => setApiKey(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && url && apiKey) {
                        connectToEngine(url, apiKey, profileName, false)
                      }
                    }}
                    className="w-full rounded-xl bg-[#0b0c12] border border-white/[0.09] pl-3.5 pr-9 py-2.5 text-sm font-mono text-zinc-100 focus:outline-none focus:border-violet-500/60"
                    placeholder="lg_..."
                  />
                  <button
                    type="button"
                    onClick={() => setShowKey((v) => !v)}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-zinc-500 hover:text-zinc-200 cursor-pointer"
                    tabIndex={-1}
                  >
                    {showKey ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              {isElectron && (
                <label className="flex items-start gap-2.5 rounded-xl bg-[#0b0c12] border border-white/[0.08] px-3 py-2.5 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={connectWithPcBridge}
                    onChange={(e) => setConnectWithPcBridge(e.target.checked)}
                    className="mt-0.5 accent-violet-500"
                  />
                  <div className="min-w-0 leading-snug">
                    <div className="text-xs font-medium text-zinc-200">
                      {L("Подключить этот ПК к агенту (PC Bridge)", "Connect this PC to the agent (PC Bridge)")}
                    </div>
                    <div className="text-[10.5px] text-zinc-500 mt-0.5">
                      {L(
                        "Позволит агенту видеть этот компьютер и обращаться к его файлам/терминалу. Можно подключать несколько ПК одновременно.",
                        "Allows the agent to see this computer and access its files/terminal. Multiple PCs can be connected at once."
                      )}
                    </div>
                  </div>
                </label>
              )}

              <button
                type="button"
                disabled={connecting || !url.trim() || !apiKey.trim()}
                onClick={() => connectToEngine(url, apiKey, profileName, false, undefined, connectWithPcBridge)}
                className="w-full flex items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-violet-600 to-indigo-600 hover:from-violet-500 hover:to-indigo-500 disabled:opacity-40 py-2.5 text-sm font-semibold text-white transition cursor-pointer"
              >
                {connecting ? <Loader2 className="w-4 h-4 animate-spin" /> : <ShieldCheck className="w-4 h-4" />}
                {L("Подключиться к Lessgravity Engine", "Connect to Lessgravity Engine")}
              </button>
            </div>
          </div>

          {/* Card 2: 1-Click Local Docker Engine Deploy (Desktop App only) */}
          {isElectron && (
          <div className="rounded-2xl border border-white/[0.08] bg-[#11121b]/90 p-4 sm:p-6 shadow-xl flex flex-col justify-between">
            <div>
              <div className="flex items-center gap-3 mb-4">
                <div className="w-10 h-10 rounded-xl bg-cyan-500/15 border border-cyan-500/30 flex items-center justify-center">
                  <Container className="w-5 h-5 text-cyan-300" />
                </div>
                <div>
                  <h2 className="text-base font-semibold text-white">
                    {L("Запустить локально в Docker", "Run Locally in Docker")}
                  </h2>
                </div>
              </div>

              <div className="space-y-3.5">
                  <div className="rounded-xl bg-[#0b0c12] border border-white/[0.07] p-3 text-xs space-y-1.5">
                    <div className="flex justify-between">
                      <span className="text-zinc-400">Docker CLI</span>
                      <span className={dockerStatus?.installed ? "text-emerald-300 font-medium" : "text-rose-300"}>
                        {dockerStatus?.installed ? dockerStatus.version : L("Не найден", "Not found")}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-zinc-400">Docker Daemon</span>
                      <span className={dockerStatus?.daemonRunning ? "text-emerald-300 font-medium" : "text-amber-300"}>
                        {dockerStatus?.daemonRunning ? L("Запущен", "Running") : L("Остановлен", "Stopped")}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-zinc-400">{L("Контейнер", "Container")}</span>
                      <span className="font-mono text-zinc-200">{dockerStatus?.containerStatus || "not_created"}</span>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    <div className={`sm:col-span-2 ${useLocalSource && localSourceMode !== "folder" ? "opacity-45" : ""}`}>
                      <label className="block text-[11px] text-zinc-400 mb-1">
                        {useLocalSource && localSourceMode === "folder"
                          ? L("Тег собираемого образа", "Build image tag")
                          : L("Образ сервера", "Server image")}
                      </label>
                      <input
                        value={dockerImage}
                        disabled={useLocalSource && localSourceMode !== "folder"}
                        onChange={(e) => setDockerImage(e.target.value)}
                        className="w-full rounded-lg bg-[#0b0c12] border border-white/[0.09] px-2.5 py-2 text-xs font-mono text-zinc-200 disabled:cursor-not-allowed"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] text-zinc-400 mb-1">{L("Порт", "Port")}</label>
                      <input
                        type="number"
                        value={dockerPort}
                        onChange={(e) => setDockerPort(Number(e.target.value) || 8787)}
                        className="w-full rounded-lg bg-[#0b0c12] border border-white/[0.09] px-2.5 py-2 text-xs font-mono text-zinc-200"
                      />
                    </div>
                  </div>

                  <label className="flex items-center gap-2 text-xs text-zinc-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={dockerExposeLan}
                      onChange={(e) => setDockerExposeLan(e.target.checked)}
                      className="accent-zinc-200"
                    />
                    {L("Проброс порта API в локальную сеть (0.0.0.0)", "Expose API port to LAN (0.0.0.0)")}
                  </label>

                  <label className="flex items-center gap-2 text-xs text-zinc-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={useLocalSource}
                      onChange={(e) => setUseLocalSource(e.target.checked)}
                      className="accent-cyan-500"
                    />
                    {L("Свой образ, архив .tar или Dockerfile", "Custom image, .tar archive, or Dockerfile")}
                  </label>

                  {useLocalSource && (
                    <div className="rounded-xl border border-cyan-500/20 bg-[#0b0c14] p-3 space-y-2.5">
                      <div className="flex rounded-lg border border-white/[0.07] bg-[#090a10] p-0.5 text-[11px]">
                        {(
                          [
                            ["folder", L("Папка (Dockerfile)", "Folder (Dockerfile)"), FolderOpen],
                            ["image", L("Образ Docker", "Docker Image"), Layers],
                            ["tar", L("Файл .tar", ".tar File"), FileArchive],
                          ] as const
                        ).map(([modeId, lbl, Icon]) => (
                          <button
                            key={modeId}
                            type="button"
                            onClick={() => setLocalSourceMode(modeId)}
                            className={`flex-1 inline-flex items-center justify-center gap-1.5 px-2 py-1.5 rounded-md transition cursor-pointer ${
                              localSourceMode === modeId
                                ? "bg-cyan-500/20 text-cyan-200 font-medium"
                                : "text-zinc-400 hover:text-zinc-200"
                            }`}
                          >
                            <Icon className="w-3.5 h-3.5" />
                            {lbl}
                          </button>
                        ))}
                      </div>

                      {localSourceMode === "folder" && (
                        <div className="flex items-center gap-2">
                          <input
                            value={localBuildDir}
                            onChange={(e) => setLocalBuildDir(e.target.value)}
                            placeholder="/path/to/lessgravity-engine"
                            className="flex-1 min-w-0 rounded-lg bg-[#090a10] border border-white/[0.1] px-2.5 py-1.5 text-xs font-mono text-zinc-100 placeholder:text-zinc-600 focus:outline-none focus:border-cyan-500/50"
                          />
                          <button
                            type="button"
                            onClick={handlePickBuildDir}
                            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.1] text-xs text-zinc-200 whitespace-nowrap cursor-pointer"
                          >
                            <FolderOpen className="w-3.5 h-3.5 text-cyan-400" />
                            {L("Выбрать...", "Browse...")}
                          </button>
                        </div>
                      )}

                      {localSourceMode === "image" && (
                        <div className="space-y-2">
                          <div className="flex items-center gap-1.5">
                            <select
                              value={
                                localImages.some((i) => i.fullName === selectedLocalImage)
                                  ? selectedLocalImage
                                  : ""
                              }
                              onChange={(e) => {
                                if (e.target.value) setSelectedLocalImage(e.target.value)
                              }}
                              className="flex-1 min-w-0 rounded-lg bg-[#090a10] border border-white/[0.1] px-2.5 py-1.5 text-xs font-mono text-zinc-100 focus:outline-none focus:border-cyan-500/50"
                            >
                              <option value="">
                                {loadingImages
                                  ? L("Загрузка образов Docker...", "Loading Docker images...")
                                  : localImages.length === 0
                                    ? L("Локальные образы не найдены", "No local images found")
                                    : L("Выберите локальный образ...", "Select a local image...")}
                              </option>
                              {localImages.map((img) => (
                                <option key={img.fullName} value={img.fullName}>
                                  {img.fullName} ({img.size})
                                </option>
                              ))}
                            </select>
                            <button
                              type="button"
                              onClick={refreshLocalDockerImages}
                              disabled={loadingImages}
                              className="p-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.1] text-zinc-300 cursor-pointer"
                              title={L("Обновить список образов", "Refresh image list")}
                            >
                              <RefreshCw className={`w-3.5 h-3.5 ${loadingImages ? "animate-spin" : ""}`} />
                            </button>
                          </div>
                          <input
                            value={selectedLocalImage}
                            onChange={(e) => setSelectedLocalImage(e.target.value)}
                            placeholder={L("Или введите имя образа:tag вручную", "Or enter image:tag manually")}
                            className="w-full rounded-lg bg-[#090a10] border border-white/[0.1] px-2.5 py-1.5 text-xs font-mono text-zinc-200 placeholder:text-zinc-600 focus:outline-none focus:border-cyan-500/50"
                          />
                        </div>
                      )}

                      {localSourceMode === "tar" && (
                        <div className="flex items-center gap-2">
                          <input
                            value={localImageTar}
                            onChange={(e) => setLocalImageTar(e.target.value)}
                            placeholder="/path/to/lessgravity-engine.tar"
                            className="flex-1 min-w-0 rounded-lg bg-[#090a10] border border-white/[0.1] px-2.5 py-1.5 text-xs font-mono text-zinc-100 placeholder:text-zinc-600 focus:outline-none focus:border-cyan-500/50"
                          />
                          <button
                            type="button"
                            onClick={handlePickTarFile}
                            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.1] text-xs text-zinc-200 whitespace-nowrap cursor-pointer"
                          >
                            <FileArchive className="w-3.5 h-3.5 text-cyan-400" />
                            {L("Выбрать...", "Browse...")}
                          </button>
                        </div>
                      )}
                    </div>
                  )}

                  <div className="flex gap-2 pt-1">
                    <button
                      type="button"
                      disabled={deploying || !dockerStatus?.daemonRunning}
                      onClick={handleDeployLocalDocker}
                      className="flex-1 flex items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-cyan-600 to-blue-600 hover:from-cyan-500 hover:to-blue-500 disabled:opacity-40 py-2.5 text-sm font-semibold text-white transition cursor-pointer"
                    >
                      {deploying ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />}
                      {L("Развернуть и открыть админку", "Deploy & Open Console")}
                    </button>
                    {dockerStatus?.containerRunning && dockerStatus?.hasLocalAdminKey && (
                      <button
                        type="button"
                        onClick={handleConnectExistingLocalDocker}
                        className="px-3.5 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/30 text-emerald-300 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                      >
                        <Play className="w-3.5 h-3.5" /> {L("Войти", "Connect")}
                      </button>
                    )}
                  </div>

                  {deployLogs && (
                    <pre className="max-h-28 overflow-auto rounded-lg bg-black/50 border border-white/[0.06] p-2.5 text-[10px] font-mono text-zinc-300 whitespace-pre-wrap">
                      {deployLogs}
                    </pre>
                  )}
                </div>
            </div>
          </div>
          )}
        </div>
      </div>

      {editModal}
    </div>
  )
}
