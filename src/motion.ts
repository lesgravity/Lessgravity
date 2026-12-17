/**
 * Architectural Kinetic Motion Engine — zero-React-overhead tactile physics.
 *
 * 1. Cursor-reactive metallic specular sheen (--lg-mx / --lg-my) on Traffic-Black
 *    cards, rows, buttons, and interactive surfaces (composited via CSS gradient,
 *    requiring zero overflow clipping and zero extra DOM inside buttons).
 * 2. Strict monochrome titanium precision pulse ring + brief metallic rim flash
 *    on every click across buttons, tabs, rows, switches, and menu items.
 */

const INTERACTIVE_SELECTOR =
  'button:not(:disabled), a[href], [role="button"]:not([aria-disabled="true"]), [role="menuitem"]:not(:disabled), select:not(:disabled), summary, .cursor-pointer'

const REACTIVE_SURFACE_SELECTOR =
  'button:not(:disabled), [role="button"]:not([aria-disabled="true"]), [role="menuitem"]:not(:disabled)'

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

  // Track cursor coordinates for metallic specular reflection (rAF-throttled)
  let pendingEvent: PointerEvent | null = null
  let rafId = 0
  let lastLit: HTMLElement | null = null

  const flushPointer = () => {
    rafId = 0
    const ev = pendingEvent
    pendingEvent = null
    if (!ev) return
    const target = ev.target instanceof Element ? ev.target : null
    const surface = target?.closest<HTMLElement>(REACTIVE_SURFACE_SELECTOR) ?? null

    if (lastLit && lastLit !== surface) {
      lastLit.removeAttribute("data-lg-lit")
    }
    if (surface) {
      const rect = surface.getBoundingClientRect()
      if (rect.width > 0 && rect.height > 0) {
        const mx = Math.round(ev.clientX - rect.left)
        const my = Math.round(ev.clientY - rect.top)
        surface.style.setProperty("--lg-mx", `${mx}px`)
        surface.style.setProperty("--lg-my", `${my}px`)
        surface.setAttribute("data-lg-lit", "1")
        lastLit = surface
      }
    } else {
      lastLit = null
    }
  }

  window.addEventListener(
    "pointermove",
    (ev: PointerEvent) => {
      pendingEvent = ev
      if (!rafId) rafId = window.requestAnimationFrame(flushPointer)
    },
    { passive: true }
  )

  window.addEventListener(
    "pointerleave",
    () => {
      if (lastLit) {
        lastLit.removeAttribute("data-lg-lit")
        lastLit = null
      }
    },
    { passive: true }
  )

  // Precision click impulse ring + tactile metallic rim flash
  const flashTimers = new WeakMap<HTMLElement, number>()

  window.addEventListener(
    "pointerdown",
    (ev: PointerEvent) => {
      if (ev.button !== 0) return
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

      // 2. Crisp tactile rim illumination flash on the clicked element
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
