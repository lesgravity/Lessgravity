import { execFile, spawn } from "node:child_process"
import { existsSync, readFileSync } from "node:fs"
import os from "node:os"
import { join } from "node:path"

export type DetectedGitProvider = "github" | "gitlab" | "bitbucket" | "gitea" | "custom"

export interface DetectedLocalGitCredential {
  host: string
  provider: DetectedGitProvider
  label: string
  username: string
  token: string
  tokenPreview: string
  source: string
  authorName?: string
  authorEmail?: string
}

export interface DetectedLocalGitResult {
  authorName: string
  authorEmail: string
  defaultBranch: string
  credentials: DetectedLocalGitCredential[]
  checkedSources: string[]
  hostname: string
  platform: string
}

function normalizeHost(raw: string): string {
  return String(raw || "")
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/\/.*$/, "")
    .replace(/^[^@]+@/, "")
    .replace(/:\d+$/, "")
}

function classifyProvider(host: string): DetectedGitProvider {
  const lower = host.toLowerCase()
  if (lower === "github.com" || lower.includes("github")) return "github"
  if (lower === "gitlab.com" || lower.includes("gitlab")) return "gitlab"
  if (lower === "bitbucket.org" || lower.includes("bitbucket")) return "bitbucket"
  if (lower.includes("gitea") || lower.includes("forgejo") || lower.includes("codeberg")) return "gitea"
  return "custom"
}

function defaultUsernameForProvider(provider: DetectedGitProvider): string {
  if (provider === "github") return "x-access-token"
  if (provider === "gitlab") return "oauth2"
  if (provider === "bitbucket") return "x-token-auth"
  return "git"
}

function maskToken(token: string): string {
  const clean = token.trim()
  if (clean.length <= 8) return "••••••••"
  return `${clean.slice(0, 4)}••••${clean.slice(-4)}`
}

function buildAugmentedEnv(): NodeJS.ProcessEnv {
  const currentPath = process.env.PATH || ""
  const extraPaths =
    process.platform === "darwin"
      ? ["/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/bin"]
      : process.platform === "linux"
        ? ["/usr/local/bin", "/usr/bin", "/bin", join(os.homedir(), ".local", "bin")]
        : []
  const merged = Array.from(new Set([...extraPaths, ...currentPath.split(process.platform === "win32" ? ";" : ":")]))
    .filter(Boolean)
    .join(process.platform === "win32" ? ";" : ":")
  return {
    ...process.env,
    PATH: merged,
    GIT_TERMINAL_PROMPT: "0",
    GCM_INTERACTIVE: "never",
    GH_PROMPT_DISABLED: "1",
  }
}

function runExecFile(cmd: string, args: string[], timeoutMs = 3500): Promise<string> {
  return new Promise((resolve) => {
    try {
      execFile(
        cmd,
        args,
        {
          timeout: timeoutMs,
          maxBuffer: 1024 * 1024,
          windowsHide: true,
          env: buildAugmentedEnv(),
        },
        (err, stdout) => {
          if (err) {
            resolve("")
            return
          }
          resolve(String(stdout || "").trim())
        }
      )
    } catch {
      resolve("")
    }
  })
}

function runGitCredentialFill(host: string, timeoutMs = 3000): Promise<{ username: string; password: string } | null> {
  return new Promise((resolve) => {
    let settled = false
    const finish = (val: { username: string; password: string } | null) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve(val)
    }

    let child: ReturnType<typeof spawn> | null = null
    const timer = setTimeout(() => {
      try {
        child?.kill("SIGKILL")
      } catch {
        // ignore
      }
      finish(null)
    }, timeoutMs)

    try {
      child = spawn("git", ["-c", "credential.interactive=never", "credential", "fill"], {
        stdio: ["pipe", "pipe", "ignore"],
        windowsHide: true,
        env: buildAugmentedEnv(),
      })
      let out = ""
      child.stdout?.on("data", (chunk: Buffer) => {
        out += chunk.toString("utf8")
      })
      child.on("error", () => finish(null))
      child.on("close", (code) => {
        if (code !== 0 || !out.trim()) {
          finish(null)
          return
        }
        let username = ""
        let password = ""
        for (const line of out.split(/\r?\n/)) {
          if (line.startsWith("username=")) username = line.slice("username=".length).trim()
          else if (line.startsWith("password=")) password = line.slice("password=".length).trim()
        }
        if (password) {
          finish({ username, password })
        } else {
          finish(null)
        }
      })
      child.stdin?.on("error", () => {})
      child.stdin?.end(`protocol=https\nhost=${host}\n\n`)
    } catch {
      finish(null)
    }
  })
}

