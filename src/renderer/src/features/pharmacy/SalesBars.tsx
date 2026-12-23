import { Box, Typography } from '@mui/material';
import { alpha, useTheme } from '@mui/material/styles';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { formatDay, formatMonth, money } from './pharmacyApi';

const short = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 });

interface ShapeProps {
  x?: number;
  y?: number;
  width?: number;
  height?: number;
}

/** Money per day, or per month for dates like "2026-12". One series, so the heading above names it and there is no legend. */
export function SalesBars({
  days, height = 200, color,
}: { days: Array<{ date: string; net: number }>; height?: number; color?: string }): React.JSX.Element {
  const theme = useTheme();
  const fill = color ?? theme.palette.primary.main;
  const name = (date: string): string => (date.length === 7 ? formatMonth(date) : formatDay(date));
  const axis = { stroke: theme.palette.text.secondary, fontSize: 11, tickLine: false, axisLine: false } as const;

  const pill = ({ x = 0, y = 0, width = 0, height: h = 0 }: ShapeProps): React.JSX.Element => {
    // A day with more returned than sold goes below zero, where the height is negative.
    const size = Math.abs(h);
    if (size === 0) return <g />;
    const top = Math.min(y, y + h);
    const radius = Math.min(width, size) / 2;
    return <rect x={x} y={top} width={width} height={size} rx={radius} fill={fill} />;
  };

  return (
    <ResponsiveContainer width="100%" height={height}>
      <BarChart data={days} margin={{ top: 10, right: 8, left: 0, bottom: 0 }} barCategoryGap="22%" style={{ outline: 'none' }}>
        <CartesianGrid stroke={alpha(theme.palette.text.secondary, 0.16)} vertical={false} />
        <XAxis {...axis} dataKey="date" tickFormatter={name} minTickGap={12} />
        <YAxis {...axis} width={44} tickFormatter={(v: number) => short.format(v)} />
        <Tooltip
          cursor={false}
          content={({ active, payload }) => {
            const day = active ? (payload?.[0]?.payload as { date: string; net: number } | undefined) : undefined;
            if (!day) return null;
            return (
              <Box sx={{ px: 1.75, py: 1.25, borderRadius: '14px', bgcolor: 'text.primary', color: 'background.paper', boxShadow: 4 }}>
                <Typography fontSize={11.5} sx={{ opacity: 0.75 }}>{name(day.date)}</Typography>
                <Typography fontSize={16} fontWeight={800}>{money(day.net)}</Typography>
              </Box>
            );
          }}
        />
        <Bar
          dataKey="net"
          maxBarSize={24}
          isAnimationActive={false}
          shape={pill}
        />
      </BarChart>
    </ResponsiveContainer>
  );
}
