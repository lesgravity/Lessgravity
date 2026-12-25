import { execSync, spawnSync } from "node:child_process"
import { mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { resolve } from "node:path"

const pkg = JSON.parse(readFileSync(resolve("package.json"), "utf8"))
const parts = String(pkg.version || "2.0.0").split(".")
const isCiBuild = Boolean(process.env.CI || process.env.GITHUB_ACTIONS)

let shortVersion =
  process.env.LG_SHORT_VERSION || `${parts[0] || "2"}.${parts[1] || "0"}`

// On local developer/test builds, ensure shortVersion is at least as high as the latest vMAJOR.* git tag
// so an older package.json never makes the updater think the local build is outdated!
let gitSha = ""
try {
  gitSha = execSync("git rev-parse --short HEAD", { encoding: "utf8" }).trim()
} catch {
  gitSha = ""
}

if (!isCiBuild && !process.env.LG_SHORT_VERSION) {
  const baseMaj = Number.parseInt(parts[0] || "2", 10) || 2
  let maxMinor = Number.parseInt(parts[1] || "0", 10) || 0
  try {
    const rawTags = execSync(`git tag --list "v${baseMaj}.*"`, { encoding: "utf8" })
    for (const line of rawTags.split(/\r?\n/)) {
      const m = /^v(\d+)\.(\d+)/.exec(line.trim())
      if (m && Number(m[1]) === baseMaj) {
        const min = Number(m[2])
        if (Number.isFinite(min) && min > maxMinor) maxMinor = min
      }
    }
  } catch {
    // ignore if git tags unavailable
  }
  shortVersion = `${baseMaj}.${maxMinor}`
}

// Stamp build metadata inside dist-electron/ so DesktopUpdater knows when it is running a local/test build
// and NEVER auto-overwrites/downgrades it with an older GitHub release!
try {
  mkdirSync(resolve("dist-electron"), { recursive: true })
  writeFileSync(
    resolve("dist-electron", "build-meta.json"),
    JSON.stringify(
      {
        localDevBuild: !isCiBuild,
        version: shortVersion,
        gitSha,
        builtAt: new Date().toISOString(),
      },
      null,
      2
    ) + "\n",
    "utf8"
  )
} catch {
  // non-fatal
}

const isWin = process.platform === "win32"
const bin = isWin ? "npx.cmd" : "npx"
const args = [
  "electron-builder",
  "--config",
  "scripts/builder-config.mjs",
  ...process.argv.slice(2),
]
const res = spawnSync(bin, args, {
  stdio: "inherit",
  shell: isWin,
  env: {
    ...process.env,
    LG_SHORT_VERSION: shortVersion,
    CSC_IDENTITY_AUTO_DISCOVERY:
      process.env.CSC_IDENTITY_AUTO_DISCOVERY ?? "false",
  },
})
process.exit(res.status ?? 1)
