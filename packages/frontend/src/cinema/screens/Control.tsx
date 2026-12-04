import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import { Warning, Info } from '@phosphor-icons/react'
import { Mark } from '../components/Mark'
import { useServices } from '../services'

// Helix Control (Precision). Every figure on this surface is a DEMONSTRATION
// value; nothing here is read from a Home. Production wiring maps each section
// to the existing admin/diagnostic endpoints and removes the fixed values.

const W = 'var(--c-text)', M = 'var(--c-muted)', A = 'var(--c-accent)', OK = 'var(--c-ok)', WN = 'var(--c-attn)', BAD = 'var(--c-bad)'
const MONO = "400 13px var(--mono)", TXT = "400 14px var(--font)", B = "600 14px var(--font)"
const LIBS = ['Films', 'Series', 'Documentaries', 'Family archive']

type Seg = { l: string; on: boolean; go: () => void }
interface Cell { t?: string; fg?: string; font?: string; dot?: string; ic?: 'warn'; chip?: boolean; bar?: number; barc?: string; seg?: Seg[] }
type Row = Cell[] | { cells: Cell[]; selected?: boolean; go?: () => void }
interface KeyDef { l: string; go: () => void; pri?: boolean; danger?: boolean }
interface Table { l: string; cols: string; head: string[]; rows: Row[]; keys?: KeyDef[]; note?: string; minW?: number }
interface Stat { k: string; v: string; d?: string; c?: string }
interface Alert { lvl: 1 | 2; t: string; d: string; k: string; go: () => void }
interface Panel { kc: string; kick: string; title: string; body: string; code?: string; keys?: KeyDef[]; steps?: Array<{ n: string; l: string; done: boolean }>; warn?: boolean }
interface Sec { title: string; line: string; intro?: string; stats?: Stat[]; alerts?: Alert[]; panel?: Panel | null; tables?: Table[] }

const c = (t: string, o: Partial<Cell> = {}): Cell => ({ t, fg: W, font: TXT, ...o })
const mu = (t: string) => c(t, { fg: M })
const mo = (t: string, fg?: string) => c(t, { font: MONO, fg: fg ?? M })
const b = (t: string) => c(t, { font: B })
const lb = (t: string, fg?: string) => c(t, { font: '600 12px var(--font)', fg: fg ?? M })
/** Status cell: warnings get an icon, words and a tinted chip; in-progress an accent dot; healthy a muted word with a green dot. */
const st = (t: string, col: string): Cell => {
  const warn = col === WN || col === BAD
  return c(t, { font: '600 12px var(--font)', fg: warn ? col : col === OK || col === M ? M : W, dot: warn ? undefined : col, ic: warn ? 'warn' : undefined, chip: warn })
}
const bar = (n: number, col = A): Cell => ({ bar: n, barc: col })

const NAV: Array<[string, Array<[string, string]>]> = [
  ['', [['overview', 'Overview']]],
  ['LIBRARY', [['libraries', 'Libraries'], ['scanning', 'Scanning'], ['metadata', 'Metadata'], ['collections', 'Collections'], ['storage', 'Storage']]],
  ['PLAYBACK', [['capabilities', 'Playback capabilities'], ['transcoding', 'Transcoding']]],
  ['SHARING', [['homes', 'Trusted Homes'], ['legacy', 'Legacy credential']]],
  ['HOUSEHOLD', [['members', 'Members and permissions'], ['sessions', 'Device sessions']]],
  ['ASSURANCE', [['audit', 'Audit activity'], ['retention', 'Retention'], ['backup', 'Backup and restore'], ['security', 'Security diagnostics']]],
]

