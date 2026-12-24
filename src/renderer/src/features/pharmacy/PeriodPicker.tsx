import { Chip, Stack } from '@mui/material';
import { LocalizationProvider } from '@mui/x-date-pickers';
import { AdapterDateFns } from '@mui/x-date-pickers/AdapterDateFns';
import { DateRangePickerField } from '@/components/DateRangePickerField';
import { thisMonth, todayYmd, type Period } from './pharmacyApi';

const ymd = (d: Date): string => d.toLocaleDateString('en-CA');

/** The periods asked for most, up to today. */
function periods(): Array<Period & { label: string }> {
  const now = new Date();
  const [y, m, d] = [now.getFullYear(), now.getMonth(), now.getDate()];
  const to = todayYmd();
  return [
    { label: 'Today', from: to, to },
    { label: 'Last 7 days', from: ymd(new Date(y, m, d - 6)), to },
    { label: 'This month', ...thisMonth() },
    { label: 'Last month', from: ymd(new Date(y, m - 1, 1)), to: ymd(new Date(y, m, 0)) },
  ];
}

export function PeriodPicker({ value, onChange }: { value: Period; onChange: (from: string, to: string) => void }): React.JSX.Element {
  return (
    <Stack direction="row" alignItems="center" flexWrap="wrap" useFlexGap spacing={1}>
      {periods().map((p) => {
        const on = p.from === value.from && p.to === value.to;
        return (
          <Chip
            key={p.label} label={p.label} onClick={() => onChange(p.from, p.to)}
            color={on ? 'primary' : 'default'} variant={on ? 'filled' : 'outlined'} sx={{ fontWeight: 600 }}
          />
        );
      })}
      <LocalizationProvider dateAdapter={AdapterDateFns}>
        <DateRangePickerField dateFrom={value.from} dateTo={value.to} onChange={onChange} />
      </LocalizationProvider>
    </Stack>
  );
}
