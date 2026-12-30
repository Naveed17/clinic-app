import AccessTimeOutlinedIcon from '@mui/icons-material/AccessTimeOutlined';
import CalendarMonthOutlinedIcon from '@mui/icons-material/CalendarMonthOutlined';
import type { Components } from '@mui/material/styles';
import type { Theme } from '../types';

/*
 * Date and time pickers have their own input parts, so MuiOutlinedInput does not reach them.
 * These give every picker the height, corners, colours and icons of the other fields.
 */

export const MuiDatePicker = {
  defaultProps: { format: 'dd/MM/yyyy', slots: { openPickerIcon: CalendarMonthOutlinedIcon } },
} satisfies Components<Theme>['MuiDatePicker'];

export const MuiTimePicker = {
  defaultProps: { slots: { openPickerIcon: AccessTimeOutlinedIcon } },
} satisfies Components<Theme>['MuiTimePicker'];

export const MuiPickersTextField = {
  styleOverrides: {
    root: { backgroundColor: 'transparent' },
  },
} satisfies Components<Theme>['MuiPickersTextField'];

export const MuiPickersOutlinedInput = {
  styleOverrides: {
    root: ({ theme }) => ({
      borderRadius: 8,
      backgroundColor: `color-mix(in srgb, ${theme.palette.primary.main} 1.5%, ${theme.palette.mode === 'dark' ? '#1b221d' : '#f9fafb'} 98.5%)`,
      '& .MuiPickersOutlinedInput-notchedOutline': {
        borderRadius: 8,
        borderColor: `color-mix(in srgb, ${theme.palette.primary.main} 6%, ${theme.palette.mode === 'dark' ? 'rgba(255,255,255,0.08)' : '#e5e7eb'} 94%)`,
      },
      '&:hover:not(.Mui-error) .MuiPickersOutlinedInput-notchedOutline': {
        borderColor: theme.palette.primary.main,
      },
      '&.Mui-focused': {
        backgroundColor: theme.palette.background.paper,
        '& .MuiPickersOutlinedInput-notchedOutline': { borderWidth: '1px' },
      },
      '&:not(.MuiPickersInputBase-inputSizeSmall) .MuiPickersSectionList-root': { padding: '13.5px 0' },
      // As high as the other small fields.
      '&.MuiPickersInputBase-inputSizeSmall': { minHeight: 40 },
      '&.MuiPickersInputBase-inputSizeSmall .MuiPickersSectionList-root': { padding: '8px 0', fontSize: '13px' },
      '& .MuiInputAdornment-root .MuiSvgIcon-root': { fontSize: 20 },
    }),
  },
} satisfies Components<Theme>['MuiPickersOutlinedInput'];

export const MuiPickersInputBase = {
  styleOverrides: {
    root: { alignItems: 'center' },
  },
} satisfies Components<Theme>['MuiPickersInputBase'];
