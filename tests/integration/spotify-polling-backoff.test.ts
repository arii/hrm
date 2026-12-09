import { execFileSync } from 'node:child_process'

it('backs off both real SDK socket timeouts, logs warnings and resumes normal polling after recovery', () => {
  const output = execFileSync(
    process.execPath,
    [
      '--input-type=module',
      '-e',
      `
      import { once } from 'node:events'
      import { mkdtemp, rm } from 'node:fs/promises'
      import { createServer } from 'node:http'
      import { tmpdir } from 'node:os'
      import { join } from 'node:path'
      import { setTimeout as delay } from 'node:timers/promises'
      import { SpotifyPolling } from './dist/services/spotifyPolling.js'

      const cwd = process.cwd()
      const directory = await mkdtemp(join(tmpdir(), 'hrm-spotify-backoff-'))
      const requests = { playback: [], devices: [] }
      const server = createServer((req, res) => {
        const track = req.url.endsWith('/devices') ? requests.devices : requests.playback
        track.push(performance.now())
        if (track.length <= 3) return
        if (track === requests.devices) {
          res.setHeader('content-type', 'application/json')
          res.end('{"devices":[]}')
        } else {
          res.writeHead(204).end()
        }
      })
      server.listen(0, '127.0.0.1')
      await once(server, 'listening')
      const realFetch = globalThis.fetch
      globalThis.fetch = (input, init) => {
        const url = new URL(input)
        if (url.hostname !== 'api.spotify.com') throw new Error('Unexpected upstream')
        return realFetch('http://127.0.0.1:' + server.address().port + url.pathname, {
          ...init, signal: AbortSignal.timeout(120),
        })
      }
      let service
      try {
        process.chdir(directory)
        service = await SpotifyPolling.create(() => {})
        await service.handleTokenUpdate({
          provider: 'spotify', sub: 'fixture', access_token: 'test-access',
          refresh_token: 'test-refresh', scope: '', expires_in: 3600,
          obtainedAt: Date.now(),
        })
        const deadline = performance.now() + 5500
        while (Math.min(requests.playback.length, requests.devices.length) < 5 &&
            performance.now() < deadline) await delay(20)
        console.log(JSON.stringify({ requests }))
      } finally {
        service?.cleanup()
        server.closeAllConnections()
        server.close()
        process.chdir(cwd)
        await rm(directory, { recursive: true, force: true })
      }
      `,
    ],
    {
      encoding: 'utf8',
      timeout: 10000,
      env: {
        ...process.env,
        NODE_ENV: 'production',
        LOG_LEVEL: 'warn',
        NEXTAUTH_SECRET: 'integration-spotify-secret-not-for-production',
        NEXTAUTH_URL: 'http://127.0.0.1',
        SPOTIFY_CLIENT_ID: 'test-id',
        SPOTIFY_CLIENT_SECRET: 'test-secret',
        SPOTIFY_POLLING_INTERVAL_MS: '100',
        SPOTIFY_DEVICE_POLLING_INTERVAL_MS: '100',
      },
    }
  )
  const logs = output
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line))
  const { requests } = logs.find((log) => log.requests)
  for (const times of [requests.playback, requests.devices] as number[][]) {
    expect(times.length).toBeGreaterThanOrEqual(5)
    const [first, second, third, recovered, normal] = times as [
      number,
      number,
      number,
      number,
      number,
    ]
    expect(third - second).toBeGreaterThan(second - first)
    expect(recovered - third).toBeGreaterThan(third - second)
    expect(normal - recovered).toBeLessThan(220)
  }
  const playbackWarnings = logs.filter((log) =>
    log.msg?.includes('during Spotify polling')
  )
  expect(playbackWarnings.map((log) => log.level)).toEqual([40])
  expect(playbackWarnings[0]).not.toHaveProperty('err')
  const deviceWarnings = logs.filter(
    (log) => log.msg === 'Transient timeout fetching Spotify devices'
  )
  expect(deviceWarnings.map((log) => log.level)).toEqual([40, 40, 40])
}, 15000)
