import { Stack, Typography } from '@mui/material';
import { alpha } from '@mui/material/styles';

const rupees = (n: number): string => `Rs. ${new Intl.NumberFormat('en-PK', { maximumFractionDigits: 2 }).format(n)}`;

/** The tinted box in payment and refund popups: smaller amounts, then the one that matters. */
export function AmountSummary({ rows, total }: { rows: [string, number][]; total: [string, number] }): React.JSX.Element {
  return (
    <Stack
      spacing={0.75}
      sx={{ px: 2, py: 1.5, borderRadius: 1, border: '1px solid', borderColor: 'divider', bgcolor: (t) => alpha(t.palette.primary.main, 0.05) }}
    >
      {rows.map(([label, value]) => (
        <Stack key={label} direction="row" justifyContent="space-between">
          <Typography fontSize={13.5} color="text.secondary">{label}</Typography>
          <Typography fontSize={13.5} fontWeight={600} sx={{ fontVariantNumeric: 'tabular-nums' }}>{rupees(value)}</Typography>
        </Stack>
      ))}
      <Stack direction="row" alignItems="baseline" justifyContent="space-between">
        <Typography fontSize={13.5} fontWeight={700}>{total[0]}</Typography>
        <Typography fontSize={20} fontWeight={800} color="primary.main" sx={{ lineHeight: 1.2, fontVariantNumeric: 'tabular-nums' }}>
          {rupees(total[1])}
        </Typography>
      </Stack>
    </Stack>
  );
}
