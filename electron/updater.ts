import { app, Notification, shell } from "electron"
import { etr } from "./i18n"
import { execFile, spawn } from "node:child_process"
import {
  accessSync,
  chmodSync,
  constants as fsConstants,
  createWriteStream,
  existsSync,
  mkdirSync,
  readdirSync,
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
  isLocalDevBuild?: boolean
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
  return `${(bytes / (1024 * 1024)).toFixed(1)} ${etr("МБ", "MB")}`
}

interface StagedUpdateRecord {
  kind: "mac_app" | "linux_appimage"
  version: string
  stagedPath: string
  targetPath: string
  stageDir: string
  releaseUrl?: string
  createdAt: string
}

function compareTwoDigit(a: string, b: string): number {
  const pa = parseTwoDigit(a)
  const pb = parseTwoDigit(b)
  if (pa.major !== pb.major) return pa.major - pb.major
  return pa.minor - pb.minor
}

export class DesktopUpdater {
  private readonly cfgPath: string
  private readonly stagedRootDir: string
  private readonly stagedMetaPath: string
  private readonly progressListeners = new Set<(p: ClientUpdateProgress) => void>()
  private cachedReleasesEtag: { etag: string; releases: DesktopReleaseInfo[] } | null = null
  private stagedUpdate: StagedUpdateRecord | null = null
  private appliedOnExit = false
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
  private readonly localDevBuild: boolean

  constructor(userDataDir: string) {
    this.cfgPath = join(userDataDir, "updater-config.json")
    this.stagedRootDir = join(userDataDir, "staged-updates")
    this.stagedMetaPath = join(this.stagedRootDir, "pending.json")
    this.localDevBuild = this.detectLocalDevBuild()
    this.cleanupAndHydrateStagedOnBoot()
  }

  private detectLocalDevBuild(): boolean {
    if (!app.isPackaged) return true
    try {
      const metaPath = join(__dirname, "build-meta.json")
      if (!existsSync(metaPath)) return false
      const parsed = JSON.parse(readFileSync(metaPath, "utf8")) as { localDevBuild?: boolean }
      return Boolean(parsed?.localDevBuild)
    } catch {
      return false
    }
  }

  isLocalDevBuild(): boolean {
    return this.localDevBuild
  }

  hasStagedUpdate(): boolean {
    return Boolean(
      this.stagedUpdate &&
        existsSync(this.stagedUpdate.stagedPath) &&
        existsSync(this.stagedUpdate.targetPath)
    )
  }

  private cleanupAndHydrateStagedOnBoot(): void {
    // 1. Clean up any leftover `.prev-backup` next to the current macOS bundle (from older in-place swaps)
    try {
      const macBundle = detectCurrentMacAppBundle()
      if (macBundle && !resolve(process.execPath).includes(".prev-backup")) {
        const leftoverBackup = `${macBundle}.prev-backup`
        if (existsSync(leftoverBackup)) {
          rmSync(leftoverBackup, { recursive: true, force: true })
        }
      }
    } catch {
      // non-fatal (e.g. owned by root/admin)
    }

    // 2. Restore or prune any pending staged update in userData/staged-updates
    try {
      if (!existsSync(this.stagedMetaPath)) return
      // Local/test builds MUST NEVER auto-apply or keep stale GitHub staged updates (prevents accidental downgrade!)
      if (this.localDevBuild) {
        rmSync(this.stagedRootDir, { recursive: true, force: true })
        this.stagedUpdate = null
        return
      }
      const parsed = JSON.parse(readFileSync(this.stagedMetaPath, "utf8")) as StagedUpdateRecord
      const curVer = this.getClientVersion()
      let currentBundleNewerThanStaged = false
      try {
        const asarPath = app.isPackaged ? join(process.resourcesPath, "app.asar") : ""
        const stagedTs = parsed?.createdAt ? Date.parse(parsed.createdAt) : NaN
        if (asarPath && existsSync(asarPath) && Number.isFinite(stagedTs)) {
          if (statSync(asarPath).mtimeMs > stagedTs + 2_000) {
            currentBundleNewerThanStaged = true
          }
        }
      } catch {
        // ignore stat errors
      }
      const valid =
        parsed &&
        !currentBundleNewerThanStaged &&
        typeof parsed.version === "string" &&
        typeof parsed.stagedPath === "string" &&
        typeof parsed.targetPath === "string" &&
        existsSync(parsed.stagedPath) &&
        existsSync(parsed.targetPath) &&
        compareTwoDigit(parsed.version, curVer) > 0

      if (!valid) {
        rmSync(this.stagedRootDir, { recursive: true, force: true })
        this.stagedUpdate = null
        return
      }

      this.stagedUpdate = parsed
      this.handledVersions.add(parsed.version)
      this.progress = {
        status: "ready_to_relaunch",
        version: parsed.version,
        receivedBytes: 0,
        totalBytes: 0,
        percent: 100,
        message: etr(
          `Версия v${parsed.version} готова к установке! Перезапустите приложение.`,
          `Version v${parsed.version} is ready to install! Restart the app.`
        ),
        downloadedPath: parsed.stagedPath,
        releaseUrl: parsed.releaseUrl,
      }
    } catch {
      try {
        rmSync(this.stagedRootDir, { recursive: true, force: true })
      } catch {
        // ignore
      }
    }
  }

