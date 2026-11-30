import { execFile } from 'child_process'

/**
 * FFmpeg / FFprobe discovery and bounded execution.
 *
 * Every invocation uses execFile with an argument array — never a shell — so file
 * paths and parameters cannot be interpreted as shell syntax. Binary locations come
 * from operator configuration (HELIX_FFMPEG_PATH / HELIX_FFPROBE_PATH) or PATH.
 * Command lines are never returned to clients.
 */

export const FFMPEG_BIN = process.env.HELIX_FFMPEG_PATH || 'ffmpeg'
export const FFPROBE_BIN = process.env.HELIX_FFPROBE_PATH || 'ffprobe'

export interface ToolResult {
  ok: boolean
  stdout: string
  stderr: string
  code: number | null
  timedOut: boolean
  notFound: boolean
}

export function runTool(bin: string, args: string[], timeoutMs: number, maxBuffer = 16 * 1024 * 1024): Promise<ToolResult> {
  return new Promise((resolve) => {
    execFile(bin, args, { timeout: timeoutMs, maxBuffer, windowsHide: true }, (error, stdout, stderr) => {
      if (!error) {
        resolve({ ok: true, stdout: String(stdout), stderr: String(stderr), code: 0, timedOut: false, notFound: false })
        return
      }
      const e = error as NodeJS.ErrnoException & { killed?: boolean; code?: number | string; signal?: string }
      resolve({
        ok: false,
        stdout: String(stdout ?? ''),
        stderr: String(stderr ?? ''),
        code: typeof e.code === 'number' ? e.code : null,
        timedOut: Boolean(e.killed && e.signal === 'SIGTERM'),
        notFound: e.code === 'ENOENT',
      })
    })
  })
}

interface ToolInfo { available: boolean; version: string | null }

let toolCache: { ffmpeg: ToolInfo; ffprobe: ToolInfo } | null = null
let toolCachePromise: Promise<{ ffmpeg: ToolInfo; ffprobe: ToolInfo }> | null = null

async function probeVersion(bin: string): Promise<ToolInfo> {
  const res = await runTool(bin, ['-hide_banner', '-version'], 5000)
  if (!res.ok) return { available: false, version: null }
  const m = res.stdout.match(/version\s+(\S+)/)
  return { available: true, version: m ? m[1] : null }
}

/** Detect ffmpeg/ffprobe once per process (cheap, cached). */
export async function detectTools(): Promise<{ ffmpeg: ToolInfo; ffprobe: ToolInfo }> {
  if (toolCache) return toolCache
  if (!toolCachePromise) {
    toolCachePromise = (async () => {
      if (process.env.HELIX_DISABLE_FFMPEG === 'true') {
        return { ffmpeg: { available: false, version: null }, ffprobe: { available: false, version: null } }
      }
      const [ffmpeg, ffprobe] = await Promise.all([probeVersion(FFMPEG_BIN), probeVersion(FFPROBE_BIN)])
      return { ffmpeg, ffprobe }
    })().then((r) => {
      toolCache = r
      return r
    })
  }
  return toolCachePromise
}

/** Test hook: forget cached detection (e.g. after toggling HELIX_DISABLE_FFMPEG). */
export function resetToolCache(): void {
  toolCache = null
  toolCachePromise = null
}

/**
 * Input path argument for ffmpeg/ffprobe. Absolute paths are passed as-is; anything
 * else is forced through the file: protocol so it can never be parsed as an option
 * (a leading '-') or as another protocol URL.
 */
export function safeInputArg(filePath: string): string {
  return filePath.startsWith('/') ? filePath : `file:${filePath}`
}
