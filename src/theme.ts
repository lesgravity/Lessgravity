import type { ChatWidthMode, EffortLevel, PcPermissionMode } from "./types"

export interface UiPreferences {
  cursorSpotlight: boolean
  reduceMotion: boolean
  compactUi: boolean
  chatWidth: ChatWidthMode
  autoScroll: boolean
  autoExpandThinking: boolean
  showMessageFooters: boolean
  sendOnEnter: boolean
  soundEffects: boolean
  subagentLiveStream: boolean
  defaultReasoningEffort: EffortLevel | ""
  defaultPermissionMode: PcPermissionMode | ""
}

export const DEFAULT_UI_PREFERENCES: UiPreferences = {
  cursorSpotlight: true,
  reduceMotion: false,
  compactUi: false,
  chatWidth: "standard",
  autoScroll: true,
  autoExpandThinking: false,
  showMessageFooters: true,
  sendOnEnter: true,
  soundEffects: false,
  subagentLiveStream: true,
  defaultReasoningEffort: "",
  defaultPermissionMode: "",
}

const STORAGE_KEYS = {
  cursorSpotlight: "lg:cursorSpotlight",
  reduceMotion: "lg:reduceMotion",
  compactUi: "lg:compactUi",
  chatWidth: "lg:chatWidth",
  autoScroll: "lg:autoScroll",
  autoExpandThinking: "lg:autoExpandThinking",
  showMessageFooters: "lg:showMessageFooters",
  sendOnEnter: "lg:sendOnEnter",
  soundEffects: "lg:soundEffects",
  subagentLiveStream: "lg:subagentLiveStream",
  defaultReasoningEffort: "lg:defaultReasoningEffort",
  defaultPermissionMode: "lg:defaultPermissionMode",
} as const

function readBoolPref(key: string, fallback: boolean): boolean {
  try {
    const raw = localStorage.getItem(key)
    if (raw === null) return fallback
    return raw === "true" || raw === "1"
  } catch {
    return fallback
  }
}

export function readLocalUiPreferences(): UiPreferences {
  try {
    const rawWidth = localStorage.getItem(STORAGE_KEYS.chatWidth)
    const chatWidth: ChatWidthMode =
      rawWidth === "compact" || rawWidth === "standard" || rawWidth === "wide" || rawWidth === "full"
        ? rawWidth
        : DEFAULT_UI_PREFERENCES.chatWidth

    const rawEffort = localStorage.getItem(STORAGE_KEYS.defaultReasoningEffort) || ""
    const defaultReasoningEffort: EffortLevel | "" =
      rawEffort === "minimal" ||
      rawEffort === "low" ||
      rawEffort === "medium" ||
      rawEffort === "high" ||
      rawEffort === "xhigh" ||
      rawEffort === "max"
        ? rawEffort
        : ""

    const rawPerm = localStorage.getItem(STORAGE_KEYS.defaultPermissionMode) || ""
    const defaultPermissionMode: PcPermissionMode | "" =
      rawPerm === "ask_always" || rawPerm === "ask_smart" || rawPerm === "full_access" ? rawPerm : ""

    return {
      cursorSpotlight: readBoolPref(STORAGE_KEYS.cursorSpotlight, DEFAULT_UI_PREFERENCES.cursorSpotlight),
      reduceMotion: readBoolPref(STORAGE_KEYS.reduceMotion, DEFAULT_UI_PREFERENCES.reduceMotion),
      compactUi: readBoolPref(STORAGE_KEYS.compactUi, DEFAULT_UI_PREFERENCES.compactUi),
      chatWidth,
      autoScroll: readBoolPref(STORAGE_KEYS.autoScroll, DEFAULT_UI_PREFERENCES.autoScroll),
      autoExpandThinking: readBoolPref(
        STORAGE_KEYS.autoExpandThinking,
        DEFAULT_UI_PREFERENCES.autoExpandThinking
      ),
      showMessageFooters: readBoolPref(
        STORAGE_KEYS.showMessageFooters,
        DEFAULT_UI_PREFERENCES.showMessageFooters
      ),
      sendOnEnter: readBoolPref(STORAGE_KEYS.sendOnEnter, DEFAULT_UI_PREFERENCES.sendOnEnter),
      soundEffects: readBoolPref(STORAGE_KEYS.soundEffects, DEFAULT_UI_PREFERENCES.soundEffects),
      subagentLiveStream: readBoolPref(
        STORAGE_KEYS.subagentLiveStream,
        DEFAULT_UI_PREFERENCES.subagentLiveStream
      ),
      defaultReasoningEffort,
      defaultPermissionMode,
    }
  } catch {
    return { ...DEFAULT_UI_PREFERENCES }
  }
}

export function applyUiPreferences(prefs: UiPreferences): void {
  if (typeof document !== "undefined") {
    const root = document.documentElement
    root.dataset.theme = "obsidian"
    root.style.colorScheme = "dark"
    root.classList.toggle("lg-no-spotlight", !prefs.cursorSpotlight)
    root.classList.toggle("lg-reduce-motion", Boolean(prefs.reduceMotion))
    root.classList.toggle("lg-compact", Boolean(prefs.compactUi))
  }
}

export function saveLocalUiPreferences(patch: Partial<UiPreferences>): UiPreferences {
  const current = readLocalUiPreferences()
  const next: UiPreferences = { ...current, ...patch }
  try {
    localStorage.setItem(STORAGE_KEYS.cursorSpotlight, String(next.cursorSpotlight))
    localStorage.setItem(STORAGE_KEYS.reduceMotion, String(next.reduceMotion))
    localStorage.setItem(STORAGE_KEYS.compactUi, String(next.compactUi))
    localStorage.setItem(STORAGE_KEYS.chatWidth, next.chatWidth)
    localStorage.setItem(STORAGE_KEYS.autoScroll, String(next.autoScroll))
    localStorage.setItem(STORAGE_KEYS.autoExpandThinking, String(next.autoExpandThinking))
    localStorage.setItem(STORAGE_KEYS.showMessageFooters, String(next.showMessageFooters))
    localStorage.setItem(STORAGE_KEYS.sendOnEnter, String(next.sendOnEnter))
    localStorage.setItem(STORAGE_KEYS.soundEffects, String(next.soundEffects))
    localStorage.setItem(STORAGE_KEYS.subagentLiveStream, String(next.subagentLiveStream))
    localStorage.setItem(STORAGE_KEYS.defaultReasoningEffort, next.defaultReasoningEffort)
    localStorage.setItem(STORAGE_KEYS.defaultPermissionMode, next.defaultPermissionMode)
  } catch {
    // ignore storage errors
  }
  applyUiPreferences(next)
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("lg:ui-prefs-changed", { detail: next }))
  }
  return next
}

/**
 * Canonical monochrome Obsidian / Traffic Black visual identity initializer.
 * Preserves user-chosen spotlight, density, and motion preferences cleanly.
 */
export function initAppTheme(): void {
  try {
    localStorage.removeItem("lg:appTheme")
  } catch {
    // ignore storage errors
  }
  applyUiPreferences(readLocalUiPreferences())
}
