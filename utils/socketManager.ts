import { WebSocket, Server as WebSocketServer, type RawData } from 'ws'
import { z } from 'zod'
import { IncomingMessage } from 'http'
import { TLSSocket } from 'tls'
import {
  ClientCommandMessageSchema,
  ClientRegistrationMessage,
  DashboardPlayerMessage,
  SpotifyCommandMessage,
  HrmMetadataUpdateMessage,
  TimerCommandMessage,
  TimerModeCommandMessage,
  TimerConfigMessage,
  BeepPreference,
  BeepPreferenceMessage,
  InitialStateSnapshotPayload,
  ServerMessage,
  StateSnapshot,
  ExtWebSocket,
  HrmInputMessage,
} from '../types/websocket'
import { HrmStreamData } from '../types/core'
import {
  MAX_CALORIE_JUMP_PER_UPDATE,
  MAX_INITIAL_CALORIES,
  HRM_STALE_THRESHOLD_MS,
} from './constants'
import {
  broadcast,
  sendWebSocketMessage,
  ConnectionMonitor,
} from './websocketUtils'
import logger from './logger.server'
import { HrmSessionManager } from '../lib/hrm/HrmSessionManager'
import { AppServices } from '../lib/services'
import { roundTo, objectFromNonNullishEntries } from '../lib/utils'
import { isGenericName, filterHrmData } from './hrm'
import { WS_REPLACED_CLOSE_CODE } from '../constants/websocket'

let getUnifiedStateSnapshot: () => StateSnapshot
let wsServerInstance: WebSocketServer
let services: AppServices

// State Management:
// - hrmSessionManager: Manages live HRM sessions for each client (e.g., HR value, calories, history). This is the primary source of truth for broadcasted state.
// - clientSockets: Maps a clientId to their active WebSocket connection. Used to handle zombie connections and check for reconnections.
// - clientSessionState: Holds internal server state for calculations (e.g., calorie accumulation), not sent to the client.
const hrmSessionManager = new HrmSessionManager()

const clientSockets = new Map<string, ExtWebSocket>()
const detachSocketListeners = new WeakMap<ExtWebSocket, () => void>()
const dashboardPlayers = new Map<ExtWebSocket, string>()

const dashboardPlayerId = () =>
  Array.from(dashboardPlayers.values()).at(-1) ?? null

const updateDashboardPlayer = (
  socket: ExtWebSocket,
  deviceId: string | null
) => {
  const previous = dashboardPlayerId()
  dashboardPlayers.delete(socket)
  if (deviceId !== null) dashboardPlayers.set(socket, deviceId)
  const current = dashboardPlayerId()
  if (current !== previous) {
    broadcast(
      wsServerInstance,
      {
        type: 'DASHBOARD_PLAYER_UPDATE',
        payload: current,
      },
      'socketManager.DASHBOARD_PLAYER'
    )
  }
}

const clientSessionState = new Map<
  string,
  { lastUpdate: number; accumulatedCalories: number }
>()

/** Grace after a socket disconnects before its session may be swept. */
export const DISCONNECTED_GRACE_MS = 5 * 60_000

const disconnectedSince = new Map<string, number>()

/**
 * Sweep sessions whose socket is gone. A live (OPEN) socket is never
 * evicted, however quiet its HR data is — dashboard staleness is a display
 * concern, not socket liveness. After disconnect, the session gets the
 * full grace period before cleanup.
 */
export const sweepStaleClients = (now: number = Date.now()): string[] => {
  const cleaned: string[] = []
  for (const [clientId, session] of clientSessionState.entries()) {
    const socket = clientSockets.get(clientId)
    if (socket && socket.readyState === WebSocket.OPEN) {
      disconnectedSince.delete(clientId)
      continue
    }
    const since = disconnectedSince.get(clientId)
    if (since === undefined) {
      disconnectedSince.set(clientId, now)
      continue
    }
    if (
      now - session.lastUpdate > HRM_STALE_THRESHOLD_MS &&
      now - since >= DISCONNECTED_GRACE_MS
    ) {
      logger.info({ clientId }, 'Stale client detected. Cleaning up.')
      cleanupClientSession(clientId)
      cleaned.push(clientId)
    }
  }
  return cleaned
}

