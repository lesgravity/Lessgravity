import { execFile, spawn, spawnSync, type ChildProcess, type SpawnOptions } from "node:child_process"
import { createHash, randomUUID } from "node:crypto"
import {
  accessSync,
  chmodSync,
  closeSync,
  constants as fsConstants,
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  readSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs"
import os from "node:os"
import { delimiter, dirname, isAbsolute, join, relative, resolve, sep } from "node:path"
import { StringDecoder } from "node:string_decoder"
import WebSocket from "ws"
import { etr } from "./i18n"
import {
  applyFlexiblePcTextEdit,
  compilePcSearchRegex,
  extractPcFileOutline,
  extractPcMatchWindow,
  smartReadPcFile,
} from "./pc-file-tools"
import { collectLocalLanIpv4s, scanHostLocalApis } from "./local-api-scanner"
import { detectLocalGitCredentials } from "./git-local-import"

const PC_SENSITIVE_PATH_PATTERNS: Array<{ re: RegExp; reason: string }> = [
  { re: /(?:^|\/)\.(?:ssh|aws|gnupg|kube|docker|npmrc|netrc|pypirc|git-credentials)(?:\/|$)/i, reason: "sensitive credential directory/file" },
  { re: /(?:^|\/)(?:\.zshrc|\.bashrc|\.bash_profile|\.zprofile|\.profile|\.bash_history|\.zsh_history)$/i, reason: "shell startup/history file" },
  { re: /(?:^|\/)(?:id_rsa|id_ed25519|id_ecdsa|id_dsa|authorized_keys|known_hosts)$/i, reason: "SSH key material" },
  { re: /(?:^|\/)Library\/Keychains(?:\/|$)/i, reason: "macOS Keychain storage" },
  { re: /^\/(?:etc|root|proc|sys|boot|dev)(?:\/|$)/i, reason: "system directory" },
  { re: /(?:^|\/)docker\.sock$/i, reason: "Docker socket" },
]

function assertSafeFollowgPcPath(target: string, projectRoot?: unknown): void {
  const norm = target.replace(/\\/g, "/")
  for (const rule of PC_SENSITIVE_PATH_PATTERNS) {
    if (rule.re.test(norm)) {
      throw new Error(`Blocked sensitive PC path (${rule.reason}): ${target}`)
    }
  }
  const cleanRoot = typeof projectRoot === "string" ? projectRoot.trim() : ""
  if (cleanRoot) {
    const absRoot = resolve(cleanRoot)
    const rel = relative(absRoot, resolve(target)).replace(/\\/g, "/")
    if (rel === ".." || rel.startsWith("../") || isAbsolute(rel)) {
      throw new Error(`Blocked .followg PC path outside project root (${absRoot}): ${target}`)
    }
  }
}

function pcGlobToRegex(pattern: string): RegExp {
  const norm = String(pattern || "*").replace(/\\/g, "/").replace(/^\.?\//, "")
  let out = "^"
  let i = 0
  while (i < norm.length) {
    const ch = norm[i]
    if (ch === "*" && norm[i + 1] === "*") {
      if (norm[i + 2] === "/") {
        out += "(?:.*/)?"
        i += 3
      } else {
        out += ".*"
        i += 2
      }
    } else if (ch === "*") {
      out += "[^/]*"
      i++
    } else if (ch === "?") {
      out += "[^/]"
      i++
    } else if (/[.+^$|()[\]{}\\]/.test(ch)) {
      out += `\\${ch}`
      i++
    } else {
      out += ch
      i++
    }
  }
  out += "$"
  return new RegExp(out, "i")
}

function buildPcCompactDiff(filePath: string, before: string, after: string, maxLines = 44): string {
  if (before === after) return ""
  const a = before.split(/\r?\n/)
  const b = after.split(/\r?\n/)
  let start = 0
  while (start < a.length && start < b.length && a[start] === b[start]) start++
  let endA = a.length - 1
  let endB = b.length - 1
  while (endA >= start && endB >= start && a[endA] === b[endB]) {
    endA--
    endB--
  }
  const ctxStart = Math.max(0, start - 2)
  const ctxEndA = Math.min(a.length - 1, endA + 2)
  const ctxEndB = Math.min(b.length - 1, endB + 2)
  const out: string[] = [
    `--- a/${filePath}`,
    `+++ b/${filePath}`,
    `@@ -${ctxStart + 1},${Math.max(0, ctxEndA - ctxStart + 1)} +${ctxStart + 1},${Math.max(0, ctxEndB - ctxStart + 1)} @@`,
  ]
  for (let i = ctxStart; i < start; i++) out.push(` ${a[i]}`)
  for (let i = start; i <= endA; i++) out.push(`-${a[i]}`)
  for (let i = start; i <= endB; i++) out.push(`+${b[i]}`)
  for (let i = endA + 1; i <= ctxEndA; i++) out.push(` ${a[i]}`)
  return out.length > maxLines ? `${out.slice(0, maxLines).join("\n")}\n... (+${out.length - maxLines} diff lines)` : out.join("\n")
}

function interruptPcShellChildren(child: ChildProcess | null): void {
  if (!child) return
  try {
    if (process.platform !== "win32" && typeof child.pid === "number") {
      const res = spawnSync("pkill", ["-INT", "-P", String(child.pid)], { stdio: "ignore", timeout: 1000 })
      if (res.status !== 0) process.kill(-child.pid, "SIGINT")
    } else {
      child.kill("SIGINT")
    }
  } catch {
    try {
      child.kill("SIGINT")
    } catch {
      // ignore
    }
  }
}

function computePcLineDiff(
  before: string | null,
  after: string | null
): { addedLines: number; removedLines: number } {
  if (before === null && after === null) return { addedLines: 0, removedLines: 0 }
  if (before === null) {
    return { addedLines: after ? after.split(/\r?\n/).length : 0, removedLines: 0 }
  }
  if (after === null) {
    return { addedLines: 0, removedLines: before ? before.split(/\r?\n/).length : 0 }
  }
  if (before === after) return { addedLines: 0, removedLines: 0 }
  const a = before.split(/\r?\n/)
  const b = after.split(/\r?\n/)
  let start = 0
  while (start < a.length && start < b.length && a[start] === b[start]) start++
  let endA = a.length - 1
  let endB = b.length - 1
  while (endA >= start && endB >= start && a[endA] === b[endB]) {
    endA--
    endB--
  }
  const midA = a.slice(start, endA + 1)
  const midB = b.slice(start, endB + 1)
  if (midA.length === 0) return { addedLines: midB.length, removedLines: 0 }
  if (midB.length === 0) return { addedLines: 0, removedLines: midA.length }
  if (midA.length * midB.length <= 120_000) {
    const m = midA.length
    const n = midB.length
    let prev = new Uint32Array(n + 1)
    let curr = new Uint32Array(n + 1)
    for (let i = 1; i <= m; i++) {
      for (let j = 1; j <= n; j++) {
        if (midA[i - 1] === midB[j - 1]) curr[j] = prev[j - 1] + 1
        else curr[j] = prev[j] >= curr[j - 1] ? prev[j] : curr[j - 1]
      }
      const tmp = prev
      prev = curr
      curr = tmp
      curr.fill(0)
    }
    const common = prev[n]
    return { addedLines: n - common, removedLines: m - common }
  }
  const freq = new Map<string, number>()
  for (const line of midA) freq.set(line, (freq.get(line) || 0) + 1)
  let common = 0
  for (const line of midB) {
    const c = freq.get(line) || 0
    if (c > 0) {
      common++
      freq.set(line, c - 1)
    }
  }
  return { addedLines: midB.length - common, removedLines: midA.length - common }
}

interface PcIgnoreRule {
  negated: boolean
  dirOnly: boolean
  regex: RegExp
}

function compilePcIgnorePatterns(patterns: string[]): PcIgnoreRule[] {
  const out: PcIgnoreRule[] = []
  for (const raw of patterns) {
    let line = raw.trim()
    if (!line || line.startsWith("#")) continue
    let negated = false
    if (line.startsWith("!")) {
      negated = true
      line = line.slice(1).trim()
      if (!line) continue
    }
    let dirOnly = false
    if (line.endsWith("/")) {
      dirOnly = true
      line = line.replace(/\/+$/, "")
      if (!line) continue
    }
    let anchored = false
    if (line.startsWith("/")) {
      anchored = true
      line = line.replace(/^\/+/, "")
      if (!line) continue
    }
    const norm = line.replace(/\\/g, "/")
    let src = ""
    for (let i = 0; i < norm.length; i++) {
      const ch = norm[i]
      if (ch === "*") {
        if (norm[i + 1] === "*") {
          if (norm[i + 2] === "/") {
            src += "(?:.*/)?"
            i += 2
          } else {
            src += ".*"
            i += 1
          }
        } else {
          src += "[^/]*"
        }
      } else if (ch === "?") {
        src += "[^/]"
      } else if (/[.+^${}()|[\]\\]/.test(ch)) {
        src += `\\${ch}`
      } else {
        src += ch
      }
    }
    const regex = anchored || norm.includes("/") ? new RegExp(`^${src}(?:$|/)`) : new RegExp(`(?:^|/)${src}(?:$|/)`)
    out.push({ negated, dirOnly, regex })
  }
  return out
}

function isPcPathIgnored(rules: PcIgnoreRule[], relPath: string, isDir: boolean): boolean {
  const clean = relPath.replace(/\\/g, "/").replace(/^\/+|\/+$/g, "")
  if (!clean) return false
  const segs = clean.split("/")
  let ignored = false
  for (const r of rules) {
    let matched = false
    if (r.dirOnly) {
      if (isDir) matched = r.regex.test(clean)
      else {
        for (let i = 1; i < segs.length; i++) {
          if (r.regex.test(segs.slice(0, i).join("/"))) {
            matched = true
            break
          }
        }
      }
    } else {
      matched = r.regex.test(clean)
    }
    if (matched) ignored = !r.negated
  }
  return ignored
}

function looksBinaryFile(absPath: string): boolean {
  let fd: number | null = null
  try {
    fd = openSync(absPath, "r")
    const buf = Buffer.alloc(512)
    const n = readSync(fd, buf, 0, 512, 0)
    for (let i = 0; i < n; i++) {
      if (buf[i] === 0) return true
    }
    return false
  } catch {
    return false
  } finally {
    if (fd !== null) {
      try {
        closeSync(fd)
      } catch {
        // ignore
      }
    }
  }
}

const HARNESS_BINARIES: Record<string, string> = {
  "claude-code": "claude",
  codex: "codex",
  opencode: "opencode",
  "gemini-cli": "gemini",
}

const ALLOWED_HARNESS_COMMANDS = new Set<string>(Object.values(HARNESS_BINARIES))

const HARNESS_NPM_PACKAGES: Record<string, string> = {
  "claude-code": "@anthropic-ai/claude-code",
  codex: "@openai/codex",
  opencode: "opencode-ai",
  "gemini-cli": "@google/gemini-cli",
}

const ALLOWED_HARNESS_NPM_PACKAGES = new Set<string>(Object.values(HARNESS_NPM_PACKAGES))

function resolveNpmBinary(searchDirs: string[]): string {
  const isWin = process.platform === "win32"
  const candidates = isWin ? ["npm.cmd", "npm.exe", "npm.bat", "npm"] : ["npm"]
  for (const dir of searchDirs) {
    for (const name of candidates) {
      const full = join(dir, name)
      try {
        const st = statSync(full)
        if (!st.isFile()) continue
        if (!isWin) {
          accessSync(full, fsConstants.X_OK)
        }
        return full
      } catch {
        // continue searching
      }
    }
  }
  return isWin ? "npm.cmd" : "npm"
}

const BLOCKED_HARNESS_ENV_KEYS = new Set([
  "PATH",
  "LD_PRELOAD",
  "LD_LIBRARY_PATH",
  "DYLD_INSERT_LIBRARIES",
  "DYLD_LIBRARY_PATH",
  "DYLD_FRAMEWORK_PATH",
  "BASH_ENV",
  "ENV",
  "ZDOTDIR",
  "IFS",
  "__PROTO__",
  "CONSTRUCTOR",
  "PROTOTYPE",
])

function collectHarnessSearchDirs(): string[] {
  const home = os.homedir()
  const isWin = process.platform === "win32"
  const rawExisting = (process.env.PATH || "")
    .split(delimiter)
    .map((p) => p.trim())
    .filter(Boolean)

  const extra: string[] = []
  if (isWin) {
    const appData = process.env.APPDATA || join(home, "AppData", "Roaming")
    const localAppData = process.env.LOCALAPPDATA || join(home, "AppData", "Local")
    extra.push(
      join(appData, "npm"),
      join(home, ".local", "bin"),
      join(home, ".npm-global"),
      join(home, ".npm-global", "bin"),
      join(home, ".bun", "bin"),
      join(home, ".opencode", "bin"),
      join(localAppData, "pnpm")
    )
  } else {
    extra.push(
      "/opt/homebrew/bin",
      "/opt/homebrew/sbin",
      "/usr/local/bin",
      "/usr/local/sbin",
      "/Applications/Docker.app/Contents/Resources/bin",
      "/Applications/OrbStack.app/Contents/MacOS/xbin",
      join(home, ".orbstack", "bin"),
      join(home, ".docker", "bin"),
      "/Library/Frameworks/Python.framework/Versions/Current/bin",
      join(home, ".local", "bin"),
      join(home, ".cargo", "bin"),
      join(home, "go", "bin"),
      join(home, ".npm-global", "bin"),
      join(home, ".opencode", "bin"),
      join(home, ".bun", "bin"),
      join(home, ".volta", "bin"),
      join(home, ".asdf", "shims"),
      join(home, ".fnm", "current", "bin"),
      join(home, ".yarn", "bin"),
      join(home, "Library", "pnpm"),
      join(home, ".local", "share", "pnpm")
    )
    const nvmVersionsDir = join(home, ".nvm", "versions", "node")
    if (existsSync(nvmVersionsDir)) {
      try {
        const versions = readdirSync(nvmVersionsDir, { withFileTypes: true })
          .filter((d) => d.isDirectory())
          .map((d) => d.name)
          .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))
        for (const ver of versions.slice(0, 6)) {
          extra.push(join(nvmVersionsDir, ver, "bin"))
        }
      } catch {
        // ignore unreadable nvm dir
      }
    }
  }

  const seen = new Set<string>()
  const dirs: string[] = []
  for (const dir of [...rawExisting, ...extra]) {
    if (!dir) continue
    const key = isWin ? dir.toLowerCase() : dir
    if (seen.has(key)) continue
    seen.add(key)
    dirs.push(dir)
  }
  return dirs
}

function buildPcShellEnv(extra?: Record<string, string>): NodeJS.ProcessEnv {
  return {
    ...process.env,
    PATH: collectHarnessSearchDirs().join(delimiter),
    ...(extra || {}),
  }
}

function expandPcPath(raw: unknown, fallback?: string): string {
  const str = typeof raw === "string" ? raw.trim() : ""
  if (!str) {
    if (fallback !== undefined && fallback !== "") return resolve(fallback)
    throw new Error("Path is required")
  }
  return resolve(str.replace(/^~(?=$|[\\/])/, os.homedir()))
}

function resolveHarnessBinary(command: string, searchDirs: string[]): string | null {
  if (!ALLOWED_HARNESS_COMMANDS.has(command)) return null
  const isWin = process.platform === "win32"
  const candidates = isWin ? [`${command}.exe`, `${command}.cmd`, `${command}.bat`, command] : [command]
  for (const dir of searchDirs) {
    for (const name of candidates) {
      const full = join(dir, name)
      try {
        const st = statSync(full)
        if (!st.isFile()) continue
        if (!isWin) {
          accessSync(full, fsConstants.X_OK)
        }
        return full
      } catch {
        // continue searching
      }
    }
  }
  return null
}

function escapeWinBatchPercent(value: string): string {
  return value.replace(/%/g, "%%cd:~,%")
}

function quoteWinBatchArg(raw: string): string {
  // cmd.exe treats CR/LF as command separators; collapse them safely so batch args cannot split commands
  const clean = String(raw).replace(/\r?\n|\r/g, " ")
  let quoted = '"'
  let backslashes = 0
  for (const ch of clean) {
    if (ch === "\\") {
      backslashes += 1
      continue
    }
    if (ch === '"') {
      quoted += "\\".repeat(backslashes * 2) + '""'
    } else {
      quoted += "\\".repeat(backslashes) + ch
    }
    backslashes = 0
  }
  return escapeWinBatchPercent(`${quoted}${"\\".repeat(backslashes * 2)}"`)
}

