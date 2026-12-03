/**
 * @jest-environment jsdom
 */
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import ConnectView, {
  getConnectionBanner,
  resolveConnectViewState,
} from '@/app/client/connect/ConnectView'
import '@testing-library/jest-dom'
import { UserProfileState } from '@/types/connect'
import { BluetoothConnectionStatus } from '@/types/bluetooth'

describe('ConnectView', () => {
  const mockUserProfile: UserProfileState = {
    data: {
      userName: 'Test User',
      userAge: '30',
      userAgeNum: 30,
      userHeight: { cm: '175', feet: '5', inches: '9' },
      userHeightCm: 175,
      userWeight: '70',
      userWeightKg: 70,
      gender: 'MALE' as const,
      unitSystem: 'METRIC' as const,
    },
    handlers: {
      setUserName: jest.fn(),
      setUserAge: jest.fn(),
      onAgeBlur: jest.fn(),
      setUserHeight: jest.fn(),
      onHeightBlur: jest.fn(),
      setUserWeight: jest.fn(),
      onWeightBlur: jest.fn(),
      setGender: jest.fn(),
      onUnitChange: jest.fn(),
    },
    errors: {
      ageError: null,
      heightError: null,
      weightError: null,
    },
  }

  const mockProps = {
    duration: '00:00',
    caloriesBurned: 0,
    userProfile: mockUserProfile,
    isConnected: false,
    deviceStatus: 'Disconnected',
    bluetoothStatus: BluetoothConnectionStatus.DISCONNECTED,
    batteryLevel: null,
    onConnect: jest.fn(),
    onDisconnect: jest.fn(),
    onForgetDevice: jest.fn().mockResolvedValue(undefined),
    isSupported: true,
    currentHR: null,
    hrZoneData: { percentage: 0, zone: 'ZONE_0' as const },
    connectionStatus: 'Connected',
    bluetoothConnected: false,
    hasStarted: false,
    onReset: jest.fn(),
    workoutStatus: 'idle' as const,
    onStartWorkout: jest.fn(),
    onEndWorkout: jest.fn(),
    onPauseWorkout: jest.fn(),
    signalPeriodMs: 1000,
  }

  it.each([
    'Connecting...',
    'Waiting for Test HRM to wake up...',
    'Looking for Test HRM nearby...',
  ])('offers Cancel during %s', (deviceStatus) => {
    render(
      <ConnectView
        {...mockProps}
        deviceStatus={deviceStatus}
        canCancelConnection
      />
    )
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(mockProps.onDisconnect).toHaveBeenCalled()
  })

  describe('connection diagnostics', () => {
    it('offers the reload link only once in-page recovery gave up', () => {
      const { rerender } = render(<ConnectView {...mockProps} />)
      expect(screen.queryByTestId('reload-fallback')).not.toBeInTheDocument()
      rerender(<ConnectView {...mockProps} showReloadFallback />)
      expect(screen.getByTestId('reload-fallback')).toHaveTextContent(
        'Still stuck? Reload page'
      )
    })

    it('copies the connection log to the clipboard', async () => {
      const writeText = jest.fn().mockResolvedValue(undefined)
      Object.defineProperty(navigator, 'clipboard', {
        value: { writeText },
        configurable: true,
      })
      render(<ConnectView {...mockProps} />)
      fireEvent.click(screen.getByTestId('copy-connection-log'))
      await waitFor(() =>
        expect(screen.getByTestId('copy-connection-log')).toHaveTextContent(
          'Connection log copied'
        )
      )
      expect(writeText.mock.calls[0][0]).toMatch(/^HRM connection log, tab /)
    })
  })

  it('renders the reset button when bluetooth is not supported', () => {
    render(<ConnectView {...mockProps} isSupported={false} />)
    const resetButton = screen.getByRole('button', {
      name: /Reset Permissions & Settings/i,
    })
    expect(resetButton).toBeInTheDocument()
  })

  it('suggests Chrome and provides the Bluetooth flag link when unsupported or disabled', () => {
    render(<ConnectView {...mockProps} isSupported={false} />)
    expect(screen.getAllByText(/Google Chrome/i).length).toBeGreaterThan(0)
    const flagLink = screen.getByRole('link', {
      name: /chrome:\/\/flags\/#enable-web-bluetooth-new-permissions-backend/i,
    })
    expect(flagLink).toBeInTheDocument()
    expect(flagLink).toHaveAttribute(
      'href',
      'chrome://flags/#enable-web-bluetooth-new-permissions-backend'
    )
    expect(
      screen.getByText(/links automatically to enabling Bluetooth in settings/i)
    ).toBeInTheDocument()
  })

  it('renders the reset button as enabled by default', () => {
    render(<ConnectView {...mockProps} />)
    const resetButton = screen.getByRole('button', {
      name: /Reset Permissions & Settings/i,
    })
    expect(resetButton).toBeEnabled()
  })

  it('calls onForgetDevice and onReset when the reset button is clicked', async () => {
    render(<ConnectView {...mockProps} />)
    const resetButton = screen.getByRole('button', {
      name: /Reset Permissions & Settings/i,
    })
    fireEvent.click(resetButton)
    fireEvent.click(screen.getByRole('button', { name: 'Forget strap' }))

    await waitFor(() => {
      expect(mockProps.onForgetDevice).toHaveBeenCalled()
      expect(mockProps.onReset).toHaveBeenCalled()
    })
  })

  it('orders live telemetry and summary above the connection controls', () => {
    const { container } = render(
      <ConnectView
        {...mockProps}
        isConnected={true}
        bluetoothConnected={true}
        hasStarted={true}
        deviceStatus="Connected"
      />
    )
    const html = container.innerHTML
    const order = [
      'data-testid="hr-tile"',
      'Workout Summary',
      'data-testid="action-toolbar"',
      'Disconnect',
      'data-testid="reset-section"',
    ].map((marker) => {
      const pos = html.indexOf(marker)
      expect(pos).toBeGreaterThan(-1)
      return pos
    })
    expect([...order].sort((a, b) => a - b)).toEqual(order)
  })

  it('shows the metadata strip with live status while connected', () => {
    render(
      <ConnectView
        {...mockProps}
        isConnected={true}
        bluetoothConnected={true}
        hasStarted={true}
        deviceStatus="Connected to: Test HRM"
      />
    )
    expect(screen.getByText(/Connected as Test User/)).toBeInTheDocument()
    expect(screen.getByText(/Connected to: Test HRM/)).toBeInTheDocument()
  })

  it('displays an error message for invalid age only when ageError is set', () => {
    const { rerender } = render(<ConnectView {...mockProps} />)
    expect(screen.queryByText('Invalid age')).not.toBeInTheDocument()

    const propsWithAgeError = {
      ...mockProps,
      userProfile: {
        ...mockUserProfile,
        errors: { ...mockUserProfile.errors, ageError: 'Invalid age' },
      },
    }
    rerender(<ConnectView {...propsWithAgeError} />)
    expect(screen.getByText('Invalid age')).toBeInTheDocument()
  })

  it('displays an error message for invalid height only when heightError is set', () => {
    const { rerender } = render(<ConnectView {...mockProps} />)
    expect(screen.queryByText('Invalid height')).not.toBeInTheDocument()

    const propsWithHeightError = {
      ...mockProps,
      userProfile: {
        ...mockUserProfile,
        errors: { ...mockUserProfile.errors, heightError: 'Invalid height' },
      },
    }
    rerender(<ConnectView {...propsWithHeightError} />)
    expect(screen.getByText('Invalid height')).toBeInTheDocument()
  })

  it('displays an error message for invalid weight only when weightError is set', () => {
    const { rerender } = render(<ConnectView {...mockProps} />)
    expect(screen.queryByText('Invalid weight')).not.toBeInTheDocument()

    const propsWithWeightError = {
      ...mockProps,
      userProfile: {
        ...mockUserProfile,
        errors: { ...mockUserProfile.errors, weightError: 'Invalid weight' },
      },
    }
    rerender(<ConnectView {...propsWithWeightError} />)
    expect(screen.getByText('Invalid weight')).toBeInTheDocument()
  })

  it('hydrates without errors when server lacks bluetooth but client supports it', async () => {
    const { renderToString } = await import('react-dom/server')
    const { hydrateRoot } = await import('react-dom/client')
    const { act } = await import('react')
    const consoleSpy = jest.spyOn(console, 'error').mockImplementation(() => {})

    // Server: navigator.bluetooth is undefined, so isSupported is false
    const html = renderToString(
      <ConnectView {...mockProps} isSupported={false} />
    )
    const container = document.createElement('div')
    container.innerHTML = html

    // Client: bluetooth exists, so isSupported flips to true on hydrate
    await act(async () => {
      hydrateRoot(container, <ConnectView {...mockProps} isSupported={true} />)
    })

    const hydrationErrors = consoleSpy.mock.calls.filter((args) =>
      String(args[0]).match(/hydration|Hydration/)
    )
    expect(hydrationErrors).toHaveLength(0)
    consoleSpy.mockRestore()
  })

  describe('status banner mutual exclusion', () => {
    const banners = () => screen.queryAllByTestId('connection-status-alert')

    it('shows nothing when idle and disconnected', () => {
      render(<ConnectView {...mockProps} />)
      expect(banners()).toHaveLength(0)
    })

    it('shows progress info while connecting', () => {
      render(<ConnectView {...mockProps} deviceStatus="Connecting..." />)
      const [banner] = banners()
      expect(banners()).toHaveLength(1)
      // (The Connect button shows its own "Connecting..." label.)
      expect(banner).toHaveTextContent('Connecting...')
    })

    it('shows success when streaming', () => {
      render(
        <ConnectView
          {...mockProps}
          isConnected={true}
          bluetoothConnected={true}
        />
      )
      expect(banners()).toHaveLength(1)
      expect(
        screen.getByText('Connected! Heart rate data is being streamed.')
      ).toBeInTheDocument()
    })

    it('shows the disconnected warning after a mid-workout disconnect', () => {
      render(
        <ConnectView
          {...mockProps}
          hasStarted={true}
          deviceStatus="Disconnected"
        />
      )
      expect(banners()).toHaveLength(1)
      expect(screen.getByText('Device disconnected')).toBeInTheDocument()
    })

    it('surfaces live BLE state instead of a static notice mid-workout', () => {
      render(
        <ConnectView
          {...mockProps}
          hasStarted={true}
          deviceStatus="Waiting for Test HRM to wake up..."
        />
      )
      expect(banners()).toHaveLength(1)
      expect(
        screen.getByText('Waiting for Test HRM to wake up...')
      ).toBeInTheDocument()
    })

    it('prefers the named failure over the paused warning', () => {
      render(
        <ConnectView
          {...mockProps}
          hasStarted={true}
          deviceStatus="Failed: Connection failed. Device might be too far."
        />
      )
      expect(banners()).toHaveLength(1)
      expect(
        screen.getByText('Failed: Connection failed. Device might be too far.')
      ).toBeInTheDocument()
      expect(screen.queryByText('Device disconnected')).not.toBeInTheDocument()
    })
  })
})

