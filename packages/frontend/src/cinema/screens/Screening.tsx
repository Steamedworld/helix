import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { CaretLeft, Play, Pause, SkipForward, SpeakerHigh, Subtitles, Sliders, Stack, Screencast, ArrowsOut } from '@phosphor-icons/react'
import { useCinema, useSource, useStage, whereOf } from '../CinemaContext'
import { useServices } from '../services'
import { Key } from '../components/Key'
import { Menu } from '../components/Overlay'

const fmt = (sec: number) => { sec = Math.max(0, Math.round(sec)); const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), x = sec % 60; return `${h}:${String(m).padStart(2, '0')}:${String(x).padStart(2, '0')}` }
type MenuId = '' | 'audio' | 'subs' | 'quality' | 'source' | 'connect'

/**
 * Screening (SIMULATED). Position is a demo clock over a still picture.
 * Nothing here starts a media session; production wiring will drive this
 * surface from the existing Helix player state (HelixPlayer / playbackEngine).
 */
export function Screening() {
  const { id } = useParams(); const [q] = useSearchParams()
  const s = useSource(); const nav = useNavigate(); const { toast } = useCinema()
  const t = id ? s.title(id) : undefined
  const homes = s.homes()
  const dur = (t?.runtimeMin ?? 90) * 60
  const prog = t ? s.progress(t.id) : undefined
  const [pos, setPos] = useState(() => (q.get('from') === 'start' || !prog || prog.state === 'watched' ? 0 : prog.fraction * dur))
  const [playing, setPlaying] = useState(true)
  const [ui, setUi] = useState(true)
  const [menu, setMenu] = useState<MenuId>('')
  const [fail, setFail] = useState(false)
  const [aud, setAud] = useState('a0'); const [sub, setSub] = useState('off'); const [qual, setQual] = useState('auto'); const [src, setSrc] = useState(0)
  const [toastText, setToastText] = useState('')
  const svc = useServices(); const cancelIdle = useRef<() => void>(() => {})
  useStage(t?.id, 0.2)
  const wake = useCallback(() => { setUi(true); cancelIdle.current(); cancelIdle.current = svc.after('controlsIdle', () => setUi(false)) }, [svc])
  useEffect(() => { wake(); return () => cancelIdle.current() }, [wake])
  useEffect(() => { if (!playing || fail) return; return svc.every('playback', () => setPos((p) => Math.min(dur, p + 1))) }, [playing, fail, dur, svc])
  const say = (x: string) => { setToastText(x); window.setTimeout(() => setToastText(''), 4200) }
  const back = useCallback(() => nav(-1), [nav])
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (document.querySelector('[role=menu],[role=alertdialog]')) return
      if ((e.target as HTMLElement).tagName === 'BUTTON' && e.key === ' ') return
      if (e.key === ' ') { e.preventDefault(); setPlaying((p) => !p) }
      else if (e.key === 'ArrowLeft') setPos((p) => Math.max(0, p - 10))
      else if (e.key === 'ArrowRight') setPos((p) => Math.min(dur, p + 10))
      else if (e.key === 'Escape') back()
      else if (e.key === 'f') document.documentElement.requestFullscreen?.().catch(() => undefined)
      wake()
    }
    window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k)
  }, [dur, back, wake])
  const altSources = useMemo(() => (t ? t.sources : []), [t])
  if (!t) return null
  const w = whereOf(t, homes)
  const prov = t.art.framing === 'provisional'
  const pct = (pos / dur) * 100
  const chapters = [12, 27, 41, 58, 73, 88]
  const wide = window.innerWidth > 900
  const tools: Array<[MenuId, string, typeof Stack]> = [['audio', 'Audio', SpeakerHigh], ['subs', 'Subtitles', Subtitles], ['quality', 'Quality', Sliders], ['source', 'Source', Stack], ['connect', 'Connect', Screencast]]
  const uiO = ui || !playing || menu || fail ? 1 : 0
  return (
    <div data-screen-label="Screening" onMouseMove={wake} style={{ position: 'absolute', inset: 0, zIndex: 40, animation: 'cosIn .5s both', cursor: uiO ? 'default' : 'none' }}>
      <div style={{ position: 'absolute', inset: 0, opacity: uiO, transition: 'opacity .45s', background: 'linear-gradient(0deg,rgba(5,5,6,.92),transparent 36%),linear-gradient(180deg,rgba(5,5,6,.7),transparent 22%)', pointerEvents: 'none' }} />
      <div onClick={() => setPlaying((p) => !p)} style={{ position: 'absolute', inset: '80px 0 180px' }} aria-hidden />
      <div style={{ position: 'absolute', left: 24, right: 24, top: 16, display: 'flex', alignItems: 'center', gap: 14, opacity: uiO, transition: 'opacity .45s', pointerEvents: uiO ? 'auto' : 'none' }}>
        <Key variant="icon" aria-label="Back" onClick={back} style={{ width: 40, minHeight: 40, height: 40 }}><CaretLeft size={17} aria-hidden /></Key>
        <div style={{ flex: 1, minWidth: 0 }}><div style={{ font: '600 16px var(--font)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{t.title}</div>
          <div style={{ font: '400 11px var(--mono)', color: 'var(--c-muted)', marginTop: 2, display: 'flex', alignItems: 'center', gap: 6 }}><span className="dot" style={{ background: w.dot }} />{(altSources[src] === 'home' ? 'This Home' : homes.find((h) => h.id === altSources[src])?.name ?? '').toUpperCase()} · {(qual === 'auto' ? 'Auto' : qual).toUpperCase()} · {t.audio.toUpperCase()}</div></div>
        <span className="t-label" style={{ border: '1px solid var(--c-line)', borderRadius: 2, padding: '5px 8px', background: 'rgba(5,5,6,.6)', whiteSpace: 'nowrap', fontSize: 10, color: 'var(--c-attn)' }}>Simulated · still picture · no media is playing</span>
      </div>
      {!playing && !fail && <div style={{ position: 'absolute', left: 24, bottom: 150, animation: 'cosUp .3s both' }}><div className="t-label" style={{ color: 'var(--c-accent)', letterSpacing: '.14em' }}>PAUSED · CH {Math.min(chapters.length + 1, chapters.filter((c) => c < pct).length + 1)}</div><div className="t-display" style={{ fontSize: 'clamp(32px,4.4vw,64px)', marginTop: 10 }}>{t.title}</div></div>}
      {fail && (
        <div role="alertdialog" aria-label="Playback interrupted" style={{ position: 'absolute', left: 24, bottom: 150, width: 'min(400px,calc(100% - 48px))', background: 'var(--c-panel)', border: '1px solid rgba(240,179,94,.4)', borderRadius: 3, padding: '16px 18px', animation: 'cosUp .3s both' }}>
          <div className="t-label" style={{ display: 'flex', alignItems: 'center', gap: 8, color: 'var(--c-attn)' }}><span className="dot" style={{ background: 'var(--c-attn)' }} />Playback interrupted · place kept at {fmt(pos)}</div>
          <div style={{ font: '500 18px/1.25 var(--font)', marginTop: 10 }}>{homes.find((h) => h.id === altSources[src])?.name ?? 'This Home'} stopped responding.</div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 14 }}>
            {altSources.length > 1 && <Key variant="primary" style={{ flexDirection: 'column', alignItems: 'flex-start', padding: '11px 14px', height: 'auto' }} onClick={() => { setSrc((src + 1) % altSources.length); setFail(false); say('Continued from the same cut at ' + fmt(pos)) }}>
              <span style={{ font: '700 14px var(--font)' }}>Continue from {altSources[(src + 1) % altSources.length] === 'home' ? 'This Home' : homes.find((h) => h.id === altSources[(src + 1) % altSources.length])?.name}</span><span style={{ font: '500 11px var(--font)', marginTop: 2 }}>SAME CUT · {t.quality}</span></Key>}
            <div style={{ display: 'flex', gap: 8 }}><Key style={{ flex: 1 }} onClick={() => { setFail(false); say('Reconnected · resumed') }}>Try again</Key><Key style={{ flex: 1 }} onClick={back}>Stop</Key></div>
            <div className="muted" style={{ fontSize: 12, lineHeight: 1.45 }}>Helix only moves between copies of the same cut. Your place is kept either way.</div></div>
        </div>)}
      {toastText && <div role="status" style={{ position: 'absolute', left: 24, bottom: 136, background: 'var(--c-text)', color: 'var(--c-bg)', borderRadius: 2, padding: '9px 14px', font: '600 13px var(--font)', animation: 'cosUp .25s both' }}>{toastText}</div>}
      <div style={{ position: 'absolute', left: 24, right: 24, bottom: 16, opacity: uiO, transition: 'opacity .45s', pointerEvents: uiO ? 'auto' : 'none' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 14, font: '500 12px var(--mono)' }}>
          <span>{fmt(pos)}</span>
          <div role="slider" tabIndex={0} aria-label="Position" aria-valuemin={0} aria-valuemax={dur} aria-valuenow={Math.round(pos)} aria-valuetext={`${fmt(pos)} of ${fmt(dur)}`}
            onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setPos(((e.clientX - r.left) / r.width) * dur); wake() }}
            onKeyDown={(e) => { if (e.key === 'ArrowLeft') { e.preventDefault(); e.stopPropagation(); setPos((p) => Math.max(0, p - 10)) } if (e.key === 'ArrowRight') { e.preventDefault(); e.stopPropagation(); setPos((p) => Math.min(dur, p + 10)) } }}
            style={{ flex: 1, height: 26, display: 'flex', alignItems: 'center', cursor: 'pointer' }}>
            <div style={{ position: 'relative', flex: 1, height: 2, background: 'rgba(255,255,255,.28)' }}>
              {chapters.map((c) => <div key={c} style={{ position: 'absolute', left: `${c}%`, top: -3, width: 1, height: 8, background: 'rgba(255,255,255,.45)' }} />)}
              <div style={{ position: 'absolute', left: 0, top: 0, bottom: 0, width: `${pct}%`, background: 'var(--c-accent)' }} />
              <div style={{ position: 'absolute', left: `${pct}%`, top: -7, width: 2, height: 16, marginLeft: -1, background: 'var(--c-accent)' }} /></div></div>
          <span className="muted">−{fmt(dur - pos)}</span></div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 8, flexWrap: 'wrap' }}>
          <Key aria-label="Back 10 seconds" style={{ font: '500 13px var(--mono)', padding: '0 12px' }} onClick={() => { setPos((p) => Math.max(0, p - 10)); wake() }}>−10</Key>
          <Key variant="primary" aria-label={playing ? 'Pause' : 'Play'} style={{ width: 64, fontSize: 18 }} onClick={() => { setPlaying(!playing); wake() }}>{playing ? <Pause weight="fill" aria-hidden /> : <Play weight="fill" aria-hidden />}</Key>
          <Key aria-label="Forward 10 seconds" style={{ font: '500 13px var(--mono)', padding: '0 12px' }} onClick={() => { setPos((p) => Math.min(dur, p + 10)); wake() }}>+10</Key>
          {t.seasons && <Key onClick={() => { setPos(0); say('Next episode · simulated') }}><SkipForward aria-hidden />Next episode</Key>}
          <span className="t-label" style={{ marginLeft: 8, whiteSpace: 'nowrap' }}>CH {Math.min(chapters.length + 1, chapters.filter((c) => c < pct).length + 1)} · {['OPENING', 'APPROACH', 'SIGNAL', 'MIDPOINT', 'DESCENT', 'RETURN', 'CLOSING'][Math.min(6, chapters.filter((c) => c < pct).length)]}</span>
          <span style={{ flex: 1 }} />
          {tools.map(([k, l, I]) => <Key key={k} aria-label={l} title={l} pressed={menu === k} onClick={() => setMenu(menu === k ? '' : k)} style={{ padding: '0 12px' }}><I size={17} aria-hidden />{wide && l}</Key>)}
          <Key variant="icon" aria-label="Full screen" style={{ width: 44, height: 44 }} onClick={() => document.documentElement.requestFullscreen?.().catch(() => undefined)}><ArrowsOut size={17} aria-hidden /></Key>
        </div>
      </div>
      {menu === 'audio' && <Menu title="AUDIO" value={aud} onPick={(v) => { setAud(v); say('Audio · ' + v) }} onClose={() => setMenu('')} options={[{ id: 'a0', label: t.audio, note: 'Original' }, { id: 'a1', label: 'Stereo · English', note: 'Compatibility mix' }, { id: 'a2', label: 'Audio description', note: 'Not in this edition', disabled: true }]} />}
      {menu === 'subs' && <Menu title="SUBTITLES" value={sub} onPick={(v) => { setSub(v); say(v === 'off' ? 'Subtitles off' : 'Subtitles · simulated') }} onClose={() => setMenu('')} options={[{ id: 'off', label: 'Off' }, { id: 'en', label: 'English' }, { id: 'enhi', label: 'English (hard of hearing)' }]} foot="Subtitles are matched to this copy of the title." />}
      {menu === 'quality' && <Menu title="QUALITY" value={qual} onPick={(v) => { setQual(v); say('Quality · ' + v) }} onClose={() => setMenu('')} options={[{ id: 'auto', label: 'Auto', note: 'Follows your connection' }, { id: 'original', label: 'Original', note: t.quality }, { id: 'high', label: 'High · 1080p' }, { id: 'balanced', label: 'Balanced · 720p' }]} />}
      {menu === 'source' && <Menu title="SOURCE" value={String(src)} onPick={(v) => { if (v === 'sim') { setFail(true); return } setSrc(+v); say('Switched source at ' + fmt(pos)) }} onClose={() => setMenu('')}
        options={[...altSources.map((sid, i) => ({ id: String(i), label: sid === 'home' ? 'This Home' : homes.find((h) => h.id === sid)?.name ?? sid, note: t.quality })), { id: 'sim', label: 'Simulate an interruption', note: 'Design review only' }].map((o) => o)}
        foot="Helix only moves between copies of the same cut." style={{}} />}
      {menu === 'connect' && <Menu title="PLAY ON" value="here" onPick={(v) => { if (v !== 'here') { nav('/connect-devices') } }} onClose={() => setMenu('')}
        options={[{ id: 'here', label: 'This browser' }, ...s.devices().filter((d) => d.receiver === 'ready').map((d) => ({ id: d.id, label: d.name, note: 'Ready to receive' })), { id: 'cast', label: 'Google Cast', note: 'Not available in this version', disabled: true }]} />}
    </div>)
}
