import { useEffect, useRef, useState } from 'react'
import { Dialog } from '../../components/Overlay'
import { Key } from '../../components/Key'
import {
  approvePreviewApi, cancelActionApi, executePreviewApi, getActionRegistry, getActionRowApi, previewAction,
  type ActionRow, type PreviewResult, type RegistryAction,
} from '../../../api/administration'

/**
 * One maintenance action, end to end, with every step visible: PREVIEW (exactly what would change), APPROVE (typed phrase for
 * anything destructive), RUN (passphrase entered here, sent once, never kept), then the VERIFIED outcome. Starting something
 * is never reported as success: the result shown is what Helix read back afterwards.
 */
type Phase = 'previewing' | 'refused' | 'review' | 'approved' | 'running' | 'done'
const POLL_MS = 1500
const MAX_POLLS = 400
const show = (v: unknown): string => (v === null || v === undefined ? '—' : typeof v === 'object' ? JSON.stringify(v) : String(v))
const row = (r: Record<string, unknown>) => Object.entries(r).map(([k, v]) => `${k}: ${show(v)}`).join(' · ')

const OUTCOME: Record<string, { head: string; body: string }> = {
  succeeded: { head: 'Done and verified', body: 'Helix read the result back afterwards and it is as approved.' },
  failed: { head: 'It did not complete', body: 'Helix stopped without finishing. It leaves nothing half-done that it knows of.' },
  uncertain: { head: 'Not verified', body: 'Helix could not confirm the result. Check before relying on it; nothing is assumed to have worked.' },
  cancelled: { head: 'Stopped', body: 'It was stopped before it finished.' },
  expired: { head: 'Expired', body: 'The preview was not used in time. Preview again.' },
  rejected: { head: 'Not run', body: 'Something changed after the preview, so the approval no longer applied. Preview again.' },
}

export interface ActionFlowProps { actionId: string; target: unknown; title: string; onClose: (changed: boolean) => void }

