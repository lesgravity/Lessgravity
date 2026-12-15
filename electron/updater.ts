import { app, Notification, shell } from "electron"
import { execFile, spawn } from "node:child_process"
import {
  chmodSync,
  createWriteStream,
  existsSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join, resolve } from "node:path"
import { promisify } from "node:util"

const execFileAsync = promisify(execFile)

export type AutoUpdatePolicy = "always" | "incompatible_only" | "manual"

export interface ClientUpdaterConfig {
  clientAutoUpdateEnabled: boolean
  clientAutoUpdatePolicy: AutoUpdatePolicy
  pinnedClientVersion: string
  lastCheckedAt: string | null
}

export interface DesktopReleaseInfo {
  tag: string
  version: string
  major: number
  minor: number
  publishedAt: string
  url: string
  notes: string
  platformAsset?: { name: string; downloadUrl: string; size: number } | null
  macZipAsset?: { name: string; downloadUrl: string; size: number } | null
}

export interface ClientUpdateProgress {
  status:
    | "idle"
    | "checking"
    | "downloading"
    | "installing"
    | "ready_to_relaunch"
    | "opened_installer"
    | "error"
  version: string
  fileName?: string
  receivedBytes: number
  totalBytes: number
  percent: number
  message: string
  downloadedPath?: string
  releaseUrl?: string
  error?: string
}

export interface ClientUpdateResult {
  ok: boolean
  version: string
  installedInPlace?: boolean
  readyToRelaunch?: boolean
  downloadedPath?: string
  releaseUrl?: string
  alreadyRunning?: boolean
  error?: string
}

const DESKTOP_REPO = "lesgravity/Lessgravity"
const STALL_TIMEOUT_MS = 60_000

function parseTwoDigit(raw: string): { major: number; minor: number; display: string } {
  const cleaned = String(raw || "0.0").trim().replace(/^v/i, "")
  const m = /^(\d+)(?:\.(\d+))?/.exec(cleaned)
  const major = m ? Number(m[1]) : 0
  const minor = m && m[2] !== undefined ? Number(m[2]) : 0
  return { major, minor, display: `${major}.${minor}` }
}

function normalizeAssets(
  assets: Array<{ name?: string; browser_download_url?: string; size?: number }>
): Array<{ name: string; downloadUrl: string; size: number }> {
  return assets
    .filter((a) => a.name && a.browser_download_url)
    .map((a) => ({
      name: String(a.name),
      downloadUrl: String(a.browser_download_url),
      size: Number(a.size || 0),
    }))
}

function pickMacZipAsset(
  assets: Array<{ name?: string; browser_download_url?: string; size?: number }>
): { name: string; downloadUrl: string; size: number } | null {
  if (process.platform !== "darwin") return null
  const list = normalizeAssets(assets).filter((a) => a.name.endsWith(".zip"))
  if (list.length === 0) return null
  if (process.arch === "arm64") {
    return list.find((a) => a.name.includes("arm64")) || list[0] || null
  }
  return list.find((a) => a.name.includes("x64") || !a.name.includes("arm64")) || list[0] || null
}

function pickPlatformAsset(
  assets: Array<{ name?: string; browser_download_url?: string; size?: number }>
): { name: string; downloadUrl: string; size: number } | null {
  const list = normalizeAssets(assets)
  if (list.length === 0) return null

  const plat = process.platform
  const arch = process.arch

  if (plat === "darwin") {
    if (arch === "arm64") {
      return (
        list.find((a) => a.name.endsWith(".dmg") && a.name.includes("arm64")) ||
        list.find((a) => a.name.endsWith(".dmg")) ||
        null
      )
    }
    return (
      list.find((a) => a.name.endsWith(".dmg") && !a.name.includes("arm64")) ||
      list.find((a) => a.name.endsWith(".dmg")) ||
      null
    )
  }
  if (plat === "win32") {
    return list.find((a) => a.name.endsWith(".exe")) || null
  }
  return (
    list.find((a) => a.name.endsWith(".AppImage")) ||
    list.find((a) => a.name.endsWith(".deb")) ||
    null
  )
}

/**
 * Resolves the current macOS `.app` bundle path if running as a packaged app
 * (e.g. `/Applications/Lessgravity.app` or `.../release/mac-arm64/Lessgravity.app`).
 */
