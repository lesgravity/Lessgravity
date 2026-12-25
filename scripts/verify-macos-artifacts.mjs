import { execFileSync } from "node:child_process"
import { existsSync, mkdtempSync, readdirSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"

if (process.platform !== "darwin") {
  console.log("Skipping macOS artifact verification on non-darwin platform")
  process.exit(0)
}

const releaseDir = resolve(process.argv[2] || "release")
const expectedArch = process.argv[3] || "arm64"
const expectedVersion = process.env.LG_SHORT_VERSION || ""

function verifyAppBundle(appPath, label) {
  if (!existsSync(appPath)) {
    throw new Error(`[${label}] Lessgravity.app not found at ${appPath}`)
  }
  const mainBin = join(appPath, "Contents", "MacOS", "Lessgravity")
  if (!existsSync(mainBin)) {
    throw new Error(`[${label}] Main executable missing: ${mainBin}`)
  }
  const asarPath = join(appPath, "Contents", "Resources", "app.asar")
  if (!existsSync(asarPath)) {
    throw new Error(`[${label}] app.asar missing: ${asarPath}`)
  }

  // 1. Architecture check
  const archs = execFileSync("/usr/bin/lipo", ["-archs", mainBin], { encoding: "utf8" }).trim()
  if (!archs.split(/\s+/).includes(expectedArch)) {
    throw new Error(`[${label}] Expected arch "${expectedArch}", found "${archs}"`)
  }

  // 2. Version check in Info.plist
  const plistPath = join(appPath, "Contents", "Info.plist")
  const plistVer = execFileSync(
    "/usr/libexec/PlistBuddy",
    ["-c", "Print :CFBundleShortVersionString", plistPath],
    { encoding: "utf8" }
  ).trim()
  if (expectedVersion && plistVer !== expectedVersion) {
    throw new Error(`[${label}] Info.plist version mismatch: expected "${expectedVersion}", got "${plistVer}"`)
  }

  // 3. Strict deep code signature check (catches broken upstream Electron seals / pruned resources)
  execFileSync("/usr/bin/codesign", ["--verify", "--deep", "--strict", "--verbose=2", appPath], {
    stdio: "pipe",
  })

  // 4. Confirm the bundle is actually signed (not completely unsigned)
  const sigInfo = execFileSync("/usr/bin/codesign", ["-dv", appPath], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  })
  void sigInfo

  console.log(`  ✓ [${label}] Verified Lessgravity.app (arch=${archs}, version=${plistVer}, codesign=valid)`)
}

console.log(`Verifying macOS artifacts in ${releaseDir} (arch=${expectedArch}, version=${expectedVersion || "any"})...`)

// 1. Verify unpacked .app
const unpackedApp = join(releaseDir, `mac-${expectedArch}`, "Lessgravity.app")
if (existsSync(unpackedApp)) {
  verifyAppBundle(unpackedApp, "unpacked .app")
}

// 2. Verify produced .zip (what the in-app macOS updater downloads!)
const files = existsSync(releaseDir) ? readdirSync(releaseDir) : []
const zipFile = files.find((f) => f.endsWith(`-${expectedArch}.zip`))
if (!zipFile) {
  throw new Error(`Expected *-${expectedArch}.zip in ${releaseDir}, found: ${files.join(", ")}`)
}
const tmpExtract = mkdtempSync(join(tmpdir(), "lg-verify-zip-"))
try {
  execFileSync("/usr/bin/ditto", ["-xk", join(releaseDir, zipFile), tmpExtract], { stdio: "pipe" })
  verifyAppBundle(join(tmpExtract, "Lessgravity.app"), zipFile)
} finally {
  rmSync(tmpExtract, { recursive: true, force: true })
}

// 3. Verify produced .dmg (what users manually download & drag to /Applications!)
const dmgFile = files.find((f) => f.endsWith(`-${expectedArch}.dmg`))
if (!dmgFile) {
  throw new Error(`Expected *-${expectedArch}.dmg in ${releaseDir}, found: ${files.join(", ")}`)
}
const mountDir = mkdtempSync(join(tmpdir(), "lg-verify-dmg-"))
let mounted = false
try {
  execFileSync(
    "/usr/bin/hdiutil",
    ["attach", "-nobrowse", "-readonly", "-mountpoint", mountDir, join(releaseDir, dmgFile)],
    { stdio: "pipe" }
  )
  mounted = true
  verifyAppBundle(join(mountDir, "Lessgravity.app"), dmgFile)
} finally {
  if (mounted) {
    try {
      execFileSync("/usr/bin/hdiutil", ["detach", "-force", mountDir], { stdio: "pipe" })
    } catch {
      // ignore
    }
  }
  rmSync(mountDir, { recursive: true, force: true })
}

console.log("All macOS release artifacts passed strict signature & integrity checks!")