const getRequestParams = (req: IncomingMessage): URLSearchParams => {
  try {
    const host = req.headers.host || 'localhost'
    const protocol = 'http'
    const url = new URL(req.url || '/', `${protocol}://${host}`)
    return url.searchParams
  } catch (error) {
    logger.error({ error }, 'Failed to parse WebSocket connection URL')
    return new URLSearchParams()
  }
}

const cleanupClientSession = (clientId: string) => {
  logger.info({ clientId }, 'Session expired. Deleting data.')
  try {
    hrmSessionManager.deleteById(clientId)
    clientSessionState.delete(clientId)
    broadcast(
      wsServerInstance,
      {
        type: 'DEVICE_OFFLINE',
        payload: { deviceId: clientId },
      },
      'socketManager.cleanupClientSession'
    )
    broadcastState()
  } catch (err) {
    logger.error(
      { clientId: clientId, error: err },
      'Error during session cleanup'
    )
  } finally {
    clientSockets.delete(clientId)
    disconnectedSince.delete(clientId)
  }
}

const getLogMeta = (
  req: IncomingMessage,
  clientId: string
): Record<string, unknown> => {
  // DEV-NOTE: Be mindful of logging sensitive data. In a real-world scenario,
  // IP addresses and user-agents might be considered PII and should be
  // handled according to privacy policies. Redacting in production is a safeguard.
  const isProduction = process.env.NODE_ENV === 'production'

  const ip = req.socket.remoteAddress
  const userAgent = req.headers['user-agent']
  const origin = req.headers.origin
  const forwardedProto = req.headers['x-forwarded-proto']

  return {
    clientId,
    ip: isProduction ? '[REDACTED]' : ip,
    isSecure:
      req.socket instanceof TLSSocket ||
      (typeof forwardedProto === 'string' &&
        forwardedProto.trim().toLowerCase() === 'https'),
    origin: isProduction ? '[REDACTED]' : origin,
    userAgent: isProduction ? '[REDACTED]' : userAgent,
    host: req.headers.host || '[UNKNOWN]',
  }
}

const initSocketManager = (
  wss: WebSocketServer,
  getSnapshot: () => StateSnapshot,
  svcs: AppServices
) => {
  wsServerInstance = wss
  getUnifiedStateSnapshot = getSnapshot
  services = svcs
  const connectionMonitor = new ConnectionMonitor(wss)
  connectionMonitor.start()

  // Janitor process to clean up stale connections
  // Skip in test environment to avoid interference with fake timers and timing-sensitive tests
  const janitor =
    process.env.NODE_ENV === 'test'
      ? undefined
      : setInterval(() => sweepStaleClients(), 10000) // Run every 10 seconds

  wss.on('connection', (ws: WebSocket, req: IncomingMessage) => {
    const extWs = ws as ExtWebSocket

    const params = getRequestParams(req)
    const clientId =
      params.get('clientId') ||
      `[GENERATED]-user-${Math.random().toString(36).substring(2, 9)}`
    const logMeta = getLogMeta(req, clientId)
    extWs.clientId = clientId

    const previous = clientSockets.get(clientId)
    if (previous) {
      logger.info(
        logMeta,
        'Existing socket found. Overwriting with new connection.'
      )
      detachSocketListeners.get(previous)?.()
      previous.close(WS_REPLACED_CLOSE_CODE, 'Replaced by a new connection')
      const deadline = setTimeout(() => previous.terminate(), 1000)
      deadline.unref()
      previous.once('close', () => clearTimeout(deadline))
    }

    clientSockets.set(clientId, extWs)
    disconnectedSince.delete(clientId)

    extWs.isAlive = true
    extWs.missedPongs = 0
    const onPong = () => {
      extWs.isAlive = true
      extWs.missedPongs = 0
    }

    logger.info(logMeta, 'WebSocket client connected')

    if (!hrmSessionManager.findById(clientId)) {
      // Initialize new client session state (without creating a premature athlete entry)
      clientSessionState.set(extWs.clientId, {
        lastUpdate: Date.now(),
        accumulatedCalories: 0,
      })
    } else {
      logger.info({ clientId }, 'Reconnected with existing session.')
    }

    const onMessage = (message: RawData) => {
      if (clientSockets.get(clientId) === extWs) {
        handleIncomingMessage(extWs, message.toString(), clientId)
      }
    }

    const onClose = () => {
      detach()
      if (clientSockets.get(clientId) === extWs) {
        clientSockets.delete(clientId)
        // Janitor sweeps only after the disconnect grace, so closing one
        // tab does not wipe a session another tab still uses.
        disconnectedSince.set(clientId, Date.now())
        logger.info({ clientId }, 'WebSocket client disconnected')
      }
    }
    const detach = () => {
      updateDashboardPlayer(extWs, null)
      extWs.off('pong', onPong)
      extWs.off('message', onMessage)
      extWs.off('close', onClose)
      detachSocketListeners.delete(extWs)
    }
    detachSocketListeners.set(extWs, detach)
    extWs.on('pong', onPong)
    extWs.on('message', onMessage)
    extWs.on('close', onClose)
  })

  wss.on('close', () => {
    connectionMonitor.stop()
    clearInterval(janitor)
  })
}

