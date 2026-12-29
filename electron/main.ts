import { app, BrowserWindow, dialog, ipcMain, Menu, nativeImage, Notification, powerMonitor, shell, Tray } from "electron"
import { createHash } from "node:crypto"
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs"
import os from "node:os"
import { basename, dirname, extname, isAbsolute, join, resolve } from "node:path"
import { DockerDeployManager, type LocalDeployOptions } from "./docker-manager"
import { detectLocalGitCredentials } from "./git-local-import"
import { etr, onElectronLangChange, setElectronLang } from "./i18n"
import { scanHostLocalApis, type ScanHostLocalApisOptions } from "./local-api-scanner"
import {
  cancelActiveOAuthHelper,
  runLocalOAuthHelper,
  type LocalOAuthFlowOptions,
} from "./oauth-helper"
import { PcBridgeClient } from "./pc-bridge-client"
import { DesktopPluginRuntime, type DesktopPluginAssetSpec } from "./plugin-runtime"
import {
  readExternalSessionsForImport,
  readPluginDirectoryFiles,
  scanAllInstalledAiApps,
  type ExternalAiAppId,
} from "./session-importer"
import { DesktopUpdater, type ClientUpdaterConfig } from "./updater"

interface SavedServerProfile {
  id: string
  name: string
  url: string
  apiKey: string
  isLocalDocker: boolean
  username?: string
  role?: "admin" | "user"
  isMasterAdmin?: boolean
}

app.setName("Lessgravity")

// Guarantee only a single desktop instance runs at once (prevents double-boot / duplicate windows)
const gotSingleInstanceLock = app.requestSingleInstanceLock()
if (!gotSingleInstanceLock) {
  app.quit()
}

let mainWindow: BrowserWindow | null = null
let tray: Tray | null = null
let isQuitting = false
let dockerManager: DockerDeployManager
let pcBridge: PcBridgeClient
let desktopUpdater: DesktopUpdater
let desktopPluginRuntime: DesktopPluginRuntime
let profilesPath: string

// Track the packaged `app.asar` inode/mtime/size at boot. If the bundle is ever replaced
// externally on disk while Electron is running, calling webContents.reload() would read
// stale ASAR offsets and render raw binary garbage — so we automatically perform a clean
// process relaunch instead!
const initialAsarFingerprint: { path: string; ino: number; size: number; mtimeMs: number } | null = (() => {
  if (!app.isPackaged) return null
  try {
    const asarPath = join(process.resourcesPath, "app.asar")
    if (!existsSync(asarPath)) return null
    const st = statSync(asarPath)
    return { path: asarPath, ino: st.ino, size: st.size, mtimeMs: st.mtimeMs }
  } catch {
    return null
  }
})()

function hasRunningAsarChangedOnDisk(): boolean {
  if (!initialAsarFingerprint) return false
  try {
    const st = statSync(initialAsarFingerprint.path)
    return (
      st.ino !== initialAsarFingerprint.ino ||
      st.size !== initialAsarFingerprint.size ||
      st.mtimeMs !== initialAsarFingerprint.mtimeMs
    )
  } catch {
    // Missing or moved app.asar -> definitely changed
    return true
  }
}

async function performSafeReloadOrRelaunch(opts?: { forceRelaunch?: boolean; ignoreCache?: boolean }): Promise<boolean> {
  const mustRelaunch =
    Boolean(opts?.forceRelaunch) ||
    hasRunningAsarChangedOnDisk() ||
    Boolean(desktopUpdater?.hasStagedUpdate())

  if (mustRelaunch && desktopUpdater) {
    isQuitting = true
    const relaunched = await desktopUpdater.relaunchApp(() => {
      tray?.destroy()
      tray = null
      pcBridge?.shutdown()
    })
    if (!relaunched) {
      isQuitting = false
      return false
    }
    return true
  }

  if (mainWindow && !mainWindow.isDestroyed()) {
    if (opts?.ignoreCache) mainWindow.webContents.reloadIgnoringCache()
    else mainWindow.webContents.reload()
    return true
  }
  return false
}

function showMainWindow(): void {
  if (mainWindow && !mainWindow.isDestroyed()) {
    if (mainWindow.isMinimized()) mainWindow.restore()
    mainWindow.show()
    mainWindow.focus()
    return
  }
  createWindow()
}

function buildTrayIcon(): Electron.NativeImage {
  const iconCandidate = join(__dirname, "../build/icon.png")
  if (existsSync(iconCandidate)) {
    const img = nativeImage.createFromPath(iconCandidate)
    if (!img.isEmpty()) {
      const size = process.platform === "darwin" ? 18 : process.platform === "win32" ? 16 : 22
      return img.resize({ width: size, height: size, quality: "best" })
    }
  }
  return nativeImage.createEmpty()
}

