import { spawnSync } from "node:child_process"
import { closeSync, existsSync, mkdtempSync, openSync, readFileSync, readSync, rmSync, statSync } from "node:fs"
import os from "node:os"
import { extname, join } from "node:path"

export const MAX_PC_SMART_READ_BYTES = 64 * 1024 * 1024 // 64 MB streaming support for text
const DIRECT_READ_THRESHOLD_BYTES = 4 * 1024 * 1024
const MAX_PC_MULTIMODAL_INLINE_BYTES = 14 * 1024 * 1024 // 14 MB raw (~18.6 MB base64, safely under Gemini 20 MB inlineData limit)

const PC_MULTIMODAL_EXT_MIME: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".pdf": "application/pdf",
  ".mp3": "audio/mpeg",
  ".wav": "audio/wav",
  ".m4a": "audio/mp4",
  ".aac": "audio/aac",
  ".ogg": "audio/ogg",
  ".flac": "audio/flac",
  ".opus": "audio/opus",
  ".aif": "audio/aiff",
  ".aiff": "audio/aiff",
  ".mp4": "video/mp4",
  ".mov": "video/quicktime",
  ".webm": "video/webm",
  ".m4v": "video/mp4",
  ".mpeg": "video/mpeg",
  ".mpg": "video/mpeg",
}

export interface PcSmartReadRange {
  startLine: number
  endLine: number
}

export interface PcSmartReadOptions {
  startLine?: number
  endLine?: number
  headLines?: number
  tailLines?: number
  ranges?: PcSmartReadRange[]
  pattern?: string
  caseInsensitive?: boolean
  fixedStrings?: boolean
  contextLines?: number
  maxMatches?: number
  colStart?: number
  colEnd?: number
  maxLineChars?: number
  maxChars?: number
  numbered?: boolean
  includeRawIfSmall?: boolean
}

export interface PcSmartReadResult {
  path: string
  content: string
  size: number
  mode: "range" | "ranges" | "head" | "tail" | "pattern" | "binary" | "media"
  numbered: boolean
  totalLines?: number
  startLine?: number
  endLine?: number
  matchCount?: number
  truncated?: boolean
  hasMore?: boolean
  isBinary?: boolean
  minifiedHint?: string
  media?: { mimeType: string; dataUrl: string }
  rawContent?: string
}

export interface PcFlexibleEditOptions {
  oldText?: string
  newText: string
  replaceAll?: boolean
  startLine?: number
  endLine?: number
  insertAtLine?: number
  insertAfter?: string
  insertBefore?: string
  regex?: boolean
  caseInsensitive?: boolean
}

export function compilePcSearchRegex(
  pattern: string,
  opts?: { fixedStrings?: boolean; caseInsensitive?: boolean; global?: boolean }
): RegExp {
  const flags = `${opts?.global ? "g" : ""}${opts?.caseInsensitive ? "i" : ""}`
  const escapeLiteral = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
  if (opts?.fixedStrings) return new RegExp(escapeLiteral(pattern), flags)
  try {
    return new RegExp(pattern, flags)
  } catch {
    return new RegExp(escapeLiteral(pattern), flags)
  }
}

export function extractPcMatchWindow(
  line: string,
  matchIndex: number,
  matchLen: number,
  maxLineChars = 280
): string {
  const limit = Math.max(80, Math.min(2000, maxLineChars))
  if (line.length <= limit) return line
  const half = Math.max(40, Math.floor((limit - Math.min(matchLen, Math.floor(limit / 2))) / 2))
  const start = Math.max(0, matchIndex - half)
  const end = Math.min(line.length, Math.max(matchIndex + Math.max(1, matchLen) + half, start + limit))
  return `${start > 0 ? "…" : ""}${line.slice(start, end)}${end < line.length ? "…" : ""}  [col ${start + 1}..${end} / len ${line.length}]`
}

function clampPcLine(line: string, maxLineChars = 500, colStart?: number, colEnd?: number): string {
  if (colStart !== undefined || colEnd !== undefined) {
    const start0 = Math.max(0, Math.floor((colStart || 1) - 1))
    const maxSpan = Math.max(100, Math.min(8000, maxLineChars || 2000))
    const end0 =
      colEnd !== undefined
        ? Math.min(line.length, Math.max(start0, Math.floor(colEnd)))
        : Math.min(line.length, start0 + maxSpan)
    const sliced = line.slice(start0, Math.min(end0, start0 + maxSpan))
    return `${start0 > 0 ? "…" : ""}${sliced}${end0 < line.length ? "…" : ""}  [col ${start0 + 1}..${start0 + sliced.length} / len ${line.length}]`
  }
  const limit = Math.max(80, Math.min(4000, maxLineChars))
  if (line.length <= limit) return line
  return `${line.slice(0, limit)}… [+${line.length - limit} chars; use pattern or col_start/col_end]`
}

function isPcFileBinaryHead(fullPath: string, size: number): boolean {
  if (size <= 0) return false
  const fd = openSync(fullPath, "r")
  try {
    const probeLen = Math.min(4096, size)
    const buf = Buffer.allocUnsafe(probeLen)
    const n = readSync(fd, buf, 0, probeLen, 0)
    for (let i = 0; i < n; i++) if (buf[i] === 0) return true
    return false
  } finally {
    closeSync(fd)
  }
}

