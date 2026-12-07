import { app, BrowserWindow, clipboard, session, shell } from "electron"
import { spawn, type ChildProcess } from "node:child_process"
import { existsSync, mkdirSync, rmSync } from "node:fs"
import http from "node:http"
import { homedir } from "node:os"
import { join } from "node:path"
import type { Duplex } from "node:stream"
import WebSocket from "ws"

/**
 * Persistent Electron session partition fallback inside `app.getPath("userData")/Partitions/lessgravity-oauth/`
 * (used when no system Chromium browser is installed for non-Google providers).
 */
export const OAUTH_PERSIST_PARTITION = "persist:lessgravity-oauth"

/**
 * Persistent Chromium user-data directory stored inside Lessgravity's `appData` (`app.getPath("userData")/oauth-browser-profile`).
 * - macOS: `~/Library/Application Support/Lessgravity/oauth-browser-profile`
 * - Windows: `%APPDATA%\Lessgravity\oauth-browser-profile`
 * - Linux: `~/.config/Lessgravity/oauth-browser-profile`
 *
 * Launching the user's real signed Chrome/Edge/Brave binary in compact `--app` window mode with
 * `--user-data-dir` + `--proxy-server` gives:
 *  1. 100% genuine browser trusted by Google Sign-In (NEVER shows "This browser or app may not be secure"!)
 *  2. Full Passkey / 2FA / Cloudflare Turnstile compatibility for Google, Claude, OpenAI, GitHub, Z.ai
 *  3. Traffic routed strictly through Lessgravity Engine's chosen proxy via local `/ws/proxy-tunnel` bridge
 *  4. Persistent cookies stored inside Lessgravity appData, completely isolated from user's personal browser profile
 */
export function getOAuthBrowserProfileDir(): string {
  return join(app.getPath("userData"), "oauth-browser-profile")
}

export interface EngineTunnelProxyConfig {
  engineUrl: string
  authToken: string
  proxyMode?: "auto" | "direct" | "specific" | "pool"
  proxyId?: string | null
  proxyCountry?: string | null
  preferGoogleClean?: boolean
}

export interface LocalOAuthFlowOptions {
  authUrl: string
  callbackPort?: number
  callbackPath?: string
  /**
   * - "embedded" (default): compact proxied Chrome/Edge/Brave app-window backed by Lessgravity appData profile
   *   (falls back to Electron BrowserWindow for non-Google or system default browser if no Chromium installed)
   * - "system_browser": opens the user's external default browser
   * - "isolated_proxy": legacy alias for "embedded" with custom manual proxyRules
   */
  mode?: "embedded" | "system_browser" | "isolated_proxy"
  /**
   * - "browser_callback": binds local HTTP callback listener on callbackPort (Claude / Codex / Gemini)
   * - "plugin_auth_code": auto-captures Google auth code (`4/0...`) as soon as user clicks "Copy to clipboard"
   *   on `antigravity.google/oauth-callback` (or via DOM/redirect when in Electron fallback)
   */
  authMode?: "browser_callback" | "plugin_auth_code"
  title?: string
  proxyRules?: string
  engineProxy?: EngineTunnelProxyConfig
}

export interface InAppAuthWindowOptions {
  authUrl: string
  title?: string
  proxyRules?: string
  engineProxy?: EngineTunnelProxyConfig
}

export interface LocalOAuthResult {
  ok: boolean
  code?: string
  state?: string
  fullCallbackUrl?: string
  error?: string
}

interface LocalProxyBridge {
  port: number
  proxyRules: string
  close: () => Promise<void>
}

interface SystemChromiumBinary {
  name: string
  path: string
}

let activeCancelFn: (() => void) | null = null
let activeInAppWindow: BrowserWindow | null = null
let activeInAppBridge: LocalProxyBridge | null = null
let activeManagedBrowserProc: ChildProcess | null = null

