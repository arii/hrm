import { useCallback, useEffect, useState } from 'react'
import { isHrmWebPlayerName } from '@/lib/spotify/browserPlayer'
import { resolveTargetDeviceId as resolveDeviceId } from '@/lib/spotify/deviceResolution'
import type { SpotifyDevice } from '@/types/core'
import { dedupeDevicesByName } from '@/components/SpotifyDeviceSelector'

/** Device lifecycle for the control page: fetch, select, target (#9298). */
export const useSpotifyControlDevice = ({
  devices,
  connectionStatus,
  spotifyServiceInitialized,
  sendData,
  localDeviceId,
  dashboardPlayerId,
}: {
  devices: SpotifyDevice[]
  connectionStatus: string
  spotifyServiceInitialized: boolean | undefined
  sendData: (data: { type: 'SPOTIFY_COMMAND'; command: 'GET_DEVICES' }) => void
  localDeviceId?: string | null
  dashboardPlayerId?: string | null
}) => {
  const [manualDeviceId, selectDevice] = useState('')

  // Request devices on mount or connection
  useEffect(() => {
    if (connectionStatus === 'Connected' && spotifyServiceInitialized) {
      sendData({ type: 'SPOTIFY_COMMAND', command: 'GET_DEVICES' })
    }
  }, [connectionStatus, sendData, spotifyServiceInitialized])

  const hrmDevice =
    devices.find((d) => d.id === localDeviceId) ??
    devices.find((d) => d.id === dashboardPlayerId) ??
    dedupeDevicesByName(devices).find((d) => isHrmWebPlayerName(d.name))
  const manualAvailable = devices.some((d) => d.id === manualDeviceId)
  useEffect(() => {
    if (!manualAvailable && manualDeviceId) selectDevice('')
  }, [manualAvailable, manualDeviceId])
  const selectedDeviceId =
    (manualAvailable && manualDeviceId) ||
    devices.find((d) => d.is_active)?.id ||
    hrmDevice?.id ||
    ''

  const resolveTargetDeviceId = useCallback(() => {
    return resolveDeviceId(selectedDeviceId, devices, hrmDevice?.id)
  }, [devices, selectedDeviceId, hrmDevice])

  return {
    selectedDeviceId,
    selectDevice,
    resolveTargetDeviceId,
  }
}