function streamPcLinesSync(
  fullPath: string,
  fileSize: number,
  onLine: (line: string, lineNo: number) => boolean | void
): { linesRead: number; reachedEof: boolean } {
  const CHUNK_SIZE = 256 * 1024
  const fd = openSync(fullPath, "r")
  const buf = Buffer.allocUnsafe(CHUNK_SIZE)
  let offset = 0
  let carry = ""
  let lineNo = 0
  let stopped = false

  try {
    while (offset < fileSize) {
      const toRead = Math.min(CHUNK_SIZE, fileSize - offset)
      const bytesRead = readSync(fd, buf, 0, toRead, offset)
      if (bytesRead <= 0) break
      offset += bytesRead

      const text = carry + buf.toString("utf8", 0, bytesRead)
      let start = 0
      while (true) {
        const nl = text.indexOf("\n", start)
        if (nl < 0) break
        let line = text.slice(start, nl)
        if (line.endsWith("\r")) line = line.slice(0, -1)
        lineNo++
        if (onLine(line, lineNo) === false) {
          stopped = true
          break
        }
        start = nl + 1
      }
      if (stopped) break
      carry = text.slice(start)
      if (carry.length > 32 * 1024 * 1024) {
        lineNo++
        if (onLine(carry, lineNo) === false) {
          stopped = true
          break
        }
        carry = ""
      }
    }
    if (!stopped && (carry.length > 0 || lineNo === 0)) {
      let last = carry
      if (last.endsWith("\r")) last = last.slice(0, -1)
      lineNo++
      onLine(last, lineNo)
    }
  } finally {
    closeSync(fd)
  }
  return { linesRead: lineNo, reachedEof: !stopped && offset >= fileSize }
}

function readPcTailLargeFile(
  fullPath: string,
  fileSize: number,
  tailCount: number,
  maxLineChars: number,
  maxChars: number
): { content: string; truncated: boolean } {
  const CHUNK_SIZE = 128 * 1024
  const MAX_SCAN_BYTES = Math.min(fileSize, 4 * 1024 * 1024)
  const fd = openSync(fullPath, "r")
  const chunks: Buffer[] = []
  let scanned = 0
  let newlineCount = 0

  try {
    let pos = fileSize
    while (pos > 0 && scanned < MAX_SCAN_BYTES && newlineCount <= tailCount + 1) {
      const readLen = Math.min(CHUNK_SIZE, pos, MAX_SCAN_BYTES - scanned)
      pos -= readLen
      const b = Buffer.allocUnsafe(readLen)
      const n = readSync(fd, b, 0, readLen, pos)
      if (n <= 0) break
      const slice = n === readLen ? b : b.subarray(0, n)
      chunks.unshift(slice)
      scanned += n
      for (let i = 0; i < n; i++) if (slice[i] === 10) newlineCount++
    }
  } finally {
    closeSync(fd)
  }

  const rawLines = Buffer.concat(chunks).toString("utf8").split(/\r?\n/)
  if (scanned < fileSize && rawLines.length > 1) rawLines.shift()
  const slice = rawLines.slice(-tailCount)
  const out: string[] = []
  let chars = 0
  for (const line of slice) {
    const rendered = clampPcLine(line, maxLineChars)
    if (chars + rendered.length + 1 > maxChars && out.length > 0) break
    out.push(rendered)
    chars += rendered.length + 1
  }
  return { content: out.join("\n"), truncated: scanned < fileSize || out.length < slice.length }
}

function tryBuildLightweightMediaProxy(
  fullPath: string,
  mime: string
): { bytes: Buffer; mimeType: string; note: string } | null {
  const tmpDir = mkdtempSync(join(os.tmpdir(), "lg-media-proxy-"))
  try {
    if (mime.startsWith("audio/")) {
      const outPath = join(tmpDir, "proxy.m4a")
      if (process.platform === "darwin" && existsSync("/usr/bin/afconvert")) {
        // Native macOS AudioToolbox hardware AAC compression (zero local AI, <1s!)
        const r = spawnSync("/usr/bin/afconvert", ["-f", "m4af", "-d", "aac", "-b", "96000", fullPath, outPath], {
          timeout: 45_000,
          stdio: "ignore",
        })
        if (r.status === 0 && existsSync(outPath)) {
          const st = statSync(outPath)
          if (st.size > 0 && st.size <= MAX_PC_MULTIMODAL_INLINE_BYTES) {
            return {
              bytes: readFileSync(outPath),
              mimeType: "audio/mp4",
              note: `auto-compressed via macOS afconvert (96kbps AAC, ${Math.round(st.size / 1024)} KB) for native LLM listening`,
            }
          }
        }
      }
      // Fallback: ffmpeg if available on PATH
      const ff = spawnSync(
        "ffmpeg",
        ["-y", "-i", fullPath, "-vn", "-c:a", "aac", "-b:a", "96k", outPath],
        { timeout: 45_000, stdio: "ignore" }
      )
      if (ff.status === 0 && existsSync(outPath)) {
        const st = statSync(outPath)
        if (st.size > 0 && st.size <= MAX_PC_MULTIMODAL_INLINE_BYTES) {
          return {
            bytes: readFileSync(outPath),
            mimeType: "audio/mp4",
            note: `auto-compressed via ffmpeg (96kbps AAC, ${Math.round(st.size / 1024)} KB) for native LLM listening`,
          }
        }
      }
      return null
    }

    if (mime.startsWith("video/")) {
      const outPath = join(tmpDir, "proxy.mp4")
      if (process.platform === "darwin" && existsSync("/usr/bin/avconvert")) {
        // Native macOS Apple VideoToolbox hardware proxy transcoding (zero local AI!)
        for (const preset of ["Preset640x480", "PresetLowQuality"]) {
          try {
            if (existsSync(outPath)) rmSync(outPath, { force: true })
          } catch {
            // ignore
          }
          const r = spawnSync(
            "/usr/bin/avconvert",
            ["--preset", preset, "--source", fullPath, "--output", outPath, "--replace"],
            { timeout: 90_000, stdio: "ignore" }
          )
          if (r.status === 0 && existsSync(outPath)) {
            const st = statSync(outPath)
            if (st.size > 0 && st.size <= MAX_PC_MULTIMODAL_INLINE_BYTES) {
              return {
                bytes: readFileSync(outPath),
                mimeType: "video/mp4",
                note: `hardware preview proxy via macOS avconvert (${preset}, ${(st.size / (1024 * 1024)).toFixed(1)} MB) for native LLM watching; original untouched`,
              }
            }
          }
        }
      }
      // Fallback: ffmpeg if installed
      const ff = spawnSync(
        "ffmpeg",
        [
          "-y",
          "-i",
          fullPath,
          "-vf",
          "scale='min(640,iw)':-2",
          "-r",
          "15",
          "-c:v",
          "libx264",
          "-preset",
          "veryfast",
          "-crf",
          "30",
          "-c:a",
          "aac",
          "-b:a",
          "64k",
          "-movflags",
          "+faststart",
          outPath,
        ],
        { timeout: 90_000, stdio: "ignore" }
      )
      if (ff.status === 0 && existsSync(outPath)) {
        const st = statSync(outPath)
        if (st.size > 0 && st.size <= MAX_PC_MULTIMODAL_INLINE_BYTES) {
          return {
            bytes: readFileSync(outPath),
            mimeType: "video/mp4",
            note: `preview proxy via ffmpeg (640p 15fps, ${(st.size / (1024 * 1024)).toFixed(1)} MB) for native LLM watching; original untouched`,
          }
        }
      }
    }
    return null
  } catch {
    return null
  } finally {
    try {
      rmSync(tmpDir, { recursive: true, force: true })
    } catch {
      // ignore
    }
  }
}

