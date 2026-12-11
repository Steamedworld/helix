#!/usr/bin/env node
// Read-only analysis of a governor shadow record. Usage: node analyze.mjs <shadow.jsonl>
// Prints aggregate statistics only (no paths, no process names). Writes nothing.
import { readFileSync } from 'node:fs'
const file = process.argv[2]
if (!file) { console.error('usage: node analyze.mjs shadow.jsonl'); process.exit(2) }
const rows = readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((r) => r.conditions)
const n = rows.length
const q = (a, p) => { const s = a.filter((x) => x != null).sort((x, y) => x - y); return s.length ? s[Math.min(s.length - 1, Math.floor(p * s.length))] : null }
const dist = (k) => { const a = rows.map((r) => r.conditions[k]); return { n: a.filter((x) => x != null).length, min: q(a, 0), p50: q(a, 0.5), p90: q(a, 0.9), max: q(a, 1) } }
const t0 = Date.parse(rows[0].t), t1 = Date.parse(rows[n - 1].t)
const intervals = rows.slice(1).map((r, i) => (Date.parse(r.t) - Date.parse(rows[i].t)) / 1000)
const keys = Object.keys(rows[0].conditions)
const avail = (k) => rows.filter((r) => r.conditions[k] != null).length
// runs of consecutive proposed-allowed observations (how long a proposal stays open)
const runs = []; let cur = 0
for (const r of rows) { if (r.proposed.allowed) cur++; else { if (cur) runs.push(cur); cur = 0 } }
if (cur) runs.push(cur)
// what the machine looked like when the proposal would have indexed but the baseline held
const opp = rows.filter((r) => r.opportunity)
// false-eligibility probe: after a proposed-allowed observation, how often did the next observation show a veto-worthy spike?
let spikeAfterAllow = 0, allowFollowed = 0
for (let i = 0; i < n - 1; i++) if (rows[i].proposed.allowed) { allowFollowed++; const c = rows[i + 1].conditions; if (!rows[i + 1].proposed.allowed && rows[i + 1].proposed.vetoes.some((v) => v !== 'hysteresis')) spikeAfterAllow++ }
const out = {
  observations: n, first: rows[0].t, last: rows[n - 1].t, observedMinutes: +((t1 - t0) / 60000).toFixed(1),
  intervalSec: { p50: q(intervals, 0.5), max: q(intervals, 1) },
  metricAvailability: Object.fromEntries(keys.map((k) => [k, `${avail(k)}/${n}`])),
  conditions: Object.fromEntries(keys.filter((k) => typeof rows[0].conditions[k] === 'number' || rows.some((r) => typeof r.conditions[k] === 'number')).map((k) => [k, dist(k)])),
  baseline: { allowed: rows.filter((r) => r.baseline.allowed).length, reasons: rows.reduce((m, r) => (m[r.baseline.reason] = (m[r.baseline.reason] || 0) + 1, m), {}) },
  proposed: { allowed: rows.filter((r) => r.proposed.allowed).length, reasons: rows.reduce((m, r) => (m[r.proposed.reason] = (m[r.proposed.reason] || 0) + 1, m), {}) },
  agree: rows.filter((r) => !r.differs).length, opportunities: opp.length, stricter: rows.filter((r) => r.stricter).length,
  allowedRunLengths: runs, minutesAllowedProposed: +(rows.filter((r) => r.proposed.allowed).length * (q(intervals, 0.5) || 30) / 60).toFixed(1),
  opportunityObservations: opp.map((r) => ({ t: r.t, baseline: r.baseline.reason, ...r.conditions })),
  allowFollowedByNonHysteresisVeto: { allowed: allowFollowed, followedByVeto: spikeAfterAllow },
  cpuPsiFullZeroWhileCpuAbove50pct: rows.filter((r) => (r.conditions.cpuUtil ?? 0) > 0.5 && r.conditions.cpuPsiFull10 === 0).length,
  cpuBusyAbove50pct: rows.filter((r) => (r.conditions.cpuUtil ?? 0) > 0.5).length,
  loadAbove1WhileCpuBelow20pct: rows.filter((r) => r.conditions.load1 > 1 && (r.conditions.cpuUtil ?? 1) < 0.2).length,
}
console.log(JSON.stringify(out, null, 1))
