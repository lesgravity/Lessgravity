import { useEffect, useState } from "react"
import { Copy, Download, FileText, Image as ImageIcon, Loader2 } from "lucide-react"
import { useI18n } from "../../i18n"
import { copyImageFromSrc, downloadFromSrc, openContextMenu } from "../ContextMenu"
import type { StepMediaPreview } from "./timeline-types"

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

  useEffect(() => {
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

  if (compact) {
    if (!isImage || !resolvedSrc) return null
    return (
      <div className="border-t border-white/[0.05] bg-[#07080f]/80 px-2.5 py-2 flex items-center">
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
            className="h-20 max-w-[180px] object-contain block"
          />
        </button>
      </div>
    )
  }

  return (
    <div className="rounded-lg border border-white/[0.08] bg-[#06070d] overflow-hidden font-sans p-2.5">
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
          className="max-h-[380px] max-w-full rounded-lg border border-white/[0.1] bg-black"
        />
      )}

      {isAudio && resolvedSrc && (
        <audio src={resolvedSrc} controls className="w-full max-w-md" />
      )}

      {isPdf && (
        <div className="flex items-center justify-between gap-3 py-1 text-xs text-zinc-200">
          <div className="flex items-center gap-2 min-w-0">
            <FileText className="w-4 h-4 text-rose-400 shrink-0" />
            <span className="truncate font-mono">{fileName}</span>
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
          <ImageIcon className="w-3.5 h-3.5 text-zinc-500 shrink-0" />
          <span className="truncate font-mono">{fileName}</span>
        </div>
      )}
    </div>
  )
}
