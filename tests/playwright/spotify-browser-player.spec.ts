import { expect, test, type Page, type WebSocketRoute } from '@playwright/test'

const storageState = process.env.SPOTIFY_STORAGE_STATE
const deviceKey = 'hrm-spotify-local-device-id'
const lockName = 'hrm-spotify-player'
const deviceId = (page: Page) =>
  page.evaluate((key) => localStorage.getItem(key), deviceKey)
const playerLocks = (page: Page) =>
  page.evaluate(async (name) => {
    const { held, pending } = await navigator.locks.query()
    return {
      held: held?.filter((lock) => lock.name === name).length ?? 0,
      pending: pending?.filter((lock) => lock.name === name).length ?? 0,
    }
  }, lockName)

test('custom player label persists after reload and can be cleared', async ({
  page,
}) => {
  await page.goto('/client/settings')
  const input = page.getByRole('textbox', {
    name: 'Browser player label (optional)',
  })
  await input.fill('Gym TV')
  await input.blur()
  await page.reload()
  await expect(input).toHaveValue('Gym TV')
  await input.fill('')
  await input.blur()
  await page.reload()
  await expect(input).toHaveValue('')
})

test('remote device selection prefers the live dashboard and preserves explicit choices', async ({
  page,
}, testInfo) => {
  let socket: WebSocketRoute | undefined
  await page.routeWebSocket('**/ws?*', (ws) => {
    ws.onMessage((raw) => {
      if (JSON.parse(String(raw)).type === 'GET_STATE') socket = ws
    })
  })
  await page.goto('/client/control')
  await expect.poll(() => !!socket).toBe(true)
  expect(await deviceId(page)).toBeNull()
  const stale = {
    id: 'stale',
    name: 'HRM Web Player (Linux · Chrome · dcb8)',
    is_active: false,
  }
  const dashboard = { id: 'dashboard', name: 'Gym TV', is_active: false }
  const phone = { id: 'phone', name: 'Phone', is_active: false }
  const speaker = { id: 'speaker', name: 'Speaker', is_active: false }
  const poll = (devices: (typeof stale)[]) =>
    socket!.send(
      JSON.stringify({
        type: 'SPOTIFY_UPDATE',
        payload: { devices },
      })
    )
  const select = page.getByTestId('spotify-device-select').getByRole('combobox')
  poll([stale, dashboard, phone, speaker])
  await expect(select).toHaveText(stale.name)
  socket!.send(
    JSON.stringify({ type: 'DASHBOARD_PLAYER_UPDATE', payload: dashboard.id })
  )
  await expect(select).toHaveText(dashboard.name)
  await select.click()
  await page.getByTestId('spotify-device-select-option-phone').click()
  poll([stale, dashboard, phone, { ...speaker, is_active: true }])
  await select.click()
  await expect(
    page.getByTestId('spotify-device-select-option-speaker')
  ).toHaveText('Speaker (Active)')
  await page.keyboard.press('Escape')
  await expect(select).toHaveText(phone.name)
  await page.screenshot({ path: testInfo.outputPath('sticky-device.png') })
  await select.click()
  await page.getByTestId('spotify-device-select-option-stale').click()
  poll([stale, dashboard, { ...phone, is_active: true }, speaker])
  await select.click()
  await expect(
    page.getByTestId('spotify-device-select-option-phone')
  ).toHaveText('Phone (Active)')
  await page.keyboard.press('Escape')
  await expect(select).toHaveText(stale.name)
  poll([dashboard, { ...phone, is_active: true }, speaker])
  await expect(select).toHaveText('Phone (Active)')
  poll([stale, dashboard, phone, speaker])
  await expect(select).toHaveText(dashboard.name)
  socket!.send(
    JSON.stringify({ type: 'DASHBOARD_PLAYER_UPDATE', payload: null })
  )
  await expect(select).toHaveText(stale.name)
})

test.describe('real Spotify session', () => {
  test.skip(
    !storageState,
    'Set SPOTIFY_STORAGE_STATE to a real Spotify Premium session for this server'
  )
  test.use({ storageState })

  test('only the owning dashboard connects and a waiting dashboard takes over', async ({
    page,
    context,
  }) => {
    test.setTimeout(120_000)
    const control = await context.newPage()
    await control.goto('/client/control')
    const connect = await context.newPage()
    await connect.goto('/client/connect')
    const session = await control.request.get('/api/auth/session')
    expect(session.ok()).toBe(true)
    expect(Boolean((await session.json()).user)).toBe(true)
    await expect
      .poll(() => playerLocks(control))
      .toEqual({ held: 0, pending: 0 })

    await page.goto('/')
    await expect.poll(() => deviceId(page), { timeout: 45_000 }).toBeTruthy()
    const originalId = await deviceId(page)
    const dropdown = control.getByTestId('spotify-device-select')
    await dropdown.click({ timeout: 30_000 })
    await expect(
      control.getByTestId(`spotify-device-select-option-${originalId}`)
    ).toHaveText(/HRM Web Player \(.+ · .+ · [0-9a-f]{4}\).*\(This Browser\)/)

    const waiting = await context.newPage()
    await waiting.goto('/')
    await expect
      .poll(() => playerLocks(waiting))
      .toEqual({ held: 1, pending: 1 })
    expect(await deviceId(waiting)).toBe(originalId)
    await page.goto('/client/settings')
    await expect
      .poll(() => deviceId(waiting), { timeout: 45_000 })
      .not.toBe(originalId)
    await expect.poll(() => deviceId(waiting), { timeout: 45_000 }).toBeTruthy()
    await expect
      .poll(() => playerLocks(waiting))
      .toEqual({ held: 1, pending: 0 })
    await waiting.goto('/client/settings')
    await expect.poll(() => deviceId(control)).toBeNull()
  })

  test('token network failure exposes a working dashboard retry', async ({
    page,
  }) => {
    test.setTimeout(90_000)
    const cdp = await page.context().newCDPSession(page)
    await cdp.send('Network.enable')
    await cdp.send('Network.setBlockedURLs', {
      urls: ['*/api/spotify/access-token'],
    })
    const failure = page.waitForEvent('requestfailed', {
      predicate: (request) =>
        new URL(request.url()).pathname.endsWith('/api/spotify/access-token'),
      timeout: 45_000,
    })
    await page.goto('/')
    await failure
    await page.getByRole('button', { name: 'Open dashboard menu' }).click()
    const retry = page.getByRole('menuitem', { name: 'Retry browser player' })
    await expect(retry).toBeVisible({ timeout: 30_000 })
    expect(await deviceId(page)).toBeNull()
    await cdp.send('Network.setBlockedURLs', { urls: [] })
    await retry.click()
    await expect.poll(() => deviceId(page), { timeout: 45_000 }).toBeTruthy()
  })
})
