// Real-socket liveness integration tests (#9974): no server build, no mocks
// of the socket layer. A real ws server and real clients exercise the
// ConnectionMonitor heartbeat and the socket-manager stale sweep.
import { Server as WebSocketServer, WebSocket } from 'ws'
import { AddressInfo } from 'net'
import { ConnectionMonitor, MAX_MISSED_PONGS } from '../../utils/websocketUtils'
import {
  DISCONNECTED_GRACE_MS,
  initSocketManager,
  resetSocketManager,
  sweepStaleClients,
} from '../../utils/socketManager'
import { AppServices } from '../../lib/services'
import { ServerMessage, StateSnapshot } from '../../types/websocket'

jest.setTimeout(15000)

const waitFor = async (
  condition: () => boolean,
  timeoutMs = 3000
): Promise<void> => {
  const start = Date.now()
  while (!condition()) {
    if (Date.now() - start > timeoutMs) {
      throw new Error('Timed out waiting for condition')
    }
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
}

const connectClient = (port: number, clientId?: string): Promise<WebSocket> =>
  new Promise((resolve, reject) => {
    const ws = new WebSocket(
      `ws://127.0.0.1:${port}/ws${clientId ? `?clientId=${clientId}` : ''}`
    )
    ws.on('open', () => resolve(ws))
    ws.on('error', reject)
  })

const waitForMessage = <T>(
  ws: WebSocket,
  predicate: (message: T) => boolean,
  timeoutMs = 3000
): Promise<T> =>
  new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      ws.off('message', onMessage)
      reject(new Error('Timed out waiting for matching message'))
    }, timeoutMs)
    const onMessage = (data: Buffer) => {
      const message = JSON.parse(data.toString()) as T
      if (predicate(message)) {
        clearTimeout(timeout)
        ws.off('message', onMessage)
        resolve(message)
      }
    }
    ws.on('message', onMessage)
  })

describe('ConnectionMonitor missed-pong policy (real sockets)', () => {
  let wss: WebSocketServer
  let port: number
  let monitor: ConnectionMonitor | null = null

  beforeEach(async () => {
    wss = new WebSocketServer({ port: 0 })
    await new Promise<void>((resolve) => wss.on('listening', resolve))
    port = (wss.address() as AddressInfo).port
  })

  afterEach(async () => {
    monitor?.stop()
    monitor = null
    wss.clients.forEach((client) => client.terminate())
    await new Promise<void>((resolve) => wss.close(() => resolve()))
  })

  it('terminates only after MAX_MISSED_PONGS consecutive missed pongs', async () => {
    // No pong listener: the client auto-pongs at protocol level, but nothing
    // marks the socket alive, exactly like a half-open/backgrounded socket.
    wss.on('connection', (ws) => {
      ;(ws as { isAlive: boolean }).isAlive = true
    })
    const client = await connectClient(port)
    let closed = false
    client.on('close', () => {
      closed = true
    })
    monitor = new ConnectionMonitor(wss, 15)
    monitor.start()

    // Survives the first missed-pong sweeps (previously terminated at one).
    await new Promise((resolve) => setTimeout(resolve, 40))
    expect(closed).toBe(false)
    expect(MAX_MISSED_PONGS).toBeGreaterThanOrEqual(3)

    await waitFor(() => closed)
    expect(closed).toBe(true)
  })

  it('keeps a ponging client alive indefinitely', async () => {
    wss.on('connection', (ws) => {
      const ext = ws as { isAlive: boolean; missedPongs?: number }
      ext.isAlive = true
      ws.on('pong', () => {
        ext.isAlive = true
        ext.missedPongs = 0
      })
    })
    const client = await connectClient(port)
    let closed = false
    client.on('close', () => {
      closed = true
    })
    monitor = new ConnectionMonitor(wss, 15)
    monitor.start()

    await new Promise((resolve) => setTimeout(resolve, 200))
    expect(closed).toBe(false)
    client.close()
  })
})

describe('stale sweep (real sockets via initSocketManager)', () => {
  let wss: WebSocketServer
  let port: number

  beforeEach(async () => {
    process.env.NODE_ENV = 'test'
    wss = new WebSocketServer({ port: 0 })
    await new Promise<void>((resolve) => wss.on('listening', resolve))
    port = (wss.address() as AddressInfo).port
    initSocketManager(
      wss,
      () => ({}) as unknown as StateSnapshot,
      {} as unknown as AppServices
    )
  })

  afterEach(async () => {
    resetSocketManager()
    wss.clients.forEach((client) => client.terminate())
    await new Promise<void>((resolve) => wss.close(() => resolve()))
  })

  it('accepts HRM input after a socket-manager restart resets server memory', async () => {
    const clientId = 'restart-resume-client'
    const first = await connectClient(port, clientId)
    const firstAck = waitForMessage<ServerMessage>(
      first,
      (message) =>
        message.type === 'HRM_UPDATE' &&
        message.payload.some(
          (client) => client.clientId === clientId && client.value === 136
        )
    )
    first.send(
      JSON.stringify({
        type: 'HRM_INPUT',
        data: { value: 136, name: 'Restart Resume' },
      })
    )
    await firstAck
    first.terminate()
    await waitFor(() => wss.clients.size === 0)

    resetSocketManager()
    await new Promise<void>((resolve) => wss.close(() => resolve()))

    wss = new WebSocketServer({ port: 0 })
    await new Promise<void>((resolve) => wss.on('listening', resolve))
    port = (wss.address() as AddressInfo).port
    initSocketManager(
      wss,
      () => ({}) as unknown as StateSnapshot,
      {} as unknown as AppServices
    )

    const reconnected = await connectClient(port, clientId)
    const resumed = waitForMessage<ServerMessage>(
      reconnected,
      (message) =>
        message.type === 'HRM_UPDATE' &&
        message.payload.some(
          (client) => client.clientId === clientId && client.value === 137
        )
    )
    reconnected.send(
      JSON.stringify({
        type: 'HRM_INPUT',
        data: { value: 137, name: 'Restart Resume' },
      })
    )
    const update = (await resumed) as Extract<
      ServerMessage,
      { type: 'HRM_UPDATE' }
    >
    expect(
      update.payload.find((client) => client.clientId === clientId)
    ).toMatchObject({
      name: 'Restart Resume',
      value: 137,
    })
    reconnected.close()
  })

  it('never evicts an OPEN socket, and cleans up only after disconnect grace', async () => {
    const client = await connectClient(port, 'liveness-client')
    await waitFor(() => wss.clients.size === 1)

    // Quiet for far past the stale threshold, but the socket is OPEN.
    expect(sweepStaleClients(Date.now() + 60 * 60_000)).toEqual([])

    client.close()
    await waitFor(() => wss.clients.size === 0)

    // Within the disconnect grace: session retained.
    expect(sweepStaleClients(Date.now() + 60_000)).toEqual([])

    // Past the grace (and past the stale threshold): swept.
    expect(
      sweepStaleClients(Date.now() + DISCONNECTED_GRACE_MS + 60_000)
    ).toEqual(['liveness-client'])
  })
})
