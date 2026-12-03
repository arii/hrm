/** @jest-environment jsdom */
import { BLUETOOTH_MESSAGES } from '@/constants/bluetooth-messages'

describe('Bluetooth Message Constants', () => {
  describe('Connection Statuses', () => {
    it('should have the correct string for disconnected', () => {
      expect(BLUETOOTH_MESSAGES.disconnected).toBe('Disconnected')
    })

    it('should have the correct string for connecting', () => {
      expect(BLUETOOTH_MESSAGES.connecting).toBe('Connecting...')
    })

    it('should have the correct string for connected', () => {
      expect(BLUETOOTH_MESSAGES.connected).toBe('Connected')
    })

    it('should have the correct string for reconnecting', () => {
      expect(BLUETOOTH_MESSAGES.reconnecting).toBe('Reconnecting...')
    })
  })

  describe('Custom Status Messages', () => {
    it('should have the correct string for unstableConnection', () => {
      expect(BLUETOOTH_MESSAGES.unstableConnection).toBe(
        'Connection unstable. Reconnecting...'
      )
    })

    it('should have the correct string for deviceForgotten', () => {
      expect(BLUETOOTH_MESSAGES.deviceForgotten).toBe(
        'Strap forgotten. Tap Connect and pick it again.'
      )
    })

    it('names the tab holding the strap', () => {
      expect(BLUETOOTH_MESSAGES.otherTabHoldsDevice('HR6')).toBe(
        'HR6 is connected in another tab. Tap Connect to use it here.'
      )
      expect(BLUETOOTH_MESSAGES.deviceMovedToOtherTab('HR6')).toBe(
        'HR6 moved to another tab.'
      )
    })

    it('should generate the correct connectingToDevice message', () => {
      expect(BLUETOOTH_MESSAGES.connectingToDevice('My HRM')).toBe(
        'Found My HRM. Connecting to its heart rate service...'
      )
      expect(BLUETOOTH_MESSAGES.connectingToDevice('')).toBe(
        'Found device. Connecting to its heart rate service...'
      )
    })

    it('should generate the correct connectedToDevice message', () => {
      expect(BLUETOOTH_MESSAGES.connectedToDevice('My HRM')).toBe(
        'Connected to: My HRM'
      )
    })

    it('should generate the correct waitingForDevice message', () => {
      expect(BLUETOOTH_MESSAGES.waitingForDevice('My HRM')).toBe(
        'Waiting for My HRM to wake up...'
      )
    })

    it('should generate the correct stillWaitingForDevice message', () => {
      expect(BLUETOOTH_MESSAGES.stillWaitingForDevice('My HRM')).toBe(
        'Still waiting for My HRM. Tap Connect to re-select it.'
      )
    })

    it('should generate the correct deviceHeldElsewhere message', () => {
      expect(BLUETOOTH_MESSAGES.deviceHeldElsewhere('My HRM')).toBe(
        "My HRM is nearby but won't connect. It may be used by another app."
      )
    })

    it('should generate the correct reconnectingAttempt message', () => {
      expect(BLUETOOTH_MESSAGES.reconnectingAttempt('Signal Lost')).toBe(
        'Signal Lost. Reconnecting...'
      )
    })

    it('should have the correct string for checkingSavedDevices', () => {
      expect(BLUETOOTH_MESSAGES.checkingSavedDevices).toBe(
        'Checking saved devices...'
      )
    })

    it('should have the correct string for scanningForDevices', () => {
      expect(BLUETOOTH_MESSAGES.scanningForDevices).toBe(
        'Scanning for devices...'
      )
    })

    it('should have the correct string for autoConnectFailed', () => {
      expect(BLUETOOTH_MESSAGES.autoConnectFailed).toBe(
        'Auto-connect failed. Use Connect button to select device.'
      )
    })

    it('should have the correct string for connectingToSavedDevice', () => {
      expect(BLUETOOTH_MESSAGES.connectingToSavedDevice).toBe(
        'Connecting to saved device...'
      )
    })

    it('should generate the correct deviceBusy message', () => {
      expect(BLUETOOTH_MESSAGES.deviceBusy(2000)).toBe(
        'Device busy. Retrying in 2s...'
      )
    })

    it('should have the correct string for quietStrapRetry', () => {
      expect(BLUETOOTH_MESSAGES.quietStrapRetry).toBe(
        'Strap is quiet. Retrying...'
      )
    })
  })

  describe('Error Messages', () => {
    it('should have the correct string for error', () => {
      expect(BLUETOOTH_MESSAGES.error).toBe('Error')
    })

    it('should generate the correct errorWithDetails message', () => {
      expect(BLUETOOTH_MESSAGES.errorWithDetails('Test Error')).toBe(
        'Failed: Test Error'
      )
    })

    it('names a stuck connect and the reload fallback', () => {
      expect(BLUETOOTH_MESSAGES.connectStuck).toBe(
        'Bluetooth connect got stuck twice. Tap Connect to try again, or reload the page.'
      )
    })

    it('should have the correct string for connectionCancelled', () => {
      expect(BLUETOOTH_MESSAGES.connectionCancelled).toBe(
        'Connection cancelled. No device selected.'
      )
    })

    it('should have the correct string for securityError', () => {
      expect(BLUETOOTH_MESSAGES.securityError).toBe(
        'Security error. Use HTTPS or localhost.'
      )
    })

    it('should have the correct string for connectionFailed', () => {
      expect(BLUETOOTH_MESSAGES.connectionFailed).toBe(
        'Connection failed. Device might be too far or low battery.'
      )
    })

    it('should generate the correct bluetoothError message', () => {
      expect(BLUETOOTH_MESSAGES.bluetoothError('GATT Error')).toBe(
        'Bluetooth error: GATT Error'
      )
    })

    it('should have the correct string for connectionTimeout', () => {
      expect(BLUETOOTH_MESSAGES.connectionTimeout).toBe(
        'Connection timed out. Wake up device and try again.'
      )
    })

    it('should have the correct string for unknownError', () => {
      expect(BLUETOOTH_MESSAGES.unknownError).toBe('An unknown error occurred.')
    })
  })
})
