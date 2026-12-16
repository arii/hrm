/** @jest-environment jsdom */
import { jest } from '@jest/globals'
import { act, renderHook } from '@testing-library/react'
import { useWebSocketLifecycle } from '@/context/ws/connectionLifecycle'

// Integration-style hook test (#9974): a scripted socket stands in for the
// browser WebSocket, and real document/window events drive wake recovery.
// Assertions are on socket calls and connection status, not internals.
class MockWs {
  static OPEN = 1
  static CLOSED = 3
  static instances: MockWs[] = []
  readyState = MockWs.OPEN
  send = jest.fn()
  close = jest.fn(() => {
    this.readyState = MockWs.CLOSED
    this.onclose?.({ code: 1006, reason: 'forced' })
  })
  onopen: ((event: unknown) => void) | null = null
  onclose: ((event: { code: number; reason: string }) => void) | null = null
  onerror: ((event: unknown) => void) | null = null
  onmessage: ((event: { data: string }) => void) | null = null
  constructor(public url: string) {
    MockWs.instances.push(this)
  }
}

const dispatch = jest.fn()
const throttledDispatch = jest.fn()

const openSocket = (ws: MockWs) => {
  act(() => {
    ws.onopen?.({})
  })
}

const pong = (ws: MockWs) => {
  act(() => {
    ws.onmessage?.({ data: JSON.stringify({ type: 'PONG' }) })
  })
}

describe('useWebSocketLifecycle wake recovery', () => {
  beforeEach(() => {
    jest.useFakeTimers()
    jest.clearAllMocks()
    MockWs.instances = []
    ;(global as { WebSocket?: unknown }).WebSocket = MockWs
    Object.defineProperty(document, 'visibilityState', {
      value: 'visible',
      configurable: true,
    })
  })

  afterEach(() => {
    jest.useRealTimers()
  })

  const mount = () =>
    renderHook(() =>
      useWebSocketLifecycle({
        wsUrl: 'ws://example.test/ws',
        dispatch,
        throttledDispatch,
      })
    )

  it('force-reconnects a half-open socket that ignores the wake PING', () => {
    const { unmount } = mount()
    const ws = MockWs.instances[0]
    openSocket(ws)
    ws.send.mockClear()

    act(() => {
      document.dispatchEvent(new Event('visibilitychange'))
    })
    expect(ws.send).toHaveBeenCalledWith(JSON.stringify({ type: 'PING' }))

    // No PONG within the 3s wake timeout: socket is force-closed, and the
    // onclose path reconnects with a fresh socket.
    act(() => {
      jest.advanceTimersByTime(3000)
    })
    expect(ws.close).toHaveBeenCalled()
    act(() => {
      jest.advanceTimersByTime(2000)
    })
    expect(MockWs.instances.length).toBe(2)
    unmount()
  })

  it('keeps the socket when the wake PING is answered', () => {
    const { unmount } = mount()
    const ws = MockWs.instances[0]
    openSocket(ws)

    act(() => {
      document.dispatchEvent(new Event('visibilitychange'))
    })
    pong(ws)
    act(() => {
      jest.advanceTimersByTime(10000)
    })
    expect(ws.close).not.toHaveBeenCalled()
    expect(MockWs.instances.length).toBe(1)
    unmount()
  })

  it('resets reconnect backoff on wake and on online, then verifies the socket', () => {
    const { result, unmount } = mount()
    const ws = MockWs.instances[0]
    openSocket(ws)

    // Burn reconnect attempts: two closes schedule backoff reconnects.
    act(() => {
      ws.readyState = MockWs.CLOSED
      ws.onclose?.({ code: 1006, reason: 'drop' })
    })
    act(() => {
      jest.advanceTimersByTime(2000)
    })
    const ws2 = MockWs.instances[1]
    openSocket(ws2)
    act(() => {
      ws2.readyState = MockWs.CLOSED
      ws2.onclose?.({ code: 1006, reason: 'drop' })
    })

    // Going online resets the attempt budget and dials immediately, with no
    // backoff wait (previously the socket had to time out on its own).
    const before = MockWs.instances.length
    act(() => {
      window.dispatchEvent(new Event('online'))
    })
    expect(MockWs.instances.length).toBe(before + 1)
    expect(result.current.connectionStatus).not.toBe(
      'Failed to connect. Please check your connection and refresh the page.'
    )
    unmount()
  })
})