export function smartReadPcFile(fullPath: string, opts?: PcSmartReadOptions): PcSmartReadResult {
  const st = statSync(fullPath)
  if (st.isDirectory()) throw new Error(`Path is a directory: ${fullPath}`)

  // Native multimodal media support (images, PDFs, audio, video) BEFORE the 64MB text guard,
  // so multi-hundred-MB 4K raw clips can be hardware-proxied directly for Gemini without touching originals!
  const extLower = extname(fullPath).toLowerCase()
  const mediaMime = PC_MULTIMODAL_EXT_MIME[extLower]
  if (
    mediaMime &&
    !opts?.pattern &&
    opts?.startLine === undefined &&
    opts?.tailLines === undefined &&
    opts?.headLines === undefined
  ) {
    if (st.size <= MAX_PC_MULTIMODAL_INLINE_BYTES) {
      const b64 = readFileSync(fullPath).toString("base64")
      const label = mediaMime.startsWith("video/")
        ? "Video"
        : mediaMime.startsWith("audio/")
          ? "Audio"
          : "Visual media"
      return {
        path: fullPath,
        mode: "media",
        size: st.size,
        numbered: false,
        isBinary: true,
        content: `[${label} loaded natively for multimodal LLM inspection: ${fullPath} (${mediaMime}, ${Math.round(st.size / 1024)} KB)]`,
        media: { mimeType: mediaMime, dataUrl: `data:${mediaMime};base64,${b64}` },
        truncated: false,
        hasMore: false,
      }
    }
    if (mediaMime.startsWith("audio/") || mediaMime.startsWith("video/")) {
      const proxied = tryBuildLightweightMediaProxy(fullPath, mediaMime)
      if (proxied) {
        const b64 = proxied.bytes.toString("base64")
        return {
          path: fullPath,
          mode: "media",
          size: st.size,
          numbered: false,
          isBinary: true,
          content: `[Media loaded natively for multimodal LLM inspection: ${fullPath} (original ${(st.size / (1024 * 1024)).toFixed(1)} MB; ${proxied.note})]`,
          media: { mimeType: proxied.mimeType, dataUrl: `data:${proxied.mimeType};base64,${b64}` },
          truncated: false,
          hasMore: false,
        }
      }
    }
    return {
      path: fullPath,
      mode: "binary",
      size: st.size,
      numbered: false,
      isBinary: true,
      content: `[Media file ${fullPath} (${mediaMime}) is ${(st.size / (1024 * 1024)).toFixed(1)} MB and could not be auto-compressed under ${Math.round(MAX_PC_MULTIMODAL_INLINE_BYTES / (1024 * 1024))} MB. Trim or downscale a short segment into /tmp and read it with pc_read_file.]`,
      truncated: false,
      hasMore: false,
    }
  }

  if (st.size > MAX_PC_SMART_READ_BYTES) {
    throw new Error(
      `File too large (${st.size} bytes, limit ${Math.round(MAX_PC_SMART_READ_BYTES / (1024 * 1024))}MB). Use terminal_exec with rg/strings/head/tail for larger binaries.`
    )
  }

  if (isPcFileBinaryHead(fullPath, st.size)) {
    return {
      path: fullPath,
      mode: "binary",
      size: st.size,
      numbered: false,
      isBinary: true,
      content: `[Binary file: ${fullPath}, ${st.size} bytes. Use terminal_exec with 'strings', 'file', or 'xxd' to inspect.]`,
      truncated: false,
      hasMore: false,
    }
  }

  const numbered = opts?.numbered !== false
  const maxChars = Math.max(2_000, Math.min(36_000, Number(opts?.maxChars || 20_000)))
  const maxLineChars = Math.max(80, Math.min(4_000, Number(opts?.maxLineChars || (opts?.colStart !== undefined ? 2_000 : 500))))
  const pattern = typeof opts?.pattern === "string" ? opts.pattern.trim() : ""

  if (pattern) {
    const maxMatches = Math.max(1, Math.min(100, Number(opts?.maxMatches || 30)))
    const ctxLines = Math.max(0, Math.min(5, Number(opts?.contextLines ?? 1)))
    const singleRe = compilePcSearchRegex(pattern, {
      fixedStrings: Boolean(opts?.fixedStrings),
      caseInsensitive: Boolean(opts?.caseInsensitive),
    })
    const globalRe = compilePcSearchRegex(pattern, {
      fixedStrings: Boolean(opts?.fixedStrings),
      caseInsensitive: Boolean(opts?.caseInsensitive),
      global: true,
    })
    const outBlocks: string[] = []
    let chars = 0
    let matchCount = 0
    let truncated = false

    const handleLine = (
      linesArr: string[] | null,
      lineText: string,
      lineNo: number,
      ringBefore: Array<{ lineNo: number; text: string }>
    ): boolean => {
      if (!singleRe.test(lineText)) return true
      if (lineText.length > maxLineChars) {
        globalRe.lastIndex = 0
        let m: RegExpExecArray | null
        while ((m = globalRe.exec(lineText)) !== null) {
          if (m[0].length === 0) {
            globalRe.lastIndex++
            continue
          }
          const snippet = `${lineNo}: ${extractPcMatchWindow(lineText, m.index, m[0].length, Math.min(maxLineChars, 380))}`
          if (chars + snippet.length + 2 > maxChars && outBlocks.length > 0) {
            truncated = true
            return false
          }
          outBlocks.push(snippet)
          chars += snippet.length + 2
          matchCount++
          if (matchCount >= maxMatches) {
            truncated = true
            return false
          }
          const nextMinIdx = m.index + Math.max(m[0].length, 80)
          if (globalRe.lastIndex < nextMinIdx) globalRe.lastIndex = nextMinIdx
        }
        return true
      }

      const blockLines: string[] = []
      if (ctxLines > 0) {
        if (linesArr) {
          const from = Math.max(0, lineNo - 1 - ctxLines)
          const to = Math.min(linesArr.length - 1, lineNo - 1 + ctxLines)
          for (let j = from; j <= to; j++) {
            blockLines.push(`${j + 1}${j + 1 === lineNo ? ":" : "-"} ${clampPcLine(linesArr[j], maxLineChars)}`)
          }
        } else {
          for (const prev of ringBefore) blockLines.push(`${prev.lineNo}- ${clampPcLine(prev.text, maxLineChars)}`)
          blockLines.push(`${lineNo}: ${clampPcLine(lineText, maxLineChars)}`)
        }
      } else {
        blockLines.push(`${lineNo}: ${clampPcLine(lineText, maxLineChars)}`)
      }
      const block = blockLines.join("\n")
      if (chars + block.length + 4 > maxChars && outBlocks.length > 0) {
        truncated = true
        return false
      }
      outBlocks.push(block)
      chars += block.length + 4
      matchCount++
      if (matchCount >= maxMatches) {
        truncated = true
        return false
      }
      return true
    }

    let totalLines = 0
    if (st.size <= DIRECT_READ_THRESHOLD_BYTES) {
      const allLines = readFileSync(fullPath, "utf8").split(/\r?\n/)
      totalLines = allLines.length
      for (let i = 0; i < allLines.length; i++) if (!handleLine(allLines, allLines[i], i + 1, [])) break
    } else {
      const ringBefore: Array<{ lineNo: number; text: string }> = []
      const res = streamPcLinesSync(fullPath, st.size, (line, lineNo) => {
        totalLines = lineNo
        const keep = handleLine(null, line, lineNo, ringBefore)
        if (ctxLines > 0) {
          ringBefore.push({ lineNo, text: line.slice(0, 600) })
          if (ringBefore.length > ctxLines) ringBefore.shift()
        }
        return keep
      })
      if (!res.reachedEof) truncated = true
    }

    return {
      path: fullPath,
      mode: "pattern",
      size: st.size,
      numbered: true,
      totalLines: st.size <= DIRECT_READ_THRESHOLD_BYTES ? totalLines : undefined,
      matchCount,
      truncated,
      hasMore: truncated,
      content:
        outBlocks.length > 0
          ? outBlocks.join("\n---\n")
          : `[No matches for ${opts?.fixedStrings ? "text" : "pattern"} "${pattern}" in ${fullPath}]`,
    }
  }

  if (typeof opts?.tailLines === "number" && opts.tailLines > 0) {
    const tailCount = Math.max(1, Math.min(400, Math.floor(opts.tailLines)))
    if (st.size > DIRECT_READ_THRESHOLD_BYTES) {
      const res = readPcTailLargeFile(fullPath, st.size, tailCount, maxLineChars, maxChars)
      return {
        path: fullPath,
        mode: "tail",
        size: st.size,
        numbered: false,
        content: res.content,
        truncated: res.truncated,
        hasMore: res.truncated,
      }
    }
    const allLines = readFileSync(fullPath, "utf8").split(/\r?\n/)
    const totalLines = allLines.length
    const startLine = Math.max(1, totalLines - tailCount + 1)
    const outLines: string[] = []
    let chars = 0
    let actualEnd = startLine - 1
    for (let i = startLine - 1; i < totalLines; i++) {
      const lineNo = i + 1
      const rendered = numbered
        ? `${lineNo}: ${clampPcLine(allLines[i], maxLineChars, opts?.colStart, opts?.colEnd)}`
        : clampPcLine(allLines[i], maxLineChars, opts?.colStart, opts?.colEnd)
      if (chars + rendered.length + 1 > maxChars && outLines.length > 0) break
      outLines.push(rendered)
      chars += rendered.length + 1
      actualEnd = lineNo
    }
    return {
      path: fullPath,
      mode: "tail",
      size: st.size,
      numbered,
      totalLines,
      startLine,
      endLine: Math.max(startLine, actualEnd),
      truncated: startLine > 1 || actualEnd < totalLines,
      hasMore: startLine > 1,
      content: outLines.join("\n"),
    }
  }

  if (Array.isArray(opts?.ranges) && opts.ranges.length > 0) {
    const normalizedRanges = opts.ranges
      .slice(0, 10)
      .map((r) => ({
        startLine: Math.max(1, Math.floor(Number(r.startLine || 1))),
        endLine: Math.max(1, Math.floor(Number(r.endLine || r.startLine || 1))),
      }))
      .map((r) => ({ startLine: r.startLine, endLine: Math.min(r.startLine + 249, Math.max(r.startLine, r.endLine)) }))
      .sort((a, b) => a.startLine - b.startLine)

    const sections: string[] = []
    let chars = 0
    let truncated = false
    let totalLines = 0

    if (st.size <= DIRECT_READ_THRESHOLD_BYTES) {
      const allLines = readFileSync(fullPath, "utf8").split(/\r?\n/)
      totalLines = allLines.length
      for (const range of normalizedRanges) {
        const s = Math.min(totalLines, range.startLine)
        const e = Math.min(totalLines, range.endLine)
        const buf: string[] = [`=== lines ${s}..${e} ===`]
        for (let lineNo = s; lineNo <= e; lineNo++) {
          const lineStr = numbered
            ? `${lineNo}: ${clampPcLine(allLines[lineNo - 1], maxLineChars, opts?.colStart, opts?.colEnd)}`
            : clampPcLine(allLines[lineNo - 1], maxLineChars, opts?.colStart, opts?.colEnd)
          if (chars + lineStr.length + 1 > maxChars && sections.length + buf.length > 1) {
            truncated = true
            break
          }
          buf.push(lineStr)
          chars += lineStr.length + 1
        }
        sections.push(buf.join("\n"))
        if (truncated) break
      }
    } else {
      const maxLine = normalizedRanges[normalizedRanges.length - 1].endLine
      const byRange = normalizedRanges.map(() => [] as string[])
      streamPcLinesSync(fullPath, st.size, (line, lineNo) => {
        totalLines = lineNo
        if (lineNo > maxLine) return false
        for (let rIdx = 0; rIdx < normalizedRanges.length; rIdx++) {
          const r = normalizedRanges[rIdx]
          if (lineNo >= r.startLine && lineNo <= r.endLine) {
            const lineStr = numbered
              ? `${lineNo}: ${clampPcLine(line, maxLineChars, opts?.colStart, opts?.colEnd)}`
              : clampPcLine(line, maxLineChars, opts?.colStart, opts?.colEnd)
            if (chars + lineStr.length + 1 > maxChars) {
              truncated = true
              return false
            }
            byRange[rIdx].push(lineStr)
            chars += lineStr.length + 1
          }
        }
        return true
      })
      for (let rIdx = 0; rIdx < normalizedRanges.length; rIdx++) {
        if (byRange[rIdx].length > 0) {
          const r = normalizedRanges[rIdx]
          sections.push(`=== lines ${r.startLine}..${r.endLine} ===\n${byRange[rIdx].join("\n")}`)
        }
      }
    }

    return {
      path: fullPath,
      mode: "ranges",
      size: st.size,
      numbered,
      totalLines: st.size <= DIRECT_READ_THRESHOLD_BYTES ? totalLines : undefined,
      truncated,
      hasMore: truncated,
      content: sections.join("\n\n"),
    }
  }

  const isHead = typeof opts?.headLines === "number" && opts.headLines > 0
  const startLine = isHead ? 1 : Math.max(1, Math.floor(Number(opts?.startLine || 1)))
  const requestedEnd = isHead
    ? Math.max(1, Math.min(400, Math.floor(opts!.headLines!)))
    : opts?.endLine !== undefined
      ? Math.max(startLine, Math.floor(Number(opts.endLine)))
      : startLine + 219
  const cappedEnd = Math.min(requestedEnd, startLine + 499)

  if (st.size > DIRECT_READ_THRESHOLD_BYTES) {
    const outLines: string[] = []
    let chars = 0
    let actualEnd = startLine - 1
    let sawLongLine = false
    const res = streamPcLinesSync(fullPath, st.size, (line, lineNo) => {
      if (lineNo < startLine) return true
      if (lineNo > cappedEnd) return false
      if (line.length > 2000) sawLongLine = true
      const rendered = numbered
        ? `${lineNo}: ${clampPcLine(line, maxLineChars, opts?.colStart, opts?.colEnd)}`
        : clampPcLine(line, maxLineChars, opts?.colStart, opts?.colEnd)
      if (chars + rendered.length + 1 > maxChars && outLines.length > 0) return false
      outLines.push(rendered)
      chars += rendered.length + 1
      actualEnd = lineNo
      return true
    })
    const hasMore = !res.reachedEof
    return {
      path: fullPath,
      mode: isHead ? "head" : "range",
      size: st.size,
      numbered,
      startLine,
      endLine: Math.max(startLine, actualEnd),
      truncated: startLine > 1 || hasMore,
      hasMore,
      ...(sawLongLine
        ? {
            minifiedHint:
              "Large file with long/minified lines. Pass `pattern` to search inside this file with match-centered snippets, or `col_start`/`col_end` to slice columns.",
          }
        : {}),
      content: outLines.join("\n"),
    }
  }

  const raw = readFileSync(fullPath, "utf8")
  const allLines = raw.split(/\r?\n/)
  const totalLines = allLines.length
  const safeStart = Math.max(1, Math.min(totalLines, startLine))
  const safeEnd = Math.min(totalLines, cappedEnd)
  const outLines: string[] = []
  let chars = 0
  let actualEnd = safeStart - 1
  let sawLongLine = false

  for (let i = safeStart - 1; i < safeEnd; i++) {
    const lineNo = i + 1
    if (allLines[i].length > 2000) sawLongLine = true
    const rendered = numbered
      ? `${lineNo}: ${clampPcLine(allLines[i], maxLineChars, opts?.colStart, opts?.colEnd)}`
      : clampPcLine(allLines[i], maxLineChars, opts?.colStart, opts?.colEnd)
    if (chars + rendered.length + 1 > maxChars && outLines.length > 0) break
    outLines.push(rendered)
    chars += rendered.length + 1
    actualEnd = lineNo
  }

  const hasMore = actualEnd < totalLines
  const truncated = safeStart > 1 || hasMore || sawLongLine
  return {
    path: fullPath,
    mode: isHead ? "head" : "range",
    size: st.size,
    numbered,
    totalLines,
    startLine: safeStart,
    endLine: Math.max(safeStart, actualEnd),
    truncated,
    hasMore,
    ...(sawLongLine
      ? {
          minifiedHint:
            "Long/minified lines were clamped to save tokens. Use `pattern` for match-centered search inside this file, or `col_start`/`col_end` to inspect specific columns.",
        }
      : {}),
    content: outLines.join("\n"),
    ...(opts?.includeRawIfSmall && !truncated && st.size <= 512 * 1024 ? { rawContent: raw } : {}),
  }
}

