import { apiFetch } from './client'

export type Relation = 'theme' | 'creator' | 'shared_theme' | 'shared_creator' | 'collaboration' | 'similar' | 'contrast' | 'co_theme'
export type Provenance = 'verified' | 'inferred' | 'similarity' | 'admin'

export interface GraphNode { id: string; type: 'title' | 'theme' | 'creator'; label: string; year?: number | null; kind?: string; count?: number; definition?: string }
export interface EdgeEvidence { itemId?: string; field: string; snippet: string }
export interface GraphEdge { id: string; from: string; to: string; relation: Relation; provenance: Provenance; strength: number; band: 'strong' | 'moderate' | 'weak'; explanation: string; evidence: EdgeEvidence[] }
export interface ConstellationData {
  focus: GraphNode
  nodes: GraphNode[]
  edges: GraphEdge[]
  coverage: { titlesInScope: number; classified: number; withThemes: number }
  notices: Array<'sparse_metadata' | 'index_warming' | 'no_connections'>
  unavailable: string[]
  truncated: boolean
  taxonomyVersion: number
  /** Wave XI-B: cultural relationships from a verified cultural package, in their own channel. Absent while the Cultural Bridge is off. */
  culturalEdges?: CulturalEdge[]
  /** Wave XI-D: public works outside the member's libraries that a published relationship connects to a title here. No Helix card. */
  culturalNodes?: CulturalNode[]
}
export interface CulturalEdge { id: string; from: string; to: string; relation: string; provenance: 'cultural'; workIds: { from: string; to: string }; note?: string; source: { generation: number; asOf: string | null } }
export interface CulturalNode { id: string; workId: string; label: string; year?: number; family: string; availability: 'not_in_libraries' | 'unknown' | string }
export interface ThemeEntry { id: string; label: string; definition: string; count: number }

export function getConstellation(focus: string, relations?: Relation[]) {
  const q = new URLSearchParams({ focus })
  if (relations?.length) q.set('relations', relations.join(','))
  return apiFetch<ConstellationData>(`/api/v1/discover/constellation?${q.toString()}`)
}
export function getDiscoveryThemes() {
  return apiFetch<{ themes: ThemeEntry[] }>('/api/v1/discover/themes')
}
