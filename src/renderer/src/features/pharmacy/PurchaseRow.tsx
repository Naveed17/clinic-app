import { memo, type KeyboardEvent } from 'react';
import { Autocomplete, Box, Chip, MenuItem, Stack, TextField, Typography } from '@mui/material';
import { alpha, type Theme } from '@mui/material/styles';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';
import { useController, type Control } from 'react-hook-form';
import { formatMedicineDisplayName } from '@shared/medicineCatalog';
import type { PharmacyProduct } from '@shared/pharmacy';
import { FormExpiry, FormNumber, FormText } from './FormFields';
import { money, unitOptions } from './pharmacyApi';
import { RowAction } from './PharmacyTable';
import { lineTax, lineTotal, unitFigures, type Line, type Values } from './purchaseDraft';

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

const fieldSx = {
  '&&& .MuiAutocomplete-input': { fontSize: '13px !important' },
  '& .MuiOutlinedInput-root': {
    height: 40,
    minHeight: 40,
    borderRadius: '10px',
    bgcolor: 'background.paper',
    fontSize: 13.5,
    transition: 'box-shadow 150ms ease, border-color 150ms ease',
    '& input': { py: 0, fontVariantNumeric: 'tabular-nums' },
    '&.Mui-focused': {
      boxShadow: (t: Theme) => `0 0 0 3px ${alpha(t.palette.primary.main, 0.16)}`,
    },
  },
  '& .MuiFormHelperText-root': {
    mx: 0.25,
    mt: 0.4,
    fontSize: 11,
    lineHeight: 1.2,
  },
} as const;

function FieldLabel({ children }: { children: string }): React.JSX.Element {
  return (
    <Typography
      fontSize={10.5}
      fontWeight={800}
      color="text.secondary"
      sx={{ textTransform: 'uppercase', letterSpacing: '0.07em', mb: 0.5, pl: 0.25 }}
    >
      {children}
    </Typography>
  );
}

function moveToNextInput(e: KeyboardEvent<HTMLDivElement>, lineKey: string, onNextRow: (key: string) => void): void {
  if (e.key !== 'Enter' || e.defaultPrevented) return;
  const target = e.target as HTMLElement;
  // Let MUI Autocomplete handle Enter when its dropdown list is open
  if (target.getAttribute('role') === 'combobox' && target.getAttribute('aria-expanded') === 'true') return;

  const isInput = target.tagName === 'INPUT';
  const isSelectTrigger = target.getAttribute('role') === 'combobox' && target.classList.contains('MuiSelect-select');
  if (!isInput && !isSelectTrigger) return;

  const rowEl = document.querySelector<HTMLElement>(`[data-line="${lineKey}"]`);
  if (!rowEl) return;

  const focusables = Array.from(
    rowEl.querySelectorAll<HTMLElement>(
      'input:not([disabled]):not([type="hidden"]):not([aria-hidden="true"]), .MuiSelect-select[tabindex="0"]:not([aria-disabled="true"])',
    ),
  ).filter((el) => el.offsetParent !== null);

  const currentIdx = focusables.indexOf(target);
  if (currentIdx === -1) return;

  e.preventDefault();
  e.stopPropagation();

  const nextEl = focusables[currentIdx + 1];
  if (nextEl) {
    nextEl.focus();
    if (nextEl instanceof HTMLInputElement) {
      nextEl.select();
    }
  } else {
    onNextRow(lineKey);
  }
}

