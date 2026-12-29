import { contextBridge, ipcRenderer } from "electron"

contextBridge.exposeInMainWorld("lessgravityDesktop", {
  platform: process.platform,
  setAppLanguage: (lang: "ru" | "en") => ipcRenderer.invoke("app:set-language", lang),
  showNotification: (payload: {
    title: string
    body?: string
    tag?: string
    silent?: boolean
    navTarget?: unknown
  }) => ipcRenderer.invoke("app:show-notification", payload),
  onNotificationClicked: (cb: (payload: { tag?: string | null; navTarget?: unknown }) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, data: { tag?: string | null; navTarget?: unknown }) =>
      cb(data)
    ipcRenderer.on("app:notification-clicked", listener)
    return () => ipcRenderer.removeListener("app:notification-clicked", listener)
  },
  getInfo: () => ipcRenderer.invoke("desktop:info"),
  listProfiles: () => ipcRenderer.invoke("profiles:list"),
  saveProfiles: (profiles: unknown[]) => ipcRenderer.invoke("profiles:save", profiles),
  dockerStatus: () => ipcRenderer.invoke("docker:status"),
  dockerListImages: () => ipcRenderer.invoke("docker:list-images"),
  dockerLocalCredentials: () => ipcRenderer.invoke("docker:local-credentials"),
  dockerDeploy: (opts?: Record<string, unknown>) => ipcRenderer.invoke("docker:deploy", opts),
  dockerControl: (action: "start" | "stop" | "restart") =>
    ipcRenderer.invoke("docker:control", action),
  dockerSetNetworkExposure: (opts: { exposeLan: boolean; port?: number }) =>
    ipcRenderer.invoke("docker:set-network-exposure", opts),
  dockerLogs: (tail?: number) => ipcRenderer.invoke("docker:logs", tail),
  dockerUpdateVersion: (targetTag?: string) => ipcRenderer.invoke("docker:update-version", targetTag),
  dockerGetUpdateProgress: () => ipcRenderer.invoke("docker:get-update-progress"),
  localApiScan: (
    opts?:
      | number[]
      | {
          extraPorts?: number[]
          extraUrls?: string[]
          excludePorts?: number[]
          timeoutMs?: number
        }
  ) => ipcRenderer.invoke("local-api:scan", opts),
  onDockerUpdateProgress: (cb: (progress: unknown) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, progress: unknown) => cb(progress)
    ipcRenderer.on("docker:update-progress", listener)
    return () => ipcRenderer.removeListener("docker:update-progress", listener)
  },
  importerScanAiApps: () => ipcRenderer.invoke("importer:scan"),
  detectLocalGitCredentials: (extraHosts?: string[]) =>
    ipcRenderer.invoke("git:detect-local", extraHosts),
  importerReadSessions: (
    targets: Array<{
      externalKey: string
      sourceApp: string
      filePath: string
      projectRootPath?: string
      sourceWorkspaceDir?: string
      full?: boolean
    }>
  ) => ipcRenderer.invoke("importer:read-sessions", targets),
  sandboxPrepareDrag: (payload: { cacheKey: string; url: string; authToken: string; fileName: string }) =>
    ipcRenderer.invoke("sandbox:prepare-drag", payload),
  sandboxStartNativeDrag: (payload: { cacheKey: string }): boolean =>
    Boolean(ipcRenderer.sendSync("sandbox:start-drag", payload)),
  pluginsReadFolder: (folderPath: string) => ipcRenderer.invoke("plugins:read-folder", folderPath),
  pluginsDesktopAssetsStatus: (pluginId: string) =>
    ipcRenderer.invoke("plugins:desktop-assets-status", pluginId),
  pluginsDesktopInstallAssets: (pluginId: string, assets: unknown[]) =>
    ipcRenderer.invoke("plugins:desktop-install-assets", pluginId, assets),
  pluginsDesktopRemoveAssets: (pluginId: string) =>
    ipcRenderer.invoke("plugins:desktop-remove-assets", pluginId),
  pluginsDesktopOpenAssetsDir: (pluginId: string) =>
    ipcRenderer.invoke("plugins:desktop-open-assets-dir", pluginId),
  updaterGetConfig: () => ipcRenderer.invoke("updater:get-config"),
  updaterSetConfig: (patch: Record<string, unknown>) => ipcRenderer.invoke("updater:set-config", patch),
  updaterDownloadClient: (targetVersion?: string) => ipcRenderer.invoke("updater:download-client", targetVersion),
  updaterGetProgress: () => ipcRenderer.invoke("updater:get-progress"),
  updaterCancel: () => ipcRenderer.invoke("updater:cancel"),
  updaterRelaunch: () => ipcRenderer.invoke("updater:relaunch"),
  safeReload: (opts?: { forceRelaunch?: boolean; ignoreCache?: boolean }) =>
    ipcRenderer.invoke("desktop:safe-reload", opts),
  onUpdaterProgress: (cb: (progress: unknown) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, progress: unknown) => cb(progress)
    ipcRenderer.on("updater:progress", listener)
    return () => ipcRenderer.removeListener("updater:progress", listener)
  },
  pcBridgeGetState: () => ipcRenderer.invoke("pc-bridge:state"),
  pcBridgeConfigure: (cfg: { serverUrl: string | null; apiKey: string | null; enabled?: boolean }) =>
    ipcRenderer.invoke("pc-bridge:configure", cfg),
  pcBridgeSetEnabled: (enabled: boolean) => ipcRenderer.invoke("pc-bridge:set-enabled", enabled),
  onPcBridgeState: (cb: (state: unknown) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, state: unknown) => cb(state)
    ipcRenderer.on("pc-bridge:state", listener)
    return () => ipcRenderer.removeListener("pc-bridge:state", listener)
  },
  launchOAuthHelper: (options: {
    authUrl: string
    callbackPort?: number
    callbackPath?: string
    authMode?: "browser_callback" | "plugin_auth_code"
    title?: string
  }) => ipcRenderer.invoke("oauth:launch", options),
  cancelOAuthHelper: () => ipcRenderer.invoke("oauth:cancel"),
  openExternal: (url: string) => ipcRenderer.invoke("shell:open-external", url),
  openPath: (targetPath: string) => ipcRenderer.invoke("shell:open-path", targetPath),
  showItemInFolder: (targetPath: string) => ipcRenderer.invoke("shell:show-item-in-folder", targetPath),
  readLocalFile: (payload: {
    rawPath: string
    sessionId?: string
    projectRootPath?: string
    localWorkingDir?: string
    tempDirPath?: string
    sandboxPath?: string
  }) => ipcRenderer.invoke("local:read-file", payload),
  revealSandboxFile: (payload: {
    sessionId: string
    relPath: string
    isDir?: boolean
    pcPath?: string
    tempDirPath?: string
    projectRootPath?: string
    sandboxPath?: string
    rawUrl?: string
    authToken?: string
  }) => ipcRenderer.invoke("sandbox:reveal-in-folder", payload),
  pickFolder: (defaultPath?: string, title?: string) =>
    ipcRenderer.invoke("dialog:pick-folder", defaultPath, title),
  pickFile: (options?: {
    title?: string
    defaultPath?: string
    filters?: Array<{ name: string; extensions: string[] }>
  }) => ipcRenderer.invoke("dialog:pick-file", options),
})
