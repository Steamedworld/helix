// Cinema OS presentation contract.
//
// The presentation layer talks ONLY to `CinemaSource`. The shapes follow the
// existing Helix API (MediaItem / WatchState / Library / Node in @helix/shared)
// so a production adapter can map /api/v1/* responses onto them without any
// change to screens. The only implementation shipped in this campaign stage is
// the demonstration adapter in ../demo, which is excluded from builds that do
// not set VITE_CINEMA_DEMO=1.

export type TitleKind = 'film' | 'series'
export type ArtFraming = 'clean' | 'provisional'
export type SourceId = string // 'home' or a Trusted Home id

export interface Art {
  backdrop: string
  thumb: string
  poster: string | null
  /** clean => full-bleed on the Stage; provisional => blurred fill + 16:9 card */
  framing: ArtFraming
}

export interface Episode {
  /** Present when backed by a real media item; the demo adapter omits it. */
  id?: string
  season: number
  number: number
  title: string
  runtimeMin: number
  /** Viewer's own state for this episode (real adapter only). */
  watched?: boolean
  /** 0..1 of an in-progress episode. */
  fraction?: number
  /** False when no playable copy is reachable. */
  playable?: boolean
}

export interface CinemaTitle {
  id: string
  title: string
  kind: TitleKind
  genre: string
  year: number
  runtimeMin: number
  director: string
  country: string
  /** OKLCH hue 0-360 for the Atmosphere. */
  hue: number
  quality: string
  audio: string
  sources: SourceId[]
  cast: Array<{ name: string; role: string }>
  synopsis: string
  editions?: Array<{ name: string; spec: string }>
  seasons?: Episode[][]
  art: Art
}

/** Mirrors WatchState: position is authoritative; Thread state is derived. */
export type ThreadState = 'saved' | 'on-device' | 'waiting' | 'two-places' | 'watched'

export interface Progress {
  titleId: string
  episode?: { season: number; number: number }
  /** 0..1 */
  fraction: number
  minutesLeft: number
  state: ThreadState
  /** Position of the second place when state === 'two-places' (0..1). */
  secondFraction?: number
  note?: string
}

export interface Home {
  id: SourceId
  name: string
  reachable: boolean
  permission: 'own' | 'play' | 'view' | 'none' | 'legacy'
  status?: 'active' | 'paused' | 'paired' | 'legacy'
  since?: string
  libraries: Array<{ name: string; access: string }>
  sync?: string
  identity?: string
}

export interface Member {
  id: string
  name: string
  role: string
  me?: boolean
}

export interface Collection {
  id: string
  title: string
  type: 'Manual' | 'Smart' | 'Intelligent'
  scope: 'Household' | 'Private'
  rule: string
  titleIds: string[]
}

export interface Device {
  id: string
  name: string
  kind: string
  icon: string
  here?: boolean
  lastSeen: string
  receiver?: 'ready' | 'off' | 'unreachable'
}

export type LeaseState = 'done' | 'active' | 'paused' | 'failed' | 'queued'
export interface Lease {
  deviceId: string
  titleId: string
  episodeLabel?: string
  state: LeaseState
  size: string
  expires: string
  thread: 'local' | 'offline' | 'pending' | 'conflict' | 'complete'
  pct: number
  pct2?: number
  downloadPct?: number
  note: string
  expiring?: boolean
}

export type LaneId = 'continue' | 'nextup' | 'watchlist' | 'foryou' | 'programme' | 'recent' | 'collections' | `collection:${string}` | `because:${string}`
export interface Lane {
  id: LaneId
  label: string
  titleIds: string[]
}

export interface LibraryQuery {
  kind?: TitleKind | 'all'
  genre?: string
  source?: SourceId
  sort?: 'title' | 'year' | 'recent'
  q?: string
  /** Search screen only: let the Home read a discovery request ("grief dramas from the 1990s without war"). Library filters never interpret. */
  interpret?: boolean
  /** Conditions the member removed from an interpreted search, and their adjustments. */
  drop?: string[]
  adjust?: { yearFrom?: number; yearTo?: number; maxMinutes?: number; minMinutes?: number }
}

