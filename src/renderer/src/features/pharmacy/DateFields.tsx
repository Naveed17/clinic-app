import { useState } from 'react';
import { Button, IconButton, InputAdornment, Popover, TextField, Tooltip, type TextFieldProps } from '@mui/material';
import CalendarMonthOutlinedIcon from '@mui/icons-material/CalendarMonthOutlined';
import { DateCalendar, DatePicker, LocalizationProvider } from '@mui/x-date-pickers';
import { AdapterDateFns } from '@mui/x-date-pickers/AdapterDateFns';
import { NO_EXPIRY_TEXT, expiryError, expiryText, expiryValue, typeExpiry } from './pharmacyApi';

const isDate = (d: Date | null): d is Date => d !== null && !Number.isNaN(d.getTime());
const toYmd = (d: Date): string => d.toLocaleDateString('en-CA');
/** Midnight here, not in UTC: a day must not move with the time zone. */
const fromYmd = (ymd: string): Date | null => (ymd ? new Date(`${ymd}T00:00:00`) : null);

/** The corners and border of the other fields: the picker has its own. */
const likeOthers = {
  '& .MuiPickersOutlinedInput-root': { borderRadius: 1 },
  '& .MuiPickersOutlinedInput-root:not(:hover):not(.Mui-focused):not(.Mui-error) .MuiPickersOutlinedInput-notchedOutline': { borderColor: 'divider' },
};

/** A day, typed or picked. `value` is "2026-12-24"; `onChange` gets '' while the date is not complete. */
export function DateField({
  value, onChange, label, size, error, helperText, onBlur, inputRef, sx, disableFuture,
}: Pick<TextFieldProps, 'label' | 'size' | 'error' | 'helperText' | 'inputRef'> & {
  sx?: { width?: number };
  onBlur?: () => void;
  value: string;
  onChange: (ymd: string) => void;
  disableFuture?: boolean;
}): React.JSX.Element {
  // A half typed date stays in the field although the form has no value for it yet.
  const [typing, setTyping] = useState<Date | null>(null);
  return (
    <LocalizationProvider dateAdapter={AdapterDateFns}>
      <DatePicker
        label={label}
        format="dd/MM/yyyy"
        value={typing ?? fromYmd(value)}
        disableFuture={disableFuture}
        onChange={(d) => {
          const whole = isDate(d) && d.getFullYear() >= 2000;
          setTyping(whole ? null : d);
          onChange(whole ? toYmd(d) : '');
        }}
        slots={{ openPickerIcon: CalendarMonthOutlinedIcon }}
        slotProps={{
          openPickerIcon: { sx: { fontSize: 20 } },
          textField: { size, helperText, onBlur, inputRef, sx: { ...likeOthers, ...(size !== 'small' && { '& .MuiPickersSectionList-root': { py: '13.5px' } }), ...sx }, ...(error === undefined ? {} : { error }) },
        }}
      />
    </LocalizationProvider>
  );
}

/**
 * Expiry of a pack: day, month and year, or only month and year where the pack prints no day (good
 * until that month ends). The slashes come by themselves. "No expiry" has to be chosen, it is never
 * assumed.
 */
export function ExpiryField({
  value,
  onChange,
  showError,
  onBlur,
  ...rest
}: { value: string; onChange: (v: string) => void; showError?: boolean } & Omit<
  TextFieldProps,
  'value' | 'onChange' | 'error'
>): React.JSX.Element {
  const [focused, setFocused] = useState(false);
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const error = expiryError(value);
  const none = value === NO_EXPIRY_TEXT;
  const show = Boolean(error) && (showError || (!focused && value !== ''));
  return (
    <>
      <TextField
        placeholder="DD/MM/YYYY"
        {...rest}
        value={none ? 'No expiry' : value}
        onChange={(e) => onChange(typeExpiry(e.target.value, value))}
        onFocus={() => setFocused(true)}
        onBlur={(e) => {
          setFocused(false);
          const ymd = none ? null : expiryValue(value);
          if (ymd && expiryText(ymd) !== value) onChange(expiryText(ymd));
          onBlur?.(e);
        }}
        error={show}
        helperText={show ? error : focused && !value ? 'Only month and year on the pack? Type 05/2028.' : rest.helperText}
        slotProps={{
          input: {
            readOnly: none,
            sx: { pr: 0.5 },
            endAdornment: (
              <InputAdornment position="end" sx={{ ml: 0 }}>
                <Tooltip title={none ? 'Enter an expiry date' : 'This item has no expiry date'}>
                  <Button
                    size="small"
                    tabIndex={-1}
                    onClick={() => onChange(none ? '' : NO_EXPIRY_TEXT)}
                    sx={{ minWidth: 0, px: 0.5, fontSize: 11 }}
                  >
                    {none ? 'Set' : 'None'}
                  </Button>
                </Tooltip>
                {!none && (
                  <IconButton size="small" tabIndex={-1} aria-label="Choose the expiry date" onClick={(e) => setAnchor(e.currentTarget)}>
                    <CalendarMonthOutlinedIcon sx={{ fontSize: 20 }} />
                  </IconButton>
                )}
              </InputAdornment>
            ),
          },
        }}
      />
      <Popover
        open={Boolean(anchor)} anchorEl={anchor} onClose={() => setAnchor(null)}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }} transformOrigin={{ vertical: 'top', horizontal: 'right' }}
      >
        <LocalizationProvider dateAdapter={AdapterDateFns}>
          <DateCalendar
            views={['year', 'month', 'day']}
            openTo="year"
            // Without a first year the list starts at 1900.
            minDate={fromYmd(toYmd(new Date())) ?? undefined}
            maxDate={new Date(2090, 11, 31)}
            value={none || error ? null : fromYmd(expiryValue(value) ?? '')}
            onChange={(d, state, view) => {
              if (!isDate(d) || state !== 'finish' || (view && view !== 'day')) return;
              onChange(expiryText(toYmd(d)));
              setAnchor(null);
            }}
          />
        </LocalizationProvider>
      </Popover>
    </>
  );
}
