import { useEffect, useRef, useState } from 'react';
import {
  Autocomplete, Avatar, Box, IconButton, InputAdornment, MenuItem, Stack, SvgIcon, TableBody, TableCell, TableHead, TableRow, TextField,
  Typography, type Theme,
} from '@mui/material';
import { alpha } from '@mui/material/styles';
import type { FieldErrors } from 'react-hook-form';
import AddIcon from '@mui/icons-material/Add';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';
import MedicalServicesOutlinedIcon from '@mui/icons-material/MedicalServicesOutlined';
import RemoveIcon from '@mui/icons-material/Remove';
import SearchIcon from '@mui/icons-material/Search';
import ShoppingCartOutlinedIcon from '@mui/icons-material/ShoppingCartOutlined';
import { tableSx } from '@/components/TableUI';
import { formatStock, lineAmount, type PosProduct } from '@shared/pharmacy';
import { formatExpiry, money, num, unitOptions } from './pharmacyApi';
import { NumberField } from './PharmacyFields';
import { CardTable, Figure, MedicineCell, NameCell, RowAction } from './PharmacyTable';
import { linePrice, type CartLine } from './posDraft';

const stockText = (p: PosProduct): string =>
  p.stock > 0 ? `${formatStock(p.stock, p.packs, p.baseUnit)} in stock` : 'Out of stock';

/** How strong MUI shows a placeholder. */
const PLACEHOLDER = (t: Theme): number => (t.palette.mode === 'light' ? 0.42 : 0.5);

function BarcodeIcon(): React.JSX.Element {
  return (
    <SvgIcon data-testid="BarcodeIcon" sx={{ fontSize: 22, color: 'text.primary', opacity: PLACEHOLDER }}>
      <path d="M2 5h2v14H2zM5.5 5h1v14h-1zM8 5h3v14H8zM12.5 5h1v14h-1zM15 5h2v14h-2zM18.5 5h1v14h-1zM21 5h1.5v14H21z" />
    </SvgIcon>
  );
}

/** Search by name, generic name or company. With `onPick` it empties itself after each pick. */
export function ProductSearch({
  products, onPick, label, error, autoFocus, scan,
}: {
  products: PosProduct[]; onPick: (p: PosProduct) => void; label: string; error?: boolean; autoFocus?: boolean;
  /** Shows that a scanner works here. */
  scan?: boolean;
}): React.JSX.Element {
  const [text, setText] = useState('');
  return (
    <Autocomplete
      size="small"
      options={products}
      value={null}
      inputValue={text}
      onInputChange={(_, typed, reason) => setText(reason === 'input' ? typed : '')}
      blurOnSelect={false}
      clearOnBlur
      autoHighlight
      getOptionLabel={(p) => p.name}
      getOptionKey={(p) => p.id}
      filterOptions={(options, { inputValue }) => {
        const words = inputValue.trim().toLowerCase().split(/\s+/);
        return options
          .filter((p) => {
            const text = `${p.name} ${p.genericName ?? ''} ${p.company ?? ''} ${p.baseUnit} ${p.category ?? ''} ${p.barcode ?? ''}`.toLowerCase();
            return words.every((w) => text.includes(w));
          })
          .slice(0, 50);
      }}
      onChange={(_, p) => p && onPick(p)}
      noOptionsText="No medicine found"
      renderOption={({ key, ...props }, p) => (
        <Box component="li" key={key} {...props} sx={{ display: 'flex', gap: 2 }}>
          <Box sx={{ flex: 1, minWidth: 0 }}>
            <MedicineCell
              wrap name={p.name} tone={p.stock > 0 ? 'primary' : 'error'}
              sub={[p.baseUnit, p.category, p.genericName, p.company, p.rack && `Rack ${p.rack}`].filter(Boolean).join(' · ')}
            />
          </Box>
          <Box sx={{ textAlign: 'right' }}>
            <Typography fontSize={13.5} fontWeight={600}>{money(p.salePrice)}</Typography>
            <Typography fontSize={11.5} color={p.stock > 0 ? 'text.secondary' : 'error.main'}>{stockText(p)}</Typography>
          </Box>
        </Box>
      )}
      renderInput={(params) => (
        <TextField
          {...params}
          placeholder={label}
          error={error}
          autoFocus={autoFocus}
          slotProps={{
            htmlInput: { ...params.inputProps, 'aria-label': label },
            input: {
              ...params.InputProps,
              startAdornment: (
                <InputAdornment position="start" sx={{ gap: 1 }}>
                  <SearchIcon sx={{ fontSize: 20, color: 'text.secondary' }} />
                  {/* Part of the placeholder: it goes with the first letter. */}
                  {scan && !text && <BarcodeIcon />}
                </InputAdornment>
              ),
              sx: { bgcolor: 'background.paper', fontWeight: 500 },
            },
          }}
        />
      )}
    />
  );
}

