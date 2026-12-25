import { execFileSync } from "node:child_process"
import { existsSync, readdirSync, readFileSync, rmSync } from "node:fs"
import { join, resolve } from "node:path"

const pkg = JSON.parse(readFileSync(resolve("package.json"), "utf8"))
const parts = String(pkg.version || "2.0.0").split(".")
const shortVersion =
  process.env.LG_SHORT_VERSION || `${parts[0] || "2"}.${parts[1] || "0"}`

const KEEP_MAC_LOCALES = new Set(["en.lproj", "en_GB.lproj", "ru.lproj", "Base.lproj"])

// Use a JS config instead of `-c.mac.bundleShortVersion=...` CLI flags because yargs
// coerces numeric-looking strings like "2.10" into float 2.1, corrupting Info.plist.
export default {
  extends: "./electron-builder.yml",
  buildVersion: String(shortVersion),
  mac: {
    bundleShortVersion: String(shortVersion),
    bundleVersion: String(shortVersion),
  },
  async afterPack(context) {
    // Electron ships ~42 MB of 55 Chromium locale bundles inside Electron Framework.framework/Resources
    // on macOS even when `electronLanguages` is set. Prune everything outside en/ru before signing!
    if (context.electronPlatformName !== "darwin") return
    const appName = `${context.packager.appInfo.productFilename}.app`
    const appPath = join(context.appOutDir, appName)
    const fwResDir = join(
      appPath,
      "Contents",
      "Frameworks",
      "Electron Framework.framework",
      "Versions",
      "A",
      "Resources"
    )
    if (existsSync(fwResDir)) {
      let removed = 0
      for (const entry of readdirSync(fwResDir, { withFileTypes: true })) {
        if (entry.isDirectory() && entry.name.endsWith(".lproj") && !KEEP_MAC_LOCALES.has(entry.name)) {
          rmSync(join(fwResDir, entry.name), { recursive: true, force: true })
          removed++
        }
      }
      if (removed > 0) {
        console.log(`  • pruned ${removed} unused Electron Framework macOS locale bundles (kept en/ru)`)
      }
    }

    // Re-seal the macOS bundle with a valid ad-hoc signature when no Apple Developer ID cert is configured.
    // Without this, renaming Electron.app, updating Info.plist/app.asar, and pruning .lproj leaves Electron's
    // upstream signature broken ("code has no resources but signature indicates they must be present"), which
    // causes macOS Gatekeeper on Apple Silicon to reject downloaded builds as "damaged".
    if (process.platform === "darwin" && !process.env.CSC_LINK && existsSync(appPath)) {
      execFileSync("/usr/bin/codesign", ["--force", "--deep", "--sign", "-", appPath], {
        stdio: "pipe",
      })
      execFileSync("/usr/bin/codesign", ["--verify", "--deep", "--strict", appPath], {
        stdio: "pipe",
      })
      console.log(`  • ad-hoc signed & verified ${appName}`)
    }
  },
}
