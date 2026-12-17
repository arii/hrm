// #9975: unauthenticated Spotify calls return a clean 401 JSON and log a
// warn line without a stack trace. Exercises the real withErrorHandler and
// ApiError; only the logger sink is stubbed so its arguments can be read.
import { NextRequest, NextResponse } from 'next/server'

jest.mock('@/utils/logger', () => ({
  __esModule: true,
  default: {
    debug: jest.fn(),
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
    child: jest.fn(() => ({
      debug: jest.fn(),
      info: jest.fn(),
      warn: jest.fn(),
      error: jest.fn(),
    })),
  },
}))

import logger from '@/utils/logger'
import { withErrorHandler } from '@/lib/middleware/errorHandler'
import { ApiError } from '@/lib/errors'

const warnCalls = () => (logger.warn as jest.Mock).mock.calls as unknown[][]

describe('handled ApiError responses (integration)', () => {
  beforeEach(() => {
    jest.clearAllMocks()
  })

  it('returns clean 401 JSON for unauthenticated Spotify calls, with no stack in the log', async () => {
    const handler = withErrorHandler(async () => {
      throw new ApiError(401, 'Not authenticated or token is missing.')
    })
    const response = await handler(
      new NextRequest('http://localhost/api/spotify/playlists'),
      { params: Promise.resolve({}) } as never
    )
    expect(response.status).toBe(401)
    await expect(response.json()).resolves.toEqual({
      error: 'Not authenticated or token is missing.',
    })

    expect(logger.warn).toHaveBeenCalledTimes(1)
    for (const call of warnCalls()) {
      for (const arg of call) {
        const text = typeof arg === 'string' ? arg : (JSON.stringify(arg) ?? '')
        expect(text).not.toContain('ApiError')
        expect(text).not.toMatch(/\n\s+at\s/)
      }
      // No error object (which a serializer would expand to a stack).
      expect(call[0]).toEqual({ statusCode: 401 })
    }
    expect(logger.error).not.toHaveBeenCalled()
  })

  it('still logs unexpected errors at error level with a generic 500', async () => {
    const handler = withErrorHandler(async () => {
      throw new Error('boom')
    })
    const response = await handler(
      new NextRequest('http://localhost/api/spotify/playlists'),
      { params: Promise.resolve({}) } as never
    )
    expect(response.status).toBe(500)
    await expect(response.json()).resolves.toEqual({
      error: 'Internal Server Error',
    })
    expect(logger.error).toHaveBeenCalledTimes(1)
    expect(NextResponse).toBeDefined()
  })
})
