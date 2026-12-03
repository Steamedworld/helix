import { useCallback, useEffect, useState } from 'react'
import { useStage, useSource, useCinema } from '../CinemaContext'
import { Key } from '../components/Key'
import { Dialog } from '../components/Overlay'
import { EmptyState } from '../components/States'
import { listNodes, getSharing, shareLibrary, unshareLibrary, listInvites, createInvite, revokeInvite, revokeRelationship, syncNode, type NodeRecord, type SharingInfo, type InviteSummary } from '../../api/nodes'

const page: React.CSSProperties = { position: 'absolute', inset: '0 0 0 72px', background: 'rgba(5,5,6,.92)', overflow: 'auto', padding: '22px 28px 60px', animation: 'cosIn .3s both' }
const Label = ({ children, mt = 0 }: { children: string; mt?: number }) => <div className="t-label" style={{ fontSize: 10, paddingBottom: 8, borderBottom: '1px solid var(--c-line)', marginTop: mt }}>{children}</div>
const when = (ms: number | null) => (ms ? new Date(ms).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : 'never')
const line: React.CSSProperties = { display: 'flex', justifyContent: 'space-between', gap: 12, padding: '9px 0', borderBottom: '1px solid rgba(255,255,255,.05)', fontSize: 14 }

/**
 * Trusted Homes over the existing federation APIs. Pairing establishes trust; it does not share media. Every
 * figure comes from the Home. Owner tasks are admin-only (the server enforces this regardless of the UI);
 * ordinary members see an explanation, never another Home's address, credential or sharing policy.
 */
