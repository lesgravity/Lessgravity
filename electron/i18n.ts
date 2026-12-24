import { app } from "electron"

export type ElectronLang = "ru" | "en"

let currentLang: ElectronLang | null = null
const listeners = new Set<(lang: ElectronLang) => void>()

export function detectElectronSystemLang(): ElectronLang {
  try {
    const raw = (app?.getLocale?.() || Intl.DateTimeFormat().resolvedOptions().locale || "ru").toLowerCase()
    if (/^(ru|uk|be|kk|ky|tg|uz)\b/.test(raw)) return "ru"
    return "en"
  } catch {
    return "ru"
  }
}

export function getElectronLang(): ElectronLang {
  if (currentLang === null) {
    currentLang = detectElectronSystemLang()
  }
  return currentLang
}

export function setElectronLang(lang: ElectronLang): void {
  const safe: ElectronLang = lang === "en" ? "en" : "ru"
  if (currentLang === safe) return
  currentLang = safe
  for (const fn of listeners) {
    try {
      fn(safe)
    } catch {
      // isolate
    }
  }
}

export function onElectronLangChange(fn: (lang: ElectronLang) => void): () => void {
  listeners.add(fn)
  return () => {
    listeners.delete(fn)
  }
}

export function etr(ru: string, en: string): string {
  return getElectronLang() === "en" ? en : ru
}
