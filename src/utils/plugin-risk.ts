import type { InstalledPlugin } from "../types"
import { tr } from "../i18n"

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
    tr(
      `Плагин «${plugin.name}» обязателен для безопасной работы. Его ${action === "delete" ? "удаление" : "отключение"} может сделать работу небезопасной.`,
      `Plugin "${plugin.name}" is required for safe operation. ${action === "delete" ? "Deleting" : "Disabling"} it may make your setup unsafe.`
    )
  return window.confirm(
    `⚠ ${warning}\n\n${
      action === "delete"
        ? tr("Всё равно удалить плагин?", "Delete this plugin anyway?")
        : tr("Всё равно отключить плагин?", "Disable this plugin anyway?")
    }`
  )
}