/**
 * Resets the socket manager state. Use this for testing purposes only.
 */
export const resetSocketManager = () => {
  beepPreference = undefined
  dashboardPlayers.clear()
  hrmSessionManager.clear()
  clientSessionState.clear()
  for (const socket of clientSockets.values()) {
    detachSocketListeners.get(socket)?.()
  }
  clientSockets.clear()
  disconnectedSince.clear()

  // Reset the timer service to ensure clean state for tests
  if (services?.tabataService) {
    services.tabataService.reset()
  }

  // Disconnect all clients to force them to re-register and re-initialize their sessions
  if (wsServerInstance) {
    wsServerInstance.clients.forEach((client) => {
      if (client.readyState === WebSocket.OPEN) {
        client.close(1001, 'Server Reset')
      }
    })
  }
}

const broadcastState = () => {
  const allData = hrmSessionManager.findAll()
  const filteredData = filterHrmData(allData, Date.now(), {
    includeZeroValues: true,
  })

  broadcast(
    wsServerInstance,
    {
      type: 'HRM_UPDATE',
      payload: filteredData,
    },
    'socketManager.broadcastState'
  )
}

type ParsedClientMessage = z.infer<typeof ClientCommandMessageSchema>

type IncomingMessageHandler = (
  ws: ExtWebSocket,
  message: ParsedClientMessage,
  clientId: string
) => void

const handlePing: IncomingMessageHandler = (ws, _message, clientId) => {
  logger.debug({ clientId }, 'Received PING, sending PONG.')
  const pongMessage: ServerMessage = { type: 'PONG' }
  sendWebSocketMessage(ws, pongMessage, 'socketManager.PING')
}

const handleRegisterClient: IncomingMessageHandler = (
  ws,
  message,
  clientId
) => {
  ws.clientType = (message as ClientRegistrationMessage).role
  if (ws.clientType !== 'dashboard') updateDashboardPlayer(ws, null)
  logger.info({ clientId, clientType: ws.clientType }, 'Client registered')
}

// Server copy of the Beeps control so every dashboard, on any device,
// beeps at the level last set on any of them.
let beepPreference: BeepPreference | undefined