  private isMacTargetDirectlyWritable(targetPath: string): boolean {
    try {
      const parent = dirname(targetPath)
      const probe = join(parent, `.lg-write-probe-${process.pid}-${Date.now()}`)
      mkdirSync(probe)
      rmSync(probe, { recursive: true, force: true })
      accessSync(targetPath, fsConstants.W_OK)
      const backupPath = `${targetPath}.prev-backup`
      if (existsSync(backupPath)) {
        accessSync(backupPath, fsConstants.W_OK)
      }
      return true
    } catch {
      return false
    }
  }

  private buildMacDeferredSwapScript(
    staged: StagedUpdateRecord,
    opts: { pid: number; relaunch: boolean }
  ): string {
    const targetParent = dirname(staged.targetPath)
    const backupPath = `${staged.targetPath}.prev-backup`
    const tempSibling = join(targetParent, `.Lessgravity-update-${Date.now()}.app`)
    const parts = [
      `PID=${Math.max(1, Math.floor(opts.pid))}`,
      `SRC=${posixShellQuote(staged.stagedPath)}`,
      `DST=${posixShellQuote(staged.targetPath)}`,
      `BAK=${posixShellQuote(backupPath)}`,
      `TMP=${posixShellQuote(tempSibling)}`,
      `STAGE_ROOT=${posixShellQuote(this.stagedRootDir)}`,
      `i=0; while kill -0 "$PID" 2>/dev/null && [ $i -lt 150 ]; do sleep 0.1; i=$((i+1)); done`,
      `if [ -d "$SRC" ]; then`,
      `  rm -rf "$BAK" "$TMP" 2>/dev/null || true`,
      `  if /usr/bin/ditto "$SRC" "$TMP"; then`,
      `    if mv "$DST" "$BAK" 2>/dev/null; then`,
      `      if mv "$TMP" "$DST" 2>/dev/null; then`,
      `        rm -rf "$BAK" "$STAGE_ROOT" 2>/dev/null || true`,
      `        /usr/bin/xattr -cr "$DST" 2>/dev/null || true`,
      `        if ! /usr/bin/codesign --verify --deep --strict "$DST" 2>/dev/null; then`,
      `          /usr/bin/codesign --force --deep --sign - "$DST" 2>/dev/null || true`,
      `        fi`,
      `      else`,
      `        mv "$BAK" "$DST" 2>/dev/null || true`,
      `        rm -rf "$TMP" 2>/dev/null || true`,
      `      fi`,
      `    else`,
      `      rm -rf "$TMP" 2>/dev/null || true`,
      `    fi`,
      `  else`,
      `    rm -rf "$TMP" 2>/dev/null || true`,
      `  fi`,
      `fi`,
    ]
    if (opts.relaunch) {
      parts.push(`/usr/bin/open "$DST"`)
    }
    return parts.join("\n")
  }

  private buildLinuxDeferredSwapScript(
    staged: StagedUpdateRecord,
    opts: { pid: number; relaunch: boolean }
  ): string {
    const parts = [
      `PID=${Math.max(1, Math.floor(opts.pid))}`,
      `SRC=${posixShellQuote(staged.stagedPath)}`,
      `DST=${posixShellQuote(staged.targetPath)}`,
      `STAGE_ROOT=${posixShellQuote(this.stagedRootDir)}`,
      `i=0; while kill -0 "$PID" 2>/dev/null && [ $i -lt 150 ]; do sleep 0.1; i=$((i+1)); done`,
      `if [ -f "$SRC" ]; then`,
      `  chmod +x "$SRC" 2>/dev/null || true`,
      `  mv -f "$SRC" "$DST" 2>/dev/null && rm -rf "$STAGE_ROOT" 2>/dev/null || true`,
      `fi`,
    ]
    if (opts.relaunch) {
      parts.push(`nohup "$DST" >/dev/null 2>&1 &`)
    }
    return parts.join("\n")
  }

