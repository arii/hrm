'use client'

import { useEffect, useState } from 'react'
import Container from '@mui/material/Container'
import Typography from '@mui/material/Typography'
import TextField from '@mui/material/TextField'
import UserSettings from '@/app/client/connect/UserSettings'
import { useConnectUserProfile } from '@/hooks/useConnectUserProfile'
import {
  getCustomPlayerLabel,
  setCustomPlayerLabel,
} from '@/lib/spotify/browserPlayer'

/**
 * Profile settings surface (spec art_uI0w7D6m D5 / OQ-2a).
 *
 * Reuses the connect flow's UserSettings form so profile fields are edited
 * through one code path; the only difference is reachability: this page is
 * linked from the bottom nav, so fixing a name typo no longer requires
 * visiting the Bluetooth connect flow.
 */
export default function SettingsPage() {
  const userProfile = useConnectUserProfile()
  const [playerLabel, setPlayerLabel] = useState('')
  const [labelReady, setLabelReady] = useState(false)

  useEffect(() => {
    try {
      // Hydrate browser-only preferences after the server render.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setPlayerLabel(getCustomPlayerLabel(localStorage))
      setLabelReady(true)
    } catch {
      // Storage blocked: leave the field empty.
    }
  }, [])

  return (
    <Container maxWidth="sm" sx={{ py: 3, pb: 10 }}>
      <Typography variant="h5" component="h1" gutterBottom>
        Profile Settings
      </Typography>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 3 }}>
        Your profile is used for calorie estimation and heart-rate zone
        calculations.
      </Typography>
      <UserSettings profile={userProfile} />
      <Typography variant="h6" component="h2" sx={{ mt: 4 }} gutterBottom>
        Spotify browser player
      </Typography>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
        Optional label for this browser in Spotify Connect (for example Gym TV).
        Leave empty to use the automatic device name.
      </Typography>
      <TextField
        label="Browser player label (optional)"
        value={playerLabel}
        disabled={!labelReady}
        onChange={(event) => setPlayerLabel(event.target.value)}
        onBlur={(event) =>
          setCustomPlayerLabel(localStorage, event.target.value)
        }
        fullWidth
        slotProps={{ htmlInput: { maxLength: 40 } }}
      />
    </Container>
  )
}