// The sender is skipped: an echo arriving mid-drag would pull its
// slider back to an older value.
const handleBeepPreference: IncomingMessageHandler = (
  ws,
  message,
  _clientId
) => {
  const { volume, muted } = message as BeepPreferenceMessage
  beepPreference = { volume, muted }
  const update: ServerMessage = {
    type: 'BEEP_PREFERENCE_UPDATE',
    payload: beepPreference,
  }
  wsServerInstance.clients.forEach((client) => {
    if (client !== ws && client.readyState === WebSocket.OPEN) {
      sendWebSocketMessage(
        client as ExtWebSocket,
        update,
        'socketManager.BEEP_PREFERENCE'
      )
    }
  })
}

const handleGetState: IncomingMessageHandler = (ws, _message, _clientId) => {
  const stateSnapshot = getUnifiedStateSnapshot()
  const allData = hrmSessionManager.findAll()
  const filteredData = filterHrmData(allData, Date.now(), {
    includeZeroValues: true,
  })

  const payload: InitialStateSnapshotPayload = {
    ...stateSnapshot,
    hrmData: filteredData,
    spotifyData: {
      ...stateSnapshot.spotifyData,
      dashboardPlayerId: dashboardPlayerId(),
    },
    ...(beepPreference && { beepPreference }),
  }
  const initialStateMessage: ServerMessage = {
    type: 'INITIAL_STATE',
    payload: payload,
  }
  sendWebSocketMessage(ws, initialStateMessage, 'socketManager.GET_STATE')
}

/**
 * Resolve which session a message may mutate (spoof guard).
 *
 * The socket's own id (from the connection URL) is trusted; a
 * client-supplied id is honored only when no *other live socket*
 * owns it — otherwise the claim is rejected and the socket's own
 * id is used. This preserves tab rename/migration (fresh ids have
 * no live owner) while preventing one socket from mutating or
 * deleting another live socket's session.
 */
const resolveTargetClientId = (
  ws: ExtWebSocket,
  clientId: string,
  claimedId: string | undefined | null,
  context: string
): string => {
  const target = claimedId || clientId
  if (target === clientId) {
    return target
  }
  const owner = clientSockets.get(target)
  if (owner && owner !== ws) {
    logger.warn(
      { clientId, targetClientId: target, context },
      'Rejecting clientId claim owned by another live socket.'
    )
    return clientId
  }
  return target
}

const handleHrmMetadataUpdate: IncomingMessageHandler = (
  ws,
  message,
  clientId
) => {
  const metadataMsg = message as HrmMetadataUpdateMessage
  const targetClientId = resolveTargetClientId(
    ws,
    clientId,
    metadataMsg.data.clientId,
    'socketManager.handleHrmMetadataUpdate'
  )
  // Clean up old socket connection's default session if this socket previously registered under another ID
  if (clientId !== targetClientId && hrmSessionManager.findById(clientId)) {
    hrmSessionManager.deleteById(clientId)
    clientSessionState.delete(clientId)
  }

  const existingData = hrmSessionManager.findById(targetClientId)
  if (existingData) {
    const updateData: Partial<HrmStreamData> = objectFromNonNullishEntries(
      Object.entries(metadataMsg.data)
    )

    if (!isGenericName(existingData.name) && isGenericName(updateData.name)) {
      delete updateData.name
    }

    hrmSessionManager.save({
      ...existingData,
      ...updateData,
      clientId: targetClientId,
      updatedAt: Date.now(),
    })
  } else {
    // If metadata arrives before initial HR stream for a custom deviceId
    const newClient: HrmStreamData = {
      clientId: targetClientId,
      value: 0,
      maxHr: metadataMsg.data.maxHr ?? 185,
      name: metadataMsg.data.name,
      age: metadataMsg.data.age ?? 30,
      calories: 0,
      updatedAt: Date.now(),
    }
    hrmSessionManager.save(newClient)
    clientSessionState.set(targetClientId, {
      lastUpdate: Date.now(),
      accumulatedCalories: 0,
    })
  }
  broadcastState()
}

