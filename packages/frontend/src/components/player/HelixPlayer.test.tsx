/**
 * HelixPlayer — progress gating, resume, recovery and keyboard behaviour.
 *
 * jsdom has no media pipeline, so the element's state (paused, currentTime, duration,
 * buffered, error) is driven by the test and media events are fired by hand.
 */
import { describe, it, expect, vi, beforeEach, afterEach, type Mock } from 'vitest'
import { render, fireEvent, screen, cleanup, act } from '@testing-library/react'
import { HelixPlayer, formatClock } from './HelixPlayer'

interface FakeMedia {
  paused: boolean
  currentTime: number
  duration: number
  bufferedEnd: number
  errorCode: number | null
  play: Mock
  pause: Mock
  load: Mock
}

function wire(video: HTMLVideoElement): FakeMedia {
  const m: FakeMedia = {
    paused: true, currentTime: 0, duration: 600, bufferedEnd: 0, errorCode: null,
    play: vi.fn(async () => { m.paused = false }),
    pause: vi.fn(() => { m.paused = true }),
    load: vi.fn(),
  }
  Object.defineProperty(video, 'paused', { configurable: true, get: () => m.paused })
  Object.defineProperty(video, 'ended', { configurable: true, get: () => false })
  Object.defineProperty(video, 'currentTime', { configurable: true, get: () => m.currentTime, set: (v: number) => { m.currentTime = v } })
  Object.defineProperty(video, 'duration', { configurable: true, get: () => m.duration })
  Object.defineProperty(video, 'buffered', {
    configurable: true,
    get: () => ({ length: m.bufferedEnd > 0 ? 1 : 0, start: () => 0, end: () => m.bufferedEnd }),
  })
  Object.defineProperty(video, 'error', { configurable: true, get: () => (m.errorCode ? { code: m.errorCode } : null) })
  Object.defineProperty(video, 'play', { configurable: true, value: m.play })
  Object.defineProperty(video, 'pause', { configurable: true, value: m.pause })
  Object.defineProperty(video, 'load', { configurable: true, value: m.load })
  return m
}

function setup(props: Partial<Parameters<typeof HelixPlayer>[0]> = {}) {
  const onProgress = vi.fn()
  const utils = render(<HelixPlayer src="/stream/a" durationHint={600} onProgress={onProgress} {...props} />)
  const video = utils.container.querySelector('video') as HTMLVideoElement
  const media = wire(video)
  return { ...utils, video, media, onProgress }
}

function startPlaying(video: HTMLVideoElement, media: FakeMedia, at = 12) {
  media.paused = false
  media.currentTime = at
  fireEvent.playing(video)
  fireEvent.timeUpdate(video)
}

beforeEach(() => { vi.useFakeTimers({ shouldAdvanceTime: true }) })
afterEach(() => { cleanup(); vi.useRealTimers() })

describe('HelixPlayer progress gating', () => {
  it('reports nothing on load, metadata or paused time updates before real playback', () => {
    const { video, media, onProgress } = setup()
    fireEvent.loadedMetadata(video)
    media.currentTime = 30
    fireEvent.timeUpdate(video)
    fireEvent.pause(video)
    expect(onProgress).not.toHaveBeenCalled()
  })

  it('reports absolute progress once playback is running', () => {
    const { video, media, onProgress } = setup({ timelineOffset: 100, seekMode: 'restart' })
    fireEvent.loadedMetadata(video)
    startPlaying(video, media, 12)
    media.paused = true
    fireEvent.pause(video)
    const last = onProgress.mock.calls.at(-1)!
    expect(last[0]).toBeCloseTo(112)
    expect(last[1]).toBe(600)
    expect(last[2]).toBe(false)
    expect(last[3]).toBe('pause')
  })

  it('marks completion past the threshold and on ended', () => {
    const { video, media, onProgress } = setup()
    startPlaying(video, media, 560)
    media.paused = true
    fireEvent.pause(video)
    expect(onProgress.mock.calls.at(-1)![2]).toBe(true)
    fireEvent.ended(video)
    expect(onProgress.mock.calls.at(-1)![3]).toBe('ended')
  })

  it('a failed start records nothing and shows a calm error with Try again', () => {
    const onRecover = vi.fn()
    const { video, media, onProgress } = setup({ onRecover })
    media.errorCode = 4 // unsupported format: no automatic recovery
    fireEvent.error(video)
    expect(screen.getByRole('alert').textContent).toContain('cannot play this format')
    expect(screen.getByText('Your place has been kept. You can try again, or come back later.')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(onRecover).toHaveBeenCalledWith(0)
    expect(onProgress).not.toHaveBeenCalled()
  })

  it('a network error auto-recovers at the last position and suspends saves until playing again', () => {
    const onRecover = vi.fn()
    const { video, media, onProgress } = setup({ onRecover })
    startPlaying(video, media, 40)
    onProgress.mockClear()
    media.errorCode = 2
    fireEvent.error(video)
    expect(onRecover).toHaveBeenCalledWith(40)
    expect(screen.getByText('Reconnecting…')).toBeTruthy()
    media.currentTime = 0
    fireEvent.timeUpdate(video)
    fireEvent.pause(video)
    expect(onProgress).not.toHaveBeenCalled()
  })
})

describe('HelixPlayer resume', () => {
  it('offers resume, seeks to the saved position before saving anything', () => {
    const { video, media, onProgress } = setup({ resumeChoice: 100 })
    expect(screen.getByRole('button', { name: /Resume from 1:40/ })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /Resume from 1:40/ }))
    expect(media.currentTime).toBe(100)
    expect(media.play).toHaveBeenCalled()
    // Element reports playing before the seek completed: still gated.
    media.paused = false
    fireEvent.playing(video)
    fireEvent.pause(video)
    expect(onProgress).not.toHaveBeenCalled()
    fireEvent.seeked(video)
    fireEvent.playing(video)
    media.paused = true
    fireEvent.pause(video)
    expect(onProgress.mock.calls.at(-1)![0]).toBe(100)
  })

  it('start over plays from zero and informs the parent', () => {
    const onStartOver = vi.fn()
    const { media } = setup({ resumeChoice: 100, onStartOver })
    fireEvent.click(screen.getByRole('button', { name: 'Start from the beginning' }))
    expect(onStartOver).toHaveBeenCalled()
    expect(media.currentTime).toBe(0)
    expect(media.play).toHaveBeenCalled()
  })

  it('applies a silent resume on loadedmetadata', () => {
    const { video, media } = setup({ resumeAt: 75 })
    fireEvent.loadedMetadata(video)
    expect(media.currentTime).toBe(75)
  })
})

