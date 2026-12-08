import { useEffect, useState } from "react"

export type AppLanguageSetting = "auto" | "ru" | "en"
export type ResolvedLanguage = "ru" | "en"

const LANG_STORAGE_KEY = "lg:appLanguage"
const listeners = new Set<() => void>()

export function detectSystemLanguage(): ResolvedLanguage {
  if (typeof navigator === "undefined") return "ru"
  const raw = (
    (Array.isArray(navigator.languages) && navigator.languages[0]) ||
    navigator.language ||
    "ru"
  ).toLowerCase()
  if (/^(ru|uk|be|kk|ky|tg|uz)\b/.test(raw)) return "ru"
  return "en"
}

export function loadAppLanguageSetting(): AppLanguageSetting {
  try {
    const saved = localStorage.getItem(LANG_STORAGE_KEY)
    if (saved === "auto" || saved === "ru" || saved === "en") return saved
  } catch {
    // ignore
  }
  return "auto"
}

export function resolveLanguage(setting: AppLanguageSetting): ResolvedLanguage {
  if (setting === "ru" || setting === "en") return setting
  return detectSystemLanguage()
}

let currentSetting: AppLanguageSetting = loadAppLanguageSetting()
let currentResolved: ResolvedLanguage = resolveLanguage(currentSetting)

function emit(): void {
  for (const fn of Array.from(listeners)) {
    try {
      fn()
    } catch {
      // isolate
    }
  }
}

export function applyAppLanguage(setting: AppLanguageSetting): void {
  const safe: AppLanguageSetting =
    setting === "ru" || setting === "en" || setting === "auto" ? setting : "auto"
  currentSetting = safe
  currentResolved = resolveLanguage(safe)
  try {
    localStorage.setItem(LANG_STORAGE_KEY, safe)
  } catch {
    // ignore
  }
  if (typeof document !== "undefined") {
    document.documentElement.lang = currentResolved
  }
  emit()
}

export function initAppLanguage(): void {
  applyAppLanguage(loadAppLanguageSetting())
}

export function getResolvedLanguage(): ResolvedLanguage {
  return currentResolved
}

