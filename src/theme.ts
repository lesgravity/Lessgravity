/**
 * Canonical monochrome Obsidian / Traffic Black visual identity initializer.
 * All appearance customization (theme switching, compact mode, motion disable)
 * has been removed so the interface stays cohesive and deterministic.
 */
export function initAppTheme(): void {
  if (typeof document !== "undefined") {
    const root = document.documentElement
    root.dataset.theme = "obsidian"
    root.style.colorScheme = "dark"
    root.classList.remove("lg-compact", "lg-reduce-motion")
  }
  try {
    localStorage.removeItem("lg:appTheme")
    localStorage.removeItem("lg:compactUi")
    localStorage.removeItem("lg:reduceMotion")
  } catch {
    // ignore storage errors
  }
}
