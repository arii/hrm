import { useEffect, useRef } from 'react'
import { audioManager } from '../utils/audioManager'
import logger from '@/utils/logger'
import {
  useTimerData,
  useWebSocketConnection,
} from '@/context/WebSocketContext'

export const useAudio = () => {
  const {
    currentPhase,
    isRunning,
    timeRemaining,
    workDuration,
    restDuration,
    soundToPlay,
    soundEventId,
  } = useTimerData()
  const { sendData } = useWebSocketConnection()
  const phase = useRef(currentPhase)
  const triggered = useRef(false)
  const coversBoundary = useRef(false)
  const crossingBoundary = useRef(false)
  const lastSoundEventId = useRef(0)

  useEffect(
    () =>
      audioManager.onLocalChange(({ volume, muted }) => {
        sendData({ type: 'BEEP_PREFERENCE', volume, muted })
      }),
    [sendData]
  )

  useEffect(() => () => audioManager.stopCountdown(), [])

  useEffect(() => {
    const newCue =
      soundToPlay &&
      soundEventId > 0 &&
      soundEventId !== lastSoundEventId.current
    const boundaryCue =
      newCue && (soundToPlay === 'WORK' || soundToPlay === 'REST')
    lastSoundEventId.current = soundEventId

    if (
      !isRunning ||
      (phase.current !== currentPhase &&
        !boundaryCue &&
        !crossingBoundary.current)
    ) {
      audioManager.stopCountdown()
      coversBoundary.current = false
      crossingBoundary.current = false
    }

    if (boundaryCue && isRunning) {
      if (!coversBoundary.current) audioManager.playLong()
      crossingBoundary.current = coversBoundary.current
      coversBoundary.current = false
    } else if (newCue && soundToPlay !== 'COUNTDOWN' && !boundaryCue) {
      logger.warn(`[useAudio] Unknown sound type: ${soundToPlay}`)
    }

    if (phase.current !== currentPhase) {
      phase.current = currentPhase
      triggered.current = false
      crossingBoundary.current = false
    }

    const allowsCountdown =
      currentPhase === 'PREPARE' ||
      (currentPhase === 'WORK' && workDuration >= 3) ||
      (currentPhase === 'REST' && restDuration >= 3)
    if (
      isRunning &&
      allowsCountdown &&
      timeRemaining === 3 &&
      !triggered.current
    ) {
      triggered.current = true
      coversBoundary.current = audioManager.playCountdown()
    }
  }, [
    currentPhase,
    isRunning,
    timeRemaining,
    workDuration,
    restDuration,
    soundToPlay,
    soundEventId,
  ])
}
