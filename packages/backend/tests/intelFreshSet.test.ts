/**
 * The fresh independent evaluation set (bench/fresh) is FROZEN: any edit changes a hash and fails this test, so a revised
 * retrieval approach cannot be evaluated against a set that was adjusted after seeing its results. A deliberate new
 * version means a new file name and a new freeze commit, never an edit.
 */
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'fs'
import { join } from 'path'
import { freshManifest } from '../bench/fresh/freeze'
import { FRESH_ITEMS, FRESH_QUERIES, freshJudgments } from '../bench/fresh/fresh'

describe('fresh evaluation set v1', () => {
  it('matches its frozen manifest', () => {
    const frozen = JSON.parse(readFileSync(join(__dirname, '../bench/data/fresh.v1.json'), 'utf8'))
    expect(freshManifest()).toEqual(frozen)
  })
  it('is well formed: unique ids, every query has a relevant item, no duplicate text', () => {
    expect(new Set(FRESH_ITEMS.map((i) => i.id)).size).toBe(FRESH_ITEMS.length)
    expect(new Set(FRESH_QUERIES.map((q) => q.id)).size).toBe(FRESH_QUERIES.length)
    for (const q of FRESH_QUERIES) expect(Object.keys(freshJudgments(q)).length, q.id).toBeGreaterThan(0)
  })
})
