import { app, shell } from "electron"
import { createWriteStream, existsSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { pipeline } from "node:stream/promises"
import { Readable } from "node:stream"

export interface ClientUpdaterConfig {
  clientAutoUpdateEnabled: boolean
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
}

const DESKTOP_REPO = "lesgravity/Lessgravity"

function parseTwoDigit(raw: string): { major: number; minor: number; display: string } {
  const cleaned = String(raw || "0.0").trim().replace(/^v/i, "")
  const m = /^(\d+)(?:\.(\d+))?/.exec(cleaned)
  const major = m ? Number(m[1]) : 0
  const minor = m && m[2] !== undefined ? Number(m[2]) : 0
  return { major, minor, display: `${major}.${minor}` }
}

function pickPlatformAsset(
  assets: Array<{ name?: string; browser_download_url?: string; size?: number }>
): { name: string; downloadUrl: string; size: number } | null {
  const list = assets
    .filter((a) => a.name && a.browser_download_url)
    .map((a) => ({
      name: String(a.name),
      downloadUrl: String(a.browser_download_url),
      size: Number(a.size || 0),
    }))
  if (list.length === 0) return null

  const plat = process.platform
  const arch = process.arch

  if (plat === "darwin") {
    return (
      list.find((a) => a.name.endsWith(".dmg") && a.name.includes(arch === "arm64" ? "arm64" : "x64")) ||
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

export class DesktopUpdater {
  private readonly cfgPath: string

  constructor(userDataDir: string) {
    this.cfgPath = join(userDataDir, "updater-config.json")
  }

  getClientVersion(): string {
    return parseTwoDigit(app.getVersion()).display
  }

  getConfig(): ClientUpdaterConfig {
    if (!existsSync(this.cfgPath)) {
      return {
        clientAutoUpdateEnabled: true,
        pinnedClientVersion: "",
        lastCheckedAt: null,
      }
    }
    try {
      const parsed = JSON.parse(readFileSync(this.cfgPath, "utf8")) as Partial<ClientUpdaterConfig>
      return {
        clientAutoUpdateEnabled: parsed.clientAutoUpdateEnabled !== false,
        pinnedClientVersion: String(parsed.pinnedClientVersion || ""),
        lastCheckedAt: parsed.lastCheckedAt || null,
      }
    } catch {
      return {
        clientAutoUpdateEnabled: true,
        pinnedClientVersion: "",
        lastCheckedAt: null,
      }
    }
  }

  saveConfig(patch: Partial<ClientUpdaterConfig>): ClientUpdaterConfig {
    const next: ClientUpdaterConfig = {
      ...this.getConfig(),
      ...patch,
    }
    writeFileSync(this.cfgPath, JSON.stringify(next, null, 2), "utf8")
    return next
  }

  async listReleases(): Promise<DesktopReleaseInfo[]> {
    const res = await fetch(`https://api.github.com/repos/${DESKTOP_REPO}/releases?per_page=20`, {
      headers: {
        Accept: "application/vnd.github+json",
        "User-Agent": `Lessgravity-Desktop/${this.getClientVersion()}`,
      },
      signal: AbortSignal.timeout(12_000),
    })
    if (!res.ok) {
      throw new Error(`GitHub Releases API returned HTTP ${res.status}`)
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
      })
    }
    this.saveConfig({ lastCheckedAt: new Date().toISOString() })
    return out.sort((a, b) => (b.major - a.major) || (b.minor - a.minor))
  }

  /**
   * Downloads the platform installer for `targetVersion` (e.g. "2.1" or "latest") to the user's
   * Downloads folder and opens it directly, or falls back to opening the GitHub Release page.
   */
  async downloadAndOpenRelease(targetVersion?: string): Promise<{
    ok: boolean
    version: string
    downloadedPath?: string
    releaseUrl?: string
    error?: string
  }> {
    try {
      const releases = await this.listReleases()
      const cleanTarget = targetVersion ? parseTwoDigit(targetVersion).display : ""
      const chosen = cleanTarget
        ? releases.find((r) => r.version === cleanTarget) || releases.find((r) => r.major === parseTwoDigit(cleanTarget).major)
        : releases[0]

      if (!chosen) {
        const fallbackUrl = `https://github.com/${DESKTOP_REPO}/releases`
        await shell.openExternal(fallbackUrl)
        return {
          ok: true,
          version: cleanTarget || this.getClientVersion(),
          releaseUrl: fallbackUrl,
        }
      }

      if (!chosen.platformAsset?.downloadUrl) {
        await shell.openExternal(chosen.url)
        return { ok: true, version: chosen.version, releaseUrl: chosen.url }
      }

      const downloadsDir = app.getPath("downloads")
      const destPath = join(downloadsDir, chosen.platformAsset.name)
      const dlRes = await fetch(chosen.platformAsset.downloadUrl, {
        headers: { "User-Agent": `Lessgravity-Desktop/${this.getClientVersion()}` },
        redirect: "follow",
        signal: AbortSignal.timeout(180_000),
      })
      if (!dlRes.ok || !dlRes.body) {
        await shell.openExternal(chosen.url)
        return { ok: true, version: chosen.version, releaseUrl: chosen.url }
      }

      const readable = Readable.fromWeb(dlRes.body as unknown as import("node:stream/web").ReadableStream)
      await pipeline(readable, createWriteStream(destPath))
      await shell.openPath(destPath)
      return {
        ok: true,
        version: chosen.version,
        downloadedPath: destPath,
        releaseUrl: chosen.url,
      }
    } catch (err) {
      return {
        ok: false,
        version: targetVersion || this.getClientVersion(),
        error: err instanceof Error ? err.message : String(err),
      }
    }
  }
}
