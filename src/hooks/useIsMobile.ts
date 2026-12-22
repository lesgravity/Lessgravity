import { useEffect, useState } from "react"

/**
 * Reactive viewport breakpoint hook synchronized with Tailwind's `md:` (`768px`) breakpoint.
 * Used to switch desktop split-pane sidebars into full-quality slide-over drawers on phones.
 */
export function useIsMobile(breakpointPx = 768): boolean {
  const [isMobile, setIsMobile] = useState<boolean>(() => {
    if (typeof window === "undefined") return false
    return window.innerWidth < breakpointPx
  })

  useEffect(() => {
    if (typeof window === "undefined") return
    const mq = window.matchMedia(`(max-width: ${breakpointPx - 1}px)`)
    const update = () => setIsMobile(mq.matches)
    update()
    if (typeof mq.addEventListener === "function") {
      mq.addEventListener("change", update)
      return () => mq.removeEventListener("change", update)
    }
    mq.addListener(update)
    return () => mq.removeListener(update)
  }, [breakpointPx])

  return isMobile
}
