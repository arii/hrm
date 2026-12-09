import Box from '@mui/material/Box'
import FormControl from '@mui/material/FormControl'
import MenuItem from '@mui/material/MenuItem'
import Select from '@mui/material/Select'
import Typography from '@mui/material/Typography'
import type { SpotifyDevice } from '@/types/core'
import { isLocalBrowserDevice } from '@/lib/spotify/browserPlayer'
import {
  dedupeDevicesByName,
  spotifyDeviceLabel,
} from '@/components/SpotifyDeviceSelector'

interface SpotifyDeviceDropdownProps {
  devices: SpotifyDevice[]
  selectedDeviceId: string
  disabled: boolean
  onSelect: (deviceId: string) => void
  /**
   * This browser's SDK device_id (minted by the owning dashboard tab and
   * shared via localStorage). The matching entry is labelled
   * "(This Browser)" so identical names stay tellable apart (#9961).
   */
  localDeviceId?: string | null
}

/**
 * Inline device picker for the control page (#9298). Kept as a Select
 * dropdown (not the shared popover SpotifyDeviceSelector) to preserve the
 * control page's existing UX.
 */
const SpotifyDeviceDropdown = ({
  devices,
  selectedDeviceId,
  disabled,
  onSelect,
  localDeviceId = null,
}: SpotifyDeviceDropdownProps) => {
  const deduped = dedupeDevicesByName(devices)
  const visibleDevices =
    localDeviceId &&
    devices.some((d) => d.id === localDeviceId) &&
    !deduped.some((d) => d.id === localDeviceId)
      ? [...deduped, devices.find((d) => d.id === localDeviceId)!]
      : deduped
  return (
    <Box sx={{ mt: 2 }}>
      <Typography variant="body2" sx={{ color: 'grey.400', mb: 1 }}>
        Device
      </Typography>
      <FormControl fullWidth size="small">
        <Select
          value={selectedDeviceId}
          onChange={(e) => onSelect(e.target.value)}
          disabled={disabled}
          sx={{
            color: 'white',
            '& .MuiOutlinedInput-notchedOutline': {
              borderColor: 'grey.600',
            },
            '& .MuiSvgIcon-root': {
              color: 'white',
            },
          }}
          data-testid="spotify-device-select"
        >
          {visibleDevices.map((device) => (
            <MenuItem
              key={device.id}
              value={device.id}
              data-testid={`spotify-device-select-option-${device.id}`}
            >
              {spotifyDeviceLabel(device)} {device.is_active && '(Active)'}
              {isLocalBrowserDevice(device.id, localDeviceId) &&
                ' (This Browser)'}
            </MenuItem>
          ))}
        </Select>
      </FormControl>
    </Box>
  )
}

export default SpotifyDeviceDropdown
