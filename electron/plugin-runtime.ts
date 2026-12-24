import { execFile } from "node:child_process"
import { createHash } from "node:crypto"
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { promisify } from "node:util"
import { shell } from "electron"
import { etr } from "./i18n"

const execFileAsync = promisify(execFile)

export interface DesktopPluginAssetSpec {
  id: string
  label?: string
  kind: "vsix" | "zip" | "binary" | "file"
  url: string
  filename?: string
  sha256?: string
  extract?: boolean
}

export interface InstalledDesktopAssetRecord {
  id: string
  kind: "vsix" | "zip" | "binary" | "file"
  url: string
  path: string
  extractedDir: string | null
  sha256: string
  sizeBytes: number
  downloadedAt: string
}

export interface DesktopPluginAssetsStatus {
  pluginId: string
  assetsDir: string
  installed: InstalledDesktopAssetRecord[]
}

/**
 * Manages local Desktop-side plugin assets (e.g. VS Code `.vsix` extensions, helper binaries,
 * sidecar bundles) declared in a plugin's `manifest.desktop.assets`.
 * Stored cleanly inside `<userData>/plugin-assets/<pluginId>/`.
 */
export class DesktopPluginRuntime {
  private readonly rootDir: string

  constructor(userDataDir: string) {
    this.rootDir = join(userDataDir, "plugin-assets")
    mkdirSync(this.rootDir, { recursive: true })
  }

  private getPluginAssetsDir(pluginId: string): string {
    const safeId = String(pluginId || "unknown").replace(/[^a-zA-Z0-9_-]/g, "_")
    return join(this.rootDir, safeId)
  }

  private getStatePath(pluginId: string): string {
    return join(this.getPluginAssetsDir(pluginId), "assets-state.json")
  }

  getAssetsStatus(pluginId: string): DesktopPluginAssetsStatus {
    const assetsDir = this.getPluginAssetsDir(pluginId)
    const statePath = this.getStatePath(pluginId)
    let installed: InstalledDesktopAssetRecord[] = []
    if (existsSync(statePath)) {
      try {
        const parsed = JSON.parse(readFileSync(statePath, "utf8")) as InstalledDesktopAssetRecord[]
        if (Array.isArray(parsed)) {
          installed = parsed.filter((item) => item && typeof item.path === "string" && existsSync(item.path))
        }
      } catch {
        installed = []
      }
    }
    return { pluginId, assetsDir, installed }
  }

  async installAssets(
    pluginId: string,
    assets: DesktopPluginAssetSpec[]
  ): Promise<{ ok: boolean; status: DesktopPluginAssetsStatus; error?: string }> {
    const assetsDir = this.getPluginAssetsDir(pluginId)
    mkdirSync(assetsDir, { recursive: true })
    const prev = this.getAssetsStatus(pluginId)
    const byId = new Map<string, InstalledDesktopAssetRecord>(prev.installed.map((x) => [x.id, x]))

    try {
      for (const spec of assets || []) {
        if (!spec || !/^https?:\/\//i.test(String(spec.url || ""))) {
          throw new Error(
            etr(
              `Некорректный URL ассета: ${spec?.id || "unknown"}`,
              `Invalid asset URL: ${spec?.id || "unknown"}`
            )
          )
        }
        const rawName = String(
          spec.filename ||
            spec.url.split("/").pop()?.split("?")[0] ||
            `${spec.id}.${spec.kind === "vsix" ? "vsix" : spec.kind === "zip" ? "zip" : "bin"}`
        )
        const safeName = rawName.replace(/[^a-zA-Z0-9._-]+/g, "_").slice(0, 120) || `${spec.id}.bin`
        const destPath = join(assetsDir, safeName)

        const res = await fetch(spec.url, {
          headers: { "User-Agent": "Lessgravity-Desktop" },
          signal: AbortSignal.timeout(90_000),
        })
        if (!res.ok) {
          throw new Error(
            etr(`Не удалось скачать ${safeName}: HTTP ${res.status}`, `Failed to download ${safeName}: HTTP ${res.status}`)
          )
        }
        const buf = Buffer.from(await res.arrayBuffer())
        if (buf.byteLength > 200 * 1024 * 1024) {
          throw new Error(
            etr(
              `Файл ${safeName} превышает лимит безопасности 200 МБ`,
              `File ${safeName} exceeds the 200 MB safety limit`
            )
          )
        }
        const digest = createHash("sha256").update(buf).digest("hex")
        const expected = String(spec.sha256 || "").trim().toLowerCase()
        if (expected && digest !== expected) {
          throw new Error(
            etr(
              `Контрольная сумма SHA-256 не совпала для ${safeName}`,
              `SHA-256 checksum mismatch for ${safeName}`
            )
          )
        }
        writeFileSync(destPath, buf)

        let extractedDir: string | null = null
        if (spec.extract === true || spec.kind === "vsix" || spec.kind === "zip") {
          const targetDir = join(assetsDir, `${spec.id}_extracted`)
          rmSync(targetDir, { recursive: true, force: true })
          mkdirSync(targetDir, { recursive: true })
          try {
            if (process.platform === "win32") {
              await execFileAsync(
                "powershell.exe",
                [
                  "-NoProfile",
                  "-Command",
                  `Expand-Archive -LiteralPath '${destPath.replace(/'/g, "''")}' -DestinationPath '${targetDir.replace(/'/g, "''")}' -Force`,
                ],
                { timeout: 45_000 }
              )
            } else {
              await execFileAsync("unzip", ["-oq", destPath, "-d", targetDir], { timeout: 45_000 })
            }
            extractedDir = targetDir
          } catch {
            extractedDir = null
          }
        }

        byId.set(spec.id, {
          id: spec.id,
          kind: spec.kind,
          url: spec.url,
          path: destPath,
          extractedDir,
          sha256: digest,
          sizeBytes: buf.byteLength,
          downloadedAt: new Date().toISOString(),
        })
      }

      const nextInstalled = Array.from(byId.values())
      writeFileSync(this.getStatePath(pluginId), JSON.stringify(nextInstalled, null, 2), "utf8")
      return {
        ok: true,
        status: { pluginId, assetsDir, installed: nextInstalled },
      }
    } catch (err) {
      return {
        ok: false,
        status: this.getAssetsStatus(pluginId),
        error: err instanceof Error ? err.message : String(err),
      }
    }
  }

  removeAssets(pluginId: string): boolean {
    const dir = this.getPluginAssetsDir(pluginId)
    if (!existsSync(dir)) return true
    rmSync(dir, { recursive: true, force: true })
    return true
  }

  async openAssetsDir(pluginId: string): Promise<boolean> {
    const dir = this.getPluginAssetsDir(pluginId)
    mkdirSync(dir, { recursive: true })
    await shell.openPath(dir)
    return true
  }
}
