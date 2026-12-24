import { useState } from 'react';
import { Box, IconButton, Paper, Stack, Typography } from '@mui/material';
import { alpha, useTheme } from '@mui/material/styles';
import ChevronLeftIcon from '@mui/icons-material/ChevronLeft';
import ChevronRightIcon from '@mui/icons-material/ChevronRight';
import type { Appointment } from '@/types/appointment';

/** One month with today marked. Days with appointments get dots. */
export function MiniCalendar({ appointments }: { appointments?: Appointment[] }): React.JSX.Element {
  const theme = useTheme();
  const now = new Date();
  /** Months away from the current one. */
  const [offset, setOffset] = useState(0);
  const shown = new Date(now.getFullYear(), now.getMonth() + offset, 1);
  const year = shown.getFullYear();
  const month = shown.getMonth();
  const monthName = shown.toLocaleDateString('en-US', { month: 'long', year: 'numeric' });

  const firstDay = new Date(year, month, 1).getDay();
  const startOffset = (firstDay + 6) % 7;
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const todayDate = offset === 0 ? now.getDate() : null;

  const daysHeader = ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN'];

  const apptDateMap = new Map<number, string[]>();
  (appointments ?? []).forEach((a) => {
    if (!a.startsAt) return;
    const d = new Date(a.startsAt);
    if (d.getFullYear() === year && d.getMonth() === month) {
      const day = d.getDate();
      if (!apptDateMap.has(day)) apptDateMap.set(day, []);
      const color = a.status === 'COMPLETED' ? theme.palette.primary.main : a.status === 'CANCELLED' ? theme.palette.error.main : theme.palette.info.main;
      const list = apptDateMap.get(day)!;
      if (list.length < 3) list.push(color);
    }
  });

  const cells: (number | null)[] = [];
  for (let i = 0; i < startOffset; i++) {
    cells.push(null);
  }
  for (let d = 1; d <= daysInMonth; d++) {
    cells.push(d);
  }

  return (
    <Paper
      elevation={0}
      sx={{
        p: 2.5,
        borderRadius: '24px',
        border: '1px solid',
        borderColor: 'divider',
        bgcolor: 'background.paper',
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'center'
      }}
    >
      <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 2 }}>
        <Typography variant="subtitle1" fontWeight={800} fontSize="0.95rem">
          {monthName}
        </Typography>
        <Stack direction="row" spacing={0.5}>
          <IconButton aria-label="Previous month" onClick={() => setOffset((n) => n - 1)} sx={{ p: 0.5, borderRadius: '8px' }}>
            <ChevronLeftIcon sx={{ fontSize: 18, color: 'text.secondary' }} />
          </IconButton>
          <IconButton aria-label="Next month" onClick={() => setOffset((n) => n + 1)} sx={{ p: 0.5, borderRadius: '8px' }}>
            <ChevronRightIcon sx={{ fontSize: 18, color: 'text.secondary' }} />
          </IconButton>
        </Stack>
      </Stack>

      <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', gap: 0.75, textAlign: 'center' }}>
        {daysHeader.map((d) => (
          <Typography key={d} variant="caption" color="text.secondary" fontWeight={700} sx={{ fontSize: '0.62rem', py: 0.5 }}>
            {d}
          </Typography>
        ))}
        {cells.map((day, idx) => {
          const dots = day ? apptDateMap.get(day) : undefined;
          const isToday = day === todayDate;

          return (
            <Box key={idx} sx={{ height: 32, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center' }}>
              {day ? (
                <>
                  <Box
                    sx={{
                      width: 25,
                      height: 25,
                      borderRadius: '50%',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      bgcolor: isToday ? theme.palette.primary.main : 'transparent',
                      color: isToday ? theme.palette.primary.contrastText : 'text.primary',
                      fontWeight: isToday ? 800 : 500,
                      fontSize: '0.78rem',
                      boxShadow: isToday ? `0 4px 10px ${alpha(theme.palette.primary.main, 0.35)}` : 'none'
                    }}
                  >
                    {day}
                  </Box>
                  <Stack direction="row" spacing={0.4} sx={{ height: 4, mt: 0.25 }}>
                    {dots && dots.length > 0 ? (
                      dots.map((dotColor, dIdx) => (
                        <Box
                          key={dIdx}
                          sx={{
                            width: 3.5,
                            height: 3.5,
                            borderRadius: '50%',
                            bgcolor: isToday ? theme.palette.primary.contrastText : dotColor,
                          }}
                        />
                      ))
                    ) : (
                      <Box sx={{ height: 3.5 }} />
                    )}
                  </Stack>
                </>
              ) : null}
            </Box>
          );
        })}
      </Box>
    </Paper>
  );
}
