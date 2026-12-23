import type { InstalledPlugin } from "../types"

/** Required plugins (e.g. antigravity-fix) must not be switched off or removed by accident. */
export function isRequiredPlugin(plugin: Pick<InstalledPlugin, "manifest">): boolean {
  return plugin.manifest?.required === true
}

/**
 * Shows the plugin's danger warning for required plugins and returns whether the user confirmed.
 * Non-required plugins always return `true` without any dialog.
 */
export function confirmRequiredPluginRisk(
  plugin: Pick<InstalledPlugin, "name" | "manifest">,
  action: "disable" | "delete"
): boolean {
  if (!isRequiredPlugin(plugin)) return true
  const warning =
    plugin.manifest?.riskWarning ||
    `Плагин «${plugin.name}» обязателен для безопасной работы. Его ${action === "delete" ? "удаление" : "отключение"} может сделать работу небезопасной.`
  return window.confirm(
    `⚠ ${warning}\n\n${action === "delete" ? "Всё равно удалить плагин?" : "Всё равно отключить плагин?"}`
  )
}
