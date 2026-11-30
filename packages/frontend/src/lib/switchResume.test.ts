import { describe, it, expect } from 'vitest'
import { switchedResume } from './switchResume'

describe('switchedResume', () => {
  it('accepts a sensible confirmed position', () => { expect(switchedResume({ resumeAt: 1234.5 })).toBe(1234.5) })
  it('ignores missing, zero, negative, non-numeric and absurd values', () => {
    for (const s of [null, undefined, {}, { resumeAt: 0 }, { resumeAt: -3 }, { resumeAt: '40' }, { resumeAt: NaN }, { resumeAt: Infinity }, { resumeAt: 1e9 }]) expect(switchedResume(s)).toBeNull()
  })
})
