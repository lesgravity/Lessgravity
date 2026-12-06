import { useEffect, useMemo, useState } from "react"
import {
  Braces,
  ChevronDown,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  File,
  FileCode2,
  FileImage,
  FileText,
  Filter,
  Folder,
  FolderOpen,
  Link2,
  PanelRightClose,
  RefreshCw,
  Save,
  Search,
  Settings,
  Terminal,
  Trash2,
  X,
} from "lucide-react"
import type { EngineApiClient } from "../../api"
import type { SessionTerminalInfo } from "../../types"
import { formatAttachmentSize, type SandboxFileItem } from "./workspace-utils"
import { CodeLines } from "./CodeView"
import { TerminalPanel } from "./TerminalPanel"
import { copyText, openContextMenu } from "../ContextMenu"

interface TreeNode {
  name: string
  path: string
  type: "dir" | "file"
  size: number
  tracked?: boolean
  pcPath?: string
  children: TreeNode[]
}

function buildFileTree(files: SandboxFileItem[]): TreeNode[] {
  const roots: TreeNode[] = []
  const dirByPath = new Map<string, TreeNode>()

  function ensureDir(parts: string[]): TreeNode {
    let parent: TreeNode | null = null
    let currentPath = ""
    for (const part of parts) {
      currentPath = currentPath ? `${currentPath}/${part}` : part
      let dir = dirByPath.get(currentPath)
      if (!dir) {
        dir = { name: part, path: currentPath, type: "dir", size: 0, children: [] }
        dirByPath.set(currentPath, dir)
        if (parent) parent.children.push(dir)
        else roots.push(dir)
      }
      parent = dir
    }
    return parent!
  }

  // Always ensure `temp` exists as a regular folder in the explorer
  ensureDir(["temp"])

  for (const item of files) {
    const clean = item.path.replace(/^\/+|\/+$/g, "")
    if (!clean) continue
    const parts = clean.split("/").filter(Boolean)
    if (parts.length === 0) continue

    if (item.type === "dir") {
      ensureDir(parts)
      continue
    }

    const fileName = parts[parts.length - 1]
    const parentParts = parts.slice(0, -1)
    const fileNode: TreeNode = {
      name: fileName,
      path: clean,
      type: "file",
      size: item.size || 0,
      tracked: item.tracked,
      pcPath: item.pcPath,
      children: [],
    }

    const targetList = parentParts.length === 0 ? roots : ensureDir(parentParts).children
    const idx = targetList.findIndex((c) => c.type === "file" && c.name === fileName)
    if (idx >= 0) targetList[idx] = fileNode
    else targetList.push(fileNode)
  }

  function sortNodes(nodes: TreeNode[]): TreeNode[] {
    return nodes
      .map((n) => ({
        ...n,
        children: n.type === "dir" ? sortNodes(n.children) : [],
      }))
      .sort((a, b) => {
        if (a.type !== b.type) return a.type === "dir" ? -1 : 1
        return a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" })
      })
  }

  return sortNodes(roots)
}

function collectAllDirPaths(nodes: TreeNode[], out: string[] = []): string[] {
  for (const n of nodes) {
    if (n.type === "dir") {
      out.push(n.path)
      collectAllDirPaths(n.children, out)
    }
  }
  return out
}

function filterTree(nodes: TreeNode[], query: string): TreeNode[] {
  const q = query.trim().toLowerCase()
  if (!q) return nodes
  const result: TreeNode[] = []
  for (const n of nodes) {
    if (n.type === "dir") {
      const filteredChildren = filterTree(n.children, q)
      if (n.name.toLowerCase().includes(q) || filteredChildren.length > 0) {
        result.push({ ...n, children: filteredChildren })
      }
    } else if (n.name.toLowerCase().includes(q) || n.path.toLowerCase().includes(q)) {
      result.push(n)
    }
  }
  return result
}

