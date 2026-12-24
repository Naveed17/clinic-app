import { useEffect, useRef, useState } from 'react';
import {
  Autocomplete, Avatar, Box, IconButton, InputAdornment, Stack, TableBody, TableCell, TableHead, TableRow, TextField, Tooltip,
  Typography, type Theme,
} from '@mui/material';
import { alpha } from '@mui/material/styles';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import AddOutlinedIcon from '@mui/icons-material/AddOutlined';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';
import MedicationOutlinedIcon from '@mui/icons-material/MedicationOutlined';
import SearchIcon from '@mui/icons-material/Search';
import ShoppingCartOutlinedIcon from '@mui/icons-material/ShoppingCartOutlined';
import { MedicinePickerDialog } from '@/components/MedicinePickerDialog';
import { tableSx } from '@/components/TableUI';
import { useLicense } from '@/features/auth/LicenseModulesContext';
import { Stepper } from '@/features/pharmacy/PosCart';
import { CardTable, Figure, MedicineCell, RowAction } from '@/features/pharmacy/PharmacyTable';
import type { Medicine } from '@/types/medicine';
import { formatMedicineDisplayName } from '@shared/medicineCatalog';

const money = (value: number): string =>
  `Rs. ${new Intl.NumberFormat('en-PK', { minimumFractionDigits: 0, maximumFractionDigits: 2 }).format(Number(value) || 0)}`;

const nameOf = (m: Medicine): string => formatMedicineDisplayName(m.name, m.mg);
/** A name typed by hand, for what is not in the medicine list. */
type Typed = { typed: string };
type Option = Medicine | Typed;
const isTyped = (o: Option): o is Typed => 'typed' in o;
const labelOf = (o: Option): string => (isTyped(o) ? o.typed : nameOf(o));

/** One search for the whole bill, as in the pharmacy POS: what is picked goes to the list below. `price` is null for a typed name. */
export function ItemSearch({ error, onPick }: { error?: boolean; onPick: (name: string, price: number | null) => void }): React.JSX.Element {
  const client = useQueryClient();
  const [text, setText] = useState('');
  const [adding, setAdding] = useState(false);
  const { can } = useLicense();
  const catalogOn = can('manageMedicines');
  const { data: medicines = [], isLoading } = useQuery<Medicine[]>({
    queryKey: ['medicines'],
    queryFn: () => window.clinic.medicines.search(''),
    enabled: catalogOn,
  });
  const label = catalogOn ? 'Search medicine or type a service' : 'Type a medicine or service';

  return (
    <Stack direction="row" spacing={1} alignItems="center">
      <Autocomplete<Option>
        fullWidth
        size="small"
        options={medicines}
        loading={isLoading}
        value={null}
        inputValue={text}
        onInputChange={(_, typed, reason) => {
          // Leaving the field keeps what was typed: it is not on the bill yet.
          if (reason === 'input') setText(typed);
          else if (reason === 'clear') setText('');
        }}
        blurOnSelect={false}
        clearOnBlur={false}
        autoHighlight
        getOptionLabel={labelOf}
        getOptionKey={(o) => (isTyped(o) ? 'typed' : o.id)}
        filterOptions={(options, { inputValue }) => {
          const typed = inputValue.trim();
          const words = typed.toLowerCase().split(/\s+/);
          const found = options.filter((o) => words.every((w) => labelOf(o).toLowerCase().includes(w))).slice(0, 50);
          // Not while the list loads: Enter would add half a name instead of the medicine.
          const known = found.some((o) => labelOf(o).toLowerCase() === typed.toLowerCase());
          return typed && !known && !isLoading ? [...found, { typed }] : found;
        }}
        onChange={(_, o) => {
          if (!o) return;
          setText('');
          onPick(labelOf(o), isTyped(o) ? null : Number(o.price));
        }}
        noOptionsText="Type a name to add it"
        renderOption={({ key, ...props }, o) => (
          <Box component="li" key={key} {...props} sx={{ display: 'flex', gap: 2 }}>
            {isTyped(o) ? (
              <Stack direction="row" spacing={1} alignItems="center" color="primary.main">
                <AddOutlinedIcon fontSize="small" />
                <Typography fontSize={13.5} fontWeight={600}>Add &quot;{o.typed}&quot;</Typography>
              </Stack>
            ) : (
              <>
                <Box sx={{ flex: 1, minWidth: 0 }}><MedicineCell wrap name={nameOf(o)} sub={o.type} /></Box>
                <Typography fontSize={13.5} fontWeight={600}>{money(o.price)}</Typography>
              </>
            )}
          </Box>
        )}
        renderInput={(params) => (
          <TextField
            {...params}
            placeholder={label}
            error={error}
            // Enter picks an item here, it must not save the invoice.
            onKeyDown={(e) => { if (e.key === 'Enter') e.preventDefault(); }}
            slotProps={{
              htmlInput: { ...params.inputProps, 'aria-label': label },
              input: {
                ...params.InputProps,
                startAdornment: <InputAdornment position="start"><SearchIcon sx={{ fontSize: 20, color: 'text.secondary' }} /></InputAdornment>,
                sx: { bgcolor: 'background.paper', fontWeight: 500 },
              },
            }}
          />
        )}
      />
      {/* With the pharmacy on, the pharmacist owns the medicine list. */}
      {catalogOn && !can('pharmacy') && (
        <Tooltip title="Add new medicine">
          <IconButton aria-label="Add new medicine" color="primary" onClick={() => setAdding(true)}><MedicationOutlinedIcon /></IconButton>
        </Tooltip>
      )}
      <MedicinePickerDialog
        open={adding}
        onClose={() => setAdding(false)}
        onAdded={(m) => {
          void client.invalidateQueries({ queryKey: ['medicines'] });
          onPick(nameOf(m), Number(m.price));
        }}
      />
    </Stack>
  );
}

