import { readdirSync, renameSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"

// Because package.json has "type": "module", Electron main & preload CommonJS files use .cjs
const dir = join(process.cwd(), "dist-electron")
for (const file of readdirSync(dir)) {
  if (!file.endsWith(".js")) continue
  const fullPath = join(dir, file)
  let code = readFileSync(fullPath, "utf8")
  // Update relative require("./foo") to require("./foo.cjs")
  code = code.replace(/require\("\.\/([^".]+)"\)/g, 'require("./$1.cjs")')
  writeFileSync(fullPath, code, "utf8")
  renameSync(fullPath, fullPath.replace(/\.js$/, ".cjs"))
}
console.log("Renamed Electron CJS outputs in dist-electron/")