  /**
   * Silently applies a staged update after the process exits on user Quit (Cmd+Q / Tray Quit).
   * Only runs when no OS admin dialog is needed so quitting is never interrupted.
   */
  applyStagedUpdateSilentlyOnQuit(): void {
    if (this.localDevBuild) return
    if (this.appliedOnExit || !this.hasStagedUpdate() || !this.stagedUpdate) return
    const staged = this.stagedUpdate
    try {
      if (staged.kind === "mac_app") {
        if (!this.isMacTargetDirectlyWritable(staged.targetPath)) return
        const script = this.buildMacDeferredSwapScript(staged, { pid: process.pid, relaunch: false })
        const child = spawn("/bin/sh", ["-c", script], { detached: true, stdio: "ignore" })
        child.unref()
        this.appliedOnExit = true
      } else if (staged.kind === "linux_appimage") {
        const script = this.buildLinuxDeferredSwapScript(staged, { pid: process.pid, relaunch: false })
        const child = spawn("/bin/sh", ["-c", script], { detached: true, stdio: "ignore" })
        child.unref()
        this.appliedOnExit = true
      }
    } catch {
      // non-fatal on quit
    }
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
            title: etr("Lessgravity — доступно обновление", "Lessgravity — Update Available"),
            body: etr(
              `Версия v${snapshot.version} скачана и готова. Перезапустите приложение, чтобы применить обновление.`,
              `Version v${snapshot.version} is downloaded and ready. Restart the app to apply the update.`
            ),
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
        clientAutoUpdateEnabled: !this.localDevBuild,
        clientAutoUpdatePolicy: this.localDevBuild ? "manual" : "incompatible_only",
        pinnedClientVersion: "",
        lastCheckedAt: null,
        isLocalDevBuild: this.localDevBuild,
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
        isLocalDevBuild: this.localDevBuild,
      }
    } catch {
      return {
        clientAutoUpdateEnabled: !this.localDevBuild,
        clientAutoUpdatePolicy: this.localDevBuild ? "manual" : "incompatible_only",
        pinnedClientVersion: "",
        lastCheckedAt: null,
        isLocalDevBuild: this.localDevBuild,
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
    if (this.localDevBuild) return null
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
      throw new Error(etr(`GitHub Atom feed вернул HTTP ${res.status}`, `GitHub Atom feed returned HTTP ${res.status}`))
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
      throw new Error(etr("GitHub Atom feed не содержит релизов", "GitHub Atom feed contains no releases"))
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
        throw new Error(
          etr(`GitHub Releases API вернул HTTP ${res.status}`, `GitHub Releases API returned HTTP ${res.status}`)
        )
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
    this.activeDownload.controller.abort(
      new Error(etr("Загрузка отменена пользователем", "Download cancelled by user"))
    )
    return true
  }

  async relaunchApp(onBeforeExit?: () => void): Promise<boolean> {
    if (this.hasStagedUpdate() && this.stagedUpdate) {
      const staged = this.stagedUpdate
      if (staged.kind === "mac_app") {
        const script = this.buildMacDeferredSwapScript(staged, { pid: process.pid, relaunch: true })
        if (this.isMacTargetDirectlyWritable(staged.targetPath)) {
          try {
            const child = spawn("/bin/sh", ["-c", script], { detached: true, stdio: "ignore" })
            child.unref()
            this.appliedOnExit = true
            onBeforeExit?.()
            app.exit(0)
            return true
          } catch {
            // fall through to elevated macOS prompt below
          }
        }

        // Needs macOS Touch ID / administrator password to replace `/Applications/Lessgravity.app`.
        // Spawns a detached root subshell waiting for our PID BEFORE we call app.exit(0), so if
        // the user cancels Touch ID the running app stays open cleanly!
        try {
          const detachedRootCmd = `nohup /bin/sh -c ${posixShellQuote(script)} >/dev/null 2>&1 &`
          const appleScript = `do shell script ${appleScriptStringLiteral(detachedRootCmd)} with prompt ${appleScriptStringLiteral(
            etr(`Установка обновления Lessgravity v${staged.version}`, `Install Lessgravity v${staged.version} update`)
          )} with administrator privileges`
          await execFileAsync("/usr/bin/osascript", ["-e", appleScript], { timeout: 180_000 })
          this.appliedOnExit = true
          onBeforeExit?.()
          app.exit(0)
          return true
        } catch (err) {
          if (isMacAuthCanceledError(err)) {
            return false
          }
          // Fall through to normal relaunch if elevation failed unexpectedly
        }
      } else if (staged.kind === "linux_appimage") {
        try {
          const script = this.buildLinuxDeferredSwapScript(staged, { pid: process.pid, relaunch: true })
          const child = spawn("/bin/sh", ["-c", script], { detached: true, stdio: "ignore" })
          child.unref()
          this.appliedOnExit = true
          onBeforeExit?.()
          app.exit(0)
          return true
        } catch {
          // fallback below
        }
      }
    }

    const macBundle = detectCurrentMacAppBundle()
    if (macBundle) {
      try {
        const pid = process.pid
        const child = spawn(
          "/bin/sh",
          [
            "-c",
            `i=0; while kill -0 ${pid} 2>/dev/null && [ $i -lt 50 ]; do sleep 0.1; i=$((i+1)); done; /usr/bin/open "$1"`,
            "_",
            macBundle,
          ],
          { detached: true, stdio: "ignore" }
        )
        child.unref()
        onBeforeExit?.()
        app.exit(0)
        return true
      } catch {
        // fallback to Electron relaunch below
      }
    }
    onBeforeExit?.()
    app.relaunch({ execPath: process.execPath })
    app.exit(0)
    return true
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
        controller.abort(
          new Error(
            etr(
              "Нет ответа от GitHub более 60 сек. Проверьте интернет или прокси.",
              "No response from GitHub for over 60s. Check your internet connection or proxy."
            )
          )
        )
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
        throw new Error(
          etr(
            `Не удалось скачать файл релиза (HTTP ${res.status})`,
            `Failed to download release asset (HTTP ${res.status})`
          )
        )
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
                        ? etr(
                            `Загрузка v${version}: ${pct}% (${formatMb(received)} / ${formatMb(contentLen)})`,
                            `Downloading v${version}: ${pct}% (${formatMb(received)} / ${formatMb(contentLen)})`
                          )
                        : etr(`Загрузка v${version}: ${formatMb(received)}`, `Downloading v${version}: ${formatMb(received)}`),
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
   * Extracts and verifies the downloaded macOS `.zip` update into `<userData>/staged-updates/`
   * WITHOUT touching the currently running `.app` bundle on disk!
   *
   * CRITICAL: Replacing `/Applications/Lessgravity.app` while Electron is still running
   * corrupts Electron's cached `app.asar` byte offsets — causing `SyntaxError: Unexpected token`
   * on lazy React chunks (`SettingsModal`, etc.) and raw binary garbage on page reload.
   * Staging the update keeps the running app 100% intact; the atomic swap executes only after
   * the current process exits during `relaunchApp()` or clean Quit.
   */
  private async stageMacZipUpdate(
    zipPath: string,
    currentAppBundle: string,
    version: string,
    releaseUrl?: string
  ): Promise<StagedUpdateRecord> {
    this.setProgress({
      status: "installing",
      version,
      percent: 100,
      message: etr(`Подготовка обновления v${version}...`, `Preparing update v${version}...`),
    })
    mkdirSync(this.stagedRootDir, { recursive: true })
    const stageDir = join(this.stagedRootDir, `v${version}-${Date.now()}`)
    mkdirSync(stageDir, { recursive: true })

    try {
      await execFileAsync("/usr/bin/ditto", ["-xk", zipPath, stageDir], { timeout: 120_000 })
      const extractedApp = join(stageDir, "Lessgravity.app")
      if (!existsSync(join(extractedApp, "Contents", "MacOS", "Lessgravity"))) {
        throw new Error(
          etr("Архив обновления не содержит Lessgravity.app", "Update archive does not contain Lessgravity.app")
        )
      }
      try {
        await execFileAsync("/usr/bin/xattr", ["-cr", extractedApp], {
          timeout: 15_000,
        })
      } catch {
        // non-fatal
      }
      // Ensure the extracted macOS bundle has a valid signature (repairs older unsigned GitHub releases).
      try {
        await execFileAsync("/usr/bin/codesign", ["--verify", "--deep", "--strict", extractedApp], {
          timeout: 20_000,
        })
      } catch {
        try {
          await execFileAsync("/usr/bin/codesign", ["--force", "--deep", "--sign", "-", extractedApp], {
            timeout: 30_000,
          })
          await execFileAsync("/usr/bin/codesign", ["--verify", "--deep", "--strict", extractedApp], {
            timeout: 20_000,
          })
        } catch {
          // non-fatal
        }
      }

      // Prune any older staged update folders before saving pending.json
      for (const entry of readdirSync(this.stagedRootDir, { withFileTypes: true })) {
        const full = join(this.stagedRootDir, entry.name)
        if (full !== stageDir && full !== this.stagedMetaPath) {
          try {
            rmSync(full, { recursive: true, force: true })
          } catch {
            // ignore
          }
        }
      }

      const record: StagedUpdateRecord = {
        kind: "mac_app",
        version,
        stagedPath: extractedApp,
        targetPath: currentAppBundle,
        stageDir,
        releaseUrl,
        createdAt: new Date().toISOString(),
      }
      writeFileSync(this.stagedMetaPath, JSON.stringify(record, null, 2), "utf8")
      this.stagedUpdate = record
      return record
    } catch (err) {
      try {
        rmSync(stageDir, { recursive: true, force: true })
      } catch {
        // ignore
      }
      throw err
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
          message: etr("Поиск релиза на GitHub...", "Checking GitHub releases..."),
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
            message: etr("Открыта страница релизов GitHub", "Opened GitHub releases page"),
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

        // 1. macOS staged update via .zip asset (NEVER overwrites the running .app bundle while live,
        // so Electron's cached app.asar offsets stay 100% valid until relaunch / clean quit!)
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
            const staged = await this.stageMacZipUpdate(tmpZip, macBundle, chosen.version, chosen.url)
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
              message: etr(
                `Версия v${chosen.version} готова к установке! Перезапустите приложение.`,
                `Version v${chosen.version} is ready to install! Restart the app.`
              ),
              downloadedPath: staged.stagedPath,
              releaseUrl: chosen.url,
            })
            return {
              ok: true,
              version: chosen.version,
              installedInPlace: true,
              readyToRelaunch: true,
              downloadedPath: staged.stagedPath,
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
            if (
              existsSync(macBundle) &&
              /отменена|Не удалось установить|Архив обновления|cancelled|Update archive/i.test(msg)
            ) {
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

        // 2. Linux AppImage staged update (swaps cleanly after PID exit on relaunch/quit)
        const appImagePath = process.platform === "linux" ? process.env.APPIMAGE : undefined
        if (
          appImagePath &&
          existsSync(appImagePath) &&
          chosen.platformAsset?.name.endsWith(".AppImage") &&
          chosen.platformAsset.downloadUrl
        ) {
          mkdirSync(this.stagedRootDir, { recursive: true })
          const stageDir = join(this.stagedRootDir, `v${chosen.version}-${Date.now()}`)
          mkdirSync(stageDir, { recursive: true })
          const stagedAppImage = join(stageDir, "Lessgravity.AppImage")
          await this.downloadFileWithProgress(
            chosen.platformAsset.downloadUrl,
            stagedAppImage,
            chosen.version,
            chosen.platformAsset.name,
            chosen.platformAsset.size,
            controller
          )
          chmodSync(stagedAppImage, 0o755)
          const record: StagedUpdateRecord = {
            kind: "linux_appimage",
            version: chosen.version,
            stagedPath: stagedAppImage,
            targetPath: appImagePath,
            stageDir,
            releaseUrl: chosen.url,
            createdAt: new Date().toISOString(),
          }
          writeFileSync(this.stagedMetaPath, JSON.stringify(record, null, 2), "utf8")
          this.stagedUpdate = record
          this.handledVersions.add(chosen.version)
          this.setProgress({
            status: "ready_to_relaunch",
            version: chosen.version,
            percent: 100,
            message: etr(
              `Версия v${chosen.version} готова к установке! Перезапустите приложение.`,
              `Version v${chosen.version} is ready to install! Restart the app.`
            ),
            downloadedPath: stagedAppImage,
            releaseUrl: chosen.url,
          })
          return {
            ok: true,
            version: chosen.version,
            installedInPlace: true,
            readyToRelaunch: true,
            downloadedPath: stagedAppImage,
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
            message: etr(
              `Открыта страница релиза v${chosen.version}`,
              `Opened release page for v${chosen.version}`
            ),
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
          message: etr(
            `Установщик v${chosen.version} скачан и открыт (${chosen.platformAsset.name})`,
            `Installer v${chosen.version} downloaded and opened (${chosen.platformAsset.name})`
          ),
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
