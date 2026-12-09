const SPOTIFY_BACKOFF_MAX_MS = 60_000

const TRANSIENT_TIMEOUT_MARKERS = [
  'fetch failed',
  'Timeout',
  'internalConnectMultiple',
  'UND_ERR_CONNECT_TIMEOUT',
  'ETIMEDOUT',
  'EAI_AGAIN',
  'ENETUNREACH',
  'ECONNREFUSED',
  'EHOSTUNREACH',
  'ENOTFOUND',
]

/** True when the error looks like a transient connection timeout, not a real API failure. */
export function isTransientConnectionTimeout(error: unknown): boolean {
  const err = error as {
    name?: string
    message?: string
    code?: string
    cause?: { name?: string; message?: string; code?: string }
  }
  const haystack =
    `${err?.name || ''} ${err?.message || ''} ${err?.cause?.name || ''} ${err?.cause?.message || ''} ${err?.cause?.code || ''} ${err?.code || ''}`.toLowerCase()
  return TRANSIENT_TIMEOUT_MARKERS.some((marker) =>
    haystack.includes(marker.toLowerCase())
  )
}

export class SpotifyBackoff {
  private failures = 0
  private notBefore = 0

  constructor(private readonly baseMs: number) {}

  /** True while a recorded backoff is still elapsing: the caller must skip the poll. */
  shouldDefer(now: number = Date.now()): boolean {
    return now < this.notBefore
  }

  /** Record a transient timeout; returns the deferral in ms before the next attempt. */
  recordFailure(now: number = Date.now()): number {
    const delay = Math.min(
      SPOTIFY_BACKOFF_MAX_MS,
      this.baseMs * 2 ** (this.failures + 1) * (1 + Math.random() / 4)
    )
    this.failures += 1
    this.notBefore = now + delay
    return delay
  }

  /** Record a success: the next failure starts over at the base delay. */
  recordSuccess(): void {
    this.failures = 0
    this.notBefore = 0
  }
}