const DICT = {
  ru: {
    // Navigation & Sidebar
    "nav.workspace": "Агент",
    "nav.dashboard": "Обзор квот",
    "nav.accounts": "Аккаунты",
    "nav.proxies": "Прокси / Обход",
    "nav.gateway": "API Шлюз",
    "nav.monitor": "Мониторинг",
    "nav.admin": "Админка",
    "nav.plugins": "Плагины",
    "nav.settings": "Настройки",
    "nav.notifications": "Уведомления",
    "nav.commands": "Команды…",
    "sidebar.desktop": "Desktop",
    "sidebar.web": "Web",
    "sidebar.bridgeOff": "ПК Bridge выключен",
    "sidebar.webMode": "Веб-режим (браузер)",
    "sidebar.collapse": "Свернуть в иконки",
    "sidebar.expand": "Развернуть панель разделов",
    "sidebar.switchServer": "Нажмите, чтобы сменить сервер или выйти",

    // Settings Navigation
    "settings.title": "Настройки",
    "settings.search": "Поиск по настройкам...",
    "settings.group.core": "Приложение и движок",
    "settings.group.plugins": "Плагины",
    "settings.noPlugins": "Нет плагинов",
    "settings.section.app": "Приложение",
    "settings.section.agent": "Агент и контекст",
    "settings.section.sandbox": "Терминалы и песочница",
    "settings.section.import": "Импорт с ПК",
    "settings.section.gateway": "Шлюз и PostgreSQL",
    "settings.section.updates": "Сервер и версии",
    "settings.save": "Сохранить",
    "settings.loading": "Загрузка конфигурации...",
    "settings.footer.client": "Клиент",
    "settings.footer.server": "Сервер",

    // App Settings Page (Item #7)
    "app.appearance.title": "Оформление и цветовая тема",
    "app.appearance.desc": "Мгновенно меняет палитру, акценты и поверхности интерфейса",
    "app.language.title": "Язык приложения",
    "app.language.desc": "Автоматический выбор по системе или фиксированный язык интерфейса",
    "app.language.auto": "Авто (как в системе)",
    "app.language.ru": "Русский",
    "app.language.en": "English",
    "app.currency.title": "Валюта отображения расходов",
    "app.currency.desc": "Автоматическая конвертация через актуальные курсы FX (USD, RUB, CNY, EUR)",
    "app.effort.title": "Уровень рассуждений по умолчанию (Effort)",
    "app.effort.desc": "Используется для новых сессий и профилей",
    "app.reduceMotion.title": "Уменьшить анимации интерфейса",
    "app.reduceMotion.desc": "Отключает плавные переходы для максимальной скорости отклика",
    "app.compactUi.title": "Компактный режим интерфейса",
    "app.compactUi.desc": "Уменьшает отступы для большего объёма информации на экране",
    "app.notifications.title": "Системные уведомления ОС",
    "app.notifications.desc": "Показывать системные уведомления при завершении обновлений и задач",
    "app.updates.title": "Обновление приложения",
    "app.updates.policy": "Режим автообновления приложения",
    "app.updates.policyAlways": "Всегда автоматически (все новые версии)",
    "app.updates.policyIncompatible": "Только при несовместимости с сервером (MAJOR)",
    "app.updates.policyManual": "Только вручную",
    "app.updates.policyDescAlways": "Любая новая версия Desktop скачивается и устанавливается в фоне; после установки появится уведомление о перезапуске.",
    "app.updates.policyDescIncompatible": "Автообновление запускается только при несовместимости основных версий клиента и сервера.",
    "app.updates.policyDescManual": "Обновления проверяются и устанавливаются только по вашему нажатию.",
    "app.updates.checkNow": "Проверить обновления",
    "app.updates.install": "Установить",
    "app.updates.upToDate": "Актуальна",
    "app.updates.relaunchReady": "Новая версия v{version} уже установлена! Перезапустите приложение, чтобы применить обновление.",
    "app.updates.relaunchBtn": "Перезапустить сейчас",
    "app.pluginsAuto.title": "Автообновление плагинов",
    "app.pluginsAuto.userLabel": "Автообновление моих плагинов («Для себя»)",
    "app.pluginsAuto.userDesc": "Если выключено — ваши персональные плагины не обновляются автоматически в фоне",
    "app.pluginsAuto.serverLabel": "Автообновление серверных плагинов («Для всех»)",
    "app.pluginsAuto.serverDesc": "Глобальный переключатель автообновления общих плагинов сервера (только для администратора)",
    "app.pluginsAuto.intervalLabel": "Интервал фоновой проверки плагинов (мин)",
    "app.pluginsAuto.checkAllBtn": "Проверить обновления плагинов",
    "app.bridge.title": "Локальный PC Bridge",
    "app.bridge.toggle": "Подключение ПК к серверу (PC Bridge)",

    // Plugin Updates
    "plugins.title": "Плагины и скиллы",
    "plugins.checkUpdates": "Проверить обновления",
    "plugins.updateAll": "Обновить все",
    "plugins.updateBtn": "Обновить",
    "plugins.updating": "Обновление...",
    "plugins.updateAvailable": "Доступна v{version}",
    "plugins.autoUpdate": "Автообновление плагина",
    "plugins.autoUpdateDesc": "Обновлять этот плагин автоматически при выходе новой версии на GitHub",
    "plugins.autoUpdateDisabledGlobal": "Отключено глобальной настройкой в разделе «Приложение»",
    "plugins.lastChecked": "Проверено",

    // Orchestrator Builder
    "orch.mode.simple": "Упрощённый",
    "orch.mode.blocks": "Визуальные блоки",
    "orch.addNode": "Добавить блок",
    "orch.templates": "Шаблоны",
    "orch.connectHint": "Перетаскивайте блоки мышью · соединяйте выход (справа) со входом (слева) для маршрутов и балансировки",
    "orch.autoLayout": "Авто-раскладка",
    "orch.save": "Сохранить оркестратор",
    "orch.create": "Создать оркестратор",
  },
  en: {
    // Navigation & Sidebar
    "nav.workspace": "Agent",
    "nav.dashboard": "Quotas",
    "nav.accounts": "Accounts",
    "nav.proxies": "Proxy / Bypass",
    "nav.gateway": "API Gateway",
    "nav.monitor": "Monitor",
    "nav.admin": "Admin",
    "nav.plugins": "Plugins",
    "nav.settings": "Settings",
    "nav.notifications": "Notifications",
    "nav.commands": "Commands…",
    "sidebar.desktop": "Desktop",
    "sidebar.web": "Web",
    "sidebar.bridgeOff": "PC Bridge off",
    "sidebar.webMode": "Web mode (browser)",
    "sidebar.collapse": "Collapse to icons",
    "sidebar.expand": "Expand sidebar",
    "sidebar.switchServer": "Click to switch server or sign out",

    // Settings Navigation
    "settings.title": "Settings",
    "settings.search": "Search settings...",
    "settings.group.core": "App & Engine",
    "settings.group.plugins": "Plugins",
    "settings.noPlugins": "No plugins",
    "settings.section.app": "App",
    "settings.section.agent": "Agent & Context",
    "settings.section.sandbox": "Terminals & Sandbox",
    "settings.section.import": "Import from PC",
    "settings.section.gateway": "Gateway & PostgreSQL",
    "settings.section.updates": "Server & Versions",
    "settings.save": "Save",
    "settings.loading": "Loading configuration...",
    "settings.footer.client": "Client",
    "settings.footer.server": "Server",

    // App Settings Page (Item #7)
    "app.appearance.title": "Appearance & Color Style",
    "app.appearance.desc": "Instantly changes surfaces, accent highlights, and contrast across the app",
    "app.language.title": "Application Language",
    "app.language.desc": "Auto-detect from OS/browser or choose a fixed interface language",
    "app.language.auto": "Auto (System)",
    "app.language.ru": "Русский",
    "app.language.en": "English",
    "app.currency.title": "Spend Display Currency",
    "app.currency.desc": "Live FX conversion across USD, RUB, CNY, and EUR",
    "app.effort.title": "Default Reasoning Effort",
    "app.effort.desc": "Used for new sessions and model profiles",
    "app.reduceMotion.title": "Reduce Interface Animations",
    "app.reduceMotion.desc": "Disables smooth transitions for maximum responsiveness",
    "app.compactUi.title": "Compact UI Density",
    "app.compactUi.desc": "Tighter spacing to fit more content on screen",
    "app.notifications.title": "System OS Notifications",
    "app.notifications.desc": "Show desktop notifications when updates are installed or long tasks finish",
    "app.updates.title": "Application Updates",
    "app.updates.policy": "App Auto-Update Mode",
    "app.updates.policyAlways": "Always auto-update (every new release)",
    "app.updates.policyIncompatible": "Only on server incompatibility (MAJOR)",
    "app.updates.policyManual": "Manual only",
    "app.updates.policyDescAlways": "Every newer Desktop release downloads and installs automatically in the background; you will be notified to restart once ready.",
    "app.updates.policyDescIncompatible": "Auto-updates only trigger when client and server MAJOR versions diverge.",
    "app.updates.policyDescManual": "Updates are only downloaded and installed when you explicitly trigger them.",
    "app.updates.checkNow": "Check updates",
    "app.updates.install": "Install",
    "app.updates.upToDate": "Up to date",
    "app.updates.relaunchReady": "New version v{version} is installed! Restart Lessgravity to apply the update.",
    "app.updates.relaunchBtn": "Restart now",
    "app.pluginsAuto.title": "Plugin Auto-Updates",
    "app.pluginsAuto.userLabel": "Auto-update my plugins (Personal)",
    "app.pluginsAuto.userDesc": "When disabled, none of your personal plugins auto-update in the background",
    "app.pluginsAuto.serverLabel": "Auto-update server plugins (Shared)",
    "app.pluginsAuto.serverDesc": "Global auto-update switch for server-wide shared plugins (Admin only)",
    "app.pluginsAuto.intervalLabel": "Background plugin update check interval (min)",
    "app.pluginsAuto.checkAllBtn": "Check plugin updates",
    "app.bridge.title": "Local PC Bridge",
    "app.bridge.toggle": "Connect PC to Server (PC Bridge)",

    // Plugin Updates
    "plugins.title": "Plugins & Skills",
    "plugins.checkUpdates": "Check updates",
    "plugins.updateAll": "Update all",
    "plugins.updateBtn": "Update",
    "plugins.updating": "Updating...",
    "plugins.updateAvailable": "v{version} available",
    "plugins.autoUpdate": "Plugin auto-update",
    "plugins.autoUpdateDesc": "Automatically update this plugin when a newer GitHub version is published",
    "plugins.autoUpdateDisabledGlobal": "Disabled globally in Settings → App",
    "plugins.lastChecked": "Checked",

    // Orchestrator Builder
    "orch.mode.simple": "Simplified",
    "orch.mode.blocks": "Visual Blocks",
    "orch.addNode": "Add block",
    "orch.templates": "Templates",
    "orch.connectHint": "Drag blocks to arrange · connect output handle (right) to input handle (left) to route & balance load",
    "orch.autoLayout": "Auto-layout",
    "orch.save": "Save orchestrator",
    "orch.create": "Create orchestrator",
  },
} as const

export type TranslationKey = keyof typeof DICT.ru

export function translate(
  key: TranslationKey,
  vars?: Record<string, string | number>,
  lang: ResolvedLanguage = currentResolved
): string {
  const table = DICT[lang] || DICT.ru
  let text: string = table[key] ?? DICT.ru[key] ?? key
  if (vars) {
    for (const [k, v] of Object.entries(vars)) {
      text = text.replace(new RegExp(`\\{${k}\\}`, "g"), String(v))
    }
  }
  return text
}

export function useI18n(): {
  langSetting: AppLanguageSetting
  lang: ResolvedLanguage
  setLangSetting: (next: AppLanguageSetting) => void
  t: (key: TranslationKey, vars?: Record<string, string | number>) => string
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
    langSetting: currentSetting,
    lang: currentResolved,
    setLangSetting: applyAppLanguage,
    t: (key, vars) => translate(key, vars, currentResolved),
  }
}