describe('getConnectionBanner', () => {
  const base = {
    deviceStatus: 'Disconnected',
    isConnected: false,
    hasStarted: false,
    bluetoothConnected: false,
  }

  it.each([
    [{ ...base, deviceStatus: 'Failed: timeout' }, 'error'],
    [
      {
        ...base,
        hasStarted: true,
        deviceStatus: 'Failed: timeout',
      },
      'error',
    ],
    [{ ...base, hasStarted: true }, 'warning'],
    [
      {
        ...base,
        hasStarted: true,
        deviceStatus: 'Strap missed. Reconnecting...',
      },
      'warning',
    ],
    [
      {
        ...base,
        isConnected: true,
        bluetoothConnected: true,
        deviceStatus: 'Connected',
      },
      'success',
    ],
    [{ ...base, deviceStatus: 'Connecting...' }, 'info'],
    [base, null],
    [{ ...base, deviceStatus: '' }, null],
  ])('resolves %p to %p', (args, expectedSeverity) => {
    const banner = getConnectionBanner(args)
    if (expectedSeverity === null) {
      expect(banner).toBeNull()
    } else {
      expect(banner?.severity).toBe(expectedSeverity)
    }
  })

  it('carries the device status text on failure and info', () => {
    expect(
      getConnectionBanner({ ...base, deviceStatus: 'Failed: busy' })?.text
    ).toBe('Failed: busy')
    expect(
      getConnectionBanner({ ...base, deviceStatus: 'Scanning...' })?.text
    ).toBe('Scanning...')
  })

  it('carries live recovery state through a started workout', () => {
    expect(
      getConnectionBanner({
        ...base,
        hasStarted: true,
        deviceStatus: 'Waiting for Test HRM to wake up...',
      })?.text
    ).toBe('Waiting for Test HRM to wake up...')
    expect(
      getConnectionBanner({
        ...base,
        hasStarted: true,
        deviceStatus: 'Connection failed. Device might be too far.',
      })?.text
    ).toBe('Connection failed. Device might be too far.')
  })
})