/** Less, the number itself, more. */
export function Stepper({
  value, label, disabled, error, onChange,
}: { value: string; label: string; disabled?: boolean; error?: boolean; onChange: (v: string) => void }): React.JSX.Element {
  const n = num(value) || 0;
  const step = (by: number, icon: React.ReactNode, name: string) => (
    <IconButton
      size="small" aria-label={name} tabIndex={-1} disabled={disabled || n + by < 1}
      onClick={() => onChange(String(n + by))}
      sx={{ width: 28, height: 28, borderRadius: 1, color: 'primary.main', bgcolor: (t) => alpha(t.palette.primary.main, 0.1) }}
    >
      {icon}
    </IconButton>
  );
  return (
    <Stack direction="row" alignItems="center" spacing={0.5}>
      {step(-1, <RemoveIcon sx={{ fontSize: 16 }} />, 'Less')}
      <NumberField
        size="small"
        value={value} disabled={disabled} error={error}
        slotProps={{ htmlInput: { min: 1, step: 1, 'aria-label': label } }}
        onChange={(e) => onChange(e.target.value)}
        sx={{
          width: 58,
          '& input': { textAlign: 'center', px: 0.5, fontWeight: 600, MozAppearance: 'textfield' },
          '& input::-webkit-outer-spin-button, & input::-webkit-inner-spin-button': { WebkitAppearance: 'none', m: 0 },
        }}
      />
      {step(1, <AddIcon sx={{ fontSize: 16 }} />, 'More')}
    </Stack>
  );
}

