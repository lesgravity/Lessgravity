import { useEffect, useRef, useState } from "react"
import {
  CornerDownLeft,
  Laptop,
  Plus,
  RefreshCw,
  Server,
  Square,
  Terminal,
  Trash2,
} from "lucide-react"
import type { EngineApiClient } from "../../api"
import { toast } from "../../toast"
import type { SessionTerminalInfo } from "../../types"

interface TerminalPanelProps {
  client: EngineApiClient
  sessionId: string | null
  terminals: SessionTerminalInfo[]
  pcOnline: boolean
  onTerminalsChange: (list: SessionTerminalInfo[]) => void
}

export function TerminalPanel({
  client,
  sessionId,
  terminals,
  pcOnline,
  onTerminalsChange,
}: TerminalPanelProps) {
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [output, setOutput] = useState("")
  const [cmdInput, setCmdInput] = useState("")
  const [busy, setBusy] = useState(false)
  const [opening, setOpening] = useState(false)
  const outRef = useRef<HTMLPreElement | null>(null)

  const activeList = terminals.filter((t) => t.status !== "closed")
  const selected = activeList.find((t) => t.id === selectedId) || activeList[0] || null

  useEffect(() => {
    if (selected && selected.id !== selectedId) {
      setSelectedId(selected.id)
    } else if (!selected && selectedId) {
      setSelectedId(null)
      setOutput("")
    }
  }, [selected, selectedId])

  async function refreshOutput(tid: string) {
    if (!sessionId) return
    try {
      const res = await client.get<{ output: string }>(`/api/sessions/${sessionId}/terminals/${tid}/output?fromOffset=0`)
      setOutput(res.output || "")
      setTimeout(() => {
        if (outRef.current) outRef.current.scrollTop = outRef.current.scrollHeight
      }, 20)
    } catch {
      // ignore transient error
    }
  }

  useEffect(() => {
    if (!sessionId || !selected) return
    refreshOutput(selected.id)
    const timer = setInterval(() => {
      if (selected.status === "running") {
        refreshOutput(selected.id)
      }
    }, 2000)
    return () => clearInterval(timer)
  }, [sessionId, selected?.id, selected?.status, selected?.bufferLength])

  async function handleOpen(target: "sandbox" | "pc") {
    if (!sessionId) return
    setOpening(true)
    try {
      const res = await client.post<{ terminal: SessionTerminalInfo }>(
        `/api/sessions/${sessionId}/terminals`,
        { target, name: target === "pc" ? `pc-${activeList.length + 1}` : `sbx-${activeList.length + 1}` }
      )
      onTerminalsChange([...activeList, res.terminal])
      setSelectedId(res.terminal.id)
      setOutput("")
    } catch (err) {
      toast.error(err, "Не удалось открыть терминал")
    } finally {
      setOpening(false)
    }
  }

  async function handleRun() {
    if (!sessionId || !selected || !cmdInput.trim()) return
    const cmd = cmdInput.trim()
    setCmdInput("")
    setBusy(true)
    try {
      await client.post(`/api/sessions/${sessionId}/terminals/${selected.id}/exec`, {
        command: cmd,
        waitMs: 12_000,
      })
      await refreshOutput(selected.id)
      const listRes = await client.get<{ terminals: SessionTerminalInfo[] }>(
        `/api/sessions/${sessionId}/terminals`
      )
      onTerminalsChange(listRes.terminals || [])
    } catch (err) {
      toast.error(err, "Ошибка выполнения команды")
    } finally {
      setBusy(false)
    }
  }

  async function handleInterrupt() {
    if (!sessionId || !selected) return
    try {
      await client.post(`/api/sessions/${sessionId}/terminals/${selected.id}/write`, {
        interrupt: true,
      })
      await refreshOutput(selected.id)
    } catch (err) {
      toast.error(err, "Не удалось отправить Ctrl+C")
    }
  }

  async function handleClose(tid: string) {
    if (!sessionId) return
    try {
      await client.del(`/api/sessions/${sessionId}/terminals/${tid}`)
      onTerminalsChange(activeList.filter((t) => t.id !== tid))
    } catch (err) {
      toast.error(err, "Не удалось закрыть терминал")
    }
  }

  if (!sessionId) {
    return (
      <div className="flex-1 flex items-center justify-center p-4 text-center text-xs text-zinc-500">
        Выберите сессию для работы с терминалами.
      </div>
    )
  }

  const isElectron = Boolean(window.lessgravityDesktop)
  const showPcTerminalBtn = isElectron || pcOnline

  return (
    <div className="flex-1 flex flex-col min-h-0 overflow-hidden">
      {/* Toolbar: Open Sandbox or PC Terminal */}
      <div className="px-2 py-1.5 border-b border-white/[0.06] flex items-center gap-1.5">
        <button
          type="button"
          disabled={opening}
          onClick={() => handleOpen("sandbox")}
          className="flex-1 inline-flex items-center justify-center gap-1 px-2 py-1 rounded-md bg-violet-500/15 hover:bg-violet-500/25 border border-violet-500/30 text-[11px] font-medium text-violet-200 transition cursor-pointer disabled:opacity-50"
          title="Открыть изолированный терминал в песочнице сервера"
        >
          <Plus className="w-3 h-3" />
          <Server className="w-3 h-3" />
          <span>Песочница</span>
        </button>
        {showPcTerminalBtn && (
          <button
            type="button"
            disabled={opening || !pcOnline}
            onClick={() => handleOpen("pc")}
            className="flex-1 inline-flex items-center justify-center gap-1 px-2 py-1 rounded-md bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-500/30 text-[11px] font-medium text-cyan-200 transition cursor-pointer disabled:opacity-40"
            title={
              pcOnline
                ? "Открыть терминал на вашем ПК (через PC Bridge)"
                : "Подключите PC Bridge для локальных терминалов на ПК"
            }
          >
            <Plus className="w-3 h-3" />
            <Laptop className="w-3 h-3" />
            <span>ПК</span>
          </button>
        )}
      </div>

      {/* Terminal Tabs */}
      {activeList.length > 0 ? (
        <>
          <div className="px-2 py-1 border-b border-white/[0.05] flex items-center gap-1 overflow-x-auto">
            {activeList.map((t) => {
              const isActive = selected?.id === t.id
              return (
                <div
                  key={t.id}
                  onClick={() => setSelectedId(t.id)}
                  className={`group shrink-0 inline-flex items-center gap-1.5 pl-2 pr-1 py-1 rounded-md text-[11px] cursor-pointer border transition ${
                    isActive
                      ? "bg-white/[0.08] border-violet-500/40 text-white"
                      : "bg-white/[0.02] border-white/[0.06] text-zinc-400 hover:text-zinc-200"
                  }`}
                >
                  <span
                    className={`w-1.5 h-1.5 rounded-full ${
                      t.status === "running"
                        ? "bg-amber-400 animate-pulse"
                        : t.target === "pc"
                          ? "bg-cyan-400"
                          : "bg-emerald-400"
                    }`}
                  />
                  <span className="font-mono max-w-[90px] truncate">{t.name}</span>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation()
                      handleClose(t.id)
                    }}
                    className="p-0.5 rounded hover:bg-white/[0.1] text-zinc-500 hover:text-rose-300 cursor-pointer"
                    title="Закрыть терминал"
                  >
                    <Trash2 className="w-2.5 h-2.5" />
                  </button>
                </div>
              )
            })}
          </div>

          {selected && (
            <div className="flex-1 flex flex-col min-h-0">
              {/* CWD & Isolation Bar */}
              <div className="px-2.5 py-1 bg-[#090a10] border-b border-white/[0.05] flex items-center justify-between gap-2 text-[10px]">
                <span className="font-mono text-zinc-400 truncate" title={selected.cwd}>
                  {selected.cwd}
                </span>
                <div className="flex items-center gap-1 shrink-0">
                  <span className="px-1.5 py-0.5 rounded bg-white/[0.05] text-zinc-400 font-mono">
                    {selected.isolationMode === "bwrap"
                      ? "jail:bwrap"
                      : selected.isolationMode === "pc_bridge"
                        ? "PC"
                        : "jail"}
                  </span>
                  <button
                    type="button"
                    onClick={() => refreshOutput(selected.id)}
                    className="p-1 rounded hover:bg-white/[0.08] text-zinc-400 hover:text-white cursor-pointer"
                    title="Обновить вывод"
                  >
                    <RefreshCw className="w-3 h-3" />
                  </button>
                  {selected.status === "running" && (
                    <button
                      type="button"
                      onClick={handleInterrupt}
                      className="px-1.5 py-0.5 rounded bg-rose-500/20 text-rose-300 hover:bg-rose-500/30 inline-flex items-center gap-1 cursor-pointer"
                      title="Отправить Ctrl+C (SIGINT)"
                    >
                      <Square className="w-2.5 h-2.5" />
                      <span>^C</span>
                    </button>
                  )}
                </div>
              </div>

              {/* Compact Output Log */}
              <pre
                ref={outRef}
                className="flex-1 overflow-auto p-2.5 text-[11px] leading-relaxed font-mono text-zinc-200 bg-[#07080d] whitespace-pre-wrap break-words"
              >
                {output || (
                  <span className="text-zinc-600">
                    Терминал «{selected.name}» готов. Агент и пользователь могут запускать команды с сохранением cwd и окружения.
                  </span>
                )}
              </pre>

              {/* Command Input */}
              <form
                onSubmit={(e) => {
                  e.preventDefault()
                  handleRun()
                }}
                className="p-2 border-t border-white/[0.06] bg-[#090a10] flex items-center gap-1.5"
              >
                <span className="text-violet-400 font-mono text-xs select-none">$</span>
                <input
                  value={cmdInput}
                  onChange={(e) => setCmdInput(e.target.value)}
                  disabled={busy}
                  placeholder="Выполнить команду..."
                  className="flex-1 min-w-0 bg-transparent text-xs font-mono text-zinc-100 placeholder:text-zinc-600 focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={busy || !cmdInput.trim()}
                  className="p-1.5 rounded-md bg-violet-600/30 hover:bg-violet-600/50 text-violet-200 disabled:opacity-40 cursor-pointer"
                  title="Запустить команду"
                >
                  <CornerDownLeft className="w-3 h-3" />
                </button>
              </form>
            </div>
          )}
        </>
      ) : (
        <div className="flex-1 flex flex-col items-center justify-center p-5 text-center gap-2 text-zinc-500">
          <Terminal className="w-7 h-7 text-zinc-600" />
          <div className="text-xs font-medium text-zinc-300">Нет активных терминалов</div>
          <p className="text-[11px] text-zinc-500 leading-relaxed max-w-[240px]">
            {showPcTerminalBtn
              ? "Агент может открывать несколько постоянных терминалов в песочнице или на ПК, сохраняя состояние окружения и экономя токены."
              : "Агент может открывать несколько постоянных изолированных терминалов в песочнице, сохраняя состояние окружения и экономя токены."}
          </p>
        </div>
      )}
    </div>
  )
}
