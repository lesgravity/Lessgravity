import { BrowserWindow, session, shell } from "electron"
import http from "node:http"
import type { Duplex } from "node:stream"
import WebSocket from "ws"

/**
 * Persistent Electron session partition stored automatically inside `app.getPath("userData")/Partitions/lessgravity-oauth/`
 * (macOS `~/Library/Application Support/Lessgravity`, Windows `%APPDATA%/Lessgravity`, Linux `~/.config/Lessgravity`).
 * Keeps Google / Claude / OpenAI / GitHub / Z.ai login cookies across restarts so users don't have to sign in again.
 */
export const OAUTH_PERSIST_PARTITION = "persist:lessgravity-oauth"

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
   * - "embedded" (default): built-in Electron BrowserWindow with persistent appData cookies + Engine proxy tunnel
   * - "system_browser": opens the user's external default browser
   * - "isolated_proxy": legacy alias for embedded window with custom manual proxyRules
   */
  mode?: "embedded" | "system_browser" | "isolated_proxy"
  /**
   * - "browser_callback": binds local HTTP callback listener on callbackPort (Claude / Codex / Gemini)
   * - "plugin_auth_code": captures auth code directly from antigravity.google/oauth-callback inside embedded window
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

let activeCancelFn: (() => void) | null = null
let activeInAppWindow: BrowserWindow | null = null
let activeInAppBridge: LocalProxyBridge | null = null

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
 * Chromium TCP connection from the embedded OAuth BrowserWindow over the Engine's authenticated
 * `/ws/proxy-tunnel` WebSocket — so the built-in login browser shares the EXACT same sing-box/xray
 * exit IP as the Engine (both for local Docker and remote VPS servers, with zero extra open ports!).
 */