export function PosCart({
  lines, products, errors, onChange, onRemove,
}: {
  lines: CartLine[];
  products: Map<string, PosProduct>;
  /** By the place of the line, or one for the bill without lines. */
  errors: FieldErrors<{ lines: CartLine[] }>['lines'];
  onChange: (key: string, patch: Partial<CartLine>) => void;
  onRemove: (key: string) => void;
}): React.JSX.Element {
  const all = [...products.values()];
  const faultOf = (index: number, field: 'name' | 'medicineId' | 'quantity' | 'price'): string | undefined => errors?.[index]?.[field]?.message;
  /** Base units of a product on the whole bill, since one medicine may be on two lines. */
  const wanted = (id: string): number =>
    lines.reduce((sum, l) => sum + (l.medicineId === id ? (num(l.quantity) || 0) * l.size : 0), 0);

  // A line added to a long bill comes into view.
  const body = useRef<HTMLTableSectionElement>(null);
  const count = useRef(lines.length);
  useEffect(() => {
    if (lines.length > count.current) body.current?.lastElementChild?.scrollIntoView({ block: 'nearest' });
    count.current = lines.length;
  }, [lines.length]);

  return (
    <CardTable minWidth={690} compact>
      <TableHead sx={tableSx.head}>
        <TableRow>
          <TableCell>Item</TableCell>
          <TableCell>Unit</TableCell>
          <TableCell>Quantity</TableCell>
          <TableCell align="right">Price</TableCell>
          <TableCell align="right">Total</TableCell>
          <TableCell />
        </TableRow>
      </TableHead>
      <TableBody ref={body}>
        {lines.length === 0 && (
          <TableRow>
            <TableCell colSpan={6} sx={{ border: 0, textAlign: 'center' }}>
              <Stack alignItems="center" spacing={0.5} sx={{ py: 7 }}>
                <Avatar sx={{ width: 56, height: 56, mb: 1, color: 'primary.main', bgcolor: (t: Theme) => alpha(t.palette.primary.main, 0.1) }}>
                  <ShoppingCartOutlinedIcon />
                </Avatar>
                <Typography fontSize={14} fontWeight={600}>No items on this bill</Typography>
                <Typography fontSize={13} color="text.secondary">Search a medicine above, or open the doctor&apos;s prescription.</Typography>
                {errors?.message && <Typography fontSize={13} color="error.main">{errors.message}</Typography>}
              </Stack>
            </TableCell>
          </TableRow>
        )}
        {lines.map((l, i) => {
          const p = products.get(l.medicineId);
          const service = l.type === 'SERVICE';
          const typesPrice = service && (!l.labOrderId || l.askPrice);
          const price = service ? num(l.price) || 0 : linePrice(l, p);
          const quantity = num(l.quantity);
          const short = p && wanted(p.id) > p.stock;
          return (
            <TableRow key={l.key} sx={tableSx.row}>
              <TableCell sx={{ minWidth: 220 }}>
                {l.labOrderId ? (
                  <NameCell wrap name={l.name} sub="Lab test" tone="info" icon={<MedicalServicesOutlinedIcon />} />
                ) : service ? (
                  <TextField
                    size="small" fullWidth placeholder="Name of the service" value={l.name}
                    error={Boolean(faultOf(i, 'name'))} helperText={faultOf(i, 'name')}
                    onChange={(e) => onChange(l.key, { name: e.target.value })}
                  />
                ) : p ? (
                  <MedicineCell
                    wrap name={p.name} tone={short ? 'warning' : 'primary'}
                    sub={
                      <>
                        <Box component="span" sx={short ? { color: 'warning.main', fontWeight: 700 } : undefined}>
                          {short ? `Only ${stockText(p).toLowerCase()}`.replace('Only out of stock', 'Out of stock') : stockText(p)}
                        </Box>
                        {p.nextExpiry && ` · Exp ${formatExpiry(p.nextExpiry)}`}
                        {p.rack && ` · Rack ${p.rack}`}
                        {price <= 0 && <Box sx={{ color: 'error.main' }}>No sale price is set</Box>}
                        {Number(p.unitTax ?? 0) > 0 && (
                          <Box sx={{ color: 'text.secondary' }}>
                            Tax: {money(Number(p.unitTax) * l.size)} / {unitOptions(p.baseUnit, p.packs).find((u) => u.size === l.size)?.unit ?? p.baseUnit}
                            {quantity > 0 ? ` (+${money(Number(p.unitTax) * l.size * quantity)})` : ''}
                          </Box>
                        )}
                        {l.note && <Box sx={{ color: 'info.main' }}>Doctor: {l.note}</Box>}
                      </>
                    }
                  />
                ) : (
                  <Stack spacing={1}>
                    <Typography fontSize={13} color="error.main">&quot;{l.name}&quot; is not in Products. Choose one, or remove the line.</Typography>
                    <ProductSearch
                      products={all} label="Give instead" error={Boolean(faultOf(i, 'medicineId'))}
                      onPick={(x) => onChange(l.key, { medicineId: x.id, name: x.name, size: 1 })}
                    />
                  </Stack>
                )}
                {!p && l.note && <Typography fontSize={11.5} color="info.main">Doctor: {l.note}</Typography>}
              </TableCell>
              <TableCell sx={{ width: 126 }}>
                {p && p.packs.length > 0 ? (
                  <TextField select size="small" fullWidth value={l.size} onChange={(e) => onChange(l.key, { size: Number(e.target.value) })}>
                    {unitOptions(p.baseUnit, p.packs).map((u) => (
                      <MenuItem key={u.size} value={u.size}>{u.size > 1 ? `${u.unit} (${u.size})` : u.unit}</MenuItem>
                    ))}
                  </TextField>
                ) : (
                  <Typography fontSize={13.5}>{p ? p.baseUnit : '—'}</Typography>
                )}
              </TableCell>
              <TableCell sx={{ width: 136 }}>
                <Stepper
                  label={`Quantity of ${l.name || 'the service'}`} value={l.quantity} disabled={Boolean(l.labOrderId)}
                  error={Boolean(faultOf(i, 'quantity'))}
                  onChange={(q) => onChange(l.key, { quantity: q })}
                />
                {faultOf(i, 'quantity') && <Typography fontSize={11.5} color="error.main">{faultOf(i, 'quantity')}</Typography>}
              </TableCell>
              <TableCell align="right" sx={{ width: typesPrice ? 120 : undefined, whiteSpace: 'nowrap' }}>
                {typesPrice ? (
                  <NumberField size="small" money value={l.price} error={Boolean(faultOf(i, 'price'))} helperText={faultOf(i, 'price')} onChange={(e) => onChange(l.key, { price: e.target.value })} />
                ) : (
                  p || service ? money(price) : '—'
                )}
              </TableCell>
              <TableCell align="right">
                <Figure value={money(lineAmount(quantity || 0, price))} />
              </TableCell>
              <TableCell align="right" sx={{ width: 48 }}>
                <RowAction label="Remove line" danger icon={<DeleteOutlineIcon />} onClick={() => onRemove(l.key)} />
              </TableCell>
            </TableRow>
          );
        })}
      </TableBody>
    </CardTable>
  );
}
