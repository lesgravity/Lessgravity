import { spawnSync } from "node:child_process"
import { readFileSync } from "node:fs"
import { resolve } from "node:path"

const pkg = JSON.parse(readFileSync(resolve("package.json"), "utf8"))
const parts = String(pkg.version || "2.0.0").split(".")
const shortVersion =
  process.env.LG_SHORT_VERSION || `${parts[0] || "2"}.${parts[1] || "0"}`

const isWin = process.platform === "win32"
const bin = isWin ? "npx.cmd" : "npx"
const args = [
  "electron-builder",
  ...process.argv.slice(2),
  `-c.mac.bundleShortVersion=${shortVersion}`,
  `-c.mac.bundleVersion=${shortVersion}`,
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