async function startEngineProxyBridge(cfg: EngineTunnelProxyConfig): Promise<LocalProxyBridge> {
  const activeSockets = new Set<Duplex>()
  const activeWs = new Set<WebSocket>()

  const server = http.createServer((req, res) => {
    // Plain HTTP request fallback (e.g. port 80 redirects before HTTPS upgrade)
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

async function configurePersistentOAuthSession(options: {
  proxyRules?: string
  engineProxy?: EngineTunnelProxyConfig
}): Promise<{ oauthSession: Electron.Session; cleanUa: string; bridge: LocalProxyBridge | null }> {
  const oauthSession = session.fromPartition(OAUTH_PERSIST_PARTITION)
  const cleanUa = getCleanChromeUserAgent(oauthSession)
  oauthSession.setUserAgent(cleanUa)

  let bridge: LocalProxyBridge | null = null
  if (options.proxyRules?.trim()) {
    await oauthSession.setProxy({
      proxyRules: options.proxyRules.trim(),
      proxyBypassRules: "localhost,127.0.0.1,::1",
    })
  } else if (
    options.engineProxy?.engineUrl &&
    options.engineProxy.authToken &&
    options.engineProxy.proxyMode !== "direct"
  ) {
    bridge = await startEngineProxyBridge(options.engineProxy)
    await oauthSession.setProxy({
      proxyRules: bridge.proxyRules,
      proxyBypassRules: "localhost,127.0.0.1,::1",
    })
  } else {
    await oauthSession.setProxy({ mode: "direct" })
  }

  // Drop stale keep-alive sockets so the newly chosen proxy/country applies immediately!
  await oauthSession.closeAllConnections().catch(() => {})
  return { oauthSession, cleanUa, bridge }
}

function createEmbeddedAuthWindow(title: string, cleanUa: string): BrowserWindow {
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

  // Allow OAuth popups (e.g. "Continue with Google" inside Claude / OpenAI / Z.ai) in the SAME
  // persistent + proxied partition so cookies and proxy IP are shared seamlessly!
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

  win.webContents.on("did-fail-load", (_e, errorCode, errorDescription, validatedURL, isMainFrame) => {
    if (!isMainFrame || errorCode === -3) return // ignore ERR_ABORTED on redirects
    if (errorCode === -111 || errorCode === -130 || errorCode === -336) {
      const safeErr = `${errorDescription} (${errorCode})`.replace(/[<>&"]/g, "")
      const safeUrl = String(validatedURL || "").replace(/[<>&"]/g, "")
      const html = `<!doctype html><html lang="ru"><body style="background:#09090d;color:#f4f4f5;font-family:-apple-system,BlinkMacSystemFont,sans-serif;display:flex;align-items:center;justify-content:center;height:100vh;margin:0;padding:24px;box-sizing:border-box">
        <div style="max-width:440px;padding:28px;border-radius:20px;border:1px solid rgba(255,255,255,0.12);background:#12131f;text-align:center">
          <div style="font-size:32px;margin-bottom:10px">⚠️</div>
          <h2 style="margin:0 0 10px;font-size:17px">Не удалось открыть через прокси-туннель</h2>
          <p style="color:#a1a1aa;font-size:13px;line-height:1.5;margin:0 0 12px">
            Проверьте, что сервер Lessgravity Engine обновлён до v2.10+ и выбранный прокси работает, либо выберите «Нет (напрямую)» / «Во внешнем браузере».
          </p>
          <div style="font-family:monospace;font-size:11px;color:#f87171;word-break:break-all">${safeErr}<br/>${safeUrl}</div>
        </div>
      </body></html>`
      win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`).catch(() => {})
    }
  })

  return win
}

function extractAntigravityCallbackCode(rawUrl: string): { code?: string; error?: string } | null {
  try {
    const u = new URL(rawUrl)
    if (u.hostname !== "antigravity.google" && !u.hostname.endsWith(".antigravity.google")) {
      return null
    }
    const err = u.searchParams.get("error_description") || u.searchParams.get("error") || undefined
    const code = u.searchParams.get("code") || undefined
    if (err || code) {
      return { code, error: err }
    }
  } catch {
    // ignore malformed URLs
  }
  return null
}

/**
 * Opens an embedded proxied BrowserWindow with persistent appData cookies for polling-based
 * flows (GitHub Copilot Device Flow, ZCode Z.ai OAuth, etc.).
 */
export async function openInAppAuthWindow(options: InAppAuthWindowOptions): Promise<{ ok: boolean; error?: string }> {
  await closeInAppAuthWindow()
  try {
    const { cleanUa, bridge } = await configurePersistentOAuthSession({
      proxyRules: options.proxyRules,
      engineProxy: options.engineProxy,
    })
    activeInAppBridge = bridge
    const win = createEmbeddedAuthWindow(options.title || "Lessgravity — Вход в аккаунт", cleanUa)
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
 * Unified Desktop OAuth helper supporting:
 * 1. Embedded proxied Electron BrowserWindow (default) with persistent appData cookies (`persist:lessgravity-oauth`)
 *    routed through Lessgravity Engine's `/ws/proxy-tunnel`:
 *    - `authMode: "browser_callback"` -> captures localhost callback automatically (Claude, Codex, Gemini)
 *    - `authMode: "plugin_auth_code"` -> captures Google auth code directly from `antigravity.google/oauth-callback`
 *      (both via redirect URL and DOM auto-extraction, ZERO manual copy-paste!)
 * 2. Optional `mode: "system_browser"` fallback using user's external default browser.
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
    let callbackServer: http.Server | null = null
    let proxyBridge: LocalProxyBridge | null = null
    let timeoutTimer: ReturnType<typeof setTimeout> | null = null
    let domPollTimer: ReturnType<typeof setInterval> | null = null

    const finish = (result: LocalOAuthResult) => {
      if (settled) return
      settled = true
      activeCancelFn = null
      if (timeoutTimer) {
        clearTimeout(timeoutTimer)
        timeoutTimer = null
      }
      if (domPollTimer) {
        clearInterval(domPollTimer)
        domPollTimer = null
      }
      try {
        callbackServer?.close()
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
      const b = proxyBridge
      proxyBridge = null
      if (b) {
        b.close().catch(() => {})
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

    const openAuthSurface = async () => {
      if (mode === "system_browser") {
        await shell.openExternal(options.authUrl)
        return
      }

      const { cleanUa, bridge } = await configurePersistentOAuthSession({
        proxyRules: options.proxyRules,
        engineProxy: options.engineProxy,
      })
      if (settled) {
        await bridge?.close().catch(() => {})
        return
      }
      proxyBridge = bridge

      authWin = createEmbeddedAuthWindow(options.title || "Lessgravity — Вход в аккаунт", cleanUa)

      // For plugin_auth_code (Antigravity -> antigravity.google/oauth-callback), auto-capture code from
      // redirect URL OR rendered page DOM so user never has to copy-paste manually!
      if (authMode === "plugin_auth_code") {
        const inspectUrl = (navUrl: string) => {
          const hit = extractAntigravityCallbackCode(navUrl)
          if (!hit) return
          if (hit.error) {
            finish({ ok: false, error: hit.error })
          } else if (hit.code) {
            finish({ ok: true, code: hit.code, fullCallbackUrl: navUrl })
          }
        }

        authWin.webContents.on("will-redirect", (_e, navUrl) => inspectUrl(navUrl))
        authWin.webContents.on("did-redirect-navigation", (_e, navUrl) => inspectUrl(navUrl))
        authWin.webContents.on("did-navigate", (_e, navUrl) => inspectUrl(navUrl))
        authWin.webContents.on("did-navigate-in-page", (_e, navUrl) => inspectUrl(navUrl))

        authWin.webContents.on("did-finish-load", () => {
          if (settled || !authWin || authWin.isDestroyed()) return
          const currentUrl = authWin.webContents.getURL()
          inspectUrl(currentUrl)
          if (settled) return

          try {
            const parsed = new URL(currentUrl)
            if (parsed.hostname !== "antigravity.google" && !parsed.hostname.endsWith(".antigravity.google")) {
              return
            }
          } catch {
            return
          }

          if (domPollTimer) clearInterval(domPollTimer)
          let attempts = 0
          domPollTimer = setInterval(async () => {
            attempts++
            if (settled || !authWin || authWin.isDestroyed() || attempts > 40) {
              if (domPollTimer) {
                clearInterval(domPollTimer)
                domPollTimer = null
              }
              return
            }
            try {
              const extracted = (await authWin.webContents.executeJavaScript(
                `(() => {
                  const re = /\\b4\\/0[A-Za-z0-9_-]{20,}\\b/;
                  const els = document.querySelectorAll('input, textarea, code, pre, [class*="code"], div, p, span');
                  for (const el of els) {
                    const txt = ('value' in el && el.value) ? String(el.value) : (el.textContent || '');
                    const m = re.exec(txt.replace(/\\s+/g, ''));
                    if (m) return m[0];
                  }
                  const bodyMatch = re.exec((document.body?.innerText || '').replace(/\\s+/g, ''));
                  return bodyMatch ? bodyMatch[0] : null;
                })()`,
                true
              )) as string | null
              if (extracted && extracted.startsWith("4/0")) {
                finish({ ok: true, code: extracted, fullCallbackUrl: currentUrl })
              }
            } catch {
              // page navigating or closed
            }
          }, 350)
        })
      }

      authWin.on("closed", () => {
        finish({ ok: false, error: "Окно авторизации закрыто до завершения" })
      })

      await authWin.loadURL(options.authUrl, { userAgent: cleanUa })
    }

    // Plugin auth code mode doesn't need any local callback port
    if (authMode === "plugin_auth_code") {
      openAuthSurface().catch((err) => {
        finish({ ok: false, error: err instanceof Error ? err.message : String(err) })
      })
      return
    }

    // Standard localhost callback mode (Claude / Codex / Gemini)
    callbackServer = http.createServer((req, res) => {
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
            <script>setTimeout(()=>window.close(), 800)</script>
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
    })

    callbackServer.on("error", (err) => {
      finish({
        ok: false,
        error: `Не удалось занять порт ${callbackPort} для OAuth callback (${err.message}). Закройте другие CLI/менеджеры на этом порту или вставьте URL вручную.`,
      })
    })

    callbackServer.listen(callbackPort, "127.0.0.1", () => {
      openAuthSurface().catch((err) => {
        finish({ ok: false, error: err instanceof Error ? err.message : String(err) })
      })
    })
  })
}