export function findSystemChromiumBinary(): SystemChromiumBinary | null {
  const candidates: SystemChromiumBinary[] = []

  if (process.platform === "darwin") {
    const home = homedir()
    candidates.push(
      { name: "Google Chrome", path: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" },
      { name: "Google Chrome", path: join(home, "Applications/Google Chrome.app/Contents/MacOS/Google Chrome") },
      { name: "Google Chrome Canary", path: "/Applications/Google Chrome Canary.app/Contents/MacOS/Google Chrome Canary" },
      { name: "Brave Browser", path: "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser" },
      { name: "Microsoft Edge", path: "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge" },
      { name: "Chromium", path: "/Applications/Chromium.app/Contents/MacOS/Chromium" },
      { name: "Vivaldi", path: "/Applications/Vivaldi.app/Contents/MacOS/Vivaldi" },
      { name: "Opera", path: "/Applications/Opera.app/Contents/MacOS/Opera" },
      { name: "Yandex Browser", path: "/Applications/Yandex.app/Contents/MacOS/Yandex" }
    )
  } else if (process.platform === "win32") {
    const pf = process.env.PROGRAMFILES || "C:\\Program Files"
    const pf86 = process.env["PROGRAMFILES(X86)"] || "C:\\Program Files (x86)"
    const localApp = process.env.LOCALAPPDATA || join(homedir(), "AppData", "Local")
    candidates.push(
      { name: "Google Chrome", path: join(pf, "Google", "Chrome", "Application", "chrome.exe") },
      { name: "Google Chrome", path: join(pf86, "Google", "Chrome", "Application", "chrome.exe") },
      { name: "Google Chrome", path: join(localApp, "Google", "Chrome", "Application", "chrome.exe") },
      { name: "Microsoft Edge", path: join(pf86, "Microsoft", "Edge", "Application", "msedge.exe") },
      { name: "Microsoft Edge", path: join(pf, "Microsoft", "Edge", "Application", "msedge.exe") },
      { name: "Brave Browser", path: join(pf, "BraveSoftware", "Brave-Browser", "Application", "brave.exe") },
      { name: "Brave Browser", path: join(localApp, "BraveSoftware", "Brave-Browser", "Application", "brave.exe") },
      { name: "Vivaldi", path: join(localApp, "Vivaldi", "Application", "vivaldi.exe") },
      { name: "Chromium", path: join(localApp, "Chromium", "Application", "chrome.exe") }
    )
  } else {
    candidates.push(
      { name: "Google Chrome", path: "/usr/bin/google-chrome" },
      { name: "Google Chrome", path: "/usr/bin/google-chrome-stable" },
      { name: "Chromium", path: "/usr/bin/chromium" },
      { name: "Chromium", path: "/usr/bin/chromium-browser" },
      { name: "Brave Browser", path: "/usr/bin/brave-browser" },
      { name: "Microsoft Edge", path: "/usr/bin/microsoft-edge" },
      { name: "Chromium", path: "/snap/bin/chromium" }
    )
  }

  for (const c of candidates) {
    if (existsSync(c.path)) return c
  }
  return null
}

function isGoogleSignInUrl(rawUrl: string): boolean {
  try {
    const host = new URL(rawUrl).hostname.toLowerCase()
    return (
      host === "accounts.google.com" ||
      host.endsWith(".google.com") ||
      host === "antigravity.google" ||
      host.endsWith(".antigravity.google")
    )
  } catch {
    return false
  }
}

async function terminateManagedBrowser(procToStop?: ChildProcess | null): Promise<void> {
  const proc = procToStop ?? activeManagedBrowserProc
  if (!proc) return
  if (proc === activeManagedBrowserProc) {
    activeManagedBrowserProc = null
  }
  if (proc.exitCode !== null || proc.killed) return

  await new Promise<void>((resolveStop) => {
    let done = false
    const finish = () => {
      if (done) return
      done = true
      clearTimeout(forceTimer)
      clearTimeout(hardTimer)
      resolveStop()
    }

    proc.once("exit", finish)
    proc.once("close", finish)

    try {
      // SIGTERM triggers graceful Chromium shutdown & SQLite cookie flush into appData profile!
      proc.kill("SIGTERM")
    } catch {
      finish()
      return
    }

    const forceTimer = setTimeout(() => {
      if (!done && proc.exitCode === null) {
        try {
          proc.kill("SIGKILL")
        } catch {
          // ignore
        }
      }
    }, 1800)

    const hardTimer = setTimeout(finish, 2600)
  })
}

async function launchManagedChromiumBrowser(params: {
  binary: SystemChromiumBinary
  authUrl: string
  proxyRules?: string | null
}): Promise<ChildProcess> {
  // Gracefully close any previous Lessgravity OAuth Chromium window so the new --proxy-server takes effect!
  await terminateManagedBrowser()

  const profileDir = getOAuthBrowserProfileDir()
  mkdirSync(profileDir, { recursive: true })

  const args = [
    `--user-data-dir=${profileDir}`,
    `--app=${params.authUrl}`,
    "--window-size=560,760",
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-sync",
    "--disable-features=Translate",
  ]

  if (params.proxyRules?.trim()) {
    args.push(
      `--proxy-server=${params.proxyRules.trim()}`,
      "--proxy-bypass-list=localhost;127.0.0.1;[::1]"
    )
  }

  const child = spawn(params.binary.path, args, {
    stdio: "ignore",
    detached: false,
    windowsHide: false,
  })
  activeManagedBrowserProc = child

  child.once("exit", () => {
    if (activeManagedBrowserProc === child) {
      activeManagedBrowserProc = null
    }
  })

  return child
}

export function cancelActiveOAuthHelper(): void {
  if (activeCancelFn) {
    const fn = activeCancelFn
    activeCancelFn = null
    fn()
  }
}

export async function closeInAppAuthWindow(): Promise<void> {
  const win = activeInAppWindow
  activeInAppWindow = null
  const bridge = activeInAppBridge
  activeInAppBridge = null

  await terminateManagedBrowser()

  try {
    await session.fromPartition(OAUTH_PERSIST_PARTITION).cookies.flushStore()
  } catch {
    // ignore
  }
  if (win && !win.isDestroyed()) {
    try {
      win.close()
    } catch {
      // ignore
    }
  }
  if (bridge) {
    await bridge.close().catch(() => {})
  }
}

export async function clearOAuthCookies(): Promise<{ ok: boolean }> {
  cancelActiveOAuthHelper()
  await closeInAppAuthWindow()

  const profileDir = getOAuthBrowserProfileDir()
  try {
    if (existsSync(profileDir)) {
      rmSync(profileDir, { recursive: true, force: true })
    }
  } catch {
    // ignore if locked transiently
  }

  const oauthSession = session.fromPartition(OAUTH_PERSIST_PARTITION)
  await oauthSession.clearStorageData({
    storages: ["cookies", "localstorage", "indexdb", "serviceworkers", "cachestorage"],
  })
  await oauthSession.clearAuthCache()
  await oauthSession.closeAllConnections()
  return { ok: true }
}

function getCleanChromeUserAgent(oauthSession: Electron.Session): string {
  const raw = oauthSession.getUserAgent() || ""
  const cleaned = raw
    .replace(/\s*Lessgravity\/[^\s]+/gi, "")
    .replace(/\s*Electron\/[^\s]+/gi, "")
    .replace(/\s{2,}/g, " ")
    .trim()
  return (
    cleaned ||
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/136.0.0.0 Safari/537.36"
  )
}

function buildEngineWsTunnelUrl(cfg: EngineTunnelProxyConfig, host: string, port: number): string {
  const wsBase = cfg.engineUrl.replace(/\/+$/, "").replace(/^http:/i, "ws:").replace(/^https:/i, "wss:")
  const params = new URLSearchParams({
    host,
    port: String(port),
  })
  if (cfg.proxyMode) params.set("proxyMode", cfg.proxyMode)
  if (cfg.proxyId) params.set("proxyId", cfg.proxyId)
  if (cfg.proxyCountry) params.set("proxyCountry", cfg.proxyCountry)
  if (cfg.preferGoogleClean) params.set("preferGoogleClean", "1")
  return `${wsBase}/ws/proxy-tunnel?${params.toString()}`
}

function parseConnectAuthority(raw: string): { host: string; port: number } | null {
  const trimmed = String(raw || "").trim()
  if (!trimmed) return null
  if (trimmed.startsWith("[")) {
    const m = /^\[([^\]]+)\]:(\d+)$/.exec(trimmed)
    if (!m) return null
    return { host: m[1], port: Number(m[2]) }
  }
  const idx = trimmed.lastIndexOf(":")
  if (idx <= 0) return { host: trimmed, port: 443 }
  const host = trimmed.slice(0, idx)
  const port = Number(trimmed.slice(idx + 1)) || 443
  return { host, port }
}

