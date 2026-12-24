import ScienceOutlinedIcon from '@mui/icons-material/ScienceOutlined';
import { Box } from '@mui/material';
import { alpha } from '@mui/material/styles';
import { useEffect, useState } from 'react';

const HOUR = 3_600_000;

function timeLeft(endsAt: string): string {
  const ms = new Date(endsAt).getTime() - Date.now();
  if (ms <= HOUR) return 'less than 1 hour left';
  if (ms < 24 * HOUR) return `${Math.floor(ms / HOUR)} ${ms < 2 * HOUR ? 'hour' : 'hours'} left`;
  const days = Math.ceil(ms / (24 * HOUR));
  return `${days} days left`;
}

/** Shown on every page while a demo key is in use, so nobody enters real patients by mistake. */
export function DemoStrip(): React.JSX.Element | null {
  const [demo, setDemo] = useState<{ endsAt: string | null }>({ endsAt: null });

  useEffect(() => {
    // A fresh object each time, so the time left is redrawn too.
    const load = (): void => void window.clinic.license.demo().then(setDemo).catch(() => {});
    load();
    const id = window.setInterval(load, 60_000);
    return () => window.clearInterval(id);
  }, []);

  if (!demo.endsAt) return null;
  return (
    <Box
      role="status"
      sx={(theme) => ({
        display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 1, flexShrink: 0,
        px: 2, py: 0.6, fontSize: 12.5, fontWeight: 700, textAlign: 'center',
        color: theme.palette.mode === 'dark' ? 'warning.light' : 'warning.dark',
        bgcolor: alpha(theme.palette.warning.main, 0.14),
      })}
    >
      <ScienceOutlinedIcon sx={{ fontSize: 16 }} />
      Demo · {timeLeft(demo.endsAt)} · everything entered is erased when it ends
    </Box>
  );
}
