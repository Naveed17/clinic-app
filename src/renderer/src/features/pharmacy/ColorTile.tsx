import { Box, Skeleton, Stack, Typography } from '@mui/material';
import { alpha, useTheme } from '@mui/material/styles';

/** Big coloured figure of the dashboard. `bars`: the last days, today last and dark. */
export function ColorTile({
  color, icon, label, value, note, bars, loading,
}: {
  color: string;
  icon: React.ReactNode;
  label: string;
  value: string | number | undefined;
  note?: string;
  bars?: number[];
  loading?: boolean;
}): React.JSX.Element {
  const theme = useTheme();
  const max = Math.max(0, ...(bars ?? []));
  return (
    <Box sx={{ borderRadius: '22px', p: 2, minWidth: 0, bgcolor: alpha(color, theme.palette.mode === 'dark' ? 0.26 : 0.24) }}>
      <Stack direction="row" alignItems="center" spacing={1.25}>
        <Box sx={{ width: 34, height: 34, borderRadius: '50%', display: 'grid', placeItems: 'center', bgcolor: alpha(theme.palette.background.paper, 0.6), '& svg': { fontSize: 18 } }}>
          {icon}
        </Box>
        <Typography fontSize={13} fontWeight={600} noWrap>{label}</Typography>
      </Stack>
      <Stack direction="row" alignItems="flex-end" justifyContent="space-between" spacing={1} sx={{ mt: 2 }}>
        <Box sx={{ minWidth: 0 }}>
          <Typography fontWeight={800} fontSize={24} noWrap sx={{ lineHeight: 1.25 }}>
            {loading ? <Skeleton width={90} /> : (value ?? '—')}
          </Typography>
          <Typography fontSize={12} noWrap sx={{ opacity: 0.8, minHeight: 18 }}>{note}</Typography>
        </Box>
        {bars && max > 0 && (
          <Stack direction="row" alignItems="flex-end" spacing={0.5} aria-hidden sx={{ height: 44, flexShrink: 0 }}>
            {bars.map((v, i) => (
              <Box
                key={i}
                sx={{
                  width: 7,
                  borderRadius: 99,
                  height: `${Math.max(16, (Math.max(0, v) / max) * 100)}%`,
                  bgcolor: i === bars.length - 1 ? 'text.primary' : alpha(theme.palette.text.primary, 0.18),
                }}
              />
            ))}
          </Stack>
        )}
      </Stack>
    </Box>
  );
}
