import { execFileSync } from "node:child_process"
import { existsSync, lstatSync, readdirSync, statSync } from "node:fs"
import { join, resolve } from "node:path"
import { fileURLToPath } from "node:url"

const CODESIGN_BIN = "/usr/bin/codesign"
const XATTR_BIN = "/usr/bin/xattr"
const LIPO_BIN = "/usr/bin/lipo"
const FILE_BIN = "/usr/bin/file"

function isMachOFile(filePath) {
  try {
    const st = lstatSync(filePath)
    if (!st.isFile() || st.isSymbolicLink()) return false
    const out = execFileSync(FILE_BIN, ["-b", filePath], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] })
    return out.includes("Mach-O")
  } catch {
    return false
  }
}

function walkFiles(dir, onEntry) {
  if (!existsSync(dir)) return
  let entries = []
  try {
    entries = readdirSync(dir, { withFileTypes: true })
  } catch {
    return
  }
  for (const entry of entries) {
    const full = join(dir, entry.name)
    if (entry.isSymbolicLink()) continue
    onEntry(full, entry)
    if (entry.isDirectory()) {
      walkFiles(full, onEntry)
    }
  }
}

function codesignTarget(targetPath) {
  execFileSync(CODESIGN_BIN, ["--force", "--sign", "-", targetPath], {
    stdio: "pipe",
  })
}

/**
 * Cleanly ad-hoc signs a macOS Electron `.app` bundle bottom-up (inside-out) so
 * Apple Silicon Gatekeeper / AMFI never rejects it as damaged or invalidly sealed.
 *
 * Why bottom-up instead of only `codesign --deep`:
 * - Apple deprecated `--deep` and on macOS 15+ / 26 it can mis-seal nested frameworks/helpers
 *   or fail when extended attributes (`com.apple.FinderInfo`, `com.apple.provenance`) exist.
 * - Signing order:
 *   1. Strip all extended attributes (`xattr -cr`)
 *   2. Sign nested shared libraries (`.dylib`, `.so`, `.node`) and standalone Mach-O helpers
 *      (`chrome_crashpad_handler`, `ShipIt`, etc.)
 *   3. Sign `.framework` bundles
 *   4. Sign nested Helper `.app` bundles
 *   5. Sign the outer `.app` bundle
 *   6. Strictly verify with `codesign --verify --deep --strict --verbose=2`
 */
export function signMacAppAdhoc(appPath, opts = {}) {
  if (process.platform !== "darwin") return
  const resolvedApp = resolve(appPath)
  if (!existsSync(resolvedApp)) {
    throw new Error(`macOS app bundle not found: ${resolvedApp}`)
  }

  // 1. Clear all extended attributes / FinderInfo / quarantine detritus before signing
  try {
    execFileSync(XATTR_BIN, ["-cr", resolvedApp], { stdio: "pipe" })
  } catch {
    // non-fatal if no xattrs exist
  }

  const dylibs = []
  const helperBinaries = []
  const frameworks = []
  const nestedApps = []

  const contentsDir = join(resolvedApp, "Contents")
  walkFiles(contentsDir, (full, entry) => {
    if (entry.isDirectory()) {
      if (entry.name.endsWith(".framework")) {
        frameworks.push(full)
      } else if (entry.name.endsWith(".app")) {
        nestedApps.push(full)
      }
      return
    }
    if (!entry.isFile()) return
    const lower = entry.name.toLowerCase()
    if (lower.endsWith(".dylib") || lower.endsWith(".so") || lower.endsWith(".node")) {
      dylibs.push(full)
      return
    }
    // Catch standalone Mach-O executables inside Helpers/ or Squirrel Resources (e.g. chrome_crashpad_handler, ShipIt)
    if (
      full.includes("/Helpers/") ||
      entry.name === "ShipIt" ||
      entry.name === "chrome_crashpad_handler"
    ) {
      try {
        const mode = statSync(full).mode
        if ((mode & 0o111) !== 0 && isMachOFile(full)) {
          helperBinaries.push(full)
        }
      } catch {
        // ignore
      }
    }
  })

  // Sort deepest-first so inner nested bundles are always signed before parents
  const byDepthDesc = (a, b) => b.split("/").length - a.split("/").length
  dylibs.sort(byDepthDesc)
  helperBinaries.sort(byDepthDesc)
  frameworks.sort(byDepthDesc)
  nestedApps.sort(byDepthDesc)

  // 2. Sign shared libs & standalone Mach-O helpers
  for (const lib of dylibs) codesignTarget(lib)
  for (const bin of helperBinaries) codesignTarget(bin)

  // 3. Sign frameworks
  for (const fw of frameworks) codesignTarget(fw)

  // 4. Sign nested Helper .app bundles
  for (const helperApp of nestedApps) codesignTarget(helperApp)

  // 5. Sign outer .app bundle
  codesignTarget(resolvedApp)

  // 6. Strict deep verification
  execFileSync(CODESIGN_BIN, ["--verify", "--deep", "--strict", "--verbose=2", resolvedApp], {
    stdio: "pipe",
  })

  // 7. Optional architecture assertion on main Mach-O executable
  if (opts.expectedArch) {
    const macOsDir = join(resolvedApp, "Contents", "MacOS")
    const mainBins = existsSync(macOsDir) ? readdirSync(macOsDir) : []
    const mainBin = mainBins.length > 0 ? join(macOsDir, mainBins[0]) : null
    if (!mainBin || !existsSync(mainBin)) {
      throw new Error(`Main macOS executable not found in ${macOsDir}`)
    }
    const archs = execFileSync(LIPO_BIN, ["-archs", mainBin], { encoding: "utf8" }).trim()
    if (!archs.split(/\s+/).includes(opts.expectedArch)) {
      throw new Error(`Expected macOS arch "${opts.expectedArch}" in ${mainBin}, got "${archs}"`)
    }
  }

  return {
    dylibs: dylibs.length,
    helperBinaries: helperBinaries.length,
    frameworks: frameworks.length,
    nestedApps: nestedApps.length,
  }
}

// Allow running directly from CLI: `node scripts/sign-macos-adhoc.mjs /path/to/Lessgravity.app [arm64]`
const isMain = process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))
if (isMain) {
  const target = process.argv[2]
  const expectedArch = process.argv[3]
  if (!target) {
    console.error("Usage: node scripts/sign-macos-adhoc.mjs <path-to-.app> [expectedArch]")
    process.exit(1)
  }
  const summary = signMacAppAdhoc(target, { expectedArch })
  console.log(
    `Ad-hoc signed & verified ${target} (${summary.dylibs} dylibs, ${summary.helperBinaries} helpers, ${summary.frameworks} frameworks, ${summary.nestedApps} helper apps)`
  )
}