/** What an interpreted search understood (see the server's interpretation). */
export interface SearchUnderstanding {
  intent: 'known_item' | 'creator' | 'lexical' | 'discovery'
  summary?: string
  understood: Array<{ id: string; kind: string; label: string }>
  removed: string[]
  unsupported: string[]
  notices: string[]
  relaxations: Array<{ drop: string; total: number }>
  busy?: boolean
}

/** Why a title matched a search. `meaning` is an inference by a model, `text` is your words in the catalogue. */
export interface TitleWhy {
  by: Array<'text' | 'meaning'>
  terms: string[]
  /** Interpreted search: one line per understood condition, labelled fact or inferred. */
  reasons?: Array<{ kind: string; text: string; truth: 'fact' | 'inferred' }>
}

export interface DiscoveryState {
  /** How search runs for this member right now. `lexical` is the unchanged classic search. */
  mode: 'lexical' | 'strong' | 'hybrid'
  semantic: boolean
  /** Media Constellations are available to this member (the server has intelligence enabled). */
  constellations?: boolean
  /** Personal Curator is available (the server has intelligence enabled). */
  curator?: boolean
  /** Ask Helix is available (the server has intelligence enabled). */
  ask?: boolean
}

export type HomeState = 'normal' | 'loading' | 'degraded' | 'unreachable' | 'empty'

export interface ActivityEntry {
  when: string
  home: string
  text: string
}

/** Every capability the Cinema OS screens need. Mirrors existing Helix endpoints. */
export interface CinemaSource {
  readonly kind: 'demo' | 'helix'
  readonly label: string
  titles(): CinemaTitle[]
  title(id: string): CinemaTitle | undefined
  library(query: LibraryQuery): CinemaTitle[]
  lanes(): Lane[]
  progress(titleId: string): Progress | undefined
  continueWatching(): Progress[]
  history(): Array<{ titleId: string; when: string; episodeLabel?: string }>
  watchlist(): string[]
  toggleWatchlist(titleId: string): void
  collections(): Collection[]
  homes(): Home[]
  members(): Member[]
  devices(): Device[]
  leases(): Lease[]
  activity(): ActivityEntry[]
  genres(): string[]
  /** Subscribe to mutations (watchlist, progress, state). */
  subscribe(fn: () => void): () => void
  version(): number
  homeState(): HomeState
  setHomeState(s: HomeState): void
  /** Real adapter only: why the Home could not be reached (shown instead of any fallback data). */
  unavailableReason?(): string | undefined
  /** Real adapter only: fetch full detail (credits, seasons, episodes, versions) for a title. Idempotent. */
  ensureTitle?(id: string): Promise<void>
  /** Real adapter only: run a server-side library query; results arrive through subscribe(). */
  ensureLibrary?(query: LibraryQuery): void
  /** Real adapter only: how search runs now, and whether match explanations are available. */
  discovery?(): DiscoveryState
  /** Real adapter only: why a title matched this query (absent in classic search). */
  matchWhy?(query: LibraryQuery, titleId: string): TitleWhy | undefined
  /** Real adapter only: what the Home understood from this search (interpreted queries only). */
  understanding?(query: LibraryQuery): SearchUnderstanding | undefined
  /** Real adapter only: titles like this one, within this member's libraries; ensureSimilar fetches them. */
  similar?(titleId: string): { ids: string[]; method: 'meaning' | 'metadata' | null } | undefined
  ensureSimilar?(titleId: string): void
  /** Real adapter only: load all collections' items. */
  ensureCollections?(): void
  /** Real adapter only: re-read this title's saved place after playback so every surface agrees. */
  refreshProgress?(titleId: string): Promise<void>
  /** Real adapter only: re-run the initial load. */
  reload?(): void
  /** Demo adapter only: sample recent searches. The real adapter keeps none. */
  recentSearches?(): string[]
  /** Real adapter only: the signed-in viewer. */
  viewer?(): { id: string; name: string; role: 'admin' | 'user' } | undefined
}
