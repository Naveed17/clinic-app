import { useId } from 'react';
import { Box, Stack, Typography } from '@mui/material';
import { alpha, useTheme } from '@mui/material/styles';
import { Pie, PieChart, ResponsiveContainer } from 'recharts';
import { roundMoney } from '@shared/pharmacy';
import { money } from './pharmacyApi';

interface LabelProps {
  cx?: number;
  cy?: number;
  midAngle?: number;
  outerRadius?: number;
  percent?: number;
}

/** What the month's medicine sales are made of: the best sellers, and all the others together. */
export function SalesDonut({ total, top }: { total: number; top: Array<{ id: string; name: string; net: number }> }): React.JSX.Element {
  const theme = useTheme();
  const stripes = `rest${useId().replaceAll(':', '')}`;
  const dark = theme.palette.mode === 'dark';
  // Checked to stay apart for colour-blind readers on both backgrounds.
  const colors = dark ? ['#16a34a', '#3b82f6', '#de7101'] : ['#16a34a', '#2563eb', '#fb9c0c'];
  const grey = theme.palette.text.secondary;
  const rest = roundMoney(total - top.reduce((sum, m) => sum + m.net, 0));
  const slices = [
    ...top.map((m, i) => ({ id: m.id, name: m.name, value: m.net, fill: colors[i] ?? grey, mark: colors[i] ?? grey })),
    ...(rest > 0 ? [{ id: 'rest', name: 'All others', value: rest, fill: `url(#${stripes})`, mark: alpha(grey, 0.5) }] : []),
  ];
  if (slices.length === 0) {
    return <Typography variant="body2" color="text.secondary" sx={{ py: 8, textAlign: 'center' }}>No medicines sold this month yet.</Typography>;
  }

  const label = ({ cx = 0, cy = 0, midAngle = 0, outerRadius = 0, percent = 0 }: LabelProps): React.JSX.Element | null => {
    if (percent < 0.05) return null;
    const angle = (-midAngle * Math.PI) / 180;
    const x = cx + (outerRadius - 2) * Math.cos(angle);
    const y = cy + (outerRadius - 2) * Math.sin(angle);
    return (
      <g>
        <circle cx={x} cy={y} r={18} fill={theme.palette.background.paper} stroke={theme.palette.divider} />
        <text x={x} y={y} dy={4} textAnchor="middle" fontSize={11} fontWeight={700} fill={theme.palette.text.primary}>
          {Math.round(percent * 100)}%
        </text>
      </g>
    );
  };

  return (
    <Box>
      <Box sx={{ position: 'relative', height: 230 }}>
        <ResponsiveContainer width="100%" height="100%">
          <PieChart>
            <defs>
              <pattern id={stripes} width={6} height={6} patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
                <rect width={6} height={6} fill={alpha(grey, 0.15)} />
                <rect width={2} height={6} fill={alpha(grey, 0.6)} />
              </pattern>
            </defs>
            <Pie
              data={slices}
              dataKey="value"
              innerRadius={62}
              outerRadius={96}
              startAngle={90}
              endAngle={-270}
              cornerRadius={10}
              paddingAngle={slices.length > 1 ? 2 : 0}
              stroke="none"
              isAnimationActive={false}
              label={label}
              labelLine={false}
            />
          </PieChart>
        </ResponsiveContainer>
        <Stack sx={{ position: 'absolute', inset: 0, pointerEvents: 'none' }} alignItems="center" justifyContent="center">
          <Typography fontSize={12} color="text.secondary">Total</Typography>
          <Typography fontSize={17} fontWeight={800}>{money(total)}</Typography>
        </Stack>
      </Box>
      <Stack spacing={0.75} sx={{ mt: 1.5 }}>
        {slices.map((s) => (
          <Stack key={s.id} direction="row" alignItems="center" spacing={1}>
            <Box sx={{ width: 10, height: 10, borderRadius: '50%', bgcolor: s.mark, flexShrink: 0 }} />
            <Typography fontSize={13} noWrap sx={{ flex: 1 }}>{s.name}</Typography>
            <Typography fontSize={13} fontWeight={700}>{money(s.value)}</Typography>
          </Stack>
        ))}
      </Stack>
    </Box>
  );
}
