'use client'

import { useEffect } from 'react'
import { useWebSocketConnection } from '@/context/WebSocketContext'

/**
 * Hook that registers the client as the "Dashboard".
 * This allows the server to identify this connection as the primary display.
 */
export const useDashboardRegistration = (deviceId: string | null): void => {
  const { connectionStatus, sendData } = useWebSocketConnection()

  useEffect(() => {
    if (connectionStatus !== 'Connected' || !deviceId) return

    sendData({ type: 'REGISTER_CLIENT', role: 'dashboard' })
    sendData({ type: 'DASHBOARD_PLAYER', deviceId })
    return () => sendData({ type: 'DASHBOARD_PLAYER', deviceId: null })
  }, [connectionStatus, deviceId, sendData])
}
