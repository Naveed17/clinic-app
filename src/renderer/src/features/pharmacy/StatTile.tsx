import { Paper, Skeleton, Typography } from '@mui/material';
import { softCardSx } from '@/components/TableUI';

export function StatTile({
  label, value, note, loading,
}: { label: string; value: string | number | undefined; note?: string; loading?: boolean }): React.JSX.Element {
  return (
    <Paper elevation={0} sx={{ ...softCardSx, p: 2 }}>
      <Typography variant="body2" color="text.secondary" fontWeight={600}>{label}</Typography>
      <Typography fontWeight={800} fontSize={22} sx={{ lineHeight: 1.3 }}>
        {loading ? <Skeleton width={72} /> : (value ?? '—')}
      </Typography>
      {note && <Typography fontSize={12} color="text.secondary">{note}</Typography>}
    </Paper>
  );
}
