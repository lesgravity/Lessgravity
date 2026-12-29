import { useEffect, useState } from "react"
import { Copy, Download, ExternalLink, FileAudio, FileText, FileVideo, Image as ImageIcon, Loader2 } from "lucide-react"
import { useI18n } from "../../i18n"
import { copyImageFromSrc, downloadFromSrc, openContextMenu } from "../ContextMenu"
import type { StepMediaPreview } from "./timeline-types"

function formatMediaTypeLabel(mimeType: string): string {
  const normalized = (mimeType || "").toLowerCase().trim()
  if (normalized === "application/pdf") return "PDF"
  if (normalized === "image/jpeg" || normalized === "image/jpg") return "JPEG"
  if (normalized === "image/svg+xml") return "SVG"
  if (normalized === "audio/mpeg") return "MP3"
  if (normalized === "audio/mp4" || normalized === "audio/x-m4a") return "M4A"
  if (normalized === "video/quicktime") return "MOV"
  const sub = normalized.split("/")[1]
  if (sub) return sub.replace(/^x-/, "").split("+")[0].toUpperCase()
  return "MEDIA"
}

function formatMediaDuration(seconds: number | null): string | null {
  if (seconds === null || !Number.isFinite(seconds) || seconds <= 0) return null
  const rounded = Math.round(seconds)
  const hours = Math.floor(rounded / 3600)
  const minutes = Math.floor((rounded % 3600) / 60)
  const secs = rounded % 60
  if (hours > 0) {
    return `${hours}:${String(minutes).padStart(2, "0")}:${String(secs).padStart(2, "0")}`
  }
  return `${minutes}:${String(secs).padStart(2, "0")}`
}

