import type { ReactNode } from 'react';
import { Avatar, Box, IconButton, Table, TableCell, TableContainer, TableRow, Tooltip, Typography, type SxProps, type Theme } from '@mui/material';
import { alpha } from '@mui/material/styles';
import CalendarMonthOutlinedIcon from '@mui/icons-material/CalendarMonthOutlined';
import LocalShippingOutlinedIcon from '@mui/icons-material/LocalShippingOutlined';
import MedicationOutlinedIcon from '@mui/icons-material/MedicationOutlined';
import { actionBtnSx } from '@/components/TableUI';

/** The cells of the Patients and Appointments tables, for every table of the pharmacy. */

type Tone = 'primary' | 'secondary' | 'info' | 'success' | 'warning' | 'error';
const tint = (tone: Tone) => ({
  bgcolor: (t: Theme) => alpha(t.palette[tone].main, 0.12),
  color: `${tone}.main`,
  flexShrink: 0,
});
const initials = (name: string): string =>
  name.trim().split(/\s+/).slice(0, 2).map((w) => w[0]?.toUpperCase() ?? '').join('');

/** First column: a round picture, the name and a small second line. */
export function NameCell({
  name, sub, icon, tone = 'primary', wrap,
}: { name: ReactNode; sub?: ReactNode; icon?: ReactNode; tone?: Tone; wrap?: boolean }): React.JSX.Element {
  return (
    <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.25, whiteSpace: wrap ? 'normal' : 'nowrap' }}>
      <Avatar sx={{ width: 34, height: 34, fontSize: 13, fontWeight: 700, ...tint(tone), '& svg': { fontSize: 18 } }}>
        {icon ?? initials(String(name))}
      </Avatar>
      <Box sx={{ minWidth: 0 }}>
        <Typography fontSize={13.5} fontWeight={500} lineHeight={1.3}>{name}</Typography>
        {sub && <Typography component="div" fontSize={11.5} color="text.secondary">{sub}</Typography>}
      </Box>
    </Box>
  );
}
export const MedicineCell = (props: { name: ReactNode; sub?: ReactNode; tone?: Tone; wrap?: boolean }): React.JSX.Element => (
  <NameCell icon={<MedicationOutlinedIcon />} {...props} />
);
export const SupplierCell = (props: { name: ReactNode; sub?: ReactNode }): React.JSX.Element => (
  <NameCell icon={<LocalShippingOutlinedIcon />} tone="secondary" {...props} />
);

/** A small round icon with its text, as the date and time columns have. */
export function IconText({
  icon = <CalendarMonthOutlinedIcon />, tone = 'info', children,
}: { icon?: ReactNode; tone?: Tone; children: ReactNode }): React.JSX.Element {
  return (
    <Box sx={{ display: 'inline-flex', alignItems: 'center', gap: 1.25, whiteSpace: 'nowrap' }}>
      <Avatar sx={{ width: 28, height: 28, ...tint(tone), '& svg': { fontSize: 16 } }}>{icon}</Avatar>
      <Typography component="div" fontSize={13} fontWeight={500} sx={{ fontVariantNumeric: 'tabular-nums' }}>{children}</Typography>
    </Box>
  );
}

/** A figure with an optional small line below it, for right-aligned columns. */
export function Figure({ value, sub, color }: { value: ReactNode; sub?: ReactNode; color?: string }): React.JSX.Element {
  return (
    <Box sx={{ whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>
      <Typography fontSize={13.5} fontWeight={600} lineHeight={1.3} color={color}>{value}</Typography>
      {sub && <Typography fontSize={11.5} color="text.secondary">{sub}</Typography>}
    </Box>
  );
}

export function RowAction({
  label, icon, danger, disabled, onClick,
}: { label: string; icon: ReactNode; danger?: boolean; disabled?: boolean; onClick: () => void }): React.JSX.Element {
  return (
    <Tooltip title={label}>
      <span>
        <IconButton
          aria-label={label}
          size="small"
          disabled={disabled}
          onClick={onClick}
          sx={{
            ...actionBtnSx,
            '& svg': { fontSize: 18 },
            ...(danger && !disabled && {
              '&:hover': { bgcolor: (t: Theme) => alpha(t.palette.error.main, 0.08), color: 'error.main', borderColor: 'error.main' },
            }),
          }}
        >
          {icon}
        </IconButton>
      </span>
    </Tooltip>
  );
}

export function EmptyRow({ cols, children }: { cols: number; children: ReactNode }): React.JSX.Element {
  return (
    <TableRow>
      <TableCell colSpan={cols} sx={{ py: 6, textAlign: 'center', color: 'text.secondary', fontSize: 13 }}>{children}</TableCell>
    </TableRow>
  );
}

/** Less room around the cells, for rows full of fields. */
const compactCellsSx = {
  '& .MuiTableHead-root .MuiTableCell-root, & .MuiTableBody-root .MuiTableRow-root .MuiTableCell-root': { px: 0.75 },
  '& .MuiTableRow-root .MuiTableCell-root:first-of-type': { pl: 1.25 },
} satisfies SxProps<Theme>;

/** The table of TablePageShell without the page around it: for cards and dialogs. */
export function CardTable({
  minWidth, compact, sx, children,
}: { minWidth?: number; compact?: boolean; sx?: SxProps<Theme>; children: ReactNode }): React.JSX.Element {
  return (
    <TableContainer sx={sx}>
      <Table sx={{ minWidth, borderCollapse: 'separate', borderSpacing: '0 6px', ...(compact && compactCellsSx) }}>{children}</Table>
    </TableContainer>
  );
}