function FileIcon({ name }: { name: string }) {
  const lower = name.toLowerCase()
  if (lower === ".followg") return <Link2 className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
  if (lower === ".ignoreg") return <Filter className="w-3.5 h-3.5 text-amber-400 shrink-0" />
  if (/\.(png|jpe?g|gif|webp|svg|ico|bmp)$/i.test(lower)) {
    return <FileImage className="w-3.5 h-3.5 text-pink-400 shrink-0" />
  }
  if (/\.(json|jsonc|ya?ml|toml|lock)$/i.test(lower)) {
    return <Braces className="w-3.5 h-3.5 text-amber-300 shrink-0" />
  }
  if (/\.(ts|tsx|js|jsx|mjs|cjs|py|go|rs|java|kt|swift|c|cpp|h|cs|rb|php|sh|zsh|bash|sql|css|scss|html?)$/i.test(lower)) {
    return <FileCode2 className="w-3.5 h-3.5 text-sky-400 shrink-0" />
  }
  if (/\.(md|markdown|txt|log|csv)$/i.test(lower)) {
    return <FileText className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
  }
  if (/^(dockerfile|makefile|\..*rc|\..*ignore|\.env)/i.test(lower)) {
    return <Settings className="w-3.5 h-3.5 text-violet-300 shrink-0" />
  }
  return <File className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
}

interface SandboxInspectorProps {
  width: number
  client: EngineApiClient
  activeSessionId: string | null
  sandboxFiles: SandboxFileItem[]
  terminals: SessionTerminalInfo[]
  pcOnline: boolean
  previewFile: { path: string; content: string } | null
  editableDraft: string | null
  savingDraft: boolean
  syncingFollowg: boolean
  onClose: () => void
  onTerminalsChange: (list: SessionTerminalInfo[]) => void
  onOpenFile: (path: string) => void
  onDeleteFile: (path: string) => void
  onOpenOrCreateFollowg: () => void
  onOpenOrCreateIgnoreg: () => void
  onSyncFollowg: () => void
  onEditableDraftChange: (val: string) => void
  onSaveEditableDraft: () => void
  onClosePreview: () => void
}

