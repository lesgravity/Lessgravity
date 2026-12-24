import { clipboard, shell } from "electron"
import { etr, getElectronLang } from "./i18n"
import http from "node:http"

export interface LocalOAuthFlowOptions {
  authUrl: string
  callbackPort?: number
  callbackPath?: string
  /**
   * - "browser_callback": binds local HTTP callback listener on callbackPort (127.0.0.1 & ::1)
   *   and opens the user's external system browser
   * - "plugin_auth_code": watches clipboard for Google auth code (`4/0...`) and opens the
   *   user's external system browser
   */
  authMode?: "browser_callback" | "plugin_auth_code"
  title?: string
}

export interface LocalOAuthResult {
  ok: boolean
  code?: string
  state?: string
  fullCallbackUrl?: string
  error?: string
}

let activeCancelFn: (() => Promise<void>) | null = null
let activeCleanupPromise: Promise<void> | null = null

function escapeHtml(raw: string): string {
  return String(raw)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;")
}

function closeHttpServer(server: http.Server | null): Promise<void> {
  if (!server) return Promise.resolve()
  return new Promise<void>((resolveClose) => {
    let done = false
    const finishClose = () => {
      if (done) return
      done = true
      resolveClose()
    }
    const guard = setTimeout(finishClose, 1500)
    try {
      if (typeof server.closeAllConnections === "function") {
        server.closeAllConnections()
      }
      server.close(() => {
        clearTimeout(guard)
        finishClose()
      })
    } catch {
      clearTimeout(guard)
      finishClose()
    }
  })
}

