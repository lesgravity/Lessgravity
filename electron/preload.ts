import { contextBridge, ipcRenderer } from "electron"

contextBridge.exposeInMainWorld("lessgravityDesktop", {
  getInfo: () => ipcRenderer.invoke("desktop:info"),
  listProfiles: () => ipcRenderer.invoke("profiles:list"),
  saveProfiles: (profiles: unknown[]) => ipcRenderer.invoke("profiles:save", profiles),
  dockerStatus: () => ipcRenderer.invoke("docker:status"),
  dockerListImages: () => ipcRenderer.invoke("docker:list-images"),
  dockerLocalCredentials: () => ipcRenderer.invoke("docker:local-credentials"),
  dockerDeploy: (opts?: Record<string, unknown>) => ipcRenderer.invoke("docker:deploy", opts),
  dockerControl: (action: "start" | "stop" | "restart") =>
    ipcRenderer.invoke("docker:control", action),
  dockerLogs: (tail?: number) => ipcRenderer.invoke("docker:logs", tail),
  dockerDeployLogs: () => ipcRenderer.invoke("docker:deploy-logs"),
  dockerUpdateVersion: (targetTag?: string) => ipcRenderer.invoke("docker:update-version", targetTag),
  dockerCleanupOld: () => ipcRenderer.invoke("docker:cleanup-old"),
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
  importerReadSessions: (
    targets: Array<{
      externalKey: string
      sourceApp: string
      filePath: string
      projectRootPath?: string
      sourceWorkspaceDir?: string
    }>
  ) => ipcRenderer.invoke("importer:read-sessions", targets),
  sandboxPrepareDrag: (payload: { cacheKey: string; url: string; authToken: string; fileName: string }) =>
    ipcRenderer.invoke("sandbox:prepare-drag", payload),
  sandboxStartNativeDrag: (payload: { cacheKey: string }): boolean =>
    Boolean(ipcRenderer.sendSync("sandbox:start-drag", payload)),
  pluginsScanClaudeLocal: () => ipcRenderer.invoke("plugins:scan-claude-local"),
  pluginsReadFolder: (folderPath: string) => ipcRenderer.invoke("plugins:read-folder", folderPath),
  pluginsReadLocalStore: () => ipcRenderer.invoke("plugins:read-local-store"),
  pluginsWriteLocalStore: (plugins: unknown[]) => ipcRenderer.invoke("plugins:write-local-store", plugins),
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
  updaterListReleases: () => ipcRenderer.invoke("updater:list-releases"),
  updaterDownloadClient: (targetVersion?: string) => ipcRenderer.invoke("updater:download-client", targetVersion),
  updaterGetProgress: () => ipcRenderer.invoke("updater:get-progress"),
  updaterCancel: () => ipcRenderer.invoke("updater:cancel"),
  updaterRelaunch: () => ipcRenderer.invoke("updater:relaunch"),
  onUpdaterProgress: (cb: (progress: unknown) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, progress: unknown) => cb(progress)
    ipcRenderer.on("updater:progress", listener)
    return () => ipcRenderer.removeListener("updater:progress", listener)
  },
  pcBridgeGetState: () => ipcRenderer.invoke("pc-bridge:state"),
  pcBridgeConfigure: (cfg: { serverUrl: string | null; apiKey: string | null }) =>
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
    mode?: "embedded" | "system_browser" | "isolated_proxy"
    authMode?: "browser_callback" | "plugin_auth_code"
    title?: string
    proxyRules?: string
    engineProxy?: {
      engineUrl: string
      authToken: string
      proxyMode?: "auto" | "direct" | "specific" | "pool"
      proxyId?: string | null
      proxyCountry?: string | null
      preferGoogleClean?: boolean
    }
  }) => ipcRenderer.invoke("oauth:launch", options),
  cancelOAuthHelper: () => ipcRenderer.invoke("oauth:cancel"),
  openInAppAuthWindow: (options: {
    authUrl: string
    title?: string
    proxyRules?: string
    engineProxy?: {
      engineUrl: string
      authToken: string
      proxyMode?: "auto" | "direct" | "specific" | "pool"
      proxyId?: string | null
      proxyCountry?: string | null
      preferGoogleClean?: boolean
    }
  }) => ipcRenderer.invoke("oauth:open-window", options),
  closeInAppAuthWindow: () => ipcRenderer.invoke("oauth:close-window"),
  clearOAuthCookies: () => ipcRenderer.invoke("oauth:clear-cookies"),
  openExternal: (url: string) => ipcRenderer.invoke("shell:open-external", url),
  openPath: (targetPath: string) => ipcRenderer.invoke("shell:open-path", targetPath),
  pickFolder: (defaultPath?: string, title?: string) =>
    ipcRenderer.invoke("dialog:pick-folder", defaultPath, title),
  pickFile: (options?: {
    title?: string
    defaultPath?: string
    filters?: Array<{ name: string; extensions: string[] }>
  }) => ipcRenderer.invoke("dialog:pick-file", options),
})
