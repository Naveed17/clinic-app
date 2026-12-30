import { Autocomplete, Box, Checkbox, Chip, TextField, Typography } from '@mui/material';
import type { ClinicTest } from '@shared/clinicTests';
import { money } from '@/features/pharmacy/pharmacyApi';

/** Search the clinic's tests by name and choose one or more. Each chosen test shows its price. */
export function TestPicker({
  tests, value, onChange, isSent, error,
}: {
  tests: ClinicTest[];
  value: string[];
  onChange: (ids: string[]) => void;
  /** Already waiting for its fee: shown, but cannot be chosen again. */
  isSent?: (testId: string) => boolean;
  error?: string;
}): React.JSX.Element {
  return (
    <Autocomplete
      multiple
      disableCloseOnSelect
      options={tests}
      value={tests.filter((t) => value.includes(t.id))}
      onChange={(_, chosen) => onChange(chosen.map((t) => t.id))}
      getOptionLabel={(t) => t.name}
      getOptionKey={(t) => t.id}
      isOptionEqualToValue={(a, b) => a.id === b.id}
      getOptionDisabled={(t) => isSent?.(t.id) ?? false}
      noOptionsText="No such test in the list"
      slotProps={{ listbox: { sx: { maxHeight: 260 } } }}
      renderOption={({ key, ...props }, t, { selected }) => (
        <Box component="li" key={key} {...props}>
          <Checkbox size="small" checked={selected} tabIndex={-1} disableRipple sx={{ p: 0.5, mr: 1 }} />
          <Typography fontSize={14} sx={{ flex: 1, minWidth: 0 }}>{t.name}</Typography>
          <Typography fontSize={13.5} fontWeight={700} color="text.secondary" sx={{ whiteSpace: 'nowrap', pl: 1 }}>
            {isSent?.(t.id) ? 'Already sent' : money(t.price)}
          </Typography>
        </Box>
      )}
      renderTags={(chosen, tagProps) =>
        chosen.map((t, index) => {
          const { key, ...props } = tagProps({ index });
          return <Chip key={key} size="small" label={`${t.name} · ${money(t.price)}`} {...props} />;
        })
      }
      renderInput={(params) => (
        <TextField {...params} label="Tests" placeholder={value.length ? '' : 'Search and choose'} error={Boolean(error)} helperText={error} />
      )}
    />
  );
}