function updateTrayMenu(): void {
  if (!tray) return
  const st = pcBridge?.getState()
  const bridgeLabel = st
    ? st.connected
      ? etr(`PC Bridge: подключён (${st.hostname})`, `PC Bridge: connected (${st.hostname})`)
      : st.enabled
        ? etr("PC Bridge: ожидание подключения", "PC Bridge: waiting to connect")
        : etr("PC Bridge: выключен", "PC Bridge: off")
    : etr("PC Bridge: инициализация", "PC Bridge: initializing")
  tray.setToolTip(`Lessgravity — ${bridgeLabel}`)
  const menu = Menu.buildFromTemplate([
    { label: "Lessgravity", enabled: false },
    { label: bridgeLabel, enabled: false },
    { type: "separator" },
    {
      label: etr("Открыть окно", "Open window"),
      click: () => showMainWindow(),
    },
    ...(st
      ? [
          {
            label: "PC Bridge",
            type: "checkbox" as const,
            checked: st.enabled,
            click: () => {
              pcBridge?.setEnabled(!st.enabled)
              updateTrayMenu()
            },
          },
        ]
      : []),
    { type: "separator" },
    {
      label: etr("Закрыть", "Quit"),
      click: () => {
        isQuitting = true
        app.quit()
      },
    },
  ])
  tray.setContextMenu(menu)
}

function setupTray(): void {
  // Windows & Linux: keep Lessgravity alive in system tray (bottom-right on Windows) until user clicks "Закрыть".
  // macOS: stays natively alive in the Dock (and keeps PC Bridge online) until explicit Cmd+Q / Dock Quit.
  if (process.platform === "darwin" || tray) return
  tray = new Tray(buildTrayIcon())
  updateTrayMenu()
  tray.on("click", () => {
    if (mainWindow && !mainWindow.isDestroyed() && mainWindow.isVisible() && mainWindow.isFocused()) {
      mainWindow.hide()
    } else {
      showMainWindow()
    }
  })
  tray.on("double-click", () => showMainWindow())
}

function loadProfiles(): SavedServerProfile[] {
  if (!existsSync(profilesPath)) return []
  try {
    return JSON.parse(readFileSync(profilesPath, "utf8")) as SavedServerProfile[]
  } catch {
    return []
  }
}

function saveProfiles(profiles: SavedServerProfile[]): void {
  writeFileSync(profilesPath, JSON.stringify(profiles, null, 2), { mode: 0o600 })
}

function setupApplicationMenu(): void {
  const isMac = process.platform === "darwin"
  const template: Electron.MenuItemConstructorOptions[] = [
    ...(isMac
      ? [
          {
            label: "Lessgravity",
            submenu: [
              { role: "about" as const },
              { type: "separator" as const },
              { role: "hide" as const },
              { role: "hideOthers" as const },
              { role: "unhide" as const },
              { type: "separator" as const },
              { role: "quit" as const },
            ],
          },
        ]
      : []),
    {
      label: "Edit",
      submenu: [
        { role: "undo" },
        { role: "redo" },
        { type: "separator" },
        { role: "cut" },
        { role: "copy" },
        { role: "paste" },
        { role: "selectAll" },
      ],
    },
    {
      label: "View",
      submenu: [
        {
          label: "Reload",
          accelerator: "CmdOrCtrl+R",
          click: () => {
            void performSafeReloadOrRelaunch({ ignoreCache: false })
          },
        },
        {
          label: "Force Reload",
          accelerator: "Shift+CmdOrCtrl+R",
          click: () => {
            void performSafeReloadOrRelaunch({ ignoreCache: true })
          },
        },
        { role: "toggleDevTools" },
        { type: "separator" },
        { role: "resetZoom" },
        { role: "zoomIn" },
        { role: "zoomOut" },
        { type: "separator" },
        { role: "togglefullscreen" },
      ],
    },
    {
      label: "Window",
      submenu: [{ role: "minimize" }, { role: "zoom" }, { role: "close" }],
    },
  ]
  Menu.setApplicationMenu(Menu.buildFromTemplate(template))
}

