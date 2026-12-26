import { execFile, spawn } from "node:child_process"
import { randomBytes } from "node:crypto"
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs"
import { homedir, networkInterfaces } from "node:os"
import { join, resolve } from "node:path"
import { promisify } from "node:util"
import { etr } from "./i18n"

const execFileAsync = promisify(execFile)

/**
 * Returns non-loopback host IPv4 addresses reachable over LAN (and VPN mesh like Tailscale),
 * prioritizing physical Wi-Fi/Ethernet interfaces first and excluding Docker/link-local bridges.
 */
function getHostLanIpv4s(): string[] {
  const ifaces = networkInterfaces()
  const ranked: Array<{ ip: string; rank: number }> = []
  const seen = new Set<string>()
  const skipIfaceRe = /^(lo\d*|docker\d*|br-[a-f0-9]+|veth.*|virbr.*|awdl\d*|llw\d*|anpi\d*|bridge\d*|ap\d*|gif\d*|stf\d*)$/i

  for (const [name, addrs] of Object.entries(ifaces)) {
    if (!addrs || skipIfaceRe.test(name)) continue
    for (const addr of addrs) {
      if (addr.internal || addr.family !== "IPv4") continue
      const ip = addr.address
      if (!ip || ip.startsWith("127.") || ip.startsWith("169.254.") || seen.has(ip)) continue
      seen.add(ip)
      const isPhysical = /^(en\d+|eth\d+|wlan\d+|wlp.*|enp.*|wi-fi|ethernet)/i.test(name)
      const isPrivateLan =
        ip.startsWith("192.168.") ||
        ip.startsWith("10.") ||
        /^172\.(1[6-9]|2\d|3[01])\./.test(ip)
      const isTailscale = /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(ip)
      const rank = isPhysical && isPrivateLan ? 0 : isPrivateLan ? 1 : isTailscale ? 2 : 3
      ranked.push({ ip, rank })
    }
  }
  ranked.sort((a, b) => a.rank - b.rank || a.ip.localeCompare(b.ip))
  return ranked.map((r) => r.ip)
}

/**
 * Ensures Docker Desktop / Colima / OrbStack / Homebrew binary directories are in PATH
 * even when Electron is launched from macOS Finder/Dock with a stripped environment.
 */
function buildDockerEnv(): NodeJS.ProcessEnv {
  const sep = process.platform === "win32" ? ";" : ":"
  const extras =
    process.platform === "win32"
      ? []
      : [
          join(homedir(), ".docker", "bin"),
          "/usr/local/bin",
          "/opt/homebrew/bin",
          "/Applications/Docker.app/Contents/Resources/bin",
          join(homedir(), ".orbstack", "bin"),
          join(homedir(), ".rd", "bin"),
        ]
  const current = (process.env.PATH || "").split(sep).filter(Boolean)
  const merged = Array.from(new Set([...extras, ...current])).join(sep)
  return { ...process.env, PATH: merged }
}

export interface DockerUpdateProgress {
  status: "idle" | "pulling" | "building" | "recreating" | "waiting_health" | "done" | "error"
  targetTag: string
  image: string
  message: string
  error?: string
}

export interface DockerStatus {
  installed: boolean
  daemonRunning: boolean
  composeAvailable: boolean
  version: string | null
  containerName: string
  containerRunning: boolean
  containerStatus: string
  port: number
  bindHost: "0.0.0.0" | "127.0.0.1"
  lanExposed: boolean
  lanUrls: string[]
  localUrl: string
  hasLocalAdminKey: boolean
  deployDir: string
  detectedLocalDir?: string | null
  error?: string
}

export interface LocalDockerImageInfo {
  id: string
  repository: string
  tag: string
  fullName: string
  size: string
  createdSince: string
}

export interface LocalDeployOptions {
  image?: string
  port?: number
  exposeLan?: boolean
  preferLocalBuild?: boolean
  localSourceMode?: "folder" | "image" | "tar"
  localBuildDir?: string
  localImage?: string
  localImageTar?: string
}

export interface LocalDeployResult {
  ok: boolean
  url: string
  adminApiKey: string
  isLocalDeploy: boolean
  logs: string
  error?: string
}

const DEFAULT_IMAGE = "ghcr.io/lesgravity/lessgravity-engine:latest"
const COMPOSE_PROJECT_NAME = "lessgravity-engine"
const CONTAINER_NAME = "lessgravity-engine"
const POSTGRES_CONTAINER_NAME = "lessgravity-postgres"
const KNOWN_CONTAINER_NAMES = ["lessgravity-engine", "lessgravity-engine-local"]

export class DockerDeployManager {
  private readonly deployDir: string
  private readonly envPath: string
  private readonly composePath: string
  private readonly logs: string[] = []
  private activeContainerName: string = CONTAINER_NAME
  private readonly updateProgressListeners = new Set<(p: DockerUpdateProgress) => void>()
  private updateProgress: DockerUpdateProgress = {
    status: "idle",
    targetTag: "",
    image: "",
    message: "",
  }
  private activeUpdatePromise: Promise<{
    ok: boolean
    image: string
    logs: string
    error?: string
  }> | null = null

  constructor(
    userDataDir: string,
    private readonly localRepoHint?: string
  ) {
    const primaryDir = join(userDataDir, "lessgravity-engine")
    const legacyDir = join(userDataDir, "lessgravity-engine-local")
    this.deployDir = existsSync(primaryDir) || !existsSync(legacyDir) ? primaryDir : legacyDir
    this.envPath = join(this.deployDir, ".env")
    this.composePath = join(this.deployDir, "docker-compose.yml")
    mkdirSync(this.deployDir, { recursive: true })
  }

  onUpdateProgress(listener: (p: DockerUpdateProgress) => void): () => void {
    this.updateProgressListeners.add(listener)
    return () => {
      this.updateProgressListeners.delete(listener)
    }
  }

  getUpdateProgress(): DockerUpdateProgress {
    return { ...this.updateProgress }
  }

  private setUpdateProgress(next: Partial<DockerUpdateProgress>): void {
    this.updateProgress = { ...this.updateProgress, ...next }
    const snapshot = { ...this.updateProgress }
    for (const fn of Array.from(this.updateProgressListeners)) {
      try {
        fn(snapshot)
      } catch {
        // isolate subscriber errors
      }
    }
  }