function parseGhHostsYml(filePath: string): Array<{ host: string; user?: string; token?: string }> {
  if (!existsSync(filePath)) return []
  try {
    const raw = readFileSync(filePath, "utf8")
    const entries: Array<{ host: string; user?: string; token?: string }> = []
    let currentHost = ""
    let currentUser = ""
    let currentToken = ""
    const flush = () => {
      if (currentHost) {
        entries.push({
          host: normalizeHost(currentHost),
          ...(currentUser ? { user: currentUser } : {}),
          ...(currentToken ? { token: currentToken } : {}),
        })
      }
      currentHost = ""
      currentUser = ""
      currentToken = ""
    }
    for (const line of raw.split(/\r?\n/)) {
      if (!line.trim() || line.trim().startsWith("#")) continue
      const topMatch = /^([A-Za-z0-9._-]+):\s*$/.exec(line)
      if (topMatch) {
        flush()
        currentHost = topMatch[1]
        continue
      }
      if (!currentHost) continue
      const userMatch = /^\s+user:\s*["']?([^"'\s#]+)["']?/.exec(line)
      if (userMatch && !currentUser) currentUser = userMatch[1]
      const tokenMatch = /^\s+oauth_token:\s*["']?([^"'\s#]+)["']?/.exec(line)
      if (tokenMatch && !currentToken) currentToken = tokenMatch[1]
    }
    flush()
    return entries.filter((item) => item.host.includes("."))
  } catch {
    return []
  }
}

function parseGlabConfigYml(filePath: string): Array<{ host: string; user?: string; token?: string }> {
  if (!existsSync(filePath)) return []
  try {
    const raw = readFileSync(filePath, "utf8")
    const entries: Array<{ host: string; user?: string; token?: string }> = []
    let inHosts = false
    let currentHost = ""
    let currentUser = ""
    let currentToken = ""
    const flush = () => {
      if (currentHost && currentToken) {
        entries.push({
          host: normalizeHost(currentHost),
          ...(currentUser ? { user: currentUser } : {}),
          token: currentToken,
        })
      }
      currentHost = ""
      currentUser = ""
      currentToken = ""
    }
    for (const line of raw.split(/\r?\n/)) {
      if (!line.trim() || line.trim().startsWith("#")) continue
      if (/^hosts:\s*$/.test(line)) {
        inHosts = true
        continue
      }
      if (inHosts && /^\S/.test(line)) {
        flush()
        inHosts = false
        continue
      }
      if (!inHosts) continue
      const hostMatch = /^\s{2}([A-Za-z0-9._-]+):\s*$/.exec(line)
      if (hostMatch) {
        flush()
        currentHost = hostMatch[1]
        continue
      }
      if (!currentHost) continue
      const tokenMatch = /^\s+token:\s*["']?([^"'\s#]+)["']?/.exec(line)
      if (tokenMatch && !currentToken) currentToken = tokenMatch[1]
      const userMatch = /^\s+user:\s*["']?([^"'\s#]+)["']?/.exec(line)
      if (userMatch && !currentUser) currentUser = userMatch[1]
    }
    flush()
    return entries.filter((item) => item.host.includes("."))
  } catch {
    return []
  }
}

function parseGitCredentialsFile(filePath: string): Array<{ host: string; username: string; token: string }> {
  if (!existsSync(filePath)) return []
  try {
    const raw = readFileSync(filePath, "utf8")
    const results: Array<{ host: string; username: string; token: string }> = []
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim()
      if (!trimmed || trimmed.startsWith("#")) continue
      try {
        const parsed = new URL(trimmed)
        if ((parsed.protocol === "https:" || parsed.protocol === "http:") && parsed.password) {
          const host = normalizeHost(parsed.hostname)
          if (host) {
            results.push({
              host,
              username: decodeURIComponent(parsed.username || ""),
              token: decodeURIComponent(parsed.password),
            })
          }
        }
      } catch {
        // skip malformed lines
      }
    }
    return results
  } catch {
    return []
  }
}

function extractHostsFromGitConfig(filePath: string): string[] {
  if (!existsSync(filePath)) return []
  try {
    const raw = readFileSync(filePath, "utf8")
    const hosts = new Set<string>()
    const urlMatches = raw.matchAll(/https?:\/\/([A-Za-z0-9._-]+)/g)
    for (const match of urlMatches) {
      const host = normalizeHost(match[1])
      if (host && host.includes(".")) hosts.add(host)
    }
    return Array.from(hosts)
  } catch {
    return []
  }
}