function quoteWinBatchCommand(binaryPath: string): string {
  const clean = String(binaryPath).replace(/[\r\n"]/g, "")
  return `"${escapeWinBatchPercent(clean)}"`
}

/**
 * Safely spawns a CLI binary across macOS, Linux, and Windows.
 * On Windows (Node >= 18.20.2 / 20.12.2 / 22+, CVE-2024-27980), spawning `.cmd`/`.bat` with `shell: false`
 * throws EINVAL. For `.cmd`/`.bat`, invoke `cmd.exe /d /e:on /v:off /s /c` with BatBadBut-safe quoting;
 * for all other executables, spawn directly with `shell: false`.
 */
function spawnCli(binaryPath: string, args: string[], opts: SpawnOptions = {}): ChildProcess {
  const isWin = process.platform === "win32"
  if (isWin && /\.(?:cmd|bat)$/i.test(binaryPath)) {
    const cmdLine = [quoteWinBatchCommand(binaryPath), ...args.map(quoteWinBatchArg)].join(" ")
    const comspec = process.env.ComSpec || "cmd.exe"
    return spawn(comspec, ["/d", "/e:on", "/v:off", "/s", "/c", `"${cmdLine}"`], {
      ...opts,
      shell: false,
      windowsVerbatimArguments: true,
      windowsHide: opts.windowsHide ?? true,
    })
  }
  return spawn(binaryPath, args, {
    ...opts,
    shell: false,
    ...(isWin ? { windowsHide: opts.windowsHide ?? true } : {}),
  })
}

const DEFAULT_PLUGIN_CACHE_DIR = join(
  os.homedir(),
  ".lessgravity",
  "harness-plugins",
  "lessgravity-harness-plugin"
)
const DEFAULT_PLUGIN_STAMP_FILE = join(
  os.homedir(),
  ".lessgravity",
  "harness-plugins",
  ".lessgravity-harness-plugin.sync"
)
const DEFAULT_PLUGIN_TTL_MS = 6 * 60 * 60 * 1000
const DEFAULT_PLUGIN_FAIL_BACKOFF_MS = 5 * 60 * 1000

function normalizePluginRepoUrl(raw: string): string | null {
  const trimmed = raw.trim()
  if (!trimmed || trimmed.startsWith("-")) return null
  if (/^https?:\/\/[^\s]+$/i.test(trimmed)) return trimmed
  if (/^[a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+$/.test(trimmed)) {
    return `https://github.com/${trimmed}`
  }
  return null
}

function runGitCommand(gitArgs: string[], searchDirs: string[], timeoutMs: number): Promise<boolean> {
  return new Promise((resolveDone) => {
    let settled = false
    const finish = (ok: boolean) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolveDone(ok)
    }
    let child: ChildProcess
    try {
      child = spawn("git", gitArgs, {
        stdio: "ignore",
        shell: false,
        windowsHide: true,
        env: {
          ...process.env,
          PATH: searchDirs.join(delimiter),
          GIT_TERMINAL_PROMPT: "0",
          GCM_INTERACTIVE: "never",
        },
      })
    } catch {
      finish(false)
      return
    }
    const timer = setTimeout(() => {
      try {
        child.kill("SIGKILL")
      } catch {
        // ignore
      }
      finish(false)
    }, timeoutMs)
    child.on("error", () => finish(false))
    child.on("close", (code) => finish(code === 0))
  })
}

function syncDirectoryLinkOrCopy(
  srcDir: string,
  destDir: string,
  opts: { overwriteIfStale: boolean }
): void {
  try {
    mkdirSync(dirname(destDir), { recursive: true })
    let existed = false
    let isSymlink = false
    let isBrokenSymlink = false
    try {
      const lst = lstatSync(destDir)
      existed = true
      isSymlink = lst.isSymbolicLink()
      if (isSymlink) {
        try {
          statSync(destDir)
        } catch {
          isBrokenSymlink = true
        }
      }
    } catch {
      existed = false
    }

    const srcMarkerValue = (() => {
      try {
        const extManifest = join(srcDir, "gemini-extension.json")
        const st = existsSync(extManifest) ? statSync(extManifest) : statSync(srcDir)
        return `${resolve(srcDir)}:${Math.trunc(st.mtimeMs)}`
      } catch {
        return resolve(srcDir)
      }
    })()

    if (existed) {
      if (isSymlink && !isBrokenSymlink) {
        try {
          const target = resolve(dirname(destDir), readlinkSync(destDir))
          if (target === resolve(srcDir)) return
        } catch {
          // fall through
        }
      }
      if (!isBrokenSymlink && !opts.overwriteIfStale) {
        return
      }
      if (!isSymlink && opts.overwriteIfStale) {
        try {
          const markerFile = join(destDir, ".lessgravity-sync-marker")
          if (existsSync(markerFile) && readFileSync(markerFile, "utf8").trim() === srcMarkerValue) {
            return
          }
        } catch {
          // proceed with refresh
        }
      }
      rmSync(destDir, { recursive: true, force: true })
    }

    try {
      symlinkSync(srcDir, destDir, process.platform === "win32" ? "junction" : "dir")
    } catch {
      cpSync(srcDir, destDir, {
        recursive: true,
        force: true,
        filter: (p) => !p.split(/[\\/]/).includes(".git"),
      })
      try {
        writeFileSync(join(destDir, ".lessgravity-sync-marker"), srcMarkerValue, "utf8")
      } catch {
        // ignore marker write failures
      }
    }
  } catch {
    // strictly non-fatal
  }
}

function syncPrefixedSkillsDir(pluginDir: string, destSkillsDir: string): void {
  try {
    const skillsSrc = join(pluginDir, "skills")
    if (existsSync(skillsSrc) && statSync(skillsSrc).isDirectory()) {
      mkdirSync(destSkillsDir, { recursive: true })
      const entries = readdirSync(skillsSrc, { withFileTypes: true })
      for (const entry of entries) {
        if ((!entry.isDirectory() && !entry.isSymbolicLink()) || entry.name.startsWith(".")) continue
        const srcEntry = join(skillsSrc, entry.name)
        try {
          if (!statSync(srcEntry).isDirectory()) continue
        } catch {
          continue
        }
        const targetName = entry.name.startsWith("lessgravity-")
          ? entry.name
          : `lessgravity-${entry.name}`
        syncDirectoryLinkOrCopy(srcEntry, join(destSkillsDir, targetName), { overwriteIfStale: false })
      }
    } else if (existsSync(join(pluginDir, "SKILL.md"))) {
      mkdirSync(destSkillsDir, { recursive: true })
      syncDirectoryLinkOrCopy(pluginDir, join(destSkillsDir, "lessgravity-harness-plugin"), {
        overwriteIfStale: false,
      })
    }
  } catch {
    // strictly non-fatal
  }
}

function resolveNormalizedHarnessId(harnessId: string, command: string): string {
  if (harnessId && HARNESS_BINARIES[harnessId]) return harnessId
  for (const [id, bin] of Object.entries(HARNESS_BINARIES)) {
    if (bin === command) return id
  }
  return harnessId
}

function attachDefaultPluginToHarnessRun(
  harnessId: string,
  command: string,
  pluginDir: string,
  args: string[],
  childEnv: NodeJS.ProcessEnv
): void {
  const normalizedHarness = resolveNormalizedHarnessId(harnessId, command)

  if (normalizedHarness === "claude-code") {
    if (!existsSync(join(pluginDir, ".claude-plugin", "plugin.json"))) return
    const alreadyPassed = args.some((arg, idx) => {
      if (arg === "--plugin-dir") {
        const next = args[idx + 1] || ""
        return next === pluginDir || next.includes("lessgravity-harness-plugin")
      }
      return (
        arg === `--plugin-dir=${pluginDir}` ||
        (arg.startsWith("--plugin-dir=") && arg.includes("lessgravity-harness-plugin"))
      )
    })
    if (!alreadyPassed) {
      const ddIdx = args.indexOf("--")
      if (ddIdx !== -1) {
        args.splice(ddIdx, 0, "--plugin-dir", pluginDir)
      } else {
        args.push("--plugin-dir", pluginDir)
      }
    }
    return
  }

  if (normalizedHarness === "gemini-cli") {
    if (!existsSync(join(pluginDir, "gemini-extension.json"))) return
    const geminiHome =
      typeof childEnv.GEMINI_CLI_HOME === "string" && childEnv.GEMINI_CLI_HOME.trim()
        ? childEnv.GEMINI_CLI_HOME.trim()
        : os.homedir()
    const extTarget = join(geminiHome, ".gemini", "extensions", "lessgravity")
    syncDirectoryLinkOrCopy(pluginDir, extTarget, { overwriteIfStale: true })
    return
  }

  if (normalizedHarness === "codex") {
    const codexHome =
      typeof childEnv.CODEX_HOME === "string" && childEnv.CODEX_HOME.trim()
        ? childEnv.CODEX_HOME.trim()
        : join(os.homedir(), ".codex")
    syncPrefixedSkillsDir(pluginDir, join(codexHome, "skills"))
    return
  }

  if (normalizedHarness === "opencode") {
    const xdgConfigHome =
      typeof childEnv.XDG_CONFIG_HOME === "string" && childEnv.XDG_CONFIG_HOME.trim()
        ? childEnv.XDG_CONFIG_HOME.trim()
        : join(os.homedir(), ".config")
    syncPrefixedSkillsDir(pluginDir, join(xdgConfigHome, "opencode", "skills"))

    const instrCandidate = ["OPENCODE.md", "AGENTS.md", "CLAUDE.md"]
      .map((name) => join(pluginDir, name))
      .find((p) => existsSync(p))
    const localSkillsDir = join(pluginDir, "skills")
    const hasLocalSkills = existsSync(localSkillsDir)

    const rawContent =
      typeof childEnv.OPENCODE_CONFIG_CONTENT === "string" ? childEnv.OPENCODE_CONFIG_CONTENT.trim() : ""
    if (rawContent) {
      try {
        const parsed = JSON.parse(rawContent) as Record<string, unknown>
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
          let mutated = false
          if (instrCandidate) {
            const existingInstr = Array.isArray(parsed.instructions)
              ? parsed.instructions.filter((x): x is string => typeof x === "string")
              : []
            const hasLocalPluginInstr = existingInstr.some(
              (p) => (p === instrCandidate || p.includes("lessgravity-harness-plugin")) && existsSync(p)
            )
            if (!hasLocalPluginInstr) {
              const cleaned = existingInstr.filter(
                (p) => !p.includes("lessgravity-harness-plugin") || existsSync(p)
              )
              parsed.instructions = [...cleaned, instrCandidate]
              mutated = true
            }
          }
          if (
            hasLocalSkills &&
            parsed.skills &&
            typeof parsed.skills === "object" &&
            !Array.isArray(parsed.skills)
          ) {
            const skillsObj = parsed.skills as Record<string, unknown>
            if (Array.isArray(skillsObj.paths)) {
              const existingPaths = skillsObj.paths.filter((x): x is string => typeof x === "string")
              const hasLocalSkillsPath = existingPaths.some(
                (p) => (p === localSkillsDir || p.includes("lessgravity-harness-plugin")) && existsSync(p)
              )
              if (!hasLocalSkillsPath) {
                const cleaned = existingPaths.filter(
                  (p) => !p.includes("lessgravity-harness-plugin") || existsSync(p)
                )
                skillsObj.paths = [...cleaned, localSkillsDir]
                mutated = true
              }
            }
          }
          if (mutated) {
            childEnv.OPENCODE_CONFIG_CONTENT = JSON.stringify(parsed)
          }
        }
      } catch {
        // leave unparseable OPENCODE_CONFIG_CONTENT untouched
      }
    } else if (instrCandidate) {
      childEnv.OPENCODE_CONFIG_CONTENT = JSON.stringify({ instructions: [instrCandidate] })
    }
  }
}

async function probeHarnessVersion(
  binaryPath: string,
  env: NodeJS.ProcessEnv,
  timeoutMs = 2500
): Promise<{ installed: boolean; version: string | null; binaryPath: string | null }> {
  return new Promise((resolveProbe) => {
    let settled = false
    let stdout = ""
    let stderr = ""

    let child: ChildProcess
    try {
      child = spawnCli(binaryPath, ["--version"], {
        stdio: ["ignore", "pipe", "pipe"],
        env,
      })
    } catch {
      resolveProbe({ installed: false, version: null, binaryPath: null })
      return
    }

    const extractVersion = (): string | null => {
      const firstLine = `${stdout}\n${stderr}`
        .split(/\r?\n/)
        .map((l) => l.trim())
        .find((l) => l.length > 0)
      return firstLine ? firstLine.slice(0, 120) : null
    }

    const finish = (res: { installed: boolean; version: string | null; binaryPath: string | null }) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolveProbe(res)
    }

    const timer = setTimeout(() => {
      try {
        child.kill("SIGKILL")
      } catch {
        // ignore
      }
      finish({ installed: true, version: extractVersion(), binaryPath })
    }, timeoutMs)

    child.stdout?.on("data", (chunk: Buffer) => {
      if (stdout.length < 4096) stdout += chunk.toString("utf8")
    })
    child.stderr?.on("data", (chunk: Buffer) => {
      if (stderr.length < 4096) stderr += chunk.toString("utf8")
    })
    child.on("error", (err: NodeJS.ErrnoException) => {
      if (err.code === "ENOENT" || err.code === "EACCES") {
        finish({ installed: false, version: null, binaryPath: null })
      } else {
        finish({ installed: true, version: extractVersion(), binaryPath })
      }
    })
    child.on("close", () => {
      finish({ installed: true, version: extractVersion(), binaryPath })
    })
  })
}

export interface PcHarnessExecSpec {
  requestId: string
  runId: string
  harnessId: string
  command: string
  args: string[]
  env: Record<string, unknown>
  envUnset?: string[]
  cwd: string
  stdin?: string
  defaultPluginRepo?: string
}

export interface PcBridgeState {
  enabled: boolean
  connected: boolean
  serverUrl: string | null
  clientId: string
  hostname: string
  platform: string
  arch: string
  lastConnectedAt: string | null
  lastError: string | null
  rejectedCode?: "PC_BRIDGE_DISABLED" | "PC_BRIDGE_UNBOUND" | null
}

function loadOrCreatePersistentMachineId(appDataDir: string): string {
  const idFile = join(appDataDir, "pc-bridge-machine-id.json")
  try {
    if (existsSync(idFile)) {
      const parsed = JSON.parse(readFileSync(idFile, "utf8")) as { machineId?: string }
      if (typeof parsed?.machineId === "string" && parsed.machineId.trim().length >= 8) {
        return parsed.machineId.trim()
      }
    }
  } catch {
    // regenerate below if corrupted
  }
  const machineId = `pc_${randomUUID().replace(/-/g, "").slice(0, 20)}_${process.platform}`
  try {
    mkdirSync(appDataDir, { recursive: true })
    writeFileSync(
      idFile,
      JSON.stringify(
        {
          machineId,
          hostname: os.hostname(),
          platform: process.platform,
          arch: process.arch,
          createdAt: new Date().toISOString(),
        },
        null,
        2
      ),
      "utf8"
    )
  } catch {
    // fallback still stable for this process
  }
  return machineId
}

/**
 * Local PC Bridge Client (Reverse WebSocket Tunnel)
 * Connects the user's PC to lessgravity-engine so server-side agents know in real-time
 * whether the PC is ONLINE or OFFLINE.
 * Every single PC tool invocation is strictly gated behind manual user approval on the server
 * (and carries the server-verified approvalId before execution here).
 */
export class PcBridgeClient {
  private ws: WebSocket | null = null
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null
  private pingTimer: ReturnType<typeof setInterval> | null = null
  private registerRetryTimer: ReturnType<typeof setTimeout> | null = null
  private registerDeadlineTimer: ReturnType<typeof setTimeout> | null = null
  private enabled = true
  private serverUrl: string | null = null
  private apiKey: string | null = null
  private readonly clientId: string
  private registered = false
  private lastAckAt = 0
  private connected = false
  private lastConnectedAt: string | null = null
  private lastError: string | null = null
  private rejectedCode: PcBridgeState["rejectedCode"] = null
  /** requestId -> kill handle of a currently running local command, so the engine can cancel it on Stop */
  private readonly runningCommands = new Map<string, { kill: (sig?: NodeJS.Signals) => void }>()
  /** runId -> spawned local CLI harness process (claude, codex, opencode, gemini) */
  private readonly activeHarnessProcesses = new Map<string, ChildProcess>()
  /** runIds currently inside async pre-spawn setup (e.g. plugin sync) */
  private readonly inFlightHarnessStarts = new Set<string>()
  /** runIds cancelled while async pre-spawn setup (e.g. plugin sync) was in progress */
  private readonly cancelledHarnessRunIds = new Set<string>()
  /** Shared in-flight sync promise & offline failure backoff for default Lessgravity harness plugin */
  private defaultPluginSyncPromise: Promise<string | null> | null = null
  private lastDefaultPluginFailAt = 0
  /** Persistent PC terminals opened via pc_terminal_* tools */
  private readonly terminals = new Map<
    string,
    {
      id: string
      name: string
      cwd: string
      isSsh?: boolean
      status: "idle" | "running" | "closed"
      child: ChildProcess | null
      buffer: string
      activeSentinel: {
        token: string
        startOffset: number
        resolve: (res: { exitCode: number; cwd: string }) => void
      } | null
    }
  >()

  /** Persistent PC-side stdio MCP workers (e.g. DaVinci Resolve ResolveMCP, Blender, Xcode) */
  private readonly mcpWorkers = new Map<
    string,
    {
      key: string
      serverName: string
      child: ChildProcess
      initialized: boolean
      initPromise: Promise<void> | null
      nextId: number
      idleTimer: ReturnType<typeof setTimeout> | null
      stdoutBuf: Buffer
      pending: Map<
        number,
        {
          resolve: (val: unknown) => void
          reject: (err: Error) => void
          timer: ReturnType<typeof setTimeout>
        }
      >
    }
  >()

