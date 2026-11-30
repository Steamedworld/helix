import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'

const caps = {
  ffmpeg: { available: true, version: '6.1.1' },
  ffprobe: { available: true, version: '6.1.1' },
  software: { h264Encoder: true, aacEncoder: true, qualification: 'not_run', qualifiedAt: null },
  hardware: [
    { kind: 'nvenc', label: 'NVIDIA NVENC', encoder: 'h264_nvenc', compiled: true, devicePresent: false, detected: false, qualification: 'not_run', qualifiedAt: null, failureCode: null },
    { kind: 'vaapi', label: 'VA-API', encoder: 'h264_vaapi', compiled: false, devicePresent: false, detected: false, qualification: 'not_run', qualifiedAt: null, failureCode: null },
  ],
  activeVideoEncoder: 'libx264',
  canRemux: true,
  canTranscode: true,
  maxConcurrentTranscodes: 2,
}

const qualify = vi.fn(async () => ({ ok: true, data: { ...caps, software: { ...caps.software, qualification: 'passed' } } }))
vi.mock('../../api/playbackEngine', () => ({
  getServerPlaybackCapabilities: vi.fn(async () => ({ ok: true, data: caps })),
  qualifyServerEncoders: () => qualify(),
  probeUnanalysedFiles: vi.fn(async () => ({ ok: true, data: { probed: 3 } })),
}))

import { PlaybackCapabilitiesPanel } from './PlaybackCapabilitiesPanel'

describe('PlaybackCapabilitiesPanel', () => {
  it('never presents a compiled encoder without a device as available', async () => {
    render(<PlaybackCapabilitiesPanel />)
    await waitFor(() => expect(screen.getByText('NVIDIA NVENC')).toBeTruthy())
    expect(screen.getByText('No device on this server')).toBeTruthy()
    expect(screen.getByText('Not available in this ffmpeg build')).toBeTruthy()
    expect(screen.getByText(/not yet qualified/)).toBeTruthy()
  })

  it('runs qualification and analysis on request', async () => {
    render(<PlaybackCapabilitiesPanel />)
    await waitFor(() => screen.getByText('Run test encodes'))
    fireEvent.click(screen.getByText('Run test encodes'))
    await waitFor(() => expect(screen.getByText(/· qualified/)).toBeTruthy())
    fireEvent.click(screen.getByText('Analyse unanalysed files'))
    await waitFor(() => expect(screen.getByText('Analysed 3 files.')).toBeTruthy())
  })
})
