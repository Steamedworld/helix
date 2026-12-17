import { apiFetch } from './client'
import type { ItemCard } from './library'

/**
 * Wave XI-C..F member experiences over a verified cultural package. Every route answers 404 while the Cultural Bridge is
 * off or culture is withheld; the screens then show nothing cultural at all. Text is what the publisher's signed package
 * says; Helix generates, translates and scores none of it. Availability is decided by the Home inside the member's own
 * libraries, and has three values only.
 */
export type CulturalAvailability = 'available' | 'unknown' | 'not_in_libraries'
export const AVAILABILITY_TEXT: Record<CulturalAvailability, string> = {
  available: 'In your Home',
  unknown: 'Can’t tell right now',
  not_in_libraries: 'Not in your libraries',
}
export interface CulturalSource { generation: number; asOf: string | null; ageDays: number | null; mayBeOutdated: boolean; note: string }
export interface CulturalAttribution { required: true; producerName: string; statement: string; url?: string }
export interface Outbound { url: string; label: string }
export interface WorkBrief { id: string; title: string; year?: number; family: string; format: string; redirectedFrom?: string }
export interface EntityBrief { id: string; kind: string; name: string; startYear?: number; endYear?: number }
export interface Availability { state: CulturalAvailability; items: string[]; reason?: string }

export interface CulturalStatusData { available: true; attribution: CulturalAttribution; source: CulturalSource; outbound: Outbound | null; pathways: number }
export interface PathwaySummary { id: string; title: string; summary?: string; difficulty?: string; stops: number }
export type PathwayStep =
  | { id: string; position: number; type: 'work'; work: WorkBrief; availability: Availability; narration?: string }
  | { id: string; position: number; type: 'entity'; entity: EntityBrief; narration?: string }
  | { id: string; position: number; type: 'section'; title: string; narration?: string }
  | { id: string; position: number; type: 'pause' | 'note'; narration: string }
interface Sourced { attribution: CulturalAttribution; source: CulturalSource; outbound: Outbound | null }
export interface PathwayData extends Sourced {
  pathway: { id: string; title: string; summary?: string; difficulty?: string }
  steps: PathwayStep[]
  summary: { stops: number; inYourLibraries: number; withdrawnStops: number }
  next: { stepId: string; mediaItemId: string } | null
  programmeItems: string[]
  items: ItemCard[]
}
export interface ClaimSource { label: string; type: string; link: string; citation?: string; url?: string }
export interface Claim { id: string; kind: string; interpretive: boolean; text: string; confidence: string; sources: ClaimSource[] }
export interface ContextData extends Sourced {
  work: WorkBrief & { originalTitle?: string; primaryLanguage?: string; countryOrRegion?: string; summary?: string }
  titles: Array<{ text: string; aliasType: string; language?: string }>
  entities: Array<EntityBrief & { predicate: string }>
  claims: Claim[]
  appearsIn: Array<{ id: string; title: string }>
  relatedElsewhere: Array<WorkBrief & { predicate: string; direction: 'outgoing' | 'incoming'; creators: string[] }>
  linkedBy: 'administrator'
  canReviewLink: boolean
}
export interface EntityData extends Sourced {
  entity: EntityBrief & { summary?: string }
  claims: Claim[]
  works: Array<WorkBrief & { predicate: string; availability: Availability }>
  items: ItemCard[]
}

export const getCulturalHome = () => apiFetch<CulturalStatusData>('/api/v1/cultural/status')
export const getPathways = () => apiFetch<{ pathways: PathwaySummary[] } & Sourced>('/api/v1/cultural/pathways')
export const getPathway = (id: string) => apiFetch<PathwayData>(`/api/v1/cultural/pathways/${encodeURIComponent(id)}`)
export const getTitleContext = (itemId: string, lang?: string) =>
  apiFetch<ContextData>(`/api/v1/cultural/items/${encodeURIComponent(itemId)}/context${lang ? `?lang=${encodeURIComponent(lang)}` : ''}`)
export const getCulturalEntity = (id: string) => apiFetch<EntityData>(`/api/v1/cultural/entities/${encodeURIComponent(id)}`)
export const getCulturalPreferences = () => apiFetch<{ useInSuggestions: boolean }>('/api/v1/cultural/preferences')
export const setCulturalPreferences = (useInSuggestions: boolean) =>
  apiFetch<{ useInSuggestions: boolean }>('/api/v1/cultural/preferences', { method: 'PUT', body: JSON.stringify({ useInSuggestions }) })

/** The member's language, for ordering published alternate titles. Never sent anywhere but the member's own Home. */
export const memberLang = (): string | undefined => (typeof navigator !== 'undefined' && /^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8}){0,3}$/.test(navigator.language ?? '') ? navigator.language : undefined)

/** "From Synthetic Publisher · updated 2 Dec 2026", plus "may be out of date" for an old package. */
export function sourceLine(a: CulturalAttribution, s: CulturalSource): string {
  const d = s.asOf ? new Date(s.asOf).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : null
  return [`From ${a.producerName}`, d ? `updated ${d}` : null, s.mayBeOutdated ? 'may be out of date' : null].filter(Boolean).join(' · ')
}
export const PREDICATE_TEXT: Record<string, string> = {
  CREATED_BY: 'Created by', SET_IN: 'Set in', SET_DURING: 'Set during', CREATED_DURING: 'Made during', BELONGS_TO_REGION: 'Region', BELONGS_TO_ERA: 'Era',
  EXPRESSES_CURRENT: 'Current', CONTAINS_MOTIF: 'Motif', FEATURES_MOTIF: 'Motif', ASSOCIATED_WITH: 'Associated with', PRODUCED_BY: 'Produced by', PUBLISHED_BY: 'Published by',
  USES_FORM: 'Form', ADAPTED_FROM: 'Adapted from', ADAPTED_INTO: 'Adapted into', TRANSLATED_FROM: 'Translated from', PERFORMANCE_OF: 'Performance of', REFERENCES: 'References',
  RESPONDS_TO: 'Responds to', INFLUENCED_BY: 'Influenced by', SPIRITUAL_SUCCESSOR_TO: 'Successor to', COLLECTS: 'Collects', REMAKE_OF: 'Remake of', CONTRASTS_WITH: 'Contrasts with', ADJACENT_TO: 'Adjacent to',
}
/** Unknown values from a newer Home are shown plainly instead of failing. */
export const predicateText = (p: string): string => PREDICATE_TEXT[p.toUpperCase()] ?? (p.replace(/_/g, ' ').toLowerCase().replace(/^./, (c) => c.toUpperCase()) || 'Related')
export const FAMILY_TEXT: Record<string, string> = { LITERATURE: 'Book', FILM_TV: 'Film or series', VIDEO_GAME: 'Game', SEQUENTIAL_ART: 'Comics', VISUAL_ART: 'Art', MUSIC: 'Music', PERFORMANCE: 'Performance' }
export const familyText = (f: string): string => FAMILY_TEXT[f] ?? 'Work'
