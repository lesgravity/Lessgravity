import { StrictMode } from "react"
import { createRoot } from "react-dom/client"
import { App } from "./App"
import { ContextMenuHost, installContextMenuFallback } from "./components/ContextMenu"
import { ToastViewport } from "./components/ToastViewport"
import { initAppLanguage } from "./i18n"
import { initAppTheme } from "./theme"
import "./index.css"

initAppTheme()
initAppLanguage()
installContextMenuFallback()

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
    <ToastViewport />
    <ContextMenuHost />
  </StrictMode>
)
