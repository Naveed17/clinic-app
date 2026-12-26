import type { Components } from '@mui/material/styles';
import type { Theme } from '../types';

export const MuiSwitch = {
  styleOverrides: {
    // The knob of a switch that is off is white by default, and so gone on a white card.
    switchBase: { color: 'var(--mui-palette-text-secondary)' },
  },
} satisfies Components<Theme>['MuiSwitch'];
