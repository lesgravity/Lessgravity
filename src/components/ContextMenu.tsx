import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react"
import { toast } from "../toast"
import { tr } from "../i18n"

export interface ContextMenuItem {
  id?: string
  label: string
  icon?: ReactNode
  hint?: string
  danger?: boolean
  disabled?: boolean
  /** Draw a thin separator line above this item. */
  separatorBefore?: boolean
  onSelect: () => void | Promise<void>
}

interface MenuState {
  x: number
  y: number
  title?: string
  subtitle?: string
  items: ContextMenuItem[]
}

export interface ContextMenuTriggerEvent {
  clientX: number
  clientY: number
  preventDefault?: () => void
  stopPropagation?: () => void
}

let currentState: MenuState | null = null
const listeners = new Set<(state: MenuState | null) => void>()

function emit(): void {
  for (const listener of listeners) listener(currentState)
}

/**
 * Opens the app-wide context menu (right click) at the pointer position.
 * Declarative: pass the items you want to offer for the clicked element.
 */
export function openContextMenu(
  event: ContextMenuTriggerEvent,
  items: ContextMenuItem[],
  opts?: { title?: string; subtitle?: string }
): void {
  const usable = items.filter((item) => item && item.label)
  if (usable.length === 0) return
  event.preventDefault?.()
  event.stopPropagation?.()
  currentState = {
    x: event.clientX,
    y: event.clientY,
    items: usable,
    title: opts?.title,
    subtitle: opts?.subtitle,
  }
  emit()
}

export function closeContextMenu(): void {
  if (!currentState) return
  currentState = null
  emit()
}

export function isContextMenuOpen(): boolean {
  return currentState !== null
}

/** Mounted once in App: renders whatever menu was opened last. */
export function ContextMenuHost() {
  const [state, setState] = useState<MenuState | null>(currentState)
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null)
  const menuRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    listeners.add(setState)
    return () => {
      listeners.delete(setState)
    }
  }, [])

  useEffect(() => {
    if (!state) return
    const onPointerDown = (event: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) closeContextMenu()
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") closeContextMenu()
    }
    const dismiss = () => closeContextMenu()
    window.addEventListener("mousedown", onPointerDown, true)
    window.addEventListener("keydown", onKeyDown, true)
    window.addEventListener("resize", dismiss)
    window.addEventListener("wheel", dismiss, { passive: true })
    window.addEventListener("blur", dismiss)
    return () => {
      window.removeEventListener("mousedown", onPointerDown, true)
      window.removeEventListener("keydown", onKeyDown, true)
      window.removeEventListener("resize", dismiss)
      window.removeEventListener("wheel", dismiss)
      window.removeEventListener("blur", dismiss)
    }
  }, [state])

  useLayoutEffect(() => {
    if (!state || !menuRef.current) return
    const rect = menuRef.current.getBoundingClientRect()
    const margin = 8
    const left = Math.max(margin, Math.min(state.x, window.innerWidth - rect.width - margin))
    const top = Math.max(margin, Math.min(state.y, window.innerHeight - rect.height - margin))
    setPos({ left, top })
  }, [state])

  if (!state) return null

  return (
    <div
      ref={menuRef}
      role="menu"
      style={{
        left: pos?.left ?? state.x,
        top: pos?.top ?? state.y,
        visibility: pos ? "visible" : "hidden",
      }}
      className="fixed z-[400] min-w-[220px] max-w-[320px] py-1.5 rounded-xl border border-white/[0.1] bg-[#14151f]/98 backdrop-blur-xl shadow-2xl shadow-black/60 text-[12.5px] text-zinc-200 lg-menu-reveal"
      onContextMenu={(event) => event.preventDefault()}
    >
      {(state.title || state.subtitle) && (
        <div className="px-3 pb-1.5 mb-1 border-b border-white/[0.07]">
          {state.title && (
            <div className="text-[11.5px] font-semibold text-zinc-100 truncate">{state.title}</div>
          )}
          {state.subtitle && (
            <div className="text-[10.5px] font-mono text-zinc-500 truncate">{state.subtitle}</div>
          )}
        </div>
      )}
      {state.items.map((item, index) => (
        <div key={item.id || `${item.label}-${index}`}>
          {item.separatorBefore && index > 0 && (
            <div className="my-1 border-t border-white/[0.07]" />
          )}
          <button
            type="button"
            role="menuitem"
            disabled={item.disabled}
            onClick={() => {
              closeContextMenu()
              if (item.disabled) return
              try {
                void Promise.resolve(item.onSelect()).catch((err) => {
                  toast.error(err)
                })
              } catch (err) {
                toast.error(err)
              }
            }}
            className={`w-full flex items-center gap-2.5 px-3 py-1.5 text-left transition cursor-pointer disabled:opacity-40 disabled:cursor-default ${
              item.danger
                ? "text-rose-300 hover:bg-rose-500/15 hover:text-rose-200"
                : "hover:bg-white/[0.08] hover:text-white"
            }`}
          >
            {item.icon && <span className="shrink-0 opacity-85">{item.icon}</span>}
            <span className="flex-1 truncate">{item.label}</span>
            {item.hint && (
              <span className="shrink-0 text-[10px] font-mono text-zinc-500">{item.hint}</span>
            )}
          </button>
        </div>
      ))}
    </div>
  )
}

