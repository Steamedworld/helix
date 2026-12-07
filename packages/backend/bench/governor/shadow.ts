/**
 * Governor SHADOW sampler (Wave VIII final refinement). READ-ONLY, bounded, starts no work.
 *
 * Every --interval-sec it reads /proc (loadavg, stat, vmstat, pressure/*, meminfo) and counts running ffmpeg processes
 * (/proc/<pid>/comm), then evaluates the protected baseline governor (governor.ts `decide`) and the proposed
 * pressure-aware policy (governorShadow.ts `propose`) on the SAME sample, and records both. It does not start Helix,
 * index, embed, transcode or change any setting; it writes only to --out. Stops after --duration-min (max 24 h).
 *
 * Usage: tsx bench/governor/shadow.ts --out DIR [--duration-min 60] [--interval-sec 30] [--profile low]
 * Outputs: DIR/shadow.jsonl (one entry per observation) and DIR/shadow-summary.json (written every observation and at end).
 */
import { mkdirSync, appendFileSync, writeFileSync, readdirSync, readFileSync } from 'fs'
import { join, resolve } from 'path'
import { decide, DEFAULT_GOVERNOR, HARDWARE_PROFILES, type ProfileId } from '../../src/services/intel/governor'
import { PressureSampler, ShadowGovernor, baselineSignals, SHADOW_POLICY } from '../../src/services/intel/governorShadow'

const arg = (k: string) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : undefined }

/** Running ffmpeg processes stand in for "a conversion or playback transcode is active" (conservative: any ffmpeg counts). */
export function countFfmpeg(): number {
  let n = 0
  try {
    for (const d of readdirSync('/proc')) {
      if (!/^\d+$/.test(d)) continue
      try { if (readFileSync(`/proc/${d}/comm`, 'utf8').trim() === 'ffmpeg') n++ } catch { /* process ended */ }
    }
  } catch { return 0 }
  return n
}

function availMemMb(): number | undefined {
  try { const m = /^MemAvailable:\s+(\d+) kB/m.exec(readFileSync('/proc/meminfo', 'utf8')); return m ? Math.floor(Number(m[1]) / 1024) : undefined } catch { return undefined }
}

async function main() {
  const out = arg('out'); if (!out) throw new Error('--out DIR is required')
  const dir = resolve(out); mkdirSync(dir, { recursive: true })
  const durationMin = Math.min(24 * 60, Math.max(1, Number(arg('duration-min') ?? 60)))
  const intervalSec = Math.min(SHADOW_POLICY.maxIntervalSec, Math.max(SHADOW_POLICY.minIntervalSec, Number(arg('interval-sec') ?? 30)))
  const profile = (arg('profile') ?? 'low') as ProfileId
  if (!(profile in HARDWARE_PROFILES)) throw new Error('unknown profile')
  const g = { ...DEFAULT_GOVERNOR, profile }
  const sampler = new PressureSampler()
  const shadow = new ShadowGovernor(100_000)
  const meta = { started: new Date().toISOString(), durationMin, intervalSec, profile, policy: SHADOW_POLICY, readOnly: true, note: 'Shadow evaluation only. No indexing or other work was started; the default policy was not changed.' }
  writeFileSync(join(dir, 'shadow-meta.json'), JSON.stringify(meta, null, 2))
  sampler.sample(countFfmpeg(), availMemMb()) // prime the rate counters
  const end = Date.now() + durationMin * 60_000
  let stop = false
  process.on('SIGINT', () => { stop = true }); process.on('SIGTERM', () => { stop = true })
  while (!stop && Date.now() < end) {
    await new Promise((r) => setTimeout(r, intervalSec * 1000))
    const sig = sampler.sample(countFfmpeg(), availMemMb())
    const base = decide(g, baselineSignals(sig))
    shadow.observe(g, base, sig)
    const last = shadow.recent(1)[0]
    if (last && last.t === sig.now.toISOString()) appendFileSync(join(dir, 'shadow.jsonl'), JSON.stringify(last) + '\n')
    writeFileSync(join(dir, 'shadow-summary.json'), JSON.stringify({ ...meta, ended: null, summary: shadow.summary() }, null, 2))
  }
  writeFileSync(join(dir, 'shadow-summary.json'), JSON.stringify({ ...meta, ended: new Date().toISOString(), summary: shadow.summary() }, null, 2))
  process.stdout.write(JSON.stringify(shadow.summary()) + '\n')
}

if (process.argv[1] && /shadow\.ts$/.test(process.argv[1])) main().catch((e) => { process.stderr.write(`${e instanceof Error ? e.message : e}\n`); process.exit(1) })