describe('resolveConnectViewState', () => {
  const base = {
    deviceStatus: 'Disconnected',
    bluetoothStatus: BluetoothConnectionStatus.DISCONNECTED,
    isConnected: false,
    hasStarted: false,
    bluetoothConnected: false,
    userName: 'Test User',
    userAge: '30',
  }

  it('shows the profile form when idle and disconnected', () => {
    expect(resolveConnectViewState(base)).toEqual({
      showUserProfile: true,
      isConnecting: false,
      hasProfile: true,
      banner: null,
    })
  })

  it('flags connecting and surfaces the progress banner', () => {
    const state = resolveConnectViewState({
      ...base,
      deviceStatus: 'Connecting...',
      bluetoothStatus: BluetoothConnectionStatus.CONNECTING,
    })
    expect(state.isConnecting).toBe(true)
    expect(state.banner?.severity).toBe('info')
    expect(state.showUserProfile).toBe(true)
  })

  it('hides the profile and caption once streaming', () => {
    const state = resolveConnectViewState({
      ...base,
      deviceStatus: 'Connected',
      isConnected: true,
      bluetoothConnected: true,
    })
    expect(state).toEqual({
      showUserProfile: false,
      isConnecting: false,
      hasProfile: true,
      banner: {
        severity: 'success',
        text: 'Connected! Heart rate data is being streamed.',
      },
    })
  })

  it('requires a non-blank name and age for a profile', () => {
    expect(
      resolveConnectViewState({ ...base, userName: '   ' }).hasProfile
    ).toBe(false)
    expect(resolveConnectViewState({ ...base, userAge: '' }).hasProfile).toBe(
      false
    )
  })

  it('shows the identity block after a mid-workout disconnect', () => {
    const state = resolveConnectViewState({ ...base, hasStarted: true })
    expect(state.showUserProfile).toBe(false)
    expect(state.banner?.severity).toBe('warning')
  })

  it.each([
    [BluetoothConnectionStatus.SCANNING, 'Looking nearby...', true],
    [BluetoothConnectionStatus.CONNECTING, 'Found Test HRM.', true],
    [BluetoothConnectionStatus.RECONNECTING, 'Trying again...', true],
    [
      BluetoothConnectionStatus.WAITING,
      'Retrying when the strap wakes.',
      false,
    ],
    [BluetoothConnectionStatus.ERROR, 'Failed: timeout', false],
    [BluetoothConnectionStatus.DISCONNECTED, 'Disconnected', false],
    [BluetoothConnectionStatus.CONNECTED, 'Connected', false],
  ])(
    'derives busy state from Bluetooth status %s',
    (bluetoothStatus, deviceStatus, expected) => {
      expect(
        resolveConnectViewState({ ...base, bluetoothStatus, deviceStatus })
          .isConnecting
      ).toBe(expected)
    }
  )
})