/** Copies text and shows a toast; never throws. */
export async function copyText(text: string, label = tr("Скопировано", "Copied")): Promise<void> {
  if (!text) {
    toast.warning(tr("Нечего копировать", "Nothing to copy"))
    return
  }
  try {
    await navigator.clipboard.writeText(text)
    toast.success(label)
  } catch {
    toast.error(tr("Не удалось скопировать в буфер обмена", "Failed to copy to clipboard"))
  }
}

async function toPngBlob(src: string): Promise<Blob> {
  const response = await fetch(src)
  const blob = await response.blob()
  if (blob.type === "image/png") return blob
  // Convert SVG / JPEG / WebP to PNG so the clipboard accepts it everywhere.
  const url = URL.createObjectURL(blob)
  try {
    const image = await new Promise<HTMLImageElement>((resolve, reject) => {
      const img = new Image()
      img.onload = () => resolve(img)
      img.onerror = () => reject(new Error(tr("Не удалось прочитать изображение", "Failed to read image")))
      img.src = url
    })
    const canvas = document.createElement("canvas")
    canvas.width = image.naturalWidth || image.width
    canvas.height = image.naturalHeight || image.height
    const ctx = canvas.getContext("2d")
    if (!ctx) throw new Error(tr("Canvas недоступен", "Canvas unavailable"))
    ctx.drawImage(image, 0, 0)
    const pngBlob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"))
    if (!pngBlob) throw new Error(tr("Не удалось конвертировать изображение", "Failed to convert image"))
    return pngBlob
  } finally {
    URL.revokeObjectURL(url)
  }
}

/** Copies any image URL / data URL into the OS clipboard as PNG. */
export async function copyImageFromSrc(src: string): Promise<void> {
  try {
    if (typeof ClipboardItem === "undefined" || !navigator.clipboard?.write) {
      throw new Error(tr("Буфер обмена недоступен", "Clipboard unavailable"))
    }
    const blob = await toPngBlob(src)
    await navigator.clipboard.write([new ClipboardItem({ [blob.type || "image/png"]: blob })])
    toast.success(tr("Изображение скопировано", "Image copied"))
  } catch (err) {
    const message = err instanceof Error ? err.message : tr("неизвестная ошибка", "unknown error")
    // Copying the URL is better than nothing and always works.
    try {
      await navigator.clipboard.writeText(src)
      toast.warning(tr("Скопирована ссылка", "Link copied"), {
        description: tr(
          `Копирование как изображения недоступно: ${message}`,
          `Image copy unavailable: ${message}`
        ),
      })
    } catch {
      toast.error(tr("Не удалось скопировать изображение", "Failed to copy image"), { description: message })
    }
  }
}

export function guessFileName(src: string, fallback = "image"): string {
  if (src.startsWith("data:")) {
    const match = /^data:image\/([a-zA-Z0-9+.-]+)/.exec(src)
    return `${fallback}.${(match?.[1] || "png").replace("svg+xml", "svg")}`
  }
  try {
    const url = new URL(src)
    const last = url.pathname.split("/").filter(Boolean).pop()
    if (last) return decodeURIComponent(last)
  } catch {
    // ignore
  }
  return `${fallback}.png`
}