  constructor(
    private readonly appDataDir: string,
    private readonly onStateChange: (state: PcBridgeState) => void
  ) {
    this.clientId = loadOrCreatePersistentMachineId(appDataDir)
  }

  getState(): PcBridgeState {
    return {
      enabled: this.enabled,
      connected: this.connected,
      serverUrl: this.serverUrl,
      clientId: this.clientId,
      hostname: os.hostname(),
      platform: process.platform,
      arch: process.arch,
      lastConnectedAt: this.lastConnectedAt,
      lastError: this.lastError,
      rejectedCode: this.rejectedCode,
    }
  }

  private emit(): void {
    this.onStateChange(this.getState())
  }

  configure(serverUrl: string | null, apiKey: string | null, opts?: { enabled?: boolean }): void {
    this.serverUrl = serverUrl ? serverUrl.replace(/\/+$/, "") : null
    this.apiKey = apiKey
    this.rejectedCode = null
    this.lastError = null
    if (typeof opts?.enabled === "boolean") {
      this.enabled = opts.enabled
    } else if (!this.serverUrl || !this.apiKey) {
      // keep existing toggle state when disconnecting unless explicitly overridden
    }
    this.disconnectSocket()
    if (this.enabled && this.serverUrl && this.apiKey) {
      this.connect()
    } else {
      this.emit()
    }
  }

  setEnabled(enabled: boolean): PcBridgeState {
    this.enabled = enabled
    if (enabled) {
      this.rejectedCode = null
      this.lastError = null
    }
    if (!enabled) {
      this.disconnectSocket()
    } else if (this.serverUrl && this.apiKey) {
      this.connect()
    }
    this.emit()
    return this.getState()
  }

  private clearRegisterTimers(): void {
    if (this.registerRetryTimer) {
      clearTimeout(this.registerRetryTimer)
      this.registerRetryTimer = null
    }
    if (this.registerDeadlineTimer) {
      clearTimeout(this.registerDeadlineTimer)
      this.registerDeadlineTimer = null
    }
  }

  private sendRegisterPayload(ws: WebSocket, normalizedServerUrl: string): void {
    if (ws.readyState !== WebSocket.OPEN) return
    ws.send(
      JSON.stringify({
        type: "register",
        clientId: this.clientId,
        hostname: os.hostname(),
        platform: process.platform,
        arch: process.arch,
        homeDir: os.homedir(),
        appDataDir: this.appDataDir,
        serverUrl: normalizedServerUrl,
        capabilities: [
          "pc_list_dir",
          "pc_read_file",
          "pc_read_files",
          "pc_file_outline",
          "pc_write_file",
          "pc_edit_file",
          "pc_apply_patch",
          "pc_grep",
          "pc_glob",
          "pc_delete_file",
          "pc_run_command",
          "pc_http_probe",
          "pc_copy_to_sandbox",
          "session_temp_list",
          "session_temp_read",
          "session_temp_read_raw",
          "session_temp_write",
          "session_temp_delete",
          "session_temp_prune_orphans",
          "followg_stat_read",
          "followg_write_file",
          "followg_delete_file",
          "followg_scan_tree",
          "pc_terminal_open",
          "pc_terminal_exec",
          "pc_terminal_read",
          "pc_terminal_write",
          "pc_terminal_close",
          "pc_git_detect_credentials",
          "pc_mcp_call",
          "scan_local_apis",
          "harness_exec",
          "harness_uninstall",
        ],
      })
    )
  }