  private pushLog(line: string): void {
    const entry = `[${new Date().toISOString()}] ${line}`
    this.logs.push(entry)
    if (this.logs.length > 300) this.logs.splice(0, this.logs.length - 300)
  }

  private readLocalAdminKey(): string | null {
    if (!existsSync(this.envPath)) return null
    const raw = readFileSync(this.envPath, "utf8")
    const match = raw.match(/^LESSGRAVITY_ADMIN_KEY=(.+)$/m)
    return match?.[1]?.trim() || null
  }

  private readLocalPort(): number {
    if (!existsSync(this.envPath)) return 8787
    const raw = readFileSync(this.envPath, "utf8")
    const match = raw.match(/^PORT=(\d+)$/m)
    return match ? Number(match[1]) : 8787
  }

  private readBindHost(): "0.0.0.0" | "127.0.0.1" {
    if (existsSync(this.envPath)) {
      const raw = readFileSync(this.envPath, "utf8")
      const match = raw.match(/^BIND_HOST=(.+)$/m)
      if (match?.[1]) {
        const val = match[1].trim().toLowerCase()
        return val === "127.0.0.1" || val === "localhost" ? "127.0.0.1" : "0.0.0.0"
      }
    }
    if (existsSync(this.composePath)) {
      try {
        const yaml = readFileSync(this.composePath, "utf8")
        if (/["']?127\.0\.0\.1:\d+:\d+["']?/.test(yaml)) return "127.0.0.1"
      } catch {
        // fall through to default
      }
    }
    return "0.0.0.0"
  }

  private writeEnvSettings(updates: Record<string, string>): void {
    const existing = existsSync(this.envPath) ? readFileSync(this.envPath, "utf8") : ""
    const lines = existing ? existing.split(/\r?\n/) : []
    const pending = new Map(Object.entries(updates))
    const nextLines = lines.map((line) => {
      const idx = line.indexOf("=")
      if (idx <= 0 || line.trimStart().startsWith("#")) return line
      const key = line.slice(0, idx).trim()
      if (!pending.has(key)) return line
      const val = pending.get(key)!
      pending.delete(key)
      return `${key}=${val}`
    })
    while (nextLines.length > 0 && nextLines[nextLines.length - 1] === "") {
      nextLines.pop()
    }
    for (const [key, val] of pending.entries()) {
      nextLines.push(`${key}=${val}`)
    }
    nextLines.push("")
    writeFileSync(this.envPath, nextLines.join("\n"), { mode: 0o600 })
  }

  private async inspectLivePortBinding(
    containerName: string,
    port: number
  ): Promise<{ bindHost: "0.0.0.0" | "127.0.0.1"; lanExposed: boolean } | null> {
    try {
      const { stdout } = await execFileAsync(
        "docker",
        ["port", containerName, `${port}/tcp`],
        { timeout: 4000, env: buildDockerEnv() }
      )
      const lines = stdout
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean)
      if (lines.length === 0) return null
      const exposed = lines.some((l) => l.startsWith("0.0.0.0:") || l.startsWith("[::]:") || l.startsWith(":::"))
      return { bindHost: exposed ? "0.0.0.0" : "127.0.0.1", lanExposed: exposed }
    } catch {
      return null
    }
  }

  private readComposeImage(): string | null {
    if (!existsSync(this.composePath)) return null
    try {
      const yaml = readFileSync(this.composePath, "utf8")
      const sectionIdx = yaml.indexOf("lessgravity-engine:")
      const slice = sectionIdx >= 0 ? yaml.slice(sectionIdx) : yaml
      const match = slice.match(/^\s+image:\s*([^\s#]+)/m)
      return match?.[1]?.trim() || null
    } catch {
      return null
    }
  }

  private async inspectContainerEnv(name: string): Promise<Record<string, string> | null> {
    try {
      const { stdout } = await execFileAsync(
        "docker",
        ["inspect", "--format", "{{json .Config.Env}}", name],
        { timeout: 5000, env: buildDockerEnv() }
      )
      const list = JSON.parse(stdout.trim() || "[]") as string[]
      const map: Record<string, string> = {}
      for (const entry of list) {
        const idx = entry.indexOf("=")
        if (idx > 0) map[entry.slice(0, idx)] = entry.slice(idx + 1)
      }
      return map
    } catch {
      return null
    }
  }

  /**
   * When upgrading an existing standalone `lessgravity-engine` container (sharing the `lessgravity_data`
   * volume), preserve its original `LESSGRAVITY_ADMIN_KEY` and `LESSGRAVITY_ENCRYPTION_SECRET` so the
   * encrypted vault (accounts, proxies) and saved client profiles continue working seamlessly!
   */
  private async adoptLegacyContainerEnvIfNeeded(
    fallbackPort = 8787
  ): Promise<{ adminApiKey: string; port: number } | null> {
    if (this.readLocalAdminKey()) return null
    const legacyEnv =
      (await this.inspectContainerEnv("lessgravity-engine-local")) ||
      (await this.inspectContainerEnv("lessgravity-engine"))
    if (!legacyEnv || !legacyEnv.LESSGRAVITY_ADMIN_KEY?.trim()) return null

    const adminApiKey = legacyEnv.LESSGRAVITY_ADMIN_KEY.trim()
    const encSecret = legacyEnv.LESSGRAVITY_ENCRYPTION_SECRET?.trim() || ""
    const parsedPort = Number(legacyEnv.PORT || fallbackPort)
    const port = Number.isFinite(parsedPort) && parsedPort > 0 ? parsedPort : fallbackPort

    const lines = [
      "# Preserved from existing lessgravity-engine container to keep encrypted vault & admin access intact",
      `LESSGRAVITY_ADMIN_KEY=${adminApiKey}`,
      ...(encSecret ? [`LESSGRAVITY_ENCRYPTION_SECRET=${encSecret}`] : []),
      `PORT=${port}`,
      "HOST=0.0.0.0",
      "BIND_HOST=0.0.0.0",
      `PUBLIC_URL=http://127.0.0.1:${port}`,
      "LESSGRAVITY_LOCAL_DEPLOY=true",
      "FORCE_IPV4=true",
      "MAX_BODY_MB=100",
      "",
    ]
    writeFileSync(this.envPath, lines.join("\n"), { mode: 0o600 })
    return { adminApiKey, port }
  }

  private ensureEnvFile(port = 8787, exposeLan?: boolean): { adminApiKey: string; port: number } {
    const existing = this.readLocalAdminKey()
    if (existing) {
      if (typeof exposeLan === "boolean") {
        this.writeEnvSettings({ BIND_HOST: exposeLan ? "0.0.0.0" : "127.0.0.1" })
      }
      return { adminApiKey: existing, port: this.readLocalPort() }
    }

    const adminApiKey = `lg_admin_${randomBytes(24).toString("hex")}`
    const encryptionSecret = randomBytes(32).toString("hex")
    const bindHost = exposeLan === false ? "127.0.0.1" : "0.0.0.0"
    const envContent = [
      "# Generated automatically by Lessgravity Desktop (Local Docker Deployment)",
      `LESSGRAVITY_ADMIN_KEY=${adminApiKey}`,
      `LESSGRAVITY_ENCRYPTION_SECRET=${encryptionSecret}`,
      `PORT=${port}`,
      "HOST=0.0.0.0",
      `BIND_HOST=${bindHost}`,
      `PUBLIC_URL=http://127.0.0.1:${port}`,
      "LESSGRAVITY_LOCAL_DEPLOY=true",
      "FORCE_IPV4=true",
      "MAX_BODY_MB=100",
      "",
    ].join("\n")

    writeFileSync(this.envPath, envContent, { mode: 0o600 })
    return { adminApiKey, port }
  }

  private hasHostBindData(): boolean {
    if (existsSync(join(this.deployDir, "pgdata", "PG_VERSION"))) {
      return true
    }
    if (existsSync(this.composePath)) {
      try {
        const existingYaml = readFileSync(this.composePath, "utf8")
        if (/\.\/pgdata:\/var\/lib\/postgresql\/data/.test(existingYaml)) {
          return true
        }
      } catch {
        // ignore unreadable compose
      }
    }
    const hostDataDir = join(this.deployDir, "data")
    if (existsSync(hostDataDir)) {
      try {
        const entries = readdirSync(hostDataDir).filter(
          (name) => name !== ".DS_Store" && name !== "Thumbs.db"
        )
        if (entries.length > 0) return true
      } catch {
        // ignore unreadable dir
      }
    }
    return false
  }

  /**
   * Uses host bind mounts (`./pgdata`, `./data`, `./workspaces`) for all fresh & migrated installs
   * so user data survives Docker Desktop disk-limit resets, while preserving existing named Docker
   * volumes when an older installation already stores data in them.
   */
  private async resolveStorageMode(): Promise<{
    useBindMounts: boolean
    reuseExternalDataVolume: boolean
    legacyLocalNamedVolumes?: boolean
  }> {
    if (this.hasHostBindData()) {
      return { useBindMounts: true, reuseExternalDataVolume: false, legacyLocalNamedVolumes: false }
    }
    const [
      hasExternalDataVol,
      hasNamedPg,
      hasNamedData,
      hasNamedWs,
      hasLegacyNamedPg,
      hasLegacyNamedData,
      hasLegacyNamedWs,
    ] = await Promise.all([
      this.hasDockerVolume("lessgravity_data"),
      this.hasDockerVolume("lessgravity-engine_lessgravity_pgdata"),
      this.hasDockerVolume("lessgravity-engine_lessgravity_data"),
      this.hasDockerVolume("lessgravity-engine_lessgravity_workspaces"),
      this.hasDockerVolume("lessgravity-engine-local_lessgravity_pgdata"),
      this.hasDockerVolume("lessgravity-engine-local_lessgravity_data"),
      this.hasDockerVolume("lessgravity-engine-local_lessgravity_workspaces"),
    ])
    const hasLegacy = hasLegacyNamedPg || hasLegacyNamedData || hasLegacyNamedWs
    if (hasExternalDataVol || hasNamedPg || hasNamedData || hasNamedWs || hasLegacy) {
      return {
        useBindMounts: false,
        reuseExternalDataVolume: hasExternalDataVol,
        legacyLocalNamedVolumes: hasLegacy && !hasNamedPg && !hasNamedData && !hasNamedWs,
      }
    }
    return { useBindMounts: true, reuseExternalDataVolume: false, legacyLocalNamedVolumes: false }
  }

  private writeComposeFile(options: {
    image: string
    port: number
    exposeLan?: boolean
    buildContext?: string
    useBindMounts?: boolean
    reuseExternalDataVolume?: boolean
    legacyLocalNamedVolumes?: boolean
  }): void {
    const exposeLan =
      typeof options.exposeLan === "boolean" ? options.exposeLan : this.readBindHost() !== "127.0.0.1"
    const portMappingLine = exposeLan
      ? `      - "${options.port}:${options.port}"`
      : `      - "127.0.0.1:${options.port}:${options.port}"`
    const serviceBlock = options.buildContext
      ? `    build:\n      context: ${JSON.stringify(options.buildContext)}\n      dockerfile: Dockerfile\n    image: ${options.image}`
      : `    image: ${options.image}`

    const useBindMounts = Boolean(options.useBindMounts)
    if (useBindMounts) {
      mkdirSync(join(this.deployDir, "pgdata"), { recursive: true })
      mkdirSync(join(this.deployDir, "data"), { recursive: true })
      mkdirSync(join(this.deployDir, "workspaces"), { recursive: true })
    }

    const pgVolumeLine = useBindMounts
      ? "      - ./pgdata:/var/lib/postgresql/data"
      : "      - lessgravity_pgdata:/var/lib/postgresql/data"

    const engineVolumeLines = useBindMounts
      ? [
          "      - ./data:/data",
          "      - ./workspaces:/data/workspaces",
          "      - /var/run/docker.sock:/var/run/docker.sock",
        ].join("\n")
      : [
          "      - lessgravity_data:/data",
          "      - lessgravity_workspaces:/data/workspaces",
          "      - /var/run/docker.sock:/var/run/docker.sock",
        ].join("\n")

    const pgVolBlock = options.legacyLocalNamedVolumes
      ? `  lessgravity_pgdata:\n    external: true\n    name: lessgravity-engine-local_lessgravity_pgdata`
      : `  lessgravity_pgdata:`

    const dataVolBlock = options.reuseExternalDataVolume
      ? `  lessgravity_data:\n    external: true\n    name: lessgravity_data`
      : options.legacyLocalNamedVolumes
        ? `  lessgravity_data:\n    external: true\n    name: lessgravity-engine-local_lessgravity_data`
        : `  lessgravity_data:`

    const wsVolBlock = options.legacyLocalNamedVolumes
      ? `  lessgravity_workspaces:\n    external: true\n    name: lessgravity-engine-local_lessgravity_workspaces`
      : `  lessgravity_workspaces:`

    const volumesFooter = useBindMounts
      ? ""
      : `\nvolumes:\n${pgVolBlock}\n${dataVolBlock}\n${wsVolBlock}\n`

    const yaml = `name: ${COMPOSE_PROJECT_NAME}
services:
  postgres:
    image: postgres:17-alpine
    container_name: ${POSTGRES_CONTAINER_NAME}
    restart: unless-stopped
    command:
      - postgres
      - -c
      - shared_buffers=32MB
      - -c
      - work_mem=2MB
      - -c
      - maintenance_work_mem=16MB
      - -c
      - effective_cache_size=64MB
      - -c
      - wal_buffers=1MB
      - -c
      - max_connections=40
      - -c
      - max_wal_size=128MB
    environment:
      POSTGRES_DB: lessgravity
      POSTGRES_USER: lessgravity
      POSTGRES_PASSWORD: lessgravity_local_pg
    volumes:
${pgVolumeLine}
    healthcheck:
      test: ["CMD-SHELL", "pg_isready -U lessgravity -d lessgravity"]
      interval: 5s
      timeout: 3s
      retries: 15

  lessgravity-engine:
${serviceBlock}
    container_name: ${CONTAINER_NAME}
    restart: unless-stopped
    security_opt:
      - seccomp:unconfined
    extra_hosts:
      - "host.docker.internal:host-gateway"
    depends_on:
      postgres:
        condition: service_healthy
    env_file:
      - .env
    environment:
      DATABASE_URL: postgres://lessgravity:lessgravity_local_pg@postgres:5432/lessgravity
    ports:
${portMappingLine}
    volumes:
${engineVolumeLines}
    healthcheck:
      test: ["CMD", "curl", "-fsS", "http://127.0.0.1:${options.port}/health"]
      interval: 10s
      timeout: 5s
      retries: 10
${volumesFooter}`
    writeFileSync(this.composePath, yaml, "utf8")
  }

  private async hasDockerVolume(name: string): Promise<boolean> {
    try {
      await execFileAsync("docker", ["volume", "inspect", name], {
        timeout: 5000,
        env: buildDockerEnv(),
      })
      return true
    } catch {
      return false
    }
  }

  private async detectActiveContainer(): Promise<{ name: string; status: string; running: boolean }> {
    let fallbackFound: { name: string; status: string; running: boolean } | null = null
    for (const candidate of KNOWN_CONTAINER_NAMES) {
      try {
        const { stdout } = await execFileAsync(
          "docker",
          ["inspect", "--format", "{{.State.Status}}", candidate],
          { timeout: 5000, env: buildDockerEnv() }
        )
        const st = stdout.trim()
        if (st === "running") {
          this.activeContainerName = candidate
          return { name: candidate, status: st, running: true }
        }
        if (st && !fallbackFound) {
          fallbackFound = { name: candidate, status: st, running: false }
        }
      } catch {
        // try next candidate
      }
    }
    if (fallbackFound) {
      this.activeContainerName = fallbackFound.name
      return fallbackFound
    }
    return { name: this.activeContainerName, status: "not_created", running: false }
  }

  /**
   * Cleanly removes legacy `-local` container names before `docker compose up` so upgrading from
   * `lessgravity-engine-local` / `lessgravity-postgres-local` to `lessgravity-engine` /
   * `lessgravity-postgres` never conflicts on port 8787 while preserving all host bind-mount data.
   */
  private async removeLegacyLocalContainersIfPresent(): Promise<void> {
    const env = buildDockerEnv()
    for (const legacyName of ["lessgravity-engine-local", "lessgravity-postgres-local"]) {
      try {
        await execFileAsync("docker", ["inspect", legacyName], { timeout: 4000, env })
        this.pushLog(`Removing legacy container '${legacyName}' before starting updated stack...`)
        await execFileAsync("docker", ["rm", "-f", legacyName], { timeout: 15_000, env })
      } catch {
        // container does not exist
      }
    }
  }

  async getStatus(): Promise<DockerStatus> {
    const port = this.readLocalPort()
    const configBindHost = this.readBindHost()
    const lanUrls = getHostLanIpv4s().map((ip) => `http://${ip}:${port}`)
    const detectedLocalDir =
      this.localRepoHint && existsSync(join(this.localRepoHint, "Dockerfile"))
        ? resolve(this.localRepoHint)
        : null
    const base: DockerStatus = {
      installed: false,
      daemonRunning: false,
      composeAvailable: false,
      version: null,
      containerName: this.activeContainerName,
      containerRunning: false,
      containerStatus: "not_created",
      port,
      bindHost: configBindHost,
      lanExposed: configBindHost !== "127.0.0.1",
      lanUrls,
      localUrl: `http://127.0.0.1:${port}`,
      hasLocalAdminKey: Boolean(this.readLocalAdminKey()),
      deployDir: this.deployDir,
      detectedLocalDir,
    }

    const env = buildDockerEnv()
    try {
      const { stdout } = await execFileAsync("docker", ["--version"], { timeout: 5000, env })
      base.installed = true
      base.version = stdout.trim()
    } catch {
      base.error = "Docker CLI not found. Install Docker Desktop or Colima/OrbStack."
      return base
    }

    try {
      await execFileAsync("docker", ["info", "--format", "{{.ServerVersion}}"], { timeout: 5000, env })
      base.daemonRunning = true
    } catch {
      base.error = "Docker is installed, but the Docker daemon is not running."
      return base
    }

    try {
      await execFileAsync("docker", ["compose", "version"], { timeout: 5000, env })
      base.composeAvailable = true
    } catch {
      base.composeAvailable = false
    }

    const detected = await this.detectActiveContainer()
    base.containerName = detected.name
    base.containerStatus = detected.status
    base.containerRunning = detected.running

    if (detected.running) {
      const livePort = await this.inspectLivePortBinding(detected.name, port)
      if (livePort) {
        base.bindHost = livePort.bindHost
        base.lanExposed = livePort.lanExposed
      }
    }

    return base
  }

  /**
   * Toggles LAN / external port forwarding (`0.0.0.0:<port>` vs `127.0.0.1:<port>`) for the local
   * Docker Engine container without touching PostgreSQL or wiping any local data/secrets.
   */
  async setNetworkExposure(options: { exposeLan: boolean; port?: number }): Promise<{
    ok: boolean
    status: DockerStatus
    logs: string
    error?: string
  }> {
    const exposeLan = Boolean(options.exposeLan)
    const rawPort = options.port ?? this.readLocalPort()
    const port =
      Number.isInteger(rawPort) && rawPort >= 1024 && rawPort <= 65535 ? rawPort : this.readLocalPort()
    const status = await this.getStatus()
    if (!status.installed || !status.daemonRunning) {
      return {
        ok: false,
        status,
        logs: this.logs.join("\n"),
        error: status.error || etr("Docker daemon недоступен", "Docker daemon is unavailable"),
      }
    }

    this.ensureEnvFile(port, exposeLan)
    this.writeEnvSettings({
      BIND_HOST: exposeLan ? "0.0.0.0" : "127.0.0.1",
      PORT: String(port),
      PUBLIC_URL: `http://127.0.0.1:${port}`,
    })

    let activeImage = this.readComposeImage() || DEFAULT_IMAGE
    try {
      const { stdout } = await execFileAsync(
        "docker",
        ["inspect", "--format", "{{.Config.Image}}", this.activeContainerName],
        { timeout: 5000, env: buildDockerEnv() }
      )
      if (stdout.trim()) activeImage = stdout.trim()
    } catch {
      // use compose image or default
    }

    const storageMode = await this.resolveStorageMode()
    await this.removeLegacyLocalContainersIfPresent()
    this.pushLog(
      `Applying local Docker network exposure: ${exposeLan ? `LAN 0.0.0.0:${port}` : `localhost 127.0.0.1:${port}`} (image=${activeImage})`
    )
    this.writeComposeFile({ image: activeImage, port, exposeLan, ...storageMode })
    await this.removeLegacyLocalContainersIfPresent()

    const upRes = await this.runStreaming(
      "docker",
      ["compose", "up", "-d", "--force-recreate", "lessgravity-engine"],
      this.deployDir
    )
    if (upRes.code !== 0) {
      const nextStatus = await this.getStatus()
      const tail = upRes.output.trim().split(/\r?\n/).pop() || "docker compose error"
      return {
        ok: false,
        status: nextStatus,
        logs: this.logs.join("\n"),
        error: etr(
          `Не удалось применить сетевые настройки контейнера: ${tail}`,
          `Failed to apply container network settings: ${tail}`
        ),
      }
    }

    const healthy = await this.waitForHealth(`http://127.0.0.1:${port}`, 35_000)
    const nextStatus = await this.getStatus()
    if (!healthy) {
      return {
        ok: false,
        status: nextStatus,
        logs: this.logs.join("\n"),
        error: etr(
          "Контейнер перезапущен, но не ответил на /health за 35 секунд.",
          "Container restarted but did not respond to /health within 35 seconds."
        ),
      }
    }

    return {
      ok: true,
      status: nextStatus,
      logs: this.logs.join("\n"),
    }
  }

  async listLocalImages(): Promise<LocalDockerImageInfo[]> {
    try {
      const { stdout } = await execFileAsync(
        "docker",
        ["images", "--format", "{{.ID}}\t{{.Repository}}\t{{.Tag}}\t{{.Size}}\t{{.CreatedSince}}"],
        { timeout: 6000, env: buildDockerEnv() }
      )
      const list: LocalDockerImageInfo[] = []
      const seen = new Set<string>()
      for (const line of stdout.split(/\r?\n/)) {
        const trimmed = line.trim()
        if (!trimmed) continue
        const [id, repository, tag, size, createdSince] = trimmed.split("\t")
        if (!repository || repository === "<none>") continue
        const cleanTag = tag && tag !== "<none>" ? tag : "latest"
        const fullName = `${repository}:${cleanTag}`
        if (seen.has(fullName)) continue
        seen.add(fullName)
        list.push({
          id: id || "",
          repository,
          tag: cleanTag,
          fullName,
          size: size || "",
          createdSince: createdSince || "",
        })
      }
      // Prioritize lessgravity images at the top for convenience
      list.sort((a, b) => {
        const aHit = /lessgravity/i.test(a.fullName) ? 1 : 0
        const bHit = /lessgravity/i.test(b.fullName) ? 1 : 0
        if (aHit !== bHit) return bHit - aHit
        return a.fullName.localeCompare(b.fullName)
      })
      return list
    } catch {
      return []
    }
  }

  getLocalCredentials(): { url: string; adminApiKey: string } | null {
    const key = this.readLocalAdminKey()
    if (!key) return null
    return {
      url: `http://127.0.0.1:${this.readLocalPort()}`,
      adminApiKey: key,
    }
  }

  private runStreaming(cmd: string, args: string[], cwd: string): Promise<{ code: number; output: string }> {
    return new Promise((resolvePromise) => {
      const chunks: string[] = []
      const child = spawn(cmd, args, { cwd, env: buildDockerEnv() })
      child.stdout.on("data", (d: Buffer) => {
        const text = d.toString("utf8")
        chunks.push(text)
        for (const l of text.split(/\r?\n/)) if (l.trim()) this.pushLog(l)
      })
      child.stderr.on("data", (d: Buffer) => {
        const text = d.toString("utf8")
        chunks.push(text)
        for (const l of text.split(/\r?\n/)) if (l.trim()) this.pushLog(l)
      })
      child.on("close", (code) => {
        resolvePromise({ code: code ?? 1, output: chunks.join("") })
      })
      child.on("error", (err) => {
        this.pushLog(`Command error: ${err.message}`)
        resolvePromise({ code: 1, output: err.message })
      })
    })
  }

  private async waitForHealth(url: string, timeoutMs = 45_000): Promise<boolean> {
    const deadline = Date.now() + timeoutMs
    while (Date.now() < deadline) {
      try {
        const res = await fetch(`${url}/health`)
        if (res.ok) return true
      } catch {
        // retry
      }
      await new Promise((r) => setTimeout(r, 1000))
    }
    return false
  }

  async deployLocal(options?: LocalDeployOptions): Promise<LocalDeployResult> {
    const status = await this.getStatus()
    const port = options?.port || 8787
    const exposeLan = options?.exposeLan !== false
    const image = options?.image?.trim() || DEFAULT_IMAGE
    const { adminApiKey } = this.ensureEnvFile(port, exposeLan)
    const url = `http://127.0.0.1:${port}`

    if (!status.installed || !status.daemonRunning) {
      return {
        ok: false,
        url,
        adminApiKey,
        isLocalDeploy: true,
        logs: this.logs.join("\n"),
        error: status.error || etr("Docker daemon недоступен", "Docker daemon is unavailable"),
      }
    }

    const storageMode = await this.resolveStorageMode()
    await this.removeLegacyLocalContainersIfPresent()
    this.pushLog(
      storageMode.useBindMounts
        ? `Using host bind mounts for persistent storage (${this.deployDir}/{pgdata,data,workspaces})`
        : "Preserving existing named Docker volumes for local storage"
    )

    const detectedLocalEngine =
      this.localRepoHint && existsSync(join(this.localRepoHint, "Dockerfile"))
        ? resolve(this.localRepoHint)
        : undefined

    const useLocalSource = Boolean(options?.preferLocalBuild)
    const localMode = options?.localSourceMode || "folder"

    if (useLocalSource) {
      if (localMode === "image") {
        const chosenImage = options?.localImage?.trim()
        if (!chosenImage) {
          return {
            ok: false,
            url,
            adminApiKey,
            isLocalDeploy: true,
            logs: this.logs.join("\n"),
            error: etr(
              "Выберите локальный Docker-образ или укажите его имя",
              "Select a local Docker image or enter its name"
            ),
          }
        }
        this.pushLog(`Starting container from local Docker image: ${chosenImage}...`)
        this.writeComposeFile({ image: chosenImage, port, exposeLan, ...storageMode })
        const upRes = await this.runStreaming("docker", ["compose", "up", "-d", "--no-build"], this.deployDir)
        if (upRes.code !== 0) {
          return {
            ok: false,
            url,
            adminApiKey,
            isLocalDeploy: true,
            logs: this.logs.join("\n"),
            error: etr(
              `Не удалось запустить локальный образ «${chosenImage}»`,
              `Failed to start local image "${chosenImage}"`
            ),
          }
        }
      } else if (localMode === "tar") {
        const tarPath = options?.localImageTar?.trim()
        if (!tarPath || !existsSync(tarPath)) {
          return {
            ok: false,
            url,
            adminApiKey,
            isLocalDeploy: true,
            logs: this.logs.join("\n"),
            error: etr(
              "Выберите существующий .tar файл образа Docker",
              "Select an existing Docker image .tar file"
            ),
          }
        }
        this.pushLog(`Loading Docker image archive: ${tarPath}...`)
        const loadRes = await this.runStreaming("docker", ["load", "-i", tarPath], this.deployDir)
        if (loadRes.code !== 0) {
          return {
            ok: false,
            url,
            adminApiKey,
            isLocalDeploy: true,
            logs: this.logs.join("\n"),
            error: etr(
              "Не удалось загрузить Docker-образ из .tar архива",
              "Failed to load Docker image from .tar archive"
            ),
          }
        }
        const loadedMatch =
          loadRes.output.match(/Loaded image:\s*(.+)/i) ||
          loadRes.output.match(/Loaded image ID:\s*(.+)/i)
        const targetImage = loadedMatch?.[1]?.trim() || image
        this.pushLog(`Loaded image: ${targetImage}. Starting container...`)
        this.writeComposeFile({ image: targetImage, port, exposeLan, ...storageMode })
        const upRes = await this.runStreaming("docker", ["compose", "up", "-d", "--no-build"], this.deployDir)
        if (upRes.code !== 0) {
          return {
            ok: false,
            url,
            adminApiKey,
            isLocalDeploy: true,
            logs: this.logs.join("\n"),
            error: etr(
              `Не удалось запустить загруженный образ «${targetImage}»`,
              `Failed to start loaded image "${targetImage}"`
            ),
          }
        }
      } else {
        // Build from local folder containing Dockerfile
        const rawDir = options?.localBuildDir?.trim()
        const buildDir = rawDir ? resolve(rawDir) : detectedLocalEngine
        if (!buildDir || !existsSync(join(buildDir, "Dockerfile"))) {
          return {
            ok: false,
            url,
            adminApiKey,
            isLocalDeploy: true,
            logs: this.logs.join("\n"),
            error: buildDir
              ? etr(`В папке ${buildDir} не найден Dockerfile`, `Dockerfile not found in ${buildDir}`)
              : etr("Укажите папку с Dockerfile", "Specify a folder containing a Dockerfile"),
          }
        }
        this.pushLog(`Building lessgravity-engine locally from ${buildDir}...`)
        this.writeComposeFile({ image, port, exposeLan, buildContext: buildDir, ...storageMode })
        const upRes = await this.runStreaming(
          "docker",
          ["compose", "up", "-d", "--build"],
          this.deployDir
        )
        if (upRes.code !== 0) {
          return {
            ok: false,
            url,
            adminApiKey,
            isLocalDeploy: true,
            logs: this.logs.join("\n"),
            error: etr(
              "Ошибка сборки контейнера (docker compose up --build)",
              "Container build failed (docker compose up --build)"
            ),
          }
        }
      }
    } else {
      this.pushLog(`Pulling ${image} from GitHub Container Registry...`)
      this.writeComposeFile({ image, port, exposeLan, ...storageMode })
      const pullRes = await this.runStreaming("docker", ["pull", image], this.deployDir)
      if (pullRes.code !== 0 && detectedLocalEngine) {
        this.pushLog(
          `Image pull failed (${image}); falling back to local Dockerfile build at ${detectedLocalEngine}`
        )
        this.writeComposeFile({ image, port, exposeLan, buildContext: detectedLocalEngine, ...storageMode })
        const buildRes = await this.runStreaming(
          "docker",
          ["compose", "up", "-d", "--build"],
          this.deployDir
        )
        if (buildRes.code !== 0) {
          return {
            ok: false,
            url,
            adminApiKey,
            isLocalDeploy: true,
            logs: this.logs.join("\n"),
            error: etr(
              "Не удалось собрать и запустить локальный контейнер lessgravity-engine",
              "Failed to build and start local lessgravity-engine container"
            ),
          }
        }
      } else if (pullRes.code !== 0) {
        return {
          ok: false,
          url,
          adminApiKey,
          isLocalDeploy: true,
          logs: this.logs.join("\n"),
          error: etr(
            `Не удалось загрузить образ сервера (${image}). Проверьте подключение к интернету или укажите локальный образ.`,
            `Failed to pull server image (${image}). Check your internet connection or specify a local image.`
          ),
        }
      } else {
        const upRes = await this.runStreaming("docker", ["compose", "up", "-d"], this.deployDir)
        if (upRes.code !== 0) {
          return {
            ok: false,
            url,
            adminApiKey,
            isLocalDeploy: true,
            logs: this.logs.join("\n"),
            error: etr("Ошибка запуска контейнера (docker compose up)", "Container start failed (docker compose up)"),
          }
        }
      }
    }

    this.pushLog(`Waiting for Lessgravity Engine health check at ${url}/health...`)
    const healthy = await this.waitForHealth(url, 60_000)
    if (!healthy) {
      return {
        ok: false,
        url,
        adminApiKey,
        isLocalDeploy: true,
        logs: this.logs.join("\n"),
        error: etr(
          "Контейнер запущен, но сервер не ответил за 60 секунд.",
          "Container started, but the server did not respond within 60 seconds."
        ),
      }
    }

    this.pushLog("Lessgravity Engine is LIVE locally! Admin panel unlocked automatically.")
    await this.cleanupOldEngineArtifacts().catch(() => {})
    return {
      ok: true,
      url,
      adminApiKey,
      isLocalDeploy: true,
      logs: this.logs.join("\n"),
    }
  }

  async updateLocalDockerVersion(targetTag = "latest"): Promise<{
    ok: boolean
    image: string
    logs: string
    error?: string
  }> {
    if (this.activeUpdatePromise) {
      return await this.activeUpdatePromise
    }

    const cleanTag = String(targetTag || "latest").trim().replace(/^v/i, "") || "latest"
    const image = `ghcr.io/lesgravity/lessgravity-engine:${cleanTag}`

    const run = async () => {
      try {
        const status = await this.getStatus()
        if (!status.installed || !status.daemonRunning) {
          const errMsg = status.error || etr("Docker Desktop не запущен", "Docker Desktop is not running")
          this.setUpdateProgress({ status: "error", targetTag: cleanTag, image, message: errMsg, error: errMsg })
          return { ok: false, image, logs: this.logs.join("\n"), error: errMsg }
        }

        const storageMode = await this.resolveStorageMode()
        const adopted = storageMode.reuseExternalDataVolume
          ? await this.adoptLegacyContainerEnvIfNeeded(this.readLocalPort())
          : null
        const { port } = adopted || this.ensureEnvFile(this.readLocalPort())
        const url = `http://127.0.0.1:${port}`
        const detectedLocalEngine =
          this.localRepoHint && existsSync(join(this.localRepoHint, "Dockerfile"))
            ? resolve(this.localRepoHint)
            : null

        this.setUpdateProgress({
          status: "pulling",
          targetTag: cleanTag,
          image,
          message: etr(`Загрузка образа ${image}...`, `Pulling image ${image}...`),
          error: undefined,
        })
        this.pushLog(`Updating local Lessgravity Engine Docker image to ${image}...`)
        this.writeComposeFile({ image, port, ...storageMode })

        const pullRes = await this.runStreaming("docker", ["pull", image], this.deployDir)
        let builtLocally = false

        if (pullRes.code !== 0) {
          const pullErr = pullRes.output || ""
          const isAuthDenied = /denied|unauthorized|403|forbidden|not found/i.test(pullErr)

          // Fallback: if a local Dockerfile build directory is present next to the app, build locally
          if (detectedLocalEngine) {
            this.setUpdateProgress({
              status: "building",
              targetTag: cleanTag,
              image,
              message: etr("Сборка локального образа сервера...", "Building local server image..."),
            })
            this.pushLog(`docker pull failed (${pullErr.slice(0, 200)}); building local image`)
            this.writeComposeFile({
              image,
              port,
              buildContext: detectedLocalEngine,
              ...storageMode,
            })
            const buildRes = await this.runStreaming("docker", ["compose", "build"], this.deployDir)
            if (buildRes.code !== 0) {
              const errMsg = etr("Не удалось собрать локальный образ сервера", "Failed to build local server image")
              this.setUpdateProgress({ status: "error", targetTag: cleanTag, image, message: errMsg, error: errMsg })
              return { ok: false, image, logs: this.logs.join("\n"), error: errMsg }
            }
            builtLocally = true
          } else {
            const errMsg = isAuthDenied
              ? etr(
                  `Образ сервера (${image}) временно недоступен для загрузки. Попробуйте позже или выберите другую версию.`,
                  `Server image (${image}) is temporarily unavailable. Try again later or pick another version.`
                )
              : etr(
                  `Не удалось загрузить образ сервера (${image}). Проверьте подключение к интернету и повторите попытку.`,
                  `Failed to pull server image (${image}). Check your internet connection and retry.`
                )
            this.setUpdateProgress({ status: "error", targetTag: cleanTag, image, message: errMsg, error: errMsg })
            return { ok: false, image, logs: this.logs.join("\n"), error: errMsg }
          }
        }

        // Cleanly remove legacy `-local` containers if present before starting the updated stack
        await this.removeLegacyLocalContainersIfPresent()

        this.setUpdateProgress({
          status: "recreating",
          targetTag: cleanTag,
          image,
          message: builtLocally
            ? etr("Запуск собранного контейнера...", "Starting newly built container...")
            : etr("Перезапуск контейнера с новой версией...", "Recreating container with new version..."),
        })

        const upRes = await this.runStreaming(
          "docker",
          ["compose", "up", "-d", "--force-recreate"],
          this.deployDir
        )
        if (upRes.code !== 0) {
          const tail = upRes.output.trim().split(/\r?\n/).pop() || "docker compose error"
          const errMsg = etr(`Не удалось пересоздать контейнер: ${tail}`, `Failed to recreate container: ${tail}`)
          this.setUpdateProgress({ status: "error", targetTag: cleanTag, image, message: errMsg, error: errMsg })
          return { ok: false, image, logs: this.logs.join("\n"), error: errMsg }
        }

        this.setUpdateProgress({
          status: "waiting_health",
          targetTag: cleanTag,
          image,
          message: etr(
            "Ожидание запуска Lessgravity Engine и PostgreSQL...",
            "Waiting for Lessgravity Engine and PostgreSQL..."
          ),
        })
        const healthy = await this.waitForHealth(url, 60_000)
        if (!healthy) {
          const errMsg = etr(
            "Контейнер запущен, но сервер не ответил за 60 секунд.",
            "Container started, but the server did not respond within 60 seconds."
          )
          this.setUpdateProgress({ status: "error", targetTag: cleanTag, image, message: errMsg, error: errMsg })
          return { ok: false, image, logs: this.logs.join("\n"), error: errMsg }
        }

        await this.cleanupOldEngineArtifacts().catch(() => {})

        this.setUpdateProgress({
          status: "done",
          targetTag: cleanTag,
          image,
          message: etr(`Сервер обновлён до ${image}`, `Server updated to ${image}`),
        })
        return { ok: true, image, logs: this.logs.join("\n") }
      } finally {
        this.activeUpdatePromise = null
      }
    }

    this.activeUpdatePromise = run()
    return await this.activeUpdatePromise
  }

  /**
   * Safely cleans up stale stopped rollback/self-updater containers and unused old/dangling
   * `ghcr.io/lesgravity/lessgravity-engine` Docker images after deploy/update.
   * Never removes images used by any existing container or any non-Lessgravity images.
   */
  async cleanupOldEngineArtifacts(): Promise<{
    ok: boolean
    removedContainers: string[]
    removedImages: string[]
  }> {
    const removedContainers: string[] = []
    const removedImages: string[] = []
    const env = buildDockerEnv()
    const staleContainerRe = /^(?:lessgravity-engine(?:-local)?-rollback-\d+|lessgravity-self-updater-\d+)$/i

    try {
      // 1. Remove stale stopped rollback/self-updater helper containers
      const { stdout: psOut } = await execFileAsync(
        "docker",
        ["ps", "-a", "--format", "{{.ID}}\t{{.Names}}\t{{.State}}"],
        { timeout: 10_000, env }
      )
      for (const line of psOut.split(/\r?\n/)) {
        const [id, name, state] = line.split("\t")
        if (!id || !name) continue
        const cleanState = (state || "").trim().toLowerCase()
        if (cleanState === "running" || cleanState === "restarting" || cleanState === "paused") continue
        if (!staleContainerRe.test(name.trim())) continue
        try {
          await execFileAsync("docker", ["rm", "-f", id.trim()], { timeout: 10_000, env })
          removedContainers.push(name.trim())
        } catch {
          // non-fatal
        }
      }

      // 2. Collect exact full image IDs referenced by ALL remaining containers
      const inUseIds = new Set<string>()
      const { stdout: allCidsOut } = await execFileAsync("docker", ["ps", "-aq"], {
        timeout: 10_000,
        env,
      })
      const allCids = allCidsOut
        .split(/\r?\n/)
        .map((s) => s.trim())
        .filter(Boolean)
      if (allCids.length > 0) {
        const { stdout: cImgsOut } = await execFileAsync(
          "docker",
          ["inspect", "--format", "{{.Image}}", ...allCids],
          { timeout: 10_000, env }
        )
        for (const imgId of cImgsOut.split(/\r?\n/)) {
          const clean = imgId.trim()
          if (clean) inUseIds.add(clean)
        }
      }

      // 3. Inspect local top-level images and remove ONLY unused lessgravity-engine images
      const { stdout: imgIdsOut } = await execFileAsync("docker", ["images", "-q", "--no-trunc"], {
        timeout: 10_000,
        env,
      })
      const uniqueImgIds = Array.from(
        new Set(
          imgIdsOut
            .split(/\r?\n/)
            .map((s) => s.trim())
            .filter((id) => Boolean(id) && !inUseIds.has(id))
        )
      )

      if (uniqueImgIds.length > 0) {
        const { stdout: inspectOut } = await execFileAsync("docker", ["image", "inspect", ...uniqueImgIds], {
          timeout: 15_000,
          maxBuffer: 8 * 1024 * 1024,
          env,
        })
        const parsed = JSON.parse(inspectOut) as Array<{
          Id?: string
          RepoTags?: string[] | null
          RepoDigests?: string[] | null
          Config?: { Labels?: Record<string, string> | null }
        }>
        for (const img of parsed) {
          const id = String(img?.Id || "").trim()
          if (!id || inUseIds.has(id)) continue
          const tags = Array.isArray(img.RepoTags) ? img.RepoTags : []
          const digests = Array.isArray(img.RepoDigests) ? img.RepoDigests : []
          const labels = img.Config?.Labels || {}
          const matchesTag = tags.some((t) => {
            const l = String(t || "").toLowerCase()
            return (
              l.includes("lesgravity/lessgravity-engine") ||
              l.startsWith("lessgravity-engine:") ||
              l.includes("/lessgravity-engine:")
            )
          })
          const matchesDigest = digests.some((d) => {
            const l = String(d || "").toLowerCase()
            return l.includes("lesgravity/lessgravity-engine") || l.includes("/lessgravity-engine@")
          })
          const matchesLabel =
            String(labels["org.opencontainers.image.title"] || "").toLowerCase() === "lessgravity-engine" ||
            String(labels["org.opencontainers.image.source"] || "").toLowerCase() ===
              "https://github.com/lesgravity/lessgravity-engine"

          if (!matchesTag && !matchesDigest && !matchesLabel) continue
          const label = tags.find((t) => t && t !== "<none>:<none>") || `dangling:${id.replace(/^sha256:/, "").slice(0, 12)}`
          try {
            await execFileAsync("docker", ["rmi", id], { timeout: 15_000, env })
            removedImages.push(label)
          } catch {
            // ignore if another container grabbed it concurrently
          }
        }
      }

      if (removedContainers.length > 0 || removedImages.length > 0) {
        this.pushLog(
          `Docker cleanup: removed ${removedContainers.length} stale container(s) and ${removedImages.length} old engine image(s).`
        )
      }
      return { ok: true, removedContainers, removedImages }
    } catch {
      return { ok: false, removedContainers, removedImages }
    }
  }

  async controlContainer(action: "start" | "stop" | "restart"): Promise<{ ok: boolean; output: string }> {
    const detected = await this.detectActiveContainer()
    const res = await this.runStreaming("docker", [action, detected.name], this.deployDir)
    return { ok: res.code === 0, output: res.output }
  }

  async getContainerLogs(tail = 150): Promise<string> {
    try {
      const detected = await this.detectActiveContainer()
      const { stdout, stderr } = await execFileAsync(
        "docker",
        ["logs", "--tail", String(tail), detected.name],
        { timeout: 5000, env: buildDockerEnv() }
      )
      return `${stdout}\n${stderr}`.trim()
    } catch (err) {
      return err instanceof Error ? err.message : String(err)
    }
  }
}
