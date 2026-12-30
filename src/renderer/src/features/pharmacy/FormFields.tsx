import { TextField, type TextFieldProps } from '@mui/material';
import { useController, type Control, type FieldPath, type FieldValues } from 'react-hook-form';
import { DateField, ExpiryField } from './DateFields';
import { NumberField } from './PharmacyFields';

type Bound<T extends FieldValues, P> = Omit<P, 'name' | 'value' | 'onChange' | 'error' | 'inputRef'> & {
  control: Control<T>;
  name: FieldPath<T>;
};

/** A text field of a form, with its error under it. With `select` a list. */
export function FormText<T extends FieldValues>({ control, name, helperText, ...rest }: Bound<T, TextFieldProps>): React.JSX.Element {
  const { field, fieldState: { error } } = useController({ control, name });
  const { ref, ...bound } = field;
  return <TextField {...rest} {...bound} inputRef={ref} error={Boolean(error)} helperText={error?.message ?? helperText} />;
}

export function FormNumber<T extends FieldValues>({
  control, name, helperText, ...rest
}: Bound<T, TextFieldProps & { money?: boolean }>): React.JSX.Element {
  const { field, fieldState: { error } } = useController({ control, name });
  const { ref, ...bound } = field;
  return <NumberField {...rest} {...bound} inputRef={ref} error={Boolean(error)} helperText={error?.message ?? helperText} />;
}

/** The value is "2026-12-24", or '' while the date is not complete. */
export function FormDate<T extends FieldValues>({
  control, name, helperText, ...rest
}: { control: Control<T>; name: FieldPath<T>; helperText?: string; label: string; size?: TextFieldProps['size']; disableFuture?: boolean }): React.JSX.Element {
  const { field, fieldState: { error } } = useController({ control, name });
  const { value, onChange, onBlur, ref } = field;
  return (
    <DateField {...rest} value={value} onChange={onChange} onBlur={onBlur} inputRef={ref} error={Boolean(error)} helperText={error?.message ?? helperText} />
  );
}

export function FormExpiry<T extends FieldValues>({ control, name, ...rest }: Bound<T, TextFieldProps>): React.JSX.Element {
  const { field, fieldState: { error } } = useController({ control, name });
  const { ref, ...bound } = field;
  return <ExpiryField {...rest} {...bound} inputRef={ref} showError={Boolean(error)} />;
}
