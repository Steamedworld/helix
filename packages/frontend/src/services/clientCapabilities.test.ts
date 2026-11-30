import { describe, it, expect } from 'vitest'
import { detectClientProfile } from './clientCapabilities'
import { qualityOptionsFor } from '../components/player/LocalEnginePlayer'

describe('detectClientProfile', () => {
  it('reports exactly what the tester accepts', () => {
    const accepted = new Set(['video/mp4', 'video/webm', 'video/mp4; codecs="avc1.640028"', 'video/webm; codecs="vp9"', 'audio/mp4; codecs="mp4a.40.2"', 'audio/webm; codecs="opus"'])
    const p = detectClientProfile((m) => accepted.has(m))
    expect(p.containers).toEqual(['mp4', 'webm'])
    expect(p.videoCodecs).toEqual(['h264', 'vp9'])
    expect(p.audioCodecs).toEqual(['aac', 'opus'])
  })

  it('falls back to a conservative profile when the browser reports nothing', () => {
    const p = detectClientProfile(() => false)
    expect(p).toMatchObject({ containers: ['mp4'], videoCodecs: ['h264'], audioCodecs: ['aac'] })
  })
})

describe('qualityOptionsFor', () => {
  it('offers only downscales below the source height', () => {
    expect(qualityOptionsFor(1080)).toEqual(['original', '720p', '480p'])
    expect(qualityOptionsFor(2160)).toEqual(['original', '1080p', '720p', '480p'])
    expect(qualityOptionsFor(480)).toEqual(['original'])
    expect(qualityOptionsFor(null)).toEqual(['original'])
  })
})