export async function detectLocalGitCredentials(extraHosts?: string[]): Promise<DetectedLocalGitResult> {
  const home = os.homedir()
  const checkedSources: string[] = []
  const [authorName, authorEmail, defaultBranch, credHelper] = await Promise.all([
    runExecFile("git", ["config", "--global", "user.name"]),
    runExecFile("git", ["config", "--global", "user.email"]),
    runExecFile("git", ["config", "--global", "init.defaultBranch"]),
    runExecFile("git", ["config", "--global", "credential.helper"]),
  ])
  if (authorName || authorEmail) checkedSources.push("git config --global")

  const credentials: DetectedLocalGitCredential[] = []
  const seenKeys = new Set<string>()

  const addCredential = (entry: {
    host: string
    username?: string
    token: string
    source: string
  }) => {
    const host = normalizeHost(entry.host)
    const token = String(entry.token || "").trim()
    if (!host || !token) return
    const dedupKey = `${host}::${token}`
    if (seenKeys.has(dedupKey)) return
    seenKeys.add(dedupKey)
    const provider = classifyProvider(host)
    const username = String(entry.username || "").trim() || defaultUsernameForProvider(provider)
    const providerTitle =
      provider === "github"
        ? "GitHub"
        : provider === "gitlab"
          ? "GitLab"
          : provider === "bitbucket"
            ? "Bitbucket"
            : provider === "gitea"
              ? "Gitea"
              : "Git"
    credentials.push({
      host,
      provider,
      label: `${providerTitle} (${host})`,
      username,
      token,
      tokenPreview: maskToken(token),
      source: entry.source,
      ...(authorName ? { authorName } : {}),
      ...(authorEmail ? { authorEmail } : {}),
    })
  }

  // 1. GitHub CLI (~/.config/gh/hosts.yml + `gh auth token`)
  const ghConfigPaths = [
    join(home, ".config", "gh", "hosts.yml"),
    ...(process.env.APPDATA ? [join(process.env.APPDATA, "GitHub CLI", "hosts.yml")] : []),
  ]
  const ghEntries: Array<{ host: string; user?: string; token?: string }> = []
  for (const ghPath of ghConfigPaths) {
    ghEntries.push(...parseGhHostsYml(ghPath))
  }
  const ghHostsToCheck = new Map<string, { user?: string; token?: string }>()
  for (const entry of ghEntries) {
    ghHostsToCheck.set(entry.host, { user: entry.user, token: entry.token })
  }
  if (!ghHostsToCheck.has("github.com")) {
    ghHostsToCheck.set("github.com", {})
  }
  for (const [host, meta] of ghHostsToCheck.entries()) {
    let token = meta.token || ""
    if (!token) {
      token = await runExecFile("gh", ["auth", "token", "--hostname", host])
    }
    if (token) {
      checkedSources.push("GitHub CLI (gh)")
      addCredential({
        host,
        username: meta.user || "x-access-token",
        token,
        source: "GitHub CLI (gh)",
      })
    }
  }

  // 2. GitLab CLI (~/.config/glab-cli/config.yml)
  const glabPaths = [
    join(home, ".config", "glab-cli", "config.yml"),
    ...(process.env.APPDATA ? [join(process.env.APPDATA, "glab-cli", "config.yml")] : []),
  ]
  for (const glabPath of glabPaths) {
    const glabEntries = parseGlabConfigYml(glabPath)
    if (glabEntries.length > 0) {
      checkedSources.push("GitLab CLI (glab)")
      for (const entry of glabEntries) {
        if (entry.token) {
          addCredential({
            host: entry.host,
            username: entry.user || "oauth2",
            token: entry.token,
            source: "GitLab CLI (glab)",
          })
        }
      }
    }
  }

  // 3. ~/.git-credentials (and custom store file if configured)
  const credFiles = new Set<string>([
    join(home, ".git-credentials"),
    join(home, ".config", "git", "credentials"),
  ])
  const storeMatch = /--file[=\s]+["']?([^"'\s]+)["']?/.exec(credHelper || "")
  if (storeMatch && storeMatch[1]) {
    credFiles.add(storeMatch[1].replace(/^~(?=$|[\\/])/, home))
  }
  for (const credFile of credFiles) {
    const fileEntries = parseGitCredentialsFile(credFile)
    if (fileEntries.length > 0) {
      checkedSources.push("~/.git-credentials")
      for (const entry of fileEntries) {
        addCredential({
          host: entry.host,
          username: entry.username,
          token: entry.token,
          source: "~/.git-credentials",
        })
      }
    }
  }

  // 4. Native Git credential helper (macOS Keychain / Windows Credential Manager / libsecret)
  const candidateHosts = new Set<string>([
    "github.com",
    "gitlab.com",
    "bitbucket.org",
    ...extractHostsFromGitConfig(join(home, ".gitconfig")),
    ...(Array.isArray(extraHosts) ? extraHosts.map(normalizeHost).filter(Boolean) : []),
  ])
  const helperLabel =
    process.platform === "darwin"
      ? "macOS Keychain (git)"
      : process.platform === "win32"
        ? "Windows Credential Manager (git)"
        : "Git Credential Helper"

  const fillResults = await Promise.all(
    Array.from(candidateHosts)
      .slice(0, 10)
      .map(async (host) => {
        const filled = await runGitCredentialFill(host)
        return filled ? { host, ...filled } : null
      })
  )
  let foundViaFill = false
  for (const item of fillResults) {
    if (!item) continue
    foundViaFill = true
    addCredential({
      host: item.host,
      username: item.username,
      token: item.password,
      source: helperLabel,
    })
  }
  if (foundViaFill) checkedSources.push(helperLabel)

  return {
    authorName,
    authorEmail,
    defaultBranch,
    credentials,
    checkedSources: Array.from(new Set(checkedSources)),
    hostname: os.hostname(),
    platform: process.platform,
  }
}
