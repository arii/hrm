// utils/logger.server.ts
import pino from 'pino'
import { Request, Response } from 'express'
import pinoHttp from 'pino-http'
import { randomUUID } from 'crypto'
import type { Logger } from './logger'
import { getBasePath } from './urls'

export const pinoOptions: pino.LoggerOptions = {
  level:
    process.env.NODE_ENV === 'test'
      ? 'silent'
      : process.env.LOG_LEVEL ||
        (process.env.NODE_ENV === 'production' ? 'info' : 'debug'),
  redact: {
    paths: [
      'req.headers.cookie',
      'req.headers.authorization',
      "req.headers['x-internal-token-secret']",
      'access_token',
      'refresh_token',
      '*.access_token',
      '*.refresh_token',
      'res.headers',
    ],
    remove: true,
  },
}

if (process.env.NODE_ENV === 'development') {
  pinoOptions.transport = {
    target: 'pino-pretty',
    options: {
      colorize: true,
      ignore: 'pid,hostname,req,res,responseTime',
    },
  }
}

const logger = pino(pinoOptions) as Logger

// Static bundles, sounds, fonts and HMR are fetched on every page load and
// otherwise drown out the API request logs. Only the path after the base path
// is matched, so a query string or a nested API route cannot hide a request.
const STATIC_PATH_PATTERN = /^\/(?:(?:_next|assets|fonts)\/|favicon\.ico$)/

export const isStaticAssetRequest = (url: string | undefined): boolean => {
  const path = url?.split('?')[0] ?? ''
  const basePath = getBasePath()
  const appPath =
    basePath && path.startsWith(`${basePath}/`)
      ? path.slice(basePath.length)
      : path
  return STATIC_PATH_PATTERN.test(appPath)
}

const httpLogger = pinoHttp({
  logger: logger as pino.Logger,
  serializers: {
    req: ({
      id,
      method,
      url,
      remoteAddress,
      remotePort,
    }: pino.SerializedRequest) => ({
      id,
      method,
      url,
      remoteAddress,
      remotePort,
    }),
  },
  autoLogging: {
    ignore: (req: Request) => isStaticAssetRequest(req.url),
  },
  genReqId: function (req: Request, res: Response) {
    const existingID = req.id ?? req.headers['x-request-id']
    if (existingID) return existingID
    const id = randomUUID()
    res.setHeader('X-Request-Id', id)
    return id
  },
  customLogLevel: function (req: Request, res: Response, err?: Error) {
    // Silent for successful GET prefetches with ?_rsc= query param
    if (req.method === 'GET') {
      const params = new URLSearchParams(req.url?.split('?')[1] ?? '')
      if (
        params.has('_rsc') &&
        res.statusCode >= 200 &&
        res.statusCode < 300 &&
        !err
      ) {
        return 'silent'
      }
    }
    if (res.statusCode >= 400 && res.statusCode < 500) return 'warn'
    if (res.statusCode >= 500 || err) return 'error'
    if (res.statusCode >= 300 && res.statusCode < 400) {
      return process.env.NODE_ENV === 'production' ? 'silent' : 'info'
    }
    return 'info'
  },
  customProps: function (req: Request) {
    return {
      userId: req.user?.id ?? req.session?.user?.id,
    }
  },
  customSuccessMessage: function (req: Request, res: Response) {
    if (res.statusCode === 404) return `Resource not found`
    return `${req.method} ${req.url} completed`
  },
  customErrorMessage: function (req: Request, res: Response, _err: Error) {
    return `${req.method} ${req.url} errored with status code ${res.statusCode}`
  },
})

export { httpLogger }
export default logger
