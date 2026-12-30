import { InputAdornment, TextField, type TextFieldProps } from '@mui/material';

/** `max` is shown in the field, so that a table row stays one line high. */
export function NumberField(props: TextFieldProps & { money?: boolean; max?: number }): React.JSX.Element {
  const { money, max, ...rest } = props;
  return (
    <TextField
      type="number"
      {...rest}
      onWheel={(e) => (e.target as HTMLElement).blur()}
      slotProps={{
        ...rest.slotProps,
        htmlInput: rest.slotProps?.htmlInput ?? { min: 0, step: money ? 'any' : 1 },
        ...(money ? { input: { startAdornment: <InputAdornment position="start">Rs.</InputAdornment> } } : {}),
        ...(max === undefined ? {} : { input: { endAdornment: <InputAdornment position="end" sx={{ '& p': { fontSize: 12.5 } }}>/ {max}</InputAdornment> } }),
      }}
    />
  );
}
