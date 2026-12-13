import { app, BrowserWindow, dialog, ipcMain, Menu, nativeImage, shell } from "electron"
import { createHash } from "node:crypto"
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import os from "node:os"
import { basename, join, resolve } from "node:path"
import { DockerDeployManager, type LocalDeployOptions } from "./docker-manager"
import { scanHostLocalApis, type ScanHostLocalApisOptions } from "./local-api-scanner"
import {
  cancelActiveOAuthHelper,
  clearOAuthCookies,
  closeInAppAuthWindow,
  openInAppAuthWindow,
  runLocalOAuthHelper,
  type InAppAuthWindowOptions,
  type LocalOAuthFlowOptions,
} from "./oauth-helper"
import { PcBridgeClient } from "./pc-bridge-client"
import { DesktopPluginRuntime, type DesktopPluginAssetSpec } from "./plugin-runtime"
import {
  readExternalSessionsForImport,
  readPluginDirectoryFiles,
  scanAllInstalledAiApps,
  scanLocalClaudePlugins,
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
let dockerManager: DockerDeployManager
let pcBridge: PcBridgeClient
let desktopUpdater: DesktopUpdater
let desktopPluginRuntime: DesktopPluginRuntime
let profilesPath: string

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
        { role: "reload" },
        { role: "forceReload" },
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
  ipcMain.handle("docker:logs", (_e, tail?: number) => dockerManager.getContainerLogs(tail))
  ipcMain.handle("docker:deploy-logs", () => dockerManager.getDeployLogs())
  ipcMain.handle("docker:update-version", (_e, targetTag?: string) =>
    dockerManager.updateLocalDockerVersion(targetTag)
  )
  ipcMain.handle("docker:cleanup-old", () => dockerManager.cleanupOldEngineArtifacts())
  ipcMain.handle("docker:get-update-progress", () => dockerManager.getUpdateProgress())
  ipcMain.handle(
    "local-api:scan",
    (_e, opts?: number[] | ScanHostLocalApisOptions) => scanHostLocalApis(opts)
  )

  // PC AI App Session & Project Importer + Local Claude Plugin Scanner
  ipcMain.handle("importer:scan", () => scanAllInstalledAiApps())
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
  ipcMain.handle("plugins:scan-claude-local", () => scanLocalClaudePlugins())
  ipcMain.handle("plugins:read-folder", (_e, folderPath: string) => readPluginDirectoryFiles(folderPath))
  const localPluginsPath = join(app.getPath("userData"), "local-plugins.json")
  ipcMain.handle("plugins:read-local-store", () => {
    if (!existsSync(localPluginsPath)) return []
    try {
      const parsed = JSON.parse(readFileSync(localPluginsPath, "utf8"))
      return Array.isArray(parsed) ? parsed : []
    } catch {
      return []
    }
  })
  ipcMain.handle("plugins:write-local-store", (_e, plugins: unknown[]) => {
    try {
      writeFileSync(localPluginsPath, JSON.stringify(Array.isArray(plugins) ? plugins : [], null, 2), "utf8")
      return true
    } catch {
      return false
    }
  })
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
  ipcMain.handle("updater:list-releases", () => desktopUpdater.listReleases())
  ipcMain.handle("updater:download-client", (_e, targetVersion?: string) =>
    desktopUpdater.downloadAndOpenRelease(targetVersion)
  )
  ipcMain.handle("updater:get-progress", () => desktopUpdater.getProgress())
  ipcMain.handle("updater:cancel", () => desktopUpdater.cancelActiveDownload())
  ipcMain.handle("updater:relaunch", () => {
    desktopUpdater.relaunchApp()
    return true
  })

  ipcMain.handle("pc-bridge:state", () => pcBridge.getState())
  ipcMain.handle("pc-bridge:configure", (_e, cfg: { serverUrl: string | null; apiKey: string | null }) => {
    pcBridge.configure(cfg.serverUrl, cfg.apiKey)
    return pcBridge.getState()
  })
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
    cancelActiveOAuthHelper()
    await closeInAppAuthWindow()
    return true
  })
  ipcMain.handle("oauth:open-window", (_e, options: InAppAuthWindowOptions) =>
    openInAppAuthWindow(options)
  )
  ipcMain.handle("oauth:close-window", async () => {
    await closeInAppAuthWindow()
    return true
  })
  ipcMain.handle("oauth:clear-cookies", () => clearOAuthCookies())
  ipcMain.handle("shell:open-external", (_e, url: string) => shell.openExternal(url))
  ipcMain.handle("shell:open-path", (_e, targetPath: string) => shell.openPath(targetPath))
  ipcMain.handle("dialog:pick-folder", async (_e, defaultPath?: string, title?: string) => {
    const opts: Electron.OpenDialogOptions = {
      title: title || "Выберите папку",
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
        title: options?.title || "Выберите файл",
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
  pcBridge?.shutdown()
})

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") {
    app.quit()
  }
})