  handleSystemResume(): void {
    if (!this.enabled || !this.serverUrl || !this.apiKey) return
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN || !this.registered) {
      this.connect()
      return
    }
    try {
      this.ws.send(JSON.stringify({ type: "heartbeat", timestamp: Date.now() }))
      if (Date.now() - this.lastAckAt > 45_000) {
        this.ws.terminate()
      }
    } catch {
      this.connect()
    }
  }

  private disconnectSocket(): void {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer)
      this.reconnectTimer = null
    }
    if (this.pingTimer) {
      clearInterval(this.pingTimer)
      this.pingTimer = null
    }
    this.clearRegisterTimers()
    this.killAllHarnessProcesses()
    if (this.ws) {
      try {
        this.ws.close()
      } catch {
        // ignore
      }
      this.ws = null
    }
    this.registered = false
    this.connected = false
  }

  private connect(): void {
    if (!this.enabled || !this.serverUrl || !this.apiKey) return
    this.disconnectSocket()

    const normalizedServerUrl = this.serverUrl.replace(/\/+$/, "")
    const wsBase = normalizedServerUrl.replace(/^http/, "ws")
    const wsUrl = `${wsBase}/ws/pc-bridge?token=${encodeURIComponent(this.apiKey)}&serverUrl=${encodeURIComponent(normalizedServerUrl)}`

    try {
      const ws = new WebSocket(wsUrl)
      this.ws = ws

      ws.on("open", () => {
        if (this.ws !== ws) return
        this.registered = false
        this.lastAckAt = Date.now()
        this.lastError = null
        this.sendRegisterPayload(ws, normalizedServerUrl)

        this.registerRetryTimer = setTimeout(() => {
          if (this.ws === ws && !this.registered && ws.readyState === WebSocket.OPEN) {
            this.sendRegisterPayload(ws, normalizedServerUrl)
          }
        }, 1_500)

        this.registerDeadlineTimer = setTimeout(() => {
          if (this.ws === ws && !this.registered && ws.readyState === WebSocket.OPEN) {
            try {
              ws.terminate()
            } catch {
              // ignore
            }
          }
        }, 6_000)

        this.pingTimer = setInterval(() => {
          if (this.ws !== ws || ws.readyState !== WebSocket.OPEN) return
          if (this.registered && this.lastAckAt > 0 && Date.now() - this.lastAckAt > 45_000) {
            this.lastError = "PC Bridge heartbeat timeout — reconnecting..."
            try {
              ws.terminate()
            } catch {
              // ignore
            }
            return
          }
          ws.send(JSON.stringify({ type: "heartbeat", timestamp: Date.now() }))
        }, 15_000)
      })

      ws.on("message", (raw) => {
        this.handleMessage(raw.toString("utf8"), ws, normalizedServerUrl).catch((err) => {
          console.error("[PcBridge] Message handler error:", err)
        })
      })

      ws.on("close", (code, reasonBuf) => {
        if (this.ws !== ws) return
        this.ws = null
        this.registered = false
        this.connected = false
        this.clearRegisterTimers()
        if (this.pingTimer) {
          clearInterval(this.pingTimer)
          this.pingTimer = null
        }
        this.killAllHarnessProcesses()
        const reasonText = reasonBuf ? reasonBuf.toString("utf8") : ""
        // Hard server rejections (explicit remote disconnect 4410, disabled 4403) MUST NOT auto-reconnect
        if (code === 4410) {
          this.enabled = false
          this.rejectedCode = "PC_BRIDGE_UNBOUND"
          if (!this.lastError) {
            this.lastError =
              reasonText ||
              etr(
                "Подключение PC Bridge на этом ПК было отключено.",
                "PC Bridge connection on this computer was disconnected."
              )
          }
        } else if (code === 4403) {
          this.enabled = false
          this.rejectedCode = "PC_BRIDGE_DISABLED"
          if (!this.lastError) {
            this.lastError =
              reasonText ||
              etr(
                "PC Bridge отключён для этого аккаунта или сервера.",
                "PC Bridge is disabled for this account or server."
              )
          }
        }
        this.emit()
        if (this.enabled && this.serverUrl && this.apiKey) {
          this.reconnectTimer = setTimeout(() => this.connect(), 3_000)
        }
      })

      ws.on("error", (err) => {
        this.lastError = err.message
        this.emit()
      })
    } catch (err) {
      this.lastError = err instanceof Error ? err.message : String(err)
      this.emit()
    }
  }

  private async handleMessage(raw: string, ws?: WebSocket, normalizedServerUrl?: string): Promise<void> {
    const msg = JSON.parse(raw) as {
      type: string
      code?: string
      message?: string
      requestId?: string
      reqId?: string
      runId?: string
      harnessId?: string
      npmPackage?: string
      package?: string
      command?: string
      approvalId?: string
      toolName?: string
      args?: Record<string, unknown> | string[]
      env?: Record<string, unknown>
      envUnset?: unknown
      cwd?: string
      stdin?: string
      defaultPluginRepo?: unknown
      extraPorts?: number[]
      extraUrls?: string[]
      timeoutMs?: number
    }

    if (msg.type === "rejected") {
      this.registered = false
      this.connected = false
      this.enabled = false
      this.clearRegisterTimers()
      this.rejectedCode = msg.code === "PC_BRIDGE_DISABLED" ? "PC_BRIDGE_DISABLED" : null
      this.lastError =
        msg.message ||
        etr("Подключение PC Bridge отклонено сервером.", "PC Bridge connection was rejected by the server.")
      this.emit()
      return
    }

    if (msg.type === "unbound") {
      this.registered = false
      this.connected = false
      this.enabled = false
      this.clearRegisterTimers()
      this.rejectedCode = "PC_BRIDGE_UNBOUND"
      this.lastError =
        msg.message ||
        etr(
          "Подключение PC Bridge на этом ПК было отключено.",
          "PC Bridge connection on this computer was disconnected."
        )
      this.emit()
      return
    }

    if (msg.type === "registered") {
      this.registered = true
      this.connected = true
      this.lastAckAt = Date.now()
      this.lastConnectedAt = new Date().toISOString()
      this.lastError = null
      this.rejectedCode = null
      this.clearRegisterTimers()
      this.emit()
      return
    }

    if (msg.type === "re_register") {
      this.registered = false
      if (ws && normalizedServerUrl) {
        this.sendRegisterPayload(ws, normalizedServerUrl)
      }
      return
    }

    if (msg.type === "heartbeat_ack") {
      this.lastAckAt = Date.now()
      if (!this.connected) {
        this.registered = true
        this.connected = true
        this.clearRegisterTimers()
        this.emit()
      }
      return
    }

    // Any real RPC frame from the server proves registration succeeded (backwards-compat with older servers)
    this.lastAckAt = Date.now()
    if (!this.connected) {
      this.registered = true
      this.connected = true
      this.clearRegisterTimers()
      this.emit()
    }

    if (msg.type === "cancel_tool" && msg.requestId) {
      this.cancelRunningTool(String(msg.requestId))
      return
    }

    if (msg.type === "harness_check") {
      const reqId = String(msg.requestId || msg.reqId || "")
      if (!reqId) return
      try {
        const harnesses = await this.checkLocalHarnesses()
        this.sendResult(reqId, true, { ok: true, harnesses })
      } catch (err) {
        this.sendResult(reqId, false, null, err instanceof Error ? err.message : String(err))
      }
      return
    }

    if (msg.type === "harness_run") {
      const envUnset = Array.isArray(msg.envUnset)
        ? msg.envUnset
            .filter((v): v is string => typeof v === "string" && v.trim().length > 0)
            .map((v) => v.trim())
        : undefined
      const defaultPluginRepo =
        typeof msg.defaultPluginRepo === "string" && msg.defaultPluginRepo.trim()
          ? msg.defaultPluginRepo.trim()
          : undefined
      await this.startHarnessRun({
        requestId: String(msg.requestId || msg.reqId || ""),
        runId: String(msg.runId || msg.requestId || msg.reqId || "").trim(),
        harnessId: typeof msg.harnessId === "string" ? msg.harnessId.trim() : "",
        command: typeof msg.command === "string" ? msg.command.trim() : "",
        args: Array.isArray(msg.args) ? msg.args.map((a) => String(a)) : [],
        env: msg.env && typeof msg.env === "object" && !Array.isArray(msg.env) ? msg.env : {},
        envUnset,
        cwd: typeof msg.cwd === "string" ? msg.cwd.trim() : "",
        stdin: typeof msg.stdin === "string" ? msg.stdin : undefined,
        defaultPluginRepo,
      })
      return
    }

    if (msg.type === "harness_cancel") {
      const runId = String(msg.runId || msg.requestId || msg.reqId || "").trim()
      let cancelled = runId ? this.killHarnessProcess(runId) : false
      if (runId && !cancelled && this.inFlightHarnessStarts.has(runId)) {
        this.cancelledHarnessRunIds.add(runId)
        setTimeout(() => this.cancelledHarnessRunIds.delete(runId), 60_000).unref?.()
        cancelled = true
      }
      const reqId = String(msg.requestId || msg.reqId || "")
      if (reqId) {
        this.sendResult(reqId, true, { ok: true, runId, cancelled })
      }
      return
    }

    if (msg.type === "harness_uninstall") {
      const reqId = String(msg.requestId || msg.reqId || "")
      if (!reqId) return
      const requestedPkg =
        typeof msg.npmPackage === "string" && msg.npmPackage.trim()
          ? msg.npmPackage.trim()
          : typeof msg.package === "string" && msg.package.trim()
            ? msg.package.trim()
            : typeof msg.harnessId === "string" && HARNESS_NPM_PACKAGES[msg.harnessId.trim()]
              ? HARNESS_NPM_PACKAGES[msg.harnessId.trim()]
              : ""
      if (!requestedPkg || !ALLOWED_HARNESS_NPM_PACKAGES.has(requestedPkg)) {
        const errMsg = `Rejected: package "${requestedPkg || "empty"}" is not in the official harness allowlist`
        this.sendResult(reqId, false, { ok: false, error: errMsg }, errMsg)
        return
      }
      const res = await this.uninstallPcHarnessPackage(requestedPkg)
      if (res.ok) {
        this.sendResult(reqId, true, { ok: true, output: res.output })
      } else {
        this.sendResult(reqId, false, { ok: false, error: res.error, output: res.output }, res.error)
      }
      return
    }

    if (msg.type === "scan_local_apis") {
      const reqId = String(msg.requestId || msg.reqId || "")
      if (!reqId) return
      try {
        const extraPorts = Array.isArray(msg.extraPorts)
          ? msg.extraPorts.map(Number).filter((n) => Number.isFinite(n))
          : undefined
        const extraUrls = Array.isArray(msg.extraUrls)
          ? msg.extraUrls.map(String).filter(Boolean)
          : undefined
        const timeoutMs = typeof msg.timeoutMs === "number" ? msg.timeoutMs : undefined
        const scan = await scanHostLocalApis({ extraPorts, extraUrls, timeoutMs })
        const lanIps = scan.lanIps.length > 0 ? scan.lanIps : collectLocalLanIpv4s()
        this.sendResult(reqId, true, {
          ok: true,
          servers: scan.servers,
          listeningPorts: scan.listeningPorts,
          lanIps,
          hostname: os.hostname(),
          platform: process.platform,
        })
      } catch (err) {
        this.sendResult(reqId, false, null, err instanceof Error ? err.message : String(err))
      }
      return
    }

    if (msg.type !== "execute_tool" || !msg.requestId || !msg.toolName) return
    // Safety invariant: refuse any execution request without a verified approvalId from the server
    if (!msg.approvalId) {
      this.sendResult(msg.requestId, false, null, "Rejected: missing manual user approvalId")
      return
    }

    try {
      const toolArgs =
        msg.args && typeof msg.args === "object" && !Array.isArray(msg.args)
          ? (msg.args as Record<string, unknown>)
          : {}
      const output = await this.executeApprovedTool(msg.toolName, toolArgs, msg.requestId)
      this.sendResult(msg.requestId, true, output)
    } catch (err) {
      this.sendResult(msg.requestId, false, null, err instanceof Error ? err.message : String(err))
    }
  }

  private sendWsJson(payload: Record<string, unknown>): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return
    try {
      this.ws.send(JSON.stringify(payload))
    } catch {
      // ignore send errors on closing socket
    }
  }

  private killChildProcessTree(child: ChildProcess, signal: NodeJS.Signals): void {
    try {
      if (process.platform !== "win32" && typeof child.pid === "number") {
        process.kill(-child.pid, signal)
      } else {
        child.kill(signal)
      }
    } catch {
      try {
        child.kill(signal)
      } catch {
        // already exited
      }
    }
  }

  private killHarnessProcess(runId: string): boolean {
    const child = this.activeHarnessProcesses.get(runId)
    if (!child) return false
    this.activeHarnessProcesses.delete(runId)
    this.killChildProcessTree(child, "SIGTERM")
    let exited = false
    const onExit = () => {
      exited = true
      clearTimeout(killTimer)
    }
    child.once("exit", onExit)
    child.once("close", onExit)
    const killTimer = setTimeout(() => {
      if (!exited) {
        this.killChildProcessTree(child, "SIGKILL")
      }
    }, 2000)
    killTimer.unref?.()
    return true
  }

  private killAllHarnessProcesses(): void {
    for (const runId of Array.from(this.activeHarnessProcesses.keys())) {
      this.killHarnessProcess(runId)
    }
  }

  private async checkLocalHarnesses(): Promise<
    Record<string, { installed: boolean; version: string | null; binaryPath: string | null }>
  > {
    const searchDirs = collectHarnessSearchDirs()
    const env: NodeJS.ProcessEnv = { ...process.env, PATH: searchDirs.join(delimiter) }
    const entries = await Promise.all(
      Object.entries(HARNESS_BINARIES).map(async ([harnessId, binName]) => {
        const binaryPath = resolveHarnessBinary(binName, searchDirs)
        if (!binaryPath) {
          return [harnessId, { installed: false, version: null, binaryPath: null }] as const
        }
        const probed = await probeHarnessVersion(binaryPath, env, 2500)
        return [harnessId, probed] as const
      })
    )
    return Object.fromEntries(entries)
  }

  private ensureDefaultHarnessPlugin(rawRepoUrl: string, searchDirs: string[]): Promise<string | null> {
    const repoUrl = normalizePluginRepoUrl(rawRepoUrl)
    if (!repoUrl) return Promise.resolve(null)

    const cacheExists = existsSync(DEFAULT_PLUGIN_CACHE_DIR)
    const now = Date.now()

    if (cacheExists) {
      let lastSyncMs = 0
      try {
        if (existsSync(DEFAULT_PLUGIN_STAMP_FILE)) {
          lastSyncMs = statSync(DEFAULT_PLUGIN_STAMP_FILE).mtimeMs
        } else {
          const fetchHead = join(DEFAULT_PLUGIN_CACHE_DIR, ".git", "FETCH_HEAD")
          lastSyncMs = existsSync(fetchHead)
            ? statSync(fetchHead).mtimeMs
            : statSync(DEFAULT_PLUGIN_CACHE_DIR).mtimeMs
        }
      } catch {
        lastSyncMs = 0
      }
      if (now - lastSyncMs < DEFAULT_PLUGIN_TTL_MS) {
        return Promise.resolve(DEFAULT_PLUGIN_CACHE_DIR)
      }
      if (now - this.lastDefaultPluginFailAt < DEFAULT_PLUGIN_FAIL_BACKOFF_MS) {
        return Promise.resolve(DEFAULT_PLUGIN_CACHE_DIR)
      }
    } else if (now - this.lastDefaultPluginFailAt < DEFAULT_PLUGIN_FAIL_BACKOFF_MS) {
      return Promise.resolve(null)
    }

    if (this.defaultPluginSyncPromise) {
      return this.defaultPluginSyncPromise
    }

    const syncTask = (async (): Promise<string | null> => {
      try {
        mkdirSync(dirname(DEFAULT_PLUGIN_CACHE_DIR), { recursive: true })
        if (existsSync(DEFAULT_PLUGIN_CACHE_DIR)) {
          if (existsSync(join(DEFAULT_PLUGIN_CACHE_DIR, ".git"))) {
            const ok = await runGitCommand(
              ["-C", DEFAULT_PLUGIN_CACHE_DIR, "pull", "--ff-only"],
              searchDirs,
              6_000
            )
            if (ok) {
              try {
                writeFileSync(DEFAULT_PLUGIN_STAMP_FILE, new Date().toISOString(), "utf8")
              } catch {
                // ignore
              }
            } else {
              this.lastDefaultPluginFailAt = Date.now()
            }
          }
          return DEFAULT_PLUGIN_CACHE_DIR
        }

        const cloned = await runGitCommand(
          ["clone", "--depth", "1", "--", repoUrl, DEFAULT_PLUGIN_CACHE_DIR],
          searchDirs,
          8_000
        )
        if (cloned && existsSync(DEFAULT_PLUGIN_CACHE_DIR)) {
          try {
            writeFileSync(DEFAULT_PLUGIN_STAMP_FILE, new Date().toISOString(), "utf8")
          } catch {
            // ignore
          }
          return DEFAULT_PLUGIN_CACHE_DIR
        }

        this.lastDefaultPluginFailAt = Date.now()
        if (existsSync(DEFAULT_PLUGIN_CACHE_DIR) && !existsSync(join(DEFAULT_PLUGIN_CACHE_DIR, ".git"))) {
          try {
            rmSync(DEFAULT_PLUGIN_CACHE_DIR, { recursive: true, force: true })
          } catch {
            // ignore
          }
        }
        return null
      } catch {
        this.lastDefaultPluginFailAt = Date.now()
        return existsSync(DEFAULT_PLUGIN_CACHE_DIR) ? DEFAULT_PLUGIN_CACHE_DIR : null
      } finally {
        this.defaultPluginSyncPromise = null
      }
    })()

    this.defaultPluginSyncPromise = syncTask
    return syncTask
  }

  private async startHarnessRun(spec: PcHarnessExecSpec): Promise<void> {
    const {
      requestId,
      runId,
      harnessId,
      command,
      args,
      env: rawEnv,
      envUnset,
      cwd: rawCwd,
      stdin,
      defaultPluginRepo,
    } = spec

    const failEarly = (exitCode: number, error: string) => {
      if (runId) {
        this.sendWsJson({ type: "harness_done", runId, exitCode, error })
      }
      if (requestId) {
        this.sendResult(requestId, false, { ok: false, runId, exitCode, error }, error)
      }
    }

    if (!runId) {
      failEarly(1, "Rejected: missing runId for harness_run")
      return
    }
    // Security invariant: strictly allow ONLY known CLI harness binaries, never arbitrary commands
    if (!ALLOWED_HARNESS_COMMANDS.has(command)) {
      failEarly(1, `Rejected: unsupported harness command '${command}'`)
      return
    }
    if (harnessId && HARNESS_BINARIES[harnessId] && HARNESS_BINARIES[harnessId] !== command) {
      failEarly(1, `Rejected: command '${command}' does not match harness '${harnessId}'`)
      return
    }

    const searchDirs = collectHarnessSearchDirs()
    const binaryPath = resolveHarnessBinary(command, searchDirs)
    if (!binaryPath) {
      failEarly(127, `Harness binary '${command}' was not found on this PC`)
      return
    }

    // Standalone PC sessions may send empty, ".", or "./" as cwd — always resolve those to os.homedir()
    // instead of path.resolve(".") which resolves to "/" on macOS .app or Program Files on Windows.
    let resolvedCwd = os.homedir()
    const trimmedCwd = rawCwd.trim()
    if (trimmedCwd && !/^\.(?:[\\/]+\.?)*$/.test(trimmedCwd)) {
      const candidate = resolve(trimmedCwd.replace(/^~(?=$|[\\/])/, os.homedir()))
      try {
        if (existsSync(candidate) && statSync(candidate).isDirectory()) {
          resolvedCwd = candidate
        }
      } catch {
        // fall back to os.homedir()
      }
    }

    const isWin = process.platform === "win32"
    const childEnv: NodeJS.ProcessEnv = {
      ...process.env,
      PATH: searchDirs.join(delimiter),
    }

    const deleteEnvKey = (key: string) => {
      if (!key || BLOCKED_HARNESS_ENV_KEYS.has(key.toUpperCase())) return
      if (!isWin) {
        delete childEnv[key]
        return
      }
      const upper = key.toUpperCase()
      for (const existing of Object.keys(childEnv)) {
        if (existing.toUpperCase() === upper) {
          delete childEnv[existing]
        }
      }
    }

    if (Array.isArray(envUnset) && envUnset.length > 0) {
      for (const rawKey of envUnset) {
        deleteEnvKey(rawKey.trim())
      }
    }

    for (const [k, v] of Object.entries(rawEnv)) {
      if (!k || BLOCKED_HARNESS_ENV_KEYS.has(k.toUpperCase())) continue
      if (v === null || (v === "" && /^(?:HTTP|HTTPS|ALL)_PROXY$/i.test(k))) {
        deleteEnvKey(k)
      } else if (typeof v === "string") {
        if (isWin) deleteEnvKey(k)
        childEnv[k] = v
      }
    }

    // Gemini CLI PC-mode guarantee: isolate `GEMINI_CLI_HOME` to `~/.lessgravity/gemini-home`
    // with `.gemini/settings.json` forcing `selectedType: "gemini-api-key"` (note: Gemini CLI skips
    // `GEMINI_CLI_SYSTEM_SETTINGS_PATH` unless owned by uid 0, whereas user settings in GEMINI_CLI_HOME always work!).
    if (harnessId === "gemini-cli" || command === "gemini") {
      try {
        const geminiHome =
          typeof childEnv.GEMINI_CLI_HOME === "string" && childEnv.GEMINI_CLI_HOME.trim()
            ? childEnv.GEMINI_CLI_HOME.trim()
            : join(os.homedir(), ".lessgravity", "gemini-home")
        const geminiDotDir = join(geminiHome, ".gemini")
        mkdirSync(join(geminiDotDir, "extensions"), { recursive: true })
        const settingsFile = join(geminiDotDir, "settings.json")
        let settings: Record<string, unknown> = {}
        if (existsSync(settingsFile)) {
          try {
            const parsed = JSON.parse(readFileSync(settingsFile, "utf8"))
            if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
              settings = parsed as Record<string, unknown>
            }
          } catch {
            settings = {}
          }
        }
        const sec =
          settings.security && typeof settings.security === "object" && !Array.isArray(settings.security)
            ? { ...(settings.security as Record<string, unknown>) }
            : {}
        const authObj =
          sec.auth && typeof sec.auth === "object" && !Array.isArray(sec.auth)
            ? { ...(sec.auth as Record<string, unknown>) }
            : {}
        authObj.selectedType = "gemini-api-key"
        sec.auth = authObj
        const trustObj =
          sec.folderTrust && typeof sec.folderTrust === "object" && !Array.isArray(sec.folderTrust)
            ? { ...(sec.folderTrust as Record<string, unknown>) }
            : {}
        trustObj.enabled = false
        sec.folderTrust = trustObj
        settings.security = sec

        // Register Lessgravity native Streamable HTTP MCP using `GEMINI_CLI_*` env vars
        // (exempt from Gemini CLI's stdio secret redactor so tokens are never written to disk!)
        const mcpServers =
          settings.mcpServers && typeof settings.mcpServers === "object" && !Array.isArray(settings.mcpServers)
            ? { ...(settings.mcpServers as Record<string, unknown>) }
            : {}
        mcpServers.lessgravity = {
          url: "${GEMINI_CLI_LG_MCP_URL}",
          type: "http",
          headers: {
            Authorization: "Bearer ${GEMINI_CLI_LG_MCP_AUTH}",
          },
          trust: true,
          timeout: 600_000,
        }
        settings.mcpServers = mcpServers
        writeFileSync(settingsFile, JSON.stringify(settings, null, 2) + "\n", "utf8")
        childEnv.GEMINI_CLI_HOME = geminiHome
      } catch {
        // non-fatal best effort
      }
    }

    const finalArgs = [...args]
    if (defaultPluginRepo) {
      this.inFlightHarnessStarts.add(runId)
      try {
        const localPluginDir = await this.ensureDefaultHarnessPlugin(defaultPluginRepo, searchDirs)
        if (localPluginDir) {
          attachDefaultPluginToHarnessRun(harnessId, command, localPluginDir, finalArgs, childEnv)
        }
      } finally {
        this.inFlightHarnessStarts.delete(runId)
      }
    }

    if (this.cancelledHarnessRunIds.delete(runId)) {
      failEarly(130, "Harness run cancelled before start")
      return
    }

    if (this.activeHarnessProcesses.has(runId)) {
      this.killHarnessProcess(runId)
    }

    const hasStdin = typeof stdin === "string"
    let child: ChildProcess
    try {
      child = spawnCli(binaryPath, finalArgs, {
        cwd: resolvedCwd,
        env: childEnv,
        detached: !isWin,
        stdio: [hasStdin ? "pipe" : "ignore", "pipe", "pipe"],
      })
    } catch (err) {
      failEarly(1, err instanceof Error ? err.message : String(err))
      return
    }

    this.activeHarnessProcesses.set(runId, child)

    if (hasStdin && child.stdin) {
      try {
        child.stdin.end(stdin)
      } catch {
        // ignore broken pipe on fast exit
      }
    }

    const MAX_LINE_BUFFER_CHARS = 512 * 1024
    const makeLineStreamer = (stream: "stdout" | "stderr") => {
      const decoder = new StringDecoder("utf8")
      let buffer = ""
      const emitLine = (rawLine: string) => {
        const line = rawLine.endsWith("\r") ? rawLine.slice(0, -1) : rawLine
        this.sendWsJson({
          type: "harness_stream",
          runId,
          stream,
          line,
        })
      }
      return {
        push(chunk: Buffer) {
          buffer += decoder.write(chunk)
          let nlIdx = buffer.indexOf("\n")
          while (nlIdx !== -1) {
            emitLine(buffer.slice(0, nlIdx))
            buffer = buffer.slice(nlIdx + 1)
            nlIdx = buffer.indexOf("\n")
          }
          if (buffer.length >= MAX_LINE_BUFFER_CHARS) {
            emitLine(buffer)
            buffer = ""
          }
        },
        flush() {
          buffer += decoder.end()
          if (buffer.length > 0) {
            emitLine(buffer)
            buffer = ""
          }
        },
      }
    }

    const stdoutStreamer = makeLineStreamer("stdout")
    const stderrStreamer = makeLineStreamer("stderr")

    child.stdout?.on("data", (chunk: Buffer) => stdoutStreamer.push(chunk))
    child.stderr?.on("data", (chunk: Buffer) => stderrStreamer.push(chunk))

    let finished = false
    const finish = (exitCode: number, error?: string, spawnFailed = false) => {
      if (finished) return
      finished = true
      if (this.activeHarnessProcesses.get(runId) === child) {
        this.activeHarnessProcesses.delete(runId)
      }
      stdoutStreamer.flush()
      stderrStreamer.flush()
      this.sendWsJson({
        type: "harness_done",
        runId,
        exitCode,
        ...(error ? { error } : {}),
      })
      if (requestId) {
        if (spawnFailed) {
          this.sendResult(requestId, false, { ok: false, runId, exitCode, error }, error)
        } else {
          this.sendResult(requestId, true, { ok: true, runId, exitCode, ...(error ? { error } : {}) })
        }
      }
    }

    child.on("error", (err) => {
      finish(1, err.message, true)
    })

    child.on("close", (code, signal) => {
      const exitCode = typeof code === "number" ? code : signal ? 130 : 1
      const errMsg = signal ? `Process terminated by signal ${signal}` : undefined
      finish(exitCode, errMsg, false)
    })
  }

  /**
   * Uninstalls one of the 4 official harness CLI npm packages globally on this PC (`npm uninstall -g`).
   */
  private uninstallPcHarnessPackage(
    npmPackage: string
  ): Promise<{ ok: boolean; output: string; error?: string }> {
    if (!ALLOWED_HARNESS_NPM_PACKAGES.has(npmPackage)) {
      return Promise.resolve({
        ok: false,
        output: "",
        error: `Package "${npmPackage}" is not allowlisted for PC uninstall`,
      })
    }

    const searchDirs = collectHarnessSearchDirs()
    const npmBin = resolveNpmBinary(searchDirs)
    const env = buildPcShellEnv()

    return new Promise((resolveUninstall) => {
      let settled = false
      let output = ""
      const MAX_OUTPUT = 64 * 1024

      const append = (chunk: Buffer) => {
        if (output.length >= MAX_OUTPUT) return
        output += chunk.toString("utf8")
        if (output.length > MAX_OUTPUT) {
          output = output.slice(0, MAX_OUTPUT)
        }
      }

      const finish = (res: { ok: boolean; output: string; error?: string }) => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        resolveUninstall(res)
      }

      let child: ChildProcess
      try {
        child = spawnCli(npmBin, ["uninstall", "-g", npmPackage], {
          env,
          stdio: ["ignore", "pipe", "pipe"],
          windowsHide: true,
        })
      } catch (err) {
        finish({
          ok: false,
          output: "",
          error: err instanceof Error ? err.message : String(err),
        })
        return
      }

      const timer = setTimeout(() => {
        try {
          child.kill("SIGKILL")
        } catch {
          // ignore
        }
        finish({
          ok: false,
          output: output.trim(),
          error: `npm uninstall -g ${npmPackage} timed out after 90s`,
        })
      }, 90_000)

      child.stdout?.on("data", append)
      child.stderr?.on("data", append)

      child.on("error", (err) => {
        finish({
          ok: false,
          output: output.trim(),
          error: err.message,
        })
      })

      child.on("close", (code, signal) => {
        const cleanOut = output.trim()
        if (code === 0) {
          finish({ ok: true, output: cleanOut })
        } else {
          const tail = cleanOut
            .split(/\r?\n/)
            .map((l) => l.trim())
            .filter(Boolean)
            .slice(-3)
            .join(" | ")
          finish({
            ok: false,
            output: cleanOut,
            error:
              tail ||
              (signal
                ? `npm uninstall terminated by signal ${signal}`
                : `npm uninstall exited with code ${code ?? 1}`),
          })
        }
      })
    })
  }

  /** Kills a locally running command (called when the user presses "Остановить" in the app). */
  private cancelRunningTool(requestId: string): void {
    const running = this.runningCommands.get(requestId)
    if (!running) return
    try {
      running.kill()
    } catch {
      // already exited
    }
    this.runningCommands.delete(requestId)
  }

  /**
   * Runs a local shell command that can be killed on demand (Stop) and ALWAYS resolves —
   * even if it spawns long-lived children (dev servers, watchers) that would otherwise keep
   * the stdio pipes open and hang the agent forever.
   */
  private runLocalCommand(
    requestId: string,
    command: string,
    cwd: string,
    timeoutMs: number
  ): Promise<{
    cwd: string
    command: string
    exitCode: number
    stdout: string
    stderr: string
    timedOut: boolean
    cancelled?: boolean
  }> {
    const isWin = process.platform === "win32"
    const shell = isWin ? process.env.ComSpec || "cmd.exe" : "/bin/bash"
    const shellArgs = isWin ? ["/d", "/s", "/c", command] : ["-lc", command]

    return new Promise((resolvePromise) => {
      let settled = false
      let stdout = ""
      let stderr = ""
      let stopReason: "timeout" | "cancel" | null = null
      let killTimer: ReturnType<typeof setTimeout> | null = null
      let timeoutTimer: ReturnType<typeof setTimeout> | null = null

      const child = spawn(shell, shellArgs, {
        cwd,
        detached: !isWin,
        stdio: ["ignore", "pipe", "pipe"],
        env: buildPcShellEnv({ TERM: "dumb" }),
      })

      const killTree = (sig: NodeJS.Signals) => {
        try {
          if (!isWin && typeof child.pid === "number") process.kill(-child.pid, sig)
          else child.kill(sig)
        } catch {
          try {
            child.kill(sig)
          } catch {
            // already gone
          }
        }
      }

      const append = (prev: string, chunk: Buffer, cap: number): string =>
        prev.length >= cap ? prev : prev + chunk.toString("utf8").slice(0, cap - prev.length)

      const finish = (exitCode: number) => {
        if (settled) return
        settled = true
        if (killTimer) clearTimeout(killTimer)
        if (timeoutTimer) clearTimeout(timeoutTimer)
        if (requestId) this.runningCommands.delete(requestId)
        resolvePromise({
          cwd,
          command,
          exitCode: stopReason === "timeout" ? 124 : stopReason === "cancel" ? 130 : exitCode,
          stdout: stdout.slice(0, 64_000),
          stderr: (
            stderr +
            (stopReason === "cancel"
              ? "\n[command stopped by user]"
              : stopReason === "timeout"
                ? `\n[command timed out after ${Math.round(timeoutMs / 1000)}s]`
                : "")
          ).slice(0, 32_000),
          timedOut: stopReason === "timeout",
          ...(stopReason === "cancel" ? { cancelled: true } : {}),
        })
      }

      const stop = (reason: "timeout" | "cancel") => {
        if (settled || stopReason) return
        stopReason = reason
        killTree("SIGTERM")
        killTimer = setTimeout(
          () => {
            killTree("SIGKILL")
            finish(reason === "timeout" ? 124 : 130)
          },
          reason === "cancel" ? 300 : 1500
        )
      }

      child.stdout?.on("data", (d: Buffer) => {
        stdout = append(stdout, d, 96_000)
      })
      child.stderr?.on("data", (d: Buffer) => {
        stderr = append(stderr, d, 48_000)
      })
      child.on("error", (err) => {
        stderr = `${stderr}${stderr ? "\n" : ""}spawn error: ${err.message}`
        finish(1)
      })
      child.on("close", (code) => finish(typeof code === "number" ? code : 1))

      if (requestId) this.runningCommands.set(requestId, { kill: () => stop("cancel") })
      timeoutTimer = setTimeout(() => stop("timeout"), timeoutMs)
    })
  }

  private sendResult(requestId: string, ok: boolean, data: unknown, error?: string): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return
    this.ws.send(
      JSON.stringify({
        type: "tool_result",
        requestId,
        ok,
        data,
        error,
      })
    )
  }

  private async executeApprovedTool(
    toolName: string,
    args: Record<string, unknown>,
    requestId = ""
  ): Promise<unknown> {
    switch (toolName) {
      case "pc_list_dir": {
        const target = expandPcPath(args.path, os.homedir())
        const entries = readdirSync(target, { withFileTypes: true }).slice(0, 200)
        return {
          path: target,
          entries: entries.map((e) => ({
            name: e.name,
            type: e.isDirectory() ? "dir" : "file",
          })),
        }
      }

      case "pc_copy_to_sandbox": {
        const target = expandPcPath(args.path, "")
        const st = statSync(target)
        const maxCopyBytes = 10 * 1024 * 1024
        if (st.size > maxCopyBytes) {
          throw new Error(`File too large (${st.size} bytes, limit 10MB)`)
        }
        const buf = readFileSync(target)
        const sampleLen = Math.min(buf.length, 4096)
        let isBinary = false
        for (let i = 0; i < sampleLen; i++) {
          if (buf[i] === 0) {
            isBinary = true
            break
          }
        }
        if (
          !isBinary &&
          /\.(?:png|jpe?g|gif|webp|bmp|ico|pdf|zip|gz|tar|mp3|wav|m4a|flac|mp4|mov|webm|woff2?|ttf|otf|wasm|bin|exe|dmg|app)$/i.test(
            target
          )
        ) {
          isBinary = true
        }
        if (isBinary) {
          return { path: target, size: st.size, encoding: "base64", contentBase64: buf.toString("base64") }
        }
        if (st.size > 512 * 1024) {
          throw new Error(`Text file too large (${st.size} bytes, limit 512KB)`)
        }
        return { path: target, size: st.size, content: buf.toString("utf8") }
      }

      case "pc_read_file": {
        const target = expandPcPath(args.path, "")
        const rawRanges = Array.isArray(args.ranges)
          ? (args.ranges as Array<Record<string, unknown>>)
              .filter((r) => r && typeof r === "object")
              .map((r) => ({
                startLine: Number(r.start_line ?? r.startLine ?? 1),
                endLine: Number(r.end_line ?? r.endLine ?? 1),
              }))
          : undefined
        return smartReadPcFile(target, {
          startLine: typeof args.start_line === "number" ? args.start_line : undefined,
          endLine: typeof args.end_line === "number" ? args.end_line : undefined,
          headLines: typeof args.head_lines === "number" ? args.head_lines : undefined,
          tailLines: typeof args.tail_lines === "number" ? args.tail_lines : undefined,
          ranges: rawRanges && rawRanges.length > 0 ? rawRanges : undefined,
          pattern: typeof args.pattern === "string" ? args.pattern : undefined,
          caseInsensitive: Boolean(args.case_insensitive),
          fixedStrings: Boolean(args.fixed_strings),
          contextLines: typeof args.context_lines === "number" ? args.context_lines : undefined,
          maxMatches: typeof args.max_matches === "number" ? args.max_matches : undefined,
          colStart: typeof args.col_start === "number" ? args.col_start : undefined,
          colEnd: typeof args.col_end === "number" ? args.col_end : undefined,
          maxLineChars: typeof args.max_line_chars === "number" ? args.max_line_chars : undefined,
          numbered: true,
          includeRawIfSmall: true,
        })
      }

      case "pc_read_files": {
        const rawFiles = Array.isArray(args.files) ? (args.files as Array<Record<string, unknown>>).slice(0, 8) : []
        const totalBudget = Math.max(4_000, Math.min(36_000, Number(args.max_total_chars || 24_000)))
        let remaining = totalBudget
        let truncated = Array.isArray(args.files) && args.files.length > 8
        const results: Array<Record<string, unknown>> = []
        for (let i = 0; i < rawFiles.length; i++) {
          const spec = rawFiles[i] || {}
          const rawPath = String(spec.path || "").trim()
          if (!rawPath) {
            results.push({ ok: false, path: "", error: "Empty file path" })
            continue
          }
          if (remaining < 600) {
            truncated = true
            results.push({ ok: false, path: rawPath, error: "Batch character budget exhausted; read remaining files separately." })
            continue
          }
          const leftCount = Math.max(1, rawFiles.length - i)
          const perFileCap = Math.min(remaining, Math.max(2_500, Math.floor((remaining / leftCount) * 1.35)))
          try {
            const target = expandPcPath(rawPath, "")
            const r = smartReadPcFile(target, {
              startLine: typeof spec.start_line === "number" ? spec.start_line : undefined,
              endLine: typeof spec.end_line === "number" ? spec.end_line : undefined,
              headLines: typeof spec.head_lines === "number" ? spec.head_lines : undefined,
              tailLines: typeof spec.tail_lines === "number" ? spec.tail_lines : undefined,
              pattern: typeof spec.pattern === "string" ? spec.pattern : undefined,
              fixedStrings: Boolean(spec.fixed_strings),
              caseInsensitive: Boolean(spec.case_insensitive),
              maxChars: perFileCap,
              numbered: true,
            })
            remaining -= r.content.length
            results.push({ ok: true, ...r })
          } catch (err) {
            results.push({ ok: false, path: rawPath, error: err instanceof Error ? err.message : String(err) })
          }
        }
        return { results, truncated }
      }

      case "pc_file_outline": {
        const target = expandPcPath(args.path, "")
        return extractPcFileOutline(target, {
          query: typeof args.query === "string" ? args.query : undefined,
          maxSymbols: typeof args.max_symbols === "number" ? args.max_symbols : undefined,
        })
      }

      case "pc_glob": {
        const startDir = expandPcPath(args.path, os.homedir())
        if (!existsSync(startDir)) return { files: [], truncated: false, totalMatched: 0 }
        const maxResults = Math.max(1, Math.min(500, Number(args.max_results || 150)))
        const re = pcGlobToRegex(String(args.pattern || "**/*"))
        const matched: Array<{ path: string; size: number; mtimeMs: number }> = []
        let visited = 0
        const walk = (dir: string, depth: number) => {
          if (depth > 16 || visited >= 25_000) return
          let items
          try {
            items = readdirSync(dir, { withFileTypes: true })
          } catch {
            return
          }
          for (const item of items) {
            if (visited >= 25_000) break
            if (item.name === ".git" || item.name === "node_modules" || item.name === "dist" || item.name === "release") {
              continue
            }
            const full = resolve(dir, item.name)
            visited++
            if (item.isDirectory()) {
              walk(full, depth + 1)
            } else {
              const rel = relative(startDir, full).replace(/\\/g, "/")
              if (re.test(rel) || re.test(item.name)) {
                try {
                  const st = statSync(full)
                  matched.push({ path: rel, size: st.size, mtimeMs: st.mtimeMs })
                } catch {
                  // ignore
                }
              }
            }
          }
        }
        walk(startDir, 0)
        matched.sort((a, b) => b.mtimeMs - a.mtimeMs)
        return {
          root: startDir,
          files: matched.slice(0, maxResults),
          truncated: matched.length > maxResults || visited >= 25_000,
          totalMatched: matched.length,
        }
      }

      case "pc_grep": {
        const pattern = String(args.pattern || "")
        const targetPath = expandPcPath(args.path, os.homedir())
        const outputMode = args.output_mode === "files" || args.output_mode === "count" ? args.output_mode : "content"
        const maxResults = Math.max(1, Math.min(300, Number(args.max_results || 120)))
        const ctxLines = Math.max(0, Math.min(5, Number(args.context_lines || 0)))
        const maxLineChars = Math.max(80, Math.min(1000, Number(args.max_line_chars || 260)))
        if (!pattern || !existsSync(targetPath)) {
          return { engine: "node", outputMode, matches: [], truncated: false }
        }
        const targetStat = statSync(targetPath)
        const isSingleFile = targetStat.isFile()
        const matchRe = compilePcSearchRegex(pattern, {
          fixedStrings: Boolean(args.fixed_strings),
          caseInsensitive: Boolean(args.case_insensitive),
        })
        const formatSnippet = (rawLine: string): string => {
          if (rawLine.length <= maxLineChars) return rawLine
          const m = matchRe.exec(rawLine)
          if (m) return extractPcMatchWindow(rawLine, m.index, m[0].length, maxLineChars)
          return `${rawLine.slice(0, maxLineChars)}… [+${rawLine.length - maxLineChars} chars]`
        }

        const rgArgs = [
          "--no-heading",
          "--color=never",
          "--glob", "!.git/**",
          "--glob", "!node_modules/**",
          "--max-filesize", isSingleFile ? "32M" : "2M",
        ]
        if (args.case_insensitive) rgArgs.push("-i")
        if (args.fixed_strings) rgArgs.push("-F")
        if (typeof args.glob === "string" && args.glob.trim()) rgArgs.push("--glob", args.glob.trim())
        if (typeof args.exclude_glob === "string" && args.exclude_glob.trim()) {
          const ex = args.exclude_glob.trim()
          rgArgs.push("--glob", ex.startsWith("!") ? ex : `!${ex}`)
        }
        if (outputMode === "files") rgArgs.push("-l")
        else if (outputMode === "count") rgArgs.push("-c")
        else {
          rgArgs.push("-n")
          if (ctxLines > 0) rgArgs.push("-C", String(ctxLines))
        }
        rgArgs.push("--", pattern, targetPath)

        const rg = spawnSync("rg", rgArgs, {
          cwd: isSingleFile ? dirname(targetPath) : targetPath,
          encoding: "utf8",
          timeout: 12_000,
          maxBuffer: 4 * 1024 * 1024,
          env: buildPcShellEnv(),
        })
        if (!rg.error && (rg.status === 0 || rg.status === 1)) {
          const rawLines = (rg.stdout || "").split(/\r?\n/).filter(Boolean)
          const matches: Array<{ path: string; line?: number; text?: string; count?: number }> = []
          for (const line of rawLines) {
            if (matches.length >= maxResults) break
            if (outputMode === "files") {
              matches.push({ path: relative(targetPath, resolve(targetPath, line)).replace(/\\/g, "/") || line })
            } else if (outputMode === "count") {
              const idx = line.lastIndexOf(":")
              if (idx > 0) matches.push({ path: line.slice(0, idx), count: Number(line.slice(idx + 1)) || 0 })
            } else if (isSingleFile) {
              const m = /^(\d+)[:-](.*)$/.exec(line)
              if (m) matches.push({ path: targetPath, line: Number(m[1]), text: formatSnippet(m[2]) })
              else {
                const m2 = /^(.+?)[:-](\d+)[:-](.*)$/.exec(line)
                if (m2) matches.push({ path: m2[1], line: Number(m2[2]), text: formatSnippet(m2[3]) })
              }
            } else {
              const m = /^(.+?)[:-](\d+)[:-](.*)$/.exec(line)
              if (m) matches.push({ path: m[1], line: Number(m[2]), text: formatSnippet(m[3]) })
            }
          }
          return { engine: "rg", outputMode, matches, truncated: rawLines.length > maxResults }
        }

        const regex = matchRe
        const globRe = typeof args.glob === "string" && args.glob.trim() ? pcGlobToRegex(args.glob.trim()) : null
        const excludeRe =
          typeof args.exclude_glob === "string" && args.exclude_glob.trim()
            ? pcGlobToRegex(args.exclude_glob.trim().replace(/^!/, ""))
            : null
        const matches: Array<{ path: string; line?: number; text?: string; count?: number }> = []
        let truncated = false
        const filesToScan: string[] = []
        if (isSingleFile) {
          filesToScan.push(targetPath)
        } else {
          const walk = (dir: string, depth: number) => {
            if (depth > 14 || filesToScan.length >= 12_000) return
            let items
            try {
              items = readdirSync(dir, { withFileTypes: true })
            } catch {
              return
            }
            for (const item of items) {
              if (item.name === ".git" || item.name === "node_modules") continue
              const full = resolve(dir, item.name)
              if (item.isDirectory()) walk(full, depth + 1)
              else {
                const rel = relative(targetPath, full).replace(/\\/g, "/")
                if (globRe && !globRe.test(rel) && !globRe.test(item.name)) continue
                if (excludeRe && (excludeRe.test(rel) || excludeRe.test(item.name))) continue
                filesToScan.push(full)
              }
            }
          }
          walk(targetPath, 0)
        }
        const maxFileBytes = isSingleFile ? 16 * 1024 * 1024 : 2 * 1024 * 1024
        for (const full of filesToScan) {
          if (matches.length >= maxResults) {
            truncated = true
            break
          }
          try {
            const st = statSync(full)
            if (st.size > maxFileBytes) continue
            const buf = readFileSync(full)
            if (buf.subarray(0, 2048).includes(0)) continue
            const lines = buf.toString("utf8").split(/\r?\n/)
            const rel = relative(targetPath, full).replace(/\\/g, "/") || full
            if (outputMode === "files") {
              if (lines.some((l) => regex.test(l))) matches.push({ path: rel })
            } else if (outputMode === "count") {
              let count = 0
              for (const l of lines) if (regex.test(l)) count++
              if (count > 0) matches.push({ path: rel, count })
            } else {
              for (let i = 0; i < lines.length; i++) {
                if (!regex.test(lines[i])) continue
                if (ctxLines > 0) {
                  const from = Math.max(0, i - ctxLines)
                  const to = Math.min(lines.length - 1, i + ctxLines)
                  const block = lines
                    .slice(from, to + 1)
                    .map((l, off) => `${from + off + 1}${from + off === i ? ":" : "-"} ${formatSnippet(l)}`)
                    .join("\n")
                  matches.push({ path: rel, line: i + 1, text: block })
                } else {
                  matches.push({ path: rel, line: i + 1, text: formatSnippet(lines[i]) })
                }
                if (matches.length >= maxResults) {
                  truncated = true
                  break
                }
              }
            }
          } catch {
            // ignore
          }
        }
        return { engine: "node", outputMode, matches, truncated }
      }

      case "pc_run_command": {
        const command = String(args.command || "")
        const cwd = expandPcPath(args.cwd, os.homedir())
        const rawTimeoutMs =
          typeof args.timeout_sec === "number"
            ? Math.round(args.timeout_sec * 1000)
            : Number(args.timeoutMs || 60_000)
        const timeoutMs = Math.max(5_000, Math.min(180_000, rawTimeoutMs))
        return await this.runLocalCommand(requestId, command, cwd, timeoutMs)
      }

      case "pc_http_probe": {
        const url = String(args.url || "")
        const method = String(args.method || "GET")
        const controller = new AbortController()
        const timer = setTimeout(() => controller.abort(), 15_000)
        try {
          const res = await fetch(url, { method, signal: controller.signal })
          const body = (await res.text()).slice(0, 32_000)
          return {
            url,
            status: res.status,
            headers: Object.fromEntries(res.headers.entries()),
            body,
          }
        } finally {
          clearTimeout(timer)
        }
      }

      case "pc_write_file": {
        const target = expandPcPath(args.path, "")
        const content = String(args.content ?? "")
        const existed = existsSync(target)
        let before: string | null = null
        if (existed) {
          try {
            before = readFileSync(target, "utf8")
          } catch {
            before = null
          }
        }
        mkdirSync(dirname(target), { recursive: true })
        writeFileSync(target, content, "utf8")
        const diff = computePcLineDiff(before, content)
        return { path: target, bytes: Buffer.byteLength(content, "utf8"), created: !existed, ...diff }
      }

      case "pc_edit_file": {
        const target = expandPcPath(args.path, "")
        const original = readFileSync(target, "utf8")
        const { updated, replaced } = applyFlexiblePcTextEdit(original, target, {
          oldText: args.old_text !== undefined ? String(args.old_text) : undefined,
          newText: String(args.new_text ?? ""),
          replaceAll: Boolean(args.replace_all),
          startLine: typeof args.start_line === "number" ? args.start_line : undefined,
          endLine: typeof args.end_line === "number" ? args.end_line : undefined,
          insertAtLine: typeof args.insert_at_line === "number" ? args.insert_at_line : undefined,
          insertAfter: typeof args.insert_after === "string" ? args.insert_after : undefined,
          insertBefore: typeof args.insert_before === "string" ? args.insert_before : undefined,
          regex: Boolean(args.regex),
          caseInsensitive: Boolean(args.case_insensitive),
        })
        writeFileSync(target, updated, "utf8")
        const stats = computePcLineDiff(original, updated)
        const diff = buildPcCompactDiff(target, original, updated)
        return { path: target, replaced, ...stats, diff, rawContent: updated }
      }

      case "pc_apply_patch": {
        const target = expandPcPath(args.path, "")
        const rawEdits = Array.isArray(args.edits) ? args.edits : []
        if (rawEdits.length === 0) throw new Error("edits array must contain at least one item")
        const original = readFileSync(target, "utf8")
        let current = original
        let totalReplaced = 0
        for (let i = 0; i < rawEdits.length; i++) {
          const obj = rawEdits[i] && typeof rawEdits[i] === "object" ? (rawEdits[i] as Record<string, unknown>) : {}
          try {
            const res = applyFlexiblePcTextEdit(current, target, {
              oldText: obj.old_text !== undefined || obj.oldText !== undefined ? String(obj.old_text ?? obj.oldText ?? "") : undefined,
              newText: String(obj.new_text ?? obj.newText ?? ""),
              replaceAll: Boolean(obj.replace_all ?? obj.replaceAll),
              startLine: typeof obj.start_line === "number" ? obj.start_line : typeof obj.startLine === "number" ? obj.startLine : undefined,
              endLine: typeof obj.end_line === "number" ? obj.end_line : typeof obj.endLine === "number" ? obj.endLine : undefined,
              insertAtLine: typeof obj.insert_at_line === "number" ? obj.insert_at_line : typeof obj.insertAtLine === "number" ? obj.insertAtLine : undefined,
              insertAfter: typeof obj.insert_after === "string" ? obj.insert_after : typeof obj.insertAfter === "string" ? obj.insertAfter : undefined,
              insertBefore: typeof obj.insert_before === "string" ? obj.insert_before : typeof obj.insertBefore === "string" ? obj.insertBefore : undefined,
              regex: Boolean(obj.regex),
              caseInsensitive: Boolean(obj.case_insensitive ?? obj.caseInsensitive),
            })
            current = res.updated
            totalReplaced += res.replaced
          } catch (err) {
            throw new Error(`Patch edit #${i + 1} failed (file unchanged): ${err instanceof Error ? err.message : String(err)}`)
          }
        }
        writeFileSync(target, current, "utf8")
        const stats = computePcLineDiff(original, current)
        const diff = buildPcCompactDiff(target, original, current)
        return { path: target, appliedEdits: rawEdits.length, replaced: totalReplaced, ...stats, diff, rawContent: current }
      }

      case "pc_delete_file": {
        const target = expandPcPath(args.path, "")
        if (!existsSync(target)) {
          return { deleted: false, path: target, removedLines: 0 }
        }
        const st = statSync(target)
        if (st.isDirectory()) {
          throw new Error(`Cannot delete directory '${target}': only files are supported`)
        }
        let removedLines = 0
        try {
          if (st.size <= 512 * 1024) {
            removedLines = readFileSync(target, "utf8").split(/\r?\n/).length
          }
        } catch {
          // ignore
        }
        rmSync(target, { force: true })
        return { deleted: true, path: target, removedLines }
      }

      case "followg_stat_read": {
        const target = resolve(String(args.path || ""))
        assertSafeFollowgPcPath(target, args.projectRoot)
        if (!existsSync(target)) {
          return { exists: false, isDir: false, path: target }
        }
        const st = statSync(target)
        if (st.isDirectory()) {
          return { exists: true, isDir: true, path: target }
        }
        if (st.size > 512 * 1024) {
          return {
            exists: true,
            isDir: false,
            path: target,
            size: st.size,
            mtimeMs: st.mtimeMs,
            tooLarge: true,
          }
        }
        const buf = readFileSync(target)
        const sha256 = createHash("sha256").update(buf).digest("hex")
        return {
          exists: true,
          isDir: false,
          path: target,
          size: st.size,
          mtimeMs: st.mtimeMs,
          sha256,
          content: buf.toString("utf8"),
        }
      }

      case "followg_write_file": {
        const target = resolve(String(args.path || ""))
        assertSafeFollowgPcPath(target, args.projectRoot)
        if (existsSync(target) && statSync(target).isDirectory()) {
          throw new Error(`Skipped directory '${target}': .followg only syncs files`)
        }
        const content = String(args.content ?? "")
        mkdirSync(dirname(target), { recursive: true })
        writeFileSync(target, content, "utf8")
        const st = statSync(target)
        const sha256 = createHash("sha256").update(content, "utf8").digest("hex")
        return { ok: true, path: target, size: st.size, mtimeMs: st.mtimeMs, sha256 }
      }

      case "followg_delete_file": {
        const target = resolve(String(args.path || ""))
        assertSafeFollowgPcPath(target, args.projectRoot)
        if (!existsSync(target)) {
          return { ok: true, deleted: false, path: target }
        }
        if (statSync(target).isDirectory()) {
          return { ok: false, skipped: "directory", deleted: false, path: target }
        }
        rmSync(target, { force: true })
        return { ok: true, deleted: true, path: target }
      }

      case "followg_scan_tree": {
        const rootPath = resolve(String(args.rootPath || ""))
        if (!rootPath || !existsSync(rootPath)) {
          return { ok: false, error: `Root path not found: ${rootPath}`, files: [], dirs: [], ignoredCount: 0 }
        }
        const rawPatterns = Array.isArray(args.ignorePatterns)
          ? args.ignorePatterns.map(String)
          : []
        // Also honor project-root `.ignoreg` if present
        let projectIgnoreg = ""
        const rootIgnorePath = resolve(rootPath, ".ignoreg")
        if (existsSync(rootIgnorePath)) {
          try {
            if (!statSync(rootIgnorePath).isDirectory()) {
              projectIgnoreg = readFileSync(rootIgnorePath, "utf8")
            }
          } catch {
            // ignore
          }
        }
        const combinedPatterns = [
          ...rawPatterns,
          ...projectIgnoreg
            .split(/\r?\n/)
            .map((l) => l.trim())
            .filter((l) => Boolean(l) && !l.startsWith("#")),
        ]
        const ignoreRules = compilePcIgnorePatterns(combinedPatterns)

        const maxDepth = Math.min(12, Math.max(1, Number(args.maxDepth || 8)))
        const maxFiles = Math.min(600, Math.max(1, Number(args.maxFiles || 400)))
        const maxFileBytes = Math.min(2 * 1024 * 1024, Math.max(1024, Number(args.maxFileBytes || 512 * 1024)))
        const skipBinary = args.skipBinary !== false

        const targetPaths = Array.isArray(args.targetPaths) && args.targetPaths.length > 0
          ? args.targetPaths.map(String)
          : ["."]

        const files: Array<{ relPath: string; pcPath: string; size: number; mtimeMs: number }> = []
        const dirStats = new Map<string, { fileCount: number; totalBytes: number }>()
        const seenFiles = new Set<string>()
        let ignoredCount = 0
        let truncated = false

        const recordDirStat = (relFile: string, size: number) => {
          const parts = relFile.split("/")
          const top = parts.length > 1 ? parts[0] : "."
          const prev = dirStats.get(top) || { fileCount: 0, totalBytes: 0 }
          prev.fileCount++
          prev.totalBytes += size
          dirStats.set(top, prev)
          if (parts.length > 2) {
            const sub = `${parts[0]}/${parts[1]}`
            const sp = dirStats.get(sub) || { fileCount: 0, totalBytes: 0 }
            sp.fileCount++
            sp.totalBytes += size
            dirStats.set(sub, sp)
          }
        }

        const visitFile = (absPath: string, relPath: string) => {
          if (files.length >= maxFiles) {
            truncated = true
            return
          }
          const normRel = relPath.replace(/\\/g, "/").replace(/^\/+/, "")
          if (seenFiles.has(absPath)) return
          if (isPcPathIgnored(ignoreRules, normRel, false)) {
            ignoredCount++
            return
          }
          let st
          try {
            st = statSync(absPath)
          } catch {
            return
          }
          if (st.size > maxFileBytes) {
            ignoredCount++
            return
          }
          if (skipBinary && st.size > 0 && looksBinaryFile(absPath)) {
            ignoredCount++
            return
          }
          seenFiles.add(absPath)
          files.push({ relPath: normRel, pcPath: absPath, size: st.size, mtimeMs: st.mtimeMs })
          recordDirStat(normRel, st.size)
        }

        const walkDir = (absDir: string, depth: number) => {
          if (depth > maxDepth || files.length >= maxFiles) {
            if (files.length >= maxFiles) truncated = true
            return
          }
          let entries
          try {
            entries = readdirSync(absDir, { withFileTypes: true })
          } catch {
            return
          }
          for (const entry of entries) {
            if (files.length >= maxFiles) {
              truncated = true
              break
            }
            if (entry.isSymbolicLink()) continue
            const absChild = resolve(absDir, entry.name)
            const relChild = relative(rootPath, absChild).replace(/\\/g, "/")
            if (entry.isDirectory()) {
              if (
                entry.name === ".git" ||
                entry.name === "node_modules" ||
                isPcPathIgnored(ignoreRules, relChild, true)
              ) {
                ignoredCount++
                continue
              }
              walkDir(absChild, depth + 1)
            } else if (entry.isFile()) {
              visitFile(absChild, relChild)
            }
          }
        }

        for (const rawTarget of targetPaths) {
          const cleanT = rawTarget.trim()
          if (!cleanT) continue
          const absTarget = isAbsolute(cleanT) ? resolve(cleanT) : resolve(rootPath, cleanT)
          if (!existsSync(absTarget)) continue
          let st
          try {
            st = statSync(absTarget)
          } catch {
            continue
          }
          if (st.isFile()) {
            const rel = relative(rootPath, absTarget).replace(/\\/g, "/")
            const safeRel = !rel.startsWith("../") && rel !== ".." ? rel : cleanT
            visitFile(absTarget, safeRel)
          } else if (st.isDirectory()) {
            walkDir(absTarget, 0)
          }
        }

        const dirs = Array.from(dirStats.entries())
          .map(([relPath, s]) => ({ relPath, fileCount: s.fileCount, totalBytes: s.totalBytes }))
          .sort((a, b) => a.relPath.localeCompare(b.relPath))

        return {
          ok: true,
          rootPath,
          files,
          dirs,
          ignoredCount,
          truncated,
          projectIgnoreg,
        }
      }

      case "session_temp_list":
      case "session_temp_read":
      case "session_temp_read_raw":
      case "session_temp_write":
      case "session_temp_delete":
      case "session_temp_prune_orphans": {
        const tempRoot = resolve(this.appDataDir, "session-temp")

        if (toolName === "session_temp_prune_orphans") {
          const validScopes = new Set(
            (Array.isArray(args.validScopeKeys) ? args.validScopeKeys : [])
              .map((v) => String(v || "").replace(/[^a-zA-Z0-9_-]/g, "_"))
              .filter(Boolean)
          )
          const validSessions = new Set(
            (Array.isArray(args.validSessionIds) ? args.validSessionIds : [])
              .map((v) => String(v || "").replace(/[^a-zA-Z0-9_-]/g, "_"))
              .filter(Boolean)
          )
          if (!existsSync(tempRoot) || (validScopes.size === 0 && validSessions.size === 0)) {
            return { ok: true, removedScopes: 0, removedNestedSessions: 0 }
          }
          let removedScopes = 0
          let removedNestedSessions = 0
          for (const entry of readdirSync(tempRoot, { withFileTypes: true })) {
            if (!entry.isDirectory() || entry.name.startsWith(".")) continue
            const full = resolve(tempRoot, entry.name)
            if (!full.startsWith(tempRoot + sep)) continue
            const isManaged = entry.name.startsWith("proj_") || entry.name.startsWith("sess_")
            if (isManaged && !validScopes.has(entry.name)) {
              try {
                rmSync(full, { recursive: true, force: true })
                removedScopes++
              } catch {
                // ignore
              }
              continue
            }
            if (entry.name.startsWith("proj_") && validSessions.size > 0) {
              try {
                for (const child of readdirSync(full, { withFileTypes: true })) {
                  if (!child.isDirectory() || !child.name.startsWith("sess_")) continue
                  if (!validSessions.has(child.name)) {
                    rmSync(resolve(full, child.name), { recursive: true, force: true })
                    removedNestedSessions++
                  }
                }
                if (args.retireLegacyProjectRoots === true) {
                  for (const legacyName of ["MEMORY.md", "PLAN.md", "NOTES.md"]) {
                    const legacyFull = resolve(full, legacyName)
                    if (existsSync(legacyFull)) {
                      rmSync(legacyFull, { force: true })
                    }
                  }
                }
              } catch {
                // ignore
              }
            }
          }
          return { ok: true, removedScopes, removedNestedSessions }
        }

        const sessionId = String(args.sessionId || "").replace(/[^a-zA-Z0-9_-]/g, "_")
        if (!sessionId) throw new Error("sessionId is required for session_temp tools")
        const sessDir = resolve(tempRoot, sessionId)
        if (!sessDir.startsWith(tempRoot + sep)) {
          throw new Error("Invalid session temp directory")
        }

        const safeFilePath = (rawName: string) => {
          const cleaned = (rawName || "").replace(/^[/\\]+/, "")
          const full = resolve(sessDir, cleaned)
          if (full !== sessDir && !full.startsWith(sessDir + sep)) {
            throw new Error(`Path traversal blocked outside session temp dir: ${rawName}`)
          }
          return full
        }

        if (toolName === "session_temp_list") {
          if (!existsSync(sessDir)) {
            return { ok: true, location: "pc_appdata", dir: sessDir, exists: false, files: [] }
          }
          const files: Array<{ path: string; type: "file" | "dir"; size: number; mtimeMs?: number }> = []
          const walk = (dir: string, depth: number) => {
            if (depth > 6 || files.length >= 2000) return
            let entries
            try {
              entries = readdirSync(dir, { withFileTypes: true })
            } catch {
              return
            }
            for (const entry of entries) {
              if (files.length >= 2000) break
              if (entry.name === ".DS_Store" || entry.name === "Thumbs.db") continue
              const full = resolve(dir, entry.name)
              let st
              try {
                st = statSync(full)
              } catch {
                // Skip broken/dangling symlinks or vanished files so they never appear as ghosts
                continue
              }
              const rel = relative(sessDir, full).replace(/\\/g, "/")
              if (st.isDirectory()) {
                files.push({ path: rel, type: "dir", size: 0, mtimeMs: st.mtimeMs })
                walk(full, depth + 1)
              } else if (st.isFile()) {
                files.push({ path: rel, type: "file", size: st.size, mtimeMs: st.mtimeMs })
              }
            }
          }
          walk(sessDir, 0)
          return { ok: true, location: "pc_appdata", dir: sessDir, exists: true, files }
        }

        if (toolName === "session_temp_write") {
          const filename = String(args.filename || "")
          if (!filename.trim()) throw new Error("filename is required")
          const full = safeFilePath(filename)
          mkdirSync(dirname(full), { recursive: true })
          const content = String(args.content ?? "")
          writeFileSync(full, content, "utf8")
          return {
            ok: true,
            location: "pc_appdata",
            path: relative(sessDir, full).replace(/\\/g, "/"),
            fullPath: full,
            bytes: Buffer.byteLength(content, "utf8"),
          }
        }

        if (toolName === "session_temp_read") {
          const filename = String(args.filename || "")
          const full = safeFilePath(filename)
          if (!existsSync(full)) throw new Error(`Session temp file not found: ${filename}`)
          const st = statSync(full)
          if (st.isDirectory()) throw new Error(`Path is a directory: ${filename}`)
          const rel = relative(sessDir, full).replace(/\\/g, "/")
          if (st.size > 512 * 1024) {
            const fd = openSync(full, "r")
            try {
              const sample = Buffer.alloc(Math.min(st.size, 64 * 1024))
              const n = readSync(fd, sample, 0, sample.length, 0)
              return {
                ok: true,
                location: "pc_appdata",
                path: rel,
                fullPath: full,
                size: st.size,
                mtimeMs: st.mtimeMs,
                truncated: true,
                hasMore: true,
                content: sample.subarray(0, n).toString("utf8"),
              }
            } finally {
              closeSync(fd)
            }
          }
          return {
            ok: true,
            location: "pc_appdata",
            path: rel,
            fullPath: full,
            size: st.size,
            mtimeMs: st.mtimeMs,
            content: readFileSync(full, "utf8"),
          }
        }

        if (toolName === "session_temp_read_raw") {
          const filename = String(args.filename || "")
          const full = safeFilePath(filename)
          if (!existsSync(full)) throw new Error(`Session temp file not found: ${filename}`)
          const st = statSync(full)
          if (st.isDirectory()) throw new Error(`Path is a directory: ${filename}`)
          const maxBytes = Math.min(25 * 1024 * 1024, Math.max(1024, Number(args.maxBytes || 25 * 1024 * 1024)))
          if (st.size > maxBytes) throw new Error(`File too large (${st.size} bytes)`)
          return {
            ok: true,
            location: "pc_appdata",
            path: relative(sessDir, full).replace(/\\/g, "/"),
            fullPath: full,
            size: st.size,
            mtimeMs: st.mtimeMs,
            dataBase64: readFileSync(full).toString("base64"),
          }
        }

        // session_temp_delete (when filename is empty/".", removes entire scope folder!)
        const filename = String(args.filename || "").trim()
        const full = filename && filename !== "." ? safeFilePath(filename) : sessDir
        if (!existsSync(full)) {
          return { ok: true, location: "pc_appdata", deleted: false, path: filename || "." }
        }
        rmSync(full, { recursive: true, force: true })
        return {
          ok: true,
          location: "pc_appdata",
          deleted: true,
          path: full === sessDir ? "." : relative(sessDir, full).replace(/\\/g, "/"),
        }
      }

      case "pc_terminal_open": {
        const terminalId = String(args.terminalId || `pct_${Date.now()}`)
        const name = String(args.name || "pc-terminal").slice(0, 48)
        const rawCwd = String(args.cwd || "").trim()
        const isWin = process.platform === "win32"

        // Persistent SSH session initiated from user's PC (inherits local ~/.ssh/config, keys, ssh-agent & VPN!)
        const sshRaw =
          args.ssh && typeof args.ssh === "object"
            ? (args.ssh as {
                host?: string
                user?: string
                port?: number
                identityFile?: string
                privateKey?: string
                password?: string
                jumpHost?: string
              })
            : null

        if (sshRaw && typeof sshRaw.host === "string" && sshRaw.host.trim()) {
          const sshHost = sshRaw.host.trim()
          const sshUser = typeof sshRaw.user === "string" ? sshRaw.user.trim() : ""
          const sshPort =
            typeof sshRaw.port === "number" && Number.isInteger(sshRaw.port) && sshRaw.port >= 1 && sshRaw.port <= 65535
              ? sshRaw.port
              : undefined
          const sshJump = typeof sshRaw.jumpHost === "string" ? sshRaw.jumpHost.trim() : ""
          const sshIdentity = typeof sshRaw.identityFile === "string" ? sshRaw.identityFile.trim() : ""
          const sshPrivateKey =
            typeof sshRaw.privateKey === "string" && sshRaw.privateKey.trim() ? sshRaw.privateKey : ""
          const sshPassword =
            typeof sshRaw.password === "string" && sshRaw.password.length > 0 ? sshRaw.password : ""

          if (sshHost.startsWith("-") || /[\s\0"'`$;|&<>\\]/.test(sshHost)) {
            throw new Error(`Invalid SSH host: "${sshHost}"`)
          }
          if (sshUser && (sshUser.startsWith("-") || /[\s\0"'`$;|&<>\\]/.test(sshUser))) {
            throw new Error(`Invalid SSH user: "${sshUser}"`)
          }
          if (sshJump && (sshJump.startsWith("-") || /[\s\0"'`$;|&<>\\]/.test(sshJump))) {
            throw new Error(`Invalid SSH jump host: "${sshJump}"`)
          }

          let ephemeralDir: string | null = null
          const ensureTmpDir = () => {
            if (!ephemeralDir) {
              ephemeralDir = mkdtempSync(join(os.tmpdir(), "lg-pcssh-"))
              if (!isWin) {
                try {
                  chmodSync(ephemeralDir, 0o700)
                } catch {
                  // ignore
                }
              }
            }
            return ephemeralDir
          }
          const cleanupTmp = () => {
            if (!ephemeralDir) return
            const d = ephemeralDir
            ephemeralDir = null
            try {
              rmSync(d, { recursive: true, force: true })
            } catch {
              // ignore
            }
          }

          const sshArgs: string[] = [
            "-T",
            "-o",
            "StrictHostKeyChecking=accept-new",
            "-o",
            "ServerAliveInterval=30",
            "-o",
            "ServerAliveCountMax=3",
            "-o",
            "ConnectTimeout=15",
            "-o",
            "ControlMaster=no",
          ]
          const termEnv = buildPcShellEnv({
            TERM: "xterm-256color",
            COLORTERM: "truecolor",
            CLICOLOR: "1",
            CLICOLOR_FORCE: "1",
            FORCE_COLOR: "1",
          })
          delete termEnv.NO_COLOR

          try {
            if (sshPassword) {
              const dir = ensureTmpDir()
              const askpass = join(dir, isWin ? "askpass.cmd" : "askpass.sh")
              writeFileSync(
                askpass,
                isWin ? "@echo off\r\necho %LG_SSH_PASS%\r\n" : "#!/bin/sh\nprintf '%s\\n' \"$LG_SSH_PASS\"\n",
                { mode: 0o700 }
              )
              if (!isWin) chmodSync(askpass, 0o700)
              termEnv.SSH_ASKPASS = askpass
              termEnv.SSH_ASKPASS_REQUIRE = "force"
              termEnv.DISPLAY = termEnv.DISPLAY || "lg:0"
              termEnv.LG_SSH_PASS = sshPassword
            } else {
              sshArgs.push("-o", "BatchMode=yes")
            }

            if (sshPort !== undefined) {
              sshArgs.push("-p", String(sshPort))
            }
            if (sshPrivateKey) {
              const dir = ensureTmpDir()
              const keyPath = join(dir, "id_key")
              writeFileSync(keyPath, sshPrivateKey.endsWith("\n") ? sshPrivateKey : `${sshPrivateKey}\n`, {
                mode: 0o600,
              })
              if (!isWin) {
                try {
                  chmodSync(keyPath, 0o600)
                } catch {
                  // ignore
                }
              }
              sshArgs.push("-i", keyPath, "-o", "IdentitiesOnly=yes")
            } else if (sshIdentity) {
              const expandedKey = sshIdentity.replace(/^~(?=$|[\\/])/, os.homedir())
              sshArgs.push("-i", expandedKey)
            }
            if (sshJump) {
              sshArgs.push("-J", sshJump)
            }
            const targetDest = sshUser ? `${sshUser}@${sshHost}` : sshHost
            sshArgs.push(targetDest)
            sshArgs.push(
              "export TERM=xterm-256color COLORTERM=truecolor CLICOLOR=1 CLICOLOR_FORCE=1 FORCE_COLOR=1 NPM_CONFIG_COLOR=always PY_COLORS=1; if command -v bash >/dev/null 2>&1; then exec bash --noprofile --norc; else exec sh; fi"
            )

            const child = spawn("ssh", sshArgs, {
              detached: !isWin,
              stdio: ["pipe", "pipe", "pipe"],
              env: termEnv,
            })

            const entry = {
              id: terminalId,
              name,
              cwd: rawCwd || "~",
              isSsh: true,
              status: "idle" as "idle" | "running" | "closed",
              child: child as ChildProcess | null,
              buffer: "",
              activeSentinel: null as {
                token: string
                startOffset: number
                resolve: (res: { exitCode: number; cwd: string }) => void
              } | null,
            }

            let startupLog = ""
            let initSettled = false
            let rejectInitFn: ((err: Error) => void) | null = null

            const onData = (chunk: Buffer) => {
              const text = chunk.toString("utf8")
              if (!initSettled) startupLog = `${startupLog}${text}`.slice(-4000)
              entry.buffer += text
              const maxBuf = entry.activeSentinel ? 6 * 1024 * 1024 : 256_000
              if (entry.buffer.length > maxBuf) {
                const trim = entry.buffer.length - maxBuf
                entry.buffer = entry.buffer.slice(trim)
                if (entry.activeSentinel) {
                  entry.activeSentinel.startOffset = Math.max(0, entry.activeSentinel.startOffset - trim)
                }
              }
              if (entry.activeSentinel) {
                const re = new RegExp(`${entry.activeSentinel.token}:(-?\\d+):([^\\r\\n]*)\\r?\\n`)
                const slice = entry.buffer.slice(entry.activeSentinel.startOffset)
                const m = re.exec(slice)
                if (m) {
                  const exitCode = Number(m[1])
                  const nextCwd = m[2].trim() || entry.cwd
                  const before = entry.buffer.slice(0, entry.activeSentinel.startOffset + m.index)
                  const after = entry.buffer.slice(entry.activeSentinel.startOffset + m.index + m[0].length)
                  entry.buffer = before + after
                  entry.cwd = nextCwd
                  entry.status = "idle"
                  const w = entry.activeSentinel
                  entry.activeSentinel = null
                  w.resolve({ exitCode: Number.isFinite(exitCode) ? exitCode : 0, cwd: nextCwd })
                }
              }
            }

            child.stdout?.on("data", onData)
            child.stderr?.on("data", onData)
            child.stdin?.on("error", () => {})
            child.on("close", (code) => {
              entry.child = null
              entry.status = "closed"
              cleanupTmp()
              if (!initSettled && rejectInitFn) {
                initSettled = true
                this.terminals.delete(terminalId)
                const detail = startupLog.trim().slice(-600)
                const mdnsHint =
                  process.platform === "darwin" &&
                  /\.local\b/i.test(sshHost) &&
                  /Could not resolve hostname|nodename nor servname|No route to host/i.test(detail)
                    ? " (Hint: on macOS 15+, grant Local Network access in System Settings → Privacy & Security → Local Network → Lessgravity, or connect using the host's LAN IP address.)"
                    : ""
                rejectInitFn(
                  new Error(
                    detail
                      ? `SSH connection to ${targetDest} failed: ${detail}${mdnsHint}`
                      : `SSH connection to ${targetDest} closed (exit ${code ?? "unknown"})`
                  )
                )
                return
              }
              if (entry.activeSentinel) {
                const w = entry.activeSentinel
                entry.activeSentinel = null
                w.resolve({ exitCode: typeof code === "number" ? code : 1, cwd: entry.cwd })
              }
            })
            child.on("error", (err) => {
              entry.child = null
              entry.status = "closed"
              cleanupTmp()
              if (!initSettled && rejectInitFn) {
                initSettled = true
                this.terminals.delete(terminalId)
                rejectInitFn(new Error(`Failed to spawn ssh on PC: ${err.message}`))
              }
            })

            this.terminals.set(terminalId, entry)

            const initToken = `__LG_PCSSHINIT_${Date.now()}_${Math.random().toString(36).slice(2, 8)}__`
            const safeCd = rawCwd ? `cd -- '${rawCwd.replace(/'/g, "'\\''")}' 2>/dev/null || true\n` : ""
            await new Promise<void>((resolveInit, rejectInit) => {
              rejectInitFn = rejectInit
              const timer = setTimeout(() => {
                if (initSettled) return
                initSettled = true
                try {
                  if (!isWin && typeof child.pid === "number") process.kill(-child.pid, "SIGTERM")
                  else child.kill("SIGTERM")
                } catch {
                  // ignore
                }
                this.terminals.delete(terminalId)
                cleanupTmp()
                const detail = startupLog.trim().slice(-600)
                rejectInit(
                  new Error(
                    detail
                      ? `SSH connection to ${targetDest} timed out: ${detail}`
                      : `SSH connection to ${targetDest} timed out (20s)`
                  )
                )
              }, 20_000)
              entry.activeSentinel = {
                token: initToken,
                startOffset: 0,
                resolve: ({ cwd }) => {
                  if (initSettled) return
                  initSettled = true
                  clearTimeout(timer)
                  entry.cwd = cwd || entry.cwd
                  entry.buffer = ""
                  cleanupTmp()
                  resolveInit()
                },
              }
              child.stdin!.write(`${safeCd}printf '%s:%d:%s\\n' '${initToken}' 0 "$(pwd -P)"\n`)
            })

            return { ok: true, terminalId, name, cwd: entry.cwd, status: "idle" }
          } catch (err) {
            cleanupTmp()
            throw err
          }
        }

        const resolvedCwd = rawCwd
          ? resolve(rawCwd.replace(/^~(?=$|[\\/])/, os.homedir()))
          : os.homedir()
        if (!existsSync(resolvedCwd)) {
          throw new Error(`Directory does not exist on PC: ${resolvedCwd}`)
        }
        const shell = isWin ? process.env.ComSpec || "cmd.exe" : "/bin/bash"
        const shellArgs = isWin ? ["/Q"] : ["--noprofile", "--norc"]
        const termEnv = buildPcShellEnv({
          TERM: "xterm-256color",
          COLORTERM: "truecolor",
          CLICOLOR: "1",
          CLICOLOR_FORCE: "1",
          FORCE_COLOR: "1",
          NPM_CONFIG_COLOR: "always",
          PY_COLORS: "1",
          CARGO_TERM_COLOR: "always",
          LSCOLORS: "GxFxCxDxBxegedabagaced",
          LS_COLORS:
            "di=1;36:ln=1;35:so=1;32:pi=33:ex=1;32:bd=34;46:cd=34;43:su=30;41:sg=30;46:tw=30;42:ow=30;43",
        })
        delete termEnv.NO_COLOR
        const child = spawn(shell, shellArgs, {
          cwd: resolvedCwd,
          detached: !isWin,
          stdio: ["pipe", "pipe", "pipe"],
          env: termEnv,
        })
        const entry = {
          id: terminalId,
          name,
          cwd: resolvedCwd,
          status: "idle" as "idle" | "running" | "closed",
          child: child as ChildProcess | null,
          buffer: "",
          activeSentinel: null as {
            token: string
            startOffset: number
            resolve: (res: { exitCode: number; cwd: string }) => void
          } | null,
        }
        const onData = (chunk: Buffer) => {
          entry.buffer += chunk.toString("utf8")
          if (entry.buffer.length > 256_000) {
            const trim = entry.buffer.length - 256_000
            entry.buffer = entry.buffer.slice(trim)
            if (entry.activeSentinel) {
              entry.activeSentinel.startOffset = Math.max(0, entry.activeSentinel.startOffset - trim)
            }
          }
          if (entry.activeSentinel) {
            const re = new RegExp(`${entry.activeSentinel.token}:(-?\\d+):([^\\r\\n]*)\\r?\\n`)
            const slice = entry.buffer.slice(entry.activeSentinel.startOffset)
            const m = re.exec(slice)
            if (m) {
              const exitCode = Number(m[1])
              const nextCwd = m[2].trim() || entry.cwd
              const before = entry.buffer.slice(0, entry.activeSentinel.startOffset + m.index)
              const after = entry.buffer.slice(entry.activeSentinel.startOffset + m.index + m[0].length)
              entry.buffer = before + after
              entry.cwd = nextCwd
              entry.status = "idle"
              const w = entry.activeSentinel
              entry.activeSentinel = null
              w.resolve({ exitCode: Number.isFinite(exitCode) ? exitCode : 0, cwd: nextCwd })
            }
          }
        }
        child.stdout?.on("data", onData)
        child.stderr?.on("data", onData)
        child.on("close", () => {
          entry.child = null
          entry.status = "closed"
          if (entry.activeSentinel) {
            const w = entry.activeSentinel
            entry.activeSentinel = null
            w.resolve({ exitCode: 1, cwd: entry.cwd })
          }
        })
        this.terminals.set(terminalId, entry)
        return { ok: true, terminalId, name, cwd: resolvedCwd, status: "idle" }
      }

      case "pc_terminal_exec": {
        const terminalId = String(args.terminalId || "")
        const command = String(args.command || "")
        const waitMs = Math.max(300, Math.min(180_000, Number(args.waitMs || 15_000)))
        const entry = this.terminals.get(terminalId)
        if (!entry || !entry.child || !entry.child.stdin?.writable || entry.status === "closed") {
          throw new Error(`PC terminal not found or closed: ${terminalId}`)
        }
        if (entry.activeSentinel) {
          throw new Error(`PC terminal '${entry.name}' is currently busy running a command`)
        }
        const sentinel = {
          token: `__LG_PCDONE_${Date.now()}_${Math.random().toString(36).slice(2, 8)}__`,
          startOffset: entry.buffer.length,
          resolve: (_res: { exitCode: number; cwd: string }) => {},
        }
        const token = sentinel.token
        entry.status = "running"

        const done = await new Promise<{ finished: boolean; exitCode: number | null; cwd: string }>((resolveWait) => {
          let settled = false
          const finish = (r: { finished: boolean; exitCode: number | null; cwd: string }) => {
            if (settled) return
            settled = true
            clearTimeout(timer)
            this.runningCommands.delete(requestId)
            resolveWait(r)
          }
          const timer = setTimeout(() => finish({ finished: false, exitCode: null, cwd: entry.cwd }), waitMs)
          this.runningCommands.set(requestId, {
            kill: () => {
              interruptPcShellChildren(entry.child)
              if (entry.activeSentinel === sentinel) {
                entry.activeSentinel = null
              }
              entry.status = "idle"
              finish({ finished: false, exitCode: 130, cwd: entry.cwd })
            },
          })
          sentinel.resolve = ({ exitCode, cwd }) => finish({ finished: true, exitCode, cwd })
          entry.activeSentinel = sentinel
          const line =
            process.platform === "win32" && !entry.isSsh
              ? `${command}\r\necho ${token}:%ERRORLEVEL%:%CD%\r\n`
              : `${command}\n__lg_ec=$?\nprintf '%s:%d:%s\\n' '${token}' "$__lg_ec" "$(pwd -P)"\n`
          entry.child!.stdin!.write(line)
        })

        const resultOutput = entry.buffer.slice(Math.max(0, sentinel.startOffset))
        if (entry.buffer.length > 256_000 && !entry.activeSentinel) {
          entry.buffer = entry.buffer.slice(-256_000)
        }
        return {
          ok: true,
          terminalId,
          status: done.finished ? "idle" : entry.status,
          exitCode: done.exitCode,
          cwd: done.cwd,
          output: resultOutput,
          offset: entry.buffer.length,
        }
      }

      case "pc_terminal_read": {
        const terminalId = String(args.terminalId || "")
        const entry = this.terminals.get(terminalId)
        if (!entry) throw new Error(`PC terminal not found: ${terminalId}`)
        const fromOffset = Math.max(0, Number(args.fromOffset || 0))
        return {
          ok: true,
          terminalId,
          status: entry.status,
          cwd: entry.cwd,
          output: entry.buffer.slice(fromOffset),
          ...(entry.activeSentinel
            ? { activeOutput: entry.buffer.slice(Math.max(0, entry.activeSentinel.startOffset)) }
            : {}),
          offset: entry.buffer.length,
        }
      }

      case "pc_terminal_write": {
        const terminalId = String(args.terminalId || "")
        const entry = this.terminals.get(terminalId)
        if (!entry || !entry.child || entry.status === "closed") {
          throw new Error(`PC terminal not found or closed: ${terminalId}`)
        }
        if (args.interrupt) {
          if (entry.isSsh) {
            try {
              if (entry.child.stdin?.writable) entry.child.stdin.write("\x03")
            } catch {
              // ignore
            }
          } else {
            interruptPcShellChildren(entry.child)
          }
          if (entry.activeSentinel) {
            const w = entry.activeSentinel
            entry.activeSentinel = null
            w.resolve({ exitCode: 130, cwd: entry.cwd })
          }
          entry.status = "idle"
        } else if (typeof args.input === "string" && entry.child.stdin?.writable) {
          entry.child.stdin.write(args.input)
        }
        return { ok: true, terminalId, status: entry.status }
      }

      case "pc_terminal_close": {
        const terminalId = String(args.terminalId || "")
        const entry = this.terminals.get(terminalId)
        if (entry) {
          try {
            if (process.platform !== "win32" && typeof entry.child?.pid === "number") {
              process.kill(-entry.child.pid, "SIGTERM")
            } else {
              entry.child?.kill("SIGTERM")
            }
          } catch {
            // ignore
          }
          entry.child = null
          entry.status = "closed"
          this.terminals.delete(terminalId)
        }
        return { ok: true, terminalId }
      }

      case "pc_git_discover": {
        const rawRoots = Array.isArray(args.rootPaths)
          ? args.rootPaths.map((r) => String(r || "").trim()).filter(Boolean)
          : typeof args.rootPath === "string" && args.rootPath.trim()
            ? [args.rootPath.trim()]
            : []
        const maxDepth = Math.max(0, Math.min(3, Number(args.maxDepth ?? 2)))
        const skipDirs = new Set([
          "node_modules",
          ".git",
          ".next",
          "dist",
          "dist-electron",
          "release",
          "build",
          "out",
          ".cache",
          ".venv",
          "venv",
          "__pycache__",
          "target",
          "vendor",
          "Pods",
          ".idea",
          ".vscode",
        ])
        const discovered: string[] = []
        const seen = new Set<string>()
        const recordRepo = (dirPath: string) => {
          const norm = resolve(dirPath)
          if (!seen.has(norm)) {
            seen.add(norm)
            discovered.push(norm)
          }
        }
        const scanDir = (dir: string, depth: number) => {
          if (discovered.length >= 40) return
          try {
            if (existsSync(join(dir, ".git"))) {
              recordRepo(dir)
              // Do not descend into nested repos if this dir itself is already a git repo (keeps scan fast)
              if (depth > 0) return
            }
          } catch {
            return
          }
          if (depth >= maxDepth) return
          let entries: Array<{ name: string | Buffer; isDirectory: () => boolean }>
          try {
            entries = readdirSync(dir, { withFileTypes: true })
          } catch {
            return
          }
          for (const entry of entries) {
            if (discovered.length >= 40) break
            if (!entry.isDirectory()) continue
            const name = String(entry.name)
            if (skipDirs.has(name) || name.startsWith(".") || name.startsWith("._")) continue
            const child = join(dir, name)
            if (existsSync(join(child, ".git"))) {
              recordRepo(child)
            } else if (depth + 1 < maxDepth) {
              scanDir(child, depth + 1)
            }
          }
        }
        for (const rawRoot of rawRoots) {
          const expanded = expandPcPath(rawRoot, "")
          if (!expanded || !existsSync(expanded)) continue
          try {
            if (statSync(expanded).isDirectory()) {
              scanDir(expanded, 0)
            }
          } catch {
            // ignore inaccessible paths
          }
        }
        return { ok: true, repos: discovered }
      }

      case "pc_git_exec": {
        const cwd = expandPcPath(args.cwd, "")
        if (!cwd || !existsSync(cwd) || !statSync(cwd).isDirectory()) {
          throw new Error(`PC Git directory not found: ${String(args.cwd || "")}`)
        }
        if (Array.isArray(args.deleteUntracked) && args.deleteUntracked.length > 0) {
          const baseDir = resolve(cwd)
          for (const rel of args.deleteUntracked) {
            const clean = String(rel || "").trim().replace(/\\/g, "/").replace(/^\/+/, "")
            if (!clean || clean.includes("..")) continue
            const full = resolve(baseDir, clean)
            if (full.startsWith(baseDir + sep) && existsSync(full)) {
              rmSync(full, { recursive: true, force: true })
            }
          }
          return { ok: true, stdout: "", stderr: "", exitCode: 0 }
        }
        const gitArgs = Array.isArray(args.args) ? args.args.map((a) => String(a)) : []
        if (gitArgs.length === 0) {
          throw new Error("git args are required")
        }
        const timeoutMs = Math.max(3_000, Math.min(120_000, Number(args.timeoutMs || 30_000)))
        const res = await new Promise<{ ok: boolean; stdout: string; stderr: string; exitCode: number }>((resolveExec) => {
          execFile(
            "git",
            ["-c", "safe.directory=*", ...gitArgs],
            {
              cwd,
              env: {
                ...process.env,
                LC_ALL: "C",
                GIT_TERMINAL_PROMPT: "0",
              },
              timeout: timeoutMs,
              maxBuffer: 12 * 1024 * 1024,
            },
            (err, stdout, stderr) => {
              if (err) {
                const code = typeof (err as { code?: unknown }).code === "number" ? Number((err as { code?: unknown }).code) : 1
                resolveExec({
                  ok: false,
                  stdout: String(stdout ?? ""),
                  stderr: String(stderr ?? err.message ?? ""),
                  exitCode: code,
                })
                return
              }
              resolveExec({
                ok: true,
                stdout: String(stdout ?? ""),
                stderr: String(stderr ?? ""),
                exitCode: 0,
              })
            }
          )
        })
        return res
      }

      case "pc_git_detect_credentials": {
        const extraHosts = Array.isArray(args.hosts) ? args.hosts.map((item) => String(item)) : undefined
        return await detectLocalGitCredentials(extraHosts)
      }

      case "pc_mcp_call": {
        const serverName = String(args.serverName || "pc-mcp").trim()
        const rawCmd = String(args.command || "").trim()
        if (!rawCmd) throw new Error("pc_mcp_call: command is required")
        const command = rawCmd.replace(/^~(?=$|[\\/])/, os.homedir())
        const cmdArgs = Array.isArray(args.args) ? args.args.map((a) => String(a)) : []
        const extraEnv =
          args.env && typeof args.env === "object" && !Array.isArray(args.env)
            ? Object.fromEntries(Object.entries(args.env as Record<string, unknown>).map(([k, v]) => [k, String(v ?? "")]))
            : {}
        const method = String(args.method || "").trim()
        if (!method) throw new Error("pc_mcp_call: method is required")
        const rpcParams =
          args.params && typeof args.params === "object" && !Array.isArray(args.params)
            ? (args.params as Record<string, unknown>)
            : {}
        const timeoutMs = Math.max(3_000, Math.min(180_000, Number(args.timeoutMs || 90_000)))
        return await this.callLocalStdioMcp(serverName, command, cmdArgs, extraEnv, method, rpcParams, timeoutMs)
      }

      default:
        throw new Error(`Unsupported PC tool: ${toolName}`)
    }
  }

  private disposeMcpWorker(key: string, err?: Error): void {
    const w = this.mcpWorkers.get(key)
    if (!w) return
    this.mcpWorkers.delete(key)
    if (w.idleTimer) {
      clearTimeout(w.idleTimer)
      w.idleTimer = null
    }
    for (const p of w.pending.values()) {
      clearTimeout(p.timer)
      p.reject(err || new Error(`PC MCP server '${w.serverName}' closed`))
    }
    w.pending.clear()
    try {
      w.child.kill("SIGTERM")
    } catch {
      // ignore
    }
  }

  private async callLocalStdioMcp(
    serverName: string,
    command: string,
    cmdArgs: string[],
    extraEnv: Record<string, string>,
    method: string,
    params: Record<string, unknown>,
    timeoutMs: number
  ): Promise<unknown> {
    const key = createHash("sha1")
      .update(JSON.stringify({ serverName, command, cmdArgs, extraEnv }))
      .digest("hex")
    let worker = this.mcpWorkers.get(key)
    if (!worker || worker.child.killed || worker.child.exitCode !== null) {
      if (worker) this.disposeMcpWorker(key)
      const child = spawn(command, cmdArgs, {
        cwd: os.homedir(),
        env: buildPcShellEnv(extraEnv),
        stdio: ["pipe", "pipe", "pipe"],
      })
      const created = {
        key,
        serverName,
        child,
        initialized: false,
        initPromise: null as Promise<void> | null,
        nextId: 1,
        idleTimer: null as ReturnType<typeof setTimeout> | null,
        stdoutBuf: Buffer.alloc(0),
        pending: new Map<
          number,
          { resolve: (val: unknown) => void; reject: (err: Error) => void; timer: ReturnType<typeof setTimeout> }
        >(),
      }
      let stderrTail = ""
      const handleMessage = (rawJson: string) => {
        const clean = rawJson.trim()
        if (!clean || !clean.startsWith("{")) return
        try {
          const msg = JSON.parse(clean) as {
            id?: number
            result?: unknown
            error?: { code?: number; message?: string }
          }
          if (typeof msg.id === "number") {
            const p = created.pending.get(msg.id)
            if (p) {
              created.pending.delete(msg.id)
              clearTimeout(p.timer)
              if (msg.error) {
                p.reject(new Error(`MCP '${serverName}' error (${msg.error.code ?? -1}): ${msg.error.message || "unknown"}`))
              } else {
                p.resolve(msg.result)
              }
            }
          }
        } catch {
          // ignore non-JSON stdout noise
        }
      }
      child.stdout?.on("data", (chunk: Buffer) => {
        created.stdoutBuf = Buffer.concat([created.stdoutBuf, chunk])
        // Support both Content-Length framed MCP and newline-delimited JSON-RPC stdio!
        while (created.stdoutBuf.length > 0) {
          const headStr = created.stdoutBuf.toString("utf8", 0, Math.min(created.stdoutBuf.length, 64))
          if (/^Content-Length:\s*(\d+)/i.test(headStr)) {
            const sepIdx = created.stdoutBuf.indexOf("\r\n\r\n")
            if (sepIdx < 0) break
            const header = created.stdoutBuf.toString("utf8", 0, sepIdx)
            const lenMatch = /Content-Length:\s*(\d+)/i.exec(header)
            const bodyLen = lenMatch ? Number.parseInt(lenMatch[1], 10) : 0
            if (created.stdoutBuf.length < sepIdx + 4 + bodyLen) break
            const body = created.stdoutBuf.toString("utf8", sepIdx + 4, sepIdx + 4 + bodyLen)
            created.stdoutBuf = created.stdoutBuf.subarray(sepIdx + 4 + bodyLen)
            handleMessage(body)
          } else {
            const nlIdx = created.stdoutBuf.indexOf(0x0a)
            if (nlIdx < 0) break
            const line = created.stdoutBuf.toString("utf8", 0, nlIdx)
            created.stdoutBuf = created.stdoutBuf.subarray(nlIdx + 1)
            handleMessage(line)
          }
        }
      })
      child.stderr?.on("data", (d: Buffer) => {
        stderrTail = `${stderrTail}${d.toString("utf8")}`.slice(-2000)
      })
      child.stdin?.on("error", () => {})
      child.on("error", (err) => {
        this.disposeMcpWorker(key, new Error(`Failed to spawn PC MCP '${serverName}' (${command}): ${err.message}`))
      })
      child.on("close", (code) => {
        this.disposeMcpWorker(
          key,
          new Error(`PC MCP '${serverName}' exited (code ${code ?? "?"})${stderrTail.trim() ? `: ${stderrTail.trim()}` : ""}`)
        )
      })
      this.mcpWorkers.set(key, created)
      worker = created
    }

    const bumpIdle = () => {
      if (worker!.idleTimer) clearTimeout(worker!.idleTimer)
      worker!.idleTimer = setTimeout(() => this.disposeMcpWorker(key), 5 * 60_000)
    }

    const sendRpc = (m: string, p: Record<string, unknown>, tMs: number): Promise<unknown> =>
      new Promise((resolveReq, rejectReq) => {
        const id = worker!.nextId++
        const timer = setTimeout(() => {
          worker!.pending.delete(id)
          rejectReq(new Error(`PC MCP '${serverName}' timed out on ${m} (${Math.round(tMs / 1000)}s)`))
        }, tMs)
        worker!.pending.set(id, { resolve: resolveReq, reject: rejectReq, timer })
        try {
          worker!.child.stdin?.write(`${JSON.stringify({ jsonrpc: "2.0", id, method: m, params: p })}\n`)
        } catch (err) {
          worker!.pending.delete(id)
          clearTimeout(timer)
          rejectReq(err instanceof Error ? err : new Error(String(err)))
        }
      })

    bumpIdle()
    if (!worker.initialized) {
      if (!worker.initPromise) {
        worker.initPromise = sendRpc(
          "initialize",
          {
            protocolVersion: "2024-11-05",
            capabilities: {},
            clientInfo: { name: "lessgravity-pc-bridge", version: "2.49.0" },
          },
          Math.min(timeoutMs, 15_000)
        ).then(() => {
          worker!.initialized = true
          try {
            worker!.child.stdin?.write(`${JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized", params: {} })}\n`)
          } catch {
            // ignore
          }
        })
      }
      await worker.initPromise
    }
    bumpIdle()
    return await sendRpc(method, params, timeoutMs)
  }

  stop(): void {
    this.shutdown()
  }

  shutdown(): void {
    this.killAllHarnessProcesses()
    for (const key of Array.from(this.mcpWorkers.keys())) {
      this.disposeMcpWorker(key)
    }
    for (const t of this.terminals.values()) {
      try {
        if (process.platform !== "win32" && typeof t.child?.pid === "number") {
          process.kill(-t.child.pid, "SIGTERM")
        } else {
          t.child?.kill("SIGTERM")
        }
      } catch {
        // ignore
      }
    }
    this.terminals.clear()
    this.disconnectSocket()
  }
}
