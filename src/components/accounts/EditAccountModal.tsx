import { useState } from "react"
import { KeyRound, Loader2, RefreshCw, Settings2, Shield, Trash2, X } from "lucide-react"
import type { EngineApiClient } from "../../api"
import { useI18n } from "../../i18n"
import { toast } from "../../toast"
import type { ProxySubscriptionSummary, SanitizedAccount, SanitizedProxy } from "../../types"
import {
  formatLocalEndpointUrl,
  isApiKeyAccount,
  isLocalApiAccount,
  isLocalEndpointUrl,
  ProviderBadge,
} from "../Logo"
import { accountToProxyRouteValue, parseProxyRouteValue, ProxyRouteSelect } from "./ProxyRouteSelect"
import { countUniqueBaseModels } from "./provider-cards"

interface EditAccountModalProps {
  account: SanitizedAccount
  client: EngineApiClient
  isAdmin: boolean
  canManageOwnProxies?: boolean
  proxies: SanitizedProxy[]
  subscriptions: ProxySubscriptionSummary[]
  refreshing: boolean
  onClose: () => void
  onSaved: () => Promise<void>
  onRefresh: (id: string) => Promise<void>
  onDelete: (id: string) => Promise<void>
}

export function EditAccountModal({
  account,
  client,
  isAdmin,
  canManageOwnProxies = true,
  proxies,
  subscriptions,
  refreshing,
  onClose,
  onSaved,
  onRefresh,
  onDelete,
}: EditAccountModalProps) {
  const { L } = useI18n()
  const b = account.billing || account.quota?.billing
  const [label, setLabel] = useState(account.label || "")
  const [email, setEmail] = useState(account.email || "")
  const [tier, setTier] = useState(account.tier || "pro")
  const [enabled, setEnabled] = useState(account.enabled)
  const [isShared, setIsShared] = useState(account.isShared)
  const [priority, setPriority] = useState(account.priority ?? 50)
  const [weight, setWeight] = useState(account.weight ?? 100)
  const [proxyVal, setProxyVal] = useState(accountToProxyRouteValue(account))
  const [resetSticky, setResetSticky] = useState(false)
  const [apiKey, setApiKey] = useState("")
  const [baseUrl, setBaseUrl] = useState(account.credentialSummary?.baseUrl || "")
  const [projectId, setProjectId] = useState(account.credentialSummary?.projectId || "")
  const [monthlyBudget, setMonthlyBudget] = useState(b?.monthlyBudgetUsd ? String(b.monthlyBudgetUsd) : "")
  const [modelsText, setModelsText] = useState((account.models || []).join(", "))
  const [modelsTouched, setModelsTouched] = useState(false)
  const [saving, setSaving] = useState(false)
  const isLocal = isLocalApiAccount(account) || isLocalEndpointUrl(baseUrl)
  const localEndpointDisplay = formatLocalEndpointUrl(baseUrl || account.credentialSummary?.baseUrl)

  async function handleSave() {
    setSaving(true)
    try {
      const { proxyMode, proxyId, proxyCountry } = parseProxyRouteValue(proxyVal)

      const credentials: Record<string, string> = {}
      if (apiKey.trim()) credentials.apiKey = apiKey.trim()
      if (baseUrl.trim() !== (account.credentialSummary?.baseUrl || "")) {
        credentials.baseUrl = baseUrl.trim()
      }
      if (projectId.trim() !== (account.credentialSummary?.projectId || "")) {
        credentials.projectId = projectId.trim()
      }

      const payload: Record<string, unknown> = {
        label: label.trim() || account.label,
        email: email.trim(),
        tier,
        enabled,
        priority: Math.max(0, Math.min(100, Number(priority) || 0)),
        weight: Math.max(1, Math.min(1000, Number(weight) || 100)),
        proxyMode,
        proxyId,
        quota: {
          ...account.quota,
          ...(resetSticky
            ? {
                stickyProxyId: null,
                stickyProxyName: null,
                stickyExitIp: null,
                stickyCountry: null,
                stickyCountryLocked: false,
              }
            : proxyCountry !== undefined
              ? {
                  stickyCountry: proxyCountry,
                  stickyCountryLocked: Boolean(proxyCountry),
                  ...(account.stickyCountry && account.stickyCountry !== proxyCountry
                    ? { stickyProxyId: null, stickyProxyName: null, stickyExitIp: null }
                    : {}),
                }
              : {
                  stickyCountryLocked: false,
                }),
        },
        ...(resetSticky ? { resetStickyProxy: true } : {}),
        ...(isAdmin ? { isShared } : {}),
        ...(Object.keys(credentials).length > 0 ? { credentials } : {}),
        ...(isApiKeyAccount(account) && !isLocal
          ? {
              monthlyBudgetUsd:
                monthlyBudget.trim() !== "" && Number(monthlyBudget) > 0
                  ? Number(monthlyBudget)
                  : null,
            }
          : {}),
      }

      if (modelsTouched) {
        payload.models = modelsText
          .split(/[,\n]/)
          .map((s) => s.trim())
          .filter(Boolean)
      }

      await client.patch(`/api/accounts/${account.id}`, payload)
      toast.success(L(`Настройки «${payload.label}» сохранены`, `Saved settings for "${payload.label}"`))
      await onSaved()
      onClose()
    } catch (err) {
      toast.error(err, L("Не удалось сохранить аккаунт", "Failed to save account"))
    } finally {
      setSaving(false)
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-2.5 sm:p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-xl max-h-[92dvh] flex flex-col rounded-2xl border border-white/[0.12] bg-[#12131e] shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-4 sm:px-5 py-3.5 sm:py-4 border-b border-white/[0.08] flex items-center justify-between gap-2.5 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <Settings2 className="w-4 h-4 text-violet-400 shrink-0" />
            <h2 className="text-sm font-semibold text-white truncate">
              {L("Настройки", "Settings")}: {account.label}
            </h2>
            <ProviderBadge provider={account.provider} />
            {isLocal && localEndpointDisplay && (
              <span className="text-[10px] font-mono px-2 py-0.5 rounded-md bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 shrink-0">
                {localEndpointDisplay}
              </span>
            )}
          </div>
          <button type="button" onClick={onClose} className="text-zinc-400 hover:text-white cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 sm:p-5 max-h-[78dvh] overflow-y-auto space-y-4 text-xs">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="block space-y-1">
              <span className="text-[11px] text-zinc-400">{L("Название аккаунта", "Account name")}</span>
              <input
                value={label}
                onChange={(e) => setLabel(e.target.value)}
                className="w-full rounded-xl bg-[#090a10] border border-white/[0.1] px-3 py-2 text-xs text-zinc-100 focus:outline-none focus:border-violet-500/60"
              />
            </label>
            <label className="block space-y-1">
              <span className="text-[11px] text-zinc-400">{L("Email / заметка", "Email / note")}</span>
              <input
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="user@domain.com"
                className="w-full rounded-xl bg-[#090a10] border border-white/[0.1] px-3 py-2 text-xs text-zinc-100 focus:outline-none focus:border-violet-500/60"
              />
            </label>
          </div>

          <div className={`grid gap-3 ${isLocal ? "grid-cols-1 sm:grid-cols-2" : "grid-cols-1 sm:grid-cols-3"}`}>
            {!isLocal && (
              <label className="block space-y-1">
                <span className="text-[11px] text-zinc-400">{L("Тариф / Tier", "Plan / Tier")}</span>
                <select
                  value={tier}
                  onChange={(e) => setTier(e.target.value)}
                  className="w-full rounded-xl bg-[#090a10] border border-white/[0.1] px-2.5 py-2 text-xs text-zinc-100 focus:outline-none"
                >
                  <option value="ultra">Ultra</option>
                  <option value="max">Max</option>
                  <option value="pro">Pro</option>
                  <option value="team">Team</option>
                  <option value="plus">Plus</option>
                  <option value="payg">API (PAYG)</option>
                  <option value="free">Free</option>
                </select>
              </label>
            )}
            <label className="block space-y-1">
              <span className="text-[11px] text-zinc-400">{L("Приоритет (0–100)", "Priority (0–100)")}</span>
              <input
                type="number"
                min={0}
                max={100}
                value={priority}
                onChange={(e) => setPriority(Number(e.target.value))}
                className="w-full rounded-xl bg-[#090a10] border border-white/[0.1] px-3 py-2 text-xs text-zinc-100 font-mono focus:outline-none focus:border-violet-500/60"
              />
            </label>
            <label className="block space-y-1">
              <span className="text-[11px] text-zinc-400">{L("Вес балансировки", "Load-balancing weight")}</span>
              <input
                type="number"
                min={1}
                max={1000}
                value={weight}
                onChange={(e) => setWeight(Number(e.target.value))}
                className="w-full rounded-xl bg-[#090a10] border border-white/[0.1] px-3 py-2 text-xs text-zinc-100 font-mono focus:outline-none focus:border-violet-500/60"
              />
            </label>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="flex items-center justify-between gap-3 rounded-xl border border-white/[0.08] bg-[#0b0c12] px-3 py-2.5 cursor-pointer">
              <div className="text-xs font-medium text-zinc-100">{L("Аккаунт активен", "Account enabled")}</div>
              <input
                type="checkbox"
                checked={enabled}
                onChange={(e) => setEnabled(e.target.checked)}
                className="w-4 h-4 accent-violet-500 cursor-pointer"
              />
            </label>

            {isAdmin && (
              <label className="flex items-center justify-between gap-3 rounded-xl border border-white/[0.08] bg-[#0b0c12] px-3 py-2.5 cursor-pointer">
                <div className="text-xs font-medium text-zinc-100">{L("Общий пул сервера", "Shared server pool")}</div>
                <input
                  type="checkbox"
                  checked={isShared}
                  onChange={(e) => setIsShared(e.target.checked)}
                  className="w-4 h-4 accent-violet-500 cursor-pointer"
                />
              </label>
            )}
          </div>

          {(isAdmin || canManageOwnProxies) && (
          <div className="rounded-xl border border-white/[0.08] bg-[#0b0c12] p-3 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-medium text-zinc-300 flex items-center gap-1.5">
                <Shield className="w-3.5 h-3.5 text-cyan-400" /> {L("Маршрут прокси / VPN", "Proxy / VPN route")}
              </span>
              {account.stickyProxyName && !resetSticky && (
                <button
                  type="button"
                  onClick={() => setResetSticky(true)}
                  className="text-[10px] px-2 py-0.5 rounded bg-amber-500/15 hover:bg-amber-500/25 text-amber-200 cursor-pointer"
                >
                  {L("Сбросить закреплённый", "Reset sticky proxy")} ({account.stickyProxyName})
                </button>
              )}
              {resetSticky && (
                <span className="text-[10px] text-amber-300">
                  {L("Закреплённый прокси будет сброшен при сохранении", "Sticky proxy will be cleared on save")}
                </span>
              )}
            </div>
            <ProxyRouteSelect
              value={proxyVal}
              proxies={proxies}
              subscriptions={subscriptions}
              onChange={setProxyVal}
              className="w-full rounded-xl bg-[#090a10] border border-white/[0.1] px-3 py-2 text-xs text-zinc-100 focus:outline-none"
            />
          </div>
          )}

          <div className="rounded-xl border border-white/[0.08] bg-[#0b0c12] p-3 space-y-3">
            <div className="text-[11px] font-medium text-zinc-300 flex items-center gap-1.5">
              <KeyRound className="w-3.5 h-3.5 text-violet-400" /> {L("Параметры подключения", "Connection settings")}
            </div>
            {account.authType !== "oauth" && (
              <div className={`grid grid-cols-1 ${isLocal ? "" : "sm:grid-cols-2"} gap-3`}>
                <label className="block space-y-1">
                  <span className="text-[11px] text-zinc-400">
                    {isLocal ? (
                      <>
                        {L("Токен доступа", "Access token")}{" "}
                        <span className="text-zinc-500">{L("(необязательно для локального сервера)", "(optional for local server)")}</span>
                      </>
                    ) : (
                      <>
                        {L("Новый API-ключ", "New API key")}{" "}
                        <span className="font-mono text-zinc-500">
                          ({account.credentialSummary.secretHint})
                        </span>
                      </>
                    )}
                  </span>
                  <input
                    type="password"
                    value={apiKey}
                    onChange={(e) => setApiKey(e.target.value)}
                    placeholder={isLocal ? L("Без авторизации (локальный сервер)", "No auth (local server)") : L("Без изменений", "Unchanged")}
                    className="w-full rounded-xl bg-[#090a10] border border-white/[0.1] px-3 py-2 text-xs font-mono text-zinc-100 focus:outline-none focus:border-violet-500/60"
                  />
                </label>
                {!isLocal && (
                  <label className="block space-y-1">
                    <span className="text-[11px] text-zinc-400">{L("Месячный лимит ($)", "Monthly budget ($)")}</span>
                    <input
                      type="number"
                      min={0}
                      step="0.5"
                      value={monthlyBudget}
                      onChange={(e) => setMonthlyBudget(e.target.value)}
                      placeholder={L("Без лимита", "No limit")}
                      className="w-full rounded-xl bg-[#090a10] border border-white/[0.1] px-3 py-2 text-xs font-mono text-zinc-100 focus:outline-none focus:border-violet-500/60"
                    />
                  </label>
                )}
              </div>
            )}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="block space-y-1">
                <span className="text-[11px] text-zinc-400">Base URL</span>
                <input
                  value={baseUrl}
                  onChange={(e) => setBaseUrl(e.target.value)}
                  placeholder="https://..."
                  className="w-full rounded-xl bg-[#090a10] border border-white/[0.1] px-3 py-2 text-xs font-mono text-zinc-100 focus:outline-none focus:border-violet-500/60"
                />
              </label>
              {(account.provider === "antigravity" || account.provider === "gemini") && (
                <label className="block space-y-1">
                  <span className="text-[11px] text-zinc-400">Project ID</span>
                  <input
                    value={projectId}
                    onChange={(e) => setProjectId(e.target.value)}
                    placeholder={L("автоопределение", "auto-detect")}
                    className="w-full rounded-xl bg-[#090a10] border border-white/[0.1] px-3 py-2 text-xs font-mono text-zinc-100 focus:outline-none focus:border-violet-500/60"
                  />
                </label>
              )}
            </div>
          </div>

          <label className="block space-y-1">
            <div className="flex items-center justify-between">
              <span className="text-[11px] text-zinc-400">
                {L("Доступные модели", "Available models")} ({countUniqueBaseModels(account.models)} {L("базовых", "base")})
              </span>
              <span className="text-[10px] text-zinc-500">{L("через запятую", "comma-separated")}</span>
            </div>
            <textarea
              rows={2}
              value={modelsText}
              onChange={(e) => {
                setModelsText(e.target.value)
                setModelsTouched(true)
              }}
              className="w-full rounded-xl bg-[#090a10] border border-white/[0.1] px-3 py-2 text-[11px] font-mono text-zinc-200 focus:outline-none focus:border-violet-500/60"
            />
          </label>
        </div>

        <div className="px-5 py-3.5 border-t border-white/[0.08] bg-[#0d0e17] flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={refreshing}
              onClick={() => onRefresh(account.id)}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white/[0.06] hover:bg-white/[0.1] text-xs text-zinc-200 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? "animate-spin" : ""}`} />
              {isLocal
                ? L("Проверить сервер", "Check server")
                : isApiKeyAccount(account)
                  ? L("Обновить баланс", "Refresh balance")
                  : L("Обновить квоты", "Refresh quotas")}
            </button>
            <button
              type="button"
              onClick={() => onDelete(account.id)}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-rose-500/10 hover:bg-rose-500/20 text-xs text-rose-300 cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" /> {L("Удалить", "Delete")}
            </button>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-3 py-2 rounded-xl bg-white/[0.05] hover:bg-white/[0.1] text-xs text-zinc-300 cursor-pointer"
            >
              {L("Отмена", "Cancel")}
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={handleSave}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-gradient-to-r from-violet-600 to-indigo-600 hover:from-violet-500 hover:to-indigo-500 disabled:opacity-45 text-xs font-semibold text-white cursor-pointer"
            >
              {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              {L("Сохранить", "Save")}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
