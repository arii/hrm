/** @jest-environment jsdom */
import { renderHook, waitFor } from '@testing-library/react'
import { signOut } from 'next-auth/react'
import { useError } from '@/context/ErrorContext'
import useSpotifyWebPlayback from '@/hooks/useSpotifyWebPlayback'
import * as networkUtils from '@/utils/network'
import * as redirectUtils from '@/utils/redirect'
import { useSpotifyAuth } from '@/hooks/useSpotifyAuth'

// Mock dependencies
jest.mock('next-auth/react', () => ({
  signOut: jest.fn(),
  useSession: jest.fn(() => ({ data: null, status: 'authenticated' })),
}))

jest.mock('next/navigation', () => ({ usePathname: () => '/' }))

jest.mock('@/hooks/useSpotifyAuth', () => ({
  useSpotifyAuth: jest.fn(() => ({ status: 'authenticated' })),
}))

jest.mock('@/context/ErrorContext', () => ({
  useError: jest.fn(),
}))

jest.mock('@/utils/network', () => ({
  ...jest.requireActual('@/utils/network'),
  fetchWithRetry: jest.fn(),
}))

jest.mock('@/utils/redirect', () => ({
  redirectTo: jest.fn(),
}))

const mockSignOut = signOut as jest.Mock
const mockUseError = useError as jest.Mock
const mockFetchWithRetry = networkUtils.fetchWithRetry as jest.Mock
const mockRedirectTo = redirectUtils.redirectTo as jest.Mock
const mockUseSpotifyAuth = useSpotifyAuth as jest.Mock

// Mock Spotify SDK
const mockPlayer = {
  connect: jest.fn().mockResolvedValue(true),
  disconnect: jest.fn(),
  addListener: jest.fn(),
  removeListener: jest.fn(),
}

global.window.Spotify = {
  Player: jest.fn().mockImplementation(() => mockPlayer),
}

describe('useSpotifyWebPlayback', () => {
  let mockAddError: jest.Mock

  beforeEach(() => {
    Object.defineProperty(navigator, 'locks', {
      configurable: true,
      value: {
        request: async (
          _name: string,
          _options: LockOptions,
          run: () => Promise<void>
        ) => run(),
      },
    })
    sessionStorage.clear()
    jest.spyOn(console, 'log').mockImplementation(() => {})
    jest.spyOn(console, 'error').mockImplementation(() => {})

    jest.clearAllMocks()
    mockSignOut.mockResolvedValue(undefined)
    mockAddError = jest.fn()
    mockUseError.mockReturnValue({ addError: mockAddError })
    mockUseSpotifyAuth.mockReturnValue({ status: 'authenticated' })
  })

  afterEach(() => {
    jest.restoreAllMocks()
    jest.clearAllMocks()
  })

  it('should initialize the SDK and connect the player on mount', async () => {
    mockFetchWithRetry.mockResolvedValue({
      ok: true,
      json: () => Promise.resolve({ accessToken: 'fake-token' }),
    })

    renderHook(() => useSpotifyWebPlayback())

    await waitFor(() => {
      expect(window.Spotify.Player).toHaveBeenCalled()
      expect(mockPlayer.connect).toHaveBeenCalled()
    })
  })

  it('should call signOut and addError on 401 error from fetchWithRetry', async () => {
    mockFetchWithRetry.mockRejectedValue({
      code: 'HTTP_ERROR_401',
    })

    renderHook(() => useSpotifyWebPlayback())

    // The hook's getOAuthToken is called by the Spotify Player constructor.
    await waitFor(() => expect(window.Spotify.Player).toHaveBeenCalled())
    const playerOptions = (window.Spotify.Player as jest.Mock).mock.calls[0][0]
    await playerOptions.getOAuthToken(() => {})

    await waitFor(() => {
      expect(mockAddError).toHaveBeenCalledWith(
        'Spotify session expired. Please log in again.',
        { persist: true }
      )
      expect(mockSignOut).toHaveBeenCalledWith({ redirect: false })
      expect(mockRedirectTo).toHaveBeenCalledWith('/?error=SpotifyAuthFailed')
    })
  })

  it('should call addError but not signOut for non-401 errors', async () => {
    const error: networkUtils.AppError = {
      message: 'Internal Server Error',
      code: 'HTTP_ERROR_500',
      retryable: true,
    }
    mockFetchWithRetry.mockRejectedValue(error)

    renderHook(() => useSpotifyWebPlayback())

    await waitFor(() => expect(window.Spotify.Player).toHaveBeenCalled())
    const playerOptions = (window.Spotify.Player as jest.Mock).mock.calls[0][0]
    await playerOptions.getOAuthToken(() => {})

    await waitFor(() => {
      expect(mockAddError).toHaveBeenCalledWith(
        'Failed to authenticate with Spotify: Internal Server Error',
        { persist: false }
      )
      expect(mockSignOut).not.toHaveBeenCalled()
    })
  })

  it('should not initialize the player if the user is not authenticated', () => {
    mockUseSpotifyAuth.mockReturnValue({ status: 'unauthenticated' })

    renderHook(() => useSpotifyWebPlayback())

    expect(window.Spotify.Player).not.toHaveBeenCalled()
  })

  it.each(['authentication_error', 'initialization_error', 'account_error'])(
    'should clear ready state on fatal %s after ready',
    async (event) => {
      mockFetchWithRetry.mockResolvedValue({
        ok: true,
        json: () => Promise.resolve({ accessToken: 'fake-token' }),
      })

      const { result } = renderHook(() => useSpotifyWebPlayback())

      await waitFor(() => {
        expect(window.Spotify.Player).toHaveBeenCalled()
      })

      const fireEvent = (name: string, data: unknown) => {
        const call = mockPlayer.addListener.mock.calls.find(
          ([eventName]: [string]) => eventName === name
        )
        const callback = call[1] as (d: unknown) => void
        callback(data)
      }

      fireEvent('ready', { device_id: 'device-123' })
      await waitFor(() => {
        expect(result.current.isReady).toBe(true)
        expect(result.current.deviceId).toBe('device-123')
      })

      fireEvent(event, { message: 'boom' })
      await waitFor(() => {
        expect(result.current.isReady).toBe(false)
        expect(result.current.deviceId).toBeNull()
      })
    }
  )
})
