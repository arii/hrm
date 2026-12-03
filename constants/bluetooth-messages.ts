/**
 * @file bluetooth-messages.ts
 * @description This file contains all the Bluetooth status messages used in the application.
 * Using a centralized file for these messages improves maintainability and prepares
 * the application for internationalization (i18n) by providing a single source of
 * truth for all user-facing Bluetooth-related text.
 */
export const BLUETOOTH_MESSAGES = {
  // Connection Statuses
  disconnected: 'Disconnected',
  connecting: 'Connecting...',
  connected: 'Connected',
  reconnecting: 'Reconnecting...',

  // Custom Status Messages
  unstableConnection: 'Connection unstable. Reconnecting...',
  deviceForgotten: 'Strap forgotten. Tap Connect and pick it again.',
  otherTabHoldsDevice: (deviceName: string) =>
    `${deviceName || 'Device'} is connected in another tab. Tap Connect to use it here.`,
  deviceMovedToOtherTab: (deviceName: string) =>
    `${deviceName || 'Device'} moved to another tab.`,
  connectingToDevice: (deviceName: string) =>
    `Found ${deviceName || 'device'}. Connecting to its heart rate service...`,
  connectedToDevice: (deviceName: string) => `Connected to: ${deviceName}`,
  waitingForDevice: (deviceName: string) =>
    `Waiting for ${deviceName || 'device'} to wake up...`,
  stillWaitingForDevice: (deviceName: string) =>
    `Still waiting for ${deviceName || 'device'}. Tap Connect to re-select it.`,
  waitExpired: (deviceName: string) =>
    `Could not reconnect to ${deviceName || 'device'}. Tap Connect to re-select the strap.`,
  pairAgain: 'Saved device is no longer available. Tap Connect to pair again.',
  deviceHeldElsewhere: (deviceName: string) =>
    `${deviceName || 'Device'} is nearby but won't connect. It may be used by another app.`,
  reconnectingAttempt: (reason: string) => `${reason}. Reconnecting...`,
  checkingSavedDevices: 'Checking saved devices...',
  lookingForDevice: (deviceName: string) =>
    `Looking for ${deviceName || 'device'} nearby...`,
  scanningForDevices: 'Scanning for devices...',
  autoConnectFailed:
    'Auto-connect failed. Use Connect button to select device.',
  connectingToSavedDevice: 'Connecting to saved device...',
  deviceBusy: (delay: number) => `Device busy. Retrying in ${delay / 1000}s...`,
  quietStrapRetry: 'Strap is quiet. Retrying...',

  // Error Messages
  error: 'Error',
  errorWithDetails: (message: string) => `Failed: ${message}`,
  connectStuck:
    'Bluetooth connect got stuck twice. Tap Connect to try again, or reload the page.',
  connectionCancelled: 'Connection cancelled. No device selected.',
  securityError: 'Security error. Use HTTPS or localhost.',
  connectionFailed:
    'Connection failed. Device might be too far or low battery.',
  bluetoothError: (errorName: string) => `Bluetooth error: ${errorName}`,
  connectionTimeout: 'Connection timed out. Wake up device and try again.',
  unknownError: 'An unknown error occurred.',
}
