import { BrowserWindow, session, shell } from "electron"
import http from "node:http"

export interface LocalOAuthFlowOptions {
  authUrl: string
  callbackPort?: number
  callbackPath?: string
  /** "system_browser" (default, like Antigravity Tools) opens user's real default browser; "isolated_proxy" opens a proxied Electron window */
  mode?: "system_browser" | "isolated_proxy"
  proxyRules?: string
}

export interface LocalOAuthResult {
  ok: boolean
  code?: string
  state?: string
  fullCallbackUrl?: string
  error?: string
}

let activeCancelFn: (() => void) | null = null

export function cancelActiveOAuthHelper(): void {
  if (activeCancelFn) {
    const fn = activeCancelFn
    activeCancelFn = null
    fn()
  }
}

/**
 * Antigravity-Tools–style 1-Click OAuth Flow:
 * 1. Binds a temporary local HTTP listener on the exact provider callback port (51121 / 54545 / 1455)
 * 2. Opens the authorization URL in the user's OWN default browser (Chrome/Safari/Arc/etc.)
 *    where they are already signed in — or optionally in an isolated proxied Electron window.
 * 3. Captures the OAuth redirect callback automatically, focuses Lessgravity, and returns { code, state }.
 */
export async function runLocalOAuthHelper(
  options: LocalOAuthFlowOptions,
  onCompletedFocus?: () => void
): Promise<LocalOAuthResult> {
  cancelActiveOAuthHelper()

  const callbackPort = options.callbackPort || 51121
  const callbackPath = options.callbackPath || "/oauth-callback"
  const mode = options.mode || "system_browser"

  return new Promise<LocalOAuthResult>((resolvePromise) => {
    let settled = false
    let authWin: BrowserWindow | null = null
    let callbackServer: http.Server | null = null
    let timeoutTimer: ReturnType<typeof setTimeout> | null = null

    const finish = (result: LocalOAuthResult) => {
      if (settled) return
      settled = true
      activeCancelFn = null
      if (timeoutTimer) {
        clearTimeout(timeoutTimer)
        timeoutTimer = null
      }
      try {
        callbackServer?.close()
      } catch {
        // ignore
      }
      if (authWin && !authWin.isDestroyed()) {
        authWin.close()
      }
      if (result.ok) {
        onCompletedFocus?.()
      }
      resolvePromise(result)
    }

    activeCancelFn = () => finish({ ok: false, error: "Авторизация отменена" })

    timeoutTimer = setTimeout(() => {
      finish({ ok: false, error: "Истекло время ожидания ответа из браузера (5 мин)" })
    }, 5 * 60 * 1000)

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
              <p style="color:#a1a1aa;font-size:13px;margin:0">${error || "Можно закрыть эту вкладку и вернуться в приложение Lessgravity."}</p>
            </div>
            <script>setTimeout(()=>window.close(), 1200)</script>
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

    callbackServer.listen(callbackPort, "127.0.0.1", async () => {
      try {
        if (mode === "system_browser") {
          await shell.openExternal(options.authUrl)
          return
        }

        // Optional isolated Electron window with scoped proxy
        const partition = `lessgravity-oauth-${Date.now()}`
        const oauthSession = session.fromPartition(partition)
        if (options.proxyRules?.trim()) {
          await oauthSession.setProxy({
            proxyRules: options.proxyRules.trim(),
            proxyBypassRules: "localhost,127.0.0.1",
          })
        }

        authWin = new BrowserWindow({
          width: 580,
          height: 760,
          title: "Lessgravity — Вход в аккаунт",
          backgroundColor: "#09090d",
          webPreferences: {
            partition,
            nodeIntegration: false,
            contextIsolation: true,
          },
        })

        authWin.on("closed", () => {
          finish({ ok: false, error: "Окно авторизации закрыто до завершения" })
        })

        await authWin.loadURL(options.authUrl)
      } catch (err) {
        finish({ ok: false, error: err instanceof Error ? err.message : String(err) })
      }
    })
  })
}
