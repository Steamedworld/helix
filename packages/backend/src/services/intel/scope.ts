import { sql, type SQL } from 'drizzle-orm'

/**
 * The authorised set of libraries for one request: the output of getViewableLibraryIds
 * (null = every library, admin). Intelligence code takes a Scope, never a raw item list,
 * and builds its SQL from it BEFORE any candidate limit, ranking, count or facet, so hidden
 * items can never influence what a viewer sees.
 */
export interface Scope {
  readonly ids: readonly string[] | null
}

export function makeScope(ids: string[] | null): Scope {
  return { ids: ids === null ? null : [...new Set(ids)].sort() }
}

export function inList(values: readonly string[]): SQL {
  return sql.join(values.map((v) => sql`${v}`), sql`, `)
}

/** SQL predicate on `mi.library_id`. An empty scope matches nothing. */
export function scopeSql(scope: Scope): SQL {
  if (scope.ids === null) return sql`1 = 1`
  if (scope.ids.length === 0) return sql`1 = 0`
  return sql`mi.library_id IN (${inList(scope.ids)})`
}

/** Kinds that carry knowledge documents, embeddings and similarity. Episodes lift to their show. */
export const INTEL_KINDS = ['movie', 'show', 'other'] as const
export const intelKindsSql: SQL = sql`mi.kind IN ('movie', 'show', 'other')`