function createWindow(): void {
  if (mainWindow && !mainWindow.isDestroyed()) {
    if (mainWindow.isMinimized()) mainWindow.restore()
    mainWindow.show()
    mainWindow.focus()
    return
  }
  const iconCandidate = join(__dirname, "../build/icon.png")
  mainWindow = new BrowserWindow({
    width: 1480,
    height: 920,
    minWidth: 1024,
    minHeight: 680,
    show: false,
    title: "Lessgravity",
    ...(existsSync(iconCandidate) ? { icon: iconCandidate } : {}),
    backgroundColor: "#09090d",
    titleBarStyle: process.platform === "darwin" ? "hiddenInset" : "default",
    ...(process.platform === "darwin" ? { trafficLightPosition: { x: 16, y: 14 } } : {}),
    webPreferences: {
      preload: join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
    },
  })

  mainWindow.once("ready-to-show", () => {
    mainWindow?.show()
    mainWindow?.focus()
  })

  const devUrl = process.env.ELECTRON_RENDERER_URL
  if (devUrl) {
    mainWindow.loadURL(devUrl)
  } else {
    mainWindow.loadFile(join(__dirname, "../dist/index.html"))
  }

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url)
    return { action: "deny" }
  })

  mainWindow.on("close", (event) => {
    if (isQuitting) return
    // Keep app + PC Bridge running in background until explicitly quit:
    // - macOS: hide window to Dock until Cmd+Q / Quit (exiting fullscreen cleanly first)
    // - Windows/Linux: hide window to system tray until Tray -> "Закрыть"
    event.preventDefault()
    if (process.platform === "darwin" && mainWindow?.isFullScreen()) {
      mainWindow.once("leave-full-screen", () => {
        if (!isQuitting && mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.hide()
        }
      })
      mainWindow.setFullScreen(false)
    } else {
      mainWindow?.hide()
    }
  })

  mainWindow.on("closed", () => {
    mainWindow = null
  })
}

app.on("second-instance", () => {
  if (mainWindow && !mainWindow.isDestroyed()) {
    if (mainWindow.isMinimized()) mainWindow.restore()
    mainWindow.show()
    mainWindow.focus()
  } else if (gotSingleInstanceLock && app.isReady()) {
    createWindow()
  }
})