const ensureInputSession = (
  _ws: Parameters<IncomingMessageHandler>[0],
  clientId: string
) => {
  let existingData = hrmSessionManager.findById(clientId)
  let inputSessionState = clientSessionState.get(clientId)

  if (!existingData || !inputSessionState) {
    logger.info(
      { clientId },
      'Recreating orphaned session on incoming HRM_INPUT.'
    )
    const newClient: HrmStreamData = {
      clientId: clientId,
      value: 0,
      maxHr: 185,
      age: 30,
      calories: 0,
      updatedAt: Date.now(),
    }
    hrmSessionManager.save(newClient)
    clientSessionState.set(clientId, {
      lastUpdate: Date.now(),
      accumulatedCalories: 0,
    })
    existingData = newClient
    inputSessionState = clientSessionState.get(clientId)!
  }

  return { existingData, inputSessionState }
}

// Sanity check to prevent anomalous calorie values from the client.
// Returns the server value when the client's is rejected.
const resolveClientCalories = (
  clientCalories: number,
  serverCalories: number,
  clientId: string
): number => {
  const diff = Math.abs(clientCalories - serverCalories)
  const isAnomalousJump =
    diff > MAX_CALORIE_JUMP_PER_UPDATE && serverCalories > 0
  const isAnomalousInitialValue =
    serverCalories === 0 && clientCalories > MAX_INITIAL_CALORIES

  if (isAnomalousJump || isAnomalousInitialValue) {
    logger.warn(
      {
        clientId,
        isInitialValue: isAnomalousInitialValue,
      },
      'Anomalous calorie value detected. Using last known server value.'
    )
    return serverCalories
  }
  return clientCalories
}

const handleHrmInput: IncomingMessageHandler = (ws, message, clientId) => {
  const hrmMessage = message as HrmInputMessage
  const targetClientId = resolveTargetClientId(
    ws,
    clientId,
    hrmMessage.data.clientId,
    'socketManager.handleHrmInput'
  )
  if (clientId !== targetClientId && hrmSessionManager.findById(clientId)) {
    hrmSessionManager.deleteById(clientId)
    clientSessionState.delete(clientId)
  }
  const { existingData, inputSessionState } = ensureInputSession(
    ws,
    targetClientId
  )

  if (existingData && inputSessionState) {
    const now = Date.now()
    inputSessionState.lastUpdate = now

    // If client sends value: null, it indicates the device stopped streaming or disconnected
    if (hrmMessage.data.value === null) {
      hrmSessionManager.deleteById(targetClientId)
      clientSessionState.delete(targetClientId)
      broadcast(
        wsServerInstance,
        {
          type: 'DEVICE_OFFLINE',
          payload: { deviceId: targetClientId },
        },
        'socketManager.handleHrmInput.stopped'
      )
    } else {
      let finalCalories = inputSessionState.accumulatedCalories

      // Use the client-provided calories directly
      if (typeof hrmMessage.data.calories === 'number') {
        finalCalories = resolveClientCalories(
          hrmMessage.data.calories,
          inputSessionState.accumulatedCalories,
          targetClientId
        )
        inputSessionState.accumulatedCalories = finalCalories
      }

      // Update the manager with the latest data
      hrmSessionManager.save({
        ...existingData,
        name: hrmMessage.data.name ?? existingData.name,
        age: hrmMessage.data.age ?? existingData.age,
        maxHr: hrmMessage.data.maxHr ?? existingData.maxHr,
        value: hrmMessage.data.value ?? existingData.value,
        calories: roundTo(finalCalories, 4),
        percentage:
          hrmMessage.data.percentage !== undefined
            ? roundTo(hrmMessage.data.percentage, 4)
            : undefined,
        zone: hrmMessage.data.zone,
        updatedAt: now,
      })
    }
  }
  broadcastState()
}

const timerCommandHandlers: Record<TimerCommandMessage['command'], () => void> =
  {
    START: () => services.tabataService.start(),
    PAUSE: () => services.tabataService.pause(),
    STOP: () => services.tabataService.stop(),
  }

