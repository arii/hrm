'use client'

import { useCallback, useEffect, useState } from 'react'
import { signOut } from 'next-auth/react'
import { usePathname } from 'next/navigation'
import { useError } from '@/context/ErrorContext'
import logger from '@/utils/logger'
import { API_SPOTIFY_ACCESS_TOKEN } from '@/constants/apiEndpoints'
import {
  SPOTIFY_AUTH_LOOP_GUARD_KEY,
  SPOTIFY_AUTH_LOOP_GUARD_TIMEOUT,
} from '@/constants/spotify'
import {
  BROWSER_PLAYER_LABEL_KEY,
  SPOTIFY_PLAYER_LOCK_NAME,
  publishBrowserPlayerDevice,
  readBrowserPlayerName,
} from '@/lib/spotify/browserPlayer'
import { fetchWithRetry, type AppError } from '@/utils/network'
import { redirectTo } from '@/utils/redirect'
import { useSpotifyAuth } from './useSpotifyAuth'

interface SpotifyPlayer {
  connect: () => Promise<boolean>
  disconnect: () => void
  addListener(
    event: 'ready' | 'not_ready',
    callback: (data: { device_id: string }) => void
  ): void
  addListener(
    event: 'initialization_error' | 'authentication_error' | 'account_error',
    callback: (data: { message: string }) => void
  ): void
}

interface SpotifyPlayerOptions {
  name: string
  getOAuthToken: (cb: (token: string) => void) => void
  volume: number
}

declare global {
  interface Window {
    Spotify: { Player: new (options: SpotifyPlayerOptions) => SpotifyPlayer }
    onSpotifyWebPlaybackSDKReady: () => void
  }
}

let sdkLoad: Promise<void> | null = null

const loadSdk = () => {
  if (window.Spotify?.Player) return Promise.resolve()
  sdkLoad ??= new Promise<void>((resolve, reject) => {
    const script = document.createElement('script')
    const timeout = window.setTimeout(fail, 15000)
    function fail() {
      window.clearTimeout(timeout)
      script.remove()
      sdkLoad = null
      window.onSpotifyWebPlaybackSDKReady = () => {}
      reject(new Error('Spotify Web Playback SDK could not load.'))
    }
    window.onSpotifyWebPlaybackSDKReady = () => {
      window.clearTimeout(timeout)
      resolve()
    }
    script.onerror = fail
    script.src = 'https://sdk.scdn.co/spotify-player.js'
    script.async = true
    document.body.appendChild(script)
  })
  return sdkLoad
}

