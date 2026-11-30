/**
 * Position carried by "Continue on another copy": the confirmed position (seconds) the previous copy reached.
 * Anything that is not a positive finite number is ignored so a hand-edited history entry cannot start playback oddly.
 */
export function switchedResume(state: unknown): number | null {
  const v = (state as { resumeAt?: unknown } | null | undefined)?.resumeAt
  return typeof v === 'number' && Number.isFinite(v) && v > 0 && v < 24 * 3600 ? v : null
}
