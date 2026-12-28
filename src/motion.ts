/**
 * Architectural Kinetic Motion Engine — zero-React-overhead tactile physics.
 *
 * 1. Dual-slot cursor-reactive metallic specular sheen:
 *    - Control slot (`--lg-mx` / `--lg-my`, `data-lg-lit="1"`) tracks buttons & interactive pills
 *    - Card slot (`--lg-cmx` / `--lg-cmy`, `data-lg-card-lit="1"`) tracks cards, chat bubbles, composer & sidebar rows
 *    Tracking two slots independently prevents inner-button ↔ outer-card pointer thrashing/flicker,
 *    and Settings / modal backgrounds are explicitly excluded so `.lg-modal-panel` never flickers.
 * 2. Strict monochrome titanium precision pulse ring + brief metallic rim flash
 *    on every click across buttons, tabs, rows, switches, and menu items.
 */

const INTERACTIVE_SELECTOR =
  'button:not(:disabled), a[href], [role="button"]:not([aria-disabled="true"]), [role="menuitem"]:not(:disabled), select:not(:disabled), summary, .cursor-pointer'

const REACTIVE_CONTROL_SELECTOR =
  'button:not(:disabled):not(.lg-toggle-track):not(.lg-sticky-timeline-bar):not(.lg-plain-hit):not(.lg-spotlight-card):not([data-lg-no-spotlight="1"]), a[href]:not([data-lg-no-spotlight="1"]), [role="button"]:not([aria-disabled="true"]):not(.lg-spotlight-card):not([data-lg-no-spotlight="1"]), [role="menuitem"]:not(:disabled):not([data-lg-no-spotlight="1"])'

const REACTIVE_CARD_SELECTOR = [
  '.grid > div.rounded-2xl.border:not([data-lg-no-spotlight="1"])',
  '.lg-spotlight-card:not([data-lg-no-spotlight="1"])',
  '.lg-chat-bubble:not([data-lg-no-spotlight="1"])',
  '.lg-composer-shell:not([data-lg-no-spotlight="1"])',
  '.lg-panel-left div.rounded-xl.cursor-pointer.border:not([data-lg-no-spotlight="1"])',
  '.lg-panel-left .group.rounded-xl.cursor-pointer:not([data-lg-no-spotlight="1"])',
].join(", ")

let installed = false

export function installRegalMotion(): void {
  if (installed || typeof window === "undefined" || typeof document === "undefined") return
  installed = true

  let stage: HTMLDivElement | null = null
  const getStage = (): HTMLDivElement => {
    if (stage && stage.isConnected) return stage
    stage = document.createElement("div")
    stage.id = "lg-motion-stage"
    stage.setAttribute("aria-hidden", "true")
    document.body.appendChild(stage)
    return stage
  }

  // Track cursor coordinates for dual-slot metallic specular reflection (rAF-throttled)
  let pendingEvent: PointerEvent | null = null
  let rafId = 0
  let lastControl: HTMLElement | null = null
  let lastCard: HTMLElement | null = null
  let lastClientX = -9999
  let lastClientY = -9999
  let lastFlushAt = 0

  const clearLit = () => {
    if (lastControl) {
      lastControl.removeAttribute("data-lg-lit")
      lastControl = null
    }
    if (lastCard) {
      lastCard.removeAttribute("data-lg-card-lit")
      lastCard = null
    }
  }

  const updateSlot = (
    el: HTMLElement | null,
    prev: HTMLElement | null,
    attr: string,
    xVar: string,
    yVar: string,
    clientX: number,
    clientY: number
  ): HTMLElement | null => {
    if (prev && prev !== el) {
      prev.removeAttribute(attr)
    }
    if (!el) return null
    const rect = el.getBoundingClientRect()
    if (rect.width <= 0 || rect.height <= 0) {
      el.removeAttribute(attr)
      return null
    }
    const mx = Math.round(clientX - rect.left)
    const my = Math.round(clientY - rect.top)
    el.style.setProperty(xVar, `${mx}px`)
    el.style.setProperty(yVar, `${my}px`)
    if (el.getAttribute(attr) !== "1") {
      el.setAttribute(attr, "1")
    }
    return el
  }

  const flushPointer = () => {
    rafId = 0
    const ev = pendingEvent
    pendingEvent = null
    if (!ev) return

    const now = performance.now()
    if (now - lastFlushAt < 32) {
      return
    }
    if (Math.abs(ev.clientX - lastClientX) < 6 && Math.abs(ev.clientY - lastClientY) < 6) {
      return
    }
    lastFlushAt = now
    lastClientX = ev.clientX
    lastClientY = ev.clientY

    if (
      document.documentElement.classList.contains("lg-no-spotlight") ||
      document.body.classList.contains("lg-resizing")
    ) {
      clearLit()
      return
    }

    const target = ev.target instanceof Element ? ev.target : null
    if (!target || target.closest('[data-lg-no-spotlight="1"], .lg-modal-backdrop')) {
      clearLit()
      return
    }

    const rawControl = target.closest<HTMLElement>(REACTIVE_CONTROL_SELECTOR)
    const insideModal = Boolean(target.closest(".lg-modal-panel"))
    const control =
      rawControl && !rawControl.classList.contains("lg-modal-panel") ? rawControl : null

    const rawCard = insideModal ? null : target.closest<HTMLElement>(REACTIVE_CARD_SELECTOR)
    const card = rawCard && rawCard !== control ? rawCard : null

    lastControl = updateSlot(
      control,
      lastControl,
      "data-lg-lit",
      "--lg-mx",
      "--lg-my",
      ev.clientX,
      ev.clientY
    )
    lastCard = updateSlot(
      card,
      lastCard,
      "data-lg-card-lit",
      "--lg-cmx",
      "--lg-cmy",
      ev.clientX,
      ev.clientY
    )
  }

  window.addEventListener(
    "pointermove",
    (ev: PointerEvent) => {
      pendingEvent = ev
      if (!rafId) rafId = window.requestAnimationFrame(flushPointer)
    },
    { passive: true }
  )

  window.addEventListener("pointerleave", clearLit, { passive: true })

  // Precision click impulse ring + tactile metallic rim flash
  const flashTimers = new WeakMap<HTMLElement, number>()

  window.addEventListener(
    "pointerdown",
    (ev: PointerEvent) => {
      if (ev.button !== 0) return
      if (document.documentElement.classList.contains("lg-reduce-motion")) return
      const target = ev.target instanceof Element ? ev.target : null
      const interactive = target?.closest<HTMLElement>(INTERACTIVE_SELECTOR)
      if (!interactive) return

      // 1. Spawn precision monochrome titanium shock-ring at exact pointer coordinates
      const host = getStage()
      const pulse = document.createElement("span")
      pulse.className = "lg-click-impulse"
      pulse.style.left = `${ev.clientX}px`
      pulse.style.top = `${ev.clientY}px`
      host.appendChild(pulse)
      window.setTimeout(() => {
        pulse.remove()
      }, 480)

      // 2. Crisp tactile rim illumination flash on the clicked element (skip sticky header bars)
      if (interactive.classList.contains("lg-sticky-timeline-bar")) return
      const prevTimer = flashTimers.get(interactive)
      if (prevTimer) window.clearTimeout(prevTimer)
      interactive.classList.remove("lg-tactile-flash")
      window.requestAnimationFrame(() => {
        interactive.classList.add("lg-tactile-flash")
        const t = window.setTimeout(() => {
          interactive.classList.remove("lg-tactile-flash")
          flashTimers.delete(interactive)
        }, 380)
        flashTimers.set(interactive, t)
      })
    },
    { passive: true, capture: true }
  )
}
