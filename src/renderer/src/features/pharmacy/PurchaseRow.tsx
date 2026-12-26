import { memo } from 'react';
import { Autocomplete, MenuItem, TableCell, TableRow, TextField, Typography } from '@mui/material';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';
import { useController, type Control } from 'react-hook-form';
import { tableSx } from '@/components/TableUI';
import { formatMedicineDisplayName } from '@shared/medicineCatalog';
import type { PharmacyProduct } from '@shared/pharmacy';
import { FormExpiry, FormNumber, FormText } from './FormFields';
import { money, unitOptions } from './pharmacyApi';
import { RowAction } from './PharmacyTable';
import { lineTotal, unitFigures, type Line, type Values } from './purchaseDraft';

interface Props {
  control: Control<Values>;
  at: number;
  line: Line;
  product: PharmacyProduct | null;
  /** The medicines to choose from. */
  products: PharmacyProduct[];
  active: boolean;
  onActive: (key: string) => void;
  onChoose: (key: string, product: PharmacyProduct | null) => void;
  onSize: (key: string, size: number) => void;
  /** Enter in a field: on to the next medicine. */
  onNext: (key: string) => void;
  onRemove: (key: string) => void;
}

const PERCENT = { htmlInput: { min: 0, max: 99, step: 'any', 'aria-label': 'Discount %' } };
const count = (label: string) => ({ htmlInput: { min: 0, step: 1, 'aria-label': label } });
const rupees = (label: string) => ({ htmlInput: { min: 0, step: 'any', 'aria-label': label } });

function Row({ control, at, line, product, products, active, onActive, onChoose, onSize, onNext, onRemove }: Props): React.JSX.Element {
  const { field, fieldState } = useController({ control, name: `lines.${at}.medicineId` });
  const { baseCost, basePrice } = unitFigures(line);
  const loss = basePrice > 0 && baseCost > basePrice;
  return (
    <TableRow
      data-line={line.key}
      sx={{ ...tableSx.row, '& .MuiTableCell-body': { ...tableSx.row['& .MuiTableCell-body'], verticalAlign: 'top' } }}
      selected={active}
      onFocusCapture={() => onActive(line.key)}
      onKeyDown={(e) => {
        const target = e.target as HTMLElement;
        if (e.key !== 'Enter' || e.defaultPrevented || target.tagName !== 'INPUT' || target.getAttribute('role') === 'combobox') return;
        e.preventDefault();
        onNext(line.key);
      }}
    >
      <TableCell sx={{ width: 250, minWidth: 210 }}>
        <Autocomplete
          size="small"
          // As high as the fields next to it.
          sx={{ '& .MuiOutlinedInput-root': { height: 40, minHeight: 40, py: 0, fontSize: 13.5 } }}
          options={products}
          value={product}
          getOptionLabel={(p) => formatMedicineDisplayName(p.name, p.mg)}
          getOptionKey={(p) => p.id}
          isOptionEqualToValue={(a, b) => a.id === b.id}
          filterOptions={(options, { inputValue }) => {
            const q = inputValue.trim().toLowerCase();
            return options
              .filter((p) => `${formatMedicineDisplayName(p.name, p.mg)} ${p.genericName ?? ''} ${p.barcode ?? ''}`.toLowerCase().includes(q))
              .slice(0, 50);
          }}
          onChange={(_, p) => onChoose(line.key, p)}
          noOptionsText="Not in the list. Use New product above."
          slotProps={{ popper: { style: { minWidth: 300 }, placement: 'bottom-start' } }}
          renderInput={(params) => (
            <TextField
              {...params} placeholder="Medicine" inputRef={field.ref} error={Boolean(fieldState.error)} helperText={fieldState.error?.message}
              slotProps={{ htmlInput: { ...params.inputProps, 'aria-label': 'Medicine', style: { fontSize: 13.5 } } }}
            />
          )}
        />
      </TableCell>
      <TableCell sx={{ width: 112, minWidth: 104 }}>
        <TextField
          select size="small" fullWidth value={line.size} disabled={!product}
          slotProps={{ htmlInput: { 'aria-label': 'Unit' } }}
          onChange={(e) => onSize(line.key, Number(e.target.value))}
        >
          {unitOptions(product?.baseUnit ?? 'Piece', product?.packs ?? []).map((u) => (
            <MenuItem key={u.size} value={u.size}>{u.size > 1 ? `${u.unit} (${u.size})` : u.unit}</MenuItem>
          ))}
        </TextField>
      </TableCell>
      <TableCell sx={{ minWidth: 78 }}><FormNumber control={control} name={`lines.${at}.quantity`} size="small" fullWidth slotProps={count('Quantity')} /></TableCell>
      <TableCell sx={{ minWidth: 68 }}><FormNumber control={control} name={`lines.${at}.free`} size="small" fullWidth slotProps={count('Free')} /></TableCell>
      <TableCell sx={{ minWidth: 92 }}><FormNumber control={control} name={`lines.${at}.cost`} size="small" fullWidth slotProps={rupees('Cost')} /></TableCell>
      <TableCell sx={{ minWidth: 70 }}><FormNumber control={control} name={`lines.${at}.discount`} size="small" fullWidth slotProps={PERCENT} /></TableCell>
      <TableCell sx={{ minWidth: 92 }}>
        <FormNumber
          control={control} name={`lines.${at}.price`} size="small" fullWidth slotProps={rupees('Sale price')}
          color={loss ? 'warning' : undefined} helperText={loss ? 'Less than the cost' : undefined}
        />
      </TableCell>
      <TableCell sx={{ minWidth: 104 }}>
        <FormText control={control} name={`lines.${at}.batchNumber`} size="small" fullWidth slotProps={{ htmlInput: { 'aria-label': 'Batch number' } }} />
      </TableCell>
      <TableCell sx={{ minWidth: 184 }}>
        <FormExpiry control={control} name={`lines.${at}.expiry`} size="small" fullWidth />
      </TableCell>
      <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>
        <Typography fontSize={13.5} fontWeight={700} sx={{ lineHeight: '40px', fontVariantNumeric: 'tabular-nums' }}>{money(lineTotal(line))}</Typography>
      </TableCell>
      <TableCell align="right" sx={{ width: 44 }}>
        <RowAction label="Remove line" danger icon={<DeleteOutlineIcon />} onClick={() => onRemove(line.key)} />
      </TableCell>
    </TableRow>
  );
}

/** A long bill has hundreds of fields: only the row that changed is drawn again. */
export const PurchaseRow = memo(Row, (a, b) =>
  (Object.keys(a) as Array<keyof Props>).every((k) =>
    k === 'line' ? (Object.keys(a.line) as Array<keyof Line>).every((f) => a.line[f] === b.line[f]) : a[k] === b[k],
  ),
);