function detectCurrentMacAppBundle(): string | null {
  if (process.platform !== "darwin" || !app.isPackaged) return null
  const execPath = resolve(process.execPath)
  const marker = ".app/Contents/MacOS/"
  const idx = execPath.indexOf(marker)
  if (idx <= 0) return null
  const bundlePath = execPath.slice(0, idx + 4)
  if (bundlePath.includes("/Volumes/")) return null // running directly from mounted read-only DMG
  if (bundlePath.includes("/AppTranslocation/")) return null
  return existsSync(bundlePath) ? bundlePath : null
}

function posixShellQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`
}

function appleScriptStringLiteral(value: string): string {
  return `"${value.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`
}

function isMacAuthCanceledError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err || "")
  return /user canceled|cancelled|\(-128\)/i.test(msg)
}

function formatMb(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(1)} МБ`
}

export class DesktopUpdater {
  private readonly cfgPath: string
  private readonly progressListeners = new Set<(p: ClientUpdateProgress) => void>()
  private cachedReleasesEtag: { etag: string; releases: DesktopReleaseInfo[] } | null = null
  private progress: ClientUpdateProgress = {
    status: "idle",
    version: "",
    receivedBytes: 0,
    totalBytes: 0,
    percent: 0,
    message: "",
  }
  private activeDownload: {
    version: string
    controller: AbortController
    promise: Promise<ClientUpdateResult>
  } | null = null
  private autoCheckInFlight: Promise<ClientUpdateResult | null> | null = null
  private readonly handledVersions = new Set<string>()

  constructor(userDataDir: string) {
    this.cfgPath = join(userDataDir, "updater-config.json")
  }

  onProgress(listener: (p: ClientUpdateProgress) => void): () => void {
    this.progressListeners.add(listener)
    return () => {
      this.progressListeners.delete(listener)
    }
  }

  getProgress(): ClientUpdateProgress {
    return { ...this.progress }
  }

  private setProgress(next: Partial<ClientUpdateProgress>): void {
    const prevStatus = this.progress.status
    this.progress = { ...this.progress, ...next }
    const snapshot = { ...this.progress }
    if (snapshot.status === "ready_to_relaunch" && prevStatus !== "ready_to_relaunch") {
      try {
        if (Notification.isSupported()) {
          const n = new Notification({
            title: "Lessgravity обновлён",
            body: `Новая версия v${snapshot.version} уже установлена. Перезапустите приложение, чтобы применить обновление.`,
          })
          n.show()
        }
      } catch {
        // non-fatal
      }
    }
    for (const fn of Array.from(this.progressListeners)) {
      try {
        fn(snapshot)
      } catch {
        // isolate subscriber errors
      }
    }
  }

  getClientVersion(): string {
    return parseTwoDigit(app.getVersion()).display
  }

  getConfig(): ClientUpdaterConfig {
    if (!existsSync(this.cfgPath)) {
      return {
        clientAutoUpdateEnabled: true,
        clientAutoUpdatePolicy: "incompatible_only",
        pinnedClientVersion: "",
        lastCheckedAt: null,
      }
    }
    try {
      const parsed = JSON.parse(readFileSync(this.cfgPath, "utf8")) as Partial<ClientUpdaterConfig>
      const rawPolicy = parsed.clientAutoUpdatePolicy
      const policy: AutoUpdatePolicy =
        rawPolicy === "always" || rawPolicy === "incompatible_only" || rawPolicy === "manual"
          ? rawPolicy
          : parsed.clientAutoUpdateEnabled === false
            ? "manual"
            : "incompatible_only"
      return {
        clientAutoUpdateEnabled: policy !== "manual",
        clientAutoUpdatePolicy: policy,
        pinnedClientVersion: String(parsed.pinnedClientVersion || ""),
        lastCheckedAt: parsed.lastCheckedAt || null,
      }
    } catch {
      return {
        clientAutoUpdateEnabled: true,
        clientAutoUpdatePolicy: "incompatible_only",
        pinnedClientVersion: "",
        lastCheckedAt: null,
      }
    }
  }

  saveConfig(patch: Partial<ClientUpdaterConfig>): ClientUpdaterConfig {
    const cur = this.getConfig()
    let policy = cur.clientAutoUpdatePolicy
    if (
      patch.clientAutoUpdatePolicy &&
      ["always", "incompatible_only", "manual"].includes(patch.clientAutoUpdatePolicy)
    ) {
      policy = patch.clientAutoUpdatePolicy
    } else if (typeof patch.clientAutoUpdateEnabled === "boolean") {
      policy = patch.clientAutoUpdateEnabled
        ? cur.clientAutoUpdatePolicy === "manual"
          ? "incompatible_only"
          : cur.clientAutoUpdatePolicy
        : "manual"
    }
    const next: ClientUpdaterConfig = {
      ...cur,
      ...patch,
      clientAutoUpdatePolicy: policy,
      clientAutoUpdateEnabled: policy !== "manual",
    }
    writeFileSync(this.cfgPath, JSON.stringify(next, null, 2), "utf8")
    return next
  }

  /**
   * Background check for `clientAutoUpdatePolicy === "always"`: downloads & installs ANY newer release
   * automatically (not only MAJOR mismatches) and triggers `ready_to_relaunch` + OS notification.
   * Strictly singleflight + deduplicated per version so an update is NEVER downloaded twice.
   */
  async checkAndAutoInstallIfAlways(): Promise<ClientUpdateResult | null> {
    const cfg = this.getConfig()
    if (cfg.clientAutoUpdatePolicy !== "always") return null
    if (this.autoCheckInFlight) return await this.autoCheckInFlight
    if (
      this.activeDownload ||
      ["checking", "downloading", "installing", "ready_to_relaunch", "opened_installer"].includes(
        this.progress.status
      )
    ) {
      return null
    }

    const task = (async (): Promise<ClientUpdateResult | null> => {
      try {
        const releases = await this.listReleases()
        const latest = releases[0]
        if (!latest) return null
        const cur = parseTwoDigit(this.getClientVersion())
        const isNewer = latest.major > cur.major || (latest.major === cur.major && latest.minor > cur.minor)
        if (!isNewer) return null
        if (this.handledVersions.has(latest.version)) return null
        if (
          this.activeDownload ||
          ["checking", "downloading", "installing", "ready_to_relaunch", "opened_installer"].includes(
            this.progress.status
          )
        ) {
          return null
        }
        return await this.downloadAndOpenRelease(latest.version)
      } catch {
        return null
      } finally {
        this.autoCheckInFlight = null
      }
    })()

    this.autoCheckInFlight = task
    return await task
  }

  private async listReleasesViaAtom(): Promise<DesktopReleaseInfo[]> {
    const res = await fetch(`https://github.com/${DESKTOP_REPO}/releases.atom`, {
      headers: {
        Accept: "application/atom+xml, application/xml, text/xml",
        "User-Agent": `Lessgravity-Desktop/${this.getClientVersion()}`,
      },
      signal: AbortSignal.timeout(15_000),
    })
    if (!res.ok) {
      throw new Error(`GitHub Atom feed вернул HTTP ${res.status}`)
    }
    const xml = await res.text()
    const out: DesktopReleaseInfo[] = []
    const seen = new Set<string>()
    const entryRe = /<entry\b[^>]*>([\s\S]*?)<\/entry>/gi
    let m: RegExpExecArray | null
    while ((m = entryRe.exec(xml)) !== null) {
      const block = m[1]
      const tagMatch = /href=["'][^"']*\/releases\/tag\/([^"'?#\s]+)["']/i.exec(block)
      if (!tagMatch?.[1]) continue
      let tag = tagMatch[1]
      try {
        tag = decodeURIComponent(tag)
      } catch {
        // keep raw
      }
      if (/(?:alpha|beta|rc|dev|nightly|canary|pre)/i.test(tag)) continue
      const p = parseTwoDigit(tag)
      if (p.major <= 0 || seen.has(p.display)) continue
      seen.add(p.display)
      const updatedMatch = /<updated>([^<]+)<\/updated>/i.exec(block)
      out.push({
        tag,
        version: p.display,
        major: p.major,
        minor: p.minor,
        publishedAt: updatedMatch?.[1]?.trim() || "",
        url: `https://github.com/${DESKTOP_REPO}/releases/tag/${encodeURIComponent(tag)}`,
        notes: "",
        platformAsset: null,
        macZipAsset: null,
      })
    }
    if (out.length === 0) {
      throw new Error("GitHub Atom feed не содержит релизов")
    }
    return out.sort((a, b) => (b.major - a.major) || (b.minor - a.minor))
  }

  private async fetchExpandedAssetsForTag(
    tag: string
  ): Promise<Array<{ name: string; browser_download_url: string; size: number }>> {
    try {
      const res = await fetch(
        `https://github.com/${DESKTOP_REPO}/releases/expanded_assets/${encodeURIComponent(tag)}`,
        {
          headers: { "User-Agent": `Lessgravity-Desktop/${this.getClientVersion()}` },
          signal: AbortSignal.timeout(12_000),
        }
      )
      if (!res.ok) return []
      const html = await res.text()
      const assets: Array<{ name: string; browser_download_url: string; size: number }> = []
      const seen = new Set<string>()
      const re = new RegExp(`/${DESKTOP_REPO.replace("/", "\\/")}/releases/download/[^"'<>\\s]+`, "gi")
      let m: RegExpExecArray | null
      while ((m = re.exec(html)) !== null) {
        const pathPart = m[0]
        if (seen.has(pathPart)) continue
        seen.add(pathPart)
        const nameRaw = pathPart.split("/").pop() || ""
        let name = nameRaw
        try {
          name = decodeURIComponent(nameRaw)
        } catch {
          // keep raw
        }
        if (!name) continue
        assets.push({
          name,
          browser_download_url: `https://github.com${pathPart}`,
          size: 0,
        })
      }
      return assets
    } catch {
      return []
    }
  }

  async listReleases(): Promise<DesktopReleaseInfo[]> {
    const headers: Record<string, string> = {
      Accept: "application/vnd.github+json",
      "User-Agent": `Lessgravity-Desktop/${this.getClientVersion()}`,
    }
    if (this.cachedReleasesEtag?.etag) {
      headers["If-None-Match"] = this.cachedReleasesEtag.etag
    }

    let apiErr: Error | null = null
    try {
      const res = await fetch(`https://api.github.com/repos/${DESKTOP_REPO}/releases?per_page=20`, {
        headers,
        signal: AbortSignal.timeout(15_000),
      })
      if (res.status === 304 && this.cachedReleasesEtag) {
        this.saveConfig({ lastCheckedAt: new Date().toISOString() })
        return this.cachedReleasesEtag.releases
      }
      if (!res.ok) {
        throw new Error(`GitHub Releases API вернул HTTP ${res.status}`)
      }
      const items = (await res.json()) as Array<{
        tag_name?: string
        html_url?: string
        published_at?: string
        draft?: boolean
        prerelease?: boolean
        body?: string
        assets?: Array<{ name?: string; browser_download_url?: string; size?: number }>
      }>

      const out: DesktopReleaseInfo[] = []
      for (const r of items) {
        if (r.draft || r.prerelease || !r.tag_name) continue
        const p = parseTwoDigit(r.tag_name)
        if (p.major <= 0) continue
        out.push({
          tag: r.tag_name,
          version: p.display,
          major: p.major,
          minor: p.minor,
          publishedAt: r.published_at || "",
          url: r.html_url || `https://github.com/${DESKTOP_REPO}/releases/tag/${r.tag_name}`,
          notes: (r.body || "").slice(0, 1200),
          platformAsset: pickPlatformAsset(r.assets || []),
          macZipAsset: pickMacZipAsset(r.assets || []),
        })
      }
      const sorted = out.sort((a, b) => (b.major - a.major) || (b.minor - a.minor))
      const newEtag = res.headers.get("etag")
      if (newEtag) {
        this.cachedReleasesEtag = { etag: newEtag, releases: sorted }
      }
      this.saveConfig({ lastCheckedAt: new Date().toISOString() })
      return sorted
    } catch (err) {
      apiErr = err instanceof Error ? err : new Error(String(err))
    }

    // Fallback: GitHub public Atom feed (immune to api.github.com 60/hr unauthenticated rate limit!)
    try {
      const atomReleases = await this.listReleasesViaAtom()
      this.saveConfig({ lastCheckedAt: new Date().toISOString() })
      return atomReleases
    } catch {
      throw apiErr
    }
  }

  cancelActiveDownload(): boolean {
    if (!this.activeDownload) return false
    this.activeDownload.controller.abort(new Error("Загрузка отменена пользователем"))
    return true
  }

  relaunchApp(): void {
    const macBundle = detectCurrentMacAppBundle()
    if (macBundle) {
      try {
        const pid = process.pid
        const child = spawn(
          "/bin/sh",
          [
            "-c",
            `i=0; while kill -0 ${pid} 2>/dev/null && [ $i -lt 50 ]; do sleep 0.1; i=$((i+1)); done; open "$1"`,
            "_",
            macBundle,
          ],
          { detached: true, stdio: "ignore" }
        )
        child.unref()
        app.exit(0)
        return
      } catch {
        // fallback to Electron relaunch below
      }
    }
    app.relaunch({ execPath: process.execPath })
    app.exit(0)
  }

  /**
   * Streams a URL to `destPath` via an atomic `.part` file with live progress reporting
   * and an idle stall timeout (resets on every received chunk, never aborts active slow downloads).
   */
  private async downloadFileWithProgress(
    url: string,
    destPath: string,
    version: string,
    fileName: string,
    expectedSize: number,
    controller: AbortController
  ): Promise<string> {
    const partPath = `${destPath}.part`
    try {
      rmSync(partPath, { force: true })
    } catch {
      // ignore
    }

    let stallTimer: ReturnType<typeof setTimeout> | null = null
    const resetStall = () => {
      if (stallTimer) clearTimeout(stallTimer)
      stallTimer = setTimeout(() => {
        controller.abort(new Error("Нет ответа от GitHub более 60 сек. Проверьте интернет или прокси."))
      }, STALL_TIMEOUT_MS)
    }
    resetStall()

    try {
      const res = await fetch(url, {
        headers: { "User-Agent": `Lessgravity-Desktop/${this.getClientVersion()}` },
        redirect: "follow",
        signal: controller.signal,
      })
      if (!res.ok || !res.body) {
        throw new Error(`Не удалось скачать файл релиза (HTTP ${res.status})`)
      }

      const contentLen = Number(res.headers.get("content-length") || 0) || expectedSize || 0
      let received = 0
      let lastEmitAt = 0

      const writer = createWriteStream(partPath)
      const reader = res.body.getReader()

      await new Promise<void>((resolveStream, rejectStream) => {
        writer.on("error", rejectStream)
        const pump = async () => {
          try {
            while (true) {
              const { done, value } = await reader.read()
              if (done) break
              resetStall()
              if (value) {
                received += value.byteLength
                if (!writer.write(Buffer.from(value))) {
                  await new Promise<void>((r) => writer.once("drain", r))
                }
                const now = Date.now()
                if (now - lastEmitAt >= 180 || (contentLen > 0 && received >= contentLen)) {
                  lastEmitAt = now
                  const pct = contentLen > 0 ? Math.min(100, Math.round((received / contentLen) * 100)) : 0
                  this.setProgress({
                    status: "downloading",
                    version,
                    fileName,
                    receivedBytes: received,
                    totalBytes: contentLen,
                    percent: pct,
                    message:
                      contentLen > 0
                        ? `Загрузка v${version}: ${pct}% (${formatMb(received)} / ${formatMb(contentLen)})`
                        : `Загрузка v${version}: ${formatMb(received)}`,
                  })
                }
              }
            }
            writer.end(() => resolveStream())
          } catch (err) {
            writer.destroy()
            rejectStream(err)
          }
        }
        pump()
      })

      renameSync(partPath, destPath)
      return destPath
    } catch (err) {
      try {
        rmSync(partPath, { force: true })
      } catch {
        // ignore
      }
      throw err
    } finally {
      if (stallTimer) clearTimeout(stallTimer)
    }
  }

  /**
   * Atomically replaces the currently running macOS `.app` bundle from a downloaded `.zip`.
   * Tries a silent in-place swap first; if macOS App Management TCC / `/Applications` ownership
   * returns EPERM/EACCES, seamlessly invokes the native macOS Touch ID / admin password dialog
   * to complete the atomic replacement cleanly (NEVER dumps a `.zip` into `~/Downloads`!).
   */
  private async installMacZipInPlace(zipPath: string, currentAppBundle: string, version: string): Promise<void> {
    this.setProgress({
      status: "installing",
      version,
      percent: 100,
      message: `Распаковка и установка v${version}...`,
    })
    const stageDir = mkdtempSync(join(tmpdir(), "lg-update-mac-"))
    const backupPath = `${currentAppBundle}.prev-backup`
    const targetParent = dirname(currentAppBundle)
    const tempSibling = join(targetParent, `.Lessgravity-update-${Date.now()}.app`)
    try {
      await execFileAsync("/usr/bin/ditto", ["-xk", zipPath, stageDir], { timeout: 120_000 })
      const extractedApp = join(stageDir, "Lessgravity.app")
      if (!existsSync(join(extractedApp, "Contents", "MacOS", "Lessgravity"))) {
        throw new Error("Архив обновления не содержит Lessgravity.app")
      }

      // Attempt 1: fast silent atomic swap (succeeds when bundle & parent dir are directly modifiable)
      let silentSucceeded = false
      let silentErr: unknown = null
      try {
        if (existsSync(backupPath)) {
          rmSync(backupPath, { recursive: true, force: true })
        }
        await execFileAsync("/usr/bin/ditto", [extractedApp, tempSibling], { timeout: 120_000 })
        try {
          renameSync(currentAppBundle, backupPath)
          renameSync(tempSibling, currentAppBundle)
        } catch (swapErr) {
          if (existsSync(backupPath) && !existsSync(currentAppBundle)) {
            try {
              renameSync(backupPath, currentAppBundle)
            } catch {
              // ignore
            }
          }
          try {
            rmSync(tempSibling, { recursive: true, force: true })
          } catch {
            // ignore
          }
          throw swapErr
        }
        try {
          rmSync(backupPath, { recursive: true, force: true })
        } catch {
          // non-fatal
        }
        try {
          await execFileAsync("/usr/bin/xattr", ["-dr", "com.apple.quarantine", currentAppBundle], {
            timeout: 15_000,
          })
        } catch {
          // non-fatal
        }
        silentSucceeded = true
      } catch (err) {
        silentErr = err
        try {
          rmSync(tempSibling, { recursive: true, force: true })
        } catch {
          // ignore
        }
      }

      if (silentSucceeded) return

      // Attempt 2: native macOS admin authorization (Touch ID / password) to replace /Applications/Lessgravity.app
      this.setProgress({
        status: "installing",
        version,
        percent: 100,
        message: `Подтвердите установку v${version} в системе...`,
      })
      const elevatedCmd = [
        "set -e",
        `SRC=${posixShellQuote(extractedApp)}`,
        `DST=${posixShellQuote(currentAppBundle)}`,
        `BAK=${posixShellQuote(backupPath)}`,
        `TMP=${posixShellQuote(tempSibling)}`,
        'rm -rf "$BAK" "$TMP"',
        '/usr/bin/ditto "$SRC" "$TMP"',
        'mv "$DST" "$BAK"',
        'if ! mv "$TMP" "$DST"; then mv "$BAK" "$DST" || true; rm -rf "$TMP"; exit 1; fi',
        'rm -rf "$BAK"',
        '/usr/bin/xattr -dr com.apple.quarantine "$DST" || true',
      ].join("; ")

      const appleScript = `do shell script ${appleScriptStringLiteral(elevatedCmd)} with prompt ${appleScriptStringLiteral(
        `Установка обновления Lessgravity v${version}`
      )} with administrator privileges`

      try {
        await execFileAsync("/usr/bin/osascript", ["-e", appleScript], { timeout: 180_000 })
      } catch (elevatedErr) {
        if (isMacAuthCanceledError(elevatedErr)) {
          throw new Error("Установка обновления отменена пользователем")
        }
        const detail =
          elevatedErr instanceof Error
            ? elevatedErr.message
            : silentErr instanceof Error
              ? silentErr.message
              : String(elevatedErr)
        throw new Error(`Не удалось установить v${version} в ${currentAppBundle}: ${detail}`)
      }
    } finally {
      try {
        rmSync(stageDir, { recursive: true, force: true })
      } catch {
        // ignore
      }
    }
  }

  /**
   * Downloads and installs (or opens installer for) `targetVersion` from GitHub Releases.
   * Deduplicated: calling while an update is already downloading joins the active task.
   */
  async downloadAndOpenRelease(targetVersion?: string): Promise<ClientUpdateResult> {
    if (this.activeDownload) {
      return await this.activeDownload.promise
    }

    const cleanRequested = targetVersion ? parseTwoDigit(targetVersion).display : ""
    if (
      this.progress.status === "ready_to_relaunch" &&
      this.progress.version &&
      (!cleanRequested || this.progress.version === cleanRequested)
    ) {
      return {
        ok: true,
        version: this.progress.version,
        installedInPlace: true,
        readyToRelaunch: true,
        downloadedPath: this.progress.downloadedPath,
        releaseUrl: this.progress.releaseUrl,
      }
    }
    if (
      this.progress.status === "opened_installer" &&
      this.progress.version &&
      (!cleanRequested || this.progress.version === cleanRequested) &&
      this.progress.downloadedPath &&
      existsSync(this.progress.downloadedPath)
    ) {
      await shell.openPath(this.progress.downloadedPath).catch(() => {})
      return {
        ok: true,
        version: this.progress.version,
        downloadedPath: this.progress.downloadedPath,
        releaseUrl: this.progress.releaseUrl,
      }
    }

    const controller = new AbortController()
    const run = async (): Promise<ClientUpdateResult> => {
      try {
        this.setProgress({
          status: "checking",
          version: targetVersion ? parseTwoDigit(targetVersion).display : "",
          receivedBytes: 0,
          totalBytes: 0,
          percent: 0,
          message: "Поиск релиза на GitHub...",
          error: undefined,
        })

        const releases = await this.listReleases()
        const cleanTarget = targetVersion ? parseTwoDigit(targetVersion).display : ""
        const chosen = cleanTarget
          ? releases.find((r) => r.version === cleanTarget) ||
            releases.find((r) => r.major === parseTwoDigit(cleanTarget).major)
          : releases[0]

        if (!chosen) {
          const fallbackUrl = `https://github.com/${DESKTOP_REPO}/releases`
          await shell.openExternal(fallbackUrl)
          this.setProgress({
            status: "opened_installer",
            version: cleanTarget || this.getClientVersion(),
            percent: 100,
            message: "Открыта страница релизов GitHub",
            releaseUrl: fallbackUrl,
          })
          return {
            ok: true,
            version: cleanTarget || this.getClientVersion(),
            releaseUrl: fallbackUrl,
          }
        }

        // When release metadata came from the rate-limit-free Atom feed, hydrate downloadable assets via expanded_assets
        if (!chosen.platformAsset && !chosen.macZipAsset) {
          const expanded = await this.fetchExpandedAssetsForTag(chosen.tag)
          if (expanded.length > 0) {
            chosen.platformAsset = pickPlatformAsset(expanded)
            chosen.macZipAsset = pickMacZipAsset(expanded)
          }
        }

        // 1. macOS in-place auto-install directly onto the currently running `.app` via .zip asset.
        // Uses silent atomic swap first, then native macOS Touch ID / password authorization if TCC blocks
        // direct rename — NEVER dumps a `.zip` into `~/Downloads` or opens Archive Utility/Finder!
        const macBundle = detectCurrentMacAppBundle()
        if (macBundle && chosen.macZipAsset?.downloadUrl) {
          const tmpZip = join(tmpdir(), chosen.macZipAsset.name)
          try {
            await this.downloadFileWithProgress(
              chosen.macZipAsset.downloadUrl,
              tmpZip,
              chosen.version,
              chosen.macZipAsset.name,
              chosen.macZipAsset.size,
              controller
            )
            await this.installMacZipInPlace(tmpZip, macBundle, chosen.version)
            try {
              rmSync(tmpZip, { force: true })
            } catch {
              // ignore
            }
            this.handledVersions.add(chosen.version)
            this.setProgress({
              status: "ready_to_relaunch",
              version: chosen.version,
              percent: 100,
              message: `Версия v${chosen.version} установлена! Перезапустите приложение.`,
              downloadedPath: macBundle,
              releaseUrl: chosen.url,
            })
            return {
              ok: true,
              version: chosen.version,
              installedInPlace: true,
              readyToRelaunch: true,
              downloadedPath: macBundle,
              releaseUrl: chosen.url,
            }
          } catch (inPlaceErr) {
            try {
              rmSync(tmpZip, { force: true })
            } catch {
              // ignore
            }
            if (controller.signal.aborted) throw inPlaceErr
            const msg = inPlaceErr instanceof Error ? inPlaceErr.message : String(inPlaceErr)
            // If the user explicitly cancelled macOS authorization or swap failed after download,
            // report cleanly instead of re-downloading a second 159 MB .dmg or unzipping in ~/Downloads!
            if (existsSync(macBundle) && /отменена|Не удалось установить|Архив обновления/i.test(msg)) {
              this.setProgress({
                status: "error",
                version: chosen.version,
                percent: 0,
                message: msg,
                error: msg,
                releaseUrl: chosen.url,
              })
              return {
                ok: false,
                version: chosen.version,
                error: msg,
                releaseUrl: chosen.url,
              }
            }
            // Download of .zip itself failed before completing -> fall through to .dmg platform asset
          }
        }

        // 2. Linux AppImage in-place replace
        const appImagePath = process.platform === "linux" ? process.env.APPIMAGE : undefined
        if (
          appImagePath &&
          existsSync(appImagePath) &&
          chosen.platformAsset?.name.endsWith(".AppImage") &&
          chosen.platformAsset.downloadUrl
        ) {
          const nextPath = `${appImagePath}.new`
          await this.downloadFileWithProgress(
            chosen.platformAsset.downloadUrl,
            nextPath,
            chosen.version,
            chosen.platformAsset.name,
            chosen.platformAsset.size,
            controller
          )
          chmodSync(nextPath, 0o755)
          renameSync(nextPath, appImagePath)
          this.handledVersions.add(chosen.version)
          this.setProgress({
            status: "ready_to_relaunch",
            version: chosen.version,
            percent: 100,
            message: `Версия v${chosen.version} установлена! Перезапустите приложение.`,
            downloadedPath: appImagePath,
            releaseUrl: chosen.url,
          })
          return {
            ok: true,
            version: chosen.version,
            installedInPlace: true,
            readyToRelaunch: true,
            downloadedPath: appImagePath,
            releaseUrl: chosen.url,
          }
        }

        // 3. Fallback: download platform installer (.dmg / .exe / .deb) and open it
        if (!chosen.platformAsset?.downloadUrl) {
          await shell.openExternal(chosen.url)
          this.handledVersions.add(chosen.version)
          this.setProgress({
            status: "opened_installer",
            version: chosen.version,
            percent: 100,
            message: `Открыта страница релиза v${chosen.version}`,
            releaseUrl: chosen.url,
          })
          return { ok: true, version: chosen.version, releaseUrl: chosen.url }
        }

        const downloadsDir = app.getPath("downloads")
        const destPath = join(downloadsDir, chosen.platformAsset.name)
        const alreadyDownloaded =
          existsSync(destPath) &&
          chosen.platformAsset.size > 1_000_000 &&
          (() => {
            try {
              return statSync(destPath).size === chosen.platformAsset!.size
            } catch {
              return false
            }
          })()
        if (!alreadyDownloaded) {
          await this.downloadFileWithProgress(
            chosen.platformAsset.downloadUrl,
            destPath,
            chosen.version,
            chosen.platformAsset.name,
            chosen.platformAsset.size,
            controller
          )
        }
        await shell.openPath(destPath)
        this.handledVersions.add(chosen.version)
        this.setProgress({
          status: "opened_installer",
          version: chosen.version,
          percent: 100,
          message: `Установщик v${chosen.version} скачан и открыт (${chosen.platformAsset.name})`,
          downloadedPath: destPath,
          releaseUrl: chosen.url,
        })
        return {
          ok: true,
          version: chosen.version,
          downloadedPath: destPath,
          releaseUrl: chosen.url,
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err)
        this.setProgress({
          status: "error",
          version: targetVersion ? parseTwoDigit(targetVersion).display : this.getClientVersion(),
          message: msg,
          error: msg,
        })
        return {
          ok: false,
          version: targetVersion ? parseTwoDigit(targetVersion).display : this.getClientVersion(),
          error: msg,
        }
      } finally {
        this.activeDownload = null
      }
    }

    const promise = run()
    this.activeDownload = {
      version: targetVersion ? parseTwoDigit(targetVersion).display : "",
      controller,
      promise,
    }
    return await promise
  }
}