if (gotSingleInstanceLock) app.whenReady().then(() => {
  setupApplicationMenu()
  const userData = app.getPath("userData")
  profilesPath = join(userData, "server-profiles.json")

  const siblingCandidates = [
    resolve(process.cwd(), "../lessgravity-engine"),
    resolve(app.getAppPath(), "../../../lessgravity-engine"),
  ]
  const siblingEngine = siblingCandidates.find((p) => existsSync(join(p, "Dockerfile")))
  dockerManager = new DockerDeployManager(userData, siblingEngine)
  dockerManager.onUpdateProgress((progress) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send("docker:update-progress", progress)
    }
  })

  pcBridge = new PcBridgeClient(userData, (state) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send("pc-bridge:state", state)
    }
    updateTrayMenu()
  })
  setupTray()
  powerMonitor.on("resume", () => {
    pcBridge?.handleSystemResume()
  })
  desktopUpdater = new DesktopUpdater(userData)
  desktopPluginRuntime = new DesktopPluginRuntime(userData)
  desktopUpdater.onProgress((progress) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send("updater:progress", progress)
    }
  })

  // Background auto-update check for users who enabled "Always auto-update"
  const initialAutoUpdTimer = setTimeout(() => {
    desktopUpdater.checkAndAutoInstallIfAlways().catch(() => {})
  }, 15_000)
  initialAutoUpdTimer.unref?.()
  const periodicAutoUpdTimer = setInterval(() => {
    desktopUpdater.checkAndAutoInstallIfAlways().catch(() => {})
  }, 30 * 60_000)
  periodicAutoUpdTimer.unref?.()

  ipcMain.handle("desktop:info", () => ({
    isElectron: true,
    platform: process.platform,
    arch: process.arch,
    appVersion: desktopUpdater.getClientVersion(),
    rawVersion: app.getVersion(),
    userDataDir: userData,
  }))

  ipcMain.handle("profiles:list", () => loadProfiles())
  ipcMain.handle("profiles:save", (_e, profiles: SavedServerProfile[]) => {
    saveProfiles(profiles)
    return true
  })

  ipcMain.handle("docker:status", () => dockerManager.getStatus())
  ipcMain.handle("docker:list-images", () => dockerManager.listLocalImages())
  ipcMain.handle("docker:local-credentials", () => dockerManager.getLocalCredentials())
  ipcMain.handle("docker:deploy", (_e, opts?: LocalDeployOptions) =>
    dockerManager.deployLocal(opts)
  )
  ipcMain.handle("docker:control", (_e, action: "start" | "stop" | "restart") =>
    dockerManager.controlContainer(action)
  )
  ipcMain.handle(
    "docker:set-network-exposure",
    (_e, opts: { exposeLan: boolean; port?: number }) => dockerManager.setNetworkExposure(opts)
  )
  ipcMain.handle("docker:logs", (_e, tail?: number) => dockerManager.getContainerLogs(tail))
  ipcMain.handle("docker:update-version", (_e, targetTag?: string) =>
    dockerManager.updateLocalDockerVersion(targetTag)
  )
  ipcMain.handle("docker:get-update-progress", () => dockerManager.getUpdateProgress())
  ipcMain.handle(
    "local-api:scan",
    (_e, opts?: number[] | ScanHostLocalApisOptions) => scanHostLocalApis(opts)
  )

  // PC AI App Session & Project Importer
  ipcMain.handle("importer:scan", () => scanAllInstalledAiApps())
  ipcMain.handle("git:detect-local", (_e, extraHosts?: string[]) =>
    detectLocalGitCredentials(Array.isArray(extraHosts) ? extraHosts : undefined)
  )
  ipcMain.handle(
    "importer:read-sessions",
    (
      _e,
      targets: Array<{
        externalKey: string
        sourceApp: ExternalAiAppId
        filePath: string
        projectRootPath?: string
        sourceWorkspaceDir?: string
        full?: boolean
      }>
    ) => readExternalSessionsForImport(targets, userData)
  )

  // Native OS Drag-and-Drop for Sandbox Files (drag out to Finder / Explorer / Telegram / any app!)
  const dragCacheRoot = join(os.tmpdir(), "lessgravity-drag")
  const preparedDragFiles = new Map<string, { localPath: string; preparedAt: number }>()
  const buildDragIcon = (): Electron.NativeImage => {
    const iconCandidate = join(__dirname, "../build/icon.png")
    if (existsSync(iconCandidate)) {
      const img = nativeImage.createFromPath(iconCandidate)
      if (!img.isEmpty()) return img.resize({ width: 32, height: 32 })
    }
    // Minimal 1x1 violet PNG fallback so Electron startDrag never rejects an empty icon
    return nativeImage.createFromDataURL(
      "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAYAAAAf8/9hAAAAIklEQVR42mP8z8Dwn4EIwDiqYeQ1gP///0xEKGYiAg0AAO4yCwE9P4kVAAAAAElFTkSuQmCC"
    )
  }

  ipcMain.handle(
    "sandbox:prepare-drag",
    async (
      _e,
      payload: { cacheKey: string; url: string; authToken: string; fileName: string }
    ): Promise<{ ok: boolean; localPath?: string }> => {
      try {
        const key = String(payload.cacheKey || "").trim()
        const fileName = basename(String(payload.fileName || "file")).replace(/[\\/:*?"<>|\0]/g, "_") || "file"
        if (!key || !payload.url) return { ok: false }

        const existing = preparedDragFiles.get(key)
        if (existing && Date.now() - existing.preparedAt < 15_000 && existsSync(existing.localPath)) {
          return { ok: true, localPath: existing.localPath }
        }

        const res = await fetch(payload.url, {
          headers: payload.authToken ? { Authorization: `Bearer ${payload.authToken}` } : {},
        })
        if (!res.ok) return { ok: false }
        const ab = await res.arrayBuffer()
        if (ab.byteLength > 25 * 1024 * 1024) return { ok: false }

        const hash = createHash("sha1").update(key).digest("hex").slice(0, 16)
        const dir = join(dragCacheRoot, hash)
        mkdirSync(dir, { recursive: true })
        const localPath = join(dir, fileName)
        writeFileSync(localPath, Buffer.from(ab))
        preparedDragFiles.set(key, { localPath, preparedAt: Date.now() })
        // Cap cached temp files to 24 most recent
        if (preparedDragFiles.size > 24) {
          const oldestKey = preparedDragFiles.keys().next().value
          if (oldestKey) {
            const old = preparedDragFiles.get(oldestKey)
            preparedDragFiles.delete(oldestKey)
            if (old) {
              try {
                rmSync(resolve(old.localPath, ".."), { recursive: true, force: true })
              } catch {
                // ignore
              }
            }
          }
        }
        return { ok: true, localPath }
      } catch {
        return { ok: false }
      }
    }
  )

  ipcMain.on("sandbox:start-drag", (event, payload: { cacheKey: string }) => {
    try {
      const entry = preparedDragFiles.get(String(payload?.cacheKey || ""))
      if (!entry || !existsSync(entry.localPath)) {
        event.returnValue = false
        return
      }
      const icon = buildDragIcon()
      event.sender.startDrag({
        file: entry.localPath,
        icon,
      })
      event.returnValue = true
    } catch {
      event.returnValue = false
    }
  })
  ipcMain.handle("plugins:read-folder", (_e, folderPath: string) => readPluginDirectoryFiles(folderPath))
  ipcMain.handle("plugins:desktop-assets-status", (_e, pluginId: string) =>
    desktopPluginRuntime.getAssetsStatus(pluginId)
  )
  ipcMain.handle(
    "plugins:desktop-install-assets",
    (_e, pluginId: string, assets: DesktopPluginAssetSpec[]) =>
      desktopPluginRuntime.installAssets(pluginId, assets)
  )
  ipcMain.handle("plugins:desktop-remove-assets", (_e, pluginId: string) =>
    desktopPluginRuntime.removeAssets(pluginId)
  )
  ipcMain.handle("plugins:desktop-open-assets-dir", (_e, pluginId: string) =>
    desktopPluginRuntime.openAssetsDir(pluginId)
  )

  // Desktop 2-digit Version Auto-Updater
  ipcMain.handle("updater:get-config", () => desktopUpdater.getConfig())
  ipcMain.handle("updater:set-config", (_e, patch: Partial<ClientUpdaterConfig>) => {
    const saved = desktopUpdater.saveConfig(patch)
    if (saved.clientAutoUpdatePolicy === "always") {
      desktopUpdater.checkAndAutoInstallIfAlways().catch(() => {})
    }
    return saved
  })
  ipcMain.handle("updater:download-client", (_e, targetVersion?: string) =>
    desktopUpdater.downloadAndOpenRelease(targetVersion)
  )
  ipcMain.handle("updater:get-progress", () => desktopUpdater.getProgress())
  ipcMain.handle("updater:cancel", () => desktopUpdater.cancelActiveDownload())
  ipcMain.handle("updater:relaunch", async () => {
    isQuitting = true
    const relaunched = await desktopUpdater.relaunchApp(() => {
      tray?.destroy()
      tray = null
      pcBridge?.shutdown()
    })
    if (!relaunched) {
      isQuitting = false
      return false
    }
    return true
  })
  ipcMain.handle("desktop:safe-reload", (_e, opts?: { forceRelaunch?: boolean; ignoreCache?: boolean }) =>
    performSafeReloadOrRelaunch(opts)
  )

  ipcMain.handle("pc-bridge:state", () => pcBridge.getState())
  ipcMain.handle(
    "pc-bridge:configure",
    (_e, cfg: { serverUrl: string | null; apiKey: string | null; enabled?: boolean }) => {
      pcBridge.configure(cfg.serverUrl, cfg.apiKey, { enabled: cfg.enabled })
      return pcBridge.getState()
    }
  )
  ipcMain.handle("pc-bridge:set-enabled", (_e, enabled: boolean) => pcBridge.setEnabled(enabled))

  ipcMain.handle("oauth:launch", (_e, options: LocalOAuthFlowOptions) =>
    runLocalOAuthHelper(options, () => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        if (mainWindow.isMinimized()) mainWindow.restore()
        mainWindow.show()
        mainWindow.focus()
      }
    })
  )
  ipcMain.handle("oauth:cancel", async () => {
    await cancelActiveOAuthHelper()
    return true
  })
  ipcMain.handle("app:set-language", (_e, lang: string) => {
    setElectronLang(lang === "en" ? "en" : "ru")
    return { ok: true }
  })
  ipcMain.handle(
    "app:show-notification",
    (_e, payload: { title: string; body?: string; tag?: string; silent?: boolean; navTarget?: unknown }) => {
      try {
        if (!Notification.isSupported()) return { ok: false }
        const n = new Notification({
          title: String(payload?.title || "Lessgravity").slice(0, 120),
          body: payload?.body ? String(payload.body).slice(0, 260) : undefined,
          silent: Boolean(payload?.silent),
        })
        n.on("click", () => {
          showMainWindow()
          if (mainWindow && !mainWindow.isDestroyed()) {
            mainWindow.webContents.send("app:notification-clicked", {
              tag: payload?.tag || null,
              navTarget: payload?.navTarget || null,
            })
          }
        })
        n.show()
        return { ok: true }
      } catch {
        return { ok: false }
      }
    }
  )
  onElectronLangChange(() => updateTrayMenu())
  ipcMain.handle("shell:open-external", (_e, url: string) => shell.openExternal(url))
  ipcMain.handle("shell:open-path", (_e, targetPath: string) => shell.openPath(targetPath))
  ipcMain.handle("shell:show-item-in-folder", (_e, targetPath: string) => {
    const clean = String(targetPath || "").trim()
    if (!clean || !existsSync(clean)) {
      return { ok: false, error: etr("Файл или папка не найдены на ПК", "File or folder not found on PC") }
    }
    shell.showItemInFolder(clean)
    return { ok: true, path: clean }
  })
  ipcMain.handle(
    "local:read-file",
    async (
      _e,
      payload: {
        rawPath: string
        sessionId?: string
        projectRootPath?: string
        localWorkingDir?: string
        tempDirPath?: string
        sandboxPath?: string
      }
    ): Promise<{
      ok: boolean
      resolvedPath?: string
      isDirectory?: boolean
      kind?: "text" | "markdown" | "image" | "pdf" | "audio" | "video" | "binary"
      content?: string
      base64?: string
      mimeType?: string
      size?: number
      error?: string
    }> => {
      try {
        let raw = String(payload?.rawPath || "").trim()
        if (!raw) return { ok: false, error: etr("Пустой путь к файлу", "Empty file path") }
        raw = raw
          .replace(/^(?:file|pc|sandbox):\/\//i, "")
          .replace(/#L\d+(?:-L?\d+)?$/i, "")
          .replace(/:(\d+)(?::\d+)?$/, "")
        try {
          raw = decodeURIComponent(raw)
        } catch {
          // keep original if not percent-encoded
        }
        if (process.platform === "win32" && /^\/[a-zA-Z]:\//.test(raw)) {
          raw = raw.slice(1)
        }
        if (raw.startsWith("~/") || raw === "~") {
          raw = join(os.homedir(), raw.slice(1))
        }
        const slashNorm = raw.replace(/\\/g, "/")
        const restoredAbs =
          process.platform !== "win32" &&
          !slashNorm.startsWith("/") &&
          /^(?:Users|home|Applications|Volumes|private|opt|var|tmp)\//.test(slashNorm)
            ? `/${slashNorm}`
            : raw
        const rel = slashNorm.replace(/^\/workspace\//, "").replace(/^\/+/, "")

        const candidates: string[] = []
        const addCand = (p: string | undefined) => {
          const clean = String(p || "").trim()
          if (clean && !candidates.includes(clean)) candidates.push(clean)
        }

        if (isAbsolute(restoredAbs)) {
          addCand(restoredAbs)
        }
        if (payload?.localWorkingDir && rel && !rel.startsWith("temp/")) {
          addCand(join(payload.localWorkingDir.trim(), rel))
        }
        if (payload?.projectRootPath && rel && !rel.startsWith("temp/")) {
          const pRoot = payload.projectRootPath.trim()
          addCand(join(pRoot, rel))
          const parentRoot = dirname(pRoot)
          if (parentRoot && parentRoot !== pRoot) {
            addCand(join(parentRoot, rel))
          }
        }
        if ((rel === "temp" || rel.startsWith("temp/")) && payload?.tempDirPath) {
          const sub = rel === "temp" ? "" : rel.slice(5)
          const base = payload.tempDirPath.trim()
          if (sub) {
            addCand(join(base, sub))
            addCand(join(resolve(base, ".."), sub))
          }
        }
        if (payload?.sandboxPath && rel && !rel.startsWith("temp/")) {
          const wsMatch = payload.sandboxPath.replace(/\\/g, "/").match(/\/workspaces\/(.+)$/)
          if (wsMatch?.[1]) {
            addCand(join(app.getPath("userData"), "lessgravity-engine", "workspaces", wsMatch[1], rel))
            addCand(join(app.getPath("userData"), "lessgravity-engine-local", "workspaces", wsMatch[1], rel))
          }
        }
        if (rel.startsWith("temp/") && payload?.sessionId) {
          const sub = rel.slice(5)
          addCand(join(app.getPath("userData"), "session-temp", payload.sessionId, sub))
        }

        let foundPath: string | null = null
        let foundStat: ReturnType<typeof statSync> | null = null
        let foundDirPath: string | null = null
        for (const cand of candidates) {
          try {
            if (existsSync(cand)) {
              const st = statSync(cand)
              if (st.isFile()) {
                foundPath = cand
                foundStat = st
                break
              }
              if (st.isDirectory() && !foundDirPath) {
                foundDirPath = cand
              }
            }
          } catch {
            // continue
          }
        }

        if (!foundPath && foundDirPath) {
          return { ok: true, resolvedPath: foundDirPath, isDirectory: true }
        }
        if (!foundPath || !foundStat) {
          return { ok: false, error: etr("Файл или папка не найдены на ПК", "File or folder not found on PC") }
        }

        const ext = extname(foundPath).toLowerCase()
        const MIME_BY_EXT: Record<string, string> = {
          ".png": "image/png",
          ".jpg": "image/jpeg",
          ".jpeg": "image/jpeg",
          ".gif": "image/gif",
          ".webp": "image/webp",
          ".svg": "image/svg+xml",
          ".ico": "image/x-icon",
          ".bmp": "image/bmp",
          ".avif": "image/avif",
          ".pdf": "application/pdf",
          ".mp3": "audio/mpeg",
          ".wav": "audio/wav",
          ".ogg": "audio/ogg",
          ".m4a": "audio/mp4",
          ".flac": "audio/flac",
          ".aac": "audio/aac",
          ".mp4": "video/mp4",
          ".webm": "video/webm",
          ".mov": "video/quicktime",
          ".m4v": "video/mp4",
        }
        const isImage = /\.(png|jpe?g|gif|webp|svg|ico|bmp|avif)$/i.test(ext)
        const isPdf = ext === ".pdf"
        const isAudio = /\.(mp3|wav|ogg|m4a|flac|aac)$/i.test(ext)
        const isVideo = /\.(mp4|webm|mov|m4v)$/i.test(ext)
        const isMarkdown = /\.(md|markdown|mdx)$/i.test(ext)
        const isKnownBinary =
          /\.(docx?|xlsx?|pptx?|odt|ods|odp|zip|tar|gz|tgz|bz2|xz|7z|rar|dmg|pkg|exe|dll|so|dylib|bin|wasm|sqlite|sqlite3|db|ttf|otf|woff2?|eot|psd|ai|fig|sketch|apk|ipa|deb|rpm|iso|parquet|arrow)$/i.test(
            ext
          )

        if (isImage || isPdf || isAudio || isVideo) {
          const kind = isImage ? "image" : isPdf ? "pdf" : isAudio ? "audio" : "video"
          if (foundStat.size > 30 * 1024 * 1024) {
            return { ok: true, resolvedPath: foundPath, kind: "binary", size: foundStat.size }
          }
          const buf = readFileSync(foundPath)
          return {
            ok: true,
            resolvedPath: foundPath,
            kind,
            mimeType: MIME_BY_EXT[ext] || "application/octet-stream",
            base64: buf.toString("base64"),
            size: buf.byteLength,
          }
        }

        if (isKnownBinary || foundStat.size > 5 * 1024 * 1024) {
          return { ok: true, resolvedPath: foundPath, kind: "binary", size: foundStat.size }
        }

        const buf = readFileSync(foundPath)
        const sample = buf.subarray(0, Math.min(4096, buf.length))
        if (sample.includes(0)) {
          return { ok: true, resolvedPath: foundPath, kind: "binary", size: buf.byteLength }
        }
        return {
          ok: true,
          resolvedPath: foundPath,
          kind: isMarkdown ? "markdown" : "text",
          content: buf.toString("utf8"),
          size: buf.byteLength,
        }
      } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : String(err) }
      }
    }
  )
  ipcMain.handle(
    "sandbox:reveal-in-folder",
    async (
      _e,
      payload: {
        sessionId: string
        relPath: string
        isDir?: boolean
        pcPath?: string
        tempDirPath?: string
        projectRootPath?: string
        sandboxPath?: string
        rawUrl?: string
        authToken?: string
      }
    ): Promise<{ ok: boolean; path?: string; error?: string }> => {
      try {
        const rel = String(payload?.relPath || "").replace(/\\/g, "/").replace(/^\/+/, "")
        const candidates: string[] = []
        if (payload?.pcPath && payload.pcPath.trim()) {
          candidates.push(payload.pcPath.trim())
        }
        if ((rel === "temp" || rel.startsWith("temp/")) && payload?.tempDirPath) {
          const sub = rel === "temp" ? "" : rel.slice(5)
          const base = payload.tempDirPath.trim()
          if (sub) {
            candidates.push(join(base, sub))
            // Handle both `<scope>/...` and `<scope>/<sessionId>/...` layouts
            const parent = resolve(base, "..")
            candidates.push(join(parent, sub))
          } else {
            candidates.push(base)
          }
        }
        if (payload?.projectRootPath && rel && rel !== "temp" && !rel.startsWith("temp/")) {
          candidates.push(join(payload.projectRootPath.trim(), rel))
        }
        // Check local Docker engine bind-mount workspaces (<userData>/lessgravity-engine/workspaces/...)
        if (payload?.sandboxPath && rel && rel !== "temp" && !rel.startsWith("temp/")) {
          const wsMatch = payload.sandboxPath.replace(/\\/g, "/").match(/\/workspaces\/(.+)$/)
          if (wsMatch?.[1]) {
            candidates.push(join(app.getPath("userData"), "lessgravity-engine", "workspaces", wsMatch[1], rel))
            candidates.push(join(app.getPath("userData"), "lessgravity-engine-local", "workspaces", wsMatch[1], rel))
          }
        }
        if (rel === "temp" || rel.startsWith("temp/")) {
          const sub = rel === "temp" ? "" : rel.slice(5)
          const sessionTempRoot = join(app.getPath("userData"), "session-temp")
          if (payload?.sessionId) {
            candidates.push(sub ? join(sessionTempRoot, payload.sessionId, sub) : join(sessionTempRoot, payload.sessionId))
          }
        }

        for (const c of candidates) {
          if (c && existsSync(c)) {
            if (payload?.isDir && rel === "temp") {
              await shell.openPath(c)
            } else {
              shell.showItemInFolder(c)
            }
            return { ok: true, path: c }
          }
        }

        // Fallback for remote server-only files: download into local cache & reveal in Finder/Explorer
        if (!payload?.isDir && payload?.rawUrl) {
          const res = await fetch(payload.rawUrl, {
            headers: payload.authToken ? { Authorization: `Bearer ${payload.authToken}` } : {},
          })
          if (res.ok) {
            const ab = await res.arrayBuffer()
            if (ab.byteLength <= 30 * 1024 * 1024) {
              const safeSid = String(payload.sessionId || "session").replace(/[^a-zA-Z0-9_-]/g, "_")
              const safeRelParts = rel
                .split("/")
                .filter((p) => p && p !== "." && p !== "..")
                .map((p) => p.replace(/[\\/:*?"<>|\0]/g, "_"))
              const localDir = join(
                app.getPath("userData"),
                "revealed-files",
                safeSid,
                ...safeRelParts.slice(0, -1)
              )
              mkdirSync(localDir, { recursive: true })
              const localFile = join(localDir, safeRelParts[safeRelParts.length - 1] || "file")
              writeFileSync(localFile, Buffer.from(ab))
              shell.showItemInFolder(localFile)
              return { ok: true, path: localFile }
            }
          }
        }
        return { ok: false, error: etr("Не удалось найти локальный путь к файлу", "Could not locate file on disk") }
      } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : String(err) }
      }
    }
  )
  ipcMain.handle("dialog:pick-folder", async (_e, defaultPath?: string, title?: string) => {
    const opts: Electron.OpenDialogOptions = {
      title: title || etr("Выберите папку", "Select folder"),
      properties: ["openDirectory", "createDirectory"],
      ...(defaultPath && existsSync(defaultPath) ? { defaultPath } : {}),
    }
    const res = mainWindow
      ? await dialog.showOpenDialog(mainWindow, opts)
      : await dialog.showOpenDialog(opts)
    if (res.canceled || res.filePaths.length === 0) return null
    return res.filePaths[0]
  })
  ipcMain.handle(
    "dialog:pick-file",
    async (
      _e,
      options?: {
        title?: string
        defaultPath?: string
        filters?: Array<{ name: string; extensions: string[] }>
      }
    ) => {
      const opts: Electron.OpenDialogOptions = {
        title: options?.title || etr("Выберите файл", "Select file"),
        properties: ["openFile"],
        ...(options?.filters?.length ? { filters: options.filters } : {}),
        ...(options?.defaultPath && existsSync(options.defaultPath)
          ? { defaultPath: options.defaultPath }
          : {}),
      }
      const res = mainWindow
        ? await dialog.showOpenDialog(mainWindow, opts)
        : await dialog.showOpenDialog(opts)
      if (res.canceled || res.filePaths.length === 0) return null
      return res.filePaths[0]
    }
  )

  createWindow()

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow()
    } else {
      mainWindow?.show()
      mainWindow?.focus()
    }
  })
})

app.on("before-quit", () => {
  isQuitting = true
  tray?.destroy()
  tray = null
  void cancelActiveOAuthHelper()
  pcBridge?.shutdown()
  desktopUpdater?.applyStagedUpdateSilentlyOnQuit()
})

app.on("window-all-closed", () => {
  // Stay running in background (Dock on macOS, System Tray on Windows/Linux) until explicit Quit / "Закрыть"
  if (isQuitting) {
    app.quit()
  }
})
