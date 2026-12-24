import { InputAdornment, TextField, type TextFieldProps } from '@mui/material';

export function NumberField(props: TextFieldProps & { money?: boolean }): React.JSX.Element {
  const { money, ...rest } = props;
  return (
    <TextField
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
