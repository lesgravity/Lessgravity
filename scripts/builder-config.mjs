import { existsSync, readdirSync, readFileSync, rmSync } from "node:fs"
import { join, resolve } from "node:path"
import { signMacAppAdhoc } from "./sign-macos-adhoc.mjs"

const pkg = JSON.parse(readFileSync(resolve("package.json"), "utf8"))
const parts = String(pkg.version || "2.0.0").split(".")
const shortVersion =
  process.env.LG_SHORT_VERSION || `${parts[0] || "2"}.${parts[1] || "0"}`

const KEEP_MAC_LOCALES = new Set(["en.lproj", "en_GB.lproj", "ru.lproj", "Base.lproj"])

const ARCH_NAME_BY_ENUM = {
  0: "ia32",
  1: "x64",
  2: "armv7l",
  3: "arm64",
  4: "universal",
}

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

    // Re-seal the macOS bundle bottom-up (inside-out) with a valid ad-hoc signature whenever
    // electron-builder is not signing with an Apple Developer ID certificate.
    // Without this, renaming Electron.app, updating Info.plist/app.asar, and pruning .lproj leaves
    // Electron's upstream signature broken, causing macOS on Apple Silicon to reject builds as "damaged".
    const macOpts = context.packager?.platformSpecificBuildOptions || {}
    const willSignWithCert = Boolean(process.env.CSC_LINK) && macOpts.identity !== null
    if (process.platform === "darwin" && !willSignWithCert && existsSync(appPath)) {
      const expectedArch = ARCH_NAME_BY_ENUM[context.arch]
      const stats = signMacAppAdhoc(appPath, {
        expectedArch: expectedArch && expectedArch !== "universal" ? expectedArch : undefined,
      })
      console.log(
        `  • ad-hoc signed & strictly verified ${appName} (${stats.dylibs} dylibs, ${stats.helperBinaries} helpers, ${stats.frameworks} frameworks, ${stats.nestedApps} helper apps)`
      )
    }
  },
}
