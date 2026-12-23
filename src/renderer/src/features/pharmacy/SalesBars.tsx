import { useId } from 'react';
import { Box, Typography } from '@mui/material';
import { alpha, useTheme } from '@mui/material/styles';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { formatDay, money } from './pharmacyApi';

const short = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 });

interface ShapeProps {
  x?: number;
  y?: number;
  width?: number;
  height?: number;
}

/** Net sales per day as striped pills. One series, so the heading above names it and there is no legend. */
export function SalesBars({ days, height = 200 }: { days: Array<{ date: string; net: number }>; height?: number }): React.JSX.Element {
  const theme = useTheme();
  const stripes = `stripes${useId().replaceAll(':', '')}`;
  const color = theme.palette.primary.main;
  const axis = { stroke: theme.palette.text.secondary, fontSize: 11, tickLine: false, axisLine: false } as const;

  const pill = ({ x = 0, y = 0, width = 0, height: h = 0 }: ShapeProps): React.JSX.Element => {
    // A day with more returned than sold goes below zero, where the height is negative.
    const size = Math.abs(h);
    if (size === 0) return <g />;
    const top = Math.min(y, y + h);
    const radius = Math.min(width, size) / 2;
    return (
      <g>
        <rect x={x} y={top} width={width} height={size} rx={radius} fill={alpha(color, 0.35)} />
        <rect x={x} y={top} width={width} height={size} rx={radius} fill={`url(#${stripes})`} />
        <circle cx={x + width / 2} cy={y + (h > 0 ? 1 : -1)} r={Math.min(5, width / 4)} fill={color} stroke={theme.palette.background.paper} strokeWidth={2} />
      </g>
    );
  };

  return (
    <ResponsiveContainer width="100%" height={height}>
      <BarChart data={days} margin={{ top: 10, right: 8, left: 0, bottom: 0 }} barCategoryGap="22%">
        <defs>
          <pattern id={stripes} width={7} height={7} patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <rect width={3.5} height={7} fill={color} />
          </pattern>
        </defs>
        <CartesianGrid stroke={alpha(theme.palette.text.secondary, 0.16)} vertical={false} />
        <XAxis {...axis} dataKey="date" tickFormatter={formatDay} minTickGap={12} />
        <YAxis {...axis} width={44} tickFormatter={(v: number) => short.format(v)} />
        <Tooltip
          cursor={false}
          content={({ active, payload }) => {
            const day = active ? (payload?.[0]?.payload as { date: string; net: number } | undefined) : undefined;
            if (!day) return null;
            return (
              <Box sx={{ px: 1.75, py: 1.25, borderRadius: '14px', bgcolor: 'text.primary', color: 'background.paper', boxShadow: 4 }}>
                <Typography fontSize={11.5} sx={{ opacity: 0.75 }}>{formatDay(day.date)}</Typography>
                <Typography fontSize={16} fontWeight={800}>{money(day.net)}</Typography>
              </Box>
            );
          }}
        />
        <Bar
          dataKey="net"
          maxBarSize={44}
          isAnimationActive={false}
          background={{ fill: alpha(theme.palette.text.secondary, 0.12), radius: 22 }}
          shape={pill}
        />
      </BarChart>
    </ResponsiveContainer>
  );
}
