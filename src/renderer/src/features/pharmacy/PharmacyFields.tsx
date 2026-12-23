import { Button, InputAdornment, TextField, Tooltip, type TextFieldProps } from '@mui/material';
import { NO_EXPIRY_TEXT, expiryError } from './pharmacyApi';

/** Month and year as printed on packs. "No expiry" has to be chosen, it is never assumed. */
export function ExpiryField({
  value,
  onChange,
  showError,
  ...rest
}: { value: string; onChange: (v: string) => void; showError?: boolean } & Omit<
  TextFieldProps,
  'value' | 'onChange' | 'error'
>): React.JSX.Element {
  const error = expiryError(value);
  const none = value === NO_EXPIRY_TEXT;
  const show = Boolean(error) && (showError || value.trim().length >= 5);
  return (
    <TextField
      size="small"
      placeholder="MM/YYYY"
      {...rest}
      value={none ? 'No expiry' : value}
      onChange={(e) => onChange(e.target.value)}
      error={show}
      helperText={show ? error : rest.helperText}
      slotProps={{
        input: {
          readOnly: none,
          sx: { pr: 0.5 },
          endAdornment: (
            <InputAdornment position="end">
              <Tooltip title={none ? 'Enter an expiry date' : 'This item has no expiry date'}>
                <Button
                  size="small"
                  tabIndex={-1}
                  onClick={() => onChange(none ? '' : NO_EXPIRY_TEXT)}
                  sx={{ minWidth: 0, px: 0.75, fontSize: 11 }}
                >
                  {none ? 'Set' : 'None'}
                </Button>
              </Tooltip>
            </InputAdornment>
          ),
        },
      }}
    />
  );
}

export function NumberField(props: TextFieldProps & { money?: boolean }): React.JSX.Element {
  const { money, ...rest } = props;
  return (
    <TextField
      size="small"
      type="number"
      {...rest}
      onWheel={(e) => (e.target as HTMLElement).blur()}
      slotProps={{
        ...rest.slotProps,
        htmlInput: rest.slotProps?.htmlInput ?? { min: 0, step: money ? 'any' : 1 },
        ...(money ? { input: { startAdornment: <InputAdornment position="start">Rs.</InputAdornment> } } : {}),
      }}
    />
  );
}