const handleTimerCommand: IncomingMessageHandler = (_ws, message, clientId) => {
  const command = (message as TimerCommandMessage).command
  const handler = timerCommandHandlers[command]
  if (handler) {
    handler()
  } else {
    logger.warn({ clientId, message }, 'Unknown timer command received')
  }
}

const handleSetMode: IncomingMessageHandler = (_ws, message, _clientId) => {
  services.tabataService.setMode((message as TimerModeCommandMessage).mode)
}

const handleTimerConfig: IncomingMessageHandler = (_ws, message, _clientId) => {
  const configMessage = message as TimerConfigMessage
  services.tabataService.setConfig({
    workDuration: configMessage.workDuration,
    restDuration: configMessage.restDuration,
  })
}

const handleSpotifyCommand: IncomingMessageHandler = (
  _ws,
  message,
  clientId
) => {
  const commandMsg = message as SpotifyCommandMessage
  logger.info(
    { clientId, command: commandMsg.command },
    'Forwarding Spotify command'
  )

  const spotifyService = services.spotifyService
  const spotifyCommandParams: {
    deviceId?: string
    volume?: number
    play?: boolean
    playlistUri?: string
    contextUri?: string
    uri?: string
    offset?: { position: number }
  } = {}
  if (commandMsg.deviceId) spotifyCommandParams.deviceId = commandMsg.deviceId
  if (commandMsg.volume !== undefined)
    spotifyCommandParams.volume = commandMsg.volume
  // !== undefined (not truthiness): false is the meaningful silent-transfer value.
  if (commandMsg.play !== undefined) spotifyCommandParams.play = commandMsg.play
  if (commandMsg.playlistUri)
    spotifyCommandParams.playlistUri = commandMsg.playlistUri
  if (commandMsg.contextUri)
    spotifyCommandParams.contextUri = commandMsg.contextUri
  if (commandMsg.uri) spotifyCommandParams.uri = commandMsg.uri
  if (commandMsg.offset) spotifyCommandParams.offset = commandMsg.offset

  spotifyService.handleCommand(commandMsg.command, spotifyCommandParams)
}

const messageHandlers: Record<
  ParsedClientMessage['type'],
  IncomingMessageHandler
> = {
  PING: handlePing,
  REGISTER_CLIENT: handleRegisterClient,
  GET_STATE: handleGetState,
  BEEP_PREFERENCE: handleBeepPreference,
  HRM_METADATA_UPDATE: handleHrmMetadataUpdate,
  HRM_INPUT: handleHrmInput,
  TIMER_COMMAND: handleTimerCommand,
  SET_MODE: handleSetMode,
  TIMER_CONFIG: handleTimerConfig,
  SPOTIFY_COMMAND: handleSpotifyCommand,
  DASHBOARD_PLAYER: (ws, message) => {
    if (ws.clientType === 'dashboard') {
      updateDashboardPlayer(ws, (message as DashboardPlayerMessage).deviceId)
    }
  },
}

const handleIncomingMessage = (
  ws: ExtWebSocket,
  messageString: string,
  clientId: string
) => {
  ws.isAlive = true

  // Refresh the lastUpdate timestamp for the client
  const sessionState = clientSessionState.get(clientId)
  if (sessionState) {
    sessionState.lastUpdate = Date.now()
    clientSessionState.set(clientId, sessionState)
  }

  try {
    const parsedJson = JSON.parse(messageString)
    const message = ClientCommandMessageSchema.parse(parsedJson)

    const handler = messageHandlers[message.type]
    if (handler) {
      handler(ws, message, clientId)
    } else {
      logger.warn(
        { clientId, type: message.type },
        'Unknown message type received'
      )
    }
  } catch (e) {
    if (e instanceof z.ZodError) {
      logger.error(
        { clientId, errors: e.issues },
        'WebSocket message validation failed'
      )
    } else {
      logger.error({ clientId, error: e }, 'Error processing incoming message')
    }
  }
}

export { initSocketManager }
