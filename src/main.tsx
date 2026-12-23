import { StrictMode } from "react"
import { createRoot } from "react-dom/client"
import { App } from "./App"
import { ContextMenuHost, installContextMenuFallback } from "./components/ContextMenu"
import { ErrorBoundary } from "./components/ErrorBoundary"
import { ToastViewport } from "./components/ToastViewport"
import { initAppLanguage } from "./i18n"
import { installRegalMotion } from "./motion"
import { initAppTheme } from "./theme"
import "./fonts"
import "./index.css"

initAppTheme()
initAppLanguage()
installContextMenuFallback()
installRegalMotion()

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
    <ToastViewport />
    <ContextMenuHost />
  </StrictMode>
)
