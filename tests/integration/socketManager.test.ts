// tests/integration/socketManager.test.ts
import { once } from 'node:events'
import { setTimeout as delay } from 'node:timers/promises'
import WebSocket from 'ws'
import {
  ServerMessage,
  TimerCommandMessage,
  HrmInputMessage,
} from '../../types/websocket'
import { startServer, ServerProcess, waitForMessage } from './test-helpers'
import { WS_REPLACED_CLOSE_CODE } from '../../constants/websocket'

jest.setTimeout(20000) // 20s timeout for server start and tests

describe('WebSocket Full Integration Test', () => {
  let server: ServerProcess
  const PORT = 3005
  const wsUrl = `ws://127.0.0.1:${PORT}/ws`

  beforeAll(async () => {
    server = await startServer(PORT, {
      WEBSOCKET_WATCHDOG_INTERVAL: '500',
      LOG_LEVEL: 'info',
    })
  })

  afterAll(async () => {
    await server.kill()
  })

  it('shares the live dashboard device with a later controller and clears it on disconnect', async () => {
    const dashboard = new WebSocket(`${wsUrl}?clientId=spotify-dashboard-test`)
    const control = new WebSocket(`${wsUrl}?clientId=spotify-control-test`)
    try {
      await Promise.all([once(dashboard, 'open'), once(control, 'open')])
      const announced = waitForMessage<ServerMessage>(
        control,
        (message) => message.type === 'DASHBOARD_PLAYER_UPDATE'
      )
      dashboard.send(
        JSON.stringify({ type: 'REGISTER_CLIENT', role: 'dashboard' })
      )
      dashboard.send(
        JSON.stringify({ type: 'DASHBOARD_PLAYER', deviceId: 'gym-tv' })
      )
      expect(await announced).toMatchObject({ payload: 'gym-tv' })

      const snapshot = waitForMessage<ServerMessage>(
        control,
        (message) => message.type === 'INITIAL_STATE'
      )
      control.send(JSON.stringify({ type: 'GET_STATE' }))
      expect(await snapshot).toMatchObject({
        payload: { spotifyData: { dashboardPlayerId: 'gym-tv' } },
      })

      const cleared = waitForMessage<ServerMessage>(
        control,
        (message) => message.type === 'DASHBOARD_PLAYER_UPDATE'
      )
      dashboard.close()
      expect(await cleared).toMatchObject({ payload: null })
    } finally {
      dashboard.close()
      control.close()
    }
  })

  it('replaces the old role/socket and logs only the active socket missing its heartbeat', async () => {
    const clientId = 'duplicate-socket-integration'
    const url = `${wsUrl}?clientId=${clientId}`
    let output = ''
    const capture = (chunk: Buffer) => {
      output += chunk.toString()
    }
    server.process.stdout?.on('data', capture)
    const first = new WebSocket(url)
    let replacement: WebSocket | undefined
    try {
      await once(first, 'open')
      const firstPong = waitForMessage<ServerMessage>(
        first,
        (message) => message.type === 'PONG'
      )
      first.send(JSON.stringify({ type: 'REGISTER_CLIENT', role: 'dashboard' }))
      first.send(JSON.stringify({ type: 'PING' }))
      await firstPong

      const firstClosed = once(first, 'close', {
        signal: AbortSignal.timeout(3000),
      })
      replacement = new WebSocket(url, {
        autoPong: false,
        headers: { 'x-forwarded-proto': 'https' },
      })
      const replacementClosed = once(replacement, 'close', {
        signal: AbortSignal.timeout(4000),
      })
      const [[closeCode]] = await Promise.all([
        firstClosed,
        once(replacement, 'open'),
      ])
      expect(closeCode).toBe(WS_REPLACED_CLOSE_CODE)
      const replacementPong = waitForMessage<ServerMessage>(
        replacement,
        (message) => message.type === 'PONG'
      )
      replacement.send(
        JSON.stringify({ type: 'REGISTER_CLIENT', role: 'controller' })
      )
      replacement.send(JSON.stringify({ type: 'PING' }))
      await replacementPong
      await replacementClosed

      for (
        let i = 0;
        i < 50 && !output.includes('WebSocket client disconnected');
        i++
      ) {
        await delay(20)
      }
      const clientLogs = output
        .split('\n')
        .filter((line) => line.startsWith('{'))
        .map((line) => JSON.parse(line))
        .filter((log) => log.clientId === clientId)
      expect(
        clientLogs
          .filter((log) => log.msg === 'WebSocket client connected')
          .map((log) => log.isSecure)
      ).toEqual([false, true])
      expect(
        clientLogs
          .filter((log) => log.msg === 'Client registered')
          .map((log) => log.clientType)
      ).toEqual(['dashboard', 'controller'])
      expect(
        clientLogs.filter((log) =>
          log.msg?.includes('Terminating stale WebSocket connection')
        )
      ).toHaveLength(1)
      expect(
        clientLogs.filter((log) => log.msg === 'WebSocket client disconnected')
      ).toHaveLength(1)
    } finally {
      first.terminate()
      replacement?.terminate()
      server.process.stdout?.off('data', capture)
    }
  })

  it('should handle a full user workflow: connect, send HR, start timer, receive updates, stop timer', async () => {
    const ws = new WebSocket(wsUrl)
    await new Promise((resolve) => ws.on('open', resolve))

    // 1. Get initial state
    const initialStatePromise = waitForMessage<ServerMessage>(
      ws,
      (msg) => msg.type === 'INITIAL_STATE'
    )
    ws.send(JSON.stringify({ type: 'GET_STATE' }))
    const initialState = (await initialStatePromise) as Extract<
      ServerMessage,
      { type: 'INITIAL_STATE' }
    >
    expect(initialState.type).toBe('INITIAL_STATE')

    // 2. Send HR data and wait for the update
    const hrUpdatePromise = waitForMessage<ServerMessage>(
      ws,
      (msg) =>
        msg.type === 'HRM_UPDATE' &&
        msg.payload.some((c) => c.name === 'Workflow Test' && c.value === 135)
    )
    const hrmInput: HrmInputMessage = {
      type: 'HRM_INPUT',
      data: { value: 135, name: 'Workflow Test' },
    }
    ws.send(JSON.stringify(hrmInput))
    const hrUpdate = (await hrUpdatePromise) as Extract<
      ServerMessage,
      { type: 'HRM_UPDATE' }
    >
    const clientData = hrUpdate.payload.find((c) => c.name === 'Workflow Test')
    expect(clientData).toBeDefined()
    expect(clientData?.value).toBe(135)

    // 3. Start the timer and wait for the PREPARE phase
    const prepareUpdatePromise = waitForMessage<ServerMessage>(
      ws,
      (msg) =>
        msg.type === 'TIMER_UPDATE' &&
        msg.payload.isRunning === true &&
        msg.payload.currentPhase === 'PREPARE'
    )
    const startCommand: TimerCommandMessage = {
      type: 'TIMER_COMMAND',
      command: 'START',
    }
    ws.send(JSON.stringify(startCommand))
    const prepareUpdate = (await prepareUpdatePromise) as Extract<
      ServerMessage,
      { type: 'TIMER_UPDATE' }
    >
    expect(prepareUpdate.payload.isRunning).toBe(true)
    expect(prepareUpdate.payload.currentPhase).toBe('PREPARE')

    // 4. Stop the timer and wait for the IDLE phase
    const stopUpdatePromise = waitForMessage<ServerMessage>(
      ws,
      (msg) =>
        msg.type === 'TIMER_UPDATE' &&
        msg.payload.isRunning === false &&
        msg.payload.currentPhase === 'IDLE'
    )
    const stopCommand: TimerCommandMessage = {
      type: 'TIMER_COMMAND',
      command: 'STOP',
    }
    ws.send(JSON.stringify(stopCommand))
    const stopUpdate = (await stopUpdatePromise) as Extract<
      ServerMessage,
      { type: 'TIMER_UPDATE' }
    >
    expect(stopUpdate.payload.isRunning).toBe(false)
    expect(stopUpdate.payload.currentPhase).toBe('IDLE')

    ws.close()
  })

  it('should retain session if client reconnects within grace period', async () => {
    const clientId = 'grace-period-test-client'
    const wsUrlWithId = `${wsUrl}?clientId=${clientId}`

    // 1. First connection
    const ws1 = new WebSocket(wsUrlWithId)
    await new Promise((resolve) => ws1.on('open', resolve))

    // Send some data to establish the session
    const ackPromise = waitForMessage<ServerMessage>(
      ws1,
      (msg) =>
        msg.type === 'HRM_UPDATE' &&
        msg.payload.some((c) => c.clientId === clientId)
    )
    const hrmInput: HrmInputMessage = {
      type: 'HRM_INPUT',
      data: { value: 150, name: 'Grace Test' },
    }
    ws1.send(JSON.stringify(hrmInput))
    await ackPromise

    // 2. Disconnect abruptly
    ws1.terminate()

    // 3. Reconnect within the grace period (default is 5s)
    const ws2 = new WebSocket(wsUrlWithId)
    await new Promise((resolve) => ws2.on('open', resolve))

    // 4. Verify that the session data still exists
    const finalStatePromise = waitForMessage<ServerMessage>(
      ws2,
      (msg) =>
        msg.type === 'HRM_UPDATE' &&
        msg.payload.some(
          (c) => c.clientId === clientId && c.name === 'Grace Test'
        )
    )
    const hrmInput2: HrmInputMessage = {
      type: 'HRM_INPUT',
      data: { value: 151 },
    }
    ws2.send(JSON.stringify(hrmInput2))
    const finalState = (await finalStatePromise) as Extract<
      ServerMessage,
      { type: 'HRM_UPDATE' }
    >

    const clientData = finalState.payload.find((c) => c.clientId === clientId)
    expect(clientData).toBeDefined()
    expect(clientData?.name).toBe('Grace Test')
    expect(clientData?.value).toBe(151)

    ws2.close()
  })

  it('should retain session shortly after disconnect (multi-tab support)', async () => {
    // Contract from #9648: the aggressive 5s grace cleanup was removed so one
    // client can hold multiple tabs; sessions purge via TTL, not disconnect.
    // A session idle for 6s (under the 30s staleness threshold) must survive.
    const clientId = 'cleanup-test-client'
    const wsUrlWithId = `${wsUrl}?clientId=${clientId}`

    // 1. First connection
    const ws1 = new WebSocket(wsUrlWithId)
    await new Promise((resolve) => ws1.on('open', resolve))
    const ackPromise = waitForMessage<ServerMessage>(
      ws1,
      (msg) =>
        msg.type === 'HRM_UPDATE' &&
        msg.payload.some((c) => c.clientId === clientId)
    )
    ws1.send(
      JSON.stringify({
        type: 'HRM_INPUT',
        data: { value: 120, name: 'Cleanup Test' },
      })
    )
    await ackPromise
    ws1.terminate()

    // 2. Wait past the old 5s grace period + buffer (1s)
    await new Promise((resolve) => setTimeout(resolve, 6000))

    // 3. Reconnect and check that the session survived
    const ws2 = new WebSocket(wsUrlWithId)
    await new Promise((resolve) => ws2.on('open', resolve))
    const statePromise = waitForMessage<ServerMessage>(
      ws2,
      (msg) => msg.type === 'INITIAL_STATE'
    )
    ws2.send(JSON.stringify({ type: 'GET_STATE' }))
    const state = (await statePromise) as Extract<
      ServerMessage,
      { type: 'INITIAL_STATE' }
    >

    const clientData = state.payload.hrmData.find(
      (c) => c.clientId === clientId
    )
    expect(clientData?.name).toBe('Cleanup Test')
    expect(clientData?.value).toBe(120)

    ws2.close()
  })

  it('relays the Beeps control to every dashboard and to later joiners', async () => {
    const open = async () => {
      const socket = new WebSocket(wsUrl)
      await new Promise((resolve) => socket.on('open', resolve))
      return socket
    }
    const setter = await open()
    const other = await open()
    const echoes: string[] = []
    setter.on('message', (data) => {
      if (String(data).includes('BEEP_PREFERENCE_UPDATE')) {
        echoes.push(String(data))
      }
    })

    const relayed = waitForMessage<ServerMessage>(
      other,
      (msg) => msg.type === 'BEEP_PREFERENCE_UPDATE'
    )
    setter.send(
      JSON.stringify({ type: 'BEEP_PREFERENCE', volume: 25, muted: true })
    )
    expect(await relayed).toMatchObject({
      payload: { volume: 25, muted: true },
    })

    expect(echoes).toEqual([])

    const late = await open()
    const initial = waitForMessage<ServerMessage>(
      late,
      (msg) => msg.type === 'INITIAL_STATE'
    )
    late.send(JSON.stringify({ type: 'GET_STATE' }))
    expect(await initial).toMatchObject({
      payload: { beepPreference: { volume: 25, muted: true } },
    })

    for (const socket of [setter, other, late]) socket.close()
  })
})
