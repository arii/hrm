'use client'

import HeartBroken from '@mui/icons-material/HeartBroken'
import Science from '@mui/icons-material/Science'
import Box from '@mui/material/Box'
import Button from '@mui/material/Button'
import Card from '@mui/material/Card'
import Container from '@mui/material/Container'
import Grid from '@mui/material/Grid'
import TextField from '@mui/material/TextField'
import Typography from '@mui/material/Typography'
import { useCallback, useEffect, useState } from 'react'
import { useWebSocketConnection } from '@/context/WebSocketContext'
import {
  HrmInputMessage,
  HrmMetadataUpdateMessage,
} from '../../../types/websocket'
import type { Gender } from '@/types/core'
import { calculateZoneFromMaxHr, toHeartRateZone } from '@/lib/shared/hr-zones'
import { calculateMaxHr } from '@/utils/hrCalculations'
import { FOOTER_RESERVE_RESPONSIVE } from '@/constants/layout'

export default function MockContent() {
  const { sendData, connectionStatus } = useWebSocketConnection()
  const [hrValue, setHrValue] = useState(100)
  const [name, setName] = useState('Mock User')
  const [age, setAge] = useState(30)
  const [weight, setWeight] = useState(70) // Add weight state
  const [deviceId, setDeviceId] = useState(() => {
    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search)
      const qId = params.get('deviceId') || params.get('clientId')
      if (qId) return qId
    }
    return `MOCK-${Math.random().toString(36).substring(2, 7).toUpperCase()}`
  })
  const [height, setHeight] = useState(175) // Add height state
  const [gender, setGender] = useState('FEMALE') // Add gender state
  const [intervalId, setIntervalId] = useState<number | null>(null)

  const isStreaming = intervalId !== null
  const maxHr = calculateMaxHr(age)

  const sendHrPacket = useCallback(
    (hr: number | null) => {
      const { zone, percentage } =
        hr !== null
          ? calculateZoneFromMaxHr(hr, calculateMaxHr(age))
          : { zone: 0, percentage: 0 }
      const heartRateZone = toHeartRateZone(zone)

      const message: HrmInputMessage = {
        type: 'HRM_INPUT',
        data: {
          clientId: deviceId,
          name: name,
          value: hr,
          percentage: hr !== null ? percentage : 0,
          zone: hr !== null ? heartRateZone : undefined,
        },
      }
      sendData(message)
    },
    [sendData, age, deviceId, name]
  )

  const sendMetadataPacket = useCallback(() => {
    const message: HrmMetadataUpdateMessage = {
      type: 'HRM_METADATA_UPDATE',
      data: {
        clientId: deviceId,
        maxHr: maxHr,
        name: name,
        age: age,
        weight: weight,
        height: height,
        // Server validates gender against the Gender enum (MALE/FEMALE/NEUTRAL)
        gender: gender.trim().toUpperCase() as Gender,
      },
    }
    sendData(message)
  }, [sendData, deviceId, name, age, maxHr, weight, height, gender])

  // NOTE: In a real client, metadata would likely be sent once upon connection
  // or when the user explicitly saves settings. For this mock, we send it
  // on every change to the local state for simplicity and immediate feedback.
  useEffect(() => {
    sendMetadataPacket()
  }, [sendMetadataPacket])

  const startStreaming = () => {
    if (isStreaming || connectionStatus !== 'Connected') return
    sendHrPacket(hrValue)
    const id = window.setInterval(() => {
      const fluctuatedHr = Math.max(
        70,
        hrValue + Math.floor(Math.random() * 5) - 2
      )
      setHrValue(fluctuatedHr)
      sendHrPacket(fluctuatedHr)
    }, 2000)
    setIntervalId(id)
  }

  const stopStreaming = () => {
    if (intervalId) {
      window.clearInterval(intervalId)
      setIntervalId(null)
      sendHrPacket(null)
    }
  }

  const handleValueChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const value = parseInt(e.target.value, 10)
    setHrValue(isNaN(value) ? 0 : value)
    if (!isStreaming) {
      sendHrPacket(value)
    }
  }

  const setHrByZone = (
    zone: 'idle' | 'grey' | 'blue' | 'green' | 'yellow' | 'red' | 'purple'
  ) => {
    const zones = {
      idle: 65,
      grey: 95,
      blue: 115,
      green: 135,
      yellow: 155,
      red: 175,
      purple: 195, // Representative HR for Zone 6
    }
    const newHr = zones[zone]
    setHrValue(newHr)
    if (!isStreaming) {
      sendHrPacket(newHr)
    }
  }

  return (
    <>
      <Container maxWidth="sm" sx={{ py: 3, pb: FOOTER_RESERVE_RESPONSIVE }}>
        <Card sx={{ p: 3, textAlign: 'center' }}>
          <Science color="primary" sx={{ fontSize: 60, mb: 2 }} />
          <Typography
            variant="h5"
            component="h1"
            sx={{ fontWeight: 'bold', mb: 2 }}
          >
            HRM Mock Streamer
          </Typography>
          <Typography variant="body1" color="text.secondary" sx={{ mb: 3 }}>
            Simulate heart rate data for testing.
          </Typography>

          <Grid
            container
            spacing={2}
            sx={{ mb: 3 }}
            data-testid="mock-client-form"
          >
            <Grid size={{ xs: 8 }}>
              <TextField
                label="User Name"
                placeholder="e.g., Mock User"
                value={name}
                onChange={(e) => setName(e.target.value)}
                fullWidth
              />
            </Grid>
            <Grid size={{ xs: 4 }}>
              <TextField
                label="Device ID"
                placeholder="Device ID"
                value={deviceId}
                onChange={(e) => setDeviceId(e.target.value)}
                fullWidth
                slotProps={{ htmlInput: { 'data-testid': 'device-id-input' } }}
              />
            </Grid>
            <Grid size={{ xs: 4 }}>
              <TextField
                label="Age"
                placeholder="e.g., 30"
                type="number"
                value={age}
                onChange={(e) => setAge(parseInt(e.target.value, 10))}
                fullWidth
              />
            </Grid>
            <Grid size={{ xs: 4 }}>
              <TextField
                label="Weight (kg)"
                placeholder="e.g., 70"
                type="number"
                value={weight}
                onChange={(e) => setWeight(parseInt(e.target.value, 10))}
                fullWidth
              />
            </Grid>
            <Grid size={{ xs: 4 }}>
              <TextField
                label="Height (cm)"
                placeholder="e.g., 175"
                type="number"
                value={height}
                onChange={(e) => setHeight(parseInt(e.target.value, 10))}
                fullWidth
              />
            </Grid>
            <Grid size={{ xs: 4 }}>
              <TextField
                label="Gender"
                placeholder="e.g., FEMALE"
                value={gender}
                onChange={(e) => setGender(e.target.value)}
                fullWidth
              />
            </Grid>
          </Grid>

          <TextField
            label="Current BPM"
            placeholder="e.g., 120"
            type="number"
            value={hrValue}
            onChange={handleValueChange}
            variant="outlined"
            fullWidth
            size="medium"
            disabled={isStreaming}
            slotProps={{ htmlInput: { 'data-testid': 'hr-input' } }}
            // Readable from across the room while checking the dashboard.
            sx={{ mb: 3, '& input': { fontSize: '2rem', fontWeight: 700 } }}
          />

          <Typography
            variant="caption"
            color="text.secondary"
            sx={{ display: 'block', mb: 2 }}
          >
            Select a zone to set HR:
          </Typography>
          <Grid container spacing={1} sx={{ mb: 3 }}>
            <Grid size={{ xs: 'auto' }}>
              <Button
                fullWidth
                variant="contained"
                sx={{ backgroundColor: '#616161' }}
                onClick={() => setHrByZone('idle')}
                data-testid="zone-0-button"
              >
                Zone 0
              </Button>
            </Grid>
            <Grid size={{ xs: 'auto' }}>
              <Button
                fullWidth
                variant="contained"
                sx={{ backgroundColor: '#9E9E9E' }}
                onClick={() => setHrByZone('grey')}
                data-testid="zone-1-button"
              >
                Zone 1
              </Button>
            </Grid>
            <Grid size={{ xs: 'auto' }}>
              <Button
                fullWidth
                variant="contained"
                sx={{ backgroundColor: '#2196F3' }}
                onClick={() => setHrByZone('blue')}
                data-testid="zone-2-button"
              >
                Zone 2
              </Button>
            </Grid>
            <Grid size={{ xs: 'auto' }}>
              <Button
                fullWidth
                variant="contained"
                sx={{ backgroundColor: '#4CAF50' }}
                onClick={() => setHrByZone('green')}
                data-testid="zone-3-button"
              >
                Zone 3
              </Button>
            </Grid>
            <Grid size={{ xs: 'auto' }}>
              <Button
                fullWidth
                variant="contained"
                sx={{ backgroundColor: '#FFEB3B' }}
                onClick={() => setHrByZone('yellow')}
                data-testid="zone-4-button"
              >
                Zone 4
              </Button>
            </Grid>
            <Grid size={{ xs: 'auto' }}>
              <Button
                fullWidth
                variant="contained"
                sx={{ backgroundColor: '#F44336' }}
                onClick={() => setHrByZone('red')}
                data-testid="zone-5-button"
              >
                Zone 5
              </Button>
            </Grid>
            <Grid size={{ xs: 'auto' }}>
              <Button
                fullWidth
                variant="contained"
                sx={{ backgroundColor: '#9C27B0' }}
                onClick={() => setHrByZone('purple')}
                data-testid="zone-6-button"
              >
                Zone 6
              </Button>
            </Grid>
          </Grid>

          <Button
            variant="contained"
            size="large"
            color={isStreaming ? 'error' : 'primary'}
            onClick={isStreaming ? stopStreaming : startStreaming}
            disabled={connectionStatus !== 'Connected'}
            startIcon={<HeartBroken />}
            fullWidth
            sx={{ mb: 3 }}
            data-testid={
              isStreaming ? 'streaming-stop-button' : 'streaming-start-button'
            }
          >
            {isStreaming
              ? `STOP Streaming HR: ${hrValue} BPM`
              : 'START Continuous Stream'}
          </Button>

          <Box
            sx={{
              p: 2,
              borderRadius: 1,
              backgroundColor:
                connectionStatus === 'Connected'
                  ? 'success.light'
                  : 'error.light',
              color:
                connectionStatus === 'Connected'
                  ? 'success.contrastText'
                  : 'error.contrastText',
            }}
          >
            <Typography variant="subtitle1" sx={{ fontWeight: 'bold' }}>
              Server Status: {connectionStatus}
            </Typography>
          </Box>
        </Card>
      </Container>
    </>
  )
}