describe('HelixPlayer seeking and keyboard', () => {
  it('restart mode: seeking beyond the buffer asks the parent for a new stream', () => {
    const onRestartAt = vi.fn()
    const { video, media } = setup({ seekMode: 'restart', onRestartAt })
    startPlaying(video, media, 10)
    media.bufferedEnd = 30
    fireEvent.change(screen.getByLabelText('Seek'), { target: { value: '20' } })
    expect(media.currentTime).toBe(20)
    expect(onRestartAt).not.toHaveBeenCalled()
    fireEvent.change(screen.getByLabelText('Seek'), { target: { value: '300' } })
    expect(onRestartAt).toHaveBeenCalledWith(300)
  })

  it('keyboard shortcuts drive playback, seeking and mute', () => {
    const { media } = setup()
    const region = screen.getByTestId('helix-player')
    fireEvent.keyDown(region, { key: 'k' })
    expect(media.play).toHaveBeenCalled()
    media.currentTime = 50
    fireEvent.keyDown(region, { key: 'ArrowRight' })
    expect(media.currentTime).toBe(55)
    fireEvent.keyDown(region, { key: 'j' })
    expect(media.currentTime).toBe(45)
    fireEvent.keyDown(region, { key: 'm' })
    expect(screen.getByRole('button', { name: 'Unmute' })).toBeTruthy()
  })

  it('menus list tracks, mark the selection and disable undeliverable subtitles', () => {
    const onSelectAudio = vi.fn()
    const onSelectSubtitle = vi.fn()
    setup({
      audioTracks: [
        { id: 'a0', typeIndex: 0, label: 'English · 5.1', language: 'eng', isDefault: true, deliverable: true } as never,
        { id: 'a1', typeIndex: 1, label: 'French · Stereo', language: 'fra', isDefault: false, deliverable: true } as never,
      ],
      selectedAudio: 0,
      onSelectAudio,
      subtitleTracks: [
        { id: 's1', typeIndex: 0, label: 'English (forced)', deliverable: true } as never,
        { id: 's2', typeIndex: 1, label: 'German (image)', deliverable: false } as never,
      ],
      onSelectSubtitle,
    })
    fireEvent.click(screen.getByRole('button', { name: 'Audio track' }))
    const items = screen.getAllByRole('menuitemradio')
    expect(items[0].getAttribute('aria-checked')).toBe('true')
    fireEvent.click(items[1])
    expect(onSelectAudio).toHaveBeenCalledWith(1)

    fireEvent.click(screen.getByRole('button', { name: 'Subtitles' }))
    const subs = screen.getAllByRole('menuitemradio')
    expect(subs.map((b) => b.textContent)).toEqual(['✓Off', 'English (forced)', expect.stringContaining('German (image)')])
    expect((subs[2] as HTMLButtonElement).disabled).toBe(true)
    fireEvent.click(subs[1])
    expect(onSelectSubtitle).toHaveBeenCalledWith('s1')
  })
})

describe('formatClock', () => {
  it('formats minutes and hours and guards bad input', () => {
    expect(formatClock(0)).toBe('0:00')
    expect(formatClock(65)).toBe('1:05')
    expect(formatClock(3725)).toBe('1:02:05')
    expect(formatClock(NaN)).toBe('0:00')
    expect(formatClock(null)).toBe('0:00')
  })

  it('a parent-handled recovery that never resumes ends in a fatal error so another copy can be offered', () => {
    const onRecover = vi.fn()
    const onFatalError = vi.fn()
    const { video, media } = setup({ onRecover, onFatalError })
    startPlaying(video, media, 40)
    media.errorCode = 2
    fireEvent.error(video)
    expect(onFatalError).not.toHaveBeenCalled()
    act(() => { vi.advanceTimersByTime(10_500) })
    expect(onFatalError).toHaveBeenCalledWith(40)
    expect(screen.queryByText('Reconnecting…')).toBeNull()
  })

  it('a parent-handled recovery that resumes playback does not become fatal', () => {
    const onRecover = vi.fn()
    const onFatalError = vi.fn()
    const { video, media } = setup({ onRecover, onFatalError })
    startPlaying(video, media, 40)
    media.errorCode = 2
    fireEvent.error(video)
    media.errorCode = null
    fireEvent.playing(video)
    vi.advanceTimersByTime(20_000)
    expect(onFatalError).not.toHaveBeenCalled()
  })
})