export type InvoiceLine = { description: string; quantity: number; unitPrice: number };

export function InvoiceItemsTable({
  lines, error, errorOf, priceProps, onQuantity, onRemove,
}: {
  lines: Array<InvoiceLine & { key: string }>;
  /** For the bill without items. */
  error?: string;
  errorOf: (index: number) => { quantity?: string; unitPrice?: string };
  /** What the form gives the price field of a line. */
  priceProps: (index: number) => object;
  onQuantity: (index: number, quantity: number) => void;
  onRemove: (index: number) => void;
}): React.JSX.Element {
  // A line added to a long bill comes into view.
  const body = useRef<HTMLTableSectionElement>(null);
  const count = useRef(lines.length);
  useEffect(() => {
    if (lines.length > count.current) body.current?.lastElementChild?.scrollIntoView({ block: 'nearest' });
    count.current = lines.length;
  }, [lines.length]);

  if (lines.length === 0) {
    return (
      <Stack alignItems="center" justifyContent="center" spacing={0.5} sx={{ py: 6, height: '100%', textAlign: 'center' }}>
        <Avatar sx={{ width: 56, height: 56, mb: 1, color: 'primary.main', bgcolor: (t: Theme) => alpha(t.palette.primary.main, 0.1) }}>
          <ShoppingCartOutlinedIcon />
        </Avatar>
        <Typography fontSize={14} fontWeight={600}>No items on this invoice</Typography>
        {error && <Typography fontSize={13} color="error.main">{error}</Typography>}
      </Stack>
    );
  }
  return (
    <CardTable minWidth={520} compact sx={{ overflow: 'visible' }}>
      <TableHead sx={tableSx.head}>
        <TableRow>
          <TableCell>Item</TableCell>
          <TableCell>Quantity</TableCell>
          <TableCell align="right">Unit price</TableCell>
          <TableCell align="right">Total</TableCell>
          <TableCell />
        </TableRow>
      </TableHead>
      <TableBody ref={body}>
        {lines.map((l, i) => {
          const wrong = errorOf(i);
          return (
            <TableRow key={l.key} sx={tableSx.row}>
              <TableCell sx={{ minWidth: 140 }}><MedicineCell wrap name={l.description} /></TableCell>
              <TableCell sx={{ width: 136 }}>
                <Stepper
                  label={`Quantity of ${l.description}`} value={Number.isNaN(l.quantity) ? '' : String(l.quantity)} error={Boolean(wrong.quantity)}
                  onChange={(q) => onQuantity(i, q === '' ? NaN : Number(q))}
                />
                {wrong.quantity && <Typography fontSize={11.5} color="error.main">{wrong.quantity}</Typography>}
              </TableCell>
              <TableCell align="right" sx={{ width: 132 }}>
                <TextField
                  size="small" type="number" error={Boolean(wrong.unitPrice)} helperText={wrong.unitPrice}
                  onFocus={(e) => (e.target as HTMLInputElement).select()}
                  onWheel={(e) => (e.target as HTMLElement).blur()}
                  slotProps={{
                    htmlInput: { min: 0, step: 'any', 'aria-label': `Unit price of ${l.description}` },
                    input: { startAdornment: <InputAdornment position="start">Rs.</InputAdornment> },
                  }}
                  {...priceProps(i)}
                />
              </TableCell>
              <TableCell align="right"><Figure value={money((l.quantity || 0) * (l.unitPrice || 0))} /></TableCell>
              <TableCell align="right" sx={{ width: 48 }}>
                <RowAction label="Remove item" danger icon={<DeleteOutlineIcon />} onClick={() => onRemove(i)} />
              </TableCell>
            </TableRow>
          );
        })}
      </TableBody>
    </CardTable>
  );
}