function rawWsToBuffer(data: WebSocket.RawData): Buffer {
  if (Buffer.isBuffer(data)) return data
  if (data instanceof ArrayBuffer) return Buffer.from(data)
  if (Array.isArray(data)) return Buffer.concat(data)
  return Buffer.from(String(data))
}

/**
 * Starts an ephemeral loopback-only (`127.0.0.1:0`) HTTP CONNECT proxy that tunnels every
 * TCP connection from the login window over the Engine's authenticated `/ws/proxy-tunnel` WebSocket —
 * so the login browser shares the EXACT same sing-box/xray exit IP as the Engine (both for local Docker
 * and remote VPS servers, with zero extra open ports!).
 */
async function startEngineProxyBridge(cfg: EngineTunnelProxyConfig): Promise<LocalProxyBridge> {
  const activeSockets = new Set<Duplex>()
  const activeWs = new Set<WebSocket>()

  const server = http.createServer((req, res) => {
    let parsed: URL
    try {
      parsed = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`)
    } catch {
      res.writeHead(400)
      res.end("Bad proxy request")
      return
    }
    const host = parsed.hostname
    const port = Number(parsed.port) || 80
    const wsUrl = buildEngineWsTunnelUrl(cfg, host, port)
    const ws = new WebSocket(wsUrl, {
      headers: { Authorization: `Bearer ${cfg.authToken}` },
      perMessageDeflate: false,
      handshakeTimeout: 15_000,
    })
    activeWs.add(ws)

    const clientSock = req.socket
    activeSockets.add(clientSock)
    let ready = false

    const cleanup = () => {
      activeWs.delete(ws)
      activeSockets.delete(clientSock)
      if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
        try {
          ws.close()
        } catch {
          // ignore
        }
      }
      if (!clientSock.destroyed) clientSock.destroy()
    }

    ws.on("message", (data, isBinary) => {
      if (!ready && !isBinary) {
        try {
          const msg = JSON.parse(data.toString("utf8")) as { type?: string }
          if (msg.type === "ready") {
            ready = true
            const pathWithQuery = `${parsed.pathname}${parsed.search}` || "/"
            const hdrLines = [`${req.method || "GET"} ${pathWithQuery} HTTP/1.1`]
            for (let i = 0; i < req.rawHeaders.length; i += 2) {
              const k = req.rawHeaders[i]
              const v = req.rawHeaders[i + 1]
              if (k.toLowerCase() === "proxy-connection") continue
              hdrLines.push(`${k}: ${v}`)
            }
            hdrLines.push("Connection: close", "", "")
            ws.send(Buffer.from(hdrLines.join("\r\n"), "latin1"))
            req.on("data", (chunk: Buffer) => {
              if (ws.readyState === WebSocket.OPEN) ws.send(chunk)
            })
            return
          }
        } catch {
          // ignore
        }
        cleanup()
        return
      }
      if (!clientSock.destroyed) {
        clientSock.write(rawWsToBuffer(data))
      }
    })
    ws.on("close", () => {
      activeWs.delete(ws)
      if (!clientSock.destroyed) clientSock.end()
    })
    ws.on("error", () => {
      if (!ready && !res.headersSent) {
        res.writeHead(502)
        res.end("Proxy tunnel error")
      }
      cleanup()
    })
    clientSock.on("close", cleanup)
    clientSock.on("error", cleanup)
  })

  server.on("connect", (req, clientSocket, head) => {
    activeSockets.add(clientSocket)
    if ("setNoDelay" in clientSocket && typeof clientSocket.setNoDelay === "function") {
      clientSocket.setNoDelay(true)
    }
    const target = parseConnectAuthority(req.url || "")
    if (!target) {
      clientSocket.write("HTTP/1.1 400 Bad Request\r\n\r\n")
      clientSocket.destroy()
      activeSockets.delete(clientSocket)
      return
    }

    const wsUrl = buildEngineWsTunnelUrl(cfg, target.host, target.port)
    const ws = new WebSocket(wsUrl, {
      headers: { Authorization: `Bearer ${cfg.authToken}` },
      perMessageDeflate: false,
      handshakeTimeout: 15_000,
    })
    activeWs.add(ws)

    let ready = false
    let closed = false

    const teardown = () => {
      if (closed) return
      closed = true
      activeWs.delete(ws)
      activeSockets.delete(clientSocket)
      if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
        try {
          ws.close()
        } catch {
          // ignore
        }
      }
      if (!clientSocket.destroyed) {
        clientSocket.destroy()
      }
    }

    ws.on("message", (data, isBinary) => {
      if (closed) return
      if (!ready && !isBinary) {
        try {
          const msg = JSON.parse(data.toString("utf8")) as { type?: string; message?: string }
          if (msg.type === "ready") {
            ready = true
            clientSocket.write("HTTP/1.1 200 Connection Established\r\n\r\n")
            if (head && head.length > 0 && ws.readyState === WebSocket.OPEN) {
              ws.send(head)
            }
            return
          }
          clientSocket.write("HTTP/1.1 502 Bad Gateway\r\n\r\n")
          teardown()
          return
        } catch {
          clientSocket.write("HTTP/1.1 502 Bad Gateway\r\n\r\n")
          teardown()
          return
        }
      }
      if (ready && !clientSocket.destroyed) {
        clientSocket.write(rawWsToBuffer(data))
      }
    })

    clientSocket.on("data", (chunk: Buffer) => {
      if (closed || !ready) return
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(chunk)
      }
    })

    clientSocket.on("end", () => {
      if (ws.readyState === WebSocket.OPEN) {
        try {
          ws.close(1000)
        } catch {
          // ignore
        }
      }
    })
    clientSocket.on("error", teardown)
    clientSocket.on("close", teardown)

    ws.on("close", () => {
      activeWs.delete(ws)
      if (!ready && !clientSocket.destroyed) {
        clientSocket.write("HTTP/1.1 502 Bad Gateway\r\n\r\n")
      }
      if (!clientSocket.destroyed) clientSocket.end()
      teardown()
    })
    ws.on("error", () => {
      if (!ready && !clientSocket.destroyed) {
        clientSocket.write("HTTP/1.1 502 Bad Gateway\r\n\r\n")
      }
      teardown()
    })
  })

  await new Promise<void>((resolveListen, rejectListen) => {
    server.once("error", rejectListen)
    server.listen(0, "127.0.0.1", () => {
      server.removeListener("error", rejectListen)
      resolveListen()
    })
  })

  const addr = server.address()
  const port = typeof addr === "object" && addr ? addr.port : 0

  return {
    port,
    proxyRules: `http://127.0.0.1:${port}`,
    close: async () => {
      for (const ws of activeWs) {
        try {
          ws.terminate()
        } catch {
          // ignore
        }
      }
      activeWs.clear()
      for (const sock of activeSockets) {
        try {
          sock.destroy()
        } catch {
          // ignore
        }
      }
      activeSockets.clear()
      await new Promise<void>((r) => server.close(() => r()))
    },
  }
}

async function resolveProxyForLogin(options: {
  proxyRules?: string
  engineProxy?: EngineTunnelProxyConfig
}): Promise<{ proxyRules: string | null; bridge: LocalProxyBridge | null }> {
  if (options.proxyRules?.trim()) {
    return { proxyRules: options.proxyRules.trim(), bridge: null }
  }
  if (
    options.engineProxy?.engineUrl &&
    options.engineProxy.authToken &&
    options.engineProxy.proxyMode !== "direct"
  ) {
    const bridge = await startEngineProxyBridge(options.engineProxy)
    return { proxyRules: bridge.proxyRules, bridge }
  }
  return { proxyRules: null, bridge: null }
}

async function configurePersistentElectronOAuthSession(proxyRules: string | null): Promise<{
  oauthSession: Electron.Session
  cleanUa: string
}> {
  const oauthSession = session.fromPartition(OAUTH_PERSIST_PARTITION)
  const cleanUa = getCleanChromeUserAgent(oauthSession)
  oauthSession.setUserAgent(cleanUa)

  if (proxyRules) {
    await oauthSession.setProxy({
      proxyRules,
      proxyBypassRules: "localhost,127.0.0.1,::1",
    })
  } else {
    await oauthSession.setProxy({ mode: "direct" })
  }

  await oauthSession.closeAllConnections().catch(() => {})
  return { oauthSession, cleanUa }
}

function createFallbackElectronAuthWindow(title: string, cleanUa: string): BrowserWindow {
  const win = new BrowserWindow({
    width: 560,
    height: 760,
    title: title || "Lessgravity — Вход в аккаунт",
    backgroundColor: "#09090d",
    autoHideMenuBar: true,
    webPreferences: {
      partition: OAUTH_PERSIST_PARTITION,
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
    },
  })

  win.webContents.setWindowOpenHandler(() => ({
    action: "allow",
    overrideBrowserWindowOptions: {
      width: 520,
      height: 700,
      parent: win,
      backgroundColor: "#09090d",
      autoHideMenuBar: true,
      webPreferences: {
        partition: OAUTH_PERSIST_PARTITION,
        nodeIntegration: false,
        contextIsolation: true,
        sandbox: true,
      },
    },
  }))

  win.webContents.on("did-create-window", (childWin) => {
    childWin.webContents.setUserAgent(cleanUa)
  })

  return win
}

function extractAntigravityCallbackCode(rawInput: string): { code?: string; error?: string } | null {
  const text = String(rawInput || "").trim()
  if (!text) return null

  // Direct Google OAuth authorization code copied via "Copy to clipboard" on antigravity.google
  const cleanCompact = text.replace(/\s+/g, "")
  if (/^4\/0[A-Za-z0-9_-]{20,}$/.test(cleanCompact)) {
    return { code: cleanCompact }
  }

  // Full callback URL (either redirect or copied URL)
  try {
    const u = new URL(text)
    if (u.hostname !== "antigravity.google" && !u.hostname.endsWith(".antigravity.google")) {
      return null
    }
    const err = u.searchParams.get("error_description") || u.searchParams.get("error") || undefined
    const code = u.searchParams.get("code") || undefined
    if (err || code) {
      return { code, error: err }
    }
  } catch {
    // not a URL
  }
  return null
}

/**
 * Opens a compact proxied browser window (real Chrome/Edge/Brave with persistent appData profile,
 * or Electron BrowserWindow fallback) for polling-based flows (GitHub Copilot Device Flow, ZCode Z.ai).
 */
export async function openInAppAuthWindow(options: InAppAuthWindowOptions): Promise<{ ok: boolean; error?: string }> {
  await closeInAppAuthWindow()
  try {
    const { proxyRules, bridge } = await resolveProxyForLogin({
      proxyRules: options.proxyRules,
      engineProxy: options.engineProxy,
    })
    activeInAppBridge = bridge

    const chromium = findSystemChromiumBinary()
    if (chromium) {
      const proc = await launchManagedChromiumBrowser({
        binary: chromium,
        authUrl: options.authUrl,
        proxyRules,
      })
      proc.once("exit", () => {
        const b = activeInAppBridge
        activeInAppBridge = null
        if (b) b.close().catch(() => {})
      })
      return { ok: true }
    }

    const { cleanUa } = await configurePersistentElectronOAuthSession(proxyRules)
    const win = createFallbackElectronAuthWindow(options.title || "Lessgravity — Вход в аккаунт", cleanUa)
    activeInAppWindow = win

    win.on("closed", () => {
      if (activeInAppWindow === win) activeInAppWindow = null
      const b = activeInAppBridge
      activeInAppBridge = null
      if (b) b.close().catch(() => {})
      session.fromPartition(OAUTH_PERSIST_PARTITION).cookies.flushStore().catch(() => {})
    })

    await win.loadURL(options.authUrl, { userAgent: cleanUa })
    return { ok: true }
  } catch (err) {
    await closeInAppAuthWindow()
    return { ok: false, error: err instanceof Error ? err.message : String(err) }
  }
}

/**
 * Unified Desktop OAuth helper:
 * 1. Launches the user's real signed Chrome / Edge / Brave in compact `--app` window mode with:
 *    - Dedicated persistent profile inside Lessgravity `appData` (`<userData>/oauth-browser-profile`)
 *    - `--proxy-server` routed through Engine's `/ws/proxy-tunnel` (exact same IP as Engine!)
 *    - 100% native Google Sign-In trust (zero "This browser or app may not be secure" errors!)
 *    - Auto-captures localhost OAuth callbacks (Claude / Codex / Gemini)
 *    - Auto-captures Google `4/0...` auth code from clipboard the instant user clicks "Copy to clipboard"
 *      on `antigravity.google/oauth-callback`!
 * 2. Falls back cleanly to Electron BrowserWindow (non-Google) or external browser if no Chromium is installed.
 */
export async function runLocalOAuthHelper(
  options: LocalOAuthFlowOptions,
  onCompletedFocus?: () => void
): Promise<LocalOAuthResult> {
  cancelActiveOAuthHelper()
  await closeInAppAuthWindow()

  const callbackPort = options.callbackPort || 51121
  const callbackPath = options.callbackPath || "/oauth-callback"
  const mode = options.mode || "embedded"
  const authMode = options.authMode || "browser_callback"

  return new Promise<LocalOAuthResult>((resolvePromise) => {
    let settled = false
    let authWin: BrowserWindow | null = null
    let managedProc: ChildProcess | null = null
    let callbackServer: http.Server | null = null
    let callbackServerV6: http.Server | null = null
    let proxyBridge: LocalProxyBridge | null = null
    let timeoutTimer: ReturnType<typeof setTimeout> | null = null
    let clipboardPollTimer: ReturnType<typeof setInterval> | null = null
    let exitGraceTimer: ReturnType<typeof setTimeout> | null = null

    const finish = (result: LocalOAuthResult) => {
      if (settled) return
      settled = true
      activeCancelFn = null
      if (timeoutTimer) {
        clearTimeout(timeoutTimer)
        timeoutTimer = null
      }
      if (clipboardPollTimer) {
        clearInterval(clipboardPollTimer)
        clipboardPollTimer = null
      }
      if (exitGraceTimer) {
        clearTimeout(exitGraceTimer)
        exitGraceTimer = null
      }
      try {
        callbackServer?.close()
      } catch {
        // ignore
      }
      try {
        callbackServerV6?.close()
      } catch {
        // ignore
      }
      session.fromPartition(OAUTH_PERSIST_PARTITION).cookies.flushStore().catch(() => {})
      if (authWin && !authWin.isDestroyed()) {
        try {
          authWin.close()
        } catch {
          // ignore
        }
      }
      const proc = managedProc
      managedProc = null
      const b = proxyBridge
      proxyBridge = null

      // Gracefully terminate managed Chromium (brief 350ms flush window on success so cookies commit cleanly to appData),
      // then tear down the local proxy bridge.
      const shutdownBrowserAndBridge = () => {
        terminateManagedBrowser(proc)
          .catch(() => {})
          .finally(() => {
            b?.close().catch(() => {})
          })
      }
      if (result.ok && proc) {
        setTimeout(shutdownBrowserAndBridge, 350)
      } else {
        shutdownBrowserAndBridge()
      }

      if (result.ok) {
        onCompletedFocus?.()
      }
      resolvePromise(result)
    }

    activeCancelFn = () => finish({ ok: false, error: "Авторизация отменена" })

    timeoutTimer = setTimeout(() => {
      finish({ ok: false, error: "Истекло время ожидания ответа из окна авторизации (5 мин)" })
    }, 5 * 60 * 1000)

    const startClipboardCodeWatcher = () => {
      let initialClip = ""
      try {
        initialClip = clipboard.readText().trim()
      } catch {
        initialClip = ""
      }

      const checkClipboard = (): boolean => {
        if (settled) return true
        try {
          const current = clipboard.readText().trim()
          if (!current || current === initialClip) return false
          const hit = extractAntigravityCallbackCode(current)
          if (hit?.code) {
            finish({ ok: true, code: hit.code, fullCallbackUrl: current.startsWith("http") ? current : undefined })
            return true
          }
        } catch {
          // ignore transient clipboard read errors
        }
        return false
      }

      clipboardPollTimer = setInterval(checkClipboard, 300)
      return checkClipboard
    }

    const openAuthSurface = async () => {
      if (mode === "system_browser") {
        if (authMode === "plugin_auth_code") {
          startClipboardCodeWatcher()
        }
        await shell.openExternal(options.authUrl)
        return
      }

      const { proxyRules, bridge } = await resolveProxyForLogin({
        proxyRules: options.proxyRules,
        engineProxy: options.engineProxy,
      })
      if (settled) {
        await bridge?.close().catch(() => {})
        return
      }
      proxyBridge = bridge

      const chromium = findSystemChromiumBinary()
      if (chromium) {
        const checkClipboardNow = authMode === "plugin_auth_code" ? startClipboardCodeWatcher() : null
        const proc = await launchManagedChromiumBrowser({
          binary: chromium,
          authUrl: options.authUrl,
          proxyRules,
        })
        if (settled) {
          await terminateManagedBrowser(proc)
          return
        }
        managedProc = proc

        proc.once("error", (err) => {
          finish({ ok: false, error: `Не удалось запустить ${chromium.name}: ${err.message}` })
        })

        proc.once("exit", () => {
          if (settled) return
          // Small grace period so if user clicked Copy and immediately closed window, clipboard/callback wins
          exitGraceTimer = setTimeout(() => {
            if (settled) return
            if (checkClipboardNow && checkClipboardNow()) return
            finish({ ok: false, error: "Окно авторизации закрыто до завершения" })
          }, 700)
        })
        return
      }

      // No system Chromium binary installed:
      // - Google actively blocks Electron BrowserWindow ("This browser or app may not be secure"),
      //   so fall back to the user's real default browser (Safari/Firefox) for Google sign-in.
      if (isGoogleSignInUrl(options.authUrl) || authMode === "plugin_auth_code") {
        const b = proxyBridge
        proxyBridge = null
        await b?.close().catch(() => {})
        if (authMode === "plugin_auth_code") {
          startClipboardCodeWatcher()
        }
        await shell.openExternal(options.authUrl)
        return
      }

      // Non-Google providers without system Chromium: fall back to Electron BrowserWindow with proxy
      const { cleanUa } = await configurePersistentElectronOAuthSession(proxyRules)
      if (settled) return
      authWin = createFallbackElectronAuthWindow(options.title || "Lessgravity — Вход в аккаунт", cleanUa)
      authWin.on("closed", () => {
        finish({ ok: false, error: "Окно авторизации закрыто до завершения" })
      })
      await authWin.loadURL(options.authUrl, { userAgent: cleanUa })
    }

    if (authMode === "plugin_auth_code") {
      openAuthSurface().catch((err) => {
        finish({ ok: false, error: err instanceof Error ? err.message : String(err) })
      })
      return
    }

    const handleCallbackRequest: http.RequestListener = (req, res) => {
      try {
        const parsed = new URL(req.url || "/", `http://localhost:${callbackPort}`)
        const validPaths = new Set([
          callbackPath,
          "/oauth-callback",
          "/oauth/callback",
          "/auth/callback",
          "/callback",
        ])

        if (validPaths.has(parsed.pathname)) {
          const code = parsed.searchParams.get("code") || undefined
          const state = parsed.searchParams.get("state") || undefined
          const error =
            parsed.searchParams.get("error_description") ||
            parsed.searchParams.get("error") ||
            undefined

          res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" })
          res.end(`<!doctype html><html lang="ru"><body style="background:#09090d;color:#f4f4f5;font-family:-apple-system,BlinkMacSystemFont,sans-serif;display:flex;align-items:center;justify-content:center;height:100vh;margin:0">
            <div style="text-align:center;max-width:420px;padding:32px;border-radius:20px;border:1px solid rgba(255,255,255,0.1);background:#12131f">
              <div style="font-size:36px;margin-bottom:12px">${error ? "⚠️" : "✅"}</div>
              <h2 style="margin:0 0 8px;font-size:18px">${error ? "Ошибка авторизации" : "Аккаунт подключён к Lessgravity!"}</h2>
              <p style="color:#a1a1aa;font-size:13px;margin:0">${error || "Окно закроется автоматически."}</p>
            </div>
            <script>setTimeout(()=>window.close(), 600)</script>
          </body></html>`)

          if (error) {
            finish({ ok: false, error })
          } else if (!code) {
            finish({ ok: false, error: "Callback пришёл без параметра code" })
          } else {
            finish({ ok: true, code, state, fullCallbackUrl: parsed.toString() })
          }
          return
        }

        res.writeHead(404)
        res.end("Not found")
      } catch (err) {
        res.writeHead(500)
        res.end("Callback parse error")
        finish({ ok: false, error: err instanceof Error ? err.message : String(err) })
      }
    }

    callbackServer = http.createServer(handleCallbackRequest)

    callbackServer.on("error", (err) => {
      finish({
        ok: false,
        error: `Не удалось занять порт ${callbackPort} для OAuth callback (${err.message}). Закройте другие CLI/менеджеры на этом порту или вставьте URL вручную.`,
      })
    })

    callbackServer.listen(callbackPort, "127.0.0.1", () => {
      // Also bind IPv6 loopback (::1) best-effort so `http://localhost:<port>` resolves in <5ms in Chrome on macOS/Linux/Win
      try {
        const v6 = http.createServer(handleCallbackRequest)
        v6.on("error", () => {
          // Non-fatal if IPv6 is disabled on host
        })
        v6.listen(callbackPort, "::1")
        callbackServerV6 = v6
      } catch {
        // ignore
      }
      openAuthSurface().catch((err) => {
        finish({ ok: false, error: err instanceof Error ? err.message : String(err) })
      })
    })
  })
}