export function extractPcFileOutline(
  fullPath: string,
  opts?: { query?: string; maxSymbols?: number }
): {
  path: string
  language: string
  size: number
  totalLines: number
  minified: boolean
  symbols: Array<{ line: number; kind: string; name: string; signature?: string }>
  truncated: boolean
  hint?: string
} {
  const st = statSync(fullPath)
  if (st.isDirectory()) throw new Error(`Path is a directory: ${fullPath}`)
  const ext = extname(fullPath).toLowerCase()
  const maxSymbols = Math.max(10, Math.min(400, Number(opts?.maxSymbols || 150)))
  const queryRe = opts?.query?.trim()
    ? compilePcSearchRegex(opts.query.trim(), { caseInsensitive: true })
    : null

  if (isPcFileBinaryHead(fullPath, st.size)) {
    return {
      path: fullPath,
      language: "binary",
      size: st.size,
      totalLines: 0,
      minified: false,
      symbols: [],
      truncated: false,
      hint: "Binary file — outline not applicable.",
    }
  }

  const scanSize = Math.min(st.size, 4 * 1024 * 1024)
  const fd = openSync(fullPath, "r")
  let text = ""
  try {
    const buf = Buffer.allocUnsafe(scanSize)
    const n = readSync(fd, buf, 0, scanSize, 0)
    text = buf.toString("utf8", 0, n)
  } finally {
    closeSync(fd)
  }

  const lines = text.split(/\r?\n/)
  const totalLines = lines.length
  const avgLineLen = text.length / Math.max(1, totalLines)
  const minified = avgLineLen > 500 || (totalLines <= 5 && text.length > 4000)

  const lang =
    ext === ".ts" || ext === ".tsx" || ext === ".mts" || ext === ".cts"
      ? "typescript"
      : ext === ".js" || ext === ".jsx" || ext === ".mjs" || ext === ".cjs"
        ? "javascript"
        : ext === ".py"
          ? "python"
          : ext === ".go"
            ? "go"
            : ext === ".rs"
              ? "rust"
              : ext === ".md" || ext === ".mdx"
                ? "markdown"
                : ext === ".json"
                  ? "json"
                  : ext === ".yml" || ext === ".yaml" || ext === ".toml"
                    ? "yaml_toml"
                    : ext === ".css" || ext === ".scss" || ext === ".less"
                      ? "css"
                      : "generic"

  if (minified) {
    const hints: Array<{ line: number; kind: string; name: string }> = []
    const seen = new Set<string>()
    const addHint = (kind: string, name: string) => {
      const clean = name.trim().slice(0, 100)
      if (!clean || seen.has(`${kind}:${clean}`) || hints.length >= Math.min(maxSymbols, 60)) return
      if (queryRe && !queryRe.test(clean)) return
      seen.add(`${kind}:${clean}`)
      hints.push({ line: 1, kind, name: clean })
    }
    let m: RegExpExecArray | null
    const urlRe = /https?:\/\/[a-zA-Z0-9._-]+(?::\d+)?(?:\/[a-zA-Z0-9._~:/?#@!$&'()*+,;=%-]*)?/g
    while ((m = urlRe.exec(text)) !== null && hints.length < 25) addHint("url", m[0])
    const classRe = /\bclass\s+([A-Za-z_$][A-Za-z0-9_$]{2,40})\b/g
    while ((m = classRe.exec(text)) !== null && hints.length < 45) addHint("class", m[1])
    const fnRe = /\bfunction\s+([A-Za-z_$][A-Za-z0-9_$]{3,40})\s*\(/g
    while ((m = fnRe.exec(text)) !== null && hints.length < 60) addHint("function", m[1])
    return {
      path: fullPath,
      language: lang,
      size: st.size,
      totalLines,
      minified: true,
      symbols: hints,
      truncated: st.size > scanSize || hints.length >= 60,
      hint: `Minified file (avg ${Math.round(avgLineLen)} chars/line). Use pc_read_file(path, pattern="...") for fast match-centered search inside this file.`,
    }
  }

  const symbols: Array<{ line: number; kind: string; name: string; signature?: string }> = []
  let truncated = st.size > scanSize
  const pushSym = (line: number, kind: string, name: string, signature?: string) => {
    const clean = name.trim()
    if (!clean) return
    if (queryRe && !queryRe.test(clean) && !(signature && queryRe.test(signature))) return
    if (symbols.length >= maxSymbols) {
      truncated = true
      return
    }
    symbols.push({ line, kind, name: clean, ...(signature ? { signature: signature.trim().slice(0, 120) } : {}) })
  }
  const CONTROL = new Set(["if", "else", "for", "while", "switch", "catch", "try", "finally", "return", "new", "throw", "await", "case", "default"])

  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i]
    const trimmed = raw.trim()
    if (!trimmed || trimmed.startsWith("//") || trimmed.startsWith("*") || trimmed.startsWith("/*")) continue
    const lineNo = i + 1

    if (lang === "markdown") {
      const m = /^(#{1,4})\s+(.+)$/.exec(trimmed)
      if (m) pushSym(lineNo, `h${m[1].length}`, m[2])
      continue
    }
    if (lang === "json") {
      const m = /^(\s{0,4})"([^"\\]{1,80})"\s*:\s*(.*)$/.exec(raw)
      if (m) pushSym(lineNo, m[1].length <= 2 ? "key" : "subkey", m[2], m[3].trim().slice(0, 48))
      continue
    }
    if (lang === "yaml_toml") {
      const sec = /^\[([^\]]+)\]$/.exec(trimmed)
      if (sec) {
        pushSym(lineNo, "section", sec[1])
        continue
      }
      const kv = /^([a-zA-Z0-9_.-]{1,64})\s*:/.exec(raw)
      if (kv) pushSym(lineNo, "key", kv[1])
      continue
    }
    if (lang === "css") {
      if (trimmed.startsWith("@media") || trimmed.startsWith("@keyframes") || trimmed.startsWith("@layer")) {
        pushSym(lineNo, "at-rule", trimmed.replace(/\{.*$/, "").trim())
      } else if (/^[.#a-zA-Z][\w\s.,:#>~+[\]="*-]{0,90}\{$/.test(trimmed)) {
        pushSym(lineNo, "selector", trimmed.slice(0, -1).trim())
      }
      continue
    }
    if (lang === "python") {
      const mClass = /^(\s*)class\s+([A-Za-z_][A-Za-z0-9_]*)([^:]*):/.exec(raw)
      if (mClass) {
        pushSym(lineNo, "class", mClass[2], mClass[3].trim())
        continue
      }
      const mDef = /^(\s*)(async\s+)?def\s+([A-Za-z_][A-Za-z0-9_]*)\s*(\([^)]*\))?/.exec(raw)
      if (mDef) pushSym(lineNo, mDef[1].length > 0 ? "method" : "function", mDef[3], `${mDef[2] ? "async " : ""}${mDef[4] || ""}`)
      continue
    }
    if (lang === "go") {
      const mType = /^type\s+([A-Za-z_][A-Za-z0-9_]*)\s+(struct|interface)\b/.exec(trimmed)
      if (mType) {
        pushSym(lineNo, mType[2], mType[1])
        continue
      }
      const mFunc = /^func\s+(\([^)]+\)\s*)?([A-Za-z_][A-Za-z0-9_]*)\s*(\([^)]*\))?/.exec(trimmed)
      if (mFunc) pushSym(lineNo, mFunc[1] ? "method" : "function", mFunc[2], `${mFunc[1] || ""}${mFunc[3] || ""}`)
      continue
    }
    if (lang === "rust") {
      const mItem = /^(?:pub(?:\([^)]*\))?\s+)?(?:async\s+)?(fn|struct|enum|trait|impl|mod|type)\s+([A-Za-z_][A-Za-z0-9_:<>]*)/.exec(trimmed)
      if (mItem) pushSym(lineNo, mItem[1], mItem[2], trimmed.replace(/\{.*$/, "").trim())
      continue
    }
    if (lang === "typescript" || lang === "javascript") {
      const mDecl = /^(?:export\s+(?:default\s+)?)?(?:declare\s+)?(?:abstract\s+)?(class|interface|type|enum|namespace)\s+([A-Za-z_$][A-Za-z0-9_$]*)/.exec(trimmed)
      if (mDecl) {
        pushSym(lineNo, mDecl[1], mDecl[2], trimmed.replace(/\{.*$/, "").trim())
        continue
      }
      const mFn = /^(?:export\s+(?:default\s+)?)?(?:async\s+)?function\s*\*?\s+([A-Za-z_$][A-Za-z0-9_$]*)\s*(\([^)]*\))?/.exec(trimmed)
      if (mFn) {
        pushSym(lineNo, "function", mFn[1], mFn[2] || "")
        continue
      }
      const mConstFn = /^(?:export\s+)?const\s+([A-Za-z_$][A-Za-z0-9_$]*)\s*(?::[^=]+)?=\s*(?:async\s+)?(?:\([^)]*\)|[A-Za-z_$][A-Za-z0-9_$]*)\s*=>/.exec(trimmed)
      if (mConstFn) {
        pushSym(lineNo, "const_fn", mConstFn[1])
        continue
      }
      const mExp = /^export\s+(?:const|let|var)\s+([A-Za-z_$][A-Za-z0-9_$]*)\b/.exec(trimmed)
      if (mExp) {
        pushSym(lineNo, "export", mExp[1])
        continue
      }
      const mMethod = /^\s{2,4}(?:(?:public|private|protected|static|readonly|override|abstract|async|get|set)\s+)*\*?([A-Za-z_$][A-Za-z0-9_$]*)\s*(?:<[^>]+>)?\s*\(([^)]*)\)\s*(?::[^{;]+)?\{/.exec(raw)
      if (mMethod && !CONTROL.has(mMethod[1])) pushSym(lineNo, "method", mMethod[1], `(${mMethod[2].trim().slice(0, 70)})`)
      continue
    }
    const mType = /^(?:(?:public|private|protected|internal|final|abstract|open|sealed|static|export)\s+)*(class|interface|struct|enum|protocol|extension|object|record)\s+([A-Za-z_][A-Za-z0-9_]*)/.exec(trimmed)
    if (mType) {
      pushSym(lineNo, mType[1], mType[2])
      continue
    }
    const mGenFn = /^(?:(?:public|private|protected|internal|static|async|override|virtual|inline|suspend|func|fun|def|fn)\s+)+([A-Za-z_][A-Za-z0-9_]*)\s*\(([^)]*)\)/.exec(trimmed)
    if (mGenFn && !CONTROL.has(mGenFn[1])) pushSym(lineNo, "function", mGenFn[1], `(${mGenFn[2].trim().slice(0, 70)})`)
  }

  return { path: fullPath, language: lang, size: st.size, totalLines, minified: false, symbols, truncated }
}