/** Triggers a browser download for any image/file URL. */
export function downloadFromSrc(src: string, fileName?: string): void {
  try {
    const anchor = document.createElement("a")
    anchor.href = src
    anchor.download = fileName || guessFileName(src, "image")
    anchor.rel = "noopener"
    document.body.appendChild(anchor)
    anchor.click()
    anchor.remove()
    toast.success(tr("Сохранение началось", "Download started"), { description: anchor.download })
  } catch {
    toast.error(tr("Не удалось сохранить файл", "Failed to save file"))
  }
}

/**
 * Fallback for right clicks on plain selectable text: without it nothing happens at all in Electron.
 * Components that handle their own right click open a menu first, so this stays out of the way.
 */
export function installContextMenuFallback(): void {
  if (typeof window === "undefined") return
  const flag = window as unknown as { __lgContextMenuFallback?: boolean }
  if (flag.__lgContextMenuFallback) return
  flag.__lgContextMenuFallback = true
  window.addEventListener("contextmenu", (event) => {
    setTimeout(() => {
      if (isContextMenuOpen()) return
      const selection = window.getSelection()
      const text = selection?.toString() || ""
      if (!text.trim()) return
      openContextMenu(
        event,
        [
          {
            label: tr("Копировать", "Copy"),
            hint: "⌘C",
            icon: <span className="text-[11px] text-zinc-500">⧉</span>,
            onSelect: () => void copyText(text),
          },
          {
            label: tr("Копировать без переносов", "Copy as single line"),
            separatorBefore: true,
            onSelect: () => void copyText(text.replace(/\s*\n\s*/g, " ").trim()),
          },
        ],
        {
          title: text.length > 48 ? `${text.slice(0, 48)}…` : text,
          subtitle: tr(`${text.length} симв.`, `${text.length} chars`),
        }
      )
    }, 0)
  })
}

export function openTextEditingMenu(
  event: ContextMenuTriggerEvent,
  field: HTMLInputElement | HTMLTextAreaElement
): void {
  const start = field.selectionStart ?? 0
  const end = field.selectionEnd ?? 0
  const selected = field.value.slice(start, end)
  const hasSelection = selected.length > 0
  const readOnly = field.readOnly || field.disabled

  const replaceSelection = (text: string) => {
    field.focus()
    field.setSelectionRange(start, end)
    let inserted = false
    try {
      inserted = text
        ? document.execCommand("insertText", false, text)
        : document.execCommand("delete")
    } catch {
      inserted = false
    }
    if (!inserted) {
      const next = field.value.slice(0, start) + text + field.value.slice(end)
      // Use the native setter so React's value tracker notices the change.
      const proto =
        field instanceof HTMLTextAreaElement
          ? HTMLTextAreaElement.prototype
          : HTMLInputElement.prototype
      const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set
      if (setter) setter.call(field, next)
      else field.value = next
      field.dispatchEvent(new Event("input", { bubbles: true }))
      field.setSelectionRange(start + text.length, start + text.length)
    }
  }

  openContextMenu(event, [
    {
      label: tr("Вырезать", "Cut"),
      hint: "⌘X",
      disabled: readOnly || !hasSelection,
      onSelect: () => {
        field.focus()
        field.setSelectionRange(start, end)
        void navigator.clipboard.writeText(selected).catch(() => {})
        replaceSelection("")
      },
    },
    {
      label: tr("Копировать", "Copy"),
      hint: "⌘C",
      disabled: !hasSelection,
      onSelect: () => void copyText(selected),
    },
    {
      label: tr("Вставить", "Paste"),
      hint: "⌘V",
      disabled: readOnly,
      onSelect: async () => {
        try {
          const text = await navigator.clipboard.readText()
          replaceSelection(text)
        } catch {
          toast.error(tr("Нет доступа к буферу обмена", "Clipboard access denied"))
        }
      },
    },
    {
      label: tr("Выделить всё", "Select all"),
      hint: "⌘A",
      separatorBefore: true,
      onSelect: () => {
        field.focus()
        field.select()
      },
    },
  ])
}
