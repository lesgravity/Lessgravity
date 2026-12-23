/**
 * Strictly LOCAL per-device / per-PC folder bindings for projects and sessions.
 *
 * Stored ONLY on the current computer/browser (`localStorage`, never synced to server DB as
 * a shared host path across computers). Default is ALWAYS empty (`""`), which means the
 * session works inside Lessgravity's own personal memory / session sandbox folder!
 */

const STORAGE_KEY_PREFIX = "lg:localFolders:v1:"

interface LocalFolderStore {
  projects: Record<string, string>
  sessions: Record<string, string>
}

function normalizeServerScope(serverUrl: string): string {
  return String(serverUrl || "default")
    .trim()
    .replace(/\/+$/, "")
    .toLowerCase()
}

function readStore(serverUrl: string): LocalFolderStore {
  if (typeof window === "undefined") return { projects: {}, sessions: {} }
  try {
    const raw = window.localStorage.getItem(`${STORAGE_KEY_PREFIX}${normalizeServerScope(serverUrl)}`)
    if (!raw) return { projects: {}, sessions: {} }
    const parsed = JSON.parse(raw) as Partial<LocalFolderStore>
    return {
      projects: parsed.projects && typeof parsed.projects === "object" ? { ...parsed.projects } : {},
      sessions: parsed.sessions && typeof parsed.sessions === "object" ? { ...parsed.sessions } : {},
    }
  } catch {
    return { projects: {}, sessions: {} }
  }
}

function writeStore(serverUrl: string, store: LocalFolderStore): void {
  if (typeof window === "undefined") return
  try {
    window.localStorage.setItem(
      `${STORAGE_KEY_PREFIX}${normalizeServerScope(serverUrl)}`,
      JSON.stringify(store)
    )
  } catch {
    // ignore quota errors
  }
}

export function hasLocalProjectFolder(serverUrl: string, projectId?: string | null): boolean {
  return !!projectId && Object.prototype.hasOwnProperty.call(readStore(serverUrl).projects, projectId)
}

export function hasLocalSessionFolder(serverUrl: string, sessionId?: string | null): boolean {
  return !!sessionId && Object.prototype.hasOwnProperty.call(readStore(serverUrl).sessions, sessionId)
}

export function getLocalProjectFolder(serverUrl: string, projectId?: string | null): string {
  if (!projectId) return ""
  return (readStore(serverUrl).projects[projectId] || "").trim()
}

/** Stores an explicit choice; an empty string means "personal memory" and overrides legacy server paths. */
export function setLocalProjectFolder(serverUrl: string, projectId: string, folderPath: string): void {
  if (!projectId) return
  const store = readStore(serverUrl)
  store.projects[projectId] = folderPath.trim()
  writeStore(serverUrl, store)
}

export function getLocalSessionFolder(serverUrl: string, sessionId?: string | null): string {
  if (!sessionId) return ""
  return (readStore(serverUrl).sessions[sessionId] || "").trim()
}

export function setLocalSessionFolder(serverUrl: string, sessionId: string, folderPath: string): void {
  if (!sessionId) return
  const store = readStore(serverUrl)
  store.sessions[sessionId] = folderPath.trim()
  writeStore(serverUrl, store)
}

export function removeLocalProjectFolder(serverUrl: string, projectId: string): void {
  const store = readStore(serverUrl)
  delete store.projects[projectId]
  writeStore(serverUrl, store)
}

export function removeLocalSessionFolder(serverUrl: string, sessionId: string): void {
  const store = readStore(serverUrl)
  delete store.sessions[sessionId]
  writeStore(serverUrl, store)
}

/**
 * Local working folder on THIS PC for a session, or `undefined` when the user never chose one here
 * (the engine then falls back to legacy paths if they exist on this OS, else the session sandbox).
 * Order: session choice → project choice → undefined. `""` = explicitly "personal memory".
 */
export function resolveLocalWorkingFolder(
  serverUrl: string,
  sessionId?: string | null,
  projectId?: string | null
): string | undefined {
  if (hasLocalSessionFolder(serverUrl, sessionId)) return getLocalSessionFolder(serverUrl, sessionId)
  if (hasLocalProjectFolder(serverUrl, projectId)) return getLocalProjectFolder(serverUrl, projectId)
  return undefined
}
