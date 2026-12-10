'use client'

import { useCallback } from 'react'
import {
  useSpotifyData,
  useWebSocketConnection,
} from '@/context/WebSocketContext'
import { SpotifyCommandMessage, SpotifyCommand } from '@/types/websocket'
import {
  isHrmWebPlayerName,
  useLocalBrowserDeviceId,
} from '@/lib/spotify/browserPlayer'
import { resolveTargetDeviceId } from '@/lib/spotify/deviceResolution'

/**
 * Specific payload types for each Spotify command to ensure type safety.
 */
type SpotifyBasePayload = {
  deviceId?: string
}

export type SpotifyPlayPayload = SpotifyBasePayload & {
  playlistUri?: string
  contextUri?: string
  uri?: string
  offset?: { position: number }
}

type SpotifyVolumePayload = SpotifyBasePayload & {
  volume: number
}

type SpotifyTransferPayload = {
  deviceId: string
  /** Start playback on the target. Defaults true; silent auto-connect passes false. */
  play?: boolean
}

type CommandPayload =
  | SpotifyPlayPayload
  | SpotifyVolumePayload
  | SpotifyTransferPayload
  | SpotifyBasePayload

/**
 * Interface for the execute function with overloads for stricter type safety.
 */
export interface ExecuteSpotify {
  (command: 'PLAY', payload?: SpotifyPlayPayload): void
  (command: 'SET_VOLUME', payload: SpotifyVolumePayload): void
  (command: 'TRANSFER_PLAYBACK', payload: SpotifyTransferPayload): void
  (command: 'PAUSE', payload?: SpotifyBasePayload): void
  (command: 'NEXT', payload?: SpotifyBasePayload): void
  (command: 'PREVIOUS', payload?: SpotifyBasePayload): void
  (command: 'GET_DEVICES', payload?: SpotifyBasePayload): void
  (command: SpotifyCommand, payload?: CommandPayload): void
}

/**
 * Hook to manage Spotify commands via the unified service bus.
 * Treats 'HRM Web Player' and remote devices as identical targets, routing
 * all actions through the server-side single source of truth.
 */
export const useSpotifyCommand = () => {
  const spotifyData = useSpotifyData()
  const { sendData } = useWebSocketConnection()
  const localDeviceId = useLocalBrowserDeviceId()

  // Simplified state selectors from the unified bus
  const activeDevice = spotifyData.devices?.find((d) => d.is_active) || null

  const hrmPlayer =
    spotifyData.devices?.find((d) => d.id === localDeviceId) ??
    spotifyData.devices?.find((d) => d.id === spotifyData.dashboardPlayerId) ??
    spotifyData.devices?.find((d) => isHrmWebPlayerName(d.name)) ??
    null

  /**
   * Dispatches a Spotify command via WebSocket.
   */
  const execute = useCallback<ExecuteSpotify>(
    (command, payload) => {
      const payloadDeviceId = (payload as SpotifyBasePayload)?.deviceId
      const resolvedDeviceId = resolveTargetDeviceId(
        payloadDeviceId,
        spotifyData.devices,
        hrmPlayer?.id
      )

      const message: SpotifyCommandMessage = {
        ...(payload || {}),
        type: 'SPOTIFY_COMMAND',
        command,
        deviceId: resolvedDeviceId,
      }

      sendData(message)
    },
    [sendData, spotifyData.devices, hrmPlayer]
  )

  return {
    execute,
    activeDevice,
    hrmPlayer,
    playback: spotifyData.playback, // Track, progress, volume
    isHrmPlayerActive: !!hrmPlayer && activeDevice?.id === hrmPlayer.id,
  }
}
