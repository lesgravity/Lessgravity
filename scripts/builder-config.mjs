import { readFileSync } from "node:fs"
import { resolve } from "node:path"

const pkg = JSON.parse(readFileSync(resolve("package.json"), "utf8"))
const parts = String(pkg.version || "2.0.0").split(".")
const shortVersion =
  process.env.LG_SHORT_VERSION || `${parts[0] || "2"}.${parts[1] || "0"}`

// Use a JS config instead of `-c.mac.bundleShortVersion=...` CLI flags because yargs
// coerces numeric-looking strings like "2.10" into float 2.1, corrupting Info.plist.
export default {
  extends: "./electron-builder.yml",
  buildVersion: String(shortVersion),
  mac: {
    bundleShortVersion: String(shortVersion),
    bundleVersion: String(shortVersion),
  },
}
