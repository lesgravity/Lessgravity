import { defineConfig, type Plugin } from "vite"
import react from "@vitejs/plugin-react"
import tailwindcss from "@tailwindcss/vite"
import { resolve } from "node:path"

/**
 * Strips legacy `.woff` and `.ttf` `@font-face` fallbacks from KaTeX CSS, keeping `.woff2` only.
 * Saves ~800 KB (40 redundant font files) across both Electron `app.asar` and Docker Web UI.
 */
function stripLegacyKatexFonts(): Plugin {
  return {
    name: "strip-legacy-katex-fonts",
    generateBundle(_options, bundle) {
      for (const [fileName, asset] of Object.entries(bundle)) {
        if (/KaTeX_.*\.(?:woff|ttf)$/i.test(fileName)) {
          delete bundle[fileName]
          continue
        }
        if (asset.type === "asset" && fileName.endsWith(".css") && typeof asset.source === "string") {
          asset.source = asset.source.replace(
            /,?\s*url\([^)]*KaTeX_[^)]*\.(?:woff|ttf)\)\s*format\(["'](?:woff|truetype)["']\)/gi,
            ""
          )
        }
      }
    },
  }
}

export default defineConfig({
  base: "./",
  plugins: [stripLegacyKatexFonts(), react(), tailwindcss()],
  resolve: {
    dedupe: ["react", "react-dom", "katex"],
    alias: {
      "@": resolve(__dirname, "src"),
      katex: resolve(__dirname, "node_modules/katex"),
    },
  },
  build: {
    outDir: "dist",
    emptyOutDir: true,
    sourcemap: false,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (!id.includes("node_modules")) return undefined
          if (id.includes("/node_modules/katex/")) return "vendor-katex"
          if (id.includes("mermaid")) return undefined
          if (
            id.includes("/node_modules/react/") ||
            id.includes("/node_modules/react-dom/") ||
            id.includes("/node_modules/scheduler/")
          ) {
            return "vendor-react"
          }
          if (
            id.includes("react-markdown") ||
            id.includes("remark-") ||
            id.includes("rehype-") ||
            id.includes("lowlight") ||
            id.includes("highlight.js") ||
            id.includes("micromark") ||
            id.includes("mdast") ||
            id.includes("hast") ||
            id.includes("unified")
          ) {
            return "vendor-markdown"
          }
          if (id.includes("lucide-react")) return "vendor-icons"
          return undefined
        },
      },
    },
  },
  server: {
    host: "127.0.0.1",
    port: 5173,
    strictPort: true,
  },
})