function findPcLines(text: string, needle: string): number[] {
  const lines: number[] = []
  let idx = 0
  while (idx <= text.length) {
    const pos = text.indexOf(needle, idx)
    if (pos < 0) break
    let lineNo = 1
    for (let i = 0; i < pos; i++) if (text.charCodeAt(i) === 10) lineNo++
    lines.push(lineNo)
    idx = pos + Math.max(1, needle.length)
  }
  return lines
}

export function applyFlexiblePcTextEdit(
  source: string,
  targetPath: string,
  opts: PcFlexibleEditOptions
): { updated: string; replaced: number } {
  const hasCrlf = source.includes("\r\n")
  const eol = hasCrlf ? "\r\n" : "\n"
  const normSource = source.replace(/\r\n/g, "\n")
  const normNew = String(opts.newText ?? "").replace(/\r\n/g, "\n")

  if (typeof opts.startLine === "number" && typeof opts.endLine === "number") {
    const lines = normSource.split("\n")
    const s = Math.floor(opts.startLine)
    const e = Math.floor(opts.endLine)
    if (s < 1 || e < s || s > lines.length) {
      throw new Error(`Invalid line range ${s}..${e} for ${targetPath} (file has ${lines.length} lines).`)
    }
    const clampedEnd = Math.min(lines.length, e)
    const replLines = normNew === "" ? [] : normNew.split("\n")
    return { updated: [...lines.slice(0, s - 1), ...replLines, ...lines.slice(clampedEnd)].join(eol), replaced: 1 }
  }

  if (typeof opts.insertAtLine === "number") {
    const lines = normSource.split("\n")
    const pos = Math.max(1, Math.min(lines.length + 1, Math.floor(opts.insertAtLine)))
    return { updated: [...lines.slice(0, pos - 1), ...normNew.split("\n"), ...lines.slice(pos - 1)].join(eol), replaced: 1 }
  }

  if (opts.insertAfter || opts.insertBefore) {
    const isAfter = Boolean(opts.insertAfter)
    const anchor = String(isAfter ? opts.insertAfter : opts.insertBefore).replace(/\r\n/g, "\n")
    if (!anchor) throw new Error(`Anchor must be non-empty for ${targetPath}`)
    if (!normSource.includes(anchor)) {
      const srcLines = normSource.split("\n")
      const anchorLines = anchor.split("\n")
      const trimmedAnchor = anchorLines.map((l) => l.trim())
      if (trimmedAnchor.some((l) => l.length > 0)) {
        const matches: number[] = []
        for (let i = 0; i <= srcLines.length - anchorLines.length; i++) {
          let ok = true
          for (let j = 0; j < anchorLines.length; j++) {
            if (srcLines[i + j].trim() !== trimmedAnchor[j]) {
              ok = false
              break
            }
          }
          if (ok) matches.push(i)
        }
        if (matches.length === 1) {
          const idx = matches[0]
          const nextLines = isAfter
            ? [...srcLines.slice(0, idx + anchorLines.length), ...normNew.replace(/^\n/, "").split("\n"), ...srcLines.slice(idx + anchorLines.length)]
            : [...srcLines.slice(0, idx), ...normNew.replace(/\n$/, "").split("\n"), ...srcLines.slice(idx)]
          return { updated: nextLines.join(eol), replaced: 1 }
        }
      }
      throw new Error(`Anchor snippet not found in ${targetPath}.`)
    }
    const lineNos = findPcLines(normSource, anchor)
    if (lineNos.length > 1 && !opts.replaceAll) {
      throw new Error(`Ambiguous anchor in ${targetPath}: found ${lineNos.length} occurrences (lines ${lineNos.slice(0, 8).join(", ")}).`)
    }
    const repl = isAfter ? `${anchor}${normNew}` : `${normNew}${anchor}`
    const updatedNorm = opts.replaceAll ? normSource.split(anchor).join(repl) : normSource.replace(anchor, () => repl)
    return { updated: hasCrlf ? updatedNorm.replace(/\n/g, "\r\n") : updatedNorm, replaced: opts.replaceAll ? lineNos.length : 1 }
  }

  const oldText = String(opts.oldText ?? "")
  if (!oldText) {
    throw new Error(`old_text must be non-empty for ${targetPath} (or provide start_line+end_line / insert_at_line / insert_after / insert_before).`)
  }

  if (opts.regex) {
    let re: RegExp
    try {
      re = new RegExp(oldText, `${opts.replaceAll ? "g" : ""}${opts.caseInsensitive ? "i" : ""}m`)
    } catch (err) {
      throw new Error(`Invalid regex for ${targetPath}: ${err instanceof Error ? err.message : String(err)}`)
    }
    const probe = new RegExp(oldText, `g${opts.caseInsensitive ? "i" : ""}m`)
    const matches = Array.from(normSource.matchAll(probe))
    if (matches.length === 0) throw new Error(`Regex matched 0 occurrences in ${targetPath}.`)
    if (matches.length > 1 && !opts.replaceAll) {
      throw new Error(`Ambiguous regex in ${targetPath}: matched ${matches.length} occurrences. Pass replace_all: true or narrow the pattern.`)
    }
    const updatedNorm = normSource.replace(re, normNew)
    return { updated: hasCrlf ? updatedNorm.replace(/\n/g, "\r\n") : updatedNorm, replaced: opts.replaceAll ? matches.length : 1 }
  }

  if (source.includes(oldText)) {
    const lineNos = findPcLines(source, oldText)
    if (lineNos.length > 1 && !opts.replaceAll) {
      throw new Error(`Ambiguous edit in ${targetPath}: found ${lineNos.length} occurrences (lines ${lineNos.slice(0, 8).join(", ")}). Include more surrounding lines or pass replace_all: true.`)
    }
    const updated = opts.replaceAll ? source.split(oldText).join(opts.newText) : source.replace(oldText, () => opts.newText)
    return { updated, replaced: opts.replaceAll ? lineNos.length : 1 }
  }

  const normOld = oldText.replace(/\r\n/g, "\n")
  if (normSource.includes(normOld)) {
    const lineNos = findPcLines(normSource, normOld)
    if (lineNos.length > 1 && !opts.replaceAll) {
      throw new Error(`Ambiguous edit in ${targetPath}: found ${lineNos.length} occurrences (lines ${lineNos.slice(0, 8).join(", ")}).`)
    }
    const replNorm = opts.replaceAll ? normSource.split(normOld).join(normNew) : normSource.replace(normOld, () => normNew)
    return { updated: hasCrlf ? replNorm.replace(/\n/g, "\r\n") : replNorm, replaced: opts.replaceAll ? lineNos.length : 1 }
  }

  const srcLines = normSource.split("\n")
  const oldLines = normOld.split("\n")
  if (oldLines.length >= 2) {
    const trimmedOld = oldLines.map((l) => l.trim())
    const matches: number[] = []
    for (let i = 0; i <= srcLines.length - oldLines.length; i++) {
      let ok = true
      for (let j = 0; j < oldLines.length; j++) {
        if (srcLines[i + j].trim() !== trimmedOld[j]) {
          ok = false
          break
        }
      }
      if (ok) matches.push(i)
    }
    if (matches.length === 1) {
      const idx = matches[0]
      return { updated: [...srcLines.slice(0, idx), ...normNew.split("\n"), ...srcLines.slice(idx + oldLines.length)].join(eol), replaced: 1 }
    }
  }

  throw new Error(`Target snippet not found in ${targetPath}. Re-read the file lines first.`)
}
