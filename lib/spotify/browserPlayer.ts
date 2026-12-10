// Single dashboard-only HRM Web Player per browser (#9961).
//
// Every open tab used to mint its own identically-named Spotify Connect
// device. This module holds the shared pieces that prevent that: the Web
// Lock name, the localStorage keys, the dashboard-only route gate, and the
// distinguishable player name (OS + browser + persistent suffix, with an
// optional settings override).

import { useSyncExternalStore } from 'react'
import { HRM_WEB_PLAYER_NAME } from '@/constants/spotify'

export const SPOTIFY_PLAYER_LOCK_NAME = 'hrm-spotify-player'

/** 4-char id identifying this browser, stable across reloads. */
const BROWSER_PLAYER_ID_KEY = 'hrm-spotify-browser-id'
/** Optional custom label from /client/settings (e.g. "Gym TV"). */
export const BROWSER_PLAYER_LABEL_KEY = 'hrm-spotify-player-label'
/** Last SDK device_id minted by the owning tab; readable by sibling tabs. */
const BROWSER_PLAYER_DEVICE_ID_KEY = 'hrm-spotify-local-device-id'

const SUFFIX_CHARS = '0123456789abcdef'

const getOrCreateBrowserSuffix = (storage: Storage): string => {
  const existing = storage.getItem(BROWSER_PLAYER_ID_KEY)
  if (existing && /^[0-9a-f]{4}$/.test(existing)) return existing
  let suffix = ''
  const bytes = new Uint8Array(4)
  if (
    typeof crypto !== 'undefined' &&
    typeof crypto.getRandomValues === 'function'
  ) {
    crypto.getRandomValues(bytes)
    for (const byte of bytes) suffix += SUFFIX_CHARS[byte % 16]
  } else {
    for (let i = 0; i < 4; i += 1) {
      suffix += SUFFIX_CHARS[Math.floor(Math.random() * 16)]
    }
  }
  storage.setItem(BROWSER_PLAYER_ID_KEY, suffix)
  return suffix
}

export const getCustomPlayerLabel = (storage: Storage): string =>
  (storage.getItem(BROWSER_PLAYER_LABEL_KEY) ?? '').trim()

export const setCustomPlayerLabel = (storage: Storage, label: string): void => {
  const trimmed = label.trim()
  if (trimmed) storage.setItem(BROWSER_PLAYER_LABEL_KEY, trimmed)
  else storage.removeItem(BROWSER_PLAYER_LABEL_KEY)
}

/** "Linux", "macOS", "Windows", "Android", "iOS", or "Unknown OS". */
const detectBrowserOS = (userAgent: string): string => {
  const ua = userAgent.toLowerCase()
  if (ua.includes('android')) return 'Android'
  if (ua.includes('iphone') || ua.includes('ipad')) return 'iOS'
  if (ua.includes('windows')) return 'Windows'
  if (ua.includes('mac os')) return 'macOS'
  if (ua.includes('linux')) return 'Linux'
  return 'Unknown OS'
}

/** "Chrome", "Edge", "Firefox", "Safari", or "Unknown Browser". */
const detectBrowserName = (userAgent: string): string => {
  const ua = userAgent.toLowerCase()
  if (ua.includes('edg/') || ua.includes('edge/')) return 'Edge'
  if (ua.includes('firefox/')) return 'Firefox'
  if (ua.includes('chrome/') || ua.includes('chromium/')) return 'Chrome'
  if (ua.includes('safari/')) return 'Safari'
  return 'Unknown Browser'
}

interface BrowserPlayerNameInput {
  os: string
  browser: string
  suffix: string
  customLabel?: string
}

/**
 * Distinguishable Connect name. A custom settings label wins outright
 * ("Gym TV"); otherwise OS + browser + the persistent suffix
 * ("HRM Web Player (Linux · Chrome · 8c12)") so identical browsers on the
 * same account stay tellable apart.
 */
const buildBrowserPlayerName = ({
  os,
  browser,
  suffix,
  customLabel,
}: BrowserPlayerNameInput): string => {
  const custom = (customLabel ?? '').trim()
  if (custom) return custom
  return `${HRM_WEB_PLAYER_NAME} (${os} · ${browser} · ${suffix})`
}

interface BrowserPlayerIdentity {
  name: string
  suffix: string
  customLabel: string
}

/** Reads navigator + localStorage; safe to call during render. */
const getBrowserPlayerIdentity = (
  userAgent: string,
  platform: string | undefined,
  storage: Storage
): BrowserPlayerIdentity => {
  const customLabel = getCustomPlayerLabel(storage)
  const suffix = getOrCreateBrowserSuffix(storage)
  if (customLabel) return { name: customLabel, suffix, customLabel }
  const os =
    platform && platform.trim() ? platform.trim() : detectBrowserOS(userAgent)
  return {
    name: buildBrowserPlayerName({
      os,
      browser: detectBrowserName(userAgent),
      suffix,
    }),
    suffix,
    customLabel,
  }
}

/** True when a listed Connect device is this browser's SDK instance. */
export const isLocalBrowserDevice = (
  deviceId: string,
  localDeviceId: string | null | undefined
): boolean => !!localDeviceId && deviceId === localDeviceId

export const isHrmWebPlayerName = (name: string | null | undefined) => {
  const base = HRM_WEB_PLAYER_NAME.toLowerCase()
  const normalized = name?.toLowerCase()
  return normalized === base || normalized?.startsWith(`${base} (`) === true
}

export const readBrowserPlayerName = () => {
  const platform = (
    navigator as Navigator & {
      userAgentData?: { platform?: string }
    }
  ).userAgentData?.platform
  return getBrowserPlayerIdentity(navigator.userAgent, platform, localStorage)
    .name
}

const browserDeviceChange = 'hrm-spotify-device-change'

const readLocalDeviceId = () => {
  try {
    return localStorage.getItem(BROWSER_PLAYER_DEVICE_ID_KEY)
  } catch {
    return null
  }
}

export const publishBrowserPlayerDevice = (
  id: string | null,
  previous?: string
) => {
  try {
    if (id) localStorage.setItem(BROWSER_PLAYER_DEVICE_ID_KEY, id)
    else if (previous && readLocalDeviceId() === previous) {
      localStorage.removeItem(BROWSER_PLAYER_DEVICE_ID_KEY)
    }
    window.dispatchEvent(new Event(browserDeviceChange))
  } catch {
    // Storage may be disabled; other tabs cannot identify the device.
  }
}

const subscribeToDevice = (notify: () => void) => {
  const onStorage = (event: StorageEvent) => {
    if (event.key === BROWSER_PLAYER_DEVICE_ID_KEY || event.key === null)
      notify()
  }
  window.addEventListener('storage', onStorage)
  window.addEventListener(browserDeviceChange, notify)
  return () => {
    window.removeEventListener('storage', onStorage)
    window.removeEventListener(browserDeviceChange, notify)
  }
}

export const useLocalBrowserDeviceId = () =>
  useSyncExternalStore(subscribeToDevice, readLocalDeviceId, () => null)