export function SandboxInspector({
  width,
  client,
  activeSessionId,
  sandboxFiles,
  terminals,
  pcOnline,
  previewFile,
  editableDraft,
  savingDraft,
  syncingFollowg,
  onClose,
  onTerminalsChange,
  onOpenFile,
  onDeleteFile,
  onOpenOrCreateFollowg,
  onOpenOrCreateIgnoreg,
  onSyncFollowg,
  onEditableDraftChange,
  onSaveEditableDraft,
  onClosePreview,
}: SandboxInspectorProps) {
  const [activeTab, setActiveTab] = useState<"files" | "terminals">("files")
  const [search, setSearch] = useState("")
  const [expandedDirs, setExpandedDirs] = useState<Set<string>>(() => new Set())
  const activeTerminalCount = useMemo(
    () => terminals.filter((t) => t.status !== "closed").length,
    [terminals]
  )

  const fullTree = useMemo(() => buildFileTree(sandboxFiles), [sandboxFiles])
  const visibleTree = useMemo(() => filterTree(fullTree, search), [fullTree, search])
  const allDirPaths = useMemo(() => collectAllDirPaths(fullTree), [fullTree])

  const fileCount = useMemo(
    () => sandboxFiles.filter((f) => f.type === "file").length,
    [sandboxFiles]
  )
  const trackedCount = useMemo(
    () => sandboxFiles.filter((f) => f.type === "file" && f.tracked).length,
    [sandboxFiles]
  )
  const hasFollowg = useMemo(
    () => sandboxFiles.some((f) => f.path === "temp/.followg"),
    [sandboxFiles]
  )
  const hasIgnoreg = useMemo(
    () => sandboxFiles.some((f) => f.path === "temp/.ignoreg"),
    [sandboxFiles]
  )

  // Reset expanded folders cleanly when switching sessions
  useEffect(() => {
    setExpandedDirs(new Set())
    setSearch("")
  }, [activeSessionId])

  const isSearching = search.trim().length > 0
  const allExpanded = allDirPaths.length > 0 && allDirPaths.every((p) => expandedDirs.has(p))

  function toggleDir(dirPath: string) {
    setExpandedDirs((prev) => {
      const next = new Set(prev)
      if (next.has(dirPath)) next.delete(dirPath)
      else next.add(dirPath)
      return next
    })
  }

  function toggleExpandAll() {
    if (allExpanded) {
      setExpandedDirs(new Set())
    } else {
      setExpandedDirs(new Set(allDirPaths))
    }
  }

  function renderNodes(nodes: TreeNode[], depth: number) {
    return nodes.map((node) => {
      const indentPx = 8 + depth * 14
      if (node.type === "dir") {
        const isOpen = isSearching || expandedDirs.has(node.path)
        const isTemp = node.path === "temp"
        return (
          <div key={node.path}>
            <div
              style={{ paddingLeft: indentPx }}
              onContextMenu={(event) =>
                openContextMenu(
                  event,
                  [
                    {
                      label: isOpen ? "Свернуть папку" : "Развернуть папку",
                      onSelect: () => toggleDir(node.path),
                    },
                    {
                      label: "Копировать путь",
                      icon: <Link2 className="w-3.5 h-3.5" />,
                      onSelect: () => copyText(node.path, "Путь скопирован"),
                    },
                    {
                      label: "Удалить папку со всем содержимым",
                      separatorBefore: true,
                      danger: true,
                      disabled: isTemp,
                      onSelect: () => {
                        if (window.confirm(`Удалить папку «${node.path}» со всем содержимым?`)) {
                          onDeleteFile(node.path)
                        }
                      },
                    },
                  ],
                  { title: node.name, subtitle: node.path }
                )
              }
              className="w-full group flex items-center gap-1.5 pr-2 py-1 rounded-md hover:bg-white/[0.06] transition"
              title={node.path}
            >
              <button
                type="button"
                onClick={() => toggleDir(node.path)}
                className="flex items-center gap-1.5 min-w-0 flex-1 text-left cursor-pointer"
              >
                {isOpen ? (
                  <ChevronDown className="w-3.5 h-3.5 text-zinc-500 shrink-0" />
                ) : (
                  <ChevronRight className="w-3.5 h-3.5 text-zinc-500 shrink-0" />
                )}
                {isOpen ? (
                  <FolderOpen
                    className={`w-3.5 h-3.5 shrink-0 ${isTemp ? "text-violet-400" : "text-amber-400/85"}`}
                  />
                ) : (
                  <Folder
                    className={`w-3.5 h-3.5 shrink-0 ${isTemp ? "text-violet-400" : "text-amber-400/85"}`}
                  />
                )}
                <span className="text-[12px] text-zinc-200 truncate flex-1 font-medium">
                  {node.name}
                </span>
              </button>
              {node.children.length > 0 && (
                <span className="text-[10px] text-zinc-600 group-hover:text-zinc-400 tabular-nums shrink-0">
                  {node.children.length}
                </span>
              )}
              {!isTemp && (
                <button
                  type="button"
                  onClick={() => {
                    const ok = window.confirm(
                      `Удалить папку «${node.path}» со всем содержимым?${
                        node.children.some((c) => c.type === "file" && c.tracked)
                          ? "\nОтслеживаемые файлы будут удалены и с ПК."
                          : ""
                      }`
                    )
                    if (ok) onDeleteFile(node.path)
                  }}
                  className="hidden group-hover:inline-flex p-0.5 rounded text-zinc-500 hover:text-rose-400 hover:bg-white/[0.06] transition cursor-pointer shrink-0"
                  title="Удалить папку со всем содержимым"
                >
                  <Trash2 className="w-3 h-3" />
                </button>
              )}
            </div>
            {isOpen && (
              <div className="relative">
                {/* Subtle vertical tree indent guide */}
                <div
                  style={{ left: indentPx + 6 }}
                  className="pointer-events-none absolute top-0 bottom-0 w-px bg-white/[0.06]"
                />
                {node.children.length === 0 ? (
                  <div
                    style={{ paddingLeft: indentPx + 22 }}
                    className="py-1 text-[11px] italic text-zinc-600"
                  >
                    Пусто
                  </div>
                ) : (
                  renderNodes(node.children, depth + 1)
                )}
              </div>
            )}
          </div>
        )
      }

      const isSelected = previewFile?.path === node.path
      const isFollowg = node.path === "temp/.followg"
      const isIgnoreg = node.path === "temp/.ignoreg"
      return (
        <div
          key={node.path}
          style={{ paddingLeft: indentPx + 16 }}
          onContextMenu={(event) =>
            openContextMenu(
              event,
              [
                {
                  label: "Открыть",
                  onSelect: () => onOpenFile(node.path),
                },
                {
                  label: "Копировать путь",
                  icon: <Link2 className="w-3.5 h-3.5" />,
                  onSelect: () => copyText(node.path, "Путь скопирован"),
                },
                {
                  label: "Копировать имя",
                  onSelect: () => copyText(node.name, "Имя скопировано"),
                },
                ...(node.pcPath
                  ? [
                      {
                        label: "Копировать путь на ПК",
                        onSelect: () => copyText(node.pcPath!, "Путь на ПК скопирован"),
                      },
                    ]
                  : []),
                {
                  label: node.tracked ? "Удалить отовсюду (и с ПК)" : "Удалить файл",
                  separatorBefore: true,
                  danger: true,
                  onSelect: () => onDeleteFile(node.path),
                },
              ],
              { title: node.name, subtitle: `${node.path}${node.tracked ? " · ↔ ПК" : ""}` }
            )
          }
          className={`group flex items-center gap-1.5 pr-2 py-1 rounded-md transition ${
            isSelected
              ? "bg-violet-500/20 text-white"
              : "hover:bg-white/[0.05] text-zinc-300"
          }`}
        >
          <button
            type="button"
            onClick={() => onOpenFile(node.path)}
            className="flex items-center gap-1.5 min-w-0 flex-1 text-left cursor-pointer"
            title={node.pcPath ? `${node.path} ↔ ${node.pcPath}` : node.path}
          >
            <FileIcon name={node.name} />
            <span
              className={`text-[12px] truncate ${
                isFollowg
                  ? "text-cyan-300 font-medium"
                  : isIgnoreg
                    ? "text-amber-300 font-medium"
                    : isSelected
                      ? "text-white font-medium"
                      : "text-zinc-300"
              }`}
            >
              {node.name}
            </span>
          </button>

          {node.tracked && (
            <span
              className="text-cyan-400/90 shrink-0"
              title={`Синхронизируется с ПК: ${node.pcPath || node.path}`}
            >
              <Link2 className="w-3 h-3" />
            </span>
          )}

          <span className="text-[10px] font-mono text-zinc-500 tabular-nums shrink-0 group-hover:hidden">
            {formatAttachmentSize(node.size)}
          </span>

          <button
            type="button"
            onClick={() => onDeleteFile(node.path)}
            className="hidden group-hover:inline-flex p-0.5 rounded text-zinc-500 hover:text-rose-400 hover:bg-white/[0.06] transition cursor-pointer shrink-0"
            title={
              node.tracked
                ? "Удалить отовсюду (из песочницы и с ПК)"
                : "Удалить файл"
            }
          >
            <Trash2 className="w-3 h-3" />
          </button>
        </div>
      )
    })
  }

  return (
    <div
      style={{ width }}
      className="shrink-0 border-l border-white/[0.07] bg-[#0c0d14] flex flex-col min-w-0"
    >
      {/* Header with Files / Terminals switcher */}
      <div className="px-2 py-2 border-b border-white/[0.06] flex items-center justify-between gap-1.5 min-w-0">
        <div className="flex-1 min-w-0 flex items-center gap-0.5 p-0.5 rounded-lg bg-[#090a10] border border-white/[0.06] overflow-hidden">
          <button
            type="button"
            onClick={() => setActiveTab("files")}
            title={`Файлы (${fileCount})`}
            className={`flex-1 min-w-0 inline-flex items-center justify-center gap-1 px-1.5 py-1 rounded-md text-[11px] font-medium transition cursor-pointer overflow-hidden ${
              activeTab === "files"
                ? "bg-violet-600/25 text-white border border-violet-500/35"
                : "text-zinc-400 hover:text-zinc-200 border border-transparent"
            }`}
          >
            <FileCode2 className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
            <span className="truncate">Файлы ({fileCount})</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab("terminals")}
            title={activeTerminalCount > 0 ? `Терминалы (${activeTerminalCount})` : "Терминалы"}
            className={`flex-1 min-w-0 inline-flex items-center justify-center gap-1 px-1.5 py-1 rounded-md text-[11px] font-medium transition cursor-pointer overflow-hidden ${
              activeTab === "terminals"
                ? "bg-violet-600/25 text-white border border-violet-500/35"
                : "text-zinc-400 hover:text-zinc-200 border border-transparent"
            }`}
          >
            <Terminal className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
            <span className="truncate">Терминалы</span>
            {activeTerminalCount > 0 && (
              <span className="px-1 py-0.2 rounded bg-emerald-500/20 text-emerald-300 text-[9px] font-mono tabular-nums shrink-0">
                {activeTerminalCount}
              </span>
            )}
          </button>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="p-1.5 rounded-lg text-zinc-500 hover:text-zinc-200 hover:bg-white/[0.06] transition cursor-pointer shrink-0"
          title="Скрыть панель песочницы"
        >
          <PanelRightClose className="w-3.5 h-3.5" />
        </button>
      </div>

      {activeTab === "terminals" ? (
        <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
          <TerminalPanel
            client={client}
            sessionId={activeSessionId}
            terminals={terminals}
            pcOnline={pcOnline}
            onTerminalsChange={onTerminalsChange}
          />
        </div>
      ) : (
      <div className="flex-1 flex flex-col overflow-hidden">
          {/* Compact Explorer Toolbar: Filter + Expand/Collapse + .followg + Sync */}
          <div className="px-2 py-1.5 border-b border-white/[0.05] flex items-center gap-1">
            <div className="relative flex-1 min-w-0">
              <Search className="w-3 h-3 text-zinc-500 absolute left-2 top-1/2 -translate-y-1/2" />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Поиск файлов..."
                className="w-full rounded-md bg-[#090a10] border border-white/[0.07] pl-6 pr-5 py-1 text-[11px] text-zinc-200 placeholder:text-zinc-500 focus:outline-none focus:border-violet-500/50"
              />
              {search && (
                <button
                  type="button"
                  onClick={() => setSearch("")}
                  className="absolute right-1.5 top-1/2 -translate-y-1/2 text-zinc-500 hover:text-zinc-200 cursor-pointer"
                >
                  <X className="w-3 h-3" />
                </button>
              )}
            </div>
            <button
              type="button"
              onClick={toggleExpandAll}
              className="p-1.5 rounded-md text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.06] transition cursor-pointer shrink-0"
              title={allExpanded ? "Свернуть все папки" : "Развернуть все папки"}
            >
              {allExpanded ? (
                <ChevronsDownUp className="w-3.5 h-3.5" />
              ) : (
                <ChevronsUpDown className="w-3.5 h-3.5" />
              )}
            </button>
            {(Boolean(window.lessgravityDesktop) || pcOnline || hasFollowg) && (
              <button
                type="button"
                onClick={onOpenOrCreateFollowg}
                className="p-1.5 rounded-md text-zinc-400 hover:text-cyan-300 hover:bg-white/[0.06] transition cursor-pointer shrink-0"
                title={hasFollowg ? "Открыть temp/.followg (файлы синхронизации)" : "Создать temp/.followg"}
              >
                <Link2 className="w-3.5 h-3.5" />
              </button>
            )}
            <button
              type="button"
              onClick={onOpenOrCreateIgnoreg}
              className="p-1.5 rounded-md text-zinc-400 hover:text-amber-300 hover:bg-white/[0.06] transition cursor-pointer shrink-0"
              title={hasIgnoreg ? "Открыть temp/.ignoreg (правила исключений)" : "Создать temp/.ignoreg"}
            >
              <Filter className="w-3.5 h-3.5" />
            </button>
            {(Boolean(window.lessgravityDesktop) || pcOnline || hasFollowg) && (
              <button
                type="button"
                disabled={syncingFollowg || !activeSessionId}
                onClick={onSyncFollowg}
                className="p-1.5 rounded-md text-cyan-300 hover:bg-white/[0.06] disabled:opacity-40 transition cursor-pointer shrink-0"
                title={
                  trackedCount > 0
                    ? `Синхронизировать с ПК (${trackedCount} файл.)`
                    : "Синхронизировать файлы из temp/.followg с ПК"
                }
              >
                <RefreshCw className={`w-3.5 h-3.5 ${syncingFollowg ? "animate-spin" : ""}`} />
              </button>
            )}
          </div>

          {/* Nested File Tree */}
          <div className="flex-1 overflow-y-auto px-1.5 py-1.5 select-none">
            {visibleTree.length === 0 ? (
              <div className="p-5 text-center text-xs text-zinc-500">
                {isSearching ? "Файлы не найдены" : "Файлы песочницы появятся здесь."}
              </div>
            ) : (
              renderNodes(visibleTree, 0)
            )}
          </div>

          {/* File Preview / .followg & .ignoreg Inline Editor */}
          {previewFile && (
            <div className="h-1/2 min-h-[120px] border-t border-white/[0.08] bg-[#08090e] flex flex-col">
              <div className="px-3 py-1.5 border-b border-white/[0.06] flex items-center justify-between gap-2 text-[11px] font-mono text-violet-300">
                <span className="truncate" title={previewFile.path}>
                  {previewFile.path}
                </span>
                <div className="flex items-center gap-1.5 shrink-0">
                  {(previewFile.path === "temp/.followg" || previewFile.path === "temp/.ignoreg") &&
                    editableDraft !== null && (
                      <button
                        type="button"
                        disabled={savingDraft}
                        onClick={onSaveEditableDraft}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-violet-600 hover:bg-violet-500 disabled:opacity-45 text-[10px] font-sans font-semibold text-white cursor-pointer"
                      >
                        <Save className="w-3 h-3" />
                        {savingDraft
                          ? "Сохранение..."
                          : previewFile.path === "temp/.followg"
                            ? "Сохранить и синхр."
                            : "Сохранить"}
                      </button>
                    )}
                  <button
                    type="button"
                    onClick={onClosePreview}
                    className="text-zinc-500 hover:text-white cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
              {(previewFile.path === "temp/.followg" || previewFile.path === "temp/.ignoreg") &&
              editableDraft !== null ? (
                <textarea
                  value={editableDraft}
                  onChange={(e) => onEditableDraftChange(e.target.value)}
                  className={`flex-1 w-full resize-none bg-transparent p-3 text-[11px] font-mono focus:outline-none ${
                    previewFile.path === "temp/.ignoreg" ? "text-amber-200" : "text-cyan-200"
                  }`}
                  placeholder={
                    previewFile.path === "temp/.ignoreg"
                      ? "Шаблоны игнорируемых папок и файлов (node_modules/, *.log, dist/)..."
                      : "Один путь к файлу на строку..."
                  }
                />
              ) : (
                <div className="flex-1 min-h-0 overflow-hidden">
                  <CodeLines
                    code={previewFile.content}
                    path={previewFile.path}
                    fill
                    emptyLabel="Файл пуст"
                  />
                </div>
              )}
            </div>
          )}
      </div>
      )}
    </div>
  )
}