export async function cancelActiveOAuthHelper(): Promise<void> {
  if (activeCancelFn) {
    const fn = activeCancelFn
    activeCancelFn = null
    await fn().catch(() => {})
  }
  if (activeCleanupPromise) {
    const p = activeCleanupPromise
    await p.catch(() => {})
    if (activeCleanupPromise === p) {
      activeCleanupPromise = null
    }
  }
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
 * External System Browser OAuth helper:
 * - Cleanly shuts down and awaits any prior callback listener before binding the port (zero EADDRINUSE races).
 * - For `browser_callback`: binds BOTH `127.0.0.1:<port>` (awaited) AND `::1:<port>` (best-effort awaited)
 *   BEFORE opening the user's system browser via `shell.openExternal(authUrl)`.
 * - Keeps the callback listener open until the redirect arrives, `cancelActiveOAuthHelper()` is called,
 *   or the 5-minute timeout fires.
 * - For `plugin_auth_code`: watches clipboard for the copied Google auth code while opening the system browser.
 */
export async function runLocalOAuthHelper(
  options: LocalOAuthFlowOptions,
  onCompletedFocus?: () => void
): Promise<LocalOAuthResult> {
  // Always await shutting down any previous callback listener before binding the port again
  await cancelActiveOAuthHelper()

  const callbackPort = options.callbackPort || 51121
  const callbackPath = options.callbackPath || "/oauth-callback"
  const authMode = options.authMode || "browser_callback"

  return new Promise<LocalOAuthResult>((resolvePromise) => {
    let settled = false
    let callbackServer: http.Server | null = null
    let callbackServerV6: http.Server | null = null
    let timeoutTimer: ReturnType<typeof setTimeout> | null = null
    let clipboardPollTimer: ReturnType<typeof setInterval> | null = null
    let cleanupPromise: Promise<void> | null = null

    const teardownServers = (delayMs: number): Promise<void> => {
      if (cleanupPromise) return cleanupPromise
      const srv4 = callbackServer
      const srv6 = callbackServerV6
      callbackServer = null
      callbackServerV6 = null
      cleanupPromise = (async () => {
        if (delayMs > 0) {
          await new Promise((r) => setTimeout(r, delayMs))
        }
        await Promise.all([closeHttpServer(srv4), closeHttpServer(srv6)])
      })()
      activeCleanupPromise = cleanupPromise
      return cleanupPromise
    }

    const finish = (result: LocalOAuthResult, delayServerCloseMs = 0): Promise<void> => {
      if (settled) {
        return cleanupPromise || Promise.resolve()
      }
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

      const closing = teardownServers(delayServerCloseMs)

      if (result.ok) {
        onCompletedFocus?.()
      }
      resolvePromise(result)
      return closing
    }

    activeCancelFn = () => finish({ ok: false, error: etr("Авторизация отменена", "Authorization cancelled") }, 0)

    timeoutTimer = setTimeout(() => {
      void finish(
        {
          ok: false,
          error: etr(
            "Истекло время ожидания ответа из браузера (5 мин)",
            "Timed out waiting for browser response (5 min)"
          ),
        },
        0
      )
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
            void finish({
              ok: true,
              code: hit.code,
              fullCallbackUrl: current.startsWith("http") ? current : undefined,
            })
            return true
          }
        } catch {
          // ignore transient clipboard read errors
        }
        return false
      }

      clipboardPollTimer = setInterval(checkClipboard, 300)
    }

    if (authMode === "plugin_auth_code") {
      startClipboardCodeWatcher()
      shell.openExternal(options.authUrl).catch((err) => {
        void finish({ ok: false, error: err instanceof Error ? err.message : String(err) })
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

          const safeError = error ? escapeHtml(error) : ""
          res.writeHead(200, {
            "Content-Type": "text/html; charset=utf-8",
            Connection: "close",
          })
          res.end(`<!doctype html><html lang="${getElectronLang()}"><head><meta charset="utf-8"><title>Lessgravity OAuth</title></head><body style="background:#09090d;color:#f4f4f5;font-family:-apple-system,BlinkMacSystemFont,Segoe UI,sans-serif;display:flex;align-items:center;justify-content:center;height:100vh;margin:0">
            <div style="text-align:center;max-width:440px;padding:32px;border-radius:20px;border:1px solid rgba(255,255,255,0.1);background:#12131f;box-shadow:0 20px 50px rgba(0,0,0,0.5)">
              <div style="font-size:38px;margin-bottom:12px">${error ? "⚠️" : "✅"}</div>
              <h2 style="margin:0 0 8px;font-size:18px;font-weight:600">${error ? etr("Ошибка авторизации", "Authorization failed") : etr("Аккаунт подключён к Lessgravity!", "Account connected to Lessgravity!")}</h2>
              <p style="color:#a1a1aa;font-size:13px;line-height:1.5;margin:0">${error ? safeError : etr("Можете закрыть вкладку.", "You can close this tab.")}</p>
            </div>
          </body></html>`)

          // Keep socket alive briefly (180ms) so Safari/Chrome finishes receiving the HTML response cleanly
          if (error) {
            void finish({ ok: false, error }, 180)
          } else if (!code) {
            void finish(
              { ok: false, error: etr("Callback пришёл без параметра code", "Callback received without code parameter") },
              180
            )
          } else {
            void finish({ ok: true, code, state, fullCallbackUrl: parsed.toString() }, 180)
          }
          return
        }

        res.writeHead(404, { Connection: "close" })
        res.end("Not found")
      } catch (err) {
        res.writeHead(500, { Connection: "close" })
        res.end("Callback parse error")
        void finish({ ok: false, error: err instanceof Error ? err.message : String(err) }, 0)
      }
    }

    const bindAndOpenExternal = async () => {
      // 1) Bind IPv4 loopback (required)
      const srv4 = http.createServer(handleCallbackRequest)
      callbackServer = srv4
      await new Promise<void>((resolveListen, rejectListen) => {
        const onError = (err: Error) => {
          srv4.removeListener("listening", onListening)
          rejectListen(err)
        }
        const onListening = () => {
          srv4.removeListener("error", onError)
          resolveListen()
        }
        srv4.once("error", onError)
        srv4.once("listening", onListening)
        srv4.listen(callbackPort, "127.0.0.1")
      })

      if (settled) {
        await teardownServers(0)
        return
      }

      // 2) Bind IPv6 loopback ::1 best-effort BEFORE opening browser so `localhost` resolves immediately on macOS/Linux/Win
      await new Promise<void>((resolveV6) => {
        let v6Settled = false
        const doneV6 = () => {
          if (v6Settled) return
          v6Settled = true
          clearTimeout(v6Guard)
          resolveV6()
        }
        const v6Guard = setTimeout(doneV6, 500)
        try {
          const srv6 = http.createServer(handleCallbackRequest)
          srv6.once("error", () => {
            try {
              srv6.close()
            } catch {
              // ignore
            }
            doneV6()
          })
          srv6.once("listening", () => {
            if (settled) {
              void closeHttpServer(srv6)
            } else {
              callbackServerV6 = srv6
            }
            doneV6()
          })
          srv6.listen(callbackPort, "::1")
        } catch {
          doneV6()
        }
      })

      if (settled) {
        await teardownServers(0)
        return
      }

      // 3) Both listeners are ready — now launch the user's external system browser
      await shell.openExternal(options.authUrl)
    }

    bindAndOpenExternal().catch((err) => {
      const msg = err instanceof Error ? err.message : String(err)
      const isPortBusy = /EADDRINUSE/i.test(msg)
      void finish({
        ok: false,
        error: isPortBusy
          ? etr(
              `Не удалось занять порт ${callbackPort} для OAuth callback (${msg}). Закройте другие CLI/менеджеры на этом порту или вставьте URL вручную.`,
              `Could not bind port ${callbackPort} for OAuth callback (${msg}). Close other CLIs/tools using this port or paste the callback URL manually.`
            )
          : etr(
              `Не удалось запустить авторизацию в браузере: ${msg}`,
              `Failed to launch browser authorization: ${msg}`
            ),
      })
    })
  })
}