export function ActionFlow({ actionId, target, title, onClose }: ActionFlowProps) {
  const [phase, setPhase] = useState<Phase>('previewing')
  const [pv, setPv] = useState<PreviewResult | null>(null)
  const [def, setDef] = useState<RegistryAction | null>(null)
  const [msg, setMsg] = useState('')
  const [typed, setTyped] = useState('')
  const [secret, setSecret] = useState('')
  const [secret2, setSecret2] = useState('')
  const [approval, setApproval] = useState<{ approvalId: string; token: string } | null>(null)
  const [row_, setRow] = useState<ActionRow | null>(null)
  const alive = useRef(true)
  useEffect(() => () => { alive.current = false }, [])

  useEffect(() => {
    void (async () => {
      const [r, reg] = await Promise.all([previewAction(actionId, target), getActionRegistry()])
      if (!alive.current) return
      if (reg.ok) setDef(reg.data.actions.find((a) => a.id === actionId) ?? null)
      if (!r.ok) { const d = r.details as { reason?: string } | undefined; setMsg(`${r.error ?? 'This cannot be previewed.'}${d?.reason ? ` (${d.reason.replace(/_/g, ' ')})` : ''}`); setPhase('refused'); return }
      setPv(r.data); setPhase('review')
    })()
  }, [actionId, target])

  const needPhrase = pv?.confirmPhrase ?? null
  const needsSecret = !!def?.needsSecret
  const secretOk = !needsSecret || (secret.length >= 12 && secret === secret2)

  const approve = async () => {
    if (!pv) return
    const r = await approvePreviewApi(pv.previewId, needPhrase ? typed : undefined)
    if (!r.ok) { setMsg(r.error ?? 'That could not be approved.'); return }
    setApproval({ approvalId: r.data.approvalId, token: r.data.token }); setMsg(''); setPhase('approved')
  }
  const run = async () => {
    if (!pv || !approval) return
    const r = await executePreviewApi(pv.previewId, { ...approval, ...(needsSecret ? { secret } : {}) })
    setSecret(''); setSecret2('')   // the passphrase is never kept after it is sent
    if (!r.ok) { setMsg(r.error ?? 'It could not be started.'); if (r.error && /stale|changed|expired|preview again/i.test(r.error)) setPhase('done'); return }
    setRow(r.data.action); setPhase('running')
    for (let i = 0; i < MAX_POLLS && alive.current; i++) {
      await new Promise((x) => setTimeout(x, POLL_MS))
      const s = await getActionRowApi(r.data.action.id)
      if (!alive.current) return
      if (s.ok) { setRow(s.data.action); if (!['executing', 'previewed'].includes(s.data.action.status)) { setPhase('done'); return } }
    }
  }
  const cancel = async () => { if (row_) { const r = await cancelActionApi(row_.id); setMsg(r.ok ? 'Stopping at the next safe point…' : (r.error ?? 'This cannot be stopped.')) } }

  const finished = phase === 'done' || phase === 'refused'
  const out = row_ ? OUTCOME[row_.status] : null
  const actions = phase === 'review' ? <><Key onClick={() => onClose(false)}>Cancel</Key><Key variant="primary" disabled={!!needPhrase && typed !== needPhrase} onClick={() => void approve()}>Approve this preview</Key></>
    : phase === 'approved' ? <><Key onClick={() => onClose(false)}>Cancel</Key><Key variant="primary" disabled={!secretOk} onClick={() => void run()}>Run now</Key></>
    : phase === 'running' ? <Key onClick={() => void cancel()}>Stop</Key>
    : finished ? <Key variant="primary" onClick={() => onClose(phase === 'done')}>Close</Key> : <Key onClick={() => onClose(false)}>Cancel</Key>

  return (
    <Dialog kicker={phase === 'review' ? 'STEP 1 OF 3 · PREVIEW' : phase === 'approved' ? 'STEP 2 OF 3 · APPROVED' : phase === 'running' ? 'STEP 3 OF 3 · RUNNING' : phase === 'done' ? 'RESULT' : undefined} title={title} attention={pv?.class === 'destructive' || !!pv?.preview.irreversible} onClose={() => (phase === 'running' ? undefined : onClose(phase === 'done'))} actions={actions}>
      {phase === 'previewing' && <div>Checking what this would do…</div>}
      {phase === 'refused' && <div role="alert">{msg}<div style={{ marginTop: 8 }}>Nothing was changed.</div></div>}
      {pv && (phase === 'review' || phase === 'approved') && <div style={{ textAlign: 'left', fontSize: 13 }}>
        <div className="t-label" style={{ fontSize: 10 }}>WHAT WILL CHANGE</div>
        <ul style={{ margin: '4px 0 10px', paddingLeft: 18 }}>{pv.preview.effects.map((e, i) => <li key={i}>{e}</li>)}</ul>
        {pv.preview.affected.length > 0 && <><div className="t-label" style={{ fontSize: 10 }}>EXACTLY WHICH{pv.preview.affectedCount > pv.preview.affected.length ? ` (${pv.preview.affected.length} of ${pv.preview.affectedCount})` : ''}</div>
          <ul style={{ margin: '4px 0 10px', paddingLeft: 18 }}>{pv.preview.affected.slice(0, 6).map((a, i) => <li key={i} style={{ overflowWrap: 'anywhere' }}>{row(a)}</li>)}</ul></>}
        {pv.preview.sideEffects.length > 0 && <><div className="t-label" style={{ fontSize: 10 }}>SIDE EFFECTS</div><ul style={{ margin: '4px 0 10px', paddingLeft: 18 }}>{pv.preview.sideEffects.map((e, i) => <li key={i}>{e}</li>)}</ul></>}
        <div className="t-label" style={{ fontSize: 10 }}>COST</div><div style={{ margin: '4px 0 10px' }}>{pv.preview.resourceCost}</div>
        <div className="t-label" style={{ fontSize: 10 }}>IF YOU CHANGE YOUR MIND</div>
        <div style={{ margin: '4px 0 10px' }}>{pv.preview.irreversible ? <b>This cannot be undone.</b> : pv.preview.recovery.length ? pv.preview.recovery.join(' ') : 'Nothing to undo.'}</div>
        {pv.preview.info && Object.keys(pv.preview.info).length > 0 && <div className="muted" style={{ fontSize: 12, marginBottom: 8 }}>{row(pv.preview.info)}</div>}
        {phase === 'review' && needPhrase && <label style={{ display: 'block', marginTop: 8 }}>Type <b>{needPhrase}</b> to approve
          <input aria-label="Confirmation phrase" value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" spellCheck={false} style={{ display: 'block', width: '100%', marginTop: 4, padding: 8 }} /></label>}
        {phase === 'approved' && <div role="status">Approved. It can be used once, in the next five minutes.</div>}
        {phase === 'approved' && needsSecret && <div style={{ marginTop: 8 }}>
          <label style={{ display: 'block' }}>Passphrase (at least 12 characters; Helix does not keep it)
            <input aria-label="Passphrase" type="password" value={secret} onChange={(e) => setSecret(e.target.value)} autoComplete="new-password" style={{ display: 'block', width: '100%', marginTop: 4, padding: 8 }} /></label>
          <label style={{ display: 'block', marginTop: 6 }}>Type it again
            <input aria-label="Passphrase again" type="password" value={secret2} onChange={(e) => setSecret2(e.target.value)} autoComplete="new-password" style={{ display: 'block', width: '100%', marginTop: 4, padding: 8 }} /></label>
          {secret2 && secret !== secret2 && <div role="alert" style={{ marginTop: 4 }}>The two do not match.</div>}
          <div className="muted" style={{ fontSize: 12, marginTop: 6 }}>Without this passphrase the backup cannot be opened. Helix cannot recover it for you.</div></div>}
        {msg && <div role="alert" style={{ marginTop: 8 }}>{msg}</div>}
      </div>}
      {phase === 'running' && <div role="status">Running… {row_?.status === 'executing' ? 'You can leave this window open; the result is read back when it finishes.' : ''}{msg && <div>{msg}</div>}</div>}
      {phase === 'done' && <div role="status" style={{ textAlign: 'left' }}>
        {out ? <><b>{out.head}</b><div style={{ marginTop: 6 }}>{out.body}</div></> : <div role="alert">{msg || 'It did not run.'}</div>}
        {row_?.errorCode && <div className="muted" style={{ fontSize: 12, marginTop: 6 }}>Reason: {row_.errorCode.replace(/_/g, ' ')}</div>}
        {row_?.verification && Object.keys(row_.verification).length > 0 && <div className="muted" style={{ fontSize: 12, marginTop: 6 }}>Checked: {row(row_.verification)}</div>}
        {msg && out && <div role="alert" style={{ marginTop: 6 }}>{msg}</div>}
      </div>}
    </Dialog>
  )
}
