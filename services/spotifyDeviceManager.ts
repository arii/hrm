import { Device, SpotifyApi } from '@spotify/web-api-ts-sdk'
import { SpotifyDevice } from '../types/core'
import { ServerMessage, SpotifyData } from '../types/websocket'
import logger from '../utils/logger.server.js'
import { isTransientConnectionTimeout } from './spotifyBackoff.js'

type DevicePollResult = 'ok' | 'transient-timeout' | 'error'

export class SpotifyDeviceManager {
  private sdk: SpotifyApi
  private broadcastUpdate: (message: ServerMessage) => void
  private getState: () => SpotifyData
  private setState: (updateFn: (prevState: SpotifyData) => SpotifyData) => void

  constructor(
    sdk: SpotifyApi,
    broadcastUpdate: (message: ServerMessage) => void,
    getState: () => SpotifyData,
    setState: (updateFn: (prevState: SpotifyData) => SpotifyData) => void
  ) {
    this.sdk = sdk
    this.broadcastUpdate = broadcastUpdate
    this.getState = getState
    this.setState = setState
  }

  public async refreshDevices(): Promise<DevicePollResult> {
    try {
      const response = await this.sdk.player.getAvailableDevices()
      const validDevices: SpotifyDevice[] = (response.devices || [])
        .filter((d: Device): d is Device & { id: string } => d.id !== null)
        .map((d) => ({
          id: d.id,
          is_active: d.is_active,
          is_private_session: d.is_private_session,
          is_restricted: d.is_restricted,
          name: d.name,
          type: d.type,
          volume_percent: d.volume_percent ?? 0,
        }))

      // The poll reallocates the list every tick; only state changes
      // reach clients, so steady-state polls stay silent.
      const prevDevices = this.getState().devices
      if (
        prevDevices.length === validDevices.length &&
        prevDevices.every((prev, i) => {
          // Lengths match, so the peer always exists; the guard is for
          // strict indexing.
          const next = validDevices[i]
          return (
            next !== undefined &&
            prev.id === next.id &&
            prev.is_active === next.is_active &&
            prev.name === next.name &&
            prev.type === next.type
          )
        })
      ) {
        logger.debug(
          { count: validDevices.length },
          'Devices unchanged, skipping broadcast'
        )
        return 'ok'
      }

      this.setState((prevState) => ({ ...prevState, devices: validDevices }))
      this.broadcastUpdate({
        type: 'SPOTIFY_UPDATE',
        payload: this.getState(),
      })
      logger.debug({ count: validDevices.length }, 'Devices refreshed')
      return 'ok'
    } catch (error) {
      if (isTransientConnectionTimeout(error)) {
        logger.warn(
          { err: error },
          'Transient timeout fetching Spotify devices'
        )
        return 'transient-timeout'
      }
      logger.error({ err: error }, 'Error fetching Spotify devices')
      return 'error'
    }
  }
}