function Row({ control, at, line, product, products, active, onActive, onChoose, onSize, onNext, onRemove }: Props): React.JSX.Element {
  const { field, fieldState } = useController({ control, name: `lines.${at}.medicineId` });
  const { baseCost, basePrice } = unitFigures(line);
  const loss = basePrice > 0 && baseCost > basePrice;
  const rowTax = lineTax(line);
  const total = lineTotal(line) + rowTax;

  return (
    <Box
      data-line={line.key}
      onFocusCapture={() => onActive(line.key)}
      onKeyDown={(e) => moveToNextInput(e, line.key, onNext)}
      sx={{
        borderRadius: '16px',
        p: 1.75,
        transition: 'all 180ms ease',
        border: '1.5px solid',
        borderColor: active ? 'primary.main' : 'divider',
        bgcolor: active ? (t: Theme) => alpha(t.palette.primary.main, 0.035) : 'background.paper',
        boxShadow: active
          ? (t: Theme) => `0 6px 24px ${alpha(t.palette.primary.main, 0.1)}, 0 0 0 1px ${alpha(t.palette.primary.main, 0.15)}`
          : 'none',
      }}
    >
      {/* Tier 1: Primary Selection & Quantity */}
      <Box
        sx={{
          display: 'grid',
          gap: 1.5,
          alignItems: 'start',
          gridTemplateColumns: {
            xs: '1fr',
            md: 'auto minmax(220px, 2.2fr) minmax(120px, 1fr) minmax(90px, 0.7fr) minmax(80px, 0.6fr) auto',
          },
        }}
      >
        <Box sx={{ pt: { xs: 0, md: 2.6 } }}>
          <Chip
            size="small"
            label={`#${String(at + 1).padStart(2, '0')}`}
            sx={{
              height: 28,
              borderRadius: '8px',
              fontWeight: 800,
              fontSize: 11.5,
              fontVariantNumeric: 'tabular-nums',
              bgcolor: active ? 'primary.main' : 'action.hover',
              color: active ? 'primary.contrastText' : 'text.secondary',
            }}
          />
        </Box>

        <Box>
          <FieldLabel>Medicine</FieldLabel>
          <Autocomplete
            size="small"
            sx={fieldSx}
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
            noOptionsText="Medicine not found in list"
            slotProps={{ popper: { style: { minWidth: 320 }, placement: 'bottom-start' } }}
            renderInput={(params) => (
              <TextField
                {...params}
                placeholder="Search medicine name or barcode..."
                inputRef={field.ref}
                error={Boolean(fieldState.error)}
                helperText={fieldState.error?.message}
                slotProps={{ htmlInput: { ...params.inputProps, 'aria-label': 'Medicine', style: { fontSize: 13.5 } } }}
              />
            )}
          />
        </Box>

        <Box>
          <FieldLabel>Unit</FieldLabel>
          <TextField
            select
            size="small"
            fullWidth
            value={line.size}
            disabled={!product}
            sx={fieldSx}
            slotProps={{ htmlInput: { 'aria-label': 'Unit' } }}
            onChange={(e) => onSize(line.key, Number(e.target.value))}
          >
            {unitOptions(product?.baseUnit ?? 'Piece', product?.packs ?? []).map((u) => (
              <MenuItem key={u.size} value={u.size}>
                {u.size > 1 ? `${u.unit} (${u.size})` : u.unit}
              </MenuItem>
            ))}
          </TextField>
        </Box>

        <Box>
          <FieldLabel>Quantity</FieldLabel>
          <FormNumber control={control} name={`lines.${at}.quantity`} size="small" fullWidth sx={fieldSx} placeholder="0" slotProps={count('Quantity')} />
        </Box>

        <Box>
          <FieldLabel>Free</FieldLabel>
          <FormNumber control={control} name={`lines.${at}.free`} size="small" fullWidth sx={fieldSx} placeholder="0" slotProps={count('Free')} />
        </Box>

        <Stack direction="row" spacing={1} alignItems="center" sx={{ pt: { xs: 0, md: 2.35 }, justifyContent: { xs: 'space-between', md: 'flex-end' } }}>
          <Box
            sx={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 0.75,
              height: 40,
              px: 1.5,
              borderRadius: '10px',
              bgcolor: total > 0 ? (t: Theme) => alpha(t.palette.primary.main, 0.12) : 'action.hover',
              border: '1px solid',
              borderColor: total > 0 ? (t: Theme) => alpha(t.palette.primary.main, 0.28) : 'divider',
            }}
          >
            <Typography fontSize={10.5} fontWeight={700} color="text.secondary" sx={{ textTransform: 'uppercase' }}>
              Total
            </Typography>
            <Typography fontSize={14} fontWeight={800} color={total > 0 ? 'primary.dark' : 'text.secondary'} sx={{ fontVariantNumeric: 'tabular-nums' }}>
              {money(total)}
            </Typography>
          </Box>
          <RowAction label="Remove line" danger icon={<DeleteOutlineIcon />} onClick={() => onRemove(line.key)} />
        </Stack>
      </Box>

      {/* Tier 2: Pricing, Batch & Expiry */}
      <Box
        sx={{
          mt: 1.5,
          pt: 1.25,
          px: 1.25,
          pb: 0.75,
          borderRadius: '12px',
          bgcolor: 'transparent',
          border: '1px dashed',
          borderColor: 'divider',
          display: 'grid',
          gap: 1.25,
          alignItems: 'start',
          gridTemplateColumns: {
            xs: '1fr 1fr',
            sm: 'repeat(3, 1fr)',
            md: '1fr 0.7fr 0.85fr 1fr 1fr 1.4fr',
          },
        }}
      >
        <Box>
          <FieldLabel>Cost</FieldLabel>
          <FormNumber control={control} name={`lines.${at}.cost`} money size="small" fullWidth sx={fieldSx} placeholder="0.00" slotProps={rupees('Cost')} />
        </Box>
        <Box>
          <FieldLabel>Disc %</FieldLabel>
          <FormNumber control={control} name={`lines.${at}.discount`} size="small" fullWidth sx={fieldSx} placeholder="0" slotProps={PERCENT} />
        </Box>
        <Box>
          <FieldLabel>{`Tax / ${product?.baseUnit ?? 'unit'}`}</FieldLabel>
          <FormNumber control={control} name={`lines.${at}.tax`} money size="small" fullWidth sx={fieldSx} placeholder="0.00" slotProps={rupees('Tax')} />
        </Box>
        <Box>
          <FieldLabel>Sale</FieldLabel>
          <FormNumber
            control={control}
            name={`lines.${at}.price`}
            money
            size="small"
            fullWidth
            sx={fieldSx}
            placeholder="0.00"
            slotProps={rupees('Sale price')}
            color={loss ? 'warning' : undefined}
            helperText={loss ? 'Less than cost' : undefined}
          />
        </Box>
        <Box>
          <FieldLabel>Batch #</FieldLabel>
          <FormText control={control} name={`lines.${at}.batchNumber`} size="small" fullWidth sx={fieldSx} placeholder="Batch number" slotProps={{ htmlInput: { 'aria-label': 'Batch number' } }} />
        </Box>
        <Box>
          <FieldLabel>Expiry</FieldLabel>
          <FormExpiry control={control} name={`lines.${at}.expiry`} size="small" fullWidth sx={fieldSx} />
        </Box>
      </Box>
    </Box>
  );
}

/** A long bill has hundreds of fields: only the row that changed is drawn again. */
export const PurchaseRow = memo(Row, (a, b) =>
  (Object.keys(a) as Array<keyof Props>).every((k) =>
    k === 'line' ? (Object.keys(a.line) as Array<keyof Line>).every((f) => a.line[f] === b.line[f]) : a[k] === b[k],
  ),
);
