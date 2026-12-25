import { Box, Stack, Typography, alpha } from '@mui/material';
import { softCardSx } from '@/components/TableUI';

export const cardSx = { ...softCardSx, p: 2.5 };

/** The icon and title at the top of a settings card. */
export function SectionTitle({ icon, title, text }: { icon: React.ReactNode; title: string; text?: string }): React.JSX.Element {
  return (
    <Stack direction="row" spacing={1.5} alignItems="center" sx={{ mb: 2 }}>
      <Box
        sx={{
          width: 40, height: 40, flexShrink: 0, borderRadius: '50%', display: 'grid', placeItems: 'center', color: 'primary.main',
          bgcolor: (t) => alpha(t.palette.primary.main, 0.12), '& svg': { fontSize: 21 },
        }}
      >
        {icon}
      </Box>
      <Box sx={{ minWidth: 0 }}>
        <Typography fontWeight={700}>{title}</Typography>
        {text && <Typography variant="body2" color="text.secondary">{text}</Typography>}
      </Box>
    </Stack>
  );
}
