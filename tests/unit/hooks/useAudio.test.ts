/**
 * @jest-environment jsdom
 */
import { renderHook } from '@testing-library/react'
import { useAudio } from '@/hooks/useAudio'
import {
  useTimerData,
  useWebSocketConnection,
} from '@/context/WebSocketContext'
import { audioManager } from '@/utils/audioManager'

jest.mock('@/context/WebSocketContext', () => ({
  useTimerData: jest.fn(),
  useWebSocketConnection: jest.fn(),
}))

jest.mock('@/utils/audioManager', () => ({
  audioManager: {
    loadAudio: jest.fn(),
    playCountdown: jest.fn(),
    stopCountdown: jest.fn(),
    playLong: jest.fn(),
    onLocalChange: jest.fn(() => () => {}),
  },
}))

const mockedUseTimerData = useTimerData as jest.Mock
const sendData = jest.fn()

describe('useAudio', () => {
  const setup = (overrides: Record<string, unknown> = {}) => {
    ;(useWebSocketConnection as jest.Mock).mockReturnValue({ sendData })
    mockedUseTimerData.mockReturnValue({
      isRunning: true,
      currentPhase: 'PREPARE',
      timeRemaining: 3,
      soundToPlay: null,
      soundEventId: 0,
      ...overrides,
    })
  }

  beforeEach(() => {
    jest.clearAllMocks()
    jest.spyOn(console, 'log').mockImplementation(() => {})
    jest.spyOn(console, 'warn').mockImplementation(() => {})
  })

  afterEach(() => {
    jest.restoreAllMocks()
  })

  it('plays the combined clip at three seconds', () => {
    setup({ soundToPlay: 'COUNTDOWN', soundEventId: 1 })
    renderHook(() => useAudio())
    expect(audioManager.playCountdown).toHaveBeenCalledTimes(1)
    expect(audioManager.playLong).not.toHaveBeenCalled()
  })

  it.each(['WORK', 'REST'])('plays the long sound for %s events', (sound) => {
    setup({ soundToPlay: sound, soundEventId: 2, timeRemaining: 0 })
    renderHook(() => useAudio())
    expect(audioManager.playLong).toHaveBeenCalledTimes(1)
    expect(audioManager.playCountdown).not.toHaveBeenCalled()
  })

  it('ignores repeat deliveries of the same event id', () => {
    setup({ soundToPlay: 'WORK', soundEventId: 3 })
    const { rerender } = renderHook(() => useAudio())
    rerender()
    rerender()
    expect(audioManager.playLong).toHaveBeenCalledTimes(1)
  })

  it('stays silent without a sound or event id', () => {
    setup({ soundToPlay: null, soundEventId: 4, timeRemaining: 0 })
    const { unmount } = renderHook(() => useAudio())
    unmount()
    setup({ soundToPlay: 'WORK', soundEventId: 0, timeRemaining: 0 })
    renderHook(() => useAudio())
    expect(audioManager.playCountdown).not.toHaveBeenCalled()
    expect(audioManager.playLong).not.toHaveBeenCalled()
  })

  it('warns on unknown sound types', () => {
    setup({ soundToPlay: 'BELL', soundEventId: 5, timeRemaining: 0 })
    renderHook(() => useAudio())
    expect(audioManager.playCountdown).not.toHaveBeenCalled()
    expect(audioManager.playLong).not.toHaveBeenCalled()
    expect(console.warn).toHaveBeenCalledWith(
      expect.stringContaining('Unknown sound type')
    )
  })

  it('sends Beeps control changes to the server', () => {
    setup()
    renderHook(() => useAudio())
    const listener = (audioManager.onLocalChange as jest.Mock).mock.calls[0][0]
    listener({ volume: 30, muted: true })
    expect(sendData).toHaveBeenCalledWith({
      type: 'BEEP_PREFERENCE',
      volume: 30,
      muted: true,
    })
  })
})