export function ProductionHomes() {
  const s = useSource(); const { toast } = useCinema(); useStage(undefined)
  const admin = s.viewer?.()?.role === 'admin'
  const [nodes, setNodes] = useState<NodeRecord[] | null>(null)
  const [err, setErr] = useState('')
  const [sel, setSel] = useState<string>()
  const [sharing, setSharing] = useState<SharingInfo | null>(null)
  const [invites, setInvites] = useState<InviteSummary[]>([])
  const [code, setCode] = useState<string | null>(null)
  const [confirm, setConfirm] = useState<NodeRecord | null>(null)
  const load = useCallback(async () => {
    const [n, i] = await Promise.all([listNodes(), listInvites()])
    if (n.ok) { setNodes(n.data.filter((x) => x.kind === 'remote')); setErr('') } else setErr(n.error ?? 'Could not load Trusted Homes.')
    if (i.ok) setInvites(i.data)
  }, [])
  useEffect(() => { if (admin) void load() }, [admin, load])
  useEffect(() => { setSharing(null); if (!admin || !sel) return; void getSharing(sel).then((r) => setSharing(r.ok ? r.data : null)) }, [admin, sel])
  if (!admin) return <div data-screen-label="Trusted Homes" style={{ position: 'absolute', inset: '0 0 0 72px' }}><EmptyState title="Trusted Homes" text="Trusted Homes are managed by this Home’s owner. When one shares a library with you, its titles appear in your Library with their source shown." /></div>
  const cur = nodes?.find((n) => n.id === sel) ?? nodes?.[0]
  const toggle = async (libId: string, on: boolean, play: boolean) => {
    if (!cur) return
    const r = on ? await shareLibrary(cur.id, libId, play) : await unshareLibrary(cur.id, libId)
    if (!r.ok) return toast(r.error ?? 'That change was refused.')
    const g = await getSharing(cur.id); if (g.ok) setSharing(g.data)
  }
  return (
    <div data-screen-label="Trusted Homes" style={page}>
      <h1 style={{ font: '300 30px var(--font)', letterSpacing: '-.03em', margin: 0 }}>Trusted Homes</h1>
      <div className="muted" style={{ fontSize: 14, marginTop: 8, maxWidth: 640, lineHeight: 1.5 }}>Connecting to a Home and sharing a library with it are two separate decisions. A connected Home sees nothing until you choose what to share.</div>
      {err && <div role="alert" className="banner" style={{ marginTop: 16 }}>{err}</div>}
      <div style={{ display: 'flex', gap: 28, flexWrap: 'wrap', alignItems: 'flex-start', marginTop: 20 }}>
        <div style={{ flex: '1 1 420px', minWidth: 0 }}>
          <Label>CONNECTED HOMES</Label>
          {nodes === null && !err && <div className="muted" style={{ padding: '12px 0' }} role="status">Reading Trusted Homes…</div>}
          {nodes?.length === 0 && <div className="muted" style={{ padding: '12px 0', fontSize: 14 }}>No Home is connected. Invite one below.</div>}
          {nodes?.map((n) => (
            <button key={n.id} onClick={() => setSel(n.id)} aria-pressed={cur?.id === n.id} style={{ display: 'block', width: '100%', padding: '13px 12px', border: 0, borderBottom: '1px solid rgba(255,255,255,.05)', borderLeft: `2px solid ${cur?.id === n.id ? 'var(--c-accent)' : 'transparent'}`, background: cur?.id === n.id ? 'rgba(255,255,255,.06)' : 'none', textAlign: 'left' }}>
              <div style={{ font: '600 16px var(--font)' }}>{n.name}</div>
              <div style={{ display: 'flex', gap: 18, flexWrap: 'wrap', marginTop: 8, fontSize: 13 }}>
                <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}><span className="dot" style={{ background: n.status === 'online' ? 'var(--c-ok)' : 'var(--c-attn)' }} />{n.status === 'online' ? 'Connected' : n.status === 'offline' ? 'Connected · not responding' : 'Status unknown'}</span>
                {n.credentialState === 'legacy' && <span style={{ color: 'var(--c-attn)' }}>Older Home-wide token</span>}
                {n.relationshipState === 'revoked' && <span style={{ color: 'var(--c-bad)' }}>Revoked</span>}</div></button>))}
          <Label mt={28}>INVITATIONS</Label>
          {invites.length === 0 && <div className="muted" style={{ padding: '10px 0', fontSize: 13 }}>No invitations.</div>}
          {invites.map((i) => (
            <div key={i.id} style={{ ...line, alignItems: 'center' }}>
              <span style={{ flex: 1 }}>{i.label ?? 'Invitation'} <span className="muted">· {i.status}{i.used_by_home_name ? ` by ${i.used_by_home_name}` : ''}</span></span>
              {i.status === 'pending' && <Key style={{ minHeight: 32, height: 32, fontSize: 12 }} onClick={async () => { const r = await revokeInvite(i.id); toast(r.ok ? 'Invitation revoked' : (r.error ?? 'Could not revoke.')); void load() }}>Revoke</Key>}</div>))}
          <div style={{ marginTop: 12 }}><Key onClick={async () => { const r = await createInvite({ label: 'Trusted Home', expires_in_days: 7 }); if (r.ok) { setCode(r.data.compact); void load() } else toast(r.error ?? 'Could not create an invitation.') }}>Create invitation</Key></div>
        </div>
        {cur && <div className="panel" style={{ flex: '1 1 380px', minWidth: 0, padding: 20 }}>
          <div className="t-label" style={{ fontSize: 10 }}>{cur.relationshipState === 'awaiting_first_use' ? 'INVITED · NOT YET USED' : 'CONNECTED'}</div>
          <div style={{ font: '300 28px/1.1 var(--font)', letterSpacing: '-.03em', marginTop: 10 }}>{cur.name}</div>
          <div style={{ marginTop: 22 }}><Label>YOU SHARE WITH THIS HOME</Label></div>
          {!sharing && <div className="muted" style={{ padding: '10px 0', fontSize: 13 }} role="status">Reading sharing…</div>}
          {sharing?.mode === 'legacy' && <div className="banner" style={{ marginTop: 10 }}>This Home was paired the old way. It can’t be limited to particular libraries.</div>}
          {sharing && sharing.libraries.length === 0 && <div className="muted" style={{ padding: '10px 0', fontSize: 13 }}>You have no libraries to share.</div>}
          {sharing?.mode === 'scoped' && sharing.libraries.map((l) => (
            <div key={l.id} style={{ ...line, alignItems: 'center' }}>
              <span style={{ fontWeight: 600 }}>{l.name}</span>
              <span style={{ display: 'flex', gap: 6 }}>
                <Key variant={l.shared && !l.canPlay ? 'primary' : undefined} style={{ minHeight: 30, height: 30, fontSize: 12 }} aria-pressed={l.shared && !l.canPlay} onClick={() => void toggle(l.id, true, false)}>Browse</Key>
                <Key variant={l.canPlay ? 'primary' : undefined} style={{ minHeight: 30, height: 30, fontSize: 12 }} aria-pressed={l.canPlay} onClick={() => void toggle(l.id, true, true)}>Browse and play</Key>
                <Key style={{ minHeight: 30, height: 30, fontSize: 12 }} disabled={!l.shared} onClick={() => void toggle(l.id, false, false)}>Stop</Key></span></div>))}
          <div style={{ marginTop: 22 }}><Label>THIS CONNECTION</Label></div>
          {([['Downloads', 'Never from another Home'], ['Last seen', when(cur.last_seen_at)], ['Last sync', when(cur.last_sync_at)], ['Progress exchange', cur.progressSyncEnabled ? 'On, both Homes agreed' : 'Off'], ['Credential', cur.credentialState ? cur.credentialState.replace(/_/g, ' ') : '—']] as Array<[string, string]>).map(([k, v]) => <div key={k} style={line}><span className="muted">{k}</span><span style={{ textAlign: 'right' }}>{v}</span></div>)}
          {sharing?.recentActivity.length ? <><div style={{ marginTop: 22 }}><Label>ACTIVITY</Label></div>{sharing.recentActivity.slice(0, 6).map((a, i) => <div key={i} style={{ ...line, fontSize: 13 }}><span className="muted">{new Date(a.at).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</span><span style={{ flex: 1, padding: '0 12px' }}>{a.action}{a.libraryName ? ` · ${a.libraryName}` : ''}</span><span className="muted">{a.result}</span></div>)}</> : null}
          <div style={{ marginTop: 18, display: 'flex', gap: 8 }}>
            <Key onClick={async () => { const r = await syncNode(cur.id); toast(r.ok ? 'Sync finished' : (r.error ?? 'Sync failed.')); void load() }}>Sync now</Key>
            {cur.relationshipState !== 'revoked' && <Key onClick={() => setConfirm(cur)}>End connection</Key>}</div>
        </div>}
      </div>
      {code && <Dialog title="Invitation created" onClose={() => setCode(null)} actions={<><Key onClick={() => void navigator.clipboard?.writeText(code).then(() => toast('Copied'))}>Copy</Key><Key variant="primary" onClick={() => setCode(null)}>Done</Key></>}>
        Give this to the other Home’s owner. It works once, expires in 7 days, and shares nothing until you choose a library. It is shown only now.<div style={{ font: '400 12px var(--mono)', wordBreak: 'break-all', marginTop: 12, padding: 10, background: 'var(--c-fill)', borderRadius: 2 }}>{code}</div></Dialog>}
      {confirm && <Dialog title={`End the connection with ${confirm.name}?`} attention onClose={() => setConfirm(null)} actions={<><Key onClick={() => setConfirm(null)}>Keep it</Key><Key variant="primary" onClick={async () => { const r = await revokeRelationship(confirm.id); setConfirm(null); toast(r.ok ? 'Connection ended' : (r.error ?? 'Could not end it.')); void load() }}>End connection</Key></>}>Its credential stops working immediately and it loses access to everything you shared.</Dialog>}
    </div>)
}