const useSpotifyWebPlayback = () => {
  const [player, setPlayer] = useState<SpotifyPlayer | null>(null)
  const [deviceId, setDeviceId] = useState<string | null>(null)
  const [tokenError, setTokenError] = useState(false)
  const [generation, setGeneration] = useState(0)
  const { addError } = useError()
  const { status } = useSpotifyAuth()
  const enabled = usePathname() === '/' && status === 'authenticated'

  const retryPlayer = useCallback(
    () => setGeneration((current) => current + 1),
    []
  )

  useEffect(() => {
    if (!enabled) return
    if (!navigator.locks) {
      addError(
        'This browser cannot coordinate Spotify Web Playback across tabs.'
      )
      return
    }
    let stop: (() => void) | undefined
    const start = () => {
      if (stop) return
      const lifetime = new AbortController()
      const { signal } = lifetime
      let owned: SpotifyPlayer | null = null
      let currentId: string | null = null
      const clearDevice = () => {
        if (currentId) publishBrowserPlayerDevice(null, currentId)
        currentId = null
        setDeviceId(null)
      }
      stop = () => {
        stop = undefined
        try {
          owned?.disconnect()
        } finally {
          lifetime.abort()
          if (owned) clearDevice()
          setPlayer(null)
          setTokenError(false)
        }
      }

      const failToken = (error: unknown) => {
        if (signal.aborted) return
        const code = (error as AppError | undefined)?.code
        clearDevice()
        setTokenError(true)
        if (code === 'HTTP_ERROR_401') {
          addError('Spotify session expired. Please log in again.', {
            persist: true,
          })
          const now = Date.now()
          const last = Number(
            sessionStorage.getItem(SPOTIFY_AUTH_LOOP_GUARD_KEY)
          )
          if (now - last < SPOTIFY_AUTH_LOOP_GUARD_TIMEOUT) return
          sessionStorage.setItem(SPOTIFY_AUTH_LOOP_GUARD_KEY, String(now))
          void signOut({ redirect: false })
            .then(() => {
              if (!signal.aborted) redirectTo('/?error=SpotifyAuthFailed')
            })
            .catch(() =>
              addError('Could not sign out of Spotify. Please retry.')
            )
          return
        }
        const message =
          error instanceof Error ? error.message : (error as AppError)?.message
        addError(
          `Failed to authenticate with Spotify: ${message ?? 'Token unavailable.'}`,
          { persist: false }
        )
      }
      const getOAuthToken = async (callback: (token: string) => void) => {
        let token = ''
        let failed = false
        let failure: unknown
        try {
          if (!signal.aborted) {
            const response = await fetchWithRetry(API_SPOTIFY_ACCESS_TOKEN, {
              signal,
            })
            const { accessToken } = await response.json()
            if (typeof accessToken !== 'string' || !accessToken) {
              throw new Error('Access token was not found in the response.')
            }
            token = accessToken
          }
        } catch (error) {
          failed = true
          failure = error
        } finally {
          if (failed && !signal.aborted) setTokenError(true)
          callback(signal.aborted ? '' : token)
        }
        if (failed) failToken(failure)
        else if (!signal.aborted) setTokenError(false)
      }

      void navigator.locks
        .request(SPOTIFY_PLAYER_LOCK_NAME, { signal }, async () => {
          if (signal.aborted) return
          await loadSdk()
          if (signal.aborted) return
          const sdk = new window.Spotify.Player({
            name: readBrowserPlayerName(),
            getOAuthToken,
            volume: 0.5,
          })
          owned = sdk
          sdk.addListener('ready', ({ device_id }) => {
            if (signal.aborted) return
            currentId = device_id
            publishBrowserPlayerDevice(device_id)
            setDeviceId(device_id)
          })
          sdk.addListener('not_ready', ({ device_id }) => {
            if (!signal.aborted && currentId === device_id) clearDevice()
          })
          for (const event of [
            'initialization_error',
            'authentication_error',
            'account_error',
          ] as const) {
            sdk.addListener(event, ({ message }) => {
              if (signal.aborted) return
              clearDevice()
              if (event === 'authentication_error') setTokenError(true)
              addError(
                event === 'account_error'
                  ? `${message}. A Premium account is required.`
                  : message,
                { persist: true }
              )
            })
          }
          setPlayer(sdk)
          void sdk.connect().catch((error: unknown) => {
            if (signal.aborted) return
            clearDevice()
            setTokenError(true)
            logger.error('[Spotify Web Playback] Connection failed:', error)
            addError('Could not connect the Spotify browser player.')
          })
          await new Promise<void>((resolve) => {
            if (signal.aborted) resolve()
            else
              signal.addEventListener('abort', () => resolve(), { once: true })
          })
        })
        .catch((error: unknown) => {
          if (signal.aborted) return
          addError(
            error instanceof Error
              ? error.message
              : 'Could not start the Spotify browser player.'
          )
          setTokenError(true)
        })
    }
    const unload = () => stop?.()
    const onStorage = (event: StorageEvent) => {
      if (event.key !== BROWSER_PLAYER_LABEL_KEY || !stop) return
      unload()
      start()
    }
    start()
    window.addEventListener('pagehide', unload)
    window.addEventListener('beforeunload', unload)
    window.addEventListener('pageshow', start)
    window.addEventListener('storage', onStorage)
    return () => {
      window.removeEventListener('pagehide', unload)
      window.removeEventListener('beforeunload', unload)
      window.removeEventListener('pageshow', start)
      window.removeEventListener('storage', onStorage)
      unload()
    }
  }, [enabled, generation, addError])

  return {
    player,
    isReady: deviceId !== null,
    deviceId,
    tokenError,
    retryPlayer,
  }
}

export default useSpotifyWebPlayback