export function ToolMediaPreviewCard({
  media,
  compact = false,
  onOpenFile,
  onOpenLightbox,
}: {
  media: StepMediaPreview
  compact?: boolean
  onOpenFile?: (path: string, isPc?: boolean) => void
  onOpenLightbox?: (img: { src: string; name: string }) => void
}) {
  const { L } = useI18n()
  const [resolvedSrc, setResolvedSrc] = useState<string | null>(media.dataUrl || null)
  const [resolvedMime, setResolvedMime] = useState<string>(media.mimeType)
  const [loadingDisk, setLoadingDisk] = useState(false)
  const [diskFailed, setDiskFailed] = useState(false)
  const [dimensions, setDimensions] = useState<{ width: number; height: number } | null>(null)
  const [durationSec, setDurationSec] = useState<number | null>(null)

  useEffect(() => {
    setDimensions(null)
    setDurationSec(null)
    if (media.dataUrl) {
      setResolvedSrc(media.dataUrl)
      setResolvedMime(media.mimeType)
      setDiskFailed(false)
      return
    }
    if (!media.path || !media.isPc || !window.lessgravityDesktop?.readLocalFile) return
    let cancelled = false
    setLoadingDisk(true)
    window.lessgravityDesktop
      .readLocalFile({ rawPath: media.path })
      .then((res) => {
        if (cancelled) return
        if (res.ok && res.base64) {
          const mime = res.mimeType || media.mimeType || "application/octet-stream"
          setResolvedMime(mime)
          setResolvedSrc(`data:${mime};base64,${res.base64}`)
          setDiskFailed(false)
        } else {
          setDiskFailed(true)
        }
      })
      .catch(() => {
        if (!cancelled) setDiskFailed(true)
      })
      .finally(() => {
        if (!cancelled) setLoadingDisk(false)
      })
    return () => {
      cancelled = true
    }
  }, [media.dataUrl, media.path, media.isPc, media.mimeType])

  const fileName = media.path ? media.path.split(/[\\/]/).filter(Boolean).pop() || media.path : "media"
  const isImage = resolvedMime.startsWith("image/")
  const isVideo = resolvedMime.startsWith("video/")
  const isAudio = resolvedMime.startsWith("audio/")
  const isPdf = resolvedMime === "application/pdf"

  const formatSize = (bytes?: number): string | null => {
    if (typeof bytes !== "number" || !Number.isFinite(bytes) || bytes <= 0) return null
    if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} ${L("МБ", "MB")}`
    if (bytes >= 1024) return `${Math.round(bytes / 1024)} ${L("КБ", "KB")}`
    return `${bytes} ${L("Б", "B")}`
  }

  const typeLabel = formatMediaTypeLabel(resolvedMime)
  const sizeLabel = formatSize(media.size)
  const dimLabel = dimensions ? `${dimensions.width}×${dimensions.height}` : null
  const durLabel = formatMediaDuration(durationSec)
  const metaParts = [typeLabel, dimLabel, durLabel, sizeLabel].filter(Boolean) as string[]

  const renderTypeIcon = (className: string) => {
    if (isVideo) return <FileVideo className={className} />
    if (isAudio) return <FileAudio className={className} />
    if (isPdf) return <FileText className={className} />
    return <ImageIcon className={className} />
  }

  if (compact) {
    if (!isImage && !isVideo && !isAudio && !isPdf) return null
    return (
      <div className="border-t border-white/[0.05] bg-[#07080f]/80 px-2.5 py-2 flex items-center gap-2.5 min-w-0">
        {isImage && resolvedSrc ? (
          <button
            type="button"
            onClick={(event) => {
              event.stopPropagation()
              if (onOpenLightbox) {
                onOpenLightbox({ src: resolvedSrc, name: fileName })
              } else if (media.path && onOpenFile) {
                onOpenFile(media.path, media.isPc)
              }
            }}
            onContextMenu={(event) =>
              openContextMenu(
                event,
                [
                  {
                    label: L("Копировать изображение", "Copy image"),
                    icon: <Copy className="w-3.5 h-3.5" />,
                    onSelect: () => copyImageFromSrc(resolvedSrc),
                  },
                  {
                    label: L("Скачать", "Download"),
                    icon: <Download className="w-3.5 h-3.5" />,
                    onSelect: () => downloadFromSrc(resolvedSrc, fileName),
                  },
                ],
                { title: fileName }
              )
            }
            className="group/thumb relative rounded-lg overflow-hidden border border-white/[0.1] bg-black/40 hover:border-white/[0.25] transition cursor-zoom-in shrink-0"
            title={fileName}
          >
            <img
              src={resolvedSrc}
              alt={fileName}
              onLoad={(event) => {
                const img = event.currentTarget
                if (img.naturalWidth > 0 && img.naturalHeight > 0) {
                  setDimensions({ width: img.naturalWidth, height: img.naturalHeight })
                }
              }}
              className="h-16 max-w-[144px] object-contain block"
            />
          </button>
        ) : (
          <div className="w-9 h-9 rounded-lg border border-white/[0.08] bg-white/[0.04] flex items-center justify-center shrink-0 text-zinc-400">
            {renderTypeIcon("w-4 h-4")}
          </div>
        )}

        <div className="min-w-0 flex-1 space-y-0.5">
          <div className="flex items-center gap-1.5 min-w-0">
            {media.path && onOpenFile ? (
              <button
                type="button"
                onClick={(event) => {
                  event.stopPropagation()
                  onOpenFile(media.path!, media.isPc)
                }}
                className="text-[11.5px] font-mono text-zinc-200 hover:text-white truncate transition cursor-pointer text-left"
                title={media.path}
              >
                {fileName}
              </button>
            ) : (
              <span className="text-[11.5px] font-mono text-zinc-200 truncate" title={media.path || fileName}>
                {fileName}
              </span>
            )}
          </div>
          {metaParts.length > 0 && (
            <div className="flex items-center gap-1.5 text-[10px] font-mono text-zinc-500 tabular-nums flex-wrap">
              <span>{metaParts.join(" · ")}</span>
              {media.isPc && (
                <span className="px-1 py-0.2 rounded bg-white/[0.05] border border-white/[0.07] text-[9.5px] text-zinc-400">
                  PC
                </span>
              )}
            </div>
          )}
        </div>
      </div>
    )
  }

  return (
    <div className="rounded-lg border border-white/[0.08] bg-[#06070d] overflow-hidden font-sans">
      <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 border-b border-white/[0.06] bg-white/[0.02] text-[11px]">
        <div className="flex items-center gap-1.5 min-w-0">
          {renderTypeIcon("w-3.5 h-3.5 text-zinc-400 shrink-0")}
          <span className="font-mono text-zinc-200 truncate" title={media.path || fileName}>
            {fileName}
          </span>
          {metaParts.length > 0 && (
            <span className="text-[10px] font-mono text-zinc-500 tabular-nums shrink-0">
              · {metaParts.join(" · ")}
            </span>
          )}
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          {media.path && onOpenFile && (
            <button
              type="button"
              onClick={() => onOpenFile(media.path!, media.isPc)}
              className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-white/[0.05] hover:bg-white/[0.1] text-[10px] text-zinc-300 transition cursor-pointer"
              title={media.path}
            >
              <ExternalLink className="w-3 h-3" />
              {L("Открыть", "Open")}
            </button>
          )}
          {resolvedSrc && (
            <button
              type="button"
              onClick={() => downloadFromSrc(resolvedSrc, fileName)}
              className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-white/[0.05] hover:bg-white/[0.1] text-[10px] text-zinc-300 transition cursor-pointer"
              title={L("Скачать", "Download")}
            >
              <Download className="w-3 h-3" />
            </button>
          )}
        </div>
      </div>

      <div className="p-2.5">
        {loadingDisk && !resolvedSrc && (
          <div className="flex items-center gap-2 text-xs text-zinc-400 py-2">
            <Loader2 className="w-3.5 h-3.5 animate-spin text-zinc-400" />
          </div>
        )}

        {isImage && resolvedSrc && (
          <div className="flex flex-col items-start gap-1.5">
            <button
              type="button"
              onClick={() => {
                if (onOpenLightbox) {
                  onOpenLightbox({ src: resolvedSrc, name: fileName })
                } else if (media.path && onOpenFile) {
                  onOpenFile(media.path, media.isPc)
                }
              }}
              onContextMenu={(event) =>
                openContextMenu(
                  event,
                  [
                    {
                      label: L("Копировать изображение", "Copy image"),
                      icon: <Copy className="w-3.5 h-3.5" />,
                      onSelect: () => copyImageFromSrc(resolvedSrc),
                    },
                    {
                      label: L("Скачать", "Download"),
                      icon: <Download className="w-3.5 h-3.5" />,
                      onSelect: () => downloadFromSrc(resolvedSrc, fileName),
                    },
                  ],
                  { title: fileName }
                )
              }
              className="rounded-lg overflow-hidden border border-white/[0.1] bg-black/50 hover:border-white/[0.25] transition cursor-zoom-in"
              title={fileName}
            >
              <img
                src={resolvedSrc}
                alt={fileName}
                onLoad={(event) => {
                  const img = event.currentTarget
                  if (img.naturalWidth > 0 && img.naturalHeight > 0) {
                    setDimensions({ width: img.naturalWidth, height: img.naturalHeight })
                  }
                }}
                className="max-h-[420px] max-w-full object-contain block"
              />
            </button>
          </div>
        )}

        {isVideo && resolvedSrc && (
          <video
            src={resolvedSrc}
            controls
            preload="metadata"
            onLoadedMetadata={(event) => {
              const video = event.currentTarget
              if (video.videoWidth > 0 && video.videoHeight > 0) {
                setDimensions({ width: video.videoWidth, height: video.videoHeight })
              }
              if (Number.isFinite(video.duration) && video.duration > 0) {
                setDurationSec(video.duration)
              }
            }}
            className="max-h-[380px] max-w-full rounded-lg border border-white/[0.1] bg-black"
          />
        )}

        {isAudio && resolvedSrc && (
          <audio
            src={resolvedSrc}
            controls
            onLoadedMetadata={(event) => {
              const audio = event.currentTarget
              if (Number.isFinite(audio.duration) && audio.duration > 0) {
                setDurationSec(audio.duration)
              }
            }}
            className="w-full max-w-md"
          />
        )}

        {isPdf && (
          <div className="flex items-center justify-between gap-3 py-1 text-xs text-zinc-200">
            <div className="flex items-center gap-2 min-w-0">
              <FileText className="w-4 h-4 text-rose-400 shrink-0" />
              <span className="truncate font-mono">{media.path || fileName}</span>
            </div>
            {resolvedSrc && (
              <a
                href={resolvedSrc}
                download={fileName}
                className="px-2 py-1 rounded-md bg-white/[0.08] hover:bg-white/[0.15] text-[11px] text-zinc-100 shrink-0"
              >
                {L("Скачать PDF", "Download PDF")}
              </a>
            )}
          </div>
        )}

        {!resolvedSrc && !loadingDisk && diskFailed && (
          <div className="flex items-center gap-2 text-xs text-zinc-400 py-1">
            {renderTypeIcon("w-3.5 h-3.5 text-zinc-500 shrink-0")}
            <span className="truncate font-mono">{media.path || fileName}</span>
          </div>
        )}
      </div>
    </div>
  )
}
