/**
 * @jest-environment jsdom
 */
import { render, screen, act, fireEvent } from '@testing-library/react'
import ConnectPage from '@/app/client/connect/page'
import { UserSettingsProvider } from '@/context/UserSettingsContext'
import { WebSocketProvider } from '@/context/WebSocketContext'
import useBluetoothHRM from '@/hooks/useBluetoothHRM'
import { useWebSocketConnection } from '@/context/WebSocketContext'
import { BluetoothConnectionStatus } from '@/types/bluetooth'

// Mocks
jest.mock('@/hooks/useBluetoothHRM')
jest.mock('@/context/WebSocketContext', () => ({
  ...jest.requireActual('@/context/WebSocketContext'),
  useWebSocketConnection: jest.fn(),
  WebSocketProvider: ({ children }: { children: React.ReactNode }) => (
    <>{children}</>
  ),
}))

describe('ConnectPage Integration', () => {
  beforeAll(() => {
    jest.useFakeTimers()
  })

  afterAll(() => {
    jest.useRealTimers()
  })

  const mockUseBluetoothHRM = useBluetoothHRM as jest.Mock
  const mockUseConnection = useWebSocketConnection as jest.Mock
  let mockSendData: jest.Mock
  let onHeartRateUpdateCallback: (hr: number) => void

  beforeEach(() => {
    mockSendData = jest.fn()
    mockUseConnection.mockReturnValue({
      sendData: mockSendData,
      connectionStatus: 'Connected',
    })
    mockUseBluetoothHRM.mockImplementation(({ onHeartRateUpdate }) => {
      onHeartRateUpdateCallback = onHeartRateUpdate
      return {
        connectAndStream: jest.fn(),
        disconnect: jest.fn(),
        deviceStatus: 'Connected',
        bluetoothStatus: BluetoothConnectionStatus.CONNECTED,
        isConnected: true,
        isSupported: true,
      }
    })
  })

  it('shows scanning and setup as busy but allows retry while passively waiting', () => {
    const connectAndStream = jest.fn().mockResolvedValue(true)
    let status = BluetoothConnectionStatus.SCANNING
    let deviceStatus = 'Scanning for devices...'
    mockUseBluetoothHRM.mockImplementation(() => ({
      connectAndStream,
      disconnect: jest.fn(),
      deviceStatus,
      bluetoothStatus: status,
      canCancelConnection: true,
      isConnected: status === BluetoothConnectionStatus.CONNECTED,
      isSupported: true,
      connectionAttempted: true,
    }))
    const page = () => (
      <UserSettingsProvider>
        <WebSocketProvider>
          <ConnectPage />
        </WebSocketProvider>
      </UserSettingsProvider>
    )
    const { rerender } = render(page())
    fireEvent.change(screen.getByLabelText('Your Name'), {
      target: { value: 'Test Dancer' },
    })
    fireEvent.change(screen.getByLabelText('Your Age'), {
      target: { value: '30' },
    })
    expect(screen.getByTestId('connection-status-alert')).toHaveTextContent(
      deviceStatus
    )
    expect(screen.getByRole('button', { name: /connecting/i })).toBeDisabled()
    expect(screen.getByRole('button', { name: /cancel/i })).toBeEnabled()

    status = BluetoothConnectionStatus.CONNECTING
    deviceStatus = 'Found Test HRM. Connecting to its heart rate service...'
    rerender(page())
    expect(screen.getByTestId('connection-status-alert')).toHaveTextContent(
      deviceStatus
    )
    expect(screen.getByRole('button', { name: /connecting/i })).toBeDisabled()

    status = BluetoothConnectionStatus.CONNECTED
    deviceStatus = 'Connected'
    rerender(page())
    expect(screen.getByTestId('connection-status-alert')).toHaveTextContent(
      /heart rate data is being streamed/i
    )

    status = BluetoothConnectionStatus.WAITING
    deviceStatus = 'Waiting for Test HRM to wake up...'
    rerender(page())
    expect(screen.getByTestId('connection-status-alert')).toHaveTextContent(
      deviceStatus
    )
    const retry = screen.getByRole('button', { name: /connect bluetooth hrm/i })
    expect(retry).toBeEnabled()
    fireEvent.click(retry)
    expect(connectAndStream).toHaveBeenCalledTimes(1)
  })

  it('should process heart rate updates, calculate calories, and send data to WebSocket', async () => {
    render(
      <UserSettingsProvider>
        <WebSocketProvider>
          <ConnectPage />
        </WebSocketProvider>
      </UserSettingsProvider>
    )

    // Start the workout
    act(() => {
      screen.getByRole('button', { name: /Start Workout/i }).click()
    })

    // Simulate heart rate updates
    act(() => {
      onHeartRateUpdateCallback(120)
    })

    // Advance time for throttle
    act(() => {
      jest.advanceTimersByTime(300)
    })

    act(() => {
      onHeartRateUpdateCallback(125)
    })

    // Advance time for throttle again
    act(() => {
      jest.advanceTimersByTime(300)
    })

    // Verify that sendData was called with the correct payload
    expect(mockSendData).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'HRM_INPUT',
        data: expect.objectContaining({
          value: 125,
          calories: expect.any(Number),
        }),
      })
    )
  })
})
