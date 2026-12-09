import { execFileSync } from 'node:child_process'
import { startServer } from './test-helpers'

it('redacts real Pino output and suppresses only expected request and polling noise', () => {
  const output = execFileSync(
    process.execPath,
    [
      '--input-type=module',
      '-e',
      `
    import { once } from 'node:events'
    import { createServer } from 'node:http'
    import logger, { httpLogger } from './dist/utils/logger.server.js'
    import { handleSpotifyApiError } from './dist/services/spotifyApiErrorHandling.js'

    const server = createServer((req, res) => {
      if (req.url === '/poll-failure') {
        req.socket.destroy()
        return
      }
      httpLogger(req, res)
      if (req.url.startsWith('/missing')) res.statusCode = 404
      res.end()
    })
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    try {
      const base = 'http://127.0.0.1:' + server.address().port
      const headers = {
        authorization: 'Bearer integration-auth',
        cookie: 'session=integration-cookie',
        'x-internal-token-secret': 'integration-internal-header',
      }
      for (const route of ['/normal', '/quiet?_rsc=1', '/missing?_rsc=1']) {
        await fetch(base + route, { headers })
      }
      logger.info({
        req: { headers },
        access_token: 'integration-root-access',
        refresh_token: 'integration-root-refresh',
        tokens: {
          access_token: 'integration-nested-access',
          refresh_token: 'integration-nested-refresh',
        },
      }, 'redaction fixture')
      for (let i = 0; i < 3; i++) {
        try {
          await fetch(base + '/poll-failure')
        } catch (error) {
          await handleSpotifyApiError(error, () => {})
        }
      }
    } finally {
      server.close()
    }
  `,
    ],
    {
      encoding: 'utf8',
      env: { ...process.env, NODE_ENV: 'production', LOG_LEVEL: 'info' },
      timeout: 15000,
    }
  )
  const logs = output
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line))
  expect(output).not.toMatch(
    /integration-(?:auth|cookie|internal-header|(?:root|nested)-(?:access|refresh))/
  )
  expect(logs.find((log) => log.req?.url === '/normal')?.req).toEqual(
    expect.objectContaining({ method: 'GET', url: '/normal' })
  )
  expect(
    logs.find((log) => log.req?.url === '/normal')?.req
  ).not.toHaveProperty('headers')
  expect(logs.find((log) => log.req?.url === '/quiet?_rsc=1')).toBeUndefined()
  expect(logs.find((log) => log.req?.url === '/missing?_rsc=1')?.level).toBe(40)
  const warnings = logs.filter((log) =>
    log.msg?.includes('during Spotify polling')
  )
  expect(warnings).toHaveLength(1)
  expect(warnings[0]).toMatchObject({ level: 40 })
  expect(warnings[0]).not.toHaveProperty('err')
  expect(warnings[0]).not.toHaveProperty('stack')
})

it('blocks malformed Next-Action before the actual page handler without blocking normal POSTs', async () => {
  const port = 31966
  const base = `http://127.0.0.1:${port}`
  const server = await startServer(port, {
    HOST: '127.0.0.1',
    NEXTAUTH_URL: base,
  })
  try {
    const rejected = await fetch(`${base}/client/settings`, {
      method: 'POST',
      headers: { 'Next-Action': 'x' },
    })
    expect(rejected.status).toBe(400)
    expect(await rejected.text()).toBe('')

    const route = `${base}/api/internal/token-delivery`
    for (const action of [null, '0'.repeat(42)]) {
      const response = await fetch(route, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          ...(action && { 'Next-Action': action }),
        },
        body: '{}',
      })
      expect(response.status).toBe(400)
      await expect(response.json()).resolves.toHaveProperty(
        'error',
        'Bad Request: Missing token data.'
      )
    }
  } finally {
    await server.kill()
  }
}, 90000)
