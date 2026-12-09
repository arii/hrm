import logger from '../utils/logger.server.js'

// Utility: Safely parse JSON, fallback to text
function safeParseJSON(input: string): unknown {
  try {
    return JSON.parse(input)
  } catch {
    return input // Return raw text if not JSON
  }
}

/**
 * Parses and logs detailed error information from a failed Spotify SDK command.
 * It handles different error shapes, including JSON bodies and plain text.
 * @param command The name of the command that failed (for logging).
 * @param error The error object caught.
 */
export async function logSpotifyCommandError(
  command: string,
  error: unknown
): Promise<void> {
  try {
    const errObj = error as { message?: string; status?: number }

    // Check for "No active device" error (404)
    if (
      (errObj?.message &&
        (errObj.message.includes('NO_ACTIVE_DEVICE') ||
          errObj.message.includes('Device not found'))) ||
      errObj?.status === 404
    ) {
      logger.warn(
        { command },
        'Spotify command failed: No active device found. Playback cannot be controlled.'
      )
      return
    }

    if (error instanceof SyntaxError) {
      logger.debug(
        { command },
        'Command executed, but response was not valid JSON (likely 204 No Content). SyntaxError suppressed.'
      )
      return
    }

    // Log error with response body if available
    if (error && typeof error === 'object' && 'response' in error) {
      const response = (
        error as { response?: { text?: () => Promise<string> } }
      ).response
      if (response && typeof response.text === 'function') {
        try {
          const text = await response.text()
          const parsed = safeParseJSON(text)
          logger.error(
            { command, response: parsed },
            'Error executing Spotify command'
          )
          return
        } catch (e) {
          logger.error(
            { command, err: e },
            'Could not read response body for failed Spotify command'
          )
          return
        }
      }
    }

    // Default error logging
    logger.error({ command, err: error }, 'Error executing Spotify command')
  } catch (loggingError) {
    logger.error(
      { command, err: loggingError },
      'Error in logSpotifyCommandError'
    )
    logger.error({ command, originalError: error }, 'Original error')
  }
}

/** Poll-error categories the handler treats as expected/handled. */
export type PollErrorKind = 'rate-limited' | 'unauthorized' | 'network'

const NETWORK_ERROR_MARKERS = [
  'fetch failed',
  'EAI_AGAIN',
  'ENETUNREACH',
  'ECONNREFUSED',
]

const NETWORK_WARNING_INTERVAL_MS = 60_000
let lastNetworkWarningAt = -Infinity

/**
 * Classifies a polling error by status code / message markers.
 * @returns The category, or null when the error needs full logging.
 */
export function classifyPollError(error: unknown): PollErrorKind | null {
  const err = error as { status?: number }
  if (err?.status === 429) return 'rate-limited'
  if (err?.status === 401) return 'unauthorized'
  const message = (error as { message?: string })?.message || ''
  if (NETWORK_ERROR_MARKERS.some((marker) => message.includes(marker))) {
    return 'network'
  }
  return null
}

/**
 * Handles errors during the `getCurrentlyPlaying` poll.
 * Differentiates between rate limiting (429), token expiration (401),
 * and other errors.
 *
 * @param error The caught error object.
 * @param onTokenExpired A callback to trigger a token refresh.
 * @returns {boolean} - Returns true if the error was handled (e.g., rate limit, auth), false otherwise.
 */
export async function handleSpotifyApiError(
  error: unknown,
  onTokenExpired: () => void
): Promise<boolean> {
  const kind = classifyPollError(error)

  if (kind === 'rate-limited') {
    logger.warn('Spotify API Rate Limited. Backing off...')
    return true // Handled
  }

  if (kind === 'unauthorized') {
    logger.warn('Spotify token expired during polling. Attempting refresh.')
    onTokenExpired()
    return true // Handled
  }

  if (kind === 'network') {
    const now = performance.now()
    if (now - lastNetworkWarningAt >= NETWORK_WARNING_INTERVAL_MS) {
      logger.warn(
        'Temporary network connectivity issue during Spotify polling (suppressed)'
      )
      lastNetworkWarningAt = now
    }
    return true // Handled (suppressed)
  }

  // For other errors, log the response if available
  const err = error as { response?: { text: () => Promise<string> } }
  if (err?.response && typeof err.response.text === 'function') {
    const text = await err.response.text()
    const parsed = safeParseJSON(text)
    logger.error(
      { response: parsed },
      'Unhandled Spotify API error during polling'
    )
  } else {
    logger.error({ err: error }, 'Error fetching currently playing track')
  }
  return false // Not a specifically handled API error
}
