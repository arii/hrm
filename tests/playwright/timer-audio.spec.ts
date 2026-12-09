import { once } from 'node:events'
import WebSocket from 'ws'
import { expect, test } from './fixtures'
import {
  mockLoggedInSession,
  startTimer,
  stopTimer,
  waitForPageReady,
  waitForWebSocketConnection,
} from './lib'

type PlayLog = {
  calls: string[]
  countdown?: HTMLMediaElement
  countdownTimes: (string | null | undefined)[]
}

// End-to-end guard for the timer beeps: server timer -> WebSocket ->
// useAudio -> audioManager -> HTMLMediaElement.play on the dashboard.
test.describe('Timer audio', () => {
  test('dashboard plays countdown and phase beeps when the timer runs', async ({
    dashboardPage,
    request,
  }, testInfo) => {
    test.setTimeout(60_000)

    await dashboardPage.addInitScript(() => {
      const log: PlayLog = { calls: [], countdownTimes: [] }
      ;(window as unknown as { __audioLog: PlayLog }).__audioLog = log
      const originalPlay = HTMLMediaElement.prototype.play
      HTMLMediaElement.prototype.play = function play() {
        log.calls.push(this.currentSrc || this.src)
        if (this.src.endsWith('/countdown-go.wav')) {
          log.countdown = this
          log.countdownTimes.push(
            document.querySelector('[data-testid="timer-countdown"]')
              ?.textContent
          )
        }
        return originalPlay.call(this)
      }
    })

    await dashboardPage.goto('/')
    await waitForPageReady(dashboardPage)
    // A user gesture lets TimerSoundProvider unlock audio.
    await dashboardPage.mouse.click(5, 5)

    const playedFiles = () =>
      dashboardPage.evaluate(() =>
        (window as unknown as { __audioLog: PlayLog }).__audioLog.calls.map(
          (src) => src.split('/').pop()
        )
      )

    // Unlock primes each beep once; anything beyond that is a timer beep.
    await expect.poll(playedFiles).toHaveLength(2)

    const websocketUrl = new URL('/ws', testInfo.project.use.baseURL)
    websocketUrl.protocol = 'ws:'
    let socket = new WebSocket(websocketUrl)
    const send = (message: object) => socket.send(JSON.stringify(message))
    const command = (command: 'START' | 'PAUSE' | 'STOP') =>
      send({ type: 'TIMER_COMMAND', command })
    const phase = dashboardPage.getByTestId('timer-phase')
    const countdown = () =>
      dashboardPage.evaluate(() => {
        const audio = (window as unknown as { __audioLog: PlayLog }).__audioLog
          .countdown
        return { paused: audio?.paused, time: audio?.currentTime }
      })
    const timerPlays = async () => (await playedFiles()).slice(2)
    const expectPlayingAtThree = async (count: number) => {
      await expect
        .poll(() =>
          dashboardPage.evaluate(() =>
            (
              window as unknown as { __audioLog: PlayLog }
            ).__audioLog.countdownTimes.slice(1)
          )
        )
        .toEqual(Array<string>(count).fill('03'))
      await expect.poll(async () => (await countdown()).paused).toBe(false)
    }
    const expectRewound = async () => {
      await expect.poll(countdown).toEqual({ paused: true, time: 0 })
    }
    try {
      await once(socket, 'open')
      command('START')
      await expectPlayingAtThree(1)
      command('PAUSE')
      await expectRewound()
      command('START')
      await expect(phase).toHaveText('WORK')
      expect(await timerPlays()).toEqual(['countdown-go.wav', 'beep-hi.wav'])

      command('STOP')
      await expect(phase).not.toHaveText('WORK')
      command('START')
      await expectPlayingAtThree(2)
      const disconnected = once(socket, 'close')
      const reset = await request.post('/api/debug/reset')
      expect(reset.ok()).toBe(true)
      await expectRewound()
      await disconnected
      await waitForWebSocketConnection(dashboardPage)
      socket = new WebSocket(websocketUrl)
      await once(socket, 'open')

      send({ type: 'TIMER_CONFIG', workDuration: 2, restDuration: 10 })
      command('START')
      await expectPlayingAtThree(3)
      await expect(phase).toHaveText('WORK')
      await expect(phase).toHaveText('REST', { timeout: 3000 })
      await expect
        .poll(timerPlays)
        .toEqual([
          'countdown-go.wav',
          'beep-hi.wav',
          'countdown-go.wav',
          'countdown-go.wav',
          'beep-hi.wav',
        ])
    } finally {
      socket.close()
    }
  })

  test('muting beeps on one dashboard silences dashboards on other devices', async ({
    browser,
    dashboardPage,
    controlPage,
  }) => {
    test.setTimeout(60_000)

    // A separate context shares no localStorage: another device.
    const otherDevice = await browser.newContext({
      baseURL: test.info().project.use.baseURL,
    })
    await mockLoggedInSession(otherDevice)
    await otherDevice.addInitScript(() => {
      const log: Pick<PlayLog, 'calls'> = { calls: [] }
      ;(window as unknown as { __audioLog: PlayLog }).__audioLog = log
      const originalPlay = HTMLMediaElement.prototype.play
      HTMLMediaElement.prototype.play = function play() {
        if (!this.muted && this.volume > 0) log.calls.push(this.src)
        return originalPlay.call(this)
      }
    })
    const otherTab = await otherDevice.newPage()
    for (const tab of [dashboardPage, otherTab]) {
      await tab.goto('/')
      await waitForPageReady(tab)
      await tab.mouse.click(5, 5)
    }
    const audiblePlays = () =>
      otherTab.evaluate(
        () =>
          (window as unknown as { __audioLog: PlayLog }).__audioLog.calls.length
      )
    await expect.poll(audiblePlays).toBe(2)

    await dashboardPage
      .getByRole('button', { name: 'Mute timer beeps' })
      .click()
    await expect(
      otherTab.getByRole('button', { name: 'Unmute timer beeps' })
    ).toBeVisible()

    await controlPage.goto('/client/control')
    await waitForPageReady(controlPage)
    await startTimer(controlPage)
    // The countdown and WORK beeps have both fired once WORK shows.
    await expect(otherTab.getByTestId('timer-phase')).toHaveText('WORK', {
      timeout: 30_000,
    })
    await otherTab.waitForTimeout(1000)
    expect(await audiblePlays()).toBe(2)

    await stopTimer(controlPage, dashboardPage)
    await otherDevice.close()
  })
})