export function Control() {
  const go = useNavigate()
  const [sec, setSec] = useState('overview')
  const [vw, setVw] = useState(window.innerWidth)
  const [toast, setToastText] = useState('')
  const [scan, setScan] = useState({ on: false, pct: 0 })
  const [home, setHome] = useState('okafor')
  const [inv, setInv] = useState(0)
  const [flat, setFlat] = useState(false)
  const [legacy, setLegacy] = useState(1)
  const [rot, setRot] = useState(0)
  const [revoked, setRevoked] = useState<Record<string, boolean>>({})
  const [grants, setGrants] = useState<Record<string, Record<string, number>>>({
    nas: { Films: 2, Series: 2, Documentaries: 2, 'Family archive': 0 }, okafor: { Films: 2, Series: 1, Documentaries: 0, 'Family archive': 0 },
    lindqvist: { Films: 0, Series: 0, Documentaries: 1, 'Family archive': 0 }, loft: { Films: 0, Series: 0, Documentaries: 0, 'Family archive': 0 } })
  const [perms, setPerms] = useState<Record<string, Record<string, number>>>({
    Ines: { Films: 3, Series: 3, Documentaries: 3, 'Family archive': 3 }, Tomas: { Films: 3, Series: 3, Documentaries: 2, 'Family archive': 2 }, Guest: { Films: 2, Series: 2, Documentaries: 1, 'Family archive': 0 } })
  const [sess, setSess] = useState<Record<string, boolean>>({})
  const t0 = useRef<number>(); const svc = useServices()
  const say = (t: string) => { setToastText(t); window.clearTimeout(t0.current); t0.current = window.setTimeout(() => setToastText(''), 3400) }
  useEffect(() => { const r = () => setVw(window.innerWidth); window.addEventListener('resize', r); return () => window.removeEventListener('resize', r) }, [])
  useEffect(() => { if (!scan.on) return; return svc.every('scan', () => setScan((s) => (s.pct >= 100 ? { on: false, pct: 100 } : { on: true, pct: Math.min(100, s.pct + 7) }))) }, [scan.on, svc])
  useEffect(() => { if (inv !== 1) return; return svc.after('invitation', () => { setInv(2); setFlat(true); setHome('flat'); setGrants((g) => ({ ...g, flat: { Films: 0, Series: 0, Documentaries: 0, 'Family archive': 0 } })) }) }, [inv, svc])
  useEffect(() => { const k = (e: KeyboardEvent) => { if (e.key === 'Escape') go('/settings') }; window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k) }, [go])

  const seg = (opts: string[], val: number, set: (i: number) => void): Cell => ({ seg: opts.map((l, i) => ({ l, on: val === i, go: () => set(i) })) })
  const key = (l: string, g: () => void, pri?: boolean, danger?: boolean): KeyDef => ({ l, go: g, pri, danger })
  const tbl = (l: string, cols: string, head: string[], rows: Row[], o: { keys?: KeyDef[]; note?: string; minW?: number } = {}): Table => ({ l, cols, head, rows, ...o })
  const stat = (k: string, v: string, d = '', col = W): Stat => ({ k, v, d, c: col })
  const nHomes = 4 + (flat ? 1 : 0) - Object.keys(revoked).length
  const legDone = legacy === 4 || !!revoked.nas
  const loftShared = !!revoked.loft || Object.values(grants.loft).some((v) => v > 0)

  const SEC: Record<string, () => Sec> = {
    overview: () => ({ title: 'Overview', line: 'HELIX 0.4 · WAVE VI · SUPERVISED BETA', intro: 'Everything this Home is doing right now. Nothing here is visible to viewers.',
      stats: [stat('HOME', 'Healthy', 'Reachable on your network', OK), stat('TITLES', '1,284', '4 libraries'), stat('PLAYING NOW', '2', '1 direct · 1 converting'), stat('TRUSTED HOMES', String(nHomes), legDone ? 'all on scoped connections' : '1 needs migration', legDone ? W : WN), stat('DOWNLOADS HELD', '7', 'on 2 devices'), stat('STORAGE', '71%', '5.7 of 8 TB')],
      alerts: [
        ...(legDone ? [] : [{ lvl: 2 as const, t: 'Legacy credential is still active', d: 'Grandad’s NAS still uses the Home-wide token. It opens every library and can’t be limited.', k: 'Review', go: () => setSec('legacy') }]),
        ...(loftShared ? [] : [{ lvl: 1 as const, t: 'Studio Loft has nothing shared with it', d: 'Connected yesterday. It can’t see any titles until you choose a library.', k: 'Share', go: () => { setSec('homes'); setHome('loft') } }]),
        { lvl: 1 as const, t: '14 titles unmatched', d: 'Found in the last scan with no confident metadata match.', k: 'Match', go: () => setSec('metadata') }],
      tables: [
        tbl('ACTIVE PLAYBACK', 'minmax(0,1.4fr) minmax(0,1.6fr) 110px 150px minmax(0,1fr)', ['WHO', 'TITLE', 'DEVICE', 'MODE', 'PROGRESS'], [[b('Ines'), c('Perihelion'), mu('Study · browser'), st('DIRECT PLAY', OK), bar(62)], [b('Tomas'), c('Meridian · S1 E2'), mu('Kitchen tablet'), st('CONVERTING · 1080p', A), bar(48)]]),
        tbl('RECENT ACTIVITY', '90px 150px minmax(0,1fr)', [], [[mo('20:02'), b('Okafor Home'), mu('Catalogue synchronised · 212 titles')], [mo('19:40'), b('Scanner'), mu('Films: 3 added, 0 removed, 1 changed')], [mo('18:12'), b('Ines’s phone'), mu('Download authorised: The Quiet Ledger · High')], [mu('Yesterday'), b('Studio Loft'), mu('Invitation redeemed · relationship created with no grants')]])] }),
    libraries: () => ({ title: 'Libraries', line: '4 LIBRARIES · 1,284 TITLES', intro: 'A library is a folder Helix watches. Who may see, play or download from it is set under Members and Trusted Homes, never here.',
      tables: [tbl('LIBRARIES', 'minmax(0,1.2fr) 90px minmax(0,2fr) 90px 150px 110px', ['NAME', 'KIND', 'FOLDER', 'TITLES', 'LAST SCAN', 'STATE'], [[b('Films'), mu('Films'), mo('/media/films'), mo('842'), mo('Today 19:40'), st('WATCHING', OK)], [b('Series'), mu('Series'), mo('/media/series'), mo('61 · 1,907 eps'), mo('Today 19:40'), st('WATCHING', OK)], [b('Documentaries'), mu('Films'), mo('/media/docs'), mo('318'), mo('Today 19:41'), st('WATCHING', OK)], [b('Family archive'), mu('Personal'), mo('/media/family'), mo('63'), mu('2 days ago'), st('NOT SHARED', M)]],
        { keys: [key('Add a library', () => say('Asks for a name, a kind and a folder on this Home.'), true)], minW: 760, note: 'Removing a library never deletes files. Titles marked missing are kept for 30 days in case the disk returns.' })] }),
    scanning: () => ({ title: 'Scanning', line: scan.on ? 'SCAN RUNNING' : 'IDLE · NEXT SCHEDULED 03:00', intro: 'A scan looks for new, changed and missing files, then reads each file’s real video, audio and subtitle streams.',
      stats: [stat('LAST SCAN', '19:40', '4 min 12 s'), stat('ADDED', '3'), stat('CHANGED', '1', 'size or date differs'), stat('MISSING', '0')],
      tables: [tbl('LIBRARIES', 'minmax(0,1fr) minmax(0,2fr) 150px', ['LIBRARY', 'PROGRESS', 'STATE'], LIBS.map((l, i) => { const p = Math.max(0, Math.min(100, scan.pct * 1.2 - i * 12)); return [b(l), bar(scan.on || scan.pct ? Math.round(p) : 100, scan.on ? A : M), st(scan.on ? (p >= 100 ? 'DONE' : p > 0 ? 'READING FILES' : 'QUEUED') : 'UP TO DATE', scan.on && p < 100 && p > 0 ? A : OK)] }),
        { keys: [scan.on ? key('Cancel scan', () => { setScan({ on: false, pct: 0 }); say('Scan cancelled. Nothing was half-written.') }) : key('Scan now', () => setScan({ on: true, pct: 1 }), true)] }),
        tbl('LAST SCAN · CHANGES', '100px minmax(0,2fr) minmax(0,2fr)', ['CHANGE', 'FILE', 'RESULT'], [[st('ADDED', OK), mo('films/Glasshouse (2024)/Glasshouse.2160p.mkv'), mu('Matched · Glasshouse (2024)')], [st('ADDED', OK), mo('series/Meridian/S01E08.mkv'), mu('Matched · Meridian S1 E8')], [st('ADDED', A), mo('films/untitled_transfer_07.mp4'), mu('No confident match · needs you')], [st('CHANGED', A), mo('films/Night Bus 47 (2023)/NightBus47.mkv'), mu('Re-read streams · downloads of the old file must be re-authorised')]], { minW: 680 })] }),
    metadata: () => ({ title: 'Metadata', line: '14 UNMATCHED · 6 LOCKED FIELDS', intro: 'Helix fills in details from TMDB. Anything you correct by hand is locked, so a later refresh never overwrites it.',
      tables: [tbl('NEEDS A MATCH', 'minmax(0,2fr) minmax(0,1.6fr) 90px 190px', ['FILE', 'BEST GUESS', 'CONFIDENCE', 'ACTION'], [[mo('untitled_transfer_07.mp4'), mu('—'), mu('—'), seg(['Search', 'Keep as is'], -1, (i) => say(i ? 'Kept as a personal recording.' : 'Search by title and year, then choose.'))], [mo('The.Understudy.2020.mkv'), c('The Understudy (2020)'), mo('71%', WN), seg(['Accept', 'Search'], -1, (i) => say(i ? 'Search by title and year.' : 'Matched. Artwork and credits will follow.'))], [mo('low_tide_final.mkv'), c('Low Tide (2021)'), mo('64%', WN), seg(['Accept', 'Search'], -1, (i) => say(i ? 'Search by title and year.' : 'Matched.'))]], { minW: 720 }),
        tbl('CORRECTED BY HAND · LOCKED', 'minmax(0,1.4fr) 110px minmax(0,2fr) 110px', ['TITLE', 'FIELD', 'YOUR VALUE', 'LOCK'], [[b('The Cartographer’s Daughter'), mu('Year'), c('2019'), seg(['Locked'], 0, () => say('Unlocking lets the next refresh replace this value.'))], [b('Summer ’98'), mu('Title'), c('Summer ’98'), seg(['Locked'], 0, () => undefined)], [b('Kite Season'), mu('Genre'), c('Anime'), seg(['Locked'], 0, () => undefined)]], { minW: 640, note: 'Editions are kept apart. Two files are treated as the same cut only when their runtimes agree; otherwise each stays a separate, viewer-chosen edition.' })] }),
    collections: () => ({ title: 'Collections', line: '5 COLLECTIONS · 3 MANUAL · 2 SMART', intro: 'Manual collections are hand-picked. Smart collections follow a rule and update themselves. Each is private to its maker or shared with the household.',
      tables: [tbl('COLLECTIONS', 'minmax(0,1.4fr) 90px 110px minmax(0,2fr) 70px 90px', ['NAME', 'KIND', 'VISIBLE TO', 'RULE', 'TITLES', 'OWNER'], [[b('Cold light'), mu('Manual'), mu('Household'), mu('Hand-picked · ordered'), mo('5'), mu('Ines')], [b('Unwatched under two hours'), mu('Smart'), mu('Private'), mo('unwatched AND kind = film AND runtime < 120'), mo('4'), mu('Ines')], [b('Epics'), mu('Manual'), mu('Household'), mu('Hand-picked'), mo('2'), mu('Tomas')], [b('Animation'), mu('Smart'), mu('Household'), mo('genre = Anime'), mo('2'), mu('Ines')], [b('After midnight'), mu('Manual'), mu('Private'), mu('Hand-picked'), mo('4'), mu('Ines')]],
        { keys: [key('New collection', () => say('Choose manual or smart, then a name and who can see it.'), true)], minW: 760, note: 'On Ambient a household collection can be shown as a Programme: the same collection, presented in order as an evening.' })] }),
    storage: () => ({ title: 'Storage', line: '5.7 OF 8 TB USED', stats: [stat('MEDIA', '5.52 TB', 'never modified by Helix'), stat('PREPARED DOWNLOADS', '11.4 GB', 'of a 20 GB budget'), stat('ARTWORK CACHE', '3.1 GB'), stat('DATABASE', '212 MB', 'last backup 02:00')],
      tables: [tbl('VOLUMES', 'minmax(0,1fr) minmax(0,2fr) 130px 120px', ['VOLUME', 'USE', 'FREE', 'STATE'], [[mo('/media'), bar(71), mo('2.3 TB'), st('HEALTHY', OK)], [mo('/var/helix'), bar(38), mo('148 GB'), st('HEALTHY', OK)]]),
        tbl('PREPARED DOWNLOAD COPIES', 'minmax(0,1.6fr) 110px 90px 130px 150px', ['TITLE', 'TIER', 'SIZE', 'IN USE BY', 'STATE'], [[b('Harbour Line · S1 E3'), mu('Storage saver'), mo('412 MB'), mu('Ines’s phone'), st('HELD BY A DOWNLOAD', OK)], [b('The Quiet Ledger'), mu('High'), mo('5.1 GB'), mu('Ines’s phone'), st('HELD BY A DOWNLOAD', OK)], [b('Kite Season'), mu('Storage saver'), mo('690 MB'), mu('—'), st('IDLE · REMOVED IN 31 H', M)], [b('Glasshouse'), mu('Balanced'), mu('—'), mu('Kitchen tablet'), st('PREPARING · 64%', A)]], { minW: 700, note: 'One copy is prepared at a time. Idle copies are removed after 48 hours; a copy a device still holds is never removed. Originals are never touched.' })] }),
    capabilities: () => ({ title: 'Playback capabilities', line: 'FFMPEG 8 · SOFTWARE ENCODING', intro: 'What this Home can do when a device can’t play a file as it is.',
      stats: [stat('DIRECT PLAY', 'Yes', 'byte-range streaming', OK), stat('REMUX', 'Yes', 'container change only', OK), stat('CONVERT VIDEO', 'Software', 'no hardware encoder found', WN), stat('HDR TO SDR', 'Yes', 'tone-mapping filter found', OK)],
      tables: [tbl('DETECTED', 'minmax(0,1.4fr) 130px minmax(0,2.4fr)', ['CAPABILITY', 'STATE', 'DETAIL'], [[b('Hardware acceleration'), st('NOT FOUND', WN), mu('No /dev/dri and no NVIDIA device. Conversions use the processor.')], [b('Subtitle burn-in'), st('AVAILABLE', OK), mu('Used for picture-based subtitles when a device asks.')], [b('Audio conversion'), st('AVAILABLE', OK), mu('AC-3, DTS and TrueHD to AAC; the chosen track is honoured.')], [b('Text subtitles'), st('AVAILABLE', OK), mu('Delivered as WebVTT, including for downloads.')]], { minW: 620 })] }),
    transcoding: () => ({ title: 'Transcoding', line: '1 RUNNING · 1 PREPARING', intro: 'Live conversions for streaming, and copies being prepared for download. Limits protect the Home from being asked to do too much at once.',
      stats: [stat('PROCESSOR', '58%', '4 of 8 cores busy'), stat('LIVE CONVERSIONS', '1 of 2'), stat('DOWNLOAD PREPARATION', '1 of 1', '4 h time limit')],
      tables: [tbl('JOBS', 'minmax(0,1.5fr) 120px minmax(0,1.4fr) minmax(0,1.4fr) 90px', ['TITLE', 'KIND', 'FROM → TO', 'PROGRESS', 'SPEED'], [[b('Meridian · S1 E2'), mu('Live stream'), mo('HEVC 2160p HDR → H.264 1080p'), bar(48), mo('1.4×')], [b('Glasshouse'), mu('For download'), mo('HEVC 2160p HDR → H.264 720p'), bar(64), mo('0.9×')]], { minW: 720, note: 'Seeking in a converted stream restarts it at the new place. Subtitles are shifted to match.' })] }),
    homes: () => {
      const HM: Record<string, [string, string]> = { okafor: ['Okafor Home', 'Mar 2025'], lindqvist: ['Lindqvist Home', 'Aug 2025'], loft: ['Studio Loft', 'Yesterday'], nas: ['Grandad’s NAS', '2023'], ...(flat ? { flat: ['Harbour Flat', 'Just now'] as [string, string] } : {}) }
      const hk = Object.keys(HM).filter((k) => !revoked[k]); const sel = hk.includes(home) ? home : hk[0]; const g = grants[sel]; const isLegacy = sel === 'nas' && legacy < 4
      const sum = (k: string): [string, string] => { if (k === 'nas' && legacy < 4) return ['EVERYTHING · UNSCOPED', WN]; const n = Object.values(grants[k]).filter((x) => x > 0).length; return n ? [`${n} OF 4 LIBRARIES`, 'var(--c-remote)'] : ['NOTHING SHARED', M] }
      const INV: Array<Panel | null> = [null,
        { kc: A, kick: 'STEP 1 OF 2 · CONNECT', title: 'Send this invitation to the other Home’s owner', body: 'It can be used once and expires in 24 hours. Accepting it connects the two Homes and nothing more: they will see no titles until you choose a library below.', code: 'helix-invite · ALDR-7Q2M-K9XD-44TP (demonstration code)', keys: [key('Copy', () => say('Copied.')), key('Cancel invitation', () => setInv(0))] },
        { kc: OK, kick: 'STEP 2 OF 2 · AUTHORISE', title: '“Harbour Flat” accepted. It can’t see anything yet.', body: 'Choose what to share in the table below. You can change or withdraw it at any time; access stops on their very next request.', keys: [key('Done', () => setInv(0), true)] }]
      const t1 = tbl('CONNECTED HOMES', 'minmax(0,1.3fr) 110px minmax(0,1.3fr) minmax(0,1.3fr)', ['HOME', 'SINCE', 'CONNECTION', 'YOU SHARE'], hk.map((k) => ({ selected: k === sel, go: () => setHome(k), cells: [b(HM[k][0]), mu(HM[k][1]), st(k === 'nas' && legacy < 4 ? 'LEGACY TOKEN' : 'CONNECTED', k === 'nas' && legacy < 4 ? WN : OK), lb(sum(k)[0], sum(k)[1])] })), { keys: [key('Invite a Home', () => setInv(1), true)], minW: 620 })
      const t2 = isLegacy
        ? tbl('GRANDAD’S NAS · WHAT IT CAN REACH', 'minmax(0,1fr) minmax(0,2fr)', [], [[b('Every library on this Home'), mu('It holds the old Home-wide token, which can’t be limited per Home or per library.')]], { keys: [key('Open legacy retirement', () => setSec('legacy'), true)], minW: 420 })
        : tbl(`${HM[sel][0].toUpperCase()} · SOURCE-SIDE GRANTS`, 'minmax(0,.8fr) 360px minmax(0,1.4fr)', ['YOUR LIBRARY', 'THEY MAY', 'WHAT THAT MEANS'], LIBS.map((l) => [b(l), seg(['Not shared', 'Browse only', 'Browse and play'], g[l], (i) => setGrants((p) => ({ ...p, [sel]: { ...p[sel], [l]: i } }))), mu(['The library doesn’t exist as far as they can tell.', 'They see titles, artwork and file facts. They can’t play.', 'They can also stream and exchange watch progress.'][g[l]])]), { minW: 600, note: 'Downloads are never offered to another Home. Withdrawing a grant removes those titles from their library at their next synchronisation.' })
      const t3 = isLegacy ? null : tbl(`${HM[sel][0].toUpperCase()} · RELATIONSHIP CREDENTIAL`, 'minmax(0,1fr) minmax(0,1.6fr)', [], [[mu('State'), st(['CONNECTION CREDENTIAL ACTIVE', 'ROTATION IN PROGRESS · OLD ONE STILL WORKS', 'CONNECTION CREDENTIAL ACTIVE · RENEWED JUST NOW'][rot], rot === 1 ? A : OK)], [mu('Progress exchange'), c(sel === 'okafor' ? 'On · both Homes agreed' : 'Off')], [mu('Who their members appear as'), c(sel === 'okafor' ? 'An anonymous code per member' : 'One anonymous code for the whole Home')]],
        { minW: 480, keys: [key('Rotate credential', () => { setRot(1); svc.after('rotation', () => setRot(2)) }), key('Revoke connection', () => { setRevoked((p) => ({ ...p, [sel]: true })); say('Revoked. Its credential is cleared and every grant removed. A new invitation is the only way back.') }, false, true)], note: 'Rotation never switches off the old credential until the new one is proven, within 15 minutes. Revoking stops new requests at once; it can’t recall what was already sent.' })
      return { title: 'Trusted Homes', line: `${hk.length} CONNECTED`, intro: 'Connecting a Home and sharing a library with it are separate decisions. This page is about what your Home gives to others; what others give you is theirs to decide.', panel: INV[inv], tables: [t1, t2, ...(t3 ? [t3] : [])] }
    },
    legacy: () => {
      const L = legacy; const ST = ['not_needed', 'in_progress', 'ready_to_retire', 'retired_unverified', 'complete'][L]
      const steps = [['1', 'Re-invite each legacy Home', L >= 2], ['2', 'Each uses its new connection once', L >= 2], ['3', 'Retire the Home-wide token', L >= 3], ['4', 'Prove the old token is refused', L >= 4]] as Array<[string, string, boolean]>
      const keys: KeyDef[][] = [[], [key('Demo · NAS uses its new connection', () => setLegacy(2)), key('Retire anyway…', () => say('Refused unless you name each Home you are knowingly disconnecting.'), false, true)], [key('Retire the Home-wide token', () => setLegacy(3), true)], [key('Verify with the old token', () => setLegacy(4), true)], [key('Start again (demo)', () => setLegacy(1))]]
      return { title: 'Legacy credential', line: `STATE · ${ST.toUpperCase()}`, intro: 'Early connections used one Home-wide token. Whoever holds it reaches every library, and it can’t be limited or withdrawn for one Home. Retiring it is deliberate and checked.',
        panel: { kc: L === 4 ? OK : WN, warn: L !== 4, kick: L === 4 ? 'COMPLETE' : 'ACTION NEEDED', steps: steps.map(([n, l, d]) => ({ n: `STEP ${n}`, l, done: d })),
          title: ['', 'One Home still depends on the old token', 'Every legacy Home has a working replacement', 'Retired, but not yet proven', 'The Home-wide token is retired and proven refused'][L],
          body: ['', 'Grandad’s NAS has been sent a new invitation but hasn’t used it yet. Retiring now would disconnect it.', 'You can retire the token. Homes on scoped connections keep working throughout.', 'Paste the old token once so Helix can confirm it no longer opens anything. It is compared only, never stored.', 'Recorded with the date and counts only.'][L], keys: keys[L] },
        tables: [tbl('HOMES STILL USING IT', 'minmax(0,1.2fr) minmax(0,1.6fr) minmax(0,1.4fr)', ['HOME', 'WHAT IT CAN REACH', 'REPLACEMENT'], [[b('Grandad’s NAS'), mu('Every library on this Home'), st(L >= 2 ? 'VERIFIED · USED ONCE' : 'INVITED · NOT YET USED', L >= 2 ? OK : WN)]], { minW: 560, note: 'Library grants are never added automatically during migration. After any database restore, review this page: a restore can bring a retired credential back.' })] }
    },
    members: () => ({ title: 'Members and permissions', line: '3 MEMBERS', intro: 'Each member has their own place, Watchlist and downloads. Playing never implies downloading; download is its own permission and is off unless you grant it.',
      tables: Object.keys(perms).map((m) => tbl(m.toUpperCase() + (m === 'Ines' ? ' · OWNER' : ''), 'minmax(0,1fr) 420px', ['LIBRARY', 'MAY'], LIBS.map((l) => [b(l), m === 'Ines' ? lb('EVERYTHING · OWNER') : seg(['Hidden', 'View', 'Play', 'Play + download'], perms[m][l], (i) => setPerms((p) => ({ ...p, [m]: { ...p[m], [l]: i } })))]),
        { minW: 560, note: m === 'Guest' ? 'Withdrawing download stops new transfers and renewals at once. A device that is offline keeps what it has until its permission runs out, at most 14 days.' : '' })) }),
    sessions: () => {
      const DV = [['Study · browser', 'Ines', 'Browser', 'Now', '—'], ['Ines’s phone', 'Ines', 'Android phone', '12 min ago', '5 held'], ['Kitchen tablet', 'Tomas', 'Fire tablet', 'Yesterday', '2 held'], ['Living room TV', 'Ines', 'Android TV · receiver on', 'Now', '—'], ['Bedroom TV', 'Ines', 'Android TV', '3 days ago', '—']].filter((d) => !sess[d[0]])
      return { title: 'Device sessions', line: `${DV.length} SIGNED IN`, intro: 'Every device signs in separately, so you can end one without touching the others.',
        tables: [tbl('SESSIONS', 'minmax(0,1.3fr) 90px minmax(0,1.3fr) 110px 90px 110px', ['DEVICE', 'MEMBER', 'KIND', 'LAST SEEN', 'DOWNLOADS', ''], DV.map((d) => [b(d[0]), mu(d[1]), mu(d[2]), mu(d[3]), mu(d[4]), { seg: [{ l: 'End session', on: false, go: () => { setSess((p) => ({ ...p, [d[0]]: true })); say('Session ended. ' + (d[4] !== '—' ? 'Its downloads stop renewing; copies already on it remain until they expire.' : 'It must sign in again.')) } }] }]),
          { minW: 740, note: 'Ending a session doesn’t cut a stream already in progress for up to four hours, and can’t erase downloads from a device that is offline.', keys: [key('Pair a television', () => say('Enter the code shown on the television.'), true)] }),
        tbl('DOWNLOAD AUTHORISATIONS', 'minmax(0,1.4fr) 110px 110px 110px 130px', ['TITLE', 'DEVICE', 'TIER', 'RENEWS BY', 'STATE'], [[b('Perihelion'), mu('Ines’s phone'), mu('Original'), mo('12 Dec'), st('LIVE', OK)], [b('The Quiet Ledger'), mu('Ines’s phone'), mu('High'), mu('—'), st('TRANSFERRING', A)], [b('Kite Season'), mu('Kitchen tablet'), mu('Storage saver'), mo('3 Dec'), st('EXPIRING', WN)], [b('Meridian · S1 E2'), mu('Kitchen tablet'), mu('Original'), mo('10 Dec'), st('LIVE', OK)]], { minW: 640 })] }
    },
    audit: () => ({ title: 'Audit activity', line: 'LAST 30 DAYS · 412 EVENTS', intro: 'A record of decisions about access. It never contains passwords, tokens, file paths or what was watched.',
      tables: [tbl('EVENTS', '110px 170px minmax(0,1.2fr) minmax(0,2fr)', ['WHEN', 'EVENT', 'WHO', 'DETAIL'], [[mo('Today 18:12'), mo('download_authorized', W), mu('Ines · phone'), mu('Films · tier high')], [mo('Today 09:30'), mo('sharing_access_denied', WN), mu('Lindqvist Home'), mu('Surface: stream · library not shared for playback')], [mu('Yesterday'), mo('invitation_redeemed', W), mu('Studio Loft'), mu('Relationship created with no grants')], [mo('12 Nov'), mo('credential_rotated', W), mu('Okafor Home'), mu('Confirmed inside the 15-minute window')], [mo('9 Nov'), mo('device_session_revoked', W), mu('Ines'), mu('Old phone')], [mo('2 Nov'), mo('library_grant_changed', W), mu('Ines'), mu('Okafor Home · Series · browse only')]], { minW: 700, keys: [key('Export', () => say('Exports as CSV.'))] })] }),
    retention: () => ({ title: 'Retention', line: 'PRUNED DAILY', intro: 'How long Helix keeps records before removing them. Pruning is by age only.',
      tables: [tbl('WHAT IS KEPT', 'minmax(0,1.6fr) 130px minmax(0,2fr)', ['RECORD', 'KEPT FOR', 'NOTE'], [[b('Audit events'), mo('90 days'), mu('')], [b('Progress sent to other Homes'), mo('30 days'), mu('Only finished or abandoned deliveries; waiting ones are never pruned.')], [b('Progress received from other Homes'), mo('365 days'), mu('Stored against anonymous codes, never names.')], [b('Missing titles'), mo('30 days'), mu('In case a disk comes back.')], [b('Idle prepared download copies'), mo('48 hours'), mu('Failed ones after 1 hour.')]], { minW: 620 })] }),
    backup: () => ({ title: 'Backup and restore', line: 'LAST BACKUP 02:00', intro: 'Helix backs up its database, not your media. This page is guidance; restoring is done on the Home itself.',
      stats: [stat('LAST BACKUP', '02:00', '212 MB · verified', OK), stat('KEPT', '14', 'daily copies')],
      panel: { kc: WN, warn: true, kick: 'BEFORE YOU RESTORE', title: 'A restore brings back the past, including access you have since removed', body: 'A connection revoked after the backup becomes valid again, rotated credentials revert, and ended device sessions return. After any restore, review Trusted Homes, Legacy credential and Device sessions before going back online.', keys: [key('Open the restore checklist', () => say('Stop the Home · restore the file · start offline · review access · reconnect.'))] },
      tables: [tbl('BACKUPS', '150px 110px minmax(0,1fr)', ['TAKEN', 'SIZE', 'STATE'], [[mo('Today 02:00'), mo('212 MB'), st('VERIFIED · OPENS CLEANLY', OK)], [mo('Yesterday 02:00'), mo('211 MB'), st('VERIFIED', OK)], [mo('29 Nov 02:00'), mo('209 MB'), st('VERIFIED', OK)]], { minW: 460, keys: [key('Back up now', () => say('Backup started.'), true)], note: 'Upgrades have been rehearsed on synthetic Homes only. Try an upgrade on a copy of your own database first.' })] }),
    security: () => ({ title: 'Security diagnostics', line: legDone ? '8 CHECKS · NO WARNINGS' : '8 CHECKS · 1 WARNING',
      tables: [tbl('CHECKS', 'minmax(0,1.6fr) 130px minmax(0,2.4fr)', ['CHECK', 'RESULT', 'DETAIL'], [[b('HTTPS for remote access'), st('PASS', OK), mu('Certificate valid for 61 days.')], [b('Legacy Home-wide token'), legDone ? st('PASS', OK) : st('WARNING', WN), mu(legDone ? 'Retired and proven refused.' : 'Still active. One Home depends on it.')], [b('Signed stream links'), st('PASS', OK), mu('Expire after 4 hours; re-checked on every request for shared libraries.')], [b('Secrets in logs'), st('PASS', OK), mu('Tokens and invitation material are redacted.')], [b('Member identity secret'), st('PASS', OK), mu('Set. No previous secret pending.')], [b('Download encryption'), st('ON DEVICES', M), mu('Media is encrypted on each device. That is protection at rest, not copy protection, and a disconnected device can’t be wiped.')], [b('Google Cast'), st('NOT CONFIGURED', M), mu('Blocked until an Application ID is registered by you. Nothing depends on it.')], [b('DLNA'), st('DEFERRED', M), mu('Not offered: it can’t be made safe yet.')]], { minW: 680 })] }),
  }
  const S = (SEC[sec] ?? SEC.overview)()
  const wide = vw >= 820
  const flag: Record<string, boolean> = { legacy: !legDone }
  const flatNav = NAV.flatMap((g) => g[1])

  const KeyBtn = ({ k, small }: { k: KeyDef; small?: boolean }) => (
    <button onClick={k.go} style={{ height: small ? 36 : 36, minHeight: 36, padding: '0 14px', border: `1px solid ${k.pri ? A : k.danger ? 'rgba(232,128,111,.5)' : 'var(--c-line)'}`, borderRadius: 2, background: k.pri ? A : 'transparent', color: k.pri ? 'var(--c-on-accent)' : k.danger ? BAD : W, font: '600 13px var(--font)' }}>{k.l}</button>)
  const renderCell = (cell: Cell, i: number): ReactNode => (
    <span key={i} style={{ minWidth: 0, display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', color: cell.fg, font: cell.font }}>
      {cell.dot && <span className="dot" style={{ background: cell.dot }} />}
      {cell.bar != null && <span style={{ flex: 1, height: 4, background: 'rgba(255,255,255,.1)' }} role="progressbar" aria-valuenow={cell.bar} aria-valuemin={0} aria-valuemax={100}><span style={{ display: 'block', height: '100%', width: `${cell.bar}%`, background: cell.barc, transition: 'width .5s linear' }} /></span>}
      {cell.t && <span style={{ minWidth: 0, display: 'inline-flex', alignItems: 'center', gap: 6, background: cell.chip ? 'var(--c-attn-chip)' : 'transparent', padding: cell.chip ? '3px 8px' : 0, borderRadius: 2, overflowWrap: (cell.t.length > 24 && cell.font === MONO ? 'anywhere' : 'break-word') }}>{cell.ic === 'warn' && <Warning size={15} aria-hidden style={{ flex: 'none' }} />}{cell.t}</span>}
      {cell.seg?.map((g) => <button key={g.l} onClick={(e) => { e.stopPropagation(); g.go() }} aria-pressed={g.on} style={{ height: 36, padding: '0 10px', border: `1px solid ${g.on ? A : 'var(--c-line)'}`, borderRadius: 2, background: g.on ? A : 'transparent', color: g.on ? 'var(--c-on-accent)' : M, font: '600 12px var(--font)' }}>{g.l}</button>)}
    </span>)

  return (
    <div data-screen-label="Helix Control" style={{ position: 'absolute', inset: 0, zIndex: 70, background: '#070709', display: 'flex', overflow: 'auto', animation: 'cosIn .3s both' }}>
      {wide && (
        <nav aria-label="Helix Control" style={{ flex: 'none', width: 228, borderRight: '1px solid var(--c-line)', background: 'var(--c-bg)', padding: '18px 0', position: 'sticky', top: 0, height: '100vh', overflowY: 'auto' }}>
          <div style={{ padding: '0 18px 16px' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}><Mark scale={23 / 52} /><span style={{ font: '500 11px var(--font)', letterSpacing: '.42em' }}>HELIX</span></div>
            <div style={{ font: '300 24px var(--font)', letterSpacing: '-.02em', marginTop: 6 }}>Control</div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, font: '500 13px var(--font)', color: M, marginTop: 8 }}><span className="dot" style={{ background: OK }} />Alder Row · owner: Ines</div>
          </div>
          {NAV.map(([l, items]) => (
            <div key={l || 'top'}>{l && <div className="t-label" style={{ padding: '16px 18px 6px', letterSpacing: '.12em' }}>{l}</div>}
              {items.map(([k, n]) => (
                <button key={k} onClick={() => setSec(k)} aria-current={sec === k ? 'page' : undefined} style={{ display: 'flex', alignItems: 'center', width: '100%', height: 44, padding: '0 18px', border: 0, borderLeft: `2px solid ${sec === k ? A : 'transparent'}`, background: sec === k ? 'rgba(255,255,255,.06)' : 'none', color: sec === k ? W : M, font: '500 14px var(--font)', textAlign: 'left' }}>
                  <span style={{ flex: 1 }}>{n}</span>{flag[k] && <Warning size={16} color={WN} aria-label="Needs attention" />}</button>))}</div>))}
          <div style={{ padding: '20px 18px 0', fontSize: 12, color: M, lineHeight: 1.5 }}>Only the Home’s owner sees Control. Viewers never do.<br />
            <button onClick={() => go('/')} style={{ marginTop: 8, border: 0, background: 'none', color: A, font: '600 11px var(--font)', letterSpacing: '.08em', padding: 0, minHeight: 44 }}>← BACK TO HELIX</button></div>
        </nav>)}
      <section aria-label="Helix Control content" style={{ flex: 1, minWidth: 0, padding: '22px 28px 60px' }}>
        {!wide && <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 16 }}><span className="t-label" style={{ letterSpacing: '.2em' }}>HELIX CONTROL</span>
          <select value={sec} onChange={(e) => setSec(e.target.value)} aria-label="Section" style={{ flex: 1, height: 44, border: '1px solid var(--c-line)', borderRadius: 2, background: '#131315', color: W, padding: '0 8px', font: '500 13px var(--font)' }}>{flatNav.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></div>}
        <div style={{ display: 'flex', alignItems: 'baseline', gap: 14, flexWrap: 'wrap' }}><h1 style={{ margin: 0, font: '300 30px var(--font)', letterSpacing: '-.03em' }}>{S.title}</h1><span className="t-label">{S.line}</span><span className="t-label" style={{ fontSize: 10, color: WN, border: '1px solid var(--c-attn-line)', padding: '1px 5px', borderRadius: 2 }}>Demonstration values</span></div>
        {S.intro && <p style={{ margin: '8px 0 0', fontSize: 15, color: M, lineHeight: 1.5, maxWidth: 720 }}>{S.intro}</p>}
        {S.alerts && S.alerts.length > 0 && (
          <div role="list" aria-label="Needs attention" style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 18 }}>
            {S.alerts.map((a) => { const act = a.lvl === 2; return (
              <div role="listitem" key={a.t} style={{ display: 'flex', alignItems: 'center', gap: 14, flexWrap: 'wrap', padding: '14px 16px', border: `1px solid ${act ? 'var(--c-attn-line)' : 'var(--c-line)'}`, borderRadius: 3, background: act ? 'var(--c-attn-fill)' : 'var(--c-panel)' }}>
                {act ? <Warning size={22} color={WN} style={{ flex: 'none' }} aria-hidden /> : <Info size={22} color={M} style={{ flex: 'none' }} aria-hidden />}
                <div style={{ flex: '1 1 320px', minWidth: 0 }}><div style={{ font: '700 11px var(--font)', letterSpacing: '.1em', color: act ? WN : M }}>{act ? 'ACTION NEEDED' : 'TO REVIEW'}</div><div style={{ font: '600 16px/1.3 var(--font)', marginTop: 3 }}>{a.t}</div><div style={{ fontSize: 14, color: M, marginTop: 2, lineHeight: 1.45 }}>{a.d}</div></div>
                <button onClick={a.go} style={{ flex: 'none', height: 44, padding: '0 16px', border: `1px solid ${act ? WN : 'var(--c-line)'}`, borderRadius: 2, background: act ? WN : 'transparent', color: act ? 'var(--c-on-accent)' : W, font: '600 14px var(--font)' }}>{a.k}</button>
              </div>) })}
          </div>)}
        {S.stats && S.stats.length > 0 && (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(170px,1fr))', gap: 1, background: 'var(--c-line)', border: '1px solid var(--c-line)', borderRadius: 3, overflow: 'hidden', marginTop: 18 }}>
            {S.stats.map((x) => <div key={x.k} style={{ background: 'var(--c-inspector)', padding: '14px 16px' }}><div className="t-label" style={{ letterSpacing: '.1em' }}>{x.k}</div><div style={{ font: '300 28px var(--font)', letterSpacing: '-.02em', marginTop: 6, color: x.c }}>{x.v}</div><div style={{ fontSize: 13, color: M, marginTop: 2 }}>{x.d}</div></div>)}
          </div>)}
        {S.panel && (
          <div style={{ marginTop: 18, padding: '18px 20px', border: `1px solid ${S.panel.warn ? 'rgba(240,179,94,.4)' : 'var(--c-line)'}`, borderRadius: 3, background: S.panel.warn ? 'rgba(240,179,94,.07)' : 'var(--c-panel)', animation: 'cosUp .25s both' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, font: '700 11px var(--font)', letterSpacing: '.1em', color: S.panel.kc }}>{S.panel.warn && <Warning size={16} aria-hidden />}{S.panel.kick}</div>
            <div style={{ font: '500 20px/1.25 var(--font)', marginTop: 8 }}>{S.panel.title}</div>
            <div style={{ fontSize: 14, color: M, marginTop: 6, lineHeight: 1.5, maxWidth: 760 }}>{S.panel.body}</div>
            {S.panel.code && <div style={{ marginTop: 14, padding: '12px 14px', border: '1px dashed var(--c-line)', borderRadius: 2, font: '500 15px var(--mono)', letterSpacing: '.06em', wordBreak: 'break-all' }}>{S.panel.code}</div>}
            {S.panel.steps && <div style={{ display: 'flex', marginTop: 16, flexWrap: 'wrap' }}>{S.panel.steps.map((p) => <div key={p.n} style={{ flex: '1 1 150px', padding: '10px 12px 10px 0', borderTop: `2px solid ${p.done ? OK : 'var(--c-dim)'}` }}><div style={{ font: '600 11px var(--font)', letterSpacing: '.1em', color: p.done ? OK : 'var(--c-dim)' }}>{p.n}{p.done ? ' · DONE' : ''}</div><div style={{ fontSize: 13, marginTop: 4, color: p.done ? W : M }}>{p.l}</div></div>)}</div>}
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 14 }}>{S.panel.keys?.map((k) => <KeyBtn key={k.l} k={k} />)}</div>
          </div>)}
        {S.tables?.map((t) => (
          <div key={t.l}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginTop: 26, paddingBottom: 8, borderBottom: '1px solid var(--c-line)' }}><span className="t-label" style={{ flex: 1, letterSpacing: '.12em' }}>{t.l}</span>{t.keys?.map((k) => <KeyBtn key={k.l} k={k} small />)}</div>
            <div style={{ overflowX: 'auto' }}><div style={{ minWidth: Math.min(t.minW ?? 520, 520) }} role="table" aria-label={t.l}>
              {t.head.length > 0 && <div role="row" style={{ display: 'grid', gridTemplateColumns: t.cols, gap: 14, padding: 8, font: '600 11px var(--font)', letterSpacing: '.1em', color: 'var(--c-muted)' }}>{t.head.map((h, i) => <span key={i} role="columnheader">{h}</span>)}</div>}
              {t.rows.map((r, i) => { const row = Array.isArray(r) ? { cells: r } as { cells: Cell[]; selected?: boolean; go?: () => void } : r
                return <div key={i} role="row" onClick={row.go} style={{ display: 'grid', gridTemplateColumns: t.cols, gap: 14, alignItems: 'center', minHeight: 44, padding: 8, borderTop: '1px solid rgba(255,255,255,.09)', fontSize: 14, background: row.selected ? 'rgba(255,255,255,.06)' : 'transparent', cursor: row.go ? 'pointer' : 'default' }}>{row.cells.map(renderCell)}</div> })}
            </div></div>
            {t.note && <div style={{ fontSize: 13, color: M, marginTop: 10, lineHeight: 1.5, maxWidth: 760 }}>{t.note}</div>}
          </div>))}
        {toast && <div role="status" style={{ position: 'fixed', left: '50%', transform: 'translateX(-50%)', bottom: 24, background: W, color: 'var(--c-bg)', borderRadius: 2, padding: '10px 16px', font: '600 13px var(--font)', animation: 'cosUp .25s both', maxWidth: 'calc(100% - 40px)' }}>{toast}</div>}
      </section>
    </div>)
}
