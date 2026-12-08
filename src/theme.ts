import { useEffect, useState } from "react"

export type AppThemeId =
  | "obsidian"
  | "midnight-ocean"
  | "emerald-matrix"
  | "amber-forge"
  | "crimson-noir"
  | "nord-frost"
  | "daylight"

export interface AppThemeDef {
  id: AppThemeId
  nameRu: string
  nameEn: string
  descRu: string
  descEn: string
  isLight?: boolean
  swatches: [string, string, string, string]
}

export const APP_THEMES: AppThemeDef[] = [
  {
    id: "obsidian",
    nameRu: "Obsidian Violet",
    nameEn: "Obsidian Violet",
    descRu: "Классическая тёмная тема с фиолетово-циановым акцентом",
    descEn: "Signature dark charcoal with violet & cyan accents",
    swatches: ["#09090d", "#11131d", "#7c3aed", "#22d3ee"],
  },
  {
    id: "midnight-ocean",
    nameRu: "Midnight Ocean",
    nameEn: "Midnight Ocean",
    descRu: "Глубокий ночной индиго с небесно-голубым свечением",
    descEn: "Deep midnight navy with electric sky-cyan glow",
    swatches: ["#050a14", "#0c1526", "#0284c7", "#38bdf8"],
  },
  {
    id: "emerald-matrix",
    nameRu: "Emerald Matrix",
    nameEn: "Emerald Matrix",
    descRu: "Тёмный графит с изумрудными и мятными акцентами",
    descEn: "Dark slate graphite with emerald & mint highlights",
    swatches: ["#060e0b", "#0d1b16", "#059669", "#34d399"],
  },
  {
    id: "amber-forge",
    nameRu: "Amber Forge",
    nameEn: "Amber Forge",
    descRu: "Тёплый угольный стиль с янтарно-золотыми акцентами",
    descEn: "Warm volcanic obsidian with amber-gold highlights",
    swatches: ["#0f0b07", "#1b140d", "#d97706", "#fbbf24"],
  },
  {
    id: "crimson-noir",
    nameRu: "Crimson Noir",
    nameEn: "Crimson Noir",
    descRu: "Контрастный бархатный чёрный с рубиновым акцентом",
    descEn: "High-contrast velvet dark with crimson-rose accents",
    swatches: ["#0f070a", "#1c0e14", "#e11d48", "#fb7185"],
  },
  {
    id: "nord-frost",
    nameRu: "Nord Frost",
    nameEn: "Nord Frost",
    descRu: "Спокойный скандинавский сине-серый для долгой работы",
    descEn: "Calm arctic blue-slate engineered for long sessions",
    swatches: ["#141923", "#1e2636", "#5e81ac", "#88c0d0"],
  },
  {
    id: "daylight",
    nameRu: "Daylight Studio",
    nameEn: "Daylight Studio",
    descRu: "Светлая чистая тема с мягкими поверхностями и контрастом",
    descEn: "Clean bright studio palette with crisp readable contrast",
    isLight: true,
    swatches: ["#f4f6fb", "#ffffff", "#6d28d9", "#0891b2"],
  },
]

const THEME_STORAGE_KEY = "lg:appTheme"
const COMPACT_STORAGE_KEY = "lg:compactUi"
const listeners = new Set<() => void>()

const VALID_THEME_IDS = new Set<string>(APP_THEMES.map((t) => t.id))

export function loadAppTheme(): AppThemeId {
  try {
    const saved = localStorage.getItem(THEME_STORAGE_KEY)
    if (saved && VALID_THEME_IDS.has(saved)) return saved as AppThemeId
  } catch {
    // ignore storage errors
  }
  return "obsidian"
}

export function loadCompactUi(): boolean {
  try {
    return localStorage.getItem(COMPACT_STORAGE_KEY) === "1"
  } catch {
    return false
  }
}

let currentTheme: AppThemeId = loadAppTheme()
let currentCompact: boolean = loadCompactUi()

function emit(): void {
  for (const fn of Array.from(listeners)) {
    try {
      fn()
    } catch {
      // isolate subscriber errors
    }
  }
}

export function applyAppTheme(themeId: AppThemeId): void {
  const safe: AppThemeId = VALID_THEME_IDS.has(themeId) ? themeId : "obsidian"
  currentTheme = safe
  try {
    localStorage.setItem(THEME_STORAGE_KEY, safe)
  } catch {
    // ignore
  }
  if (typeof document !== "undefined") {
    document.documentElement.dataset.theme = safe
    const def = APP_THEMES.find((t) => t.id === safe)
    document.documentElement.style.colorScheme = def?.isLight ? "light" : "dark"
  }
  emit()
}

export function applyCompactUi(compact: boolean): void {
  currentCompact = compact
  try {
    localStorage.setItem(COMPACT_STORAGE_KEY, compact ? "1" : "0")
  } catch {
    // ignore
  }
  if (typeof document !== "undefined") {
    document.documentElement.classList.toggle("lg-compact", compact)
  }
  emit()
}

export function initAppTheme(): void {
  applyAppTheme(loadAppTheme())
  applyCompactUi(loadCompactUi())
}

export function useAppTheme(): {
  theme: AppThemeId
  themeDef: AppThemeDef
  compactUi: boolean
  setTheme: (next: AppThemeId) => void
  setCompactUi: (next: boolean) => void
} {
  const [, setTick] = useState(0)
  useEffect(() => {
    const fn = () => setTick((n) => n + 1)
    listeners.add(fn)
    return () => {
      listeners.delete(fn)
    }
  }, [])
  return {
    theme: currentTheme,
    themeDef: APP_THEMES.find((t) => t.id === currentTheme) || APP_THEMES[0],
    compactUi: currentCompact,
    setTheme: applyAppTheme,
    setCompactUi: applyCompactUi,
  }
}
